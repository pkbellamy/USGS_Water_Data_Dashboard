// ─── Parameter metadata ───────────────────────────────────────────────────────
export const PARAMETERS = {
    '00060': { name: 'Streamflow',                   unit: 'ft³/s',     label: 'Discharge (Streamflow)'  },
    '00065': { name: 'Gage Height',                  unit: 'ft',        label: 'Gage Height'             },
    '00010': { name: 'Temperature, water',           unit: '°C',        label: 'Water Temperature'       },
    '00045': { name: 'Precipitation',                unit: 'in',        label: 'Precipitation'           },
    '00400': { name: 'pH',                           unit: 'std units', label: 'pH'                      },
    '00095': { name: 'Specific conductance',         unit: 'µS/cm',     label: 'Specific Conductance'    },
    '00300': { name: 'Dissolved oxygen',             unit: 'mg/L',      label: 'Dissolved Oxygen'        },
    '63160': { name: 'Stream water level elevation', unit: 'ft',        label: 'Water Level Elevation'   },
    '72019': { name: 'Depth to water level',         unit: 'ft',        label: 'Depth to Water Level'    },
    '00020': { name: 'Temperature, air',             unit: '°C',        label: 'Air Temperature'         },
};

export function getParamName(code)  { return PARAMETERS[code]?.name  || `Parameter ${code}`; }
export function getParamUnit(code)  { return PARAMETERS[code]?.unit  || ''; }
export function getParamLabel(code) { return PARAMETERS[code]?.label || `Parameter ${code}`; }

// ─── Qualifier codes ──────────────────────────────────────────────────────────
export const QUALIFIER_CODES = {
    'P':   { short: 'Provisional',          long: 'Provisional — not yet reviewed or approved, subject to revision' },
    'A':   { short: 'Approved',             long: null },
    'e':   { short: 'Estimated',            long: 'Some values are estimated' },
    'Ice': { short: 'Ice affected',         long: 'Ice-affected measurements present' },
    'Eqp': { short: 'Equip. malfunction',   long: 'Equipment malfunction periods present' },
    'Bkw': { short: 'Backwater',            long: 'Backwater-affected measurements present' },
    'Rat': { short: 'Rating in development',long: 'Ratings being developed or adjusted' },
    'Ssn': { short: 'Seasonal',             long: 'Gage is operated seasonally; some readings are missing' },
};

// ─── Condition colors ─────────────────────────────────────────────────────────
// Matches the USGS National Water Dashboard. Shared by the browse map (markers and
// legend) and the statistics panel. Each entry: { fill, border } CSS color strings.
export const CONDITION_COLORS = {
    'high':        { fill: '#0A1A4F', border: '#050D2B' },  // navy        > record max for day
    'much-above':  { fill: '#0000FF', border: '#00008B' },  // pure blue   > P90 (matches USGS NWD)
    'above':       { fill: '#00B4D8', border: '#0077A8' },  // teal        P76–P90
    'normal':      { fill: '#00A800', border: '#007700' },  // green       P25–P75
    'below':       { fill: '#F4A100', border: '#B87800' },  // orange      P10–P24
    'much-below':  { fill: '#8B0000', border: '#5C0000' },  // dark red    < P10
    'low':         { fill: '#3A0D0D', border: '#1F0505' },  // maroon-black < record min for day
    'not-flowing': { fill: '#B8860B', border: '#8B6508' },  // gold        value ≤ 0
    'not-ranked':  { fill: '#EEEEEE', border: '#888888' },  // white       no stats
    'no-data':     { fill: '#BBBBBB', border: '#888888' },  // gray        no IV data
};

// ─── US state names ───────────────────────────────────────────────────────────
export const STATE_NAMES = {
    'AL': 'Alabama',        'AK': 'Alaska',         'AZ': 'Arizona',
    'AR': 'Arkansas',       'CA': 'California',     'CO': 'Colorado',
    'CT': 'Connecticut',    'DE': 'Delaware',       'FL': 'Florida',
    'GA': 'Georgia',        'HI': 'Hawaii',         'ID': 'Idaho',
    'IL': 'Illinois',       'IN': 'Indiana',        'IA': 'Iowa',
    'KS': 'Kansas',         'KY': 'Kentucky',       'LA': 'Louisiana',
    'ME': 'Maine',          'MD': 'Maryland',       'MA': 'Massachusetts',
    'MI': 'Michigan',       'MN': 'Minnesota',      'MS': 'Mississippi',
    'MO': 'Missouri',       'MT': 'Montana',        'NE': 'Nebraska',
    'NV': 'Nevada',         'NH': 'New Hampshire',  'NJ': 'New Jersey',
    'NM': 'New Mexico',     'NY': 'New York',       'NC': 'North Carolina',
    'ND': 'North Dakota',   'OH': 'Ohio',           'OK': 'Oklahoma',
    'OR': 'Oregon',         'PA': 'Pennsylvania',   'RI': 'Rhode Island',
    'SC': 'South Carolina', 'SD': 'South Dakota',   'TN': 'Tennessee',
    'TX': 'Texas',          'UT': 'Utah',           'VT': 'Vermont',
    'VA': 'Virginia',       'WA': 'Washington',     'WV': 'West Virginia',
    'WI': 'Wisconsin',      'WY': 'Wyoming',
};

// ─── App-wide constants ───────────────────────────────────────────────────────
// USGS uses -999999 as a sentinel value for missing/unavailable data
export const USGS_MISSING     = -999999;
// Minimum number of years of daily data for a calendar day before a gage's flow is
// ranked against its percentiles. USGS documents 30 but the National Water Dashboard
// was observed ranking gages with 21+ years and leaving 15 or fewer unranked, so the
// real cutoff lies between 16 and 21; 20 matches every gage checked.
export const MIN_RANK_YEARS   = 20;
export const SERIES_COLORS = [
    '#4682b4',  // 1  steel blue    — primary
    '#e07b39',  // 2  orange
    '#3a7d44',  // 3  forest green
    '#c0392b',  // 4  crimson
    '#9b59b6',  // 5  amethyst
    '#0e7490',  // 6  dark cyan
    '#ca8a04',  // 7  amber
    '#be185d',  // 8  rose
    '#0f766e',  // 9  dark teal
    '#6d28d9',  // 10 violet
];
export const FETCH_TIMEOUT_MS = 30_000;
// Gage lists for a whole state are slow: 5-25 s before the USGS shutdown delays
export const SITE_LIST_TIMEOUT_MS = 60_000;
// A parameter with no readings for this many days is treated as discontinued
export const PARAM_ACTIVE_DAYS = 30;
export const STORAGE_KEY      = 'usgs_dashboard_settings';
export const WATCHLIST_KEY    = 'usgs_watchlist';
export const MAX_SERIES       = 10;
export const MAX_CHART_UNITS  = 2;   // one per Y axis
export const OSM_BASE_URL     = 'https://www.openstreetmap.org/';
