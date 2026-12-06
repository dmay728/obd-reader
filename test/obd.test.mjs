import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeDtc, describeDtc } from '../src/dtc.js';
import { answersCommand, refusalCode, cleanResponse, parseResponse, extractDtcs, extractPid, extractVin, isCanProtocol } from '../src/elm.js';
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

  assert.deepEqual(await s.clearCodes(), { ok: true, partial: false, error: null });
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

// A failed read must never look like "no codes": that is the one wrong answer a code reader
// cannot give. The next three tests cover the ways a reply can fail to be an answer.

test('a late reply is not read as the answer to the next request', async () => {
  // The first OBD reply arrives after its request timed out (250 ms here). A real ELM327 answers
  // in order, so without resynchronising every later request would read the previous reply.
  const link = simulatedLink('elm', () => {}, { lateFirstMs: 400 });
  const s = new ObdSession(link, { timeScale: 0.05 });
  await s.probe();
  s.protocol = '6';
  assert.equal(await s.readPid(0x0c), null); // timed out
  const status = await s.status();
  assert.equal(status.error, undefined);
  assert.equal(status.dtcCount, 2);
  const codes = await s.readCodes();
  assert.deepEqual(codes.stored.codes.map((c) => c.code), ['P0133', 'P0420', 'P0300', 'U0123']);
  assert.deepEqual(codes.pending.codes.map((c) => c.code), ['P0171']);
  assert.equal((await s.readPid(0x0c)).value, 1726);
});

test('a code read that gets no reply is an error, not "no codes"', async () => {
  const link = simulatedLink('elm', () => {}, { drop: ['03'] });
  const s = new ObdSession(link, { timeScale: 0.01 });
  await s.probe();
  s.protocol = '6';
  const codes = await s.readCodes();
  assert.deepEqual(codes.stored.codes, []);
  assert.match(codes.stored.error, /no reply/i);
  assert.deepEqual(codes.pending.codes.map((c) => c.code), ['P0171']);
  assert.equal(codes.pending.error, null);
  assert.equal(codes.permanent.error, null); // NO DATA: nothing to report, not a failure
});

test('a reply the parser cannot read is an error, not "no codes"', async () => {
  // What an adapter that ignored ATH1 sends for a multi-frame reply: a length line, then
  // numbered lines. Not parsed yet (see PLAN.md), so it must be reported, not shown as empty.
  const car = { '03': '00A\r0: 43 04 01 33 04 20\r1: 03 00 C1 23 00 00 00' };
  const link = simulatedLink('elm', () => {}, { car });
  const s = new ObdSession(link, { timeScale: 0.05 });
  await s.probe();
  s.protocol = '6';
  const codes = await s.readCodes();
  assert.deepEqual(codes.stored.codes, []);
  assert.match(codes.stored.error, /not understood/i);
});

test('a freeze frame read that gets no reply is an error, not "no freeze frame"', async () => {
  const link = simulatedLink('elm', () => {}, { drop: ['020200'] });
  const s = new ObdSession(link, { timeScale: 0.01 });
  await s.probe();
  s.protocol = '6';
  const ff = await s.freezeFrame();
  assert.equal(ff.code, null);
  assert.match(ff.error, /no reply/i);
});

test('answersCommand matches a reply to its request', () => {
  const m = (raw, cmd) => answersCommand(parseResponse(raw, cmd, '6').messages, cmd);
  assert.equal(m('7E8 04 41 0C 1A F8 00 00 00\r>', '010C'), true);
  assert.equal(m('7E8 04 41 0C 1A F8 00 00 00\r>', '0105'), false); // another PID's reply
  assert.equal(m('7E8 06 41 01 82 07 65 04 00\r>', '03'), false); // another service's reply
  assert.equal(m('7E8 02 43 00 00 00 00 00 00\r>', '03'), true);
  assert.equal(m('7E8 05 42 02 00 01 33 00 00\r>', '020200'), true);
  assert.equal(m('7E8 03 7F 04 22 00 00 00 00\r>', '04'), false); // a refusal: see refusalCode
  assert.equal(m('NO DATA\r>', '03'), false);
  const refused = (raw, cmd) => refusalCode(parseResponse(raw, cmd, '6').messages, cmd);
  assert.equal(refused('7E8 03 7F 04 22 00 00 00 00\r>', '04'), 0x22);
  assert.equal(refused('7E8 03 7F 04 22 00 00 00 00\r>', '03'), null); // refuses another service
  assert.equal(refused('7E8 02 43 00 00 00 00 00 00\r>', '03'), null);
});

