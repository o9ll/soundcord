// ─── SoundCord — Main Process ────────────────────────────────────────────────
const { app, BrowserWindow, ipcMain, net: electronNet, nativeImage } = require("electron");
const path = require("path");
const bcrypt = require("bcryptjs");
const { v4: uuidv4 } = require("uuid");

// !! DOIT être appelé AVANT app.whenReady() pour que Windows reconnaisse
// l'app lors de l'épinglage à la barre des tâches (portable EXE)
app.setAppUserModelId("com.soundcord.app");

// Pour les portables Windows : enregistrer dans le registre pour épinglage persistant
if (process.platform === "win32" && app.isPackaged) {
  try {
    const exePath = process.execPath;
    app.setAsDefaultProtocolClient("soundcord");
    // Définir le chemin de l'exe dans les métadonnées Windows
    app.setUserTasks([{
      program: exePath,
      arguments: "",
      iconPath: exePath,
      iconIndex: 0,
      title: "Ouvrir SoundCord",
      description: "Lance SoundCord"
    }]);
  } catch(e) { /* ignore */ }
}

let mainWindow = null;
let miniPlayerWindow = null;

const ICON_PATH = app.isPackaged
  ? path.join(process.resourcesPath, "assets", "icon.ico")
  : path.join(__dirname, "../../assets/icon.ico");

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100, height: 720, minWidth: 900, minHeight: 600,
    frame: false, backgroundColor: "#0d0d0d",
    icon: ICON_PATH,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true, nodeIntegration: false, webSecurity: false,
    },
    show: false,
  });
  mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  mainWindow.once("ready-to-show", () => { mainWindow.show(); setThumbar("stopped"); });
  mainWindow.on("closed", () => { mainWindow = null; if(miniPlayerWindow){miniPlayerWindow.close();miniPlayerWindow=null;} });
}

function createMiniPlayer() {
  if(miniPlayerWindow) { miniPlayerWindow.focus(); return; }
  miniPlayerWindow = new BrowserWindow({
    width: 320, height: 100,
    frame: false, transparent: true, alwaysOnTop: true,
    resizable: false, hasShadow: true, backgroundColor: "#00000000",
    icon: ICON_PATH,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true, nodeIntegration: false, webSecurity: false,
    },
  });
  miniPlayerWindow.loadFile(path.join(__dirname, "../renderer/miniplayer.html"));
  miniPlayerWindow.on("closed", () => { miniPlayerWindow = null; });
  const { screen } = require("electron");
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  miniPlayerWindow.setPosition(width - 336, height - 116);
}

app.whenReady().then(async () => {
  const { initDatabase, getDb } = require("./database");
  global.getDb = getDb;
  registerHandlers();
  createWindow(); // Fenetre immediate

  // Prechauffer Supabase en arriere-plan et notifier le renderer
  initDatabase().then(() => {
    // Notifier la fenetre que la DB est prete
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("db:ready");
    }
  }).catch(e => {
    console.error("[DB] Init error:", e.message);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("db:status", "Connexion lente — reessaie");
    }
  });

  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });

// ── Window controls ───────────────────────────────────────────────────────────
ipcMain.on("win:minimize", () => mainWindow?.minimize());
ipcMain.on("win:maximize", () => mainWindow?.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize());
ipcMain.on("win:close",    () => mainWindow?.close());

ipcMain.handle("win:setVibrancy", (e, type) => {
  if (!mainWindow) return;
  try {
    if (type === 'acrylic' || type === 'under-window') {
      if (process.platform === 'darwin') { mainWindow.setVibrancy('under-window'); mainWindow.setBackgroundColor('#00000000'); }
      else if (process.platform === 'win32') { if (typeof mainWindow.setBackgroundMaterial === 'function') mainWindow.setBackgroundMaterial('acrylic'); mainWindow.setBackgroundColor('#00000000'); }
    } else {
      if (process.platform === 'darwin') { mainWindow.setVibrancy(null); }
      else if (process.platform === 'win32') { if (typeof mainWindow.setBackgroundMaterial === 'function') mainWindow.setBackgroundMaterial('none'); }
      mainWindow.setBackgroundColor('#0d0d0d');
    }
  } catch(e) { console.warn('setVibrancy error:', e.message); }
});

// ── Thumbar ───────────────────────────────────────────────────────────────────
let _thumbarIcons = null;
function setThumbar(state) {
  if (!mainWindow || process.platform !== "win32") return;
  if (!_thumbarIcons) { mainWindow.setThumbarButtons([]); return; }
  const playing = state === "playing", hasSong = state === "playing" || state === "paused";
  mainWindow.setThumbarButtons([
    { tooltip:"Précédent", icon:nativeImage.createFromDataURL(_thumbarIcons.prev), click(){mainWindow.webContents.send("thumbar:cmd","prev");}, flags:hasSong?[]:["disabled"] },
    { tooltip:playing?"Pause":"Lecture", icon:nativeImage.createFromDataURL(playing?_thumbarIcons.pause:_thumbarIcons.play), click(){mainWindow.webContents.send("thumbar:cmd","playpause");}, flags:hasSong?[]:["disabled"] },
    { tooltip:"Suivant", icon:nativeImage.createFromDataURL(_thumbarIcons.next), click(){mainWindow.webContents.send("thumbar:cmd","next");}, flags:hasSong?[]:["disabled"] },
  ]);
}
ipcMain.on("thumbar:setIcons", (_, icons) => { _thumbarIcons = icons; setThumbar("stopped"); });
ipcMain.on("thumbar:setState", (_, state) => setThumbar(state));

// ── Mini-player ───────────────────────────────────────────────────────────────
ipcMain.on("miniplayer:open",       () => createMiniPlayer());
ipcMain.on("miniplayer:close",      () => { if(miniPlayerWindow){miniPlayerWindow.close();miniPlayerWindow=null;} });
ipcMain.on("miniplayer:drag",       (_, {x,y}) => miniPlayerWindow?.setPosition(x,y));
ipcMain.on("miniplayer:state",      (_, state) => { if(miniPlayerWindow) miniPlayerWindow.webContents.send("mp:state",state); });
ipcMain.on("miniplayer:cmd",        (_, cmd) => { if(mainWindow) mainWindow.webContents.send("mp:cmd",cmd); });
ipcMain.on("miniplayer:focusMain",  () => { if(mainWindow){mainWindow.show();mainWindow.focus();} });

