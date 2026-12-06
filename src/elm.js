// Parsing ELM327 text responses (headers on, spaces on) into OBD messages per ECU.

import { decodeDtc } from './dtc.js';

const ELM_ERRORS = [
  'NO DATA',
  'UNABLE TO CONNECT',
  'CAN ERROR',
  'BUS ERROR',
  'BUS BUSY',
  'DATA ERROR',
  'BUFFER FULL',
  'FB ERROR',
  'RX ERROR',
  'STOPPED',
  'ACT ALERT',
  'LV RESET',
  'LP ALERT',
  'ERR',
];

/**
 * Split a raw response (everything up to the '>' prompt) into meaningful lines.
 * Drops the echoed command, "SEARCHING...", "BUS INIT: ...OK" and blank lines.
 * Returns { lines, error } where error is the first ELM error text found, or null.
 */
export function cleanResponse(raw, command = '') {
  const cmd = command.replace(/\s+/g, '').toUpperCase();
  const lines = [];
  let error = null;
  for (let line of raw.replace(/>/g, '').split(/[\r\n]+/)) {
    line = line.replace(/\0/g, '').trim();
    if (!line) continue;
    const upper = line.toUpperCase();
    if (cmd && upper.replace(/\s+/g, '') === cmd) continue;
    if (upper.startsWith('SEARCHING')) continue;
    if (upper.startsWith('BUS INIT')) {
      if (upper.includes('ERROR')) error ??= line;
      continue;
    }
    if (upper === '?') {
      error ??= '? (command not understood)';
      continue;
    }
    if (ELM_ERRORS.some((e) => upper.includes(e))) {
      error ??= line;
      continue;
    }
    lines.push(line);
  }
  return { lines, error };
}

/** True for ELM protocol numbers 6-9 and A-C (CAN). ATDPN can prefix "A" for auto. */
export function isCanProtocol(protocol) {
  const p = String(protocol ?? '').toUpperCase().replace(/^A/, '');
  return /^[6-9ABC]$/.test(p);
}

function is29Bit(protocol) {
  const p = String(protocol ?? '').toUpperCase().replace(/^A/, '');
  return p === '7' || p === '9';
}

const HEX_BYTE = /^[0-9A-F]{2}$/i;

/**
 * Turn cleaned lines into frames: [{ ecu, bytes }]. For CAN, bytes start with the ISO-TP PCI
 * byte. For older protocols (J1850, ISO 9141, KWP) bytes exclude the 3-byte header and the
 * trailing checksum. Lines that do not look like hex frames are skipped.
 */
export function parseFrames(lines, protocol) {
  const frames = [];
  for (const line of lines) {
    const tokens = line.trim().split(/\s+/);
    if (!tokens.length) continue;
    if (/^[0-9A-F]{3}$/i.test(tokens[0])) {
      // 11-bit CAN header, e.g. "7E8 06 41 00 BE 3F A8 13 00"
      const bytes = tokens.slice(1);
      if (!bytes.every((t) => HEX_BYTE.test(t))) continue;
      frames.push({ ecu: tokens[0].toUpperCase(), can: true, bytes: bytes.map((t) => parseInt(t, 16)) });
      continue;
    }
    if (!tokens.every((t) => HEX_BYTE.test(t))) continue;
    const bytes = tokens.map((t) => parseInt(t, 16));
    if (isCanProtocol(protocol) && !is29Bit(protocol)) {
      // 11-bit CAN but no header shown: the adapter ignored ATH1. Treat the line as one
      // message with no PCI byte (single-frame replies only).
      frames.push({ ecu: '?', can: false, bytes });
      continue;
    }
    if (is29Bit(protocol)) {
      // 29-bit CAN header, e.g. "18 DA F1 10 06 41 00 ..." -> ECU is the last header byte
      if (bytes.length < 5) continue;
      const ecu = bytes.slice(0, 4).map(hex).join('');
      frames.push({ ecu, can: true, bytes: bytes.slice(4) });
    } else {
      // J1850 / ISO 9141 / KWP: 3 header bytes (priority, target, source) ... checksum
      if (bytes.length < 5) continue;
      frames.push({ ecu: hex(bytes[2]), can: false, bytes: bytes.slice(3, -1) });
    }
  }
  return frames;
}

/**
 * Reassemble frames into messages per ECU (ISO-TP for CAN).
 * Returns { messages, incomplete }: messages is Map<ecu, Array<number[]>> in the order ECUs
 * first answered; incomplete is true when bytes or frames are missing: a frame shorter than
 * its declared length, a multi-frame message cut short, or frames lost from its start or
 * middle. What arrived before the first gap is still in messages, so the caller must say the
 * data is partial. Nothing after a gap is kept: its bytes would be read at the wrong offsets.
 */
