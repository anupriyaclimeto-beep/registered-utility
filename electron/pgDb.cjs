const { Pool } = require('pg');
const crypto = require('crypto');
const xlsx = require('xlsx');
const path = require('path');
const fs = require('fs');
const {
  REGISTRATION_TYPES,
  buildDefaultEligibilityMatrix,
  normalizeRegistrationType,
} = require('./eligibility.cjs');

let pool = null;
let initPromise = null;
let seedingPromise = null;

function isConfigured() {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim());
}

function getPool() {
  if (!pool) {
    const connStr = process.env.DATABASE_URL;
    const isLocal =
      connStr.includes('localhost') ||
      connStr.includes('127.0.0.1') ||
      connStr.includes('sslmode=disable');
    pool = new Pool({
      connectionString: connStr,
      ssl: isLocal ? false : { rejectUnauthorized: false },
      max: 10,
      idleTimeoutMillis: 30000,
    });
  }
  return pool;
}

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

function derivePanFromGstin(gstin) {
  const clean = String(gstin || '').trim().toUpperCase();
  if (/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(clean)) {
    return clean.slice(2, 12);
  }
  return '';
}

function isValidGstin(gstin) {
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(
    String(gstin || '').trim().toUpperCase()
  );
}

function isValidPan(pan) {
  return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(String(pan || '').trim().toUpperCase());
}

