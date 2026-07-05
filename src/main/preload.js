// ─── SoundCord — Preload ──────────────────────────────────────────────────────
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("sc", {
  // Window
  minimize:    () => ipcRenderer.send("win:minimize"),
  maximize:    () => ipcRenderer.send("win:maximize"),
  close:       () => ipcRenderer.send("win:close"),
  setVibrancy: (type) => ipcRenderer.invoke("win:setVibrancy", type),

  // Auth
  register:       (d) => ipcRenderer.invoke("auth:register", d),
  login:          (d) => ipcRenderer.invoke("auth:login", d),
  restoreSession: (d) => ipcRenderer.invoke("auth:session", d),
  logout:         (d) => ipcRenderer.invoke("auth:logout", d),

  // SoundCloud
  fetchClientId:  () => ipcRenderer.invoke("sc:fetchClientId"),
  search:         (d) => ipcRenderer.invoke("sc:search", d),
  searchArtists:  (d) => ipcRenderer.invoke("sc:searchArtists", d),
  getArtistTracks:(d) => ipcRenderer.invoke("sc:getArtistTracks", d),
  getArtistInfo:  (d) => ipcRenderer.invoke("sc:getArtistInfo", d),
  getRelatedTracks:(d) => ipcRenderer.invoke("sc:getRelatedTracks", d),
  resolveStream:  (d) => ipcRenderer.invoke("sc:resolveStream", d),
  saveClientId:   (d) => ipcRenderer.invoke("sc:saveClientId", d),

  // Favorites
  getFavs:    (d) => ipcRenderer.invoke("favs:get", d),
  addFav:     (d) => ipcRenderer.invoke("favs:add", d),
  removeFav:  (d) => ipcRenderer.invoke("favs:remove", d),

  // Playlists
  getPlaylists:    (d) => ipcRenderer.invoke("playlists:get", d),
  createPlaylist:  (d) => ipcRenderer.invoke("playlists:create", d),
  addToPlaylist:   (d) => ipcRenderer.invoke("playlists:addTrack", d),
  updatePlaylist:  (d) => ipcRenderer.invoke("playlists:update", d),
  deletePlaylist:  (d) => ipcRenderer.invoke("playlists:delete", d),

  // Profil
  updateProfile:   (d) => ipcRenderer.invoke("profile:update", d),
  pickFile:        (d) => ipcRenderer.invoke("fs:pickFile", d),
  readFileAsB64:   (d) => ipcRenderer.invoke("fs:readFileAsB64", d),

  // Sons postés
  postTrack:          (d) => ipcRenderer.invoke("tracks:post", d),
  getPostedTracks:    (d) => ipcRenderer.invoke("tracks:getPosted", d),
  deletePostedTrack:  (d) => ipcRenderer.invoke("tracks:deletePosted", d),
  addTrackView:       (d) => ipcRenderer.invoke("tracks:addView", d),
  getTrackViews:      (d) => ipcRenderer.invoke("tracks:getViews", d),
  getTrackViewsForUser:(d) => ipcRenderer.invoke("tracks:getViewsForUser", d),

  // Connexions sociales
  setSocial:       (d) => ipcRenderer.invoke("social:set", d),
  getSocial:       (d) => ipcRenderer.invoke("social:get", d),

  // Paramètres
  saveSettings:    (d) => ipcRenderer.invoke("settings:save", d),
  getSettings:     (d) => ipcRenderer.invoke("settings:get", d),

  // Compte
  updateAccount:   (d) => ipcRenderer.invoke("account:update", d),

  // Ouvrir lien externe (navigateur)
  openExternal:    (d) => ipcRenderer.invoke("shell:openExternal", d),

  // Abonnés
  getFollowerCount: (d) => ipcRenderer.invoke("followers:count", d),
  followUser:       (d) => ipcRenderer.invoke("followers:follow", d),
  unfollowUser:     (d) => ipcRenderer.invoke("followers:unfollow", d),

  // Import Playlist
  importPreview: (d) => ipcRenderer.invoke("import:preview", d),
  importCreate:  (d) => ipcRenderer.invoke("import:create", d),

  // Spotify OAuth
  spotifyConnect:  () => ipcRenderer.invoke("spotify:connect"),
  spotifyRefresh:  (d) => ipcRenderer.invoke("spotify:refresh", d),

  // Messages
  getMessages:  (d) => ipcRenderer.invoke("msgs:get", d),
  sendMessage:  (d) => ipcRenderer.invoke("msgs:send", d),
  getContacts:  (d) => ipcRenderer.invoke("msgs:contacts", d),
  searchUsers:  (d) => ipcRenderer.invoke("users:search", d),

  // Partage de playlist
  sharePlaylist:       (d) => ipcRenderer.invoke("playlists:share", d),
  getSharedPlaylist:   (d) => ipcRenderer.invoke("playlists:getShared", d),
  importSharedPlaylist:(d) => ipcRenderer.invoke("playlists:importShared", d),
  clonePlaylistById:   (d) => ipcRenderer.invoke("playlists:cloneById", d),

  // Recommandations + historique
  addToHistory:       (d) => ipcRenderer.invoke("history:add", d),
  getRecommendations: (d) => ipcRenderer.invoke("recommendations:get", d),

  // Thumbar (boutons barre des tâches Windows)
  setThumbarIcons:   (icons) => ipcRenderer.send("thumbar:setIcons", icons),
  setThumbarState:   (state) => ipcRenderer.send("thumbar:setState", state),
  onThumbarCmd:      (cb) => ipcRenderer.on("thumbar:cmd", (_, cmd) => cb(cmd)),

  // Mini-player
  openMiniPlayer:    () => ipcRenderer.send("miniplayer:open"),
  closeMiniPlayer:   () => ipcRenderer.send("miniplayer:close"),
  sendMiniState:     (d) => ipcRenderer.send("miniplayer:state", d),
  sendMiniCmd:       (d) => ipcRenderer.send("miniplayer:cmd", d),
  focusMain:         () => ipcRenderer.send("miniplayer:focusMain"),
  onMiniCmd:         (cb) => ipcRenderer.on("mp:cmd", (_,d) => cb(d)),
  onMiniState:       (cb) => ipcRenderer.on("mp:state", (_,d) => cb(d)),

  // Profil public + recherche
  getUserProfile:  (d) => ipcRenderer.invoke("users:getProfile", d),

  // Statut connexion DB
  onDbReady: (cb) => ipcRenderer.on("db:ready", () => cb()),
  onDbStatus: (cb) => ipcRenderer.on("db:status", (_, msg) => cb(msg)),

  // Admin
  adminGetUsers:   (d) => ipcRenderer.invoke("admin:getUsers", d),
  adminBanUser:    (d) => ipcRenderer.invoke("admin:banUser", d),
  adminDeleteUser: (d) => ipcRenderer.invoke("admin:deleteUser", d),
  adminAddBadge:   (d) => ipcRenderer.invoke("admin:addBadge", d),
  adminRemoveBadge:(d) => ipcRenderer.invoke("admin:removeBadge", d),
  adminUpdateUser: (d) => ipcRenderer.invoke("admin:updateUser", d),
  adminGetStats:        (d) => ipcRenderer.invoke("admin:getStats", d),
  adminPromote:         (d) => ipcRenderer.invoke("admin:promote", d),
  adminSetFakeFollowers:(d) => ipcRenderer.invoke("admin:setFakeFollowers", d),
  adminSetFakeViews:    (d) => ipcRenderer.invoke("admin:setFakeViews", d),
  adminGetUserTracks:   (d) => ipcRenderer.invoke("admin:getUserTracks", d),
});
