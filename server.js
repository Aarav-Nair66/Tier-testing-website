'use strict';
/* =====================================================================
   MINEVIA - live 1.8.9 PvP tier testing platform
   Express + Socket.IO, JSON file persistence (no native deps).
   ===================================================================== */
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const cookie = require('cookie');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const DAY = 86400000;

/* ------------------------------ constants ------------------------------ */
const TIERS = [['F', 1], ['D-', 5], ['D+', 10], ['C-', 15], ['C+', 20], ['B-', 25], ['B+', 30], ['A-', 35], ['A+', 40], ['S-', 45], ['S+', 50]]
  .map(([name, pts], idx) => ({ name, pts, idx }));
const tierIdx = n => TIERS.findIndex(t => t.name === n);
const REGIONS = ['AS', 'EU', 'NA'];
const PERMS = {
  announce: 'Post announcements',
  manage_tickets: 'View & manage support tickets',
  ban: 'Ban / unban players',
  mute: 'Mute / unmute players',
  delete_messages: "Delete anyone's messages",
  edit_tiers: 'Edit tiers & reset cooldowns',
  view_alts: 'View device / alt information',
  view_queue: 'See every queue (without a tester role)'
};
const TICKET_CATEGORIES = {
  harassment: 'Harassment / abuse report',
  hacking: 'Hacking / cheating report',
  higher_tier: 'Higher tier request (A / S vouch)',
  staff_application: 'Staff application (tester)',
  other: 'Other'
};
const DEFAULT_MODES = [
  { id: 'fireball', name: 'Fireball Fight', color: '#ff7a1a' },
  { id: 'bedfight', name: 'Bedfight', color: '#ef4444' },
  { id: 'siderush', name: 'Side Rush & Cross Map', color: '#38bdf8' },
  { id: 'blockfight', name: 'Block Fight', color: '#a3e635' }
];
const DEFAULT_SETTINGS = {
  cooldownDays: 20, decayDays: 20, defaultCap: 'B+', monthlyTests: 10,
  maxAccountsPerIp: 3, verifyIgn: true, registrationOpen: true, lastTesterCheck: ''
};

/* ------------------------------ storage ------------------------------ */
const DB_FILE = path.join(DATA_DIR, 'db.json');
const rid = (n = 8) => crypto.randomBytes(n).toString('hex');
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
let db;
function freshDb() {
  return {
    users: [], roles: [], gamemodes: [], ratings: {}, queue: [], tests: [], messages: { general: [] },
    announcements: [], tickets: [], notifications: [], sessions: {}, audit: [], bannedDevices: [],
    availability: [], settings: { ...DEFAULT_SETTINGS }
  };
}
function loadDb() {
  try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch { db = freshDb(); }
  const f = freshDb();
  for (const k of Object.keys(f)) if (db[k] === undefined) db[k] = f[k];
  db.settings = { ...DEFAULT_SETTINGS, ...db.settings };
}
let saveTimer = null;
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const tmp = DB_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(db));
      fs.renameSync(tmp, DB_FILE);
    } catch (e) { console.error('save failed', e); }
  }, 400);
}
function saveNow() { try { fs.writeFileSync(DB_FILE + '.tmp', JSON.stringify(db)); fs.renameSync(DB_FILE + '.tmp', DB_FILE); } catch (e) { console.error(e); } }
loadDb();

/* ------------------------------ seed ------------------------------ */
function modeRoleId(modeId) { return 'tester_' + modeId; }
function ensureModeRole(m) {
  if (!db.roles.find(r => r.id === modeRoleId(m.id))) {
    db.roles.push({ id: modeRoleId(m.id), name: m.name + ' Tester', tag: 'TESTER', color: m.color, perms: [], testMode: m.id, system: true });
  }
}
function seed() {
  if (!db.gamemodes.length) DEFAULT_MODES.forEach(m => db.gamemodes.push({ ...m, enabled: true, icon: '' }));
  db.gamemodes.forEach(ensureModeRole);
  if (!db.roles.find(r => r.id === 'moderator')) {
    db.roles.push({ id: 'moderator', name: 'Moderator', tag: 'MOD', color: '#a78bfa', perms: ['ban', 'mute', 'delete_messages', 'manage_tickets', 'view_alts'], testMode: null, system: false });
  }
  const ownerName = process.env.OWNER_USERNAME || 'MineviaOwner';
  const usingDefaultPw = !process.env.OWNER_PASSWORD;
  const ownerPw = process.env.OWNER_PASSWORD || 'Minevia@Owner#2026';
  let owner = db.users.find(u => u.isOwner);
  if (!owner) {
    owner = newUser(ownerName, 'NA', ownerPw);
    owner.isOwner = true; owner.mustChangePw = usingDefaultPw; owner.seeded = true;
    db.users.push(owner);
    console.log(`[minevia] Owner account created: ${ownerName}`);
  } else if (process.env.RESET_OWNER_PASSWORD === '1') {
    const u = db.users.find(x => x.ignLower === ownerName.toLowerCase()) || owner;
    setPassword(u, ownerPw); u.isOwner = true; u.mustChangePw = usingDefaultPw;
    console.log(`[minevia] Owner password reset for ${u.ign}`);
  }
  saveNow();
}

/* ------------------------------ auth helpers ------------------------------ */
function setPassword(u, pw) {
  u.salt = rid(16);
  u.passHash = crypto.scryptSync(pw, u.salt, 64).toString('hex');
}
function checkPassword(u, pw) {
  const h = crypto.scryptSync(String(pw), u.salt, 64);
  const s = Buffer.from(u.passHash, 'hex');
  return s.length === h.length && crypto.timingSafeEqual(s, h);
}
function newUser(ign, region, pw) {
  const u = {
    id: rid(6), ign, ignLower: ign.toLowerCase(), region, roles: [], roleGrants: {}, isOwner: false,
    createdAt: Date.now(), lastSeen: Date.now(), banned: null, muted: null,
    devices: [], fps: [], ips: [], mustChangePw: false
  };
  setPassword(u, pw);
  return u;
}
const getUser = id => db.users.find(u => u.id === id);
const getUserByIgn = ign => db.users.find(u => u.ignLower === String(ign).toLowerCase());
const getRole = id => db.roles.find(r => r.id === id);
const getMode = id => db.gamemodes.find(m => m.id === id);
const userRoles = u => u.roles.map(getRole).filter(Boolean);
const has = (u, p) => !!u && (u.isOwner || userRoles(u).some(r => r.perms.includes(p)));
function testModes(u) {
  if (!u) return [];
  if (u.isOwner) return db.gamemodes.filter(m => m.enabled).map(m => m.id);
  return [...new Set(userRoles(u).map(r => r.testMode).filter(Boolean))].filter(id => getMode(id) && getMode(id).enabled);
}
const isTester = u => testModes(u).length > 0;
const isStaff = u => !!u && (u.isOwner || userRoles(u).some(r => r.perms.length || r.testMode));
const hasAnyPerm = u => !!u && (u.isOwner || userRoles(u).some(r => r.perms.length));
function isBanned(u) {
  if (!u.banned) return false;
  if (u.banned.until && u.banned.until < Date.now()) { u.banned = null; save(); return false; }
  return true;
}
function isMuted(u) {
  if (!u.muted) return false;
  if (u.muted.until && u.muted.until < Date.now()) { u.muted = null; save(); return false; }
  return true;
}
function tagsOf(u) {
  const t = [];
  if (u.isOwner) t.push({ tag: 'OWNER', color: '#ef2b3b', name: 'Owner' });
  userRoles(u).forEach(r => t.push({ tag: r.tag, color: r.color, name: r.name }));
  return t;
}
const pub = u => ({ id: u.id, ign: u.ign, region: u.region, isOwner: u.isOwner, tags: tagsOf(u) });

