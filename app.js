/* =====================================================================
   MINEVIA front-end (single page app, hash routing, Socket.IO live updates)
   ===================================================================== */
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DAY = 86400000;

/* ---------- device id + fingerprint (anti-alt) ---------- */
function rnd(n) { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map(b => b.toString(16).padStart(2, '0')).join(''); }
let DID; try { DID = localStorage.getItem('mvd'); if (!DID) { DID = rnd(16); localStorage.setItem('mvd', DID); } } catch { DID = rnd(16); }
function cyrb(str) { let h1 = 0xdeadbeef, h2 = 0x41c6ce57; for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); } h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909); h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909); return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0'); }
const FP = (() => { try {
  const c = document.createElement('canvas'); c.width = 200; c.height = 40; const x = c.getContext('2d');
  x.textBaseline = 'top'; x.font = '14px Arial'; x.fillStyle = '#f60'; x.fillRect(10, 5, 80, 25); x.fillStyle = '#069'; x.fillText('Minevia fp ⚓', 4, 8);
  const s = [navigator.userAgent, navigator.language, screen.width + 'x' + screen.height + 'x' + screen.colorDepth, new Date().getTimezoneOffset(), navigator.hardwareConcurrency, navigator.platform, c.toDataURL()].join('|');
  return cyrb(s) + cyrb(s.split('').reverse().join(''));
} catch { return 'nofingerprint0000'; } })();

/* ---------- api ---------- */
async function api(method, url, body) {
  const r = await fetch(url, { method, headers: { 'content-type': 'application/json', 'x-mv': '1', 'x-did': DID, 'x-fp': FP }, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
  let j = {}; try { j = await r.json(); } catch {}
  if (!r.ok) { const e = new Error(j.error || 'Something went wrong'); e.status = r.status; throw e; }
  return j;
}
const GET = u => api('GET', u), POST = (u, b) => api('POST', u, b || {}), PUT = (u, b) => api('PUT', u, b || {}), DEL = u => api('DELETE', u);

/* ---------- state ---------- */
const S = { me: null, meta: null, socket: null, chat: null, cur: null };
const modeById = id => (S.meta.allGamemodes.find(m => m.id === id)) || { id, name: id, color: '#9ca3af' };
const has = p => S.me && (S.me.isOwner || S.me.perms.includes(p));

/* ---------- icons ---------- */
const I = {
  trophy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></svg>',
  sword: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 17.5 3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2"/></svg>',
  list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01"/></svg>',
  mega: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11v2a1 1 0 0 0 1 1h3l6 4V6L7 10H4a1 1 0 0 0-1 1zM17 8a5 5 0 0 1 0 8"/></svg>',
  chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-5.4A8 8 0 1 1 21 12z"/></svg>',
  help: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7M12 17h.01"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
  shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/></svg>',
  wrench: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a4 4 0 0 0 5 5L12 19a2.1 2.1 0 0 1-3-3zM9 15l-6 6"/></svg>',
  bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 8-3 8h18s-3-1-3-8M13.7 21a2 2 0 0 1-3.4 0"/></svg>',
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" width="20" height="20"><path d="M4 6h16M4 12h16M4 18h16"/></svg>',
  out: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></svg>',
  img: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/></svg>',
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-8 9 8M5 10v10h14V10"/></svg>'
};
const MODE_SVG = {
  fireball: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2c.6 3.6 5 5 5 10a5 5 0 0 1-10 0c0-2 .8-3.2 2-4.2.2 1.7 1 2.6 2 2.9-.6-3.2-.4-6 1-8.7z"/></svg>',
  bedfight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 19V7M3 15h18v4M21 15v-3a3 3 0 0 0-3-3h-8v6"/><circle cx="6.5" cy="11" r="1.6"/></svg>',
  siderush: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>',
  blockfight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 2l9 5v10l-9 5-9-5V7zM12 12l9-5M12 12v10M12 12 3 7"/></svg>'
};
function modeIcon(m, lg) {
  m = typeof m === 'string' ? modeById(m) : m;
  const inner = m.icon ? `<img src="${esc(m.icon)}" alt="">` : (MODE_SVG[m.id] || I.sword);
  return `<span class="modeico ${lg ? 'lg' : ''}" style="background:${esc(m.color)}22;color:${esc(m.color)};box-shadow:inset 0 0 0 1px ${esc(m.color)}44">${inner}</span>`;
}

/* ---------- small helpers ---------- */
const FALLBACK = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#3a1a22"/><rect x="2" y="1" width="4" height="4" fill="#d9a07a"/><rect x="1" y="5" width="6" height="3" fill="#e11d2e"/></svg>');
document.addEventListener('error', e => { const t = e.target; if (t && t.tagName === 'IMG' && t.classList.contains('av') && !t.dataset.fb) { t.dataset.fb = 1; t.src = FALLBACK; } }, true);
const av = (ign, cls = '') => `<img class="av ${cls}" src="https://mc-heads.net/avatar/${encodeURIComponent(ign)}/64" alt="" loading="lazy">`;
const tagsHTML = tags => (tags || []).map(t => `<span class="tag" style="color:${esc(t.color)};border-color:${esc(t.color)}66;background:${esc(t.color)}1a" title="${esc(t.name)}">${esc(t.tag)}</span>`).join(' ');
const uname = (ign, tags) => `<span class="uname" data-user="${esc(ign)}">${esc(ign)}</span>${tags && tags.length ? ' ' + tagsHTML(tags) : ''}`;
const tierB = (t, dec) => `<span class="tier ${t ? t[0] : 'none'} ${dec ? 'decayed' : ''}" ${dec ? 'title="Decayed from inactivity"' : ''}>${t ? esc(t) : '–'}</span>`;
const regionB = r => `<span class="region ${esc(r)}">${esc(r)}</span>`;
const fmtDate = ts => ts ? new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '–';
const fmtDT = ts => ts ? new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–';
const ago = ts => { const s = Math.floor((Date.now() - ts) / 1000); if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + 'm ago'; if (s < 86400) return Math.floor(s / 3600) + 'h ago'; return Math.floor(s / 86400) + 'd ago'; };
const daysLeft = ts => { const d = (ts - Date.now()) / DAY; return d >= 1 ? Math.ceil(d) + ' day' + (Math.ceil(d) === 1 ? '' : 's') : Math.max(1, Math.ceil(d * 24)) + ' h'; };
const field = (label, inner) => `<label class="f">${label}${inner}</label>`;
const spinner = '<div class="empty">Loading…</div>';
function toast(text, kind = '', link) {
  const t = document.createElement('div'); t.className = 'toast ' + kind; t.textContent = text;
  t.onclick = () => { if (link) location.hash = link; t.remove(); };
  $('#toasts').appendChild(t); setTimeout(() => t.remove(), 6500);
}
function modal(html, wide) { const m = $('#modal'); m.innerHTML = `<div class="box ${wide ? 'wide' : ''}">${html}</div>`; m.classList.remove('hidden'); }
function closeModal() { $('#modal').classList.add('hidden'); $('#modal').innerHTML = ''; }
function formData(form) { const o = {}; new FormData(form).forEach((v, k) => { if (o[k] !== undefined) { if (!Array.isArray(o[k])) o[k] = [o[k]]; o[k].push(v); } else o[k] = v; }); return o; }
async function safe(fn) { try { return await fn(); } catch (e) { toast(e.message, 'bad'); if (e.status === 401) { S.me = null; location.hash = '#/login'; } } }
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

/* custom dropdown with icons */
function dd(name, options, selected, placeholder = 'Select…') {
  const sel = options.find(o => o.value === selected);
  const row = o => `<span class="row">${o.icon || ''}<span>${esc(o.label)}</span></span>`;
  return `<div class="dd" data-dd><input type="hidden" name="${name}" value="${esc(sel ? sel.value : '')}">
    <button type="button" class="dd-btn" data-act="dd-toggle">${sel ? row(sel) : `<span class="muted">${esc(placeholder)}</span>`}</button>
    <div class="dd-list hidden">${options.map(o => `<div class="dd-opt ${o.value === selected ? 'on' : ''}" data-act="dd-pick" data-value="${esc(o.value)}">${row(o)}</div>`).join('')}</div></div>`;
}
const modeOpts = () => S.meta.gamemodes.map(m => ({ value: m.id, label: m.name, icon: modeIcon(m) }));
const regionOpts = () => S.meta.regions.map(r => ({ value: r, label: { AS: 'Asia (AS)', EU: 'Europe (EU)', NA: 'North America (NA)' }[r], icon: regionB(r) }));

/* ---------- live chat ---------- */
function msgHTML(m) {
  if (m.sys) return `<div class="msg sys" data-id="${m.id}">${esc(m.text)}</div>`;
  const me = S.me.ign.toLowerCase();
  const ping = m.mentions.some(x => x.toLowerCase() === me) || (/(^|\s)@everyone\b/.test(m.text) && m.tags.length);
  const body = esc(m.text).replace(/@([A-Za-z0-9_]{3,16})/g, (all, n) => {
    if (n === 'everyone') return '<span class="mention me">@everyone</span>';
    const known = m.mentions.find(x => x.toLowerCase() === n.toLowerCase());
    return known ? `<span class="mention ${known.toLowerCase() === me ? 'me' : ''}" data-user="${esc(known)}">@${esc(known)}</span>` : all;
  });
  const canDel = m.ign.toLowerCase() === me || has('delete_messages');
  return `<div class="msg ${ping ? 'ping' : ''}" data-id="${m.id}">${av(m.ign)}<div class="grow"><div>${uname(m.ign, m.tags)}<span class="mt">${fmtDT(m.at)}</span></div>
    ${body ? `<div class="body">${body}</div>` : ''}${m.image ? `<a href="${esc(m.image)}" target="_blank" rel="noopener"><img class="up" src="${esc(m.image)}" alt="upload"></a>` : ''}</div>
    ${canDel ? `<button class="btn sm ghost del" data-act="delmsg" data-id="${m.id}">✕</button>` : ''}</div>`;
}
function chatShell(placeholder, tall) {
  return `<div class="chat ${tall ? 'tall' : ''}" id="chat"><div class="msgs" id="msgs"><div class="empty">Loading chat…</div></div>
    <div class="composer" id="composer"><button class="btn ghost" data-act="pick-img" title="Upload image" type="button">${I.img}</button><input type="file" id="imgfile" accept="image/png,image/jpeg,image/gif,image/webp" hidden>
    <textarea id="chatin" rows="1" maxlength="1500" placeholder="${esc(placeholder)}"></textarea><button class="btn primary" data-act="send" type="button">Send</button></div></div>`;
}
async function startChat(channel) {
  stopChat();
  const c = S.chat = { ch: channel, pending: '', ac: null, acIdx: 0 };
  const box = $('#msgs'); if (!box) return;
  try {
    const r = await GET(`/api/channel/${encodeURIComponent(channel)}/messages`);
    box.innerHTML = r.messages.length ? r.messages.map(msgHTML).join('') : '<div class="empty" id="chatempty">No messages yet. Say hi! Use @name to ping someone.</div>';
    box.scrollTop = box.scrollHeight;
    if (!r.canWrite) { $('#composer').innerHTML = `<div class="muted small grow center">${r.muted ? 'You are muted.' : 'This chat is closed (read only).'}</div>`; }
  } catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  S.socket.emit('join', channel);
  const ta = $('#chatin'); if (!ta) return;
  ta.addEventListener('keydown', e => {
    if (c.ac && c.ac.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); c.acIdx = (c.acIdx + 1) % c.ac.length; renderAC(); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); c.acIdx = (c.acIdx - 1 + c.ac.length) % c.ac.length; renderAC(); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pickAC(c.ac[c.acIdx].ign); return; }
      if (e.key === 'Escape') { c.ac = null; renderAC(); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMsg(); }
  });
  ta.addEventListener('input', () => {
    ta.style.height = '44px'; ta.style.height = Math.min(140, ta.scrollHeight) + 'px';
    const m = /(^|\s)@([A-Za-z0-9_]{0,16})$/.exec(ta.value.slice(0, ta.selectionStart));
    if (!m) { c.ac = null; renderAC(); return; }
    lookupAC(m[2]);
  });
  ta.addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])].find(x => x.type.startsWith('image/')); if (f) { e.preventDefault(); uploadImage(f); } });
  $('#imgfile').addEventListener('change', e => { if (e.target.files[0]) uploadImage(e.target.files[0]); e.target.value = ''; });
}
function stopChat() { if (S.chat) { S.socket && S.socket.emit('leave', S.chat.ch); S.chat = null; } }
const lookupAC = debounce(async q => {
  const c = S.chat; if (!c) return;
  try { const r = await GET('/api/users/search?q=' + encodeURIComponent(q)); c.ac = r.users; c.acIdx = 0; renderAC(); } catch {}
}, 140);
function renderAC() {
  const old = $('#acbox'); if (old) old.remove();
  const c = S.chat; if (!c || !c.ac || !c.ac.length) return;
  const d = document.createElement('div'); d.className = 'ac'; d.id = 'acbox';
  d.innerHTML = c.ac.map((u, i) => `<div class="${i === c.acIdx ? 'on' : ''}" data-act="ac-pick" data-ign="${esc(u.ign)}">${u.ign === 'everyone' ? '' : av(u.ign, 'sm')}<b>@${esc(u.ign)}</b> ${tagsHTML(u.tags)}</div>`).join('');
  $('#composer').appendChild(d);
}
function pickAC(ign) {
  const ta = $('#chatin'); const pos = ta.selectionStart;
  const before = ta.value.slice(0, pos).replace(/@([A-Za-z0-9_]{0,16})$/, '@' + ign + ' ');
  ta.value = before + ta.value.slice(pos); ta.focus(); ta.selectionStart = ta.selectionEnd = before.length;
  S.chat.ac = null; renderAC();
}
async function uploadImage(file) {
  if (file.size > 4 * 1024 * 1024) return toast('Image too large (max 4 MB).', 'bad');
  const data = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(file); });
  await safe(async () => {
    const r = await POST('/api/upload', { data });
    S.chat.pending = r.url;
    const old = $('#pimg'); if (old) old.remove();
    const d = document.createElement('div'); d.className = 'pending-img'; d.id = 'pimg';
    d.innerHTML = `<img src="${esc(r.url)}" alt=""><button class="btn sm danger" data-act="rm-img" type="button">Remove</button>`;
    $('#composer').appendChild(d);
  });
}
async function sendMsg() {
  const c = S.chat, ta = $('#chatin'); if (!c || !ta) return;
  const text = ta.value.trim(); if (!text && !c.pending) return;
  const image = c.pending; ta.value = ''; ta.style.height = '44px'; c.pending = ''; const p = $('#pimg'); if (p) p.remove();
  try { await POST(`/api/channel/${encodeURIComponent(c.ch)}/messages`, { text, image }); }
  catch (e) { toast(e.message, 'bad'); ta.value = text; }
}
function onMsg(m) {
  if (!S.chat || S.chat.ch !== m.ch) return;
  const box = $('#msgs'); if (!box) return;
  const near = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
  const e = $('#chatempty'); if (e) e.remove();
  box.insertAdjacentHTML('beforeend', msgHTML(m));
  if (near || m.ign === S.me.ign) box.scrollTop = box.scrollHeight;
  if (m.mentions.some(x => x.toLowerCase() === S.me.ign.toLowerCase()) && m.ign !== S.me.ign) {/* notification toast comes via socket notify */}
}

