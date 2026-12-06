/**
 * Minimal, dependency-free PostgreSQL client (wire protocol v3).
 *
 * Supports: SCRAM-SHA-256 / MD5 / cleartext / trust authentication, optional TLS,
 * the extended query protocol with server-side parameter binding (all values are
 * sent as bound parameters, never interpolated into SQL), the simple query protocol
 * for multi-statement migrations, connection pooling and transactions.
 */
import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';

export interface PgConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl?: boolean | { rejectUnauthorized?: boolean };
  max?: number;
}

export class PgError extends Error {
  code?: string;
  detail?: string;
  constraint?: string;
  table?: string;
  column?: string;
  severity?: string;
  constructor(fields: Record<string, string>) {
    super(fields.M || 'PostgreSQL error');
    this.name = 'PgError';
    this.code = fields.C;
    this.detail = fields.D;
    this.constraint = fields.n;
    this.table = fields.t;
    this.column = fields.c;
    this.severity = fields.S;
  }
}

export interface Field { name: string; typeOid: number }
export interface QueryResult<T = any> { rows: T[]; rowCount: number; command: string; fields: Field[] }
interface Msg { type: string; body: Buffer }

export function parseConnectionString(url: string): PgConfig {
  const u = new URL(url);
  const sslmode = u.searchParams.get('sslmode');
  return {
    host: decodeURIComponent(u.hostname) || 'localhost',
    port: Number(u.port || 5432),
    user: decodeURIComponent(u.username || 'postgres'),
    password: decodeURIComponent(u.password || ''),
    database: decodeURIComponent(u.pathname.replace(/^\//, '') || 'postgres'),
    ssl: sslmode === 'require' || sslmode === 'verify-full'
      ? { rejectUnauthorized: sslmode === 'verify-full' }
      : false,
  };
}

// ---------- value serialization ----------
function escapeArrayElem(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (Array.isArray(v)) return arrayLiteral(v);
  const s = serialize(v) as string;
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}
function arrayLiteral(arr: unknown[]): string {
  return '{' + arr.map(escapeArrayElem).join(',') + '}';
}
export function serialize(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'boolean') return v ? 't' : 'f';
  if (Buffer.isBuffer(v)) return '\\x' + v.toString('hex');
  if (Array.isArray(v)) return arrayLiteral(v);
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

// ---------- value parsing ----------
function parseArray(text: string, elem: (s: string) => any): any[] {
  // one-dimensional array literal parser: {a,"b c",NULL}
  const out: any[] = [];
  if (text === '{}') return out;
  let i = 1;
  while (i < text.length - 1) {
    let val = '';
    let quoted = false;
    if (text[i] === '"') {
      quoted = true;
      i++;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === '\\') i++;
        val += text[i++];
      }
      i++; // closing quote
    } else {
      while (i < text.length - 1 && text[i] !== ',') val += text[i++];
    }
    out.push(!quoted && val === 'NULL' ? null : elem(val));
    i++; // comma
  }
  return out;
}
function tsz(s: string): string {
  // server TimeZone is UTC; text looks like "2026-12-05 23:00:00+00" or with fraction
  const iso = s.replace(' ', 'T').replace(/\+00(:00)?$/, 'Z');
  const d = new Date(iso);
  return isNaN(d.getTime()) ? s : d.toISOString();
}
function parseValue(text: string, oid: number): any {
  switch (oid) {
    case 16: return text === 't';
    case 20: case 21: case 23: case 26: case 700: case 701: case 1700: return Number(text);
    case 114: case 3802: return JSON.parse(text);
    case 1184: return tsz(text);
    case 17: return Buffer.from(text.slice(2), 'hex');
    case 1000: return parseArray(text, (s) => s === 't');
    case 1005: case 1007: case 1016: case 1021: case 1022: case 1231: return parseArray(text, Number);
    case 1009: case 1015: case 1014: return parseArray(text, (s) => s);
    case 1185: return parseArray(text, tsz);
    case 3807: case 199: return parseArray(text, (s) => JSON.parse(s));
    default: return text; // date (1082), time (1083), timestamp (1114), text, varchar, uuid, etc.
  }
}

