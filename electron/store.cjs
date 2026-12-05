const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const pgDb = require('./pgDb.cjs');
const localDb = require('./db.cjs');

function usePostgres() {
  return pgDb.isConfigured();
}

// Local-mode password helpers (mirrors pgDb)
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, origHex] = storedHash.split(':');
  const derivedBuf = crypto.scryptSync(String(password), salt, 64);
  const origBuf = Buffer.from(origHex, 'hex');
  if (derivedBuf.length !== origBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, origBuf);
}

function getLocalUsersFile() {
  return path.join(localDb.getDbDir(), 'users.json');
}

function readLocalUsers() {
  const f = getLocalUsersFile();
  try {
    if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch (_) {}
  return [];
}

function writeLocalUsers(list) {
  const f = getLocalUsersFile();
  fs.writeFileSync(f, JSON.stringify(list, null, 2), 'utf8');
}

function getLocalBdFile(userId) {
  if (!userId || userId === 'local-default') return 'bd_leads.json';
  const safe = String(userId).replace(/[^A-Za-z0-9_-]/g, '_');
  return `bd_leads_${safe}.json`;
}

function readLocalJson(fileName, fallback) {
  const filePath = path.join(localDb.getDbDir(), fileName);
  try {
    if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (_) {}
  return typeof fallback === 'function' ? fallback() : fallback;
}

function writeLocalJson(fileName, data) {
  const filePath = path.join(localDb.getDbDir(), fileName);
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  return data;
}

module.exports = {
  isPostgres: usePostgres,
  derivePanFromGstin: localDb.derivePanFromGstin,
  isValidGstin: localDb.isValidGstin,
  isValidPan: localDb.isValidPan,

  // ---- Users & Auth ----
  async createUser({ name, email, password, role = 'Ops' }) {
    if (usePostgres()) return pgDb.createUser({ name, email, password, role });
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Full name is required.');
    if (!cleanEmail || !cleanEmail.includes('@')) throw new Error('Valid email is required.');
    if (!password || String(password).length < 6) throw new Error('Password must be at least 6 characters.');

    const users = readLocalUsers();
    if (users.some((u) => u.email === cleanEmail)) {
      throw new Error('An account with this email already exists.');
    }
    const user = {
      id: `USR-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      name: cleanName,
      email: cleanEmail,
      passwordHash: hashPassword(password),
      role: 'Ops',
      createdAt: new Date().toISOString(),
    };
    users.push(user);
    writeLocalUsers(users);
    return { id: user.id, name: user.name, email: user.email, role: user.role, createdAt: user.createdAt };
  },

  async authenticateUser({ email, password }) {
    if (usePostgres()) return pgDb.authenticateUser({ email, password });
    const cleanEmail = String(email || '').trim().toLowerCase();
    const users = readLocalUsers();
    const found = users.find((u) => u.email === cleanEmail);
    if (!found || !verifyPassword(password, found.passwordHash)) {
      throw new Error('Invalid email or password.');
    }
    return { id: found.id, name: found.name, email: found.email, role: found.role, createdAt: found.createdAt };
  },

  async getUserById(userId) {
    if (usePostgres()) return pgDb.getUserById(userId);
    if (userId === 'local-default') {
      return { id: 'local-default', name: 'Ops User', email: 'ops@local', role: 'Ops' };
    }
    const found = readLocalUsers().find((u) => u.id === userId);
    if (!found) return null;
    return { id: found.id, name: found.name, email: found.email, role: found.role, createdAt: found.createdAt };
  },

  // ---- Config / Types / Matrix ----
  async getConfig() {
    if (usePostgres()) return pgDb.getConfig();
    const cfg = localDb.getConfig();
    if (process.env.GSTZEN_TOKEN && !cfg.gstzenToken) cfg.gstzenToken = process.env.GSTZEN_TOKEN;
    return cfg;
  },

  async saveConfig(patch) {
    if (usePostgres()) return pgDb.saveConfig(patch);
    return localDb.saveConfig(patch);
  },

  async getRegistrationTypes() {
    if (usePostgres()) return pgDb.getRegistrationTypes();
    return localDb.getRegistrationTypes();
  },

  async getEligibilityMatrix() {
    if (usePostgres()) return pgDb.getEligibilityMatrix();
    return localDb.getEligibilityMatrix();
  },

  // ---- CPCB Master Base ----
  async ensureBaseExcelLoaded() {
    if (usePostgres()) return pgDb.ensureBaseExcelLoaded();
    return localDb.ensureBaseExcelLoaded();
  },

  async importBaseExcelFile(filePath, opts) {
    if (usePostgres()) return pgDb.importBaseExcelFile(filePath, opts);
    return localDb.importBaseExcelFile(filePath, opts);
  },

  async getBaseMeta() {
    if (usePostgres()) return pgDb.getBaseMeta();
    return localDb.getBaseMeta();
  },

  async bulkLookupBase(gstins = [], pans = []) {
    if (usePostgres()) return pgDb.bulkLookupBase(gstins, pans);
    localDb.ensureBaseExcelLoaded();
    const byGstin = new Map();
    const byPan = new Map();
    for (const g of new Set(gstins.filter(Boolean))) {
      const recs = localDb.lookupBaseByGstin(g);
      if (recs.length) byGstin.set(String(g).trim().toUpperCase(), recs);
    }
    for (const p of new Set(pans.filter(Boolean))) {
      const recs = localDb.lookupBaseByPan(p);
      if (recs.length) byPan.set(String(p).trim().toUpperCase(), recs);
    }
    return { byGstin, byPan };
  },

  async searchBaseRecords(query = '', limit = 100) {
    if (usePostgres()) return pgDb.searchBaseRecords(query, limit);
    return localDb.searchBaseRecords(query, limit);
  },

  // ---- Party Master Cache ----
  async getPartyMasterMap(keys = null) {
    if (usePostgres()) return pgDb.getPartyMasterMap(keys);
    return localDb.getPartyMaster();
  },

  async savePartyMasterEntries(entriesMap) {
    if (usePostgres()) return pgDb.savePartyMasterEntries(entriesMap);
    const current = localDb.getPartyMaster();
    Object.assign(current, entriesMap);
    return localDb.savePartyMaster(current);
  },

  async queryCheckedParties(query = '', limit = 150) {
    if (usePostgres()) return pgDb.queryCheckedParties(query, limit);
    const master = localDb.getPartyMaster();
    const q = String(query || '').trim().toLowerCase();
    const list = Object.values(master);
    const filtered = q
      ? list.filter((p) => {
          const name = (p.gstDetails?.legalName || p.clientContactLatest?.partyName || '').toLowerCase();
          return (
            (p.gstin || '').toLowerCase().includes(q) ||
            (p.pan || '').toLowerCase().includes(q) ||
            name.includes(q)
          );
        })
      : list;
    return { total: list.length, items: filtered.slice(0, limit) };
  },

  // ---- Client Entities (User-Scoped) ----
  async getClientEntities(userId = 'local-default') {
    if (usePostgres()) return pgDb.getClientEntities(userId);
    return localDb
      .getClientEntities()
      .filter((e) => (e.userId || 'local-default') === userId);
  },

  async createClientEntity(userId = 'local-default', userName = 'Ops User', payload) {
    if (usePostgres()) return pgDb.createClientEntity(userId, userName, payload);
    const all = localDb.getClientEntities();
    const userEntities = all.filter((e) => (e.userId || 'local-default') === userId);
    const cleanGstin = String(payload.gstin || '').trim().toUpperCase();
    const cleanPan = String(payload.pan || '').trim().toUpperCase() || localDb.derivePanFromGstin(cleanGstin);
    const fy = String(payload.financialYear || '2026-27').trim();
    const fyMatch = fy.match(/(\d{2})[-/]?(\d{2})$/);
    const fyShort = fyMatch ? `${fyMatch[1]}${fyMatch[2]}` : fy.replace(/[^0-9]/g, '').slice(-4).padStart(4, '0');
    const prefix = `CSS${fyShort}`;
    let maxSeq = 0;
    for (const e of userEntities) {
      if (e.financialYear === fy) {
        const m = String(e.internalRefNo || '').match(/(\d{4})$/);
        if (m) maxSeq = Math.max(maxSeq, Number(m[1]));
      }
    }
    const entity = {
      id: `ENT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      userId,
      internalRefNo: `${prefix}${String(maxSeq + 1).padStart(4, '0')}`,
      name: String(payload.name || '').trim(),
      gstin: cleanGstin,
      pan: cleanPan,
      financialYear: fy,
      registrationTypes: Array.isArray(payload.registrationTypes) ? payload.registrationTypes : [],
      notes: String(payload.notes || '').trim(),
      createdBy: userName || 'Ops User',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    all.unshift(entity);
    writeLocalJson('client_entities.json', all);
    localDb.appendAuditLog('CLIENT_ENTITY_CREATED', entity.internalRefNo, { userId, name: entity.name });
    return entity;
  },

  async updateClientEntity(userId = 'local-default', id, patch, userName = 'Ops User') {
    if (usePostgres()) return pgDb.updateClientEntity(userId, id, patch, userName);
    const all = localDb.getClientEntities();
    const idx = all.findIndex((e) => e.id === id && (e.userId || 'local-default') === userId);
    if (idx === -1) throw new Error('Client entity not found');
    const updated = localDb.updateClientEntity(id, patch);
    return updated;
  },

  // ---- Check Runs (User-Scoped) ----
  async getCheckRuns(userId = 'local-default', entityId = null) {
    if (usePostgres()) return pgDb.getCheckRuns(userId, entityId);
    const entities = await this.getClientEntities(userId);
    const allowedEntityIds = new Set(entities.map((e) => e.id));
    return localDb
      .getCheckRuns(entityId)
      .filter((r) => (r.userId ? r.userId === userId : allowedEntityIds.has(r.entityId)));
  },

  async saveCheckRun(userId = 'local-default', runSummary, fullPayload) {
    if (usePostgres()) return pgDb.saveCheckRun(userId, runSummary, fullPayload);
    const s = { ...runSummary, userId };
    const p = { ...fullPayload, userId };
    return localDb.saveCheckRun(s, p);
  },

  async getCheckRunDetail(userId = 'local-default', runId) {
    if (usePostgres()) return pgDb.getCheckRunDetail(userId, runId);
    const detail = localDb.getCheckRunDetail(runId);
    if (!detail) return null;
    if (detail.userId && detail.userId !== userId) return null;
    if (!detail.userId && userId !== 'local-default') {
      const entities = await this.getClientEntities(userId);
      if (!entities.some((e) => e.id === detail.entityId)) return null;
    }
    return detail;
  },

  async deleteCheckRun(userId = 'local-default', runId) {
    if (usePostgres()) return pgDb.deleteCheckRun(userId, runId);
    const detail = await this.getCheckRunDetail(userId, runId);
    if (!detail) return false;
    return localDb.deleteCheckRun(runId);
  },

  // ---- BD Leads (User-Scoped) ----
  async getBdLeads(userId = 'local-default') {
    if (usePostgres()) return pgDb.getBdLeads(userId);
    return readLocalJson(getLocalBdFile(userId), {});
  },

  async saveBdLeads(userId = 'local-default', leadsMap) {
    if (usePostgres()) return pgDb.saveBdLeads(userId, leadsMap);
    return writeLocalJson(getLocalBdFile(userId), leadsMap);
  },

  // ---- Audit ----
  async appendAuditLog(userId, action, target, details = {}, userName = 'Ops User') {
    if (usePostgres()) return pgDb.appendAuditLog(userId, action, target, details, userName);
    return localDb.appendAuditLog(action, target, { userId, userName, ...details });
  },
};
