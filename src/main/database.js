// ─── SoundCord — Database (Supabase) ─────────────────────────────────────────
const bcrypt = require("bcryptjs");
const { v4: uuidv4 } = require("uuid");
const https = require("https");

const SUPABASE_URL         = "https://smwayrfsrmjkfpesdrfc.supabase.co";
const SUPABASE_ANON_KEY    = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNtd2F5cmZzcm1qa2ZwZXNkcmZjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQwNDIyMzYsImV4cCI6MjA4OTYxODIzNn0.AEuneEHNVr3Vz-XDJ0_rskuhxZi6RhIRX5Y1oGkKo5s";
const SUPABASE_SERVICE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNtd2F5cmZzcm1qa2ZwZXNkcmZjIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc3NDA0MjIzNiwiZXhwIjoyMDg5NjE4MjM2fQ.g0le-q4kwWcw4m5-foyNlJ5b7ywH32tZZ4JlV1zerh0";

// ── Agent HTTPS persistant — garde les connexions TCP ouvertes (keep-alive) ──
const _agent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 60000,
  maxSockets: 3,
  maxFreeSockets: 2,
  timeout: 30000,
});

// ── Cache session en memoire ──────────────────────────────────────────────────
const _sessionCache = new Map();
const SESSION_TTL = 10 * 60 * 1000;

function cacheSession(token, userId, user) {
  _sessionCache.set(token, { user_id: userId, user, expires: Date.now() + SESSION_TTL });
}
function getCachedSession(token) {
  const c = _sessionCache.get(token);
  if (!c) return null;
  if (Date.now() > c.expires) { _sessionCache.delete(token); return null; }
  return c;
}
function invalidateSession(token) { _sessionCache.delete(token); }
function invalidateUserSessions(userId) {
  for (const [tok, c] of _sessionCache.entries()) {
    if (c.user_id === userId) _sessionCache.delete(tok);
  }
}

// ── Fetch via https natif Node.js ─────────────────────────────────────────────
function sbFetch(path, options = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(SUPABASE_URL + path);
    const bodyStr = options.body ? JSON.stringify(options.body) : null;

    const reqOptions = {
      hostname: url.hostname,
      path: url.pathname + url.search,
      method: options.method || "GET",
      agent: _agent,
      headers: {
        "apikey": SUPABASE_ANON_KEY,
        "Authorization": "Bearer " + SUPABASE_ANON_KEY,
        "Content-Type": "application/json",
        "Prefer": "return=representation",
        ...(options.headers || {}),
      },
    };

    if (bodyStr) {
      reqOptions.headers["Content-Length"] = Buffer.byteLength(bodyStr);
    }

    let done = false;
    const TIMEOUT = 15000;

    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      req.destroy();
      reject(new Error("Timeout Supabase (15s) — connexion lente ou projet en veille"));
    }, TIMEOUT);

    const req = https.request(reqOptions, (res) => {
      let body = "";
      res.on("data", c => body += c);
      res.on("end", () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try {
          const parsed = body ? JSON.parse(body) : null;
          if (res.statusCode >= 400) {
            reject(new Error(`Supabase ${res.statusCode}: ${body.slice(0, 200)}`));
          } else {
            resolve(parsed);
          }
        } catch(e) { resolve(body); }
      });
    });

    req.on("error", (e) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      reject(e);
    });

    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

// ── REST helpers ──────────────────────────────────────────────────────────────
async function sbGet(table, filters = {}, columns = "*", options = {}) {
  let qs = `?select=${columns}`;
  for (const [k, v] of Object.entries(filters)) {
    if (v === null) qs += `&${k}=is.null`;
    else if (typeof v === "object" && v.op) qs += `&${k}=${v.op}.${encodeURIComponent(v.val)}`;
    else qs += `&${k}=eq.${encodeURIComponent(v)}`;
  }
  if (options.order)  qs += `&order=${options.order}`;
  if (options.limit)  qs += `&limit=${options.limit}`;
  if (options.single) qs += "&limit=1";
  const rows = await sbFetch(`/rest/v1/${table}${qs}`, { headers: { "Prefer": "count=none" } });
  if (options.single) return Array.isArray(rows) ? (rows[0] ?? null) : (rows ?? null);
  return Array.isArray(rows) ? rows : [];
}

async function sbInsert(table, data) {
  return sbFetch(`/rest/v1/${table}`, { method: "POST", body: data, headers: { "Prefer": "return=representation" } });
}

