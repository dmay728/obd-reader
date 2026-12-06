"""Browser smoke test: loads the page in headless Chromium with a fake BLE adapter
(test/browser/mock-ble.js) and drives connect, codes, live data, freeze frame and clear,
then checks the "not ELM327" path with a silent adapter, that the log survives a reload,
and that a code read with no reply is shown as an error rather than as "0 codes".

Usage: python3 test/browser/smoke.py   (needs: pip install playwright; playwright install chromium,
or set CHROME_PATH to an installed Chrome). Screenshots go to the system temp folder.
"""
import functools, http.server, json, os, pathlib, sys, tempfile, threading
from playwright.sync_api import sync_playwright

HERE = pathlib.Path(__file__).resolve().parent
ROOT = str(HERE.parent.parent)
OUT = pathlib.Path(tempfile.gettempdir())


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=ROOT))
PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
mock = (HERE / 'mock-ble.js').read_text()
errors = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME_PATH') or None)
    for kind in ['elm', 'silent', 'no-reply-to-03']:
        page = b.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        page.on('console', lambda m: m.type == 'error' and errors.append(m.text))
        page.on('pageerror', lambda e: errors.append(str(e)))
        drop = ['03', '020400'] if kind == 'no-reply-to-03' else []
        mock_kind = 'silent' if kind == 'silent' else 'elm'
        page.add_init_script(f"window.__MOCK_KIND = {json.dumps(mock_kind)}; window.__MOCK_DROP = {json.dumps(drop)};\n" + mock)
        page.goto(f'http://127.0.0.1:{PORT}/index.html')
        page.click('#btn-connect')
        if kind == 'no-reply-to-03':
            page.wait_for_function("document.getElementById('status').textContent.includes('Connected to the car')", timeout=60000)
            codes = page.inner_text('#codes')
            print('no reply to 03:', codes.replace('\n', ' | ')[:200])
            if 'Stored codes (?)' not in codes or 'Could not read these codes' not in codes:
                errors.append('a stored-code read with no reply was not shown as an error')
            if 'Pending codes (1)' not in codes:
                errors.append('pending codes were not read after the failed stored-code read')
            # A freeze frame with a reading that got no reply must say it is incomplete.
            page.click('[data-tab=freeze]')
            page.click('#btn-freeze')
            page.wait_for_function("document.getElementById('status').textContent.includes('Freeze frame read')", timeout=30000)
            freeze = page.inner_text('#freeze')
            print('freeze with a gap:', freeze.replace('\n', ' | ')[:220])
            if 'P0133' not in freeze or 'incomplete' not in freeze or 'Engine load' not in freeze:
                errors.append('a freeze frame with a missing reading was not marked incomplete')
        elif kind == 'elm':
            page.wait_for_function("document.getElementById('status').textContent.includes('Connected to the car')", timeout=30000)
            print('status:', page.inner_text('#status'))
            print('adapter:', page.inner_text('#adapter-info').replace('\n', ' | '))
            print('mil:', page.inner_text('#mil-line'))
            print('codes:', [t for t in page.locator('.code').all_inner_texts()])
            page.screenshot(path=str(OUT / 'obd-codes.png'), full_page=True)
            page.click('[data-tab=live]')
            page.click('#btn-live')
            page.wait_for_function("document.getElementById('live-rate').textContent.includes('Updating')", timeout=15000)
            print('live:', page.inner_text('#live-table').replace('\n', ' | '))
            page.screenshot(path=str(OUT / 'obd-live.png'), full_page=True)
            page.click('#btn-live')
            page.wait_for_function("document.getElementById('btn-live').textContent.includes('Start')", timeout=15000)
            # Stop followed at once by another tap must not start a second polling loop.
            page.click('#btn-live')
            page.wait_for_function("document.getElementById('live-rate').textContent.includes('Updating')", timeout=15000)
            page.evaluate("const b = document.getElementById('btn-live'); b.click(); b.click();")
            page.wait_for_timeout(1500)
            if 'Start' not in page.inner_text('#btn-live'):
                errors.append('tapping the live button twice quickly restarted live data while it was stopping')
                page.click('#btn-live')
            page.wait_for_function("document.getElementById('btn-live').textContent.includes('Start')", timeout=15000)
            # Unticking every reading while live data runs must stop it, not hang the page.
            page.click('#btn-live')
            page.wait_for_function("document.getElementById('live-rate').textContent.includes('Updating')", timeout=15000)
            page.click('#tab-live summary')
            ticked = page.locator('#live-choices input:checked')
            while ticked.count():
                ticked.first.uncheck(timeout=5000)
            page.wait_for_function("document.getElementById('btn-live').textContent.includes('Start')", timeout=5000)
            print('live stops when nothing is chosen:', page.inner_text('#status'))
            page.click('[data-tab=freeze]')
            page.click('#btn-freeze')
            page.wait_for_function("document.getElementById('status').textContent.includes('Freeze frame read')", timeout=15000)
            print('freeze:', page.inner_text('#freeze').replace('\n', ' | '))
            page.click('[data-tab=codes]')
            page.click('#btn-clear')
            page.click('#btn-clear-yes')
            page.wait_for_function("document.getElementById('status').textContent.includes('Codes cleared')", timeout=15000)
            print('after clear:', page.inner_text('#status'))
            # Clearing codes erases the car's freeze frame, so the one on screen must go too.
            if 'P0133' in page.inner_text('#freeze') or 'Engine load' in page.inner_text('#freeze'):
                errors.append('the freeze frame read before clearing is still shown after the clear')
            print('optionalServices count:', page.evaluate('window.__requestOpts.optionalServices.length'))
            # Reconnecting must not leave the previous connection's readings on screen.
            page.evaluate("window.__MOCK_SILENT_NEXT = true")
            page.click('#btn-disconnect')
            page.click('#btn-connect')
            page.wait_for_function("document.getElementById('status').textContent.includes('does not speak ELM327')", timeout=40000)
            stale = {k: page.inner_text(k).strip() for k in ['#freeze', '#codes', '#readiness', '#live-table']}
            print('readings left after reconnecting:', {k: v[:40] for k, v in stale.items() if v})
            if any(stale.values()):
                errors.append(f'readings from the previous connection are still shown: {[k for k, v in stale.items() if v]}')
        else:
            page.wait_for_function("document.getElementById('status').textContent.includes('does not speak ELM327')", timeout=40000)
            print('silent status:', page.inner_text('#status'))
            page.click('#btn-copy')
            page.wait_for_timeout(300)
            txt = page.input_value('#log-export') if page.is_visible('#log-export') else '(clipboard)'
            print('log export first lines:', txt.splitlines()[:7])
            page.screenshot(path=str(OUT / 'obd-silent.png'), full_page=True)
            page.reload()
            page.wait_for_function("document.getElementById('log').textContent.includes('earlier session')", timeout=5000)
            kept = page.inner_text('#log')
            print('log after reload keeps the probe:', 'Chosen device' in kept and 'not ELM327' in kept)
            if 'Chosen device' not in kept or 'not ELM327' not in kept:
                errors.append('the log did not survive a reload')
            page.click('[data-tab=log]')
            page.click('#btn-log-clear')
            page.reload()
            page.wait_for_function("document.getElementById('log').textContent.includes('loaded')", timeout=5000)
            if 'earlier session' in page.inner_text('#log'):
                errors.append('Clear did not remove the saved log')
        page.close()
    b.close()
print('errors:', errors)
print('screenshots in', OUT)
sys.exit(1 if errors else 0)
