// ─── SoundCord — Import Playlist ─────────────────────────────────────────────
const { ipcMain, net: electronNet } = require("electron");
const { v4: uuidv4 } = require("uuid");

// ─── helpers réseau ───────────────────────────────────────────────────────────
async function netGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = electronNet.request({
      url, method: "GET",
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122.0.0.0 Safari/537.36",
        "Accept": "application/json, text/html, */*",
        "Accept-Language": "en-US,en;q=0.9",
        ...headers,
      }
    });
    let data = "";
    req.on("response", resp => {
      if (resp.statusCode >= 400) { reject(new Error(`HTTP ${resp.statusCode}`)); return; }
      resp.on("data", c => { data += c; });
      resp.on("end", () => resolve(data));
    });
    req.on("error", reject);
    req.end();
  });
}

function detectSource(url) {
  if (/soundcloud\.com/i.test(url)) return "soundcloud";
  if (/spotify\.com/i.test(url))    return "spotify";
  if (/deezer\.com/i.test(url))     return "deezer";
  return null;
}

async function searchSoundCloudTrack(title, artist, clientId, preferredArtworkUrl = "") {
  try {
    const q   = encodeURIComponent(`${title} ${artist}`);
    const raw = JSON.parse(await netGet(`https://api-v2.soundcloud.com/search/tracks?q=${q}&client_id=${clientId}&limit=3`));
    const item = raw?.collection?.[0];
    if (!item) return null;
    let streamUrl = "";
    for (const tc of item.media?.transcodings ?? []) {
      if (tc.format?.protocol === "progressive" && tc.url) { streamUrl = tc.url; break; }
    }
    if (!streamUrl) return null;
    // Priorité : artwork Spotify/Deezer original > artwork SoundCloud de la piste > avatar artiste
    let scArt = item.artwork_url || "";
    if (scArt) scArt = scArt.replace(/-(large|t500x500|t300x300|t120x120|t200x200|t67x67)/g, "-t500x500");
    const artworkUrl = preferredArtworkUrl || scArt || item.user?.avatar_url || "";
    return { id: String(item.id), title: item.title || title, artist: item.user?.username || artist, artworkUrl, streamUrl, durationMs: item.duration || 0, source: "soundcloud" };
  } catch { return null; }
}

async function importSoundCloud(playlistUrl, clientId) {
  if (!clientId) throw new Error("client_id SoundCloud manquant.");
  const data = JSON.parse(await netGet(`https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(playlistUrl)}&client_id=${clientId}`));
  if (!data || (data.kind !== "playlist" && data.kind !== "system-playlist")) throw new Error("Ce lien ne pointe pas vers une playlist SoundCloud.");
  const name = data.title || "Playlist SoundCloud";
  let artworkUrl = (data.artwork_url || "").replace(/-(large|t500x500|t300x300|t120x120|t200x200|t67x67)/g, "-t500x500");
  let tracks = (data.tracks || []).filter(t => t && t.kind === 'track' && t.media);
  const totalCount = data.track_count || 0;
  if (tracks.length < totalCount) {
    let offset = tracks.length, attempts = 0;
    while (offset < totalCount && attempts < 20) {
      try {
        const more = JSON.parse(await netGet(`https://api-v2.soundcloud.com/playlists/${data.id}/tracks?client_id=${clientId}&limit=50&offset=${offset}`));
        const newTracks = more?.collection || [];
        if (!newTracks.length) break;
        tracks = [...tracks, ...newTracks]; offset += newTracks.length; attempts++;
        if (offset < totalCount) await new Promise(r => setTimeout(r, 100));
      } catch { break; }
    }
  }
  const missingMedia = tracks.filter(t => t && t.kind === 'track' && !t.media);
  if (missingMedia.length > 0) {
    const BATCH = 50;
    for (let i = 0; i < missingMedia.length; i += BATCH) {
      const ids = missingMedia.slice(i, i + BATCH).map(t => t.id).join(',');
      try {
        const res = JSON.parse(await netGet(`https://api-v2.soundcloud.com/tracks?ids=${ids}&client_id=${clientId}`));
        if (Array.isArray(res)) { const byId = {}; res.forEach(t => { byId[t.id] = t; }); tracks = tracks.map(t => (t && !t.media && byId[t.id]) ? byId[t.id] : t); }
      } catch {}
      if (i + BATCH < missingMedia.length) await new Promise(r => setTimeout(r, 150));
    }
  }
  const parsed = [];
  for (const item of tracks) {
    if (!item || item.kind !== "track") continue;
    let streamUrl = "";
    for (const tc of item.media?.transcodings ?? []) { if (tc.format?.protocol === "progressive" && tc.url) { streamUrl = tc.url; break; } }
    if (!streamUrl) continue;
    let art = (item.artwork_url || item.user?.avatar_url || "").replace(/-(large|t500x500|t300x300|t120x120|t200x200|t67x67)/g, "-t500x500");
    parsed.push({ id: String(item.id), title: item.title || "Titre inconnu", artist: item.user?.username || "Artiste inconnu", artworkUrl: art, streamUrl, durationMs: item.duration || 0, source: "soundcloud" });
  }
  return { name, artworkUrl, description: data.description || "", source: "soundcloud", tracks: parsed };
}