/* ------------------------------ tiers / ratings ------------------------------ */
const rkey = (uid, mid) => uid + ':' + mid;
function effective(r, now = Date.now()) {
  if (!r || !r.tier) return null;
  const base = tierIdx(r.tier);
  const decayMs = db.settings.decayDays * DAY;
  const steps = Math.floor((now - r.lastTestAt) / decayMs);
  const idx = Math.max(0, base - steps);
  return { tier: TIERS[idx].name, pts: TIERS[idx].pts, idx, steps, decayed: idx < base, nextDecayAt: idx > 0 ? r.lastTestAt + (steps + 1) * decayMs : null };
}
function cooldownEnd(u, modeId) {
  if (u.isOwner) return 0;
  const r = db.ratings[rkey(u.id, modeId)];
  if (!r || !r.lastTestAt) return 0;
  const end = r.lastTestAt + db.settings.cooldownDays * DAY;
  return end > Date.now() ? end : 0;
}
function capIdx(u, modeId) {
  const r = db.ratings[rkey(u.id, modeId)];
  return Math.max(tierIdx(db.settings.defaultCap), r && r.cap ? tierIdx(r.cap) : 0);
}
function summary(u) {
  const modes = {};
  let total = 0, first = null;
  for (const m of db.gamemodes) {
    const r = db.ratings[rkey(u.id, m.id)];
    const e = effective(r);
    if (!r) continue;
    if (r.firstTestedAt && (!first || r.firstTestedAt < first)) first = r.firstTestedAt;
    if (e) total += e.pts;
    modes[m.id] = e ? { tier: e.tier, pts: e.pts, idx: e.idx, base: r.tier, decayed: e.decayed, nextDecayAt: e.nextDecayAt, lastTestAt: r.lastTestAt, cap: r.cap || null } : null;
  }
  return { modes, total, first };
}
function leaderboard(modeId) {
  const rows = [];
  for (const u of db.users) {
    if (isBanned(u)) continue;
    const s = summary(u);
    if (modeId && modeId !== 'overall') {
      const m = s.modes[modeId];
      if (!m) continue;
      rows.push({ u, s, score: m.pts, sort: m.idx });
    } else if (s.total > 0) rows.push({ u, s, score: s.total, sort: s.total });
  }
  rows.sort((a, b) => b.sort - a.sort || (a.s.first || 0) - (b.s.first || 0));
  return rows.map((r, i) => ({ rank: i + 1, ...r }));
}
const lbRow = r => ({ rank: r.rank, ign: r.u.ign, region: r.u.region, tags: tagsOf(r.u), points: r.s.total, modes: r.s.modes, score: r.score });

/* ------------------------------ misc helpers ------------------------------ */
function audit(actor, action, target, detail) {
  db.audit.push({ id: rid(4), at: Date.now(), actor: actor ? actor.ign : 'system', action, target: target || '', detail: detail || '' });
  if (db.audit.length > 3000) db.audit.splice(0, db.audit.length - 3000);
  save();
}
const limits = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const e = limits.get(key) || { n: 0, t: now };
  if (now - e.t > windowMs) { e.n = 0; e.t = now; }
  e.n++; limits.set(key, e);
  return e.n <= max;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of limits) if (now - v.t > 3600000) limits.delete(k); }, 600000).unref();
const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, n);

/* ------------------------------ app + sockets ------------------------------ */
const app = express();
app.set('trust proxy', 1);
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e5 });

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: https://mc-heads.net https://crafatar.com; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ws: wss:; frame-ancestors 'none'");
  next();
});
app.use(express.json({ limit: '6mb' }));
app.use((req, res, next) => {
  req.cookies = cookie.parse(req.headers.cookie || '');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-mv'] !== '1') return res.status(403).json({ error: 'Bad request' });
  const tok = req.cookies.mvsid;
  if (tok) {
    const s = db.sessions[sha(tok)];
    if (s && s.exp > Date.now()) {
      const u = getUser(s.uid);
      if (u && !isBanned(u)) { req.user = u; u.lastSeen = Date.now(); }
    }
  }
  next();
});
app.use('/uploads', (req, res, next) => { res.setHeader('Content-Disposition', 'inline'); next(); }, express.static(UPLOAD_DIR, { maxAge: '7d', index: false, dotfiles: 'deny' }));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));

const A = fn => (req, res) => { Promise.resolve(fn(req, res)).catch(e => { console.error(e); res.status(500).json({ error: 'Server error' }); }); };
const need = (req, res, next) => req.user ? next() : res.status(401).json({ error: 'Please log in first.' });
const needPerm = p => (req, res, next) => has(req.user, p) ? next() : res.status(403).json({ error: 'You do not have permission to do that.' });
const needOwner = (req, res, next) => req.user && req.user.isOwner ? next() : res.status(403).json({ error: 'Owner only.' });
const needStaff = (req, res, next) => isStaff(req.user) ? next() : res.status(403).json({ error: 'Staff only.' });
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });

function emitAll(topic) { io.emit('refresh', { topic }); }
function notify(uid, type, text, link) {
  const n = { id: rid(5), uid, type, text, link: link || '', at: Date.now(), read: false };
  db.notifications.push(n);
  const mine = db.notifications.filter(x => x.uid === uid);
  if (mine.length > 100) db.notifications.splice(db.notifications.indexOf(mine[0]), 1);
  io.to('u:' + uid).emit('notify', n);
  save();
}

/* ---- device / alt detection ---- */
function deviceIds(req) {
  const ids = new Set();
  const h = clean(req.headers['x-did'], 80); if (/^[a-zA-Z0-9-]{16,80}$/.test(h)) ids.add(sha('d:' + h));
  const c = clean(req.cookies.mvdev, 80); if (/^[a-zA-Z0-9-]{16,80}$/.test(c)) ids.add(sha('d:' + c));
  return [...ids];
}
const fpOf = req => { const f = clean(req.headers['x-fp'], 80); return /^[a-zA-Z0-9]{8,80}$/.test(f) ? sha('f:' + f) : ''; };
const ipOf = req => sha('i:' + (req.ip || ''));
function ensureDeviceCookie(req, res) {
  if (!req.cookies.mvdev) {
    const id = clean(req.headers['x-did'], 80);
    const v = /^[a-zA-Z0-9-]{16,80}$/.test(id) ? id : rid(16);
    res.append('Set-Cookie', cookie.serialize('mvdev', v, { httpOnly: true, sameSite: 'lax', maxAge: 60 * 60 * 24 * 365 * 5, path: '/', secure: req.secure }));
  }
}
function deviceOwners(devs, fp, ip, exceptId) {
  // non-owner accounts that share a device id, or share fingerprint AND ip
  return db.users.filter(o => !o.isOwner && o.id !== exceptId && (
    o.devices.some(d => devs.includes(d)) || (fp && o.fps.includes(fp) && o.ips.includes(ip))));
}
function linkDevice(u, devs, fp, ip) {
  devs.forEach(d => { if (!u.devices.includes(d)) u.devices.push(d); });
  if (fp && !u.fps.includes(fp)) u.fps.push(fp);
  if (!u.ips.includes(ip)) u.ips.push(ip);
  if (u.devices.length > 20) u.devices.splice(0, u.devices.length - 20);
  if (u.ips.length > 30) u.ips.splice(0, u.ips.length - 30);
}
function startSession(req, res, u) {
  const tok = rid(24);
  db.sessions[sha(tok)] = { uid: u.id, exp: Date.now() + 30 * DAY };
  res.append('Set-Cookie', cookie.serialize('mvsid', tok, { httpOnly: true, sameSite: 'lax', maxAge: 60 * 60 * 24 * 30, path: '/', secure: req.secure }));
}
function killSessions(uid) { for (const k of Object.keys(db.sessions)) if (db.sessions[k].uid === uid) delete db.sessions[k]; }

/* ---- unique view of "me" ---- */
function meView(u) {
  const cd = {};
  db.gamemodes.forEach(m => { const e = cooldownEnd(u, m.id); if (e) cd[m.id] = e; });
  return {
    ...pub(u), mustChangePw: !!u.mustChangePw, createdAt: u.createdAt,
    perms: u.isOwner ? Object.keys(PERMS) : [...new Set(userRoles(u).flatMap(r => r.perms))],
    testModes: testModes(u), isStaff: isStaff(u), hasPanel: hasAnyPerm(u), cooldowns: cd,
    muted: isMuted(u) ? u.muted : null,
    unread: db.notifications.filter(n => n.uid === u.id && !n.read).length
  };
}
const modeView = m => ({ id: m.id, name: m.name, color: m.color, icon: m.icon || '', enabled: m.enabled });

/* ======================== PUBLIC API ======================== */
app.get('/api/meta', (req, res) => {
  res.json({
    tiers: TIERS, regions: REGIONS, perms: PERMS, categories: TICKET_CATEGORIES,
    gamemodes: db.gamemodes.filter(m => m.enabled).map(modeView),
    allGamemodes: db.gamemodes.map(modeView),
    settings: { cooldownDays: db.settings.cooldownDays, decayDays: db.settings.decayDays, defaultCap: db.settings.defaultCap, monthlyTests: db.settings.monthlyTests, registrationOpen: db.settings.registrationOpen },
    stats: {
      players: db.users.filter(u => Object.keys(summary(u).modes).length).length,
      accounts: db.users.length,
      tests: db.tests.filter(t => t.status === 'done').length,
      online: onlineCount(),
      testersOnline: new Set(db.availability.filter(a => online.has(a.uid)).map(a => a.uid)).size
    }
  });
});

