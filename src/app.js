// Page wiring: connect over BLE, probe the adapter, then codes / live data / freeze frame / log.

import { BleAdapter, parseUuid } from './ble.js';
import { PromptLink, toHex, toAscii } from './link.js';
import { ObdSession } from './session.js';
import { PIDS, DEFAULT_LIVE, formatValue } from './pids.js';
import { describeDtc } from './dtc.js';

const VERSION = '0.1.0';
const $ = (id) => document.getElementById(id);

const state = {
  units: 'us',
  adapter: null,
  link: null,
  session: null,
  deviceName: null,
  probe: null,
  car: null,
  vin: null,
  supported: [],
  supportedError: null,
  selected: new Set(),
  live: false,
  liveValues: new Map(),
  freeze: null,
  voltage: null,
  busy: false,
};

// ---------- log ----------
const started = Date.now();
const logLines = [];
let logRenderQueued = false;

// The log is the one thing a trip to the car must bring back, so it is also kept in this
// browser's storage: a reload, a tapped link or the app being closed does not lose it.
// This session's lines are saved under LOG_KEY; on the next load they move to LOG_EARLIER_KEY.
const LOG_KEY = 'obd-reader-log';
const LOG_EARLIER_KEY = 'obd-reader-log-earlier';
const LOG_KEEP_HEAD = 300; // connect, GATT table and probe
const LOG_KEEP_TAIL = 1700;
const LOG_KEEP_EARLIER = 4000;
const earlierLines = [];
let logSaved = true;

function saveLog() {
  if (logSaved) return;
  logSaved = true;
  const lines =
    logLines.length > LOG_KEEP_HEAD + LOG_KEEP_TAIL
      ? [...logLines.slice(0, LOG_KEEP_HEAD), '(… lines left out …)', ...logLines.slice(-LOG_KEEP_TAIL)]
      : logLines;
  try {
    localStorage.setItem(LOG_KEY, lines.join('\n'));
  } catch {
    /* storage full or not allowed: the log still lives in memory */
  }
}

function restoreLog() {
  try {
    const before = [localStorage.getItem(LOG_EARLIER_KEY), localStorage.getItem(LOG_KEY)].filter(Boolean).join('\n');
    if (!before) return;
    earlierLines.push(...before.split('\n').slice(-LOG_KEEP_EARLIER), '--- page reloaded: the lines above are from an earlier session ---');
    localStorage.setItem(LOG_EARLIER_KEY, earlierLines.join('\n'));
    localStorage.removeItem(LOG_KEY);
  } catch {
    /* storage not allowed */
  }
}

function forgetLog() {
  logLines.length = 0;
  earlierLines.length = 0;
  try {
    localStorage.removeItem(LOG_KEY);
    localStorage.removeItem(LOG_EARLIER_KEY);
  } catch {
    /* storage not allowed */
  }
}

function log(text) {
  const t = ((Date.now() - started) / 1000).toFixed(3).padStart(8);
  logLines.push(`${t}  ${text}`);
  logSaved = false;
  if (logLines.length > 20000) logLines.splice(LOG_KEEP_HEAD, logLines.length - 20000);
  if (!logRenderQueued) {
    logRenderQueued = true;
    requestAnimationFrame(() => {
      logRenderQueued = false;
      const el = $('log');
      const shown = logLines.length >= 400 ? logLines : earlierLines.concat(logLines);
      el.textContent = shown.slice(-400).join('\n');
      el.scrollTop = el.scrollHeight;
    });
  }
}

function logBytes(prefix, bytes) {
  log(`${prefix} | ${toHex(bytes)} | ${toAscii(bytes)}`);
}

function report() {
  const head = [
    `OBD Reader ${VERSION} log, ${new Date().toISOString()}`,
    `Browser: ${navigator.userAgent}`,
    `Device: ${state.deviceName ?? '-'}`,
    `Device info: ${JSON.stringify(state.adapter?.info ?? {})}`,
    `GATT: ${JSON.stringify(state.adapter?.gattTable ?? [])}`,
    `ELM327: ${state.probe ? (state.probe.isElm ? `yes (${state.probe.id})` : `no (reply: ${JSON.stringify(state.probe.id)})`) : '-'}`,
    `Car: ${state.car ? JSON.stringify(state.car) : '-'}`,
    '',
  ];
  return head.concat(earlierLines, logLines).join('\n');
}

// ---------- status & busy ----------
function setStatus(text, error = false) {
  const el = $('status');
  el.textContent = text;
  el.classList.toggle('error', error);
}

