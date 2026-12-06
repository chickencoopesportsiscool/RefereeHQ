/** Fictional reference data for the demonstration environment. No real people or contact details. */

export const FIRST_NAMES = ['James', 'Maria', 'David', 'Sofia', 'Michael', 'Isabella', 'Daniel', 'Camila', 'Matthew', 'Valentina', 'Andrew', 'Lucia', 'Joshua', 'Elena',
  'Christopher', 'Gabriela', 'Ryan', 'Natalia', 'Tyler', 'Ana', 'Brandon', 'Emily', 'Kevin', 'Hannah', 'Justin', 'Olivia', 'Aaron', 'Ava', 'Nathan', 'Mia',
  'Eric', 'Chloe', 'Adam', 'Grace', 'Jason', 'Lily', 'Marcus', 'Zoe', 'Kyle', 'Leah', 'Sean', 'Nora', 'Patrick', 'Ella', 'Victor', 'Aria', 'Diego', 'Maya',
  'Luis', 'Paige', 'Carlos', 'Riley', 'Mateo', 'Jasmine', 'Javier', 'Brooke', 'Omar', 'Taylor', 'Samuel', 'Morgan', 'Ethan', 'Jordan', 'Noah', 'Avery',
  'Caleb', 'Quinn', 'Isaac', 'Harper', 'Owen', 'Peyton', 'Elijah', 'Reese', 'Gavin', 'Kendall', 'Wyatt', 'Sydney', 'Hunter', 'Delaney', 'Connor', 'Mackenzie',
  'Trevor', 'Alana', 'Dominic', 'Bianca', 'Rafael', 'Serena', 'Andre', 'Tessa', 'Malik', 'Imani', 'Tomas', 'Rosa', 'Felipe', 'Daniela', 'Hiro', 'Mei',
  'Kenji', 'Priya', 'Arjun', 'Anika', 'Ravi', 'Leilani', 'Kai', 'Noelani', 'Bennett', 'Margot', 'Declan', 'Fiona', 'Rowan', 'Sienna', 'Graham', 'Celeste'];

export const LAST_NAMES = ['Anderson', 'Martinez', 'Thompson', 'Garcia', 'Robinson', 'Hernandez', 'Walker', 'Lopez', 'Young', 'Gonzalez', 'Allen', 'Perez',
  'Wright', 'Sanchez', 'King', 'Ramirez', 'Scott', 'Torres', 'Green', 'Flores', 'Baker', 'Rivera', 'Adams', 'Gomez', 'Nelson', 'Diaz', 'Hill', 'Reyes',
  'Campbell', 'Cruz', 'Mitchell', 'Morales', 'Roberts', 'Ortiz', 'Carter', 'Gutierrez', 'Phillips', 'Chavez', 'Evans', 'Ramos', 'Turner', 'Ruiz', 'Parker',
  'Mendoza', 'Collins', 'Alvarez', 'Edwards', 'Castillo', 'Stewart', 'Jimenez', 'Morris', 'Vasquez', 'Murphy', 'Romero', 'Cook', 'Herrera', 'Rogers',
  'Medina', 'Morgan', 'Aguilar', 'Peterson', 'Vargas', 'Cooper', 'Castro', 'Reed', 'Guerrero', 'Bailey', 'Mendez', 'Bell', 'Salazar', 'Kelly', 'Soto',
  'Howard', 'Delgado', 'Ward', 'Pena', 'Cox', 'Rios', 'Richardson', 'Navarro', 'Wood', 'Molina', 'Watson', 'Silva', 'Brooks', 'Ortega', 'Bennett', 'Nakamura',
  'Gray', 'Patel', 'James', 'Kim', 'Hughes', 'Nguyen', 'Price', 'Tanaka', 'Sanders', 'Okafor', 'Foster', 'Larsen', 'Hayes', 'Lindqvist', 'Fischer', 'Kowalski',
  'Brennan', 'Moreau', 'Becker', 'Rossi', 'Dubois', 'Haddad', 'Kaur', 'Mensah', 'Novak', 'Petrov', 'Quinlan', 'Sorensen', 'Vance', 'Whitaker', 'Yamada'];

