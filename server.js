/**
 * ============================================================
 *  CLYO SYNC SERVER — server.js
 *  Reçoit les données des PCs Clyo et les distribue aux mobiles
 * ============================================================
 */

const express    = require('express');
const crypto     = require('crypto');
const fs         = require('fs');
const path       = require('path');
const compression = require('compression');
const morgan     = require('morgan');

const app  = express();
const PORT = process.env.PORT || 3000;

// ─── Dossier de stockage des données ────────────────────────────────────────
const DATA_DIR     = path.join(__dirname, 'data');
const MACHINES_FILE = path.join(DATA_DIR, 'machines.json');

// Crée le dossier data s'il n'existe pas
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// ─── Middlewares ─────────────────────────────────────────────────────────────
app.use(compression());                            // compresse les réponses JSON
app.use(morgan('[:date[iso]] :method :url :status :response-time ms'));
app.use(express.json({ limit: '200mb' }));         // accepte les gros payloads (167 tables)
app.use(express.urlencoded({ extended: true, limit: '200mb' }));

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Lit machines.json — retourne {} si inexistant */
function readMachines() {
  try {
    if (!fs.existsSync(MACHINES_FILE)) return {};
    return JSON.parse(fs.readFileSync(MACHINES_FILE, 'utf8'));
  } catch {
    return {};
  }
}

/** Sauvegarde machines.json */
function writeMachines(data) {
  fs.writeFileSync(MACHINES_FILE, JSON.stringify(data, null, 2), 'utf8');
}

/** Chemin du fichier JSON d'un token */
function tokenFile(token) {
  return path.join(DATA_DIR, `token_${token}.json`);
}

