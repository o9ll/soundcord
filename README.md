# SoundCord 🎵

Application desktop SoundCloud Player — Electron + SQLite.

## Structure

```
soundcord projet/
├── package.json
├── src/
│   ├── main/
│   │   ├── index.js        ← Main process Electron + IPC handlers
│   │   ├── database.js     ← SQLite (users, sessions, favorites, playlists, messages)
│   │   └── preload.js      ← Pont sécurisé renderer ↔ main
│   └── renderer/
│       ├── index.html      ← UI complète
│       ├── app.js          ← Logique renderer
│       └── styles.css      ← Design dark SoundCord
└── assets/
    └── icon.ico            ← (à ajouter)
```

## Lancer l'app en dev

```bash
npm install
npm start
```

## Compiler en .exe

```bash
npm run build
```
Le `.exe` sera dans `dist/`.

## Compte admin par défaut

**Identifiant :** `admin`  
**Mot de passe :** `admin1234`

> ⚠️ Change ce mot de passe en production !

## Fonctionnalités

- **Auth** : inscription / connexion avec sessions persistantes
- **SoundCloud** : récupération automatique du `client_id`, recherche, streaming
- **Favoris** : stockés en BDD SQLite par utilisateur
- **Playlists** : créer, lire, supprimer des playlists
- **Messages** : messagerie directe entre utilisateurs
- **Profil** : badge, infos compte
- **Panel Admin** :
  - Voir tous les utilisateurs
  - Bannir / débannir
  - Supprimer un compte
  - Modifier username/email/rôle
  - Ajouter/retirer des badges (emojis)
  - Promouvoir en admin
  - Statistiques globales

## Raccourcis clavier

- `Espace` → Lecture/Pause
- `→` → Piste suivante
- `←` → Piste précédente