// ---------- message builders ----------
function cstr(s: string) { return Buffer.from(s + '\0', 'utf8'); }
function msg(type: string, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(5);
  head.write(type, 0, 'ascii');
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
}
function int16(n: number) { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; }
function int32(n: number) { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; }
function parseFields(body: Buffer): Record<string, string> {
  const fields: Record<string, string> = {};
  let i = 0;
  while (i < body.length && body[i] !== 0) {
    const code = String.fromCharCode(body[i]);
    const end = body.indexOf(0, i + 1);
    fields[code] = body.toString('utf8', i + 1, end);
    i = end + 1;
  }
  return fields;
}

export class Connection {
  private socket!: net.Socket | tls.TLSSocket;
  private buf: Buffer = Buffer.alloc(0);
  private msgs: Msg[] = [];
  private waiter: { res: (m: Msg) => void; rej: (e: Error) => void } | null = null;
  private fatal: Error | null = null;
  closed = false;
  busy = false;

  constructor(private cfg: PgConfig) {}

  private onData = (chunk: Buffer) => {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    while (this.buf.length >= 5) {
      const len = this.buf.readInt32BE(1);
      if (this.buf.length < 1 + len) break;
      const type = String.fromCharCode(this.buf[0]);
      const body = Buffer.from(this.buf.subarray(5, 1 + len));
      this.buf = this.buf.subarray(1 + len);
      if (type === 'N' || type === 'S' || type === 'A' || type === 'K') continue; // notices, params, notifications, key data
      if (this.waiter) { const w = this.waiter; this.waiter = null; w.res({ type, body }); }
      else this.msgs.push({ type, body });
    }
  };
  private fail = (e: Error) => {
    this.fatal = e;
    this.closed = true;
    if (this.waiter) { const w = this.waiter; this.waiter = null; w.rej(e); }
  };
  private next(): Promise<Msg> {
    const m = this.msgs.shift();
    if (m) return Promise.resolve(m);
    if (this.fatal) return Promise.reject(this.fatal);
    return new Promise((res, rej) => { this.waiter = { res, rej }; });
  }
  private write(b: Buffer) { this.socket.write(b); }

  async connect(): Promise<void> {
    const raw = net.connect({ host: this.cfg.host, port: this.cfg.port });
    raw.setNoDelay(true);
    await new Promise<void>((res, rej) => { raw.once('connect', () => res()); raw.once('error', rej); });
    this.socket = raw;
    if (this.cfg.ssl) {
      raw.write(Buffer.concat([int32(8), int32(80877103)]));
      const answer: Buffer = await new Promise((res, rej) => { raw.once('data', res); raw.once('error', rej); });
      if (answer.toString('ascii', 0, 1) !== 'S') throw new Error('Server does not support SSL');
      const opts = typeof this.cfg.ssl === 'object' ? this.cfg.ssl : {};
      this.socket = tls.connect({ socket: raw, servername: this.cfg.host, rejectUnauthorized: opts.rejectUnauthorized ?? false });
      await new Promise<void>((res, rej) => { this.socket.once('secureConnect', () => res()); this.socket.once('error', rej); });
    }
    this.socket.on('data', this.onData);
    this.socket.on('error', (e) => this.fail(e));
    this.socket.on('close', () => this.fail(new Error('Connection closed')));

    const params = Buffer.concat([
      cstr('user'), cstr(this.cfg.user), cstr('database'), cstr(this.cfg.database),
      cstr('client_encoding'), cstr('UTF8'), cstr('TimeZone'), cstr('UTC'),
      cstr('DateStyle'), cstr('ISO, MDY'), cstr('application_name'), cstr('refereehq'), Buffer.from([0]),
    ]);
    const startup = Buffer.concat([int32(params.length + 8), int32(196608), params]);
    this.write(startup);
    await this.authenticate();
    for (;;) {
      const m = await this.next();
      if (m.type === 'Z') return;
      if (m.type === 'E') throw new PgError(parseFields(m.body));
    }
  }

