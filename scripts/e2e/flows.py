"""
Uji alur end-to-end di browser terhadap server (`npm run dev:mem`, data contoh segar).
Mencakup: login (nama diketik), buat tiket + lampiran, kelola status, kanban drag-and-drop,
konfirmasi user, komentar, konflik edit bersamaan, pengaturan akun, departemen, mode gelap, logout.
"""
import base64, os, sys, tempfile
from playwright.sync_api import sync_playwright, expect

BASE = os.environ.get('BASE_URL', 'http://localhost:3020/')
ADMIN = os.environ.get('E2E_ADMIN', 'Hanif Mutaz')
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==')
errors = []
step = lambda s: print('  ✓', s)

def ctx(browser, mobile=False):
    c = browser.new_context(viewport={'width': 390, 'height': 844} if mobile else {'width': 1366, 'height': 900}, locale='id-ID', timezone_id='Asia/Jakarta')
    p = c.new_page()
    p.on('pageerror', lambda e: errors.append(f'pageerror: {e}'))
    p.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errors.append(f'console: {m.text}'))
    p.on('dialog', lambda d: d.accept())
    return p

def login(p, account, pin):
    p.goto(BASE)
    p.wait_for_selector('#login-form')
    p.fill('#account', account)
    p.fill('#pin', pin)
    p.click('#login-form button')
    p.wait_for_selector('.app:not([hidden])')

def toast(p, text):
    expect(p.locator('#toast')).to_contain_text(text, timeout=5000)

