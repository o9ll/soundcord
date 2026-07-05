// ─── SoundCord — Renderer ─────────────────────────────────────────────────────
"use strict";

const $ = id => document.getElementById(id);
function fmtDur(ms) {
  if (!ms || ms <= 0) return "0:00";
  const s = Math.floor(ms / 1000), m = Math.floor(s / 60), sec = s % 60;
  return `${m}:${sec.toString().padStart(2,"0")}`;
}
function fmtDate(ts) {
  if (!ts) return "—";
  return new Date(ts).toLocaleDateString("fr-FR", { day:"2-digit", month:"short", year:"numeric" });
}
function relTime(ts) {
  if (!ts) return "";
  const d = Date.now() - ts, m = Math.floor(d/60000), h = Math.floor(m/60), day = Math.floor(h/24);
  if (day > 0) return `il y a ${day}j`;
  if (h > 0)   return `il y a ${h}h`;
  if (m > 0)   return `il y a ${m}min`;
  return "à l'instant";
}
function fmtViews(n) {
  if (!n) return "0 vue";
  if (n >= 1000000) return (n/1000000).toFixed(1)+"M vues";
  if (n >= 1000)    return (n/1000).toFixed(1)+"K vues";
  return n+" vue"+(n>1?"s":"");
}

// ── Toast + Dialogs custom ────────────────────────────────────────────────────
let _toastTimer = null;
function showToast(msg, icon="✅", duration=2800) {
  let el = $("sc-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "sc-toast";
    el.innerHTML = `<span class="toast-icon"></span><span class="toast-msg"></span>`;
    document.body.appendChild(el);
  }
  el.querySelector(".toast-icon").textContent = icon;
  el.querySelector(".toast-msg").textContent = msg;
  el.classList.add("show");
  if (_toastTimer) clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => el.classList.remove("show"), duration);
}

function scAlert(msg, title="") {
  return new Promise(resolve => {
    let ov = $("sc-dialog-overlay");
    if (!ov) {
      ov = document.createElement("div");
      ov.id = "sc-dialog-overlay";
      ov.innerHTML = `<div id="sc-dialog-box"><div id="sc-dialog-title"></div><div id="sc-dialog-msg"></div><div id="sc-dialog-btns"></div></div>`;
      document.body.appendChild(ov);
    }
    $("sc-dialog-title").textContent = title || "SoundCord";
    $("sc-dialog-msg").textContent = msg;
    $("sc-dialog-btns").innerHTML = `<button class="sc-dialog-btn primary" id="sc-dialog-ok">OK</button>`;
    ov.classList.add("active");
    $("sc-dialog-ok").onclick = () => { ov.classList.remove("active"); resolve(); };
  });
}

function scConfirm(msg, title="", okLabel="OK", cancelLabel="Annuler", danger=false) {
  return new Promise(resolve => {
    let ov = $("sc-dialog-overlay");
    if (!ov) {
      ov = document.createElement("div");
      ov.id = "sc-dialog-overlay";
      ov.innerHTML = `<div id="sc-dialog-box"><div id="sc-dialog-title"></div><div id="sc-dialog-msg"></div><div id="sc-dialog-btns"></div></div>`;
      document.body.appendChild(ov);
    }
    $("sc-dialog-title").textContent = title || "SoundCord";
    $("sc-dialog-msg").textContent = msg;
    $("sc-dialog-btns").innerHTML = `
      <button class="sc-dialog-btn secondary" id="sc-dialog-cancel">${cancelLabel}</button>
      <button class="sc-dialog-btn ${danger?"danger":"primary"}" id="sc-dialog-ok">${okLabel}</button>`;
    ov.classList.add("active");
    $("sc-dialog-ok").onclick     = () => { ov.classList.remove("active"); resolve(true);  };
    $("sc-dialog-cancel").onclick = () => { ov.classList.remove("active"); resolve(false); };
  });
}

// ── State ──────────────────────────────────────────────────────────────────────
let token = null, currentUser = null, clientId = null;
let favs = [], playlists = [], postedTracks = [];
let currentQueue = [], currentIdx = -1, isShuffled = false, isLooping = false;
let currentTrack = null;
let chatContactId = null, chatPollInterval = null;
const audio = new Audio();
audio.volume = 0.8;
let miniPlayerOpen = false;
let trackViews = {};

// ── Audio ──────────────────────────────────────────────────────────────────────
let _playToken = 0;

function _hardResetAudio() {
  const vol = audio.volume;
  audio.onerror = null;
  try { if (!audio.paused) audio.pause(); } catch {}
  try { audio.src = ""; } catch {}
  audio.volume = vol;
}

async function playTrack(track) {
  const myToken = ++_playToken;

  _hardResetAudio();
  updatePlayPauseBtn(false);

  currentTrack = track;
  updatePlayerBar(track);
  refreshCurrentPlaylistTable();

  try {
    let url = track.streamUrl || track.stream_url || "";

    // Si pas de stream_url (piste Spotify/Deezer non trouvée sur SC), on cherche maintenant
    if (!url && clientId && (track.title || track.artist)) {
      try {
        const raw = JSON.parse(await window.sc.search({ query: `${track.title||""} ${track.artist||""}`, clientId }));
        const item = raw?.collection?.[0];
        if (item) {
          const tc = (item.media?.transcodings || []).find(t => t.format?.protocol === "progressive");
          if (tc?.url) url = tc.url;
          // Mettre à jour l'artwork depuis SC
          if (item.artwork_url) {
            track.artworkUrl = item.artwork_url.replace(/-(large|t500x500|t300x300|t120x120)/g, "-t300x300");
          }
          // Mettre à jour la durée réelle depuis SC
          if (item.duration && item.duration > 0) {
            track.durationMs = item.duration;
            track.duration_ms = item.duration;
          }
          // Rafraîchir la playerbar avec les nouvelles infos
          updatePlayerBar(track);
          // Rafraîchir la table si on est dans une playlist
          refreshCurrentPlaylistTable();
        }
      } catch(searchErr) { console.warn("SC search fallback:", searchErr.message); }
    }

    if (!url) throw new Error("Aucune source audio — titre introuvable sur SoundCloud");

    // Résolution du stream SoundCloud
    if (url.startsWith("http") && (url.includes("api-v2.soundcloud.com") || url.includes("/stream"))) {
      const resolved = await window.sc.resolveStream({ streamUrl: url, clientId });
      if (_playToken !== myToken) return;
      if (!resolved) throw new Error("Stream introuvable");
      url = resolved;
    }

    if (_playToken !== myToken) return;

    audio.onerror = null;
    audio.src = url;

    if (_playToken !== myToken) return;

    await audio.play();

    if (_playToken !== myToken) { audio.pause(); return; }

    updatePlayPauseBtn(true);

    // Contrôles média Windows
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title:  track.title  || "SoundCord",
        artist: track.artist || "",
        album:  "SoundCord",
        artwork: (track.artworkUrl||track.artwork_url) ? [{ src: track.artworkUrl||track.artwork_url, sizes: "300x300", type: "image/jpeg" }] : [],
      });
      navigator.mediaSession.setActionHandler('play',     () => { audio.play().catch(()=>{}); updatePlayPauseBtn(true); syncMiniPlayer(); });
      navigator.mediaSession.setActionHandler('pause',    () => { audio.pause(); updatePlayPauseBtn(false); syncMiniPlayer(); });
      navigator.mediaSession.setActionHandler('previoustrack', () => navTrack(-1));
      navigator.mediaSession.setActionHandler('nexttrack',     () => navTrack(1));
    }
    // Thumbnail toolbar Windows via IPC
    if (window.sc.setThumbarState) window.sc.setThumbarState("playing");
    syncMiniPlayer();

    if (token) window.sc.addToHistory({ token, track: { id: track.id, title: track.title, artist: track.artist, artworkUrl: track.artworkUrl||track.artwork_url||"", streamUrl: url, durationMs: track.durationMs||track.duration_ms||0 } }).catch(()=>{});
    if (token && track.isPosted) {
      window.sc.addTrackView({ token, trackId: track.id }).then(() => loadTrackViews()).catch(()=>{});
    }
  } catch(e) {
    if (_playToken !== myToken) return;
    if (e.name !== "AbortError") console.warn("playTrack:", e.message);
    updatePlayPauseBtn(false);
    _hardResetAudio();
  }
}

function refreshCurrentPlaylistTable() {
  if (!currentPlaylistId) return;
  const pl = playlists.find(p => p.id === currentPlaylistId);
  if (pl) renderPlTable(pl);
}

audio.addEventListener("ended", () => {
  if (isLooping) { audio.play().catch(()=>{}); return; }
  if (window.sc.setThumbarState) window.sc.setThumbarState("paused");
  navTrack(1);
});
audio.addEventListener("loadedmetadata", () => {
  // Met à jour la durée réelle dès qu'elle est connue (utile pour les pistes importées)
  const dur = $("pb-dur");
  if (dur && audio.duration > 0) dur.textContent = fmtDur(audio.duration * 1000);
  if (currentTrack && audio.duration > 0) {
    currentTrack.durationMs = Math.round(audio.duration * 1000);
    currentTrack.duration_ms = currentTrack.durationMs;
  }
});

audio.addEventListener("timeupdate", () => {
  if (!audio.duration) return;
  const pct = (audio.currentTime / audio.duration) * 100;
  const fill = $("pb-fill"); if (fill) fill.style.width = pct+"%";
  const pos = $("pb-pos"); if (pos) pos.textContent = fmtDur(audio.currentTime*1000);
  // Met à jour la durée si pas encore affichée
  const dur = $("pb-dur"); if (dur && dur.textContent === "0:00" && audio.duration > 0) dur.textContent = fmtDur(audio.duration*1000);
  syncMiniPlayer();
});

function togglePause() {
  if (!currentTrack) return;
  if (audio.paused) {
    audio.play().catch(()=>{});
    updatePlayPauseBtn(true);
    if (window.sc.setThumbarState) window.sc.setThumbarState("playing");
  } else {
    audio.pause();
    updatePlayPauseBtn(false);
    if (window.sc.setThumbarState) window.sc.setThumbarState("paused");
  }
  syncMiniPlayer();
}

function updatePlayPauseBtn(playing) {
  const play = $("ico-play"), pause = $("ico-pause");
  if (play && pause) { play.style.display = playing?"none":""; pause.style.display = playing?"":"none"; }
}

function updatePlayerBar(track) {
  if (!track) return;
  const title=$("pb-title"), artist=$("pb-artist"), art=$("pb-art"), dur=$("pb-dur"), heart=$("pb-heart");
  if (title)  title.textContent  = track.title  || "Titre inconnu";
  if (artist) {
    // Rendre l'artiste cliquable → ouvre la page artiste SoundCloud (pas les DM)
    const artistName = track.artist || "";
    artist.innerHTML = artistName
      ? `<span style="cursor:pointer;transition:color .15s" onmouseover="this.style.color='var(--acc)'" onmouseout="this.style.color=''" onclick="searchArtistByName('${artistName.replace(/'/g,"\\'")}')">` + artistName + `</span>`
      : "";
  }
  if (dur)    dur.textContent    = fmtDur(track.durationMs||track.duration_ms||0);
  if (art) {
    const img = track.artworkUrl||track.artwork_url||"";
    if (img) art.innerHTML = `<img src="${img}" style="width:100%;height:100%;object-fit:cover;border-radius:7px">`;
    else     art.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.3)" stroke-width="1.5"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`;
  }
  if (heart) { const isFav = favs.some(f => f.track_id==track.id); heart.classList.toggle("fav-on", isFav); }
  document.title = `${track.title||"SoundCord"} — SoundCord`;
}

function navTrack(dir) {
  if (!currentQueue.length) return;
  let next = currentIdx + dir;
  if (next < 0) next = currentQueue.length-1;
  if (next >= currentQueue.length) next = 0;
  currentIdx = next;
  playTrack(currentQueue[currentIdx]);
}

function toggleShuffle() {
  isShuffled = !isShuffled;
  $("pb-shuffle")?.classList.toggle("active", isShuffled);
  if (isShuffled && currentQueue.length > 1) {
    const cur = currentQueue[currentIdx];
    currentQueue.sort(() => Math.random()-0.5);
    currentIdx = currentQueue.findIndex(t => t.id === cur?.id);
    if (currentIdx < 0) currentIdx = 0;
  }
}

function toggleLoop() {
  isLooping = !isLooping;
  $("pb-loop")?.classList.toggle("active", isLooping);
}

function seekTo(e) {
  if (!audio.duration) return;
  const rect = e.currentTarget.getBoundingClientRect();
  audio.currentTime = ((e.clientX-rect.left)/rect.width) * audio.duration;
}

function setVolume(v) { audio.volume = v/100; }

async function toggleFavCurrent() {
  if (!currentTrack || !token) return;
  const isFav = favs.some(f => f.track_id==currentTrack.id);
  if (isFav) { await window.sc.removeFav({ token, trackId: currentTrack.id }); favs = favs.filter(f => f.track_id!=currentTrack.id); }
  else { await window.sc.addFav({ token, track: { id: currentTrack.id, title: currentTrack.title, artist: currentTrack.artist, artworkUrl: currentTrack.artworkUrl||currentTrack.artwork_url, streamUrl: currentTrack.streamUrl||currentTrack.stream_url, durationMs: currentTrack.durationMs||currentTrack.duration_ms } }); favs = await window.sc.getFavs({ token }); }
  updatePlayerBar(currentTrack); renderFavs();
  _refreshFavButtons(currentTrack.id, favs.some(f => f.track_id==currentTrack.id));
}

async function loadTrackViews() {
  if (!token) return;
  try { trackViews = await window.sc.getTrackViewsForUser({ token }); renderPostedTrackList(); } catch {}
}

