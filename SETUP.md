# 🚀 SoundCord — Guide de mise en ligne avec Supabase

## Pourquoi Supabase ?
- **Gratuit** (plan Free : 500MB DB, 2GB stockage, 50 000 req/mois)
- **PostgreSQL** hébergé dans le cloud
- **API REST automatique** — aucun backend à coder
- **Temps réel** (optionnel) — notifications instantanées
- **Tableau de bord** pour gérer les données visuellement

---

## ⚙️ Étape 1 — Créer le projet Supabase

1. Va sur **https://supabase.com** → clique **Start your project**
2. Connecte-toi avec GitHub ou email
3. Clique **New Project** :
   - **Organization** : ton compte
   - **Name** : `soundcord`
   - **Database Password** : choisis un mot de passe fort (note-le !)
   - **Region** : `West EU (Ireland)` (le plus proche de la France)
4. Attends ~2 minutes que le projet se crée

---

## 🔑 Étape 2 — Récupérer tes clés

1. Dans ton projet Supabase → **Project Settings** (icône engrenage) → **API**
2. Copie :
   - **Project URL** → ex: `https://abcdefgh.supabase.co`
   - **anon public** key → une longue chaîne JWT

3. Ouvre le fichier **`src/main/database.js`** et remplace les lignes 18-19 :
```js
const SUPABASE_URL      = "https://TON-ID.supabase.co";        // ← colle ici
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6..."; // ← colle ici
```

---

## 🗄️ Étape 3 — Créer les tables

1. Dans Supabase → **SQL Editor** → clique **New query**
2. Colle tout le SQL ci-dessous et clique **Run** (▶️)

```sql
-- ══════════════════════════════════════════════════
--  SOUNDCORD — Schéma complet Supabase/PostgreSQL
-- ══════════════════════════════════════════════════

-- Activer UUID
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- USERS
CREATE TABLE IF NOT EXISTS users (
  id              TEXT PRIMARY KEY,
  username        TEXT UNIQUE NOT NULL,
  password_hash   TEXT NOT NULL,
  email           TEXT UNIQUE,
  is_admin        BOOLEAN DEFAULT FALSE,
  is_banned       BOOLEAN DEFAULT FALSE,
  is_verified     BOOLEAN DEFAULT TRUE,
  soundcloud_id   TEXT,
  display_name    TEXT,
  bio             TEXT,
  avatar_url      TEXT,
  banner_url      TEXT,
  profile_color   TEXT,
  created_at      BIGINT NOT NULL
);

-- SESSIONS
CREATE TABLE IF NOT EXISTS sessions (
  token       TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- USER BADGES (nouveau format JSON : {"icon":"🌟","name":"VIP","color":"#ff9a00"})
CREATE TABLE IF NOT EXISTS user_badges (
  user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  badge     TEXT NOT NULL,
  PRIMARY KEY(user_id, badge)
);

-- FAVORITES
CREATE TABLE IF NOT EXISTS favorites (
  id           BIGSERIAL PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id     TEXT NOT NULL,
  title        TEXT,
  artist       TEXT,
  artwork_url  TEXT,
  stream_url   TEXT,
  duration_ms  BIGINT DEFAULT 0,
  added_at     BIGINT NOT NULL,
  UNIQUE(user_id, track_id)
);
CREATE INDEX IF NOT EXISTS idx_favs_user ON favorites(user_id);

-- PLAYLISTS
CREATE TABLE IF NOT EXISTS playlists (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  artwork_url  TEXT DEFAULT '',
  description  TEXT DEFAULT '',
  created_at   BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pls_user ON playlists(user_id);

-- PLAYLIST TRACKS
CREATE TABLE IF NOT EXISTS playlist_tracks (
  playlist_id  TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  track_id     TEXT NOT NULL,
  title        TEXT,
  artist       TEXT,
  artwork_url  TEXT,
  stream_url   TEXT,
  duration_ms  BIGINT DEFAULT 0,
  position     INTEGER DEFAULT 0,
  added_at     BIGINT,
  PRIMARY KEY(playlist_id, track_id)
);

-- PLAYLIST SHARES
CREATE TABLE IF NOT EXISTS playlist_shares (
  token        TEXT PRIMARY KEY,
  playlist_id  TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   BIGINT NOT NULL
);

-- LISTEN HISTORY
CREATE TABLE IF NOT EXISTS listen_history (
  id           BIGSERIAL PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  track_id     TEXT NOT NULL,
  title        TEXT,
  artist       TEXT,
  artwork_url  TEXT,
  stream_url   TEXT,
  duration_ms  BIGINT DEFAULT 0,
  listened_at  BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hist_user ON listen_history(user_id);

-- MESSAGES
CREATE TABLE IF NOT EXISTS messages (
  id           TEXT PRIMARY KEY,
  sender_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content      TEXT NOT NULL,
  created_at   BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_msgs_sender   ON messages(sender_id);
CREATE INDEX IF NOT EXISTS idx_msgs_receiver ON messages(receiver_id);

-- POSTED TRACKS
CREATE TABLE IF NOT EXISTS posted_tracks (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  artwork_url  TEXT,
  stream_url   TEXT NOT NULL,
  duration_ms  BIGINT DEFAULT 0,
  posted_at    BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tracks_user ON posted_tracks(user_id);

-- TRACK VIEWS
CREATE TABLE IF NOT EXISTS track_views (
  track_id   TEXT NOT NULL REFERENCES posted_tracks(id) ON DELETE CASCADE,
  viewer_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  viewed_at  BIGINT NOT NULL,
  PRIMARY KEY(track_id, viewer_id)
);

-- USER FOLLOWS
CREATE TABLE IF NOT EXISTS user_follows (
  id            TEXT PRIMARY KEY,
  follower_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  following_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    BIGINT NOT NULL,
  UNIQUE(follower_id, following_id)
);

-- SOCIAL LINKS
CREATE TABLE IF NOT EXISTS social_links (
  user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform  TEXT NOT NULL,
  url       TEXT NOT NULL,
  PRIMARY KEY(user_id, platform)
);

-- USER SETTINGS
CREATE TABLE IF NOT EXISTS user_settings (
  user_id             TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  audio_device_id     TEXT,
  audio_device_label  TEXT,
  settings_json       TEXT
);

-- ══ Row Level Security (RLS) ══════════════════════════════════════════════════
-- Important : désactiver RLS pour l'instant (l'app gère l'auth elle-même)
-- En production, tu pourras l'activer avec des policies plus fines

ALTER TABLE users           DISABLE ROW LEVEL SECURITY;
ALTER TABLE sessions        DISABLE ROW LEVEL SECURITY;
ALTER TABLE user_badges     DISABLE ROW LEVEL SECURITY;
ALTER TABLE favorites       DISABLE ROW LEVEL SECURITY;
ALTER TABLE playlists       DISABLE ROW LEVEL SECURITY;
ALTER TABLE playlist_tracks DISABLE ROW LEVEL SECURITY;
ALTER TABLE playlist_shares DISABLE ROW LEVEL SECURITY;
ALTER TABLE listen_history  DISABLE ROW LEVEL SECURITY;
ALTER TABLE messages        DISABLE ROW LEVEL SECURITY;
ALTER TABLE posted_tracks   DISABLE ROW LEVEL SECURITY;
ALTER TABLE track_views     DISABLE ROW LEVEL SECURITY;
ALTER TABLE user_follows    DISABLE ROW LEVEL SECURITY;
ALTER TABLE social_links    DISABLE ROW LEVEL SECURITY;
ALTER TABLE user_settings   DISABLE ROW LEVEL SECURITY;
```

