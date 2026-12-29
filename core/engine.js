// RunLink Pro — Headless Core Engine ("Agy")
// DOM-mentes logika: állapot, profilok, tervezőmotor, FTMS/HR BLE, IndexedDB, Garmin sync.

const USERS_KEY = 'runlink_users_v1';
const SESSION_USER_KEY = 'runlink_active_user_v1';
const DB_NAME = 'RunLinkDB';
const STORE = 'runs';
const ACTIVE_SPEED_THRESHOLD = 5.0;
const WORKER_URL = 'https://runlink-garmin.jakus-istvan.workers.dev';
const SYNC_KEY = '';

export const PRESETS = {
  base: [
    { name: 'Bemelegítés (0%)', min: 5, speed: 5.5, zone: 'Z1' },
    { name: 'Aerob alap (0%)', min: 15, speed: 7.0, zone: 'Z2' },
    { name: 'Kitartás (0%)', min: 10, speed: 7.5, zone: 'Z2' },
    { name: 'Levezetés (0%)', min: 5, speed: 5.0, zone: 'Z1' }
  ],
  tempo: [
    { name: 'Bemelegítés (0%)', min: 5, speed: 5.5, zone: 'Z1' },
    { name: 'Tempó 1 (0%)', min: 10, speed: 8.0, zone: 'Z3' },
    { name: 'Pihenő (0%)', min: 5, speed: 6.0, zone: 'Z2' },
    { name: 'Levezetés (0%)', min: 5, speed: 5.0, zone: 'Z1' }
  ],
  pyramid: [
    { name: 'Z1 start (0%)', min: 5, speed: 5.5, zone: 'Z1' },
    { name: 'Z2 fel (0%)', min: 10, speed: 7.0, zone: 'Z2' },
    { name: 'Z3 csúcs (0%)', min: 8, speed: 8.0, zone: 'Z3' }
  ]
};

export const DEFAULT_HEALTH = {
  restingHr: null, hrv: null, hrvStatus: null, bodyBattery: null,
  sleepHours: null, sleepScore: null, stress: null, readiness: null,
  steps: null, activeMin: null, spo2: null, vo2Max: null,
  fitnessAge: null, load7d: null, trainingStatus: null, weightKg: null,
  syncedMaxHr: null, syncedFields: [], manualOverrides: {},
  updatedAt: null, source: 'nincs'
};

export const HEALTH_EDITABLE_KEYS = [
  'restingHr', 'hrv', 'bodyBattery', 'sleepHours', 'sleepScore',
  'stress', 'readiness', 'steps', 'activeMin', 'spo2',
  'vo2Max', 'weightKg', 'fitnessAge', 'hrvStatus', 'trainingStatus'
];
export const HEALTH_NUMERIC_KEYS = new Set([
  'restingHr', 'hrv', 'bodyBattery', 'sleepHours', 'sleepScore',
  'stress', 'readiness', 'steps', 'activeMin', 'spo2',
  'vo2Max', 'weightKg', 'fitnessAge'
]);
export const HEALTH_DECIMAL_KEYS = new Set(['sleepHours', 'vo2Max', 'weightKg', 'fitnessAge']);

export class RunLinkEngine extends EventTarget {
  constructor() {
    super();
    this.activeUser = null;
    this.state = {
      maxHr: 179, targetZone: null, autoZoneMode: 'off',
      hrCooldownMs: 12000, hrStepKmh: 0.5, hrZoneBias: 0,
      bpm: null, speed: 0, targetSpeed: 7.0, distanceKm: 0, elapsedSec: 0,
      running: false, starting: false, simActive: false,
      ftmsConnected: false, hrConnected: false, ftmsDataReceived: false,
      saving: false, lastSaveHash: '', lastSaveAt: 0, lastHrCtrlAt: 0, lastSampleSec: -1,
      hrSamples: [], maxHrSeen: 0, kcal: 0,
      zoneSec: { Z1: 0, Z2: 0, Z3: 0, Z4: 0, Z5: 0 },
      samples: [], age: null, maxHrManualOverride: false,
      health: { ...DEFAULT_HEALTH },
      manualEdit: { active: false, draft: null, snapshotBefore: null, syncedKeys: [] },
      manualBlockOverride: false,
      proposedPlan: null, blocks: [], savedPlans: [],
      activePlanId: 'default-base', editingBlockIdx: null,
      blockIdx: 0, blockElapsedSec: 0,
      ftmsDevice: null, hrDevice: null, ftmsServer: null, ftmsSvc: null, ftmsControlChar: null,
      wakeLock: null, sessionId: null, sessionStartedAt: null,
      telemetryEvents: [], savedThisSession: false,
      lastSaveStatus: 'Még nincs mentett futás ebben a munkamenetben',
      autoSpeedOnBlock: true, allowFallbackSpeed: true,
      diag: { pkt2acd: 0, pkt2a37: 0, ctrlWritable: false, lastHex: '--', lastCtrlResp: '--' }
    };
    this.tickTimer = null;
    this.liveSimTimer = null;
    this.cachedRuns = [];
  }