// ── Mini-player ────────────────────────────────────────────────────────────────
function syncMiniPlayer() {
  if (!currentTrack) return;
  const state = { title: currentTrack.title||"", artist: currentTrack.artist||"", artwork: currentTrack.artworkUrl||currentTrack.artwork_url||"", playing: !audio.paused, progress: audio.duration ? audio.currentTime/audio.duration : 0, position: fmtDur(audio.currentTime*1000), duration: fmtDur(currentTrack.durationMs||currentTrack.duration_ms||0) };
  if (miniPlayerOpen) window.sc.sendMiniState(state);
  // Toujours envoyer l'état pour les thumbnail buttons Windows
  window.sc.sendMiniState(state);
}

function toggleMiniPlayer() {
  if (miniPlayerOpen) { window.sc.closeMiniPlayer(); miniPlayerOpen = false; $("btn-miniplayer")?.classList.remove("active"); }
  else                { window.sc.openMiniPlayer();  miniPlayerOpen = true;  $("btn-miniplayer")?.classList.add("active"); }
}

window.sc.onMiniCmd(cmd => {
  if (cmd==="play") togglePause();
  if (cmd==="prev") navTrack(-1);
  if (cmd==="next") navTrack(1);
});

// ── Commandes depuis la Thumbnail Toolbar Windows ────────────────────────────────────
if (window.sc.onThumbarCmd) {
  window.sc.onThumbarCmd(cmd => {
    if (cmd === "playpause") togglePause();
    if (cmd === "prev")      navTrack(-1);
    if (cmd === "next")      navTrack(1);
  });
}

// ── Génération des icônes PNG pour la Thumbar via Canvas ────────────────────────
(function initThumbarIcons() {
  if (!window.sc.setThumbarIcons) return;
  const SIZE = 64;
  function drawIcon(fn) {
    const c = document.createElement("canvas");
    c.width = SIZE; c.height = SIZE;
    const ctx = c.getContext("2d");
    // Fond noir plein (pas de roundRect pour compatibilité Electron)
    ctx.fillStyle = "#1a1a1a";
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#ffffff";
    fn(ctx, SIZE);
    return c.toDataURL("image/png");
  }
  const icons = {
    prev: drawIcon((ctx, S) => {
      ctx.fillRect(S*0.14, S*0.18, S*0.13, S*0.64);
      ctx.beginPath(); ctx.moveTo(S*0.83,S*0.18); ctx.lineTo(S*0.34,S*0.5); ctx.lineTo(S*0.83,S*0.82); ctx.closePath(); ctx.fill();
    }),
    play: drawIcon((ctx, S) => {
      ctx.beginPath(); ctx.moveTo(S*0.22,S*0.12); ctx.lineTo(S*0.84,S*0.5); ctx.lineTo(S*0.22,S*0.88); ctx.closePath(); ctx.fill();
    }),
    pause: drawIcon((ctx, S) => {
      ctx.fillRect(S*0.18, S*0.16, S*0.24, S*0.68);
      ctx.fillRect(S*0.58, S*0.16, S*0.24, S*0.68);
    }),
    next: drawIcon((ctx, S) => {
      ctx.beginPath(); ctx.moveTo(S*0.17,S*0.18); ctx.lineTo(S*0.66,S*0.5); ctx.lineTo(S*0.17,S*0.82); ctx.closePath(); ctx.fill();
      ctx.fillRect(S*0.73, S*0.18, S*0.13, S*0.64);
    }),
  };
  window.sc.setThumbarIcons(icons);
})();

// ── Auth ───────────────────────────────────────────────────────────────────────
function switchAuthTab(tab) {
  document.querySelectorAll(".atab").forEach(b => b.classList.toggle("active", b.textContent.toLowerCase().includes(tab==="login"?"conn":"ins")));
  $("form-login")?.classList.toggle("active", tab==="login");
  $("form-register")?.classList.toggle("active", tab!=="login");
}

async function doLogin() {
  const u = $("login-u")?.value.trim(), p = $("login-p")?.value;
  const errEl = $("login-err");
  if (!u || !p) { if(errEl) errEl.textContent = "Remplis tous les champs."; return; }
  // Feedback visuel
  const btn = document.querySelector("#form-login .btn-acc") || document.querySelector("#form-login button");
  if (btn) { btn.disabled = true; btn.textContent = "Connexion..."; }
  if (errEl) errEl.textContent = "";
  try {
    const res = await window.sc.login({ username:u, password:p });
    if (!res.ok) {
      if (errEl) errEl.textContent = res.error || "Identifiants incorrects.";
      if (btn) { btn.disabled = false; btn.textContent = "Se connecter"; }
      return;
    }
    await afterAuth(res.token, res.user);
  } catch(e) {
    if (errEl) errEl.textContent = "Erreur de connexion. Réessaie.";
    if (btn) { btn.disabled = false; btn.textContent = "Se connecter"; }
  }
}

async function doRegister() {
  const u = $("reg-u")?.value.trim(), e = $("reg-e")?.value.trim(), p = $("reg-p")?.value;
  const errEl = $("reg-err");
  if (!u||!p) { if(errEl) errEl.textContent = "Champs requis"; return; }
  if (p.length < 6) { if(errEl) errEl.textContent = "Mot de passe trop court (6 min)"; return; }
  const btn = document.querySelector("#form-register .btn-acc") || document.querySelector("#form-register button");
  if (btn) { btn.disabled = true; btn.textContent = "Création..."; }
  if (errEl) errEl.textContent = "";
  try {
    const res = await window.sc.register({ username:u, email:e||undefined, password:p });
    if (!res.ok) {
      if (errEl) errEl.textContent = res.error || "Erreur lors de l'inscription.";
      if (btn) { btn.disabled = false; btn.textContent = "Créer le compte"; }
      return;
    }
    await afterAuth(res.token, res.user);
  } catch(e) {
    if (errEl) errEl.textContent = "Erreur. Réessaie dans quelques secondes.";
    if (btn) { btn.disabled = false; btn.textContent = "Créer le compte"; }
  }
}

async function afterAuth(tok, user) {
  token = tok; currentUser = user;
  localStorage.setItem("sc_token", tok);
  if (user.soundcloud_id) { clientId = user.soundcloud_id; await launchApp(); }
  else showScreen("sc-screen");
}

async function doLogout() {
  if (token) await window.sc.logout({ token });
  token = null; currentUser = null; clientId = null;
  localStorage.removeItem("sc_token");
  showScreen("auth-screen");
}

async function connectSoundCloud() {
  const btn = $("btn-sc"), status = $("sc-status");
  btn.disabled = true; status.textContent = "Récupération du client_id...";
  $("sc-step2")?.classList.add("active");
  const id = await window.sc.fetchClientId();
  if (id) {
    clientId = id;
    $("sc-step2")?.classList.add("done"); $("sc-step3")?.classList.add("active");
    await window.sc.saveClientId({ token, clientId: id });
    $("sc-step3")?.classList.add("done");
    status.textContent = "✅ Connecté !";
    setTimeout(() => launchApp(), 600);
  } else { status.textContent = "❌ Impossible de récupérer. Essaie plus tard."; btn.disabled = false; }
}

function skipSc() { launchApp(); }

async function launchApp() {
  showScreen("app");
  updateUserUI(currentUser); // Afficher immédiatement avec les données déjà disponibles

  // Charger toutes les données en parallèle
  const [favsRes, playlistsRes, postedRes] = await Promise.all([
    window.sc.getFavs({ token }).catch(()=>[]),
    window.sc.getPlaylists({ token }).catch(()=>[]),
    window.sc.getPostedTracks({ token }).catch(()=>[]),
  ]);
  favs = favsRes;
  playlists = playlistsRes;
  postedTracks = postedRes;

  // Rendre tout d'un coup
  renderSidebar();
  renderHome();
  renderFavs();
  renderPlaylists();
  renderProfile();

  if (currentUser?.is_admin) document.querySelectorAll(".admin-only").forEach(el => el.classList.remove("hidden"));

  // Charger le reste en arrière-plan (non bloquant)
  loadTrackViews();
  loadRecommendations();
}

function showScreen(id) {
  document.querySelectorAll(".fullscreen").forEach(el => el.classList.toggle("active", el.id===id));
}

function goTab(name) {
  document.querySelectorAll(".tab").forEach(t => t.classList.remove("active"));
  document.querySelectorAll(".si").forEach(s => s.classList.toggle("active", s.dataset.tab===name));
  const tab = $(`tab-${name}`);
  if (tab) tab.classList.add("active");
  if (name==="messages")       refreshContacts();
  if (name==="profile")        renderProfile();
  if (name==="admin")          loadAdmin();
  if (name==="recommendations") loadRecommendations();
  if (name==="home") { renderHome(); const hg=$("home-reco-grid"); if(!hg||!hg.children.length) loadRecommendations(); }
}

function renderSidebar() {
  const container = $("sidebar-playlists"); if (!container) return;
  container.innerHTML = playlists.map(pl => {
    const img = pl.artwork_url ? `<img src="${pl.artwork_url}" style="width:100%;height:100%;object-fit:cover;border-radius:4px">` : `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/></svg>`;
    return `<div class="sidebar-pl-item" onclick="openPlaylistDetail('${pl.id}')"><div class="sidebar-pl-art">${img}</div><span class="sidebar-pl-name">${pl.name}</span></div>`;
  }).join("");
}

function toggleSidebar() {
  const s = $("sidebar"); if (s) s.style.display = s.style.display==="none"?"":"none";
}

function updateUserUI(user) {
  if (!user) return; currentUser = user;
  const name = user.display_name||user.username||"U";
  const letter = name[0].toUpperCase();
  const g = $("greeting"); if (g) g.textContent = `Bonjour, ${name} !`;
  const btn = $("user-avatar-btn"), ltr = $("avatar-letter");
  if (btn) {
    if (user.avatar_url && user.avatar_url.startsWith("http")) {
      btn.style.backgroundImage = `url(${user.avatar_url})`;
      btn.style.backgroundSize = "cover";
      btn.style.backgroundPosition = "center";
      if (ltr) ltr.style.display = "none";
    } else {
      btn.style.backgroundImage = "";
      btn.style.backgroundSize = "";
      btn.style.backgroundPosition = "";
      if (ltr) { ltr.style.display = ""; ltr.textContent = letter; }
    }
  }
}

function renderHome() {
  const fg = $("favs-home-grid");
  if (fg) fg.innerHTML = favs.length ? favs.slice(0,8).map(f => renderAlbumCard({id:f.track_id,title:f.title,artist:f.artist,artworkUrl:f.artwork_url,streamUrl:f.stream_url,durationMs:f.duration_ms})).join("") : `<p style="color:var(--text3);font-size:13px">Aucun favori pour l'instant.</p>`;
  const rg = $("recent-grid");
  if (rg) rg.innerHTML = favs.slice(0,6).map(f => renderAlbumCard({id:f.track_id,title:f.title,artist:f.artist,artworkUrl:f.artwork_url,streamUrl:f.stream_url,durationMs:f.duration_ms})).join("") || `<p style="color:var(--text3);font-size:13px">Rien encore.</p>`;
}

function renderAlbumCard(track) {
  const art = track.artworkUrl||track.artwork_url||"";
  const isFav = favs.some(f => f.track_id==track.id);
  const artHtml = art ? `<img class="album-art" src="${art}" loading="lazy">` : `<div class="album-art-placeholder"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 18V5l12-2v13"/></svg></div>`;
  const tj = JSON.stringify(JSON.stringify(track));
  return `<div class="album-card" onclick='playAlbumTrack(${tj})'>
    <div class="album-art-wrap">${artHtml}
      <div class="album-play-overlay"><button class="album-play-btn" onclick='event.stopPropagation();playAlbumTrack(${tj})'>&#9654;</button></div>
      <button class="album-fav-btn ${isFav?"fav-on":""}" onclick='event.stopPropagation();toggleFav(${tj})'><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg></button>
    </div>
    <div class="album-info"><div class="album-name">${track.title||"Titre inconnu"}</div><div class="album-sub">${track.artist||""}</div></div>
  </div>`;
}

function playAlbumTrack(json) {
  const track = JSON.parse(json); currentQueue = [track]; currentIdx = 0; playTrack(track);
}

async function toggleFav(json) {
  const track = JSON.parse(json); if (!token) return;
  const isFav = favs.some(f => f.track_id==track.id);
  if (isFav) await window.sc.removeFav({ token, trackId: track.id });
  else await window.sc.addFav({ token, track: { id: track.id, title: track.title, artist: track.artist, artworkUrl: track.artworkUrl||track.artwork_url, streamUrl: track.streamUrl||track.stream_url, durationMs: track.durationMs||track.duration_ms } });
  favs = await window.sc.getFavs({ token });
  renderFavs(); renderHome();
  if (currentTrack?.id==track.id) updatePlayerBar(currentTrack);
  // Met à jour tous les boutons ♥ visibles sans re-render complet
  _refreshFavButtons(track.id, favs.some(f => f.track_id==track.id));
}

function _refreshFavButtons(trackId, isFav) {
  document.querySelectorAll('.t-btn, .album-fav-btn').forEach(btn => {
    try {
      const onclick = btn.getAttribute('onclick') || '';
      if (!onclick.includes('toggleFav')) return;
      const match = onclick.match(/toggleFav\((.+)\)/);
      if (!match) return;
      const t = JSON.parse(JSON.parse(match[1]));
      if (String(t.id) !== String(trackId)) return;
      btn.classList.toggle('fav-on', isFav);
      const svg = btn.querySelector('svg');
      if (svg) svg.style.fill = isFav ? 'currentColor' : 'none';
    } catch {}
  });
}

function renderFavs() {
  const grid = $("favs-grid"); if (!grid) return;
  if (!favs.length) { grid.innerHTML = `<p style="color:var(--text3);font-size:13px">Aucun favori.</p>`; return; }
  _favQueue = favs.map(f => ({id:f.track_id,title:f.title,artist:f.artist,artworkUrl:f.artwork_url,streamUrl:f.stream_url,durationMs:f.duration_ms}));
  grid.className = "track-list-container";
  grid.innerHTML = _favQueue.map((t,i) => renderTrackRow(t, i, _favQueue)).join("");
}