test('a request the car refuses is reported, not shown as "no codes"', async () => {
  const car = {
    '03': '7E8 03 7F 03 22 00 00 00 00', // conditions not correct
    '0A': '7E8 03 7F 0A 11 00 00 00 00', // service not supported
    '04': '7E8 03 7F 04 22 00 00 00 00',
  };
  const link = simulatedLink('elm', () => {}, { car });
  const s = new ObdSession(link, { timeScale: 0.05 });
  await s.probe();
  s.protocol = '6';
  const codes = await s.readCodes();
  assert.match(codes.stored.error, /refused.*conditions not correct/i);
  assert.equal(codes.stored.supported, true);
  assert.equal(codes.permanent.supported, false);
  assert.deepEqual(codes.pending.codes.map((c) => c.code), ['P0171']);
  const cleared = await s.clearCodes();
  assert.equal(cleared.ok, false);
  assert.match(cleared.error, /refused.*conditions not correct/i);
  assert.deepEqual(link.sent.filter((c) => c === '03'), ['03']); // a refusal is not retried
});

test('a browser that does not report characteristic properties still finds a known channel', async () => {
  const { chooseWriteCharacteristic } = await import('../src/ble.js');
  const bare = (uuid) => ({ uuid: `0000${uuid}-0000-1000-8000-00805f9b34fb` });
  const pick = chooseWriteCharacteristic([
    { uuid: 'ffe0', chars: [bare('ffe4')] },
    { uuid: 'ffe5', chars: [bare('ffe9')] },
  ]);
  assert.equal(pick.service, 'ffe5');
  // With nothing known about an unknown layout, do not guess where to write.
  assert.equal(chooseWriteCharacteristic([{ uuid: 'abcd', chars: [bare('abce')] }]), null);
});

test('a multi-frame reply that is cut short is reported, not shown as the whole list', async () => {
  // Only the first frame arrives: it declares four codes (0A bytes) but carries two.
  const first = '7E8 10 0A 43 04 01 33 04 20';
  assert.equal(parseResponse(`${first}\r>`, '03', '6').incomplete, true);
  assert.equal(parseResponse(`${first}\r7E8 21 03 00 C1 23 00 00 00\r>`, '03', '6').incomplete, false);
  assert.equal(parseResponse('7E8 02 43 00 00 00 00 00 00\r>', '03', '6').incomplete, false);

  const car = { '03': first, '0902': '7E8 10 14 49 02 01 31 47 31' };
  const link = simulatedLink('elm', () => {}, { car });
  const s = new ObdSession(link, { timeScale: 0.05 });
  await s.probe();
  s.protocol = '6';
  const codes = await s.readCodes();
  assert.deepEqual(codes.stored.codes.map((c) => c.code), ['P0133', 'P0420']);
  assert.match(codes.stored.error, /cut short/i);
  assert.equal(codes.pending.error, null);
  assert.equal(await s.vin(), null); // three characters of a VIN are not a VIN
});

test('a freeze frame whose readings could not all be read says so', async () => {
  const session = async (options) => {
    const s = new ObdSession(simulatedLink('elm', () => {}, options), { timeScale: 0.01 });
    await s.probe();
    s.protocol = '6';
    return s;
  };
  // The code is read, but the list of saved readings gets no reply.
  let ff = await (await session({ drop: ['020000'] })).freezeFrame();
  assert.equal(ff.code, 'P0133');
  assert.deepEqual(ff.values, []);
  assert.match(ff.error, /no reply/i);
  // One reading gets no reply: the others are kept and the gap is named.
  ff = await (await session({ drop: ['020400'] })).freezeFrame();
  assert.deepEqual(ff.values.map((v) => v.pid), [0x05]);
  assert.match(ff.error, /Engine load/);
  // Nothing missing: no error.
  ff = await (await session({})).freezeFrame();
  assert.equal(ff.error, null);
});

