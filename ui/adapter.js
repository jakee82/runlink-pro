// RunLink Pro — Vékony UI Adapter ("Kinézet-illesztő")
// Csak a DOM eseményeket köti be és kirajzolja az engine állapotát.

import { engine, PRESETS, DEFAULT_HEALTH, HEALTH_EDITABLE_KEYS, HEALTH_NUMERIC_KEYS, HEALTH_DECIMAL_KEYS } from '../core/engine.js';

let logRange = 'day', logMode = 'all', selectedRunIdx = 0;

const $ = id => document.getElementById(id);

function renderAll() {
  const s = engine.state;
  $('btnSwitchUser').textContent = `Profil: ${engine.activeUser || '--'}`;
  $('hrHeroBpm').textContent = s.bpm ? s.bpm : '--';
  $('kpiTargetSpeed').textContent = s.targetSpeed != null ? Number(s.targetSpeed).toFixed(1) : '--';
  $('kpiSpeed').textContent = Number(s.speed || 0).toFixed(1);
  $('kpiPace').textContent = engine.formatPace(s.speed);
  $('kpiDist').textContent = Number(s.distanceKm || 0).toFixed(2);
  $('kpiTime').textContent = engine.formatMMSS(s.elapsedSec);
  $('kpiKcal').textContent = Math.round(s.kcal || 0);
  $('btnStartStopToggle').textContent = s.running ? 'Megállítás' : 'Indítás';
  $('btnStartStopToggle').classList.toggle('is-running', Boolean(s.running));
  $('logSaveFeedbackPill').textContent = s.lastSaveStatus || 'Utolsó mentés: --';

  // Egészség nézet
  const h = s.manualEdit?.active && s.manualEdit.draft ? s.manualEdit.draft : s.health;
  $('hBpm').textContent = s.bpm ?? '--';
  $('hRestingHr').textContent = h.restingHr ?? '--';
  $('hHrv').textContent = h.hrv ?? '--';
  $('hBodyBattery').textContent = h.bodyBattery ?? '--';
  $('hSleep').textContent = h.sleepHours != null ? Number(h.sleepHours).toFixed(1) : '--';
  $('hSleepScore').textContent = h.sleepScore ?? '--';
  $('hStress').textContent = h.stress ?? '--';
  $('hReadiness').textContent = h.readiness ?? '--';
  $('hSteps').textContent = h.steps != null ? Number(h.steps).toLocaleString('hu-HU') : '--';
  $('hActiveMin').textContent = h.activeMin ?? '--';
  $('hSpo2').textContent = h.spo2 ?? '--';
  $('hVo2').textContent = h.vo2Max != null ? Number(h.vo2Max).toFixed(1) : '--';
  $('hLoad').textContent = h.load7d ?? '--';
  $('hWeight').textContent = h.weightKg != null ? Number(h.weightKg).toFixed(1) : '--';
  $('hFitnessAge').textContent = h.fitnessAge != null ? Number(h.fitnessAge).toFixed(1) : '--';
  $('healthSourcePill').textContent = `Forrás: ${s.manualEdit?.active ? 'kézi szerkesztés' : (h.source || 'helyi')}`;

  // Javasolt terv
  const p = s.proposedPlan;
  if (p && Array.isArray(p.blocks) && p.blocks.length) {
    $('proposedPlanPill').textContent = p.approved ? 'Jóváhagyott' : 'Jóváhagyásra vár';
    $('proposedPlanMeta').textContent = `${p.name} · ${p.metaSummary || ''}`;
    $('proposedPlanBlocks').innerHTML = p.blocks.map((b, i) => `<div class="block-row"><span><b>${i + 1}. ${b.name}</b> — ${b.min}p · ${Number(b.speed).toFixed(1)} km/h · ${b.zone}</span></div>`).join('');
  }

  // Blokkok
  $('blockList').innerHTML = (s.blocks || []).map((b, i) => `<div class="block-row"><span><b>${i + 1}. ${b.name}</b> — ${b.min}p · ${Number(b.speed).toFixed(1)} km/h · ${b.zone}</span></div>`).join('');
}

function renderLogs() {
  const runs = logMode === 'live' ? engine.cachedRuns.filter(r => !r.isSim) : engine.cachedRuns;
  const load7d = engine.computeLocalLoad7d(runs);
  $('log7dSummaryPill').textContent = `7 nap: ${load7d.km7d.toFixed(2)} km · ${load7d.count7d} futás`;
  $('logList').innerHTML = runs.map((r, i) => {
    const m = engine.computeRunMetrics(r);
    return `<div class="log-item ${i === selectedRunIdx ? 'active' : ''}" data-idx="${i}"><div><b>${r.date || 'Ismeretlen'}</b> · <span class="muted">${r.label || 'Futás'}</span><br>Összes: ${m.totalKm.toFixed(2)} km · ${r.kcal || 0} kcal</div></div>`;
  }).join('');
}

// Navigáció
document.querySelectorAll('.nav button').forEach(btn => btn.addEventListener('click', () => {
  document.querySelectorAll('.nav button').forEach(b => b.classList.remove('active'));
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  btn.classList.add('active');
  $('view-' + btn.dataset.view).classList.add('active');
  if (btn.dataset.view === 'log') renderLogs();
}));

// Auth
$('btnSwitchUser').onclick = () => $('authModal').classList.add('open');
$('btnRegisterUser').onclick = async () => {
  const res = await engine.registerUser($('authUserInput').value, $('authPassInput').value);
  if (!res.ok) return $('authStatusMsg').textContent = res.error;
  $('authModal').classList.remove('open');
};
$('btnLoginUser').onclick = async () => {
  const res = await engine.loginUser($('authUserInput').value, $('authPassInput').value);
  if (!res.ok) return $('authStatusMsg').textContent = res.error;
  $('authModal').classList.remove('open');
};

// Tervező & Garmin
$('btnGenerateProposal').onclick = () => engine.generatePlannerProposal(true);
$('btnApproveProposedPlan').onclick = () => {
  const p = engine.state.proposedPlan;
  if (!p?.blocks?.length) return;
  engine.state.blocks = p.blocks.map(b => ({ ...b }));
  p.approved = true;
  engine.persistUserState();
  renderAll();
};
$('btnSaveGoal').onclick = async () => {
  engine.savePlannerGoal({ targetKm: $('goalKmInput').value, targetMinutes: $('goalMinInput').value, deadline: $('goalDeadlineInput').value });
  await engine.generatePlannerProposal(true);
};
$('btnGarminSync').onclick = async () => {
  const btn = $('btnGarminSync');
  btn.disabled = true; btn.textContent = 'Töltés...';
  try { await engine.syncGarminHealth(null, true); btn.textContent = 'Kész ✓'; }
  catch (e) { engine.logSvc('Garmin Sync hiba: ' + e.message); }
  finally { btn.disabled = false; setTimeout(() => { btn.textContent = 'GARMIN SYNC'; }, 2000); }
};

// Engine események
engine.addEventListener('state:changed', renderAll);
engine.addEventListener('logs:changed', renderLogs);
engine.addEventListener('log:svc', e => { $('serviceLog').textContent = e.detail.line + '\n' + $('serviceLog').textContent; });

const existingUser = engine.getSavedSessionUser();
if (existingUser) { $('authModal').classList.remove('open'); engine.loadUserState(existingUser); }
renderAll();