function renderPlaylists() {
  const grid = $("playlists-grid"); if (!grid) return;
  if (!playlists.length) { grid.innerHTML = `<p style="color:var(--text3);font-size:13px">Aucune playlist.</p>`; return; }
  grid.innerHTML = playlists.map(pl => {
    const art = pl.artwork_url ? `<img class="album-art" src="${pl.artwork_url}">` : `<div class="album-art-placeholder"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/></svg></div>`;
    return `<div class="album-card" onclick="openPlaylistDetail('${pl.id}')">
      <div class="album-art-wrap">${art}<div class="album-play-overlay"><button class="album-play-btn" onclick='event.stopPropagation();playPlaylist("${pl.id}")'>&#9654;</button></div></div>
      <div class="album-info"><div class="album-name">${pl.name}</div><div class="album-sub">${(pl.tracks||[]).length} titre${(pl.tracks||[]).length!==1?"s":""}</div></div>
    </div>`;
  }).join("");
  const ppg = $("profile-playlists-grid"); if (ppg) ppg.innerHTML = grid.innerHTML;
  renderSidebar();
}

let currentPlaylistId = null;
function openPlaylistDetail(id) {
  const pl = playlists.find(p => p.id===id); if (!pl) return;
  currentPlaylistId = id;
  $("playlists-view").style.display = "none";
  $("playlist-detail").style.display = "";
  const art = pl.artwork_url ? `<img src="${pl.artwork_url}" style="width:100%;height:100%;object-fit:cover">` : `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;color:var(--text3)"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/></svg></div>`;
  $("pl-hero-art").innerHTML = art;
  $("pl-hero-name").textContent = pl.name;
  $("pl-hero-meta").textContent = `${(pl.tracks||[]).length} titre${(pl.tracks||[]).length!==1?"s":""}`;
  renderPlTable(pl);
  document.querySelectorAll(".tab").forEach(t => t.classList.remove("active"));
  document.querySelectorAll(".si").forEach(s => s.classList.toggle("active", s.dataset.tab==="playlists"));
  $("tab-playlists")?.classList.add("active");
}

function closePlDetail() {
  $("playlists-view").style.display = ""; $("playlist-detail").style.display = "none"; currentPlaylistId = null;
}

function renderPlTable(pl) {
  const tbody = $("pl-tbody"); if (!tbody) return;
  const tracks = pl.tracks||[];
  tbody.innerHTML = tracks.map((t,i) => {
    const trackId = t.track_id||t.id;
    const isPlaying = currentTrack && (currentTrack.id==trackId);
    // FIX: vérifier que artwork_url n'est pas vide (chaîne vide = pas d'image pour Spotify importé)
    const hasArt = t.artwork_url && t.artwork_url.trim().length > 0;
    const art = hasArt ? `<img class="pl-td-art" src="${t.artwork_url}">` : `<div class="pl-td-art-ph"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.5"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg></div>`;
    const trackObj = {id:trackId,title:t.title,artist:t.artist,artworkUrl:t.artwork_url,streamUrl:t.stream_url,durationMs:t.duration_ms};
    const artistHtml = t.artist ? `<span class="artist-link" onclick='event.stopPropagation();searchArtistByName("${(t.artist||"").replace(/"/g,"&quot;")}")'>${t.artist}</span>` : "";
    // FIX: durée — afficher "—" si 0ms (piste Spotify non encore résolue)
    const durStr = (t.duration_ms && t.duration_ms > 0) ? fmtDur(t.duration_ms) : "—";
    return `<tr class="${isPlaying?"pl-playing":""}" onclick="playFromPlaylist('${pl.id}',${i})">
      <td class="pl-td-num ${isPlaying?"playing-icon":""}">${isPlaying?"▶":i+1}</td>
      <td><div class="pl-td-title-wrap">${art}<div><div class="pl-td-name ${isPlaying?"playing":""}">${t.title||"?"}</div><div class="pl-td-sub">${artistHtml}</div></div></div></td>
      <td class="pl-td-artist">${artistHtml}</td>
      <td class="pl-td-date">${fmtDate(t.added_at||0)}</td>
      <td class="pl-td-dur">${durStr}</td>
      <td><button class="pl-row-more" onclick='event.stopPropagation();showCtxMenu(event,${JSON.stringify(JSON.stringify(trackObj))},true)'>⋯</button></td>
    </tr>`;
  }).join("");
}

function playFromPlaylist(plId, idx) {
  const pl = playlists.find(p => p.id===plId); if (!pl) return;
  const tracks = (pl.tracks||[]).map(t => ({id:t.track_id||t.id,title:t.title,artist:t.artist,artworkUrl:t.artwork_url,streamUrl:t.stream_url,durationMs:t.duration_ms}));
  currentQueue = tracks; currentIdx = idx; playTrack(tracks[idx]);
}

function playCurrentPlaylist() { playFromPlaylist(currentPlaylistId, 0); }

async function deleteCurrentPlaylist() {
  const ok4pl = await scConfirm("Supprimer cette playlist définitivement ?", "Supprimer la playlist", "Supprimer", "Annuler", true);
  if (!currentPlaylistId||!ok4pl) return;
  await window.sc.deletePlaylist({ token, playlistId: currentPlaylistId });
  playlists = await window.sc.getPlaylists({ token });
  closePlDetail(); renderPlaylists();
}

function playPlaylist(id) { playFromPlaylist(id, 0); }

function showCreatePlaylist() {
  $("new-pl-name").value=""; $("new-pl-img").value="";
  const prev = $("pl-create-img-preview");
  if (prev) { prev.style.backgroundImage=""; prev.innerHTML=`<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.3)" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/></svg><span>Image</span>`; }
  showModal("modal-create-pl");
}

async function createPlaylist() {
  const name = $("new-pl-name")?.value.trim(); if (!name) return;
  const res = await window.sc.createPlaylist({ token, name }); if (!res.ok) return;
  const img = $("new-pl-img")?.value;
  if (img) await window.sc.updatePlaylist({ token, playlistId: res.id, artwork_url: img });
  playlists = await window.sc.getPlaylists({ token }); closeModal(); renderPlaylists();
}

async function showEditPlaylist() {
  if (!currentPlaylistId) return;
  const pl = playlists.find(p => p.id===currentPlaylistId); if (!pl) return;
  $("edit-pl-id").value=pl.id; $("edit-pl-name").value=pl.name; $("edit-pl-img").value=pl.artwork_url||"";
  const prev = $("pl-edit-img-preview");
  if (prev) {
    if (pl.artwork_url) { prev.style.backgroundImage=`url(${pl.artwork_url})`; prev.style.backgroundSize="cover"; prev.innerHTML=""; }
    else { prev.style.backgroundImage=""; prev.innerHTML=`<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.3)" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/></svg><span>Image</span>`; }
  }
  showModal("modal-edit-pl");
}

async function saveEditPlaylist() {
  const id=$("edit-pl-id")?.value, name=$("edit-pl-name")?.value.trim(), img=$("edit-pl-img")?.value;
  if (!id||!name) return;
  await window.sc.updatePlaylist({ token, playlistId:id, name, artwork_url:img||null });
  playlists = await window.sc.getPlaylists({ token }); closeModal(); renderPlaylists();
  if (currentPlaylistId===id) openPlaylistDetail(id);
}

async function pickPlImage(mode) {
  const res = await window.sc.pickFile({ filters:[{name:"Images",extensions:["jpg","jpeg","png","gif","webp"]}], title:"Choisir une image" }); if (!res.ok) return;
  const b64 = await window.sc.readFileAsB64({ path: res.path }); if (!b64.ok) return;
  const url = b64.dataUrl;
  if (mode==="create") {
    $("new-pl-img").value=url;
    const prev = $("pl-create-img-preview");
    if (prev) { prev.style.backgroundImage=`url(${url})`; prev.style.backgroundSize="cover"; prev.style.backgroundPosition="center"; prev.innerHTML=""; }
  } else {
    $("edit-pl-img").value=url;
    const prev = $("pl-edit-img-preview");
    if (prev) { prev.style.backgroundImage=`url(${url})`; prev.style.backgroundSize="cover"; prev.style.backgroundPosition="center"; prev.innerHTML=""; }
  }
}

async function shareCurrentPlaylist() {
  if (!currentPlaylistId) return;
  const res = await window.sc.sharePlaylist({ token, playlistId: currentPlaylistId });
  if (!res.ok) { showToast("Erreur lors du partage", "❌"); return; }
  const link = `soundcord://share/${res.shareToken}`;
  try { await navigator.clipboard.writeText(link); showToast("Lien copié dans le presse-papier !", "🔗"); }
  catch { await scAlert(link, "🔗 Lien de partage"); }
}

async function searchArtistByName(name) {
  if (!name) return;
  // Si c'est notre propre pseudo/display_name, ouvre notre profil
  const myUsername = currentUser?.username || "";
  const myDisplay = currentUser?.display_name || "";
  if (myUsername && name.toLowerCase() === myUsername.toLowerCase()) { goTab('profile'); return; }
  if (myDisplay && name.toLowerCase() === myDisplay.toLowerCase()) { goTab('profile'); return; }
  if (!clientId) return;
  $("browse-search-input").value = name;
  goTab("browse");
  try {
    const raw = await window.sc.searchArtists({ query: name, clientId });
    const data = JSON.parse(raw);
    const artist = (data.collection||[])[0];
    if (artist) { openArtistPage(artist); return; }
  } catch {}
  doBrowseSearch();
}

async function doSearch() {
  const q = $("top-search")?.value.trim(); if (!q) return;
  $("browse-search-input").value = q; goTab("browse"); await doBrowseSearch();
}

async function doBrowseSearch() {
  const q = $("browse-search-input")?.value.trim(); if (!q) return;
  const status=$("browse-status"), resultsDiv=$("browse-results"), artistsDiv=$("browse-artists"), tracksTitle=$("browse-tracks-title");
  if (status) status.textContent = "Recherche...";
  if (resultsDiv) resultsDiv.innerHTML = "";
  if (artistsDiv) artistsDiv.innerHTML = "";
  if (tracksTitle) tracksTitle.style.display = "none";

  if (q.startsWith("soundcord://share/")) {
    const shareToken = q.replace("soundcord://share/","");
    const res = await window.sc.getSharedPlaylist({ shareToken });
    if (res.ok && artistsDiv) {
      if (status) status.textContent = "";
      artistsDiv.innerHTML = `<div style="background:var(--bg3);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px">
        <div style="font-size:13px;color:var(--text3);margin-bottom:8px">Playlist partagée par <strong>${res.playlist.ownerName}</strong></div>
        <div style="font-size:17px;font-weight:700;margin-bottom:4px">${res.playlist.name}</div>
        <div style="font-size:12px;color:var(--text2);margin-bottom:12px">${(res.playlist.tracks||[]).length} titres</div>
        <button class="btn-sm btn-acc" onclick="importSharedPlaylist('${shareToken}')">Importer dans ma bibliothèque</button>
      </div>`;
      return;
    }
  }

  // ── Sons SoundCord (mes sons postés) EN PREMIER ──────────────────────────────────────
  const scordResults = postedTracks.filter(t => t.title && t.title.toLowerCase().includes(q.toLowerCase()));
  if (scordResults.length && artistsDiv) {
    const scordQueue = scordResults.map(t => ({ id:t.id, title:t.title, artist:currentUser?.display_name||currentUser?.username||"Moi", artworkUrl:t.artwork_url, streamUrl:t.stream_url, durationMs:t.duration_ms, isPosted:true }));
    artistsDiv.innerHTML = `<p class="browse-section-title">Sons SoundCord</p>` +
      scordResults.map((t,i) => renderTrackRow(scordQueue[i], i, scordQueue)).join("");
  }

  let scTracks = [], scArtists = [];
  if (clientId) {
    try {
      const [tracksRaw, artistsRaw] = await Promise.all([
        window.sc.search({ query:q, clientId }),
        window.sc.searchArtists({ query:q, clientId }),
      ]);
      const tData = JSON.parse(tracksRaw);
      scTracks = (tData.collection||[]).map(t => ({ id:t.id, title:t.title, artist:t.user?.username||"", artworkUrl:(t.artwork_url||"").replace("-large","-t300x300"), streamUrl:((t.media?.transcodings?.find(x=>x.format?.protocol==="progressive")||t.media?.transcodings?.[0])?.url||""), durationMs:t.duration||0 }));
      const aData = JSON.parse(artistsRaw);
      scArtists = (aData.collection||[]).slice(0,6);
    } catch(e) { console.warn("Search error:", e.message); }
  }

  let scordUsers = [];
  try { scordUsers = await window.sc.searchUsers({ query:q }); } catch {}

  if (status) status.textContent = `${scTracks.length + scordResults.length} résultat(s)`;

  if (scArtists.length && artistsDiv) {
    artistsDiv.innerHTML += `<p class="browse-section-title">Artistes SoundCloud</p><div class="artist-search-grid">${scArtists.map(a => {
      const av = (a.avatar_url||"").replace("-large","-t300x300");
      return `<div class="artist-search-card" onclick='openArtistPage(${JSON.stringify(JSON.stringify(a))})'><div class="artist-search-avatar">${av?`<img src="${av}" style="width:100%;height:100%;object-fit:cover">`:`<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`}</div><div class="artist-search-name">${a.username||""}</div><div class="artist-search-meta">${(a.followers_count||0).toLocaleString()} abonnés</div></div>`;
    }).join("")}</div>`;
  }

  if (scordUsers.length && artistsDiv) {
    artistsDiv.innerHTML += `<p class="browse-section-title" style="margin-top:16px">Membres SoundCord</p><div class="artist-search-grid">${scordUsers.map(u => {
      const av = (u.avatar_url||'').startsWith('http') ? u.avatar_url : '';
      return `<div class="artist-search-card" onclick='openSCordUserProfile("${u.id}")'><div class="artist-search-avatar">${av?`<img src="${av}" style="width:100%;height:100%;object-fit:cover">`:`<div style="font-size:24px;font-weight:700;color:var(--text2)">${(u.username||"?")[0].toUpperCase()}</div>`}</div><div class="artist-search-name">${u.display_name||u.username||""}</div><div class="artist-search-meta" style="color:var(--acc)">SoundCord</div></div>`;
    }).join("")}</div>`;
  }

  if (scTracks.length) {
    if (tracksTitle) tracksTitle.style.display = "";
    if (resultsDiv) {
      _searchQueue = scTracks;
      resultsDiv.innerHTML = `<p class="browse-section-title">Sons SoundCloud</p>` + scTracks.map((t,i) => renderSearchTrackRow(t, i)).join("");
    }
  }

  if (!scTracks.length && !scordResults.length && !scArtists.length) {
    if (status) status.textContent = "Aucun résultat.";
  }
}