app.post('/api/register', A(async (req, res) => {
  if (!db.settings.registrationOpen) return bad(res, 'Registration is currently closed.');
  if (!rateLimit('reg:' + req.ip, 8, 3600000)) return bad(res, 'Too many attempts. Try again later.', 429);
  const ign = clean(req.body.ign, 16), pw = String(req.body.password || ''), region = clean(req.body.region, 3).toUpperCase();
  const modeId = clean(req.body.modeId, 40);
  if (!/^[A-Za-z0-9_]{3,16}$/.test(ign)) return bad(res, 'IGN must be 3-16 characters: letters, numbers and underscores only.');
  if (pw.length < 8 || pw.length > 100) return bad(res, 'Password must be at least 8 characters.');
  if (!REGIONS.includes(region)) return bad(res, 'Choose a region (AS, EU or NA).');
  if (getUserByIgn(ign)) return bad(res, 'That IGN is already registered.');
  const devs = deviceIds(req), fp = fpOf(req), ip = ipOf(req);
  if (!devs.length) return bad(res, 'Your browser did not send a device id. Enable cookies / JavaScript and reload.');
  if (db.bannedDevices.some(b => devs.includes(b.dev) || (b.fp && b.fp === fp && b.ip === ip)))
    return bad(res, 'This device is banned from Minevia.', 403);
  const owners = deviceOwners(devs, fp, ip, null);
  if (owners.length) return bad(res, `An account (${owners[0].ign}) is already registered on this device. Alt accounts are not allowed on Minevia.`, 403);
  const ipCount = db.users.filter(o => !o.isOwner && o.ips.includes(ip)).length;
  if (ipCount >= db.settings.maxAccountsPerIp) return bad(res, 'Too many accounts have been created from your network. Contact support if this is a mistake.', 403);
  if (db.settings.verifyIgn) {
    try {
      const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 3500);
      const r = await fetch('https://api.mojang.com/users/profiles/minecraft/' + encodeURIComponent(ign), { signal: ctrl.signal });
      clearTimeout(t);
      if (r.status === 404 || r.status === 204) return bad(res, 'That IGN does not exist on Minecraft (Java). Check the spelling.');
    } catch { /* Mojang unreachable: skip verification */ }
  }
  if (getUserByIgn(ign)) return bad(res, 'That IGN is already registered.');
  const u = newUser(ign, region, pw);
  linkDevice(u, devs, fp, ip);
  db.users.push(u);
  ensureDeviceCookie(req, res);
  startSession(req, res, u);
  audit(null, 'register', ign);
  let queued = null;
  if (modeId && getMode(modeId) && getMode(modeId).enabled) { addQueue(u, modeId, region); queued = modeId; }
  save(); emitAll('stats');
  res.json({ ok: true, queued });
}));

app.post('/api/login', A(async (req, res) => {
  if (!rateLimit('log:' + req.ip, 20, 600000)) return bad(res, 'Too many attempts. Try again in a few minutes.', 429);
  const ign = clean(req.body.ign, 16), pw = String(req.body.password || '');
  const u = getUserByIgn(ign);
  if (!u || !checkPassword(u, pw)) return bad(res, 'Wrong IGN or password.', 401);
  if (isBanned(u)) return bad(res, `You are banned${u.banned.until ? ' until ' + new Date(u.banned.until).toUTCString() : ' permanently'}. Reason: ${u.banned.reason || 'n/a'}`, 403);
  const devs = deviceIds(req), fp = fpOf(req), ip = ipOf(req);
  if (!u.isOwner) {
    if (!devs.length) return bad(res, 'Your browser did not send a device id. Enable cookies / JavaScript and reload.');
    const others = deviceOwners(devs, fp, ip, u.id);
    if (others.length) return bad(res, `This device is linked to another account (${others[0].ign}). Alt accounts are not allowed. Log in with your original account.`, 403);
    if (db.bannedDevices.some(b => devs.includes(b.dev))) return bad(res, 'This device is banned from Minevia.', 403);
    linkDevice(u, devs, fp, ip);
  } else linkDevice(u, devs, fp, ip);
  ensureDeviceCookie(req, res);
  startSession(req, res, u);
  save();
  res.json({ ok: true });
}));

app.post('/api/logout', (req, res) => {
  const tok = req.cookies.mvsid; if (tok) delete db.sessions[sha(tok)];
  res.append('Set-Cookie', cookie.serialize('mvsid', '', { maxAge: 0, path: '/' }));
  res.json({ ok: true });
});

app.get('/api/me', (req, res) => res.json({ user: req.user ? meView(req.user) : null }));

app.post('/api/me/password', need, (req, res) => {
  const { current, next } = req.body;
  if (!checkPassword(req.user, String(current || ''))) return bad(res, 'Current password is wrong.');
  if (String(next || '').length < 8) return bad(res, 'New password must be at least 8 characters.');
  setPassword(req.user, String(next)); req.user.mustChangePw = false; save();
  res.json({ ok: true });
});

/* ---- leaderboard / profile / results (public) ---- */
app.get('/api/leaderboard', (req, res) => {
  const mode = clean(req.query.mode, 40) || 'overall';
  const region = clean(req.query.region, 3).toUpperCase();
  const q = clean(req.query.q, 16).toLowerCase();
  const limit = Math.min(200, parseInt(req.query.limit) || 50);
  const offset = parseInt(req.query.offset) || 0;
  let rows = leaderboard(mode);
  if (region) rows = rows.filter(r => r.u.region === region);
  if (q) rows = rows.filter(r => r.u.ignLower.includes(q));
  res.json({ total: rows.length, rows: rows.slice(offset, offset + limit).map(lbRow) });
});

app.get('/api/profile/:ign', (req, res) => {
  const u = getUserByIgn(req.params.ign);
  if (!u) return bad(res, 'Player not found.', 404);
  const s = summary(u);
  const overall = leaderboard('overall');
  const me = overall.find(r => r.u.id === u.id);
  const modes = db.gamemodes.map(m => {
    const r = db.ratings[rkey(u.id, m.id)];
    const lb = leaderboard(m.id).find(x => x.u.id === u.id);
    return {
      mode: modeView(m), current: s.modes[m.id] || null, rank: lb ? lb.rank : null,
      cooldownEnd: cooldownEnd(u, m.id) || null, firstTestedAt: r ? r.firstTestedAt : null,
      history: r ? r.history.slice().reverse() : []
    };
  });
  const out = {
    ign: u.ign, region: u.region, tags: tagsOf(u), joinedAt: u.createdAt, firstTested: s.first, total: s.total,
    rank: me ? me.rank : null, modes, banned: isBanned(u) ? { reason: u.banned.reason, until: u.banned.until } : null,
    isOwner: u.isOwner, online: online.has(u.id), id: u.id
  };
  if (req.user && has(req.user, 'view_alts')) {
    const linked = db.users.filter(o => o.id !== u.id && (o.devices.some(d => u.devices.includes(d)) || o.ips.some(i => u.ips.includes(i))));
    out.admin = {
      devices: u.devices.length, ips: u.ips.length,
      linked: linked.map(o => ({ ign: o.ign, sharedDevice: o.devices.some(d => u.devices.includes(d)) })),
      muted: u.muted, roles: u.roles, lastSeen: u.lastSeen
    };
  }
  if (req.user && (has(req.user, 'ban') || has(req.user, 'mute') || has(req.user, 'edit_tiers') || req.user.isOwner)) {
    out.admin = out.admin || { muted: u.muted, roles: u.roles, lastSeen: u.lastSeen };
    out.admin.muted = isMuted(u) ? u.muted : null; out.admin.roles = u.roles; out.admin.lastSeen = u.lastSeen;
  }
  res.json(out);
});

app.get('/api/results', (req, res) => {
  const mode = clean(req.query.mode, 40);
  const limit = Math.min(100, parseInt(req.query.limit) || 40);
  const offset = parseInt(req.query.offset) || 0;
  let list = db.tests.filter(t => t.status === 'done' && (!mode || t.modeId === mode)).sort((a, b) => b.closedAt - a.closedAt);
  const total = list.length;
  list = list.slice(offset, offset + limit).map(t => {
    const p = getUser(t.userId), te = getUser(t.testerId), m = getMode(t.modeId);
    return { id: t.id, player: p ? p.ign : '?', tester: te ? te.ign : '?', mode: m ? m.name : t.modeId, modeId: t.modeId, region: t.region, tier: t.result.tier, points: (TIERS[tierIdx(t.result.tier)] || {}).pts, score: t.result.score, remarks: t.result.remarks, at: t.closedAt };
  });
  res.json({ total, results: list });
});