// ── SoundCloud net helper ─────────────────────────────────────────────────────
function netGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = electronNet.request({ url, method:"GET", headers:{ "User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36","Accept":"*/*",...headers } });
    let data = "";
    req.on("response", resp => {
      if (resp.statusCode >= 400) { reject(new Error(`HTTP ${resp.statusCode}`)); return; }
      resp.on("data", chunk => { data += chunk; });
      resp.on("end", () => resolve(data));
    });
    req.on("error", reject);
    req.end();
  });
}

// ── DB shortcuts ─────────────────────────────────────────────────────────────
function db()    { return global.getDb().sb; }
function cache() { return global.getDb().cache; }

// ── Helper : récupérer les badges d'un user ───────────────────────────────────
async function getUserBadges(userId) {
  try {
    const rows = await db().get("user_badges", { user_id: userId }, "badge");
    return rows.map(r => r.badge);
  } catch { return []; }
}

// ── Helper : construire l'objet user public ───────────────────────────────────
async function buildUser(user) {
  const badges = await getUserBadges(user.id);
  return {
    id: user.id, username: user.username, email: user.email,
    is_admin: user.is_admin, is_banned: user.is_banned,
    badges, soundcloud_id: user.soundcloud_id,
    display_name: user.display_name, bio: user.bio,
    avatar_url: user.avatar_url, banner_url: user.banner_url,
    profile_color: user.profile_color, created_at: user.created_at,
    is_verified: user.is_verified ?? true,
  };
}

// ── Helper : vérifier session avec cache ────────────────────────────────────
async function getSession(token) {
  if (!token) return null;
  // Vérifier le cache d'abord (évite un aller-retour Supabase)
  const cached = cache().get(token);
  if (cached) return { user_id: cached.user_id };
  // Sinon chercher en DB et cacher
  const rows = await db().get("sessions", { token }, "user_id");
  const sess = rows[0] || null;
  if (sess) cache().set(token, sess.user_id, null);
  return sess;
}

async function getUserFromToken(token) {
  if (!token) return null;
  // Vérifier le cache d'abord
  const cached = cache().get(token);
  if (cached?.user) return cached.user;
  // Sinon chercher session + user en parallèle
  const sess = await getSession(token);
  if (!sess) return null;
  const users = await db().get("users", { id: sess.user_id });
  const user = users[0] || null;
  if (user) cache().set(token, sess.user_id, user);
  return user;
}