function updateButtons() {
  const connected = !!state.adapter?.connected;
  const carReady = connected && !!state.probe?.isElm && !!state.car?.ok;
  const idle = !state.busy;
  $('btn-connect').hidden = connected;
  $('btn-connect').disabled = !idle || !BleAdapter.available();
  $('btn-disconnect').hidden = !connected;
  for (const id of ['btn-read', 'btn-clear', 'btn-freeze']) $(id).disabled = !(carReady && idle);
  $('btn-live').disabled = !(carReady && (idle || state.live));
  $('btn-car').disabled = !idle;
  $('btn-send').disabled = !(connected && idle);
  $('car-retry-row').hidden = !(connected && state.probe?.isElm && state.car && !state.car.ok);
  const pill = $('conn');
  pill.textContent = connected ? (carReady ? 'Car connected' : 'Adapter connected') : 'Not connected';
  pill.classList.toggle('on', connected);
}

async function run(label, fn) {
  if (state.busy) return;
  state.busy = true;
  updateButtons();
  setStatus(`${label}…`);
  try {
    await fn();
  } catch (e) {
    if (e?.name === 'NotFoundError') setStatus('No adapter chosen. Tap Connect and pick it from the list.', true);
    else setStatus(`${label} failed: ${e?.message ?? e}`, true);
    log(`ERROR during ${label}: ${e?.stack ?? e}`);
  } finally {
    state.busy = false;
    updateButtons();
  }
}

// ---------- connect & probe ----------
async function connect() {
  stopLive();
  await run('Connecting', async () => {
    const extra = $('extra-uuids')
      .value.split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => {
        const u = parseUuid(s);
        if (u === null) throw new Error(`"${s}" is not a valid service UUID`);
        return u;
      });
    const adapter = new BleAdapter({
      onBytes: (bytes, label) => {
        logBytes(`RX ${label}`, bytes);
        state.link?.receive(bytes);
      },
      onDisconnect: () => {
        log('Adapter disconnected');
        stopLive();
        setStatus('Adapter disconnected. Tap Connect to reconnect.', true);
        updateButtons();
      },
      log,
    });
    state.adapter = adapter;
    resetReadings();
    const info = await adapter.connect(extra);
    state.deviceName = info.name;
    state.link = new PromptLink((b) => adapter.write(b), {
      log: (e) => {
        if (e.dir === 'tx') logBytes(`TX ${JSON.stringify(e.text)}`, e.bytes);
      },
    });
    state.session = new ObdSession(state.link);
    $('adapter-card').hidden = false;
    renderAdapter();
    updateButtons();

    setStatus('Checking what the adapter speaks…');
    state.probe = await state.session.probe();
    log(`Probe: ${state.probe.isElm ? `ELM327 compatible (${state.probe.id})` : `not ELM327 (reply ${JSON.stringify(state.probe.id)})`}`);
    log(`Bytes received from adapter so far: ${state.link.bytesReceived}`);
    renderAdapter();
    if (!state.probe.isElm) {
      $('not-elm').hidden = false;
      setStatus('The adapter is connected but does not speak ELM327. Share the log (Log tab).', true);
      selectTab('log');
      return;
    }
    $('not-elm').hidden = true;
    state.voltage = await state.session.voltage();
    renderAdapter();
    await connectCar();
  });
}

/** Forget everything read over the previous connection, on screen too: it may be another car's. */
function resetReadings() {
  state.probe = state.car = state.vin = state.voltage = state.freeze = state.deviceName = null;
  $('adapter-card').hidden = true;
  state.supported = [];
  state.supportedError = null;
  state.selected = new Set();
  state.liveValues.clear();
  $('not-elm').hidden = true;
  $('mil-line').textContent = 'Connect to read codes.';
  $('mil-line').className = 'muted';
  for (const id of ['codes', 'readiness', 'freeze', 'live-table', 'live-rate']) $(id).textContent = '';
  $('live-choices').innerHTML = '<span class="muted">Connect to the car first.</span>';
  $('clear-confirm').hidden = true;
}

async function connectCar() {
  setStatus('Connecting to the car (this can take up to 20 seconds)…');
  state.car = await state.session.connectVehicle();
  log(`Car: ${JSON.stringify(state.car)}`);
  renderAdapter();
  if (!state.car.ok) {
    setStatus(`The car didn't answer (${state.car.error ?? 'no reply'}). Is the key ON? Then tap Retry.`, true);
    return;
  }
  updateButtons();
  state.vin = await state.session.vin();
  renderAdapter();
  await readCodes();
  const live = await state.session.supported();
  state.supported = live.pids;
  state.supportedError = live.error;
  log(`Supported live PIDs: ${state.supported.map((p) => p.toString(16).padStart(2, '0')).join(' ')}${live.error ? ` (list may be incomplete: ${live.error})` : ''}`);
  state.selected = new Set(DEFAULT_LIVE.filter((p) => state.supported.includes(p)));
  renderLiveChoices();
  setStatus('Connected to the car.');
}