function renderTrackRow(track, idx, queue) {
  const art = track.artworkUrl||track.artwork_url||"";
  const artHtml = art ? `<img class="track-art" src="${art}" loading="lazy">` : `<div class="track-art-ph"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 18V5l12-2v13"/></svg></div>`;
  const isFav = favs.some(f => f.track_id==track.id);
  const isPlaying = currentTrack?.id==track.id;
  const qkey = _registerQueue(queue);
  const tj = JSON.stringify(JSON.stringify(track));
  const artistHtml = track.artist ? `<span class="artist-link" onclick='event.stopPropagation();searchArtistByName("${(track.artist||"").replace(/"/g,"&quot;")}")'>${track.artist}</span>` : "";
  return `<div class="track-row ${isPlaying?"playing":""}" onclick='playFromQueueKey("${qkey}",${idx})'>
    <div class="track-num">${isPlaying?"▶":idx+1}</div>
    ${artHtml}
    <div class="track-info"><div class="track-name">${track.title||"?"}</div><div class="track-artist">${artistHtml}</div></div>
    <div class="track-dur">${fmtDur(track.durationMs||track.duration_ms||0)}</div>
    <div class="track-actions-col">
      <button class="t-btn ${isFav?"fav-on":""}" onclick='event.stopPropagation();toggleFav(${tj})' title="Favori"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg></button>
      <button class="t-btn" onclick='event.stopPropagation();showAddToPlaylist(${tj})' title="+Playlist"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
    </div>
  </div>`;
}

function playFromQueue(idx, queueJson) {
  try { const queue = JSON.parse(queueJson); currentQueue = queue; currentIdx = idx; playTrack(queue[idx]); } catch(e) { console.error("playFromQueue error", e); }
}

// ── Queues globales ────────────────────────────────────────────────────────────
let _artistQueue = [];
let _searchQueue = [];
let _favQueue = [];
const _queueRegistry = {};
let _queueCounter = 0;
function _registerQueue(arr) {
  const key = "q" + (++_queueCounter);
  _queueRegistry[key] = arr;
  return key;
}
function playFromQueueKey(key, idx) {
  const q = _queueRegistry[key];
  if (!q || !q[idx]) return;
  currentQueue = q; currentIdx = idx; playTrack(q[idx]);
}

function playArtistIdx(idx) {
  if (!_artistQueue.length) return;
  currentQueue = _artistQueue; currentIdx = idx;
  playTrack(_artistQueue[idx]);
}

function renderArtistTrackRow(track, idx) {
  const art = track.artworkUrl||track.artwork_url||"";
  const artHtml = art ? `<img class="track-art" src="${art}" loading="lazy">` : `<div class="track-art-ph"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 18V5l12-2v13"/></svg></div>`;
  const isFav = favs.some(f => f.track_id==track.id);
  const isPlaying = currentTrack?.id==track.id;
  const tj = JSON.stringify(JSON.stringify(track));
  const views = track.view_count || 0;
  const viewsStr = views >= 1000 ? `${(views/1000).toFixed(1).replace(/\.0$/,"")}K vues` : `${views} vue${views!==1?"s":""}`;
  return `<div class="track-row ${isPlaying?"playing":""}" onclick="playArtistIdx(${idx})">
    <div class="track-num">${isPlaying?"▶":idx+1}</div>
    ${artHtml}
    <div class="track-info"><div class="track-name">${track.title||"?"}</div><div class="track-artist" style="color:var(--text3)">${viewsStr}</div></div>
    <div class="track-dur">${fmtDur(track.durationMs||track.duration_ms||0)}</div>
    <div class="track-actions-col">
      <button class="t-btn ${isFav?"fav-on":""}" onclick='event.stopPropagation();toggleFav(${tj})' title="Favori"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg></button>
      <button class="t-btn" onclick='event.stopPropagation();showAddToPlaylist(${tj})' title="+Playlist"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
    </div>
  </div>`;
}

function renderSearchTrackRow(track, idx) {
  const art = track.artworkUrl||track.artwork_url||"";
  const artHtml = art ? `<img class="track-art" src="${art}" loading="lazy">` : `<div class="track-art-ph"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 18V5l12-2v13"/></svg></div>`;
  const isFav = favs.some(f => f.track_id==track.id);
  const isPlaying = currentTrack?.id==track.id;
  const tj = JSON.stringify(JSON.stringify(track));
  const artistHtml = track.artist ? `<span class="artist-link" onclick='event.stopPropagation();searchArtistByName("${(track.artist||"").replace(/"/g,"&quot;")}")'>${track.artist}</span>` : "";
  return `<div class="track-row ${isPlaying?"playing":""}" onclick="playSearchTrack(${idx})">
    <div class="track-num">${isPlaying?"▶":idx+1}</div>
    ${artHtml}
    <div class="track-info"><div class="track-name">${track.title||"?"}</div><div class="track-artist">${artistHtml}</div></div>
    <div class="track-dur">${fmtDur(track.durationMs||track.duration_ms||0)}</div>
    <div class="track-actions-col">
      <button class="t-btn ${isFav?"fav-on":""}" onclick='event.stopPropagation();toggleFav(${tj})' title="Favori"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg></button>
      <button class="t-btn" onclick='event.stopPropagation();showAddToPlaylist(${tj})' title="+Playlist"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
    </div>
  </div>`;
}

function playSearchTrack(idx) {
  if (!_searchQueue.length) return;
  currentQueue = _searchQueue; currentIdx = idx;
  playTrack(_searchQueue[idx]);
}

// ── Artist Page ────────────────────────────────────────────────────────────────
async function openArtistPage(artistData) {
  const artist = typeof artistData==="string" ? JSON.parse(artistData) : artistData;
  if (!artist||!clientId) return;
  goTab("artist");
  const tab = $("tab-artist"); if (!tab) return;
  tab.innerHTML = `<div style="color:var(--text3);padding:40px;text-align:center">Chargement...</div>`;
  try {
    const [infoRaw, tracksRaw] = await Promise.all([
      window.sc.getArtistInfo({ artistId: artist.id, clientId }),
      window.sc.getArtistTracks({ artistId: artist.id, clientId }),
    ]);
    const info = JSON.parse(infoRaw);
    const tracks = JSON.parse(tracksRaw);
    const tList = (tracks.collection||[]).map(t => ({ id:t.id, title:t.title, artist:info.username||artist.username||"", artworkUrl:(t.artwork_url||"").replace("-large","-t300x300"), streamUrl:((t.media?.transcodings?.find(x=>x.format?.protocol==="progressive")||t.media?.transcodings?.[0])?.url||""), durationMs:t.duration||0 }));
    const bg = (info.visuals?.visuals?.[0]?.visual_url||info.avatar_url||"").replace("-large","-t300x300");
    _artistQueue = tList;
    tab.innerHTML = `
      <div class="artist-hero" style="min-height:220px">
        <div class="artist-hero-bg" style="${bg?`background:linear-gradient(rgba(0,0,0,0.5),rgba(13,13,13,0.98)),url(${bg}) center/cover`:"background:var(--bg3)"}"></div>
        <div class="artist-hero-content">
          <div class="artist-avatar">${info.avatar_url?`<img src="${info.avatar_url.replace("-large","-t300x300")}" style="width:100%;height:100%;object-fit:cover">`:`<svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`}</div>
          <div><div class="artist-hero-label">Artiste</div><h1 class="artist-hero-name">${info.full_name||info.username||"Artiste"}</h1><div class="artist-hero-meta">${(info.followers_count||0).toLocaleString()} abonnés</div></div>
        </div>
      </div>
      <div style="padding:24px">
        <div style="display:flex;gap:10px;margin-bottom:20px">
          <button class="pl-btn-play" onclick="playArtistIdx(0)">▶ Tout lire</button>
          <button class="pl-btn-back" onclick="goTab('browse')">← Retour</button>
        </div>
        <div class="track-list-container">${tList.map((t,i) => renderArtistTrackRow(t,i)).join("")}</div>
      </div>`;
    document.querySelectorAll(".si").forEach(s => s.classList.remove("active"));
  } catch(e) { tab.innerHTML = `<div style="color:var(--text3);padding:40px;text-align:center">Erreur: ${e.message}</div>`; }
}

