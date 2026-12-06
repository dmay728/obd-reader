// Diagnostic trouble code (DTC) decoding and generic descriptions (SAE J2012 / J1979).

const LETTERS = ['P', 'C', 'B', 'U'];

/**
 * Decode the two raw bytes of a DTC into its text form, e.g. [0x01, 0x33] -> "P0133".
 * Returns null for 0x0000 (padding, "no code").
 */
export function decodeDtc(a, b) {
  if ((a | b) === 0) return null;
  const letter = LETTERS[(a >> 6) & 0x03];
  const d1 = (a >> 4) & 0x03;
  const d2 = (a & 0x0f).toString(16).toUpperCase();
  const rest = b.toString(16).toUpperCase().padStart(2, '0');
  return `${letter}${d1}${d2}${rest}`;
}

// Generic (SAE-defined) code descriptions. Manufacturer meanings can differ; the UI says so.
const GENERIC = {
  P0010: '"A" Camshaft Position Actuator Circuit (Bank 1)',
  P0011: '"A" Camshaft Position - Timing Over-Advanced or System Performance (Bank 1)',
  P0012: '"A" Camshaft Position - Timing Over-Retarded (Bank 1)',
  P0013: '"B" Camshaft Position Actuator Circuit (Bank 1)',
  P0014: '"B" Camshaft Position - Timing Over-Advanced or System Performance (Bank 1)',
  P0016: 'Crankshaft Position - Camshaft Position Correlation (Bank 1 Sensor A)',
  P0017: 'Crankshaft Position - Camshaft Position Correlation (Bank 1 Sensor B)',
  P0018: 'Crankshaft Position - Camshaft Position Correlation (Bank 2 Sensor A)',
  P0019: 'Crankshaft Position - Camshaft Position Correlation (Bank 2 Sensor B)',
  P0020: '"A" Camshaft Position Actuator Circuit (Bank 2)',
  P0021: '"A" Camshaft Position - Timing Over-Advanced or System Performance (Bank 2)',
  P0022: '"A" Camshaft Position - Timing Over-Retarded (Bank 2)',
  P0030: 'HO2S Heater Control Circuit (Bank 1 Sensor 1)',
  P0036: 'HO2S Heater Control Circuit (Bank 1 Sensor 2)',
  P0050: 'HO2S Heater Control Circuit (Bank 2 Sensor 1)',
  P0056: 'HO2S Heater Control Circuit (Bank 2 Sensor 2)',
  P0068: 'MAP/MAF - Throttle Position Correlation',
  P0087: 'Fuel Rail/System Pressure - Too Low',
  P0088: 'Fuel Rail/System Pressure - Too High',
  P0100: 'Mass or Volume Air Flow Circuit',
  P0101: 'Mass or Volume Air Flow Circuit Range/Performance',
  P0102: 'Mass or Volume Air Flow Circuit Low Input',
  P0103: 'Mass or Volume Air Flow Circuit High Input',
  P0106: 'Manifold Absolute Pressure/Barometric Pressure Circuit Range/Performance',
  P0107: 'Manifold Absolute Pressure/Barometric Pressure Circuit Low Input',
  P0108: 'Manifold Absolute Pressure/Barometric Pressure Circuit High Input',
  P0110: 'Intake Air Temperature Circuit',
  P0111: 'Intake Air Temperature Circuit Range/Performance',
  P0112: 'Intake Air Temperature Circuit Low Input',
  P0113: 'Intake Air Temperature Circuit High Input',
  P0115: 'Engine Coolant Temperature Circuit',
  P0116: 'Engine Coolant Temperature Circuit Range/Performance',
  P0117: 'Engine Coolant Temperature Circuit Low Input',
  P0118: 'Engine Coolant Temperature Circuit High Input',
  P0120: 'Throttle/Pedal Position Sensor/Switch "A" Circuit',
  P0121: 'Throttle/Pedal Position Sensor/Switch "A" Circuit Range/Performance',
  P0122: 'Throttle/Pedal Position Sensor/Switch "A" Circuit Low Input',
  P0123: 'Throttle/Pedal Position Sensor/Switch "A" Circuit High Input',
  P0125: 'Insufficient Coolant Temperature for Closed Loop Fuel Control',
  P0128: 'Coolant Thermostat (Coolant Temperature Below Thermostat Regulating Temperature)',
  P0171: 'System Too Lean (Bank 1)',
  P0172: 'System Too Rich (Bank 1)',
  P0174: 'System Too Lean (Bank 2)',
  P0175: 'System Too Rich (Bank 2)',
  P0190: 'Fuel Rail Pressure Sensor Circuit',
  P0191: 'Fuel Rail Pressure Sensor Circuit Range/Performance',
  P0192: 'Fuel Rail Pressure Sensor Circuit Low Input',
  P0193: 'Fuel Rail Pressure Sensor Circuit High Input',
  P0200: 'Injector Circuit',
  P0217: 'Engine Overtemperature Condition',
  P0219: 'Engine Overspeed Condition',
  P0220: 'Throttle/Pedal Position Sensor/Switch "B" Circuit',
  P0221: 'Throttle/Pedal Position Sensor/Switch "B" Circuit Range/Performance',
  P0222: 'Throttle/Pedal Position Sensor/Switch "B" Circuit Low Input',
  P0223: 'Throttle/Pedal Position Sensor/Switch "B" Circuit High Input',
  P0234: 'Turbocharger/Supercharger Overboost Condition',
  P0299: 'Turbocharger/Supercharger Underboost',
  P0300: 'Random/Multiple Cylinder Misfire Detected',
  P0316: 'Misfire Detected on Startup (First 1000 Revolutions)',
  P0325: 'Knock Sensor 1 Circuit (Bank 1 or Single Sensor)',
  P0326: 'Knock Sensor 1 Circuit Range/Performance (Bank 1 or Single Sensor)',
  P0327: 'Knock Sensor 1 Circuit Low Input (Bank 1 or Single Sensor)',
  P0328: 'Knock Sensor 1 Circuit High Input (Bank 1 or Single Sensor)',
  P0330: 'Knock Sensor 2 Circuit (Bank 2)',
  P0332: 'Knock Sensor 2 Circuit Low Input (Bank 2)',
  P0335: 'Crankshaft Position Sensor "A" Circuit',
  P0336: 'Crankshaft Position Sensor "A" Circuit Range/Performance',
  P0340: 'Camshaft Position Sensor "A" Circuit (Bank 1 or Single Sensor)',
  P0341: 'Camshaft Position Sensor "A" Circuit Range/Performance (Bank 1 or Single Sensor)',
  P0345: 'Camshaft Position Sensor "A" Circuit (Bank 2)',
  P0400: 'Exhaust Gas Recirculation Flow',
  P0401: 'Exhaust Gas Recirculation Flow Insufficient Detected',
  P0402: 'Exhaust Gas Recirculation Flow Excessive Detected',
  P0403: 'Exhaust Gas Recirculation Control Circuit',
  P0404: 'Exhaust Gas Recirculation Control Circuit Range/Performance',
  P0410: 'Secondary Air Injection System',
  P0411: 'Secondary Air Injection System Incorrect Flow Detected',
  P0420: 'Catalyst System Efficiency Below Threshold (Bank 1)',
  P0421: 'Warm Up Catalyst Efficiency Below Threshold (Bank 1)',
  P0430: 'Catalyst System Efficiency Below Threshold (Bank 2)',
  P0440: 'Evaporative Emission Control System',
  P0441: 'Evaporative Emission Control System Incorrect Purge Flow',
  P0442: 'Evaporative Emission Control System Leak Detected (Small Leak)',
  P0443: 'Evaporative Emission Control System Purge Control Valve Circuit',
  P0446: 'Evaporative Emission Control System Vent Control Circuit',
  P0449: 'Evaporative Emission Control System Vent Valve/Solenoid Circuit',
  P0451: 'Evaporative Emission Control System Pressure Sensor Range/Performance',
  P0452: 'Evaporative Emission Control System Pressure Sensor Low Input',
  P0453: 'Evaporative Emission Control System Pressure Sensor High Input',
  P0455: 'Evaporative Emission Control System Leak Detected (Large Leak)',
  P0456: 'Evaporative Emission Control System Leak Detected (Very Small Leak)',
  P0457: 'Evaporative Emission Control System Leak Detected (Fuel Cap Loose/Off)',
  P0460: 'Fuel Level Sensor "A" Circuit',
  P0461: 'Fuel Level Sensor "A" Circuit Range/Performance',
  P0462: 'Fuel Level Sensor "A" Circuit Low',
  P0463: 'Fuel Level Sensor "A" Circuit High',
  P0480: 'Fan 1 Control Circuit',
  P0496: 'Evaporative Emission System High Purge Flow',
  P0497: 'Evaporative Emission System Low Purge Flow',
  P0500: 'Vehicle Speed Sensor "A"',
  P0501: 'Vehicle Speed Sensor "A" Range/Performance',
  P0502: 'Vehicle Speed Sensor "A" Circuit Low Input',
  P0503: 'Vehicle Speed Sensor "A" Intermittent/Erratic/High',
  P0505: 'Idle Air Control System',
  P0506: 'Idle Air Control System RPM Lower Than Expected',
  P0507: 'Idle Air Control System RPM Higher Than Expected',
  P0520: 'Engine Oil Pressure Sensor/Switch Circuit',
  P0521: 'Engine Oil Pressure Sensor/Switch Range/Performance',
  P0522: 'Engine Oil Pressure Sensor/Switch Low Voltage',
  P0523: 'Engine Oil Pressure Sensor/Switch High Voltage',
  P0524: 'Engine Oil Pressure Too Low',
  P0530: 'A/C Refrigerant Pressure Sensor "A" Circuit',
  P0562: 'System Voltage Low',
  P0563: 'System Voltage High',
  P0600: 'Serial Communication Link',
  P0601: 'Internal Control Module Memory Check Sum Error',
  P0602: 'Control Module Programming Error',
  P0603: 'Internal Control Module Keep Alive Memory (KAM) Error',
  P0604: 'Internal Control Module Random Access Memory (RAM) Error',
  P0605: 'Internal Control Module Read Only Memory (ROM) Error',
  P0606: 'Control Module Processor',
  P0700: 'Transmission Control System (MIL Request)',
  P0705: 'Transmission Range Sensor "A" Circuit (PRNDL Input)',
  P0710: 'Transmission Fluid Temperature Sensor "A" Circuit',
  P0715: 'Input/Turbine Speed Sensor "A" Circuit',
  P0720: 'Output Speed Sensor Circuit',
  P0730: 'Incorrect Gear Ratio',
  P0740: 'Torque Converter Clutch Solenoid Circuit/Open',
  P0741: 'Torque Converter Clutch Solenoid Circuit Performance/Stuck Off',
  P0750: 'Shift Solenoid "A"',
  P0755: 'Shift Solenoid "B"',
  P0760: 'Shift Solenoid "C"',
  P0765: 'Shift Solenoid "D"',
  U0001: 'High Speed CAN Communication Bus',
  U0073: 'Control Module Communication Bus "A" Off',
  U0100: 'Lost Communication With ECM/PCM "A"',
  U0101: 'Lost Communication With TCM',
  U0121: 'Lost Communication With Anti-Lock Brake System (ABS) Control Module',
  U0140: 'Lost Communication With Body Control Module',
  U0155: 'Lost Communication With Instrument Panel Cluster (IPC) Control Module',
};

