// /api/get-random-phone.js
// ✅ Multi-agencia por query ?agency_id=17
// ✅ Flag ADS vs NORMAL por query ?ads=true/false (también acepta ads/normal)
// ✅ Query a usar:
//    ADS:    GET https://tuapp.vercel.app/api/get-random-phone?agency_id=ID&ads=true
//    NORMAL: GET https://tuapp.vercel.app/api/get-random-phone?agency_id=ID&ads=false
// ❌ Sin fallback: si falla upstream o no hay número => 503

const CONFIG = {
  TIMEOUT_MS: 2500,
  MAX_RETRIES: 2,
  UPSTREAM_BASE: "https://api.asesadmin.com/api/v1",
};

const pickRandom = (arr) => arr[Math.floor(Math.random() * arr.length)];

function normalizePhone(raw) {
  let phone = String(raw || "").replace(/\D+/g, "");
  if (phone.length === 10) phone = "54" + phone; // AR
  if (!phone || phone.length < 8) return null;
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

  // CORS (por si Whapify ejecuta desde browser; si es server-to-server, no molesta)
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "GET") {
    return res.status(405).json({ error: "METHOD_NOT_ALLOWED" });
  }

  // ✅ params
  const agencyId = parseAgencyId(req.query.agency_id);
  if (!agencyId) {
    return res.status(400).json({
      error: "MISSING_OR_INVALID_AGENCY_ID",
      expected: "agency_id=17",
    });
  }

  const useAds = parseBool(req.query.ads) ?? false; // default NORMAL
  const API_URL = `${CONFIG.UPSTREAM_BASE}/agency/${agencyId}/random-contact`;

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
      ads_len: adsList.length,
      normal_len: normalList.length,
      upstream: upstreamMeta,
      ms: Date.now() - startedAt,
    });
  }

  const phone = normalizePhone(pickRandom(pool));
  if (!phone) {
    return res.status(503).json({
      error: "INVALID_NUMBER",
      agency_id: agencyId,
      use_ads: useAds,
      source,
      ms: Date.now() - startedAt,
    });
  }

  return res.status(200).json({
    number: phone,
    agency_id: agencyId,
    chosen_from: source,
    use_ads: useAds,
    ms: Date.now() - startedAt,
  });
}