export interface City { city: string; state: string; lat: number; lng: number; weight: number }
export const CITIES: City[] = [
  { city: 'Phoenix', state: 'AZ', lat: 33.4484, lng: -112.074, weight: 14 },
  { city: 'Mesa', state: 'AZ', lat: 33.4152, lng: -111.8315, weight: 9 },
  { city: 'Chandler', state: 'AZ', lat: 33.3062, lng: -111.8413, weight: 8 },
  { city: 'Gilbert', state: 'AZ', lat: 33.3528, lng: -111.789, weight: 9 },
  { city: 'Tempe', state: 'AZ', lat: 33.4255, lng: -111.94, weight: 6 },
  { city: 'Scottsdale', state: 'AZ', lat: 33.4942, lng: -111.9261, weight: 6 },
  { city: 'Glendale', state: 'AZ', lat: 33.5387, lng: -112.186, weight: 4 },
  { city: 'Peoria', state: 'AZ', lat: 33.5806, lng: -112.2374, weight: 3 },
  { city: 'Surprise', state: 'AZ', lat: 33.6292, lng: -112.368, weight: 2 },
  { city: 'Queen Creek', state: 'AZ', lat: 33.2487, lng: -111.6343, weight: 3 },
  { city: 'Goodyear', state: 'AZ', lat: 33.4353, lng: -112.3577, weight: 2 },
  { city: 'Avondale', state: 'AZ', lat: 33.4356, lng: -112.3496, weight: 1 },
  { city: 'San Tan Valley', state: 'AZ', lat: 33.1786, lng: -111.573, weight: 1 },
  { city: 'Tucson', state: 'AZ', lat: 32.2226, lng: -110.9747, weight: 5 },
  { city: 'Flagstaff', state: 'AZ', lat: 35.1983, lng: -111.6513, weight: 1 },
  { city: 'Casa Grande', state: 'AZ', lat: 32.8795, lng: -111.7574, weight: 1 },
  { city: 'Maricopa', state: 'AZ', lat: 33.0581, lng: -112.0476, weight: 1 },
  { city: 'Los Angeles', state: 'CA', lat: 34.0522, lng: -118.2437, weight: 2 },
  { city: 'San Diego', state: 'CA', lat: 32.7157, lng: -117.1611, weight: 2 },
  { city: 'Sacramento', state: 'CA', lat: 38.5816, lng: -121.4944, weight: 1 },
  { city: 'Las Vegas', state: 'NV', lat: 36.1699, lng: -115.1398, weight: 2 },
  { city: 'Henderson', state: 'NV', lat: 36.0395, lng: -114.9817, weight: 1 },
  { city: 'Denver', state: 'CO', lat: 39.7392, lng: -104.9903, weight: 2 },
  { city: 'Colorado Springs', state: 'CO', lat: 38.8339, lng: -104.8214, weight: 1 },
  { city: 'Dallas', state: 'TX', lat: 32.7767, lng: -96.797, weight: 1 },
  { city: 'Austin', state: 'TX', lat: 30.2672, lng: -97.7431, weight: 1 },
  { city: 'El Paso', state: 'TX', lat: 31.7619, lng: -106.485, weight: 1 },
  { city: 'Salt Lake City', state: 'UT', lat: 40.7608, lng: -111.891, weight: 1 },
  { city: 'St. George', state: 'UT', lat: 37.0965, lng: -113.5684, weight: 1 },
  { city: 'Albuquerque', state: 'NM', lat: 35.0844, lng: -106.6504, weight: 2 },
  { city: 'Las Cruces', state: 'NM', lat: 32.3199, lng: -106.7637, weight: 1 },
  { city: 'Seattle', state: 'WA', lat: 47.6062, lng: -122.3321, weight: 1 },
  { city: 'Portland', state: 'OR', lat: 45.5152, lng: -122.6784, weight: 1 },
  { city: 'Orlando', state: 'FL', lat: 28.5383, lng: -81.3792, weight: 1 },
  { city: 'Tampa', state: 'FL', lat: 27.9506, lng: -82.4572, weight: 1 },
  { city: 'Atlanta', state: 'GA', lat: 33.749, lng: -84.388, weight: 1 },
  { city: 'Chicago', state: 'IL', lat: 41.8781, lng: -87.6298, weight: 1 },
];