// Patterned families: O2 sensors, injectors, misfires, ignition coils, gear ratios.
const O2_SUFFIX = [
  'O2 Sensor Circuit',
  'O2 Sensor Circuit Low Voltage',
  'O2 Sensor Circuit High Voltage',
  'O2 Sensor Circuit Slow Response',
  'O2 Sensor Circuit No Activity Detected',
  'O2 Sensor Heater Circuit',
];
// Code numbers read as decimal: Bank 1 Sensor 2 runs P0136-P0141.
const O2_GROUPS = [
  [130, 'Bank 1 Sensor 1'],
  [136, 'Bank 1 Sensor 2'],
  [150, 'Bank 2 Sensor 1'],
  [156, 'Bank 2 Sensor 2'],
];
for (const [base, where] of O2_GROUPS) {
  O2_SUFFIX.forEach((text, i) => {
    GENERIC[`P0${base + i}`] = `${text} (${where})`;
  });
}
for (let n = 1; n <= 12; n++) {
  GENERIC[`P02${String(n).padStart(2, '0')}`] = `Injector Circuit/Open - Cylinder ${n}`;
  GENERIC[`P03${String(n).padStart(2, '0')}`] = `Cylinder ${n} Misfire Detected`;
}
'ABCDEFGH'.split('').forEach((coil, i) => {
  GENERIC[`P03${51 + i}`] = `Ignition Coil "${coil}" Primary/Secondary Circuit`;
});
for (let gear = 1; gear <= 5; gear++) {
  GENERIC[`P073${gear}`] = `Gear ${gear} Incorrect Ratio`;
}
GENERIC.P0736 = 'Reverse Incorrect Ratio';