/* ---------- layout ---------- */
function navItem(href, icon, label, active, badge) {
  return `<a class="nav ${active ? 'on' : ''}" href="${href}">${icon}<span>${label}</span>${badge ? `<span class="badge">${badge}</span>` : ''}</a>`;
}
function shell(inner, active) {
  const me = S.me;
  const nav = [navItem('#/leaderboard', I.trophy, 'Leaderboard', active === 'leaderboard'),
    me ? navItem('#/request', I.sword, 'Request a test', active === 'request') : '',
    navItem('#/results', I.list, 'Results', active === 'results'),
    navItem('#/announcements', I.mega, 'Announcements', active === 'announcements'),
    me ? navItem('#/general', I.chat, 'General chat', active === 'general') : '',
    me ? navItem('#/support', I.help, 'Support', active === 'support') : ''].join('');
  let staff = '';
  if (me && me.isStaff) {
    staff = `<div class="navsec">Staff</div>` + navItem('#/tester', I.wrench, 'Tester panel', active === 'tester') + (me.hasPanel || me.isOwner ? navItem('#/mod', I.shield, 'Mod panel', active === 'mod') : '');
  }
  return `<div class="shell"><aside class="side" id="side">
    <a class="brand" href="#/"><img src="/img/logo.png" alt="Minevia logo"><span>Minevia</span></a>
    ${nav}${staff}
    <div style="flex:1"></div>
    ${me ? `<div class="navsec">Account</div>${navItem('#/profile/' + encodeURIComponent(me.ign), I.user, esc(me.ign), active === 'profile')}<button class="nav" data-act="logout">${I.out}<span>Log out</span></button>`
      : `<a class="btn primary" href="#/login">Log in / Register</a>`}
  </aside><div class="main">
    <div class="top"><button class="btn ghost sm menu-btn" data-act="menu">${I.menu}</button><div class="grow"></div>
      <span class="chip"><span class="pill-online"></span> ${S.meta.stats.online} online</span>
      ${me ? `<button class="btn ghost sm bell" data-act="bell">${I.bell}<span class="badge ${me.unread ? '' : 'hidden'}" id="bellbadge">${me.unread}</span></button>
      <span class="row gap-s uname" data-user="${esc(me.ign)}">${av(me.ign, 'sm')}<b>${esc(me.ign)}</b> ${tagsHTML(me.tags)}</span>` : `<a class="btn sm" href="#/login">Log in</a>`}
    </div>
    ${me && me.mustChangePw ? `<div class="warn" style="margin:14px 26px 0">You are using the default owner password. <a href="#" data-act="chpw">Change it now</a> before going live.</div>` : ''}
    <div class="page">${inner}</div></div></div>`;
}
function mount(html, after) { $('#app').innerHTML = html; window.scrollTo(0, 0); if (after) after(); }

/* ---------- pages ---------- */
const pages = {};

pages.landing = async () => {
  const st = S.meta.stats, modes = S.meta.gamemodes;
  mount(`<div class="l-nav"><a class="brand" href="#/" style="padding:0"><img src="/img/logo.png" alt="Minevia logo"><span>Minevia</span></a><div class="grow"></div>
    <a class="btn ghost" href="#/leaderboard">Leaderboard</a>${S.me ? `<a class="btn primary" href="#/leaderboard">Open app</a>` : `<a class="btn" href="#/login">Log in</a><a class="btn primary" href="#/register">Get tested</a>`}</div>
  <div class="hero"><div><span class="chip on">1.8.9 PvP · Live tier testing</span>
    <h1 style="margin-top:16px">Prove your PvP.<br><em>Earn your tier.</em></h1>
    <p class="lead">Minevia is the 1.8.9 Minecraft tier testing platform. Queue for a verified tester, duel them live, get graded from <b>F</b> to <b>S+</b>, and climb the global leaderboard.</p>
    <div class="row wrap"><a class="btn primary lg" href="${S.me ? '#/request' : '#/register'}">Request a test</a><a class="btn lg" href="#/leaderboard">View leaderboard</a></div>
    <div class="grid g3" style="margin-top:30px;max-width:520px"><div class="stat"><b>${st.players}</b><span>Ranked players</span></div><div class="stat"><b>${st.tests}</b><span>Tests completed</span></div><div class="stat"><b>${st.testersOnline}</b><span>Testers online</span></div></div></div>
    <div class="logo-hero"><img src="/img/logo.png" alt="Minevia"></div></div>
  <div class="section"><h2>How it works</h2><p class="muted" style="margin-bottom:18px">Four steps from signing up to your first tier.</p>
    <div class="grid g4">
      <div class="step"><div class="n">1</div><b>Create your account</b><p class="muted small">Register with your Minecraft IGN, your region (AS, EU or NA) and the mode you want to be tested in. One account per player.</p></div>
      <div class="step"><div class="n">2</div><b>Join the queue</b><p class="muted small">Join as many mode queues as you like. When a tester for that mode is online, you will see it instantly.</p></div>
      <div class="step"><div class="n">3</div><b>Duel your tester</b><p class="muted small">A tester accepts and opens a private chat room with you. Share screenshots, agree on a server and fight.</p></div>
      <div class="step"><div class="n">4</div><b>Get your tier</b><p class="muted small">The tester posts your tier, score and remarks. Your result appears publicly and your points hit the leaderboard.</p></div>
    </div></div>
  <div class="section"><h2>Game modes</h2><p class="muted" style="margin-bottom:18px">Test in any mode, queue in several at once.</p>
    <div class="grid g4">${modes.map(m => `<div class="modecard">${modeIcon(m, true)}<div><b>${esc(m.name)}</b><div class="muted small"><a href="#/leaderboard/${esc(m.id)}">View rankings →</a></div></div></div>`).join('')}</div></div>
  <div class="section"><h2>The tier ladder</h2><p class="muted" style="margin-bottom:18px">Every tier is worth points. Your total points decide your overall rank.</p>
    <div class="ladder">${S.meta.tiers.map(t => `<div>${tierB(t.name)}<small>${t.pts} pt${t.pts > 1 ? 's' : ''}</small></div>`).join('')}</div></div>
  <div class="section"><div class="grid g3">
    <div class="card"><h3>${S.meta.settings.cooldownDays}-day cooldown</h3><p class="muted small">After a test you can retest that mode after ${S.meta.settings.cooldownDays} days. Each mode has its own cooldown that starts on the day of that test.</p></div>
    <div class="card"><h3>Tiers decay</h3><p class="muted small">Stay inactive for ${S.meta.settings.decayDays} days in a mode and your tier there drops one step. Retest to protect your rank.</p></div>
    <div class="card"><h3>No alts</h3><p class="muted small">Every account is tied to your device. Alt accounts and ban evasion are blocked and staff can see linked accounts.</p></div></div></div>
  <div class="section center"><h2>Ready to find out where you rank?</h2><p class="muted" style="margin:8px 0 18px">Create your account and join the queue in under a minute.</p><a class="btn primary lg" href="${S.me ? '#/request' : '#/register'}">Get tested now</a></div>
  <div class="foot">© 2026 Minevia. Not affiliated with Mojang Studios or Microsoft.</div>`);
};