test('freeze frame readings come from the ECU that stored the code', async () => {
  // Two ECUs hold a freeze frame. 7E8 saved coolant temp (05) for P0133; 7E9 saved engine
  // load (04) for P0700. 7E9's load must not be shown as a condition of P0133.
  const car = {
    '020200': '7E8 05 42 02 00 01 33 00 00\r7E9 05 42 02 00 07 00 00 00',
    '020000': '7E8 07 42 00 00 08 00 00 00\r7E9 07 42 00 00 10 00 00 00',
    '020400': '7E9 04 42 04 00 80 00 00 00',
    '020500': '7E8 04 42 05 00 5A 00 00 00\r7E9 04 42 05 00 FF 00 00 00',
  };
  const link = simulatedLink('elm', () => {}, { car });
  const s = new ObdSession(link, { timeScale: 0.05 });
  await s.probe();
  s.protocol = '6';
  const ff = await s.freezeFrame();
  assert.equal(ff.code, 'P0133');
  assert.equal(ff.ecu, '7E8');
  assert.deepEqual(ff.values.map((v) => [v.pid, v.value]), [[0x05, 50]]);
  assert.deepEqual(ff.others, [{ ecu: '7E9', code: 'P0700' }]);
  assert.equal(ff.error, null);
  assert.ok(!link.sent.includes('020400')); // 7E8 did not save that reading

  // An ECU with no freeze frame answering first must not hide another ECU's.
  const second = { ...car, '020200': '7E8 05 42 02 00 00 00 00 00\r7E9 05 42 02 00 07 00 00 00' };
  const s2 = new ObdSession(simulatedLink('elm', () => {}, { car: second }), { timeScale: 0.05 });
  await s2.probe();
  s2.protocol = '6';
  const ff2 = await s2.freezeFrame();
  assert.equal(ff2.code, 'P0700');
  assert.equal(ff2.ecu, '7E9');
  assert.deepEqual(ff2.values.map((v) => v.pid), [0x04]);
});

test('the list of supported readings reports when it could not be read in full', async () => {
  // The first range says more follow (bit for 0x20), but the next range gets no reply.
  const car = { '0100': '7E8 06 41 00 BE 3F A8 13 00', '0120': undefined };
  const link = simulatedLink('elm', () => {}, { car, drop: ['0120'] });
  const s = new ObdSession(link, { timeScale: 0.01 });
  await s.probe();
  s.protocol = '6';
  const list = await s.supported();
  assert.ok(list.pids.includes(0x0c));
  assert.match(list.error, /no reply/i);
});

test('readiness is combined across ECUs, whichever answers first', async () => {
  // 7E9 (no monitors of its own) answers before the engine ECU, whose EVAP monitor is not ready.
  const car = { '0101': '7E9 06 41 01 00 00 00 00 00\r7E8 06 41 01 82 07 65 04 00' };
  const s = new ObdSession(simulatedLink('elm', () => {}, { car }), { timeScale: 0.05 });
  await s.probe();
  s.protocol = '6';
  const status = await s.status();
  assert.equal(status.milOn, true);
  const byName = Object.fromEntries(status.monitors.map((m) => [m.name, m.ready]));
  assert.equal(byName['EVAP system'], false);
  assert.equal(byName.Catalyst, true);
});

test('the car counts as connected only when it answered the 0100 request', async () => {
  const noAnswer = { '0100': 'SEARCHING...\r7E8 03 7F 01 11 00 00 00 00' };
  const s = new ObdSession(simulatedLink('elm', () => {}, { car: noAnswer }), { timeScale: 0.05 });
  await s.probe();
  assert.equal((await s.connectVehicle()).ok, false);
});

test('a reply with bytes or frames missing is reported as cut short', async () => {
  const cut = (raw, cmd) => parseResponse(`${raw}\r>`, cmd, '6').incomplete;
  assert.equal(cut('7E8 06 43 02', '03'), true); // single frame declares 6 bytes, 2 arrived
  assert.equal(cut('7E8 02 43 00', '03'), false); // an unpadded frame is complete
  assert.equal(cut('7E8 10', '03'), true); // first frame without its length
  assert.equal(cut('7E8 02 43 00 00 00 00 00 00\r7E9 21 03 00 C1 23 00 00 00', '03'), true); // 7E9 lost its first frame
  assert.equal(cut('7E8 10 14 49 02 01 31 47 31\r7E8 22 37 32 35 32 33 36 37\r7E8 22 37 32 35 32 33 36 37', '0902'), true); // frame 21 missing

  const car = { '03': '7E8 06 43 02', '0101': '7E8 06 41 01 82', '0100': '7E8 06 41 00 BE' };
  const s = new ObdSession(simulatedLink('elm', () => {}, { car }), { timeScale: 0.05 });
  await s.probe();
  s.protocol = '6';
  const codes = await s.readCodes();
  assert.deepEqual(codes.stored.codes, []);
  assert.match(codes.stored.error, /cut short/i);
  assert.match((await s.status()).error, /cut short/i);
  const list = await s.supported();
  assert.deepEqual(list.pids, []);
  assert.match(list.error, /cut short/i);
});