app.get('/api/announcements', (req, res) => {
  res.json({ items: db.announcements.slice().reverse().slice(0, 100).map(a => ({ ...a, author: (getUser(a.uid) || {}).ign || 'Owner' })) });
});
app.post('/api/announcements', need, needPerm('announce'), (req, res) => {
  const title = clean(req.body.title, 100), text = clean(req.body.text, 3000);
  if (!title || !text) return bad(res, 'Title and text are required.');
  const a = { id: rid(5), uid: req.user.id, title, text, at: Date.now() };
  db.announcements.push(a); audit(req.user, 'announce', title); save(); emitAll('announcements');
  db.users.forEach(u => { if (online.has(u.id) && u.id !== req.user.id) notify(u.id, 'announce', 'New announcement: ' + title, '#/announcements'); });
  res.json({ ok: true });
});
app.delete('/api/announcements/:id', need, needPerm('announce'), (req, res) => {
  db.announcements = db.announcements.filter(a => a.id !== req.params.id); save(); emitAll('announcements'); res.json({ ok: true });
});

/* ======================== CHAT ======================== */
function channelInfo(u, ch) {
  // returns {read, write, label}
  if (!u) return null;
  if (ch === 'general') return { read: true, write: true, label: 'General chat', link: '#/general' };
  if (ch.startsWith('test:')) {
    const t = db.tests.find(x => x.id === ch.slice(5)); if (!t) return null;
    const staff = u.isOwner || has(u, 'manage_tickets');
    const participant = t.testerId === u.id || t.userId === u.id;
    const active = t.status === 'active';
    if (t.userId === u.id && !active) return null;       // players lose access once the test is closed
    if (!participant && !staff) return null;
    return { read: true, write: active && (participant || staff), label: 'test room', link: '#/test/' + t.id };
  }
  if (ch.startsWith('ticket:')) {
    const t = db.tickets.find(x => x.id === ch.slice(7)); if (!t) return null;
    if (t.uid !== u.id && !has(u, 'manage_tickets')) return null;
    return { read: true, write: t.status === 'open', label: 'ticket', link: '#/support/' + t.id };
  }
  return null;
}
function msgView(m) {
  const u = getUser(m.uid);
  return { id: m.id, ch: m.ch, ign: m.ign, tags: u ? tagsOf(u) : [], text: m.text, image: m.image || '', at: m.at, sys: !!m.sys, mentions: m.mentions || [] };
}
function postMessage(ch, u, text, image, sys) {
  const list = db.messages[ch] || (db.messages[ch] = []);
  const mentions = [];
  const everyone = /(^|\s)@everyone\b/.test(text) && has(u, 'announce');
  (text.match(/@([A-Za-z0-9_]{3,16})/g) || []).forEach(x => {
    const t = getUserByIgn(x.slice(1));
    if (t && !mentions.includes(t.ign)) mentions.push(t.ign);
  });
  const m = { id: rid(6), ch, uid: u ? u.id : null, ign: u ? u.ign : 'Minevia', text, image: image || '', at: Date.now(), sys: !!sys, mentions, everyone };
  list.push(m);
  if (ch === 'general' && list.length > 1500) list.splice(0, list.length - 1500);
  else if (list.length > 3000) list.splice(0, list.length - 3000);
  io.to('ch:' + ch).emit('msg', msgView(m));
  if (!sys) {
    mentions.forEach(ign => {
      const t = getUserByIgn(ign);
      if (t && t.id !== u.id) { const ci = channelInfo(t, ch); if (ci) notify(t.id, 'mention', `${u.ign} mentioned you in ${ci.label}`, ci.link); }
    });
    if (everyone && ch === 'general') db.users.forEach(t => { if (online.has(t.id) && t.id !== u.id) notify(t.id, 'mention', `${u.ign} pinged @everyone in General chat`, '#/general'); });
  }
  save();
  return m;
}
app.get('/api/channel/:ch/messages', need, (req, res) => {
  const ci = channelInfo(req.user, req.params.ch);
  if (!ci) return bad(res, 'No access to this chat.', 403);
  const list = (db.messages[req.params.ch] || []).slice(-150).map(msgView);
  res.json({ messages: list, canWrite: ci.write && !isMuted(req.user), muted: isMuted(req.user) ? req.user.muted : null });
});
app.post('/api/channel/:ch/messages', need, (req, res) => {
  const ci = channelInfo(req.user, req.params.ch);
  if (!ci) return bad(res, 'No access to this chat.', 403);
  if (!ci.write) return bad(res, 'This chat is closed.');
  if (isMuted(req.user)) return bad(res, 'You are muted' + (req.user.muted.until ? ' until ' + new Date(req.user.muted.until).toUTCString() : '') + '.', 403);
  if (!rateLimit('msg:' + req.user.id, 20, 15000)) return bad(res, 'Slow down a little.', 429);
  const text = clean(req.body.text, 1500);
  const image = /^\/uploads\/[a-f0-9]{24}\.(png|jpg|gif|webp)$/.test(req.body.image || '') ? req.body.image : '';
  if (!text && !image) return bad(res, 'Empty message.');
  postMessage(req.params.ch, req.user, text, image);
  res.json({ ok: true });
});
app.delete('/api/message/:id', need, (req, res) => {
  for (const ch of Object.keys(db.messages)) {
    const i = db.messages[ch].findIndex(m => m.id === req.params.id);
    if (i < 0) continue;
    const m = db.messages[ch][i];
    if (m.uid !== req.user.id && !has(req.user, 'delete_messages')) return bad(res, 'No permission.', 403);
    if (!channelInfo(req.user, ch)) return bad(res, 'No access.', 403);
    db.messages[ch].splice(i, 1); save();
    io.to('ch:' + ch).emit('msgdel', { id: m.id, ch });
    return res.json({ ok: true });
  }
  bad(res, 'Not found', 404);
});
app.post('/api/upload', need, (req, res) => {
  if (isMuted(req.user)) return bad(res, 'You are muted.', 403);
  if (!rateLimit('up:' + req.user.id, 10, 60000)) return bad(res, 'Too many uploads.', 429);
  const m = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(req.body.data || ''));
  if (!m) return bad(res, 'Unsupported image.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 4 * 1024 * 1024) return bad(res, 'Image too large (max 4 MB).');
  const sig = buf.subarray(0, 12);
  let ext = null;
  if (sig[0] === 0x89 && sig[1] === 0x50 && sig[2] === 0x4e && sig[3] === 0x47) ext = 'png';
  else if (sig[0] === 0xff && sig[1] === 0xd8 && sig[2] === 0xff) ext = 'jpg';
  else if (sig.subarray(0, 4).toString() === 'GIF8') ext = 'gif';
  else if (sig.subarray(0, 4).toString() === 'RIFF' && sig.subarray(8, 12).toString() === 'WEBP') ext = 'webp';
  if (!ext) return bad(res, 'File is not a valid image.');
  const name = rid(12) + '.' + ext;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  res.json({ url: '/uploads/' + name });
});
app.get('/api/users/search', need, (req, res) => {
  const q = clean(req.query.q, 16).toLowerCase();
  const out = db.users.filter(u => !isBanned(u) && u.ignLower.startsWith(q)).slice(0, 8).map(u => ({ ign: u.ign, tags: tagsOf(u) }));
  if (has(req.user, 'announce') && 'everyone'.startsWith(q)) out.unshift({ ign: 'everyone', tags: [] });
  res.json({ users: out });
});

/* ======================== QUEUE / TESTS ======================== */
const online = new Map(); // uid -> Set(socketId)
const onlineCount = () => online.size;