async function fetchWithOAuthToken(playlistId, token) {
  const h = { "Authorization": `Bearer ${token}`, "Accept": "application/json" };
  const meta = JSON.parse(await netGet(`https://api.spotify.com/v1/playlists/${playlistId}?fields=name,description,images,tracks.total`, h));
  if (meta.error) { if (meta.error.status === 403) throw new Error("DEV_MODE_403"); throw new Error(`Spotify OAuth: ${meta.error.message}`); }
  const name = meta.name || "Playlist Spotify";
  const artworkUrl = meta.images?.[0]?.url || "";
  const description = meta.description || "";
  const total = meta.tracks?.total || 0;
  const tracks = [];
  let offset = 0;
  while (offset < total) {
    const page = JSON.parse(await netGet(`https://api.spotify.com/v1/playlists/${playlistId}/tracks?limit=100&offset=${offset}`, h));
    if (page.error) { console.error("[OAuth page]", page.error); break; }
    for (const item of page.items || []) {
      const t = item?.track; if (!t?.name) continue;
      tracks.push({ title: t.name, artist: t.artists?.[0]?.name || "Artiste inconnu", artworkUrl: t.album?.images?.[0]?.url || artworkUrl, durationMs: t.duration_ms || 0 });
    }
    offset += 100;
    if (offset < total) await new Promise(r => setTimeout(r, 80));
  }
  return { name, artworkUrl, description, tracks };
}

async function importSpotify(playlistUrl, clientId, spotifyToken = null) {
  const match = playlistUrl.match(/playlist\/([a-zA-Z0-9]+)/);
  if (!match) throw new Error("URL Spotify invalide.");
  const playlistId = match[1];
  let name, artworkUrl, description, spotifyTracks;
  if (spotifyToken) {
    try {
      const result = await fetchWithOAuthToken(playlistId, spotifyToken);
      name = result.name; artworkUrl = result.artworkUrl; description = result.description; spotifyTracks = result.tracks;
    } catch(e) {
      if (e.message === "DEV_MODE_403") {
        const result = await scrapeSpotifyFull(playlistId);
        name = result.name; artworkUrl = result.artworkUrl; description = result.description; spotifyTracks = result.tracks;
      } else { throw e; }
    }
  } else {
    const result = await scrapeSpotifyFull(playlistId);
    name = result.name; artworkUrl = result.artworkUrl; description = result.description; spotifyTracks = result.tracks;
  }
  if (spotifyTracks.length === 0) throw new Error("Impossible de récupérer les titres. La playlist est peut-être privée.");
  if (!clientId) {
    return { name, artworkUrl, description, source: "spotify", tracks: spotifyTracks.map((t, i) => ({ id: `sp_${i}`, ...t, streamUrl: "", source: "spotify_noscl" })) };
  }
  const resolved = [];
  const BATCH = 8;
  for (let i = 0; i < spotifyTracks.length; i += BATCH) {
    const batch = spotifyTracks.slice(i, i + BATCH);
    const results = await Promise.all(batch.map(t => searchSoundCloudTrack(t.title, t.artist, clientId, t.artworkUrl || "")));
    for (let j = 0; j < batch.length; j++) {
      resolved.push(results[j] || { id: `sp_${i+j}`, title: batch[j].title, artist: batch[j].artist, artworkUrl: batch[j].artworkUrl || artworkUrl, streamUrl: "", durationMs: batch[j].durationMs || 0, source: "spotify_noscl" });
    }
    if (i + BATCH < spotifyTracks.length) await new Promise(r => setTimeout(r, 50));
  }
  return { name, artworkUrl, description, source: "spotify", tracks: resolved };
}

