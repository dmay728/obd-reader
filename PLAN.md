# PLAN.md

This plan is guidance: it never overrides START_HERE.md (dmay728/collaborative-ai) or an owner instruction.

## Project

- **Short name:** OBD
- **Goal:** read OBD-II codes, live data and freeze frame from the owner's Hyper Tough HT500 Bluetooth dongle on his iPhone.
- **Constraints:** no Mac, so no native iOS app: a static web page run in the Bluefy browser (Web Bluetooth), hosted on GitHub Pages from this public repo. No dependencies, no build step; tests run with `npm test` (Node 20+). Data class: public code. Logs from the car (VIN, codes) are shared in chat only and never committed. Live system: GitHub Pages, once the owner enables it; after that, merging to `main` publishes the page, so the owner merges those PRs (START_HERE.md, "Merging", condition 4).
- **Out of scope:** manufacturer-specific (enhanced) codes and modules beyond generic OBD-II; service resets; anything that writes to the car other than clearing codes.
- **Planned by:** Opus 5.5 / high, 2026-12-03; **last re-plan:** none

## Sessions

| # | Session | Scope and files | Done when | Model / effort | Delegate | Depends on | Status / PR |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Probe + reader v1 | `index.html`, `src/*`, `test/*`, README, CI. BLE connect and GATT discovery, ELM327 probe, codes (03/07/0A), clear (04), readiness, VIN, live PIDs, freeze frame, shareable log | `npm test` passes; `python3 test/browser/smoke.py` exits 0 (reads codes, live data and freeze frame from a mocked BLE adapter, and reports "not ELM327" for a silent one) | Opus 5.5 / high | none | — | PR open |
| 2 | Field test | Owner enables Pages, runs the page in Bluefy with the HT500 in the car, shares the log | Log shows the GATT table and whether the HT500 answered ELM327 | Owner | none | 1 | todo |
| 3a | Fixes from the field log (if ELM327) | Whatever the log shows breaks on the real adapter or car | Owner reads codes and live data on the HT500 without errors | Opus 5.5 / max (each failed pass costs an owner trip to the car) | none | 2 | todo |
| 3b | Innova protocol (if not ELM327) | Decide with the owner: decode the RepairSolutions2 traffic from an iPhone Bluetooth capture, or switch to an ELM327 BLE adapter (row 1 already supports one) | Owner's choice recorded here; if decoding, the page reads stored codes over the HT500 | Opus 5.5 / max | none | 2 | todo |

Status values: todo, in progress, PR open (#n), merged (#n), blocked (<why>), re-planned.

## Handoff notes

Newest first.

- **Session 1 (2026-12-03, Opus 5.5 / high):** the HT500's FCC ID (2ABN2-RFBMS02) belongs to an RF-Star CC254x BLE module, so the dongle is Bluetooth LE, which iPhone can reach. Whether its firmware speaks ELM327 is unknown: forum reports conflict. The page therefore probes first and logs the GATT table and every byte. Row 2 decides between 3a and 3b. Not verifiable here: real Bluetooth behaviour in Bluefy and on the HT500. The RF-Star channel guess (write FFE5/FFE9, notify FFE0/FFE4) is unconfirmed; the page listens on every notifying characteristic and logs the GATT table, so the field log settles it. Row 1 was built in a session on the owner's work account, which cannot reach dmay728/obd-reader, and handed to a session on his personal account to push and open the PR.
