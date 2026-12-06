// Web Bluetooth glue for BLE OBD adapters (runs in Bluefy on iPhone, or Chrome on Android/desktop).
// Finds the adapter's serial-style write and notify characteristics without knowing them ahead.

// Services that BLE serial bridges and OBD adapters commonly use. Web Bluetooth only lets a page
// see services it lists here, so the list is broad; more can be added from the page.
export const SERVICE_CANDIDATES = [
  0xffe0, // HM-10 / CC254x bridges (RF-Star notify side)
  0xffe5, // RF-Star CC254x write side
  0xfff0, // many ELM327 BLE clones, CC254x bridges
  0xffb0,
  0xffc0,
  0xffd0,
  0x18f0, // ELM327 BLE adapters (e.g. Vgate iCar Pro BLE)
  0xfee7,
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e', // Nordic UART
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // Microchip transparent UART
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // some ELM327 BLE adapters
  0x180a, // Device Information
  0x180f, // Battery
];

const STANDARD = new Set(['1800', '1801', '180a', '180f']);
const DEVICE_INFO = [
  [0x2a29, 'Manufacturer'],
  [0x2a24, 'Model'],
  [0x2a27, 'Hardware rev'],
  [0x2a26, 'Firmware rev'],
  [0x2a28, 'Software rev'],
];

/** Short form of a UUID: "ffe0" for 16-bit Bluetooth base UUIDs, else the full string. */
export function shortUuid(uuid) {
  const m = /^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/i.exec(uuid);
  return m ? m[1].toLowerCase() : uuid.toLowerCase();
}

/** Parse a user-entered UUID ("FFE0", "0xffe0" or 128-bit). Returns null if invalid. */
export function parseUuid(text) {
  const t = text.trim().toLowerCase().replace(/^0x/, '');
  if (/^[0-9a-f]{4}$/.test(t)) return parseInt(t, 16);
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(t)) return t;
  return null;
}

// Known serial channels, most specific first. Writing ELM327 commands into some other
// writable characteristic (for example a BLE module's settings) could reconfigure the module,
// so known pairs win over guessing.
const KNOWN_WRITE = [
  ['18f0', '2af1', 'ELM327 BLE (18F0)'],
  ['e7810a71-73ae-499d-8c15-faa9aef0c3f2', 'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f', 'ELM327 BLE (E781)'],
  ['ffe5', 'ffe9', 'RF-Star CC254x transparent UART'],
  ['ffe0', 'ffe1', 'HM-10 style UART'],
  ['fff0', 'fff2', 'FFF0 UART (common ELM327 BLE clones)'],
  ['6e400001-b5a3-f393-e0a9-e50e24dcca9e', '6e400002-b5a3-f393-e0a9-e50e24dcca9e', 'Nordic UART'],
  ['49535343-fe7d-4ae5-8fa9-9fafd205e455', '49535343-8841-43f4-a8d4-ecbe34729bb3', 'Microchip transparent UART'],
];

/**
 * Pick the characteristic to write commands to. services: [{ uuid (short), chars: [characteristic] }].
 * Returns { service, char, reason } or null.
 */
export function chooseWriteCharacteristic(services) {
  // A browser may not report properties at all; a known channel is then trusted by its UUID.
  const canWrite = (c) => c.properties?.write || c.properties?.writeWithoutResponse;
  const canNotify = (c) => c.properties?.notify || c.properties?.indicate;
  for (const [svc, chr, name] of KNOWN_WRITE) {
    const s = services.find((x) => x.uuid === svc);
    const c = s?.chars.find((x) => shortUuid(x.uuid) === chr && (canWrite(x) || !x.properties));
    if (c) return { service: svc, char: c, reason: name };
  }
  // Unknown layout: a service with both a writable and a notifying characteristic, else any writable one.
  const pick = (s) => s.chars.find((c) => c.properties?.writeWithoutResponse) ?? s.chars.find(canWrite);
  const both = services.find((s) => s.chars.some(canWrite) && s.chars.some(canNotify));
  if (both) return { service: both.uuid, char: pick(both), reason: 'guessed: service with write and notify' };
  const any = services.find((s) => s.chars.some(canWrite));
  return any ? { service: any.uuid, char: pick(any), reason: 'guessed: first writable characteristic' } : null;
}

function props(c) {
  const p = c.properties;
  if (!p) return ['properties not reported'];
  return ['read', 'write', 'writeWithoutResponse', 'notify', 'indicate'].filter((k) => p[k]);
}

