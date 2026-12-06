# PLAN.md

This plan is guidance: it never overrides START_HERE.md (dmay728/collaborative-ai) or an owner instruction.

## Project

- **Short name:** OBD
- **Goal:** read OBD-II codes, live data and freeze frame from the owner's Hyper Tough HT500 Bluetooth dongle on his iPhone.
- **Constraints:** no Mac, so no native iOS app: a static web page run in the Bluefy browser (Web Bluetooth), hosted on GitHub Pages from this public repo. No dependencies, no build step; tests run with `npm test` (Node 22+: the test script uses a glob, which Node 20 does not expand). Data class: public code. Logs from the car (VIN, codes) are shared in chat only and never committed; the page keeps its log in the phone's browser storage until the owner taps Clear. Every PR that changes the page bumps `VERSION` (`src/app.js`, `package.json`), so a shared log says which build made it. Live system: GitHub Pages, once the owner enables it; after that, merging to `main` publishes the page, so the owner merges those PRs (START_HERE.md, "Merging", condition 4).
- **Out of scope:** manufacturer-specific (enhanced) codes and modules beyond generic OBD-II; service resets; anything that writes to the car other than clearing codes.
- **Planned by:** Opus 5.5 / high, 2026-12-03; **last re-plan:** 2026-12-06, Fable 5.2 / high (audit before the first push: rows 2, 3a and 3b)

## Sessions

| # | Session | Scope and files | Done when | Model / effort | Delegate | Depends on | Status / PR |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Probe + reader v1 | `index.html`, `src/*`, `test/*`, README, CI. BLE connect and GATT discovery, ELM327 probe, codes (03/07/0A), clear (04), readiness, VIN, live PIDs, freeze frame, shareable log | `npm test` passes; `python3 test/browser/smoke.py` exits 0 (reads codes, live data and freeze frame from a mocked BLE adapter, reports "not ELM327" for a silent one, keeps the log across a reload, and shows a code read with no reply as an error, not as 0 codes) | Opus 5.5 / high; audited on Fable 5.2 / high | none | — | PR open (#1) |
| 2 | Field test | Owner enables Pages, then one trip to the car: (1) close the RepairSolutions2 app; (2) plug in the HT500, key ON; (3) open the page in Bluefy, Connect, pick the dongle (its name may not say HT500); (4) share the log whatever happens, also when everything works; (5) only if the page says "no data service found": connect with the free nRF Connect app and screenshot the dongle's service list. Clearing codes is not part of the test | The owner has shared the log (and the nRF Connect screenshot in case 5). Together they show the GATT table and whether the HT500 answered ELM327 | Owner | none | 1 | todo |
| 3a | Fixes from the field log (if ELM327) | Whatever the log shows breaks on the real adapter or car. If the log shows replies without headers (adapter ignored ATH1), parse its multi-frame form (`0:` / `1:` lines), which today is reported as "not understood". Add the browser smoke test to CI | Owner reads codes and live data on the HT500 without errors | Fable 5.2 / high (each failed pass costs an owner trip to the car: models.yaml frontier tier) | none | 2 | todo |
| 3b | Innova protocol (if not ELM327) | Decide with the owner. Recommended: switch to an ELM327 BLE adapter (about $20-30; row 1 already supports the common ones), because it is a known cost and the page is already built for it. Alternative: decode the RepairSolutions2 traffic from an iPhone Bluetooth capture, which is open-ended and needs Apple's Bluetooth logging profile, a sysdiagnose taken while that app reads codes, and a computer to unpack it (not verified; the owner has no Mac) | Owner's choice recorded here; if decoding, the page reads stored codes over the HT500 | Fable 5.2 / high | none | 2 | todo |

Status values: todo, in progress, PR open (#n), merged (#n), blocked (<why>), re-planned.

## Handoff notes

Newest first.

- **Session 1, audit and push (2026-12-06, Fable 5.2 / high, on the owner's instruction):** audited the plan and the v1 code before the first push. Changed versus the build that was handed over:
  - A failed read is no longer shown as "no codes". Before, a code read that timed out, or that received a late reply to an earlier request, showed 0 codes with no error. The session now checks that each reply answers its request, waits for the line to go quiet after a timeout, retries once when out of step, and reports what is left as an error, including a request the car refuses (`7F`); the page shows `?` for the count. Same for the freeze frame.
  - The log is kept in the phone's browser storage, so a reload or a tapped link does not lose the one thing a trip to the car must bring back.
  - GATT discovery no longer fails if the browser does not report characteristic properties (not known to be needed in Bluefy; untestable here).
  - "No data service found" now says how to get out of it (a scanner app), because a web page cannot list services it did not ask for.
  - Node 22+, not 20+.
  - Rows 3a and 3b re-rated to Fable 5.2 / high (owner decision 2026-12-06; models.yaml v11.21 puts owner-device rows on the frontier tier). Row 2 spells out the trip so one visit to the car is enough in every outcome.
  - Codex review, round 1 (three findings, all fixed): a multi-frame reply cut short is reported as partial instead of passing as the whole list; readings from the previous connection are cleared on reconnect; live data stops instead of hanging the page when every reading is unticked.
  - Codex review, round 2 (three findings, all fixed): a freeze frame whose readings could not all be read says so; its readings come only from the ECU that stored the code; clearing codes removes the freeze frame shown. Same class fixed alongside: readiness is combined across ECUs, the list of live readings reports when it is incomplete, and the car counts as connected only when it answered `0100`.
  - Codex review, round 3 (one finding, fixed): a CAN reply with bytes or frames missing (a short single frame, a lost first or middle frame) is reported as cut short. Truncation on the older, pre-CAN protocols is not detected: their checksum is not checked, because a wrong guess about what the adapter prints would break every read on such a car. Row 3a should check it if the field log shows a pre-CAN car.
  - Codex review, round 4 (three findings, all fixed): nothing after a gap in a multi-frame reply is decoded (shifted bytes had invented codes); a status, readings list or freeze frame with one ECU's reply cut short is an error, not a partial total; a second tap while live data is stopping no longer starts a second polling loop.
  - Codex review, round 5 (one finding, fixed): one ECU's refusal is no longer hidden when another ECU answers. A clear that only some ECUs confirmed is reported as partial, not as "Codes cleared".
  - Open questions: none blocking. Still not verifiable here: real Bluetooth in Bluefy, the HT500 itself, and whether Bluefy's share sheet accepts a long log (Copy and a text box are the fallbacks).
  - Next row's tier (row 2, Owner) still fits.
- **Session 1 (2026-12-03, Opus 5.5 / high):** the HT500's FCC ID (2ABN2-RFBMS02) belongs to an RF-Star CC254x BLE module, so the dongle is Bluetooth LE, which iPhone can reach. Whether its firmware speaks ELM327 is unknown: forum reports conflict. The page therefore probes first and logs the GATT table and every byte. Row 2 decides between 3a and 3b. Not verifiable here: real Bluetooth behaviour in Bluefy and on the HT500. The RF-Star channel guess (write FFE5/FFE9, notify FFE0/FFE4) is unconfirmed; the page listens on every notifying characteristic and logs the GATT table, so the field log settles it. Row 1 was built in a session on the owner's work account, which cannot reach dmay728/obd-reader, and handed to a session on his personal account to push and open the PR.
