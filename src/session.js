// High-level OBD-II session over an ELM327-style command link.

import { cleanResponse, parseResponse, extractDtcs, extractPid, extractVin, isCanProtocol } from './elm.js';
import { PIDS, decodeMonitorStatus, decodeSupported } from './pids.js';
import { decodeDtc } from './dtc.js';

const PROTOCOLS = {
  1: 'SAE J1850 PWM',
  2: 'SAE J1850 VPW',
  3: 'ISO 9141-2',
  4: 'ISO 14230-4 KWP (5 baud init)',
  5: 'ISO 14230-4 KWP (fast init)',
  6: 'ISO 15765-4 CAN (11 bit, 500 kbaud)',
  7: 'ISO 15765-4 CAN (29 bit, 500 kbaud)',
  8: 'ISO 15765-4 CAN (11 bit, 250 kbaud)',
  9: 'ISO 15765-4 CAN (29 bit, 250 kbaud)',
  A: 'SAE J1939 CAN',
};

export class ObdSession {
  /** @param {{ command(cmd: string, timeoutMs?: number): Promise<{text: string, timedOut: boolean}> }} link */
  constructor(link, { timeScale = 1 } = {}) {
    this.link = link;
    this.timeScale = timeScale; // tests shrink timeouts
    this.protocol = null;
    this.isElm = false;
  }

