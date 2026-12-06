import { Pool, parseConnectionString, type Queryable, type Connection } from './pg.ts';
import { config } from '../config.ts';

export const pool = new Pool({ ...parseConnectionString(config.databaseUrl), max: config.dbPoolSize });

export type Db = Queryable;
export type Tx = Connection;

export async function q<T = any>(sql: string, params: unknown[] = [], db: Queryable = pool): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows;
}
export async function one<T = any>(sql: string, params: unknown[] = [], db: Queryable = pool): Promise<T | null> {
  const rows = (await db.query<T>(sql, params)).rows;
  return rows[0] ?? null;
}
export async function val<T = any>(sql: string, params: unknown[] = [], db: Queryable = pool): Promise<T> {
  const row = (await db.query<any>(sql, params)).rows[0];
  return row ? (Object.values(row)[0] as T) : (null as T);
}
export function tx<T>(fn: (c: Connection) => Promise<T>) {
  return pool.tx(fn);
}

/** Build a multi-row INSERT with bound parameters, chunked to stay under the 65535 parameter limit. */
export async function insertMany(db: Queryable, table: string, cols: string[], rows: unknown[][], returning = ''): Promise<any[]> {
  const out: any[] = [];
  const chunk = Math.max(1, Math.floor(60000 / cols.length));
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const params: unknown[] = [];
    const tuples = part.map((r) => '(' + r.map((v) => { params.push(v); return '$' + params.length; }).join(',') + ')');
    const sql = `INSERT INTO ${table} (${cols.join(',')}) VALUES ${tuples.join(',')}${returning ? ' RETURNING ' + returning : ''}`;
    const res = await db.query(sql, params);
    out.push(...res.rows);
  }
  return out;
}