function parseExcelRowsToBaseRecords(rows) {
  const records = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const rawType =
      r.fetched_entity_type ||
      r['Entity Type'] ||
      r.entityType ||
      r.entity_type ||
      r.registration_type ||
      '';
    const regType = normalizeRegistrationType(rawType);
    const gstin = String(r.company_gst || r.gstin || r['GSTIN'] || r['GST'] || '')
      .trim()
      .toUpperCase();
    const pan =
      derivePanFromGstin(gstin) ||
      String(r.pan || r['PAN'] || '')
        .trim()
        .toUpperCase();
    const regNumber = String(
      r.registration_number ||
        r['Registration Number'] ||
        r['Registration / Application No'] ||
        r.applicationNo ||
        ''
    ).trim();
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

async function initSchema() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const p = getPool();
    await p.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'Ops',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS app_kv (
        key TEXT PRIMARY KEY,
        value JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS cpcb_base_records (
        reg_key TEXT PRIMARY KEY,
        gstin TEXT NOT NULL DEFAULT '',
        pan TEXT NOT NULL DEFAULT '',
        reg_type TEXT NOT NULL DEFAULT '',
        reg_number TEXT NOT NULL DEFAULT '',
        legal_name TEXT NOT NULL DEFAULT '',
        state TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        mobile TEXT NOT NULL DEFAULT '',
        entity_id TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_cpcb_base_gstin ON cpcb_base_records (gstin);
      CREATE INDEX IF NOT EXISTS idx_cpcb_base_pan ON cpcb_base_records (pan);

      CREATE TABLE IF NOT EXISTS party_master (
        key TEXT PRIMARY KEY,
        gstin TEXT NOT NULL DEFAULT '',
        pan TEXT NOT NULL DEFAULT '',
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS client_entities (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        internal_ref_no TEXT NOT NULL,
        name TEXT NOT NULL,
        gstin TEXT NOT NULL DEFAULT '',
        pan TEXT NOT NULL DEFAULT '',
        financial_year TEXT NOT NULL DEFAULT '2026-27',
        registration_types JSONB NOT NULL DEFAULT '[]',
        notes TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL DEFAULT 'Ops User',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_client_entities_user ON client_entities (user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS check_runs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        entity_id TEXT NOT NULL REFERENCES client_entities(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        summary_json JSONB NOT NULL,
        payload_json JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_check_runs_user_entity ON check_runs (user_id, entity_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS bd_leads (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        lead_key TEXT NOT NULL,
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, lead_key)
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id SERIAL PRIMARY KEY,
        user_id TEXT,
        timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        action TEXT NOT NULL,
        user_name TEXT NOT NULL,
        role TEXT NOT NULL,
        target TEXT NOT NULL DEFAULT '',
        details JSONB NOT NULL DEFAULT '{}'
      );
    `);
  })();
  return initPromise;
}

// ========================
// Auth & Users
// ========================
async function createUser({ name, email, password, role = 'Ops' }) {
  await initSchema();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('Full name is required.');
  if (!cleanEmail || !cleanEmail.includes('@')) throw new Error('Valid email is required.');
  if (!password || String(password).length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }

  const existing = await getPool().query('SELECT id FROM users WHERE email = $1', [cleanEmail]);
  if (existing.rows.length > 0) {
    throw new Error('An account with this email already exists.');
  }

  const id = `USR-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const passwordHash = hashPassword(password);
  const res = await getPool().query(
    `INSERT INTO users (id, name, email, password_hash, role)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, name, email, role, created_at`,
    [id, cleanName, cleanEmail, passwordHash, role]
  );
  return res.rows[0];
}

async function authenticateUser({ email, password }) {
  await initSchema();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const res = await getPool().query(
    'SELECT id, name, email, password_hash, role, created_at FROM users WHERE email = $1',
    [cleanEmail]
  );
  const row = res.rows[0];
  if (!row || !verifyPassword(password, row.password_hash)) {
    throw new Error('Invalid email or password.');
  }
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    created_at: row.created_at,
  };
}

async function getUserById(id) {
  await initSchema();
  const res = await getPool().query(
    'SELECT id, name, email, role, created_at FROM users WHERE id = $1',
    [id]
  );
  return res.rows[0] || null;
}

// ========================
// KV Config, Registration Types & Matrix
// ========================
function getDefaultConfig() {
  return {
    thresholdDays: Number(process.env.THRESHOLD_DAYS) || 30,
    gstProvider: 'gstzen',
    gstzenApiUrl: process.env.GSTZEN_API_URL || 'https://my.gstzen.in/~gstzen/a/post-gstin-data/gstin-details/',
    gstzenToken: process.env.GSTZEN_TOKEN || '',
    gstApiUrl: process.env.GST_API_URL || 'https://epr.climeto.com/api/gst/details',
    gstApiToken: process.env.GST_API_TOKEN || '',
    gstApiTimeoutMs: 12000,
    gstBatchSize: 15,
    currentUser: { name: 'Ops User', role: 'Ops' },
    flags: {
      showClientNamesInBdView: false,
      enableWteWtoClients: false,
    },
  };
}

async function getKv(key, fallback) {
  await initSchema();
  const res = await getPool().query('SELECT value FROM app_kv WHERE key = $1', [key]);
  if (res.rows.length > 0) return res.rows[0].value;
  return typeof fallback === 'function' ? fallback() : fallback;
}

async function setKv(key, value) {
  await initSchema();
  await getPool().query(
    `INSERT INTO app_kv (key, value, updated_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [key, JSON.stringify(value)]
  );
  return value;
}

async function getConfig() {
  const def = getDefaultConfig();
  const saved = await getKv('config', null);
  const merged = saved ? { ...def, ...saved, flags: { ...def.flags, ...(saved.flags || {}) } } : def;
  // Always ensure env tokens are respected if configured on host
  if (process.env.GSTZEN_TOKEN && !merged.gstzenToken) merged.gstzenToken = process.env.GSTZEN_TOKEN;
  if (process.env.GSTZEN_API_URL && !saved?.gstzenApiUrl) merged.gstzenApiUrl = process.env.GSTZEN_API_URL;
  return merged;
}

async function saveConfig(patch) {
  const current = await getConfig();
  const next = {
    ...current,
    ...patch,
    flags: { ...current.flags, ...(patch.flags || {}) },
  };
  await setKv('config', next);
  return next;
}

async function getRegistrationTypes() {
  return getKv('registration_types', () => REGISTRATION_TYPES);
}

async function saveRegistrationTypes(types) {
  return setKv('registration_types', types);
}

async function getEligibilityMatrix() {
  const matrix = await getKv('eligibility_matrix', null);
  if (!matrix) {
    const fresh = buildDefaultEligibilityMatrix();
    fresh.__flags = { matrixRuleProducerPurchaseImporterUpdated: true };
    await setKv('eligibility_matrix', fresh);
    return fresh;
  }
  return matrix;
}

async function saveEligibilityMatrix(matrix) {
  return setKv('eligibility_matrix', matrix);
}

// ========================
// CPCB Base Records (Shared in Neon Postgres)
// ========================
async function importBaseExcelFile(filePath, { isInitialSeed = false } = {}) {
  await initSchema();
  const wb = xlsx.readFile(filePath);
  const allRows = [];
  for (const sheetName of wb.SheetNames) {
    const rows = xlsx.utils.sheet_to_json(wb.Sheets[sheetName], { defval: '' });
    allRows.push(...rows);
  }
  const newRecords = parseExcelRowsToBaseRecords(allRows);

  // Deduplicate by regKey so Postgres UNNEST upsert never hits duplicate-key within same batch
  const dedupedMap = new Map();
  for (const r of newRecords) {
    dedupedMap.set(r.regKey, r);
  }
  const uniqueRecords = Array.from(dedupedMap.values());

  const p = getPool();
  const client = await p.connect();
  try {
    await client.query('BEGIN');
    if (!isInitialSeed) {
      await client.query('TRUNCATE TABLE cpcb_base_records');
    }

    const CHUNK = 2000;
    for (let i = 0; i < uniqueRecords.length; i += CHUNK) {
      const slice = uniqueRecords.slice(i, i + CHUNK);
      await client.query(
        `INSERT INTO cpcb_base_records (reg_key, gstin, pan, reg_type, reg_number, legal_name, state, address, mobile, entity_id)
         SELECT * FROM UNNEST(
           $1::text[], $2::text[], $3::text[], $4::text[], $5::text[],
           $6::text[], $7::text[], $8::text[], $9::text[], $10::text[]
         )
         ON CONFLICT (reg_key) DO UPDATE SET
           gstin = EXCLUDED.gstin,
           pan = EXCLUDED.pan,
           reg_type = EXCLUDED.reg_type,
           reg_number = EXCLUDED.reg_number,
           legal_name = EXCLUDED.legal_name,
           state = EXCLUDED.state,
           address = EXCLUDED.address,
           mobile = EXCLUDED.mobile,
           entity_id = EXCLUDED.entity_id`,
        [
          slice.map((r) => r.regKey),
          slice.map((r) => r.gstin),
          slice.map((r) => r.pan),
          slice.map((r) => r.regType),
          slice.map((r) => r.regNumber),
          slice.map((r) => r.legalName),
          slice.map((r) => r.state),
          slice.map((r) => r.address),
          slice.map((r) => r.mobile),
          slice.map((r) => r.entityId),
        ]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  const gstinCounts = new Map();
  const typeCounts = {};
  for (const r of uniqueRecords) {
    if (r.gstin) gstinCounts.set(r.gstin, (gstinCounts.get(r.gstin) || 0) + 1);
    typeCounts[r.regType] = (typeCounts[r.regType] || 0) + 1;
  }
  const meta = {
    sourceFile: path.basename(filePath),
    importedAt: new Date().toISOString(),
    totalRows: uniqueRecords.length,
    uniqueGstins: gstinCounts.size,
    multiRegGstins: Array.from(gstinCounts.values()).filter((c) => c > 1).length,
    typeCounts,
  };
  await setKv('base_meta', meta);
  return meta;
}

async function ensureBaseExcelLoaded() {
  await initSchema();
  if (seedingPromise) return seedingPromise;
  const res = await getPool().query('SELECT COUNT(*)::int AS cnt FROM cpcb_base_records');
  if (res.rows[0]?.cnt > 0) return res.rows[0].cnt;

  const excelPath = getDefaultBaseExcelPath();
  if (!excelPath) return 0;

  seedingPromise = (async () => {
    try {
      const meta = await importBaseExcelFile(excelPath, { isInitialSeed: true });
      return meta.totalRows;
    } finally {
      seedingPromise = null;
    }
  })();
  return seedingPromise;
}

async function getBaseMeta() {
  await ensureBaseExcelLoaded();
  return getKv('base_meta', {
    sourceFile: 'Not loaded',
    importedAt: null,
    totalRows: 0,
    uniqueGstins: 0,
    multiRegGstins: 0,
    typeCounts: {},
  });
}

function mapDbBaseRow(row) {
  return {
    regKey: row.reg_key,
    gstin: row.gstin,
    pan: row.pan,
    regType: row.reg_type,
    regNumber: row.reg_number,
    legalName: row.legal_name,
    state: row.state,
    address: row.address,
    mobile: row.mobile,
    entityId: row.entity_id,
  };
}

async function bulkLookupBase(gstins = [], pans = []) {
  await ensureBaseExcelLoaded();
  const cleanGstins = Array.from(new Set(gstins.map((g) => String(g || '').trim().toUpperCase()).filter(Boolean)));
  const cleanPans = Array.from(new Set(pans.map((p) => String(p || '').trim().toUpperCase()).filter(Boolean)));

  const byGstin = new Map();
  const byPan = new Map();
  if (cleanGstins.length === 0 && cleanPans.length === 0) {
    return { byGstin, byPan };
  }

  const res = await getPool().query(
    `SELECT reg_key, gstin, pan, reg_type, reg_number, legal_name, state, address, mobile, entity_id
     FROM cpcb_base_records
     WHERE ($1::text[] <> '{}' AND gstin = ANY($1::text[]))
        OR ($2::text[] <> '{}' AND pan = ANY($2::text[]))`,
    [cleanGstins, cleanPans]
  );

  for (const raw of res.rows) {
    const rec = mapDbBaseRow(raw);
    if (rec.gstin) {
      if (!byGstin.has(rec.gstin)) byGstin.set(rec.gstin, []);
      byGstin.get(rec.gstin).push(rec);
    }
    if (rec.pan) {
      if (!byPan.has(rec.pan)) byPan.set(rec.pan, []);
      byPan.get(rec.pan).push(rec);
    }
  }
  return { byGstin, byPan };
}

async function searchBaseRecords(query = '', limit = 100) {
  await ensureBaseExcelLoaded();
  const q = String(query || '').trim();
  const lim = Math.min(500, Math.max(1, Number(limit) || 100));
  if (!q) {
    const res = await getPool().query(
      'SELECT reg_key, gstin, pan, reg_type, reg_number, legal_name, state, address, mobile, entity_id FROM cpcb_base_records LIMIT $1',
      [lim]
    );
    return res.rows.map(mapDbBaseRow);
  }
  const pat = `%${q}%`;
  const res = await getPool().query(
    `SELECT reg_key, gstin, pan, reg_type, reg_number, legal_name, state, address, mobile, entity_id
     FROM cpcb_base_records
     WHERE gstin ILIKE $1 OR pan ILIKE $1 OR legal_name ILIKE $1 OR reg_number ILIKE $1 OR reg_type ILIKE $1 OR state ILIKE $1
     LIMIT $2`,
    [pat, lim]
  );
  return res.rows.map(mapDbBaseRow);
}

// ========================
// Party Master (Shared Verified Cache)
// ========================
async function getPartyMasterMap(keys = null) {
  await initSchema();
  if (Array.isArray(keys)) {
    const clean = Array.from(new Set(keys.filter(Boolean)));
    if (clean.length === 0) return {};
    const res = await getPool().query(
      'SELECT key, data FROM party_master WHERE key = ANY($1::text[])',
      [clean]
    );
    const map = {};
    for (const r of res.rows) map[r.key] = r.data;
    return map;
  }
  const res = await getPool().query('SELECT key, data FROM party_master');
  const map = {};
  for (const r of res.rows) map[r.key] = r.data;
  return map;
}

async function savePartyMasterEntries(entriesMap) {
  await initSchema();
  const entries = Object.values(entriesMap || {}).filter((e) => e && e.key);
  if (entries.length === 0) return;

  const CHUNK = 500;
  for (let i = 0; i < entries.length; i += CHUNK) {
    const slice = entries.slice(i, i + CHUNK);
    await getPool().query(
      `INSERT INTO party_master (key, gstin, pan, data, updated_at)
       SELECT k, g, p, d::jsonb, NOW()
       FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[]) AS t(k, g, p, d)
       ON CONFLICT (key) DO UPDATE SET
         gstin = EXCLUDED.gstin,
         pan = EXCLUDED.pan,
         data = EXCLUDED.data,
         updated_at = NOW()`,
      [
        slice.map((e) => e.key),
        slice.map((e) => e.gstin || ''),
        slice.map((e) => e.pan || ''),
        slice.map((e) => JSON.stringify(e)),
      ]
    );
  }
}

async function queryCheckedParties(query = '', limit = 150) {
  await initSchema();
  const lim = Math.min(500, Math.max(1, Number(limit) || 150));
  const countRes = await getPool().query('SELECT COUNT(*)::int AS cnt FROM party_master');
  const total = countRes.rows[0]?.cnt || 0;
  const q = String(query || '').trim();
  if (!q) {
    const res = await getPool().query(
      'SELECT data FROM party_master ORDER BY updated_at DESC LIMIT $1',
      [lim]
    );
    return { total, items: res.rows.map((r) => r.data) };
  }
  const pat = `%${q}%`;
  const res = await getPool().query(
    `SELECT data FROM party_master
     WHERE gstin ILIKE $1
        OR pan ILIKE $1
        OR (data->'gstDetails'->>'legalName') ILIKE $1
        OR (data->'clientContactLatest'->>'partyName') ILIKE $1
     ORDER BY updated_at DESC
     LIMIT $2`,
    [pat, lim]
  );
  return { total, items: res.rows.map((r) => r.data) };
}

// ========================
// Client Entities (User-Scoped!)
// ========================
function mapEntityRow(row) {
  return {
    id: row.id,
    userId: row.user_id,
    internalRefNo: row.internal_ref_no,
    name: row.name,
    gstin: row.gstin,
    pan: row.pan,
    financialYear: row.financial_year,
    registrationTypes: row.registration_types || [],
    notes: row.notes || '',
    createdBy: row.created_by || 'Ops User',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function getClientEntities(userId) {
  await initSchema();
  const res = await getPool().query(
    `SELECT id, user_id, internal_ref_no, name, gstin, pan, financial_year, registration_types, notes, created_by, created_at, updated_at
     FROM client_entities
     WHERE user_id = $1
     ORDER BY created_at DESC`,
    [userId]
  );
  return res.rows.map(mapEntityRow);
}

async function createClientEntity(userId, userName, { name, gstin, pan, financialYear, registrationTypes, notes }) {
  await initSchema();
  const cleanGstin = String(gstin || '').trim().toUpperCase();
  const cleanPan = String(pan || '').trim().toUpperCase() || derivePanFromGstin(cleanGstin);
  const fy = String(financialYear || '2026-27').trim();
  const fyMatch = fy.match(/(\d{2})[-/]?(\d{2})$/);
  const fyShort = fyMatch ? `${fyMatch[1]}${fyMatch[2]}` : fy.replace(/[^0-9]/g, '').slice(-4).padStart(4, '0');
  const prefix = `CSS${fyShort}`;

  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const existingRes = await client.query(
      `SELECT internal_ref_no FROM client_entities WHERE user_id = $1 AND financial_year = $2`,
      [userId, fy]
    );
    let maxSeq = 0;
    for (const r of existingRes.rows) {
      const m = String(r.internal_ref_no || '').match(/(\d{4})$/);
      if (m) maxSeq = Math.max(maxSeq, Number(m[1]));
    }
    const nextSeq = maxSeq + 1;
    const internalRefNo = `${prefix}${String(nextSeq).padStart(4, '0')}`;
    const id = `ENT-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;

    const ins = await client.query(
      `INSERT INTO client_entities
         (id, user_id, internal_ref_no, name, gstin, pan, financial_year, registration_types, notes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
       RETURNING *`,
      [
        id,
        userId,
        internalRefNo,
        String(name || '').trim(),
        cleanGstin,
        cleanPan,
        fy,
        JSON.stringify(Array.isArray(registrationTypes) ? registrationTypes : []),
        String(notes || '').trim(),
        userName || 'Ops User',
      ]
    );
    await client.query('COMMIT');
    const created = mapEntityRow(ins.rows[0]);
    await appendAuditLog(userId, 'CLIENT_ENTITY_CREATED', created.internalRefNo, { name: created.name }, userName);
    return created;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function updateClientEntity(userId, id, patch, userName) {
  await initSchema();
  const res = await getPool().query(
    'SELECT * FROM client_entities WHERE id = $1 AND user_id = $2',
    [id, userId]
  );
  if (res.rows.length === 0) throw new Error('Client entity not found');
  const prev = mapEntityRow(res.rows[0]);

  const cleanGstin = patch.gstin !== undefined ? String(patch.gstin).trim().toUpperCase() : prev.gstin;
  const cleanPan =
    patch.pan !== undefined
      ? String(patch.pan).trim().toUpperCase() || derivePanFromGstin(cleanGstin)
      : prev.pan;

  const upd = await getPool().query(
    `UPDATE client_entities
     SET name = $1,
         gstin = $2,
         pan = $3,
         financial_year = $4,
         registration_types = $5::jsonb,
         notes = $6,
         updated_at = NOW()
     WHERE id = $7 AND user_id = $8
     RETURNING *`,
    [
      patch.name !== undefined ? String(patch.name).trim() : prev.name,
      cleanGstin,
      cleanPan,
      patch.financialYear !== undefined ? String(patch.financialYear).trim() : prev.financialYear,
      JSON.stringify(Array.isArray(patch.registrationTypes) ? patch.registrationTypes : prev.registrationTypes),
      patch.notes !== undefined ? String(patch.notes).trim() : prev.notes,
      id,
      userId,
    ]
  );
  const updated = mapEntityRow(upd.rows[0]);
  await appendAuditLog(userId, 'CLIENT_ENTITY_UPDATED', updated.internalRefNo, { name: updated.name }, userName);
  return updated;
}

// ========================
// Check Runs (User-Scoped!)
// ========================
async function getCheckRuns(userId, entityId = null) {
  await initSchema();
  const res = entityId
    ? await getPool().query(
        `SELECT summary_json FROM check_runs WHERE user_id = $1 AND entity_id = $2 ORDER BY created_at DESC`,
        [userId, entityId]
      )
    : await getPool().query(
        `SELECT summary_json FROM check_runs WHERE user_id = $1 ORDER BY created_at DESC`,
        [userId]
      );
  return res.rows.map((r) => r.summary_json);
}

async function saveCheckRun(userId, runSummary, fullPayload) {
  await initSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    // Keep only latest run per entity per user cleanly
    await client.query(
      'DELETE FROM check_runs WHERE user_id = $1 AND entity_id = $2',
      [userId, runSummary.entityId]
    );
    await client.query(
      `INSERT INTO check_runs (id, user_id, entity_id, created_at, summary_json, payload_json)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)`,
      [
        runSummary.id,
        userId,
        runSummary.entityId,
        runSummary.createdAt || new Date().toISOString(),
        JSON.stringify(runSummary),
        JSON.stringify(fullPayload),
      ]
    );
    await client.query('COMMIT');
    return runSummary;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function getCheckRunDetail(userId, runId) {
  await initSchema();
  const res = await getPool().query(
    'SELECT payload_json FROM check_runs WHERE id = $1 AND user_id = $2',
    [runId, userId]
  );
  return res.rows[0]?.payload_json || null;
}

async function deleteCheckRun(userId, runId) {
  await initSchema();
  await getPool().query('DELETE FROM check_runs WHERE id = $1 AND user_id = $2', [runId, userId]);
  await appendAuditLog(userId, 'CHECK_RUN_DELETED', runId, {}, 'Ops User');
  return true;
}

// ========================
// BD Leads (User-Scoped!)
// ========================
async function getBdLeads(userId) {
  await initSchema();
  const res = await getPool().query('SELECT lead_key, data FROM bd_leads WHERE user_id = $1', [userId]);
  const map = {};
  for (const r of res.rows) map[r.lead_key] = r.data;
  return map;
}

async function saveBdLeads(userId, leadsMap) {
  await initSchema();
  const entries = Object.entries(leadsMap || {});
  if (entries.length === 0) return;

  const CHUNK = 500;
  for (let i = 0; i < entries.length; i += CHUNK) {
    const slice = entries.slice(i, i + CHUNK);
    await getPool().query(
      `INSERT INTO bd_leads (user_id, lead_key, data, updated_at)
       SELECT $1, k, d::jsonb, NOW()
       FROM UNNEST($2::text[], $3::text[]) AS t(k, d)
       ON CONFLICT (user_id, lead_key) DO UPDATE SET
         data = EXCLUDED.data,
         updated_at = NOW()`,
      [
        userId,
        slice.map(([k]) => k),
        slice.map(([, v]) => JSON.stringify(v)),
      ]
    );
  }
}

// ========================
// Audit Logs
// ========================
async function appendAuditLog(userId, action, target, details = {}, userName = 'Ops User') {
  try {
    await initSchema();
    await getPool().query(
      `INSERT INTO audit_logs (user_id, action, user_name, role, target, details)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [userId || null, action, userName || 'Ops User', 'Ops', String(target || ''), JSON.stringify(details || {})]
    );
  } catch (err) {
    console.warn('Audit log write skipped:', err.message);
  }
}

async function getAuditLogs(userId = null, limit = 250) {
  await initSchema();
  const res = userId
    ? await getPool().query(
        'SELECT timestamp, action, user_name AS user, role, target, details FROM audit_logs WHERE user_id = $1 ORDER BY id DESC LIMIT $2',
        [userId, limit]
      )
    : await getPool().query(
        'SELECT timestamp, action, user_name AS user, role, target, details FROM audit_logs ORDER BY id DESC LIMIT $1',
        [limit]
      );
  return res.rows;
}

module.exports = {
  isConfigured,
  initSchema,
  derivePanFromGstin,
  isValidGstin,
  isValidPan,
  createUser,
  authenticateUser,
  getUserById,
  getConfig,
  saveConfig,
  getRegistrationTypes,
  saveRegistrationTypes,
  getEligibilityMatrix,
  saveEligibilityMatrix,
  importBaseExcelFile,
  ensureBaseExcelLoaded,
  getBaseMeta,
  bulkLookupBase,
  searchBaseRecords,
  getPartyMasterMap,
  savePartyMasterEntries,
  queryCheckedParties,
  getClientEntities,
  createClientEntity,
  updateClientEntity,
  getCheckRuns,
  saveCheckRun,
  getCheckRunDetail,
  deleteCheckRun,
  getBdLeads,
  saveBdLeads,
  appendAuditLog,
  getAuditLogs,
};