  async #at(cmd, timeoutMs = 2000) {
    const res = await this.link.command(cmd, timeoutMs * this.timeScale);
    const { lines, error } = cleanResponse(res.text, cmd);
    return { ...res, lines, error, reply: lines.join(' ') };
  }

  /**
   * Find out whether the adapter speaks ELM327. Resets it, reads its ID and, if it answers,
   * applies the settings the parser needs. Returns { isElm, id, steps }.
   */
  async probe() {
    const steps = [];
    let reset = await this.#at('ATZ', 4000);
    steps.push({ cmd: 'ATZ', ...reset });
    if (reset.timedOut) {
      // Some adapters drop the first command after connecting; try once more.
      reset = await this.#at('ATZ', 4000);
      steps.push({ cmd: 'ATZ (retry)', ...reset });
    }
    const id = await this.#at('ATI');
    steps.push({ cmd: 'ATI', ...id });
    const idText = [reset.reply, id.reply].join(' ');
    this.isElm = !id.timedOut && /ELM|STN|OBDLINK|v\d/i.test(idText);
    if (!this.isElm) return { isElm: false, id: idText.trim(), steps };
    for (const cmd of ['ATE0', 'ATL0', 'ATS1', 'ATH1', 'ATSP0']) {
      steps.push({ cmd, ...(await this.#at(cmd)) });
    }
    return { isElm: true, id: (id.reply || reset.reply).trim(), steps };
  }

  /** Battery voltage as read by the adapter (ATRV), e.g. "12.4V". */
  async voltage() {
    return (await this.#at('ATRV')).reply || null;
  }

  /** Make the adapter find the car's protocol (0100 triggers the search), then read it. */
  async connectVehicle() {
    const first = await this.#request('0100', 20000);
    const dpn = await this.#at('ATDPN');
    this.protocol = dpn.reply.replace(/^A/i, '').trim() || null;
    // Re-parse now that the header layout (11-bit, 29-bit or legacy) is known.
    const parsed = parseResponse(first.raw, '0100', this.protocol);
    return {
      ok: parsed.messages.size > 0,
      error: parsed.error,
      protocol: this.protocol,
      protocolName: PROTOCOLS[this.protocol?.toUpperCase()] ?? (this.protocol ? `Protocol ${this.protocol}` : 'unknown'),
      ecus: [...parsed.messages.keys()],
    };
  }

  async #request(cmd, timeoutMs = 5000) {
    const res = await this.link.command(cmd, timeoutMs * this.timeScale);
    const parsed = parseResponse(res.text, cmd, this.protocol);
    return { ...parsed, timedOut: res.timedOut, raw: res.text };
  }

  /** Supported PIDs for service 01 (or 02, freeze frame 0). Returns a sorted array. */
  async supportedPids(service = 0x01) {
    const all = new Set();
    for (let base = 0x00; base <= 0xc0; base += 0x20) {
      const cmd = service === 0x02 ? `02${hex(base)}00` : `01${hex(base)}`;
      const res = await this.#request(cmd);
      const answers = extractPid(res.messages, service, base);
      if (!answers.length) break;
      for (const { data } of answers) decodeSupported(base, data).forEach((p) => all.add(p));
      if (!all.has(base + 0x20)) break;
    }
    return [...all].filter((p) => p % 0x20 !== 0).sort((a, b) => a - b);
  }

  /** MIL status, number of stored codes and readiness monitors (service 01 PID 01). */
  async status() {
    const res = await this.#request('0101');
    const answers = extractPid(res.messages, 0x01, 0x01);
    if (!answers.length) return { error: res.error ?? 'No answer' };
    // Combine ECUs: MIL on if any ECU says so; counts add up.
    const decoded = answers.map(({ ecu, data }) => ({ ecu, ...decodeMonitorStatus(data) }));
    return {
      milOn: decoded.some((d) => d.milOn),
      dtcCount: decoded.reduce((n, d) => n + d.dtcCount, 0),
      ignition: decoded[0].ignition,
      monitors: decoded[0].monitors,
      ecus: decoded,
    };
  }

  /** Read stored (03), pending (07) and permanent (0A) codes. */
  async readCodes() {
    const out = {};
    for (const [kind, service] of [['stored', 0x03], ['pending', 0x07], ['permanent', 0x0a]]) {
      const cmd = hex(service);
      const res = await this.#request(cmd, 8000);
      out[kind] = {
        codes: extractDtcs(res.messages, service + 0x40, this.protocol),
        error: res.error && !/NO DATA/i.test(res.error) ? res.error : null,
        supported: !(res.error && /\?/.test(res.error)),
      };
    }
    return out;
  }

  /** Clear codes and freeze frame (service 04). Engine off, key on. */
  async clearCodes() {
    const res = await this.#request('04', 10000);
    const ok = [...res.messages.values()].some((msgs) => msgs.some((m) => m[0] === 0x44));
    return { ok, error: res.error };
  }

  async vin() {
    const res = await this.#request('0902', 8000);
    return extractVin(res.messages);
  }

  /** Read one service 01 PID. Returns { pid, name, value, unit, ecu } or null. */
  async readPid(pid) {
    const def = PIDS[pid];
    if (!def) return null;
    const res = await this.#request(`01${hex(pid)}`);
    const [first] = extractPid(res.messages, 0x01, pid);
    if (!first || first.data.length < def.bytes) return null;
    return { pid, name: def.name, value: def.decode(first.data), unit: def.unit, ecu: first.ecu };
  }

  /** Freeze frame 0: the code that stored it and every supported PID we know how to decode. */
  async freezeFrame() {
    const dtcRes = await this.#request('020200');
    const [dtcAnswer] = extractPid(dtcRes.messages, 0x02, 0x02);
    const code = dtcAnswer && dtcAnswer.data.length >= 2 ? decodeDtc(dtcAnswer.data[0], dtcAnswer.data[1]) : null;
    if (!code) return { code: null, values: [] };
    const pids = (await this.supportedPids(0x02)).filter((p) => PIDS[p]);
    const values = [];
    for (const pid of pids) {
      const res = await this.#request(`02${hex(pid)}00`);
      const [answer] = extractPid(res.messages, 0x02, pid);
      const def = PIDS[pid];
      if (answer && answer.data.length >= def.bytes) {
        values.push({ pid, name: def.name, value: def.decode(answer.data), unit: def.unit });
      }
    }
    return { code, values };
  }

  get isCan() {
    return isCanProtocol(this.protocol);
  }
}

function hex(n) {
  return n.toString(16).toUpperCase().padStart(2, '0');
}
