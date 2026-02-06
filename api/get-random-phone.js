// /api/get-random-phone.js
// ✅ Multi-agencia por query ?agency_id=17
// ✅ Flag ADS vs NORMAL por query ?ads=true/false (también acepta ads/normal)
// ✅ Selector de upstream por query ?url=ases|foxy  (OBLIGATORIO)
// ✅ Query a usar:
//    ADS:    GET https://tuapp.vercel.app/api/get-random-phone?agency_id=ID&ads=true&url=ases
//    NORMAL: GET https://tuapp.vercel.app/api/get-random-phone?agency_id=ID&ads=false&url=foxy
// ❌ Sin fallback: si falla upstream o no hay número => 503
// ✅ Devuelve number (549...) y number_local (sin 549)

const CONFIG = {
  TIMEOUT_MS: 2500,
  MAX_RETRIES: 2,
  UPSTREAMS: {
    ases: "https://api.asesadmin.com/api/v1",
    foxy: "https://api.foxyadminbot.info/api/v1",
  },
};

const pickRandom = (arr) => arr[Math.floor(Math.random() * arr.length)];

function normalizePhone(raw) {
  let phone = String(raw || "").replace(/\D+/g, "");
  // si viene sin código país (10 dígitos), asumimos AR
  if (phone.length === 10) phone = "54" + phone;
  if (!phone || phone.length < 8) return null;
  return phone;
}

function toLocalAR(phone) {
  // 549XXXXXXXXX -> XXXXXXXXX
  if (phone.startsWith("549")) return phone.slice(3);
  // 54XXXXXXXXXX -> XXXXXXXXXX
  if (phone.startsWith("54")) return phone.slice(2);
  return phone;
}

function parseBool(v) {
  if (typeof v === "boolean") return v;
  const s = String(v ?? "").trim().toLowerCase();
  if (["1", "true", "yes", "y", "on", "ads"].includes(s)) return true;
  if (["0", "false", "no", "n", "off", "normal"].includes(s)) return false;
  return null;
}

function parseAgencyId(v) {
  const s = String(v ?? "").trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseUpstreamKey(v) {
  const key = String(v ?? "").trim().toLowerCase();
  if (!key) return null;
  return Object.prototype.hasOwnProperty.call(CONFIG.UPSTREAMS, key) ? key : null;
}

async function fetchJsonWithTimeout(url, timeoutMs) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  const started = Date.now();

  try {
    const res = await fetch(url, {
      headers: {
        "Cache-Control": "no-store",
        "Accept": "application/json",
      },
      signal: ctrl.signal,
    });

    const ms = Date.now() - started;
    const text = await res.text();

    if (!res.ok) {
      const err = new Error(`Upstream HTTP ${res.status}`);
      err.http_status = res.status;
      err.ms = ms;
      err.body = text?.slice(0, 300) || "";
      throw err;
    }

    let json;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      const err = new Error("Upstream returned non-JSON");
      err.http_status = res.status;
      err.ms = ms;
      err.body = text?.slice(0, 300) || "";
      throw err;
    }

    return { json, ms, status: res.status };
  } finally {
    clearTimeout(t);
  }
}

export default async function handler(req, res) {
  const startedAt = Date.now();

  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Pragma", "no-cache");

  // CORS (no molesta si Whapify es server-to-server)
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "GET") {
    return res.status(405).json({ error: "METHOD_NOT_ALLOWED" });
  }

  // Params
  const agencyId = parseAgencyId(req.query.agency_id);
  if (!agencyId) {
    return res.status(400).json({
      error: "MISSING_OR_INVALID_AGENCY_ID",
      expected: "agency_id=17",
    });
  }

  const useAds = parseBool(req.query.ads) ?? false; // default NORMAL

  // ✅ REQUIRED: url=ases|foxy
  const upstreamKey = parseUpstreamKey(req.query.url);
  if (!upstreamKey) {
    return res.status(400).json({
      error: "MISSING_OR_INVALID_URL",
      expected: "url=ases | url=foxy",
      allowed: Object.keys(CONFIG.UPSTREAMS),
    });
  }

  const upstreamBase = CONFIG.UPSTREAMS[upstreamKey];
  const API_URL = `${upstreamBase}/agency/${agencyId}/random-contact`;

  // Upstream con retries
  let data = null;
  let upstreamMeta = { attempts: 0, last_error: null, ms: null, status: null };

  for (let attempt = 1; attempt <= CONFIG.MAX_RETRIES && !data; attempt++) {
    upstreamMeta.attempts = attempt;
    try {
      const r = await fetchJsonWithTimeout(API_URL, CONFIG.TIMEOUT_MS);
      data = r.json;
      upstreamMeta.ms = r.ms;
      upstreamMeta.status = r.status;
    } catch (e) {
      upstreamMeta.last_error = e?.message || "unknown";
      upstreamMeta.status = e?.http_status || null;
    }
  }

  if (!data) {
    return res.status(503).json({
      error: "UPSTREAM_FAIL",
      agency_id: agencyId,
      use_ads: useAds,
      url: upstreamKey,
      upstream: upstreamMeta,
      ms: Date.now() - startedAt,
    });
  }

  const adsList = Array.isArray(data?.ads?.whatsapp) ? data.ads.whatsapp : [];
  const normalList = Array.isArray(data?.whatsapp) ? data.whatsapp : [];

  const pool = useAds ? adsList : normalList;
  const source = useAds ? "ads.whatsapp" : "whatsapp";

  if (!pool.length) {
    return res.status(503).json({
      error: "NO_NUMBER_AVAILABLE",
      reason: `${source} vacío`,
      agency_id: agencyId,
      use_ads: useAds,
      url: upstreamKey,
      ads_len: adsList.length,
      normal_len: normalList.length,
      upstream: upstreamMeta,
      ms: Date.now() - startedAt,
    });
  }

  const phoneFull = normalizePhone(pickRandom(pool));
  if (!phoneFull) {
    return res.status(503).json({
      error: "INVALID_NUMBER",
      agency_id: agencyId,
      use_ads: useAds,
      url: upstreamKey,
      source,
      ms: Date.now() - startedAt,
    });
  }

  const phoneLocal = toLocalAR(phoneFull);

  return res.status(200).json({
    number: phoneFull,          // 549XXXXXXXXX (wa.me)
    number_local: phoneLocal,   // sin 549 (mostrar)
    agency_id: agencyId,
    chosen_from: source,
    use_ads: useAds,
    url: upstreamKey,           // ases | foxy
    ms: Date.now() - startedAt,
  });
}
