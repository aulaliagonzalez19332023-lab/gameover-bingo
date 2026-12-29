'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = parseInt(process.env.PORT || '3000', 10);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');
const DB_BACKUP_PATH = `${DB_PATH}.bak`;
const PUBLIC_DIR = path.join(__dirname, 'public');

const DEFAULT_ADMIN_PIN = String(process.env.ADMIN_PIN || '2412').trim();
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const ADMIN_SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours
const MAX_BODY_BYTES = 128 * 1024;
const MAX_TOTAL_CARDS = 999;
const ADMIN_MAX_FAILS = 5;
const ADMIN_LOCK_MS = 60 * 1000;
const PLAYER_MAX_FAILS = 10;
const PLAYER_LOCK_MS = 60 * 1000;

const LETTERS = ['B', 'I', 'N', 'G', 'O'];
const PATTERN_LABELS = {
  blackout: 'Cartón Lleno',
  line: '1 Línea (H / V / D)',
  corners: 'Las 4 Esquinas',
  letterL: 'Letra L',
  letterX: 'Letra X',
  heart: 'Corazón ❤️',
  custom: 'Personalizado'
};

const PATTERN_MASKS = {
  blackout: Array.from({ length: 25 }, (_, i) => i),
  corners: [0, 4, 20, 24],
  letterL: [0, 5, 10, 15, 20, 21, 22, 23, 24],
  letterX: [0, 6, 12, 18, 24, 4, 8, 16, 20],
  heart: [1, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 18, 22]
};

const AVATARS = ['😀', '😎', '🤠', '🐱', '🐶', '🦊', '⭐', '🌟', '🎈', '🎵', '👑', '🎉'];
const PAYMENT_METHODS = ['Pago Móvil', 'Transferencia', 'Zelle', 'Efectivo', 'Binance', 'Otro'];
const AUTO_WIN_MODES = ['pause', 'announce', 'off'];
const PRIZE_MODES = ['fixed', 'percent', 'custom'];
const AUTO_WIN_MODE_LABELS = {
  pause: 'Pausar y avisar al Admin',
  announce: 'Anuncio automático con confeti',
  off: 'Solo manual (desactivada)'
};

/* ============================================================
   CRYPTO & HELPERS
   ============================================================ */
function hashSecret(secret, salt) {
  return crypto.scryptSync(String(secret), String(salt), 64).toString('hex');
}

