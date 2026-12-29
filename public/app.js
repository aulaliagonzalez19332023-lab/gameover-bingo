(() => {
  'use strict';

  /* ============================================================
     CONSTANTS & GAME DATA
     ============================================================ */
  const LETTERS = ['B', 'I', 'N', 'G', 'O'];
  const LETTER_COLORS = {
    B: '#c81e1e',
    I: '#15803d',
    N: '#b45309',
    G: '#9f1239',
    O: '#0f766e'
  };

  const TOKEN_STYLES = {
    dot: { html: '<div class="token-dot"></div>' },
    star: { html: '<div class="token-emoji">⭐</div>' },
    check: { html: '<div class="token-emoji">✔️</div>' },
    diamond: { html: '<div class="token-emoji">🔷</div>' }
  };

  const PATTERN_MASKS = {
    blackout: Array.from({ length: 25 }, (_, i) => i),
    corners: [0, 4, 20, 24],
    letterL: [0, 5, 10, 15, 20, 21, 22, 23, 24],
    letterX: [0, 6, 12, 18, 24, 4, 8, 16, 20],
    heart: [1, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 18, 22]
  };

  const PATTERN_LABELS = {
    blackout: 'Cartón Lleno',
    line: '1 Línea (H / V / D)',
    corners: 'Las 4 Esquinas',
    letterL: 'Letra L',
    letterX: 'Letra X',
    heart: 'Corazón ❤️',
    custom: 'Personalizado'
  };

  const CALLOUT_PHRASES = {
    1: '¡El primero de la noche!',
    2: '¡Los dos patitos!',
    3: '¡Tres en línea!',
    4: '¡Cuatro esquinas!',
    5: '¡Cinco de la suerte!',
    7: '¡Siete tiene el dado!',
    8: '¡Ocho en el cartón!',
    10: '¡La mesa puesta!',
    12: '¡La docena!',
    13: '¡La suerte te acompaña!',
    15: '¡La niña bonita!',
    18: '¡Ya casi es mayor de edad!',
    20: '¡Veinte al tablero!',
    22: '¡Dos veces once!',
    24: '¡Veinticuatro en juego!',
    25: '¡Veinticinco en el cartón!',
    28: '¡Cuenta regresiva!',
    31: '¡A mitad del bombo!',
    33: '¡Sigue la fiesta del bingo!',
    44: '¡Las cuatro esquinas llenas!',
    50: '¡Medio camino del bombo!',
    55: '¡Par de cincos!',
    60: '¡Casi al final!',
    66: '¡Doble sonrisa!',
    69: '¡Voltea el cartón!',
    74: '¡A un paso del último!',
    75: '¡El último número del bombo!'
  };

  const VOICE_STYLES = {
    warm: { rate: 0.94, pitch: 1.08 },
    classic: { rate: 0.98, pitch: 1.0 },
    lively: { rate: 1.05, pitch: 1.14 },
    calm: { rate: 0.84, pitch: 1.02 },
    deep: { rate: 0.92, pitch: 0.86 }
  };

  const TAB_LABELS = {
    shop: 'Tienda',
    cards: 'Mis Tablas',
    orders: 'Mis Compras',
    winners: 'Ganadores',
    caller: 'Cantador',
    sales: 'Ventas',
    online: 'En Línea',
    settings: 'Ajustes'
  };

  const AUTO_WIN_MODE_DESC = {
    pause: 'Detiene el bombo, bloquea la ronda y te avisa para confirmar o resolver empates.',
    announce: 'Detiene el bombo, bloquea la ronda y anuncia el ganador al instante con confeti y fanfarria.',
    off: 'No detiene el bombo automáticamente; los jugadores deben pulsar ¡BINGO! y tú verificas.'
  };

  /* ============================================================
     CLIENT SESSION & LOCAL PREFS
     ============================================================ */
  const TOKEN_KEY = 'gameover_bingo_token_v2';
  const CLIENT_ID_KEY = 'gameover_bingo_client_v2';
  const PREFS_KEY = 'gameover_bingo_prefs_v2';

  function loadStoredToken() {
    try {
      return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY) || '';
    } catch {
      return '';
    }
  }
  function saveStoredToken(val) {
    try {
      if (val) localStorage.setItem(TOKEN_KEY, val);
      else localStorage.removeItem(TOKEN_KEY);
    } catch { /* ignore */ }
    try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
  }

  let token = loadStoredToken();
  let clientId = sessionStorage.getItem(CLIENT_ID_KEY);
  if (!clientId) {
    clientId = `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    sessionStorage.setItem(CLIENT_ID_KEY, clientId);
  }

  let prefs = { soundOn: true, voiceOn: true, voiceName: '', voiceStyle: 'warm' };
  try {
    prefs = { ...prefs, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') };
  } catch { /* ignore */ }
  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* ignore */ }
  }

  let appState = null;
  let sse = null;
  let playerTab = 'shop';
  let adminTab = 'caller';
  let shopFilter = 'all';
  let shopSearch = '';
  let shopSelected = new Set();
  let adminSelected = new Set();
  let regAvatar = '😀';
  let lastOneAwayCards = new Set();
  let lastDrawnCount = 0;
  let winnerNoticeKey = '';
  let winnerNoticeMinimized = false;
  let winnerNoticeDismissed = false;
  let lastCelebratedWinnerKey = '';

  /* ============================================================
     HELPERS
     ============================================================ */
  const $ = (id) => document.getElementById(id);

  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, (m) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[m]));
  }

  function getLetter(n) {
    if (n <= 15) return 'B';
    if (n <= 30) return 'I';
    if (n <= 45) return 'N';
    if (n <= 60) return 'G';
    return 'O';
  }

  function money(amount, currency) {
    const cur = currency || appState?.settings?.currency || '$';
    return `${cur}${Number(amount || 0).toFixed(2)}`;
  }

  function timeAgo(ts) {
    if (!ts) return '—';
    const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (sec < 10) return 'ahora';
    if (sec < 60) return `hace ${sec}s`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `hace ${min}m`;
    const hr = Math.floor(min / 60);
    return `hace ${hr}h`;
  }

  function showToast(msg, isErr = false) {
    const box = $('toast-container');
    const el = document.createElement('div');
    el.className = `toast ${isErr ? 'err' : ''}`;
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 3200);
  }

  function openModal({ title, bodyHtml, actions = [] }) {
    $('modal-title').textContent = title;
    $('modal-body').innerHTML = bodyHtml;
    const actEl = $('modal-actions');
    actEl.innerHTML = '';
    actions.forEach((a) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn ${a.cls || ''}`;
      b.textContent = a.label;
      b.onclick = async () => {
        if (a.onClick) {
          const keep = await a.onClick();
          if (keep === false) return;
        }
        if (!a.keepOpen) closeModal();
      };
      actEl.appendChild(b);
    });
    $('modal-backdrop').classList.add('open');
  }

  function closeModal() {
    $('modal-backdrop').classList.remove('open');
  }

  $('modal-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });

  function openWhatsApp(text, phone = '') {
    const cleanPhone = String(phone || '').replace(/[^\d]/g, '');
    const url = cleanPhone
      ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(text)}`
      : `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  async function copyText(text, successMsg = '✅ Copiado al portapapeles.') {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      showToast(successMsg);
    } catch {
      showToast('No se pudo copiar automáticamente. Selecciónalo y cópialo.', true);
    }
  }

  async function api(url, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (opts.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(url, {
      ...opts,
      headers,
      body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Error ${res.status}`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function setToken(newToken) {
    token = newToken || '';
    saveStoredToken(token);
    connectSse();
  }

  /* ============================================================
     AUDIO & SPEECH SYNTHESIS
     ============================================================ */
  let audioCtx = null;
  function ensureAudio() {
    if (!prefs.soundOn) return null;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      return audioCtx;
    } catch { return null; }
  }
  function playTone(freq, duration, type = 'sine', vol = 0.12, delay = 0) {
    const ctx = ensureAudio();
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(vol, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + duration + 0.03);
  }
  const playBallPop = () => { playTone(660, 0.14, 'triangle', 0.14, 0); playTone(990, 0.24, 'sine', 0.12, 0.06); };
  const playChipTap = () => playTone(560, 0.06, 'sine', 0.09, 0);
  const playAlert = () => { playTone(880, 0.16, 'triangle', 0.13, 0); playTone(1174, 0.22, 'triangle', 0.14, 0.12); };
  const playOneAway = () => { playTone(1046.5, 0.2, 'sine', 0.1, 0); playTone(1568, 0.28, 'sine', 0.11, 0.14); };
  function playFanfare() {
    [
      [659, 0.14, 0], [659, 0.14, 0.16], [659, 0.24, 0.32],
      [659, 0.14, 0.6], [784, 0.14, 0.76], [523, 0.18, 0.92],
      [587, 0.14, 1.12], [659, 0.45, 1.28]
    ].forEach(([f, d, t]) => playTone(f, d, 'triangle', 0.15, t));
  }

  const speechSupported = () => 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function';
  let speechRunId = 0;
  let speechWaiters = [];
  let voiceStatusText = '';
  let speechUnlocked = false;
  let speechUnlockPending = false;
  let lastSpeechUnlockAt = 0;
  let lastSpeechFallbackAt = 0;
  let lastSpeechNoticeAt = 0;
  const speechTracks = []; // utterances encoladas para vigilar la cola de speechSynthesis
  let speechWatchdogTimer = null;

  function setVoiceStatus(msg, isError = false) {
    voiceStatusText = msg || '';
    const el = $('voice-status');
    if (el) {
      el.textContent = voiceStatusText || 'Voz lista.';
      el.classList.toggle('warn', isError);
    }
  }

  function getAllVoices() {
    if (!speechSupported()) return [];
    try { return window.speechSynthesis.getVoices() || []; } catch { return []; }
  }
  function getSavedVoiceName() {
    return prefs.voiceName || appState?.settings?.voiceName || '';
  }
  function getSpanishVoices() {
    const all = getAllVoices();
    return all
      .filter((v) => /^es/i.test(v.lang || '') || /spanish|español/i.test(v.name || ''))
      .sort((a, b) => {
        const score = (v) => (/natural|neural/i.test(v.name) ? 100 : 0) + (/google/i.test(v.name) ? 40 : 0);
        return score(b) - score(a);
      });
  }
  function pickSpanishVoice(voices) {
    const list = voices || getSpanishVoices();
    const saved = getSavedVoiceName();
    return list.find((v) => v.name === saved) || list[0] || null;
  }
  // Usa la voz guardada si existe en este dispositivo; si no, la primera en español;
  // si no hay voces en español, la voz por defecto del dispositivo.
  function pickPreferredVoice(voices) {
    const all = Array.isArray(voices) ? voices : getAllVoices();
    const saved = getSavedVoiceName();
    if (saved) {
      const savedVoice = all.find((v) => v.name === saved);
      if (savedVoice) return savedVoice;
    }
    const spanish = getSpanishVoices();
    if (spanish.length) return spanish[0];
    return all.find((v) => v.default) || all[0] || null;
  }
  function populateVoices() {
    const sel = $('admin-voice-select');
    const list = getSpanishVoices();
    const all = getAllVoices();
    if (sel) {
      sel.innerHTML = '<option value="">Automática (mejor voz)</option>';
      list.forEach((v) => {
        const o = document.createElement('option');
        o.value = v.name;
        o.textContent = `${v.name} (${v.lang})`;
        sel.appendChild(o);
      });
      const saved = getSavedVoiceName();
      if (list.some((v) => v.name === saved)) sel.value = saved;
    }
    if (list.length) {
      setVoiceStatus(`Voz en español lista: ${list[0].name}`);
    } else if (all.length) {
      setVoiceStatus('Sin voces en español. Se usará la voz por defecto del dispositivo.', true);
    } else if (speechSupported()) {
      setVoiceStatus('Buscando voces del dispositivo…');
    }
    const waiters = speechWaiters.splice(0);
    waiters.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
  }
  function bindSpeechVoices() {
    if (!speechSupported()) {
      setVoiceStatus('Este navegador no tiene voz. Se usará sonido de aviso.', true);
      console.warn('[TTS] speechSynthesis no está disponible en este navegador.');
      return;
    }
    const synth = window.speechSynthesis;
    const handler = () => populateVoices();
    try { synth.addEventListener?.('voiceschanged', handler); } catch { /* ignore */ }
    // Android Chrome a veces solo dispara onvoiceschanged.
    try {
      const prev = synth.onvoiceschanged;
      synth.onvoiceschanged = (ev) => { handler(); if (typeof prev === 'function') prev.call(synth, ev); };
    } catch { /* ignore */ }
    populateVoices();
    // En Android las voces pueden tardar en cargar. Reintenta sin bloquear el juego.
    setTimeout(populateVoices, 300);
    setTimeout(() => {
      populateVoices();
      if (!getAllVoices().length) {
        console.warn('[TTS] No se encontraron voces TTS en este dispositivo. Se usará sonido de aviso.');
        setVoiceStatus('No se encontraron voces en este dispositivo. Se usará sonido de aviso.', true);
      }
    }, 1500);
  }

  function makeUtterance(text, voice) {
    const u = new SpeechSynthesisUtterance(text);
    const st = VOICE_STYLES[prefs.voiceStyle] || VOICE_STYLES.warm;
    u.rate = st.rate;
    u.pitch = st.pitch;
    if (voice) { u.voice = voice; u.lang = voice.lang || 'es-MX'; }
    else u.lang = 'es-MX';
    return u;
  }

  function estimateSpeechMs(text) {
    const st = VOICE_STYLES[prefs.voiceStyle] || VOICE_STYLES.warm;
    const rate = st.rate || 1;
    return 1800 + Math.ceil((String(text || '').length * 120) / rate);
  }

  function describeSpeechState() {
    const synth = speechSupported() ? window.speechSynthesis : null;
    return {
      speaking: !!(synth && synth.speaking),
      pending: !!(synth && synth.pending),
      paused: !!(synth && synth.paused),
      unlocked: speechUnlocked,
      role: appState?.role || 'guest',
      soundOn: prefs.soundOn,
      voiceOn: prefs.voiceOn,
      voices: getAllVoices().length,
      tracked: speechTracks.length
    };
  }

  function hookSpeechEvent(u, name, fn) {
    const prev = u[name];
    u[name] = function (ev) {
      try { fn(ev); } catch { /* ignore */ }
      if (typeof prev === 'function') prev.call(this, ev);
    };
  }

  function trackSpeechUtterance(u, { text, label = 'speak', runId = null, retry = null }) {
    const entry = {
      text,
      label,
      runId,
      retry,
      expectedMs: estimateSpeechMs(text),
      enqueuedAt: Date.now(),
      startedAt: 0,
      started: false,
      ended: false
    };
    speechTracks.push(entry);
    const finish = () => {
      if (entry.ended) return;
      entry.ended = true;
      const i = speechTracks.indexOf(entry);
      if (i >= 0) speechTracks.splice(i, 1);
      if (!speechTracks.length) {
        clearTimeout(speechWatchdogTimer);
        speechWatchdogTimer = null;
      }
    };
    hookSpeechEvent(u, 'onstart', () => {
      entry.started = true;
      entry.startedAt = Date.now();
      console.info(`[TTS] onstart (${label})`, {
        text: String(text).slice(0, 80),
        esperaMs: entry.startedAt - entry.enqueuedAt,
        ...describeSpeechState()
      });
    });
    hookSpeechEvent(u, 'onend', () => {
      console.info(`[TTS] onend (${label})`, { text: String(text).slice(0, 80), ...describeSpeechState() });
      finish();
    });
    hookSpeechEvent(u, 'onerror', finish);
    scheduleSpeechWatchdog();
    return entry;
  }

  function clearSpeechTracking() {
    while (speechTracks.length) {
      speechTracks.pop().ended = true;
    }
    clearTimeout(speechWatchdogTimer);
    speechWatchdogTimer = null;
  }

  function scheduleSpeechWatchdog(ms = 1000) {
    if (speechWatchdogTimer || !speechTracks.length) return;
    speechWatchdogTimer = setTimeout(checkSpeechWatchdog, ms);
  }

  // Si la cola de speechSynthesis se queda colgada (típico en Android tras el desbloqueo),
  // reinicia el motor con pause/cancel/resume y reintenta una sola vez la última frase pedida.
  function checkSpeechWatchdog() {
    speechWatchdogTimer = null;
    if (!speechTracks.length || !speechSupported()) return;
    const synth = window.speechSynthesis;
    const now = Date.now();
    const active = speechTracks.find((e) => e.started);
    const head = active || speechTracks[0];
    const elapsed = now - (head.started ? head.startedAt : head.enqueuedAt);
    const busy = synth.speaking || synth.pending || synth.paused;
    // Margen amplio para no cortar frases largas que sí avanzan.
    const limit = head.expectedMs + (head.started ? 3500 : 8000);
    const stuck = !!synth.paused || elapsed > limit;
    if (stuck && (busy || !head.started)) {
      console.warn('[TTS] Cola de voz trabada; reinicio el motor.', {
        label: head.label,
        elapsedMs: elapsed,
        limitMs: limit,
        ...describeSpeechState()
      });
      setVoiceStatus('La voz se trabó. Reintentando…', true);
      recoverSpeechQueue();
      return;
    }
    scheduleSpeechWatchdog(1000);
  }

  function recoverSpeechQueue() {
    if (!speechSupported()) return;
    const synth = window.speechSynthesis;
    // Solo se reintenta la última frase pedida, y una única vez.
    const retryEntries = speechTracks.filter((e) => !e.ended && e.retry);
    const retryEntry = retryEntries.length ? retryEntries[retryEntries.length - 1] : null;
    const retry = retryEntry ? retryEntry.retry : null;
    if (retryEntry) retryEntry.retry = null;
    clearSpeechTracking();
    try {
      if (typeof synth.pause === 'function') synth.pause();
      synth.cancel();
      if (typeof synth.resume === 'function') synth.resume();
    } catch (e) {
      console.warn('[TTS] Error al reiniciar la cola de voz:', e);
    }
    if (retry) {
      setTimeout(() => {
        if (retryEntry.runId !== null && retryEntry.runId !== speechRunId) return;
        console.info('[TTS] Reintento corto tras recuperar la cola.');
        try { retry(); } catch (e) { console.warn('[TTS] Error en el reintento de voz:', e); }
      }, 180);
    }
  }

  const handleUtteranceError = (ev, text = '') => {
    const code = ev?.error || 'unknown';
    if (code === 'interrupted' || code === 'canceled') return;
    console.warn('[TTS] Error de voz:', code, { text: String(text).slice(0, 80), ...describeSpeechState() });
    if (code === 'not-allowed') {
      speechUnlocked = false;
      speechFallback('El navegador bloqueó la voz. Toca la pantalla o el botón 🔊 para activarla.');
    } else if (code === 'voice-unavailable' || code === 'language-unavailable') {
      speechFallback('La voz del dispositivo no está disponible.');
    } else if (code === 'synthesis-unavailable' || code === 'synthesis-failed') {
      speechFallback('La voz TTS no está disponible en este dispositivo.');
    } else {
      speechFallback('La voz falló en este navegador.');
    }
  };

  function notifySpeechIssue(msg) {
    console.warn('[TTS]', msg);
    setVoiceStatus(msg, true);
    const now = Date.now();
    if (now - lastSpeechNoticeAt < 12000) return;
    lastSpeechNoticeAt = now;
    showToast(`🔇 ${msg}`, true);
  }

  // Debe llamarse dentro de un clic/tap real para desbloquear el motor de voz en móviles.
  // Ejecuta un utterance corto y, si se pide, una frase de prueba en el mismo gesto.
  function unlockSpeech(testPhrase = '') {
    if (!speechSupported()) return false;
    const synth = window.speechSynthesis;
    try {
      const voice = pickPreferredVoice();
      // Texto real y volumen muy bajo: algunos móviles ignoran utterances vacíos o con volumen 0.
      const silent = new SpeechSynthesisUtterance('a');
      silent.volume = 0.01;
      silent.rate = 1;
      if (voice) { silent.voice = voice; silent.lang = voice.lang || 'es-MX'; }
      else silent.lang = 'es-MX';
      let started = false;
      const unlockTimer = setTimeout(() => {
        if (started) return;
        speechUnlockPending = false;
        // Algunos WebViews aceptan el utterance pero no emiten onstart.
        if (synth.speaking || synth.pending) {
          speechUnlocked = true;
          setVoiceStatus(voice ? `Voz activa: ${voice.name}` : 'Voz del dispositivo activa.');
          return;
        }
        speechUnlocked = false;
        if (!testPhrase) {
          notifySpeechIssue('La voz aún no está activa. Toca de nuevo la pantalla o el botón 🔊.');
        } else {
          console.warn('[TTS] La voz de prueba no inició en este dispositivo.');
        }
      }, 1500);
      const markUnlocked = () => {
        started = true;
        clearTimeout(unlockTimer);
        speechUnlocked = true;
        speechUnlockPending = false;
        setVoiceStatus(voice ? `Voz activa: ${voice.name}` : 'Voz del dispositivo activa.');
      };
      silent.onstart = markUnlocked;
      silent.onend = markUnlocked;
      silent.onerror = (ev) => {
        const code = ev?.error || '';
        if (code === 'interrupted' || code === 'canceled') return;
        clearTimeout(unlockTimer);
        speechUnlockPending = false;
        speechUnlocked = false;
        console.warn('[TTS] No se pudo desbloquear la voz:', code || 'unknown', describeSpeechState());
        if (code === 'not-allowed' && !testPhrase) {
          notifySpeechIssue('El navegador bloqueó la voz. Toca de nuevo la pantalla o el botón 🔊.');
        }
      };
      trackSpeechUtterance(silent, { text: 'a', label: 'unlock-silent' });
      lastSpeechUnlockAt = Date.now();
      speechUnlockPending = true;
      if (synth.paused) synth.resume();
      console.info('[TTS] Desbloqueo de voz:', { testPhrase, voice: voice?.name || 'default', ...describeSpeechState() });
      synth.speak(silent);
      if (testPhrase) {
        const u = makeUtterance(testPhrase, voice);
        u.onstart = markUnlocked;
        u.onerror = (ev) => {
          console.warn('[TTS] onerror en frase de desbloqueo:', ev?.error || 'unknown', describeSpeechState());
          handleUtteranceError(ev, testPhrase);
        };
        trackSpeechUtterance(u, { text: testPhrase, label: 'unlock-test' });
        synth.speak(u);
      }
      if (synth.paused) synth.resume();
      setVoiceStatus(voice ? `Activando voz: ${voice.name}…` : 'Activando la voz del dispositivo…');
      return true;
    } catch (e) {
      speechUnlockPending = false;
      console.warn('[TTS] Error al desbloquear la voz:', e);
      return false;
    }
  }

  function bindSpeechUnlockOnGesture() {
    if (!speechSupported()) return;
    const onGesture = () => {
      if (!prefs.soundOn || speechUnlocked) return;
      // touchend y click llegan casi juntos en móvil: evitar encolar dos desbloqueos.
      if (Date.now() - lastSpeechUnlockAt < 900) return;
      unlockSpeech('');
    };
    ['touchend', 'click'].forEach((evt) => {
      document.addEventListener(evt, onGesture, { passive: true, capture: true });
    });
  }

  function speechFallback(reason) {
    console.warn('[TTS]', reason);
    setVoiceStatus(`${reason} Se usará sonido de aviso.`, true);
    const now = Date.now();
    if (now - lastSpeechFallbackAt < 10000) return;
    lastSpeechFallbackAt = now;
    playAlert();
    showToast(`🔇 ${reason}`, true);
  }

  function waitForVoices(cb, timeoutMs = 1400) {
    if (!speechSupported()) { cb([]); return; }
    const immediate = getAllVoices();
    if (immediate.length) { cb(immediate); return; }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      const i = speechWaiters.indexOf(finish);
      if (i >= 0) speechWaiters.splice(i, 1);
      cb(getAllVoices());
    };
    speechWaiters.push(finish);
    setTimeout(finish, timeoutMs);
  }

  function speak(text, force = false, delayMs = 160, attempt = 0) {
    if (!force && (!prefs.soundOn || !prefs.voiceOn)) {
      console.info('[TTS] Voz omitida por preferencias.', { soundOn: prefs.soundOn, voiceOn: prefs.voiceOn, ...describeSpeechState() });
      return;
    }
    if (!speechSupported()) { speechFallback('Este navegador no tiene voz.'); return; }
    const synth = window.speechSynthesis;
    const runId = ++speechRunId;
    console.info('[TTS] speak programado:', { text, force, delayMs, attempt, ...describeSpeechState() });
    // No se llama a cancel() aquí: en Android/iOS corta la cola y silencia la voz.
    setTimeout(() => {
      if (runId !== speechRunId) return;
      waitForVoices((voices) => {
        if (runId !== speechRunId) return;
        const chosen = pickPreferredVoice(voices);
        if (!chosen) console.warn('[TTS] Sin voces disponibles; se intenta la voz por defecto del dispositivo.', describeSpeechState());
        try {
          const u = makeUtterance(text, chosen);
          u.onerror = (ev) => {
            console.warn('[TTS] onerror al hablar:', { text: String(text).slice(0, 80), code: ev?.error || 'unknown', ...describeSpeechState() });
            handleUtteranceError(ev, text);
          };
          u.onstart = () => {
            if (!speechUnlocked) { speechUnlocked = true; speechUnlockPending = false; }
            setVoiceStatus(chosen ? `Voz activa: ${chosen.name}` : 'Usando la voz por defecto del dispositivo.');
          };
          trackSpeechUtterance(u, {
            text,
            label: force ? 'speak-force' : 'speak-auto',
            runId,
            retry: attempt < 1 ? () => speak(text, force, 60, attempt + 1) : null
          });
          if (synth.paused) synth.resume();
          synth.speak(u);
          // Android/iOS a veces quedan en pausa justo después de encolar.
          setTimeout(() => { try { if (synth.paused) synth.resume(); } catch { /* ignore */ } }, 120);
          speechUnlocked = true;
        } catch (e) {
          console.warn('[TTS] Error en speak:', e);
          speechFallback('La voz falló en este navegador.');
        }
      });
    }, delayMs);
  }

  /* ============================================================
     CONFETTI
     ============================================================ */
  const confCanvas = $('confetti-canvas');
  const confCtx = confCanvas.getContext('2d');
  let confetti = [];
  let confRunning = false;

  function resizeEffects() {
    confCanvas.width = window.innerWidth;
    confCanvas.height = window.innerHeight;
  }
  function launchConfetti() {
    const colors = ['#f5c542', '#ffe680', '#e03131', '#22b868', '#ffffff'];
    for (let i = 0; i < 120; i++) {
      confetti.push({
        x: confCanvas.width * (0.2 + Math.random() * 0.6),
        y: -10 - Math.random() * 30,
        vx: (Math.random() - 0.5) * 9,
        vy: 2 + Math.random() * 4.5,
        size: 6 + Math.random() * 5,
        rot: Math.random() * 360,
        vrot: (Math.random() - 0.5) * 14,
        color: colors[Math.floor(Math.random() * colors.length)],
        life: 180 + Math.random() * 40
      });
    }
    if (!confRunning) {
      confRunning = true;
      requestAnimationFrame(stepConfetti);
    }
  }
  function stepConfetti() {
    confCtx.clearRect(0, 0, confCanvas.width, confCanvas.height);
    confetti = confetti.filter((p) => p.life > 0 && p.y < confCanvas.height + 24);
    for (const p of confetti) {
      p.x += p.vx; p.vy += 0.08; p.y += p.vy; p.rot += p.vrot; p.life -= 1;
      confCtx.save();
      confCtx.translate(p.x, p.y);
      confCtx.rotate((p.rot * Math.PI) / 180);
      confCtx.fillStyle = p.color;
      confCtx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      confCtx.restore();
    }
    if (confetti.length) requestAnimationFrame(stepConfetti);
    else confRunning = false;
  }

  /* ============================================================
     REAL-TIME SSE CONNECTION
     ============================================================ */
  async function refreshState() {
    try {
      const res = await api('/api/state');
      if (res.state) applyState(res.state);
    } catch { /* ignore transient error */ }
  }

  function connectSse() {
    if (sse) {
      try { sse.close(); } catch { /* ignore */ }
      sse = null;
    }
    const activeTab = appState?.role === 'admin' ? adminTab : playerTab;
    const url = `/api/events?clientId=${encodeURIComponent(clientId)}&tab=${encodeURIComponent(activeTab)}${token ? `&token=${encodeURIComponent(token)}` : ''}`;
    sse = new EventSource(url);

    sse.onopen = () => {
      $('sync-dot').classList.remove('offline');
      $('sync-label').textContent = 'En vivo';
      refreshState();
    };
    sse.onerror = () => {
      $('sync-dot').classList.add('offline');
      $('sync-label').textContent = 'Reconectando…';
    };
    sse.addEventListener('state', (ev) => {
      try {
        const payload = JSON.parse(ev.data);
        if (payload.state) {
          applyState(payload.state);
          if (payload.reason === 'price_changed' && payload.state.role !== 'admin') {
            showToast(`💲 Nuevo precio por tabla: ${money(payload.state.settings.cardPrice, payload.state.settings.currency)}`);
          }
        }
      } catch { /* ignore */ }
    });
    sse.addEventListener('ball_drawn', (ev) => {
      const payload = JSON.parse(ev.data);
      if (payload.state) applyState(payload.state, true);
      if (payload.ball) {
        playBallPop();
        const blockedByWinner = payload.lockReason === 'winner_announced';
        console.info('[TTS] Bola por SSE:', {
          ball: payload.ball,
          letter: payload.letter,
          lockReason: payload.lockReason || null,
          blockedByWinner,
          ...describeSpeechState()
        });
        // La voz automática sigue las preferencias de sonido/voz del dispositivo.
        // Antes solo hablaba el Admin; los teléfonos con rol de jugador quedaban mudos.
        if (!blockedByWinner) {
          const phrase = appState.settings?.rhymesOn ? (CALLOUT_PHRASES[payload.ball] || '') : '';
          speak(phrase ? `¡${payload.letter}, ${payload.ball}! ${phrase}` : `¡${payload.letter}, ${payload.ball}!`, false, 180);
        }
      }
    });
    sse.addEventListener('presence', (ev) => {
      const online = JSON.parse(ev.data);
      if (appState) {
        appState.online = online;
        renderOnlineCounts();
        if (appState.role === 'admin') renderAdminOnline();
      }
    });
    sse.addEventListener('admin_alert', (ev) => {
      const alert = JSON.parse(ev.data);
      playAlert();
      if (alert.kind === 'new_order') {
        showToast(`🛒 Nuevo pedido de ${alert.order.buyerName}: ${alert.order.cardNumbers.map((n) => `#${n}`).join(', ')}`);
      } else if (alert.kind === 'bingo_claim') {
        playFanfare();
        showToast(`🚨 ¡${alert.claim.playerName} gritó BINGO con Tabla #${alert.claim.cardNumber}!`);
      } else if (alert.kind === 'auto_bingo_detected') {
        playFanfare();
        const list = Array.isArray(alert.winners) ? alert.winners : [];
        const summary = list.map((w) => `${w.name} (#${w.cardNumber})`).join(', ');
        const prefix = alert.isTie ? `⏸️ ¡EMPATE (${list.length} tablas) en ${alert.letter}-${alert.ball}!` : `⏸️ ¡BINGO en ${alert.letter}-${alert.ball}!`;
        showToast(`${prefix} ${summary} — Bombo detenido.`);
        speak(
          alert.isTie
            ? `Atención administrador: posible empate en ${list.length} tablas con la bola ${alert.letter} ${alert.ball}.`
            : `Atención administrador: posible bingo en la tabla ${list[0]?.cardNumber || ''} de ${list[0]?.name || ''}.`
        );
      }
    });
    sse.addEventListener('player_alert', (ev) => {
      const alert = JSON.parse(ev.data);
      playAlert();
      showToast(alert.message, alert.kind === 'order_rejected' || alert.kind === 'claim_rejected');
    });
    sse.addEventListener('winner_detected', (ev) => {
      const data = JSON.parse(ev.data);
      const list = Array.isArray(data.winners) ? data.winners : [];
      if (!list.length) return;
      celebrateWinners(`pending:${appState?.round?.number || ''}:${winnerListKey(list)}`, list.length > 1);
      renderWinnerNotice();
    });
    sse.addEventListener('winner_announced', (ev) => {
      const data = JSON.parse(ev.data);
      const list = Array.isArray(data.winners) && data.winners.length
        ? data.winners
        : (data.winner ? [data.winner] : []);
      if (!list.length) return;
      const isTie = list.length > 1;
      celebrateWinners(`announced:${appState?.round?.number || ''}:${winnerListKey(list)}`, isTie);
      if (appState?.role === 'admin' && data.auto) {
        const names = list.map((w) => w.name).join(' y ');
        speak(isTie ? `¡Bingo automático! Tenemos empate entre ${names}.` : `¡Bingo automático! Ganó ${list[0].name} con la tabla ${list[0].cardNumber}.`);
      }
      renderWinnerNotice();
    });
    sse.addEventListener('kicked', (ev) => {
      const { message } = JSON.parse(ev.data);
      token = '';
      saveStoredToken('');
      showToast(message || 'Sesión cerrada por el administrador.', true);
      connectSse();
    });
  }

  function reportTab(tab) {
    api('/api/presence/tab', { method: 'POST', body: { clientId, tab } }).catch(() => {});
  }

  /* ============================================================
     APPLY STATE & MASTER RENDER
     ============================================================ */
  function applyState(newState, ballAnimated = false) {
    appState = newState;
    if (appState.round.drawn.length === 0 && lastDrawnCount > 0) {
      lastOneAwayCards.clear();
    }
    lastDrawnCount = appState.round.drawn.length;

    // Remove unavailable cards from player cart and notify clearly
    if (appState.role !== 'admin' && shopSelected.size > 0) {
      const availSet = new Set(appState.shopCards.filter((c) => c.status === 'available').map((c) => c.number));
      const taken = [];
      for (const n of Array.from(shopSelected)) {
        if (!availSet.has(n)) {
          shopSelected.delete(n);
          taken.push(`#${n}`);
        }
      }
      if (taken.length) {
        showToast(`⚠️ ${taken.join(', ')} ya fue reservada por otro jugador.`, true);
      }
    }

    renderHeader();
    renderOnlineCounts();
    renderWinnerNotice();

    const isAdmin = appState.role === 'admin';
    $('area-admin').classList.toggle('hidden', !isAdmin);
    $('area-player').classList.toggle('hidden', isAdmin);
    if (isAdmin) {
      $('panel-admin-login').classList.add('hidden');
      $('panel-player-auth').classList.add('hidden');
      renderAdminAll(ballAnimated);
    } else {
      if (!$('panel-admin-login').classList.contains('hidden') || !$('panel-player-auth').classList.contains('hidden')) {
        $('area-player').classList.add('hidden');
      }
      renderPlayerAll();
    }
  }

  function renderHeader() {
    if (!appState) return;
    $('header-app-title').textContent = appState.settings.appTitle;
    $('header-room-code').textContent = appState.settings.roomCode;
    $('header-round-num').textContent = appState.round.number;
    $('btn-sound-toggle').textContent = prefs.soundOn ? '🔊' : '🔇';

    const badge = $('header-user-badge');
    const loginBtn = $('btn-header-login');
    const logoutBtn = $('btn-logout');
    const switchBtn = $('btn-switch-area');

    if (appState.role === 'admin') {
      badge.textContent = '👑 Administrador';
      badge.classList.remove('hidden');
      loginBtn?.classList.add('hidden');
      logoutBtn.classList.remove('hidden');
      switchBtn.classList.add('hidden');
    } else if (appState.role === 'player' && appState.user) {
      badge.textContent = `${appState.user.avatar} ${appState.user.name}`;
      badge.classList.remove('hidden');
      loginBtn?.classList.add('hidden');
      logoutBtn.classList.remove('hidden');
      switchBtn.classList.remove('hidden');
      switchBtn.textContent = '👑 Admin';
    } else {
      badge.classList.add('hidden');
      loginBtn?.classList.remove('hidden');
      logoutBtn.classList.add('hidden');
      switchBtn.classList.remove('hidden');
      switchBtn.textContent = '👑 Admin';
    }
  }

  function renderOnlineCounts() {
    if (!appState) return;
    const n = appState.online?.totalConnections || 0;
    $('online-count-text').textContent = `${n} en línea`;
  }

  function renderPatternGrid(el, pattern, customMask, editable = false) {
    if (!el) return;
    el.innerHTML = '';
    el.classList.toggle('editable', editable);
    const activeMask = pattern === 'line'
      ? [10, 11, 12, 13, 14]
      : (pattern === 'custom' ? (customMask || [12]) : (PATTERN_MASKS[pattern] || PATTERN_MASKS.blackout));
    for (let i = 0; i < 25; i++) {
      const cell = document.createElement('div');
      cell.className = 'mini-cell';
      if (i === 12) cell.classList.add('free');
      else if (activeMask.includes(i)) cell.classList.add('on');
      if (editable && i !== 12) {
        cell.onclick = async () => {
          const set = new Set(customMask || []);
          if (set.has(i)) set.delete(i);
          else set.add(i);
          try {
            const res = await api('/api/admin/pattern', {
              method: 'POST',
              body: { pattern: 'custom', customMask: Array.from(set) }
            });
            applyState(res.state);
          } catch (e) { showToast(e.message, true); }
        };
      }
      el.appendChild(cell);
    }
  }

  function renderBoard(el, drawn, interactiveRepeat = false) {
    if (!el) return;
    const drawnSet = new Set(drawn);
    const latest = drawn.length ? drawn[drawn.length - 1] : null;
    el.innerHTML = '';
    for (let r = 0; r < 5; r++) {
      const lt = LETTERS[r];
      const row = document.createElement('div');
      row.className = 'board-row';
      const badge = document.createElement('div');
      badge.className = 'board-letter';
      badge.style.background = LETTER_COLORS[lt];
      badge.textContent = lt;
      row.appendChild(badge);
      for (let n = r * 15 + 1; n <= r * 15 + 15; n++) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'board-cell';
        b.textContent = n;
        if (drawnSet.has(n)) {
          b.classList.add('drawn');
          if (n === latest) b.classList.add('latest');
          if (interactiveRepeat) {
            b.onclick = () => {
              playBallPop();
              speak(`Repitiendo: ${lt}, ${n}`, true);
              showToast(`🔊 ${lt}-${n}`);
            };
          } else {
            b.disabled = true;
          }
        } else {
          b.disabled = true;
        }
        row.appendChild(b);
      }
      el.appendChild(row);
    }
  }

  function renderRecentBalls(el, drawn) {
    const prev = drawn.slice(-5).reverse();
    if (!prev.length) {
      el.innerHTML = '<span style="font-size:0.8rem; color:var(--text-muted);">Sin bolas aún</span>';
      return;
    }
    el.innerHTML = prev.map((n) => {
      const lt = getLetter(n);
      return `<div class="recent-ball" style="border-color:${LETTER_COLORS[lt]};">
        <small style="color:${LETTER_COLORS[lt]};">${lt}</small>
        <span>${n}</span>
      </div>`;
    }).join('');
  }

  /* ============================================================
     PLAYER RENDERING
     ============================================================ */
  function switchPlayerTab(tab) {
    playerTab = tab;
    document.querySelectorAll('[data-ptab]').forEach((b) =>
      b.classList.toggle('active', b.getAttribute('data-ptab') === tab)
    );
    ['shop', 'cards', 'orders', 'winners'].forEach((t) =>
      $(`ptab-${t}`).classList.toggle('hidden', t !== tab)
    );
    reportTab(tab);
    renderPlayerAll();
  }

  function formatDrawTime(value) {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    try {
      return d.toLocaleString('es-VE', {
        weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit'
      });
    } catch {
      return String(value);
    }
  }

  function winnerListKey(list) {
    return (Array.isArray(list) ? list : [])
      .map((w) => `${w.cardNumber || ''}:${w.name || ''}`)
      .join('|');
  }

  function celebrateWinners(key, isTie = false) {
    if (!key || key === lastCelebratedWinnerKey) return;
    lastCelebratedWinnerKey = key;
    playFanfare();
    launchConfetti();
    if (isTie) setTimeout(launchConfetti, 450);
  }

  function getWinnerNoticeData() {
    const round = appState?.round;
    if (!round) return null;
    if (round.lockReason !== 'winner_pending' && round.lockReason !== 'winner_announced') return null;
    const winners = (Array.isArray(round.autoWinners) ? round.autoWinners : [])
      .filter((w) => w && w.name)
      .map((w) => ({
        name: w.name,
        cardNumber: w.cardNumber || null,
        avatar: w.avatar || '🏆',
        pattern: w.pattern,
        drawnCount: w.drawnCount
      }));
    if (!winners.length) return null;
    return { reason: round.lockReason, winners };
  }

  function renderWinnerNotice() {
    const box = $('winner-notice');
    const mini = $('winner-notice-mini');
    if (!box || !mini) return;
    const data = getWinnerNoticeData();
    if (!data) {
      winnerNoticeKey = '';
      winnerNoticeMinimized = false;
      winnerNoticeDismissed = false;
      box.classList.add('hidden');
      box.innerHTML = '';
      mini.classList.add('hidden');
      mini.textContent = '';
      return;
    }
    const key = `${appState.round.number}:${data.reason}:${winnerListKey(data.winners)}`;
    if (key !== winnerNoticeKey) {
      winnerNoticeKey = key;
      winnerNoticeMinimized = false;
      winnerNoticeDismissed = false;
    }
    if (winnerNoticeDismissed) {
      box.classList.add('hidden');
      box.innerHTML = '';
      mini.classList.add('hidden');
      return;
    }
    if (winnerNoticeMinimized) {
      box.classList.add('hidden');
      box.innerHTML = '';
      const summary = data.winners
        .map((w) => `${w.name}${w.cardNumber ? ` #${w.cardNumber}` : ''}`)
        .join(' · ');
      mini.textContent = `🎉 ¡Hubo ganador! · ${summary} — Ver aviso`;
      mini.classList.remove('hidden');
      return;
    }
    mini.classList.add('hidden');
    mini.textContent = '';

    const isAdmin = appState.role === 'admin';
    const isTie = data.winners.length > 1;
    const pending = data.reason === 'winner_pending';
    const winnersHtml = data.winners.map((w) => {
      const pattern = w.pattern ? (PATTERN_LABELS[w.pattern] || w.pattern) : '';
      const meta = [
        w.cardNumber ? `Tabla <strong>#${w.cardNumber}</strong>` : 'Tabla no indicada',
        pattern,
        w.drawnCount ? `${w.drawnCount} bolas` : ''
      ].filter(Boolean).join(' · ');
      return `
        <div class="winner-notice-winner">
          <span class="winner-notice-avatar">${escapeHtml(w.avatar || '🏆')}</span>
          <div>
            <div class="winner-notice-name">${escapeHtml(w.name)}</div>
            <div class="winner-notice-meta">${meta}</div>
          </div>
        </div>
      `;
    }).join('');

    box.innerHTML = `
      <div class="winner-notice-head">
        <div class="winner-notice-title">🎉 ¡Hubo ganador!</div>
        <span class="winner-notice-badge">${isTie ? `Empate · ${data.winners.length} tablas` : (pending ? 'Por confirmar' : 'Oficial')}</span>
      </div>
      <div class="winner-notice-sub">${pending ? 'El sorteo se detuvo. El administrador está verificando el resultado.' : 'El sorteo se detuvo. ¡Felicidades al ganador!'}</div>
      <div class="winner-notice-list">${winnersHtml}</div>
      <div class="winner-notice-actions">
        ${isAdmin
          ? `<button type="button" class="btn btn-gold btn-sm" id="btn-winner-notice-new-round">🔄 Iniciar nueva ronda</button>
             <button type="button" class="btn btn-sm" id="btn-winner-notice-dismiss">${pending ? 'Descartar y seguir' : 'Descartar aviso'}</button>`
          : '<button type="button" class="btn btn-sm" id="btn-winner-notice-minimize">Minimizar</button>'}
      </div>
    `;
    box.classList.remove('hidden');
    $('btn-winner-notice-minimize')?.addEventListener('click', () => {
      winnerNoticeMinimized = true;
      renderWinnerNotice();
    });
    $('btn-winner-notice-dismiss')?.addEventListener('click', () => {
      if (pending) return confirmUnlockRound();
      winnerNoticeDismissed = true;
      renderWinnerNotice();
    });
    $('btn-winner-notice-new-round')?.addEventListener('click', () => confirmResetRound('keep_sales'));
  }

  function renderPlayerAll() {
    if (!appState) return;
    const { round, settings, sales } = appState;

    // Live banner
    const drawn = round.drawn || [];
    $('player-drawn-count').textContent = `${drawn.length} / 75`;
    $('player-pattern-label').textContent = round.patternLabel;
    const roundPrize = round.prize || {};
    if ($('player-round-prize-value')) $('player-round-prize-value').textContent = roundPrize.text || 'Por definir';
    if ($('player-round-prize-detail')) $('player-round-prize-detail').textContent = roundPrize.detail || '';
    if ($('player-draw-time-value')) $('player-draw-time-value').textContent = formatDrawTime(settings.drawTime) || 'Por definir';
    const liveBall = $('player-live-ball');
    if (drawn.length) {
      const last = drawn[drawn.length - 1];
      const lt = getLetter(last);
      liveBall.classList.remove('empty');
      liveBall.style.borderColor = LETTER_COLORS[lt];
      liveBall.innerHTML = `<small style="color:${LETTER_COLORS[lt]};">${lt}</small><span>${last}</span>`;
    } else {
      liveBall.classList.add('empty');
      liveBall.style.borderColor = '';
      liveBall.innerHTML = '<small>★</small><span style="font-size:0.78rem;">LISTO</span>';
    }
    renderRecentBalls($('player-recent-balls'), drawn);
    renderBoard($('player-master-board'), drawn, false);

    // Player round lock banner
    const pLockEl = $('player-round-lock-banner');
    if (pLockEl) {
      if (round.locked) {
        pLockEl.classList.remove('hidden', 'announced', 'finished');
        if (round.lockReason === 'winner_pending') {
          const awPending = Array.isArray(round.autoWinners) ? round.autoWinners : [];
          const pendingChips = awPending.map((w) => `<span class="lock-winner-chip">${escapeHtml(w.avatar || '🏆')} <strong>${escapeHtml(w.name)}</strong>${w.cardNumber ? ` · Tabla #${w.cardNumber}` : ''}</span>`).join('');
          pLockEl.innerHTML = `
            <div class="lock-banner-head"><div class="lock-banner-title">🎉 ¡Hubo ganador!${awPending.length > 1 ? ` — Posible empate (${awPending.length} tablas)` : ''} — El administrador está verificando</div></div>
            ${pendingChips ? `<div class="lock-winners-list">${pendingChips}</div>` : ''}
          `;
        } else if (round.lockReason === 'winner_announced') {
          pLockEl.classList.add('announced');
          const aw = Array.isArray(round.autoWinners) ? round.autoWinners : [];
          const chips = aw.map((w) => `<span class="lock-winner-chip">${escapeHtml(w.avatar || '🏆')} <strong>${escapeHtml(w.name)}</strong> · Tabla #${w.cardNumber}</span>`).join('');
          pLockEl.innerHTML = `
            <div class="lock-banner-head">
              <div class="lock-banner-title">🏆 Ronda finalizada — ${aw.length > 1 ? `¡Empate (${aw.length} ganadores)!` : '¡Ya tenemos ganador oficial!'}</div>
            </div>
            ${chips ? `<div class="lock-winners-list">${chips}</div>` : ''}
          `;
        } else if (round.status === 'paused') {
          pLockEl.innerHTML = `<div class="lock-banner-head"><div class="lock-banner-title">⏸️ Juego en pausa — El administrador detuvo el sorteo.</div></div>`;
        } else {
          pLockEl.classList.add('finished');
          pLockEl.innerHTML = `<div class="lock-banner-head"><div class="lock-banner-title">🏁 Ronda finalizada — Salieron las 75 bolas. Esperando Nueva Ronda.</div></div>`;
        }
      } else {
        pLockEl.classList.add('hidden');
        pLockEl.innerHTML = '';
      }
    }

    // Nav badges
    const myCardsCount = appState.myCards?.length || 0;
    const myPendOrders = (appState.myOrders || []).filter((o) => o.status === 'pending').length;
    $('badge-my-cards').textContent = myCardsCount;
    $('badge-my-cards').classList.toggle('hidden', myCardsCount === 0);
    $('badge-my-orders').textContent = myPendOrders;
    $('badge-my-orders').classList.toggle('hidden', myPendOrders === 0);

    // Shop
    $('shop-sales-status').textContent = settings.salesOpen ? 'Ventas abiertas' : 'Ventas cerradas';
    $('shop-sales-status').className = `status-pill ${settings.salesOpen ? 'available' : 'closed'}`;
    $('shop-payment-info').textContent = settings.paymentInfo || 'Consulta al administrador para realizar tu pago.';
    const isFree = Number(settings.cardPrice || 0) === 0;
    $('shop-price-tag').textContent = isFree ? 'GRATIS ($0)' : money(settings.cardPrice, settings.currency);
    $('shop-limit-tag').textContent = `Máx. ${settings.maxCardsPerPlayer} tablas por jugador`;
    $('shop-kpi-avail').textContent = sales.available;
    $('shop-kpi-pend').textContent = sales.pending;
    $('shop-kpi-sold').textContent = sales.sold;

    const mySoldSet = new Set((appState.myCards || []).map((c) => c.number));
    const myPendSet = new Set(
      (appState.myOrders || [])
        .filter((o) => o.status === 'pending')
        .flatMap((o) => o.cardNumbers || [])
    );
    document.querySelectorAll('#shop-filter-group [data-sfilter]').forEach((b) =>
      b.classList.toggle('active', b.getAttribute('data-sfilter') === shopFilter)
    );
    const searchNum = shopSearch ? parseInt(shopSearch, 10) : null;
    const filteredCards = appState.shopCards.filter((c) => {
      if (searchNum && !String(c.number).includes(String(searchNum))) return false;
      if (shopFilter === 'available') return c.status === 'available';
      if (shopFilter === 'mine') return mySoldSet.has(c.number) || myPendSet.has(c.number);
      return true;
    });

    const shopGrid = $('player-shop-grid');
    if (!filteredCards.length) {
      shopGrid.innerHTML = `<p style="grid-column:1/-1; color:var(--text-muted); text-align:center; margin:12px 0;">
        ${shopFilter === 'mine' ? 'Todavía no tienes tablas propias ni pendientes.' : 'No hay tablas que coincidan con ese filtro.'}
      </p>`;
    } else {
      shopGrid.innerHTML = filteredCards.map((c) => {
        const sel = shopSelected.has(c.number);
        const isMySold = mySoldSet.has(c.number);
        const isMyPend = myPendSet.has(c.number);
        const isAvail = c.status === 'available' && settings.salesOpen;
        const sub = c.status === 'available'
          ? (sel ? '✓ Elegida' : 'Libre')
          : isMySold
            ? '★ Tuya'
            : isMyPend
              ? '⏳ Tuya'
              : c.status === 'pending'
                ? 'Reservada'
                : c.status === 'sold'
                  ? (c.ownerLabel || 'Vendida')
                  : 'Bloq.';
        const extraCls = isMySold ? 'mine-sold' : (isMyPend ? 'mine-pending' : '');
        const gridNums = Array.isArray(c.cells) && c.cells.length === 25
          ? `<span class="tile-grid" aria-label="Números de la tabla ${c.number}">${c.cells.map((v, idx) =>
              idx === 12
                ? '<span class="tg-cell free">★</span>'
                : `<span class="tg-cell">${v}</span>`
            ).join('')}</span>`
          : '';
        return `<button type="button" class="shop-tile ${c.status} ${extraCls} ${sel ? 'selected' : ''}" data-snum="${c.number}" ${!isAvail ? 'disabled' : ''} title="Tabla #${c.number} — ${escapeHtml(sub)}">
          <span class="tile-num">#${c.number}</span>
          ${gridNums}
          <span class="tile-sub">${escapeHtml(sub)}</span>
        </button>`;
      }).join('');
    }

    shopGrid.querySelectorAll('[data-snum]').forEach((btn) => {
      btn.onclick = () => {
        const n = parseInt(btn.getAttribute('data-snum'), 10);
        if (shopSelected.has(n)) {
          shopSelected.delete(n);
        } else {
          const maxAllowed = Math.max(1, Number(settings.maxCardsPerPlayer || 10));
          if (shopSelected.size >= maxAllowed) {
            return showToast(`Máximo ${maxAllowed} tablas por jugador.`, true);
          }
          shopSelected.add(n);
        }
        playChipTap();
        renderPlayerAll();
      };
    });

    const bar = $('shop-checkout-bar');
    if (shopSelected.size > 0 && settings.salesOpen) {
      const list = Array.from(shopSelected).sort((a, b) => a - b);
      const total = list.length * Number(settings.cardPrice || 0);
      $('checkout-summary').textContent = `${list.length} ${list.length === 1 ? 'tabla' : 'tablas'} · Total: ${money(total, settings.currency)}`;
      $('checkout-numbers').textContent = list.map((n) => `#${n}`).join(', ');
      bar.classList.remove('hidden');
    } else {
      bar.classList.add('hidden');
    }

    // My Cards
    const isLoggedPlayer = appState.role === 'player';
    $('player-cards-auth-prompt').classList.toggle('hidden', isLoggedPlayer);
    $('player-cards-content').classList.toggle('hidden', !isLoggedPlayer);
    if (isLoggedPlayer) {
      renderPatternGrid($('player-pattern-preview'), round.pattern, round.customMask, false);
      $('player-pattern-text').textContent = round.patternLabel;
      const curTok = appState.user.tokenStyle || 'dot';
      document.querySelectorAll('#player-token-seg .seg-btn').forEach((b) =>
        b.classList.toggle('active', b.getAttribute('data-token') === curTok)
      );
      const cards = appState.myCards || [];
      $('player-my-cards-empty').classList.toggle('hidden', cards.length > 0);
      const grid = $('player-cards-grid');
      grid.className = `cards-grid ${cards.length === 1 ? 'single' : ''}`;
      const drawnSet = new Set(drawn);
      const mask = round.pattern === 'line' ? null : (round.pattern === 'custom' ? round.customMask : PATTERN_MASKS[round.pattern]);
      const maskSet = mask ? new Set(mask) : null;
      const tokenHtml = (TOKEN_STYLES[curTok] || TOKEN_STYLES.dot).html;

      grid.innerHTML = cards.map((card) => {
        const markSet = new Set(card.marks || [12]);
        const winSet = card.wonByDrawn ? new Set(card.highlight) : null;
        const oneKey = `${card.roomCode}-${round.number}-${card.number}-${round.pattern}`;
        if (card.remainingByDrawn === 1) {
          if (!lastOneAwayCards.has(oneKey)) {
            lastOneAwayCards.add(oneKey);
            playOneAway();
            showToast(`⚡ ¡Tabla #${card.number}: TE FALTA 1!`);
          }
        } else {
          lastOneAwayCards.delete(oneKey);
        }

        const badgeCls = card.wonByDrawn ? 'win' : (card.remainingByDrawn === 1 ? 'warn' : '');
        const badgeTxt = card.wonByDrawn
          ? '🎉 ¡LISTA PARA BINGO!'
          : (card.remainingByDrawn === 1 ? '⚡ ¡TE FALTA 1!' : `Faltan ${card.remainingByDrawn}`);

        const pendingClaim = (appState.myClaims || []).find((c) => c.cardNumber === card.number && c.status === 'pending');

        const cellsHtml = card.cells.map((val, idx) => {
          if (idx === 12) {
            return `<div class="c-cell free ${winSet?.has(12) ? 'win-cell' : ''}"><span class="free-star">⭐</span><span class="free-txt">LIBRE</span></div>`;
          }
          const marked = markSet.has(idx);
          const isDrawn = drawnSet.has(val);
          const inPat = maskSet?.has(idx);
          const isWinCell = winSet?.has(idx);
          return `<button type="button" class="c-cell ${marked ? 'marked' : ''} ${isDrawn && !marked ? 'drawn-hint' : ''} ${inPat ? 'in-pattern' : ''} ${isWinCell ? 'win-cell' : ''}"
            data-pcard="${card.number}" data-pidx="${idx}">
            <span class="cell-num">${val}</span>
            ${marked ? `<span class="cell-token">${tokenHtml}</span>` : ''}
          </button>`;
        }).join('');

        return `<article class="bingo-card ${card.wonByDrawn ? 'is-winner' : (card.remainingByDrawn === 1 ? 'one-away' : '')}">
          <div class="card-head">
            <div class="card-id-label">TABLA #${card.number} <span class="paid-tag">PAGADA</span></div>
            <span class="card-badge ${badgeCls}">${badgeTxt}</span>
          </div>
          <div class="card-letters">${LETTERS.map((lt) => `<div class="c-letter" style="background:${LETTER_COLORS[lt]};">${lt}</div>`).join('')}</div>
          <div class="card-grid">${cellsHtml}</div>
          <div class="card-foot">
            <span>Partida: <strong>${escapeHtml(card.roomCode)}</strong></span>
            <span>Cód: <strong>${escapeHtml(card.verifyCode)}</strong></span>
          </div>
          <div class="card-actions">
            <span style="font-size:0.75rem; color:#4b3d28; font-weight:700;">
              ${pendingClaim ? '⏳ Reclamo enviado al Admin' : (card.wonByDrawn ? '¡Toca el botón!' : 'Marca las bolas que salgan')}
            </span>
            <button type="button" class="btn btn-sm ${card.wonByDrawn ? 'btn-crimson' : ''}" data-shout="${card.number}" ${pendingClaim ? 'disabled' : ''}>
              ${pendingClaim ? 'Enviado' : '🎉 ¡BINGO!'}
            </button>
          </div>
        </article>`;
      }).join('');

      grid.querySelectorAll('[data-pcard]').forEach((btn) => {
        btn.onclick = async () => {
          ensureAudio();
          const cardNumber = parseInt(btn.getAttribute('data-pcard'), 10);
          const cellIndex = parseInt(btn.getAttribute('data-pidx'), 10);
          try {
            const res = await api('/api/player/marks', { method: 'POST', body: { cardNumber, cellIndex } });
            playChipTap();
            applyState(res.state);
          } catch (e) { showToast(e.message, true); }
        };
      });
      grid.querySelectorAll('[data-shout]').forEach((btn) => {
        btn.onclick = async () => {
          ensureAudio();
          const cardNumber = parseInt(btn.getAttribute('data-shout'), 10);
          try {
            const res = await api('/api/player/bingo', { method: 'POST', body: { cardNumber } });
            playFanfare();
            showToast(`🎉 ¡Reclamo de Tabla #${cardNumber} enviado al Administrador para verificación oficial!`);
            applyState(res.state);
          } catch (e) { showToast(e.message, true); }
        };
      });
    }

    // My Orders
    const ordersEl = $('player-orders-list');
    const orders = appState.myOrders || [];
    if (!isLoggedPlayer) {
      ordersEl.innerHTML = '<p style="color:var(--text-muted); margin:0;">Inicia sesión para ver el estado de tus compras.</p>';
    } else if (!orders.length) {
      ordersEl.innerHTML = '<p style="color:var(--text-muted); margin:0;">Aún no has solicitado ninguna tabla.</p>';
    } else {
      const adminWa = appState.settings?.adminWhatsApp || '';
      ordersEl.innerHTML = orders.map((o) => {
        const stLabel = o.status === 'pending' ? 'Pendiente' : o.status === 'approved' ? 'Aprobada' : o.status === 'rejected' ? 'Rechazada' : 'Cancelada';
        return `<div class="alert-item">
          <div>
            <strong>${o.cardNumbers.map((n) => `#${n}`).join(', ')}</strong> — ${Number(o.totalAmount || 0) === 0 ? 'GRATIS' : money(o.totalAmount, o.currency)}
            <div style="font-size:0.8rem; color:var(--text-muted);">
              ${escapeHtml(o.paymentMethod)} · Ref: ${escapeHtml(o.paymentRef)} · ${timeAgo(o.createdAt)}
            </div>
            ${o.rejectReason ? `<div style="font-size:0.8rem; color:#fca5a5;">Motivo: ${escapeHtml(o.rejectReason)}</div>` : ''}
          </div>
          <div class="alert-actions">
            <span class="status-pill ${o.status}">${stLabel}</span>
            ${o.status === 'pending' && adminWa ? `<button class="btn btn-sm btn-green" data-wa-ord="${escapeHtml(o.id)}">📲 Enviar comprobante</button>` : ''}
            ${o.status === 'pending' ? `<button class="btn btn-sm btn-crimson" data-cancel-ord="${escapeHtml(o.id)}">Cancelar</button>` : ''}
          </div>
        </div>`;
      }).join('');
      ordersEl.querySelectorAll('[data-wa-ord]').forEach((b) => {
        b.onclick = () => {
          const oid = b.getAttribute('data-wa-ord');
          const o = orders.find((x) => x.id === oid);
          if (!o) return;
          const msg = `🎟️ *Comprobante de Pago — ${appState.settings.appTitle}*\nJugador: *${o.buyerName}*\nTablas: *${o.cardNumbers.map((n) => `#${n}`).join(', ')}*\nMonto: *${money(o.totalAmount, o.currency)}*\nMétodo: *${o.paymentMethod}*\nReferencia: *${o.paymentRef}*\nPartida: *${appState.settings.roomCode}*`;
          openWhatsApp(msg, adminWa);
        };
      });
      ordersEl.querySelectorAll('[data-cancel-ord]').forEach((b) => {
        b.onclick = async () => {
          try {
            const res = await api(`/api/player/orders/${encodeURIComponent(b.getAttribute('data-cancel-ord'))}/cancel`, { method: 'POST' });
            showToast('Reserva cancelada y tablas liberadas.');
            applyState(res.state);
          } catch (e) { showToast(e.message, true); }
        };
      });
    }

    // Public Winners
    const winEl = $('player-winners-list');
    const winners = appState.winners || [];
    winEl.innerHTML = winners.length
      ? winners.map((w) => `<div class="alert-item">
          <div>
            <span style="font-size:1.3rem; margin-right:6px;">${escapeHtml(w.avatar || '🏆')}</span>
            <strong>${escapeHtml(w.name)}</strong>
            <div style="font-size:0.8rem; color:var(--text-muted);">
              Ronda #${w.roundNumber} · Tabla #${w.cardNumber || '—'} · ${escapeHtml(w.patternLabel || w.pattern)} · ${w.drawnCount} bolas
            </div>
          </div>
          ${w.prize ? `<span class="status-pill info">🏆 ${escapeHtml(w.prize)}</span>` : ''}
        </div>`).join('')
      : '<p style="color:var(--text-muted); margin:0;">Todavía no hay ganadores registrados.</p>';
  }

  /* ============================================================
     ADMIN RENDERING
     ============================================================ */
  function switchAdminTab(tab) {
    adminTab = tab;
    document.querySelectorAll('[data-atab]').forEach((b) =>
      b.classList.toggle('active', b.getAttribute('data-atab') === tab)
    );
    ['caller', 'sales', 'online', 'winners', 'settings'].forEach((t) =>
      $(`atab-${t}`).classList.toggle('hidden', t !== tab)
    );
    reportTab(tab);
    renderAdminAll(false);
    if (tab === 'settings') loadAdminPrintPreview();
  }

  function renderAdminAll(ballAnimated = false) {
    if (!appState || appState.role !== 'admin') return;
    const { sales, round, settings } = appState;

    // Security & Hosting guidance banners
    $('admin-default-pin-banner')?.classList.toggle('hidden', !settings.usingDefaultAdminPin);
    const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    $('admin-localhost-banner')?.classList.toggle('hidden', !isLocal);

    // Quick Price bar in Ventas
    const isFree = Number(settings.cardPrice || 0) === 0;
    if ($('adm-quick-price')) {
      $('adm-quick-price').textContent = isFree ? 'GRATIS ($0)' : `${money(settings.cardPrice, settings.currency)} c/u`;
    }
    if ($('adm-quick-sales-pill')) {
      $('adm-quick-sales-pill').textContent = settings.salesOpen ? 'Tienda abierta' : 'Tienda cerrada';
      $('adm-quick-sales-pill').className = `status-pill ${settings.salesOpen ? 'available' : 'closed'}`;
    }

    // Badges
    $('badge-admin-orders').textContent = sales.pendingOrders;
    $('badge-admin-orders').classList.toggle('hidden', sales.pendingOrders === 0);
    $('badge-admin-claims').textContent = sales.pendingClaims;
    $('badge-admin-claims').classList.toggle('hidden', sales.pendingClaims === 0);
    $('badge-admin-online').textContent = appState.online?.onlinePlayers || 0;
    $('badge-admin-online').classList.toggle('hidden', (appState.online?.onlinePlayers || 0) === 0);

    // Caller
    $('admin-pattern-select').value = round.pattern;
    renderPatternGrid($('admin-pattern-preview'), round.pattern, round.customMask, round.pattern === 'custom');
    $('btn-toggle-sales-quick').textContent = settings.salesOpen ? '🔒 Cerrar ventas' : '🔓 Abrir ventas';
    $('admin-drawn-counter').textContent = `${round.drawn.length} / 75`;
    $('admin-progress-fill').style.width = `${(round.drawn.length / 75) * 100}%`;
    $('admin-auto-speed-range').value = settings.autoSpeed || 6;
    $('admin-auto-speed-label').textContent = `${settings.autoSpeed || 6} seg`;
    $('admin-toggle-voice').checked = prefs.voiceOn;
    $('admin-toggle-rhymes').checked = settings.rhymesOn !== false;
    $('admin-voice-style').value = prefs.voiceStyle || 'warm';

    // Auto-win mode toggle
    const awMode = settings.autoWinMode || 'pause';
    document.querySelectorAll('#admin-autowin-mode-seg [data-awmode]').forEach((b) =>
      b.classList.toggle('active', b.getAttribute('data-awmode') === awMode)
    );
    if ($('admin-autowin-desc')) {
      $('admin-autowin-desc').textContent = AUTO_WIN_MODE_DESC[awMode] || AUTO_WIN_MODE_DESC.pause;
    }

    // Admin round lock banner
    const aLockEl = $('admin-round-lock-banner');
    if (aLockEl) {
      if (round.locked) {
        aLockEl.classList.remove('hidden', 'announced', 'finished');
        const aw = Array.isArray(round.autoWinners) ? round.autoWinners : [];
        const pendRoundClaims = (appState.claims || []).filter((c) => c.status === 'pending' && c.roundNumber === round.number);
        if (round.lockReason === 'winner_pending') {
          const isTie = aw.length > 1 || pendRoundClaims.length > 1;
          const chips = aw.map((w) =>
            `<span class="lock-winner-chip">${escapeHtml(w.avatar || '🎟️')} <strong>${escapeHtml(w.name)}</strong> · Tabla <strong>#${w.cardNumber}</strong>${w.verifyCode ? ` · Cód: ${escapeHtml(w.verifyCode)}` : ''}</span>`
          ).join('');
          aLockEl.innerHTML = `
            <div class="lock-banner-head">
              <div class="lock-banner-title">
                ${isTie ? `🎉 ¡Hubo ganador! — Empate detectado (${Math.max(aw.length, pendRoundClaims.length)} tablas)` : '🎉 ¡Hubo ganador! — Bingo detectado, ronda en pausa'}
              </div>
              <span class="status-pill pending">Bombo detenido</span>
            </div>
            ${chips ? `<div class="lock-winners-list">${chips}</div>` : ''}
            <div class="lock-banner-actions">
              ${pendRoundClaims.length ? `<button type="button" class="btn btn-gold btn-sm" id="btn-lock-confirm-all">${pendRoundClaims.length > 1 ? `🏆 Confirmar empate (${pendRoundClaims.length}) y anunciar` : '🏆 Confirmar ganador y anunciar'}</button>` : ''}
              <button type="button" class="btn btn-sm" id="btn-lock-go-winners">📋 Revisar en Ganadores</button>
              ${round.drawn.length < 75 ? '<button type="button" class="btn btn-sm" id="btn-lock-unlock">▶ Descartar y seguir</button>' : ''}
              <button type="button" class="btn btn-crimson btn-sm" id="btn-lock-new-round">🔄 Nueva Ronda</button>
            </div>
          `;
          aLockEl.querySelector('#btn-lock-confirm-all')?.addEventListener('click', () => openConfirmAllClaimsModal(pendRoundClaims));
          aLockEl.querySelector('#btn-lock-go-winners')?.addEventListener('click', () => switchAdminTab('winners'));
          aLockEl.querySelector('#btn-lock-unlock')?.addEventListener('click', () => confirmUnlockRound());
          aLockEl.querySelector('#btn-lock-new-round')?.addEventListener('click', () => confirmResetRound('keep_sales'));
        } else if (round.lockReason === 'winner_announced') {
          aLockEl.classList.add('announced');
          const chips = aw.map((w) =>
            `<span class="lock-winner-chip">${escapeHtml(w.avatar || '🏆')} <strong>${escapeHtml(w.name)}</strong> · Tabla <strong>#${w.cardNumber}</strong></span>`
          ).join('');
          aLockEl.innerHTML = `
            <div class="lock-banner-head">
              <div class="lock-banner-title">🏆 Ronda finalizada — ${aw.length > 1 ? `Empate anunciado (${aw.length} ganadores)` : 'Ganador oficial anunciado'}</div>
              <span class="status-pill available">Bloqueada</span>
            </div>
            ${chips ? `<div class="lock-winners-list">${chips}</div>` : ''}
            <div class="lock-banner-actions">
              <button type="button" class="btn btn-gold btn-sm" id="btn-lock-go-winners">🏆 Ver historial</button>
              <button type="button" class="btn btn-crimson btn-sm" id="btn-lock-new-round">🔄 Iniciar Nueva Ronda</button>
            </div>
          `;
          aLockEl.querySelector('#btn-lock-go-winners')?.addEventListener('click', () => switchAdminTab('winners'));
          aLockEl.querySelector('#btn-lock-new-round')?.addEventListener('click', () => confirmResetRound('keep_sales'));
        } else {
          aLockEl.classList.add('finished');
          aLockEl.innerHTML = `
            <div class="lock-banner-head">
              <div class="lock-banner-title">🏁 Ronda terminada — Ya salieron las 75 bolas.</div>
              <button type="button" class="btn btn-crimson btn-sm" id="btn-lock-new-round">🔄 Iniciar Nueva Ronda</button>
            </div>
          `;
          aLockEl.querySelector('#btn-lock-new-round')?.addEventListener('click', () => confirmResetRound('keep_sales'));
        }
      } else {
        aLockEl.classList.add('hidden');
        aLockEl.innerHTML = '';
      }
    }

    const drawBtn = $('btn-draw-ball');
    if (drawBtn) {
      drawBtn.disabled = !!round.locked;
      drawBtn.textContent = round.locked ? '🔒 Ronda bloqueada' : '🎲 Sacar Bola';
    }

    const autoBtn = $('btn-auto-toggle');
    autoBtn.disabled = !!round.locked;
    autoBtn.textContent = round.locked
      ? '🔒 Auto-cantado bloqueado'
      : (round.autoDrawing ? '⏸ Pausar auto-cantado' : '▶ Activar auto-cantado');
    autoBtn.classList.toggle('btn-gold', !!round.autoDrawing && !round.locked);

    const ballEl = $('admin-current-ball');
    if (round.drawn.length) {
      const latest = round.drawn[round.drawn.length - 1];
      const lt = getLetter(latest);
      ballEl.className = 'current-ball';
      ballEl.style.borderColor = LETTER_COLORS[lt];
      $('admin-ball-letter').textContent = lt;
      $('admin-ball-letter').style.color = LETTER_COLORS[lt];
      $('admin-ball-num').textContent = latest;
      $('admin-ball-num').style.fontSize = '3.1rem';
      $('admin-ball-phrase').textContent = (settings.rhymesOn && CALLOUT_PHRASES[latest]) ? CALLOUT_PHRASES[latest] : `¡Bola ${lt}-${latest}!`;
      if (ballAnimated) {
        ballEl.classList.remove('pop');
        void ballEl.offsetWidth;
        ballEl.classList.add('pop');
      }
    } else {
      ballEl.className = 'current-ball empty';
      ballEl.style.borderColor = '';
      $('admin-ball-letter').textContent = '★';
      $('admin-ball-letter').style.color = 'var(--gold-light)';
      $('admin-ball-num').textContent = 'LISTO';
      $('admin-ball-num').style.fontSize = '1.15rem';
      $('admin-ball-phrase').textContent = 'Presiona «Sacar Bola» para iniciar la ronda';
    }
    renderBoard($('admin-master-board'), round.drawn, true);
    renderRecentBalls($('admin-recent-balls'), round.drawn);

    // Sales KPIs
    $('adm-kpi-sold').textContent = sales.sold;
    $('adm-kpi-pend').textContent = sales.pending;
    $('adm-kpi-avail').textContent = sales.available;
    $('adm-kpi-blocked').textContent = sales.blocked;
    $('adm-kpi-rev').textContent = money(sales.revenue, settings.currency);

    // Pending orders queue
    const pendOrders = (appState.orders || []).filter((o) => o.status === 'pending');
    const pendEl = $('admin-pending-orders');
    pendEl.innerHTML = pendOrders.length
      ? pendOrders.map((o) => `<div class="alert-item urgent">
          <div>
            <strong>${escapeHtml(o.buyerName)}</strong> (${escapeHtml(o.buyerPhone)})
            <div style="font-size:0.84rem; color:var(--gold-light); font-weight:700;">
              Tablas: ${o.cardNumbers.map((n) => `#${n}`).join(', ')} · ${money(o.totalAmount, o.currency)}
            </div>
            <div style="font-size:0.78rem; color:var(--text-soft);">
              ${escapeHtml(o.paymentMethod)} · Ref: <strong>${escapeHtml(o.paymentRef)}</strong>
              ${o.note ? ` · "${escapeHtml(o.note)}"` : ''} · ${timeAgo(o.createdAt)}
            </div>
          </div>
          <div class="alert-actions">
            <button class="btn btn-green btn-sm" data-approve="${escapeHtml(o.id)}">✅ Aprobar</button>
            <button class="btn btn-crimson btn-sm" data-reject="${escapeHtml(o.id)}">✕ Rechazar</button>
          </div>
        </div>`).join('')
      : '<p style="color:var(--text-muted); margin:0;">No hay solicitudes de pago pendientes.</p>';

    pendEl.querySelectorAll('[data-approve]').forEach((b) => {
      b.onclick = async () => {
        try {
          const res = await api(`/api/admin/orders/${encodeURIComponent(b.getAttribute('data-approve'))}/approve`, { method: 'POST' });
          showToast('✅ Pago aprobado y tablas activadas.');
          applyState(res.state);
        } catch (e) { showToast(e.message, true); }
      };
    });
    pendEl.querySelectorAll('[data-reject]').forEach((b) => {
      b.onclick = () => {
        const oid = b.getAttribute('data-reject');
        openModal({
          title: 'Rechazar solicitud',
          bodyHtml: `<div class="field"><label class="pill-label">Motivo</label><input id="rej-reason" type="text" value="Pago no encontrado" /></div>`,
          actions: [
            { label: 'Cancelar' },
            {
              label: 'Rechazar y liberar tablas',
              cls: 'btn-crimson',
              onClick: async () => {
                try {
                  const res = await api(`/api/admin/orders/${encodeURIComponent(oid)}/reject`, {
                    method: 'POST',
                    body: { reason: $('rej-reason').value }
                  });
                  showToast('Solicitud rechazada y tablas liberadas.');
                  applyState(res.state);
                } catch (e) { showToast(e.message, true); }
              }
            }
          ]
        });
      };
    });

    // Admin inventory grid
    const invGrid = $('admin-inventory-grid');
    invGrid.innerHTML = appState.shopCards.map((c) => {
      const sel = adminSelected.has(c.number);
      const sub = c.status === 'available' ? 'Libre'
        : c.status === 'blocked' ? 'Bloq.'
          : (c.ownerName || c.status);
      return `<button type="button" class="shop-tile ${c.status} ${sel ? 'selected' : ''}" data-anum="${c.number}" title="Tabla #${c.number}${c.ownerName ? ' — ' + escapeHtml(c.ownerName) : ''}">
        <span class="tile-num">#${c.number}</span>
        <span class="tile-sub">${escapeHtml(sub)}</span>
      </button>`;
    }).join('');
    invGrid.querySelectorAll('[data-anum]').forEach((b) => {
      b.onclick = () => {
        const n = parseInt(b.getAttribute('data-anum'), 10);
        if (adminSelected.has(n)) adminSelected.delete(n);
        else adminSelected.add(n);
        renderAdminAll(false);
      };
    });

    // Orders table
    const ordBody = $('admin-orders-tbody');
    ordBody.innerHTML = (appState.orders || []).map((o) => {
      const stLabel = o.status === 'pending' ? 'Pendiente' : o.status === 'approved' ? 'Aprobada' : o.status === 'rejected' ? 'Rechazada' : 'Cancelada';
      return `<tr>
        <td><strong>${escapeHtml(o.buyerName)}</strong><br><span style="font-size:0.75rem; color:var(--text-muted);">${escapeHtml(o.buyerPhone)}</span></td>
        <td>${o.cardNumbers.map((n) => `#${n}`).join(', ')}</td>
        <td>${money(o.totalAmount, o.currency)}</td>
        <td>${escapeHtml(o.paymentMethod)}<br><span style="font-size:0.75rem; color:var(--text-muted);">${escapeHtml(o.paymentRef)}</span></td>
        <td><span class="status-pill ${o.status}">${stLabel}</span></td>
        <td>${o.status === 'pending' ? `<button class="btn btn-sm btn-green" data-approve2="${escapeHtml(o.id)}">Aprobar</button>` : timeAgo(o.resolvedAt || o.createdAt)}</td>
      </tr>`;
    }).join('') || '<tr><td colspan="6" style="color:var(--text-muted);">Sin pedidos todavía.</td></tr>';
    ordBody.querySelectorAll('[data-approve2]').forEach((b) => {
      b.onclick = async () => {
        try {
          const res = await api(`/api/admin/orders/${encodeURIComponent(b.getAttribute('data-approve2'))}/approve`, { method: 'POST' });
          applyState(res.state);
        } catch (e) { showToast(e.message, true); }
      };
    });

    renderAdminOnline();
    renderAdminWinners();
    syncSettingsForm();
  }

  function renderAdminOnline() {
    if (!appState || appState.role !== 'admin') return;
    const online = appState.online || { connections: [] };
    $('onl-kpi-total').textContent = online.totalConnections || 0;
    $('onl-kpi-players').textContent = online.onlinePlayers || 0;
    $('onl-kpi-withcards').textContent = online.playersWithCards || 0;
    $('onl-kpi-guests').textContent = online.guests || 0;

    $('admin-online-tbody').innerHTML = (online.connections || []).map((c) => `<tr>
      <td>${escapeHtml(c.avatar)} <strong>${escapeHtml(c.name)}</strong>${c.phone ? `<br><span style="font-size:0.74rem; color:var(--text-muted);">${escapeHtml(c.phone)}</span>` : ''}</td>
      <td><span class="status-pill ${c.role === 'admin' ? 'info' : (c.role === 'player' ? 'online' : 'pending')}">${c.role === 'admin' ? 'Admin' : (c.role === 'player' ? 'Jugador' : 'Visitante')}</span></td>
      <td>${escapeHtml(TAB_LABELS[c.tab] || c.tab)}</td>
      <td>${c.role === 'player' ? `${c.soldCards} pag. / ${c.pendingCards} pend.` : '—'}</td>
      <td>${timeAgo(c.lastPingAt)}</td>
      <td>${c.role === 'player' && c.userId ? `<button class="btn btn-sm btn-crimson" data-kick="${escapeHtml(c.userId)}">Expulsar</button>` : '—'}</td>
    </tr>`).join('') || '<tr><td colspan="6" style="color:var(--text-muted);">Nadie conectado.</td></tr>';

    $('admin-online-tbody').querySelectorAll('[data-kick]').forEach((b) => {
      b.onclick = async () => {
        try {
          const res = await api(`/api/admin/players/${encodeURIComponent(b.getAttribute('data-kick'))}/kick`, { method: 'POST' });
          showToast('Usuario desconectado.');
          applyState(res.state);
        } catch (e) { showToast(e.message, true); }
      };
    });

    $('admin-users-tbody').innerHTML = (appState.users || []).map((u) => `<tr>
      <td>${escapeHtml(u.avatar)} <strong>${escapeHtml(u.name)}</strong><br><span style="font-size:0.74rem; color:var(--text-muted);">${escapeHtml(u.phone)}</span></td>
      <td>${u.soldCards} pag. / ${u.pendingCards} pend.</td>
      <td><span class="status-pill ${u.isOnline ? 'online' : 'info'}">${u.isOnline ? 'En línea' : timeAgo(u.lastSeenAt)}</span></td>
      <td>
        <button class="btn btn-sm" data-reset-pin="${escapeHtml(u.id)}" data-uname="${escapeHtml(u.name)}">PIN</button>
      </td>
    </tr>`).join('') || '<tr><td colspan="4" style="color:var(--text-muted);">Sin usuarios registrados.</td></tr>';

    $('admin-users-tbody').querySelectorAll('[data-reset-pin]').forEach((b) => {
      b.onclick = () => {
        const uid = b.getAttribute('data-reset-pin');
        const uname = b.getAttribute('data-uname');
        openModal({
          title: `Restablecer PIN de ${uname}`,
          bodyHtml: '<div class="field"><label class="pill-label">Nuevo PIN (4–8 números)</label><input id="mod-user-pin" type="text" inputmode="numeric" value="1234" /></div>',
          actions: [
            { label: 'Cancelar' },
            {
              label: 'Guardar PIN',
              cls: 'btn-gold',
              onClick: async () => {
                try {
                  await api(`/api/admin/players/${encodeURIComponent(uid)}/reset-pin`, {
                    method: 'POST',
                    body: { newPin: $('mod-user-pin').value.trim() }
                  });
                  showToast('PIN actualizado.');
                } catch (e) { showToast(e.message, true); return false; }
              }
            }
          ]
        });
      };
    });

    $('admin-activity-list').innerHTML = (appState.activity || []).map((a) => `<div class="alert-item" style="padding:8px 10px;">
      <span style="font-size:0.82rem;">${escapeHtml(a.message)}</span>
      <span style="font-size:0.72rem; color:var(--text-muted);">${timeAgo(a.at)}</span>
    </div>`).join('') || '<p style="color:var(--text-muted); margin:0;">Sin actividad reciente.</p>';
  }

  function openConfirmAllClaimsModal(pendingClaims) {
    const isTie = pendingClaims.length > 1;
    const listHtml = pendingClaims.map((c) =>
      `<span class="lock-winner-chip">${escapeHtml(c.avatar || '🎟️')} <strong>${escapeHtml(c.playerName)}</strong> · Tabla #${c.cardNumber}</span>`
    ).join('');
    openModal({
      title: isTie ? `🏆 Confirmar Empate (${pendingClaims.length} ganadores)` : '🏆 Confirmar Ganador Oficial',
      bodyHtml: `
        <div class="lock-winners-list" style="justify-content:center; margin-bottom:12px;">${listHtml}</div>
        <div class="field">
          <label class="pill-label">${isTie ? 'Premio / nota de empate (opcional)' : 'Premio (opcional)'}</label>
          <input id="mod-win-prize" type="text" placeholder="${isTie ? 'Ej: Premio dividido / $10 c/u' : 'Ej: $20 / Canasta familiar'}" />
        </div>`,
      actions: [
        { label: 'Cancelar' },
        {
          label: isTie ? `Confirmar ${pendingClaims.length} ganadores y anunciar` : 'Confirmar y anunciar a todos',
          cls: 'btn-gold',
          onClick: async () => {
            try {
              const res = await api('/api/admin/claims/confirm-all', {
                method: 'POST',
                body: { prize: $('mod-win-prize').value }
              });
              applyState(res.state);
            } catch (e) { showToast(e.message, true); }
          }
        }
      ]
    });
  }

  function confirmUnlockRound() {
    openModal({
      title: '▶ ¿Descartar y seguir sacando bolas?',
      bodyHtml: '<p style="margin:0; color:var(--text-soft);">Las tablas detectadas en esta pausa se descartarán para esta ronda y podrás continuar sacando bolas del bombo.</p>',
      actions: [
        { label: 'Cancelar' },
        {
          label: 'Sí, continuar ronda',
          cls: 'btn-gold',
          onClick: async () => {
            try {
              const res = await api('/api/admin/round/unlock', {
                method: 'POST',
                body: { dismissPending: true }
              });
              showToast('▶️ Ronda desbloqueada. Puedes seguir sacando bolas.');
              applyState(res.state);
            } catch (e) { showToast(e.message, true); }
          }
        }
      ]
    });
  }

  function renderAdminWinners() {
    if (!appState || appState.role !== 'admin') return;
    const pendingClaims = (appState.claims || []).filter((c) => c.status === 'pending');
    const confirmAllBtn = $('btn-admin-confirm-all-claims');
    if (confirmAllBtn) {
      const roundPend = pendingClaims.filter((c) => c.roundNumber === appState.round.number);
      confirmAllBtn.classList.toggle('hidden', roundPend.length < 2);
      confirmAllBtn.textContent = `🏆 Confirmar todos (${roundPend.length})`;
      confirmAllBtn.onclick = () => openConfirmAllClaimsModal(roundPend);
    }
    const unlockBtn = $('btn-admin-unlock-round-win');
    if (unlockBtn) {
      const canUnlock = appState.round.locked && appState.round.lockReason === 'winner_pending' && appState.round.drawn.length < 75;
      unlockBtn.classList.toggle('hidden', !canUnlock);
      unlockBtn.onclick = () => confirmUnlockRound();
    }

    const clmEl = $('admin-claims-list');
    clmEl.innerHTML = pendingClaims.length
      ? pendingClaims.map((c) => `<div class="alert-item urgent">
          <div>
            <strong>${escapeHtml(c.avatar)} ${escapeHtml(c.playerName)} — Tabla #${c.cardNumber}</strong>
            <div style="font-size:0.8rem; color:var(--text-soft);">
              Ronda #${c.roundNumber} · ${escapeHtml(PATTERN_LABELS[c.pattern] || c.pattern)} · ${c.source === 'auto' ? '🎯 Auto-detectado en bombo' : '📣 Reclamo del jugador'} (${c.drawnCount} bolas)
            </div>
          </div>
          <div class="alert-actions">
            <button class="btn btn-gold btn-sm" data-confirm-claim="${escapeHtml(c.id)}">🏆 Confirmar Ganador</button>
            <button class="btn btn-crimson btn-sm" data-reject-claim="${escapeHtml(c.id)}">Rechazar</button>
          </div>
        </div>`).join('')
      : '<p style="color:var(--text-muted); margin:0;">No hay reclamos de ¡BINGO! pendientes.</p>';

    clmEl.querySelectorAll('[data-confirm-claim]').forEach((b) => {
      b.onclick = () => {
        const cid = b.getAttribute('data-confirm-claim');
        openModal({
          title: '🏆 Confirmar Ganador Oficial',
          bodyHtml: '<div class="field"><label class="pill-label">Premio (opcional)</label><input id="mod-win-prize" type="text" placeholder="Ej: $20 / Canasta familiar" /></div>',
          actions: [
            { label: 'Cancelar' },
            {
              label: 'Confirmar y anunciar a todos',
              cls: 'btn-gold',
              onClick: async () => {
                try {
                  const res = await api(`/api/admin/claims/${encodeURIComponent(cid)}/confirm`, {
                    method: 'POST',
                    body: { prize: $('mod-win-prize').value }
                  });
                  applyState(res.state);
                } catch (e) { showToast(e.message, true); }
              }
            }
          ]
        });
      };
    });
    clmEl.querySelectorAll('[data-reject-claim]').forEach((b) => {
      b.onclick = async () => {
        try {
          const res = await api(`/api/admin/claims/${encodeURIComponent(b.getAttribute('data-reject-claim'))}/reject`, {
            method: 'POST',
            body: { reason: 'No validado' }
          });
          applyState(res.state);
        } catch (e) { showToast(e.message, true); }
      };
    });

    $('admin-winners-tbody').innerHTML = (appState.winners || []).map((w) => `<tr>
      <td>#${w.roundNumber}</td>
      <td>${escapeHtml(w.avatar || '🏆')} <strong>${escapeHtml(w.name)}</strong></td>
      <td>${w.cardNumber ? `#${w.cardNumber}` : '—'}</td>
      <td>${escapeHtml(PATTERN_LABELS[w.pattern] || w.pattern)}</td>
      <td>${escapeHtml(w.prize || '—')}</td>
      <td>${w.drawnCount || 0}</td>
      <td><button class="btn btn-sm" data-del-win="${escapeHtml(w.id)}">✕</button></td>
    </tr>`).join('') || '<tr><td colspan="7" style="color:var(--text-muted);">Sin ganadores aún.</td></tr>';

    $('admin-winners-tbody').querySelectorAll('[data-del-win]').forEach((b) => {
      b.onclick = async () => {
        try {
          const res = await api(`/api/admin/winners/${encodeURIComponent(b.getAttribute('data-del-win'))}`, { method: 'DELETE' });
          applyState(res.state);
        } catch (e) { showToast(e.message, true); }
      };
    });
  }

  let settingsDirty = false;
  function togglePrizeFields() {
    const mode = $('set-prize-mode')?.value || 'fixed';
    $('set-prize-fixed-wrap')?.classList.toggle('hidden', mode !== 'fixed');
    $('set-prize-percent-wrap')?.classList.toggle('hidden', mode !== 'percent');
    $('set-prize-custom-wrap')?.classList.toggle('hidden', mode !== 'custom');
  }
  function syncSettingsForm() {
    if (!appState || appState.role !== 'admin' || settingsDirty) return;
    const s = appState.settings;
    $('set-title').value = s.appTitle;
    $('set-room').value = s.roomCode;
    $('set-total-cards').value = s.totalCards;
    $('set-price').value = s.cardPrice;
    $('set-currency').value = s.currency;
    $('set-max-per').value = s.maxCardsPerPlayer;
    $('set-expire-min').value = s.autoReleaseMinutes;
    if ($('set-admin-wa')) $('set-admin-wa').value = s.adminWhatsApp || '';
    if ($('set-auto-win-mode')) $('set-auto-win-mode').value = s.autoWinMode || 'pause';
    if ($('set-prize-mode')) $('set-prize-mode').value = s.prizeMode || 'fixed';
    if ($('set-prize-fixed')) $('set-prize-fixed').value = s.prizeFixed ?? 0;
    if ($('set-prize-percent')) $('set-prize-percent').value = s.prizePercent ?? 10;
    if ($('set-prize-custom')) $('set-prize-custom').value = s.prizeCustom || '';
    if ($('set-draw-time')) $('set-draw-time').value = s.drawTime || '';
    togglePrizeFields();
    $('set-payment-info').value = s.paymentInfo;
    $('set-sales-open').checked = !!s.salesOpen;
    $('set-strict-daub').checked = !!s.strictDaub;
  }

  async function loadAdminPrintPreview() {
    if (!appState || appState.role !== 'admin') return;
    try {
      const res = await api('/api/admin/cards/print', {
        method: 'POST',
        body: {
          mode: $('print-mode').value,
          start: parseInt($('print-start').value, 10) || 1,
          count: parseInt($('print-count').value, 10) || 8
        }
      });
      const sheet = $('admin-print-sheet');
      sheet.className = `print-sheet ${$('print-layout').value}`;
      if (!res.cards.length) {
        sheet.innerHTML = '<p style="color:var(--text-muted);">No hay tablas en ese filtro para imprimir.</p>';
        return;
      }
      sheet.innerHTML = res.cards.map((c) => `
        <div class="p-card">
          <div class="p-card-head">
            <span class="p-card-title">🎟️ ${escapeHtml(appState.settings.appTitle)}</span>
            <span class="p-card-num">TABLA #${c.number}</span>
          </div>
          <div class="p-grid">
            ${LETTERS.map((lt) => `<div class="p-letter" style="background:${LETTER_COLORS[lt]};">${lt}</div>`).join('')}
            ${c.cells.map((v, idx) => idx === 12 ? '<div class="p-cell p-free">★<br>LIBRE</div>' : `<div class="p-cell">${v}</div>`).join('')}
          </div>
          <div class="p-foot">
            <span>Partida: <strong>${escapeHtml(c.roomCode)}</strong></span>
            <span>Cód: <strong>${escapeHtml(c.verifyCode)}</strong></span>
            <span>${c.ownerName ? `👤 ${escapeHtml(c.ownerName)}` : c.status.toUpperCase()}</span>
          </div>
        </div>
      `).join('');
    } catch (e) { showToast(e.message, true); }
  }

  /* ============================================================
     AUTH MODALS & NAVIGATION BINDINGS
     ============================================================ */
  function showPlayerAuth(mode = 'register') {
    $('area-player').classList.add('hidden');
    $('panel-admin-login').classList.add('hidden');
    $('panel-player-auth').classList.remove('hidden');
    setAuthMode(mode);
  }
  function hideAuthPanels() {
    $('panel-player-auth').classList.add('hidden');
    $('panel-admin-login').classList.add('hidden');
    if (appState?.role === 'admin') $('area-admin').classList.remove('hidden');
    else $('area-player').classList.remove('hidden');
  }
  function setAuthMode(mode) {
    document.querySelectorAll('[data-authmode]').forEach((b) =>
      b.classList.toggle('active', b.getAttribute('data-authmode') === mode)
    );
    $('form-player-register').classList.toggle('hidden', mode !== 'register');
    $('form-player-login').classList.toggle('hidden', mode !== 'login');
  }

  function buildRegAvatars() {
    const avatars = ['😀', '😎', '🤠', '🐱', '🐶', '🦊', '⭐', '🌟', '🎈', '🎵', '👑', '🎉'];
    const strip = $('reg-avatar-strip');
    strip.innerHTML = avatars.map((a) =>
      `<button type="button" class="avatar-btn ${regAvatar === a ? 'active' : ''}" data-rav="${a}">${a}</button>`
    ).join('');
    strip.querySelectorAll('[data-rav]').forEach((b) => {
      b.onclick = () => {
        regAvatar = b.getAttribute('data-rav');
        buildRegAvatars();
      };
    });
  }

  function buildInviteMessage() {
    const s = appState.settings;
    const shareUrl = window.location.origin;
    const priceTxt = Number(s.cardPrice || 0) === 0 ? 'GRATIS' : money(s.cardPrice, s.currency);
    return `🎟️ ¡Juega *${s.appTitle}* en línea!\n\n` +
      `🔗 Entra aquí: ${shareUrl}\n` +
      `🏷️ Partida: *${s.roomCode}* (Ronda #${appState.round.number})\n` +
      `💲 Precio por tabla: *${priceTxt}*\n` +
      `🎯 Figura: *${appState.round.patternLabel}*\n\n` +
      `Regístrate con tu nombre y teléfono, elige tus tablas únicas y juega en vivo desde tu celular. ¡Suerte!`;
  }

  function openShareModal() {
    const shareUrl = window.location.origin;
    const invite = buildInviteMessage();
    openModal({
      title: '🔗 Compartir Enlace del Bingo',
      bodyHtml: `
        <p style="font-size:0.86rem; color:var(--text-soft); margin:0 0 8px;">
          Envía este enlace a tus jugadores para que entren, se registren, elijan tablas únicas y compren en línea:
        </p>
        <div class="share-link-box">
          <input id="mod-share-url" type="text" readonly value="${escapeHtml(shareUrl)}" />
          <button type="button" class="btn btn-gold btn-sm" id="mod-copy-url">Copiar</button>
        </div>
        <div class="field" style="margin-top:10px;">
          <label class="pill-label">Mensaje listo para WhatsApp o grupos</label>
          <textarea id="mod-share-msg" rows="5" readonly>${escapeHtml(invite)}</textarea>
        </div>
      `,
      actions: [
        { label: 'Cerrar' },
        {
          label: '📋 Copiar mensaje',
          keepOpen: true,
          onClick: async () => {
            await copyText(invite, '✅ Mensaje de invitación copiado.');
          }
        },
        {
          label: '📲 Enviar por WhatsApp',
          cls: 'btn-green',
          onClick: () => openWhatsApp(invite)
        }
      ]
    });
    const copyBtn = $('mod-copy-url');
    if (copyBtn) copyBtn.onclick = () => copyText(shareUrl, '✅ Enlace copiado.');
  }

  function openQuickPriceModal() {
    const s = appState.settings;
    openModal({
      title: '💲 Modificar Precio y Pagos',
      bodyHtml: `
        <div class="form-grid" style="margin-bottom:10px;">
          <div class="field">
            <label class="pill-label">Precio por tabla</label>
            <input id="qp-price" type="number" min="0" step="0.01" value="${escapeHtml(s.cardPrice)}" />
          </div>
          <div class="field">
            <label class="pill-label">Moneda</label>
            <input id="qp-currency" type="text" maxlength="8" value="${escapeHtml(s.currency)}" />
            <div class="currency-pills">
              <button type="button" class="filter-chip" data-qcur="$">$</button>
              <button type="button" class="filter-chip" data-qcur="Bs.">Bs.</button>
              <button type="button" class="filter-chip" data-qcur="USDT">USDT</button>
              <button type="button" class="filter-chip" data-qcur="€">€</button>
            </div>
          </div>
        </div>
        <div class="field" style="margin-bottom:10px;">
          <label class="pill-label">Tu WhatsApp (opcional, para recibir comprobantes)</label>
          <input id="qp-wa" type="tel" maxlength="18" value="${escapeHtml(s.adminWhatsApp || '')}" placeholder="Ej: 584141234567" />
        </div>
        <div class="field" style="margin-bottom:10px;">
          <label class="pill-label">Instrucciones de pago (Pago Móvil / Zelle / Binance)</label>
          <textarea id="qp-payinfo" maxlength="260">${escapeHtml(s.paymentInfo || '')}</textarea>
        </div>
        <label class="check-chip">
          <input id="qp-open" type="checkbox" ${s.salesOpen ? 'checked' : ''} />
          <span>Tienda abierta para recibir compras</span>
        </label>
        <p style="font-size:0.76rem; color:var(--text-muted); margin:10px 0 0;">
          El nuevo precio se aplica de inmediato a las próximas compras. Los pedidos ya enviados conservan su monto original.
        </p>
      `,
      actions: [
        { label: 'Cancelar' },
        {
          label: 'Guardar precio',
          cls: 'btn-gold',
          onClick: async () => {
            const rawPrice = $('qp-price').value.trim();
            const parsedPrice = parseFloat(rawPrice);
            if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
              showToast('Escribe un precio válido (0 o mayor).', true);
              return false;
            }
            try {
              const res = await api('/api/admin/settings', {
                method: 'POST',
                body: {
                  cardPrice: parsedPrice,
                  currency: $('qp-currency').value.trim() || '$',
                  adminWhatsApp: $('qp-wa').value.trim(),
                  paymentInfo: $('qp-payinfo').value.trim(),
                  salesOpen: $('qp-open').checked
                }
              });
              settingsDirty = false;
              showToast(`✅ Precio actualizado a ${money(res.state.settings.cardPrice, res.state.settings.currency)}.`);
              applyState(res.state);
            } catch (e) {
              showToast(e.message, true);
              return false;
            }
          }
        }
      ]
    });
    document.querySelectorAll('[data-qcur]').forEach((b) => {
      b.onclick = () => { $('qp-currency').value = b.getAttribute('data-qcur'); };
    });
  }

  function openCheckoutModal() {
    if (appState?.role !== 'player') {
      showPlayerAuth('register');
      showToast('Primero crea tu cuenta o inicia sesión para solicitar tus tablas.');
      return;
    }
    const list = Array.from(shopSelected).sort((a, b) => a - b);
    if (!list.length) return;
    const unitPrice = Math.max(0, Number(appState.settings.cardPrice || 0));
    const isFree = unitPrice === 0;
    const total = list.length * unitPrice;
    const methods = appState.paymentMethods || ['Pago Móvil', 'Transferencia', 'Zelle', 'Efectivo', 'Otro'];
    const payInfo = appState.settings.paymentInfo || '';
    const adminWa = appState.settings.adminWhatsApp || '';

    openModal({
      title: isFree ? '🎟️ Solicitar Tablas Gratis' : '💳 Solicitar Compra de Tablas',
      bodyHtml: `
        <p style="text-align:center; margin:0 0 10px;">
          Tablas únicas: <strong>${list.map((n) => `#${n}`).join(', ')}</strong><br>
          Total a pagar: <strong style="color:var(--gold-light); font-size:1.2rem;">${isFree ? 'GRATIS ($0)' : money(total)}</strong>
        </p>
        ${!isFree && payInfo ? `
          <div class="copy-pay-box">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:4px;">
              <span class="pill-label" style="margin:0;">Datos de pago</span>
              <button type="button" class="btn btn-sm" id="chk-copy-pay">Copiar datos</button>
            </div>
            <div>${escapeHtml(payInfo)}</div>
          </div>` : ''}
        ${isFree ? '' : `
          <div class="field" style="margin-bottom:10px;">
            <label class="pill-label">Método de pago</label>
            <select id="chk-method">${methods.map((m) => `<option>${escapeHtml(m)}</option>`).join('')}</select>
          </div>
          <div class="field" style="margin-bottom:10px;">
            <label class="pill-label">Referencia / Comprobante</label>
            <input id="chk-ref" type="text" maxlength="40" placeholder="Ej: 123456 (o déjalo si es Efectivo)" />
          </div>`}
        <div class="field">
          <label class="pill-label">Nota adicional (opcional)</label>
          <input id="chk-note" type="text" maxlength="100" placeholder="${isFree ? 'Ej: ¡Listo para jugar!' : 'Ej: Pago desde Banesco'}" />
        </div>
      `,
      actions: [
        { label: 'Cancelar' },
        {
          label: isFree ? 'Reservar tablas' : 'Enviar solicitud',
          cls: 'btn-gold',
          onClick: async () => {
            try {
              const methodVal = isFree ? 'Cortesía' : $('chk-method').value;
              const refVal = isFree ? 'Ronda gratis' : $('chk-ref').value.trim();
              const res = await api('/api/player/orders', {
                method: 'POST',
                body: {
                  cardNumbers: list,
                  paymentMethod: methodVal,
                  paymentRef: refVal,
                  note: $('chk-note').value.trim()
                }
              });
              shopSelected.clear();
              showToast('✅ Solicitud enviada. Apenas el administrador apruebe verás tus tablas.');
              applyState(res.state);
              switchPlayerTab('orders');
              if (adminWa && res.order) {
                const o = res.order;
                const msg = `🎟️ *Comprobante de Pago — ${appState.settings.appTitle}*\nJugador: *${o.buyerName}*\nTablas: *${o.cardNumbers.map((n) => `#${n}`).join(', ')}*\nMonto: *${isFree ? 'GRATIS' : money(o.totalAmount, o.currency)}*\nMétodo: *${o.paymentMethod}*\nReferencia: *${o.paymentRef}*\nPartida: *${appState.settings.roomCode}*`;
                openModal({
                  title: '✅ ¡Solicitud Registrada!',
                  bodyHtml: `<p style="text-align:center; color:var(--text-soft); margin:0;">Tus tablas <strong>${o.cardNumbers.map((n) => `#${n}`).join(', ')}</strong> ya quedaron reservadas solo para ti.<br><br>¿Quieres avisarle al administrador por WhatsApp para que apruebe rápido?</p>`,
                  actions: [
                    { label: 'Listo, esperar aquí' },
                    { label: '📲 Enviar por WhatsApp', cls: 'btn-green', onClick: () => openWhatsApp(msg, adminWa) }
                  ]
                });
              }
            } catch (e) {
              showToast(e.message, true);
              return false;
            }
          }
        }
      ]
    });
    const cpPay = $('chk-copy-pay');
    if (cpPay) cpPay.onclick = () => copyText(payInfo, '✅ Datos de pago copiados.');
  }

  /* ============================================================
     EVENT BINDINGS
     ============================================================ */
  document.querySelectorAll('[data-ptab]').forEach((b) =>
    b.addEventListener('click', () => switchPlayerTab(b.getAttribute('data-ptab')))
  );
  document.querySelectorAll('[data-atab]').forEach((b) =>
    b.addEventListener('click', () => switchAdminTab(b.getAttribute('data-atab')))
  );
  document.querySelectorAll('[data-authmode]').forEach((b) =>
    b.addEventListener('click', () => setAuthMode(b.getAttribute('data-authmode')))
  );

  $('winner-notice-mini')?.addEventListener('click', () => {
    winnerNoticeMinimized = false;
    renderWinnerNotice();
  });
  $('btn-header-login').onclick = () => showPlayerAuth('register');
  $('btn-switch-area').onclick = () => {
    $('area-player').classList.add('hidden');
    $('panel-player-auth').classList.add('hidden');
    $('panel-admin-login').classList.remove('hidden');
    $('admin-pin-input').focus();
  };
  $('btn-cancel-admin-login').onclick = hideAuthPanels;
  $('btn-cancel-player-auth').onclick = hideAuthPanels;
  $('btn-cancel-player-login').onclick = hideAuthPanels;
  $('btn-cards-go-login').onclick = () => showPlayerAuth('register');
  $('btn-empty-go-shop').onclick = () => switchPlayerTab('shop');
  $('btn-open-checkout').onclick = openCheckoutModal;
  $('btn-clear-cart').onclick = () => { shopSelected.clear(); renderPlayerAll(); };

  // Shop filters, search & random quick pick
  document.querySelectorAll('#shop-filter-group [data-sfilter]').forEach((b) => {
    b.addEventListener('click', () => {
      shopFilter = b.getAttribute('data-sfilter');
      renderPlayerAll();
    });
  });
  $('shop-search-input')?.addEventListener('input', (e) => {
    shopSearch = e.target.value.trim();
    renderPlayerAll();
  });
  document.querySelectorAll('[data-rpick]').forEach((b) => {
    b.addEventListener('click', () => {
      if (!appState?.settings?.salesOpen) {
        return showToast('La venta de tablas está cerrada.', true);
      }
      const count = parseInt(b.getAttribute('data-rpick'), 10) || 1;
      const avail = (appState.shopCards || [])
        .filter((c) => c.status === 'available' && !shopSelected.has(c.number))
        .map((c) => c.number);
      if (!avail.length) return showToast('No quedan más tablas disponibles.', true);
      const maxAllowed = Math.max(0, (appState.settings.maxCardsPerPlayer || 10) - shopSelected.size);
      const toPick = Math.min(count, avail.length, maxAllowed);
      if (toPick <= 0) {
        return showToast(`Máximo ${appState.settings.maxCardsPerPlayer} tablas seleccionadas.`, true);
      }
      const picked = [];
      for (let i = 0; i < toPick; i++) {
        const idx = Math.floor(Math.random() * avail.length);
        const [num] = avail.splice(idx, 1);
        shopSelected.add(num);
        picked.push(`#${num}`);
      }
      playChipTap();
      showToast(`🎲 Elegidas al azar: ${picked.join(', ')}`);
      renderPlayerAll();
    });
  });

  $('btn-banner-change-pin')?.addEventListener('click', () => {
    switchAdminTab('settings');
    setTimeout(() => $('pin-current')?.focus(), 100);
  });
  $('btn-admin-share-modal')?.addEventListener('click', openShareModal);
  $('btn-adm-sales-share')?.addEventListener('click', openShareModal);
  $('btn-adm-quick-price')?.addEventListener('click', openQuickPriceModal);

  $('btn-toggle-player-board').onclick = () => $('player-board-drawer').classList.toggle('hidden');
  $('btn-close-player-board').onclick = () => $('player-board-drawer').classList.add('hidden');

  $('btn-sound-toggle').onclick = () => {
    prefs.soundOn = !prefs.soundOn;
    savePrefs();
    renderHeader();
    if (!prefs.soundOn) {
      clearSpeechTracking();
      try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
      showToast('🔇 Sonido silenciado');
      return;
    }
    ensureAudio();
    // Desbloqueo dentro del mismo clic (obligatorio en móviles).
    const unlocked = unlockSpeech(prefs.voiceOn ? '¡Sonido activado!' : '');
    if (unlocked) {
      showToast('🔊 Sonido activado');
      if (!getSpanishVoices().length) setVoiceStatus('Buscando voces en español…');
    } else {
      speechFallback('Este navegador no tiene voz.');
      showToast('🔇 Sin voz en este navegador. Se usará aviso sonoro.', true);
    }
  };

  $('btn-logout').onclick = async () => {
    let nextState = null;
    try {
      const res = await api('/api/auth/logout', { method: 'POST' });
      nextState = res.state || null;
    } catch { /* ignore */ }
    shopSelected.clear();
    adminSelected.clear();
    settingsDirty = false;
    setToken('');
    if (nextState) applyState(nextState);
    else await refreshState();
    switchPlayerTab('shop');
    showToast('Sesión cerrada.');
  };

  // Player Auth forms
  $('form-player-register').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const res = await api('/api/auth/player/register', {
        method: 'POST',
        body: {
          name: $('reg-name').value.trim(),
          phone: $('reg-phone').value.trim(),
          pin: $('reg-pin').value.trim(),
          avatar: regAvatar
        }
      });
      setToken(res.token);
      hideAuthPanels();
      applyState(res.state);
      showToast(`¡Bienvenido ${res.state.user.avatar} ${res.state.user.name}!`);
    } catch (err) { showToast(err.message, true); }
  };

  $('form-player-login').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const res = await api('/api/auth/player/login', {
        method: 'POST',
        body: {
          phone: $('login-phone').value.trim(),
          pin: $('login-pin').value.trim()
        }
      });
      setToken(res.token);
      hideAuthPanels();
      applyState(res.state);
      showToast(`¡Hola de nuevo, ${res.state.user.name}!`);
    } catch (err) { showToast(err.message, true); }
  };

  // Admin Login
  $('form-admin-login').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const res = await api('/api/auth/admin/login', {
        method: 'POST',
        body: { pin: $('admin-pin-input').value.trim() }
      });
      $('admin-pin-input').value = '';
      setToken(res.token);
      settingsDirty = false;
      applyState(res.state);
      showToast('👑 Panel de Administrador desbloqueado.');
    } catch (err) { showToast(err.message, true); }
  };

  // Player token style & clear marks
  document.querySelectorAll('#player-token-seg .seg-btn').forEach((b) => {
    b.onclick = async () => {
      try {
        const res = await api('/api/player/profile', {
          method: 'POST',
          body: { tokenStyle: b.getAttribute('data-token') }
        });
        playChipTap();
        applyState(res.state);
      } catch (e) { showToast(e.message, true); }
    };
  });
  $('btn-player-clear-marks').onclick = async () => {
    try {
      const res = await api('/api/player/marks/clear', { method: 'POST' });
      showToast('Marcas limpiadas.');
      applyState(res.state);
    } catch (e) { showToast(e.message, true); }
  };

  // Admin Caller controls
  document.querySelectorAll('#admin-autowin-mode-seg [data-awmode]').forEach((b) => {
    b.addEventListener('click', async () => {
      const mode = b.getAttribute('data-awmode');
      try {
        const res = await api('/api/admin/settings', { method: 'POST', body: { autoWinMode: mode } });
        const labels = {
          pause: '⏸ Modo: Pausar y avisar al Admin',
          announce: '🎉 Modo: Anuncio automático con confeti',
          off: '✋ Modo: Detección automática desactivada'
        };
        showToast(labels[mode] || '✅ Modo actualizado.');
        applyState(res.state);
      } catch (e) { showToast(e.message, true); }
    });
  });
  $('btn-draw-ball').onclick = async () => {
    if (appState?.round?.locked) {
      return showToast('🔒 Ronda bloqueada. Confirma al ganador o inicia una Nueva Ronda.', true);
    }
    ensureAudio();
    const cage = $('admin-cage-sphere');
    cage.classList.add('spinning');
    $('btn-draw-ball').disabled = true;
    setTimeout(async () => {
      try {
        const res = await api('/api/admin/draw', { method: 'POST' });
        if (res.state) applyState(res.state, true);
      } catch (e) { showToast(e.message, true); }
      cage.classList.remove('spinning');
      $('btn-draw-ball').disabled = !!appState?.round?.locked;
    }, 420);
  };
  $('btn-auto-toggle').onclick = async () => {
    if (!appState?.round?.autoDrawing && appState?.round?.locked) {
      return showToast('🔒 Ronda bloqueada. Confirma al ganador o inicia una Nueva Ronda.', true);
    }
    ensureAudio();
    try {
      await api('/api/admin/draw/auto', {
        method: 'POST',
        body: { enabled: !appState?.round?.autoDrawing }
      });
    } catch (e) { showToast(e.message, true); }
  };
  $('admin-auto-speed-range').onchange = async (e) => {
    $('admin-auto-speed-label').textContent = `${e.target.value} seg`;
    try {
      await api('/api/admin/settings', { method: 'POST', body: { autoSpeed: parseInt(e.target.value, 10) } });
    } catch (err) { showToast(err.message, true); }
  };
  $('admin-pattern-select').onchange = async (e) => {
    try {
      const res = await api('/api/admin/pattern', { method: 'POST', body: { pattern: e.target.value } });
      applyState(res.state);
    } catch (err) { showToast(err.message, true); }
  };
  $('admin-toggle-voice').onchange = (e) => { prefs.voiceOn = e.target.checked; savePrefs(); };
  $('admin-toggle-rhymes').onchange = async (e) => {
    try {
      await api('/api/admin/settings', { method: 'POST', body: { rhymesOn: e.target.checked } });
    } catch (err) { showToast(err.message, true); }
  };
  $('admin-voice-select').onchange = (e) => {
    prefs.voiceName = e.target.value; savePrefs();
    speak('¡Hola! Así sonará la voz del bingo.', true);
  };
  $('admin-voice-style').onchange = (e) => {
    prefs.voiceStyle = e.target.value; savePrefs();
    speak('¡Que empiece la suerte!', true);
  };
  $('btn-test-voice').onclick = () => {
    ensureAudio(); playBallPop();
    const unlocked = unlockSpeech('¡Prueba de voz! B, veinticuatro. ¡A jugar!');
    if (!unlocked) {
      speechFallback('Este navegador no tiene voz.');
      showToast('🔇 Sin voz en este navegador. Se usará aviso sonoro.', true);
    }
  };

  $('btn-toggle-sales-quick').onclick = async () => {
    try {
      const next = !appState.settings.salesOpen;
      const res = await api('/api/admin/settings', { method: 'POST', body: { salesOpen: next } });
      showToast(next ? '🔓 Ventas abiertas.' : '🔒 Ventas cerradas.');
      applyState(res.state);
    } catch (e) { showToast(e.message, true); }
  };
  $('btn-admin-share-wa').onclick = () => {
    openWhatsApp(buildInviteMessage());
  };

  function confirmResetRound(mode) {
    openModal({
      title: mode === 'reset_sales' ? '⚠️ Reiniciar TODO el inventario' : '🔄 Nueva Ronda',
      bodyHtml: mode === 'reset_sales'
        ? '<p>Se reiniciará el bombo Y se liberarán <strong>todas las tablas vendidas y pendientes</strong> para empezar una nueva venta desde cero.</p>'
        : '<p>Se reiniciará el tablero de 75 bolas y las marcas para la siguiente ronda. <strong>Las tablas vendidas se conservan.</strong></p>',
      actions: [
        { label: 'Cancelar' },
        {
          label: mode === 'reset_sales' ? 'Sí, reiniciar todo' : 'Sí, nueva ronda',
          cls: 'btn-crimson',
          onClick: async () => {
            try {
              const res = await api('/api/admin/round/reset', { method: 'POST', body: { mode } });
              showToast('Nueva ronda lista.');
              applyState(res.state);
            } catch (e) { showToast(e.message, true); }
          }
        }
      ]
    });
  }
  $('btn-admin-reset-round').onclick = () => confirmResetRound('keep_sales');
  $('btn-set-round-keep').onclick = () => confirmResetRound('keep_sales');
  $('btn-set-round-reset').onclick = () => confirmResetRound('reset_sales');

  // Admin inventory actions
  $('btn-adm-select-none').onclick = () => { adminSelected.clear(); renderAdminAll(false); };
  $('btn-adm-assign-modal').onclick = () => {
    const pre = Array.from(adminSelected).sort((a, b) => a - b).join(', ');
    const usersOpts = (appState.users || []).map((u) => `<option value="${escapeHtml(u.id)}">${escapeHtml(u.name)} (${escapeHtml(u.phone)})</option>`).join('');
    openModal({
      title: '➕ Asignar Tablas Manualmente',
      bodyHtml: `
        <div class="field" style="margin-bottom:10px;">
          <label class="pill-label">Números de tabla (separados por coma)</label>
          <input id="asg-nums" type="text" value="${escapeHtml(pre)}" placeholder="Ej: 1, 2, 5" />
        </div>
        <div class="field" style="margin-bottom:10px;">
          <label class="pill-label">Usuario registrado (opcional)</label>
          <select id="asg-uid"><option value="">— Comprador nuevo / efectivo —</option>${usersOpts}</select>
        </div>
        <div class="field" style="margin-bottom:10px;">
          <label class="pill-label">Nombre del comprador</label>
          <input id="asg-name" type="text" maxlength="30" placeholder="Ej: Pedro Gómez" />
        </div>
        <div class="field">
          <label class="pill-label">Teléfono (opcional)</label>
          <input id="asg-phone" type="tel" maxlength="18" placeholder="Ej: 04141234567" />
        </div>`,
      actions: [
        { label: 'Cancelar' },
        {
          label: 'Asignar como vendidas',
          cls: 'btn-gold',
          onClick: async () => {
            const nums = $('asg-nums').value.split(/[\s,;]+/).map((x) => parseInt(x, 10)).filter((n) => n >= 1);
            const payload = {
              cardNumbers: nums,
              userId: $('asg-uid').value || undefined,
              buyerName: $('asg-name').value.trim(),
              buyerPhone: $('asg-phone').value.trim()
            };
            try {
              const res = await api('/api/admin/cards/assign', { method: 'POST', body: payload });
              adminSelected.clear();
              showToast('Tablas asignadas.');
              applyState(res.state);
            } catch (e) {
              if (e.status === 409 && e.data?.requiresConfirm === 'card_conflict') {
                const ok = window.confirm(`${e.message}\n\n¿Seguro que deseas reasignarlas?`);
                if (!ok) return false;
                try {
                  const res2 = await api('/api/admin/cards/assign', { method: 'POST', body: { ...payload, force: true } });
                  adminSelected.clear();
                  showToast('Tablas reasignadas.');
                  applyState(res2.state);
                  return;
                } catch (e2) {
                  showToast(e2.message, true);
                  return false;
                }
              }
              showToast(e.message, true);
              return false;
            }
          }
        }
      ]
    });
  };
  $('btn-adm-release-sel').onclick = async () => {
    const nums = Array.from(adminSelected);
    if (!nums.length) return showToast('Selecciona al menos una tabla primero.', true);
    try {
      const res = await api('/api/admin/cards/release', { method: 'POST', body: { cardNumbers: nums } });
      adminSelected.clear();
      showToast('Tablas liberadas.');
      applyState(res.state);
    } catch (e) { showToast(e.message, true); }
  };
  $('btn-adm-block-sel').onclick = async () => {
    const nums = Array.from(adminSelected);
    if (!nums.length) return showToast('Selecciona al menos una tabla primero.', true);
    try {
      const res = await api('/api/admin/cards/block', { method: 'POST', body: { cardNumbers: nums, blocked: true } });
      adminSelected.clear();
      showToast('Tablas bloqueadas.');
      applyState(res.state);
    } catch (e) { showToast(e.message, true); }
  };
  $('btn-adm-unblock-sel').onclick = async () => {
    const nums = Array.from(adminSelected);
    if (!nums.length) return showToast('Selecciona al menos una tabla primero.', true);
    try {
      const res = await api('/api/admin/cards/block', { method: 'POST', body: { cardNumbers: nums, blocked: false } });
      adminSelected.clear();
      showToast('Tablas desbloqueadas.');
      applyState(res.state);
    } catch (e) { showToast(e.message, true); }
  };

  // Admin verifier
  $('btn-admin-verify').onclick = async () => {
    const cardNumber = parseInt($('admin-verify-input').value, 10);
    if (!cardNumber) return showToast('Escribe un número de tabla.', true);
    try {
      const { verification: v } = await api('/api/admin/verify', { method: 'POST', body: { cardNumber } });
      const drawnSet = new Set(v.drawn);
      const missSet = new Set(v.missingIndices);
      const highSet = new Set(v.highlight);
      let banner = '';
      if (v.isOfficialWinner) {
        playFanfare(); launchConfetti();
        banner = `<div class="verify-banner valid"><span>🎉 ¡GANADOR VÁLIDO! — Tabla #${v.cardNumber}</span><span>${escapeHtml(v.ownerName)}</span></div>`;
      } else if (v.numbersMatch && !v.isPaid) {
        banner = `<div class="verify-banner invalid"><span>⚠️ NO VÁLIDA: Tabla #${v.cardNumber} NO ESTÁ PAGADA (${escapeHtml(v.status.toUpperCase())})</span></div>`;
      } else {
        banner = `<div class="verify-banner invalid"><span>😅 No completa — Tabla #${v.cardNumber}</span><span>Faltan ${v.missingLabels.length}</span></div>`;
      }
      const grid = `<div class="verify-grid">
        ${LETTERS.map((lt) => `<div class="v-head" style="background:${LETTER_COLORS[lt]};">${lt}</div>`).join('')}
        ${v.cells.map((val, i) => {
          let cls = 'v-cell';
          if (i === 12) cls += ' free-v';
          else if (missSet.has(i)) cls += ' miss';
          else if (highSet.has(i) && drawnSet.has(val)) cls += ' hit';
          else if (drawnSet.has(val)) cls += ' hit-bonus';
          return `<div class="${cls}">${i === 12 ? '★<br>LIBRE' : val}</div>`;
        }).join('')}
      </div>`;
      $('admin-verify-result').innerHTML = `${banner}${grid}
        <p style="font-size:0.8rem; color:var(--text-soft); margin:6px 0 0; text-align:center;">
          Estado: <strong>${escapeHtml(v.status.toUpperCase())}</strong> ·
          Dueño: <strong>${escapeHtml(v.ownerName || 'Sin asignar')}</strong> ·
          Cód: <strong>${escapeHtml(v.verifyCode)}</strong>
          ${v.missingLabels.length ? `<br>Faltan: <strong style="color:#fca5a5;">${escapeHtml(v.missingLabels.join(', '))}</strong>` : ''}
        </p>`;
    } catch (e) { showToast(e.message, true); }
  };

  // Manual winner
  $('form-admin-winner').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const res = await api('/api/admin/winners', {
        method: 'POST',
        body: {
          name: $('win-name').value.trim(),
          cardNumber: parseInt($('win-card').value, 10) || 0,
          prize: $('win-prize').value.trim()
        }
      });
      $('win-name').value = '';
      $('win-card').value = '0';
      $('win-prize').value = '';
      applyState(res.state);
    } catch (err) { showToast(err.message, true); }
  };
  $('btn-share-winners-wa').onclick = () => {
    const lines = (appState.winners || []).map((w, i) =>
      `${i + 1}. ${w.avatar || '🏆'} ${w.name} — Ronda #${w.roundNumber}, Tabla #${w.cardNumber || '—'}${w.prize ? ` (${w.prize})` : ''}`
    ).join('\n');
    if (!lines) return showToast('No hay ganadores todavía.', true);
    openWhatsApp(`🏆 *Ganadores Oficiales — ${appState.settings.appTitle}*\n\n${lines}`);
  };
  $('btn-export-winners-csv').onclick = async () => {
    try {
      const res = await fetch('/api/admin/winners/csv', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('Error exportando CSV');
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `ganadores-${appState.settings.roomCode}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) { showToast(e.message, true); }
  };
  $('btn-clear-winners').onclick = () => {
    openModal({
      title: '¿Borrar historial de ganadores?',
      bodyHtml: '<p>Se eliminarán todos los registros de ganadores.</p>',
      actions: [
        { label: 'Cancelar' },
        {
          label: 'Sí, borrar',
          cls: 'btn-crimson',
          onClick: async () => {
            const res = await api('/api/admin/winners/clear', { method: 'POST' });
            applyState(res.state);
          }
        }
      ]
    });
  };

  // Settings form
  $('form-admin-settings').addEventListener('input', () => { settingsDirty = true; });
  $('set-prize-mode')?.addEventListener('change', togglePrizeFields);
  $('form-admin-settings').onsubmit = async (e) => {
    e.preventDefault();
    const parsedPrice = parseFloat($('set-price').value);
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      return showToast('El precio por tabla debe ser un número válido (0 o mayor).', true);
    }
    const parsedPrizeFixed = parseFloat($('set-prize-fixed').value);
    if (!Number.isFinite(parsedPrizeFixed) || parsedPrizeFixed < 0) {
      return showToast('El premio fijo debe ser un número válido (0 o mayor).', true);
    }
    const parsedPrizePercent = parseFloat($('set-prize-percent').value);
    if (!Number.isFinite(parsedPrizePercent) || parsedPrizePercent < 0 || parsedPrizePercent > 100) {
      return showToast('El porcentaje del premio debe estar entre 0 y 100.', true);
    }
    const payload = {
      appTitle: $('set-title').value.trim(),
      roomCode: $('set-room').value.trim(),
      totalCards: parseInt($('set-total-cards').value, 10) || 100,
      cardPrice: parsedPrice,
      currency: $('set-currency').value.trim() || '$',
      maxCardsPerPlayer: parseInt($('set-max-per').value, 10) || 10,
      autoReleaseMinutes: parseInt($('set-expire-min').value, 10) || 0,
      adminWhatsApp: $('set-admin-wa')?.value.trim() || '',
      autoWinMode: $('set-auto-win-mode')?.value || 'pause',
      prizeMode: $('set-prize-mode')?.value || 'fixed',
      prizeFixed: parsedPrizeFixed,
      prizePercent: parsedPrizePercent,
      prizeCustom: $('set-prize-custom')?.value.trim() || '',
      drawTime: $('set-draw-time')?.value || '',
      paymentInfo: $('set-payment-info').value.trim(),
      salesOpen: $('set-sales-open').checked,
      strictDaub: $('set-strict-daub').checked
    };
    try {
      const res = await api('/api/admin/settings', { method: 'POST', body: payload });
      settingsDirty = false;
      showToast(res.priceChanged
        ? `✅ Precio actualizado a ${money(res.state.settings.cardPrice, res.state.settings.currency)}.`
        : '✅ Configuración guardada.');
      applyState(res.state);
    } catch (err) {
      if (err.status === 409 && err.data?.requiresConfirm === 'room_change') {
        const ok = window.confirm(`${err.message}\n\n¿Deseas cambiar el código de partida de todos modos?`);
        if (!ok) return;
        try {
          const res2 = await api('/api/admin/settings', { method: 'POST', body: { ...payload, confirmRoomChange: true } });
          settingsDirty = false;
          showToast('✅ Configuración y código de partida actualizados.');
          applyState(res2.state);
        } catch (err2) { showToast(err2.message, true); }
        return;
      }
      showToast(err.message, true);
    }
  };
  $('form-admin-pin').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const res = await api('/api/admin/pin', {
        method: 'POST',
        body: {
          currentPin: $('pin-current').value.trim(),
          newPin: $('pin-new').value.trim()
        }
      });
      $('pin-current').value = '';
      $('pin-new').value = '';
      if (res.state) applyState(res.state);
      showToast('🔐 PIN de administrador actualizado.');
    } catch (err) { showToast(err.message, true); }
  };

  $('btn-load-print').onclick = loadAdminPrintPreview;
  $('btn-print-now').onclick = async () => {
    await loadAdminPrintPreview();
    window.print();
  };

  /* ============================================================
     BOOT
     ============================================================ */
  window.addEventListener('resize', resizeEffects);
  bindSpeechVoices();
  bindSpeechUnlockOnGesture();
  resizeEffects();
  buildRegAvatars();
  refreshState();
  connectSse();
})();