3. Clique **Run** → tu devrais voir "Success" ✅

---

## 🔒 Étape 4 — Configurer les permissions

1. Dans Supabase → **Authentication** → **Policies**
2. Assure-toi que la clé `anon` peut lire/écrire toutes les tables
   (c'est le cas par défaut quand RLS est désactivé)

---

## ▶️ Étape 5 — Lancer SoundCord

```bash
cd "soundcord projet"
npm start
```

Tu devrais voir dans la console :
```
[DB] ✅ Supabase connected OK
[DB] Default admin created — login: admin / admin1234
[DB] Supabase Database ready!
```

**Maintenant toutes les données sont en ligne !** Plusieurs utilisateurs peuvent créer des comptes et se voir mutuellement. 🎉

---

## 🛡️ Étape 6 — Panel Admin externe

1. Double-clique sur `admin-panel/LANCER_ADMIN.bat`
2. Ouvre `http://localhost:7331` dans ton navigateur
3. Mot de passe : `SoundCordAdmin2024!`

Le panel se connecte à la même base Supabase que l'app.

---

## 📊 Visualiser les données

Tu peux voir et modifier toutes les données directement dans :
- **Supabase Dashboard** → **Table Editor** (interface visuelle)
- **SQL Editor** → pour des requêtes avancées

---

## ⚠️ Limites du plan gratuit Supabase

| Limite | Free Plan |
|--------|-----------|
| DB Storage | 500 MB |
| File Storage | 1 GB |
| Requêtes/mois | Illimitées |
| Connexions simultanées | 60 |
| Projet actif | Pause après 1 semaine d'inactivité |

> Pour éviter la pause : passe sur le plan **Pro** (25$/mois) ou garde un utilisateur actif.

---

## 🔧 Variables d'environnement (optionnel)

Au lieu de modifier `database.js`, tu peux créer un fichier `.env` à la racine :

```env
SUPABASE_URL=https://ton-id.supabase.co
SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6...
SC_ADMIN_PASSWORD=TonMotDePasseAdmin
```

Et installer `dotenv` :
```bash
npm install dotenv
```

Puis ajouter en haut de `src/main/index.js` :
```js
require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
```

---

## ✅ Récapitulatif

| Action | Résultat |
|--------|----------|
| Créer un compte | Enregistré dans Supabase (cloud) |
| Poster un son | Visible par tous les utilisateurs |
| Modifier son profil | Synchronisé en temps réel |
| Envoyer un message | L'autre user le voit au prochain refresh |
| Admin Panel | Accessible sur `localhost:7331` |
