// High-level OBD-II session over an ELM327-style command link.

import { NOT_SUPPORTED_CODES, answersCommand, refusalCode, cleanResponse, parseResponse, extractDtcs, extractPid, extractVin, isCanProtocol } from './elm.js';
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

const OUT_OF_STEP = 'the reply did not match the request';
const SERVICE_NOT_SUPPORTED = 0x11;
const REFUSALS = {
  0x11: 'service not supported',
  0x12: 'not supported in this form',
  0x22: 'conditions not correct',
  0x31: 'request out of range',
};

export class ObdSession {
  #replyMayBeLate = false;

  /**
   * @param {{ command(cmd: string, timeoutMs?: number): Promise<{text: string, timedOut: boolean}>,
   *           settle?(quietMs?: number, maxMs?: number): Promise<void> }} link
   */
  constructor(link, { timeScale = 1 } = {}) {
    this.link = link;
    this.timeScale = timeScale; // tests shrink timeouts
    this.protocol = null;
    this.isElm = false;
  }

  /**
   * Send one command. If the previous one timed out, its reply may still be on the way, so
   * first wait for the line to go quiet: otherwise that reply is read as this command's answer.
   */
  async #send(cmd, timeoutMs) {
    if (this.#replyMayBeLate) {
      this.#replyMayBeLate = false;
      await this.link.settle?.(500 * this.timeScale, 5000 * this.timeScale);
    }
    const res = await this.link.command(cmd, timeoutMs * this.timeScale);
    this.#replyMayBeLate = res.timedOut;
    return res;
  }

  async #at(cmd, timeoutMs = 2000) {
    const res = await this.#send(cmd, timeoutMs);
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
    // No resync here: until the protocol is known a 29-bit reply cannot be matched to its request.
    const first = await this.#request('0100', 20000, { resync: false });
    const dpn = await this.#at('ATDPN');
    this.protocol = dpn.reply.replace(/^A/i, '').trim() || null;
    // Re-parse now that the header layout (11-bit, 29-bit or legacy) is known.
    const parsed = parseResponse(first.raw, '0100', this.protocol);
    return {
      ok: answersCommand(parsed.messages, '0100'),
      error: parsed.error,
      protocol: this.protocol,
      protocolName: PROTOCOLS[this.protocol?.toUpperCase()] ?? (this.protocol ? `Protocol ${this.protocol}` : 'unknown'),
      ecus: [...parsed.messages.keys()],
    };
  }

  /**
   * Send an OBD request. Returns the parsed reply plus `problem`: null when a message answers
   * the request or the adapter gave an ELM error (in `error`), otherwise why there is no answer.
   * Callers must report a problem, never treat it as "nothing to report". A reply that was cut
   * short is a problem even though part of it was read, and so is one ECU's refusal even though
   * another ECU answered. `refused` is the refusal's response code, else null. An ECU that only
   * says it does not have the service, while another ECU answers, is neither.
   * A reply to some other request means we are out of step with the adapter (a late reply
   * arrived), so the line is left to go quiet and the request is sent once more.
   */
  async #request(cmd, timeoutMs = 5000, { resync = true } = {}) {
    let res = await this.#requestOnce(cmd, timeoutMs);
    if (resync && res.problem === OUT_OF_STEP) {
      this.#replyMayBeLate = true;
      res = await this.#requestOnce(cmd, timeoutMs);
    }
    return res;
  }

  async #requestOnce(cmd, timeoutMs) {
    const res = await this.#send(cmd, timeoutMs);
    const parsed = parseResponse(res.text, cmd, this.protocol);
    const answered = answersCommand(parsed.messages, cmd);
    let refused = refusalCode(parsed.messages, cmd);
    if (answered && NOT_SUPPORTED_CODES.includes(refused)) refused = null;
    let problem = null;
    if (refused !== null) {
      problem = `${answered ? 'one of the car\'s computers' : 'the car'} refused the request (${REFUSALS[refused] ?? `code ${hex(refused)}`})`;
    }
    else if (parsed.incomplete) problem = 'the reply was cut short';
    else if (!answered && !parsed.error) {
      if (parsed.messages.size) problem = OUT_OF_STEP;
      else if (res.timedOut) problem = 'no reply from the adapter';
      else problem = parsed.lines.length ? 'the reply was not understood' : 'the reply was empty';
    }
    return { ...parsed, problem, refused, timedOut: res.timedOut, raw: res.text };
  }

  /**
   * Supported PIDs for service 01 (or 02, freeze frame 0). With `ecu`, only that ECU's answers
   * count. Returns { pids, error }: pids is sorted; error is null, or why the list may be
   * incomplete (a range that should have answered did not).
   */
  async supported(service = 0x01, ecu = null) {
    const all = new Set();
    let error = null;
    for (let base = 0x00; base <= 0xc0; base += 0x20) {
      const cmd = service === 0x02 ? `02${hex(base)}00` : `01${hex(base)}`;
      const res = await this.#request(cmd);
      const answers = extractPid(res.messages, service, base).filter((a) => a.data.length >= 4 && (!ecu || a.ecu === ecu));
      if (!answers.length) {
        error ??= failure(res);
        break;
      }
      for (const { data } of answers) decodeSupported(base, data).forEach((p) => all.add(p));
      if (res.problem) error = res.problem; // some ECU's reply did not arrive whole
      if (!all.has(base + 0x20)) break;
    }
    return { pids: [...all].filter((p) => p % 0x20 !== 0).sort((a, b) => a - b), error };
  }

  /** The sorted PID list of supported(), without its error. */
  async supportedPids(service = 0x01) {
    return (await this.supported(service)).pids;
  }

  /** MIL status, number of stored codes and readiness monitors (service 01 PID 01). */
  async status() {
    const res = await this.#request('0101');
    const answers = extractPid(res.messages, 0x01, 0x01).filter((a) => a.data.length >= 4);
    // A total over the ECUs is only true if every reply arrived whole.
    if (!answers.length || res.problem) return { error: res.problem ?? res.error ?? 'No answer' };
    // Combine ECUs: MIL on if any ECU says so; counts add up; a monitor is ready only if every
    // ECU that runs it says so. Not every ECU runs monitors, and any of them may answer first.
    const decoded = answers.map(({ ecu, data }) => ({ ecu, ...decodeMonitorStatus(data) }));
    const ready = new Map();
    for (const d of decoded) {
      for (const m of d.monitors) ready.set(m.name, (ready.get(m.name) ?? true) && m.ready);
    }
    return {
      milOn: decoded.some((d) => d.milOn),
      dtcCount: decoded.reduce((n, d) => n + d.dtcCount, 0),
      ignition: (decoded.find((d) => d.monitors.length) ?? decoded[0]).ignition,
      monitors: [...ready].map(([name, isReady]) => ({ name, ready: isReady })),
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
        error: failure(res),
        supported: !(res.error && /\?/.test(res.error)) && res.refused !== SERVICE_NOT_SUPPORTED,
      };
    }
    return out;
  }

  /**
   * Clear codes and freeze frame (service 04). Engine off, key on. Returns { ok, partial, error }:
   * ok when the car confirmed and nothing went wrong; partial when some ECU confirmed but another
   * refused or its reply was lost, so codes may remain there.
   */
  async clearCodes() {
    const res = await this.#request('04', 10000);
    const confirmed = [...res.messages.values()].some((msgs) => msgs.some((m) => m[0] === 0x44));
    const error = res.error ?? res.problem;
    return { ok: confirmed && !error, partial: confirmed && !!error, error };
  }

  async vin() {
    const res = await this.#request('0902', 8000);
    return res.incomplete ? null : extractVin(res.messages);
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

  /**
   * Freeze frame 0: the code that stored it and every saved reading we know how to decode.
   * Each ECU keeps its own freeze frame, so the readings are taken only from the ECU whose code
   * is returned: the first ECU that has one. Returns { code, ecu, values, others, error }:
   * others lists the other ECUs' freeze-frame codes ([{ ecu, code }], not read further);
   * error is null, or what could not be read (the values are then incomplete).
   */
  async freezeFrame() {
    const dtcRes = await this.#request('020200');
    const answers = extractPid(dtcRes.messages, 0x02, 0x02);
    const frames = answers
      .map((a) => ({ ecu: a.ecu, code: a.data.length >= 2 ? decodeDtc(a.data[0], a.data[1]) : null }))
      .filter((f) => f.code);
    if (!frames.length) {
      return { code: null, ecu: null, values: [], others: [], error: dtcRes.problem ?? (answers.length ? null : failure(dtcRes)) };
    }
    const [{ ecu, code }, ...others] = frames;
    const list = await this.supported(0x02, ecu);
    const values = [];
    const missed = [];
    for (const pid of list.pids.filter((p) => PIDS[p])) {
      const res = await this.#request(`02${hex(pid)}00`);
      const answer = extractPid(res.messages, 0x02, pid).find((a) => a.ecu === ecu);
      const def = PIDS[pid];
      if (answer && answer.data.length >= def.bytes) {
        values.push({ pid, name: def.name, value: def.decode(answer.data), unit: def.unit });
      } else {
        missed.push(def.name);
      }
    }
    const problems = [];
    if (dtcRes.problem) problems.push(`another ECU did not answer properly (${dtcRes.problem})`);
    if (list.error) problems.push(`the list of saved readings could not be read in full (${list.error})`);
    if (missed.length) problems.push(`no usable reply for ${missed.join(', ')}`);
    return { code, ecu, values, others, error: problems.join('; ') || null };
  }

  get isCan() {
    return isCanProtocol(this.protocol);
  }
}

/**
 * Why a request got no usable answer, or null. "NO DATA" is the car saying it has nothing to
 * report, which is not a failure; a timeout or an unreadable reply is.
 */
function failure(res) {
  const error = res.error && !/NO DATA/i.test(res.error) ? res.error : null;
  return error ?? res.problem;
}

function hex(n) {
  return n.toString(16).toUpperCase().padStart(2, '0');
}