async function scrapeSpotifyFull(playlistId) {
  try { const result = await scrapeSpotifyInternalAPI(playlistId); if (result.tracks.length > 0) return result; } catch(e) { console.error("[Spotify M1]", e.message); }
  try { const result = await scrapeSpotifyEmbed(playlistId); if (result.tracks.length > 0) return result; } catch(e) { console.error("[Spotify M2]", e.message); }
  try { const result = await scrapeSpotifyPage(playlistId); if (result.tracks.length > 0) return result; } catch(e) { console.error("[Spotify M3]", e.message); }
  return { name: "Playlist Spotify", artworkUrl: "", description: "", tracks: [] };
}

async function scrapeSpotifyInternalAPI(playlistId) {
  const url = `https://api-partner.spotify.com/pathfinder/v1/query?operationName=fetchPlaylist&variables=${encodeURIComponent(JSON.stringify({ uri: `spotify:playlist:${playlistId}`, offset: 0, limit: 500 }))}&extensions=${encodeURIComponent(JSON.stringify({ persistedQuery: { version: 1, sha256Hash: "3ce859b87caf68c3b2e4c06b7d0a0d28f5f1c3e34e5f4f3d2e5a6b7c8d9e0f1a" } }))}`;
  const tokenRaw = await netGet("https://open.spotify.com/get_access_token?reason=transport&productType=web_player", { "Referer": "https://open.spotify.com/", "spotify-app-version": "1.2.46.25.g7f189073", "app-platform": "WebPlayer" });
  const tokenData = JSON.parse(tokenRaw);
  if (!tokenData?.accessToken) throw new Error("Pas de token anonyme");
  const raw = JSON.parse(await netGet(url, { "Authorization": `Bearer ${tokenData.accessToken}`, "app-platform": "WebPlayer", "spotify-app-version": "1.2.46.25.g7f189073", "Referer": "https://open.spotify.com/" }));
  const content = raw?.data?.playlistV2?.content;
  if (!content) throw new Error("Structure inattendue");
  const name = raw?.data?.playlistV2?.name || "Playlist Spotify";
  const artworkUrl = raw?.data?.playlistV2?.images?.items?.[0]?.sources?.[0]?.url || "";
  const description = raw?.data?.playlistV2?.description || "";
  const tracks = [];
  for (const item of content?.items || []) {
    const t = item?.itemV2?.data; if (!t?.name) continue;
    // On prend l'image de l'album de la piste (pas l'image de la playlist comme fallback)
    const trackArt = t.albumOfTrack?.coverArt?.sources?.[0]?.url || "";
    tracks.push({ title: t.name, artist: t.artists?.items?.[0]?.profile?.name || "Artiste inconnu", artworkUrl: trackArt, durationMs: t.trackDuration?.totalMilliseconds || 0 });
  }
  return { name, artworkUrl, description, tracks };
}

async function scrapeSpotifyEmbed(playlistId) {
  const html = await netGet(`https://open.spotify.com/embed/playlist/${playlistId}`, { "Accept": "text/html", "sec-fetch-dest": "iframe" });
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>(.+?)<\/script>/s);
  if (!m) return { name: "", artworkUrl: "", description: "", tracks: [] };
  const data = JSON.parse(m[1]);
  const entity = findDeep(data);
  if (!entity) return { name: "", artworkUrl: "", description: "", tracks: [] };
  const name = entity.name || "Playlist Spotify";
  const artworkUrl = entity.images?.[0]?.url || entity.coverArt?.sources?.[0]?.url || "";
  const tracks = [];
  for (const item of (entity.trackList || entity.tracks?.items || [])) {
    const t = item.track || item.trackMetadata || item;
    const title = t.name || t.title || ""; if (!title) continue;
    // Image de l'album de la piste uniquement (pas le fallback playlist)
    const trackArt = t.album?.images?.[0]?.url || "";
    tracks.push({ title, artist: t.artists?.[0]?.name || t.artistName || t.subtitle || "Artiste inconnu", artworkUrl: trackArt, durationMs: t.duration?.totalMilliseconds || t.duration_ms || 0 });
  }
  return { name, artworkUrl, description: entity.description || "", tracks };
}