pages.auth = async (mode) => {
  if (S.me) { location.hash = '#/request'; return; }
  const reg = mode === 'register';
  mount(`<div class="l-nav"><a class="brand" href="#/" style="padding:0"><img src="/img/logo.png" alt=""><span>Minevia</span></a></div>
  <div class="auth"><div class="card"><div class="tabs" style="margin-bottom:16px"><a class="tab ${!reg ? 'on' : ''}" href="#/login">Log in</a><a class="tab ${reg ? 'on' : ''}" href="#/register">Register</a></div>
    <form data-form="${reg ? 'register' : 'login'}" class="col" autocomplete="off">
      ${field('Minecraft IGN', '<input name="ign" required minlength="3" maxlength="16" pattern="[A-Za-z0-9_]{3,16}" autocomplete="username" placeholder="Your in-game name">')}
      ${field('Password', `<input name="password" type="password" required minlength="${reg ? 8 : 1}" autocomplete="${reg ? 'new-password' : 'current-password'}" placeholder="${reg ? 'At least 8 characters' : 'Your password'}">`)}
      ${reg ? `${field('Region', dd('region', regionOpts(), '', 'Choose region'))}${field('Game mode to test in', dd('modeId', modeOpts(), '', 'Choose a game mode'))}
      <div class="muted small">One account per device. Alt accounts are blocked automatically. Your IGN is checked against Mojang.</div>` : ''}
      <div id="autherr"></div>
      <button class="btn primary lg" type="submit">${reg ? 'Create account & join queue' : 'Log in'}</button>
    </form></div></div>`);
};

/* ---- leaderboard ---- */
pages.leaderboard = async (modeId = 'overall') => {
  const tabs = [{ id: 'overall', name: 'Overall', icon: I.trophy }, ...S.meta.gamemodes.map(m => ({ id: m.id, name: m.name, icon: modeIcon(m) }))];
  const st = { region: '', q: '', offset: 0 };
  mount(shell(`<div class="ptitle">Minevia Rankings</div><div class="psub">1.8.9 PvP · ranked by total points across every mode. Click a player to open their profile.</div>
    <div class="tabs">${tabs.map(t => `<a class="tab ${t.id === modeId ? 'on' : ''}" href="#/leaderboard/${t.id}">${t.id === 'overall' ? `<span style="width:30px;height:30px;display:inline-flex;align-items:center;justify-content:center;color:var(--gold)">${t.icon}</span>` : t.icon}${esc(t.name)}</a>`).join('')}</div>
    <div class="row wrap" style="margin-bottom:14px"><div class="row gap-s">${['', ...S.meta.regions].map(r => `<span class="chip btnlike ${r === '' ? 'on' : ''}" data-act="lb-region" data-r="${r}">${r || 'All regions'}</span>`).join('')}</div>
      <div class="grow"></div><input id="lbq" placeholder="Search player…" style="max-width:240px"></div>
    <div class="card flat"><div class="lb-row lb-head"><div class="center">#</div><div>Player</div><div class="hide-s">Region</div><div class="hide-s">${modeId === 'overall' ? 'Tiers' : 'Tier'}</div><div class="right">Points</div></div><div id="lbbody">${spinner}</div></div>
    <div class="center" style="margin-top:16px"><button class="btn hidden" id="lbmore" data-act="lb-more">Load more players</button></div>`, 'leaderboard'), () => {
    const rowHTML = r => {
      const cells = modeId === 'overall'
        ? S.meta.gamemodes.map(m => { const x = r.modes[m.id]; return x ? `<span class="tcell" title="${esc(m.name)}">${modeIcon(m)}${tierB(x.tier, x.decayed)}</span>` : ''; }).join('')
        : (() => { const x = r.modes[modeId]; return x ? tierB(x.tier, x.decayed) : ''; })();
      return `<div class="lb-row ${r.rank <= 3 ? 'lb-top' + r.rank : ''}" data-go="#/profile/${encodeURIComponent(r.ign)}">
        <div class="rank ${r.rank <= 3 ? 'r' + r.rank : ''}">${r.rank}</div><div class="row">${av(r.ign)}<div><b>${esc(r.ign)}</b> ${tagsHTML(r.tags)}</div></div>
        <div class="hide-s">${regionB(r.region)}</div><div class="hide-s"><div class="tiers">${cells}</div></div><div class="pts">${r.score}</div></div>`;
    };
    async function load(reset) {
      if (reset) { st.offset = 0; }
      const r = await GET(`/api/leaderboard?mode=${modeId}&region=${st.region}&q=${encodeURIComponent(st.q)}&limit=50&offset=${st.offset}`);
      const body = $('#lbbody'); if (!body) return;
      const html = r.rows.map(rowHTML).join('');
      if (reset) body.innerHTML = html || '<div class="empty">No players ranked yet. Be the first!</div>'; else body.insertAdjacentHTML('beforeend', html);
      st.offset += r.rows.length; $('#lbmore').classList.toggle('hidden', st.offset >= r.total);
    }
    S.cur = { refresh: t => { if (t === 'leaderboard') safe(() => load(true)); }, lbState: st, lbLoad: load };
    safe(() => load(true));
    $('#lbq').addEventListener('input', debounce(e => { st.q = e.target.value.trim(); safe(() => load(true)); }, 250));
  });
};

/* ---- profile ---- */
pages.profile = async (ign) => {
  mount(shell(spinner, 'profile'));
  let p; try { p = await GET('/api/profile/' + encodeURIComponent(ign)); } catch (e) { return mount(shell(`<div class="empty">${esc(e.message)}</div>`, 'profile')); }
  const hist = p.modes.flatMap(m => m.history.map(h => ({ ...h, mode: m.mode }))).sort((a, b) => b.at - a.at);
  const canManage = S.me && p.id !== S.me.id && (S.me.isOwner || has('ban') || has('mute') || has('edit_tiers') || has('view_alts'));
  mount(shell(`<div class="card" style="background:linear-gradient(120deg,rgba(225,29,46,.22),var(--s1) 60%)"><div class="row wrap" style="gap:20px">
      <img class="av lg" style="width:92px;height:92px;border-radius:18px" src="https://mc-heads.net/avatar/${encodeURIComponent(p.ign)}/128" alt="">
      <div class="grow"><div class="row wrap"><h1 style="font-size:30px">${esc(p.ign)}</h1>${tagsHTML(p.tags)}${regionB(p.region)}<span class="${p.online ? 'pill-online' : 'pill-off'}" title="${p.online ? 'Online' : 'Offline'}"></span></div>
      <div class="muted" style="margin-top:6px">Joined ${fmtDate(p.joinedAt)} · First tested ${fmtDate(p.firstTested)}</div>
      ${p.banned ? `<div class="err" style="margin-top:10px">Banned${p.banned.until ? ' until ' + fmtDate(p.banned.until) : ' permanently'} · ${esc(p.banned.reason)}</div>` : ''}</div>
      <div class="row" style="gap:12px"><div class="stat center"><b>${p.rank ? '#' + p.rank : '–'}</b><span>Overall rank</span></div><div class="stat center"><b style="color:var(--gold)">${p.total}</b><span>Points</span></div></div>
      ${canManage ? `<button class="btn primary" data-act="manage" data-ign="${esc(p.ign)}">Manage player</button>` : ''}</div></div>
    ${p.admin && p.admin.muted ? `<div class="warn" style="margin-top:14px">This player is muted · ${esc(p.admin.muted.reason)}</div>` : ''}
    ${p.admin && p.admin.linked && p.admin.linked.length ? `<div class="err" style="margin-top:14px"><b>Possible alts:</b> ${p.admin.linked.map(l => `<a href="#/profile/${esc(l.ign)}">${esc(l.ign)}</a> (${l.sharedDevice ? 'same device' : 'same network'})`).join(', ')}</div>` : ''}
    <h3 style="margin:24px 0 12px">Game modes</h3><div class="grid g2">${p.modes.map(m => {
      const c = m.current; let note = '<span class="muted small">Not tested yet</span>';
      if (c) {
        const cd = m.cooldownEnd ? `Retest in ${daysLeft(m.cooldownEnd)}` : 'Ready to retest';
        const decay = c.decayed ? `<span style="color:#ff8f9a">Decayed from ${esc(c.base)}</span>` : c.nextDecayAt ? `Drops a tier in ${daysLeft(c.nextDecayAt)} if inactive` : '';
        note = `<span class="muted small">Last tested ${fmtDate(c.lastTestAt)} · ${cd}</span><br><span class="small">${decay}</span>`;
      }
      return `<div class="modecard">${modeIcon(m.mode, true)}<div class="grow"><div class="row between"><b>${esc(m.mode.name)}</b><span>${tierB(c && c.tier, c && c.decayed)}</span></div>
        <div class="row between" style="margin:3px 0"><span class="muted small">${m.rank ? 'Rank #' + m.rank + ' in mode' : 'Unranked'}</span><b style="color:var(--gold)">${c ? c.pts + ' pts' : ''}</b></div>${note}</div></div>`;
    }).join('')}</div>
    <h3 style="margin:26px 0 12px">Tier history</h3><div class="card">${hist.length ? `<div class="tl">${hist.map(h => `<div><div class="row wrap">${modeIcon(h.mode)}<b>${esc(h.mode.name)}</b>${tierB(h.tier)}<span class="muted small">${fmtDate(h.at)} · tester ${esc(h.tester)} · score ${esc(h.score)}</span></div><div class="muted small" style="margin-top:4px">“${esc(h.remarks)}”</div></div>`).join('')}</div>` : '<div class="empty">No tests yet.</div>'}</div>`, 'profile'));
};