  emit(type, payload = {}) {
    this.dispatchEvent(new CustomEvent(type, { detail: { state: this.state, user: this.activeUser, ...payload } }));
  }

  uKey(name) { return `runlink_u_${encodeURIComponent(String(name).toLowerCase())}`; }
  loadUsers() { return JSON.parse(localStorage.getItem(USERS_KEY) || '{}'); }
  saveUsers(obj) { localStorage.setItem(USERS_KEY, JSON.stringify(obj)); }

  async hashPass(user, pass) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${user.toLowerCase()}:${pass}`));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  getSavedSessionUser() {
    const saved = sessionStorage.getItem(SESSION_USER_KEY);
    const users = this.loadUsers();
    if (saved && users[saved.toLowerCase()]) return users[saved.toLowerCase()].displayName || saved;
    return null;
  }

  async registerUser(u, p) {
    const name = String(u || '').trim();
    if (name.length < 2 || String(p || '').length < 4) return { ok: false, error: 'Legalább 2 karakteres név és 4 karakteres jelszó kell.' };
    const users = this.loadUsers(), k = name.toLowerCase();
    if (users[k]) return { ok: false, error: 'Ez a felhasználónév már létezik.' };
    users[k] = { displayName: name, hash: await this.hashPass(name, p) };
    this.saveUsers(users);
    await this.loadUserState(name);
    return { ok: true, user: name };
  }

  async loginUser(u, p) {
    const name = String(u || '').trim();
    const users = this.loadUsers(), rec = users[name.toLowerCase()];
    if (!rec || rec.hash !== await this.hashPass(name, p)) return { ok: false, error: 'Hibás felhasználónév vagy jelszó.' };
    const display = rec.displayName || name;
    await this.loadUserState(display);
    return { ok: true, user: display };
  }

  async loadUserState(username) {
    this.activeUser = username;
    sessionStorage.setItem(SESSION_USER_KEY, username);
    const raw = JSON.parse(localStorage.getItem(this.uKey(username)) || 'null') || {};
    this.state.age = (raw.age != null && raw.age !== '') ? Number(raw.age) : null;
    this.state.maxHrManualOverride = Boolean(raw.maxHrManualOverride);
    this.state.health = { ...DEFAULT_HEALTH, ...(raw.health || {}) };
    this.resolveEffectiveMaxHr(raw.maxHr);
    this.state.proposedPlan = raw.proposedPlan || null;
    this.state.blocks = Array.isArray(raw.blocks) ? raw.blocks : [];
    this.state.savedPlans = Array.isArray(raw.savedPlans) ? raw.savedPlans : [];
    this.state.activePlanId = this.state.savedPlans[0]?.id || null;
    this.resetSessionCounters('');
    this.cachedRuns = await this.getRuns().catch(() => []);
    this.emit('state:changed');
    this.emit('logs:changed', { runs: this.cachedRuns });
  }

  persistUserState() {
    if (!this.activeUser) return;
    localStorage.setItem(this.uKey(this.activeUser), JSON.stringify({
      age: this.state.age,
      maxHrManualOverride: this.state.maxHrManualOverride,
      maxHr: this.state.maxHr,
      health: this.state.health,
      proposedPlan: this.state.proposedPlan,
      blocks: this.state.blocks,
      savedPlans: this.state.savedPlans
    }));
  }

  sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
  dvToHex(dv) { return Array.from({ length: dv.byteLength }, (_, i) => dv.getUint8(i).toString(16).padStart(2, '0')).join(' ').toUpperCase(); }
  formatPace(s) { if (!s || s <= 0.1) return '--:--'; const sec = Math.round(3600 / s); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; }
  formatMMSS(sec) { const s = Math.max(0, Math.round(sec)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }
  getZoneIndex(bpm, maxHr = this.state.maxHr) { const cuts = [0.60, 0.70, 0.80, 0.90, 1.0].map(p => Math.round(maxHr * p)); const i = cuts.findIndex(c => bpm <= c); return i === -1 ? 4 : i; }
  zoneTargetBpm(zStr, maxHr = this.state.maxHr) { const z = Number(String(zStr || 'Z2').replace('Z', '')) || 2; return Math.round(maxHr * ({ 1: 0.56, 2: 0.66, 3: 0.76, 4: 0.86, 5: 0.95 }[z] || 0.66)); }
  getZoneBpmRange(zStr, maxHr = this.state.maxHr, restingHr = this.state.health?.restingHr) {
    const zKey = String(zStr || 'Z2').toUpperCase();
    const ranges = { Z1: [0.50, 0.60], Z2: [0.60, 0.70], Z3: [0.70, 0.80], Z4: [0.80, 0.90], Z5: [0.90, 1.00] };
    const r = ranges[zKey] || ranges.Z2;
    const rhr = Number(restingHr);
    if (Number.isFinite(rhr) && rhr > 30 && rhr < maxHr - 20) {
      const hrr = maxHr - rhr;
      return { lo: Math.round(rhr + hrr * r[0]), hi: Math.round(rhr + hrr * r[1]), mode: 'HRR' };
    }
    return { lo: Math.round(maxHr * r[0]), hi: Math.round(maxHr * r[1]), mode: 'MAX' };
  }

  resolveEffectiveMaxHr(fallbackMaxHr = null) {
    const syncedMax = Number(this.state.health?.syncedMaxHr);
    const hasSyncedMax = Number.isFinite(syncedMax) && syncedMax >= 130 && syncedMax <= 225;
    const ageNum = Number(this.state.age);
    const hasAge = Number.isFinite(ageNum) && ageNum >= 14 && ageNum <= 100;
    const ageEst = hasAge ? Math.max(130, Math.min(220, 220 - ageNum)) : null;
    let effective = 179, sourceLabel = 'Számított (alap)';
    if (hasSyncedMax && !this.state.maxHrManualOverride) { effective = Math.round(syncedMax); sourceLabel = 'Óra/Sync'; }
    else if (this.state.maxHrManualOverride && hasAge) { effective = ageEst; sourceLabel = `Kézi életkor (220 - ${ageNum})`; }
    else if (hasAge) { effective = ageEst; sourceLabel = `Számított (220 - ${ageNum})`; }
    else if (hasSyncedMax) { effective = Math.round(syncedMax); sourceLabel = 'Óra/Sync'; }
    else if (Number.isFinite(Number(fallbackMaxHr)) && Number(fallbackMaxHr) >= 130) { effective = Math.round(Number(fallbackMaxHr)); sourceLabel = 'Számított (profil)'; }
    this.state.maxHr = effective;
    return { effective, sourceLabel, hasSyncedMax };
  }

  logTelemetry(type, detail = {}) {
    this.state.telemetryEvents.push({
      ts: new Date().toISOString(), tMs: Date.now(), sessionId: this.state.sessionId || null,
      tSec: this.state.elapsedSec || 0, blockIdx: this.state.blockIdx || 0,
      bpm: this.state.bpm ?? null, speed: Number(this.state.speed || 0),
      distanceKm: Number((this.state.distanceKm || 0).toFixed(3)), type, ...detail
    });
    if (this.state.telemetryEvents.length > 25000) this.state.telemetryEvents.shift();
  }

  logSvc(msg) { this.emit('log:svc', { line: `[${new Date().toLocaleTimeString()}] ${msg}` }); }

  getPlannerGoal() {
    const key = `runlink_goal_${encodeURIComponent((this.activeUser || 'default').toLowerCase())}`;
    return JSON.parse(localStorage.getItem(key) || 'null') || { targetKm: 7.0, targetMinutes: 60, deadline: '2027-04-10', inclinePct: 0, speedStep: 0.5 };
  }
  savePlannerGoal(goal) {
    const key = `runlink_goal_${encodeURIComponent((this.activeUser || 'default').toLowerCase())}`;
    const clean = { targetKm: Math.max(1, Math.min(42.2, Number(goal.targetKm) || 7.0)), targetMinutes: Math.max(10, Math.min(360, Math.round(Number(goal.targetMinutes) || 60))), deadline: goal.deadline || '2027-04-10', inclinePct: 0, speedStep: 0.5 };
    localStorage.setItem(key, JSON.stringify(clean));
    return clean;
  }
  getAdvPlannerSettings() {
    const key = `runlink_adv_${encodeURIComponent((this.activeUser || 'default').toLowerCase())}`;
    return JSON.parse(localStorage.getItem(key) || 'null') || { enabled: false, weeklyKmLimit: 42, greenBuildMin: 45, speedFilter: 'active' };
  }
  saveAdvPlannerSettings(cfg) {
    const key = `runlink_adv_${encodeURIComponent((this.activeUser || 'default').toLowerCase())}`;
    const clean = { enabled: Boolean(cfg.enabled), weeklyKmLimit: Math.max(20, Math.min(120, Math.round(Number(cfg.weeklyKmLimit) || 42))), greenBuildMin: Math.max(30, Math.min(90, Math.round(Number(cfg.greenBuildMin) || 45))), speedFilter: cfg.speedFilter === 'avg' ? 'avg' : 'active' };
    localStorage.setItem(key, JSON.stringify(clean));
    return clean;
  }
  computeLocalLoad7d(runs = this.cachedRuns) {
    const cutoff = Date.now() - 7 * 24 * 3600 * 1000;
    const recent = (runs || []).filter(r => (Number(r.timestamp) || 0) >= cutoff);
    return { km7d: Number(recent.reduce((s, r) => s + (Number(r.distanceKm) || 0), 0).toFixed(2)), min7d: Math.round(recent.reduce((s, r) => s + (Number(r.durationSec) || 0), 0) / 60), count7d: recent.length };
  }
  computeRecoveryScore(health, localLoad) {
    const h = health || {}, missing = [], reasons = [];
    let score = 65;
    if (h.bodyBattery != null && h.bodyBattery !== '') { const bb = Number(h.bodyBattery); score += bb >= 75 ? 10 : bb >= 50 ? 2 : bb >= 35 ? -12 : -24; reasons.push(`BB ${bb}`); } else missing.push('Body Battery');
    if (h.sleepScore != null && h.sleepScore !== '') { const ss = Number(h.sleepScore); score += ss >= 80 ? 8 : ss >= 65 ? 1 : -14; } else missing.push('Alvás');
    if (String(h.hrvStatus || '').toUpperCase().includes('UNBAL')) { score -= 16; reasons.push('HRV eltérő'); }
    const limit = this.getAdvPlannerSettings().enabled ? this.getAdvPlannerSettings().weeklyKmLimit : 32;
    if (localLoad && localLoad.km7d > limit) { score -= 10; reasons.push(`7n táv ${localLoad.km7d} km`); }
    score = Math.max(15, Math.min(98, Math.round(score)));
    const band = score >= 72 ? 'GREEN' : (score >= 48 ? 'YELLOW' : 'RED');
    return { score, band, confidence: missing.length === 0 ? 'MAGAS' : 'KÖZEPES', missing, reasons };
  }

  async generatePlannerProposal(showToast = false) {
    if (!this.activeUser) return;
    const goal = this.getPlannerGoal();
    const localLoad = this.computeLocalLoad7d(this.cachedRuns);
    const rec = this.computeRecoveryScore(this.state.health, localLoad);
    const totalMin = Math.max(20, Math.round(Number(goal.targetMinutes) || 35));
    const mainSpeed = rec.band === 'RED' ? 4.5 : (rec.band === 'YELLOW' ? 6.5 : 7.0);
    const warmMin = Math.max(5, Math.round(totalMin * 0.14));
    const coolMin = Math.max(5, Math.round(totalMin * 0.14));
    const mainMin = Math.max(5, totalMin - warmMin - coolMin);
    this.state.proposedPlan = {
      name: `Auto · ${rec.band}`,
      fetchedAt: new Date().toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' }),
      approved: false,
      metaSummary: `Készültség ${rec.score}/100 (${rec.band}) · 7n ${localLoad.km7d} km · 0% dőlés`,
      blocks: [
        { name: 'Bemelegítés (0%)', min: warmMin, speed: 4.5, zone: 'Z1' },
        { name: 'Aerob alap (0%)', min: mainMin, speed: mainSpeed, zone: 'Z2' },
        { name: 'Levezetés (0%)', min: coolMin, speed: 4.5, zone: 'Z1' }
      ]
    };
    this.persistUserState();
    this.emit('state:changed');
    if (showToast) this.logSvc('Tervezőmotor: új javaslat frissítve.');
  }

  stopTimersAndSession(pillLabel = 'Megállítva') {
    this.state.running = false; this.state.starting = false; this.state.simActive = false;
    clearInterval(this.tickTimer); clearInterval(this.liveSimTimer);
    this.tickTimer = null; this.liveSimTimer = null;
    this.emit('session:stopped', { pillLabel });
  }

  resetSessionCounters(reason = '') {
    this.stopTimersAndSession('Készenlét');
    Object.assign(this.state, {
      elapsedSec: 0, distanceKm: 0, kcal: 0, hrSamples: [], maxHrSeen: 0,
      zoneSec: { Z1: 0, Z2: 0, Z3: 0, Z4: 0, Z5: 0 }, samples: [], telemetryEvents: [],
      sessionId: null, sessionStartedAt: null, savedThisSession: false, lastSampleSec: -1,
      blockIdx: 0, blockElapsedSec: 0, ftmsDataReceived: false, lastHrCtrlAt: 0,
      targetSpeed: this.state.blocks.length ? (Number(this.state.blocks[0]?.speed) || null) : null
    });
    if (!this.state.ftmsConnected) this.state.speed = 0;
    if (reason) this.logSvc(`Számlálók nullázva (${reason}).`);
    this.emit('state:changed');
  }

  async sendFtmsCommand(opCode, extraBytes = []) {
    if (!this.state.ftmsConnected || !this.state.ftmsControlChar) { this.logSvc('0x2AD9: nincs vezérlő'); return false; }
    try {
      if (opCode !== 0x00) await this.state.ftmsControlChar.writeValue(new Uint8Array([0x00]));
      await this.state.ftmsControlChar.writeValue(new Uint8Array([opCode, ...extraBytes]));
      return true;
    } catch (e) { this.logSvc(`0x2AD9 hiba: ${e.message}`); return false; }
  }

  async sendTargetSpeedKmh(kmh) {
    const c = Math.max(0.5, Math.min(18, Number(kmh) || 3.0));
    const raw = Math.round(c * 100);
    this.state.targetSpeed = c; this.state.speed = c;
    this.emit('state:changed');
    return this.sendFtmsCommand(0x02, [raw & 0xff, (raw >> 8) & 0xff]);
  }

  userStoreName() { return `${STORE}_${(this.activeUser || 'default').toLowerCase()}`; }
  openDb() {
    const sName = this.userStoreName();
    return new Promise((res, rej) => {
      const req = indexedDB.open(DB_NAME, 2);
      req.onupgradeneeded = () => { const db = req.result; if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true }); if (!db.objectStoreNames.contains(sName)) db.createObjectStore(sName, { keyPath: 'id', autoIncrement: true }); };
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
  }
  async saveRun(run) { const db = await this.openDb(), tx = db.transaction(this.userStoreName(), 'readwrite'); tx.objectStore(this.userStoreName()).add(run); return new Promise(r => tx.oncomplete = r); }
  async deleteRunById(id) { if (!id) return; const db = await this.openDb(), tx = db.transaction(this.userStoreName(), 'readwrite'); tx.objectStore(this.userStoreName()).delete(id); return new Promise(r => tx.oncomplete = r); }
  async getRuns() { const db = await this.openDb(), tx = db.transaction(this.userStoreName(), 'readonly'); const req = tx.objectStore(this.userStoreName()).getAll(); return new Promise(r => req.onsuccess = () => r(req.result.reverse())); }

  async saveCurrent(label = 'Élő futás', isSim = false, force = false) {
    if (this.state.saving || !this.activeUser) return;
    const hash = `${label}|${isSim}|${this.state.elapsedSec}|${this.state.distanceKm.toFixed(2)}|${Math.round(this.state.kcal)}`;
    if (!force && hash === this.state.lastSaveHash && (Date.now() - this.state.lastSaveAt) < 10000) return;
    this.state.saving = true;
    try {
      const avgSpeed = this.state.elapsedSec > 0 ? Number(((this.state.distanceKm / this.state.elapsedSec) * 3600).toFixed(2)) : 0;
      const avgHr = this.state.hrSamples.length ? Math.round(this.state.hrSamples.reduce((a, b) => a + b, 0) / this.state.hrSamples.length) : 0;
      await this.saveRun({
        timestamp: Date.now(), date: new Date().toLocaleString('hu-HU'), label, isSim,
        distanceKm: this.state.distanceKm, durationSec: this.state.elapsedSec, avgSpeed,
        avgPace: this.formatPace(avgSpeed), avgHr, maxHr: this.state.maxHrSeen || avgHr || 0,
        kcal: Math.round(this.state.kcal), zoneSec: { ...this.state.zoneSec }, blocks: this.state.blocks, samples: this.state.samples.slice()
      });
      this.state.lastSaveHash = hash; this.state.lastSaveAt = Date.now(); this.state.savedThisSession = true;
      this.state.lastSaveStatus = `Utolsó futás mentve (${new Date().toLocaleTimeString('hu-HU', { hour: '2-digit', minute: '2-digit' })} · ${this.state.distanceKm.toFixed(2)} km)`;
      this.cachedRuns = await this.getRuns();
      this.emit('logs:changed', { runs: this.cachedRuns });
      this.emit('state:changed');
    } finally { this.state.saving = false; }
  }

  async syncGarminHealth(date = null, force = true) {
    const now = new Date();
    const iso = date || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const headers = { Accept: 'application/json' };
    if (SYNC_KEY) headers['X-Sync-Key'] = SYNC_KEY;
    const q = new URLSearchParams({ date: iso, user: this.activeUser || 'default' });
    if (force) q.set('force', '1');
    const res = await fetch(`${WORKER_URL}/?${q.toString()}`, { headers, cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data || data.ok !== true || !data.health) throw new Error(data?.error || 'Érvénytelen válasz');
    const h = data.health;
    const patch = { source: data.activeSource || data.source || 'Garmin API', updatedAt: Date.now(), syncedFields: [] };
    const map = { restingHr: 'restingHr', steps: 'steps', stress: 'stress', bodyBattery: 'bodyBattery', spo2: 'spo2', hrv: 'hrv', hrvStatus: 'hrvStatus', activeMinutes: 'activeMin', sleepHours: 'sleepHours', sleepScore: 'sleepScore', readiness: 'readiness', vo2Max: 'vo2Max', fitnessAge: 'fitnessAge', load7d: 'load7d', trainingStatus: 'trainingStatus', weightKg: 'weightKg' };
    for (const [src, dst] of Object.entries(map)) {
      if (h[src] != null && !this.state.health.manualOverrides?.[dst]) { patch[dst] = h[src]; patch.syncedFields.push(dst); }
    }
    if (h.maxHr != null) patch.syncedMaxHr = Number(h.maxHr);
    this.state.health = { ...this.state.health, ...patch };
    this.resolveEffectiveMaxHr(this.state.maxHr);
    this.persistUserState();
    await this.generatePlannerProposal(false);
    this.emit('state:changed');
    return data;
  }

  computeRunMetrics(run) {
    const samples = Array.isArray(run.samples) ? run.samples : [];
    let totalSec = Number(run.durationSec) || 0, totalKm = Number(run.distanceKm) || 0, activeSec = 0, activeKm = 0;
    for (let i = 1; i < samples.length; i++) {
      const dt = Math.max(1, (Number(samples[i].t) || i) - (Number(samples[i - 1].t) || (i - 1)));
      const spd = Number(samples[i].speed ?? samples[i - 1].speed) || 0;
      if (spd > ACTIVE_SPEED_THRESHOLD) { activeSec += dt; activeKm += (spd * dt) / 3600; }
    }
    return { totalSec, totalKm, totalPace: this.formatPace(totalSec > 0 ? (totalKm / totalSec) * 3600 : 0), activeSec, activeKm, activePace: this.formatPace(activeSec > 0 ? (activeKm / activeSec) * 3600 : 0), activeRatioPct: totalKm > 0 ? Math.round((activeKm / totalKm) * 100) : 0 };
  }
}

export const engine = new RunLinkEngine();
```[cite: 25, 27]