async function scrapeSpotifyPage(playlistId) {
  const html = await netGet(`https://open.spotify.com/playlist/${playlistId}`, { "Accept": "text/html,application/xhtml+xml" });
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>(.+?)<\/script>/s);
  if (!m) return { name: "", artworkUrl: "", description: "", tracks: [] };
  const data = JSON.parse(m[1]);
  const entity = findDeep(data);
  if (!entity) return { name: "", artworkUrl: "", description: "", tracks: [] };
  const name = entity.name || "Playlist Spotify";
  const artworkUrl = entity.images?.[0]?.url || "";
  const tracks = [];
  for (const item of (entity.trackList || entity.tracks?.items || [])) {
    const t = item.track || item.trackMetadata || item;
    const title = t.name || t.title || ""; if (!title) continue;
    const trackArt = t.album?.images?.[0]?.url || "";
    tracks.push({ title, artist: t.artists?.[0]?.name || t.artistName || "Artiste inconnu", artworkUrl: trackArt, durationMs: t.duration?.totalMilliseconds || t.duration_ms || 0 });
  }
  return { name, artworkUrl, description: entity.description || "", tracks };
}

function findDeep(obj) {
  if (!obj || typeof obj !== "object") return null;
  if (obj.name && (obj.trackList || obj.tracks?.items)) return obj;
  for (const v of Object.values(obj)) { const f = findDeep(v); if (f) return f; }
  return null;
}

async function importDeezer(playlistUrl, clientId = null) {
  const match = playlistUrl.match(/playlist\/(\d+)/);
  if (!match) throw new Error("URL Deezer invalide.");
  const data = JSON.parse(await netGet(`https://api.deezer.com/playlist/${match[1]}`));
  if (data.error) throw new Error(`Deezer: ${data.error.message}`);
  let tracksRaw = data.tracks?.data || [];
  let nextUrl = data.tracks?.next, safety = 0;
  while (nextUrl && safety++ < 50) {
    try { const more = JSON.parse(await netGet(nextUrl)); tracksRaw = [...tracksRaw, ...(more.data||[])]; nextUrl = more.next; } catch { break; }
  }
  const deezerTracks = tracksRaw.map(t => ({ title: t.title || "Titre inconnu", artist: t.artist?.name || "Artiste inconnu", artworkUrl: t.album?.cover_xl || t.album?.cover_big || t.album?.cover || "", durationMs: (t.duration || 0) * 1000 }));
  const name = data.title || "Playlist Deezer";
  const artworkUrl = data.picture_xl || data.picture_big || data.picture || "";
  if (!clientId) {
    return { name, artworkUrl, description: data.description || "", source: "deezer", tracks: tracksRaw.map((t, i) => ({ id: `deezer_${t.id}`, ...deezerTracks[i], streamUrl: t.preview || "", source: "deezer" })) };
  }
  const resolved = [];
  const BATCH = 8;
  for (let i = 0; i < deezerTracks.length; i += BATCH) {
    const batch = deezerTracks.slice(i, i + BATCH);
    const results = await Promise.all(batch.map(t => searchSoundCloudTrack(t.title, t.artist, clientId, t.artworkUrl || "")));
    for (let j = 0; j < batch.length; j++) {
      resolved.push(results[j] || { id: `deezer_${i+j}`, title: batch[j].title, artist: batch[j].artist, artworkUrl: batch[j].artworkUrl || artworkUrl, streamUrl: "", durationMs: batch[j].durationMs || 0, source: "deezer_noscl" });
    }
    if (i + BATCH < deezerTracks.length) await new Promise(r => setTimeout(r, 50));
  }
  return { name, artworkUrl, description: data.description || "", source: "deezer", tracks: resolved };
}