function addQueue(u, modeId, region) {
  db.queue.push({ id: rid(5), uid: u.id, modeId, region, at: Date.now() });
}
function availableTesters(modeId) {
  return db.availability.filter(a => a.modeId === modeId && online.has(a.uid) && getUser(a.uid)).map(a => getUser(a.uid));
}
function myQueueView(u) {
  const entries = db.queue.filter(q => q.uid === u.id).map(q => {
    const pos = db.queue.filter(x => x.modeId === q.modeId && x.at <= q.at).length;
    return { id: q.id, modeId: q.modeId, region: q.region, at: q.at, position: pos, testers: availableTesters(q.modeId).length };
  });
  const active = db.tests.filter(t => t.userId === u.id && t.status === 'active').map(t => ({ id: t.id, modeId: t.modeId, tester: (getUser(t.testerId) || {}).ign }));
  const cooldowns = {}; db.gamemodes.forEach(m => { const e = cooldownEnd(u, m.id); if (e) cooldowns[m.id] = e; });
  const testers = {}; db.gamemodes.forEach(m => { testers[m.id] = availableTesters(m.id).length; });
  return { entries, active, cooldowns, testers };
}
app.get('/api/queue/me', need, (req, res) => res.json(myQueueView(req.user)));
app.post('/api/queue', need, (req, res) => {
  const u = req.user;
  const modeId = clean(req.body.modeId, 40), region = clean(req.body.region, 3).toUpperCase() || u.region;
  const m = getMode(modeId);
  if (!m || !m.enabled) return bad(res, 'Pick a game mode.');
  if (!REGIONS.includes(region)) return bad(res, 'Pick a region.');
  if (isMuted(u) && false) return bad(res, 'Muted');
  const cd = cooldownEnd(u, modeId);
  if (cd) return bad(res, `You are on cooldown for ${m.name} until ${new Date(cd).toUTCString()}.`);
  if (db.queue.some(q => q.uid === u.id && q.modeId === modeId)) return bad(res, 'You are already queued for this mode.');
  if (db.tests.some(t => t.userId === u.id && t.modeId === modeId && t.status === 'active')) return bad(res, 'You already have an active test in this mode.');
  addQueue(u, modeId, region); save(); emitAll('queue');
  res.json({ ok: true, testers: availableTesters(modeId).length });
});
app.delete('/api/queue/:modeId', need, (req, res) => {
  db.queue = db.queue.filter(q => !(q.uid === req.user.id && q.modeId === req.params.modeId)); save(); emitAll('queue');
  res.json({ ok: true });
});

function canTest(u, modeId) { return testModes(u).includes(modeId); }
function staffQueueView(u) {
  const modes = u.isOwner || has(u, 'view_queue') ? db.gamemodes.filter(m => m.enabled).map(m => m.id) : testModes(u);
  const entries = db.queue.filter(q => modes.includes(q.modeId)).sort((a, b) => a.at - b.at).map(q => {
    const p = getUser(q.uid); if (!p) return null;
    const s = summary(p);
    const r = db.ratings[rkey(p.id, q.modeId)];
    return {
      id: q.id, modeId: q.modeId, region: q.region, at: q.at, ign: p.ign, online: online.has(p.id),
      points: s.total, current: s.modes[q.modeId] || null, tests: r ? r.history.length : 0, firstTime: !r, canAccept: canTest(u, q.modeId)
    };
  }).filter(Boolean);
  return entries;
}
app.get('/api/tester/panel', need, needStaff, (req, res) => {
  const u = req.user;
  const modes = testModes(u);
  const monthStart = new Date(); monthStart.setUTCDate(1); monthStart.setUTCHours(0, 0, 0, 0);
  const monthCount = db.tests.filter(t => t.testerId === u.id && t.status === 'done' && t.closedAt >= monthStart.getTime()).length;
  const mine = db.tests.filter(t => t.testerId === u.id && t.status === 'active').map(t => ({ id: t.id, modeId: t.modeId, player: (getUser(t.userId) || {}).ign, at: t.createdAt }));
  res.json({
    modes, availability: db.availability.filter(a => a.uid === u.id).map(a => a.modeId),
    queue: staffQueueView(u), active: mine, monthCount, monthlyTarget: db.settings.monthlyTests, exempt: u.isOwner,
    totalDone: db.tests.filter(t => t.testerId === u.id && t.status === 'done').length,
    recent: db.tests.filter(t => t.testerId === u.id && t.status === 'done').sort((a, b) => b.closedAt - a.closedAt).slice(0, 8).map(t => ({ id: t.id, player: (getUser(t.userId) || {}).ign, modeId: t.modeId, tier: t.result.tier, at: t.closedAt }))
  });
});
app.post('/api/tester/availability', need, needStaff, (req, res) => {
  const modeId = clean(req.body.modeId, 40), on = !!req.body.on;
  if (!canTest(req.user, modeId)) return bad(res, 'You are not a tester for that mode.', 403);
  db.availability = db.availability.filter(a => !(a.uid === req.user.id && a.modeId === modeId));
  if (on) db.availability.push({ uid: req.user.id, modeId });
  save(); emitAll('queue'); res.json({ ok: true });
});
app.post('/api/queue/:id/accept', need, needStaff, (req, res) => {
  const q = db.queue.find(x => x.id === req.params.id);
  if (!q) return bad(res, 'That request is gone (cancelled or already taken).', 404);
  if (!canTest(req.user, q.modeId)) return bad(res, 'You are not a tester for this mode.', 403);
  const p = getUser(q.uid);
  if (!p || p.id === req.user.id) return bad(res, 'You cannot test yourself.');
  const t = { id: rid(5), userId: p.id, testerId: req.user.id, modeId: q.modeId, region: q.region, status: 'active', createdAt: Date.now() };
  db.tests.push(t);
  db.queue = db.queue.filter(x => x.id !== q.id);
  const m = getMode(q.modeId);
  postMessage('test:' + t.id, null, `Test started: ${p.ign} vs tester ${req.user.ign} in ${m.name} (${q.region}). Agree on the server / IP in this chat. Use @name to ping. When finished the tester will submit the tier, score and remarks.`, '', true);
  notify(p.id, 'test', `${req.user.ign} accepted your ${m.name} test!`, '#/test/' + t.id);
  io.to('u:' + p.id).emit('testStarted', { id: t.id });
  audit(req.user, 'accept_test', p.ign, m.name);
  save(); emitAll('queue');
  res.json({ ok: true, id: t.id });
});
function testView(t, u) {
  const p = getUser(t.userId), te = getUser(t.testerId), m = getMode(t.modeId);
  const ps = p ? summary(p) : { modes: {} };
  return {
    id: t.id, status: t.status, mode: m ? modeView(m) : { id: t.modeId, name: t.modeId }, region: t.region, createdAt: t.createdAt, closedAt: t.closedAt || null,
    player: p ? { ...pub(p), current: ps.modes[t.modeId] || null, total: ps.total } : null, tester: te ? pub(te) : null, result: t.result || null,
    canClose: t.status === 'active' && (t.testerId === u.id || u.isOwner),
    maxTierIdx: p ? (u.isOwner ? TIERS.length - 1 : capIdx(p, t.modeId)) : tierIdx(db.settings.defaultCap)
  };
}
app.get('/api/test/:id', need, (req, res) => {
  const t = db.tests.find(x => x.id === req.params.id);
  if (!t || !channelInfo(req.user, 'test:' + t.id)) return bad(res, 'Test not found or you no longer have access.', 404);
  res.json(testView(t, req.user));
});
app.post('/api/test/:id/close', need, (req, res) => {
  const t = db.tests.find(x => x.id === req.params.id);
  if (!t || t.status !== 'active') return bad(res, 'This test is not active.', 404);
  if (t.testerId !== req.user.id && !req.user.isOwner) return bad(res, 'Only the tester can close this test.', 403);
  const tier = clean(req.body.tier, 3), score = clean(req.body.score, 20), remarks = clean(req.body.remarks, 500);
  const ti = tierIdx(tier);
  if (ti < 0) return bad(res, 'Pick a tier.');
  if (!score) return bad(res, 'Enter the score (for example 5-3).');
  if (!remarks) return bad(res, 'Add a short remark about the player.');
  const p = getUser(t.userId);
  if (!p) return bad(res, 'Player no longer exists.');
  if (!req.user.isOwner && ti > capIdx(p, t.modeId)) return bad(res, `The highest tier you can award this player is ${TIERS[capIdx(p, t.modeId)].name}. Higher tiers need a vouch via Support.`);
  const k = rkey(p.id, t.modeId);
  const r = db.ratings[k] || (db.ratings[k] = { tier: null, lastTestAt: 0, firstTestedAt: Date.now(), cap: null, history: [] });
  const now = Date.now();
  r.tier = tier; r.lastTestAt = now; r.firstTestedAt = r.firstTestedAt || now;
  r.history.push({ testId: t.id, tier, at: now, tester: req.user.ign, score, remarks });
  t.status = 'done'; t.closedAt = now; t.result = { tier, score, remarks };
  postMessage('test:' + t.id, null, `Test closed by ${req.user.ign}. Result: ${tier} (${TIERS[ti].pts} pts), score ${score}.`, '', true);
  notify(p.id, 'result', `Your ${getMode(t.modeId).name} result: ${tier}. Cooldown: ${db.settings.cooldownDays} days.`, '#/profile/' + p.ign);
  io.to('u:' + p.id).emit('testClosed', { id: t.id });
  audit(req.user, 'close_test', p.ign, `${getMode(t.modeId).name} -> ${tier} (${score})`);
  save(); emitAll('queue'); emitAll('results'); emitAll('leaderboard');
  res.json({ ok: true });
});
app.post('/api/test/:id/cancel', need, (req, res) => {
  const t = db.tests.find(x => x.id === req.params.id);
  if (!t || t.status !== 'active') return bad(res, 'This test is not active.', 404);
  if (t.testerId !== req.user.id && !req.user.isOwner) return bad(res, 'Only the tester can cancel this test.', 403);
  t.status = 'cancelled'; t.closedAt = Date.now();
  postMessage('test:' + t.id, null, `Test cancelled by ${req.user.ign}. No cooldown was applied.`, '', true);
  notify(t.userId, 'test', 'Your test was cancelled (no cooldown applied).', '#/request');
  io.to('u:' + t.userId).emit('testClosed', { id: t.id });
  save(); emitAll('queue');
  res.json({ ok: true });
});