function verifySecret(secret, salt, expectedHex) {
  try {
    const derived = crypto.scryptSync(String(secret), String(salt), 64);
    const expected = Buffer.from(String(expectedHex || ''), 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function sanitizeRoom(code) {
  const cleaned = String(code || '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 12);
  return cleaned || 'BINGO';
}

function sanitizePhone(phone) {
  const digits = String(phone || '').replace(/[^\d+]/g, '');
  return digits.slice(0, 18);
}

function sanitizeText(val, maxLen = 60) {
  return String(val || '').trim().replace(/\s+/g, ' ').slice(0, maxLen);
}

function maskName(name) {
  const clean = sanitizeText(name, 30);
  if (!clean) return 'Jugador';
  const parts = clean.split(' ');
  if (parts.length === 1) return clean.length <= 2 ? clean : `${clean.slice(0, 2)}***`;
  return `${parts[0]} ${parts[1][0].toUpperCase()}.`;
}

function getLetterForNumber(n) {
  if (n <= 15) return 'B';
  if (n <= 30) return 'I';
  if (n <= 45) return 'N';
  if (n <= 60) return 'G';
  return 'O';
}

/* ============================================================
   DETERMINISTIC BINGO CARD GENERATOR (COMPATIBLE WITH ORIGINAL)
   ============================================================ */
function xmur3(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return function () {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  };
}

function mulberry32(a) {
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cardSignatureCache = new Map(); // roomCode -> { cards, signatures, maxBuilt }

function getCardSignature(cells) {
  return (Array.isArray(cells) ? cells : [])
    .map((v) => (v === null || v === undefined ? 'FREE' : v))
    .join(',');
}

function buildBaseCardCells(safeRoom, safeNum, attempt = 0) {
  const seedKey =
    attempt === 0
      ? `${safeRoom}::CARTON::${safeNum}`
      : `${safeRoom}::CARTON::${safeNum}::UNIQUE::${attempt}`;
  const seedFn = xmur3(seedKey);
  const rand = mulberry32(seedFn());

  const cols = [];
  for (let c = 0; c < 5; c++) {
    const start = c * 15 + 1;
    const pool = Array.from({ length: 15 }, (_, i) => start + i);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    cols.push(pool.slice(0, 5));
  }

  const cells = new Array(25);
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      const idx = r * 5 + c;
      cells[idx] = idx === 12 ? null : cols[c][r];
    }
  }
  return cells;
}

function generateCard(roomCode, cardNumber) {
  const safeRoom = sanitizeRoom(roomCode);
  const safeNum = Math.max(1, Math.min(MAX_TOTAL_CARDS, parseInt(cardNumber, 10) || 1));
  let cache = cardSignatureCache.get(safeRoom);
  if (!cache) {
    cache = { cards: new Map(), signatures: new Map(), maxBuilt: 0 };
    cardSignatureCache.set(safeRoom, cache);
  }

  // Build cards in ascending order so the result never depends on call order.
  // Base cards stay identical to the original generator; a collision is re-seeded.
  if (!cache.cards.has(safeNum)) {
    for (let n = cache.maxBuilt + 1; n <= safeNum; n++) {
      let cells = null;
      let signature = '';
      for (let attempt = 0; attempt < 1000; attempt++) {
        const candidate = buildBaseCardCells(safeRoom, n, attempt);
        const sig = getCardSignature(candidate);
        if (!cache.signatures.has(sig)) {
          cells = candidate;
          signature = sig;
          break;
        }
      }
      if (!cells) {
        throw new Error(`No se pudo generar una tabla única para la partida ${safeRoom} (#${n}).`);
      }
      cache.cards.set(n, cells);
      cache.signatures.set(signature, n);
    }
    cache.maxBuilt = Math.max(cache.maxBuilt, safeNum);
  }

  return { roomCode: safeRoom, cardNumber: safeNum, cells: cache.cards.get(safeNum) };
}

function getCardVerifyCode(roomCode, cardNumber) {
  return crypto
    .createHmac('sha256', db.security.cardSecret)
    .update(`${sanitizeRoom(roomCode)}::${cardNumber}`)
    .digest('hex')
    .slice(0, 6)
    .toUpperCase();
}

function getActiveLineOptions() {
  const lines = [];
  for (let r = 0; r < 5; r++) lines.push([0, 1, 2, 3, 4].map((c) => r * 5 + c));
  for (let c = 0; c < 5; c++) lines.push([0, 1, 2, 3, 4].map((r) => r * 5 + c));
  lines.push([0, 6, 12, 18, 24]);
  lines.push([4, 8, 12, 16, 20]);
  return lines;
}

function evaluatePattern(isHitFn, patternKey, customMask) {
  if (patternKey === 'line') {
    const lines = getActiveLineOptions();
    let bestRemaining = 5;
    let bestLine = lines[0];
    let winningLine = null;
    for (const ln of lines) {
      const rem = ln.filter((idx) => !isHitFn(idx)).length;
      if (rem < bestRemaining) {
        bestRemaining = rem;
        bestLine = ln;
      }
      if (rem === 0) winningLine = ln;
    }
    return {
      won: !!winningLine,
      remaining: winningLine ? 0 : bestRemaining,
      highlight: winningLine || bestLine,
      missingIndices: winningLine ? [] : bestLine.filter((idx) => !isHitFn(idx))
    };
  }

  const mask =
    patternKey === 'custom'
      ? customMask && customMask.length
        ? customMask
        : [12]
      : PATTERN_MASKS[patternKey] || PATTERN_MASKS.blackout;

  const missing = mask.filter((idx) => idx !== 12 && !isHitFn(idx));
  return {
    won: missing.length === 0,
    remaining: missing.length,
    highlight: mask,
    missingIndices: missing
  };
}

/* ============================================================
   DATABASE INIT & ATOMIC PERSISTENCE
   ============================================================ */
function createDefaultDb() {
  const adminSalt = crypto.randomBytes(16).toString('hex');
  return {
    version: 2,
    security: {
      adminSalt,
      adminPinHash: hashSecret(DEFAULT_ADMIN_PIN, adminSalt),
      isDefaultPin: DEFAULT_ADMIN_PIN === '2412',
      cardSecret: crypto.randomBytes(32).toString('hex')
    },
    settings: {
      appTitle: 'GAME-OVER BINGO',
      roomCode: 'BINGO',
      totalCards: 100,
      cardPrice: 1,
      currency: '$',
      maxCardsPerPlayer: 10,
      autoReleaseMinutes: 30,
      salesOpen: true,
      strictDaub: true,
      autoSpeed: 6,
      rhymesOn: true,
      autoWinMode: 'pause', // 'pause' | 'announce' | 'off'
      prizeMode: 'fixed', // 'fixed' | 'percent' | 'custom'
      prizeFixed: 0,
      prizePercent: 10,
      prizeCustom: '',
      drawTime: '', // Fecha/hora local del próximo sorteo en formato datetime-local (vacío = oculto)
      adminWhatsApp: '',
      paymentInfo: 'Pago Móvil / Transferencia / Zelle · Envía tu referencia exacta para aprobar tus tablas.'
    },
    round: {
      number: 1,
      status: 'waiting', // waiting | playing | paused | finished
      drawn: [],
      pattern: 'blackout',
      customMask: [0, 4, 6, 8, 12, 16, 18, 20, 24],
      locked: false,
      lockReason: null, // 'winner_pending' | 'winner_announced' | 'all_drawn' | null
      autoWinners: [],
      ignoredCards: [],
      startedAt: null,
      updatedAt: Date.now()
    },
    users: {},    // userId -> { id, name, phone, avatar, pinSalt, pinHash, tokenStyle, createdAt, lastSeenAt }
    sessions: {}, // token -> { token, role, userId?, createdAt, expiresAt }
    cards: {},    // cardNumber (string) -> { number, status: 'available'|'pending'|'sold'|'blocked', ownerUserId?, ownerName?, ownerPhone?, orderId?, updatedAt, soldAt?, reservedUntil? }
    orders: [],   // { id, userId, buyerName, buyerPhone, cardNumbers[], unitPrice, totalAmount, currency, paymentMethod, paymentRef, note, status: 'pending'|'approved'|'rejected'|'cancelled', rejectReason?, createdAt, resolvedAt? }
    marks: {},    // `${roomCode}::${roundNumber}::${cardNumber}` -> number[]
    claims: [],   // { id, roundNumber, roomCode, cardNumber, userId, playerName, avatar, pattern, status: 'pending'|'confirmed'|'rejected', drawnCount, createdAt, resolvedAt?, rejectReason? }
    winners: [],  // { id, roundNumber, roomCode, cardNumber, userId?, name, avatar, pattern, prize, drawnCount, source: 'online'|'manual', createdAt }
    activity: []  // latest 60 events
  };
}

function readDbFile(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (err) {
    console.error(`Error leyendo ${filePath}:`, err.message);
    return null;
  }
}

function loadDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let raw = readDbFile(DB_PATH);
  if (!raw) {
    const backup = readDbFile(DB_BACKUP_PATH);
    if (backup) {
      console.warn('db.json no se pudo leer; restaurando desde db.json.bak');
      raw = backup;
      try { persistDb(backup); } catch (err) { console.error('No se pudo restaurar el respaldo:', err.message); }
    }
  }
  if (!raw) {
    const fresh = createDefaultDb();
    persistDb(fresh);
    return fresh;
  }
  try {
    const base = createDefaultDb();
    const mergedSettings = { ...base.settings, ...(raw.settings || {}) };
    if (!AUTO_WIN_MODES.includes(mergedSettings.autoWinMode)) mergedSettings.autoWinMode = 'pause';
    if (!PRIZE_MODES.includes(mergedSettings.prizeMode)) mergedSettings.prizeMode = 'fixed';
    mergedSettings.prizeFixed = Math.max(0, Number(mergedSettings.prizeFixed) || 0);
    mergedSettings.prizePercent = Math.max(0, Math.min(100, Number(mergedSettings.prizePercent) || 0));
    mergedSettings.prizeCustom = String(mergedSettings.prizeCustom || '');
    mergedSettings.drawTime = normalizeDrawTime(mergedSettings.drawTime) || '';
    const mergedRound = { ...base.round, ...(raw.round || {}) };
    mergedRound.locked = !!mergedRound.locked;
    mergedRound.lockReason = mergedRound.locked ? (mergedRound.lockReason || 'winner_pending') : null;
    mergedRound.autoWinners = Array.isArray(mergedRound.autoWinners) ? mergedRound.autoWinners : [];
    mergedRound.ignoredCards = Array.isArray(mergedRound.ignoredCards) ? mergedRound.ignoredCards : [];
    return {
      ...base,
      ...raw,
      security: { ...base.security, ...(raw.security || {}) },
      settings: mergedSettings,
      round: mergedRound,
      users: raw.users || {},
      sessions: raw.sessions || {},
      cards: raw.cards || {},
      orders: Array.isArray(raw.orders) ? raw.orders : [],
      marks: raw.marks || {},
      claims: Array.isArray(raw.claims) ? raw.claims : [],
      winners: Array.isArray(raw.winners) ? raw.winners : [],
      activity: Array.isArray(raw.activity) ? raw.activity : []
    };
  } catch (err) {
    console.error('Error leyendo db.json, iniciando respaldo nuevo:', err);
    const fresh = createDefaultDb();
    persistDb(fresh);
    return fresh;
  }
}

let db = loadDb();

// If host provides a custom ADMIN_PIN env var and DB is still using the factory default, apply it.
if (process.env.ADMIN_PIN && DEFAULT_ADMIN_PIN !== '2412' && db.security.isDefaultPin) {
  const newSalt = crypto.randomBytes(16).toString('hex');
  db.security.adminSalt = newSalt;
  db.security.adminPinHash = hashSecret(DEFAULT_ADMIN_PIN, newSalt);
  db.security.isDefaultPin = false;
  persistDb(db);
}

const loginAttempts = new Map(); // key -> { count, lockedUntil }
function getClientIp(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xff || req.socket?.remoteAddress || 'unknown';
}
function checkRateLimit(key, maxFails, lockMs) {
  const rec = loginAttempts.get(key);
  if (!rec) return { blocked: false };
  const now = Date.now();
  if (rec.lockedUntil && rec.lockedUntil > now) {
    return { blocked: true, retryAfterSec: Math.ceil((rec.lockedUntil - now) / 1000) };
  }
  if (rec.lockedUntil && rec.lockedUntil <= now) {
    loginAttempts.delete(key);
  }
  return { blocked: false };
}
function recordLoginFail(key, maxFails, lockMs) {
  const now = Date.now();
  const rec = loginAttempts.get(key) || { count: 0, lockedUntil: 0 };
  rec.count += 1;
  if (rec.count >= maxFails) {
    rec.lockedUntil = now + lockMs;
    rec.count = 0;
  }
  loginAttempts.set(key, rec);
}
function clearLoginFails(key) {
  loginAttempts.delete(key);
}

function writeFileAtomicDurable(filePath, payload) {
  const tmp = `${filePath}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, payload, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, filePath);
}

function persistDb(target = db) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const payload = JSON.stringify(target, null, 2);
  // Escritura atómica y sincronizada a disco: si el proceso se corta a mitad,
  // queda la versión anterior completa.
  writeFileAtomicDurable(DB_PATH, payload);
  // Copia de respaldo: si db.json se daña, se restaura al iniciar.
  try {
    writeFileAtomicDurable(DB_BACKUP_PATH, payload);
  } catch (err) {
    console.error('No se pudo escribir el respaldo de la base de datos:', err.message);
  }
}

function saveDb() {
  persistDb(db);
}

function logActivity(type, message, meta = {}) {
  db.activity.unshift({
    id: uid('act'),
    type,
    message,
    meta,
    at: Date.now()
  });
  if (db.activity.length > 60) db.activity.length = 60;
}

function getCardRecord(cardNum) {
  const key = String(cardNum);
  const existing = db.cards[key];
  if (existing) return existing;
  return {
    number: cardNum,
    status: 'available',
    ownerUserId: null,
    ownerName: null,
    ownerPhone: null,
    orderId: null,
    reservedUntil: null,
    soldAt: null,
    updatedAt: 0
  };
}

function ensureCardRecord(cardNum) {
  const key = String(cardNum);
  if (!db.cards[key]) {
    db.cards[key] = getCardRecord(cardNum);
  }
  return db.cards[key];
}

function markKey(cardNum) {
  return `${db.settings.roomCode}::${db.round.number}::${cardNum}`;
}

function getMarks(cardNum) {
  const arr = db.marks[markKey(cardNum)];
  const set = new Set(Array.isArray(arr) ? arr.filter((i) => Number.isInteger(i) && i >= 0 && i < 25) : []);
  set.add(12);
  return set;
}

function getUserCardCounts(userId) {
  let sold = 0;
  let pending = 0;
  for (let n = 1; n <= db.settings.totalCards; n++) {
    const rec = db.cards[String(n)];
    if (!rec || rec.ownerUserId !== userId) continue;
    if (rec.status === 'sold') sold++;
    else if (rec.status === 'pending') pending++;
  }
  return { sold, pending };
}

function releaseExpiredReservations() {
  const now = Date.now();
  let changed = false;
  for (const order of db.orders) {
    if (order.status !== 'pending') continue;
    if (!order.expiresAt || order.expiresAt > now) continue;
    order.status = 'rejected';
    order.rejectReason = 'Reserva expirada por falta de confirmación de pago';
    order.resolvedAt = now;
    for (const num of order.cardNumbers) {
      const rec = db.cards[String(num)];
      if (rec && rec.status === 'pending' && rec.orderId === order.id) {
        db.cards[String(num)] = {
          number: num,
          status: 'available',
          ownerUserId: null,
          ownerName: null,
          ownerPhone: null,
          orderId: null,
          reservedUntil: null,
          soldAt: null,
          updatedAt: now
        };
      }
    }
    logActivity('order_expired', `Reserva expirada de ${order.buyerName} (${order.cardNumbers.map((n) => `#${n}`).join(', ')})`);
    changed = true;
  }
  if (changed) {
    saveDb();
    broadcastAll('state_updated', { reason: 'reservation_expired' });
  }
}

/* ============================================================
   REAL-TIME SSE & ONLINE PRESENCE
   ============================================================ */
// clientId -> { clientId, res, role, userId, guestName, tab, connectedAt, lastPingAt }
const clients = new Map();
let autoDrawInterval = null;

function getSessionFromToken(token) {
  if (!token) return null;
  const sess = db.sessions[token];
  if (!sess) return null;
  if (sess.expiresAt < Date.now()) {
    delete db.sessions[token];
    saveDb();
    return null;
  }
  if (sess.role === 'player' && !db.users[sess.userId]) {
    delete db.sessions[token];
    saveDb();
    return null;
  }
  return sess;
}

function buildOnlineSummary() {
  const list = [];
  const uniquePlayers = new Set();
  const uniqueWithCards = new Set();
  let admins = 0;
  let guests = 0;

  for (const c of clients.values()) {
    if (c.role === 'admin') {
      admins++;
      list.push({
        clientId: c.clientId,
        role: 'admin',
        userId: null,
        name: 'Administrador',
        phone: '',
        avatar: '👑',
        tab: c.tab || 'caller',
        soldCards: 0,
        pendingCards: 0,
        connectedAt: c.connectedAt,
        lastPingAt: c.lastPingAt
      });
    } else if (c.role === 'player' && c.userId && db.users[c.userId]) {
      const u = db.users[c.userId];
      const counts = getUserCardCounts(u.id);
      uniquePlayers.add(u.id);
      if (counts.sold > 0) uniqueWithCards.add(u.id);
      list.push({
        clientId: c.clientId,
        role: 'player',
        userId: u.id,
        name: u.name,
        phone: u.phone,
        avatar: u.avatar,
        tab: c.tab || 'cards',
        soldCards: counts.sold,
        pendingCards: counts.pending,
        connectedAt: c.connectedAt,
        lastPingAt: c.lastPingAt
      });
    } else {
      guests++;
      list.push({
        clientId: c.clientId,
        role: 'guest',
        userId: null,
        name: 'Visitante',
        phone: '',
        avatar: '👀',
        tab: c.tab || 'shop',
        soldCards: 0,
        pendingCards: 0,
        connectedAt: c.connectedAt,
        lastPingAt: c.lastPingAt
      });
    }
  }

  return {
    totalConnections: clients.size,
    onlinePlayers: uniquePlayers.size,
    playersWithCards: uniqueWithCards.size,
    admins,
    guests,
    connections: list
  };
}

function getSalesSummary() {
  let available = 0;
  let pending = 0;
  let sold = 0;
  let blocked = 0;
  const total = db.settings.totalCards;
  for (let n = 1; n <= total; n++) {
    const rec = db.cards[String(n)];
    const st = rec ? rec.status : 'available';
    if (st === 'sold') sold++;
    else if (st === 'pending') pending++;
    else if (st === 'blocked') blocked++;
    else available++;
  }
  const revenue = db.orders
    .filter((o) => o.status === 'approved')
    .reduce((acc, o) => acc + Number(o.totalAmount || 0), 0);
  const manualSoldRevenue = Object.values(db.cards)
    .filter((c) => c.number >= 1 && c.number <= total && c.status === 'sold' && !c.orderId)
    .length * Number(db.settings.cardPrice || 0);

  return {
    total,
    available,
    pending,
    sold,
    blocked,
    pendingOrders: db.orders.filter((o) => o.status === 'pending').length,
    pendingClaims: db.claims.filter((c) => c.status === 'pending').length,
    revenue: Number((revenue + manualSoldRevenue).toFixed(2))
  };
}

function buildPublicCards() {
  const out = [];
  for (let n = 1; n <= db.settings.totalCards; n++) {
    const rec = getCardRecord(n);
    out.push({
      number: n,
      status: rec.status,
      ownerLabel: rec.status === 'available' || rec.status === 'blocked' ? null : maskName(rec.ownerName),
      reservedUntil: rec.status === 'pending' ? rec.reservedUntil : null,
      // 5x5 numbers are public for available cards so clients can see them before buying.
      cells: rec.status === 'available' ? generateCard(db.settings.roomCode, n).cells : null
    });
  }
  return out;
}

function normalizeDrawTime(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!m) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  return raw;
}

function formatPrizeMoney(amount, currency) {
  return `${currency || '$'}${Number(amount || 0).toFixed(2)}`;
}

function buildRoundPrize(sales) {
  const mode = PRIZE_MODES.includes(db.settings.prizeMode) ? db.settings.prizeMode : 'fixed';
  const currency = db.settings.currency || '$';
  if (mode === 'percent') {
    const percent = Math.max(0, Math.min(100, Number(db.settings.prizePercent) || 0));
    const base = Math.max(0, Number(sales?.revenue) || 0);
    const amount = Number(((base * percent) / 100).toFixed(2));
    return {
      mode,
      amount,
      percent,
      base: Number(base.toFixed(2)),
      currency,
      text: formatPrizeMoney(amount, currency),
      detail: `${percent}% de las tablas vendidas/aprobadas (${formatPrizeMoney(base, currency)})`
    };
  }
  if (mode === 'custom') {
    const custom = String(db.settings.prizeCustom || '').trim();
    return {
      mode,
      amount: null,
      percent: null,
      currency,
      text: custom || 'Por definir',
      detail: 'Premio especial de la ronda'
    };
  }
  const amount = Math.max(0, Number(db.settings.prizeFixed) || 0);
  return {
    mode: 'fixed',
    amount: Number(amount.toFixed(2)),
    percent: null,
    currency,
    text: amount > 0 ? formatPrizeMoney(amount, currency) : 'Por definir',
    detail: 'Monto fijo de la ronda'
  };
}

function buildStateForSession(sess) {
  const role = sess ? sess.role : 'guest';
  const online = buildOnlineSummary();
  const sales = getSalesSummary();

  const publicSettings = {
    appTitle: db.settings.appTitle,
    roomCode: db.settings.roomCode,
    totalCards: db.settings.totalCards,
    cardPrice: db.settings.cardPrice,
    currency: db.settings.currency,
    maxCardsPerPlayer: db.settings.maxCardsPerPlayer,
    autoReleaseMinutes: db.settings.autoReleaseMinutes,
    salesOpen: db.settings.salesOpen,
    strictDaub: db.settings.strictDaub,
    autoWinMode: AUTO_WIN_MODES.includes(db.settings.autoWinMode) ? db.settings.autoWinMode : 'pause',
    prizeMode: PRIZE_MODES.includes(db.settings.prizeMode) ? db.settings.prizeMode : 'fixed',
    prizeFixed: Number(db.settings.prizeFixed || 0),
    prizePercent: Number(db.settings.prizePercent || 0),
    prizeCustom: db.settings.prizeCustom || '',
    drawTime: db.settings.drawTime || '',
    adminWhatsApp: db.settings.adminWhatsApp || '',
    paymentInfo: db.settings.paymentInfo
  };

  const rawAutoWinners = Array.isArray(db.round.autoWinners) ? db.round.autoWinners : [];
  const publicRound = {
    number: db.round.number,
    status: db.round.status,
    drawn: db.round.drawn,
    pattern: db.round.pattern,
    patternLabel: PATTERN_LABELS[db.round.pattern] || 'Cartón Lleno',
    customMask: db.round.customMask,
    prize: buildRoundPrize(sales),
    autoDrawing: !!autoDrawInterval,
    locked: !!db.round.locked,
    lockReason: db.round.locked ? (db.round.lockReason || 'winner_pending') : null,
    autoWinnerCount: rawAutoWinners.length,
    autoWinners: (db.round.lockReason === 'winner_announced' || db.round.lockReason === 'winner_pending')
      ? rawAutoWinners.map((w) => ({
          cardNumber: w.cardNumber,
          name: w.name,
          avatar: w.avatar,
          pattern: w.pattern,
          drawnCount: w.drawnCount
        }))
      : [],
    startedAt: db.round.startedAt,
    updatedAt: db.round.updatedAt
  };

  const publicWinners = db.winners.slice(0, 50).map((w) => ({
    id: w.id,
    roundNumber: w.roundNumber,
    roomCode: w.roomCode,
    cardNumber: w.cardNumber,
    name: w.name,
    avatar: w.avatar,
    pattern: w.pattern,
    patternLabel: PATTERN_LABELS[w.pattern] || w.pattern,
    prize: w.prize,
    drawnCount: w.drawnCount,
    createdAt: w.createdAt
  }));

  const publicOnline = {
    totalConnections: online.totalConnections,
    onlinePlayers: online.onlinePlayers,
    playersWithCards: online.playersWithCards
  };

  if (role === 'admin') {
    const adminCards = [];
    for (let n = 1; n <= db.settings.totalCards; n++) {
      const rec = getCardRecord(n);
      adminCards.push({
        number: n,
        status: rec.status,
        ownerUserId: rec.ownerUserId,
        ownerName: rec.ownerName,
        ownerPhone: rec.ownerPhone,
        orderId: rec.orderId,
        reservedUntil: rec.reservedUntil,
        soldAt: rec.soldAt,
        updatedAt: rec.updatedAt
      });
    }

    const adminUsers = Object.values(db.users).map((u) => {
      const counts = getUserCardCounts(u.id);
      const isOnline = online.connections.some((c) => c.role === 'player' && c.userId === u.id);
      return {
        id: u.id,
        name: u.name,
        phone: u.phone,
        avatar: u.avatar,
        createdAt: u.createdAt,
        lastSeenAt: u.lastSeenAt,
        soldCards: counts.sold,
        pendingCards: counts.pending,
        isOnline
      };
    });

    return {
      role: 'admin',
      user: { name: 'Administrador', avatar: '👑' },
      settings: {
        ...publicSettings,
        autoSpeed: db.settings.autoSpeed,
        rhymesOn: db.settings.rhymesOn,
        usingDefaultAdminPin: !!db.security.isDefaultPin
      },
      round: {
        ...publicRound,
        autoWinners: rawAutoWinners
      },
      sales,
      shopCards: adminCards,
      orders: db.orders.slice(0, 150),
      claims: db.claims.slice(0, 80),
      winners: db.winners.slice(0, 150),
      users: adminUsers,
      online,
      activity: db.activity.slice(0, 40),
      paymentMethods: PAYMENT_METHODS,
      avatars: AVATARS
    };
  }

  if (role === 'player') {
    const u = db.users[sess.userId];
    const myCards = [];
    const drawnSet = new Set(db.round.drawn);
    for (let n = 1; n <= db.settings.totalCards; n++) {
      const rec = db.cards[String(n)];
      if (rec && rec.status === 'sold' && rec.ownerUserId === u.id) {
        const cardData = generateCard(db.settings.roomCode, n);
        const marks = Array.from(getMarks(n));
        const markSet = new Set(marks);
        const evalMarks = evaluatePattern((idx) => markSet.has(idx), db.round.pattern, db.round.customMask);
        const evalReal = evaluatePattern(
          (idx) => idx === 12 || drawnSet.has(cardData.cells[idx]),
          db.round.pattern,
          db.round.customMask
        );
        myCards.push({
          number: n,
          roomCode: db.settings.roomCode,
          verifyCode: getCardVerifyCode(db.settings.roomCode, n),
          cells: cardData.cells,
          marks,
          remainingByMarks: evalMarks.remaining,
          wonByMarks: evalMarks.won,
          remainingByDrawn: evalReal.remaining,
          wonByDrawn: evalReal.won,
          highlight: evalMarks.highlight,
          soldAt: rec.soldAt
        });
      }
    }

    const myOrders = db.orders
      .filter((o) => o.userId === u.id)
      .slice(0, 40);

    const myClaims = db.claims
      .filter((c) => c.userId === u.id && c.roundNumber === db.round.number)
      .slice(0, 20);

    return {
      role: 'player',
      user: {
        id: u.id,
        name: u.name,
        phone: u.phone,
        avatar: u.avatar,
        tokenStyle: u.tokenStyle || 'dot'
      },
      settings: publicSettings,
      round: publicRound,
      sales: {
        total: sales.total,
        available: sales.available,
        pending: sales.pending,
        sold: sales.sold,
        blocked: sales.blocked
      },
      shopCards: buildPublicCards(),
      myCards,
      myOrders,
      myClaims,
      winners: publicWinners,
      online: publicOnline,
      paymentMethods: PAYMENT_METHODS,
      avatars: AVATARS
    };
  }

  return {
    role: 'guest',
    user: null,
    settings: publicSettings,
    round: publicRound,
    sales: {
      total: sales.total,
      available: sales.available,
      pending: sales.pending,
      sold: sales.sold,
      blocked: sales.blocked
    },
    shopCards: buildPublicCards(),
    winners: publicWinners,
    online: publicOnline,
    paymentMethods: PAYMENT_METHODS,
    avatars: AVATARS
  };
}

function sendSse(res, event, data) {
  try {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  } catch {
    // closed socket
  }
}

function broadcastAll(event, payload = {}) {
  for (const c of clients.values()) {
    sendSse(c.res, event, payload);
  }
}

function broadcastToRole(role, event, payload = {}) {
  for (const c of clients.values()) {
    if (c.role === role) sendSse(c.res, event, payload);
  }
}

function broadcastToUser(userId, event, payload = {}) {
  for (const c of clients.values()) {
    if (c.role === 'player' && c.userId === userId) sendSse(c.res, event, payload);
  }
}

function broadcastPresence() {
  const online = buildOnlineSummary();
  for (const c of clients.values()) {
    if (c.role === 'admin') {
      sendSse(c.res, 'presence', online);
    } else {
      sendSse(c.res, 'presence', {
        totalConnections: online.totalConnections,
        onlinePlayers: online.onlinePlayers,
        playersWithCards: online.playersWithCards
      });
    }
  }
}

function pushFreshState(event = 'state', extra = {}) {
  for (const c of clients.values()) {
    const sess = c.token ? getSessionFromToken(c.token) : null;
    sendSse(c.res, event, { ...extra, state: buildStateForSession(sess) });
  }
}

/* ============================================================
   GAME ACTIONS (SHARED BETWEEN REST & AUTO-DRAW)
   ============================================================ */
function stopAutoDraw(persist = true) {
  if (autoDrawInterval) {
    clearInterval(autoDrawInterval);
    autoDrawInterval = null;
    db.round.updatedAt = Date.now();
    if (persist) saveDb();
  }
}

function getRoundLockError() {
  if (!db.round.locked) return null;
  if (db.round.lockReason === 'winner_pending') {
    return 'Ronda bloqueada: se detectó BINGO en tabla(s) vendida(s). Confirma al ganador o inicia una Nueva Ronda.';
  }
  if (db.round.lockReason === 'winner_announced') {
    return 'Ronda finalizada: ya se anunció ganador oficial. Inicia una Nueva Ronda para sacar más bolas.';
  }
  return 'Ya salieron las 75 bolas. Inicia una Nueva Ronda para continuar.';
}

function hasRegisteredWinner(roundNumber = db.round.number, roomCode = db.settings.roomCode) {
  return db.winners.some((w) => w.roundNumber === roundNumber && w.roomCode === roomCode);
}

function getRoundWinnerError(roundNumber = db.round.number, roomCode = db.settings.roomCode) {
  if (hasRegisteredWinner(roundNumber, roomCode)) {
    return 'Esta ronda ya tiene un ganador oficial registrado. No se puede registrar otro ganador ni aceptar más reclamos. Inicia una Nueva Ronda.';
  }
  if (roundNumber === db.round.number && db.round.lockReason === 'winner_announced') {
    return 'Esta ronda ya fue finalizada con ganador oficial. No se puede registrar otro ganador ni aceptar más reclamos. Inicia una Nueva Ronda.';
  }
  return null;
}

function detectWinningSoldCards() {
  if (db.round.drawn.length === 0) return [];
  const drawnSet = new Set(db.round.drawn);
  const ignoredSet = new Set(Array.isArray(db.round.ignoredCards) ? db.round.ignoredCards : []);
  const lastBall = db.round.drawn[db.round.drawn.length - 1] || null;
  const matches = [];

  for (let n = 1; n <= db.settings.totalCards; n++) {
    const rec = db.cards[String(n)];
    if (!rec || rec.status !== 'sold') continue;
    if (ignoredSet.has(n)) continue;

    const card = generateCard(db.settings.roomCode, n);
    const evalRes = evaluatePattern(
      (idx) => idx === 12 || drawnSet.has(card.cells[idx]),
      db.round.pattern,
      db.round.customMask
    );
    if (evalRes.won) {
      const user = rec.ownerUserId ? db.users[rec.ownerUserId] : null;
      matches.push({
        cardNumber: n,
        ownerUserId: rec.ownerUserId || null,
        name: user ? user.name : (rec.ownerName || `Tabla #${n}`),
        avatar: user ? user.avatar : '🎟️',
        phone: user ? user.phone : (rec.ownerPhone || ''),
        pattern: db.round.pattern,
        drawnCount: db.round.drawn.length,
        lastBall,
        verifyCode: getCardVerifyCode(db.settings.roomCode, n)
      });
    }
  }
  return matches;
}

