(() => {
  const WORKER_URL = "https://runlink-garmin.jakus-istvan.workers.dev";
  const STORAGE_KEY = "runlink_garmin_health_v1";
  const SYNC_KEY = ""; // Ha állítottál be SYNC_KEY secretet a Workerben, ide másold be

  function todayIso() {
    return new Date().toISOString().slice(0, 10);
  }

  function formatTime(iso) {
    if (!iso) return "--";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "--";
    return d.toLocaleTimeString("hu-HU", { hour: "2-digit", minute: "2-digit" });
  }

  function setCardValue(labelText, valueText) {
    const target = labelText.trim().toLowerCase();
    const nodes = Array.from(document.querySelectorAll("div, span, p, small, label, button"));

    for (const el of nodes) {
      if (el.children.length > 0) continue;
      if (el.textContent && el.textContent.trim().toLowerCase() === target) {
        const card = el.closest("div");
        if (!card) continue;

        // Keressük meg a kártyán belüli értékmezőt (ami nem maga a címke)
        const candidates = Array.from(card.querySelectorAll("div, span, strong, b")).filter(
          (n) => n !== el && n.children.length === 0
        );

        const valueEl =
          candidates.find((n) => n.textContent.trim() === "--" || n.textContent.trim() === "---") ||
          candidates[0];

        if (valueEl) {
          valueEl.textContent = valueText;
          return true;
        }
      }
    }
    return false;
  }

  function setSourceLabel(text) {
    const nodes = Array.from(document.querySelectorAll("div, span, p"));
    const srcEl = nodes.find(
      (n) => n.children.length === 0 && n.textContent && n.textContent.trim().startsWith("Forrás:")
    );
    if (srcEl) {
      srcEl.textContent = `Forrás: ${text}`;
    }
  }

  function applyHealthToUi(payload) {
    if (!payload || !payload.health) return;
    const h = payload.health;

    if (h.restingHr !== null && h.restingHr !== undefined) {
      setCardValue("Nyugalmi HR", String(h.restingHr));
    }
    if (h.steps !== null && h.steps !== undefined) {
      setCardValue("Lépés", Number(h.steps).toLocaleString("hu-HU"));
    }
    if (h.stress !== null && h.stress !== undefined) {
      setCardValue("Stressz", String(h.stress));
    }
    if (h.bodyBattery !== null && h.bodyBattery !== undefined) {
      setCardValue("Body Battery", String(h.bodyBattery));
    }
    if (h.spo2 !== null && h.spo2 !== undefined) {
      setCardValue("SpO2 (%)", `${h.spo2}%`);
    }
    if (h.activeMinutes !== null && h.activeMinutes !== undefined) {
      setCardValue("Aktív perc", String(h.activeMinutes));
    }

    setCardValue("Frissítve", formatTime(payload.fetchedAt));
    setSourceLabel("Garmin API");

    window.dispatchEvent(new CustomEvent("runlink:garmin-health", { detail: payload }));
  }

  async function syncGarminHealth(date = todayIso()) {
    const headers = { Accept: "application/json" };
    if (SYNC_KEY) headers["X-Sync-Key"] = SYNC_KEY;

    const url = `${WORKER_URL}?date=${encodeURIComponent(date)}`;
    const res = await fetch(url, { method: "GET", headers });
    if (!res.ok) {
      throw new Error(`Worker HTTP ${res.status}`);
    }

    const data = await res.json();
    if (!data || data.ok !== true) {
      throw new Error(data?.error || "Érvénytelen Worker válasz");
    }

    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    applyHealthToUi(data);
    return data;
  }

  // Globális elérés (ha gombhoz vagy konzolhoz akarod kötni)
  window.RunLinkGarminSync = {
    sync: syncGarminHealth,
    applyCached: () => {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) applyHealthToUi(JSON.parse(raw));
      } catch {}
    }
  };

  // Induláskor gyorsítótár, majd friss lekérés
  window.addEventListener("DOMContentLoaded", () => {
    window.RunLinkGarminSync.applyCached();
    syncGarminHealth().catch((err) => console.warn("Garmin sync hiba:", err));
  });
})();