test('bytes after a gap in a multi-frame reply are not decoded', async () => {
  // Seven codes over three frames. With the middle frame lost, appending the last frame to the
  // first would shift the byte pairs and invent codes (P0104, P0100). Only what came before the
  // gap may be used.
  const first = '7E8 10 10 43 07 01 33 04 20';
  const middle = '7E8 21 03 00 01 71 04 30 03';
  const last = '7E8 22 01 04 01 00 00 00 00';
  const codesOf = (raw) => {
    const r = parseResponse(`${raw}\r>`, '03', '6');
    return [r.incomplete, extractDtcs(r.messages, 0x43, '6').map((c) => c.code)];
  };
  assert.deepEqual(codesOf([first, middle, last].join('\r')), [false, ['P0133', 'P0420', 'P0300', 'P0171', 'P0430', 'P0301', 'P0401']]);
  assert.deepEqual(codesOf([first, last].join('\r')), [true, ['P0133', 'P0420']]);
  // A middle frame that lost some of its own bytes shifts everything after it just the same.
  assert.deepEqual(codesOf([first, '7E8 21 03 00 01', last].join('\r')), [true, ['P0133', 'P0420', 'P0300']]);
});

test('a status reply that is cut short for one ECU is an error, not a partial total', async () => {
  // 7E9 answers in full; the engine ECU (which has the light on) is cut short.
  const car = {
    '0101': '7E9 06 41 01 00 00 00 00 00\r7E8 06 41 01 82',
    '0100': '7E9 06 41 00 98 18 80 11 00\r7E8 06 41 00 BE',
    '020200': '7E9 05 42 02 00 00 00 00 00\r7E8 05 42 02',
  };
  const s = new ObdSession(simulatedLink('elm', () => {}, { car }), { timeScale: 0.05 });
  await s.probe();
  s.protocol = '6';
  const status = await s.status();
  assert.match(status.error, /cut short/i);
  assert.equal(status.milOn, undefined);
  assert.match((await s.supported()).error, /cut short/i);
  assert.match((await s.freezeFrame()).error, /cut short/i); // not "no freeze frame stored"
});

test('one ECU refusing is not hidden by another ECU answering', async () => {
  const session = async (car) => {
    const s = new ObdSession(simulatedLink('elm', () => {}, { car }), { timeScale: 0.05 });
    await s.probe();
    s.protocol = '6';
    return s;
  };
  // The engine ECU refuses the clear (conditions not correct); another ECU clears.
  let s = await session({ '04': '7E8 03 7F 04 22 00 00 00 00\r7E9 01 44 00 00 00 00 00 00' });
  const cleared = await s.clearCodes();
  assert.equal(cleared.ok, false);
  assert.equal(cleared.partial, true);
  assert.match(cleared.error, /refused.*conditions not correct/i);

  // The same for a code read: the codes that came are kept, and the refusal is reported.
  s = await session({ '03': '7E8 04 43 01 01 33 00 00 00\r7E9 03 7F 03 22 00 00 00 00' });
  let codes = await s.readCodes();
  assert.deepEqual(codes.stored.codes.map((c) => c.code), ['P0133']);
  assert.match(codes.stored.error, /refused.*conditions not correct/i);

  // An ECU that simply does not have the service is not a failure when another one answers.
  s = await session({ '03': '7E8 04 43 01 01 33 00 00 00\r7E9 03 7F 03 11 00 00 00 00' });
  codes = await s.readCodes();
  assert.deepEqual(codes.stored.codes.map((c) => c.code), ['P0133']);
  assert.equal(codes.stored.error, null);
  assert.equal(codes.stored.supported, true);
});
