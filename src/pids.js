// Service 01/02 parameter IDs (SAE J1979) and their formulas. Values are computed in metric
// units; formatValue() converts for display.

const pct = (x) => (x * 100) / 255;
const trim = (x) => ((x - 128) * 100) / 128;
const word = (d) => d[0] * 256 + d[1];

const FUEL_SYSTEM = {
  0: 'Off',
  1: 'Open loop (engine cold)',
  2: 'Closed loop',
  4: 'Open loop (load or decel)',
  8: 'Open loop (system fault)',
  16: 'Closed loop (feedback fault)',
};
const OBD_STANDARD = {
  1: 'OBD-II (CARB)',
  2: 'OBD (EPA)',
  3: 'OBD and OBD-II',
  4: 'OBD-I',
  5: 'Not OBD compliant',
  6: 'EOBD (Europe)',
  7: 'EOBD and OBD-II',
  8: 'EOBD and OBD',
  9: 'EOBD, OBD and OBD-II',
  10: 'JOBD (Japan)',
  11: 'JOBD and OBD-II',
  12: 'JOBD and EOBD',
  13: 'JOBD, EOBD and OBD-II',
};
const FUEL_TYPE = {
  0: 'Not available',
  1: 'Gasoline',
  2: 'Methanol',
  3: 'Ethanol',
  4: 'Diesel',
  5: 'LPG',
  6: 'CNG',
  7: 'Propane',
  8: 'Electric',
};

/** pid -> { name, bytes, unit, decode(dataBytes) -> number | string } */
export const PIDS = {
  0x03: { name: 'Fuel system status', bytes: 2, unit: '', decode: (d) => FUEL_SYSTEM[d[0]] ?? `Code ${d[0]}` },
  0x04: { name: 'Engine load', bytes: 1, unit: '%', decode: (d) => pct(d[0]) },
  0x05: { name: 'Coolant temp', bytes: 1, unit: '°C', decode: (d) => d[0] - 40 },
  0x06: { name: 'Short term fuel trim B1', bytes: 1, unit: '%', decode: (d) => trim(d[0]) },
  0x07: { name: 'Long term fuel trim B1', bytes: 1, unit: '%', decode: (d) => trim(d[0]) },
  0x08: { name: 'Short term fuel trim B2', bytes: 1, unit: '%', decode: (d) => trim(d[0]) },
  0x09: { name: 'Long term fuel trim B2', bytes: 1, unit: '%', decode: (d) => trim(d[0]) },
  0x0a: { name: 'Fuel pressure', bytes: 1, unit: 'kPa', decode: (d) => 3 * d[0] },
  0x0b: { name: 'Intake manifold pressure', bytes: 1, unit: 'kPa', decode: (d) => d[0] },
  0x0c: { name: 'Engine RPM', bytes: 2, unit: 'rpm', decode: (d) => word(d) / 4 },
  0x0d: { name: 'Vehicle speed', bytes: 1, unit: 'km/h', decode: (d) => d[0] },
  0x0e: { name: 'Timing advance', bytes: 1, unit: '°', decode: (d) => d[0] / 2 - 64 },
  0x0f: { name: 'Intake air temp', bytes: 1, unit: '°C', decode: (d) => d[0] - 40 },
  0x10: { name: 'MAF air flow', bytes: 2, unit: 'g/s', decode: (d) => word(d) / 100 },
  0x11: { name: 'Throttle position', bytes: 1, unit: '%', decode: (d) => pct(d[0]) },
  0x1c: { name: 'OBD standard', bytes: 1, unit: '', decode: (d) => OBD_STANDARD[d[0]] ?? `Code ${d[0]}` },
  0x1f: { name: 'Run time since start', bytes: 2, unit: 's', decode: word },
  0x21: { name: 'Distance with MIL on', bytes: 2, unit: 'km', decode: word },
  0x22: { name: 'Fuel rail pressure (rel.)', bytes: 2, unit: 'kPa', decode: (d) => word(d) * 0.079 },
  0x23: { name: 'Fuel rail pressure', bytes: 2, unit: 'kPa', decode: (d) => word(d) * 10 },
  0x2c: { name: 'Commanded EGR', bytes: 1, unit: '%', decode: (d) => pct(d[0]) },
  0x2d: { name: 'EGR error', bytes: 1, unit: '%', decode: (d) => trim(d[0]) },
  0x2e: { name: 'Commanded EVAP purge', bytes: 1, unit: '%', decode: (d) => pct(d[0]) },
  0x2f: { name: 'Fuel level', bytes: 1, unit: '%', decode: (d) => pct(d[0]) },
  0x30: { name: 'Warm-ups since codes cleared', bytes: 1, unit: '', decode: (d) => d[0] },
  0x31: { name: 'Distance since codes cleared', bytes: 2, unit: 'km', decode: word },
  0x33: { name: 'Barometric pressure', bytes: 1, unit: 'kPa', decode: (d) => d[0] },
  0x3c: { name: 'Catalyst temp B1S1', bytes: 2, unit: '°C', decode: (d) => word(d) / 10 - 40 },
  0x3d: { name: 'Catalyst temp B2S1', bytes: 2, unit: '°C', decode: (d) => word(d) / 10 - 40 },
  0x3e: { name: 'Catalyst temp B1S2', bytes: 2, unit: '°C', decode: (d) => word(d) / 10 - 40 },
  0x3f: { name: 'Catalyst temp B2S2', bytes: 2, unit: '°C', decode: (d) => word(d) / 10 - 40 },
  0x42: { name: 'Control module voltage', bytes: 2, unit: 'V', decode: (d) => word(d) / 1000 },
  0x43: { name: 'Absolute load', bytes: 2, unit: '%', decode: (d) => pct(word(d)) },
  0x44: { name: 'Commanded air-fuel ratio', bytes: 2, unit: 'λ', decode: (d) => (2 * word(d)) / 65536 },
  0x45: { name: 'Relative throttle', bytes: 1, unit: '%', decode: (d) => pct(d[0]) },
  0x46: { name: 'Ambient air temp', bytes: 1, unit: '°C', decode: (d) => d[0] - 40 },
  0x47: { name: 'Throttle position B', bytes: 1, unit: '%', decode: (d) => pct(d[0]) },
  0x49: { name: 'Accelerator pedal D', bytes: 1, unit: '%', decode: (d) => pct(d[0]) },
  0x4a: { name: 'Accelerator pedal E', bytes: 1, unit: '%', decode: (d) => pct(d[0]) },
  0x4c: { name: 'Commanded throttle', bytes: 1, unit: '%', decode: (d) => pct(d[0]) },
  0x4d: { name: 'Time run with MIL on', bytes: 2, unit: 'min', decode: word },
  0x4e: { name: 'Time since codes cleared', bytes: 2, unit: 'min', decode: word },
  0x51: { name: 'Fuel type', bytes: 1, unit: '', decode: (d) => FUEL_TYPE[d[0]] ?? `Code ${d[0]}` },
  0x52: { name: 'Ethanol fuel', bytes: 1, unit: '%', decode: (d) => pct(d[0]) },
  0x5a: { name: 'Relative accelerator pedal', bytes: 1, unit: '%', decode: (d) => pct(d[0]) },
  0x5b: { name: 'Hybrid battery remaining', bytes: 1, unit: '%', decode: (d) => pct(d[0]) },
  0x5c: { name: 'Engine oil temp', bytes: 1, unit: '°C', decode: (d) => d[0] - 40 },
  0x5e: { name: 'Engine fuel rate', bytes: 2, unit: 'L/h', decode: (d) => word(d) / 20 },
  0x61: { name: 'Driver demand torque', bytes: 1, unit: '%', decode: (d) => d[0] - 125 },
  0x62: { name: 'Actual engine torque', bytes: 1, unit: '%', decode: (d) => d[0] - 125 },
  0xa6: {
    name: 'Odometer',
    bytes: 4,
    unit: 'km',
    decode: (d) => (d[0] * 2 ** 24 + d[1] * 2 ** 16 + d[2] * 2 ** 8 + d[3]) / 10,
  },
};

