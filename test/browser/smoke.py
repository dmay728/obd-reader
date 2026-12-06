"""Browser smoke test: loads the page in headless Chromium with a fake BLE adapter
(test/browser/mock-ble.js) and drives connect, codes, live data, freeze frame and clear,
then checks the "not ELM327" path with a silent adapter.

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
    for kind in ['elm', 'silent']:
        page = b.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        page.on('console', lambda m: m.type == 'error' and errors.append(m.text))
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.add_init_script(f"window.__MOCK_KIND = {json.dumps(kind)};\n" + mock)
        page.goto(f'http://127.0.0.1:{PORT}/index.html')
        page.click('#btn-connect')
        if kind == 'elm':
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
            page.click('[data-tab=freeze]')
            page.click('#btn-freeze')
            page.wait_for_function("document.getElementById('status').textContent.includes('Freeze frame read')", timeout=15000)
            print('freeze:', page.inner_text('#freeze').replace('\n', ' | '))
            page.click('[data-tab=codes]')
            page.click('#btn-clear')
            page.click('#btn-clear-yes')
            page.wait_for_function("document.getElementById('status').textContent.includes('Codes cleared')", timeout=15000)
            print('after clear:', page.inner_text('#status'))
            print('optionalServices count:', page.evaluate('window.__requestOpts.optionalServices.length'))
        else:
            page.wait_for_function("document.getElementById('status').textContent.includes('does not speak ELM327')", timeout=40000)
            print('silent status:', page.inner_text('#status'))
            page.click('#btn-copy')
            page.wait_for_timeout(300)
            txt = page.input_value('#log-export') if page.is_visible('#log-export') else '(clipboard)'
            print('log export first lines:', txt.splitlines()[:7])
            page.screenshot(path=str(OUT / 'obd-silent.png'), full_page=True)
        page.close()
    b.close()
print('console errors:', errors)
print('screenshots in', OUT)
sys.exit(1 if errors else 0)