export const CLUBS = ['Sonoran Strikers SC', 'Saguaro FC', 'Camelback United', 'Copper City FC', 'Superstition SC', 'Red Rock Athletic', 'Salt River United',
  'Cactus Wren SC', 'Mogollon FC', 'Palo Verde SC', 'Desert Sky FC', 'Agave United', 'Ironwood Athletic', 'Ocotillo FC', 'Canyon Crest SC', 'Mesquite Valley FC',
  'Dust Devils Academy', 'Javelina SC', 'Gila Valley United', 'Hohokam FC', 'Sunrise Valley SC', 'Thunderbird Athletic', 'Verde River FC', 'Black Mesa SC',
  'Quartz Hill United', 'Chaparral FC', 'Roadrunner SC', 'Monsoon FC', 'Blue Agave Athletic', 'Lone Butte SC'];

export const HIGH_SCHOOLS = ['Mesquite Ridge HS', 'Desert Bloom HS', 'Saguaro Heights HS', 'Canyon View Prep', 'Copper Trail HS', 'Sun Valley Academy',
  'Red Mountain Ridge HS', 'Palo Brea HS', 'Granite Peak HS', 'Arroyo Vista HS', 'Sky Harbor Prep', 'Ironwood Ridge Academy'];
export const COLLEGES = ['Sonoran State University', 'Desert Pacific College', 'Valley Polytechnic', 'Mogollon Rim University', 'Grand Plateau College',
  'Southwest Christian College', 'Copper Basin University', 'Cholla College'];
export const ADULT_TEAMS = ['Valley Veterans FC', 'Phoenix Dynamo AFC', 'Tempe Town Rovers', 'Glendale Grit SC', 'Mesa Mariners FC', 'Scottsdale Saints AFC',
  'Ahwatukee Athletic', 'Arcadia Albion', 'Chandler Corinthians', 'Gilbert Gunners AFC', 'Maryvale Mavericks', 'Laveen Legends', 'Over-30 Old Pueblo', 'Desert Masters FC'];
export const PRO_TEAMS = ['Desert Sun FC', 'Valley Heat SC', 'Sonoran Scorpions', 'Mesa Monsoon', 'Tucson Thunder FC', 'Flagstaff Pines SC', 'Yuma Riverhawks', 'Prescott Pioneers FC'];

export const VENUE_PREFIXES = ['Regional Sports Complex', 'Soccer Park', 'Athletic Fields', 'Community Park', 'Sports Center', 'Youth Soccer Complex', 'Recreation Fields', 'Stadium'];
export const STREETS = ['Baseline Rd', 'Elliot Rd', 'Warner Rd', 'Ray Rd', 'Chandler Heights Rd', 'Germann Rd', 'Pecos Rd', 'Guadalupe Rd', 'Southern Ave',
  'Broadway Rd', 'University Dr', 'McKellips Rd', 'Thomas Rd', 'Indian School Rd', 'Camelback Rd', 'Bethany Home Rd', 'Glendale Ave', 'Northern Ave',
  'Dunlap Ave', 'Cactus Rd', 'Shea Blvd', 'Bell Rd', 'Greenfield Rd', 'Higley Rd', 'Power Rd', 'Val Vista Dr', 'Lindsay Rd', 'Cooper Rd', 'Alma School Rd',
  'Dobson Rd', 'Rural Rd', 'McClintock Dr', 'Priest Dr', 'Hayden Rd', 'Pima Rd', 'Scottsdale Rd'];

export interface CompSeed {
  name: string; short: string; category: string; level: string; color: string; icon: string;
  ages: string[]; genders: string[]; teamPool: 'youth' | 'hs' | 'college' | 'adult' | 'pro';
  bg: boolean; sg: boolean; fit: boolean; minAge: number; duration?: number; half?: number;
  positions: [string, boolean, number][]; fees: Record<string, number>; weight: number;
}
const ELITE_POS: [string, boolean, number][] = [['REF', true, 3], ['AR1', true, 2], ['AR2', true, 2], ['4TH', true, 2], ['ASSESSOR', false, 1]];
const ELITE_FEES = { REF: 9500, AR1: 6500, AR2: 6500, '4TH': 4000, ASSESSOR: 6000 };
const COMP_POS: [string, boolean, number][] = [['REF', true, 2], ['AR1', true, 1], ['AR2', true, 1], ['4TH', false, 1]];
const COMP_FEES = { REF: 6500, AR1: 4500, AR2: 4500, '4TH': 3000 };
const REC_POS: [string, boolean, number][] = [['REF', true, 1], ['AR1', false, 1], ['AR2', false, 1], ['MENTOR', false, 1]];
const REC_FEES = { REF: 3500, AR1: 2000, AR2: 2000, MENTOR: 3000 };
const SHOW_POS: [string, boolean, number][] = [['REF', true, 2], ['AR1', true, 1], ['AR2', true, 1], ['ASSESSOR', false, 1]];
const SHOW_FEES = { REF: 7500, AR1: 5000, AR2: 5000, ASSESSOR: 6000 };
const U_ELITE = ['U13', 'U14', 'U15', 'U16', 'U17', 'U19'];
const U_COMP = ['U11', 'U12', 'U13', 'U14', 'U15', 'U16', 'U17', 'U19'];
const U_REC = ['U7', 'U8', 'U9', 'U10', 'U11', 'U12'];