/* ======================== SUPPORT TICKETS ======================== */
function ticketView(t) {
  const u = getUser(t.uid);
  return { id: t.id, uid: t.uid, ign: u ? u.ign : '?', category: t.category, categoryName: TICKET_CATEGORIES[t.category], subject: t.subject, status: t.status, createdAt: t.createdAt, extra: t.extra || {}, closedBy: t.closedBy || null };
}
app.get('/api/tickets', need, (req, res) => {
  const staff = has(req.user, 'manage_tickets');
  const list = db.tickets.filter(t => staff || t.uid === req.user.id).sort((a, b) => b.createdAt - a.createdAt).map(ticketView);
  res.json({ tickets: list, staff });
});
app.get('/api/ticket/:id', need, (req, res) => {
  const t = db.tickets.find(x => x.id === req.params.id);
  if (!t || !channelInfo(req.user, 'ticket:' + t.id)) return bad(res, 'Ticket not found.', 404);
  res.json({ ticket: ticketView(t), staff: has(req.user, 'manage_tickets') });
});
app.post('/api/tickets', need, (req, res) => {
  const category = clean(req.body.category, 30);
  if (!TICKET_CATEGORIES[category]) return bad(res, 'Pick what you need support with.');
  if (!rateLimit('tk:' + req.user.id, 5, 3600000)) return bad(res, 'You are creating tickets too fast.', 429);
  const body = clean(req.body.body, 2000), subject = clean(req.body.subject, 100) || TICKET_CATEGORIES[category];
  if (!body) return bad(res, 'Please describe your issue.');
  if (db.tickets.filter(t => t.uid === req.user.id && t.status === 'open').length >= 5) return bad(res, 'You already have 5 open tickets.');
  const extra = {};
  if (category === 'staff_application') {
    const m = getMode(clean(req.body.modeId, 40)); if (!m) return bad(res, 'Choose the game mode you want to test.');
    extra.modeId = m.id; extra.modeName = m.name;
  }
  if (category === 'higher_tier') {
    const m = getMode(clean(req.body.modeId, 40)); if (!m) return bad(res, 'Choose the game mode.');
    const v = getUserByIgn(clean(req.body.voucher, 16));
    if (!v) return bad(res, 'The vouching A-tier player must be a registered Minevia player. Check their IGN.');
    if (v.id === req.user.id) return bad(res, 'You cannot vouch for yourself.');
    const e = effective(db.ratings[rkey(v.id, m.id)]);
    extra.modeId = m.id; extra.modeName = m.name; extra.voucher = v.ign;
    extra.voucherTier = e ? e.tier : 'unranked'; extra.voucherOk = !!e && e.idx >= tierIdx('A-');
  }
  if (category === 'hacking' || category === 'harassment') extra.accused = clean(req.body.accused, 16);
  const t = { id: rid(5), uid: req.user.id, category, subject, status: 'open', createdAt: Date.now(), extra };
  db.tickets.push(t);
  postMessage('ticket:' + t.id, req.user, body, '');
  db.users.forEach(s => { if (s.id !== req.user.id && has(s, 'manage_tickets') && online.has(s.id)) notify(s.id, 'ticket', `New ticket from ${req.user.ign}: ${TICKET_CATEGORIES[category]}`, '#/support/' + t.id); });
  save(); emitAll('tickets');
  res.json({ ok: true, id: t.id });
});
app.post('/api/ticket/:id/close', need, (req, res) => {
  const t = db.tickets.find(x => x.id === req.params.id);
  if (!t || !channelInfo(req.user, 'ticket:' + t.id)) return bad(res, 'Ticket not found.', 404);
  if (t.status === 'closed') return res.json({ ok: true });
  t.status = 'closed'; t.closedBy = req.user.ign;
  postMessage('ticket:' + t.id, null, `Ticket closed by ${req.user.ign}.`, '', true);
  if (t.uid !== req.user.id) notify(t.uid, 'ticket', `Your ticket "${t.subject}" was closed.`, '#/support/' + t.id);
  save(); emitAll('tickets'); res.json({ ok: true });
});
app.post('/api/ticket/:id/approve', need, needPerm('manage_tickets'), (req, res) => {
  // staff_application -> grant tester role (owner only); higher_tier -> raise tier cap (owner only)
  if (!req.user.isOwner) return bad(res, 'Only owners can approve this.', 403);
  const t = db.tickets.find(x => x.id === req.params.id);
  if (!t) return bad(res, 'Ticket not found.', 404);
  const u = getUser(t.uid); if (!u) return bad(res, 'User missing.');
  if (t.category === 'staff_application') {
    const role = getRole(modeRoleId(t.extra.modeId)); if (!role) return bad(res, 'Tester role missing.');
    if (!u.roles.includes(role.id)) { u.roles.push(role.id); u.roleGrants[role.id] = Date.now(); }
    postMessage('ticket:' + t.id, null, `${req.user.ign} approved this application. ${u.ign} is now a ${role.name}.`, '', true);
    notify(u.id, 'role', `You are now a ${role.name}! Open the Tester Panel.`, '#/tester');
    audit(req.user, 'approve_application', u.ign, role.name);
  } else if (t.category === 'higher_tier') {
    const cap = clean(req.body.cap, 3); if (tierIdx(cap) < 0) return bad(res, 'Pick the highest tier to unlock.');
    const k = rkey(u.id, t.extra.modeId);
    const r = db.ratings[k] || (db.ratings[k] = { tier: null, lastTestAt: 0, firstTestedAt: 0, cap: null, history: [] });
    r.cap = cap;
    postMessage('ticket:' + t.id, null, `${req.user.ign} approved the vouch. Testers can now award ${u.ign} up to ${cap} in ${t.extra.modeName}. Queue for a retest (cooldown permitting).`, '', true);
    notify(u.id, 'ticket', `Your higher-tier request was approved: you can now reach ${cap} in ${t.extra.modeName}.`, '#/support/' + t.id);
    audit(req.user, 'approve_vouch', u.ign, `${t.extra.modeName} cap ${cap}`);
  } else return bad(res, 'Nothing to approve for this ticket type.');
  t.status = 'closed'; t.closedBy = req.user.ign;
  save(); emitAll('tickets'); res.json({ ok: true });
});

/* ======================== NOTIFICATIONS ======================== */
app.get('/api/notifications', need, (req, res) => {
  res.json({ items: db.notifications.filter(n => n.uid === req.user.id).slice(-40).reverse() });
});
app.post('/api/notifications/read', need, (req, res) => {
  db.notifications.forEach(n => { if (n.uid === req.user.id) n.read = true; }); save(); res.json({ ok: true });
});