// O2 sensor voltages (PIDs 0x14-0x1B): byte A / 200 V. Byte B is the sensor's fuel trim.
['B1S1', 'B1S2', 'B1S3', 'B1S4', 'B2S1', 'B2S2', 'B2S3', 'B2S4'].forEach((where, i) => {
  PIDS[0x14 + i] = { name: `O2 sensor ${where}`, bytes: 2, unit: 'V', decode: (d) => d[0] / 200 };
});

/** PIDs the live-data screen selects by default, when the car supports them. */
export const DEFAULT_LIVE = [0x0c, 0x0d, 0x05, 0x04, 0x11, 0x06, 0x07, 0x0f, 0x10, 0x42];

/** Decode PID 0x01 (monitor status since codes cleared): MIL, DTC count and readiness. */
export function decodeMonitorStatus(d) {
  const [a, b, c, e] = d;
  const diesel = (b & 0x08) !== 0;
  const monitors = [
    ['Misfire', b & 0x01, b & 0x10],
    ['Fuel system', b & 0x02, b & 0x20],
    ['Components', b & 0x04, b & 0x40],
  ];
  const names = diesel
    ? ['NMHC catalyst', 'NOx/SCR', null, 'Boost pressure', null, 'Exhaust gas sensor', 'PM filter', 'EGR/VVT']
    : ['Catalyst', 'Heated catalyst', 'EVAP system', 'Secondary air', 'A/C refrigerant', 'O2 sensor', 'O2 sensor heater', 'EGR/VVT'];
  names.forEach((name, bit) => {
    if (name) monitors.push([name, c & (1 << bit), e & (1 << bit)]);
  });
  return {
    milOn: (a & 0x80) !== 0,
    dtcCount: a & 0x7f,
    ignition: diesel ? 'compression (diesel)' : 'spark',
    // ready = supported and not incomplete
    monitors: monitors
      .filter(([, supported]) => supported)
      .map(([name, , incomplete]) => ({ name, ready: !incomplete })),
  };
}

/**
 * Decode a 4-byte "supported PIDs" bitmap for the range starting at `base`
 * (0x00, 0x20, 0x40 ...). Returns the PIDs whose bit is set.
 */
export function decodeSupported(base, d) {
  const out = [];
  for (let i = 0; i < 32; i++) {
    if (d[i >> 3] & (0x80 >> (i & 7))) out.push(base + i + 1);
  }
  return out;
}

const US = {
  '°C': (v) => [(v * 9) / 5 + 32, '°F'],
  'km/h': (v) => [v * 0.621371, 'mph'],
  km: (v) => [v * 0.621371, 'mi'],
  kPa: (v) => [v * 0.145038, 'psi'],
  'L/h': (v) => [v * 0.264172, 'gal/h'],
};

/** Format a decoded value for display. system is 'us' or 'metric'. */
export function formatValue(value, unit, system = 'us') {
  if (typeof value === 'string') return value;
  let v = value;
  let u = unit;
  if (system === 'us' && US[unit]) [v, u] = US[unit](value);
  const digits = Math.abs(v) >= 100 || Number.isInteger(v) ? 0 : Math.abs(v) >= 10 ? 1 : 2;
  const text = v.toFixed(u === 'V' || u === 'λ' ? 3 : digits);
  return u ? `${text} ${u}` : text;
}