  private async authenticate() {
    let scram: { clientFirstBare: string; nonce: string } | null = null;
    let expectedServerSig = '';
    for (;;) {
      const m = await this.next();
      if (m.type === 'E') throw new PgError(parseFields(m.body));
      if (m.type !== 'R') throw new Error('Unexpected message during auth: ' + m.type);
      const code = m.body.readInt32BE(0);
      if (code === 0) return;
      if (code === 3) { this.write(msg('p', cstr(this.cfg.password))); continue; }
      if (code === 5) {
        const salt = m.body.subarray(4, 8);
        const inner = crypto.createHash('md5').update(this.cfg.password + this.cfg.user).digest('hex');
        const outer = crypto.createHash('md5').update(Buffer.concat([Buffer.from(inner), salt])).digest('hex');
        this.write(msg('p', cstr('md5' + outer)));
        continue;
      }
      if (code === 10) {
        const mechs = m.body.toString('utf8', 4).split('\0');
        if (!mechs.includes('SCRAM-SHA-256')) throw new Error('No supported SASL mechanism');
        const nonce = crypto.randomBytes(18).toString('base64');
        const clientFirstBare = 'n=*,r=' + nonce;
        const data = Buffer.from('n,,' + clientFirstBare, 'utf8');
        scram = { clientFirstBare, nonce };
        this.write(msg('p', cstr('SCRAM-SHA-256'), int32(data.length), data));
        continue;
      }
      if (code === 11 && scram) {
        const serverFirst = m.body.toString('utf8', 4);
        const attrs = Object.fromEntries(serverFirst.split(',').map((kv) => [kv[0], kv.slice(2)]));
        if (!attrs.r?.startsWith(scram.nonce)) throw new Error('SCRAM nonce mismatch');
        const salted = crypto.pbkdf2Sync(this.cfg.password.normalize('NFKC'), Buffer.from(attrs.s, 'base64'), Number(attrs.i), 32, 'sha256');
        const clientKey = crypto.createHmac('sha256', salted).update('Client Key').digest();
        const storedKey = crypto.createHash('sha256').update(clientKey).digest();
        const finalNoProof = 'c=biws,r=' + attrs.r;
        const authMessage = scram.clientFirstBare + ',' + serverFirst + ',' + finalNoProof;
        const clientSig = crypto.createHmac('sha256', storedKey).update(authMessage).digest();
        const proof = Buffer.alloc(clientKey.length);
        for (let i = 0; i < proof.length; i++) proof[i] = clientKey[i] ^ clientSig[i];
        const serverKey = crypto.createHmac('sha256', salted).update('Server Key').digest();
        expectedServerSig = crypto.createHmac('sha256', serverKey).update(authMessage).digest('base64');
        this.write(msg('p', Buffer.from(finalNoProof + ',p=' + proof.toString('base64'), 'utf8')));
        continue;
      }
      if (code === 12) {
        const final = m.body.toString('utf8', 4);
        const v = final.split(',').find((x) => x.startsWith('v='))?.slice(2);
        if (v !== expectedServerSig) throw new Error('SCRAM server signature mismatch');
        continue;
      }
      throw new Error('Unsupported auth method code ' + code);
    }
  }

  /** Serializes use of the socket: concurrent callers on one connection (e.g. Promise.all inside a
   *  transaction) are queued instead of interleaving protocol messages. */
  private chain: Promise<unknown> = Promise.resolve();
  private serial<R>(fn: () => Promise<R>): Promise<R> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** Extended protocol: one statement, parameters bound server-side. */
  query<T = any>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> {
    return this.serial(() => this.queryNow<T>(sql, params));
  }
  private async queryNow<T = any>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> {
    if (this.closed) throw this.fatal || new Error('Connection closed');
    const paramBufs: Buffer[] = [int16(0), int16(params.length)];
    for (const p of params) {
      const s = serialize(p);
      if (s === null) paramBufs.push(int32(-1));
      else { const b = Buffer.from(s, 'utf8'); paramBufs.push(int32(b.length), b); }
    }
    paramBufs.push(int16(0));
    this.write(Buffer.concat([
      msg('P', cstr(''), cstr(sql), int16(0)),
      msg('B', cstr(''), cstr(''), ...paramBufs),
      msg('D', Buffer.from('P'), cstr('')),
      msg('E', cstr(''), int32(0)),
      msg('S'),
    ]));
    let fields: Field[] = [];
    const rows: any[] = [];
    let command = '';
    let rowCount = 0;
    let error: PgError | null = null;
    for (;;) {
      const m = await this.next();
      switch (m.type) {
        case 'T': fields = this.parseRowDescription(m.body); break;
        case 'D': rows.push(this.parseDataRow(m.body, fields)); break;
        case 'C': {
          command = m.body.toString('utf8', 0, m.body.length - 1);
          const parts = command.split(' ');
          rowCount = Number(parts[parts.length - 1]) || 0;
          break;
        }
        case 'E': error = new PgError(parseFields(m.body)); break;
        case 'Z':
          if (error) throw error;
          return { rows, rowCount: rows.length || rowCount, command, fields };
        default: break; // '1','2','n','I','s'
      }
    }
  }

