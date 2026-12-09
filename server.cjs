const express = require('express');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

// Load .env cleanly if present (without overriding host platform env vars like Render/Neon)
try {
  const envFile = path.join(__dirname, '.env');
  if (fs.existsSync(envFile)) {
    const lines = fs.readFileSync(envFile, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const k = trimmed.slice(0, eq).trim();
      let v = trimmed.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      if (k && process.env[k] === undefined) process.env[k] = v;
    }
  }
} catch (_) {}

const store = require('./electron/store.cjs');
const { getAllowedTransactionTypes } = require('./electron/eligibility.cjs');
const {
  parseUploadedFile,
  reparseSheetWithHeaderRow,
  redetectMappingForSheet,
} = require('./electron/excelParser.cjs');
const {
  runCheckForEntity,
  recheckRunRows,
  updateRunRowConfirmation,
  clearTransactionFromRun,
} = require('./electron/checkEngine.cjs');
const {
  suggestClientReportFileName,
  writeClientReportExcel,
  writeBdLeadsExcel,
  writeOriginalOrderExcel,
  writeClientConfirmationExcel,
} = require('./electron/excelExporter.cjs');

const PORT = Number(process.env.PORT) || 3000;
const AUTH_SECRET =
  process.env.AUTH_SECRET ||
  process.env.DATABASE_URL ||
  'climeto-epr-utility-local-secret-key';
const COOKIE_NAME = 'climeto_session';
const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '50mb' }));

// ========================
// Stateless Signed Cookie Auth
// ========================
function signToken(payloadObj) {
  const data = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto.createHmac('sha256', AUTH_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', AUTH_SECRET).update(data).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!parsed?.uid || (parsed.exp && Date.now() > parsed.exp)) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function setAuthCookie(req, res, user) {
  const token = signToken({
    uid: user.id,
    exp: Date.now() + TOKEN_TTL_MS,
  });
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: Boolean(isHttps),
    maxAge: TOKEN_TTL_MS,
    path: '/',
  });
  return token;
}

function clearAuthCookie(res) {
  res.clearCookie(COOKIE_NAME, { path: '/' });
}

async function resolveRequestUser(req) {
  const cookies = parseCookies(req);
  const bearer = (req.headers.authorization || '').startsWith('Bearer ')
    ? req.headers.authorization.slice(7).trim()
    : '';
  const token = cookies[COOKIE_NAME] || bearer;
  const decoded = verifyToken(token);
  if (!decoded?.uid) return null;
  return store.getUserById(decoded.uid);
}

async function requireAuth(req, res, next) {
  try {
    const user = await resolveRequestUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: 'Authentication required. Please log in.' });
    }
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

// ========================
// SSE Event Stream (User-scoped for check:progress, Global for base:loaded)
// ========================
const sseClients = new Map(); // res -> userId

function broadcastEvent(eventName, data, targetUserId = null) {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const [res, clientUid] of sseClients.entries()) {
    if (targetUserId && clientUid !== targetUserId) continue;
    try {
      res.write(payload);
    } catch (_) {
      sseClients.delete(res);
    }
  }
}

app.get('/api/events', async (req, res) => {
  const user = await resolveRequestUser(req).catch(() => null);
  if (!user) return res.status(401).end();

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write('event: connected\ndata: {"ok":true}\n\n');

  sseClients.set(res, user.id);
  const keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch (_) {
      clearInterval(keepAlive);
      sseClients.delete(res);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(keepAlive);
    sseClients.delete(res);
  });
});

// ========================
// Auth Routes
// ========================
app.get('/api/auth/me', async (req, res, next) => {
  try {
    const user = await resolveRequestUser(req);
    res.json({ user: user || null });
  } catch (err) {
    next(err);
  }
});

