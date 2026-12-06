// Injected before page scripts: a fake navigator.bluetooth with an RF-Star-style adapter.
(() => {
  const KIND = window.__MOCK_KIND || 'elm';
  const DROP = window.__MOCK_DROP || []; // commands that get no reply at all
  const CAR = {
    '0100': 'SEARCHING...\r7E8 06 41 00 BE 3F A8 13 00\r7E9 06 41 00 98 18 80 11 00',
    '0120': '7E8 06 41 20 80 00 00 00 00',
    '0101': '7E8 06 41 01 82 07 65 04 00',
    '03': '7E8 10 0A 43 04 01 33 04 20\r7E8 21 03 00 C1 23 00 00 00',
    '07': '7E8 04 47 01 01 71 00 00 00',
    '0A': 'NO DATA',
    '04': '7E8 01 44 00 00 00 00 00 00',
    '0902': '7E8 10 14 49 02 01 31 47 31\r7E8 21 4A 43 35 34 34 34 52\r7E8 22 37 32 35 32 33 36 37',
    '010C': '7E8 04 41 0C 1A F8 00 00 00',
    '010D': '7E8 03 41 0D 40 00 00 00 00',
    '0105': '7E8 03 41 05 7B 00 00 00 00',
    '0104': '7E8 03 41 04 66 00 00 00 00',
    '0111': '7E8 03 41 11 33 00 00 00 00',
    '0106': '7E8 03 41 06 82 00 00 00 00',
    '0107': '7E8 03 41 07 7E 00 00 00 00',
    '010F': '7E8 03 41 0F 46 00 00 00 00',
    '0110': '7E8 04 41 10 01 F4 00 00 00',
    '0142': '7E8 04 41 42 37 5A 00 00 00',
    '020200': '7E8 05 42 02 00 01 33 00 00',
    '020000': '7E8 07 42 00 00 18 00 00 00',
    '020400': '7E8 04 42 04 00 80 00 00 00',
    '020500': '7E8 04 42 05 00 5A 00 00 00',
  };
  const listeners = [];
  let echo = true, line = '';
  const props = (o) => Object.assign({ read: false, write: false, writeWithoutResponse: false, notify: false, indicate: false }, o);
  const uuid16 = (n) => `0000${n.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`;
  function reply(cmd) {
    if (KIND === 'silent' || window.__MOCK_SILENT_NEXT || DROP.includes(cmd)) return null;
    if (cmd === 'ATZ') { echo = true; return '\r\rELM327 v1.5'; }
    if (cmd === 'ATI') return 'ELM327 v1.5';
    if (cmd === 'ATE0') { echo = false; return 'OK'; }
    if (cmd === 'ATDPN') return 'A6';
    if (cmd === 'ATRV') return '12.6V';
    if (cmd.startsWith('AT')) return 'OK';
    return CAR[cmd] ?? 'NO DATA';
  }
  const notifyChar = {
    uuid: uuid16(0xffe4), properties: props({ notify: true }),
    startNotifications: async () => notifyChar,
    addEventListener: (ev, fn) => listeners.push(fn),
  };
  const writeChar = {
    uuid: uuid16(0xffe9), properties: props({ writeWithoutResponse: true, write: true }),
    writeValueWithoutResponse: async (bytes) => {
      for (const b of bytes) {
        if (b !== 13) { line += String.fromCharCode(b); continue; }
        const cmd = line.trim().toUpperCase().replace(/\s+/g, ''); line = '';
        const r = reply(cmd);
        if (r === null) continue;
        const data = new TextEncoder().encode(`${echo ? cmd + '\r' : ''}${r}\r\r>`);
        setTimeout(() => {
          for (let i = 0; i < data.length; i += 20) {
            const chunk = data.slice(i, i + 20);
            listeners.forEach((fn) => fn({ target: { value: new DataView(chunk.buffer) } }));
          }
        }, 15);
      }
    },
  };
  const infoChar = (n, text) => ({ uuid: uuid16(n), properties: props({ read: true }), readValue: async () => new DataView(new TextEncoder().encode(text).buffer) });
  const services = [
    { uuid: uuid16(0x180a), chars: [infoChar(0x2a29, 'Innova'), infoChar(0x2a24, 'HT500')] },
    { uuid: uuid16(0xffe0), chars: [notifyChar] },
    { uuid: uuid16(0xffe5), chars: [writeChar] },
  ].map((s) => ({ uuid: s.uuid, getCharacteristics: async () => s.chars,
    getCharacteristic: async (u) => { const c = s.chars.find((c) => c.uuid === uuid16(u)); if (!c) throw new Error('nf'); return c; } }));
  let connected = false;
  const onDisconnect = [];
  const device = { name: 'HT500', id: 'mock-1', addEventListener: (ev, fn) => { if (ev === 'gattserverdisconnected') onDisconnect.push(fn); },
    gatt: { get connected() { return connected; }, connect: async () => { connected = true; return { getPrimaryServices: async () => services }; },
      disconnect: () => { connected = false; onDisconnect.splice(0).forEach((fn) => fn()); } } };
  Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async (opts) => { window.__requestOpts = opts; return device; } } });
})();
