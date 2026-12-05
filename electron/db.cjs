const fs = require('fs');
const path = require('path');
const xlsx = require('xlsx');
const {
  REGISTRATION_TYPES,
  NOT_ELIGIBLE,
  buildDefaultEligibilityMatrix,
  normalizeRegistrationType,
} = require('./eligibility.cjs');

let customDataDir = null;

function setCustomDataDir(dir) {
  customDataDir = dir;
}

function getDbDir() {
  if (customDataDir) {
    if (!fs.existsSync(customDataDir)) fs.mkdirSync(customDataDir, { recursive: true });
    return customDataDir;
  }
  if (process.env.DATA_DIR) {
    const envDir = path.resolve(process.env.DATA_DIR);
    if (!fs.existsSync(envDir)) fs.mkdirSync(envDir, { recursive: true });
    return envDir;
  }
  let base;
  try {
    const { app } = require('electron');
    base = app && typeof app.getPath === 'function' ? app.getPath('userData') : null;
  } catch (_) {
    base = null;
  }
  if (!base) {
    base = process.env.APPDATA
      ? path.join(process.env.APPDATA, 'cpcb-registered-utility')
      : path.join(__dirname, '..', 'data');
  }
  const dir = path.join(base, 'cpcb_utility_db');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getRunsDir() {
  const dir = path.join(getDbDir(), 'runs');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getBackupsDir() {
  const dir = path.join(getDbDir(), 'backups');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function readJson(fileName, fallback) {
  const filePath = path.join(getDbDir(), fileName);
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch (e) {
    console.error(`Error reading ${fileName}:`, e.message);
  }
  return typeof fallback === 'function' ? fallback() : fallback;
}

function writeJsonAtomic(fileName, data) {
  const filePath = path.join(getDbDir(), fileName);
  const tmpPath = `${filePath}.tmp`;
  const json = JSON.stringify(data, null, 2);
  try {
    fs.writeFileSync(tmpPath, json, 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (_) {
    fs.writeFileSync(filePath, json, 'utf8');
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (__) {}
  }
  return data;
}

function writeJsonCompactAtomic(fileName, data) {
  const filePath = path.join(getDbDir(), fileName);
  const tmpPath = `${filePath}.tmp`;
  const json = JSON.stringify(data);
  try {
    fs.writeFileSync(tmpPath, json, 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (_) {
    fs.writeFileSync(filePath, json, 'utf8');
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (__) {}
  }
  return data;
}

// ========================
// Indian FY & IDs
// ========================

function getIndianFY(date = new Date()) {
  const month = date.getMonth() + 1; // 1..12
  const year = date.getFullYear();
  const startYear = month >= 4 ? year : year - 1;
  const endYear = startYear + 1;
  const code = `${String(startYear).slice(-2)}${String(endYear).slice(-2)}`;
  const label = `${startYear}-${String(endYear).slice(-2)}`;
  return { code, label, startYear, endYear };
}

function derivePanFromGstin(gstin) {
  const clean = String(gstin || '').trim().toUpperCase();
  if (/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(clean)) {
    return clean.slice(2, 12);
  }
  return '';
}

function isValidGstin(gstin) {
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(String(gstin || '').trim().toUpperCase());
}

function isValidPan(pan) {
  return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(String(pan || '').trim().toUpperCase());
}

// ========================
// Config & Audit Logs
// ========================

function loadDotEnv() {
  try {
    const envPath = path.join(__dirname, '..', '.env');
    if (!fs.existsSync(envPath)) return;
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed.slice(eqIdx + 1).trim();
      if (key && !process.env[key]) process.env[key] = val;
    }
  } catch (_) {}
}
loadDotEnv();

function getDefaultConfig() {
  return {
    thresholdDays: 30,
    gstProvider: 'gstzen', // 'gstzen' | 'climeto' | 'none'
    gstzenApiUrl: process.env.GSTZEN_API_URL || 'https://my.gstzen.in/api/gstin-validator/',
    gstzenToken: process.env.GSTZEN_TOKEN || '',
    gstApiUrl: 'https://api.climeto.in/api/gst/verify/bulk',
    gstApiToken: '',
    gstApiTimeoutMs: 15000,
    gstBatchSize: 20,
    flags: {
      showClientNamesInBdView: false,
      enableSimpManufacturerPurchase: false,
      enableWteWtoClients: false,
      crmExportMode: 'excel',
      matrixRuleProducerPurchaseImporterUpdated: false,
    },
    currentUser: {
      name: 'Ops User',
      role: 'Ops', // 'Ops' | 'BD' | 'Admin'
    },
  };
}

function getConfig() {
  const saved = readJson('config.json', getDefaultConfig);
  const def = getDefaultConfig();
  const merged = {
    ...def,
    ...saved,
    flags: { ...def.flags, ...(saved.flags || {}) },
    currentUser: { ...def.currentUser, ...(saved.currentUser || {}) },
  };
  if (!merged.gstzenToken && process.env.GSTZEN_TOKEN) {
    merged.gstzenToken = process.env.GSTZEN_TOKEN;
  }
  if (!merged.gstzenApiUrl && process.env.GSTZEN_API_URL) {
    merged.gstzenApiUrl = process.env.GSTZEN_API_URL;
  }
  return merged;
}

function saveConfig(patch) {
  const current = getConfig();
  const updated = {
    ...current,
    ...patch,
    flags: { ...current.flags, ...(patch.flags || {}) },
    currentUser: { ...current.currentUser, ...(patch.currentUser || {}) },
  };
  writeJsonAtomic('config.json', updated);
  return updated;
}

function appendAuditLog(action, target = '', details = {}) {
  const cfg = getConfig();
  const logs = readJson('audit_logs.json', []);
  logs.unshift({
    id: `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    user: cfg.currentUser?.name || 'System',
    role: cfg.currentUser?.role || 'System',
    action,
    target,
    details,
  });
  if (logs.length > 5000) logs.length = 5000;
  writeJsonAtomic('audit_logs.json', logs);
}

function getAuditLogs(limit = 200) {
  const logs = readJson('audit_logs.json', []);
  return logs.slice(0, limit);
}

// ========================
// Registration Types & Matrix
// ========================

function getRegistrationTypes() {
  return readJson('registration_types.json', () => REGISTRATION_TYPES);
}

function saveRegistrationTypes(types) {
  writeJsonAtomic('registration_types.json', types);
  appendAuditLog('REGISTRATION_TYPES_UPDATED', 'registration_types', { count: types.length });
  return types;
}

function getEligibilityMatrix() {
  const matrix = readJson('eligibility_matrix.json', buildDefaultEligibilityMatrix);
  const cfg = getConfig();
  if (!cfg.flags?.matrixRuleProducerPurchaseImporterUpdated) {
    let changed = false;
    for (const prodType of ['PIBO – Producer', 'SIMP – Producer (Small and Micro)']) {
      if (matrix[prodType]?.Purchase && matrix[prodType].Purchase['PIBO – Importer'] !== NOT_ELIGIBLE) {
        matrix[prodType].Purchase['PIBO – Importer'] = NOT_ELIGIBLE;
        changed = true;
      }
    }
    if (changed) writeJsonAtomic('eligibility_matrix.json', matrix);
    saveConfig({ flags: { matrixRuleProducerPurchaseImporterUpdated: true } });
  }
  return matrix;
}

function saveEligibilityMatrix(matrix) {
  writeJsonAtomic('eligibility_matrix.json', matrix);
  appendAuditLog('ELIGIBILITY_MATRIX_UPDATED', 'eligibility_matrix', { clientTypes: Object.keys(matrix).length });
  return matrix;
}

// ========================
// Entity Master
// ========================

function getClientEntities() {
  return readJson('client_entities.json', []);
}

function saveClientEntities(entities) {
  writeJsonAtomic('client_entities.json', entities);
  return entities;
}

function generateNextInternalRefNo(entities, date = new Date()) {
  const { code } = getIndianFY(date);
  const prefix = `CSS${code}`;
  let maxSeq = 0;
  for (const ent of entities) {
    const ref = String(ent.internalRefNo || '');
    if (ref.startsWith(prefix)) {
      const seq = parseInt(ref.slice(prefix.length), 10);
      if (!Number.isNaN(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
}

function createClientEntity(payload) {
  const entities = getClientEntities();
  const gstin = String(payload.gstin || '').trim().toUpperCase();
  const pan = String(payload.pan || derivePanFromGstin(gstin) || '').trim().toUpperCase();
  const internalRefNo = generateNextInternalRefNo(entities);
  const fy = getIndianFY();
  const entity = {
    id: `ENT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    internalRefNo,
    name: String(payload.name || '').trim(),
    gstin,
    pan,
    registrationTypes: Array.isArray(payload.registrationTypes) ? payload.registrationTypes : [],
    financialYear: payload.financialYear || fy.label,
    fyCode: fy.code,
    notes: payload.notes || '',
    createdAt: new Date().toISOString(),
    createdBy: getConfig().currentUser?.name || 'Ops User',
  };
  entities.unshift(entity);
  saveClientEntities(entities);
  appendAuditLog('ENTITY_CREATED', entity.internalRefNo, { name: entity.name, gstin: entity.gstin, types: entity.registrationTypes });
  return entity;
}

function updateClientEntity(id, patch) {
  const entities = getClientEntities();
  const idx = entities.findIndex((e) => e.id === id);
  if (idx === -1) throw new Error('Client entity not found');
  const existing = entities[idx];
  const gstin = patch.gstin !== undefined ? String(patch.gstin).trim().toUpperCase() : existing.gstin;
  const pan = patch.pan !== undefined ? String(patch.pan).trim().toUpperCase() : (derivePanFromGstin(gstin) || existing.pan);
  const updated = {
    ...existing,
    ...patch,
    id: existing.id,
    internalRefNo: existing.internalRefNo, // Immutable per Section 6.1
    gstin,
    pan,
    updatedAt: new Date().toISOString(),
  };
  entities[idx] = updated;
  saveClientEntities(entities);
  appendAuditLog('ENTITY_UPDATED', updated.internalRefNo, { name: updated.name });
  return updated;
}

// ========================
// CPCB Base Excel Master & Indexing
// ========================

let cachedBaseRecords = null;
let baseIndexByGstin = null;
let baseIndexByPan = null;

function buildBaseIndexes(records) {
  const byGstin = new Map();
  const byPan = new Map();
  const typeCounts = {};

  for (const r of records) {
    typeCounts[r.regType] = (typeCounts[r.regType] || 0) + 1;
    if (r.gstin) {
      if (!byGstin.has(r.gstin)) byGstin.set(r.gstin, []);
      byGstin.get(r.gstin).push(r);
    }
    if (r.pan) {
      if (!byPan.has(r.pan)) byPan.set(r.pan, []);
      byPan.get(r.pan).push(r);
    }
  }
  baseIndexByGstin = byGstin;
  baseIndexByPan = byPan;
  return { byGstin, byPan, typeCounts };
}

function parseExcelRowsToBaseRecords(rows) {
  const records = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const rawType = r.fetched_entity_type || r['Entity Type'] || r.entityType || r.entity_type || r.registration_type || '';
    const regType = normalizeRegistrationType(rawType);
    const gstin = String(r.company_gst || r.gstin || r['GSTIN'] || r['GST'] || '').trim().toUpperCase();
    const pan = derivePanFromGstin(gstin) || String(r.pan || r['PAN'] || '').trim().toUpperCase();
    const regNumber = String(r.registration_number || r['Registration Number'] || r['Registration / Application No'] || r.applicationNo || '').trim();
    const legalName = String(r.label || r['Entity Name'] || r.legalName || r.name || '').trim();
    const state = String(r.state || r['State'] || r['State Code'] || '').trim();
    const address = String(r.address || r['Address'] || '').trim();
    const mobile = String(r.mobile || r.contact || r['Mobile'] || '').trim();
    const entityId = String(r.value || r.entityId || r['Entity ID'] || i + 1).trim();

    if (!legalName && !gstin && !regNumber) continue;

    const regKey = `${gstin || 'NOGST'}|${regType}|${regNumber || entityId}`;
    records.push({
      regKey,
      gstin,
      pan,
      regType,
      regNumber,
      legalName,
      state,
      address,
      mobile,
      entityId,
    });
  }
  return records;
}

function getDefaultBaseExcelPath() {
  const candidates = [
    path.join(__dirname, '..', 'data', 'CPCB_Master_Base.xlsx'),
    path.join(process.cwd(), 'data', 'CPCB_Master_Base.xlsx'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function ensureBaseExcelLoaded() {
  if (cachedBaseRecords && baseIndexByGstin && baseIndexByPan) {
    return cachedBaseRecords;
  }
  const cacheFile = path.join(getDbDir(), 'cpcb_base_records.json');
  if (fs.existsSync(cacheFile)) {
    try {
      cachedBaseRecords = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      buildBaseIndexes(cachedBaseRecords);
      return cachedBaseRecords;
    } catch (e) {
      console.error('Error loading cpcb_base_records.json:', e.message);
    }
  }
  const excelPath = getDefaultBaseExcelPath();
  if (excelPath) {
    importBaseExcelFile(excelPath, { isInitialSeed: true });
    return cachedBaseRecords || [];
  }
  cachedBaseRecords = [];
  buildBaseIndexes([]);
  return cachedBaseRecords;
}

function importBaseExcelFile(filePath, { isInitialSeed = false } = {}) {
  const wb = xlsx.readFile(filePath);
  const allRows = [];
  for (const sheetName of wb.SheetNames) {
    const rows = xlsx.utils.sheet_to_json(wb.Sheets[sheetName], { defval: '' });
    allRows.push(...rows);
  }
  const newRecords = parseExcelRowsToBaseRecords(allRows);
  const prevRecords = isInitialSeed ? [] : (cachedBaseRecords || readJson('cpcb_base_records.json', []));

  // Build key set of new records for revoked detection
  const newKeySet = new Set(newRecords.map((r) => r.regKey));
  const now = new Date().toISOString();
  let newlyAddedCount = 0;
  let revokedCount = 0;

  if (!isInitialSeed && prevRecords.length > 0) {
    const prevKeySet = new Set(prevRecords.map((r) => r.regKey));
    for (const r of newRecords) {
      if (!prevKeySet.has(r.regKey)) newlyAddedCount++;
    }
    // Update party_master for any previously active CPCB registration missing from new Base Excel
    const master = getPartyMaster();
    let masterChanged = false;
    for (const gstin of Object.keys(master)) {
      const entry = master[gstin];
      if (!Array.isArray(entry.registrations)) continue;
      for (const reg of entry.registrations) {
        if (reg.status === 'Active' && reg.regKey && !newKeySet.has(reg.regKey)) {
          reg.status = 'Inactive / Possibly Revoked';
          reg.revokedDetectedAt = now;
          revokedCount++;
          masterChanged = true;
        }
      }
    }
    if (masterChanged) savePartyMaster(master);
  }

  cachedBaseRecords = newRecords;
  const { byGstin, typeCounts } = buildBaseIndexes(newRecords);
  writeJsonCompactAtomic('cpcb_base_records.json', newRecords);

  let multiRegGstins = 0;
  for (const list of byGstin.values()) {
    if (list.length > 1) multiRegGstins++;
  }

  const meta = {
    sourceFile: path.basename(filePath),
    importedAt: now,
    totalRows: newRecords.length,
    uniqueGstins: byGstin.size,
    multiRegGstins,
    typeCounts,
    lastImportDiff: isInitialSeed ? null : { newlyAddedCount, revokedCount },
  };
  writeJsonAtomic('base_meta.json', meta);
  if (!isInitialSeed) {
    appendAuditLog('BASE_EXCEL_IMPORTED', meta.sourceFile, meta);
  }
  return meta;
}

function getBaseMeta() {
  ensureBaseExcelLoaded();
  return readJson('base_meta.json', {
    sourceFile: 'Not loaded',
    importedAt: null,
    totalRows: 0,
    uniqueGstins: 0,
    multiRegGstins: 0,
    typeCounts: {},
  });
}

function lookupBaseByGstin(gstin) {
  ensureBaseExcelLoaded();
  const clean = String(gstin || '').trim().toUpperCase();
  return clean ? (baseIndexByGstin.get(clean) || []) : [];
}

function lookupBaseByPan(pan) {
  ensureBaseExcelLoaded();
  const clean = String(pan || '').trim().toUpperCase();
  return clean ? (baseIndexByPan.get(clean) || []) : [];
}

function searchBaseRecords(query = '', limit = 100) {
  ensureBaseExcelLoaded();
  const q = String(query || '').trim().toLowerCase();
  if (!q) return cachedBaseRecords.slice(0, limit);
  const out = [];
  for (const r of cachedBaseRecords) {
    if (
      r.gstin.toLowerCase().includes(q) ||
      r.pan.toLowerCase().includes(q) ||
      r.legalName.toLowerCase().includes(q) ||
      r.regNumber.toLowerCase().includes(q)
    ) {
      out.push(r);
      if (out.length >= limit) break;
    }
  }
  return out;
}

// ========================
// Party Master DB
// ========================

let cachedPartyMaster = null;

function getPartyMaster() {
  if (cachedPartyMaster) return cachedPartyMaster;
  cachedPartyMaster = readJson('party_master.json', {});
  return cachedPartyMaster;
}

function savePartyMaster(master) {
  cachedPartyMaster = master;
  writeJsonCompactAtomic('party_master.json', master);
  return master;
}

// ========================
// Check Runs History
// ========================

function getCheckRuns(entityId = null) {
  const runs = readJson('check_runs.json', []);
  return entityId ? runs.filter((r) => r.entityId === entityId) : runs;
}

function saveCheckRun(runSummary, fullPayload) {
  const runs = readJson('check_runs.json', []);
  // Keep only the latest check run per client entity (no history accumulation)
  const filteredRuns = [];
  for (const r of runs) {
    if (r.entityId === runSummary.entityId && r.id !== runSummary.id) {
      const oldFile = path.join(getRunsDir(), `${r.id}.json`);
      try {
        if (fs.existsSync(oldFile)) fs.unlinkSync(oldFile);
      } catch (_) {}
      continue;
    }
    if (r.id !== runSummary.id) filteredRuns.push(r);
  }
  filteredRuns.unshift(runSummary);
  writeJsonAtomic('check_runs.json', filteredRuns);

  const runFile = path.join(getRunsDir(), `${runSummary.id}.json`);
  fs.writeFileSync(runFile, JSON.stringify(fullPayload), 'utf8');
  return runSummary;
}

function getCheckRunDetail(runId) {
  const runFile = path.join(getRunsDir(), `${runId}.json`);
  if (!fs.existsSync(runFile)) return null;
  return JSON.parse(fs.readFileSync(runFile, 'utf8'));
}

function deleteCheckRun(runId) {
  const runs = readJson('check_runs.json', []);
  const next = runs.filter((r) => r.id !== runId);
  writeJsonAtomic('check_runs.json', next);
  const runFile = path.join(getRunsDir(), `${runId}.json`);
  if (fs.existsSync(runFile)) {
    try { fs.unlinkSync(runFile); } catch (_) {}
  }
  appendAuditLog('CHECK_RUN_DELETED', runId, {});
  return next;
}

// ========================
// BD Leads
// ========================

function getBdLeads() {
  return readJson('bd_leads.json', {});
}

function saveBdLeads(leadsObj) {
  writeJsonCompactAtomic('bd_leads.json', leadsObj);
  return leadsObj;
}

// ========================
// Backups
// ========================

function createBackup(reason = 'manual') {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const destDir = path.join(getBackupsDir(), `${stamp}_${reason}`);
  fs.mkdirSync(destDir, { recursive: true });
  const files = [
    'config.json',
    'registration_types.json',
    'eligibility_matrix.json',
    'client_entities.json',
    'party_master.json',
    'check_runs.json',
    'bd_leads.json',
    'audit_logs.json',
    'base_meta.json',
  ];
  let copied = 0;
  for (const f of files) {
    const src = path.join(getDbDir(), f);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(destDir, f));
      copied++;
    }
  }
  // Retain latest 15 backups
  const entries = fs
    .readdirSync(getBackupsDir())
    .map((name) => ({ name, full: path.join(getBackupsDir(), name) }))
    .filter((e) => fs.statSync(e.full).isDirectory())
    .sort((a, b) => b.name.localeCompare(a.name));
  for (let i = 15; i < entries.length; i++) {
    fs.rmSync(entries[i].full, { recursive: true, force: true });
  }
  appendAuditLog('DB_BACKUP_CREATED', path.basename(destDir), { copied, reason });
  return { backupName: path.basename(destDir), backupPath: destDir, copied };
}

function listBackups() {
  const dir = getBackupsDir();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .map((name) => {
      const full = path.join(dir, name);
      const stat = fs.statSync(full);
      return { name, path: full, createdAt: stat.mtime.toISOString(), isDir: stat.isDirectory() };
    })
    .filter((x) => x.isDir)
    .sort((a, b) => b.name.localeCompare(a.name));
}

module.exports = {
  setCustomDataDir,
  getDbDir,
  getIndianFY,
  derivePanFromGstin,
  isValidGstin,
  isValidPan,
  getConfig,
  saveConfig,
  appendAuditLog,
  getAuditLogs,
  getRegistrationTypes,
  saveRegistrationTypes,
  getEligibilityMatrix,
  saveEligibilityMatrix,
  getClientEntities,
  createClientEntity,
  updateClientEntity,
  ensureBaseExcelLoaded,
  importBaseExcelFile,
  getBaseMeta,
  lookupBaseByGstin,
  lookupBaseByPan,
  searchBaseRecords,
  getPartyMaster,
  savePartyMaster,
  getCheckRuns,
  saveCheckRun,
  getCheckRunDetail,
  deleteCheckRun,
  getBdLeads,
  saveBdLeads,
  createBackup,
  listBackups,
};
