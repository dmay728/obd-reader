// A fake ELM327 adapter on a CAN car, speaking bytes like the BLE dongle would.

import { PromptLink } from '../src/link.js';

const CAR = {
  '0100': 'SEARCHING...\r7E8 06 41 00 BE 3F A8 13 00\r7E9 06 41 00 98 18 80 11 00',
  '0120': 'NO DATA',
  '0101': '7E8 06 41 01 82 07 65 04 00',
  '03': '7E8 10 0A 43 04 01 33 04 20\r7E8 21 03 00 C1 23 00 00 00',
  '07': '7E8 04 47 01 01 71 00 00 00',
  '0A': 'NO DATA',
  '04': '7E8 01 44 00 00 00 00 00 00',
  '0902': '7E8 10 14 49 02 01 31 47 31\r7E8 21 4A 43 35 34 34 34 52\r7E8 22 37 32 35 32 33 36 37',
  '010C': '7E8 04 41 0C 1A F8 00 00 00',
  '0105': '7E8 03 41 05 7B 00 00 00 00',
  '020200': '7E8 05 42 02 00 01 33 00 00',
  '020000': '7E8 07 42 00 00 18 00 00 00',
  '020400': '7E8 04 42 04 00 80 00 00 00',
  '020500': '7E8 04 42 05 00 5A 00 00 00',
};

/**
 * Returns a PromptLink wired to a simulated adapter. kind: 'elm' | 'silent'.
 * Like a real ELM327 it answers strictly in order. Options, for failure tests:
 *   lateFirstMs: delay before the first OBD (non-AT) reply, so that request times out;
 *   drop: commands that get no reply at all;
 *   car: replies that override or add to the simulated car's.
 */
export function simulatedLink(kind = 'elm', log = () => {}, { lateFirstMs = 0, drop = [], car = {} } = {}) {
  let echo = true;
  let line = '';
  let obdCount = 0;
  let freeAt = 0; // when the adapter finishes the reply it is working on
  const sent = [];
  const link = new PromptLink(
    async (bytes) => {
      for (const b of bytes) {
        if (b !== 0x0d) {
          line += String.fromCharCode(b);
          continue;
        }
        const cmd = line.trim().toUpperCase().replace(/\s+/g, '');
        line = '';
        sent.push(cmd);
        if (kind === 'silent' || drop.includes(cmd)) continue;
        let reply;
        if (cmd === 'ATZ') {
          echo = true;
          reply = '\r\rELM327 v1.5';
        } else if (cmd === 'ATI') reply = 'ELM327 v1.5';
        else if (cmd === 'ATE0') {
          echo = false;
          reply = 'OK';
        } else if (cmd === 'ATDPN') reply = 'A6';
        else if (cmd === 'ATRV') reply = '12.6V';
        else if (cmd.startsWith('AT')) reply = 'OK';
        else reply = car[cmd] ?? CAR[cmd] ?? 'NO DATA';
        const late = !cmd.startsWith('AT') && ++obdCount === 1 ? lateFirstMs : 0;
        const out = `${echo ? `${cmd}\r` : ''}${reply}\r\r>`;
        // Deliver like BLE notifications: 20-byte chunks, asynchronously, one reply after another.
        const data = new TextEncoder().encode(out);
        freeAt = Math.max(Date.now(), freeAt) + 1 + late;
        setTimeout(() => {
          for (let i = 0; i < data.length; i += 20) link.receive(data.slice(i, i + 20));
        }, freeAt - Date.now());
      }
    },
    { log },
  );
  link.sent = sent;
  return link;
}