app.post('/api/auth/register', async (req, res, next) => {
  try {
    const { name, email, password } = req.body || {};
    const user = await store.createUser({ name, email, password, role: 'Ops' });
    setAuthCookie(req, res, user);
    await store.appendAuditLog(user.id, 'USER_REGISTERED', user.email, {}, user.name);
    res.json({ success: true, user });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post('/api/auth/login', async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    const user = await store.authenticateUser({ email, password });
    setAuthCookie(req, res, user);
    await store.appendAuditLog(user.id, 'USER_LOGGED_IN', user.email, {}, user.name);
    res.json({ success: true, user });
  } catch (err) {
    res.status(401).json({ success: false, error: err.message });
  }
});

app.post('/api/auth/logout', (req, res) => {
  clearAuthCookie(res);
  res.json({ success: true });
});

// ========================
// Health & Bootstrap
// ========================
app.get('/api/health', async (_, res) => {
  try {
    const meta = await store.getBaseMeta();
    res.json({
      ok: true,
      mode: 'web',
      database: store.isPostgres() ? 'neon-postgres' : 'local-json',
      baseRows: meta?.totalRows || 0,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/bootstrap', requireAuth, async (req, res, next) => {
  try {
    const [config, baseMeta, registrationTypes, eligibilityMatrix, partyMap, bdLeads] =
      await Promise.all([
        store.getConfig(),
        store.getBaseMeta(),
        store.getRegistrationTypes(),
        store.getEligibilityMatrix(),
        store.getPartyMasterMap(),
        store.getBdLeads(req.user.id),
      ]);

    const userConfig = {
      ...config,
      currentUser: { id: req.user.id, name: req.user.name, email: req.user.email, role: 'Ops' },
    };

    res.json({
      config: userConfig,
      baseMeta,
      registrationTypes,
      eligibilityMatrix,
      sessionInfo: { loggedIn: true, mode: 'web', database: store.isPostgres() ? 'neon-postgres' : 'local-json' },
      partyMasterCount: Object.keys(partyMap || {}).length,
      bdLeadsCount: Object.values(bdLeads || {}).filter((l) => l.status !== 'Closed').length,
      user: req.user,
    });
  } catch (err) {
    next(err);
  }
});

app.post('/api/switch-user', requireAuth, async (req, res) => {
  res.json({
    currentUser: { id: req.user.id, name: req.user.name, email: req.user.email, role: 'Ops' },
  });
});

// ========================
// Master DB & Base Excel (Shared)
// ========================
app.get('/api/master/base-meta', requireAuth, async (_, res, next) => {
  try {
    res.json(await store.getBaseMeta());
  } catch (err) {
    next(err);
  }
});

app.post('/api/master/import-base', requireAuth, async (req, res, next) => {
  let tmpDir = null;
  try {
    const { fileName, base64Data } = req.body || {};
    if (!base64Data) {
      return res.status(400).json({ success: false, error: 'Missing Excel file data.' });
    }
    const safeBaseName = path.basename(String(fileName || 'Base_Excel.xlsx')).replace(/[^A-Za-z0-9._-]/g, '_');
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpcb-base-'));
    const tmpPath = path.join(tmpDir, safeBaseName);
    fs.writeFileSync(tmpPath, Buffer.from(base64Data, 'base64'));
    const meta = await store.importBaseExcelFile(tmpPath, { isInitialSeed: false });
    await store.appendAuditLog(req.user.id, 'BASE_EXCEL_IMPORTED', meta.sourceFile, { totalRows: meta.totalRows }, req.user.name);
    broadcastEvent('base:loaded', meta);
    res.json({ success: true, meta });
  } catch (err) {
    next(err);
  } finally {
    if (tmpDir && fs.existsSync(tmpDir)) {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  }
});

app.get('/api/master/search-base', requireAuth, async (req, res, next) => {
  try {
    const q = String(req.query.q || '');
    const limit = Number(req.query.limit) || 100;
    res.json(await store.searchBaseRecords(q, limit));
  } catch (err) {
    next(err);
  }
});

app.get('/api/master/checked-parties', requireAuth, async (req, res, next) => {
  try {
    const q = String(req.query.q || '');
    const limit = Number(req.query.limit) || 150;
    res.json(await store.queryCheckedParties(q, limit));
  } catch (err) {
    next(err);
  }
});

// ========================
// Client Entities (User-Scoped)
// ========================
app.get('/api/entities', requireAuth, async (req, res, next) => {
  try {
    const [entities, runs] = await Promise.all([
      store.getClientEntities(req.user.id),
      store.getCheckRuns(req.user.id),
    ]);
    res.json(
      entities.map((ent) => {
        const entRuns = runs.filter((r) => r.entityId === ent.id);
        return {
          ...ent,
          runsCount: entRuns.length,
          latestRun: entRuns[0] || null,
        };
      })
    );
  } catch (err) {
    next(err);
  }
});

app.post('/api/entities', requireAuth, async (req, res, next) => {
  try {
    res.json(await store.createClientEntity(req.user.id, req.user.name, req.body));
  } catch (err) {
    next(err);
  }
});

app.put('/api/entities/:id', requireAuth, async (req, res, next) => {
  try {
    res.json(await store.updateClientEntity(req.user.id, req.params.id, req.body, req.user.name));
  } catch (err) {
    next(err);
  }
});

app.post('/api/entities/allowed-tx-types', requireAuth, (req, res, next) => {
  try {
    res.json(getAllowedTransactionTypes(req.body?.clientTypes || []));
  } catch (err) {
    next(err);
  }
});

// ========================
// Upload, Mapping & Checks (User-Scoped)
// ========================
app.post('/api/upload/parse', requireAuth, async (req, res, next) => {
  try {
    const filesPayload = req.body?.files || [];
    const parsedSheets = [];
    const errors = [];
    for (const f of filesPayload) {
      const result = parseUploadedFile({ fileName: f.fileName, base64Data: f.base64Data });
      if (result.success) parsedSheets.push(...result.sheets);
      else errors.push(result.error);
    }
    if (parsedSheets.length > 0) {
      await store.appendAuditLog(
        req.user.id,
        'FILES_UPLOADED',
        `${filesPayload.length} file(s)`,
        { files: filesPayload.map((f) => f.fileName), sheetsFound: parsedSheets.length },
        req.user.name
      );
    }
    res.json({ sheets: parsedSheets, errors });
  } catch (err) {
    next(err);
  }
});

app.post('/api/upload/reparse-header', requireAuth, (req, res, next) => {
  try {
    const { sheetId, headerRowIndex, transactionType = null } = req.body || {};
    res.json(reparseSheetWithHeaderRow(sheetId, Number(headerRowIndex) || 0, transactionType));
  } catch (err) {
    next(err);
  }
});

app.post('/api/upload/redetect-mapping', requireAuth, (req, res, next) => {
  try {
    const { sheetId, transactionType = null, headerRowIndex = null } = req.body || {};
    res.json(
      redetectMappingForSheet(
        sheetId,
        transactionType,
        headerRowIndex === null || headerRowIndex === undefined ? null : Number(headerRowIndex)
      )
    );
  } catch (err) {
    next(err);
  }
});

app.post('/api/checks/run', requireAuth, async (req, res, next) => {
  try {
    const result = await runCheckForEntity(
      { ...req.body, userId: req.user.id, userName: req.user.name },
      (prog) => {
        broadcastEvent('check:progress', prog, req.user.id);
      }
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.get('/api/checks/entity/:entityId', requireAuth, async (req, res, next) => {
  try {
    res.json(await store.getCheckRuns(req.user.id, req.params.entityId));
  } catch (err) {
    next(err);
  }
});

app.get('/api/checks/run/:runId', requireAuth, async (req, res, next) => {
  try {
    const detail = await store.getCheckRunDetail(req.user.id, req.params.runId);
    if (!detail) return res.status(404).json({ error: 'Check run not found' });
    res.json(detail);
  } catch (err) {
    next(err);
  }
});

app.delete('/api/checks/run/:runId', requireAuth, async (req, res, next) => {
  try {
    res.json(await store.deleteCheckRun(req.user.id, req.params.runId));
  } catch (err) {
    next(err);
  }
});

app.post('/api/checks/run/:runId/clear-tx', requireAuth, async (req, res, next) => {
  try {
    res.json(
      await clearTransactionFromRun(req.params.runId, req.body?.transactionType, {
        userId: req.user.id,
        userName: req.user.name,
      })
    );
  } catch (err) {
    next(err);
  }
});

app.post('/api/checks/run/:runId/retry-failed', requireAuth, async (req, res, next) => {
  try {
    res.json(
      await recheckRunRows(req.params.runId, {
        userId: req.user.id,
        userName: req.user.name,
        onlyFailed: true,
        forceRefresh: true,
      })
    );
  } catch (err) {
    next(err);
  }
});

app.post('/api/checks/run/:runId/force-refresh', requireAuth, async (req, res, next) => {
  try {
    res.json(
      await recheckRunRows(req.params.runId, {
        userId: req.user.id,
        userName: req.user.name,
        rowIds: req.body?.rowIds,
        onlyFailed: false,
        forceRefresh: true,
      })
    );
  } catch (err) {
    next(err);
  }
});

app.post('/api/checks/run/:runId/confirmation', requireAuth, async (req, res, next) => {
  try {
    res.json(
      await updateRunRowConfirmation(req.params.runId, {
        ...req.body,
        userId: req.user.id,
        userName: req.user.name,
      })
    );
  } catch (err) {
    next(err);
  }
});

async function streamTempExcel(res, fileName, writerFn) {
  const tmpPath = path.join(os.tmpdir(), `cpcb_export_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.xlsx`);
  await writerFn(tmpPath);
  res.download(tmpPath, fileName, () => {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_) {}
  });
}

app.get('/api/checks/run/:runId/export-client', requireAuth, async (req, res, next) => {
  try {
    const run = await store.getCheckRunDetail(req.user.id, req.params.runId);
    if (!run) return res.status(404).json({ success: false, error: 'Check run not found' });
    const rawTx = String(req.query.tx || '').trim();
    const transactionType = rawTx === 'Purchase' || rawTx === 'Sales' ? rawTx : null;
    const fileName = suggestClientReportFileName(run, transactionType);
    await streamTempExcel(res, fileName, (tmpPath) =>
      writeClientReportExcel(run, tmpPath, { transactionType })
    );
    await store.appendAuditLog(req.user.id, 'CLIENT_REPORT_EXPORTED', run.internalRefNo, { runId: req.params.runId, transactionType }, req.user.name);
  } catch (err) {
    next(err);
  }
});

// ========================
// BD Leads (User-Scoped)
// ========================
app.get('/api/bd/leads', requireAuth, async (req, res, next) => {
  try {
    const [leadsObj, cfg] = await Promise.all([
      store.getBdLeads(req.user.id),
      store.getConfig(),
    ]);
    const leads = Object.values(leadsObj || {});
    const showClientNames = Boolean(cfg.flags?.showClientNamesInBdView);
    res.json(
      leads
        .sort(
          (a, b) =>
            (b.seenDatasetCount || 1) - (a.seenDatasetCount || 1) ||
            String(b.lastVerifiedAt).localeCompare(String(a.lastVerifiedAt))
        )
        .map((l) => (showClientNames ? l : { ...l, seenClients: undefined }))
    );
  } catch (err) {
    next(err);
  }
});

app.put('/api/bd/leads/:leadKey', requireAuth, async (req, res, next) => {
  try {
    const leadKey = decodeURIComponent(req.params.leadKey);
    const { status, remarks } = req.body || {};
    const leads = await store.getBdLeads(req.user.id);
    if (!leads[leadKey]) return res.status(404).json({ error: 'Lead not found' });
    const now = new Date().toISOString();
    leads[leadKey] = {
      ...leads[leadKey],
      status,
      remarks: remarks !== undefined ? remarks : leads[leadKey].remarks,
      sharedAt: status === 'Shared with BD / Pushed to CRM' ? leads[leadKey].sharedAt || now : leads[leadKey].sharedAt,
      closedAt: status === 'Closed' ? now : leads[leadKey].closedAt,
    };
    await store.saveBdLeads(req.user.id, leads);
    await store.appendAuditLog(req.user.id, 'BD_LEAD_UPDATED', leadKey, { status }, req.user.name);
    res.json(leads[leadKey]);
  } catch (err) {
    next(err);
  }
});

app.post('/api/bd/export', requireAuth, async (req, res, next) => {
  try {
    const { onlyNew = false, markAsShared = true } = req.body || {};
    const [leadsObj, cfg] = await Promise.all([
      store.getBdLeads(req.user.id),
      store.getConfig(),
    ]);
    const allLeads = Object.values(leadsObj || {});
    const showClientNames = Boolean(cfg.flags?.showClientNamesInBdView);
    const toExport = allLeads.filter((l) => (onlyNew ? l.status === 'New' : l.status !== 'Closed'));
    if (toExport.length === 0) {
      return res.status(400).json({ success: false, error: 'No matching BD leads to export.' });
    }
    const fileName = `Climeto_BD_Leads_${new Date().toISOString().slice(0, 10)}.xlsx`;
    await streamTempExcel(res, fileName, (tmpPath) =>
      writeBdLeadsExcel(toExport, tmpPath, { showClientNames })
    );
    if (markAsShared) {
      const now = new Date().toISOString();
      for (const l of toExport) {
        if (leadsObj[l.key] && leadsObj[l.key].status === 'New') {
          leadsObj[l.key].status = 'Shared with BD / Pushed to CRM';
          leadsObj[l.key].sharedAt = now;
        }
      }
      await store.saveBdLeads(req.user.id, leadsObj);
    }
    await store.appendAuditLog(req.user.id, 'BD_LEADS_EXPORTED', `${toExport.length} leads`, { onlyNew, markAsShared }, req.user.name);
  } catch (err) {
    next(err);
  }
});

// ========================
// Static React Frontend (dist/)
// ========================
const distDir = path.join(__dirname, 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

// Global JSON Error Handler
app.use((err, req, res, _next) => {
  console.error('[API Error]', req.method, req.path, err);
  const status = Number(err.statusCode) || 500;
  res.status(status).json({ success: false, error: err.message || 'Internal server error' });
});

// Startup
app.listen(PORT, () => {
  console.log(`\nClimeto EPR Utility Web Server running on http://localhost:${PORT}`);
  console.log(`Database Mode: ${store.isPostgres() ? 'Neon PostgreSQL (DATABASE_URL)' : 'Local JSON Store'}`);
  setTimeout(async () => {
    try {
      await store.ensureBaseExcelLoaded();
      const meta = await store.getBaseMeta();
      console.log(`Base Excel ready: ${meta?.totalRows || 0} rows`);
      broadcastEvent('base:loaded', meta);
    } catch (err) {
      console.error('Base Excel preload warning:', err.message);
    }
  }, 100);
});