  /** Simple protocol: may contain multiple statements; no parameters. */
  exec(sql: string): Promise<void> {
    return this.serial(() => this.execNow(sql));
  }
  private async execNow(sql: string): Promise<void> {
    this.write(msg('Q', cstr(sql)));
    let error: PgError | null = null;
    for (;;) {
      const m = await this.next();
      if (m.type === 'E') error = new PgError(parseFields(m.body));
      if (m.type === 'Z') { if (error) throw error; return; }
    }
  }

  private parseRowDescription(body: Buffer): Field[] {
    const n = body.readInt16BE(0);
    const out: Field[] = [];
    let i = 2;
    for (let k = 0; k < n; k++) {
      const end = body.indexOf(0, i);
      const name = body.toString('utf8', i, end);
      i = end + 1;
      const typeOid = body.readInt32BE(i + 6);
      i += 18;
      out.push({ name, typeOid });
    }
    return out;
  }
  private parseDataRow(body: Buffer, fields: Field[]) {
    const n = body.readInt16BE(0);
    const row: any = {};
    let i = 2;
    for (let k = 0; k < n; k++) {
      const len = body.readInt32BE(i);
      i += 4;
      const f = fields[k];
      if (len === -1) row[f.name] = null;
      else { row[f.name] = parseValue(body.toString('utf8', i, i + len), f.typeOid); i += len; }
    }
    return row;
  }

  end() {
    if (this.closed) return;
    try { this.write(msg('X')); } catch { /* ignore */ }
    this.closed = true;
    this.socket.end();
  }
}

export interface Queryable {
  query<T = any>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
}

export class Pool implements Queryable {
  private idle: Connection[] = [];
  private all = new Set<Connection>();
  private waiting: ((c: Connection) => void)[] = [];
  private max: number;
  constructor(private cfg: PgConfig) { this.max = cfg.max ?? 10; }

  async acquire(): Promise<Connection> {
    while (this.idle.length) {
      const c = this.idle.pop()!;
      if (!c.closed) return c;
      this.all.delete(c);
    }
    if (this.all.size < this.max) {
      const c = new Connection(this.cfg);
      this.all.add(c);
      try { await c.connect(); } catch (e) { this.all.delete(c); throw e; }
      return c;
    }
    return new Promise((res) => this.waiting.push(res));
  }
  release(c: Connection) {
    if (c.closed) {
      this.all.delete(c);
      if (this.waiting.length) this.acquire().then(this.waiting.shift()!).catch(() => {});
      return;
    }
    const w = this.waiting.shift();
    if (w) w(c); else this.idle.push(c);
  }
  async query<T = any>(sql: string, params: unknown[] = []): Promise<QueryResult<T>> {
    const c = await this.acquire();
    try { return await c.query<T>(sql, params); } finally { this.release(c); }
  }
  async exec(sql: string) {
    const c = await this.acquire();
    try { await c.exec(sql); } finally { this.release(c); }
  }
  async tx<T>(fn: (c: Connection) => Promise<T>): Promise<T> {
    const c = await this.acquire();
    try {
      await c.query('BEGIN');
      const out = await fn(c);
      await c.query('COMMIT');
      return out;
    } catch (e) {
      try { await c.query('ROLLBACK'); } catch { /* connection might be gone */ }
      throw e;
    } finally {
      this.release(c);
    }
  }
  get size() { return this.all.size; }
  async end() { for (const c of this.all) c.end(); this.all.clear(); this.idle = []; }
}
