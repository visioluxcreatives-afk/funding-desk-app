"""End-to-end test. Needs a local PostgreSQL server, root (to run psql as postgres), Node 20+ and Playwright."""
import json, os, subprocess, sys, time, urllib.request, urllib.error
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
DB, PORT = 'fundingdesk_test', 8888
BASE = f'http://localhost:{PORT}'
passed, failed = [], []

def check(name, ok, detail=''):
    (passed if ok else failed).append(name)
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  {detail}'))

def pg(sql, db=DB, ok=True):
    r = subprocess.run(['runuser', '-u', 'postgres', '--', 'psql', '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-d', db], input=sql, capture_output=True, text=True)
    if ok and r.returncode:
        raise RuntimeError(r.stderr)
    return r

def call(method, path, body=None, cookie='', headers=None, raw=None):
    h = {'X-Requested-With': 'fundingdesk', 'Cookie': cookie, **(headers or {})}
    data = raw if raw is not None else (None if body is None else json.dumps(body).encode())
    if data is not None:
        h.setdefault('Content-Type', 'application/json')
    try:
        r = urllib.request.urlopen(urllib.request.Request(BASE + path, data=data, headers=h, method=method))
    except urllib.error.HTTPError as e:
        r = e
    return r.status, json.loads(r.read() or 'null'), r.headers.get_all('Set-Cookie') or []

r = subprocess.run(['node', str(ROOT / 'tests/plan.test.mjs')], capture_output=True, text=True)
check('plan engine matches every row of the workbook', r.returncode == 0, r.stdout)
print('     ' + r.stdout.strip())
pg(f'drop database if exists {DB}; create database {DB};', 'postgres')
pg((ROOT / 'tests/supabase-stub.sql').read_text())
schema = (ROOT / 'supabase/schema.sql').read_text()
pg(schema)
check('schema runs twice without errors', pg(schema, ok=False).returncode == 0)