export const COMPETITIONS: CompSeed[] = [
  { name: 'MLS NEXT — Southwest Division', short: 'MLSN-SW', category: 'MLS NEXT', level: 'elite_youth', color: '#1d4ed8', icon: 'shield', ages: U_ELITE, genders: ['Boys'], teamPool: 'youth', bg: true, sg: true, fit: true, minAge: 18, positions: ELITE_POS, fees: ELITE_FEES, weight: 6 },
  { name: 'MLS NEXT Fest Showcase', short: 'MLSN-FEST', category: 'MLS NEXT Fest', level: 'showcase', color: '#4338ca', icon: 'star', ages: ['U15', 'U16', 'U17', 'U19'], genders: ['Boys'], teamPool: 'youth', bg: true, sg: true, fit: true, minAge: 18, positions: ELITE_POS, fees: { ...ELITE_FEES, REF: 11000, AR1: 7500, AR2: 7500 }, weight: 2 },
  { name: 'MLS NEXT Flex', short: 'MLSN-FLEX', category: 'MLS NEXT Flex', level: 'elite_youth', color: '#2563eb', icon: 'shield', ages: ['U13', 'U14', 'U15', 'U16'], genders: ['Boys'], teamPool: 'youth', bg: true, sg: true, fit: false, minAge: 18, positions: COMP_POS.map(([p, r, m]) => [p, r, m + 1]), fees: { REF: 8000, AR1: 5500, AR2: 5500 }, weight: 3 },
  { name: 'MLS NEXT Cup Qualifiers', short: 'MLSN-CUP', category: 'MLS NEXT Cup', level: 'elite_youth', color: '#1e3a8a', icon: 'trophy', ages: ['U15', 'U16', 'U17', 'U19'], genders: ['Boys'], teamPool: 'youth', bg: true, sg: true, fit: true, minAge: 18, positions: ELITE_POS.map(([p, r, m]) => [p, r, p === 'REF' ? 4 : m + 1]), fees: { ...ELITE_FEES, REF: 12000, AR1: 8000, AR2: 8000, '4TH': 5000 }, weight: 2 },
  { name: 'MLS NEXT Academy Division', short: 'MLSN-ACAD', category: 'MLS NEXT Academy Division', level: 'elite_youth', color: '#3b82f6', icon: 'shield', ages: U_ELITE, genders: ['Boys'], teamPool: 'youth', bg: true, sg: true, fit: true, minAge: 18, positions: ELITE_POS, fees: ELITE_FEES, weight: 4 },
  { name: 'ECNL Girls — Southwest Conference', short: 'ECNL-G-SW', category: 'ECNL', level: 'elite_youth', color: '#be185d', icon: 'shield', ages: U_ELITE, genders: ['Girls'], teamPool: 'youth', bg: true, sg: true, fit: false, minAge: 18, positions: ELITE_POS, fees: ELITE_FEES, weight: 5 },
  { name: 'ECNL Boys — Southwest Conference', short: 'ECNL-B-SW', category: 'ECNL', level: 'elite_youth', color: '#9d174d', icon: 'shield', ages: U_ELITE, genders: ['Boys'], teamPool: 'youth', bg: true, sg: true, fit: false, minAge: 18, positions: ELITE_POS, fees: ELITE_FEES, weight: 4 },
  { name: 'ECNL Regional League — Arizona', short: 'ECRL-AZ', category: 'ECNL Regional League', level: 'competitive', color: '#db2777', icon: 'flag', ages: U_COMP, genders: ['Boys', 'Girls'], teamPool: 'youth', bg: true, sg: true, fit: false, minAge: 0, positions: COMP_POS, fees: { REF: 7000, AR1: 4800, AR2: 4800 }, weight: 5 },
  { name: 'Elite Academy League — West', short: 'EAL-W', category: 'Elite Academy League', level: 'elite_youth', color: '#0f766e', icon: 'shield', ages: U_ELITE, genders: ['Boys', 'Girls'], teamPool: 'youth', bg: true, sg: true, fit: false, minAge: 16, positions: ELITE_POS, fees: ELITE_FEES, weight: 3 },
  { name: 'US Youth Soccer National League — Desert', short: 'USYS-NL', category: 'US Youth Soccer', level: 'elite_youth', color: '#b91c1c', icon: 'flag', ages: ['U14', 'U15', 'U16', 'U17', 'U19'], genders: ['Boys', 'Girls'], teamPool: 'youth', bg: true, sg: true, fit: false, minAge: 16, positions: COMP_POS.map(([p, r, m]) => [p, r, m + 1]), fees: { REF: 8500, AR1: 5500, AR2: 5500 }, weight: 3 },
  { name: 'Arizona State Cup — Boys', short: 'AZSC-B', category: 'State Cup', level: 'competitive', color: '#7c2d12', icon: 'trophy', ages: U_COMP, genders: ['Boys'], teamPool: 'youth', bg: true, sg: true, fit: false, minAge: 0, positions: COMP_POS.map(([p, r, m]) => [p, r, m + 1]), fees: { REF: 7500, AR1: 5000, AR2: 5000 }, weight: 3 },
  { name: 'Arizona State Cup — Girls', short: 'AZSC-G', category: 'State Cup', level: 'competitive', color: '#9a3412', icon: 'trophy', ages: U_COMP, genders: ['Girls'], teamPool: 'youth', bg: true, sg: true, fit: false, minAge: 0, positions: COMP_POS.map(([p, r, m]) => [p, r, m + 1]), fees: { REF: 7500, AR1: 5000, AR2: 5000 }, weight: 3 },
  { name: 'Arizona Presidents Cup', short: 'AZPC', category: 'Presidents Cup', level: 'competitive', color: '#c2410c', icon: 'trophy', ages: U_COMP, genders: ['Boys', 'Girls'], teamPool: 'youth', bg: true, sg: true, fit: false, minAge: 0, positions: COMP_POS, fees: COMP_FEES, weight: 2 },
  { name: 'Arizona Premier League', short: 'AZPL', category: 'Arizona competitive youth leagues', level: 'competitive', color: '#0369a1', icon: 'flag', ages: U_COMP, genders: ['Boys', 'Girls'], teamPool: 'youth', bg: true, sg: true, fit: false, minAge: 0, positions: COMP_POS, fees: COMP_FEES, weight: 6 },
  { name: 'Arizona Development League', short: 'AZDL', category: 'Arizona competitive youth leagues', level: 'competitive', color: '#0284c7', icon: 'flag', ages: ['U10', 'U11', 'U12', 'U13', 'U14'], genders: ['Boys', 'Girls'], teamPool: 'youth', bg: true, sg: true, fit: false, minAge: 0, positions: COMP_POS.map(([p, r]) => [p, r, 1]), fees: { REF: 5500, AR1: 3500, AR2: 3500 }, weight: 5 },
  { name: 'Valley Youth Premier League', short: 'VYPL', category: 'Arizona competitive youth leagues', level: 'competitive', color: '#0e7490', icon: 'flag', ages: U_COMP, genders: ['Boys', 'Girls'], teamPool: 'youth', bg: true, sg: true, fit: false, minAge: 0, positions: COMP_POS, fees: COMP_FEES, weight: 4 },
  { name: 'East Valley Competitive League', short: 'EVCL', category: 'Arizona competitive youth leagues', level: 'competitive', color: '#155e75', icon: 'flag', ages: U_COMP, genders: ['Boys', 'Girls'], teamPool: 'youth', bg: true, sg: true, fit: false, minAge: 0, positions: COMP_POS, fees: COMP_FEES, weight: 4 },
  { name: 'Arizona High School — Boys Varsity', short: 'AZHS-B', category: 'High school soccer', level: 'high_school', color: '#15803d', icon: 'school', ages: ['High School'], genders: ['Boys'], teamPool: 'hs', bg: true, sg: true, fit: false, minAge: 18, duration: 80, half: 10, positions: COMP_POS.map(([p, r]) => [p, r, 2]), fees: { REF: 8500, AR1: 6000, AR2: 6000 }, weight: 4 },
  { name: 'Arizona High School — Girls Varsity', short: 'AZHS-G', category: 'High school soccer', level: 'high_school', color: '#16a34a', icon: 'school', ages: ['High School'], genders: ['Girls'], teamPool: 'hs', bg: true, sg: true, fit: false, minAge: 18, duration: 80, half: 10, positions: COMP_POS.map(([p, r]) => [p, r, 2]), fees: { REF: 8500, AR1: 6000, AR2: 6000 }, weight: 4 },
  { name: 'Desert Collegiate Conference — Men', short: 'DCC-M', category: 'Collegiate soccer', level: 'collegiate', color: '#854d0e', icon: 'graduation', ages: ['Collegiate'], genders: ['Men'], teamPool: 'college', bg: false, sg: false, fit: true, minAge: 18, positions: [['REF', true, 4], ['AR1', true, 3], ['AR2', true, 3], ['4TH', true, 2]], fees: { REF: 13500, AR1: 9000, AR2: 9000, '4TH': 6000 }, weight: 2 },
  { name: 'Desert Collegiate Conference — Women', short: 'DCC-W', category: 'Collegiate soccer', level: 'collegiate', color: '#a16207', icon: 'graduation', ages: ['Collegiate'], genders: ['Women'], teamPool: 'college', bg: false, sg: false, fit: true, minAge: 18, positions: [['REF', true, 4], ['AR1', true, 3], ['AR2', true, 3], ['4TH', true, 2]], fees: { REF: 13500, AR1: 9000, AR2: 9000, '4TH': 6000 }, weight: 2 },
  { name: 'Phoenix Adult Amateur League', short: 'PAAL', category: 'Adult amateur soccer', level: 'adult', color: '#475569', icon: 'users', ages: ['Adult Amateur'], genders: ['Men', 'Coed'], teamPool: 'adult', bg: false, sg: false, fit: false, minAge: 18, positions: COMP_POS.map(([p, r]) => [p, r, 2]), fees: { REF: 7000, AR1: 4500, AR2: 4500 }, weight: 3 },
  { name: 'Arizona Over-30 League', short: 'AZO30', category: 'Adult amateur soccer', level: 'adult', color: '#64748b', icon: 'users', ages: ['Adult Amateur'], genders: ['Men'], teamPool: 'adult', bg: false, sg: false, fit: false, minAge: 18, positions: [['REF', true, 2], ['AR1', false, 1], ['AR2', false, 1]], fees: { REF: 6000, AR1: 4000, AR2: 4000 }, weight: 2 },
  { name: 'Desert Sun Semi-Pro League', short: 'DSPL', category: 'Independent competitions', level: 'professional', color: '#6d28d9', icon: 'star', ages: ['Professional'], genders: ['Men'], teamPool: 'pro', bg: false, sg: false, fit: true, minAge: 18, positions: [['REF', true, 5], ['AR1', true, 4], ['AR2', true, 4], ['4TH', true, 3], ['RO', false, 2]], fees: { REF: 16500, AR1: 11500, AR2: 11500, '4TH': 8500, RO: 5000 }, weight: 2 },
  { name: 'Gilbert Recreational Soccer', short: 'GRS', category: 'Recreational soccer', level: 'recreational', color: '#65a30d', icon: 'sprout', ages: U_REC, genders: ['Boys', 'Girls', 'Coed'], teamPool: 'youth', bg: false, sg: true, fit: false, minAge: 0, duration: 50, half: 5, positions: REC_POS, fees: REC_FEES, weight: 4 },
  { name: 'Mesa Youth Recreational League', short: 'MYRL', category: 'Recreational soccer', level: 'recreational', color: '#4d7c0f', icon: 'sprout', ages: U_REC, genders: ['Boys', 'Girls', 'Coed'], teamPool: 'youth', bg: false, sg: true, fit: false, minAge: 0, duration: 50, half: 5, positions: REC_POS, fees: REC_FEES, weight: 4 },
  { name: 'Chandler Fall Recreational League', short: 'CFRL', category: 'Recreational soccer', level: 'recreational', color: '#84cc16', icon: 'sprout', ages: U_REC, genders: ['Boys', 'Girls', 'Coed'], teamPool: 'youth', bg: false, sg: true, fit: false, minAge: 0, duration: 60, half: 5, positions: REC_POS, fees: REC_FEES, weight: 3 },
  { name: 'Scottsdale Recreational League', short: 'SRL', category: 'Recreational soccer', level: 'recreational', color: '#a3e635', icon: 'sprout', ages: U_REC, genders: ['Boys', 'Girls', 'Coed'], teamPool: 'youth', bg: false, sg: true, fit: false, minAge: 0, duration: 60, half: 5, positions: REC_POS, fees: REC_FEES, weight: 2 },
  { name: 'Southwest Independent Showcase', short: 'SWIS', category: 'Independent showcases', level: 'showcase', color: '#0891b2', icon: 'star', ages: ['U14', 'U15', 'U16', 'U17', 'U19'], genders: ['Boys', 'Girls'], teamPool: 'youth', bg: true, sg: true, fit: false, minAge: 16, duration: 70, half: 10, positions: SHOW_POS, fees: SHOW_FEES, weight: 2 },
  { name: 'Copper State Invitational', short: 'CSI', category: 'Independent showcases', level: 'showcase', color: '#0d9488', icon: 'star', ages: ['U12', 'U13', 'U14', 'U15', 'U16'], genders: ['Boys', 'Girls'], teamPool: 'youth', bg: true, sg: true, fit: false, minAge: 0, duration: 70, half: 10, positions: SHOW_POS, fees: SHOW_FEES, weight: 2 },
];