export class BleAdapter {
  constructor({ onBytes, onDisconnect, log }) {
    this.onBytes = onBytes;
    this.onDisconnect = onDisconnect;
    this.log = log;
    this.device = null;
    this.writeChar = null;
    this.gattTable = [];
    this.info = {};
  }

  static available() {
    return typeof navigator !== 'undefined' && !!navigator.bluetooth;
  }

  async connect(extraServices = []) {
    const optionalServices = [...SERVICE_CANDIDATES, ...extraServices];
    this.device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices });
    this.log(`Chosen device: "${this.device.name ?? '(no name)'}" id=${this.device.id}`);
    this.device.addEventListener('gattserverdisconnected', () => this.onDisconnect?.());
    const server = await this.device.gatt.connect();
    this.log('GATT connected');

    let services;
    try {
      services = await server.getPrimaryServices();
    } catch (e) {
      this.log(`getPrimaryServices() failed (${e.message}); trying each candidate`);
      services = [];
      for (const uuid of optionalServices) {
        try {
          services.push(await server.getPrimaryService(uuid));
        } catch {
          /* not present */
        }
      }
    }

    this.gattTable = [];
    const candidates = [];
    for (const service of services) {
      const sUuid = shortUuid(service.uuid);
      let chars = [];
      try {
        chars = await service.getCharacteristics();
      } catch (e) {
        this.log(`Service ${sUuid}: getCharacteristics failed: ${e.message}`);
      }
      const entry = { service: sUuid, characteristics: chars.map((c) => ({ uuid: shortUuid(c.uuid), props: props(c) })) };
      this.gattTable.push(entry);
      this.log(`Service ${sUuid}: ${entry.characteristics.map((c) => `${c.uuid} [${c.props.join(',')}]`).join('  ') || '(none)'}`);
      if (sUuid === '180a') await this.#readDeviceInfo(service);
      if (!STANDARD.has(sUuid)) candidates.push({ sUuid, chars });
    }
    if (!candidates.length) {
      throw new Error(
        'No data service found. A web page only sees the Bluetooth services it asks for by UUID, and this adapter uses one the page does not list. Read its service UUIDs with a free scanner app (nRF Connect or LightBlue), add them under "Advanced" and reconnect.',
      );
    }

    const choice = chooseWriteCharacteristic(candidates.map((c) => ({ uuid: c.sUuid, chars: c.chars })));
    if (!choice) throw new Error('Found the adapter, but no characteristic is known to accept writes. Share the log (Log tab).');
    this.writeChar = choice.char;
    this.log(`Write characteristic: ${choice.service}/${shortUuid(choice.char.uuid)} (${choice.reason})`);

    // Listen on every notifying characteristic outside the standard services, so nothing the
    // adapter sends is missed while we learn which one carries replies.
    for (const { sUuid, chars } of candidates) {
      for (const c of chars.filter((c) => !c.properties || c.properties.notify || c.properties.indicate)) {
        try {
          await c.startNotifications();
          const label = `${sUuid}/${shortUuid(c.uuid)}`;
          c.addEventListener('characteristicvaluechanged', (ev) => {
            const v = ev.target.value;
            this.onBytes(new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)), label);
          });
          this.log(`Listening on ${label}`);
        } catch (e) {
          this.log(`Could not listen on ${sUuid}/${shortUuid(c.uuid)}: ${e.message}`);
        }
      }
    }
    return { name: this.device.name, info: this.info, gatt: this.gattTable };
  }

  async #readDeviceInfo(service) {
    const dec = new TextDecoder();
    for (const [uuid, label] of DEVICE_INFO) {
      try {
        const c = await service.getCharacteristic(uuid);
        const v = await c.readValue();
        this.info[label] = dec.decode(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)).replace(/\0/g, '').trim();
        this.log(`${label}: ${this.info[label]}`);
      } catch {
        /* characteristic absent or not readable */
      }
    }
  }

  async write(bytes) {
    const c = this.writeChar;
    if (!c) throw new Error('Not connected');
    if (c.properties?.writeWithoutResponse && c.writeValueWithoutResponse) return c.writeValueWithoutResponse(bytes);
    if (c.writeValueWithResponse) return c.writeValueWithResponse(bytes);
    return c.writeValue(bytes);
  }

  disconnect() {
    if (this.device?.gatt?.connected) this.device.gatt.disconnect();
  }

  get connected() {
    return !!this.device?.gatt?.connected;
  }
}
