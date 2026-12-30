// Salin frontend ke dist dan beri versi pada file JS (cache busting).
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const src = new URL('./src/', import.meta.url), dist = new URL('./dist/', import.meta.url);
mkdirSync(dist, { recursive: true });
let html = readFileSync(new URL('index.html', src), 'utf8');
for (const f of ['theme.js', 'app.js']) {
  const js = readFileSync(new URL(f, src));
  const v = createHash('sha256').update(js).digest('hex').slice(0, 10);
  writeFileSync(new URL(f, dist), js);
  html = html.replace(`<script src="${f}"></script>`, `<script src="${f}?v=${v}"></script>`);
}
writeFileSync(new URL('index.html', dist), html);
console.log('[web] dist siap');