function renderAdapter() {
  const rows = [];
  const add = (k, v) => v && rows.push(`<dt>${k}</dt><dd>${escape(v)}</dd>`);
  add('Adapter', state.deviceName ?? '(no name)');
  const info = state.adapter?.info ?? {};
  add('Made by', [info.Manufacturer, info.Model].filter(Boolean).join(' '));
  add('Firmware', info['Firmware rev'] || info['Software rev']);
  if (state.probe) add('ELM327', state.probe.isElm ? `Yes, ${state.probe.id}` : 'No');
  add('Battery', state.voltage);
  if (state.car) add('Protocol', state.car.ok ? state.car.protocolName : `Not connected (${state.car.error ?? 'no reply'})`);
  if (state.car?.ok) add('ECUs', state.car.ecus.join(', '));
  add('VIN', state.vin);
  $('adapter-info').innerHTML = rows.join('');
}

// ---------- codes ----------
async function readCodes() {
  const status = await state.session.status();
  const codes = await state.session.readCodes();
  renderCodes(status, codes);
}

function renderCodes(status, codes) {
  const mil = $('mil-line');
  if (status.error) {
    mil.textContent = `Couldn't read the check engine light status (${status.error}).`;
    mil.className = 'muted';
  } else {
    mil.innerHTML = `Check engine light: <span class="mil ${status.milOn ? 'on' : 'off'}">${status.milOn ? 'ON' : 'off'}</span> · ${status.dtcCount} stored code${status.dtcCount === 1 ? '' : 's'} reported`;
    mil.className = '';
  }
  const kinds = [
    ['stored', 'Stored codes', 'Confirmed faults. These turn the check engine light on.'],
    ['pending', 'Pending codes', 'Seen once; will become stored if the fault repeats.'],
    ['permanent', 'Permanent codes', 'Only the car can clear these, after it confirms the repair.'],
  ];
  let html = '';
  for (const [kind, title, help] of kinds) {
    const r = codes[kind];
    // A read that failed has no count ("0" would say the car is clean), and one that was cut
    // short has at least the codes that arrived.
    const count = !r.supported ? '–' : !r.error ? r.codes.length : r.codes.length ? `${r.codes.length}+` : '?';
    html += `<h2 style="margin-top:14px">${title} (${count})</h2><p class="muted" style="margin:0">${help}</p>`;
    if (!r.supported) html += '<p class="muted">Not supported by this car.</p>';
    else if (r.error) {
      const what = r.codes.length ? 'This list may be incomplete' : 'Could not read these codes';
      html += `<p class="read-error">${what}: ${escape(r.error)}. Tap Read codes to try again.</p>`;
    }
    if (r.codes.length) {
      html += '<ul class="codes">';
      for (const { ecu, code } of r.codes) {
        const d = describeDtc(code);
        const q = encodeURIComponent(`${code} code`);
        html += `<li><a class="code" href="https://www.google.com/search?q=${q}" target="_blank" rel="noopener">${code}</a><span class="ecu">ECU ${escape(ecu)}</span><span class="desc ${d.generic ? '' : 'category'}">${escape(d.text)}</span></li>`;
      }
      html += '</ul>';
    }
  }
  $('codes').innerHTML = html;

  if (!status.error && status.monitors?.length) {
    const items = status.monitors
      .map((m) => `<tr><td>${escape(m.name)}</td><td class="v ${m.ready ? 'ready' : 'notready'}">${m.ready ? 'Ready' : 'Not ready'}</td></tr>`)
      .join('');
    $('readiness').innerHTML = `<h2 style="margin-top:14px">Readiness monitors</h2><p class="muted" style="margin:0">Emissions self-tests. "Not ready" usually means not run since codes were last cleared.</p><table>${items}</table>`;
  } else {
    $('readiness').innerHTML = '';
  }
}