async function sbUpsert(table, data, conflictCols = "id") {
  const qs = conflictCols ? `?on_conflict=${conflictCols}` : "";
  return sbFetch(`/rest/v1/${table}${qs}`, { method: "POST", body: data, headers: { "Prefer": "resolution=merge-duplicates,return=representation" } });
}

async function sbUpdate(table, data, filters = {}) {
  let qs = "?";
  for (const [k, v] of Object.entries(filters)) qs += `${k}=eq.${encodeURIComponent(v)}&`;
  return sbFetch(`/rest/v1/${table}${qs}`, { method: "PATCH", body: data });
}

async function sbDelete(table, filters = {}) {
  let qs = "?";
  for (const [k, v] of Object.entries(filters)) {
    if (v === null) qs += `${k}=is.null&`;
    else qs += `${k}=eq.${encodeURIComponent(v)}&`;
  }
  return sbFetch(`/rest/v1/${table}${qs}`, { method: "DELETE" });
}

async function sbCount(table, filters = {}) {
  let qs = "?select=id";
  for (const [k, v] of Object.entries(filters)) qs += `&${k}=eq.${encodeURIComponent(v)}`;
  const rows = await sbFetch(`/rest/v1/${table}${qs}`, { headers: { "Prefer": "count=none" } });
  return Array.isArray(rows) ? rows.length : 0;
}

async function sbRpc(fn, params = {}) {
  return sbFetch(`/rest/v1/rpc/${fn}`, { method: "POST", body: params });
}

// ── Storage Upload ─────────────────────────────────────────────────────────────
// Utilise PUT (upsert) qui crée ET remplace un fichier existant en une seule requête.
// La service role key bypass toute RLS Supabase.
function sbUploadFile(bucket, filePath, fileBuffer, contentType) {
  return new Promise((resolve, reject) => {
    const url = new URL(`${SUPABASE_URL}/storage/v1/object/${bucket}/${filePath}`);
    let done = false;
    const timer = setTimeout(() => {
      if (done) return; done = true;
      req.destroy();
      reject(new Error("Upload timeout (60s)"));
    }, 60000);

    const reqOptions = {
      hostname: url.hostname,
      path: url.pathname + url.search,
      method: "PUT",          // PUT = crée OU remplace (upsert natif Storage)
      agent: _agent,
      headers: {
        "apikey":          SUPABASE_SERVICE_KEY,
        "Authorization":   "Bearer " + SUPABASE_SERVICE_KEY,
        "Content-Type":    contentType || "application/octet-stream",
        "Content-Length":  fileBuffer.length,
        "x-upsert":        "true",
        "cache-control":   "no-cache",
      }
    };

    const req = https.request(reqOptions, (res) => {
      let body = "";
      res.on("data", c => body += c);
      res.on("end", () => {
        if (done) return; done = true; clearTimeout(timer);
        if (res.statusCode >= 400) {
          reject(new Error(`Storage ${res.statusCode}: ${body.slice(0, 200)}`));
        } else {
          // Ajouter un timestamp pour forcer le rechargement côté browser
          resolve(`${SUPABASE_URL}/storage/v1/object/public/${bucket}/${filePath}?t=${Date.now()}`);
        }
      });
    });
    req.on("error", (e) => { if (done) return; done = true; clearTimeout(timer); reject(e); });
    req.write(fileBuffer);
    req.end();
  });
}

// ── Keepalive ─────────────────────────────────────────────────────────────────
function startKeepalive() {
  const INTERVAL = 4 * 60 * 1000;
  const ping = () => {
    sbFetch("/rest/v1/users?select=id&limit=1")
      .then(() => console.log("[DB] Keepalive OK"))
      .catch(() => {});
  };
  ping();
  setInterval(ping, INTERVAL);
}

// ── Init ──────────────────────────────────────────────────────────────────────
async function initDatabase() {
  console.log("[DB] Demarrage keepalive Supabase...");
  startKeepalive();
  try {
    await sbFetch("/rest/v1/users?select=id&limit=1");
    console.log("[DB] Pret — connexion chaude");
  } catch(e) {
    console.warn("[DB] Premier ping echec:", e.message);
  }
}

// ── Export ────────────────────────────────────────────────────────────────────
const _dbObj = {
  sb: { get: sbGet, insert: sbInsert, upsert: sbUpsert, update: sbUpdate, delete: sbDelete, count: sbCount, rpc: sbRpc, fetch: sbFetch, uploadFile: sbUploadFile },
  cache: { set: cacheSession, get: getCachedSession, invalidate: invalidateSession, invalidateUser: invalidateUserSessions },
  bcrypt,
  uuidv4,
};

function getDb() { return _dbObj; }

module.exports = { initDatabase, getDb };
