# OBD Reader

A one-page OBD-II reader for an iPhone, built for the Hyper Tough HT500 Bluetooth dongle (and any ELM327-compatible Bluetooth LE adapter). The page talks to the adapter over Web Bluetooth, which works in the free **Bluefy** browser on iPhone and in Chrome on Android, Windows and Mac. Safari can't run it.

What it does:

- **Probe:** lists the adapter's Bluetooth services and checks whether it answers standard ELM327 commands. Everything is logged so the log can be shared.
- **Codes:** check engine light status, stored, pending and permanent codes with generic descriptions, readiness monitors, and clear codes (with a confirmation step).
- **Live data:** RPM, speed, temperatures, fuel trims, load, MAF and every other supported reading the page knows, in US or metric units.
- **Freeze frame:** the code that stored it and the engine conditions at that moment.

## Using it on iPhone

1. Install **Bluefy – Web BLE Browser** from the App Store.
2. Plug the HT500 into the car's OBD port (under the dash, driver's side) and turn the key to ON.
3. In Bluefy, open the page: `https://dmay728.github.io/obd-reader/`
4. Tap **Connect adapter** and pick the HT500 from the list.

If the page says the adapter doesn't speak ELM327, open the **Log** tab, tap **Share log** and send the log to Claude. The HT500 is built for Innova's RepairSolutions2 app and may use Innova's own protocol; the log shows what it offers.

Clearing codes also erases the freeze frame and resets the readiness monitors, so the car can fail an emissions inspection until it has been driven enough to set them again.

## How it works

| File | Role |
| --- | --- |
| `index.html` | Page layout and styles |
| `src/app.js` | UI wiring |
| `src/ble.js` | Web Bluetooth: finds the adapter's write and notify characteristics |
| `src/link.js` | Sends a command and waits for the ELM327 `>` prompt |
| `src/session.js` | OBD-II services: probe, codes, clear, VIN, live PIDs, freeze frame |
| `src/elm.js` | Parses ELM327 replies (11-bit and 29-bit CAN, J1850, ISO 9141, KWP), ISO-TP reassembly |
| `src/pids.js` | PID formulas (SAE J1979) and unit conversion |
| `src/dtc.js` | Code decoding and generic descriptions |

## Development

Node 20 or newer, no dependencies:

```
npm test
```

The tests include a simulated ELM327 adapter on a CAN car. A browser smoke test drives the whole page against a fake Bluetooth adapter (needs Python Playwright and Chromium, or `CHROME_PATH` set to Chrome):

```
python3 test/browser/smoke.py
```

Real Bluetooth can only be tested on a phone with the adapter.
