const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json({ limit: '500mb' }));

// Dossiers de stockage
const DATA_DIR = path.join(__dirname, 'data');
const MACHINES_FILE = path.join(DATA_DIR, 'machines.json');

// Créer les dossiers si nécessaire
if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR);
}

// Charger les machines existantes
let machines = new Map();
if (fs.existsSync(MACHINES_FILE)) {
    const saved = JSON.parse(fs.readFileSync(MACHINES_FILE));
    machines = new Map(Object.entries(saved));
}

// Sauvegarder les machines
function saveMachines() {
    const obj = Object.fromEntries(machines);
    fs.writeFileSync(MACHINES_FILE, JSON.stringify(obj, null, 2));
}

// Générer un token unique
function generateToken() {
    return crypto.randomBytes(32).toString('hex');
}

// ==================== ENDPOINTS ====================

// 1. Enregistrer une nouvelle machine (installation)
app.post('/api/register', (req, res) => {
    const { machine_info, database, tables_count } = req.body;
    
    const token = generateToken();
    const machineId = `machine_${Date.now()}`;
    
    machines.set(token, {
        machine_id: machineId,
        machine_info: machine_info,
        database: database,
        tables_count: tables_count,
        installation_date: new Date().toISOString(),
        last_sync: null,
        data: null,
        stats: null
    });
    
    saveMachines();
    
    console.log(`\n✅ Nouvelle machine enregistrée: ${machine_info.machine_name}`);
    console.log(`   Token: ${token.substring(0,20)}...`);
    
    res.json({
        success: true,
        token: token,
        machine_id: machineId,
        message: "Machine enregistrée avec succès"
    });
});

// 2. Recevoir les données synchronisées
app.post('/api/sync', (req, res) => {
    const { token, machine_id, tables, stats } = req.body;
    
    if (!machines.has(token)) {
        return res.status(401).json({ error: "Token invalide" });
    }
    
    const machine = machines.get(token);
    
    if (machine.machine_id !== machine_id) {
        return res.status(401).json({ error: "Machine ID invalide" });
    }
    
    // Mettre à jour les données
    machine.last_sync = new Date().toISOString();
    machine.data = tables;
    machine.stats = stats;
    machines.set(token, machine);
    saveMachines();
    
    // Sauvegarder les données dans un fichier séparé
    const dataFile = path.join(DATA_DIR, `${token}.json`);
    fs.writeFileSync(dataFile, JSON.stringify({
        token: token,
        machine_info: machine.machine_info,
        last_sync: machine.last_sync,
        stats: stats,
        tables: tables
    }, null, 2));
    
    console.log(`\n🔄 Synchronisation reçue de ${machine.machine_info.machine_name}`);
    console.log(`   Tables: ${stats.total_tables}`);
    console.log(`   Enregistrements: ${stats.total_records}`);
    
    res.json({ success: true, message: "Données synchronisées" });
});

// 3. Vérifier token (mobile)
app.get('/api/mobile/verify/:token', (req, res) => {
    const { token } = req.params;
    
    if (!machines.has(token)) {
        return res.status(401).json({ success: false, error: "Token invalide" });
    }
    
    const machine = machines.get(token);
    res.json({
        success: true,
        valid: true,
        machine_name: machine.machine_info.machine_name,
        last_sync: machine.last_sync,
        stats: machine.stats
    });
});

// 4. Récupérer toutes les données (mobile)
app.get('/api/mobile/all/:token', (req, res) => {
    const { token } = req.params;
    
    if (!machines.has(token)) {
        return res.status(401).json({ success: false, error: "Token invalide" });
    }
    
    const machine = machines.get(token);
    res.json({
        success: true,
        last_update: machine.last_sync,
        stats: machine.stats,
        tables: machine.data || {}
    });
});

// 5. Récupérer une table spécifique
app.get('/api/mobile/table/:token/:tableName', (req, res) => {
    const { token, tableName } = req.params;
    
    if (!machines.has(token)) {
        return res.status(401).json({ success: false, error: "Token invalide" });
    }
    
    const machine = machines.get(token);
    const tableData = (machine.data || {})[tableName];
    
    if (!tableData) {
        return res.status(404).json({ 
            success: false, 
            error: `Table "${tableName}" non trouvée` 
        });
    }
    
    res.json({
        success: true,
        table: tableName,
        count: tableData.length,
        data: tableData
    });
});

// 6. Récupérer liste des tables
app.get('/api/mobile/tables/:token', (req, res) => {
    const { token } = req.params;
    
    if (!machines.has(token)) {
        return res.status(401).json({ success: false, error: "Token invalide" });
    }
    
    const machine = machines.get(token);
    const tableNames = Object.keys(machine.data || {});
    
    res.json({
        success: true,
        tables: tableNames,
        count: tableNames.length
    });
});

// 7. Statistiques
app.get('/api/mobile/stats/:token', (req, res) => {
    const { token } = req.params;
    
    if (!machines.has(token)) {
        return res.status(401).json({ success: false, error: "Token invalide" });
    }
    
    const machine = machines.get(token);
    res.json({
        success: true,
        machine_name: machine.machine_info.machine_name,
        last_sync: machine.last_sync,
        stats: machine.stats
    });
});

// 8. Page d'accueil
app.get('/', (req, res) => {
    res.json({
        name: 'Clyo Central API',
        version: '1.0',
        status: 'online',
        total_machines: machines.size,
        endpoints: {
            'POST /api/register': 'Enregistrer machine',
            'POST /api/sync': 'Synchroniser données',
            'GET /api/mobile/verify/:token': 'Vérifier token',
            'GET /api/mobile/all/:token': 'Toutes données',
            'GET /api/mobile/tables/:token': 'Liste tables',
            'GET /api/mobile/table/:token/:table': 'Données table',
            'GET /api/mobile/stats/:token': 'Statistiques'
        }
    });
});

// Démarrer
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`\n🚀 Serveur Clyo démarré sur port ${PORT}`);
    console.log(`📡 URL: http://localhost:${PORT}`);
});