async function clearCodes() {
  $('clear-confirm').hidden = true;
  await run('Clearing codes', async () => {
    const r = await state.session.clearCodes();
    log(`Clear: ${JSON.stringify(r)}`);
    if (!r.ok && !r.partial) throw new Error(r.error ?? 'the car did not confirm');
    // A clear also erases the freeze frame, so the one read earlier may no longer be stored.
    state.freeze = null;
    $('freeze').innerHTML = `<p class="muted">The codes were cleared${r.partial ? ' in part' : ''}, which also erases the freeze frame. Read it again to see what is stored now.</p>`;
    await readCodes();
    if (r.partial) setStatus(`Not everything was cleared: ${r.error}. The codes below are what the car reports now.`, true);
    else setStatus('Codes cleared.');
  });
}

// ---------- live data ----------
function renderLiveChoices() {
  const pids = state.supported.filter((p) => PIDS[p]);
  // A list that could not be read (in full) is not the same as a car that offers nothing more.
  const gap = state.supportedError
    ? `<span class="read-error" style="grid-column:1/-1">The list of readings ${pids.length ? 'may be incomplete' : 'could not be read'}: ${escape(state.supportedError)}. Disconnect and connect again to retry.</span>`
    : '';
  if (!pids.length) {
    $('live-choices').innerHTML = gap || '<span class="muted">The car reported no live readings this page knows.</span>';
    return;
  }
  $('live-choices').innerHTML =
    pids
      .map((p) => `<label><input type="checkbox" data-pid="${p}" ${state.selected.has(p) ? 'checked' : ''}> ${escape(PIDS[p].name)}</label>`)
      .join('') + gap;
  renderLiveTable();
}

function renderLiveTable() {
  const rows = [...state.selected]
    .sort((a, b) => DEFAULT_LIVE.indexOf(a) - DEFAULT_LIVE.indexOf(b) || a - b)
    .map((p) => {
      const v = state.liveValues.get(p);
      const shown = v === undefined ? '–' : v === null ? 'no reply' : formatValue(v, PIDS[p].unit, state.units);
      return `<tr><td>${escape(PIDS[p].name)}</td><td class="v">${escape(shown)}</td></tr>`;
    });
  $('live-table').innerHTML = rows.join('');
}

async function toggleLive() {
  if (state.live) {
    stopLive();
    updateButtons(); // disabled until the running loop has finished its last request
    return;
  }
  if (state.busy) return; // the previous run is still finishing: a second loop must not start
  if (!state.selected.size) {
    setStatus('Choose at least one reading under "Choose readings".', true);
    return;
  }
  state.live = true;
  state.busy = true;
  $('btn-live').textContent = 'Stop live data';
  updateButtons();
  setStatus('Live data running.');
  try {
    while (state.live && state.adapter?.connected) {
      if (!state.selected.size) {
        // Nothing left to ask for: without this the loop would spin without ever yielding.
        setStatus('Live data stopped: no readings are chosen.');
        break;
      }
      const t = Date.now();
      for (const pid of [...state.selected]) {
        if (!state.live) break;
        const r = await state.session.readPid(pid);
        state.liveValues.set(pid, r ? r.value : null);
        renderLiveTable();
      }
      const secs = (Date.now() - t) / 1000;
      $('live-rate').textContent = `Updating every ${secs.toFixed(1)} s`;
    }
  } catch (e) {
    setStatus(`Live data stopped: ${e.message}`, true);
    log(`ERROR in live data: ${e.stack ?? e}`);
  } finally {
    state.live = false;
    state.busy = false;
    $('btn-live').textContent = 'Start live data';
    updateButtons();
  }
}

function stopLive() {
  state.live = false;
}

// ---------- freeze frame ----------
async function readFreeze() {
  await run('Reading freeze frame', async () => {
    state.freeze = await state.session.freezeFrame();
    log(`Freeze frame: ${JSON.stringify(state.freeze)}`);
    renderFreeze();
    setStatus(state.freeze.error ? 'Freeze frame read, but not all of it.' : 'Freeze frame read.');
  });
}

function renderFreeze() {
  const f = state.freeze;
  if (!f) return;
  if (!f.code) {
    $('freeze').innerHTML = f.error
      ? `<p class="read-error">Could not read the freeze frame: ${escape(f.error)}. Tap Read freeze frame to try again.</p>`
      : '<p>No freeze frame stored. There may be no confirmed code, or the codes were cleared.</p>';
    return;
  }
  const d = describeDtc(f.code);
  const rows = f.values
    .map((v) => `<tr><td>${escape(v.name)}</td><td class="v">${escape(formatValue(v.value, v.unit, state.units))}</td></tr>`)
    .join('');
  const gap = f.error
    ? `<p class="read-error">This snapshot is incomplete: ${escape(f.error)}. Tap Read freeze frame to try again.</p>`
    : '';
  const others = f.others.length
    ? `<p class="muted">Not shown: ${f.others.map((o) => `ECU ${escape(o.ecu)} also saved a freeze frame, for ${o.code}`).join('; ')}.</p>`
    : '';
  $('freeze').innerHTML = `<p>Saved by ECU ${escape(f.ecu)} when <span class="code">${f.code}</span> set: ${escape(d.text)}</p>${gap}<table>${rows}</table>${others}`;
}

