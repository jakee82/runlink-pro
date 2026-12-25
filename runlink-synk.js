(() => {
  const DEFAULT_WORKER_URL = "https://runlink-garmin.jakus-istvan.workers.dev";
  const STORAGE_PREFIX = "runlink_sync_v1_";

  const getActiveUser = () => {
    try {
      const raw = localStorage.getItem("runlink_session") || localStorage.getItem("runlink_active_user");
      if (!raw) return "default";
      if (raw.startsWith("{")) {
        const parsed = JSON.parse(raw);
        return (parsed.username || parsed.user || "default").toLowerCase();
      }
      return raw.toLowerCase();
    } catch {
      return "default";
    }
  };

  const loadConfig = (user) => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_PREFIX + user) || "{}");
      return {
        workerUrl: saved.workerUrl || DEFAULT_WORKER_URL,
        syncKey: saved.syncKey || ""
      };
    } catch {
      return { workerUrl: DEFAULT_WORKER_URL, syncKey: "" };
    }
  };

  const saveConfig = (user, cfg) => {
    localStorage.setItem(STORAGE_PREFIX + user, JSON.stringify(cfg));
  };

  const renderHealthMetrics = (health = {}) => {
    const labels = [
      ["Nyugalmi HR", health.restingHr != null ? `${health.restingHr} bpm` : "—"],
      ["HRV", health.hrv != null ? `${health.hrv} ms` : "—"],
      ["Body Battery", health.bodyBattery != null ? `${health.bodyBattery}` : "—"],
      ["Alvás", health.sleepHours != null ? `${health.sleepHours} óra` : "—"],
      ["Alváspontszám", health.sleepScore != null ? `${health.sleepScore}` : "—"],
      ["Stressz", health.stress != null ? `${health.stress}` : "—"],
      ["Lépések", health.steps != null ? `${health.steps}` : "—"],
      ["VO2 Max", health.vo2Max != null ? `${health.vo2Max}` : "—"]
    ];
    return labels
      .map(
        ([k, v]) =>
          `<div style="background:#141a24;border:1px solid #283244;border-radius:10px;padding:8px 10px;">
            <div style="font-size:11px;color:#9fb0c8;">${k}</div>
            <div style="font-size:15px;font-weight:700;color:#eef4ff;">${v}</div>
          </div>`
      )
      .join("");
  };

  const injectSyncCard = () => {
    if (document.getElementById("runlink-api-sync-card")) return;
    const host =
      document.querySelector("#view-health") ||
      document.querySelector('[data-view="health"]') ||
      document.querySelector("main") ||
      document.body;

    const user = getActiveUser();
    const cfg = loadConfig(user);

    const card = document.createElement("section");
    card.id = "runlink-api-sync-card";
    card.style.cssText =
      "margin:16px 0;padding:14px;border-radius:14px;background:#0f141c;border:1px solid #263142;color:#eef4ff;font-family:system-ui,-apple-system,sans-serif;";

    card.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <div>
          <div style="font-size:15px;font-weight:700;">Reggeli frissítés API-ból</div>
          <div id="rl-sync-user" style="font-size:12px;color:#9fb0c8;">Profil: ${user}</div>
        </div>
        <button id="rl-sync-btn" type="button" style="padding:9px 14px;border-radius:10px;border:0;background:#2563eb;color:#fff;font-weight:600;cursor:pointer;">
          Reggeli frissítés API-ból
        </button>
      </div>
      <div style="display:grid;gap:8px;margin-top:12px;">
        <label style="font-size:12px;color:#b8c7dc;">
          Worker URL
          <input id="rl-worker-url" type="url" value="${cfg.workerUrl}" placeholder="https://runlink-garmin.jakus-istvan.workers.dev"
            style="width:100%;margin-top:4px;padding:8px 10px;border-radius:8px;border:1px solid #2c384b;background:#161d29;color:#fff;box-sizing:border-box;">
        </label>
        <label style="font-size:12px;color:#b8c7dc;">
          Sync Key (opcionális)
          <input id="rl-sync-key" type="password" value="${cfg.syncKey}" placeholder="X-Sync-Key"
            style="width:100%;margin-top:4px;padding:8px 10px;border-radius:8px;border:1px solid #2c384b;background:#161d29;color:#fff;box-sizing:border-box;">
        </label>
      </div>
      <div id="rl-sync-status" style="margin-top:10px;font-size:12px;color:#9fb0c8;">Kész a szinkronizálásra.</div>
      <div id="rl-sync-metrics" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:10px;"></div>
      <div id="rl-plan-approval" style="display:none;margin-top:12px;padding:10px;border-radius:10px;background:#152033;border:1px solid #31486b;">
        <div id="rl-plan-title" style="font-weight:700;font-size:13px;"></div>
        <pre id="rl-plan-blocks" style="margin:6px 0 10px;font-size:11px;white-space:pre-wrap;color:#dbeafe;"></pre>
        <button id="rl-approve-plan" type="button" style="padding:7px 12px;border-radius:8px;border:0;background:#16a34a;color:#fff;font-weight:600;cursor:pointer;">
          Javaslat jóváhagyása
        </button>
      </div>
    `;

    host.appendChild(card);

    const urlInput = card.querySelector("#rl-worker-url");
    const keyInput = card.querySelector("#rl-sync-key");
    const statusEl = card.querySelector("#rl-sync-status");
    const metricsEl = card.querySelector("#rl-sync-metrics");
    const approvalBox = card.querySelector("#rl-plan-approval");
    const planTitleEl = card.querySelector("#rl-plan-title");
    const planBlocksEl = card.querySelector("#rl-plan-blocks");
    const syncBtn = card.querySelector("#rl-sync-btn");
    const approveBtn = card.querySelector("#rl-approve-plan");

    let pendingPlan = null;

    const persistInputs = () => {
      const activeUser = getActiveUser();
      card.querySelector("#rl-sync-user").textContent = `Profil: ${activeUser}`;
      saveConfig(activeUser, {
        workerUrl: (urlInput.value || DEFAULT_WORKER_URL).trim().replace(/\/+$/, ""),
        syncKey: keyInput.value.trim()
      });
    };

    urlInput.addEventListener("change", persistInputs);
    keyInput.addEventListener("change", persistInputs);

    syncBtn.addEventListener("click", async () => {
      persistInputs();
      const activeUser = getActiveUser();
      const cfgNow = loadConfig(activeUser);
      const endpoint = `${cfgNow.workerUrl}/?user=${encodeURIComponent(activeUser)}`;

      syncBtn.disabled = true;
      statusEl.textContent = "Lekérés folyamatban...";

      try {
        const headers = {};
        if (cfgNow.syncKey) headers["X-Sync-Key"] = cfgNow.syncKey;

        const res = await fetch(endpoint, { method: "GET", headers });
        const data = await res.json().catch(() => ({}));

        if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }

        statusEl.textContent = `Frissítve: ${new Date(data.fetchedAt || Date.now()).toLocaleTimeString()}`;
        metricsEl.innerHTML = renderHealthMetrics(data.health);

        if (data.proposedPlan) {
          pendingPlan = data.proposedPlan;
          planTitleEl.textContent = data.proposedPlan.name || "Javasolt edzésterv";
          planBlocksEl.textContent = JSON.stringify(data.proposedPlan.blocks || [], null, 2);
          approvalBox.style.display = "block";
        }
      } catch (err) {
        statusEl.textContent = `Hiba: ${err.message}`;
      } finally {
        syncBtn.disabled = false;
      }
    });

    approveBtn.addEventListener("click", () => {
      if (!pendingPlan) return;
      localStorage.setItem(`${STORAGE_PREFIX}${getActiveUser()}_approved_plan`, JSON.stringify(pendingPlan));
      window.dispatchEvent(new CustomEvent("runlink:plan-approved", { detail: pendingPlan }));
      statusEl.textContent = `Jóváhagyva: ${pendingPlan.name}`;
      approvalBox.style.display = "none";
    });
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", injectSyncCard);
  } else {
    injectSyncCard();
  }
})();