async function openSCordUserProfile(userId) {
  try {
    if (!window.sc.getUserProfile) { showToast("Fonction non disponible", "❌"); return; }
    goTab("artist");
    const tab = $("tab-artist"); if (!tab) return;
    tab.innerHTML = `<div style="color:var(--text3);padding:60px;text-align:center;font-size:13px">Chargement du profil...</div>`;
    document.querySelectorAll(".si").forEach(s => s.classList.remove("active"));

    const res = await window.sc.getUserProfile({ userId: String(userId) });
    if (!res || !res.ok) {
      console.warn('[openSCordUserProfile] Failed:', res?.error, 'userId:', userId);
      tab.innerHTML = `<div style="color:var(--text3);padding:60px;text-align:center">Profil introuvable<br><span style="font-size:11px;opacity:0.5">${res?.error||''}</span></div>`;
      return;
    }

    const u = res.user;
    const tracks    = res.postedTracks || [];
    const pls       = res.playlists    || [];
    const socials   = res.socialLinks  || [];
    const followers = res.followerCount || 0;

    _artistQueue = tracks.map(t => ({ id:t.id, title:t.title, artist:u.display_name||u.username||"", artworkUrl:t.artwork_url||"", streamUrl:t.stream_url||"", durationMs:t.duration_ms||0, isPosted:true, view_count:t.view_count||0 }));

    // Ignore file:// URLs — old local paths stored before Supabase Storage was added
    const isValidUrl = url => url && url.startsWith("http");
    const av     = isValidUrl(u.avatar_url)  ? u.avatar_url  : "";
    const banner = isValidUrl(u.banner_url)  ? u.banner_url  : "";
    const name   = u.display_name || u.username || "?";
    const color  = u.profile_color || "#1a0800";

    // Badges
    const HIDDEN_BADGES = ["🟠","🟡","🟢","🟣","🔴","🟤","⬛","⬜","🔶","🔷","membre","Membre","Member"];
    const badgeHtml = (u.badges||[]).filter(b=>!HIDDEN_BADGES.includes(b)).map(b => {
      try { const p = typeof b==="string"&&b.startsWith("{") ? JSON.parse(b) : null;
        if (p) return `<span style="display:inline-flex;align-items:center;gap:4px;background:${p.color}22;border:1px solid ${p.color}55;border-radius:20px;padding:2px 8px;font-size:11px;color:${p.color};font-weight:600">${p.icon} ${p.name}</span>`;
        return `<span style="font-size:18px">${b}</span>`;
      } catch { return `<span style="font-size:18px">${b}</span>`; }
    }).join("");

    // Liens sociaux
    const PLATS = {tiktok:{label:"TikTok",icon:"🎵",color:"#ff0050"},instagram:{label:"Instagram",icon:"📸",color:"#e1306c"},discord:{label:"Discord",icon:"💬",color:"#5865f2"},twitter:{label:"Twitter",icon:"🐦",color:"#1d9bf0"},youtube:{label:"YouTube",icon:"▶️",color:"#ff0000"},spotify:{label:"Spotify",icon:"🟢",color:"#1db954"},twitch:{label:"Twitch",icon:"🟣",color:"#9146ff"}};
    const socialHtml = socials.map(s => {
      const p = PLATS[s.platform]||{label:s.platform,icon:"🔗",color:"#888"};
      return `<button class="social-badge" style="--sc:${p.color};cursor:pointer" onclick="openSocialLink('${(s.url||"").replace(/'/g,"\\'")}')">${p.icon} ${p.label}</button>`;
    }).join("");

    // Sons
    const tracksHtml = _artistQueue.length
      ? `<div class="track-list-container">${_artistQueue.map((t,i) => renderArtistTrackRow(t,i)).join("")}</div>`
      : `<p style="color:var(--text3);font-size:13px;padding:8px 0">Aucun son posté.</p>`;

    // Playlists
    const plsHtml = pls.length ? pls.map(pl => {
      const art = pl.artwork_url
        ? `<img class="album-art" src="${pl.artwork_url}" style="width:100%;height:100%;object-fit:cover">`
        : `<div class="album-art-placeholder"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/></svg></div>`;
      const plJ = JSON.stringify(JSON.stringify({ id: pl.id, name: pl.name }));
      return `<div class="album-card">
        <div class="album-art-wrap" style="position:relative">${art}
          <div class="album-play-overlay">
            <button class="album-play-btn" title="Ajouter à mes playlists" onclick='clonePublicPlaylist(${plJ})' style="background:var(--acc);font-size:16px;line-height:1">+</button>
          </div>
        </div>
        <div class="album-info"><div class="album-name">${pl.name}</div><div class="album-sub">${pl.track_count||0} titre${(pl.track_count||0)!==1?"s":""}</div></div>
      </div>`;
    }).join("") : `<p style="color:var(--text3);font-size:13px">Aucune playlist publique.</p>`;

    // Verified + admin
    const verif = (u.is_verified||u.is_verified===undefined) ? `<span class="badge-verified" title="Compte vérifié">✓</span>` : "";
    const adminPill = u.is_admin ? `<span class="profile-role-pill" style="display:inline-block;margin-left:6px">Admin</span>` : "";

    tab.innerHTML = `
      <div style="position:relative">
        <!-- BANNIERE avec avatar + infos intégrés -->
        <div style="height:220px;position:relative;overflow:hidden">
          ${banner
            ? `<div style="position:absolute;inset:0;background:linear-gradient(rgba(0,0,0,0.3),rgba(13,13,13,0.92)),url(${banner}) center/cover"></div>`
            : `<div style="position:absolute;inset:0;background:linear-gradient(135deg,${color},#0d0d0d)"></div>`
          }
          <!-- Bouton retour -->
          <button class="pl-btn-back" onclick="goTab('browse')" style="position:absolute;top:12px;left:12px">← Retour</button>
          <!-- Avatar + infos dans la bannière -->
          <div style="position:absolute;bottom:20px;left:24px;display:flex;align-items:flex-end;gap:16px">
            <div style="width:80px;height:80px;border-radius:50%;border:3px solid rgba(255,255,255,0.15);overflow:hidden;background:var(--bg3);display:flex;align-items:center;justify-content:center;flex-shrink:0">
              ${av ? `<img src="${av}" style="width:100%;height:100%;object-fit:cover">` : `<span style="font-size:32px;font-weight:800;color:var(--text2)">${name[0].toUpperCase()}</span>`}
            </div>
            <div style="padding-bottom:4px">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <h1 style="font-size:22px;font-weight:800;color:#fff;margin:0;text-shadow:0 1px 4px rgba(0,0,0,0.5)">${name}</h1>
                ${verif}${adminPill}
              </div>
              <div style="color:rgba(255,255,255,0.55);font-size:12px;margin-top:2px">@${u.username||""}</div>
              ${followers > 0 ? `<div style="color:rgba(255,255,255,0.7);font-size:12px;margin-top:4px">${followers.toLocaleString("fr-FR")} abonné${followers>1?"s":""}</div>` : ""}
              ${badgeHtml ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:6px">${badgeHtml}</div>` : ""}
            </div>
          </div>
          <!-- Bouton tout lire -->
          ${_artistQueue.length ? `<button class="pl-btn-play" onclick="playArtistIdx(0)" style="position:absolute;bottom:20px;right:24px;flex-shrink:0">▶ Tout lire</button>` : ""}
        </div>

        <!-- BIO + LIENS SOCIAUX sous la bannière -->
        ${(u.bio || socialHtml) ? `<div style="padding:14px 24px 0">
          ${u.bio ? `<p style="color:var(--text2);font-size:13px;margin:0 0 8px;max-width:600px;line-height:1.5">${u.bio}</p>` : ""}
          ${socialHtml ? `<div style="display:flex;flex-wrap:wrap;gap:8px">${socialHtml}</div>` : ""}
        </div>` : ""}

        <!-- TABS -->
        <div style="display:flex;gap:0;margin:${(u.bio || socialHtml) ? "16px" : "14px"} 24px 0;border-bottom:1px solid var(--border)">
          <button onclick="switchPublicProfileTab('sons',this)" id="ppt-sons" class="ppt-btn ppt-active" style="padding:10px 18px;background:none;border:none;border-bottom:2px solid var(--acc);color:var(--text);font-size:13px;font-weight:600;cursor:pointer">Sons (${tracks.length})</button>
          <button onclick="switchPublicProfileTab('playlists',this)" id="ppt-pls" class="ppt-btn" style="padding:10px 18px;background:none;border:none;border-bottom:2px solid transparent;color:var(--text3);font-size:13px;font-weight:600;cursor:pointer">Playlists (${pls.length})</button>
        </div>

        <!-- CONTENU TABS -->
        <div id="ppt-content-sons" style="padding:20px 24px">${tracksHtml}</div>
        <div id="ppt-content-playlists" style="padding:20px 28px;display:none"><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:16px">${plsHtml}</div></div>
      </div>`;

  } catch(e) { showToast("Erreur: "+e.message, "❌"); }
}

async function clonePublicPlaylist(plRaw) {
  const pl = typeof plRaw === "string" ? JSON.parse(plRaw) : plRaw;
  if (!pl?.id) return;
  showToast("Ajout en cours...", "⏳");
  const res = await window.sc.clonePlaylistById({ token, playlistId: pl.id });
  if (res.ok) {
    playlists = await window.sc.getPlaylists({ token });
    renderPlaylists();
    showToast(`"${pl.name}" ajoutée à tes playlists !`, "✅");
  } else {
    showToast(res.error || "Erreur lors de l'ajout", "❌");
  }
}

function switchPublicProfileTab(tab, btn) {
  document.querySelectorAll(".ppt-btn").forEach(b => {
    b.style.borderBottomColor = "transparent";
    b.style.color = "var(--text3)";
    b.classList.remove("ppt-active");
  });
  btn.style.borderBottomColor = "var(--acc)";
  btn.style.color = "var(--text)";
  btn.classList.add("ppt-active");
  document.getElementById("ppt-content-sons").style.display    = tab==="sons"      ? "" : "none";
  document.getElementById("ppt-content-playlists").style.display = tab==="playlists" ? "" : "none";
}

// ── Add to Playlist ────────────────────────────────────────────────────────────
let pendingTrackForPlaylist = null;
function showAddToPlaylist(json) {
  pendingTrackForPlaylist = json ? JSON.parse(json) : currentTrack;
  if (!pendingTrackForPlaylist) return;
  const list = $("modal-pl-list");
  if (list) list.innerHTML = playlists.map(pl => `<div style="padding:9px 12px;cursor:pointer;border-radius:8px;display:flex;align-items:center;gap:10px" onmouseover="this.style.background='var(--bg4)'" onmouseout="this.style.background=''" onclick="addToPlaylistById('${pl.id}')"><span>🎵</span><span style="font-size:13px">${pl.name}</span></div>`).join("") || `<p style="color:var(--text3);font-size:13px">Aucune playlist.</p>`;
  showModal("modal-add-pl");
}

async function addToPlaylistById(plId) {
  if (!pendingTrackForPlaylist||!token) return;
  const t = pendingTrackForPlaylist;
  await window.sc.addToPlaylist({ token, playlistId:plId, track:{ id:t.id||t.track_id, title:t.title, artist:t.artist, artworkUrl:t.artworkUrl||t.artwork_url, streamUrl:t.streamUrl||t.stream_url, durationMs:t.durationMs||t.duration_ms } });
  playlists = await window.sc.getPlaylists({ token }); renderPlaylists(); closeModal();
  showToast("Ajouté à la playlist !", "✅");
}

// ── Context Menu ───────────────────────────────────────────────────────────────
function showCtxMenu(e, json, inPlaylist=false) {
  e.stopPropagation(); e.preventDefault();
  const track = JSON.parse(json);
  const menu = $("track-ctx-menu"); if (!menu) return;
  menu.style.display = "block";
  const mw=180, mh=160;
  let x=e.clientX, y=e.clientY;
  if (x+mw > window.innerWidth)  x = window.innerWidth  - mw - 8;
  if (y+mh > window.innerHeight) y = window.innerHeight - mh - 8;
  if (x<8) x=8; if (y<8) y=8;
  menu.style.left = x+"px"; menu.style.top = y+"px";
  $("ctx-play").onclick   = () => { playAlbumTrack(json); closeCtxMenu(); };
  $("ctx-fav").onclick    = () => { toggleFav(json); closeCtxMenu(); };
  $("ctx-add-pl").onclick = () => { showAddToPlaylist(json); closeCtxMenu(); };
  $("ctx-remove").style.display = inPlaylist?"":"none";
  if (inPlaylist) $("ctx-remove").onclick = () => closeCtxMenu();
}
function closeCtxMenu() { const m=$("track-ctx-menu"); if(m) m.style.display="none"; }
document.addEventListener("click", closeCtxMenu);

function showModal(id) { $("overlay").style.display=""; $(id).style.display=""; }
function closeModal() { $("overlay").style.display="none"; document.querySelectorAll(".modal").forEach(m => m.style.display="none"); }

// ── Profile ────────────────────────────────────────────────────────────────────
async function renderProfile() {
  if (!currentUser) return;
  let followerCount = 0;
  try { const fcRes = await window.sc.getFollowerCount({ token }); followerCount = fcRes.count||0; } catch {}
  const user = currentUser;
  const name = user.display_name||user.username||"?";

  const bgColor = user.profile_color||"#111111";
  const tabProfile = $("tab-profile");
  if (tabProfile) tabProfile.style.setProperty("--profile-bg", bgColor);
  const banner=$("profile-banner"), bannerInner=$("profile-banner-inner");
  if (banner) {
    if (user.banner_url) { banner.style.background=""; if(bannerInner){bannerInner.style.backgroundImage=`url(${user.banner_url})`;bannerInner.style.backgroundSize="cover";bannerInner.style.backgroundPosition="center";} }
    else { banner.style.background=`linear-gradient(135deg,${bgColor},#1a0800)`; if(bannerInner) bannerInner.style.backgroundImage=""; }
  }

  const bigAv=$("profile-big-avatar"), avLetter=$("profile-av-letter");
  if (bigAv) {
    if (user.avatar_url) { bigAv.style.backgroundImage=`url(${user.avatar_url})`;bigAv.style.backgroundSize="cover";bigAv.style.backgroundPosition="center"; if(avLetter) avLetter.style.display="none"; }
    else { bigAv.style.backgroundImage=""; if(avLetter){avLetter.style.display="";avLetter.textContent=name[0].toUpperCase();} }
  }

  const uD=$("profile-username-display"); if(uD) uD.textContent=name;
  const uH=$("profile-handle"); if(uH) uH.textContent=`@${user.username||""}`;

  const fcEl=$("profile-followers-count");
  if (fcEl) { if(followerCount>0){fcEl.textContent=`${followerCount.toLocaleString()} abonné${followerCount>1?"s":""}`;fcEl.style.display="";}else{fcEl.style.display="none";} }

  const bioEl=$("profile-bio-display"); if(bioEl) bioEl.textContent=user.bio||"";

  const HIDDEN_BADGES = ["🟠","🟡","🟢","🟣","🔴","🟤","⬛","⬜","🔶","🔷","membre","Membre","Member"];
  const badgesEl=$("profile-badges-display");
  if(badgesEl) badgesEl.innerHTML=(user.badges||[]).filter(b=>!HIDDEN_BADGES.includes(b)).map(b=>`<span style="font-size:18px">${b}</span>`).join("");

  const vEl=$("profile-verified-badge");
  if(vEl) vEl.innerHTML = (user.is_verified||user.is_verified===1||user.is_verified===undefined) ? `<span class="badge-verified" title="Compte vérifié">✓</span>` : "";

  const rEl=$("profile-role-badge"); if(rEl) { rEl.textContent=user.is_admin?"Admin":""; rEl.style.display=user.is_admin?"":"none"; }

  renderSocialLinks();

  const ppg=$("profile-playlists-grid");
  if (ppg) ppg.innerHTML = playlists.map(pl => {
    const art = pl.artwork_url ? `<img class="album-art" src="${pl.artwork_url}">` : `<div class="album-art-placeholder"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/></svg></div>`;
    return `<div class="album-card" onclick="openPlaylistDetail('${pl.id}')">
      <div class="album-art-wrap">${art}<div class="album-play-overlay"><button class="album-play-btn" onclick='event.stopPropagation();playPlaylist("${pl.id}")'>&#9654;</button></div></div>
      <div class="album-info"><div class="album-name">${pl.name}</div><div class="album-sub">${(pl.tracks||[]).length} titre${(pl.tracks||[]).length!==1?"s":""}</div></div>
    </div>`;
  }).join("") || `<p style="color:var(--text3);font-size:13px">Aucune playlist.</p>`;

  renderPostedTrackList();
}

async function renderSocialLinks() {
  const container=$("profile-social-links"); if (!container) return;
  try {
    const links = await window.sc.getSocial({ token });
    const PLATFORMS = [
      {key:"tiktok",label:"TikTok",icon:"🎵",color:"#ff0050"},
      {key:"instagram",label:"Instagram",icon:"📸",color:"#e1306c"},
      {key:"discord",label:"Discord",icon:"💬",color:"#5865f2"},
      {key:"twitter",label:"Twitter",icon:"🐦",color:"#1d9bf0"},
      {key:"youtube",label:"YouTube",icon:"▶️",color:"#ff0000"},
      {key:"spotify",label:"Spotify",icon:"🟢",color:"#1db954"},
      {key:"twitch",label:"Twitch",icon:"🟣",color:"#9146ff"},
    ];
    container.innerHTML = links.map(link => {
      const plat = PLATFORMS.find(p=>p.key===link.platform)||{label:link.platform,icon:"🔗",color:"#888"};
      return `<button class="social-badge" style="--sc:${plat.color}" onclick="openSocialLink('${link.url.replace(/'/g,"\\'")}')"><span>${plat.icon}</span><span>${plat.label}</span></button>`;
    }).join("");
  } catch {}
}

function openSocialLink(url) {
  if (url&&(url.startsWith("http://")||url.startsWith("https://"))) window.sc.openExternal({ url });
}