export const TOURNAMENTS: { name: string; comp: string; startOffset: number; days: number; format: string; bonus: number; games: number }[] = [
  { name: 'Desert Classic Showcase (Simulated)', comp: 'SWIS', startOffset: -95, days: 3, format: 'Showcase', bonus: 1500, games: 24 },
  { name: 'Valley Fall Kickoff Cup (Simulated)', comp: 'AZPL', startOffset: -80, days: 2, format: 'Group + Knockout', bonus: 1000, games: 22 },
  { name: 'Copper State Invitational 2026 (Simulated)', comp: 'CSI', startOffset: -60, days: 3, format: 'Group + Knockout', bonus: 1500, games: 26 },
  { name: 'MLS NEXT Fest — Phoenix (Simulated)', comp: 'MLSN-FEST', startOffset: -42, days: 3, format: 'Showcase', bonus: 2500, games: 24 },
  { name: 'Arizona State Cup Boys Finals (Simulated)', comp: 'AZSC-B', startOffset: -28, days: 2, format: 'Knockout', bonus: 2000, games: 15 },
  { name: 'Arizona State Cup Girls Finals (Simulated)', comp: 'AZSC-G', startOffset: -21, days: 2, format: 'Knockout', bonus: 2000, games: 15 },
  { name: 'East Valley Thanksgiving Shootout (Simulated)', comp: 'EVCL', startOffset: -9, days: 3, format: 'Round Robin + Final', bonus: 1000, games: 20 },
  { name: 'Presidents Cup Desert Regional (Simulated)', comp: 'AZPC', startOffset: 0, days: 2, format: 'Group + Knockout', bonus: 1500, games: 18 },
  { name: 'Winter Showcase Series (Simulated)', comp: 'SWIS', startOffset: 7, days: 3, format: 'Showcase', bonus: 1500, games: 22 },
  { name: 'MLS NEXT Cup Qualifier — West (Simulated)', comp: 'MLSN-CUP', startOffset: 14, days: 3, format: 'Group + Knockout', bonus: 3000, games: 20 },
  { name: 'Desert Collegiate Championship (Simulated)', comp: 'DCC-M', startOffset: 21, days: 2, format: 'Knockout', bonus: 2500, games: 7 },
  { name: 'Desert Sun Cup Final Weekend (Simulated)', comp: 'DSPL', startOffset: 28, days: 2, format: 'Knockout', bonus: 3000, games: 7 },
];
