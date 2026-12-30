"""
Bandingkan tampilan production (mode terang) dengan prototype, piksel per piksel.

Prasyarat: server dev berjalan (`npm run dev:mem`) di BASE_URL (default http://localhost:3020).
Prototype dibuka langsung dari file HTML (scripts/e2e/prototype/ProjectDesk_prototype.html).
Mode gelap tidak ada di prototype — screenshot-nya disimpan di folder laporan untuk dicek manual.
"""
import io, os, sys
from pathlib import Path
from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright

BASE = os.environ.get('BASE_URL', 'http://localhost:3020/')
PROTO = (Path(__file__).parent / 'prototype' / 'ProjectDesk_prototype.html').resolve().as_uri()
OUT = Path(os.environ.get('PARITY_OUT', 'parity-report'))
OUT.mkdir(exist_ok=True)
ADMIN = os.environ.get('E2E_ADMIN', 'Hanif Mutaz')

DESK, MOBILE = (1366, 900), (390, 844)
CASES = [
    ('login', None, None, '', DESK),
    ('admin-dashboard', '', '1234', '#dashboard', DESK),
    ('admin-tickets', '', '1234', '#tickets', DESK),
    ('admin-board', '', '1234', '#board', DESK),
    ('admin-projects', '', '1234', '#projects', DESK),
    ('admin-new', '', '1234', '#new', DESK),
    ('admin-detail', '', '1234', '#detail/PD-021', DESK),
    ('admin-settings', '', '1234', '#settings', DESK),
    ('user-dashboard', 'Andi', '1111', '#dashboard', DESK),
    ('user-tickets', 'Andi', '1111', '#tickets', DESK),
    ('user-new', 'Andi', '1111', '#new', DESK),
    ('user-detail-done', 'Andi', '1111', '#detail/PD-018', DESK),
    ('mobile-admin-dashboard', '', '1234', '#dashboard', MOBILE),
    ('mobile-admin-tickets', '', '1234', '#tickets', MOBILE),
    ('mobile-user-new', 'Andi', '1111', '#new', MOBILE),
]
# Perbedaan yang disengaja:
#  - login: kolom "Akun" diketik (bukan dropdown)
INTENDED = {
    'login': 'kolom Akun diketik (bukan dropdown)',
    # Fitur departemen: panel Departemen + kolom departemen per user, PIN tidak ditampilkan (ter-hash)
    'admin-settings': 'panel Departemen, kolom departemen user, PIN ter-hash',
    # Fitur departemen: user melihat semua tiket departemennya, label "Tiket departemen", "Pengguna · <dept>"
    'user-dashboard': 'lingkup departemen', 'user-tickets': 'lingkup departemen',
    'user-new': 'label sidebar departemen', 'user-detail-done': 'label sidebar departemen', 'mobile-user-new': 'label navigasi departemen',
}
ALLOWED = {'login': 0.01}

def shot(browser, base, account, pin, hash_, vp, theme='light'):
    ctx = browser.new_context(viewport={'width': vp[0], 'height': vp[1]}, reduced_motion='reduce', locale='id-ID',
                              timezone_id='Asia/Jakarta', color_scheme=theme)
    page = ctx.new_page()
    page.goto(base)
    page.wait_for_selector('#login-form')
    if account is not None:
        if page.locator('select#account').count():
            page.select_option('#account', account)
        else:
            page.fill('#account', account or ADMIN)
        page.fill('#pin', pin)
        page.click('#login-form button')
        page.wait_for_selector('.app:not([hidden])')
        if hash_:
            page.evaluate(f"location.hash = '{hash_}'")
        page.wait_for_timeout(500)
    if base == BASE and theme == 'light':
        page.add_style_tag(content='#theme{display:none!important}')  # tombol tema = fitur baru, tidak ada di prototype
    page.mouse.move(0, 0)
    page.wait_for_timeout(300)
    img = Image.open(io.BytesIO(page.screenshot(full_page=True))).convert('RGB')
    ctx.close()
    return img

fails = 0
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROME_PATH') or None)
    for name, acc, pin, hash_, vp in CASES:
        a, b = shot(browser, PROTO, acc, pin, hash_, vp), shot(browser, BASE, acc, pin, hash_, vp)
        if a.size != b.size:
            w, h = max(a.width, b.width), max(a.height, b.height)
            pa, pb = Image.new('RGB', (w, h), 'magenta'), Image.new('RGB', (w, h), 'magenta')
            pa.paste(a); pb.paste(b); a, b = pa, pb
        diff = ImageChops.difference(a, b).convert('L').point(lambda v: 255 if v > 16 else 0)
        ratio = sum(diff.histogram()[255:]) / (a.width * a.height)
        ok = name in INTENDED or ratio <= ALLOWED.get(name, 0.0)
        fails += not ok
        tag = 'UBAH' if name in INTENDED and ratio > ALLOWED.get(name, 0.0) else ('OK  ' if ok else 'FAIL')
        print(f"{tag} {name:26s} beda {ratio * 100:6.3f}%" + (f"  ← disengaja: {INTENDED[name]}" if tag == 'UBAH' else ''))
        if ratio:
            side = Image.new('RGB', (a.width * 3, a.height), 'white')
            side.paste(a, (0, 0)); side.paste(b, (a.width, 0)); side.paste(Image.merge('RGB', (diff, Image.new('L', a.size), Image.new('L', a.size))), (a.width * 2, 0))
            side.save(OUT / f'{name}.png')
        shot(browser, BASE, acc, pin, hash_, vp, theme='dark').save(OUT / f'dark-{name}.png')
    browser.close()
print('\nSEMUA SAMA DENGAN PROTOTYPE (kecuali perubahan yang disengaja)' if not fails else f'\n{fails} halaman berbeda — lihat folder {OUT}/ (kiri: prototype, tengah: production, kanan: selisih)')
print(f'Screenshot mode gelap: {OUT}/dark-*.png')
sys.exit(1 if fails else 0)