server = subprocess.Popen(['node', str(ROOT / 'tests/server.mjs')], stdout=subprocess.PIPE, text=True)
assert server.stdout.readline().startswith('ready')
try:
    # ---------- API and database security ----------
    check('signed-out data request is refused', call('GET', '/api/data')[0] == 401)
    st, out, ck = call('POST', '/api/auth/signup', {'email': 'a@example.com', 'password': 'password-a'})
    a = '; '.join(c.split(';')[0] for c in ck)
    check('sign up', st == 200 and out['user']['email'] == 'a@example.com', out)
    check('cookies are HttpOnly and SameSite', len(ck) == 2 and all('HttpOnly' in c and 'SameSite=Lax' in c for c in ck), ck)
    check('tokens are not in the response body', 'access_token' not in json.dumps(out))
    _, _, ck = call('POST', '/api/auth/signup', {'email': 'b@example.com', 'password': 'password-b'})
    b = '; '.join(c.split(';')[0] for c in ck)
    trade = {'id': 111, 'date': '2026-12-01', 'pair': 'EURUSD', 'dir': 'Buy', 'emo': 'Calm', 'risk': 500, 'pnl': 1500, 'plan': True, 'note': "it's $q$ fine"}
    check('create trade', call('POST', '/api/data/trades', trade, a)[0] == 200)
    check('duplicate trade is a 409', call('POST', '/api/data/trades', trade, a)[0] == 409)
    check('read back exactly', call('GET', '/api/data', cookie=a)[1]['trades'] == [trade])
    check('other user sees nothing', call('GET', '/api/data', cookie=b)[1]['trades'] == [])
    check('other user cannot update', call('PUT', '/api/data/trades/111', {**trade, 'pnl': -1}, b)[0] == 404)
    check('other user cannot delete', call('DELETE', '/api/data/trades/111', cookie=b)[0] == 404)
    check('owner can update', call('PUT', '/api/data/trades/111', {**trade, 'pnl': -250}, a)[1]['trade']['pnl'] == -250)
    for name, bad in [('text result', {'pnl': 'lots'}), ('bad date', {'date': '2026-02-30'}), ('long note', {'note': 'x' * 2001}), ('bad direction', {'dir': 'Hold'}), ('script as id', {'id': '"><img>'})]:
        check('rejects ' + name, call('POST', '/api/data/trades', {**trade, 'id': 5, **bad}, a)[0] == 400)
    check('rejects missing custom header (CSRF)', call('POST', '/api/data/trades', trade, a, {'X-Requested-With': ''})[0] == 403)
    check('rejects foreign origin (CSRF)', call('DELETE', '/api/data', cookie=a, headers={'Origin': 'https://evil.example'})[0] == 403)
    check('rejects non-JSON content type', call('POST', '/api/data/trades', cookie=a, raw=b'x=1', headers={'Content-Type': 'text/plain'})[0] == 415)
    check('rejects broken JSON', call('POST', '/api/data/trades', cookie=a, raw=b'{')[0] == 400)
    check('wrong password', call('POST', '/api/auth/signin', {'email': 'a@example.com', 'password': 'wrong-pass'})[0] == 400)
    st, out, _ = call('POST', '/api/auth/signup', {'email': 'a@example.com', 'password': 'whatever1'})
    check('sign up does not reveal existing accounts', st == 200 and out == {'user': None}, out)
    rt_only = [c for c in a.split('; ') if c.startswith('fd_rt')][0]
    st, out, ck = call('GET', '/api/auth/me', cookie=rt_only)
    check('session refreshes from the refresh cookie', out['user']['email'] == 'a@example.com' and len(ck) == 2)
    a = '; '.join(c.split(';')[0] for c in ck)

    # direct SQL, bypassing the API
    uid_a = pg("select id from auth.users where email='a@example.com'").stdout.strip()
    r = pg('set role anon; select * from public.trades;', ok=False)
    check('database: anonymous role has no table access', 'permission denied' in r.stderr, r.stderr)
    r = pg("set role anon; select public.replace_all(null, '[]');", ok=False)
    check('database: anonymous role cannot call replace_all', 'permission denied' in r.stderr, r.stderr)
    other = "set role authenticated; set request.jwt.claims = '{\"sub\":\"00000000-0000-0000-0000-000000000001\"}';"
    check('database: RLS hides rows', pg(other + 'select count(*) from public.trades;').stdout.strip() == '0')
    r = pg(other + f"insert into public.trades values ('{uid_a}', 9, '2026-01-01', 'X', 'Buy', 'Calm', 0, 0, true);", ok=False)
    check('database: cannot insert as someone else', 'row-level security' in r.stderr, r.stderr)

    # plan settings
    plan = json.loads(subprocess.run(['node', '-e', "const v=require('vm'),fs=require('fs'),c={};v.runInNewContext(fs.readFileSync('public/plan.js','utf8'),c);console.log(JSON.stringify(c.Plan.defaultPlan()))"], capture_output=True, text=True, cwd=ROOT).stdout)
    check('plan saves', call('PUT', '/api/data/settings', {'plan': plan}, a)[0] == 200)
    got = call('GET', '/api/data', cookie=a)[1]
    check('plan reads back exactly', got['settings'] == {'plan': plan}, got['settings'])
    def edited(f):
        import copy; p = copy.deepcopy(plan); f(p); return {'plan': p}
    for name, body in [
        ('text profit', edited(lambda p: p['years']['2027']['months'][0].__setitem__('profit', 'lots'))),
        ('risk over 100', edited(lambda p: p['years']['2027']['months'][0].__setitem__('risk', 101))),
        ('zero days', edited(lambda p: p['years']['2027']['months'][0].__setitem__('days', 0))),
        ('fractional days', edited(lambda p: p['years']['2027']['months'][0].__setitem__('days', 2.5))),
        ('month name', edited(lambda p: p['years']['2027']['months'][0].__setitem__('m', '<img>'))),
        ('duplicate month', edited(lambda p: p['years']['2027']['months'].append(dict(p['years']['2027']['months'][0])))),
        ('year name', edited(lambda p: p['years'].__setitem__('abc', p['years']['2027']))),
        ('missing plan', {}), ('plan as list', {'plan': []})]:
        check('rejects plan with ' + name, call('PUT', '/api/data/settings', body, a)[0] == 400)
    check('rejected plans changed nothing', call('GET', '/api/data', cookie=a)[1]['settings'] == {'plan': plan})
    check('other user has no plan', call('GET', '/api/data', cookie=b)[1]['settings'] is None)
    r = pg("set role authenticated; set request.jwt.claims = '{\"sub\":\"%s\"}'; update public.settings set plan = '[]';" % uid_a, ok=False)
    check('database: plan must be an object', 'violates check constraint' in r.stderr, r.stderr)

    # restore is atomic and limited
    plan2 = edited(lambda p: p.__setitem__('share', 60))['plan']
    check('restore backup', call('PUT', '/api/data', {'plan': plan2, 't': [{**trade, 'id': 1}, {**trade, 'id': 2}]}, a)[0] == 200)
    got = call('GET', '/api/data', cookie=a)[1]
    check('restore replaced everything', [t['id'] for t in got['trades']] == [1, 2] and got['settings'] == {'plan': plan2}, got)
    check('bad backup changes nothing', call('PUT', '/api/data', {'plan': plan, 't': [{**trade, 'pnl': None}]}, a)[0] == 400 and len(call('GET', '/api/data', cookie=a)[1]['trades']) == 2)
    many = [{**trade, 'id': i, 'note': ''} for i in range(1, 2501)]
    check('large journal saves', call('PUT', '/api/data', {'plan': plan, 't': many}, a)[0] == 200)
    check('large journal loads in pages', len(call('GET', '/api/data', cookie=a)[1]['trades']) == 2500)
    check('over 10,000 trades refused', call('PUT', '/api/data', {'plan': plan, 't': [{**trade, 'id': i, 'note': ''} for i in range(1, 10002)]}, a)[0] == 413)
    check('reset', call('DELETE', '/api/data', cookie=a)[0] == 200 and call('GET', '/api/data', cookie=a)[1] == {'settings': None, 'trades': []})

    # ---------- browser ----------
    shots = ROOT / 'tests/shots'; shots.mkdir(exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        errors = []
        def open_page(w=390, h=844):
            ctx = browser.new_context(viewport={'width': w, 'height': h}, accept_downloads=True)
            page = ctx.new_page()
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and 'fonts.g' not in m.text and errors.append(m.text))
            page.on('dialog', lambda d: d.accept())
            page.route('https://fonts.*/**', lambda r: r.abort())
            page.goto(BASE); page.wait_for_selector('#af:not([hidden]), #au:not([hidden])', state='attached')
            return page
        nav = lambda p, k: p.click(f'#nv [data-go={k}]')
        toast = lambda p, t: p.locator('#to:not([hidden])').filter(has_text=t).wait_for()
        def log(p, pnl, note=''):
            nav(p, 'j'); p.fill('#jr', '500'); p.fill('#jp', str(pnl)); p.fill('#jn', note); p.click('#ja')

        p = open_page()
        hs = p.inner_text('#hs')
        check('home shows the first plan day', p.inner_text('#bal') == '$25,000' and '2027 \u00b7 JUNE \u00b7 day 1 of 10' in hs, hs)
        check("today's risk, lots and target", p.inner_text('#dd') == '$625' and '2.50 lots' in p.inner_text('#dd2') and p.inner_text('#dm') == '$1,250', p.inner_text('#dd2'))
        for k in 'cjpad':
            nav(p, k); check(f'navigation to {k}', p.is_visible(f'#{k}'))
        for k in 'cjp':
            nav(p, 'd'); p.click(f'#tl [data-go={k}]'); check(f'tool shortcut {k}', p.is_visible(f'#{k}'))
        nav(p, 'd'); es = p.inner_text('#es')
        check('five-year estimates match the workbook', all(x in es for x in ['$274,327', '$2,908,206', '$4,372,323', '$12,926,655', '$20,481,511', '$14,337,058']), es)
        nav(p, 'c')
        check('lot size', p.inner_text('#ko .big') == '2.50 lots', p.inner_text('#ko .big'))
        p.fill('#kr', '5'); check('warns above the plan risk', 'larger than today' in p.inner_text('#ko'))
        p.click('[data-pre=plan]'); check("use today's plan", p.input_value('#kr') == '2.5' and p.input_value('#kb') == '25000' and p.input_value('#ks') == '25')
        for box in p.query_selector_all('.ck'): box.check()
        check('pre-trade checklist', 'All clear' in p.inner_text('#cv'))
        p.click('#kl'); check('log from calculator', p.is_visible('#j') and p.input_value('#jr') == '625')
        log(p, 1250, '<img src=x onerror=alert(1)>'); toast(p, 'saved on this device')
        hs = p.inner_text('#hs')
        check('next plan day after a trade', p.inner_text('#bal') == '$26,250' and 'day 2 of 10' in hs and '1 of 370' in p.inner_text('#ds'), hs)
        check('your result against the plan', '$1,250' in p.inner_text('#vs'), p.inner_text('#vs'))
        check('notes are escaped', p.locator('#jl img').count() == 0)
        check('journal shows the plan day', 'Plan day: 2027 June, day 1' in p.inner_text('#jl'))
        p.reload(); p.wait_for_selector('#af:not([hidden])', state='attached')
        check('guest data survives reload', p.inner_text('#bal') == '$26,250')

        # plan tab
        nav(p, 'p')
        check('years listed', p.locator('#py button').count() == 4)
        yb = p.inner_text('#yb')
        check('2027 summary matches the workbook', all(x in yb for x in ['$374,327', '$146,200', '$274,327', '72']), yb)
        p.click('#py [data-year="2028"]'); check('2028 summary', '$2,908,206' in p.inner_text('#yb'))
        p.click('#py [data-year="2027"]')
        p.click('details[data-mo="2027-JUNE"] summary')
        rows = p.locator('details[data-mo="2027-JUNE"] tbody tr')
        check('day table has a row per trading day', rows.count() == 10)
        check('days done and current are marked', 'dn' in rows.nth(0).get_attribute('class') and 'now' in rows.nth(1).get_attribute('class'))
        p.fill('details[data-mo="2027-JUNE"] [data-k="days"]', '9'); p.keyboard.press('Tab')
        p.wait_for_selector('details[data-mo="2027-JUNE"][open] tbody tr:nth-child(9)')
        check('editing days rebuilds the schedule and keeps the month open', p.locator('details[data-mo="2027-JUNE"] tbody tr').count() == 9)
        p.select_option('#pam', 'JANUARY'); p.click('[data-addm]')
        check('add a month (kept in calendar order)', p.locator('#yb details').first.get_attribute('data-mo') == '2027-JANUARY')
        p.locator('details[data-mo="2027-JANUARY"] .rm').click()
        check('remove a month', p.locator('details[data-mo="2027-JANUARY"]').count() == 0)
        p.fill('#pe', '60'); p.keyboard.press('Tab')
        nav(p, 'd'); check('share changes the estimates', 'Your 60%' in p.inner_text('#es') and '1 of 369' in p.inner_text('#ds'), p.inner_text('#ds'))

        # sign up, copying device data
        nav(p, 'a'); p.fill('#ae', 'c@example.com'); p.fill('#aw', 'password-c'); p.click('#aup')
        p.wait_for_selector('#au:not([hidden])', state='attached')
        check('sign up in browser', 'c@example.com' in p.inner_text('#am'))
        check('device plan and trades moved to account', p.inner_text('#bal') == '$26,250' and p.evaluate("localStorage.getItem('fundingdesk.v2')") is None)
        nav(p, 'p'); check('plan edits came along', p.input_value('#pe') == '60' and p.locator('details[data-mo="2027-JUNE"]').count() == 1)
        check('session not readable by scripts', p.evaluate('document.cookie') == '')
        log(p, -400); toast(p, 'saved to your account')
        check('create syncs', '$27,563' in p.inner_text('#bal') and '2 of 369' in p.inner_text('#ds'), p.inner_text('#bal'))
        p.locator('#jl [data-edit]').first.click(); p.fill('#jp', '-900'); p.click('#ja'); toast(p, 'Trade updated')
        nav(p, 'd'); check('update', '$350' in p.inner_text('#vs'), p.inner_text('#vs'))
        nav(p, 'j'); p.locator('#jl [data-edit]').first.click(); p.click('#jx'); check('cancel edit', p.inner_text('#ja') == 'Save trade' and p.input_value('#jp') == '')
        nav(p, 'p'); p.fill('#pp', '30'); p.keyboard.press('Tab'); p.wait_for_timeout(1800)

        q = open_page(1280, 900)  # second device
        nav(q, 'a'); q.fill('#ae', 'c@example.com'); q.fill('#aw', 'password-c'); q.click('#ain')
        q.wait_for_selector('#au:not([hidden])', state='attached')
        nav(q, 'p')
        check('second device sees plan and trades', q.input_value('#pe') == '60' and q.input_value('#pp') == '30' and q.locator('details[data-mo="2027-JUNE"]').count() == 1 and '2 of 369' in q.inner_text('#ds'), q.input_value('#pp'))
        nav(q, 'j'); q.locator('#jl [data-del]').first.click(); toast(q, 'Trade deleted')
        check('delete', q.locator('#jl .card').count() == 1)

        nav(p, 'a')
        with p.expect_download() as dl: p.click('#ex')
        backup = json.loads(Path(dl.value.path()).read_text())
        check('export backup', backup['plan']['share'] == 60 and len(backup['t']) >= 1 and set(backup) == {'plan', 't'})
        evil = {'plan': {'share': 'x', 'years': {'2027': {'start': '<b>', 'months': [{'m': '<img src=x onerror=alert(1)>', 'days': 5}]}}},
                't': [{**backup['t'][0], 'id': '"><img src=x onerror=alert(1)>', 'pair': '<b>x</b>', 'pnl': '100'}]}
        p.set_input_files('#im', files=[{'name': 'b.json', 'mimeType': 'application/json', 'buffer': json.dumps(evil).encode()}]); toast(p, 'Backup imported')
        nav(p, 'j'); nav(p, 'p')
        check('hostile backup is neutralised', p.locator('#jl img, #yb img, #jl .tx b b').count() == 0 and p.locator('#jl .card').count() == 1)
        old = {'a': {'stage': 'Funded'}, 'k': {}, 'p': {}, 'm': {}, 't': [{**backup['t'][0], 'id': 77}]}
        nav(p, 'a'); p.set_input_files('#im', files=[{'name': 'old.json', 'mimeType': 'application/json', 'buffer': json.dumps(old).encode()}]); toast(p, 'Backup imported')
        nav(p, 'd'); p.locator('#bal').filter(has_text='$26,250').wait_for(); check('a backup from the old app keeps its trades and gets the default plan', p.inner_text('#bal') == '$26,250' and 'Your 70%' in p.inner_text('#es'), p.inner_text('#bal'))
        nav(p, 'a'); p.set_input_files('#im', files=[{'name': 'x.json', 'mimeType': 'application/json', 'buffer': b'nope'}]); toast(p, 'not a Funding Desk backup')
        check('bad backup file message', True)
        p.click('#rs'); toast(p, 'All data deleted'); nav(p, 'd'); check('reset in browser', p.inner_text('#bal') == '$25,000' and '0 of 370' in p.inner_text('#ds'))

        # failed save keeps the form
        p.route('**/api/data/trades', lambda r: r.abort()); log(p, 77, 'keep me'); toast(p, 'Trade not saved')
        check('failed save keeps the form', p.input_value('#jp') == '77' and p.input_value('#jn') == 'keep me' and p.locator('#jl .card').count() == 0)
        p.unroute('**/api/data/trades')

        nav(p, 'a'); p.click('#apw'); p.fill('#pw', 'new-password-c'); p.click('#pf button[type=submit]'); toast(p, 'Password updated')
        p.click('#aout'); toast(p, 'Signed out')
        check('sign out clears account data from view', p.is_visible('#af') and p.locator('#jl .card').count() == 0)
        p.fill('#ae', 'c@example.com'); p.click('#afp'); toast(p, 'reset link')
        link = json.loads(urllib.request.urlopen(BASE + '/__outbox').read())[-1]
        r = open_page(); r.goto(BASE + '/index.html' + link); r.wait_for_selector('#pf:not([hidden])', state='attached')
        check('password reset link opens the new password form', r.evaluate('location.hash') == '')

        q.route('**/api/auth/me', lambda r: r.fulfill(status=502, json={'error': 'down'}))
        q.reload(); q.wait_for_selector('#ar:not([hidden])', state='attached')
        stored = lambda: q.evaluate("localStorage.getItem('fundingdesk.v2')")
        before = stored(); log(q, 5); toast(q, 'nothing can be saved')
        check('outage never saves account trades to the device', stored() == before and not json.loads(before or '{}').get('t'), before)
        q.unroute('**/api/auth/me'); nav(q, 'a'); q.click('#art'); q.wait_for_selector('#au:not([hidden])', state='attached')
        check('retry recovers', True)

        for name, w, h in [('phone', 360, 740), ('tablet', 820, 1180), ('desktop', 1440, 900)]:
            s = open_page(w, h)
            for k in 'dcjpa':
                nav(s, k)
                if k == 'p': s.click('details[data-mo="2027-JUNE"] summary')
                over = s.evaluate('document.documentElement.scrollWidth - innerWidth')
                check(f'{name} {k}: no horizontal scroll', over <= 0, over)
                if name == 'phone' and k in 'dp': s.screenshot(path=str(shots / f'{name}-{k}.png'), full_page=False)
        lg = open_page(); lg.wait_for_timeout(800)
        check('logo shows on Home and favicon is linked', lg.evaluate('document.querySelector("img.av").naturalWidth') > 0 and lg.locator('link[rel=icon]').count() == 2)
        check('no script or CSP errors', not errors, errors)
        browser.close()
finally:
    server.terminate()

print(f'\n{len(passed)} passed, {len(failed)} failed')
sys.exit(1 if failed else 0)