/* ---- results ---- */
pages.results = async (modeId = '') => {
  mount(shell(`<div class="ptitle">Results</div><div class="psub">Every completed test: tier, score and the tester's remarks.</div>
    <div class="tabs"><a class="tab ${!modeId ? 'on' : ''}" href="#/results">All</a>${S.meta.gamemodes.map(m => `<a class="tab ${m.id === modeId ? 'on' : ''}" href="#/results/${m.id}">${modeIcon(m)}${esc(m.name)}</a>`).join('')}</div>
    <div class="card flat scroll-x" id="rbody">${spinner}</div>`, 'results'), () => {
    const load = () => safe(async () => {
      const r = await GET('/api/results?limit=60&mode=' + modeId); const b = $('#rbody'); if (!b) return;
      b.innerHTML = r.results.length ? `<table class="t"><thead><tr><th>Player</th><th>Mode</th><th>Tier</th><th>Pts</th><th>Score</th><th>Tester remark</th><th>Tester</th><th>When</th></tr></thead><tbody>${r.results.map(x => `<tr>
        <td><div class="row">${av(x.player, 'sm')}<span class="uname" data-user="${esc(x.player)}">${esc(x.player)}</span> ${regionB(x.region)}</div></td><td><div class="row gap-s">${modeIcon(x.modeId)}${esc(x.mode)}</div></td><td>${tierB(x.tier)}</td><td style="color:var(--gold);font-weight:800">${x.points}</td><td>${esc(x.score)}</td>
        <td style="max-width:300px" class="muted">${esc(x.remarks)}</td><td><span class="uname" data-user="${esc(x.tester)}">${esc(x.tester)}</span></td><td class="muted small">${ago(x.at)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No results yet.</div>';
    });
    S.cur = { refresh: t => { if (t === 'results') load(); } }; load();
  });
};

/* ---- announcements ---- */
pages.announcements = async () => {
  mount(shell(`<div class="ptitle">Announcements</div><div class="psub">Official news from the Minevia owners.</div>
    ${has('announce') ? `<div class="card" style="margin-bottom:18px"><h3>Post an announcement</h3><form data-form="announce" class="col">${field('Title', '<input name="title" maxlength="100" required>')}${field('Message', '<textarea name="text" maxlength="3000" required></textarea>')}<div><button class="btn primary" type="submit">Publish</button></div></form></div>` : ''}
    <div class="col" id="abody">${spinner}</div>`, 'announcements'), () => {
    const load = () => safe(async () => {
      const r = await GET('/api/announcements'); const b = $('#abody'); if (!b) return;
      b.innerHTML = r.items.length ? r.items.map(a => `<div class="card"><div class="row between"><h3 style="margin:0">${esc(a.title)}</h3>${has('announce') ? `<button class="btn sm danger" data-act="del-ann" data-id="${a.id}">Delete</button>` : ''}</div>
        <div class="muted small" style="margin:4px 0 10px">${esc(a.author)} · ${fmtDT(a.at)}</div><div style="white-space:pre-wrap;word-break:break-word">${esc(a.text)}</div></div>`).join('') : '<div class="empty">No announcements yet.</div>';
    });
    S.cur = { refresh: t => { if (t === 'announcements') load(); } }; load();
  });
};

/* ---- general chat ---- */
pages.general = async () => {
  mount(shell(`<div class="ptitle">General chat</div><div class="psub">Talk with the community. Type <b>@</b> to ping someone, or paste an image.</div>${chatShell('Message #general… (use @name to ping)', true)}`, 'general'), () => startChat('general'));
};

/* ---- request test ---- */
pages.request = async () => {
  mount(shell(spinner, 'request'));
  const render = async () => {
    const q = await GET('/api/queue/me'); if (S.cur?.name !== 'request') return;
    const free = S.meta.gamemodes.filter(m => !q.cooldowns[m.id] && !q.entries.some(e => e.modeId === m.id) && !q.active.some(a => a.modeId === m.id));
    const html = `<div class="ptitle">Request a test</div><div class="psub">Pick your region and a game mode. You can queue in several modes at once. A tester will accept you and open a private test room.</div>
    ${q.active.map(a => `<div class="okmsg" style="margin-bottom:14px">Your <b>${esc(modeById(a.modeId).name)}</b> test with <b>${esc(a.tester)}</b> is live. <a href="#/test/${a.id}"><b>Open the test room →</b></a></div>`).join('')}
    <div class="grid g2"><div class="card"><h3>Join a queue</h3>${free.length ? `<form data-form="queue" class="col">${field('Region', dd('region', regionOpts(), S.me.region))}${field('Game mode', dd('modeId', free.map(m => ({ value: m.id, label: m.name, icon: modeIcon(m) })), '', 'Choose a game mode'))}
      <button class="btn primary" type="submit">Join queue</button></form>` : '<div class="muted">You are queued, testing or on cooldown in every mode right now.</div>'}</div>
    <div class="card"><h3>Your queues</h3>${q.entries.length ? q.entries.map(e => `<div class="row" style="padding:10px 0;border-bottom:1px solid var(--line)">${modeIcon(e.modeId)}<div class="grow"><b>${esc(modeById(e.modeId).name)}</b> ${regionB(e.region)}<div class="small ${e.testers ? '' : 'muted'}" style="${e.testers ? 'color:var(--green)' : ''}">${e.testers ? `● ${e.testers} tester${e.testers > 1 ? 's' : ''} available` : 'No tester online right now. You will be notified.'} · position #${e.position}</div></div>
      <button class="btn sm danger" data-act="leave-queue" data-mode="${e.modeId}">Leave</button></div>`).join('') : '<div class="muted">You are not in any queue.</div>'}</div></div>
    <h3 style="margin:24px 0 12px">Mode status</h3><div class="grid g4">${S.meta.gamemodes.map(m => {
      const cd = q.cooldowns[m.id];
      return `<div class="modecard" style="flex-direction:column;align-items:flex-start">${modeIcon(m, true)}<b>${esc(m.name)}</b>
        <span class="small" style="color:${q.testers[m.id] ? 'var(--green)' : 'var(--dim)'}">● ${q.testers[m.id]} tester${q.testers[m.id] === 1 ? '' : 's'} online</span>
        <span class="small muted">${cd ? 'Cooldown: ' + daysLeft(cd) + ' left' : 'Ready to test'}</span></div>`; }).join('')}</div>`;
    const root = $('.page'); if (root) root.innerHTML = html;
  };
  S.cur = { name: 'request', refresh: t => { const picking = $('[data-form=queue] input[name=modeId]'); if (['queue', 'presence'].includes(t) && !(picking && picking.value)) safe(render); } };
  safe(render);
};

/* ---- test room ---- */
pages.test = async (id) => {
  mount(shell(spinner, 'request'));
  let t; try { t = await GET('/api/test/' + id); } catch (e) { return mount(shell(`<div class="empty">${esc(e.message)}</div>`, 'request')); }
  const tiersOpt = S.meta.tiers.filter(x => x.idx <= t.maxTierIdx).map(x => `<option value="${x.name}">${x.name} (${x.pts} pts)</option>`).join('');
  const side = `<div class="col">
    <div class="card"><div class="row">${av(t.player.ign)}<div><div>${uname(t.player.ign, t.player.tags)}</div><div class="small muted">Player ${regionB(t.region)}</div></div></div>
      <div class="row between" style="margin-top:12px"><span class="muted small">Current ${esc(t.mode.name)} tier</span>${tierB(t.player.current && t.player.current.tier, t.player.current && t.player.current.decayed)}</div>
      <div class="row between" style="margin-top:6px"><span class="muted small">Total points</span><b style="color:var(--gold)">${t.player.total}</b></div></div>
    <div class="card"><div class="row">${av(t.tester.ign)}<div><div>${uname(t.tester.ign, t.tester.tags)}</div><div class="small muted">Tester</div></div></div></div>
    ${t.status === 'done' && t.result ? `<div class="card"><h3>Result</h3><div class="row" style="margin-bottom:8px">${tierB(t.result.tier)}<b>Score ${esc(t.result.score)}</b></div><div class="muted small">“${esc(t.result.remarks)}”</div></div>` : ''}
    ${t.status === 'cancelled' ? '<div class="warn">This test was cancelled.</div>' : ''}
    ${t.canClose ? `<div class="card"><h3>Finish the test</h3><form data-form="closetest" data-id="${t.id}" class="col">
      ${field('Tier', `<select name="tier" required><option value="">Select tier…</option>${tiersOpt}</select>`)}
      <div class="muted small">Highest tier available for this player: ${S.meta.tiers[t.maxTierIdx].name}${S.me.isOwner ? '' : '. Higher tiers need a vouch ticket.'}</div>
      ${field('Score', '<input name="score" maxlength="20" required placeholder="e.g. 5-3">')}${field('Remarks', '<textarea name="remarks" maxlength="500" required placeholder="How did they play?"></textarea>')}
      <button class="btn primary" type="submit">Submit result & close chat</button>
      <button class="btn danger sm" type="button" data-act="cancel-test" data-id="${t.id}">Cancel test (no cooldown)</button></form></div>` : ''}
    ${t.status === 'active' && !t.canClose ? '<div class="card muted small">Your tester will submit your tier, score and remarks when the test is over. This chat closes automatically afterwards.</div>' : ''}</div>`;
  mount(shell(`<div class="row wrap" style="margin-bottom:16px">${modeIcon(t.mode, true)}<div><div class="ptitle" style="margin:0">${esc(t.mode.name)} test</div><div class="muted">${uname(t.player.ign)} vs ${uname(t.tester.ign)} · ${t.status === 'active' ? '<span style="color:var(--green)">● live</span>' : esc(t.status)}</div></div></div>
    <div class="grid" style="grid-template-columns:minmax(0,1fr) 340px;align-items:start">${chatShell('Message… (use @name to ping, paste images)', true)}${side}</div>`, 'request'), () => {
    startChat('test:' + t.id);
    S.cur = { refresh: () => {} };
  });
  if (window.innerWidth < 900) $$('.grid').forEach(g => { if (g.style.gridTemplateColumns) g.style.gridTemplateColumns = '1fr'; });
};

/* ---- support ---- */
function ticketRow(t, staff) {
  return `<div class="qrow" data-go="#/support/${t.id}" style="cursor:pointer"><div class="grow"><b>${esc(t.subject)}</b><div class="small muted">${esc(t.categoryName)}${staff ? ' · by ' + esc(t.ign) : ''} · ${ago(t.createdAt)}</div></div>
    <span class="chip ${t.status === 'open' ? 'on' : ''}">${t.status}</span></div>`;
}
pages.support = async () => {
  const cats = Object.entries(S.meta.categories);
  mount(shell(`<div class="ptitle">Support</div><div class="psub">Open a ticket for harassment, hacking reports, higher tier requests (vouches), staff applications and more.</div>
    <div class="grid g2" style="align-items:start"><div class="card"><h3>New ticket</h3><form data-form="ticket" class="col">
      ${field('What do you need support with?', `<select name="category" id="tcat" required><option value="">Select…</option>${cats.map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select>`)}
      <div id="tx-mode" class="hidden">${field('Game mode', `<select name="modeId">${S.meta.gamemodes.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select>`)}</div>
      <div id="tx-voucher" class="hidden">${field('A-tier player who vouches for you (IGN)', '<input name="voucher" maxlength="16" placeholder="Duel an A-tier player and get them to vouch">')}<div class="muted small">You must duel a player who is already A- or higher in that mode. Staff will verify the vouch.</div></div>
      <div id="tx-accused" class="hidden">${field('Player involved (IGN)', '<input name="accused" maxlength="16">')}</div>
      ${field('Subject', '<input name="subject" maxlength="100" placeholder="Short summary (optional)">')}${field('Describe your issue', '<textarea name="body" maxlength="2000" required placeholder="Give as much detail as you can. For staff applications tell us your experience."></textarea>')}
      <button class="btn primary" type="submit">Create ticket</button></form></div>
    <div class="card flat"><div style="padding:16px 18px 6px"><h3 id="tlt">Your tickets</h3></div><div id="tlist">${spinner}</div></div></div>`, 'support'), () => {
    const load = () => safe(async () => {
      const r = await GET('/api/tickets'); const b = $('#tlist'); if (!b) return;
      $('#tlt').textContent = r.staff ? 'All tickets (staff view)' : 'Your tickets';
      b.innerHTML = r.tickets.length ? r.tickets.map(t => ticketRow(t, r.staff)).join('') : '<div class="empty">No tickets.</div>';
    });
    S.cur = { refresh: t => { if (t === 'tickets') load(); } }; load();
  });
};
pages.ticket = async (id) => {
  mount(shell(spinner, 'support'));
  let r; try { r = await GET('/api/ticket/' + id); } catch (e) { return mount(shell(`<div class="empty">${esc(e.message)}</div>`, 'support')); }
  const t = r.ticket, x = t.extra;
  const extra = [x.modeName ? `Mode: <b>${esc(x.modeName)}</b>` : '', x.voucher ? `Voucher: <b>${esc(x.voucher)}</b> (${esc(x.voucherTier)}) ${x.voucherOk ? '<span style="color:var(--green)">✓ A-tier verified</span>' : '<span style="color:#ff8f9a">✗ not A-tier</span>'}` : '', x.accused ? `Involved: <b>${esc(x.accused)}</b>` : ''].filter(Boolean).join(' · ');
  mount(shell(`<div class="row wrap between" style="margin-bottom:14px"><div><a href="#/support" class="muted small">← All tickets</a><div class="ptitle" style="margin:0">${esc(t.subject)}</div><div class="muted">${esc(t.categoryName)} · opened by ${uname(t.ign)} · ${fmtDT(t.createdAt)} · <span class="chip ${t.status === 'open' ? 'on' : ''}">${t.status}</span></div></div>
    <div class="row wrap">${r.staff && S.me.isOwner && t.status === 'open' && t.category === 'staff_application' ? `<button class="btn good" data-act="tk-approve" data-id="${t.id}" data-cat="staff_application">Approve → make ${esc(x.modeName || '')} tester</button>` : ''}
    ${r.staff && S.me.isOwner && t.status === 'open' && t.category === 'higher_tier' ? `<button class="btn good" data-act="tk-approve" data-id="${t.id}" data-cat="higher_tier">Approve vouch…</button>` : ''}
    ${t.status === 'open' ? `<button class="btn danger" data-act="tk-close" data-id="${t.id}">Close ticket</button>` : ''}</div></div>
    ${extra ? `<div class="card" style="margin-bottom:14px">${extra}</div>` : ''}${chatShell(t.status === 'open' ? 'Reply…' : 'Ticket closed', true)}`, 'support'), () => { startChat('ticket:' + t.id); S.cur = { refresh: () => {} }; });
};

/* ---- tester panel ---- */
pages.tester = async () => {
  if (!S.me || !S.me.isStaff) { location.hash = '#/leaderboard'; return; }
  mount(shell(spinner, 'tester'));
  const render = async () => {
    const d = await GET('/api/tester/panel'); if (S.cur?.name !== 'tester') return;
    const pct = d.monthlyTarget ? Math.min(100, Math.round(d.monthCount / d.monthlyTarget * 100)) : 100;
    const html = `<div class="ptitle">Tester panel</div><div class="psub">Join the queues you test, accept players and finish tests.</div>
    <div class="grid g3" style="margin-bottom:18px"><div class="stat"><b>${d.monthCount}${d.exempt ? '' : ' / ' + d.monthlyTarget}</b><span>Tests this month ${d.exempt ? '(owners are exempt from the quota)' : ''}</span>${d.exempt ? '' : `<div class="progress" style="margin-top:10px"><i style="width:${pct}%"></i></div><div class="small muted" style="margin-top:6px">${d.monthCount >= d.monthlyTarget ? 'Quota reached ✓' : `Complete ${d.monthlyTarget - d.monthCount} more or the tester role is removed at month end.`}</div>`}</div>
      <div class="stat"><b>${d.totalDone}</b><span>All-time tests</span></div><div class="stat"><b>${d.active.length}</b><span>Active tests</span></div></div>
    <div class="grid g2" style="align-items:start"><div class="card"><h3>My queues</h3>${d.modes.length ? d.modes.map(m => `<div class="row" style="padding:10px 0;border-bottom:1px solid var(--line)">${modeIcon(m)}<div class="grow"><b>${esc(modeById(m).name)}</b><div class="small muted">${d.availability.includes(m) ? 'You are in the queue: players see you as available.' : 'Not in queue.'}</div></div>
      <div class="switch ${d.availability.includes(m) ? 'on' : ''}" data-act="toggle-avail" data-mode="${m}" data-on="${d.availability.includes(m) ? 0 : 1}"></div></div>`).join('') : '<div class="muted">You do not have a tester role yet.</div>'}</div>
      <div class="card"><h3>My tickets (active tests)</h3>${d.active.length ? d.active.map(a => `<div class="row" style="padding:9px 0;border-bottom:1px solid var(--line)">${modeIcon(a.modeId)}<div class="grow"><b>${uname(a.player)}</b><div class="small muted">${esc(modeById(a.modeId).name)} · started ${ago(a.at)}</div></div>
      <a class="btn sm primary" href="#/test/${a.id}">Open & close</a></div>`).join('') : '<div class="muted">No active tests.</div>'}</div></div>
    <h3 style="margin:24px 0 12px">Queue</h3><div class="card flat">${d.queue.length ? d.queue.map(e => `<div class="qrow"><div class="hovercard grow"><div class="row">${av(e.ign)}<div><b>${esc(e.ign)}</b> ${regionB(e.region)} <span class="${e.online ? 'pill-online' : 'pill-off'}"></span><div class="small muted">${modeIcon(e.modeId)} ${esc(modeById(e.modeId).name)} · waiting ${ago(e.at)}</div></div></div>
      <div class="hc"><div class="row">${av(e.ign, 'lg')}<div><b>${esc(e.ign)}</b><div class="small muted">${regionB(e.region)} ${e.firstTime ? 'First time in this mode' : e.tests + ' test(s) in this mode'}</div></div></div>
        <div class="row between" style="margin-top:10px"><span class="small muted">Current tier</span>${tierB(e.current && e.current.tier, e.current && e.current.decayed)}</div><div class="row between"><span class="small muted">Total points</span><b style="color:var(--gold)">${e.points}</b></div>
        ${e.canAccept ? `<button class="btn primary" style="width:100%;margin-top:10px" data-act="accept" data-id="${e.id}">Accept test</button>` : '<div class="small muted" style="margin-top:10px">You can only view this queue.</div>'}
        <a class="small" href="#/profile/${esc(e.ign)}">Open profile →</a></div></div>
      ${e.canAccept ? `<button class="btn good sm" data-act="accept" data-id="${e.id}">Accept</button>` : ''}</div>`).join('') : '<div class="empty">The queue is empty.</div>'}</div>
    ${d.recent.length ? `<h3 style="margin:24px 0 12px">Recent tests</h3><div class="card flat scroll-x"><table class="t"><tbody>${d.recent.map(r => `<tr><td>${uname(r.player)}</td><td>${modeIcon(r.modeId)}</td><td>${tierB(r.tier)}</td><td class="muted small">${ago(r.at)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
    const root = $('.page'); if (root) root.innerHTML = html;
  };
  S.cur = { name: 'tester', refresh: t => { if (['queue', 'presence'].includes(t)) safe(render); } };
  safe(render);
};

/* ---- mod panel ---- */
const MOD_TABS = [['overview', 'Overview', () => true], ['players', 'Players', () => true], ['tickets', 'Tickets', () => has('manage_tickets')], ['roles', 'Roles', () => S.me.isOwner], ['modes', 'Game modes', () => S.me.isOwner], ['alts', 'Alts', () => has('view_alts')], ['settings', 'Settings', () => S.me.isOwner], ['audit', 'Audit log', () => S.me.isOwner]];
pages.mod = async (tab = 'overview') => {
  if (!S.me || !S.me.isStaff) { location.hash = '#/leaderboard'; return; }
  const tabs = MOD_TABS.filter(t => t[2]());
  if (!tabs.find(t => t[0] === tab)) tab = 'overview';
  mount(shell(`<div class="ptitle">Moderation panel</div><div class="psub">Manage players, tickets, roles and the platform.</div>
    <div class="tabs">${tabs.map(t => `<a class="tab ${t[0] === tab ? 'on' : ''}" href="#/mod/${t[0]}">${t[1]}</a>`).join('')}</div><div id="modbody">${spinner}</div>`, 'mod'), () => {
    S.cur = { name: 'mod', refresh: () => {} };
    safe(() => modTabs[tab]());
  });
};
const modTabs = {
  async overview() {
    const o = await GET('/api/admin/overview'); const b = $('#modbody'); if (!b) return;
    const s = [['Accounts', o.accounts], ['Online now', o.online], ['Open tickets', o.openTickets], ['In queue', o.queued], ['Active tests', o.activeTests], ['Tests (7 days)', o.testsWeek], ['Testers', o.testers], ['Owners', o.owners], ['Banned', o.banned], ['Muted', o.muted]];
    b.innerHTML = `<div class="grid g4">${s.map(x => `<div class="stat"><b>${x[1]}</b><span>${x[0]}</span></div>`).join('')}</div>`;
  },
  async players() {
    const b = $('#modbody'); if (!b) return;
    b.innerHTML = `${S.me.isOwner ? `<div class="card" style="margin-bottom:16px"><h3>Add an owner</h3><form data-form="makeowner" class="row wrap" style="align-items:flex-end"><div class="grow">${field('Player IGN', '<input name="ign" required maxlength="16" placeholder="IGN to promote">')}</div><div class="grow">${field('Your password (confirm)', '<input name="password" type="password" required>')}</div><button class="btn primary" type="submit">Make owner</button></form>
      <div class="muted small" style="margin-top:8px">Owners have every permission. Only owners can create owners. Roles (including tester roles) can never grant owner powers.</div></div>` : ''}
      <div class="row" style="margin-bottom:12px"><input id="pq" placeholder="Search players by IGN…" style="max-width:320px"></div><div class="card flat scroll-x" id="plist">${spinner}</div>`;
    const load = q => safe(async () => {
      const r = await GET('/api/admin/users?q=' + encodeURIComponent(q || '')); const l = $('#plist'); if (!l) return;
      l.innerHTML = `<table class="t"><thead><tr><th>Player</th><th>Status</th><th>Joined</th><th>Last seen</th><th></th></tr></thead><tbody>${r.users.map(u => `<tr><td><div class="row">${av(u.ign, 'sm')}${uname(u.ign, u.tags)} ${regionB(u.region)}${u.linked ? `<span class="chip" style="color:#ff8f9a" title="Shares a device with other accounts">⚠ ${u.linked} linked</span>` : ''}</div></td>
        <td>${u.banned ? '<span class="chip" style="color:#ff8f9a">banned</span>' : ''}${u.muted ? '<span class="chip">muted</span>' : ''}${!u.banned && !u.muted ? '<span class="muted small">ok</span>' : ''}</td><td class="muted small">${fmtDate(u.createdAt)}</td><td class="muted small">${u.online ? '<span class="pill-online"></span> online' : ago(u.lastSeen)}</td>
        <td class="right"><button class="btn sm" data-act="manage" data-ign="${esc(u.ign)}">Manage</button></td></tr>`).join('')}</tbody></table>`;
    });
    load(''); $('#pq').addEventListener('input', debounce(e => load(e.target.value.trim()), 250));
  },
  async tickets() {
    const r = await GET('/api/tickets'); const b = $('#modbody'); if (!b) return;
    const open = r.tickets.filter(t => t.status === 'open'), closed = r.tickets.filter(t => t.status !== 'open');
    b.innerHTML = `<div class="card flat"><div style="padding:14px 18px"><h3 style="margin:0">Open (${open.length})</h3></div>${open.map(t => ticketRow(t, true)).join('') || '<div class="empty">No open tickets.</div>'}</div>
      <div class="card flat" style="margin-top:16px"><div style="padding:14px 18px"><h3 style="margin:0">Closed (${closed.length})</h3></div>${closed.slice(0, 40).map(t => ticketRow(t, true)).join('') || '<div class="empty">Nothing here.</div>'}</div>`;
  },
  async roles() {
    const r = await GET('/api/admin/roles'); const b = $('#modbody'); if (!b) return;
    b.innerHTML = `<div class="row between" style="margin-bottom:14px"><div class="muted">Create custom roles with a name, tag, colour and permissions. Tester roles (one per game mode) are built in and cannot be deleted.</div><button class="btn primary" data-act="role-edit" data-id="">+ New role</button></div>
      <div class="grid g2">${r.roles.map(x => `<div class="card"><div class="row between"><div class="row"><span class="sw" style="background:${esc(x.color)}"></span><b>${esc(x.name)}</b> ${tagsHTML([{ tag: x.tag, color: x.color, name: x.name }])}</div><span class="muted small">${x.members} member${x.members === 1 ? '' : 's'}</span></div>
        <div class="row wrap gap-s" style="margin:10px 0">${x.testMode ? `<span class="chip on">${modeIcon(x.testMode)} tests ${esc(modeById(x.testMode).name)}</span>` : ''}${x.perms.map(p => `<span class="chip">${esc(S.meta.perms[p])}</span>`).join('') || (x.testMode ? '' : '<span class="muted small">No permissions</span>')}</div>
        <div class="row"><button class="btn sm" data-act="role-edit" data-id="${x.id}">Edit</button>${x.system ? '' : `<button class="btn sm danger" data-act="role-del" data-id="${x.id}">Delete</button>`}</div></div>`).join('')}</div>`;
    S.roles = r.roles;
  },
  async modes() {
    const b = $('#modbody'); if (!b) return;
    const ml = S.meta.allGamemodes;
    b.innerHTML = `<div class="card" style="margin-bottom:16px"><h3>Add a game mode</h3><form data-form="addmode" class="row wrap" style="align-items:flex-end"><div class="grow">${field('Name', '<input name="name" required maxlength="32">')}</div>${field('Colour', '<input type="color" name="color" value="#e11d2e">')}<button class="btn primary" type="submit">Add mode</button></form>
      <div class="muted small" style="margin-top:8px">A tester role is created automatically for each new mode.</div></div>
      <div class="grid g2">${ml.map(m => `<div class="modecard">${modeIcon(m, true)}<div class="grow"><b>${esc(m.name)}</b><div class="row wrap" style="margin-top:8px"><div class="row gap-s"><div class="switch ${m.enabled ? 'on' : ''}" data-act="mode-toggle" data-id="${m.id}" data-on="${m.enabled ? 0 : 1}"></div><span class="small muted">${m.enabled ? 'Enabled' : 'Disabled'}</span></div>
        <label class="btn sm"> Upload icon<input type="file" accept="image/*" hidden data-modeicon="${m.id}"></label><input type="color" value="${esc(m.color)}" data-modecolor="${m.id}" style="width:44px;height:32px"></div></div></div>`).join('')}</div>`;
  },
  async alts() {
    const r = await GET('/api/admin/alts'); const b = $('#modbody'); if (!b) return;
    b.innerHTML = `<div class="muted" style="margin-bottom:12px">Accounts linked by device (strong signal) or sharing a network (weak signal, e.g. same household).</div>${r.groups.length ? r.groups.map(g => `<div class="card" style="margin-bottom:12px"><div class="row wrap"><span class="chip ${g.sharedDevice ? 'on' : ''}">${g.sharedDevice ? 'Same device' : 'Same network'}</span>${(g.sharedDevice ? g.accounts : g.sharedIpOnly).map(a => `<span class="uname chip" data-user="${esc(a)}">${esc(a)}</span>`).join('')}</div></div>`).join('') : '<div class="empty">No linked accounts found.</div>'}`;
  },
  async settings() {
    const r = await GET('/api/admin/settings'); const s = r.settings; const b = $('#modbody'); if (!b) return;
    b.innerHTML = `<div class="card" style="max-width:640px"><form data-form="settings" class="col">
      <div class="grid g2">${field('Cooldown after a test (days)', `<input name="cooldownDays" type="number" min="0" max="365" value="${s.cooldownDays}">`)}${field('Tier decay every (days of inactivity)', `<input name="decayDays" type="number" min="1" max="365" value="${s.decayDays}">`)}
      ${field('Tests per month for testers', `<input name="monthlyTests" type="number" min="0" max="500" value="${s.monthlyTests}">`)}${field('Max accounts per network', `<input name="maxAccountsPerIp" type="number" min="1" max="50" value="${s.maxAccountsPerIp}">`)}
      ${field('Highest tier testers can award by default', `<select name="defaultCap">${S.meta.tiers.map(t => `<option ${t.name === s.defaultCap ? 'selected' : ''}>${t.name}</option>`).join('')}</select>`)}</div>
      <label class="permrow"><input type="checkbox" name="verifyIgn" ${s.verifyIgn ? 'checked' : ''}><div><b>Verify IGN with Mojang</b><div class="muted small">Registration fails if the name does not exist on Minecraft Java.</div></div></label>
      <label class="permrow"><input type="checkbox" name="registrationOpen" ${s.registrationOpen ? 'checked' : ''}><div><b>Registration open</b><div class="muted small">Untick to stop new accounts.</div></div></label>
      <div><button class="btn primary" type="submit">Save settings</button></div></form></div>`;
  },
  async audit() {
    const r = await GET('/api/admin/audit'); const b = $('#modbody'); if (!b) return;
    b.innerHTML = `<div class="card flat scroll-x"><table class="t"><thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Target</th><th>Detail</th></tr></thead><tbody>${r.items.map(a => `<tr><td class="muted small">${fmtDT(a.at)}</td><td>${esc(a.actor)}</td><td><span class="chip">${esc(a.action)}</span></td><td>${esc(a.target)}</td><td class="muted small">${esc(a.detail)}</td></tr>`).join('')}</tbody></table></div>`;
  }
};

/* ---------- player management modal ---------- */
async function openManage(ign) {
  const p = await GET('/api/profile/' + encodeURIComponent(ign));
  let roles = []; if (S.me.isOwner) roles = (await GET('/api/admin/roles')).roles;
  const a = p.admin || {};
  modal(`<div class="row between"><div class="row">${av(p.ign, 'lg')}<div><h2 style="font-size:22px">${esc(p.ign)}</h2><div>${tagsHTML(p.tags)} ${regionB(p.region)}</div></div></div><button class="btn ghost sm" data-act="close-modal">✕</button></div>
  <div id="mgerr"></div>
  ${p.isOwner ? '<div class="warn" style="margin:14px 0">This player is an owner and cannot be moderated.</div>' : ''}
  <div class="col" style="margin-top:16px">
  ${has('ban') && !p.isOwner ? (p.banned ? `<div class="card"><b>Banned</b><div class="muted small">${esc(p.banned.reason)}</div><button class="btn good sm" style="margin-top:10px" data-act="mg" data-do="unban" data-ign="${esc(p.ign)}">Unban</button></div>`
    : `<div class="card"><h3>Ban</h3><form data-form="mg-ban" data-ign="${esc(p.ign)}" class="col"><div class="grid g2">${field('Reason', '<input name="reason" maxlength="200" required>')}${field('Days (0 = permanent)', '<input name="days" type="number" min="0" value="0">')}</div>
    <label class="row small muted"><input type="checkbox" name="banDevice"> Also ban their devices (blocks new accounts from the same browser)</label><div><button class="btn danger" type="submit">Ban player</button></div></form></div>`) : ''}
  ${has('mute') && !p.isOwner ? (a.muted ? `<div class="card"><b>Muted</b> <span class="muted small">${esc(a.muted.reason)}</span><br><button class="btn good sm" style="margin-top:10px" data-act="mg" data-do="unmute" data-ign="${esc(p.ign)}">Unmute</button></div>`
    : `<div class="card"><h3>Mute</h3><form data-form="mg-mute" data-ign="${esc(p.ign)}" class="row wrap" style="align-items:flex-end"><div class="grow">${field('Reason', '<input name="reason" maxlength="200" required>')}</div>${field('Minutes (0 = permanent)', '<input name="minutes" type="number" min="0" value="60" style="width:130px">')}<button class="btn danger" type="submit">Mute</button></form></div>`) : ''}
  ${has('edit_tiers') ? `<div class="card"><h3>Tier & cooldown</h3><form data-form="mg-tier" data-ign="${esc(p.ign)}" class="row wrap" style="align-items:flex-end">${field('Mode', `<select name="modeId">${S.meta.gamemodes.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select>`)}${field('Tier', `<select name="tier"><option value="NONE">Remove rating</option>${S.meta.tiers.map(t => `<option>${t.name}</option>`).join('')}</select>`)}<button class="btn primary" type="submit">Set tier</button></form>
    <div class="row wrap" style="margin-top:12px"><button class="btn sm" data-act="mg" data-do="reset-cooldown" data-ign="${esc(p.ign)}">Reset cooldowns (all modes)</button></div></div>` : ''}
  ${S.me.isOwner ? `<div class="card"><h3>Roles</h3><div class="col">${roles.map(r => `<label class="permrow"><input type="checkbox" data-act="mg-role" data-ign="${esc(p.ign)}" data-role="${r.id}" ${a.roles && a.roles.includes(r.id) ? 'checked' : ''}> <span class="sw" style="background:${esc(r.color)}"></span><b>${esc(r.name)}</b>${tagsHTML([{ tag: r.tag, color: r.color, name: r.name }])}</label>`).join('')}</div></div>
    <div class="card"><h3>Owner status</h3><form data-form="mg-owner" data-ign="${esc(p.ign)}" data-on="${p.isOwner ? 0 : 1}" class="row wrap" style="align-items:flex-end"><div class="grow">${field('Your password', '<input type="password" name="password" required>')}</div><button class="btn ${p.isOwner ? 'danger' : 'primary'}" type="submit">${p.isOwner ? 'Remove owner' : 'Make owner'}</button></form></div>` : ''}
  ${has('view_alts') ? `<div class="card"><h3>Devices</h3><div class="muted small">${a.devices ?? 0} device(s), ${a.ips ?? 0} network(s) on record.${a.linked && a.linked.length ? ' Linked: ' + a.linked.map(l => esc(l.ign)).join(', ') : ''}</div><button class="btn sm danger" style="margin-top:10px" data-act="mg" data-do="reset-devices" data-ign="${esc(p.ign)}">Unlink devices (lets them use another browser)</button></div>` : ''}
  <a class="btn" href="#/profile/${esc(p.ign)}" data-act="close-modal">Open full profile</a></div>`, true);
}

/* role editor */
function openRoleEditor(id) {
  const r = (S.roles || []).find(x => x.id === id) || { name: '', tag: '', color: '#a78bfa', perms: [], testMode: '' };
  modal(`<div class="row between"><h2 style="font-size:22px">${id ? 'Edit role' : 'Create role'}</h2><button class="btn ghost sm" data-act="close-modal">✕</button></div>
  <form data-form="role" data-id="${esc(id || '')}" class="col" style="margin-top:14px"><div id="roleerr"></div>
    <div class="grid g2">${field('Role name', `<input name="name" maxlength="32" required value="${esc(r.name)}" id="rn">`)}${field('Tag (shown next to names)', `<input name="tag" maxlength="10" required value="${esc(r.tag)}" id="rt" placeholder="MOD">`)}</div>
    <div class="row">${field('Colour', `<input type="color" name="color" value="${esc(r.color)}" id="rc">`)}<div class="grow"><div class="muted small" style="margin-bottom:6px;font-weight:600">Preview</div><div class="row"><b id="rpn" style="color:${esc(r.color)}">${esc(r.name || 'Role name')}</b><span id="rpt"></span></div></div></div>
    ${r.system ? `<div class="muted small">Built-in tester role for ${esc(modeById(r.testMode).name)}. Members can join that queue and run tests.</div>` : field('Can test game mode (makes this a tester role)', `<select name="testMode"><option value="">None</option>${S.meta.allGamemodes.map(m => `<option value="${m.id}" ${m.id === r.testMode ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>`)}
    <div><div class="muted small" style="margin-bottom:8px;font-weight:600">Permissions</div><div class="col" style="gap:8px">${Object.entries(S.meta.perms).map(([k, v]) => `<label class="permrow"><input type="checkbox" name="perms" value="${k}" ${r.perms.includes(k) ? 'checked' : ''}><b>${esc(v)}</b></label>`).join('')}</div>
    <div class="muted small" style="margin-top:8px">Owner powers (creating roles, assigning roles, making owners, settings) are not available to roles and are always owner only.</div></div>
    <button class="btn primary" type="submit">${id ? 'Save role' : 'Create role'}</button></form>`, true);
  const upd = () => { $('#rpn').textContent = $('#rn').value || 'Role name'; $('#rpn').style.color = $('#rc').value; $('#rpt').innerHTML = tagsHTML([{ tag: ($('#rt').value || 'TAG').toUpperCase(), color: $('#rc').value, name: '' }]); };
  ['rn', 'rt', 'rc'].forEach(i => $('#' + i).addEventListener('input', upd)); upd();
}

/* ---------- notifications ---------- */
async function openBell(btn) {
  const r = await GET('/api/notifications');
  const pop = $('#popover'); const b = btn.getBoundingClientRect();
  pop.style.width = '340px'; pop.style.top = (b.bottom + 8) + 'px'; pop.style.left = Math.max(8, Math.min(window.innerWidth - 348, b.right - 340)) + 'px';
  pop.innerHTML = `<div class="row between" style="padding:12px 14px;border-bottom:1px solid var(--line)"><b>Notifications</b></div><div style="max-height:380px;overflow:auto">${r.items.length ? r.items.map(n => `<div class="notif ${n.read ? '' : 'unread'}" data-go="${esc(n.link)}">${esc(n.text)}<div class="small dim">${ago(n.at)}</div></div>`).join('') : '<div class="empty">Nothing yet.</div>'}</div>`;
  pop.classList.remove('hidden'); pop.dataset.kind = 'bell';
  await POST('/api/notifications/read'); S.me.unread = 0; const bb = $('#bellbadge'); if (bb) bb.classList.add('hidden');
}
async function openUserPop(ign, el) {
  try {
    const p = await GET('/api/profile/' + encodeURIComponent(ign));
    const pop = $('#popover'); const b = el.getBoundingClientRect();
    pop.style.width = '290px'; pop.style.top = Math.min(window.innerHeight - 330, b.bottom + 8) + 'px'; pop.style.left = Math.max(8, Math.min(window.innerWidth - 300, b.left)) + 'px';
    const tiers = p.modes.filter(m => m.current).map(m => `<span class="tcell" title="${esc(m.mode.name)}">${modeIcon(m.mode)}${tierB(m.current.tier, m.current.decayed)}</span>`).join('');
    pop.innerHTML = `<div class="ph"></div><div class="pb"><img class="av lg" style="border:4px solid var(--s2)" src="https://mc-heads.net/avatar/${encodeURIComponent(p.ign)}/96" alt="">
      <div style="margin-top:8px"><b style="font-size:17px">${esc(p.ign)}</b> ${regionB(p.region)}</div><div style="margin:6px 0">${tagsHTML(p.tags)}</div>
      <div class="row between small"><span class="muted">Overall rank</span><b>${p.rank ? '#' + p.rank : 'Unranked'}</b></div><div class="row between small" style="margin-bottom:8px"><span class="muted">Points</span><b style="color:var(--gold)">${p.total}</b></div>
      <div class="tiers" style="margin-bottom:12px">${tiers || '<span class="muted small">Not tested yet</span>'}</div>
      <div class="row"><a class="btn primary sm grow" href="#/profile/${encodeURIComponent(p.ign)}" data-act="close-pop">View profile</a>${S.chat && S.me && p.ign !== S.me.ign ? `<button class="btn sm" data-act="mention" data-ign="${esc(p.ign)}">@ Ping</button>` : ''}</div></div>`;
    pop.classList.remove('hidden'); pop.dataset.kind = 'user';
  } catch (e) { toast(e.message, 'bad'); }
}

/* ---------- actions (click delegation) ---------- */
const actions = {
  'menu': () => $('#side').classList.toggle('open'),
  'logout': async () => { await POST('/api/logout'); S.me = null; if (S.socket) S.socket.disconnect(); location.hash = '#/'; location.reload(); },
  'dd-toggle': el => { const l = el.nextElementSibling; $$('.dd-list').forEach(x => { if (x !== l) x.classList.add('hidden'); }); l.classList.toggle('hidden'); },
  'dd-pick': el => { const root = el.closest('[data-dd]'); root.querySelector('input').value = el.dataset.value; root.querySelector('.dd-btn').innerHTML = el.innerHTML; $$('.dd-opt', root).forEach(o => o.classList.toggle('on', o === el)); root.querySelector('.dd-list').classList.add('hidden'); },
  'close-modal': () => closeModal(),
  'close-pop': () => $('#popover').classList.add('hidden'),
  'bell': el => safe(() => openBell(el)),
  'chpw': () => modal(`<div class="row between"><h2 style="font-size:22px">Change password</h2><button class="btn ghost sm" data-act="close-modal">✕</button></div><form data-form="chpw" class="col" style="margin-top:14px"><div id="pwerr"></div>${field('Current password', '<input type="password" name="current" required>')}${field('New password (min 8 characters)', '<input type="password" name="next" minlength="8" required>')}<button class="btn primary" type="submit">Save password</button></form>`),
  'send': () => sendMsg(),
  'pick-img': () => $('#imgfile') && $('#imgfile').click(),
  'rm-img': () => { if (S.chat) S.chat.pending = ''; const p = $('#pimg'); if (p) p.remove(); },
  'ac-pick': el => pickAC(el.dataset.ign),
  'delmsg': el => safe(() => DEL('/api/message/' + el.dataset.id)),
  'mention': el => { const ta = $('#chatin'); if (ta) { ta.value += (ta.value && !ta.value.endsWith(' ') ? ' ' : '') + '@' + el.dataset.ign + ' '; ta.focus(); } $('#popover').classList.add('hidden'); },
  'lb-region': el => { const st = S.cur.lbState; st.region = el.dataset.r; $$('[data-act=lb-region]').forEach(c => c.classList.toggle('on', c === el)); safe(() => S.cur.lbLoad(true)); },
  'lb-more': () => safe(() => S.cur.lbLoad(false)),
  'del-ann': el => safe(async () => { await DEL('/api/announcements/' + el.dataset.id); }),
  'leave-queue': el => safe(async () => { await DEL('/api/queue/' + el.dataset.mode); toast('Left the queue.'); }),
  'toggle-avail': el => safe(async () => { await POST('/api/tester/availability', { modeId: el.dataset.mode, on: el.dataset.on === '1' }); }),
  'accept': el => safe(async () => { const r = await POST(`/api/queue/${el.dataset.id}/accept`); location.hash = '#/test/' + r.id; }),
  'cancel-test': el => { if (confirm('Cancel this test? No result and no cooldown will be applied.')) safe(async () => { await POST(`/api/test/${el.dataset.id}/cancel`); location.reload(); }); },
  'tk-close': el => safe(async () => { await POST(`/api/ticket/${el.dataset.id}/close`); route(); }),
  'tk-approve': el => {
    if (el.dataset.cat === 'higher_tier') {
      modal(`<h2 style="font-size:22px">Approve vouch</h2><form data-form="tk-approve" data-id="${el.dataset.id}" class="col" style="margin-top:12px"><div class="muted small">Pick the highest tier testers may now award this player in that mode.</div>${field('Unlock up to', `<select name="cap">${S.meta.tiers.filter(t => t.idx >= 7).map(t => `<option ${t.name === 'A+' ? 'selected' : ''}>${t.name}</option>`).join('')}</select>`)}<div id="tkerr"></div><button class="btn primary" type="submit">Approve</button></form>`);
    } else safe(async () => { await POST(`/api/ticket/${el.dataset.id}/approve`, {}); route(); });
  },
  'manage': el => safe(() => openManage(el.dataset.ign)),
  'mg': el => safe(async () => {
    const d = el.dataset.do, ign = encodeURIComponent(el.dataset.ign);
    await POST(`/api/admin/user/${ign}/${d}`, {}); toast('Done', 'good'); openManage(el.dataset.ign);
  }),
  'mg-role': el => safe(async () => { await POST(`/api/admin/user/${encodeURIComponent(el.dataset.ign)}/roles`, { roleId: el.dataset.role, on: el.checked }); toast('Role updated', 'good'); }),
  'role-edit': el => openRoleEditor(el.dataset.id),
  'role-del': el => { if (confirm('Delete this role? It is removed from everyone who has it.')) safe(async () => { await DEL('/api/admin/roles/' + el.dataset.id); modTabs.roles(); }); },
  'mode-toggle': el => safe(async () => { await PUT('/api/admin/gamemodes/' + el.dataset.id, { enabled: el.dataset.on === '1' }); await refreshMeta(); modTabs.modes(); })
};
document.addEventListener('click', e => {
  const act = e.target.closest('[data-act]');
  if (act && act.tagName !== 'INPUT') { const f = actions[act.dataset.act]; if (f) { if (act.tagName === 'A' && act.getAttribute('href') === '#') e.preventDefault(); f(act, e); } }
  else if (act && act.tagName === 'INPUT') { /* handled in change */ }
  if (e.target.closest('[data-user]') && !e.target.closest('[data-act]')) { const u = e.target.closest('[data-user]'); e.preventDefault(); openUserPop(u.dataset.user, u); return; }
  const go = e.target.closest('[data-go]'); if (go && !e.target.closest('button,a,[data-user]')) { if (go.dataset.go) location.hash = go.dataset.go; $('#popover').classList.add('hidden'); }
  const pop = $('#popover');
  if (!pop.classList.contains('hidden') && !e.target.closest('#popover') && !e.target.closest('[data-user]') && !e.target.closest('[data-act=bell]')) pop.classList.add('hidden');
  if (!e.target.closest('[data-dd]')) $$('.dd-list').forEach(l => l.classList.add('hidden'));
  if (e.target.id === 'modal') closeModal();
  if (e.target.classList.contains('up') && false) {}
  const side = $('#side'); if (side && side.classList.contains('open') && !e.target.closest('.side') && !e.target.closest('[data-act=menu]')) side.classList.remove('open');
  if (side && e.target.closest('.side a.nav')) side.classList.remove('open');
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeModal(); $('#popover').classList.add('hidden'); } });
document.addEventListener('change', e => {
  const t = e.target;
  if (t.matches('input[data-act=mg-role]')) actions['mg-role'](t);
  if (t.id === 'tcat') { const v = t.value; $('#tx-mode').classList.toggle('hidden', !['staff_application', 'higher_tier'].includes(v)); $('#tx-voucher').classList.toggle('hidden', v !== 'higher_tier'); $('#tx-accused').classList.toggle('hidden', !['harassment', 'hacking'].includes(v)); }
  if (t.dataset.modeicon && t.files[0]) safe(async () => {
    const data = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(t.files[0]); });
    const up = await POST('/api/upload', { data }); await PUT('/api/admin/gamemodes/' + t.dataset.modeicon, { icon: up.url }); await refreshMeta(); modTabs.modes();
  });
  if (t.dataset.modecolor) safe(async () => { await PUT('/api/admin/gamemodes/' + t.dataset.modecolor, { color: t.value }); await refreshMeta(); modTabs.modes(); });
});

/* ---------- forms ---------- */
const forms = {
  async login(f) {
    const d = formData(f); const e = $('#autherr');
    try { await POST('/api/login', d); await boot(); location.hash = '#/request'; } catch (er) { e.innerHTML = `<div class="err">${esc(er.message)}</div>`; }
  },
  async register(f) {
    const d = formData(f); const e = $('#autherr');
    if (!d.region) return e.innerHTML = '<div class="err">Choose your region.</div>';
    if (!d.modeId) return e.innerHTML = '<div class="err">Choose a game mode to test in.</div>';
    try { await POST('/api/register', d); await boot(); toast('Welcome to Minevia! You are in the queue.', 'good'); location.hash = '#/request'; } catch (er) { e.innerHTML = `<div class="err">${esc(er.message)}</div>`; }
  },
  async queue(f) {
    const d = formData(f); if (!d.modeId) return toast('Choose a game mode.', 'bad');
    await safe(async () => { const r = await POST('/api/queue', d); toast(r.testers ? 'In the queue. A tester is available!' : 'In the queue. No tester online yet, you will be notified.', 'good'); });
  },
  async announce(f) { await safe(async () => { await POST('/api/announcements', formData(f)); f.reset(); toast('Published', 'good'); }); },
  async ticket(f) {
    await safe(async () => { const r = await POST('/api/tickets', formData(f)); location.hash = '#/support/' + r.id; });
  },
  async closetest(f) {
    if (!confirm('Submit this result and close the chat? This cannot be undone.')) return;
    await safe(async () => { await POST(`/api/test/${f.dataset.id}/close`, formData(f)); toast('Result posted. Chat closed.', 'good'); route(); });
  },
  async chpw(f) {
    try { await POST('/api/me/password', formData(f)); closeModal(); S.me.mustChangePw = false; toast('Password changed', 'good'); route(); } catch (e) { $('#pwerr').innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  },
  async 'mg-ban'(f) { await safe(async () => { const d = formData(f); await POST(`/api/admin/user/${encodeURIComponent(f.dataset.ign)}/ban`, { ...d, banDevice: !!d.banDevice }); toast('Banned', 'good'); openManage(f.dataset.ign); }); },
  async 'mg-mute'(f) { await safe(async () => { await POST(`/api/admin/user/${encodeURIComponent(f.dataset.ign)}/mute`, formData(f)); toast('Muted', 'good'); openManage(f.dataset.ign); }); },
  async 'mg-tier'(f) { await safe(async () => { await POST(`/api/admin/user/${encodeURIComponent(f.dataset.ign)}/tier`, formData(f)); toast('Tier updated', 'good'); }); },
  async 'mg-owner'(f) { await safe(async () => { await POST(`/api/admin/user/${encodeURIComponent(f.dataset.ign)}/owner`, { ...formData(f), on: f.dataset.on === '1' }); toast('Owner status updated. They must log in again.', 'good'); openManage(f.dataset.ign); }); },
  async makeowner(f) { await safe(async () => { await POST(`/api/admin/user/${encodeURIComponent(f.ign.value.trim())}/owner`, { password: f.password.value, on: true }); toast('New owner added', 'good'); f.reset(); }); },
  async role(f) {
    const d = formData(f); d.perms = [].concat(d.perms || []); const id = f.dataset.id;
    try { if (id) await PUT('/api/admin/roles/' + id, d); else await POST('/api/admin/roles', d); closeModal(); toast('Role saved', 'good'); modTabs.roles(); } catch (e) { $('#roleerr').innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  },
  async addmode(f) { await safe(async () => { await POST('/api/admin/gamemodes', formData(f)); await refreshMeta(); toast('Mode added', 'good'); modTabs.modes(); }); },
  async settings(f) { await safe(async () => { const d = formData(f); await PUT('/api/admin/settings', { ...d, verifyIgn: !!d.verifyIgn, registrationOpen: !!d.registrationOpen }); await refreshMeta(); toast('Settings saved', 'good'); }); },
  async 'tk-approve'(f) { await safe(async () => { await POST(`/api/ticket/${f.dataset.id}/approve`, formData(f)); closeModal(); toast('Approved', 'good'); route(); }); }
};
document.addEventListener('submit', e => { const f = e.target.closest('form[data-form]'); if (!f) return; e.preventDefault(); const fn = forms[f.dataset.form]; if (fn) fn(f); });

/* ---------- router ---------- */
const AUTHED = ['request', 'general', 'support', 'ticket', 'test', 'tester', 'mod'];
async function route() {
  stopChat(); S.cur = null; $('#popover').classList.add('hidden');
  const parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  let name = parts[0] || '', arg = parts[1];
  if (!name) name = S.me ? 'leaderboard' : 'landing';
  if (name === 'home') name = 'landing';
  if (name === 'login') { arg = 'login'; name = 'auth'; } else if (name === 'register') { arg = 'register'; name = 'auth'; }
  if (name === 'support' && arg) { name = 'ticket'; }
  if (AUTHED.includes(name) && !S.me) { location.hash = '#/login'; return; }
  const page = pages[name] || pages.leaderboard;
  try { await page(arg); } catch (e) { console.error(e); mount(shell(`<div class="empty">Something went wrong: ${esc(e.message)}</div>`, '')); }
}
window.addEventListener('hashchange', route);

/* ---------- boot / sockets ---------- */
async function refreshMeta() { S.meta = await GET('/api/meta'); }
function connectSocket() {
  if (S.socket) S.socket.disconnect();
  const s = S.socket = io({ transports: ['websocket', 'polling'] });
  s.on('connect', () => { if (S.chat) s.emit('join', S.chat.ch); });
  s.on('msg', onMsg);
  s.on('msgdel', d => { if (S.chat && S.chat.ch === d.ch) { const el = $(`.msg[data-id="${d.id}"]`); if (el) el.remove(); } });
  s.on('refresh', d => {
    if (d.topic === 'presence' || d.topic === 'meta' || d.topic === 'stats') refreshMeta().then(() => { const c = $('.top .chip'); if (c) c.innerHTML = `<span class="pill-online"></span> ${S.meta.stats.online} online`; });
    if (S.cur && S.cur.refresh) S.cur.refresh(d.topic);
  });
  s.on('notify', n => { if (!S.me) return; S.me.unread++; const bb = $('#bellbadge'); if (bb) { bb.textContent = S.me.unread; bb.classList.remove('hidden'); } toast(n.text, n.type === 'mention' ? '' : 'good', n.link); });
  s.on('testStarted', d => { toast('A tester accepted your test! Opening the test room…', 'good'); location.hash = '#/test/' + d.id; });
  s.on('testClosed', d => { if (location.hash === '#/test/' + d.id) route(); });
  s.on('kicked', () => { toast('Your session ended. Please log in again.', 'bad'); setTimeout(() => location.reload(), 1200); });
}
async function boot() {
  await refreshMeta();
  S.me = (await GET('/api/me')).user;
  connectSocket();
}
(async () => {
  try { await boot(); } catch (e) { $('#app').innerHTML = '<div class="empty">Could not reach the Minevia server. Retrying…</div>'; setTimeout(() => location.reload(), 4000); return; }
  route();
  setInterval(() => { if (S.me) refreshMeta().catch(() => {}); }, 60000);
})();
})();