// ─────────────────────────────────────────────────────────────────────────────
function registerHandlers() {

  // ── AUTH ──────────────────────────────────────────────────────────────────
  ipcMain.handle("auth:register", async (_, { username, password, email }) => {
    try {
      // Verifier dispo pseudo + email en parallele
      const [existing, ex2] = await Promise.all([
        db().get("users", { username }, "id", { single: true }),
        email ? db().get("users", { email }, "id", { single: true }) : Promise.resolve(null)
      ]);
      if (existing) return { ok: false, error: "Ce pseudo est déjà pris." };
      if (ex2)      return { ok: false, error: "Cet email est déjà utilisé." };
      // bcrypt.hash ASYNC (ne bloque pas le thread)
      const hash = await bcrypt.hash(password, 8); // cost 8 = rapide et securise
      const id = uuidv4(), token = uuidv4();
      await Promise.all([
        db().insert("users", { id, username, password_hash: hash, email: email||null, is_admin: false, is_banned: false, is_verified: true, created_at: Date.now() }),
      ]);
      await db().insert("sessions", { token, user_id: id, created_at: Date.now() });
      const newUser = { id, username, email: email||null, badges:[], is_admin:false, is_banned:false, is_verified:true, created_at:Date.now() };
      cache().set(token, id, newUser);
      return { ok: true, token, user: newUser };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("auth:login", async (_, { username, password }) => {
    try {
      const users = await db().get("users", { username });
      const user = users[0];
      if (!user)          return { ok: false, error: "Utilisateur introuvable." };
      if (user.is_banned) return { ok: false, error: "Compte banni." };
      // bcrypt.compare ASYNC (ne bloque pas le thread, evite le freeze)
      const passwordOk = await bcrypt.compare(password, user.password_hash);
      if (!passwordOk) return { ok: false, error: "Mot de passe incorrect." };
      const token = uuidv4();
      // Inserer session + construire user en parallele
      const [, builtUser] = await Promise.all([
        db().insert("sessions", { token, user_id: user.id, created_at: Date.now() }),
        buildUser(user)
      ]);
      cache().set(token, user.id, builtUser);
      return { ok: true, token, user: builtUser };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("auth:session", async (_, { token }) => {
    try {
      const user = await getUserFromToken(token);
      if (!user || user.is_banned) return { ok: false };
      return { ok: true, user: await buildUser(user) };
    } catch { return { ok: false }; }
  });

  ipcMain.handle("auth:logout", async (_, { token }) => {
    try {
      cache().invalidate(token); // Invalider le cache immédiatement
      await db().delete("sessions", { token });
    } catch {}
    return { ok: true };
  });

  ipcMain.handle("profile:update", async (_, { token, display_name, bio, avatar_url, banner_url, profile_color, avatarBase64, avatarMime, avatarExt, bannerBase64, bannerMime, bannerExt }) => {
    try {
      const sess = await getSession(token); if (!sess) return { ok: false };

      // Récupérer les URLs actuelles en base pour fallback si upload échoue
      const existingUsers = await db().get("users", { id: sess.user_id }, "avatar_url,banner_url");
      const existingAvatarUrl = existingUsers[0]?.avatar_url || null;
      const existingBannerUrl = existingUsers[0]?.banner_url || null;

      let finalAvatarUrl = avatar_url !== undefined ? (avatar_url || null) : existingAvatarUrl;
      let finalBannerUrl = banner_url !== undefined ? (banner_url || null) : existingBannerUrl;

      // Upload avatar vers Storage si base64 fourni
      if (avatarBase64) {
        try {
          const buf = Buffer.from(avatarBase64, "base64");
          const p = `avatars/${sess.user_id}/avatar.${avatarExt||"jpg"}`;
          const uploaded = await db().uploadFile("soundcord-media", p, buf, avatarMime||"image/jpeg");
          finalAvatarUrl = uploaded; // Succès → nouvelle URL
        } catch(e) {
          console.warn("[profile:update] avatar upload error:", e.message);
          finalAvatarUrl = existingAvatarUrl; // Échec → garder l'ancienne
          return { ok: false, error: "Erreur upload avatar: " + e.message };
        }
      }

      // Upload banniere vers Storage si base64 fourni
      if (bannerBase64) {
        try {
          const buf = Buffer.from(bannerBase64, "base64");
          const p = `banners/${sess.user_id}/banner.${bannerExt||"jpg"}`;
          const uploaded = await db().uploadFile("soundcord-media", p, buf, bannerMime||"image/jpeg");
          finalBannerUrl = uploaded; // Succès → nouvelle URL
        } catch(e) {
          console.warn("[profile:update] banner upload error:", e.message);
          finalBannerUrl = existingBannerUrl; // Échec → garder l'ancienne
        }
      }

      await db().update("users", { display_name:display_name||null, bio:bio||null, avatar_url:finalAvatarUrl, banner_url:finalBannerUrl, profile_color:profile_color||null }, { id: sess.user_id });
      const users = await db().get("users", { id: sess.user_id });
      return { ok: true, user: await buildUser(users[0]) };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  // ── SOUNDCLOUD ────────────────────────────────────────────────────────────
  ipcMain.handle("sc:fetchClientId", async () => {
    try {
      const html = await netGet("https://soundcloud.com/", { "Accept":"text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8","Accept-Language":"en-US,en;q=0.5" });
      const scriptUrls = []; const re = /<script[^>]+src="(https:\/\/[^"]+\.js[^"]*)"[^>]*>/g; let m;
      while ((m = re.exec(html)) !== null) { if (!m[1].includes("cookielaw") && !m[1].includes("analytics")) scriptUrls.push(m[1]); }
      if (!scriptUrls.length) return null;
      for (const jsUrl of scriptUrls.slice(-3).reverse()) {
        try {
          const js = await netGet(jsUrl, { "Referer":"https://soundcloud.com/" });
          const patterns = [/client_id:"([a-zA-Z0-9]{8,64})"/, /client_id:'([a-zA-Z0-9]{8,64})'/, /,client_id:"([a-zA-Z0-9]{8,64})"/, /"client_id":"([a-zA-Z0-9]{8,64})"/];
          for (const pat of patterns) { const match = js.match(pat); if (match?.[1]) return match[1]; }
        } catch {}
      }
      return null;
    } catch(e) { console.error("[SC] fetchClientId:", e.message); return null; }
  });

  ipcMain.handle("sc:search",          async (_, { query, clientId })       => await netGet(`https://api-v2.soundcloud.com/search/tracks?q=${encodeURIComponent(query)}&client_id=${clientId}&limit=20`));
  ipcMain.handle("sc:searchArtists",   async (_, { query, clientId })       => await netGet(`https://api-v2.soundcloud.com/search/users?q=${encodeURIComponent(query)}&client_id=${clientId}&limit=10`));
  ipcMain.handle("sc:getArtistTracks", async (_, { artistId, clientId })    => await netGet(`https://api-v2.soundcloud.com/users/${artistId}/tracks?client_id=${clientId}&limit=20`));
  ipcMain.handle("sc:getArtistInfo",   async (_, { artistId, clientId })    => { try { return await netGet(`https://api-v2.soundcloud.com/users/${artistId}?client_id=${clientId}`); } catch { return "{}"; } });
  ipcMain.handle("sc:getRelatedTracks",async (_, { trackId, clientId })     => { try { return await netGet(`https://api-v2.soundcloud.com/tracks/${trackId}/related?client_id=${clientId}&limit=10`); } catch { return JSON.stringify({collection:[]}); } });

  ipcMain.handle("sc:resolveStream", async (_, { streamUrl, clientId }) => {
    if (!streamUrl || !streamUrl.startsWith("http")) throw new Error("Pas de source audio disponible.");
    const json = await netGet(`${streamUrl}?client_id=${clientId}`);
    return JSON.parse(json).url ?? null;
  });

  ipcMain.handle("sc:saveClientId", async (_, { token, clientId }) => {
    try {
      const sess = await getSession(token); if (!sess) return { ok: false };
      await db().update("users", { soundcloud_id: clientId }, { id: sess.user_id });
      return { ok: true };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  // ── FAVORITES ─────────────────────────────────────────────────────────────
  ipcMain.handle("favs:get", async (_, { token }) => {
    try {
      const sess = await getSession(token); if (!sess) return [];
      return await db().get("favorites", { user_id: sess.user_id }, "*", { order: "added_at.desc" });
    } catch { return []; }
  });

  ipcMain.handle("favs:add", async (_, { token, track }) => {
    try {
      const sess = await getSession(token); if (!sess) return { ok: false };
      await db().upsert("favorites", {
        user_id: sess.user_id, track_id: String(track.id),
        title: track.title, artist: track.artist,
        artwork_url: track.artworkUrl||track.artwork_url||"",
        stream_url: track.streamUrl||track.stream_url||"",
        duration_ms: track.durationMs||track.duration_ms||0,
        added_at: Date.now(),
      }, "user_id,track_id");
      return { ok: true };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("favs:remove", async (_, { token, trackId }) => {
    try {
      const sess = await getSession(token); if (!sess) return { ok: false };
      await db().fetch(`/rest/v1/favorites?user_id=eq.${sess.user_id}&track_id=eq.${encodeURIComponent(trackId)}`, { method: "DELETE" });
      return { ok: true };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  // ── PLAYLISTS ─────────────────────────────────────────────────────────────
  ipcMain.handle("playlists:get", async (_, { token }) => {
    try {
      const sess = await getSession(token); if (!sess) return [];
      const playlists = await db().get("playlists", { user_id: sess.user_id }, "*", { order: "created_at.desc" });
      // Charger toutes les tracks en parallèle
      const tracksPerPlaylist = await Promise.all(
        playlists.map(pl => db().get("playlist_tracks", { playlist_id: pl.id }, "*", { order: "position.asc" }))
      );
      return playlists.map((pl, i) => ({ ...pl, tracks: tracksPerPlaylist[i] }));
    } catch { return []; }
  });

  ipcMain.handle("playlists:create", async (_, { token, name }) => {
    try {
      const sess = await getSession(token); if (!sess) return { ok: false };
      const id = uuidv4();
      await db().insert("playlists", { id, user_id: sess.user_id, name, artwork_url: "", description: "", created_at: Date.now() });
      return { ok: true, id };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("playlists:addTrack", async (_, { token, playlistId, track }) => {
    try {
      const sess = await getSession(token); if (!sess) return { ok: false };
      const pls = await db().get("playlists", { id: playlistId, user_id: sess.user_id }, "id");
      if (!pls.length) return { ok: false };
      const rows = await db().get("playlist_tracks", { playlist_id: playlistId }, "playlist_id");
      await db().upsert("playlist_tracks", {
        playlist_id: playlistId, track_id: String(track.id),
        title: track.title, artist: track.artist,
        artwork_url: track.artworkUrl||track.artwork_url||"",
        stream_url: track.streamUrl||track.stream_url||"",
        duration_ms: track.durationMs||track.duration_ms||0,
        position: rows.length, added_at: Date.now(),
      }, "playlist_id,track_id");
      return { ok: true };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("playlists:update", async (_, { token, playlistId, name, artwork_url }) => {
    try {
      const sess = await getSession(token); if (!sess) return { ok: false };
      const update = {};
      if (name)                     update.name        = name;
      if (artwork_url !== undefined) update.artwork_url = artwork_url;
      if (Object.keys(update).length) await db().fetch(`/rest/v1/playlists?id=eq.${playlistId}&user_id=eq.${sess.user_id}`, { method: "PATCH", body: update });
      return { ok: true };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("playlists:delete", async (_, { token, playlistId }) => {
    try {
      const sess = await getSession(token); if (!sess) return { ok: false };
      await db().fetch(`/rest/v1/playlists?id=eq.${playlistId}&user_id=eq.${sess.user_id}`, { method: "DELETE" });
      await db().fetch(`/rest/v1/playlist_tracks?playlist_id=eq.${playlistId}`, { method: "DELETE" });
      return { ok: true };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  // ── MESSAGES ──────────────────────────────────────────────────────────────
  ipcMain.handle("msgs:get", async (_, { token, contactId }) => {
    try {
      const sess = await getSession(token); if (!sess) return [];
      // Messages entre les deux users
      const sent = await db().fetch(`/rest/v1/messages?sender_id=eq.${sess.user_id}&receiver_id=eq.${contactId}&order=created_at.asc`);
      const recv = await db().fetch(`/rest/v1/messages?sender_id=eq.${contactId}&receiver_id=eq.${sess.user_id}&order=created_at.asc`);
      const all  = [...(sent||[]), ...(recv||[])].sort((a,b) => a.created_at - b.created_at);
      // Enrichir avec sender_name
      const userCache = {};
      for (const m of all) {
        if (!userCache[m.sender_id]) {
          const u = await db().get("users", { id: m.sender_id }, "username,display_name,avatar_url", { single: true });
          userCache[m.sender_id] = { name: u?.display_name || u?.username || "?", avatar: u?.avatar_url || "" };
        }
        m.sender_name       = userCache[m.sender_id].name;
        m.sender_avatar_url = userCache[m.sender_id].avatar;
      }
      return all;
    } catch { return []; }
  });

  ipcMain.handle("msgs:send", async (_, { token, receiverId, content }) => {
    try {
      const sess = await getSession(token); if (!sess) return { ok: false };
      const id = uuidv4();
      await db().insert("messages", { id, sender_id: sess.user_id, receiver_id: receiverId, content, created_at: Date.now() });
      return { ok: true, id };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("msgs:contacts", async (_, { token }) => {
    try {
      const sess = await getSession(token); if (!sess) return [];
      // Charger sent + recv en parallèle
      const [sent, recv] = await Promise.all([
        db().fetch(`/rest/v1/messages?sender_id=eq.${sess.user_id}&select=receiver_id`),
        db().fetch(`/rest/v1/messages?receiver_id=eq.${sess.user_id}&select=sender_id`)
      ]);
      const ids = [...new Set([...(sent||[]).map(r=>r.receiver_id), ...(recv||[]).map(r=>r.sender_id)])].filter(id=>id!==sess.user_id);
      // Charger tous les profils en parallèle
      const users = await Promise.all(ids.map(id => db().get("users", { id }, "id,username,display_name,avatar_url", { single: true })));
      return users.filter(Boolean);
    } catch { return []; }
  });

  // ── ADMIN (via IPC, pour usage interne dans l'app) ────────────────────────
  async function requireAdmin(token) {
    const user = await getUserFromToken(token);
    return user?.is_admin ? user : null;
  }

  ipcMain.handle("admin:getUsers", async (_, { token }) => {
    if (!await requireAdmin(token)) return { ok: false, error: "Non autorisé" };
    try {
      const users = await db().get("users", {}, "id,username,email,is_admin,is_banned,created_at,soundcloud_id,display_name,bio,avatar_url,is_verified", { order: "created_at.desc" });
      // Charger tous les badges en parallèle
      const badgesAll = await Promise.all(users.map(u => getUserBadges(u.id)));
      const result = users.map((u, i) => ({ ...u, badges: badgesAll[i] }));
      return { ok: true, users: result };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("admin:banUser", async (_, { token, userId, ban }) => {
    if (!await requireAdmin(token)) return { ok: false };
    try {
      await db().update("users", { is_banned: ban }, { id: userId });
      if (ban) await db().fetch(`/rest/v1/sessions?user_id=eq.${userId}`, { method: "DELETE" });
      return { ok: true };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("admin:deleteUser", async (_, { token, userId }) => {
    if (!await requireAdmin(token)) return { ok: false };
    try {
      for (const table of ["sessions","favorites","playlists","user_badges","posted_tracks","social_links","user_settings","user_follows","listen_history"]) {
        try { await db().fetch(`/rest/v1/${table}?user_id=eq.${userId}`, { method: "DELETE" }); } catch {}
      }
      try { await db().fetch(`/rest/v1/messages?sender_id=eq.${userId}`, { method: "DELETE" }); } catch {}
      try { await db().fetch(`/rest/v1/messages?receiver_id=eq.${userId}`, { method: "DELETE" }); } catch {}
      try { await db().fetch(`/rest/v1/user_follows?follower_id=eq.${userId}`, { method: "DELETE" }); } catch {}
      try { await db().fetch(`/rest/v1/user_follows?following_id=eq.${userId}`, { method: "DELETE" }); } catch {}
      await db().delete("users", { id: userId });
      return { ok: true };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("admin:addBadge", async (_, { token, userId, badge }) => {
    if (!await requireAdmin(token)) return { ok: false };
    try {
      await db().upsert("user_badges", { user_id: userId, badge }, "user_id,badge");
      return { ok: true };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("admin:removeBadge", async (_, { token, userId, badge }) => {
    if (!await requireAdmin(token)) return { ok: false };
    try {
      await db().fetch(`/rest/v1/user_badges?user_id=eq.${userId}&badge=eq.${encodeURIComponent(badge)}`, { method: "DELETE" });
      return { ok: true };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("admin:updateUser", async (_, { token, userId, username, email, is_admin }) => {
    if (!await requireAdmin(token)) return { ok: false };
    try {
      await db().update("users", { username, email:email||null, is_admin: !!is_admin }, { id: userId });
      return { ok: true };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("admin:setFakeFollowers", async (_, { token, userId, count }) => {
    if (!await requireAdmin(token)) return { ok: false };
    try {
      await db().update("users", { fake_followers: Math.max(0, parseInt(count)||0) }, { id: userId });
      return { ok: true };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("admin:setFakeViews", async (_, { token, trackId, count }) => {
    if (!await requireAdmin(token)) return { ok: false };
    try {
      await db().update("posted_tracks", { fake_views: Math.max(0, parseInt(count)||0) }, { id: trackId });
      return { ok: true };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("admin:getUserTracks", async (_, { token, userId }) => {
    if (!await requireAdmin(token)) return { ok: false, tracks: [] };
    try {
      const tracks = await db().get("posted_tracks", { user_id: userId }, "*", { order: "posted_at.desc" });
      const result = [];
      for (const t of tracks) {
        const views = await db().get("track_views", { track_id: t.id }, "viewer_id");
        result.push({ ...t, real_views: views.length, total_views: views.length + (t.fake_views||0) });
      }
      return { ok: true, tracks: result };
    } catch(e) { return { ok: false, tracks: [], error: e.message }; }
  });

  ipcMain.handle("admin:getStats", async (_, { token }) => {
    if (!await requireAdmin(token)) return { ok: false };
    try {
      const [users, banned, favs, pls, msgs, tracks] = await Promise.all([
        db().fetch("/rest/v1/users?select=id", { headers:{"Prefer":"count=exact","Range":"0-0"} }),
        db().fetch("/rest/v1/users?is_banned=eq.true&select=id", { headers:{"Prefer":"count=exact","Range":"0-0"} }),
        db().fetch("/rest/v1/favorites?select=id", { headers:{"Prefer":"count=exact","Range":"0-0"} }),
        db().fetch("/rest/v1/playlists?select=id", { headers:{"Prefer":"count=exact","Range":"0-0"} }),
        db().fetch("/rest/v1/messages?select=id", { headers:{"Prefer":"count=exact","Range":"0-0"} }),
        db().fetch("/rest/v1/posted_tracks?select=id", { headers:{"Prefer":"count=exact","Range":"0-0"} }),
      ]);
      return {
        ok: true,
        totalUsers:     Array.isArray(users)?users.length:0,
        bannedUsers:    Array.isArray(banned)?banned.length:0,
        totalFavs:      Array.isArray(favs)?favs.length:0,
        totalPlaylists: Array.isArray(pls)?pls.length:0,
        totalMessages:  Array.isArray(msgs)?msgs.length:0,
        totalTracks:    Array.isArray(tracks)?tracks.length:0,
      };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("admin:promote", async (_, { token, userId }) => {
    if (!await requireAdmin(token)) return { ok: false };
    try { await db().update("users", { is_admin: true }, { id: userId }); return { ok: true }; }
    catch(e) { return { ok: false, error: e.message }; }
  });

  // ── SONS POSTÉS ───────────────────────────────────────────────────────────
  ipcMain.handle("tracks:post", async (_, { token, title, streamUrl, artworkUrl, durationMs, audioBase64, audioMime, audioExt, imageBase64, imageMime, imageExt }) => {
    try {
      const sess = await getSession(token); if (!sess) return { ok: false };
      const id = uuidv4();
      let finalStreamUrl = streamUrl || "";
      let finalArtworkUrl = artworkUrl || null;

      // Upload audio vers Supabase Storage si on a le buffer
      if (audioBase64) {
        try {
          const audioBuf = Buffer.from(audioBase64, "base64");
          const audioPath = `audio/${sess.user_id}/${id}.${audioExt||"mp3"}`;
          finalStreamUrl = await db().uploadFile("soundcord-media", audioPath, audioBuf, audioMime||"audio/mpeg");
          console.log("[tracks:post] Audio uploaded:", finalStreamUrl);
        } catch(e) { console.error("[tracks:post] Audio upload error:", e.message); return { ok: false, error: "Erreur upload audio: " + e.message }; }
      }

      // Upload image vers Supabase Storage si on a le buffer
      if (imageBase64) {
        try {
          const imgBuf = Buffer.from(imageBase64, "base64");
          const imgPath = `covers/${sess.user_id}/${id}.${imageExt||"jpg"}`;
          finalArtworkUrl = await db().uploadFile("soundcord-media", imgPath, imgBuf, imageMime||"image/jpeg");
          console.log("[tracks:post] Cover uploaded:", finalArtworkUrl);
        } catch(e) { console.warn("[tracks:post] Cover upload error:", e.message); }
      }

      await db().insert("posted_tracks", { id, user_id: sess.user_id, title, artwork_url: finalArtworkUrl, stream_url: finalStreamUrl, duration_ms: durationMs||0, posted_at: Date.now() });
      return { ok: true, id };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("tracks:getPosted", async (_, { token }) => {
    try {
      const sess = await getSession(token); if (!sess) return [];
      return await db().get("posted_tracks", { user_id: sess.user_id }, "*", { order: "posted_at.desc" });
    } catch { return []; }
  });

  ipcMain.handle("tracks:deletePosted", async (_, { token, trackId }) => {
    try {
      const sess = await getSession(token); if (!sess) return { ok: false };
      await db().fetch(`/rest/v1/posted_tracks?id=eq.${trackId}&user_id=eq.${sess.user_id}`, { method: "DELETE" });
      return { ok: true };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("tracks:addView", async (_, { token, trackId }) => {
    try {
      const sess = await getSession(token); if (!sess) return { ok: false };
      await db().upsert("track_views", { track_id: trackId, viewer_id: sess.user_id, viewed_at: Date.now() }, "track_id,viewer_id");
      return { ok: true };
    } catch { return { ok: false }; }
  });

  ipcMain.handle("tracks:getViewsForUser", async (_, { token }) => {
    try {
      const sess = await getSession(token); if (!sess) return {};
      const tracks = await db().get("posted_tracks", { user_id: sess.user_id }, "id,fake_views");
      // Charger toutes les vues en parallèle
      const viewsAll = await Promise.all(tracks.map(t => db().get("track_views", { track_id: t.id }, "viewer_id")));
      const result = {};
      tracks.forEach((t, i) => { result[t.id] = viewsAll[i].length + (t.fake_views || 0); });
      return result;
    } catch { return {}; }
  });

  // ── ABONNÉS ───────────────────────────────────────────────────────────────
  ipcMain.handle("followers:count", async (_, { token }) => {
    try {
      const sess = await getSession(token); if (!sess) return { count: 0 };
      const rows = await db().get("user_follows", { following_id: sess.user_id }, "id");
      const users = await db().get("users", { id: sess.user_id }, "fake_followers", { single: true });
      const fake = users?.fake_followers || 0;
      return { count: rows.length + fake };
    } catch { return { count: 0 }; }
  });

  ipcMain.handle("followers:follow", async (_, { token, targetId }) => {
    try {
      const sess = await getSession(token);
      if (!sess || sess.user_id === targetId) return { ok: false };
      await db().upsert("user_follows", { id: uuidv4(), follower_id: sess.user_id, following_id: targetId, created_at: Date.now() }, "follower_id,following_id");
      return { ok: true };
    } catch { return { ok: false }; }
  });

  ipcMain.handle("followers:unfollow", async (_, { token, targetId }) => {
    try {
      const sess = await getSession(token); if (!sess) return { ok: false };
      await db().fetch(`/rest/v1/user_follows?follower_id=eq.${sess.user_id}&following_id=eq.${targetId}`, { method: "DELETE" });
      return { ok: true };
    } catch { return { ok: false }; }
  });

  // ── SOCIAL LINKS ──────────────────────────────────────────────────────────
  ipcMain.handle("social:set", async (_, { token, platform, url }) => {
    try {
      const sess = await getSession(token); if (!sess) return { ok: false };
      if (!url) { await db().fetch(`/rest/v1/social_links?user_id=eq.${sess.user_id}&platform=eq.${platform}`, { method: "DELETE" }); }
      else       { await db().upsert("social_links", { user_id: sess.user_id, platform, url }, "user_id,platform"); }
      return { ok: true };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("social:get", async (_, { token }) => {
    try {
      const sess = await getSession(token); if (!sess) return [];
      return await db().get("social_links", { user_id: sess.user_id }, "platform,url");
    } catch { return []; }
  });

  // ── SETTINGS ──────────────────────────────────────────────────────────────
  ipcMain.handle("settings:save", async (_, { token, audioDeviceId, audioDeviceLabel }) => {
    try {
      const sess = await getSession(token); if (!sess) return { ok: false };
      await db().upsert("user_settings", { user_id: sess.user_id, audio_device_id: audioDeviceId||null, audio_device_label: audioDeviceLabel||null }, "user_id");
      return { ok: true };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("settings:get", async (_, { token }) => {
    try {
      const sess = await getSession(token); if (!sess) return {};
      return await db().get("user_settings", { user_id: sess.user_id }, "*", { single: true }) || {};
    } catch { return {}; }
  });

  // ── ACCOUNT UPDATE ────────────────────────────────────────────────────────
  ipcMain.handle("account:update", async (_, { token, username, email, currentPassword, newPassword }) => {
    try {
      const sess = await getSession(token); if (!sess) return { ok: false, error: "Non authentifié" };
      const users = await db().get("users", { id: sess.user_id });
      const user = users[0]; if (!user) return { ok: false, error: "Utilisateur introuvable" };
      const update = {};
      if (newPassword) {
        if (!currentPassword) return { ok: false, error: "Mot de passe actuel requis" };
        const pwOk = await bcrypt.compare(currentPassword, user.password_hash);
        if (!pwOk) return { ok: false, error: "Mot de passe actuel incorrect" };
        if (newPassword.length < 6) return { ok: false, error: "Nouveau mot de passe trop court" };
        update.password_hash = await bcrypt.hash(newPassword, 8);
      }
      if (username && username !== user.username) {
        const ex = await db().get("users", { username }, "id"); if (ex.length) return { ok: false, error: "Ce pseudo est déjà pris" };
        update.username = username;
      }
      if (email !== undefined) {
        if (email && email !== user.email) { const ex = await db().get("users", { email }, "id"); if (ex.length) return { ok: false, error: "Cet email est déjà utilisé" }; }
        update.email = email || null;
      }
      if (Object.keys(update).length) await db().update("users", update, { id: user.id });
      const updated = (await db().get("users", { id: user.id }))[0];
      return { ok: true, user: await buildUser(updated) };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  // ── RECHERCHE USERS ───────────────────────────────────────────────────────
  ipcMain.handle("users:search", async (_, { query }) => {
    try {
      const q = encodeURIComponent(`%${query}%`);
      const users = await db().fetch(`/rest/v1/users?or=(username.ilike.${q},display_name.ilike.${q})&select=id,username,display_name,avatar_url,is_verified,is_admin&limit=10`);
      return (users||[]).map(u => ({ ...u, is_soundcord: true }));
    } catch { return []; }
  });

  // ── PROFIL PUBLIC ─────────────────────────────────────────────────────────
  ipcMain.handle("users:getProfile", async (_, { userId }) => {
    try {
      if (!userId) return { ok: false, error: "userId manquant" };
      const uid = String(userId).trim();
      // Tout charger en parallèle en une seule vague
      const [users, badges, postedTracks, follows, playlists, socialLinks] = await Promise.all([
        db().fetch(`/rest/v1/users?id=eq.${encodeURIComponent(uid)}&select=id,username,display_name,bio,avatar_url,banner_url,is_admin,is_verified,created_at,fake_followers,profile_color`),
        getUserBadges(userId),
        db().get("posted_tracks", { user_id: userId }, "*", { order: "posted_at.desc" }),
        db().get("user_follows", { following_id: userId }, "id"),
        db().get("playlists", { user_id: userId }, "id,name,artwork_url,description,created_at", { order: "created_at.desc" }),
        db().get("social_links", { user_id: userId }, "platform,url"),
      ]);
      if (!users.length) return { ok: false, error: "Utilisateur introuvable" };
      const user = users[0];
      // Charger les vues + tracks de playlist en parallèle
      const [viewsAll, playlistTrackCounts] = await Promise.all([
        Promise.all(postedTracks.map(t => db().get("track_views", { track_id: t.id }, "viewer_id"))),
        Promise.all(playlists.map(pl => db().get("playlist_tracks", { playlist_id: pl.id }, "playlist_id"))),
      ]);
      const tracksWithViews = postedTracks.map((t, i) => ({ ...t, view_count: viewsAll[i].length + (t.fake_views || 0) }));
      const playlistsWithCount = playlists.map((pl, i) => ({ ...pl, track_count: playlistTrackCounts[i].length }));
      return {
        ok: true,
        user: { ...user, badges },
        postedTracks: tracksWithViews,
        followerCount: follows.length + (user.fake_followers || 0),
        playlists: playlistsWithCount,
        socialLinks
      };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  // ── HISTORIQUE ────────────────────────────────────────────────────────────
  ipcMain.handle("history:add", async (_, { token, track }) => {
    try {
      const sess = await getSession(token); if (!sess) return { ok: false };
      await db().insert("listen_history", {
        user_id: sess.user_id, track_id: String(track.id),
        title: track.title, artist: track.artist,
        artwork_url: track.artworkUrl||track.artwork_url||"",
        stream_url: track.streamUrl||track.stream_url||"",
        duration_ms: track.durationMs||track.duration_ms||0,
        listened_at: Date.now(),
      });
      return { ok: true };
    } catch { return { ok: false }; }
  });

  ipcMain.handle("recommendations:get", async (_, { token }) => {
    try {
      const sess = await getSession(token); if (!sess) return { ok: false, tracks: [] };
      const since = Date.now() - 30 * 24 * 60 * 60 * 1000;
      const history = await db().fetch(`/rest/v1/listen_history?user_id=eq.${sess.user_id}&listened_at=gt.${since}&select=artist&order=listened_at.desc&limit=100`);
      const artistCount = {};
      (history||[]).forEach(h => { if (h.artist) artistCount[h.artist] = (artistCount[h.artist]||0)+1; });
      const topArtists = Object.entries(artistCount).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([artist,cnt])=>({artist,cnt}));
      return { ok: true, topArtists, playlistSampleTracks: [] };
    } catch { return { ok: false, tracks: [] }; }
  });

  // ── PLAYLISTS PARTAGE ─────────────────────────────────────────────────────
  ipcMain.handle("playlists:share", async (_, { token, playlistId }) => {
    try {
      const sess = await getSession(token); if (!sess) return { ok: false, error: "Non autorisé" };
      const pls = await db().get("playlists", { id: playlistId, user_id: sess.user_id }, "id");
      if (!pls.length) return { ok: false, error: "Playlist introuvable" };
      const existing = await db().get("playlist_shares", { playlist_id: playlistId }, "token", { single: true });
      if (existing) return { ok: true, shareToken: existing.token };
      const shareToken = uuidv4().replace(/-/g,"").slice(0,16);
      await db().insert("playlist_shares", { token: shareToken, playlist_id: playlistId, user_id: sess.user_id, created_at: Date.now() });
      return { ok: true, shareToken };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("playlists:getShared", async (_, { shareToken }) => {
    try {
      const share = await db().get("playlist_shares", { token: shareToken }, "*", { single: true });
      if (!share) return { ok: false, error: "Lien invalide" };
      const pl = await db().get("playlists", { id: share.playlist_id }, "*", { single: true });
      if (!pl) return { ok: false, error: "Playlist introuvable" };
      const owner = await db().get("users", { id: share.user_id }, "username", { single: true });
      const tracks = await db().get("playlist_tracks", { playlist_id: share.playlist_id }, "*", { order: "position.asc" });
      return { ok: true, playlist: { ...pl, tracks, ownerName: owner?.username||"?" } };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  // Clone directement une playlist depuis un profil public (par id)
  ipcMain.handle("playlists:cloneById", async (_, { token, playlistId }) => {
    try {
      const sess = await getSession(token); if (!sess) return { ok: false, error: "Non autorisé" };
      const pl = await db().get("playlists", { id: playlistId }, "*", { single: true });
      if (!pl) return { ok: false, error: "Playlist introuvable" };
      if (pl.user_id === sess.user_id) return { ok: false, error: "C'est ta propre playlist !" };
      const tracks = await db().get("playlist_tracks", { playlist_id: playlistId }, "*", { order: "position.asc" });
      const newId = uuidv4();
      await db().insert("playlists", { id: newId, user_id: sess.user_id, name: pl.name, artwork_url: pl.artwork_url||"", description: pl.description||"", created_at: Date.now() });
      for (let i = 0; i < tracks.length; i++) {
        const t = tracks[i];
        await db().insert("playlist_tracks", { playlist_id: newId, track_id: t.track_id, title: t.title, artist: t.artist, artwork_url: t.artwork_url||"", stream_url: t.stream_url||"", duration_ms: t.duration_ms||0, position: i, added_at: Date.now() });
      }
      return { ok: true, playlistId: newId };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle("playlists:importShared", async (_, { token, shareToken }) => {
    try {
      const sess = await getSession(token); if (!sess) return { ok: false, error: "Non autorisé" };
      const share = await db().get("playlist_shares", { token: shareToken }, "*", { single: true });
      if (!share) return { ok: false, error: "Lien invalide" };
      if (share.user_id === sess.user_id) return { ok: false, error: "C'est ta propre playlist !" };
      const pl = await db().get("playlists", { id: share.playlist_id }, "*", { single: true });
      if (!pl) return { ok: false, error: "Playlist introuvable" };
      const tracks = await db().get("playlist_tracks", { playlist_id: share.playlist_id }, "*", { order: "position.asc" });
      const newId = uuidv4();
      await db().insert("playlists", { id: newId, user_id: sess.user_id, name: pl.name, artwork_url: pl.artwork_url||"", description: pl.description||"", created_at: Date.now() });
      for (let i = 0; i < tracks.length; i++) {
        const t = tracks[i];
        await db().insert("playlist_tracks", { playlist_id: newId, track_id: t.track_id, title: t.title, artist: t.artist, artwork_url: t.artwork_url||"", stream_url: t.stream_url||"", duration_ms: t.duration_ms||0, position: i, added_at: Date.now() });
      }
      return { ok: true, playlistId: newId };
    } catch(e) { return { ok: false, error: e.message }; }
  });

  // ── SPOTIFY OAUTH ─────────────────────────────────────────────────────────
  const SPOTIFY_CLIENT_ID     = "b4ae43b240ce4d338aaef993a3c58f32";
  const SPOTIFY_CLIENT_SECRET = "695c653aeaf9400a97a2687834f7bd16";
  const SPOTIFY_PORT          = 8765;
  const SPOTIFY_REDIRECT      = `http://127.0.0.1:${SPOTIFY_PORT}/callback`;
  const SPOTIFY_SCOPES        = "playlist-read-private playlist-read-collaborative";

  ipcMain.handle("spotify:connect", async () => {
    return new Promise((resolve) => {
      const http = require("http"); let server;
      server = http.createServer(async (req, res) => {
        const reqUrl = new URL(req.url, `http://127.0.0.1:${SPOTIFY_PORT}`);
        if (reqUrl.pathname !== "/callback") { res.end(); return; }
        const code = reqUrl.searchParams.get("code"), error = reqUrl.searchParams.get("error");
        res.writeHead(200,{"Content-Type":"text/html;charset=utf-8"});
        res.end(`<html><body style="font-family:sans-serif;text-align:center;padding:40px;background:#111;color:#fff"><h2 style="color:#1db954">${error?'❌ Connexion annulée':'✅ Spotify connecté !'}</h2><p>Tu peux fermer cette fenêtre.</p><script>setTimeout(()=>window.close(),2000)</script></body></html>`);
        server.close();
        if (!code) { resolve({ ok:false, error:error||"Connexion annulée" }); return; }
        try {
          const body2 = `grant_type=authorization_code&code=${code}&redirect_uri=${encodeURIComponent(SPOTIFY_REDIRECT)}`;
          const creds = Buffer.from(`${SPOTIFY_CLIENT_ID}:${SPOTIFY_CLIENT_SECRET}`).toString("base64");
          const tokenRes = await new Promise((res2,rej)=>{
            const req2 = require("electron").net.request({ url:"https://accounts.spotify.com/api/token", method:"POST", headers:{"Authorization":`Basic ${creds}`,"Content-Type":"application/x-www-form-urlencoded"} });
            let data=""; req2.on("response",r=>{r.on("data",c=>data+=c);r.on("end",()=>res2(JSON.parse(data)));});req2.on("error",rej);req2.write(body2);req2.end();
          });
          if (!tokenRes.access_token) resolve({ ok:false, error:`Spotify token error: ${JSON.stringify(tokenRes)}` });
          else resolve({ ok:true, accessToken:tokenRes.access_token, refreshToken:tokenRes.refresh_token, expiresIn:tokenRes.expires_in });
        } catch(e) { resolve({ ok:false, error:e.message }); }
      });
      server.listen(SPOTIFY_PORT,"127.0.0.1",()=>{
        const authUrl=`https://accounts.spotify.com/authorize?client_id=${SPOTIFY_CLIENT_ID}&response_type=code&redirect_uri=${encodeURIComponent(SPOTIFY_REDIRECT)}&scope=${encodeURIComponent(SPOTIFY_SCOPES)}&show_dialog=true`;
        const win=new BrowserWindow({width:500,height:700,title:"Connecter Spotify",webPreferences:{nodeIntegration:false,contextIsolation:true}});
        win.loadURL(authUrl); win.on("closed",()=>{if(server.listening){server.close();resolve({ok:false,error:"Fenêtre fermée"});}});
      });
      server.on("error",e=>resolve({ok:false,error:`Serveur local: ${e.message}`}));
    });
  });

  ipcMain.handle("spotify:refresh", async (_, { refreshToken }) => {
    try {
      const creds = Buffer.from(`${SPOTIFY_CLIENT_ID}:${SPOTIFY_CLIENT_SECRET}`).toString("base64");
      const tokenRes = await new Promise((res,rej)=>{
        const body2=`grant_type=refresh_token&refresh_token=${refreshToken}`;
        const req=require("electron").net.request({url:"https://accounts.spotify.com/api/token",method:"POST",headers:{"Authorization":`Basic ${creds}`,"Content-Type":"application/x-www-form-urlencoded"}});
        let data="";req.on("response",r=>{r.on("data",c=>data+=c);r.on("end",()=>res(JSON.parse(data)));});req.on("error",rej);req.write(body2);req.end();
      });
      return { ok:true, accessToken:tokenRes.access_token, expiresIn:tokenRes.expires_in };
    } catch(e) { return { ok:false, error:e.message }; }
  });

  // ── SHELL / FILES ─────────────────────────────────────────────────────────
  ipcMain.handle("shell:openExternal", async (_, { url }) => {
    const { shell } = require("electron");
    if (url && (url.startsWith("http://")||url.startsWith("https://"))) { await shell.openExternal(url); return { ok:true }; }
    return { ok:false };
  });

  ipcMain.handle("fs:pickFile", async (_, { filters, title }) => {
    const { dialog } = require("electron");
    const res = await dialog.showOpenDialog({ title:title||"Choisir un fichier", properties:["openFile"], filters:filters||[{name:"Tous",extensions:["*"]}] });
    if (res.canceled||!res.filePaths.length) return { ok:false };
    return { ok:true, path:res.filePaths[0] };
  });

  ipcMain.handle("fs:readFileAsB64", async (_, { path: filePath }) => {
    try {
      const fs=require("fs"), pathM=require("path");
      const buf=fs.readFileSync(filePath), ext=pathM.extname(filePath).toLowerCase().replace(".","");
      const mime={jpg:"image/jpeg",jpeg:"image/jpeg",png:"image/png",gif:"image/gif",webp:"image/webp",mp3:"audio/mpeg",wav:"audio/wav",ogg:"audio/ogg",flac:"audio/flac",m4a:"audio/mp4",aac:"audio/aac"}[ext]||"application/octet-stream";
      // Toujours retourner le dataUrl base64 + le buffer pour l'upload Storage
      const dataUrl = `data:${mime};base64,${buf.toString("base64")}`;
      return { ok:true, dataUrl, mime, ext, bufferBase64: buf.toString("base64"), fileSize: buf.length };
    } catch(e) { return { ok:false, error:e.message }; }
  });

  // ── IMPORT PLAYLIST ───────────────────────────────────────────────────────
  const { registerImportHandlers } = require("./import");
  registerImportHandlers(() => global.getDb());
}