function renderPostedTrackList() {
  const container=$("profile-posted-list"); if (!container) return;
  if (!postedTracks.length) { container.innerHTML=`<p style="color:var(--text3);font-size:13px">Aucun son posté.</p>`; return; }
  container.innerHTML = postedTracks.map((t,i) => {
    const isFav = favs.some(f => f.track_id==t.id);
    const artHtml = t.artwork_url ? `<img class="track-art" src="${t.artwork_url}" loading="lazy">` : `<div class="track-art-ph"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 18V5l12-2v13"/></svg></div>`;
    const views = trackViews[t.id] || 0;
    const trackObj = {id:t.id,title:t.title,artist:currentUser?.display_name||currentUser?.username||"Moi",artworkUrl:t.artwork_url,streamUrl:t.stream_url,durationMs:t.duration_ms,isPosted:true};
    const tj = JSON.stringify(JSON.stringify(trackObj));
    return `<div class="track-row" onclick='playAlbumTrack(${tj})'>
      <div class="track-num">${i+1}</div>
      ${artHtml}
      <div class="track-info"><div class="track-name">${t.title||"?"}</div><div class="track-artist" style="color:var(--text3);font-size:11px">${fmtViews(views)}</div></div>
      <div class="track-dur">${fmtDur(t.duration_ms||0)}</div>
      <div class="track-actions-col">
        <button class="t-btn ${isFav?"fav-on":""}" onclick='event.stopPropagation();toggleFav(${tj})' title="Favori"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg></button>
        <button class="t-btn" onclick='event.stopPropagation();showAddToPlaylist(${tj})' title="+Playlist"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
        <button class="t-btn" onclick="event.stopPropagation();deletePostedTrack('${t.id}')" style="color:#ff6b6b" title="Supprimer"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4h6v2"/></svg></button>
      </div>
    </div>`;
  }).join("");
}

async function deletePostedTrack(id) {
  const ok4t = await scConfirm("Supprimer ce son définitivement ?", "Supprimer le son", "Supprimer", "Annuler", true); if (!ok4t) return;
  await window.sc.deletePostedTrack({ token, trackId:id });
  postedTracks = await window.sc.getPostedTracks({ token }).catch(()=>[]);
  renderPostedTrackList();
}

function showEditProfile() {
  if (!currentUser) return;
  $("ep-display").value=currentUser.display_name||"";
  $("ep-bio").value=currentUser.bio||"";
  const avP=$("ep-avatar-preview"); if(avP) avP.style.backgroundImage=currentUser.avatar_url?`url(${currentUser.avatar_url})`:"";
  const bnP=$("ep-banner-preview"); if(bnP) bnP.style.backgroundImage=currentUser.banner_url?`url(${currentUser.banner_url})`:"";
  $("ep-err").textContent="";
  showModal("modal-edit-profile");
}

// Stockage temporaire des images de profil en attente
let _pendingAvatar=null, _pendingBanner=null;

async function saveEditProfile() {
  const display=$("ep-display")?.value.trim(), bio=$("ep-bio")?.value.trim();
  const res = await window.sc.updateProfile({
    token,
    display_name: display||null,
    bio: bio||null,
    // Envoyer les buffers base64 si de nouvelles images ont été choisies
    avatarBase64: _pendingAvatar?.base64||null,
    avatarMime:   _pendingAvatar?.mime||null,
    avatarExt:    _pendingAvatar?.ext||null,
    bannerBase64: _pendingBanner?.base64||null,
    bannerMime:   _pendingBanner?.mime||null,
    bannerExt:    _pendingBanner?.ext||null,
    // Garder les URLs existantes si pas de nouvelles images
    avatar_url: _pendingAvatar ? null : currentUser.avatar_url||null,
    banner_url: _pendingBanner ? null : currentUser.banner_url||null,
  });
  _pendingAvatar=null; _pendingBanner=null;
  if (!res.ok) { $("ep-err").textContent="Erreur"; return; }
  currentUser=res.user; closeModal(); renderProfile(); updateUserUI(currentUser);
}

async function editProfileBanner() { await pickBannerFile(); }
async function editProfileAvatar() { await pickAvatarFile(); }

async function pickAvatarFile() {
  const res=await window.sc.pickFile({filters:[{name:"Images",extensions:["jpg","jpeg","png","gif","webp"]}],title:"Choisir un avatar"}); if(!res.ok) return;
  const b64=await window.sc.readFileAsB64({path:res.path}); if(!b64.ok) return;
  // Aperçu local immédiat (data URL)
  const url=b64.dataUrl;
  const avP=$("ep-avatar-preview"); if(avP){avP.style.backgroundImage=`url(${url})`;avP.style.backgroundSize="cover";avP.style.backgroundPosition="center";}
  const bigAv=$("profile-big-avatar"); if(bigAv){bigAv.style.backgroundImage=`url(${url})`;bigAv.style.backgroundSize="cover";bigAv.style.backgroundPosition="center"; const ltr=$("profile-av-letter");if(ltr)ltr.style.display="none";}
  // Mettre à jour le bouton en haut à droite avec l'aperçu immédiat
  const btn=$("user-avatar-btn"); if(btn){btn.style.backgroundImage=`url(${url})`;btn.style.backgroundSize="cover";btn.style.backgroundPosition="center"; const ltr=$("avatar-letter");if(ltr)ltr.style.display="none";}
  // Si modal fermée, uploader directement
  if (!$("modal-edit-profile") || $("modal-edit-profile").style.display==="none") {
    const r2=await window.sc.updateProfile({token,display_name:currentUser.display_name,bio:currentUser.bio,avatarBase64:b64.bufferBase64,avatarMime:b64.mime,avatarExt:b64.ext,banner_url:currentUser.banner_url});
    if(r2.ok){
      currentUser=r2.user;
      // Appliquer la vraie URL Supabase sur tous les éléments
      const finalUrl = r2.user.avatar_url || url;
      if(bigAv){bigAv.style.backgroundImage=`url(${finalUrl})`;bigAv.style.backgroundSize="cover";bigAv.style.backgroundPosition="center";}
      if(btn){btn.style.backgroundImage=`url(${finalUrl})`;btn.style.backgroundSize="cover";btn.style.backgroundPosition="center";}
    }
  } else {
    // Sinon stocker pour saveEditProfile
    _pendingAvatar={base64:b64.bufferBase64,mime:b64.mime,ext:b64.ext};
  }
}

async function pickBannerFile() {
  const res=await window.sc.pickFile({filters:[{name:"Images",extensions:["jpg","jpeg","png","gif","webp"]}],title:"Choisir une bannière"}); if(!res.ok) return;
  const b64=await window.sc.readFileAsB64({path:res.path}); if(!b64.ok) return;
  const url=b64.dataUrl;
  const bnP=$("ep-banner-preview"); if(bnP){bnP.style.backgroundImage=`url(${url})`;bnP.style.backgroundSize="cover";}
  const bi=$("profile-banner-inner"); if(bi){bi.style.backgroundImage=`url(${url})`;bi.style.backgroundSize="cover";bi.style.backgroundPosition="center";}
  if (!$("modal-edit-profile") || $("modal-edit-profile").style.display==="none") {
    const r2=await window.sc.updateProfile({token,display_name:currentUser.display_name,bio:currentUser.bio,avatar_url:currentUser.avatar_url,bannerBase64:b64.bufferBase64,bannerMime:b64.mime,bannerExt:b64.ext});
    if(r2.ok){currentUser=r2.user;}
  } else {
    _pendingBanner={base64:b64.bufferBase64,mime:b64.mime,ext:b64.ext};
  }
}

// Stockage des fichiers en attente (base64 + meta)
let pendingAudio=null, pendingArtwork=null;
let pendingAudioData=null, pendingArtworkData=null; // garder pour aperçu local

function showUploadTrack() {
  pendingAudio=null; pendingArtwork=null;
  pendingAudioData=null; pendingArtworkData=null;
  $("upload-title").value=""; $("upload-file-label").textContent="Aucun fichier choisi"; $("upload-err").textContent="";
  $("upload-art-preview").style.backgroundImage="";
  $("upload-art-preview").innerHTML=`<div style="width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;color:var(--text3);font-size:10px"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>Image</div>`;
  showModal("modal-upload-track");
}

async function pickAudioFile() {
  const res=await window.sc.pickFile({filters:[{name:"Audio",extensions:["mp3","wav","ogg","flac","m4a","aac"]}],title:"Choisir un fichier audio"}); if(!res.ok) return;
  const b64=await window.sc.readFileAsB64({path:res.path}); if(!b64.ok){$("upload-err").textContent=b64.error||"Erreur lecture";return;}
  // Stocker le buffer base64 + meta pour l'upload
  pendingAudio = { base64: b64.bufferBase64, mime: b64.mime, ext: b64.ext, dataUrl: b64.dataUrl };
  pendingAudioData = b64.dataUrl; // pour aperçu/durée locale
  const fname=res.path.split(/[/\\]/).pop(); $("upload-file-label").textContent=fname;
  if (!$("upload-title").value) $("upload-title").value=fname.replace(/\.[^.]+$/,"");
}

async function pickTrackArtwork() {
  const res=await window.sc.pickFile({filters:[{name:"Images",extensions:["jpg","jpeg","png","gif","webp"]}],title:"Choisir une image"}); if(!res.ok) return;
  const b64=await window.sc.readFileAsB64({path:res.path}); if(!b64.ok) return;
  pendingArtwork = { base64: b64.bufferBase64, mime: b64.mime, ext: b64.ext };
  pendingArtworkData = b64.dataUrl;
  const prev=$("upload-art-preview"); if(prev){prev.style.backgroundImage=`url(${pendingArtworkData})`;prev.style.backgroundSize="cover";prev.style.backgroundPosition="center";prev.innerHTML="";}
}

async function doUploadTrack() {
  const title=$("upload-title")?.value.trim();
  if (!title){$("upload-err").textContent="Titre requis";return;}
  if (!pendingAudio){$("upload-err").textContent="Fichier audio requis";return;}

  // Afficher un indicateur de chargement
  const btn = document.querySelector("#modal-upload-track .btn-sm.btn-acc");
  if(btn){btn.disabled=true;btn.textContent="Upload en cours...";}
  $("upload-err").textContent="";

  // Calculer la durée depuis le dataUrl local
  let dur=0;
  try{
    const ta=new Audio(pendingAudio.dataUrl||pendingAudioData);
    await new Promise(r=>{ta.onloadedmetadata=()=>{dur=Math.round(ta.duration*1000);r();};ta.onerror=()=>r();setTimeout(r,3000);});
  }catch{}

  const res=await window.sc.postTrack({
    token, title, durationMs: dur,
    audioBase64: pendingAudio.base64,
    audioMime: pendingAudio.mime,
    audioExt: pendingAudio.ext,
    imageBase64: pendingArtwork?.base64||null,
    imageMime: pendingArtwork?.mime||null,
    imageExt: pendingArtwork?.ext||null,
  });

  if(btn){btn.disabled=false;btn.textContent="Poster";}
  if(!res.ok){$("upload-err").textContent="Erreur: "+(res.error||"Upload échoué");return;}
  postedTracks=await window.sc.getPostedTracks({token}).catch(()=>[]);
  await loadTrackViews();
  closeModal(); renderPostedTrackList(); showToast("Son posté avec succès !", "🎤");
}

// ── Settings ───────────────────────────────────────────────────────────────────
const SOCIAL_PLATFORMS = [
  {key:"tiktok",label:"TikTok",icon:"🎵",color:"#ff0050",domain:"tiktok.com"},
  {key:"instagram",label:"Instagram",icon:"📸",color:"#e1306c",domain:"instagram.com"},
  {key:"discord",label:"Discord",icon:"💬",color:"#5865f2",domain:"discord.gg"},
  {key:"twitter",label:"Twitter",icon:"🐦",color:"#1d9bf0",domain:"twitter.com"},
  {key:"youtube",label:"YouTube",icon:"▶️",color:"#ff0000",domain:"youtube.com"},
  {key:"spotify",label:"Spotify",icon:"🟢",color:"#1db954",domain:"spotify.com"},
  {key:"twitch",label:"Twitch",icon:"🟣",color:"#9146ff",domain:"twitch.tv"},
];

async function showSettings() {
  if (!currentUser) return;
  $("st-username").value=currentUser.username||""; $("st-email").value=currentUser.email||"";
  $("st-cur-pw").value=""; $("st-new-pw").value=""; $("st-acc-err").textContent=""; $("st-acc-ok").textContent="";
  switchSettingsTab("account"); showModal("modal-settings"); loadAudioDevices(); loadSocialSettings();
}

function switchSettingsTab(tab) {
  ["account","social","audio","theme"].forEach(t=>{
    $(`stab-${t}`)?.classList.toggle("active",t===tab);
    const p=$(`spanel-${t}`);
    if(p) p.style.display=t===tab?"":"none";
  });
  if (tab==="theme") refreshThemeCards();
}

// ══ THEME SYSTEM ═════════════════════════════════════════════════════════════════
const THEMES = ['dark', 'white', 'acrylic'];

function applyTheme(theme) {
  // Retirer les classes de thèmes existantes
  document.body.classList.remove(...THEMES.map(t => `theme-${t}`));

  if (theme !== 'dark') {
    document.body.classList.add(`theme-${theme}`);
  }

  // Sauvegarder
  localStorage.setItem('sc_theme', theme);

  // Vibrancy Electron pour le thème acrylic
  if (window.sc.setVibrancy) {
    if (theme === 'acrylic') {
      window.sc.setVibrancy('acrylic');        // Windows 11
    } else {
      window.sc.setVibrancy('none');
    }
  }

  refreshThemeCards();
  showToast(theme === 'dark' ? 'Thème Sombre activé' : theme === 'white' ? 'Thème Clair activé' : 'Thème Acrylic activé', '🎨', 1800);
}

function refreshThemeCards() {
  const current = localStorage.getItem('sc_theme') || 'dark';
  ['dark','white','acrylic'].forEach(t => {
    $(`tc-${t}`)?.classList.toggle('selected', t === current);
  });
}

