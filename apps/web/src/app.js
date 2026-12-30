(() => {
'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

const LABEL = {'Submitted':'Baru masuk','Under Review':'Ditinjau','Backlog':'Antrean','In Progress':'Dikerjakan','Testing':'Pengujian','Done':'Selesai','Closed':'Ditutup','On Hold':'Ditunda','Rejected':'Ditolak','Reopened':'Dibuka kembali'};
const TONE = {'Submitted':'amber','Under Review':'amber','In Progress':'blue','Testing':'blue','Done':'green','Closed':'green','Rejected':'red','Reopened':'red'};
// [judul, status di kolom ini, status saat kartu dijatuhkan ke sini]
const LANES = [
  ['Masuk',['Submitted','Under Review','Reopened'],'Under Review'],
  ['Antrean',['Backlog','On Hold'],'Backlog'],
  ['Dikerjakan',['In Progress'],'In Progress'],
  ['Pengujian',['Testing'],'Testing'],
  ['Selesai',['Done','Closed','Rejected'],'Done']
];
const DEFAULTS = {
  appName:'ProjectDesk', adminName:'', users:[], accent:'#003f97', defaultQuick:'aktif', trendDays:14,
  charts:{trend:true, status:true, priority:true, ontime:true, project:true},
  projects:[{name:'Production Dashboard',code:'PD'},{name:'Kanriban',code:'KB'},{name:'ConMas Integration',code:'CM'},{name:'General',code:'GN'}],
  priorities:[{name:'Critical',days:1},{name:'High',days:3},{name:'Medium',days:7},{name:'Low',days:14}],
  types:['Bug','Feature Request','Improvement','Task','Support'],
  sources:['WhatsApp','Rapat','Obrolan langsung','Portal','Internal'],
  departments:['Umum'],
  labels:{...LABEL}
};
const clone = o => JSON.parse(JSON.stringify(o));
let cfg = clone(DEFAULTS), PROJECTS, PRIO, TYPES, PTONE;
function applyConfig() {
  PROJECTS = Object.fromEntries(cfg.projects.map(p => [p.name, p.code]));
  PRIO = cfg.priorities.map(p => p.name);
  PTONE = Object.fromEntries(PRIO.map((p, i) => [p, ['red','amber','blue'][i] || '']));
  TYPES = cfg.types;
  Object.assign(LABEL, cfg.labels);
  const st = document.documentElement.style;
  st.setProperty('--accent', cfg.accent); st.setProperty('--accent-soft', cfg.accent + '1a');
  document.title = cfg.appName + ' — Ticket Workspace';
}
function merge(saved) { return {...clone(DEFAULTS), ...saved, charts:{...DEFAULTS.charts, ...saved?.charts}, labels:{...DEFAULTS.labels, ...saved?.labels}}; }

const ICON = {
  gear:'<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
  home:'<path d="M3 11l9-8 9 8M5 10v10h14V10"/>', list:'<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  board:'<path d="M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v13h-4z"/>', folder:'<path d="M3 6h6l2 2h10v11H3z"/>',
  plus:'<path d="M12 5v14M5 12h14"/>', ticket:'<path d="M4 6h16v4a2 2 0 000 4v4H4v-4a2 2 0 000-4z"/>'
};
const icon = n => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[n]}</svg>`;

const day = (n = 0) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };

// Data tiket, pengaturan, dan sesi berasal dari server (lihat applyState()).
let tickets = [];
const NOFILTER = () => ({q:'', lane:'', project:'', status:'', priority:'', department:'', quick:cfg.defaultQuick});
applyConfig();
let role = 'user', userName = '', userDept = '', filters = NOFILTER();
let logged = false;
function setSession(account) {
  logged = Boolean(account); role = account?.role || 'user'; userName = account?.name || ''; userDept = account?.department || ''; filters = NOFILTER();
}
function loginView() {
  return `<form id="login-form"><svg class="hrs" viewBox="0 0 147 80" role="img" aria-label="Hirose"><path transform="translate(41,0)" d="M0 0 C5.2658008 -0.06915205 10.53000412 -0.12879947 15.79589844 -0.16479492 C17.58436443 -0.17981184 19.37279403 -0.20023158 21.16113281 -0.22631836 C23.74293031 -0.26301615 26.32423779 -0.27979745 28.90625 -0.29296875 C29.69616333 -0.30845261 30.48607666 -0.32393646 31.29992676 -0.33988953 C38.03827757 -0.34189807 43.45081302 1.0049841 48.875 5.25 C54.3230026 12.30035631 53.60347856 21.52427879 53 30 C51.99377637 34.7065299 50.14728694 38.72369854 48 43 C57.97288613 56.14299484 57.97288613 56.14299484 72.5390625 62.41796875 C78.40124565 62.78154515 84.15491797 62.52417825 90 62 C90 56.39 90 50.78 90 45 C84.71970903 45.1569867 84.71970903 45.1569867 79.44116211 45.36035156 C74.06612567 45.4401629 70.13298635 44.56693382 66 41 C61.34463276 35.14300388 61.38841199 29.73256618 61.5 22.4375 C61.47679688 20.91479492 61.47679688 20.91479492 61.453125 19.36132812 C61.4840652 13.44014768 61.80985028 9.53234529 66 5 C70.64486517 1.25246756 74.20270707 0.4407726 80.0234375 0.609375 C80.76961334 0.61503479 81.51578918 0.62069458 82.28457642 0.62652588 C84.64872637 0.64877102 87.01131459 0.69894016 89.375 0.75 C90.98565507 0.77008056 92.59633409 0.7883286 94.20703125 0.8046875 C98.13909448 0.84518249 102.0678165 0.92348183 106 1 C106 6.28 106 11.56 106 17 C96.76 17 87.52 17 78 17 C78 20.96 78 24.92 78 29 C79.22976562 28.95359375 80.45953125 28.9071875 81.7265625 28.859375 C83.3593506 28.82183964 84.99216511 28.78544138 86.625 28.75 C87.43324219 28.71648438 88.24148437 28.68296875 89.07421875 28.6484375 C94.54978315 28.55940393 97.78468677 29.16789706 102 33 C107.09196326 39.29505607 106.56778078 45.72464036 106.4375 53.5625 C106.44458984 54.76841797 106.45167969 55.97433594 106.45898438 57.21679688 C106.41474988 63.3790018 106.20868853 67.58854607 103 73 C94.08736549 81.04310919 79.73311767 79.47547637 68.265625 79.13671875 C60.9834982 78.75826712 56.17795592 77.40566504 50.71313477 72.25927734 C48.16782013 69.34184427 45.84868437 66.33718371 43.64013672 63.15820312 C40.2948883 58.75629839 35.9207191 55.39311416 31.46875 52.1640625 C28.4818083 49.82903268 26.31691404 47.85916904 25.65625 43.98339844 C25.31118877 38.96491413 25.59035729 34.00674425 26 29 C29.3 29 32.6 29 36 29 C36 25.04 36 21.08 36 17 C29.73 17 23.46 17 17 17 C17 31.85 17 46.7 17 62 C19.31 62 21.62 62 24 62 C24 67.28 24 72.56 24 78 C16.08 78 8.16 78 0 78 C0 67.11 0 56.22 0 45 C-5.61 45 -11.22 45 -17 45 C-17 55.89 -17 66.78 -17 78 C-24.92 78 -32.84 78 -41 78 C-41 72.72 -41 67.44 -41 62 C-38.36 62 -35.72 62 -33 62 C-33 47.15 -33 32.3 -33 17 C-35.64 17 -38.28 17 -41 17 C-41 11.72 -41 6.44 -41 1 C-33.08 1 -25.16 1 -17 1 C-17 10.24 -17 19.48 -17 29 C-11.39 29 -5.78 29 0 29 C0 19.43 0 9.86 0 0 Z "/></svg><h1>${esc(cfg.appName)}</h1>
    <div class="fg"><label for="account">Akun</label><input id="account" autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="40" required></div>
    <div class="fg"><label for="pin">PIN</label><input id="pin" type="password" inputmode="numeric" autocomplete="current-password" required></div>
    <div class="err" id="err" role="alert"></div><button class="btn pri">Masuk</button></form>`;
}
async function login() {
  const btn = $('#login-form button');
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    applyState(await api('POST', 'api/auth/login', {name: $('#account').value.trim(), pin: $('#pin').value}));
    lastView = null; history.replaceState(null, '', location.pathname); render();
  } catch (e) { $('#err').textContent = e.message; $('#pin').value = ''; $('#pin').focus(); }
  finally { btn.disabled = false; }
}

const isAdmin = () => role === 'admin';
// Server sudah menyaring: admin menerima semua tiket, user hanya tiket departemennya.
const visible = () => tickets;
// Info departemen baru ditampilkan bila ada lebih dari satu departemen.
const multiDept = () => cfg.departments.length > 1;
const deptOf = name => cfg.users.find(u => u.name === name)?.department;
const done = t => ['Done','Closed'].includes(t.status);
const inactive = t => done(t) || t.status === 'Rejected';
const late = t => Boolean(t.due) && t.due < day() && !inactive(t);
const review = t => ['Submitted','Under Review','Reopened'].includes(t.status);
const working = t => ['In Progress','Testing'].includes(t.status);
const rank = t => (late(t) ? 0 : 10) + (PRIO.includes(t.priority) ? PRIO.indexOf(t.priority) + 1 : PRIO.length + 1);
const QUICK = {aktif:['Aktif', t => !inactive(t)], review:['Perlu ditinjau', review], kerja:['Dikerjakan', working],
  telat:['Lewat target', late], selesai:['Selesai', done], semua:['Semua', () => true]};

const fmt = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('id-ID',{day:'numeric',month:'short',year:'numeric'}) : '—';
const pill = s => `<span class="pill ${TONE[s] || ''}">${esc(LABEL[s] || s)}</span>`;
const prio = p => p ? `<span class="pill ${PTONE[p] || ''}">${esc(p)}</span>` : '<span class="muted">—</span>';
const opts = (list, val, labels = {}) => list.map(x => `<option value="${esc(x)}" ${x === val ? 'selected' : ''}>${esc(labels[x] || x)}</option>`).join('');

let timer;
function notify(text) { $('#toast').textContent = text; clearTimeout(timer); timer = setTimeout(() => $('#toast').textContent = '', 2600); }
// ---------- Koneksi server ----------
class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }
async function api(method, url, body) {
  let res;
  try {
    res = await fetch(url, {method, credentials:'same-origin', cache:'no-store',
      headers: body === undefined ? {'X-ProjectDesk':'1'} : {'Content-Type':'application/json', 'X-ProjectDesk':'1'},
      body: body === undefined ? undefined : JSON.stringify(body)});
  } catch { throw new ApiError(0, 'Tidak dapat terhubung ke server.'); }
  const data = (res.headers.get('content-type') || '').includes('application/json') ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    if (res.status === 401 && logged) { setSession(null); tickets = []; history.replaceState(null, '', location.pathname); render(); }
    if (res.status === 409 && data?.state) { applyState(data.state); render(); }
    throw new ApiError(res.status, data?.error || 'Terjadi kesalahan server.');
  }
  return data;
}
function applyState(s) {
  if (!s) return;
  cfg = merge(s.cfg || {}); applyConfig();
  const stamp = at => new Date(at).toLocaleString('id-ID',{dateStyle:'medium',timeStyle:'short'});
  tickets = (s.tickets || []).map(t => ({...t, comments:(t.comments || []).map(c => ({...c, time: c.time || stamp(c.at)}))}));
  const a = s.session;
  if (!a) { if (logged) setSession(null); }
  else if (!logged || a.role !== role || a.name !== userName || (a.department || '') !== userDept) setSession(a);
}
let inflight = false;
// Kirim perubahan → server memvalidasi → tampilkan data terbaru dari server.
async function mutate(method, url, body, ok) {
  if (inflight) return null;
  inflight = true;
  try { const s = await api(method, url, body); applyState(s); render(); if (ok) notify(ok); return s; }
  catch (e) { notify(e.message); return null; }
  finally { inflight = false; }
}
function changeStatus(t, s, ok) {
  if (!t || !Object.hasOwn(LABEL, s) || t.status === s) return render();
  return mutate('PATCH', `api/tickets/${encodeURIComponent(t.id)}`, {version:t.version, status:s}, ok);
}
async function sync() {
  try { applyState(await api('GET', 'api/state')); return true; }
  catch (e) { notify(e.message); return false; }
}

// Routing via hash: tombol Back browser dan link per tiket berfungsi
const route = () => { const [page, id] = location.hash.slice(1).split('/'); return {page: page || 'dashboard', id}; };
function go(hash) { if (location.hash === '#' + hash) render(); else location.hash = hash; }
function openList(quick, extra = {}) { filters = {...NOFILTER(), quick, ...extra}; go('tickets'); }

const header = title => `<div class="head"><h1>${title}</h1>
  <button class="btn pri" data-go="new">${icon('plus')}${isAdmin() ? 'Catat tiket' : 'Buat tiket'}</button></div>`;

function table(list) {
  if (!list.length) return '<div class="empty">Tidak ada tiket yang sesuai.</div>';
  return `<table><thead><tr><th>Permintaan</th><th>Status</th><th>Prioritas</th><th>Proyek</th><th>Target</th></tr></thead><tbody>${list.map(t => `
    <tr data-open="${esc(t.id)}" tabindex="0">
      <td><strong>${esc(t.title)}</strong><br><small>${esc(t.id)} · ${esc(t.requester)}${multiDept() ? ' · ' + esc(t.department) : ''}</small></td>
      <td>${pill(t.status)}</td><td>${prio(t.priority)}</td><td>${esc(t.project)}</td>
      <td class="${late(t) ? 'late' : ''}">${fmt(t.due)}</td>
    </tr>`).join('')}</tbody></table>`;
}

function dashboard() {
  const v = visible();
  const metric = (label, q) => { const n = v.filter(QUICK[q][1]).length;
    return `<button class="metric ${q === 'telat' && n ? 'alert' : ''}" data-quick="${q}"><small>${label}</small><b data-count="${n}">${n}</b></button>`; };
  const focus = v.filter(t => !inactive(t) && (late(t) || review(t) || ['Critical','High'].includes(t.priority))).sort((a, b) => rank(a) - rank(b));
  const recent = [...v].sort((a, b) => b.created.localeCompare(a.created)).slice(0, 5);
  return header(isAdmin() ? 'Ringkasan' : 'Halo, ' + esc(userName)) +
    `<div class="cards">${metric('Tiket aktif','aktif')}${metric('Perlu ditinjau','review')}
     ${metric('Dikerjakan','kerja')}${isAdmin() ? metric('Lewat target','telat') : metric('Selesai','selesai')}</div>${isAdmin() ? charts() : ''}
     <div class="split"><section class="panel"><div class="phead"><h2>Terbaru</h2><button class="btn sm" data-quick="semua">Lihat semua</button></div>${table(recent)}</section>
     <section class="panel"><h2>${isAdmin() ? 'Perlu perhatian' : 'Menunggu konfirmasi kamu'}</h2>${
       (isAdmin() ? focus : v.filter(t => t.status === 'Done' && t.requester === userName)).slice(0, 6).map(t => `<button class="item" data-open="${esc(t.id)}">
        <strong>${esc(t.title)}</strong><small class="${late(t) ? 'late' : ''}">${esc(t.id)} · ${late(t) ? 'Lewat target ' + fmt(t.due) : LABEL[t.status]}${t.priority ? ' · ' + esc(t.priority) : ''}</small></button>`).join('')
       || '<div class="empty">Tidak ada.</div>'}</section></div>`;
}

const tip = text => `data-tip="${esc(text)}"`;
const COLORS = ['#2a78d6','#eb6834','#1baf7a','#eda100','#4a3aa7'];
const go2 = f => `data-chart="${esc(JSON.stringify(f))}" tabindex="0" role="button"`;
const panel = (cls, title, body) => `<section class="panel ${cls}"><h2 class="fg">${title}</h2>${body}</section>`;
const arc = (pct, start, color, extra = '') => `<circle class="arc" cx="21" cy="21" r="16" fill="none" stroke="${color}" pathLength="100" stroke-dasharray="${pct} ${100 - pct}" stroke-dashoffset="${-start}" transform="rotate(-90 21 21)" ${extra}></circle>`;
const track = '<circle cx="21" cy="21" r="16" fill="none" stroke="#edf0f5"></circle>';

function trendChart() {
  const days = Array.from({length:cfg.trendDays}, (_, i) => day(i - cfg.trendDays + 1));
  const data = days.map(d => [d, tickets.filter(t => t.created === d).length, tickets.filter(t => t.closedAt === d).length]);
  data.forEach((r, i) => { if (i) { r[1] += data[i - 1][1]; r[2] += data[i - 1][2]; } });
  const max = Math.max(2, ...data.flatMap(r => [r[1], r[2]]));
  const line = i => data.map((r, x) => `${x ? 'L' : 'M'}${(x + .5) / data.length * 1000} ${190 - r[i] / max * 180}`).join('');
  const area = `${line(1)}L${(data.length - .5) / data.length * 1000} 190L${500 / data.length} 190Z`;
  return panel('c8', `Masuk vs ditutup · kumulatif dalam ${cfg.trendDays} hari`, `<div class="legend"><span><i style="background:var(--s1)"></i>Masuk</span><span><i style="background:var(--s2)"></i>Selesai</span><span style="margin-left:auto">maks ${max}</span></div>
    <div class="plot"><svg viewBox="0 0 1000 190" preserveAspectRatio="none" aria-hidden="true"><path d="${area}" style="fill:#2a78d6;fill-opacity:.12;stroke:none"/><path d="${line(1)}" style="stroke:var(--s1)"/><path d="${line(2)}" style="stroke:var(--s2)"/></svg>
    <div class="hit">${data.map(([d, a, b]) => `<div class="col" ${tip(`${fmt(d)}\nMasuk: ${a}\nSelesai: ${b}`)}></div>`).join('')}</div></div>
    <div class="axis"><span>${fmt(days[0])}</span><span>${fmt(days.at(-1))}</span></div>`);
}
function donutChart() {
  const data = LANES.map(([name, group], i) => ({name, group, color:COLORS[i], n:tickets.filter(t => group.includes(t.status)).length}));
  const total = tickets.length; let start = 0;
  const arcs = data.filter(d => d.n).map(d => { const p = d.n / total * 100, a = arc(Math.max(p - .8, .5), start, d.color, `${go2({quick:'semua', lane:d.name})} ${tip(`${d.name}: ${d.n}`)}`); start += p; return a; }).join('');
  return panel('c4', 'Status', `<div class="donut"><svg viewBox="0 0 42 42">${track}${arcs}<text x="21" y="23.5" font-size="8">${total}</text></svg>
    <div class="keys">${data.map(d => `<button ${go2({quick:'semua', lane:d.name})}><i style="background:${d.color}"></i>${d.name}<b>${d.n}</b></button>`).join('')}</div></div>`);
}
function priorityChart() {
  const rows = [...PRIO, ''].map(p => [p, tickets.filter(t => !inactive(t) && (t.priority || '') === p).length]);
  const max = Math.max(1, ...rows.map(r => r[1]));
  return panel('c4', 'Prioritas aktif', `<div style="margin:auto 0">${rows.map(([p, n]) => `<button class="hbar" ${go2({quick:'aktif', priority:p || '-'})}><span>${esc(p || 'Belum diatur')}</span><span class="track">${n ? `<i style="width:${n / max * 100}%"></i>` : ''}</span><b>${n}</b></button>`).join('')}</div>`);
}
function gaugeChart() {
  const list = tickets.filter(t => t.status === 'Closed' && t.closedAt && t.due), ok = list.filter(t => t.closedAt <= t.due).length;
  const pct = list.length ? Math.round(ok / list.length * 100) : null;
  return panel('c3', 'Selesai tepat waktu', `<div class="gauge"><svg viewBox="0 0 100 58"><path d="M10 50A40 40 0 0 1 90 50" style="stroke:#edf0f5"/>${pct ? `<path class="arc" d="M10 50A40 40 0 0 1 90 50" pathLength="100" stroke-dasharray="${pct} 100" style="stroke:var(--brand)"/>` : ''}<text x="50" y="48" font-size="15">${pct === null ? '—' : pct + '%'}</text></svg><small>${ok} dari ${list.length} tiket</small></div>`);
}
function ringChart() {
  return panel('c5', 'Progres proyek', `<div class="rings">${Object.keys(PROJECTS).map(p => {
    const all = tickets.filter(t => t.project === p), ok = all.filter(done).length, pct = all.length ? Math.round(ok / all.length * 100) : 0;
    return `<button ${go2({quick:'semua', project:p})}><svg viewBox="0 0 42 42">${track}${pct ? arc(pct, 0, 'var(--s1)') : ''}<text x="21" y="24" font-size="8">${pct}%</text></svg><strong>${esc(p)}</strong><small>${all.filter(t => !inactive(t)).length} aktif</small></button>`;
  }).join('')}</div>`);
}
function charts() {
  const c = cfg.charts, out = [c.trend && trendChart(), c.status && donutChart(), c.priority && priorityChart(), c.ontime && gaugeChart(), c.project && ringChart()].filter(Boolean);
  return out.length ? `<div class="charts">${out.join('')}</div>` : '';
}

function settings() {
  const row = (kind, old, name, extra) => `<div class="srow ${extra === undefined ? 'one' : ''} ${kind === 'users' ? 'u' : ''}" data-kind="${kind}" data-old="${esc(old)}"><input class="n" value="${esc(name)}" aria-label="Nama" placeholder="Nama" required maxlength="40">${extra ?? ''}<button type="button" class="btn sm" data-del aria-label="Hapus">✕</button></div>`;
  const projectRow = (p, old = p.name) => row('projects', old, p.name, `<input class="x" value="${esc(p.code)}" placeholder="Kode" aria-label="Kode" required maxlength="5">`);
  const prioRow = (p, old = p.name) => row('priorities', old, p.name, `<input class="x" type="number" min="0" max="365" value="${p.days}" aria-label="SLA hari" title="SLA (hari), 0 = tanpa target">`);
  const userRow = (u, old = u.name) => row('users', old, u.name, `<select class="d" aria-label="Departemen">${opts(cfg.departments, u.department || cfg.departments[0])}</select><input class="x" type="password" value="" placeholder="${old ? '••••' : 'PIN'}" aria-label="PIN" ${old ? '' : 'required '}minlength="4" maxlength="64" autocomplete="new-password">`);
  settings.blank = {departments:() => row('departments','',''), users:() => userRow({name:'',pin:''}), projects:() => projectRow({name:'',code:''}), priorities:() => prioRow({name:'',days:7}), types:() => row('types','',''), sources:() => row('sources','','')};
  const list = (kind, title, hint, html) => `<section class="panel"><h2>${title}</h2>${hint ? `<p class="fg"><small>${hint}</small></p>` : ''}<div id="list-${kind}">${html}</div><button type="button" class="btn sm" data-add="${kind}">+ Tambah</button></section>`;
  const input = (id, label, value, extra = '') => `<div class="fg"><label for="${id}">${label}</label><input id="${id}" value="${esc(value)}" ${extra}></div>`;
  return `<div class="head"><h1>Pengaturan</h1></div>
  <form id="settings">
  <section class="panel"><h2 class="fg">Umum</h2><div class="grid2">
    ${input('s-app','Nama aplikasi',cfg.appName,'required maxlength="30"')}${input('s-admin','Nama admin',cfg.adminName,'required maxlength="40"')}
    ${input('s-pin','PIN admin','','type="password" placeholder="••••" inputmode="numeric" minlength="4" maxlength="64" autocomplete="new-password"')}${input('s-accent','Warna utama',cfg.accent,'type="color"')}
    <div class="fg"><label for="s-quick">Filter awal daftar tiket</label><select id="s-quick">${opts(Object.keys(QUICK), cfg.defaultQuick, Object.fromEntries(Object.entries(QUICK).map(([k, v]) => [k, v[0]])))}</select></div>
    <div class="fg"><label for="s-days">Rentang grafik tren</label><select id="s-days">${opts(['7','14','30'], String(cfg.trendDays), {7:'7 hari',14:'14 hari',30:'30 hari'})}</select></div></div>
    <label>Grafik di Ringkasan</label><div class="row" style="justify-content:flex-start;gap:16px">${Object.entries({trend:'Tren',status:'Status',priority:'Prioritas',ontime:'Tepat waktu',project:'Proyek'}).map(([k, n]) => `<label><input type="checkbox" style="width:auto" data-chartopt="${k}" ${cfg.charts[k] ? 'checked' : ''}> ${n}</label>`).join('')}</div></section>
  <div class="pgrid">
    ${list('departments','Departemen','User hanya melihat tiket departemennya', cfg.departments.map(x => row('departments', x, x)).join(''))}
    ${list('users','Akun user','Nama · departemen · PIN', cfg.users.map(u => userRow(u)).join(''))}
    ${list('projects','Proyek','', cfg.projects.map(p => projectRow(p)).join(''))}
    ${list('priorities','Prioritas & SLA','Angka = target (hari)', cfg.priorities.map(p => prioRow(p)).join(''))}
    ${list('types','Jenis permintaan','', cfg.types.map(x => row('types', x, x)).join(''))}
    ${list('sources','Sumber permintaan','', cfg.sources.map(x => row('sources', x, x)).join(''))}
  </div>
  <section class="panel"><h2 class="fg">Nama status</h2><div class="grid2">${Object.keys(DEFAULTS.labels).map(k => `<div class="fg"><label>${k}<input data-label="${k}" value="${esc(cfg.labels[k])}" required maxlength="30"></label></div>`).join('')}</div></section>
  <button class="btn pri">Simpan pengaturan</button></form>
  <section class="panel" style="margin-top:18px"><h2 class="fg">Data</h2><div class="row" style="justify-content:flex-start">
    <button class="btn" data-data="export">Export backup (JSON)</button><label class="btn" style="margin:0">Import backup<input type="file" id="import" accept=".json" hidden></label>
    <button class="btn" data-data="defaults">Pengaturan default</button><button class="btn" data-data="reset">Data contoh</button><button class="btn late" data-data="clear">Hapus semua tiket</button></div></section>`;
}

function saveSettings() {
  const val = id => $(id).value.trim();
  const lists = {};
  for (const kind of ['departments','users','projects','priorities','types','sources']) {
    const rows = [...document.querySelectorAll(`[data-kind="${kind}"]`)].map(r => ({old:r.dataset.old, name:r.querySelector('.n').value.trim(), x:r.querySelector('.x')?.value.trim() ?? '', d:r.querySelector('.d')?.value ?? ''}));
    const names = rows.map(r => r.name.toLowerCase());
    if (!rows.length || names.includes('') || new Set(names).size !== names.length) return notify('Daftar tidak boleh kosong atau bernama kembar.');
    lists[kind] = rows;
  }
  const charts = {}, labels = {};
  document.querySelectorAll('[data-chartopt]').forEach(i => charts[i.dataset.chartopt] = i.checked);
  document.querySelectorAll('[data-label]').forEach(i => labels[i.dataset.label] = i.value.trim());
  filters = NOFILTER();
  return mutate('PUT', 'api/settings', {appName:val('#s-app'), adminName:val('#s-admin'), adminPin:val('#s-pin'), accent:val('#s-accent'),
    defaultQuick:val('#s-quick'), trendDays:Number(val('#s-days')), charts, labels, lists}, 'Pengaturan disimpan');
}
async function dataAction(kind) {
  if (kind === 'export') {
    try {
      const data = await api('GET', 'api/admin/export');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type:'application/json'}));
      a.download = `projectdesk-backup-${day()}.json`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch (e) { notify(e.message); }
    return;
  }
  if (kind === 'clear') { if (confirm('Hapus semua tiket? Tidak bisa dibatalkan.')) await mutate('POST', 'api/admin/clear', {}, 'Semua tiket dihapus'); return; }
  if (!confirm(kind === 'reset' ? 'Semua tiket diganti data contoh. Lanjut?' : 'Kembalikan pengaturan ke default? Nama yang sudah diubah di tiket tidak ikut kembali.')) return;
  await mutate('POST', kind === 'reset' ? 'api/admin/sample' : 'api/admin/settings/default', {}, kind === 'reset' ? 'Data contoh dimuat' : 'Pengaturan dikembalikan ke default');
}
function matching() {
  const q = filters.q.toLowerCase();
  return visible().filter(t => QUICK[filters.quick][1](t)
    && (!filters.lane || LANES.find(l => l[0] === filters.lane)?.[1].includes(t.status))
    && (!filters.project || t.project === filters.project)
    && (!filters.status || t.status === filters.status)
    && (!filters.priority || (t.priority || '-') === filters.priority)
    && (!filters.department || t.department === filters.department)
    && (!q || `${t.id} ${t.title} ${t.requester} ${t.department} ${t.description}`.toLowerCase().includes(q)))
    .sort((a, b) => rank(a) - rank(b) || b.created.localeCompare(a.created));
}

function listing() {
  return header(isAdmin() ? 'Semua tiket' : 'Tiket ' + esc(userDept)) +
    `<section class="panel"><div class="chips">${Object.entries(QUICK).map(([k, [name, fn]]) =>
      `<button class="chip ${filters.quick === k ? 'on' : ''}" data-quick="${k}">${name} ${visible().filter(fn).length}</button>`).join('')}</div>
    <div class="filters ${isAdmin() && multiDept() ? 'dep' : ''}">
      <input data-f="q" id="search" value="${esc(filters.q)}" placeholder="Cari tiket…" aria-label="Cari tiket">
      <select data-f="project" aria-label="Proyek"><option value="">Semua proyek</option>${opts(Object.keys(PROJECTS), filters.project)}</select>
      <select data-f="status" aria-label="Status"><option value="">Semua status</option>${opts(Object.keys(LABEL), filters.status, LABEL)}</select>
      <select data-f="priority" aria-label="Prioritas"><option value="">Semua prioritas</option>${opts([...PRIO, '-'], filters.priority, {'-':'Belum ditentukan'})}</select>
      ${isAdmin() && multiDept() ? `<select data-f="department" aria-label="Departemen"><option value="">Semua departemen</option>${opts(cfg.departments, filters.department)}</select>` : ''}
    </div><div id="results">${table(matching())}</div></section>`;
}

function board() {
  return header('Papan kerja') +
    `<div class="board">${LANES.map(([name, group], i) => {
      const list = tickets.filter(t => group.includes(t.status)).sort((a, b) => rank(a) - rank(b));
      return `<div class="lane" data-lane="${i}"><h2><span>${name}</span><span>${list.length}</span></h2>${list.map(t => `
        <article class="task" draggable="true" tabindex="0" data-open="${esc(t.id)}">
          <small>${esc(t.id)} · ${esc(t.project)}</small><strong>${esc(t.title)}</strong>
          <span class="row">${pill(t.status)}${prio(t.priority)}</span>
          <span class="row" style="margin-top:8px"><small>${esc(t.requester)}</small><small class="${late(t) ? 'late' : ''}">${t.due ? fmt(t.due) : ''}</small></span>
          <select class="move" data-move="${esc(t.id)}" aria-label="Pindahkan">${opts(Object.keys(LABEL), t.status, LABEL)}</select>
        </article>`).join('')}</div>`;
    }).join('')}</div>`;
}

function projects() {
  return header('Proyek') + `<div class="pgrid">${Object.keys(PROJECTS).map(p => {
    const all = tickets.filter(t => t.project === p), ok = all.filter(done).length, pct = all.length ? Math.round(ok / all.length * 100) : 0;
    return `<button class="panel proj" data-project="${esc(p)}"><h2>${esc(p)}</h2><div class="bar"><i style="width:${pct}%"></i></div>
      <span class="row"><small>${all.filter(t => !inactive(t)).length} aktif · ${ok} selesai</small><small class="${all.some(late) ? 'late' : ''}">${all.filter(late).length} lewat target</small></span></button>`;
  }).join('')}</div>`;
}

function form() {
  return header(isAdmin() ? 'Catat tiket' : 'Buat tiket') +
    `<form id="form" class="panel">
    <div class="grid2"><div class="fg"><label for="project">Proyek</label><select id="project">${opts(Object.keys(PROJECTS))}</select></div>
    <div class="fg"><label for="type">Jenis</label><select id="type">${opts(TYPES)}</select></div></div>
    <div class="fg"><label for="title">Judul</label><input id="title" maxlength="120" required placeholder="Contoh: Grafik shift 2 tidak tampil"></div>
    <div class="fg"><label for="desc">Deskripsi</label><textarea id="desc" maxlength="4000" required placeholder="Apa yang terjadi, langkah mengulanginya, dan hasil yang diharapkan"></textarea></div>
    <div class="fg"><label for="file">Screenshot (opsional, maks. 1 MB)</label><input type="file" id="file" accept="image/*"></div>
    ${isAdmin() ? `<div class="grid2">
      <div class="fg"><label for="requester">Pemohon</label><select id="requester">${opts([...cfg.users.map(u => u.name), cfg.adminName])}</select></div>
      <div class="fg"><label for="source">Sumber</label><select id="source">${opts(cfg.sources)}</select></div>
      <div class="fg"><label for="priority">Prioritas</label><select id="priority"><option value="">Belum ditentukan</option>${opts(PRIO)}</select></div>
      <div class="fg"><label for="due">Target selesai</label><input type="date" id="due" min="${day()}"></div>
      ${multiDept() ? `<div class="fg"><label for="department">Departemen</label><select id="department" disabled>${opts(cfg.departments, deptOf(cfg.users[0]?.name))}</select></div>` : ''}</div>`
    : ''}
    <button class="btn pri">${isAdmin() ? 'Simpan tiket' : 'Kirim permintaan'}</button>
    <button type="button" class="btn" data-go="tickets">Batal</button></form>`;
}

function detail(id) {
  const t = visible().find(x => x.id === id);
  if (!t) return '<div class="panel">Tiket tidak ditemukan. <button class="btn sm" data-go="tickets">Ke daftar tiket</button></div>';
  return `<button class="btn sm" data-go="tickets" style="margin-bottom:14px">← Daftar tiket</button>
  <div class="detail"><div>
    <section class="panel"><div class="row"><small>${esc(t.id)} · ${esc(t.project)}</small>${pill(t.status)}</div>
      <h1 style="margin:12px 0 8px">${esc(t.title)}</h1><p style="white-space:pre-wrap">${esc(t.description)}</p>
      ${t.hasImage ? `<img class="shot" src="api/tickets/${encodeURIComponent(t.id)}/image?v=${t.version}" alt="Lampiran tiket">` : ''}
      <p style="margin-top:14px"><small>${esc(t.requester)}${multiDept() ? ' · ' + esc(t.department) : ''} · ${esc(t.type)} · via ${esc(t.source)} · dibuat ${fmt(t.created)}</small></p></section>
    <section class="panel"><h2 style="margin-bottom:14px">Diskusi & riwayat</h2>
      ${t.comments.map(c => `<div class="log ${c.system ? 'sys' : ''}"><strong>${esc(c.by)}</strong> <small>${esc(c.time)}</small><p>${esc(c.text)}</p></div>`).join('') || '<p class="fg">Belum ada aktivitas.</p>'}
      <div class="fg"><textarea id="comment" aria-label="Komentar" placeholder="Tulis komentar…"></textarea></div>
      <button class="btn pri sm" id="send">Kirim komentar</button></section></div>
  <section class="panel">${isAdmin() ? `<h2 class="fg">Kelola tiket</h2>
    <div class="fg"><label for="dstatus">Status</label><select id="dstatus">${opts(Object.keys(LABEL), t.status, LABEL)}</select></div>
    <div class="fg"><label for="dprio">Prioritas</label><select id="dprio"><option value="">Belum ditentukan</option>${opts(PRIO, t.priority)}</select></div>
    <div class="fg"><label for="ddue">Target selesai</label><input type="date" id="ddue" value="${esc(t.due)}"></div>
    <button class="btn pri" id="save" style="width:100%">Simpan perubahan</button>`
  : `<h2 class="fg">Informasi tiket</h2><p class="fg">Status<br>${pill(t.status)}</p><p class="fg">Prioritas<br>${prio(t.priority)}</p><p class="fg">Target selesai<br><strong>${fmt(t.due)}</strong></p>
    ${t.status === 'Done' && t.requester === userName ? '<p class="fg">Sudah sesuai?</p><div class="row"><button class="btn pri" data-confirm="Closed">Ya, tutup tiket</button><button class="btn" data-confirm="Reopened">Buka lagi</button></div>' : ''}`}
  </section></div>`;
}

let lastView;
function countUp() {
  if (matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  document.querySelectorAll('[data-count]').forEach(el => { const n = +el.dataset.count, t0 = performance.now();
    const step = now => { const k = Math.min(1, (now - t0) / 600); el.textContent = Math.round(n * k); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step); });
}
function render() {
  $('#login').hidden = logged; $('.app').hidden = !logged; $('#mnav').hidden = !logged;
  document.title = cfg.appName;
  if (!logged) { $('#view').innerHTML = $('#nav').innerHTML = $('#mnav').innerHTML = ''; $('#tip').textContent = ''; if (!$('#login-form')) $('#login').innerHTML = loginView(); return; }
  $('#login').innerHTML = '';
  $('#me').textContent = isAdmin() ? cfg.adminName : userName;
  let {page, id} = route();
  if (!isAdmin() && ['board','projects','settings'].includes(page)) page = 'dashboard';
  const nav = isAdmin()
    ? [['dashboard','home','Ringkasan'],['tickets','list','Semua tiket'],['board','board','Papan kerja'],['projects','folder','Proyek'],['settings','gear','Pengaturan']]
    : [['dashboard','home','Beranda'],['tickets','list','Tiket departemen'],['new','plus','Buat tiket']];
  const pending = tickets.filter(review).length;
  const html = nav.map(([p, i, name]) => `<button data-go="${p}" class="${page === p ? 'on' : ''}">${icon(i)}<span>${name}</span>${isAdmin() && p === 'tickets' && pending ? `<span class="count">${pending}</span>` : ''}</button>`).join('');
  $('#nav').innerHTML = $('#mnav').innerHTML = html;
  $('#who').innerHTML = `<span class="ava">${esc((isAdmin() ? cfg.adminName : userName).split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase())}</span><div><strong>${esc(isAdmin() ? cfg.adminName : userName)}</strong><br><small>${isAdmin() ? 'Administrator' : 'Pengguna · ' + esc(userDept)}</small></div>`;
  $('#appname').textContent = cfg.appName; $('#tip').textContent = '';
  $('#view').innerHTML = {dashboard, tickets:listing, board, projects, settings, new:form, detail:() => detail(id)}[page]?.() ?? dashboard();
  const key = role + location.hash, fresh = key !== lastView; lastView = key;
  $('#view').classList.remove('enter');
  if (fresh) { void $('#view').offsetWidth; $('#view').classList.add('enter'); countUp(); }
}

async function create(image) {
  if (inflight) return;
  const body = {project:$('#project').value, type:$('#type').value, title:$('#title').value.trim(), description:$('#desc').value.trim()};
  if (isAdmin()) Object.assign(body, {requester:$('#requester').value.trim(), source:$('#source').value, priority:$('#priority').value, due:$('#due').value,
    department:$('#department')?.value || cfg.departments[0]});
  if (image) body.image = image;
  inflight = true;
  try { const s = await api('POST', 'api/tickets', body); applyState(s); go('detail/' + s.created); notify(`Tiket ${s.created} dibuat`); }
  catch (e) { notify(e.message); }
  finally { inflight = false; }
}

const current = () => tickets.find(t => t.id === route().id);
const ticketUrl = (t, rest = '') => `api/tickets/${encodeURIComponent(t.id)}${rest}`;

document.addEventListener('click', e => {
  const el = e.target.closest('[data-go],[data-open],[data-quick],[data-project],[data-logout],[data-confirm],[data-chart],[data-add],[data-del],[data-data],#save,#send');
  if (!el || e.target.closest('.move')) return;
  const d = el.dataset;
  if (d.chart) { const f = JSON.parse(d.chart); openList(f.quick, f); }
  else if (d.add) $('#list-' + d.add).insertAdjacentHTML('beforeend', settings.blank[d.add]());
  else if ('del' in d) el.parentElement.remove();
  else if (d.data) dataAction(d.data);
  else if (d.go) go(d.go);
  else if (d.open) go('detail/' + d.open);
  else if (d.quick) openList(d.quick);
  else if (d.project) openList('semua', {project:d.project});
  else if ('logout' in d) {
    api('POST', 'api/auth/logout', {}).catch(() => null)
      .then(s => { setSession(null); tickets = []; if (s) applyState(s); history.replaceState(null, '', location.pathname); render(); });
  }
  else if (d.confirm) { const t = current(); if (t) mutate('POST', ticketUrl(t, '/confirm'), {status:d.confirm, version:t.version}); }
  else if (el.id === 'save') {
    const t = current(); if (!t) return;
    mutate('PATCH', ticketUrl(t), {version:t.version, status:$('#dstatus').value, priority:$('#dprio').value, due:$('#ddue').value}, 'Perubahan disimpan');
  } else {
    const text = $('#comment').value.trim();
    if (!text) return notify('Tulis komentar dulu');
    const t = current(); if (t) mutate('POST', ticketUrl(t, '/comments'), {text});
  }
});

document.addEventListener('input', e => {
  const key = e.target.dataset.f;
  if (!key) return;
  filters[key] = e.target.value;
  // Memilih status tertentu menampilkan semua, supaya hasil tidak tersembunyi oleh chip aktif
  if (key === 'status' && filters.status) { filters.quick = 'semua'; return render(); }
  $('#results').innerHTML = table(matching());
});

document.addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.id === 'login-form') return login();
  if (!logged) return;
  if (e.target.id === 'settings') return saveSettings();
  if (!$('#title').value.trim() || !$('#desc').value.trim()) return notify('Judul dan deskripsi wajib diisi.');
  const file = $('#file').files[0];
  if (!file) return create();
  if (file.size > 1024 * 1024) return notify('Ukuran gambar maksimal 1 MB.');
  if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) return notify('Format gambar harus PNG, JPG, GIF, atau WEBP.');
  const reader = new FileReader();
  reader.onload = () => create(reader.result);
  reader.readAsDataURL(file);
});

document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.matches('tr[data-open],article[data-open]')) go('detail/' + e.target.dataset.open);
  if (e.key === '/' && !e.target.matches('input,textarea,select')) { e.preventDefault(); go('tickets'); setTimeout(() => $('#search')?.focus(), 50); }
});

document.addEventListener('mousemove', e => {
  const el = e.target.closest?.('[data-tip]'), box = $('#tip');
  box.textContent = el ? el.dataset.tip : '';
  if (el) { box.style.left = Math.min(e.clientX + 12, innerWidth - 180) + 'px'; box.style.top = e.clientY + 12 + 'px'; }
});

document.addEventListener('change', async e => {
  if (e.target.id === 'requester' && $('#department')) {
    const dept = deptOf(e.target.value);
    $('#department').disabled = Boolean(dept);
    if (dept) $('#department').value = dept;
    return;
  }
  if (e.target.dataset.move) return changeStatus(tickets.find(t => t.id === e.target.dataset.move), e.target.value);
  if (e.target.id !== 'import') return;
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let data;
  try { data = JSON.parse(await file.text()); } catch { return notify('File backup tidak valid.'); }
  if (!data || !Array.isArray(data.tickets) || !data.cfg) return notify('File backup tidak valid.');
  if (!confirm('Data sekarang akan diganti isi backup. Lanjut?')) return;
  const s = await mutate('POST', 'api/admin/import', data, 'Backup berhasil diimpor');
  if (s?.notice) notify(s.notice);
});

let dragged;
document.addEventListener('dragstart', e => { dragged = e.target.closest('.task')?.dataset.open; if (dragged) e.dataTransfer.setData('text/plain', dragged); });
document.addEventListener('dragover', e => { const l = e.target.closest('.lane'); if (l && dragged) { e.preventDefault(); l.classList.add('over'); } });
document.addEventListener('dragleave', e => { const l = e.target.closest('.lane'); if (l && !l.contains(e.relatedTarget)) l.classList.remove('over'); });
document.addEventListener('dragend', () => { dragged = null; document.querySelectorAll('.lane.over').forEach(l => l.classList.remove('over')); });
document.addEventListener('drop', e => {
  const lane = e.target.closest('.lane');
  if (!lane || !dragged) return;
  e.preventDefault();
  const t = tickets.find(x => x.id === dragged), [, group, target] = LANES[lane.dataset.lane];
  dragged = null;
  if (t && !group.includes(t.status)) changeStatus(t, target, `${t.id} → ${LABEL[target]}`); else render();
});

// ---------- Mode gelap ----------
// Pilihan disimpan di browser; tanpa pilihan, mengikuti pengaturan perangkat (lihat theme.js).
const THEME_ICON = {
  dark:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z"/></svg>',
  light:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/></svg>'
};
function paintTheme() {
  const dark = document.documentElement.dataset.theme === 'dark', b = $('#theme');
  b.innerHTML = dark ? THEME_ICON.light : THEME_ICON.dark;
  b.title = b.ariaLabel = dark ? 'Mode terang' : 'Mode gelap';
}
$('#theme').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('projectdesk_theme', next); } catch {}
  paintTheme();
});
paintTheme();

// Sinkronisasi berkala supaya perubahan dari user/perangkat lain ikut tampil.
// Tidak me-render ulang saat user sedang mengetik agar isian tidak hilang.
function safeToRerender() {
  if (!logged) return !$('#pin')?.value && !$('#account')?.value;
  const {page} = route();
  if (page === 'new' || page === 'settings') return false;
  const a = document.activeElement;
  if (a && $('#view').contains(a) && a.matches('input,textarea,select')) return false;
  return !$('#comment')?.value.trim();
}
async function refresh() {
  if (document.hidden || inflight) return;
  const snap = () => JSON.stringify([cfg, tickets, logged, role, userName]);
  const before = snap(), wasLogged = logged;
  if (!(await sync())) return;
  if (logged !== wasLogged || (snap() !== before && safeToRerender())) render();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
setInterval(refresh, 60000);
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); refresh(); });
sync().then(() => render());
})();