export function assembleMessages(frames) {
  const out = new Map();
  // ecu -> { length, data, next: sequence number of the next frame, gap: a frame so far was short }
  const pending = new Map();
  let incomplete = false;
  const push = (ecu, msg) => {
    if (!out.has(ecu)) out.set(ecu, []);
    out.get(ecu).push(msg);
  };
  for (const { ecu, can, bytes } of frames) {
    if (!can) {
      push(ecu, bytes);
      continue;
    }
    if (!bytes.length) continue;
    const type = bytes[0] >> 4;
    if (type === 0) {
      const len = bytes[0] & 0x0f;
      if (bytes.length - 1 < len) incomplete = true;
      push(ecu, bytes.slice(1, 1 + len));
    } else if (type === 1) {
      if (bytes.length < 2 || pending.has(ecu)) incomplete = true; // no length, or the last one never finished
      if (bytes.length < 2) continue;
      const length = ((bytes[0] & 0x0f) << 8) | bytes[1];
      pending.set(ecu, { length, data: bytes.slice(2), next: 1, gap: bytes.length < 8 });
    } else if (type === 2) {
      const p = pending.get(ecu);
      if (!p) {
        incomplete = true; // its first frame is missing, or the message was ended at a gap
        continue;
      }
      if (p.gap || (bytes[0] & 0x0f) !== p.next) {
        // A frame is missing, or the one before lost bytes: end the message at the gap.
        incomplete = true;
        push(ecu, p.data);
        pending.delete(ecu);
        continue;
      }
      p.next = (p.next + 1) & 0x0f;
      p.data.push(...bytes.slice(1));
      p.gap = bytes.length < 8;
      if (p.data.length >= p.length) {
        push(ecu, p.data.slice(0, p.length));
        pending.delete(ecu);
      }
    }
    // type 3 = flow control: ignore
  }
  // A multi-frame message cut short still carries usable data.
  for (const [ecu, p] of pending) push(ecu, p.data);
  return { messages: out, incomplete: incomplete || pending.size > 0 };
}

/** Parse a raw ELM response straight to messages per ECU. incomplete: a message was cut short. */
export function parseResponse(raw, command, protocol) {
  const { lines, error } = cleanResponse(raw, command);
  const { messages, incomplete } = assembleMessages(parseFrames(lines, protocol));
  return { messages, error, lines, incomplete };
}

const requestBytes = (command) => (command.replace(/\s+/g, '').match(/../g) ?? []).map((h) => parseInt(h, 16));

/**
 * True if any message is a positive reply to `command`: its service (and PID, when it has one).
 * Messages that are neither this nor a refusal (see refusalCode) belong to some other request.
 */
export function answersCommand(messages, command) {
  const [service, pid] = requestBytes(command);
  for (const msgs of messages.values()) {
    for (const msg of msgs) {
      if (msg[0] === service + 0x40 && (pid === undefined || msg[1] === pid)) return true;
    }
  }
  return false;
}

/** Refusal codes that only say "this ECU does not have that": service, form or item not supported. */
export const NOT_SUPPORTED_CODES = [0x11, 0x12, 0x31];

/**
 * The response code of an ECU's refusal of `command` ("7F <service> <code>"), or null.
 * 0x78 ("still working, answer follows") is not a refusal. When several ECUs refuse, a code
 * that is more than "not supported" is preferred, since it is the one the user must hear about.
 */
export function refusalCode(messages, command) {
  const [service] = requestBytes(command);
  const codes = [];
  for (const msgs of messages.values()) {
    for (const msg of msgs) {
      if (msg[0] === 0x7f && msg[1] === service && msg.length >= 3 && msg[2] !== 0x78) codes.push(msg[2]);
    }
  }
  return codes.find((c) => !NOT_SUPPORTED_CODES.includes(c)) ?? codes[0] ?? null;
}

/**
 * Extract DTCs from service 03 / 07 / 0A responses.
 * CAN responses carry a count byte after the service byte; older protocols send up to three
 * codes per message with no count. Returns [{ ecu, code }] without duplicates.
 */
export function extractDtcs(messages, serviceResponseByte, protocol) {
  const can = isCanProtocol(protocol);
  const seen = new Set();
  const out = [];
  for (const [ecu, msgs] of messages) {
    for (const msg of msgs) {
      if (msg[0] !== serviceResponseByte) continue;
      const start = can ? 2 : 1;
      for (let i = start; i + 1 < msg.length; i += 2) {
        const code = decodeDtc(msg[i], msg[i + 1]);
        if (!code) continue;
        const key = `${ecu}:${code}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ ecu, code });
      }
    }
  }
  return out;
}

/**
 * Find the data bytes answering service 01 (or 02 with frame number) for `pid`.
 * Returns [{ ecu, data }] where data starts after the PID (and frame) byte.
 */
export function extractPid(messages, service, pid) {
  const responseByte = service + 0x40;
  const skip = service === 0x02 ? 3 : 2;
  const out = [];
  for (const [ecu, msgs] of messages) {
    for (const msg of msgs) {
      if (msg[0] === responseByte && msg[1] === pid && msg.length > skip) {
        out.push({ ecu, data: msg.slice(skip) });
      }
    }
  }
  return out;
}

/** Decode the VIN from service 09 PID 02 messages (CAN single message or 5 legacy messages). */
export function extractVin(messages) {
  for (const [, msgs] of messages) {
    const parts = msgs.filter((m) => m[0] === 0x49 && m[1] === 0x02);
    if (!parts.length) continue;
    let bytes;
    if (parts.length === 1) {
      bytes = parts[0].slice(3); // 49 02 <count> VIN...
    } else {
      bytes = parts.sort((x, y) => x[2] - y[2]).flatMap((m) => m.slice(3));
    }
    const text = String.fromCharCode(...bytes.filter((b) => b >= 0x30 && b <= 0x5a));
    if (text.length >= 17) return text.slice(-17);
    if (text) return text;
  }
  return null;
}

export function hex(n) {
  return n.toString(16).toUpperCase().padStart(2, '0');
}