// Appliquer le thème sauvegardé au chargement
(function initTheme() {
  const saved = localStorage.getItem('sc_theme') || 'dark';
  document.body.classList.remove(...THEMES.map(t => `theme-${t}`));
  if (saved !== 'dark') document.body.classList.add(`theme-${saved}`);
  if (saved === 'acrylic' && window.sc.setVibrancy) {
    window.sc.setVibrancy('acrylic');
  }
})();

async function saveAccountSettings() {
  const username=$("st-username")?.value.trim(),email=$("st-email")?.value.trim(),curPw=$("st-cur-pw")?.value,newPw=$("st-new-pw")?.value;
  $("st-acc-err").textContent=""; $("st-acc-ok").textContent="";
  const res=await window.sc.updateAccount({token,username:username||undefined,email:email||"",currentPassword:curPw||undefined,newPassword:newPw||undefined});
  if(!res.ok){$("st-acc-err").textContent=res.error||"Erreur";return;}
  currentUser=res.user;updateUserUI(currentUser);$("st-acc-ok").textContent="✅ Sauvegardé !";$("st-cur-pw").value="";$("st-new-pw").value="";
}

async function loadSocialSettings() {
  const container=$("st-social-list"); if(!container) return;
  let currentLinks={};
  try{const links=await window.sc.getSocial({token});links.forEach(l=>currentLinks[l.platform]=l.url);}catch{}
  container.innerHTML=SOCIAL_PLATFORMS.map(p=>`
    <div class="social-edit-row">
      <span class="social-edit-icon">${p.icon}</span>
      <span class="social-edit-label">${p.label}</span>
      <input class="social-edit-input" id="social-inp-${p.key}" placeholder="${p.domain}/..." value="${currentLinks[p.key]||""}" onkeydown="event.stopPropagation()"/>
      <button class="btn-sm" onclick="saveSocialLink('${p.key}')" style="padding:5px 10px;font-size:12px">OK</button>
    </div>`).join("");
}

function isValidSocialUrl(url, domain) {
  if (!url) return true;
  try{const u=new URL(url.startsWith("http")?url:`https://${url}`);return u.hostname.endsWith(domain)||u.hostname===domain;}catch{return false;}
}

async function saveSocialLink(key) {
  const input=$(`social-inp-${key}`); if(!input) return;
  let url=input.value.trim();
  const plat=SOCIAL_PLATFORMS.find(p=>p.key===key);
  if(url&&!isValidSocialUrl(url,plat?.domain||"")){showToast(`Lien invalide — utilise un lien ${plat?.label||key} (${plat?.domain||""})`, "⚠️");return;}
  if(url&&!url.startsWith("http")) url=`https://${url}`;
  await window.sc.setSocial({token,platform:key,url:url||null}); renderSocialLinks();
  showToast("Lien social sauvegardé !", "✅");
}

async function loadAudioDevices() {
  const container=$("st-audio-devices"); if(!container) return;
  container.innerHTML=`<div style="color:var(--text3);font-size:12px">Chargement...</div>`;
  try{
    const devices=await navigator.mediaDevices.enumerateDevices();
    const outputs=devices.filter(d=>d.kind==="audiooutput");
    const settings=await window.sc.getSettings({token});
    const selected=settings.audio_device_id||"default";
    container.innerHTML=outputs.map(d=>`<button class="audio-device-btn ${d.deviceId===selected?"selected":""}" onclick="selectAudioDevice('${d.deviceId}','${(d.label||"").replace(/'/g,"\\'")}')"><span class="audio-device-icon">🔊</span><span style="flex:1;text-align:left">${d.label||`Périphérique ${d.deviceId.slice(0,8)}`}</span>${d.deviceId===selected?'<span class="audio-device-check">✓</span>':""}</button>`).join("");
    if(!outputs.length) container.innerHTML=`<div style="color:var(--text3);font-size:12px">Aucun périphérique trouvé.</div>`;
  }catch(e){container.innerHTML=`<div style="color:var(--text3);font-size:12px">Erreur: ${e.message}</div>`;}
}

async function selectAudioDevice(id, label) {
  await window.sc.saveSettings({token,audioDeviceId:id,audioDeviceLabel:label});
  if(audio.setSinkId){try{await audio.setSinkId(id);}catch(e){console.warn("setSinkId:",e.message);}}
  loadAudioDevices();
}

// ── Messages ───────────────────────────────────────────────────────────────────
async function refreshContacts() {
  const contacts=await window.sc.getContacts({token}).catch(()=>[]);
  const list=$("contacts-list"); if(!list) return;
  list.innerHTML=contacts.map(c=>{
    const cStr=JSON.stringify(JSON.stringify({id:c.id,username:c.username,display_name:c.display_name,avatar_url:c.avatar_url}));
    const av = (c.avatar_url||'').startsWith('http') ? c.avatar_url : '';
    const avHtml = av
      ? `<div class="contact-av" style="background:none;overflow:hidden;padding:0"><img src="${av}" style="width:100%;height:100%;object-fit:cover;border-radius:50%" onerror="this.parentElement.innerHTML='${(c.display_name||c.username||'?')[0].toUpperCase()}';this.parentElement.style.background='var(--acc)';this.parentElement.style.display='flex';this.parentElement.style.alignItems='center';this.parentElement.style.justifyContent='center'"></div>`
      : `<div class="contact-av">${(c.display_name||c.username||"?")[0].toUpperCase()}</div>`;
    return `<div class="contact-row ${chatContactId===c.id?"active":""}" onclick='event.stopPropagation();openChat(${cStr})'>
      ${avHtml}
      <span class="contact-name">${c.display_name||c.username||"?"}</span>
    </div>`;
  }).join("");
}

function openChat(json) {
  const contact=typeof json==="string"?JSON.parse(json):json;
  chatContactId=contact.id;
  const inner=$("msgs-chat-inner"),noChat=$("msgs-no-chat");
  if(inner) inner.style.display="flex"; if(noChat) noChat.style.display="none";
  const header=$("chat-header"); if(header) header.textContent=contact.username||"?";
  refreshContacts(); loadMessages();
  if(chatPollInterval) clearInterval(chatPollInterval);
  chatPollInterval=setInterval(loadMessages,3000);
}

async function loadMessages() {
  if(!chatContactId||!token) return;
  const msgs=await window.sc.getMessages({token,contactId:chatContactId}).catch(()=>[]);
  const container=$("chat-messages"); if(!container) return;
  const atBottom=container.scrollHeight-container.scrollTop-container.clientHeight<50;
  container.innerHTML=msgs.map(m=>{
    const mine=m.sender_id===currentUser.id;
    const senderAv = mine
      ? ((currentUser.avatar_url||'').startsWith('http') ? currentUser.avatar_url : '')
      : ((m.sender_avatar_url||'').startsWith('http') ? m.sender_avatar_url : '');
    const senderName = mine ? (currentUser.display_name||currentUser.username||"Moi") : (m.sender_name||"?");
    const avHtml = senderAv
      ? `<img src="${senderAv}" style="width:32px;height:32px;border-radius:50%;object-fit:cover;flex-shrink:0" onerror="this.style.display='none'">`
      : `<div style="width:32px;height:32px;border-radius:50%;background:var(--acc);display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:700;color:#fff;flex-shrink:0">${senderName[0].toUpperCase()}</div>`;
    return `<div style="display:flex;flex-direction:${mine?"row-reverse":"row"};align-items:flex-end;gap:8px;margin-bottom:8px;padding:0 8px">
      <div style="flex-shrink:0">${avHtml}</div>
      <div style="display:flex;flex-direction:column;align-items:${mine?"flex-end":"flex-start"};max-width:70%">
        ${!mine?`<div class="bubble-sender" style="margin-bottom:2px;font-size:11px;color:var(--text3);padding-left:4px">${senderName}</div>`:""}
        <div class="bubble ${mine?"mine":"theirs"}" style="word-break:break-word">${m.content||""}</div>
        <div class="bubble-time" style="padding:${mine?"0 4px 0 0":"0 0 0 4px"}">${relTime(m.created_at)}</div>
      </div>
    </div>`;
  }).join("");
  if(atBottom) container.scrollTop=container.scrollHeight;
}

async function sendMsg() {
  const input=$("chat-input"),content=input?.value.trim(); if(!content||!chatContactId) return;
  input.value=""; await window.sc.sendMessage({token,receiverId:chatContactId,content}); loadMessages();
}

async function searchUsers(q) {
  if(!q.trim()){$("user-results").innerHTML="";return;}
  const users=await window.sc.searchUsers({query:q}).catch(()=>[]);
  $("user-results").innerHTML=users.map(u=>{
    const cStr=JSON.stringify(JSON.stringify({id:u.id,username:u.username,display_name:u.display_name,avatar_url:u.avatar_url}));
    const av = (u.avatar_url||'').startsWith('http') ? u.avatar_url : '';
    const avHtml = av
    ? `<img src="${av}" style="width:32px;height:32px;border-radius:50%;object-fit:cover;flex-shrink:0" onerror="this.style.display='none'">`
    : `<div style="width:32px;height:32px;border-radius:50%;background:var(--acc);display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:700;color:#fff;flex-shrink:0">${(u.display_name||u.username||'?')[0].toUpperCase()}</div>`;
    return `<div class="u-result" style="display:flex;align-items:center;gap:10px" onclick='openChat(${cStr})'>${avHtml}<span>${u.display_name||u.username||"?"}</span></div>`;
  }).join("");
}

// ── Recommendations ────────────────────────────────────────────────────────────
async function loadRecommendations() {
  if(!token||!clientId) return;
  const recoStatus=$("reco-status"),recoGrid=$("reco-grid"),recoArtists=$("reco-artists");
  const homeStatus=$("home-reco-status"),homeGrid=$("home-reco-grid"),homeArtists=$("home-reco-artists");
  if(recoStatus) recoStatus.textContent="Analyse de tes goûts...";
  try {
    const data=await window.sc.getRecommendations({token,clientId});
    const histArtists=data.ok?(data.topArtists||[]):[];
    const extraArtists=new Set(histArtists.map(a=>a.artist));
    favs.forEach(f=>{if(f.artist)extraArtists.add(f.artist);});
    playlists.forEach(pl=>(pl.tracks||[]).forEach(t=>{if(t.artist)extraArtists.add(t.artist);}));
    const allArtists=[...extraArtists].filter(a=>a&&a.trim()).slice(0,10);
    const listenedIds=new Set([
      ...favs.map(f=>String(f.track_id)),
      ...playlists.flatMap(pl=>(pl.tracks||[]).map(t=>String(t.track_id||t.id))),
    ]);
    const allTracks=[];
    if(allArtists.length>0){
      if(recoArtists) recoArtists.innerHTML=`<div class="reco-based-on">Basé sur tes goûts :</div><div class="artist-pills">${allArtists.slice(0,8).map(a=>`<span class="artist-pill" onclick="doArtistSearch('${a.replace(/'/g,"\\'")}')">🎵 ${a}</span>`).join("")}</div>`;
      if(homeArtists) homeArtists.innerHTML=recoArtists?.innerHTML||"";
      for(const artistName of allArtists.slice(0,10)){
        try{
          const raw=await window.sc.searchArtists({query:artistName,clientId});
          const parsed=JSON.parse(raw);
          const topArtist=(parsed.collection||[])[0];
          if(!topArtist) continue;
          const tracksRaw=await window.sc.getArtistTracks({artistId:topArtist.id,clientId});
          const tracks=JSON.parse(tracksRaw);
          const artistTracks=[];
          (tracks.collection||[]).forEach(t=>{
            if(!listenedIds.has(String(t.id))&&!allTracks.find(x=>x.id==t.id)){
              artistTracks.push({id:t.id,title:t.title,artist:topArtist.username||"",artworkUrl:(t.artwork_url||"").replace("-large","-t300x300"),streamUrl:((t.media?.transcodings?.find(x=>x.format?.protocol==="progressive")||t.media?.transcodings?.[0])?.url||""),durationMs:t.duration||0});
            }
          });
          artistTracks.slice(0,8).forEach(t=>allTracks.push(t));
        }catch{}
      }
    } else {
      if(recoArtists) recoArtists.innerHTML=`<div class="reco-based-on" style="color:var(--text3)">Tendances SoundCloud — écoute des sons pour des recommandations personnalisées</div>`;
      if(homeArtists) homeArtists.innerHTML=recoArtists?.innerHTML||"";
    }
    if(allTracks.length<40){
      const trendingQueries=["trending 2024","new music","hip hop","pop","electronic","rap","rnb","indie","chill","lofi"];
      for(const q of trendingQueries){
        if(allTracks.length>=60) break;
        try{
          const raw=await window.sc.search({query:q,clientId});
          const parsed=JSON.parse(raw);
          (parsed.collection||[]).forEach(t=>{
            if(!listenedIds.has(String(t.id))&&!allTracks.find(x=>x.id==t.id)){
              allTracks.push({id:t.id,title:t.title,artist:t.user?.username||"",artworkUrl:(t.artwork_url||"").replace("-large","-t300x300"),streamUrl:((t.media?.transcodings?.find(x=>x.format?.protocol==="progressive")||t.media?.transcodings?.[0])?.url||""),durationMs:t.duration||0});
            }
          });
        }catch{}
      }
    }
    if(recoGrid) recoGrid.innerHTML=allTracks.map(t=>renderAlbumCard(t)).join("");
    if(homeGrid)  homeGrid.innerHTML=allTracks.slice(0,8).map(t=>renderAlbumCard(t)).join("");
    if(recoStatus) recoStatus.textContent=allTracks.length>0?"":"Aucune recommandation disponible.";
    if(homeStatus) homeStatus.textContent="";
  }catch(e){if(recoStatus)recoStatus.textContent="Erreur.";}
}

async function doArtistSearch(name) {
  if(!clientId) return;
  $("browse-search-input").value=name; goTab("browse"); await doBrowseSearch();
}

