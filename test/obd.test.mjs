import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeDtc, describeDtc } from '../src/dtc.js';
import { cleanResponse, parseResponse, extractDtcs, extractPid, extractVin, isCanProtocol } from '../src/elm.js';
import { PIDS, decodeMonitorStatus, decodeSupported, formatValue } from '../src/pids.js';
import { ObdSession } from '../src/session.js';
import { simulatedLink } from './elm-sim.mjs';

test('decodeDtc maps the two raw bytes to letter and digits', () => {
  assert.equal(decodeDtc(0x01, 0x33), 'P0133');
  assert.equal(decodeDtc(0x04, 0x20), 'P0420');
  assert.equal(decodeDtc(0x41, 0x00), 'C0100');
  assert.equal(decodeDtc(0x81, 0x23), 'B0123');
  assert.equal(decodeDtc(0xc1, 0x23), 'U0123');
  assert.equal(decodeDtc(0x12, 0xab), 'P12AB');
  assert.equal(decodeDtc(0x00, 0x00), null);
});

test('describeDtc gives generic text, patterned families and category fallbacks', () => {
  assert.deepEqual(describeDtc('P0420'), { text: 'Catalyst System Efficiency Below Threshold (Bank 1)', generic: true });
  assert.equal(describeDtc('P0304').text, 'Cylinder 4 Misfire Detected');
  assert.equal(describeDtc('P0157').text, 'O2 Sensor Circuit Low Voltage (Bank 2 Sensor 2)');
  assert.equal(describeDtc('P0141').text, 'O2 Sensor Heater Circuit (Bank 1 Sensor 2)');
  assert.equal(describeDtc('P0161').text, 'O2 Sensor Heater Circuit (Bank 2 Sensor 2)');
  assert.equal(describeDtc('P013A').generic, false);
  assert.equal(describeDtc('P0353').text, 'Ignition Coil "C" Primary/Secondary Circuit');
  assert.equal(describeDtc('P1456').text, 'Powertrain, manufacturer-specific: Auxiliary emission controls');
  assert.equal(describeDtc('P1456').generic, false);
  assert.equal(describeDtc('P3400').text, 'Powertrain, generic code');
  assert.equal(describeDtc('P3000').text, 'Powertrain, manufacturer-specific code');
  assert.equal(describeDtc('B1234').text, 'Body, manufacturer-specific code');
});

test('cleanResponse drops echo, SEARCHING and reports ELM errors', () => {
  const r = cleanResponse('0100\rSEARCHING...\r7E8 06 41 00 BE 3F A8 13 00\r\r>', '01 00');
  assert.deepEqual(r.lines, ['7E8 06 41 00 BE 3F A8 13 00']);
  assert.equal(r.error, null);
  assert.equal(cleanResponse('NO DATA\r\r>', '03').error, 'NO DATA');
  assert.equal(cleanResponse('SEARCHING...\rUNABLE TO CONNECT\r>', '0100').error, 'UNABLE TO CONNECT');
  assert.equal(cleanResponse('BUS INIT: ...ERROR\r>', '0100').error, 'BUS INIT: ...ERROR');
  assert.equal(cleanResponse('?\r>', 'ATXX').error, '? (command not understood)');
});

test('CAN multi-frame service 03 reassembles and decodes four codes', () => {
  const raw = '7E8 10 0A 43 04 01 33 04 20\r7E8 21 03 00 C1 23 00 00 00\r\r>';
  const { messages } = parseResponse(raw, '03', '6');
  const codes = extractDtcs(messages, 0x43, '6').map((d) => d.code);
  assert.deepEqual(codes, ['P0133', 'P0420', 'P0300', 'U0123']);
});

test('CAN service 03 with no codes returns none', () => {
  const { messages } = parseResponse('7E8 02 43 00 00 00 00 00 00\r>', '03', '6');
  assert.deepEqual(extractDtcs(messages, 0x43, '6'), []);
});