const SYSTEMS = { P: 'Powertrain', C: 'Chassis', B: 'Body', U: 'Network' };
const P_SUBSYSTEM = {
  0: 'Fuel and air metering / auxiliary emission controls',
  1: 'Fuel and air metering',
  2: 'Fuel and air metering (injector circuit)',
  3: 'Ignition system or misfire',
  4: 'Auxiliary emission controls',
  5: 'Vehicle speed, idle control or auxiliary inputs',
  6: 'Computer or output circuit',
  7: 'Transmission',
  8: 'Transmission',
  9: 'Transmission',
  A: 'Hybrid propulsion',
};

/**
 * Describe a code. Returns { text, generic } where generic=false means the text is only the
 * code's category (no exact description known, or a manufacturer-specific code).
 */
export function describeDtc(code) {
  if (GENERIC[code]) return { text: GENERIC[code], generic: true };
  const system = SYSTEMS[code[0]] ?? 'Unknown system';
  // P1xxx and P30xx-P33xx are manufacturer-defined; for C/B/U, x1xxx and x2xxx are.
  const manufacturer =
    code[0] === 'P'
      ? code[1] === '1' || (code[1] === '3' && '0123'.includes(code[2]))
      : code[1] === '1' || code[1] === '2';
  const scope = manufacturer ? 'manufacturer-specific' : 'generic';
  const sub = code[0] === 'P' && code[1] !== '3' ? P_SUBSYSTEM[code[2]] : null;
  const text = sub ? `${system}, ${scope}: ${sub}` : `${system}, ${scope} code`;
  return { text, generic: false };
}
