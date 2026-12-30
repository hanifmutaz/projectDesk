// Salin frontend ke dist dan beri versi pada app.js (cache busting).
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const src = new URL('./src/', import.meta.url), dist = new URL('./dist/', import.meta.url);
mkdirSync(dist, { recursive: true });
const js = readFileSync(new URL('app.js', src));
const v = createHash('sha256').update(js).digest('hex').slice(0, 10);
writeFileSync(new URL('app.js', dist), js);
writeFileSync(new URL('index.html', dist), readFileSync(new URL('index.html', src), 'utf8').replace('<script src="app.js"></script>', `<script src="app.js?v=${v}"></script>`));
console.log(`[web] dist siap (app.js v=${v})`);