/* ======================== ADMIN / MOD PANEL ======================== */
function canTarget(actor, target) {
  if (!target) return 'User not found.';
  if (target.id === actor.id) return 'You cannot do that to yourself.';
  if (target.isOwner) return 'You cannot moderate an owner.';
  if (!actor.isOwner && hasAnyPerm(target)) return 'Only owners can moderate staff.';
  return null;
}
app.get('/api/admin/overview', need, needStaff, (req, res) => {
  const week = Date.now() - 7 * DAY;
  res.json({
    accounts: db.users.length, banned: db.users.filter(isBanned).length, muted: db.users.filter(isMuted).length,
    openTickets: db.tickets.filter(t => t.status === 'open').length, queued: db.queue.length,
    activeTests: db.tests.filter(t => t.status === 'active').length,
    testsWeek: db.tests.filter(t => t.status === 'done' && t.closedAt > week).length,
    testers: db.users.filter(isTester).length, owners: db.users.filter(u => u.isOwner).length, online: onlineCount()
  });
});
app.get('/api/admin/users', need, needStaff, (req, res) => {
  const q = clean(req.query.q, 16).toLowerCase();
  const list = db.users.filter(u => !q || u.ignLower.includes(q)).sort((a, b) => b.createdAt - a.createdAt).slice(0, 60).map(u => ({
    ...pub(u), banned: isBanned(u), muted: isMuted(u), createdAt: u.createdAt, lastSeen: u.lastSeen, online: online.has(u.id),
    roles: u.roles, linked: has(req.user, 'view_alts') ? db.users.filter(o => o.id !== u.id && o.devices.some(d => u.devices.includes(d))).length : undefined
  }));
  res.json({ users: list });
});
app.post('/api/admin/user/:ign/ban', need, needPerm('ban'), (req, res) => {
  const t = getUserByIgn(req.params.ign); const err = canTarget(req.user, t); if (err) return bad(res, err, 403);
  const reason = clean(req.body.reason, 200) || 'No reason given';
  const days = parseFloat(req.body.days) || 0;
  t.banned = { reason, by: req.user.ign, at: Date.now(), until: days > 0 ? Date.now() + days * DAY : null };
  if (req.body.banDevice) t.devices.forEach(d => { if (!db.bannedDevices.some(b => b.dev === d)) db.bannedDevices.push({ dev: d, fp: '', ip: '', ign: t.ign }); });
  killSessions(t.id);
  db.queue = db.queue.filter(q => q.uid !== t.id);
  db.availability = db.availability.filter(a => a.uid !== t.id);
  io.to('u:' + t.id).emit('kicked', {});
  audit(req.user, 'ban', t.ign, `${reason} (${days > 0 ? days + 'd' : 'perm'})${req.body.banDevice ? ' +device' : ''}`);
  save(); emitAll('leaderboard'); emitAll('queue'); res.json({ ok: true });
});
app.post('/api/admin/user/:ign/unban', need, needPerm('ban'), (req, res) => {
  const t = getUserByIgn(req.params.ign); if (!t) return bad(res, 'Not found', 404);
  t.banned = null; db.bannedDevices = db.bannedDevices.filter(b => b.ign !== t.ign);
  audit(req.user, 'unban', t.ign); save(); emitAll('leaderboard'); res.json({ ok: true });
});
app.post('/api/admin/user/:ign/mute', need, needPerm('mute'), (req, res) => {
  const t = getUserByIgn(req.params.ign); const err = canTarget(req.user, t); if (err) return bad(res, err, 403);
  const minutes = parseFloat(req.body.minutes) || 0;
  t.muted = { reason: clean(req.body.reason, 200) || 'No reason given', by: req.user.ign, at: Date.now(), until: minutes > 0 ? Date.now() + minutes * 60000 : null };
  audit(req.user, 'mute', t.ign, t.muted.reason + (minutes > 0 ? ` (${minutes}m)` : ' (perm)'));
  notify(t.id, 'mod', 'You have been muted. Reason: ' + t.muted.reason, ''); save(); res.json({ ok: true });
});
app.post('/api/admin/user/:ign/unmute', need, needPerm('mute'), (req, res) => {
  const t = getUserByIgn(req.params.ign); if (!t) return bad(res, 'Not found', 404);
  t.muted = null; audit(req.user, 'unmute', t.ign); save(); res.json({ ok: true });
});
app.post('/api/admin/user/:ign/tier', need, needPerm('edit_tiers'), (req, res) => {
  const t = getUserByIgn(req.params.ign); if (!t) return bad(res, 'Not found', 404);
  const m = getMode(clean(req.body.modeId, 40)); if (!m) return bad(res, 'Pick a mode.');
  const tier = clean(req.body.tier, 3);
  const k = rkey(t.id, m.id);
  if (tier === 'NONE') { delete db.ratings[k]; }
  else {
    if (tierIdx(tier) < 0) return bad(res, 'Bad tier.');
    if (!req.user.isOwner && tierIdx(tier) > tierIdx(db.settings.defaultCap)) return bad(res, 'Only owners can set tiers above ' + db.settings.defaultCap + '.', 403);
    const r = db.ratings[k] || (db.ratings[k] = { tier: null, lastTestAt: 0, firstTestedAt: Date.now(), cap: null, history: [] });
    r.tier = tier; r.lastTestAt = Date.now(); r.firstTestedAt = r.firstTestedAt || Date.now();
    r.history.push({ testId: null, tier, at: Date.now(), tester: req.user.ign + ' (manual)', score: '-', remarks: clean(req.body.remarks, 200) || 'Set manually by staff' });
  }
  audit(req.user, 'set_tier', t.ign, `${m.name} -> ${tier}`); save(); emitAll('leaderboard'); res.json({ ok: true });
});
app.post('/api/admin/user/:ign/reset-cooldown', need, needPerm('edit_tiers'), (req, res) => {
  const t = getUserByIgn(req.params.ign); if (!t) return bad(res, 'Not found', 404);
  const modeId = clean(req.body.modeId, 40);
  db.gamemodes.forEach(m => {
    if (modeId && modeId !== m.id) return;
    const r = db.ratings[rkey(t.id, m.id)];
    if (r && r.lastTestAt) r.lastTestAt = Math.min(r.lastTestAt, Date.now() - db.settings.cooldownDays * DAY - 1000);
  });
  // note: this also advances decay by design; owners usually only reset cooldown when it is a staff mistake
  audit(req.user, 'reset_cooldown', t.ign, modeId || 'all'); save(); res.json({ ok: true });
});
app.post('/api/admin/user/:ign/reset-devices', need, needPerm('view_alts'), (req, res) => {
  const t = getUserByIgn(req.params.ign); if (!t) return bad(res, 'Not found', 404);
  t.devices = []; t.fps = []; t.ips = [];
  audit(req.user, 'reset_devices', t.ign); save(); res.json({ ok: true });
});
app.post('/api/admin/user/:ign/roles', need, needOwner, (req, res) => {
  const t = getUserByIgn(req.params.ign); if (!t) return bad(res, 'Not found', 404);
  const role = getRole(clean(req.body.roleId, 60)); if (!role) return bad(res, 'Role not found.');
  if (req.body.on) { if (!t.roles.includes(role.id)) { t.roles.push(role.id); t.roleGrants[role.id] = Date.now(); notify(t.id, 'role', `You were given the ${role.name} role.`, role.testMode ? '#/tester' : ''); } }
  else { t.roles = t.roles.filter(r => r !== role.id); delete t.roleGrants[role.id]; if (role.testMode) db.availability = db.availability.filter(a => !(a.uid === t.id && a.modeId === role.testMode)); }
  audit(req.user, req.body.on ? 'role_add' : 'role_remove', t.ign, role.name); save(); emitAll('queue'); res.json({ ok: true });
});
app.post('/api/admin/user/:ign/owner', need, needOwner, (req, res) => {
  const t = getUserByIgn(req.params.ign); if (!t) return bad(res, 'Not found', 404);
  if (!checkPassword(req.user, String(req.body.password || ''))) return bad(res, 'Your password is incorrect.', 403);
  const on = !!req.body.on;
  if (!on) {
    if (db.users.filter(u => u.isOwner).length <= 1) return bad(res, 'There must always be at least one owner.');
    if (t.id === req.user.id) return bad(res, 'Ask another owner to remove your owner status.');
  }
  t.isOwner = on; if (on) { t.banned = null; t.muted = null; }
  killSessions(t.id);       // force re-login so permissions refresh
  audit(req.user, on ? 'make_owner' : 'remove_owner', t.ign); save();
  io.to('u:' + t.id).emit('kicked', {});
  res.json({ ok: true });
});