test('legacy (ISO 9141) service 03 has no count byte and strips header + checksum', () => {
  const raw = '48 6B 10 43 01 33 04 20 03 00 AA\r48 6B 10 43 C1 23 00 00 00 00 BB\r>';
  const { messages } = parseResponse(raw, '03', '3');
  assert.deepEqual([...messages.keys()], ['10']);
  const codes = extractDtcs(messages, 0x43, '3').map((d) => d.code);
  assert.deepEqual(codes, ['P0133', 'P0420', 'P0300', 'U0123']);
});

test('29-bit CAN header is parsed and the PID data extracted', () => {
  const { messages } = parseResponse('18 DA F1 10 06 41 00 BE 3F A8 13 00\r>', '0100', '7');
  const [answer] = extractPid(messages, 0x01, 0x00);
  assert.equal(answer.ecu, '18DAF110');
  assert.deepEqual(answer.data, [0xbe, 0x3f, 0xa8, 0x13]);
});

test('multiple ECUs answering are kept apart', () => {
  const raw = '7E8 06 41 00 BE 3F A8 13 00\r7E9 06 41 00 98 18 80 11 00\r>';
  const { messages } = parseResponse(raw, '0100', '6');
  assert.deepEqual([...messages.keys()], ['7E8', '7E9']);
});

test('VIN from CAN multi-frame and from five legacy messages', () => {
  const can = '7E8 10 14 49 02 01 31 47 31\r7E8 21 4A 43 35 34 34 34 52\r7E8 22 37 32 35 32 33 36 37\r>';
  assert.equal(extractVin(parseResponse(can, '0902', '6').messages), '1G1JC5444R7252367');
  const legacy = [
    '48 6B 10 49 02 01 00 00 00 31 AA',
    '48 6B 10 49 02 02 47 31 4A 43 AA',
    '48 6B 10 49 02 03 35 34 34 34 AA',
    '48 6B 10 49 02 04 52 37 32 35 AA',
    '48 6B 10 49 02 05 32 33 36 37 AA',
  ].join('\r');
  assert.equal(extractVin(parseResponse(legacy, '0902', '3').messages), '1G1JC5444R7252367');
});

test('PID formulas', () => {
  assert.equal(PIDS[0x0c].decode([0x1a, 0xf8]), 1726);
  assert.equal(PIDS[0x05].decode([0x7b]), 83);
  assert.equal(PIDS[0x06].decode([0x80]), 0);
  assert.equal(PIDS[0x07].decode([0x90]), 12.5);
  assert.equal(PIDS[0x10].decode([0x01, 0xf4]), 5);
  assert.equal(PIDS[0x0e].decode([0x90]), 8);
  assert.equal(PIDS[0x42].decode([0x31, 0x2a]), 12.586);
  assert.equal(PIDS[0x14].decode([0x5a, 0x80]), 0.45);
  assert.equal(PIDS[0xa6].decode([0x00, 0x01, 0xe2, 0x40]), 12345.6);
  assert.equal(PIDS[0x03].decode([0x02, 0x00]), 'Closed loop');
});

test('formatValue converts to US units', () => {
  assert.equal(formatValue(83, '°C'), '181 °F');
  assert.equal(formatValue(100, 'km/h'), '62.1 mph');
  assert.equal(formatValue(83, '°C', 'metric'), '83 °C');
  assert.equal(formatValue(1726, 'rpm'), '1726 rpm');
  assert.equal(formatValue(12.586, 'V'), '12.586 V');
  assert.equal(formatValue('Closed loop', ''), 'Closed loop');
});

test('supported-PID bitmap', () => {
  const pids = decodeSupported(0x00, [0xbe, 0x3f, 0xa8, 0x13]);
  assert.deepEqual(pids.slice(0, 6), [0x01, 0x03, 0x04, 0x05, 0x06, 0x07]);
  assert.ok(pids.includes(0x20));
  assert.deepEqual(decodeSupported(0x00, [0x18, 0, 0, 0]), [0x04, 0x05]);
});

test('monitor status: MIL, count and readiness', () => {
  const s = decodeMonitorStatus([0x82, 0x07, 0x65, 0x04]);
  assert.equal(s.milOn, true);
  assert.equal(s.dtcCount, 2);
  assert.equal(s.ignition, 'spark');
  const byName = Object.fromEntries(s.monitors.map((m) => [m.name, m.ready]));
  assert.deepEqual(byName, {
    Misfire: true,
    'Fuel system': true,
    Components: true,
    Catalyst: true,
    'EVAP system': false,
    'O2 sensor': true,
    'O2 sensor heater': true,
  });
});