// ─── IPC ──────────────────────────────────────────────────────────────────────
function registerImportHandlers(dbFn) {

  ipcMain.handle("import:preview", async (_, { url, clientId, spotifyToken }) => {
    try {
      const source = detectSource(url);
      if (!source) return { ok: false, error: "URL non reconnue." };
      let result;
      if (source === "soundcloud")   result = await importSoundCloud(url, clientId);
      else if (source === "spotify") result = await importSpotify(url, clientId || null, spotifyToken || null);
      else if (source === "deezer")  result = await importDeezer(url, clientId || null);
      return { ok: true, ...result, trackCount: result.tracks.length };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("import:create", async (_, { token, url, clientId, spotifyToken, previewData }) => {
    try {
      const { sb } = dbFn();

      // Verifier la session
      const sessions = await sb.get("sessions", { token }, "user_id");
      if (!sessions || !sessions.length) return { ok: false, error: "Non authentifié" };
      const userId = sessions[0].user_id;

      // Si on a des previewData (depuis le renderer), on les utilise directement
      let result;
      if (previewData && previewData.tracks) {
        result = previewData;
        // Si les pistes n'ont pas de streamUrl mais qu'on a un clientId, résoudre sur SoundCloud
        if (clientId) {
          const unresolvedTracks = result.tracks.filter(t => !t.streamUrl && !t.stream_url);
          if (unresolvedTracks.length > 0) {
            console.log(`[import:create] Resolution SC pour ${unresolvedTracks.length} piste(s)...`);
            const BATCH = 10;
            const resolvedMap = {};
            for (let i = 0; i < unresolvedTracks.length; i += BATCH) {
              const batch = unresolvedTracks.slice(i, i + BATCH);
              const results = await Promise.all(batch.map(t => searchSoundCloudTrack(t.title, t.artist, clientId, t.artworkUrl || t.artwork_url || "")));
              for (let j = 0; j < batch.length; j++) {
                if (results[j]) resolvedMap[batch[j].id || (i + j)] = results[j];
              }
              if (i + BATCH < unresolvedTracks.length) await new Promise(r => setTimeout(r, 40));
            }
            result = {
              ...result,
              tracks: result.tracks.map((t, idx) => {
                const key = t.id || idx;
                return resolvedMap[key] ? { ...t, ...resolvedMap[key], artworkUrl: t.artworkUrl || t.artwork_url || resolvedMap[key].artworkUrl } : t;
              })
            };
          }
        }
      } else {
        const source = detectSource(url);
        if (!source) return { ok: false, error: "URL non reconnue." };
        if (source === "soundcloud")   result = await importSoundCloud(url, clientId);
        else if (source === "spotify") result = await importSpotify(url, clientId, spotifyToken || null);
        else if (source === "deezer")  result = await importDeezer(url, clientId || null);
      }

      // Créer la playlist dans Supabase
      const plId = uuidv4();
      await sb.insert("playlists", {
        id: plId,
        user_id: userId,
        name: result.name || "Playlist importée",
        artwork_url: result.artworkUrl || "",
        description: result.description || "",
        created_at: Date.now()
      });

      // Insérer les pistes une par une
      let pos = 0;
      const baseTime = Date.now();
      for (const t of result.tracks) {
        try {
          await sb.upsert("playlist_tracks", {
            playlist_id: plId,
            track_id: String(t.id || t.track_id || `track_${pos}`),
            title: t.title || "Titre inconnu",
            artist: t.artist || "Artiste inconnu",
            artwork_url: t.artworkUrl || t.artwork_url || "",
            stream_url: t.streamUrl || t.stream_url || "",
            duration_ms: t.durationMs || t.duration_ms || 0,
            position: pos,
            added_at: baseTime + pos
          }, "playlist_id,track_id");
          pos++;
        } catch(e) { console.warn("[import:create] track insert error:", e.message); }
      }

      const found = (result.tracks || []).filter(t => t.source === "soundcloud").length;
      return { ok: true, playlistId: plId, name: result.name, trackCount: result.tracks.length, foundOnSC: found, source: result.source };
    } catch(e) { console.error("[import:create]", e.message); return { ok: false, error: e.message }; }
  });
}

module.exports = { registerImportHandlers };