function drawNextBall() {
  if (!db.round.locked && hasRegisteredWinner(db.round.number, db.settings.roomCode)) {
    // Salvaguarda: una ronda con ganador registrado no puede seguir sorteando.
    stopAutoDraw(false);
    db.round.locked = true;
    db.round.status = 'finished';
    db.round.lockReason = 'winner_announced';
    db.round.updatedAt = Date.now();
    saveDb();
    pushFreshState('state', { reason: 'winner_already_registered' });
  }
  if (db.round.locked) {
    stopAutoDraw();
    return { done: true, locked: true, lockReason: db.round.lockReason, ball: null };
  }

  const drawnSet = new Set(db.round.drawn);
  const remaining = [];
  for (let n = 1; n <= 75; n++) {
    if (!drawnSet.has(n)) remaining.push(n);
  }
  if (remaining.length === 0) {
    stopAutoDraw(false);
    db.round.status = 'finished';
    db.round.locked = true;
    db.round.lockReason = 'all_drawn';
    db.round.updatedAt = Date.now();
    saveDb();
    pushFreshState('state', { reason: 'all_drawn' });
    return { done: true, locked: true, lockReason: 'all_drawn', ball: null };
  }

  const picked = remaining[crypto.randomInt(0, remaining.length)];
  const letter = getLetterForNumber(picked);
  db.round.drawn.push(picked);
  if (db.round.status === 'waiting') {
    db.round.status = 'playing';
    db.round.startedAt = db.round.startedAt || Date.now();
  }
  db.round.updatedAt = Date.now();
  logActivity('ball_drawn', `Salió la bola ${letter}-${picked}`);

  const autoMode = AUTO_WIN_MODES.includes(db.settings.autoWinMode) ? db.settings.autoWinMode : 'pause';
  if (autoMode !== 'off') {
    const detected = detectWinningSoldCards();
    if (detected.length > 0) {
      stopAutoDraw(false);
      const now = Date.now();
      const summary = detected.map((w) => `${w.name} (#${w.cardNumber})`).join(', ');
      db.round.locked = true;
      db.round.autoWinners = detected;
      db.round.updatedAt = now;

      if (autoMode === 'announce') {
        db.round.status = 'finished';
        db.round.lockReason = 'winner_announced';
        const createdWinners = [];
        for (const w of detected) {
          const existingClaim = db.claims.find(
            (c) => c.roundNumber === db.round.number && c.cardNumber === w.cardNumber && c.status === 'pending'
          );
          if (existingClaim) {
            existingClaim.status = 'confirmed';
            existingClaim.resolvedAt = now;
          }
          const dupWin = db.winners.find(
            (x) => x.roundNumber === db.round.number && x.roomCode === db.settings.roomCode && x.cardNumber === w.cardNumber
          );
          if (dupWin) {
            createdWinners.push(dupWin);
            continue;
          }
          const winner = {
            id: uid('win'),
            roundNumber: db.round.number,
            roomCode: db.settings.roomCode,
            cardNumber: w.cardNumber,
            userId: w.ownerUserId || null,
            name: w.name,
            avatar: w.avatar || '🏆',
            pattern: db.round.pattern,
            prize: '',
            drawnCount: db.round.drawn.length,
            source: 'auto',
            createdAt: now
          };
          db.winners.unshift(winner);
          createdWinners.push(winner);
        }
        logActivity(
          'winner',
          `🏆 ¡BINGO AUTOMÁTICO! Bola ${letter}-${picked} completó: ${summary}. Ronda bloqueada.`
        );
        saveDb();
        pushFreshState('ball_drawn', {
          ball: picked,
          letter,
          locked: true,
          lockReason: 'winner_announced',
          autoWinnersCount: detected.length
        });
        if (createdWinners.length > 0) {
          broadcastAll('winner_announced', {
            winner: createdWinners[0],
            winners: createdWinners,
            auto: true,
            ball: picked,
            letter
          });
        }
        return {
          done: true,
          locked: true,
          lockReason: 'winner_announced',
          autoWinners: detected,
          winners: createdWinners,
          ball: picked,
          letter
        };
      }

      // Default mode: 'pause' — stop drum, lock round, create pending claims & alert Admin
      db.round.status = 'paused';
      db.round.lockReason = 'winner_pending';
      for (const w of detected) {
        const dupClaim = db.claims.find(
          (c) =>
            c.roundNumber === db.round.number &&
            c.cardNumber === w.cardNumber &&
            c.status === 'pending'
        );
        if (!dupClaim) {
          db.claims.unshift({
            id: uid('clm'),
            roundNumber: db.round.number,
            roomCode: db.settings.roomCode,
            cardNumber: w.cardNumber,
            userId: w.ownerUserId || null,
            playerName: w.name,
            avatar: w.avatar || '🎟️',
            pattern: db.round.pattern,
            drawnCount: db.round.drawn.length,
            source: 'auto',
            status: 'pending',
            createdAt: now,
            resolvedAt: null,
            rejectReason: null
          });
        }
      }
      logActivity(
        'auto_bingo_detected',
        `⏸️ ¡BINGO detectado en bola ${letter}-${picked}! Bombo detenido y ronda bloqueada (${summary}). Esperando confirmación del Admin.`
      );
      saveDb();
      const publicPendingWinners = detected.map((w) => ({
        cardNumber: w.cardNumber,
        name: w.name,
        avatar: w.avatar,
        pattern: w.pattern,
        drawnCount: w.drawnCount
      }));
      pushFreshState('ball_drawn', {
        ball: picked,
        letter,
        locked: true,
        lockReason: 'winner_pending',
        autoWinnersCount: detected.length,
        winnerDetected: true,
        winners: publicPendingWinners
      });
      broadcastAll('winner_detected', {
        winners: publicPendingWinners,
        count: publicPendingWinners.length,
        isTie: publicPendingWinners.length > 1,
        auto: true,
        reason: 'winner_pending',
        ball: picked,
        letter
      });
      broadcastToRole('admin', 'admin_alert', {
        kind: 'auto_bingo_detected',
        ball: picked,
        letter,
        winners: detected,
        isTie: detected.length > 1
      });
      return {
        done: true,
        locked: true,
        lockReason: 'winner_pending',
        autoWinners: detected,
        ball: picked,
        letter
      };
    }
  }

  if (db.round.drawn.length === 75) {
    stopAutoDraw(false);
    db.round.status = 'finished';
    db.round.locked = true;
    db.round.lockReason = 'all_drawn';
  }
  saveDb();
  pushFreshState('ball_drawn', { ball: picked, letter });
  return { done: db.round.locked, locked: !!db.round.locked, lockReason: db.round.lockReason, ball: picked, letter };
}