test('isCanProtocol', () => {
  assert.equal(isCanProtocol('A6'), true);
  assert.equal(isCanProtocol('9'), true);
  assert.equal(isCanProtocol('3'), false);
  assert.equal(isCanProtocol(null), false);
});

test('session against a simulated ELM327 on a CAN car', async () => {
  const link = simulatedLink('elm');
  const s = new ObdSession(link, { timeScale: 0.05 });
  const probe = await s.probe();
  assert.equal(probe.isElm, true);
  assert.equal(probe.id, 'ELM327 v1.5');

  const car = await s.connectVehicle();
  assert.equal(car.ok, true);
  assert.equal(car.protocol, '6');
  assert.match(car.protocolName, /11 bit, 500/);
  assert.deepEqual(car.ecus, ['7E8', '7E9']);

  const status = await s.status();
  assert.equal(status.milOn, true);
  assert.equal(status.dtcCount, 2);

  const codes = await s.readCodes();
  assert.deepEqual(codes.stored.codes.map((c) => c.code), ['P0133', 'P0420', 'P0300', 'U0123']);
  assert.deepEqual(codes.pending.codes.map((c) => c.code), ['P0171']);
  assert.deepEqual(codes.permanent.codes, []);
  assert.equal(codes.permanent.error, null);

  assert.equal(await s.vin(), '1G1JC5444R7252367');
  assert.equal((await s.readPid(0x0c)).value, 1726);
  assert.equal(await s.readPid(0x0d), null); // car answers NO DATA

  const supported = await s.supportedPids();
  assert.ok(supported.includes(0x0c));
  assert.ok(!supported.includes(0x20)); // range markers are not real PIDs

  const ff = await s.freezeFrame();
  assert.equal(ff.code, 'P0133');
  assert.deepEqual(
    ff.values.map((v) => [v.pid, Math.round(v.value * 10) / 10]),
    [
      [0x04, 50.2],
      [0x05, 50],
    ],
  );

  assert.deepEqual(await s.clearCodes(), { ok: true, error: null });
  assert.ok(link.sent.includes('ATH1'));
});

test('session reports non-ELM when the adapter stays silent', async () => {
  const link = simulatedLink('silent');
  const s = new ObdSession(link, { timeScale: 0.01 });
  const probe = await s.probe();
  assert.equal(probe.isElm, false);
  assert.deepEqual(link.sent, ['ATZ', 'ATZ', 'ATI']);
});

test('11-bit CAN reply without headers (adapter ignored ATH1) still parses', () => {
  const { messages } = parseResponse('41 0C 1A F8\r>', '010C', '6');
  const [answer] = extractPid(messages, 0x01, 0x0c);
  assert.deepEqual(answer.data, [0x1a, 0xf8]);
});

test('chooseWriteCharacteristic prefers known serial pairs over guesses', async () => {
  const { chooseWriteCharacteristic } = await import('../src/ble.js');
  const ch = (uuid, p) => ({
    uuid: `0000${uuid}-0000-1000-8000-00805f9b34fb`,
    properties: { write: false, writeWithoutResponse: false, notify: false, indicate: false, read: false, ...p },
  });
  // A settings-like service with write+notify listed first must not win over RF-Star's FFE5/FFE9.
  const services = [
    { uuid: 'ffc0', chars: [ch('ffc1', { write: true }), ch('ffc2', { notify: true })] },
    { uuid: 'ffe0', chars: [ch('ffe4', { notify: true })] },
    { uuid: 'ffe5', chars: [ch('ffe9', { writeWithoutResponse: true })] },
  ];
  const pick = chooseWriteCharacteristic(services);
  assert.equal(pick.service, 'ffe5');
  assert.match(pick.reason, /RF-Star/);
  // Unknown layout falls back to a service with both write and notify.
  const guess = chooseWriteCharacteristic([services[0]]);
  assert.equal(guess.service, 'ffc0');
  assert.match(guess.reason, /guessed/);
  assert.equal(chooseWriteCharacteristic([services[1]]), null);
});