/** Lit les données d'un token */
function readTokenData(token) {
  const file = tokenFile(token);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Sauvegarde les données d'un token */
function writeTokenData(token, data) {
  fs.writeFileSync(tokenFile(token), JSON.stringify(data), 'utf8');
}

/** Vérifie qu'un token existe dans machines.json */
function tokenExists(token) {
  const machines = readMachines();
  return token in machines;
}

/** Taille d'un objet en MB */
function sizeInMB(obj) {
  return (Buffer.byteLength(JSON.stringify(obj), 'utf8') / 1024 / 1024).toFixed(2);
}

// ─── Middleware auth token (pour les routes /api/sync) ───────────────────────
function requireToken(req, res, next) {
  const token = req.body?.token || req.params?.token || req.headers['x-sync-token'];
  if (!token) {
    return res.status(401).json({ success: false, message: 'Token manquant' });
  }
  if (!tokenExists(token)) {
    return res.status(403).json({ success: false, message: 'Token invalide ou non enregistré' });
  }
  req.syncToken = token;
  next();
}

// ════════════════════════════════════════════════════════════════════════════
//  1. POST /api/register  — Enregistrer un nouveau PC, générer un token
// ════════════════════════════════════════════════════════════════════════════
app.post('/api/register', (req, res) => {
  const { machine_name, os, mysql_port, database, tables_count } = req.body;

  if (!machine_name) {
    return res.status(400).json({ success: false, message: 'machine_name requis' });
  }

  // Générer token unique de 64 caractères hex
  const token     = crypto.randomBytes(32).toString('hex');
  const machineId = `${machine_name}_${Date.now()}`;
  const now       = new Date().toISOString();

  const machines = readMachines();

  // Vérifier si cette machine est déjà enregistrée (même nom)
  const existingEntry = Object.entries(machines).find(
    ([, m]) => m.machine_info?.machine_name === machine_name
  );
  if (existingEntry) {
    const [existingToken, existingMachine] = existingEntry;
    console.log(`[REGISTER] Machine "${machine_name}" déjà enregistrée → token existant retourné`);
    return res.json({
      success: true,
      token: existingToken,
      machine_id: existingMachine.machine_id,
      message: 'Machine déjà enregistrée — token existant retourné',
      already_registered: true
    });
  }

  // Nouvelle entrée dans machines.json
  machines[token] = {
    machine_id: machineId,
    machine_info: {
      machine_name,
      os:         os       || 'Inconnu',
      mysql_port: mysql_port || 3306,
    },
    database:          database     || 'dbclyo',
    tables_count:      tables_count || 0,
    installation_date: now,
    created_at:        now,
    last_sync:         null,
    stats:             {}
  };

  writeMachines(machines);

  // Créer un fichier token vide pour initialiser
  writeTokenData(token, {
    token,
    machine_info:  machines[token].machine_info,
    created_at:    now,
    last_sync:     null,
    stats:         {},
    tables:        {}
  });

  console.log(`[REGISTER] Nouveau PC enregistré: "${machine_name}" → token: ${token.substring(0, 8)}...`);

  res.status(201).json({
    success:    true,
    token,
    machine_id: machineId,
    message:    `PC "${machine_name}" enregistré avec succès`
  });
});

// ════════════════════════════════════════════════════════════════════════════
//  2. POST /api/sync  — Recevoir les données synchronisées d'un PC
// ════════════════════════════════════════════════════════════════════════════
app.post('/api/sync', requireToken, (req, res) => {
  const { tables, stats } = req.body;
  const token = req.syncToken;
  const now   = new Date().toISOString();

  if (!tables || typeof tables !== 'object') {
    return res.status(400).json({ success: false, message: 'tables requis (objet JSON)' });
  }

  // Calculer les stats si pas fournies
  const totalTables  = Object.keys(tables).length;
  const totalRecords = Object.values(tables).reduce((sum, t) => sum + (Array.isArray(t) ? t.length : 0), 0);
  const dataSizeMB   = sizeInMB(tables);

  const syncStats = stats || {
    total_tables:  totalTables,
    total_records: totalRecords,
    data_size_mb:  parseFloat(dataSizeMB)
  };

  // Écrire les données du token (remplace complètement l'ancien fichier)
  const machines  = readMachines();
  const machineInfo = machines[token]?.machine_info || {};

  writeTokenData(token, {
    token,
    machine_info: machineInfo,
    last_sync:    now,
    stats:        syncStats,
    tables
  });

  // Mettre à jour last_sync et stats dans machines.json
  if (machines[token]) {
    machines[token].last_sync    = now;
    machines[token].stats        = syncStats;
    machines[token].tables_count = totalTables;
    writeMachines(machines);
  }

  console.log(`[SYNC] ${machineInfo.machine_name || token.substring(0, 8)} → ${totalTables} tables / ${totalRecords} enregistrements / ${dataSizeMB} MB`);

  res.json({
    success:      true,
    message:      'Synchronisation réussie',
    synced_at:    now,
    stats:        syncStats
  });
});

// ════════════════════════════════════════════════════════════════════════════
//  3. GET /api/mobile/verify/:token  — Vérifier la validité d'un token
// ════════════════════════════════════════════════════════════════════════════
app.get('/api/mobile/verify/:token', (req, res) => {
  const { token } = req.params;
  if (!tokenExists(token)) {
    return res.status(404).json({ success: false, message: 'Token invalide' });
  }

  const machines = readMachines();
  const machine  = machines[token];

  res.json({
    success:      true,
    machine_name: machine.machine_info?.machine_name || 'Inconnu',
    machine_id:   machine.machine_id,
    last_sync:    machine.last_sync,
    stats:        machine.stats
  });
});

// ════════════════════════════════════════════════════════════════════════════
//  4. GET /api/mobile/all/:token  — Toutes les données d'un token
// ════════════════════════════════════════════════════════════════════════════
app.get('/api/mobile/all/:token', (req, res) => {
  const { token } = req.params;
  if (!tokenExists(token)) {
    return res.status(404).json({ success: false, message: 'Token invalide' });
  }

  const data = readTokenData(token);
  if (!data) {
    return res.status(404).json({ success: false, message: 'Aucune donnée synchronisée pour ce token' });
  }

  res.json({
    success:      true,
    machine_info: data.machine_info,
    last_sync:    data.last_sync,
    stats:        data.stats,
    tables:       data.tables
  });
});

// ════════════════════════════════════════════════════════════════════════════
//  5. GET /api/mobile/tables/:token  — Liste des tables disponibles
// ════════════════════════════════════════════════════════════════════════════
app.get('/api/mobile/tables/:token', (req, res) => {
  const { token } = req.params;
  if (!tokenExists(token)) {
    return res.status(404).json({ success: false, message: 'Token invalide' });
  }

  const data = readTokenData(token);
  if (!data) {
    return res.status(404).json({ success: false, message: 'Aucune donnée synchronisée' });
  }

  const tablesList = Object.entries(data.tables || {}).map(([name, rows]) => ({
    name,
    rows: Array.isArray(rows) ? rows.length : 0
  }));

  res.json({
    success:   true,
    last_sync: data.last_sync,
    tables:    tablesList
  });
});

// ════════════════════════════════════════════════════════════════════════════
//  6. GET /api/mobile/table/:token/:table  — Données d'une table spécifique
// ════════════════════════════════════════════════════════════════════════════
app.get('/api/mobile/table/:token/:table', (req, res) => {
  const { token, table } = req.params;
  if (!tokenExists(token)) {
    return res.status(404).json({ success: false, message: 'Token invalide' });
  }

  const data = readTokenData(token);
  if (!data) {
    return res.status(404).json({ success: false, message: 'Aucune donnée synchronisée' });
  }

  if (!(table in (data.tables || {}))) {
    return res.status(404).json({
      success: false,
      message: `Table "${table}" introuvable`,
      available_tables: Object.keys(data.tables || {})
    });
  }

  const rows = data.tables[table];

  res.json({
    success:   true,
    table,
    last_sync: data.last_sync,
    rows:      Array.isArray(rows) ? rows.length : 0,
    data:      rows
  });
});

// ════════════════════════════════════════════════════════════════════════════
//  7. GET /api/mobile/stats/:token  — Statistiques d'un PC
// ════════════════════════════════════════════════════════════════════════════
app.get('/api/mobile/stats/:token', (req, res) => {
  const { token } = req.params;
  if (!tokenExists(token)) {
    return res.status(404).json({ success: false, message: 'Token invalide' });
  }

  const machines = readMachines();
  const machine  = machines[token];
  const data     = readTokenData(token);

  res.json({
    success:      true,
    machine_name: machine.machine_info?.machine_name,
    machine_id:   machine.machine_id,
    database:     machine.database,
    last_sync:    machine.last_sync,
    stats:        machine.stats,
    tables_list:  data ? Object.keys(data.tables || {}) : []
  });
});

// ════════════════════════════════════════════════════════════════════════════
//  8. GET /api/admin/machines  — Liste toutes les machines (admin)
// ════════════════════════════════════════════════════════════════════════════
app.get('/api/admin/machines', (req, res) => {
  const adminKey = req.headers['x-admin-key'];
  // En production: mets une vraie clé dans une variable d'environnement
  if (adminKey !== (process.env.ADMIN_KEY || 'clyo-admin-2026')) {
    return res.status(403).json({ success: false, message: 'Accès refusé' });
  }

  const machines = readMachines();
  const list     = Object.entries(machines).map(([token, m]) => ({
    token_preview:    token.substring(0, 8) + '...',
    machine_id:       m.machine_id,
    machine_name:     m.machine_info?.machine_name,
    os:               m.machine_info?.os,
    last_sync:        m.last_sync,
    stats:            m.stats,
    installation_date: m.installation_date
  }));

  res.json({ success: true, total: list.length, machines: list });
});

// ════════════════════════════════════════════════════════════════════════════
//  Route de santé
// ════════════════════════════════════════════════════════════════════════════
app.get('/health', (req, res) => {
  const machines = readMachines();
  res.json({
    status:    'ok',
    server:    'Clyo Sync Server v1.0',
    timestamp: new Date().toISOString(),
    machines_registered: Object.keys(machines).length
  });
});

// 404 fallback
app.use((req, res) => {
  res.status(404).json({ success: false, message: `Route "${req.path}" introuvable` });
});

// ─── Démarrage ───────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log('');
  console.log('╔═══════════════════════════════════════════╗');
  console.log('║       CLYO SYNC SERVER — Démarré          ║');
  console.log(`║  Port     : ${PORT}                           ║`);
  console.log(`║  Data dir : ${DATA_DIR.replace(__dirname, '.')}         ║`);
  console.log('╠═══════════════════════════════════════════╣');
  console.log('║  Endpoints disponibles:                   ║');
  console.log('║  POST  /api/register                      ║');
  console.log('║  POST  /api/sync                          ║');
  console.log('║  GET   /api/mobile/verify/:token          ║');
  console.log('║  GET   /api/mobile/all/:token             ║');
  console.log('║  GET   /api/mobile/tables/:token          ║');
  console.log('║  GET   /api/mobile/table/:token/:table    ║');
  console.log('║  GET   /api/mobile/stats/:token           ║');
  console.log('║  GET   /api/admin/machines                ║');
  console.log('╚═══════════════════════════════════════════╝');
  console.log('');
});