function startAutoDraw() {
  stopAutoDraw(false);
  if (db.round.locked || db.round.drawn.length >= 75) return;
  const ms = Math.max(3, Math.min(15, parseInt(db.settings.autoSpeed, 10) || 6)) * 1000;
  autoDrawInterval = setInterval(() => {
    try {
      const result = drawNextBall();
      if (result.done) stopAutoDraw();
    } catch (err) {
      console.error('Error en el sorteo automático:', err);
      stopAutoDraw(false);
    }
  }, ms);
  pushFreshState('state', { reason: 'auto_started' });
}

/* ============================================================
   HTTP HELPERS
   ============================================================ */
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'X-Frame-Options': 'SAMEORIGIN'
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > MAX_BODY_BYTES) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function extractToken(req, urlObj) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  const qToken = urlObj.searchParams.get('token');
  if (qToken) return qToken.trim();
  return null;
}

function requireAuth(req, urlObj, requiredRole = null) {
  const token = extractToken(req, urlObj);
  const sess = getSessionFromToken(token);
  if (!sess) return { error: 'Debes iniciar sesión.', status: 401 };
  if (requiredRole && sess.role !== requiredRole) {
    return { error: 'No tienes permiso para realizar esta acción.', status: 403 };
  }
  return { sess, token };
}

function serveStatic(req, res, pathname) {
  const safePath = pathname === '/' ? '/index.html' : pathname;
  const resolved = path.normalize(path.join(PUBLIC_DIR, safePath));
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(resolved, (err, data) => {
    if (err) {
      if (pathname !== '/' && !path.extname(pathname)) {
        fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (err2, html) => {
          if (err2) {
            res.writeHead(404);
            res.end('Not found');
            return;
          }
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(html);
        });
        return;
      }
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'X-Frame-Options': 'SAMEORIGIN'
    });
    res.end(data);
  });
}

function createSession(role, userId = null) {
  const token = crypto.randomBytes(24).toString('hex');
  const now = Date.now();
  const ttl = role === 'admin' ? ADMIN_SESSION_TTL_MS : SESSION_TTL_MS;
  db.sessions[token] = {
    token,
    role,
    userId,
    createdAt: now,
    expiresAt: now + ttl
  };
  return token;
}

function normalizeCardNumbers(arr) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(arr) ? arr : []) {
    const n = parseInt(raw, 10);
    if (!Number.isInteger(n) || n < 1 || n > db.settings.totalCards || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
  }
  return out.sort((a, b) => a - b);
}

/* ============================================================
   API ROUTER
   ============================================================ */
