# Clyo Sync Server

Serveur Node.js qui reçoit les données des PCs Clyo et les distribue aux apps mobiles via token.

## Installation

```bash
npm install
npm start
# ou en dev avec auto-reload:
npm run dev
```

## Endpoints

| Méthode | URL | Description |
|---------|-----|-------------|
| POST | `/api/register` | Enregistrer un PC, reçoit un token |
| POST | `/api/sync` | Envoyer les données (token dans le body) |
| GET | `/api/mobile/verify/:token` | Vérifier si token valide |
| GET | `/api/mobile/all/:token` | Toutes les données du PC |
| GET | `/api/mobile/tables/:token` | Liste des tables |
| GET | `/api/mobile/table/:token/:table` | Une table spécifique |
| GET | `/api/mobile/stats/:token` | Statistiques |
| GET | `/api/admin/machines` | Admin: liste toutes les machines |
| GET | `/health` | Santé du serveur |

## Exemples de requêtes

### 1. Enregistrer un PC (génère le token)
```bash
curl -X POST http://localhost:3000/api/register \
  -H "Content-Type: application/json" \
  -d '{
    "machine_name": "PC-CAISSE-01",
    "os": "Windows 10",
    "mysql_port": 3307,
    "database": "dbclyo",
    "tables_count": 167
  }'
```
Réponse:
```json
{ "success": true, "token": "a7f3e8d2...", "machine_id": "PC-CAISSE-01_1716300000000" }
```

### 2. Synchroniser les données
```bash
curl -X POST http://localhost:3000/api/sync \
  -H "Content-Type: application/json" \
  -d '{
    "token": "a7f3e8d2...",
    "tables": {
      "tbl_clients": [{"id":1,"nom":"Dupont"}],
      "tbl_produits": [{"id":1,"libelle":"Café"}]
    }
  }'
```

### 3. Mobile — vérifier token
```bash
curl http://localhost:3000/api/mobile/verify/a7f3e8d2...
```

### 4. Mobile — récupérer une table
```bash
curl http://localhost:3000/api/mobile/table/a7f3e8d2.../tbl_clients
```

### 5. Admin — voir toutes les machines
```bash
curl http://localhost:3000/api/admin/machines \
  -H "x-admin-key: clyo-admin-2026"
```

## Structure des fichiers

```
clyo-server/
├── server.js
├── package.json
├── README.md
└── data/
    ├── machines.json          ← métadonnées de tous les PCs
    ├── token_abc123.json      ← données PC N°1
    ├── token_def456.json      ← données PC N°2
    └── ...
```

## Variables d'environnement

| Variable | Défaut | Description |
|----------|--------|-------------|
| PORT | 3000 | Port du serveur |
| ADMIN_KEY | clyo-admin-2026 | Clé pour /api/admin/machines |

## Deploy sur VPS (ex: DigitalOcean / Hetzner)

```bash
# Cloner/uploader les fichiers
npm install --production

# Avec PM2 pour garder le serveur allumé
npm install -g pm2
pm2 start server.js --name clyo-sync
pm2 save
pm2 startup
```