// ---------- log tab ----------
async function shareLog() {
  const text = report();
  if (navigator.share) {
    try {
      await navigator.share({ title: 'OBD Reader log', text });
      return;
    } catch (e) {
      if (e?.name === 'AbortError') return;
    }
  }
  copyLog(text);
}

async function copyLog(text = report()) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('Log copied. Paste it into your chat with Claude.');
      return;
    } catch {
      /* fall through to manual copy */
    }
  }
  const ta = $('log-export');
  ta.value = text;
  ta.hidden = false;
  ta.focus();
  ta.select();
  setStatus('Select all the text in the box and copy it.');
}

async function sendManual() {
  const mode = $('cmd-mode').value;
  const text = $('cmd').value.trim();
  if (!text) return;
  await run(`Sending ${text}`, async () => {
    if (mode === 'hex') {
      const clean = text.replace(/[^0-9a-f]/gi, '');
      if (!clean || clean.length % 2) throw new Error('Enter whole bytes in hex, e.g. "01 0C" or "AA55"');
      const bytes = new Uint8Array(clean.match(/../g).map((h) => parseInt(h, 16)));
      logBytes('TX raw', bytes);
      await state.adapter.write(bytes);
      await new Promise((r) => setTimeout(r, 1500)); // give the adapter time to answer
    } else {
      const r = await state.link.command(text, 5000);
      log(`Reply to ${JSON.stringify(text)}${r.timedOut ? ' (timed out, no ">" prompt)' : ''}: ${JSON.stringify(r.text)}`);
    }
    setStatus('Sent. See the log below.');
  });
}

// ---------- misc ----------
function selectTab(name) {
  for (const b of document.querySelectorAll('#tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
  for (const s of document.querySelectorAll('.tab')) s.hidden = s.id !== `tab-${name}`;
}

function escape(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function init() {
  $('version').textContent = VERSION;
  if (!BleAdapter.available()) {
    $('no-ble').hidden = false;
    $('btn-connect').disabled = true;
    setStatus("This browser can't use Bluetooth. Open the page in Bluefy (iPhone) or Chrome.", true);
  }
  $('btn-connect').onclick = connect;
  $('btn-disconnect').onclick = () => {
    stopLive();
    state.adapter?.disconnect();
  };
  $('btn-car').onclick = () => run('Connecting to the car', connectCar);
  $('btn-read').onclick = () =>
    run('Reading codes', async () => {
      await readCodes();
      setStatus('Codes read.');
    });
  $('btn-clear').onclick = () => {
    $('clear-confirm').hidden = false;
  };
  $('btn-clear-no').onclick = () => {
    $('clear-confirm').hidden = true;
  };
  $('btn-clear-yes').onclick = clearCodes;
  $('btn-live').onclick = toggleLive;
  $('btn-freeze').onclick = readFreeze;
  $('btn-share').onclick = shareLog;
  $('btn-copy').onclick = () => copyLog();
  $('btn-log-clear').onclick = () => {
    forgetLog();
    $('log').textContent = '';
    $('log-export').hidden = true;
  };
  $('btn-send').onclick = sendManual;
  $('btn-units').onclick = () => {
    state.units = state.units === 'us' ? 'metric' : 'us';
    $('btn-units').textContent = state.units === 'us' ? 'US units' : 'Metric';
    renderLiveTable();
    renderFreeze();
  };
  $('live-choices').addEventListener('change', (e) => {
    const pid = Number(e.target.dataset.pid);
    if (e.target.checked) state.selected.add(pid);
    else {
      state.selected.delete(pid);
      state.liveValues.delete(pid);
    }
    renderLiveTable();
  });
  for (const b of document.querySelectorAll('#tabs button')) b.onclick = () => selectTab(b.dataset.tab);
  restoreLog();
  setInterval(saveLog, 5000);
  addEventListener('pagehide', saveLog);
  document.addEventListener('visibilitychange', () => document.hidden && saveLog());
  log(`OBD Reader ${VERSION} loaded. ${BleAdapter.available() ? 'Web Bluetooth available.' : 'No Web Bluetooth.'}`);
  updateButtons();
}

init();