async function handleApi(req, res, urlObj) {
  const { pathname } = urlObj;
  const method = req.method.toUpperCase();

  try {
    // Health
    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, time: Date.now() });
    }

    // Real-time SSE
    if (method === 'GET' && pathname === '/api/events') {
      const clientId = sanitizeText(urlObj.searchParams.get('clientId') || uid('cli'), 48);
      const token = extractToken(req, urlObj);
      const sess = getSessionFromToken(token);
      const tab = sanitizeText(urlObj.searchParams.get('tab') || '', 24);

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
      if (typeof res.flushHeaders === 'function') res.flushHeaders();
      res.write('retry: 3000\n\n');
      res.write(': connected\n\n');

      const record = {
        clientId,
        res,
        token: sess ? token : null,
        role: sess ? sess.role : 'guest',
        userId: sess && sess.userId ? sess.userId : null,
        tab: tab || (sess?.role === 'admin' ? 'caller' : 'shop'),
        connectedAt: Date.now(),
        lastPingAt: Date.now()
      };
      clients.set(clientId, record);

      if (record.role === 'player' && record.userId && db.users[record.userId]) {
        db.users[record.userId].lastSeenAt = Date.now();
      }

      sendSse(res, 'state', { reason: 'init', state: buildStateForSession(sess) });
      broadcastPresence();

      const keepAlive = setInterval(() => {
        try {
          record.lastPingAt = Date.now();
          res.write(`: ping ${record.lastPingAt}\n\n`);
        } catch {
          clearInterval(keepAlive);
        }
      }, 15000);

      req.on('close', () => {
        clearInterval(keepAlive);
        const cur = clients.get(clientId);
        if (cur && cur.res === res) {
          clients.delete(clientId);
          broadcastPresence();
        }
      });
      return;
    }

    // Current state snapshot
    if (method === 'GET' && pathname === '/api/state') {
      releaseExpiredReservations();
      const token = extractToken(req, urlObj);
      const sess = getSessionFromToken(token);
      return sendJson(res, 200, { ok: true, state: buildStateForSession(sess) });
    }

    // Update active tab for presence
    if (method === 'POST' && pathname === '/api/presence/tab') {
      const body = await readJsonBody(req);
      const clientId = sanitizeText(body.clientId, 48);
      const tab = sanitizeText(body.tab, 24);
      const c = clients.get(clientId);
      if (c && tab) {
        c.tab = tab;
        c.lastPingAt = Date.now();
        broadcastPresence();
      }
      return sendJson(res, 200, { ok: true });
    }

    /* ---------------- AUTH ---------------- */
    if (method === 'POST' && pathname === '/api/auth/player/register') {
      const body = await readJsonBody(req);
      const name = sanitizeText(body.name, 30);
      const phone = sanitizePhone(body.phone);
      const pin = String(body.pin || '').trim();
      const avatar = AVATARS.includes(body.avatar) ? body.avatar : '😀';

      if (name.length < 2) return sendJson(res, 400, { error: 'Escribe tu nombre completo (mínimo 2 letras).' });
      if (phone.length < 7) return sendJson(res, 400, { error: 'Ingresa un número de teléfono válido (mínimo 7 dígitos).' });
      if (!/^\d{4,8}$/.test(pin)) return sendJson(res, 400, { error: 'Crea un PIN numérico de 4 a 8 dígitos para proteger tus tablas.' });

      const existing = Object.values(db.users).find((u) => u.phone === phone);
      if (existing) {
        return sendJson(res, 409, { error: 'Ese teléfono ya está registrado. Usa «Iniciar sesión» con tu PIN.' });
      }

      const id = uid('usr');
      const salt = crypto.randomBytes(16).toString('hex');
      db.users[id] = {
        id,
        name,
        phone,
        avatar,
        pinSalt: salt,
        pinHash: hashSecret(pin, salt),
        tokenStyle: 'dot',
        createdAt: Date.now(),
        lastSeenAt: Date.now()
      };
      const token = createSession('player', id);
      logActivity('player_registered', `${avatar} ${name} se registró para jugar.`);
      saveDb();
      broadcastPresence();
      return sendJson(res, 201, {
        ok: true,
        token,
        state: buildStateForSession(db.sessions[token])
      });
    }

    if (method === 'POST' && pathname === '/api/auth/player/login') {
      const body = await readJsonBody(req);
      const phone = sanitizePhone(body.phone);
      const pin = String(body.pin || '').trim();
      const limitKey = `pl:${getClientIp(req)}:${phone}`;
      const rl = checkRateLimit(limitKey, PLAYER_MAX_FAILS, PLAYER_LOCK_MS);
      if (rl.blocked) {
        return sendJson(res, 429, { error: `Demasiados intentos. Espera ${rl.retryAfterSec} segundos.` });
      }

      const user = Object.values(db.users).find((u) => u.phone === phone);
      if (!user || !verifySecret(pin, user.pinSalt, user.pinHash)) {
        recordLoginFail(limitKey, PLAYER_MAX_FAILS, PLAYER_LOCK_MS);
        return sendJson(res, 401, { error: 'Teléfono o PIN incorrectos.' });
      }
      clearLoginFails(limitKey);
      user.lastSeenAt = Date.now();
      const token = createSession('player', user.id);
      logActivity('player_login', `${user.avatar} ${user.name} entró a jugar.`);
      saveDb();
      broadcastPresence();
      return sendJson(res, 200, {
        ok: true,
        token,
        state: buildStateForSession(db.sessions[token])
      });
    }

    if (method === 'POST' && pathname === '/api/auth/admin/login') {
      const limitKey = `adm:${getClientIp(req)}`;
      const rl = checkRateLimit(limitKey, ADMIN_MAX_FAILS, ADMIN_LOCK_MS);
      if (rl.blocked) {
        return sendJson(res, 429, { error: `Demasiados intentos fallidos. Espera ${rl.retryAfterSec} segundos.` });
      }
      const body = await readJsonBody(req);
      const pin = String(body.pin || '').trim();
      if (!verifySecret(pin, db.security.adminSalt, db.security.adminPinHash)) {
        recordLoginFail(limitKey, ADMIN_MAX_FAILS, ADMIN_LOCK_MS);
        return sendJson(res, 401, { error: 'PIN de administrador incorrecto.' });
      }
      clearLoginFails(limitKey);
      const token = createSession('admin');
      logActivity('admin_login', 'El administrador inició sesión.');
      saveDb();
      return sendJson(res, 200, {
        ok: true,
        token,
        state: buildStateForSession(db.sessions[token])
      });
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      const token = extractToken(req, urlObj);
      if (token && db.sessions[token]) {
        delete db.sessions[token];
        saveDb();
      }
      for (const c of clients.values()) {
        if (c.token === token) {
          c.token = null;
          c.role = 'guest';
          c.userId = null;
        }
      }
      broadcastPresence();
      return sendJson(res, 200, { ok: true, state: buildStateForSession(null) });
    }

    /* ---------------- PLAYER ACTIONS ---------------- */
    if (method === 'POST' && pathname === '/api/player/profile') {
      const auth = requireAuth(req, urlObj, 'player');
      if (auth.error) return sendJson(res, auth.status, { error: auth.error });
      const body = await readJsonBody(req);
      const u = db.users[auth.sess.userId];
      if (typeof body.name === 'string' && sanitizeText(body.name, 30).length >= 2) {
        u.name = sanitizeText(body.name, 30);
      }
      if (AVATARS.includes(body.avatar)) u.avatar = body.avatar;
      if (['dot', 'star', 'check', 'diamond'].includes(body.tokenStyle)) u.tokenStyle = body.tokenStyle;
      u.lastSeenAt = Date.now();
      saveDb();
      broadcastPresence();
      return sendJson(res, 200, { ok: true, state: buildStateForSession(auth.sess) });
    }

    if (method === 'POST' && pathname === '/api/player/orders') {
      releaseExpiredReservations();
      const auth = requireAuth(req, urlObj, 'player');
      if (auth.error) return sendJson(res, auth.status, { error: auth.error });
      if (!db.settings.salesOpen) {
        return sendJson(res, 403, { error: 'La venta de tablas está cerrada en este momento.' });
      }

      const body = await readJsonBody(req);
      const cardNumbers = normalizeCardNumbers(body.cardNumbers);
      const paymentMethod = PAYMENT_METHODS.includes(body.paymentMethod) ? body.paymentMethod : 'Pago Móvil';
      const paymentRef = sanitizeText(body.paymentRef, 40);
      const note = sanitizeText(body.note, 100);

      const unitPrice = Math.max(0, Number(db.settings.cardPrice || 0));
      const isFreeRound = unitPrice === 0;
      if (!cardNumbers.length) {
        return sendJson(res, 400, { error: 'Selecciona al menos 1 tabla disponible.' });
      }
      if (!isFreeRound && paymentMethod !== 'Efectivo' && paymentRef.length < 3) {
        return sendJson(res, 400, { error: 'Ingresa el número de referencia o comprobante del pago.' });
      }

      const u = db.users[auth.sess.userId];
      const counts = getUserCardCounts(u.id);
      if (counts.sold + counts.pending + cardNumbers.length > db.settings.maxCardsPerPlayer) {
        return sendJson(res, 400, {
          error: `Límite excedido: máximo ${db.settings.maxCardsPerPlayer} tablas por jugador (tienes ${counts.sold} vendidas y ${counts.pending} pendientes).`
        });
      }

      // Atomic check: all cards MUST be available
      const unavailable = [];
      for (const n of cardNumbers) {
        const rec = getCardRecord(n);
        if (rec.status !== 'available') unavailable.push(n);
      }
      if (unavailable.length) {
        return sendJson(res, 409, {
          error: `Estas tablas ya no están disponibles: ${unavailable.map((n) => `#${n}`).join(', ')}. Elige otras.`
        });
      }

      const now = Date.now();
      const expireMins = parseInt(db.settings.autoReleaseMinutes, 10) || 0;
      const expiresAt = expireMins > 0 ? now + expireMins * 60 * 1000 : null;
      const orderId = uid('ord');
      const totalAmount = Number((cardNumbers.length * unitPrice).toFixed(2));

      const order = {
        id: orderId,
        userId: u.id,
        buyerName: u.name,
        buyerPhone: u.phone,
        cardNumbers,
        unitPrice,
        totalAmount,
        currency: db.settings.currency,
        paymentMethod: isFreeRound ? 'Cortesía' : paymentMethod,
        paymentRef: paymentRef || (isFreeRound ? 'Ronda gratis' : 'Efectivo en mano'),
        note,
        status: 'pending',
        createdAt: now,
        expiresAt,
        resolvedAt: null,
        rejectReason: null
      };
      db.orders.unshift(order);

      for (const n of cardNumbers) {
        db.cards[String(n)] = {
          number: n,
          status: 'pending',
          ownerUserId: u.id,
          ownerName: u.name,
          ownerPhone: u.phone,
          orderId,
          reservedUntil: expiresAt,
          soldAt: null,
          updatedAt: now
        };
      }

      logActivity('order_created', `🛒 ${u.name} solicitó ${cardNumbers.map((n) => `#${n}`).join(', ')} (${paymentMethod}: ${order.paymentRef})`, { orderId });
      saveDb();
      broadcastToRole('admin', 'admin_alert', { kind: 'new_order', order });
      pushFreshState('state', { reason: 'order_created' });
      return sendJson(res, 201, { ok: true, order, state: buildStateForSession(auth.sess) });
    }

    const cancelOrderMatch = pathname.match(/^\/api\/player\/orders\/([^/]+)\/cancel$/);
    if (method === 'POST' && cancelOrderMatch) {
      const auth = requireAuth(req, urlObj, 'player');
      if (auth.error) return sendJson(res, auth.status, { error: auth.error });
      const orderId = decodeURIComponent(cancelOrderMatch[1]);
      const order = db.orders.find((o) => o.id === orderId && o.userId === auth.sess.userId);
      if (!order || order.status !== 'pending') {
        return sendJson(res, 404, { error: 'Solicitud pendiente no encontrada.' });
      }
      const now = Date.now();
      order.status = 'cancelled';
      order.resolvedAt = now;
      for (const n of order.cardNumbers) {
        const rec = db.cards[String(n)];
        if (rec && rec.orderId === order.id && rec.status === 'pending') {
          db.cards[String(n)] = {
            number: n,
            status: 'available',
            ownerUserId: null,
            ownerName: null,
            ownerPhone: null,
            orderId: null,
            reservedUntil: null,
            soldAt: null,
            updatedAt: now
          };
        }
      }
      logActivity('order_cancelled', `${order.buyerName} canceló su reserva (${order.cardNumbers.map((n) => `#${n}`).join(', ')}).`);
      saveDb();
      pushFreshState('state', { reason: 'order_cancelled' });
      return sendJson(res, 200, { ok: true, state: buildStateForSession(auth.sess) });
    }

    if (method === 'POST' && pathname === '/api/player/marks') {
      const auth = requireAuth(req, urlObj, 'player');
      if (auth.error) return sendJson(res, auth.status, { error: auth.error });
      const body = await readJsonBody(req);
      const cardNumber = parseInt(body.cardNumber, 10);
      const cellIndex = parseInt(body.cellIndex, 10);

      if (!Number.isInteger(cellIndex) || cellIndex < 0 || cellIndex > 24 || cellIndex === 12) {
        return sendJson(res, 400, { error: 'Casilla inválida.' });
      }
      const rec = db.cards[String(cardNumber)];
      if (!rec || rec.status !== 'sold' || rec.ownerUserId !== auth.sess.userId) {
        return sendJson(res, 403, { error: 'No eres dueño aprobado de esta tabla.' });
      }

      const card = generateCard(db.settings.roomCode, cardNumber);
      const cellVal = card.cells[cellIndex];
      const marks = getMarks(cardNumber);

      if (!marks.has(cellIndex) && db.settings.strictDaub && !db.round.drawn.includes(cellVal)) {
        return sendJson(res, 400, {
          error: `La bola ${getLetterForNumber(cellVal)}-${cellVal} todavía no ha salido en el bombo.`
        });
      }

      if (marks.has(cellIndex)) marks.delete(cellIndex);
      else marks.add(cellIndex);
      marks.add(12);
      db.marks[markKey(cardNumber)] = Array.from(marks).sort((a, b) => a - b);
      saveDb();
      return sendJson(res, 200, { ok: true, state: buildStateForSession(auth.sess) });
    }

    if (method === 'POST' && pathname === '/api/player/marks/clear') {
      const auth = requireAuth(req, urlObj, 'player');
      if (auth.error) return sendJson(res, auth.status, { error: auth.error });
      for (let n = 1; n <= db.settings.totalCards; n++) {
        const rec = db.cards[String(n)];
        if (rec && rec.status === 'sold' && rec.ownerUserId === auth.sess.userId) {
          db.marks[markKey(n)] = [12];
        }
      }
      saveDb();
      return sendJson(res, 200, { ok: true, state: buildStateForSession(auth.sess) });
    }

    if (method === 'POST' && pathname === '/api/player/bingo') {
      const auth = requireAuth(req, urlObj, 'player');
      if (auth.error) return sendJson(res, auth.status, { error: auth.error });
      const body = await readJsonBody(req);
      const cardNumber = parseInt(body.cardNumber, 10);

      const rec = db.cards[String(cardNumber)];
      if (!rec || rec.status !== 'sold' || rec.ownerUserId !== auth.sess.userId) {
        return sendJson(res, 403, { error: 'Solo puedes cantar ¡BINGO! con una tabla comprada y aprobada a tu nombre.' });
      }
      if (db.round.drawn.length === 0) {
        return sendJson(res, 400, { error: 'Aún no ha salido ninguna bola en esta ronda.' });
      }

      const card = generateCard(db.settings.roomCode, cardNumber);
      const drawnSet = new Set(db.round.drawn);
      const evalRes = evaluatePattern(
        (idx) => idx === 12 || drawnSet.has(card.cells[idx]),
        db.round.pattern,
        db.round.customMask
      );

      if (!evalRes.won) {
        const missingLabels = evalRes.missingIndices.map((idx) => {
          const val = card.cells[idx];
          return `${getLetterForNumber(val)}-${val}`;
        });
        return sendJson(res, 400, {
          error: `Todavía faltan ${missingLabels.length} números en tu tabla #${cardNumber}: ${missingLabels.slice(0, 6).join(', ')}${missingLabels.length > 6 ? '…' : ''}`
        });
      }

      const roundWinnerError = getRoundWinnerError(db.round.number, db.settings.roomCode);
      if (roundWinnerError) {
        return sendJson(res, 409, { error: roundWinnerError });
      }

      const dup = db.claims.find(
        (c) =>
          c.roundNumber === db.round.number &&
          c.cardNumber === cardNumber &&
          c.status === 'pending'
      );
      if (dup) {
        return sendJson(res, 200, { ok: true, alreadySent: true, claim: dup, state: buildStateForSession(auth.sess) });
      }

      const otherPendingClaim = db.claims.some(
        (c) =>
          c.roundNumber === db.round.number &&
          c.roomCode === db.settings.roomCode &&
          c.status === 'pending'
      );
      if (db.round.locked || otherPendingClaim) {
        return sendJson(res, 409, {
          error: otherPendingClaim || db.round.lockReason === 'winner_pending'
            ? 'Ronda bloqueada: ya hay un reclamo de BINGO pendiente. Espera la verificación del administrador.'
            : 'La ronda está bloqueada; no se aceptan más reclamos en esta ronda.'
        });
      }

      const u = db.users[auth.sess.userId];
      const claim = {
        id: uid('clm'),
        roundNumber: db.round.number,
        roomCode: db.settings.roomCode,
        cardNumber,
        userId: u.id,
        playerName: u.name,
        avatar: u.avatar,
        pattern: db.round.pattern,
        drawnCount: db.round.drawn.length,
        status: 'pending',
        createdAt: Date.now(),
        resolvedAt: null,
        rejectReason: null
      };
      db.claims.unshift(claim);
      if (db.settings.autoWinMode !== 'off' && !db.round.locked) {
        stopAutoDraw(false);
        db.round.locked = true;
        db.round.status = 'paused';
        db.round.lockReason = 'winner_pending';
        const existingAuto = Array.isArray(db.round.autoWinners) ? db.round.autoWinners : [];
        if (!existingAuto.some((w) => w.cardNumber === cardNumber)) {
          existingAuto.push({
            cardNumber,
            ownerUserId: u.id,
            name: u.name,
            avatar: u.avatar,
            phone: u.phone,
            pattern: db.round.pattern,
            drawnCount: db.round.drawn.length,
            lastBall: db.round.drawn[db.round.drawn.length - 1] || null,
            verifyCode: getCardVerifyCode(db.settings.roomCode, cardNumber)
          });
          db.round.autoWinners = existingAuto;
        }
        db.round.updatedAt = Date.now();
      }
      logActivity('bingo_claim', `🎉 ¡BINGO reclamado por ${u.name} (Tabla #${cardNumber})!`, { claimId: claim.id });
      saveDb();
      broadcastToRole('admin', 'admin_alert', { kind: 'bingo_claim', claim });
      pushFreshState('state', { reason: 'bingo_claim' });
      const claimWinners = (Array.isArray(db.round.autoWinners) ? db.round.autoWinners : []).map((w) => ({
        cardNumber: w.cardNumber,
        name: w.name,
        avatar: w.avatar,
        pattern: w.pattern,
        drawnCount: w.drawnCount
      }));
      if (claimWinners.length) {
        broadcastAll('winner_detected', {
          winners: claimWinners,
          count: claimWinners.length,
          isTie: claimWinners.length > 1,
          auto: false,
          reason: 'winner_pending'
        });
      }
      return sendJson(res, 201, { ok: true, claim, state: buildStateForSession(auth.sess) });
    }

    /* ---------------- ADMIN ACTIONS ---------------- */
    if (pathname.startsWith('/api/admin/')) {
      const auth = requireAuth(req, urlObj, 'admin');
      if (auth.error) return sendJson(res, auth.status, { error: auth.error });

      // Settings update
      if (method === 'POST' && pathname === '/api/admin/settings') {
        const body = await readJsonBody(req);
        const activeOwned = Object.values(db.cards).filter((c) => c.status === 'sold' || c.status === 'pending');
        const highestOwned = activeOwned.reduce((mx, c) => Math.max(mx, Number(c.number) || 0), 0);

        if (body.totalCards !== undefined) {
          const parsedTotal = parseInt(body.totalCards, 10);
          if (!Number.isInteger(parsedTotal) || parsedTotal < 10 || parsedTotal > MAX_TOTAL_CARDS) {
            return sendJson(res, 400, {
              error: `El total de tablas debe estar entre 10 y ${MAX_TOTAL_CARDS}.`
            });
          }
          if (parsedTotal < highestOwned) {
            return sendJson(res, 400, {
              error: `No puedes bajar el total a ${parsedTotal} porque la tabla #${highestOwned} está vendida o reservada.`
            });
          }
          db.settings.totalCards = parsedTotal;
        }
        if (typeof body.roomCode === 'string') {
          const nextRoom = sanitizeRoom(body.roomCode);
          if (nextRoom !== db.settings.roomCode && activeOwned.length > 0 && !body.confirmRoomChange) {
            return sendJson(res, 409, {
              error: `Ya hay ${activeOwned.length} tabla(s) vendidas o reservadas. Cambiar el código de partida altera los números de esas tablas. Reinicia el inventario primero o confirma el cambio.`,
              requiresConfirm: 'room_change'
            });
          }
          db.settings.roomCode = nextRoom;
        }

        const oldPrice = Number(db.settings.cardPrice || 0);
        const oldCurrency = db.settings.currency;
        if (body.cardPrice !== undefined) {
          const nextPrice = Number(body.cardPrice);
          if (!Number.isFinite(nextPrice) || nextPrice < 0 || nextPrice > 1000000) {
            return sendJson(res, 400, { error: 'El precio por tabla debe ser un número válido mayor o igual a 0.' });
          }
          db.settings.cardPrice = Number(nextPrice.toFixed(2));
        }
        if (typeof body.currency === 'string') {
          db.settings.currency = sanitizeText(body.currency, 8) || '$';
        }
        const priceChanged = oldPrice !== db.settings.cardPrice || oldCurrency !== db.settings.currency;

        if (typeof body.prizeMode === 'string') {
          if (!PRIZE_MODES.includes(body.prizeMode)) {
            return sendJson(res, 400, { error: 'Modo de premio inválido. Usa fixed, percent o custom.' });
          }
          db.settings.prizeMode = body.prizeMode;
        }
        if (body.prizeFixed !== undefined) {
          const nextPrizeFixed = Number(body.prizeFixed);
          if (!Number.isFinite(nextPrizeFixed) || nextPrizeFixed < 0 || nextPrizeFixed > 1000000000) {
            return sendJson(res, 400, { error: 'El premio fijo debe ser un número válido mayor o igual a 0.' });
          }
          db.settings.prizeFixed = Number(nextPrizeFixed.toFixed(2));
        }
        if (body.prizePercent !== undefined) {
          const nextPrizePercent = Number(body.prizePercent);
          if (!Number.isFinite(nextPrizePercent) || nextPrizePercent < 0 || nextPrizePercent > 100) {
            return sendJson(res, 400, { error: 'El porcentaje del premio debe estar entre 0 y 100.' });
          }
          db.settings.prizePercent = Number(nextPrizePercent.toFixed(2));
        }
        if (typeof body.prizeCustom === 'string') {
          db.settings.prizeCustom = sanitizeText(body.prizeCustom, 80);
        }
        if (body.drawTime !== undefined) {
          const rawDrawTime = String(body.drawTime || '').trim();
          const nextDrawTime = normalizeDrawTime(rawDrawTime);
          if (rawDrawTime && !nextDrawTime) {
            return sendJson(res, 400, { error: 'La fecha y hora del próximo sorteo no es válida. Usa el selector de fecha y hora o déjala vacía.' });
          }
          db.settings.drawTime = nextDrawTime || '';
        }

        if (typeof body.appTitle === 'string') db.settings.appTitle = sanitizeText(body.appTitle, 36) || 'GAME-OVER BINGO';
        if (body.maxCardsPerPlayer !== undefined) {
          db.settings.maxCardsPerPlayer = Math.max(1, Math.min(200, parseInt(body.maxCardsPerPlayer, 10) || 10));
        }
        if (body.autoReleaseMinutes !== undefined) {
          db.settings.autoReleaseMinutes = Math.max(0, Math.min(1440, parseInt(body.autoReleaseMinutes, 10) || 0));
        }
        if (typeof body.salesOpen === 'boolean') db.settings.salesOpen = body.salesOpen;
        if (typeof body.strictDaub === 'boolean') db.settings.strictDaub = body.strictDaub;
        if (typeof body.rhymesOn === 'boolean') db.settings.rhymesOn = body.rhymesOn;
        let autoWinModeChanged = false;
        if (typeof body.autoWinMode === 'string') {
          if (!AUTO_WIN_MODES.includes(body.autoWinMode)) {
            return sendJson(res, 400, { error: 'Modo de detección inválido. Usa pause, announce u off.' });
          }
          if (db.settings.autoWinMode !== body.autoWinMode) {
            db.settings.autoWinMode = body.autoWinMode;
            autoWinModeChanged = true;
          }
        }
        if (body.autoSpeed !== undefined) {
          db.settings.autoSpeed = Math.max(3, Math.min(15, parseInt(body.autoSpeed, 10) || 6));
          if (autoDrawInterval) startAutoDraw();
        }
        if (typeof body.adminWhatsApp === 'string') {
          db.settings.adminWhatsApp = sanitizePhone(body.adminWhatsApp);
        }
        if (typeof body.paymentInfo === 'string') {
          db.settings.paymentInfo = sanitizeText(body.paymentInfo, 260);
        }
        if (priceChanged) {
          logActivity('price_changed', `💲 Precio actualizado a ${db.settings.currency}${Number(db.settings.cardPrice).toFixed(2)} por tabla.`);
        } else if (autoWinModeChanged) {
          logActivity('settings', `🎯 Detección automática cambiada a: ${AUTO_WIN_MODE_LABELS[db.settings.autoWinMode]}.`);
        } else {
          logActivity('settings', 'El administrador actualizó la configuración.');
        }
        saveDb();
        pushFreshState('state', {
          reason: priceChanged ? 'price_changed' : (autoWinModeChanged ? 'autowin_mode_changed' : 'settings_updated'),
          priceChanged,
          autoWinModeChanged
        });
        return sendJson(res, 200, { ok: true, priceChanged, autoWinModeChanged, state: buildStateForSession(auth.sess) });
      }

      // Change Admin PIN
      if (method === 'POST' && pathname === '/api/admin/pin') {
        const body = await readJsonBody(req);
        const currentPin = String(body.currentPin || '').trim();
        const newPin = String(body.newPin || '').trim();
        if (!verifySecret(currentPin, db.security.adminSalt, db.security.adminPinHash)) {
          return sendJson(res, 400, { error: 'El PIN actual no coincide.' });
        }
        if (!/^\d{4,12}$/.test(newPin)) {
          return sendJson(res, 400, { error: 'El nuevo PIN debe tener entre 4 y 12 números.' });
        }
        const salt = crypto.randomBytes(16).toString('hex');
        db.security.adminSalt = salt;
        db.security.adminPinHash = hashSecret(newPin, salt);
        db.security.isDefaultPin = newPin === '2412';
        logActivity('security', 'Se actualizó el PIN de administrador.');
        saveDb();
        return sendJson(res, 200, { ok: true, state: buildStateForSession(auth.sess) });
      }

      // Draw next ball
      if (method === 'POST' && pathname === '/api/admin/draw') {
        const lockErr = getRoundLockError();
        if (lockErr) {
          return sendJson(res, 409, { error: lockErr, locked: true, lockReason: db.round.lockReason });
        }
        const result = drawNextBall();
        return sendJson(res, 200, { ok: true, ...result, state: buildStateForSession(auth.sess) });
      }

      // Toggle auto-draw
      if (method === 'POST' && pathname === '/api/admin/draw/auto') {
        const body = await readJsonBody(req);
        if (body.enabled) {
          const lockErr = getRoundLockError();
          if (lockErr) {
            return sendJson(res, 409, { error: lockErr, locked: true, lockReason: db.round.lockReason });
          }
          if (db.round.drawn.length >= 75) {
            return sendJson(res, 400, { error: 'Ya salieron las 75 bolas. Inicia una nueva ronda.' });
          }
          const first = drawNextBall();
          if (!first.done && !db.round.locked) {
            startAutoDraw();
          }
        } else {
          stopAutoDraw();
          pushFreshState('state', { reason: 'auto_stopped' });
        }
        return sendJson(res, 200, { ok: true, autoDrawing: !!autoDrawInterval, state: buildStateForSession(auth.sess) });
      }

      // Unlock / resume a paused round (dismissing detected/pending winners)
      if (method === 'POST' && pathname === '/api/admin/round/unlock') {
        if (!db.round.locked) {
          return sendJson(res, 200, { ok: true, state: buildStateForSession(auth.sess) });
        }
        if (db.round.lockReason === 'winner_announced' || hasRegisteredWinner(db.round.number, db.settings.roomCode)) {
          return sendJson(res, 409, {
            error: 'La ronda ya tiene un ganador oficial. No se puede reanudar; inicia una Nueva Ronda.'
          });
        }
        if (db.round.drawn.length >= 75) {
          return sendJson(res, 400, { error: 'Ya salieron las 75 bolas. Inicia una Nueva Ronda.' });
        }
        const body = await readJsonBody(req);
        const now = Date.now();
        const ignored = new Set(Array.isArray(db.round.ignoredCards) ? db.round.ignoredCards : []);
        const dismissPending = body.dismissPending !== false;

        if (dismissPending) {
          for (const w of Array.isArray(db.round.autoWinners) ? db.round.autoWinners : []) {
            if (w && Number.isInteger(w.cardNumber)) ignored.add(w.cardNumber);
          }
          for (const c of db.claims) {
            if (c.roundNumber === db.round.number && c.status === 'pending') {
              ignored.add(c.cardNumber);
              c.status = 'rejected';
              c.rejectReason = 'Descartado por el Admin para continuar la ronda';
              c.resolvedAt = now;
            }
          }
        }

        db.round.ignoredCards = Array.from(ignored);
        db.round.locked = false;
        db.round.lockReason = null;
        db.round.autoWinners = [];
        db.round.status = db.round.drawn.length > 0 ? 'playing' : 'waiting';
        db.round.updatedAt = now;
        logActivity('round_unlocked', `▶️ Admin desbloqueó la Ronda #${db.round.number} para seguir sacando bolas.`);
        saveDb();
        pushFreshState('state', { reason: 'round_unlocked' });
        return sendJson(res, 200, { ok: true, state: buildStateForSession(auth.sess) });
      }

      // Change winning pattern
      if (method === 'POST' && pathname === '/api/admin/pattern') {
        const body = await readJsonBody(req);
        const pattern = PATTERN_LABELS[body.pattern] ? body.pattern : 'blackout';
        db.round.pattern = pattern;
        if (Array.isArray(body.customMask)) {
          db.round.customMask = body.customMask
            .map((x) => parseInt(x, 10))
            .filter((x) => Number.isInteger(x) && x >= 0 && x < 25)
            .sort((a, b) => a - b);
        }
        db.round.updatedAt = Date.now();
        logActivity('pattern', `Forma de ganar cambiada a: ${PATTERN_LABELS[pattern]}`);
        saveDb();
        pushFreshState('state', { reason: 'pattern_changed' });
        return sendJson(res, 200, { ok: true, state: buildStateForSession(auth.sess) });
      }

      // Reset round (optionally reset sales inventory)
      if (method === 'POST' && pathname === '/api/admin/round/reset') {
        const body = await readJsonBody(req);
        const mode = body.mode === 'reset_sales' ? 'reset_sales' : 'keep_sales';
        stopAutoDraw(false);

        db.round = {
          number: db.round.number + 1,
          status: 'waiting',
          drawn: [],
          pattern: db.round.pattern,
          customMask: db.round.customMask,
          locked: false,
          lockReason: null,
          autoWinners: [],
          ignoredCards: [],
          startedAt: null,
          updatedAt: Date.now()
        };

        // Mark old pending claims as rejected for previous round
        for (const c of db.claims) {
          if (c.status === 'pending') {
            c.status = 'rejected';
            c.rejectReason = 'Ronda reiniciada';
            c.resolvedAt = Date.now();
          }
        }

        if (mode === 'reset_sales') {
          db.cards = {};
          for (const o of db.orders) {
            if (o.status === 'pending') {
              o.status = 'rejected';
              o.rejectReason = 'Inventario reiniciado para nueva venta';
              o.resolvedAt = Date.now();
            }
          }
          db.settings.salesOpen = true;
          logActivity('round_reset', `🔄 Nueva Ronda #${db.round.number} con inventario de tablas reiniciado.`);
        } else {
          logActivity('round_reset', `🔄 Nueva Ronda #${db.round.number} (se conservan las tablas vendidas).`);
        }

        saveDb();
        pushFreshState('state', { reason: 'round_reset', mode });
        return sendJson(res, 200, { ok: true, state: buildStateForSession(auth.sess) });
      }

      // Approve order
      const approveMatch = pathname.match(/^\/api\/admin\/orders\/([^/]+)\/approve$/);
      if (method === 'POST' && approveMatch) {
        const orderId = decodeURIComponent(approveMatch[1]);
        const order = db.orders.find((o) => o.id === orderId);
        if (!order) return sendJson(res, 404, { error: 'Pedido no encontrado.' });
        if (order.status !== 'pending') return sendJson(res, 400, { error: 'Este pedido ya fue procesado.' });

        const now = Date.now();
        order.status = 'approved';
        order.resolvedAt = now;
        for (const n of order.cardNumbers) {
          db.cards[String(n)] = {
            number: n,
            status: 'sold',
            ownerUserId: order.userId,
            ownerName: order.buyerName,
            ownerPhone: order.buyerPhone,
            orderId: order.id,
            reservedUntil: null,
            soldAt: now,
            updatedAt: now
          };
        }
        logActivity('order_approved', `✅ Venta aprobada para ${order.buyerName}: ${order.cardNumbers.map((n) => `#${n}`).join(', ')}`);
        saveDb();
        broadcastToUser(order.userId, 'player_alert', {
          kind: 'order_approved',
          message: `¡Pago aprobado! Ya tienes tus tablas: ${order.cardNumbers.map((n) => `#${n}`).join(', ')}`
        });
        pushFreshState('state', { reason: 'order_approved' });
        return sendJson(res, 200, { ok: true, state: buildStateForSession(auth.sess) });
      }

      // Reject order
      const rejectMatch = pathname.match(/^\/api\/admin\/orders\/([^/]+)\/reject$/);
      if (method === 'POST' && rejectMatch) {
        const orderId = decodeURIComponent(rejectMatch[1]);
        const order = db.orders.find((o) => o.id === orderId);
        if (!order) return sendJson(res, 404, { error: 'Pedido no encontrado.' });
        if (order.status !== 'pending') return sendJson(res, 400, { error: 'Este pedido ya fue procesado.' });

        const body = await readJsonBody(req);
        const now = Date.now();
        order.status = 'rejected';
        order.rejectReason = sanitizeText(body.reason, 120) || 'Pago no verificado';
        order.resolvedAt = now;
        for (const n of order.cardNumbers) {
          const rec = db.cards[String(n)];
          if (rec && rec.orderId === order.id && rec.status === 'pending') {
            db.cards[String(n)] = {
              number: n,
              status: 'available',
              ownerUserId: null,
              ownerName: null,
              ownerPhone: null,
              orderId: null,
              reservedUntil: null,
              soldAt: null,
              updatedAt: now
            };
          }
        }
        logActivity('order_rejected', `❌ Pedido rechazado de ${order.buyerName} (${order.cardNumbers.map((n) => `#${n}`).join(', ')})`);
        saveDb();
        broadcastToUser(order.userId, 'player_alert', {
          kind: 'order_rejected',
          message: `Tu solicitud (${order.cardNumbers.map((n) => `#${n}`).join(', ')}) fue rechazada: ${order.rejectReason}`
        });
        pushFreshState('state', { reason: 'order_rejected' });
        return sendJson(res, 200, { ok: true, state: buildStateForSession(auth.sess) });
      }

      // Manual card assign (direct sale / cash)
      if (method === 'POST' && pathname === '/api/admin/cards/assign') {
        const body = await readJsonBody(req);
        const cardNumbers = normalizeCardNumbers(body.cardNumbers);
        let userId = sanitizeText(body.userId || '', 60) || null;
        let buyerName = sanitizeText(body.buyerName, 30);
        let buyerPhone = sanitizePhone(body.buyerPhone);

        if (!cardNumbers.length) return sendJson(res, 400, { error: 'Indica al menos una tabla válida.' });
        if (userId && db.users[userId]) {
          buyerName = db.users[userId].name;
          buyerPhone = db.users[userId].phone;
        } else if (buyerPhone) {
          const foundUser = Object.values(db.users).find((u) => u.phone === buyerPhone);
          if (foundUser) {
            userId = foundUser.id;
            buyerName = buyerName || foundUser.name;
          }
        }
        if (!buyerName) return sendJson(res, 400, { error: 'Escribe el nombre del comprador.' });

        const conflicts = cardNumbers
          .map((n) => getCardRecord(n))
          .filter((rec) => rec.status === 'sold' || rec.status === 'pending');
        if (conflicts.length && !body.force) {
          return sendJson(res, 409, {
            error: `Estas tablas ya están asignadas o reservadas: ${conflicts.map((c) => `#${c.number} (${c.ownerName || c.status})`).join(', ')}. Libéralas primero o confirma la reasignación.`,
            requiresConfirm: 'card_conflict',
            conflicts: conflicts.map((c) => ({ number: c.number, status: c.status, ownerName: c.ownerName }))
          });
        }

        const now = Date.now();
        for (const n of cardNumbers) {
          db.cards[String(n)] = {
            number: n,
            status: 'sold',
            ownerUserId: userId,
            ownerName: buyerName,
            ownerPhone: buyerPhone || null,
            orderId: null,
            reservedUntil: null,
            soldAt: now,
            updatedAt: now
          };
        }
        logActivity('card_assigned', `🎟️ Admin asignó ${cardNumbers.map((n) => `#${n}`).join(', ')} a ${buyerName}.`);
        saveDb();
        if (userId) {
          broadcastToUser(userId, 'player_alert', {
            kind: 'order_approved',
            message: `El administrador te asignó las tablas: ${cardNumbers.map((n) => `#${n}`).join(', ')}`
          });
        }
        pushFreshState('state', { reason: 'cards_assigned' });
        return sendJson(res, 200, { ok: true, state: buildStateForSession(auth.sess) });
      }

      // Release cards back to available
      if (method === 'POST' && pathname === '/api/admin/cards/release') {
        const body = await readJsonBody(req);
        const cardNumbers = normalizeCardNumbers(body.cardNumbers);
        if (!cardNumbers.length) return sendJson(res, 400, { error: 'Selecciona al menos una tabla.' });
        const now = Date.now();
        for (const n of cardNumbers) {
          db.cards[String(n)] = {
            number: n,
            status: 'available',
            ownerUserId: null,
            ownerName: null,
            ownerPhone: null,
            orderId: null,
            reservedUntil: null,
            soldAt: null,
            updatedAt: now
          };
        }
        logActivity('card_released', `Admin liberó las tablas: ${cardNumbers.map((n) => `#${n}`).join(', ')}`);
        saveDb();
        pushFreshState('state', { reason: 'cards_released' });
        return sendJson(res, 200, { ok: true, state: buildStateForSession(auth.sess) });
      }

      // Block / Unblock cards
      if (method === 'POST' && pathname === '/api/admin/cards/block') {
        const body = await readJsonBody(req);
        const cardNumbers = normalizeCardNumbers(body.cardNumbers);
        const blocked = !!body.blocked;
        if (!cardNumbers.length) return sendJson(res, 400, { error: 'Selecciona al menos una tabla.' });
        const now = Date.now();
        for (const n of cardNumbers) {
          const rec = ensureCardRecord(n);
          if (blocked && rec.status === 'sold') continue;
          db.cards[String(n)] = {
            number: n,
            status: blocked ? 'blocked' : 'available',
            ownerUserId: null,
            ownerName: null,
            ownerPhone: null,
            orderId: null,
            reservedUntil: null,
            soldAt: null,
            updatedAt: now
          };
        }
        saveDb();
        pushFreshState('state', { reason: 'cards_blocked' });
        return sendJson(res, 200, { ok: true, state: buildStateForSession(auth.sess) });
      }

      // Controlled print cards
      if (method === 'POST' && pathname === '/api/admin/cards/print') {
        const body = await readJsonBody(req);
        const mode = ['sold', 'available', 'range'].includes(body.mode) ? body.mode : 'sold';
        let list = [];
        if (mode === 'sold') {
          for (let n = 1; n <= db.settings.totalCards; n++) {
            const rec = getCardRecord(n);
            if (rec.status === 'sold') list.push(n);
          }
        } else if (mode === 'available') {
          const start = Math.max(1, parseInt(body.start, 10) || 1);
          const count = Math.max(1, Math.min(48, parseInt(body.count, 10) || 8));
          for (let n = start; n <= db.settings.totalCards && list.length < count; n++) {
            if (getCardRecord(n).status === 'available') list.push(n);
          }
        } else {
          const start = Math.max(1, Math.min(db.settings.totalCards, parseInt(body.start, 10) || 1));
          const count = Math.max(1, Math.min(48, parseInt(body.count, 10) || 8));
          const end = Math.min(db.settings.totalCards, start + count - 1);
          for (let n = start; n <= end; n++) list.push(n);
        }

        const cards = list.map((n) => {
          const card = generateCard(db.settings.roomCode, n);
          const rec = getCardRecord(n);
          return {
            number: n,
            roomCode: db.settings.roomCode,
            verifyCode: getCardVerifyCode(db.settings.roomCode, n),
            cells: card.cells,
            status: rec.status,
            ownerName: rec.ownerName
          };
        });
        return sendJson(res, 200, { ok: true, cards });
      }

      // Anti-cheat verifier (checks BOTH numbers AND payment/ownership!)
      if (method === 'POST' && pathname === '/api/admin/verify') {
        const body = await readJsonBody(req);
        const cardNumber = parseInt(body.cardNumber, 10);
        if (!Number.isInteger(cardNumber) || cardNumber < 1 || cardNumber > db.settings.totalCards) {
          return sendJson(res, 400, { error: `Escribe un número de tabla válido (1 a ${db.settings.totalCards}).` });
        }
        const rec = getCardRecord(cardNumber);
        const card = generateCard(db.settings.roomCode, cardNumber);
        const drawnSet = new Set(db.round.drawn);
        const evalRes = evaluatePattern(
          (idx) => idx === 12 || drawnSet.has(card.cells[idx]),
          db.round.pattern,
          db.round.customMask
        );
        const missingLabels = evalRes.missingIndices.map((idx) => {
          const val = card.cells[idx];
          return `${getLetterForNumber(val)}-${val}`;
        });
        return sendJson(res, 200, {
          ok: true,
          verification: {
            cardNumber,
            roomCode: db.settings.roomCode,
            verifyCode: getCardVerifyCode(db.settings.roomCode, cardNumber),
            cells: card.cells,
            status: rec.status,
            ownerName: rec.ownerName,
            ownerPhone: rec.ownerPhone,
            ownerUserId: rec.ownerUserId,
            pattern: db.round.pattern,
            patternLabel: PATTERN_LABELS[db.round.pattern],
            numbersMatch: evalRes.won && db.round.drawn.length > 0,
            isPaid: rec.status === 'sold',
            isOfficialWinner: evalRes.won && db.round.drawn.length > 0 && rec.status === 'sold',
            highlight: evalRes.highlight,
            missingIndices: evalRes.missingIndices,
            missingLabels,
            drawn: db.round.drawn
          }
        });
      }

      // Confirm ALL pending Bingo claims at once (tie handler)
      if (method === 'POST' && pathname === '/api/admin/claims/confirm-all') {
        const body = await readJsonBody(req);
        const roundWinnerError = getRoundWinnerError(db.round.number, db.settings.roomCode);
        if (roundWinnerError) {
          return sendJson(res, 409, { error: roundWinnerError });
        }
        const pending = db.claims.filter(
          (c) => c.status === 'pending' && c.roundNumber === db.round.number && c.roomCode === db.settings.roomCode
        );
        if (!pending.length) {
          return sendJson(res, 404, { error: 'No hay reclamos pendientes en la ronda actual.' });
        }
        const prize = sanitizeText(body.prize, 60);
        const now = Date.now();
        stopAutoDraw(false);

        const createdWinners = [];
        for (const claim of pending) {
          claim.status = 'confirmed';
          claim.resolvedAt = now;
          const dupWin = db.winners.find(
            (x) => x.roundNumber === claim.roundNumber && x.roomCode === claim.roomCode && x.cardNumber === claim.cardNumber
          );
          if (dupWin) {
            if (!createdWinners.some((w) => w.id === dupWin.id)) createdWinners.push(dupWin);
            continue;
          }
          const winner = {
            id: uid('win'),
            roundNumber: claim.roundNumber,
            roomCode: claim.roomCode,
            cardNumber: claim.cardNumber,
            userId: claim.userId || null,
            name: claim.playerName,
            avatar: claim.avatar || '🏆',
            pattern: claim.pattern,
            prize,
            drawnCount: claim.drawnCount,
            source: claim.source === 'auto' ? 'auto' : 'online',
            createdAt: now
          };
          db.winners.unshift(winner);
          createdWinners.push(winner);
        }

        db.round.locked = true;
        db.round.status = 'finished';
        db.round.lockReason = 'winner_announced';
        db.round.autoWinners = createdWinners.map((w) => ({
          cardNumber: w.cardNumber,
          ownerUserId: w.userId || null,
          name: w.name,
          avatar: w.avatar,
          pattern: w.pattern,
          drawnCount: w.drawnCount
        }));
        db.round.updatedAt = now;

        const summary = createdWinners.map((w) => `${w.avatar} ${w.name} (#${w.cardNumber})`).join(', ');
        logActivity('winner', `🏆 ¡${createdWinners.length > 1 ? 'EMPATE CONFIRMADO' : 'GANADOR OFICIAL'}! ${summary}.`);
        saveDb();
        broadcastAll('winner_announced', {
          winner: createdWinners[0],
          winners: createdWinners,
          auto: false
        });
        pushFreshState('state', { reason: 'winner_confirmed' });
        return sendJson(res, 200, { ok: true, winners: createdWinners, state: buildStateForSession(auth.sess) });
      }

      // Confirm Bingo claim
      const confirmClaimMatch = pathname.match(/^\/api\/admin\/claims\/([^/]+)\/confirm$/);
      if (method === 'POST' && confirmClaimMatch) {
        const claimId = decodeURIComponent(confirmClaimMatch[1]);
        const body = await readJsonBody(req);
        // Re-validate AFTER the body read so two concurrent requests cannot both pass.
        const claim = db.claims.find((c) => c.id === claimId);
        if (!claim || claim.status !== 'pending') {
          return sendJson(res, 404, { error: 'Reclamo pendiente no encontrado.' });
        }
        const roundWinnerError = getRoundWinnerError(claim.roundNumber, claim.roomCode);
        if (roundWinnerError) {
          return sendJson(res, 409, { error: roundWinnerError });
        }
        const prize = sanitizeText(body.prize, 60);
        const now = Date.now();
        claim.status = 'confirmed';
        claim.resolvedAt = now;
        stopAutoDraw(false);

        const winner = {
          id: uid('win'),
          roundNumber: claim.roundNumber,
          roomCode: claim.roomCode,
          cardNumber: claim.cardNumber,
          userId: claim.userId || null,
          name: claim.playerName,
          avatar: claim.avatar || '🏆',
          pattern: claim.pattern,
          prize,
          drawnCount: claim.drawnCount,
          source: claim.source === 'auto' ? 'auto' : 'online',
          createdAt: now
        };
        db.winners.unshift(winner);
        if (claim.roundNumber === db.round.number) {
          db.round.locked = true;
          db.round.status = 'finished';
          db.round.lockReason = 'winner_announced';
          const roundConfirmed = db.winners
            .filter((w) => w.roundNumber === db.round.number && w.roomCode === db.settings.roomCode)
            .map((w) => ({
              cardNumber: w.cardNumber,
              ownerUserId: w.userId || null,
              name: w.name,
              avatar: w.avatar,
              pattern: w.pattern,
              drawnCount: w.drawnCount
            }));
          db.round.autoWinners = roundConfirmed.length ? roundConfirmed : [{
            cardNumber: winner.cardNumber,
            ownerUserId: winner.userId || null,
            name: winner.name,
            avatar: winner.avatar,
            pattern: winner.pattern,
            drawnCount: winner.drawnCount
          }];
          db.round.updatedAt = now;
        }
        logActivity('winner', `🏆 ¡GANADOR OFICIAL! ${winner.avatar} ${winner.name} con Tabla #${winner.cardNumber} (${PATTERN_LABELS[winner.pattern]}).`);
        saveDb();
        broadcastAll('winner_announced', { winner, winners: [winner] });
        pushFreshState('state', { reason: 'winner_confirmed' });
        return sendJson(res, 200, { ok: true, winner, state: buildStateForSession(auth.sess) });
      }

      // Reject Bingo claim
      const rejectClaimMatch = pathname.match(/^\/api\/admin\/claims\/([^/]+)\/reject$/);
      if (method === 'POST' && rejectClaimMatch) {
        const claimId = decodeURIComponent(rejectClaimMatch[1]);
        const claim = db.claims.find((c) => c.id === claimId);
        if (!claim || claim.status !== 'pending') {
          return sendJson(res, 404, { error: 'Reclamo pendiente no encontrado.' });
        }
        const body = await readJsonBody(req);
        claim.status = 'rejected';
        claim.rejectReason = sanitizeText(body.reason, 100) || 'No validado por el administrador';
        claim.resolvedAt = Date.now();
        if (claim.roundNumber === db.round.number) {
          const ignored = new Set(Array.isArray(db.round.ignoredCards) ? db.round.ignoredCards : []);
          ignored.add(claim.cardNumber);
          db.round.ignoredCards = Array.from(ignored);
          if (Array.isArray(db.round.autoWinners)) {
            db.round.autoWinners = db.round.autoWinners.filter((w) => w.cardNumber !== claim.cardNumber);
          }
          db.round.updatedAt = Date.now();
        }
        saveDb();
        if (claim.userId) {
          broadcastToUser(claim.userId, 'player_alert', {
            kind: 'claim_rejected',
            message: `Tu reclamo de Tabla #${claim.cardNumber} fue rechazado: ${claim.rejectReason}`
          });
        }
        pushFreshState('state', { reason: 'claim_rejected' });
        return sendJson(res, 200, { ok: true, state: buildStateForSession(auth.sess) });
      }

      // Winners CRUD
      if (method === 'POST' && pathname === '/api/admin/winners') {
        const body = await readJsonBody(req);
        const roundWinnerError = getRoundWinnerError(db.round.number, db.settings.roomCode);
        if (roundWinnerError) {
          return sendJson(res, 409, { error: roundWinnerError });
        }
        const name = sanitizeText(body.name, 30);
        if (!name) return sendJson(res, 400, { error: 'Escribe el nombre del ganador.' });
        const cardNumber = parseInt(body.cardNumber, 10) || 0;
        const winner = {
          id: uid('win'),
          roundNumber: db.round.number,
          roomCode: db.settings.roomCode,
          cardNumber,
          userId: null,
          name,
          avatar: AVATARS.includes(body.avatar) ? body.avatar : '🏆',
          pattern: db.round.pattern,
          prize: sanitizeText(body.prize, 60),
          drawnCount: db.round.drawn.length,
          source: 'manual',
          createdAt: Date.now()
        };
        db.winners.unshift(winner);
        stopAutoDraw(false);
        db.round.locked = true;
        db.round.status = 'finished';
        db.round.lockReason = 'winner_announced';
        db.round.autoWinners = [{
          cardNumber: winner.cardNumber || null,
          ownerUserId: null,
          name: winner.name,
          avatar: winner.avatar,
          pattern: winner.pattern,
          drawnCount: winner.drawnCount
        }];
        db.round.updatedAt = Date.now();
        logActivity('winner', `🏆 Ganador registrado: ${winner.avatar} ${winner.name}${cardNumber ? ` (Tabla #${cardNumber})` : ''}.`);
        saveDb();
        broadcastAll('winner_announced', { winner, winners: [winner], auto: false });
        pushFreshState('state', { reason: 'winner_added' });
        return sendJson(res, 201, { ok: true, winner, state: buildStateForSession(auth.sess) });
      }

      const winMatch = pathname.match(/^\/api\/admin\/winners\/([^/]+)$/);
      if (method === 'DELETE' && winMatch) {
        const winId = decodeURIComponent(winMatch[1]);
        db.winners = db.winners.filter((w) => w.id !== winId);
        saveDb();
        pushFreshState('state', { reason: 'winner_deleted' });
        return sendJson(res, 200, { ok: true, state: buildStateForSession(auth.sess) });
      }

      if (method === 'POST' && pathname === '/api/admin/winners/clear') {
        db.winners = [];
        saveDb();
        pushFreshState('state', { reason: 'winners_cleared' });
        return sendJson(res, 200, { ok: true, state: buildStateForSession(auth.sess) });
      }

      if (method === 'GET' && pathname === '/api/admin/winners/csv') {
        const header = 'ID,Fecha,Ronda,Partida,Tabla,Ganador,Figura,Premio,BolasCantadas,Origen';
        const rows = db.winners.map((w) =>
          [
            w.id,
            new Date(w.createdAt).toISOString(),
            w.roundNumber,
            w.roomCode,
            w.cardNumber || '',
            `"${String(w.name || '').replace(/"/g, '""')}"`,
            `"${(PATTERN_LABELS[w.pattern] || w.pattern).replace(/"/g, '""')}"`,
            `"${String(w.prize || '').replace(/"/g, '""')}"`,
            w.drawnCount || 0,
            w.source || 'online'
          ].join(',')
        );
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="ganadores-${db.settings.roomCode}.csv"`
        });
        return res.end('\uFEFF' + [header, ...rows].join('\n'));
      }

      // Kick online player session
      const kickMatch = pathname.match(/^\/api\/admin\/players\/([^/]+)\/kick$/);
      if (method === 'POST' && kickMatch) {
        const targetUserId = decodeURIComponent(kickMatch[1]);
        for (const [tok, sess] of Object.entries(db.sessions)) {
          if (sess.role === 'player' && sess.userId === targetUserId) {
            delete db.sessions[tok];
          }
        }
        for (const c of clients.values()) {
          if (c.role === 'player' && c.userId === targetUserId) {
            sendSse(c.res, 'kicked', { message: 'Tu sesión fue cerrada por el administrador.' });
            c.token = null;
            c.role = 'guest';
            c.userId = null;
          }
        }
        const u = db.users[targetUserId];
        if (u) logActivity('kick', `Admin desconectó a ${u.name}.`);
        saveDb();
        broadcastPresence();
        pushFreshState('state', { reason: 'player_kicked' });
        return sendJson(res, 200, { ok: true, state: buildStateForSession(auth.sess) });
      }

      // Reset player PIN
      const resetPinMatch = pathname.match(/^\/api\/admin\/players\/([^/]+)\/reset-pin$/);
      if (method === 'POST' && resetPinMatch) {
        const targetUserId = decodeURIComponent(resetPinMatch[1]);
        const u = db.users[targetUserId];
        if (!u) return sendJson(res, 404, { error: 'Usuario no encontrado.' });
        const body = await readJsonBody(req);
        const newPin = String(body.newPin || '').trim();
        if (!/^\d{4,8}$/.test(newPin)) {
          return sendJson(res, 400, { error: 'El PIN debe tener entre 4 y 8 dígitos.' });
        }
        const salt = crypto.randomBytes(16).toString('hex');
        u.pinSalt = salt;
        u.pinHash = hashSecret(newPin, salt);
        logActivity('security', `Admin restableció el PIN de ${u.name}.`);
        saveDb();
        return sendJson(res, 200, { ok: true });
      }
    }

    return sendJson(res, 404, { error: 'Ruta API no encontrada.' });
  } catch (err) {
    if (err.message === 'PAYLOAD_TOO_LARGE') return sendJson(res, 413, { error: 'Solicitud demasiado grande.' });
    if (err.message === 'INVALID_JSON') return sendJson(res, 400, { error: 'JSON inválido.' });
    console.error('API Error:', err);
    return sendJson(res, 500, { error: 'Error interno del servidor.' });
  }
}

/* ============================================================
   SERVER BOOT
   ============================================================ */
setInterval(releaseExpiredReservations, 30 * 1000);

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  if (urlObj.pathname.startsWith('/api/')) {
    return handleApi(req, res, urlObj);
  }
  return serveStatic(req, res, urlObj.pathname);
});

server.listen(PORT, HOST, () => {
  console.log('=======================================================');
  console.log(`${db.settings.appTitle} — Servidor en línea`);
  console.log(`🌐 Escuchando en: http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(`💾 Datos persistentes en: ${DB_PATH}`);
  if (db.security.isDefaultPin) {
    console.log('🔐 PIN inicial de Admin activo: 2412 (cámbialo en Ajustes o con ADMIN_PIN)');
  } else {
    console.log('🔐 PIN de Admin personalizado activo');
  }
  console.log('=======================================================');
});

function shutdown(signal) {
  console.log(`Recibido ${signal}, guardando datos y cerrando servidor…`);
  stopAutoDraw();
  try { saveDb(); } catch { /* ignore */ }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