def go(p, h):
    p.evaluate(f"location.hash = '{h}'")
    p.wait_for_timeout(250)

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=os.environ.get('CHROME_PATH') or None)
    print('Alur production:')

    p0 = ctx(b); p0.goto(BASE); p0.wait_for_selector('#login-form')
    expect(p0.locator('select#account')).to_have_count(0)
    p0.fill('#account', 'Andi'); p0.fill('#pin', '0000'); p0.click('#login-form button')
    expect(p0.locator('#err')).to_have_text('Nama akun atau PIN salah'); step('login: nama diketik, PIN salah ditolak')

    u = ctx(b)
    login(u, 'andi', '1111'); step('user login (huruf kecil tetap bisa)')
    expect(u.locator('h1')).to_contain_text('Halo, Andi')
    go(u, '#new')
    expect(u.locator('#due')).to_have_count(0); expect(u.locator('#priority')).to_have_count(0); step('form user tanpa prioritas/target')
    u.fill('#title', 'Grafik OEE kosong'); u.fill('#desc', 'Grafik OEE tidak tampil di shift 3')
    with tempfile.NamedTemporaryFile(suffix='.png', delete=False) as f: f.write(PNG)
    u.set_input_files('#file', f.name)
    u.click('#form button.pri')
    toast(u, 'Tiket PD-025 dibuat')
    expect(u.locator('img.shot')).to_be_visible()
    for _ in range(50):
        if u.evaluate("(() => { const i = document.querySelector('img.shot'); return !!i && i.complete && i.naturalWidth === 1; })()"): break
        u.wait_for_timeout(100)
    else: raise AssertionError('lampiran tidak tampil')
    expect(u.locator('.log')).to_contain_text('Tiket dibuat'); step('user buat tiket + screenshot')

    a = ctx(b)
    login(a, ADMIN, '1234'); step('admin login')
    go(a, '#tickets'); expect(a.locator('tr[data-open="PD-025"]')).to_be_visible(); step('tiket user muncul di admin')
    go(a, '#detail/PD-024')
    a.select_option('#dstatus', 'Done'); a.click('#save')
    toast(a, 'Pindahkan ke Dikerjakan atau Pengujian sebelum Done.'); step('transisi tidak valid ditolak server')
    go(a, '#detail/PD-025')
    a.select_option('#dstatus', 'In Progress'); a.select_option('#dprio', 'High'); a.fill('#ddue', '2027-01-08'); a.click('#save')
    toast(a, 'Perubahan disimpan')
    expect(a.locator('.log.sys')).to_have_count(4)
    expect(a.locator('#view')).to_contain_text('Target: 8 Jan 2027'); step('admin ubah status/prioritas/target + riwayat')

    go(a, '#board')
    a.drag_and_drop('article[data-open="PD-025"]', '.lane[data-lane="3"]')
    toast(a, 'PD-025 → Pengujian')
    a.drag_and_drop('article[data-open="PD-025"]', '.lane[data-lane="4"]')
    toast(a, 'PD-025 → Selesai')
    expect(a.locator('.lane[data-lane="4"] article[data-open="PD-025"]')).to_be_visible(); step('kanban drag-and-drop')
    a.drag_and_drop('article[data-open="PD-024"]', '.lane[data-lane="4"]')
    toast(a, 'Pindahkan ke Dikerjakan'); expect(a.locator('.lane[data-lane="0"] article[data-open="PD-024"]')).to_be_visible(); step('kanban menolak loncat ke Selesai')

    go(u, '#dashboard'); u.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); u.wait_for_timeout(600)
    go(u, '#detail/PD-025')
    u.fill('#comment', 'Sudah dicek, aman'); u.click('#send')
    expect(u.locator('.log:not(.sys)')).to_contain_text('Sudah dicek, aman')
    u.click('[data-confirm="Closed"]')
    expect(u.locator('#view .pill').first).to_have_text('Ditutup'); step('user komentar + konfirmasi tutup tiket')

    a2 = ctx(b, mobile=True); login(a2, ADMIN, '1234')
    go(a, '#detail/PD-021'); go(a2, '#detail/PD-021')
    a2.select_option('#dstatus', 'Testing'); a2.click('#save'); toast(a2, 'Perubahan disimpan')
    a.select_option('#dstatus', 'On Hold'); a.click('#save')
    toast(a, 'Tiket sudah diubah pengguna lain'); expect(a.locator('#dstatus')).to_have_value('Testing'); step('konflik edit bersamaan terdeteksi (desktop vs HP)')

    go(a, '#settings')
    a.click('[data-add="users"]')
    rows = a.locator('#list-users .srow')
    rows.last.locator('.n').fill('Rudi'); rows.last.locator('.x').fill('5555')
    a.click('#settings button.pri'); toast(a, 'Pengaturan disimpan')
    r = ctx(b); login(r, 'Rudi', '5555'); expect(r.locator('h1')).to_contain_text('Halo, Rudi'); step('tambah akun via Pengaturan → bisa login')

    # ---- Departemen ----
    go(a, '#settings')
    a.click('[data-add="departments"]')
    a.locator('#list-departments .srow').last.locator('.n').fill('Maintenance')
    a.click('#settings button.pri'); toast(a, 'Pengaturan disimpan')
    go(a, '#settings')
    a.locator('#list-users .srow').filter(has=a.locator('.n[value="Budi"]')).locator('.d').select_option('Maintenance')
    a.click('#settings button.pri'); toast(a, 'Pengaturan disimpan'); step('tambah departemen + pindahkan Budi ke Maintenance')
    go(a, '#new')
    a.fill('#title', 'Mesin press bunyi'); a.fill('#desc', 'Dicek tim maintenance')
    a.select_option('#requester', 'Budi')
    expect(a.locator('#department')).to_have_value('Maintenance'); expect(a.locator('#department')).to_be_disabled()
    a.click('#form button.pri'); toast(a, 'dibuat')
    mt = a.evaluate("location.hash").split('/')[-1]; step(f'admin catat tiket untuk Budi → otomatis departemen Maintenance ({mt})')
    go(a, '#tickets'); a.select_option('[data-f="department"]', 'Maintenance')
    expect(a.locator('#results tr[data-open]')).to_have_count(1); step('admin filter per departemen')
    bu = ctx(b); login(bu, 'Budi', '2222')
    go(bu, '#tickets'); bu.click('[data-quick="semua"]')
    expect(bu.locator('#results tr[data-open]')).to_have_count(1); expect(bu.locator(f'tr[data-open="{mt}"]')).to_be_visible()
    expect(bu.locator('#who')).to_contain_text('Maintenance'); step('Budi hanya melihat tiket Maintenance')
    go(u, '#tickets'); u.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); u.wait_for_timeout(600); u.click('[data-quick="semua"]')
    expect(u.locator(f'tr[data-open="{mt}"]')).to_have_count(0)
    expect(u.locator('tr[data-open="PD-021"]')).to_be_visible(); step('Andi tidak melihat tiket Maintenance, tapi melihat tiket rekan (Siti) di departemennya')

    go(a, '#dashboard')
    assert a.evaluate("document.documentElement.dataset.theme") == 'light'
    a.click('#theme')
    assert a.evaluate("document.documentElement.dataset.theme") == 'dark'
    bg = a.evaluate("getComputedStyle(document.documentElement).backgroundColor")
    assert bg == 'rgb(10, 10, 10)', bg
    a.reload(); a.wait_for_selector('.app:not([hidden])')
    assert a.evaluate("document.documentElement.dataset.theme") == 'dark'; step('mode gelap (hitam) + tersimpan setelah reload')
    a.click('#theme'); assert a.evaluate("document.documentElement.dataset.theme") == 'light'

    a.click('[data-logout]'); a.wait_for_selector('#login-form'); a.reload(); a.wait_for_selector('#login-form'); step('logout & sesi hilang setelah reload')
    b.close()

if errors:
    print('\nERROR BROWSER:'); [print(' ', e) for e in errors]; sys.exit(1)
print('\nSEMUA ALUR LULUS')