// ── Admin ──────────────────────────────────────────────────────────────────────
let allAdminUsers=[];
async function loadAdmin() {
  const res=await window.sc.adminGetUsers({token}); if(!res.ok) return;
  allAdminUsers=res.users; renderAdminUsers(allAdminUsers);
  const stats=await window.sc.adminGetStats({token});
  if(stats.ok){
    const grid=$("admin-stats");
    if(grid) grid.innerHTML=[{val:stats.totalUsers,lbl:"Utilisateurs"},{val:stats.bannedUsers,lbl:"Bannis"},{val:stats.totalFavs,lbl:"Favoris"},{val:stats.totalPlaylists,lbl:"Playlists"},{val:stats.totalMessages,lbl:"Messages"}].map(s=>`<div class="stat-card"><div class="stat-val">${s.val}</div><div class="stat-lbl">${s.lbl}</div></div>`).join("");
  }
}

function renderAdminUsers(users) {
  const tbody=$("admin-tbody"); if(!tbody) return;
  tbody.innerHTML=users.map(u=>`<tr>
    <td><strong>${u.username}</strong></td><td>${u.email||"—"}</td><td>${(u.badges||[]).join(" ")||"—"}</td>
    <td class="${u.is_admin?"role-admin":""}">${u.is_admin?"Admin":"Membre"}</td>
    <td class="${u.is_banned?"status-banned":"status-ok"}">${u.is_banned?"Banni":"OK"}</td>
    <td>${u.soundcloud_id?"✅":"—"}</td>
    <td><div class="action-row">
      <button class="btn-sm" onclick="showEditUser('${u.id}')" style="font-size:11px;padding:4px 8px">✏️</button>
      <button class="btn-sm ${u.is_banned?"":"btn-danger-sm"}" onclick="toggleBan('${u.id}',${!u.is_banned})" style="font-size:11px;padding:4px 8px">${u.is_banned?"Débannir":"Bannir"}</button>
      <button class="btn-sm btn-danger-sm" onclick="deleteUser('${u.id}')" style="font-size:11px;padding:4px 8px">🗑️</button>
    </div></td>
  </tr>`).join("");
}

function filterAdminUsers(q){renderAdminUsers(q?allAdminUsers.filter(u=>(u.username+u.email).toLowerCase().includes(q.toLowerCase())):allAdminUsers);}
function switchAdminSub(tab){$("admin-users-panel").style.display=tab==="users"?"":"none";$("admin-stats-panel").style.display=tab==="stats"?"":"none";document.querySelectorAll(".ast").forEach(b=>b.classList.toggle("active",b.textContent.toLowerCase().includes(tab)));}

function showEditUser(id) {
  const u=allAdminUsers.find(x=>x.id===id); if(!u) return;
  $("edit-uid").value=u.id;$("edit-uname").value=u.username;$("edit-uemail").value=u.email||"";$("edit-uadmin").checked=!!u.is_admin;
  const bw=$("edit-badges"); if(bw) bw.innerHTML=(u.badges||[]).map(b=>`<span class="badge-pill">${b} <span class="badge-x" onclick="removeBadge('${u.id}','${b}')">×</span></span>`).join("");
  showModal("modal-edit-user");
}
async function saveEditUser(){const id=$("edit-uid").value,username=$("edit-uname").value.trim(),email=$("edit-uemail").value.trim(),is_admin=$("edit-uadmin").checked;await window.sc.adminUpdateUser({token,userId:id,username,email,is_admin});allAdminUsers=(await window.sc.adminGetUsers({token})).users||[];renderAdminUsers(allAdminUsers);closeModal();}
async function addBadge(){const id=$("edit-uid").value,badge=$("badge-inp").value.trim();if(!badge)return;await window.sc.adminAddBadge({token,userId:id,badge});$("badge-inp").value="";allAdminUsers=(await window.sc.adminGetUsers({token})).users||[];showEditUser(id);}
async function removeBadge(userId,badge){await window.sc.adminRemoveBadge({token,userId,badge});allAdminUsers=(await window.sc.adminGetUsers({token})).users||[];showEditUser(userId);}
async function toggleBan(id,ban){await window.sc.adminBanUser({token,userId:id,ban});allAdminUsers=(await window.sc.adminGetUsers({token})).users||[];renderAdminUsers(allAdminUsers);}
async function deleteUser(id){
  const ok4u=await scConfirm("Supprimer définitivement cet utilisateur ?","Supprimer","Supprimer","Annuler",true);if(!ok4u)return;
  await window.sc.adminDeleteUser({token,userId:id});allAdminUsers=(await window.sc.adminGetUsers({token})).users||[];renderAdminUsers(allAdminUsers);
}

// ── Import Playlist ────────────────────────────────────────────────────────────
let selectedService=null,importPreviewData=null,importedPlaylistId=null;

function selectService(svc) {
  selectedService=svc;
  document.querySelectorAll(".import-service").forEach(e=>{e.className=e.className.replace(/active-\w+/g,"").trim();if(e.id===`svc-sc`&&svc==="soundcloud")e.classList.add("active-sc");if(e.id===`svc-sp`&&svc==="spotify")e.classList.add("active-sp");if(e.id===`svc-dz`&&svc==="deezer")e.classList.add("active-dz");});
  const sb=$("spotify-connect-bar"); if(sb) sb.style.display=svc==="spotify"?"flex":"none";
  validateImportUrl($("import-url")?.value||"");
}

function onImportUrlChange(val){validateImportUrl(val);}
function validateImportUrl(val) {
  const hint=$("import-url-hint"),btn=$("import-preview-btn"),clearBtn=$("import-clear-btn"),err=$("import-err");
  if(clearBtn) clearBtn.style.display=val?"":"none"; if(err) err.textContent="";
  if(!val){if(hint)hint.textContent="";if(btn)btn.disabled=true;return;}
  if(val.startsWith("soundcord://share/")){if(hint)hint.textContent="🔗 Lien SoundCord partagé";if(btn)btn.disabled=false;return;}
  const hints={"soundcloud.com/":"SoundCloud détecté","open.spotify.com/":"Spotify détecté","deezer.com/":"Deezer détecté","deezer.page.link/":"Deezer détecté"};
  let found=false;
  for(const [k,msg] of Object.entries(hints)){if(val.includes(k)){if(hint)hint.textContent="✅ "+msg;if(btn)btn.disabled=false;found=true;break;}}
  if(!found){if(hint)hint.textContent="";if(btn)btn.disabled=!val;}
}
function clearImportUrl(){const inp=$("import-url");if(inp){inp.value="";validateImportUrl("");}}

function showImportModal() {
  selectedService=null;importPreviewData=null;
  $("import-step1").style.display="";$("import-step2").style.display="none";$("import-step3").style.display="none";$("import-step4").style.display="none";
  $("import-url").value="";$("import-err").textContent="";
  document.querySelectorAll(".import-service").forEach(e=>e.className=e.className.replace(/active-\w+/g,"").trim());
  showModal("modal-import");
}

function backToImportStep1(){$("import-step1").style.display="";$("import-step2").style.display="none";}

async function doImportPreview() {
  const url=$("import-url")?.value.trim(); if(!url) return;
  const btn=$("import-preview-btn"),err=$("import-err");
  btn.disabled=true;btn.textContent="Analyse...";err.textContent="";
  try {
    const res=await window.sc.importPreview({url,clientId,token});
    if(!res.ok){err.textContent=res.error||"Impossible d'analyser";btn.disabled=false;btn.textContent="Analyser";return;}
    importPreviewData=res;
    $("import-step1").style.display="none";$("import-step2").style.display="";
    const src=res.source||"sc";
    $("import-preview-source").textContent=res.source==="soundcloud"?"SoundCloud":res.source==="spotify"?"Spotify":"Deezer";
    $("import-preview-source").className=`import-source-badge ${src==="soundcloud"?"sc":src==="spotify"?"sp":"dz"}`;
    $("import-preview-name").textContent=res.name||"Playlist";
    $("import-preview-count").textContent=`${res.tracks?.length||0} titres`;
    $("import-preview-desc").textContent=res.description||"";
    const art=$("import-preview-art"); if(art) art.innerHTML=res.artworkUrl?`<img src="${res.artworkUrl}" style="width:100%;height:100%;object-fit:cover;border-radius:9px">`:`<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/></svg>`;
    const preview=$("import-tracks-preview");
    if(preview){
      const visible=(res.tracks||[]).slice(0,8);
      preview.innerHTML=visible.map((t,i)=>{const ta=t.artwork_url||t.artworkUrl||"";return `<div class="import-track-row"><div class="import-track-num">${i+1}</div>${ta?`<img class="import-track-art" src="${ta}">`:`<div class="import-track-art-ph"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 18V5l12-2v13"/></svg></div>`}<div class="import-track-info"><div class="import-track-name">${t.title||"?"}</div><div class="import-track-artist">${t.artist||""}</div></div><div class="import-track-dur">${fmtDur(t.duration_ms||0)}</div></div>`;}).join("");
      if((res.tracks||[]).length>8) preview.innerHTML+=`<div class="import-tracks-more">+ ${res.tracks.length-8} autres titres</div>`;
    }
  }catch(e){err.textContent=e.message||"Erreur";}
  btn.disabled=false;btn.textContent="Analyser";
}

async function doImportConfirm() {
  if(!importPreviewData) return;
  $("import-step2").style.display="none";$("import-step3").style.display="";
  const pb=$("import-progress-bar"),pt=$("import-progress-text");
  if(pt) pt.textContent="Import en cours..."; if(pb) pb.style.width="20%";
  try {
    const res=await window.sc.importCreate({previewData:importPreviewData,token,clientId});
    if(pb) pb.style.width="100%"; await new Promise(r=>setTimeout(r,500));
    $("import-step3").style.display="none";$("import-step4").style.display="";
    if(res.ok){importedPlaylistId=res.playlistId;$("import-success-msg").textContent=`"${importPreviewData.name}" importée avec ${importPreviewData.tracks?.length||0} titres !`;playlists=await window.sc.getPlaylists({token});renderPlaylists();}
    else{$("import-success-msg").textContent=res.error||"Erreur lors de l'import";}
  }catch(e){$("import-step3").style.display="none";$("import-step4").style.display="";$("import-success-msg").textContent=e.message||"Erreur";}
}

function goToImportedPlaylist(){closeModal();if(importedPlaylistId){goTab("playlists");setTimeout(()=>openPlaylistDetail(importedPlaylistId),100);}}
async function connectSpotify(){const btn=$("spotify-connect-btn"),status=$("spotify-connect-status");if(btn)btn.disabled=true;if(status)status.textContent="Connexion Spotify...";const res=await window.sc.spotifyConnect();if(res.ok){if(status)status.textContent="✅ Spotify connecté !";}else{if(status)status.textContent=res.error||"Erreur";}if(btn)btn.disabled=false;}

function showOpenSharedLink(){$("shared-link-input").value="";$("shared-link-err").textContent="";$("share-preview-wrap").style.display="none";showModal("modal-open-share");}

async function openSharedLink() {
  const inp=$("shared-link-input")?.value.trim(),err=$("shared-link-err"); if(!inp) return; err.textContent="";
  const token_=inp.replace("soundcord://share/","").trim();
  const res=await window.sc.getSharedPlaylist({shareToken:token_});
  if(!res.ok){err.textContent=res.error||"Lien invalide";return;}
  const wrap=$("share-preview-wrap");
  if(wrap){wrap.style.display="";$("share-preview-name").textContent=res.playlist.name||"?";$("share-preview-owner").textContent=`Par ${res.playlist.ownerName||"?"}`;$("share-preview-count").textContent=`${(res.playlist.tracks||[]).length} titres`;$("btn-import-shared").onclick=()=>importSharedPlaylist(token_);}
}

async function importSharedPlaylist(shareToken) {
  const res=await window.sc.importSharedPlaylist({token,shareToken});
  if(!res.ok){showToast(res.error||"Erreur","❌");return;}
  playlists=await window.sc.getPlaylists({token});renderPlaylists();closeModal();
  showToast("Playlist importée !","✅");
  setTimeout(()=>{goTab("playlists");openPlaylistDetail(res.playlistId);},200);
}

document.addEventListener("keydown",e=>{
  const tag=document.activeElement?.tagName;
  if(tag==="INPUT"||tag==="TEXTAREA"||tag==="SELECT") return;
  if(e.code==="Space"){e.preventDefault();togglePause();}
  if(e.code==="ArrowRight"&&e.altKey) navTrack(1);
  if(e.code==="ArrowLeft"&&e.altKey) navTrack(-1);
});

// ── Statut connexion DB ───────────────────────────────────────────────────────
let _dbReady = false;
const _loginBtn = () => document.querySelector("#form-login .btn-acc");
const _loginStatus = () => $("login-status");

if (window.sc.onDbReady) {
  window.sc.onDbReady(() => {
    _dbReady = true;
    const st = _loginStatus(); if(st) st.textContent = "";
    const btn = _loginBtn(); if(btn && btn.textContent !== "Connexion...") btn.disabled = false;
    console.log("[App] DB prete");
  });
}
if (window.sc.onDbStatus) {
  window.sc.onDbStatus((msg) => {
    const st = _loginStatus(); if(st) st.textContent = msg;
  });
}

// Afficher un indicateur pendant le prechauffage
setTimeout(() => {
  if (!_dbReady) {
    const st = _loginStatus();
    if(st) st.textContent = "⏳ Connexion au serveur...";
  }
}, 500);

(async()=>{
  const saved=localStorage.getItem("sc_token");
  if(saved){
    const res=await window.sc.restoreSession({token:saved});
    if(res.ok){
      token=saved;currentUser=res.user;clientId=res.user.soundcloud_id||null;
      if(clientId) await launchApp(); else showScreen("sc-screen");
      return;
    }
  }
  showScreen("auth-screen");
})();