/* ---- roles (owner only) ---- */
app.get('/api/admin/roles', need, needStaff, (req, res) => {
  res.json({ roles: db.roles.map(r => ({ ...r, members: db.users.filter(u => u.roles.includes(r.id)).length })) });
});
function roleFromBody(b) {
  const name = clean(b.name, 32), tag = clean(b.tag, 10).toUpperCase().replace(/[^A-Z0-9+\- ]/g, '');
  const color = /^#[0-9a-fA-F]{6}$/.test(b.color) ? b.color : '#9ca3af';
  if (!name) return { error: 'Role name is required.' };
  if (!tag) return { error: 'Role tag is required (e.g. MOD).' };
  const perms = (Array.isArray(b.perms) ? b.perms : []).filter(p => PERMS[p]);   // whitelist: no owner permission can ever be granted
  const testMode = b.testMode && getMode(b.testMode) ? b.testMode : null;
  return { name, tag, color, perms: [...new Set(perms)], testMode };
}
app.post('/api/admin/roles', need, needOwner, (req, res) => {
  const r = roleFromBody(req.body); if (r.error) return bad(res, r.error);
  const role = { id: 'r_' + rid(4), ...r, system: false };
  db.roles.push(role); audit(req.user, 'role_create', role.name); save(); res.json({ ok: true, role });
});
app.put('/api/admin/roles/:id', need, needOwner, (req, res) => {
  const role = getRole(req.params.id); if (!role) return bad(res, 'Role not found', 404);
  const r = roleFromBody(req.body); if (r.error) return bad(res, r.error);
  if (role.system) { r.testMode = role.testMode; }
  Object.assign(role, r); audit(req.user, 'role_edit', role.name); save(); emitAll('leaderboard'); res.json({ ok: true });
});
app.delete('/api/admin/roles/:id', need, needOwner, (req, res) => {
  const role = getRole(req.params.id); if (!role) return bad(res, 'Role not found', 404);
  if (role.system) return bad(res, 'Built-in tester roles cannot be deleted (disable the gamemode instead).');
  db.roles = db.roles.filter(r => r.id !== role.id); db.users.forEach(u => { u.roles = u.roles.filter(x => x !== role.id); });
  audit(req.user, 'role_delete', role.name); save(); res.json({ ok: true });
});

/* ---- gamemodes + settings (owner only) ---- */
app.post('/api/admin/gamemodes', need, needOwner, (req, res) => {
  const name = clean(req.body.name, 32); if (!name) return bad(res, 'Name required.');
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 20) || rid(3);
  if (getMode(id)) return bad(res, 'A mode with that name already exists.');
  const m = { id, name, color: /^#[0-9a-fA-F]{6}$/.test(req.body.color) ? req.body.color : '#ef2b3b', enabled: true, icon: '' };
  db.gamemodes.push(m); ensureModeRole(m); audit(req.user, 'mode_create', name); save(); emitAll('meta'); res.json({ ok: true });
});
app.put('/api/admin/gamemodes/:id', need, needOwner, (req, res) => {
  const m = getMode(req.params.id); if (!m) return bad(res, 'Not found', 404);
  if (req.body.name) m.name = clean(req.body.name, 32);
  if (/^#[0-9a-fA-F]{6}$/.test(req.body.color || '')) m.color = req.body.color;
  if (typeof req.body.enabled === 'boolean') m.enabled = req.body.enabled;
  if (typeof req.body.icon === 'string') m.icon = /^\/uploads\/[a-f0-9]{24}\.(png|jpg|gif|webp)$/.test(req.body.icon) ? req.body.icon : '';
  const role = getRole(modeRoleId(m.id)); if (role) { role.name = m.name + ' Tester'; role.color = m.color; }
  if (!m.enabled) { db.queue = db.queue.filter(q => q.modeId !== m.id); db.availability = db.availability.filter(a => a.modeId !== m.id); }
  audit(req.user, 'mode_edit', m.name); save(); emitAll('meta'); emitAll('queue'); res.json({ ok: true });
});
app.get('/api/admin/settings', need, needOwner, (req, res) => res.json({ settings: db.settings }));
app.put('/api/admin/settings', need, needOwner, (req, res) => {
  const b = req.body, s = db.settings;
  const n = (v, lo, hi, d) => { v = parseInt(v); return isNaN(v) ? d : Math.max(lo, Math.min(hi, v)); };
  s.cooldownDays = n(b.cooldownDays, 0, 365, s.cooldownDays);
  s.decayDays = n(b.decayDays, 1, 365, s.decayDays);
  s.monthlyTests = n(b.monthlyTests, 0, 500, s.monthlyTests);
  s.maxAccountsPerIp = n(b.maxAccountsPerIp, 1, 50, s.maxAccountsPerIp);
  if (tierIdx(b.defaultCap) >= 0) s.defaultCap = b.defaultCap;
  s.verifyIgn = !!b.verifyIgn; s.registrationOpen = !!b.registrationOpen;
  audit(req.user, 'settings', '', JSON.stringify(b)); save(); emitAll('meta'); res.json({ ok: true });
});
app.get('/api/admin/audit', need, needOwner, (req, res) => res.json({ items: db.audit.slice(-200).reverse() }));
app.get('/api/admin/alts', need, needPerm('view_alts'), (req, res) => {
  const groups = [];
  const seen = new Set();
  db.users.filter(u => !u.isOwner).forEach(u => {
    if (seen.has(u.id)) return;
    const linked = db.users.filter(o => !o.isOwner && o.id !== u.id && o.devices.some(d => u.devices.includes(d)));
    const ipShared = db.users.filter(o => !o.isOwner && o.id !== u.id && !linked.includes(o) && o.ips.some(i => u.ips.includes(i)));
    if (linked.length || ipShared.length >= 1) {
      const g = [u, ...linked]; g.forEach(x => seen.add(x.id));
      groups.push({ accounts: g.map(x => x.ign), sharedDevice: linked.length > 0, sharedIpOnly: linked.length === 0 ? [u, ...ipShared].map(x => x.ign) : ipShared.map(x => x.ign) });
    }
  });
  res.json({ groups: groups.slice(0, 100) });
});

/* ======================== SOCKETS ======================== */
io.use((socket, next) => {
  const c = cookie.parse(socket.handshake.headers.cookie || '');
  const s = c.mvsid && db.sessions[sha(c.mvsid)];
  if (s && s.exp > Date.now()) { const u = getUser(s.uid); if (u && !isBanned(u)) socket.user = u; }
  next();
});
io.on('connection', socket => {
  const u = socket.user;
  if (u) {
    socket.join('u:' + u.id);
    if (!online.has(u.id)) online.set(u.id, new Set());
    online.get(u.id).add(socket.id);
    emitAll('presence');
  }
  socket.on('join', ch => {
    if (!u || typeof ch !== 'string') return;
    const ci = channelInfo(u, ch);
    if (ci) socket.join('ch:' + ch);
  });
  socket.on('leave', ch => { if (typeof ch === 'string') socket.leave('ch:' + ch); });
  socket.on('disconnect', () => {
    if (!u) return;
    const set = online.get(u.id);
    if (set) { set.delete(socket.id); if (!set.size) { online.delete(u.id); emitAll('presence'); emitAll('queue'); } }
  });
});

/* ======================== TESTER MONTHLY CHECK ======================== */
function testerCheck() {
  const now = new Date();
  const cur = now.getUTCFullYear() + '-' + (now.getUTCMonth() + 1);
  if (db.settings.lastTesterCheck === cur) return;
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1);
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  if (db.settings.lastTesterCheck) {
    db.users.forEach(u => {
      if (u.isOwner) return;                       // owners who test are exempt
      const testerRoles = userRoles(u).filter(r => r.testMode);
      if (!testerRoles.length) return;
      // do not punish anyone who became tester during the checked month
      if (testerRoles.every(r => (u.roleGrants[r.id] || 0) >= start)) return;
      const done = db.tests.filter(t => t.testerId === u.id && t.status === 'done' && t.closedAt >= start && t.closedAt < end).length;
      if (done < db.settings.monthlyTests) {
        u.roles = u.roles.filter(r => !testerRoles.some(t => t.id === r));
        testerRoles.forEach(r => delete u.roleGrants[r.id]);
        db.availability = db.availability.filter(a => a.uid !== u.id);
        notify(u.id, 'role', `You lost your tester role: only ${done}/${db.settings.monthlyTests} tests last month.`, '');
        audit(null, 'tester_auto_removed', u.ign, `${done}/${db.settings.monthlyTests}`);
      }
    });
  }
  db.settings.lastTesterCheck = cur; saveNow();
}
setInterval(testerCheck, 30 * 60000).unref();

seed();
testerCheck();
// unused / stale cleanup
setInterval(() => {
  const now = Date.now();
  for (const k of Object.keys(db.sessions)) if (db.sessions[k].exp < now) delete db.sessions[k];
  db.queue = db.queue.filter(q => getUser(q.uid));
  save();
}, 3600000).unref();

app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found' });
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});
process.on('SIGTERM', () => { saveNow(); process.exit(0); });
process.on('SIGINT', () => { saveNow(); process.exit(0); });
server.listen(PORT, () => console.log(`Minevia running on port ${PORT}`));
