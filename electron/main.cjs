const { app, BrowserWindow, ipcMain, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const db = require('./db.cjs');
const { getAllowedTransactionTypes } = require('./eligibility.cjs');
const { parseUploadedFile, reparseSheetWithHeaderRow, redetectMappingForSheet } = require('./excelParser.cjs');
const {
  runCheckForEntity,
  recheckRunRows,
  updateRunRowConfirmation,
  clearTransactionFromRun,
  quickCheckSheets,
} = require('./checkEngine.cjs');
const {
  suggestClientReportFileName,
  writeClientReportExcel,
  writeBdLeadsExcel,
  writeOriginalOrderExcel,
  writeClientConfirmationExcel,
} = require('./excelExporter.cjs');
const {
  openCpcbLoginWindow,
  loadSavedSession,
  getSessionInfo,
  clearSession,
} = require('./cpcbSessionManager.cjs');

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1100,
    minHeight: 700,
    title: 'Climeto Plastic EPR Party Registration Status Utility',
    backgroundColor: '#f8fafc',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false,
    },
  });

  const distHtml = path.join(__dirname, '..', 'dist', 'index.html');
  mainWindow.loadFile(distHtml);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function ensureDailyAutoBackup() {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const existing = db.listBackups();
    const hasToday = existing.some((b) => b.name.startsWith(today));
    if (!hasToday && db.getClientEntities().length > 0) {
      db.createBackup('auto-daily');
    }
  } catch (e) {
    console.warn('Daily auto-backup notice:', e.message);
  }
}

app.whenReady().then(() => {
  loadSavedSession();
  createWindow();

  setTimeout(() => {
    try {
      db.ensureBaseExcelLoaded();
      ensureDailyAutoBackup();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('base:loaded', db.getBaseMeta());
      }
    } catch (e) {
      console.error('Error loading base Excel:', e.message);
    }
  }, 150);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

function requireAdmin() {
  const cfg = db.getConfig();
  if (cfg.currentUser?.role !== 'Admin') {
    throw new Error('Admin role required for this action.');
  }
}

// ========================
// Config, User & Audit
// ========================

ipcMain.handle('app:getBootstrap', async () => {
  let config = db.getConfig();
  if (config.currentUser?.role !== 'Ops') {
    config = db.saveConfig({ currentUser: { name: 'Ops User', role: 'Ops' } });
  }
  const baseMeta = db.getBaseMeta();
  const registrationTypes = db.getRegistrationTypes();
  const eligibilityMatrix = db.getEligibilityMatrix();
  const sessionInfo = getSessionInfo();
  const partyMasterCount = Object.keys(db.getPartyMaster()).length;
  const bdLeadsCount = Object.values(db.getBdLeads()).filter((l) => l.status !== 'Closed').length;
  return {
    config,
    baseMeta,
    registrationTypes,
    eligibilityMatrix,
    sessionInfo,
    partyMasterCount,
    bdLeadsCount,
  };
});

ipcMain.handle('app:switchUser', async (_, user) => {
  const updated = db.saveConfig({
    currentUser: {
      name: String(user?.name || 'Ops User').trim() || 'Ops User',
      role: 'Ops',
    },
  });
  db.appendAuditLog('USER_SWITCHED', updated.currentUser.name, { role: updated.currentUser.role });
  return updated;
});

ipcMain.handle('admin:saveConfig', async (_, patch) => {
  requireAdmin();
  const updated = db.saveConfig(patch);
  db.appendAuditLog('CONFIG_UPDATED', 'config', {
    thresholdDays: updated.thresholdDays,
    flags: updated.flags,
    gstApiUrl: updated.gstApiUrl,
  });
  return updated;
});

ipcMain.handle('admin:saveRegistrationTypes', async (_, types) => {
  requireAdmin();
  return db.saveRegistrationTypes(types);
});

ipcMain.handle('admin:saveEligibilityMatrix', async (_, matrix) => {
  requireAdmin();
  return db.saveEligibilityMatrix(matrix);
});

ipcMain.handle('admin:getAuditLogs', async (_, limit = 250) => {
  return db.getAuditLogs(limit);
});

ipcMain.handle('admin:createBackup', async () => {
  requireAdmin();
  return db.createBackup('manual');
});

ipcMain.handle('admin:listBackups', async () => {
  return db.listBackups();
});

ipcMain.handle('admin:testGstApi', async (_, sampleGstin = '06AACCI8751K1Z9') => {
  const cfg = db.getConfig();
  const { fetchBulkGstDetails } = require('./gstClient.cjs');
  const g = String(sampleGstin || '06AACCI8751K1Z9').trim().toUpperCase();
  const map = await fetchBulkGstDetails([g], {
    provider: cfg.gstProvider || 'gstzen',
    gstzenApiUrl: cfg.gstzenApiUrl,
    gstzenToken: cfg.gstzenToken,
    apiUrl: cfg.gstApiUrl,
    bearerToken: cfg.gstApiToken,
    timeoutMs: cfg.gstApiTimeoutMs,
  });
  return { gstin: g, provider: cfg.gstProvider, result: map.get(g) || null };
});

// ========================
// Base Excel & Master DB
// ========================

ipcMain.handle('master:getBaseMeta', async () => {
  return db.getBaseMeta();
});

ipcMain.handle('master:importBaseExcel', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: 'Select Updated CPCB Master Excel (.xlsx / .csv)',
    properties: ['openFile'],
    filters: [{ name: 'Excel / CSV', extensions: ['xlsx', 'xls', 'xlsm', 'csv'] }],
  });
  if (canceled || !filePaths?.length) return { success: false, cancelled: true };
  const meta = db.importBaseExcelFile(filePaths[0], { isInitialSeed: false });
  return { success: true, meta };
});

ipcMain.handle('master:searchBase', async (_, query, limit = 100) => {
  return db.searchBaseRecords(query, limit);
});

ipcMain.handle('master:getCheckedParties', async (_, query = '', limit = 150) => {
  const master = db.getPartyMaster();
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
});

// ========================
// Client Entity Master
// ========================

ipcMain.handle('entities:list', async () => {
  const entities = db.getClientEntities();
  const runs = db.getCheckRuns();
  return entities.map((ent) => {
    const entRuns = runs.filter((r) => r.entityId === ent.id);
    return {
      ...ent,
      runsCount: entRuns.length,
      latestRun: entRuns[0] || null,
    };
  });
});

ipcMain.handle('entities:create', async (_, payload) => {
  return db.createClientEntity(payload);
});

ipcMain.handle('entities:update', async (_, id, payload) => {
  return db.updateClientEntity(id, payload);
});

ipcMain.handle('entities:getAllowedTxTypes', async (_, clientTypes) => {
  return getAllowedTransactionTypes(clientTypes);
});

// ========================
// Upload, Mapping & Checks
// ========================

ipcMain.handle('upload:parseFiles', async (_, filesPayload) => {
  const parsedSheets = [];
  const errors = [];
  for (const f of filesPayload || []) {
    const res = parseUploadedFile({ fileName: f.fileName, base64Data: f.base64Data });
    if (res.success) {
      parsedSheets.push(...res.sheets);
    } else {
      errors.push(res.error);
    }
  }
  if (parsedSheets.length > 0) {
    db.appendAuditLog('FILES_UPLOADED', `${filesPayload.length} file(s)`, {
      files: filesPayload.map((f) => f.fileName),
      sheetsFound: parsedSheets.length,
    });
  }
  return { sheets: parsedSheets, errors };
});

ipcMain.handle('upload:reparseSheetHeader', async (_, sheetId, headerRowIndex, transactionType = null) => {
  return reparseSheetWithHeaderRow(sheetId, Number(headerRowIndex) || 0, transactionType);
});

ipcMain.handle('upload:redetectMapping', async (_, sheetId, transactionType = null, headerRowIndex = null) => {
  return redetectMappingForSheet(
    sheetId,
    transactionType,
    headerRowIndex === null || headerRowIndex === undefined ? null : Number(headerRowIndex)
  );
});

ipcMain.handle('checks:run', async (event, payload) => {
  return runCheckForEntity(payload, (prog) => {
    event.sender.send('check:progress', prog);
  });
});

ipcMain.handle('checks:listForEntity', async (_, entityId) => {
  return db.getCheckRuns(entityId);
});

ipcMain.handle('checks:getRunDetail', async (_, runId) => {
  return db.getCheckRunDetail(runId);
});

ipcMain.handle('checks:deleteRun', async (_, runId) => {
  return db.deleteCheckRun(runId);
});

ipcMain.handle('checks:clearTransaction', async (_, runId, transactionType) => {
  return clearTransactionFromRun(runId, transactionType);
});

ipcMain.handle('checks:retryFailed', async (_, runId) => {
  return recheckRunRows(runId, { onlyFailed: true, forceRefresh: true });
});

ipcMain.handle('checks:forceRefreshRows', async (_, runId, rowIds) => {
  return recheckRunRows(runId, { rowIds, onlyFailed: false, forceRefresh: true });
});

ipcMain.handle('checks:markConfirmation', async (_, runId, payload) => {
  return updateRunRowConfirmation(runId, payload);
});

ipcMain.handle('checks:exportClientExcel', async (_, runId, transactionType = null) => {
  const run = db.getCheckRunDetail(runId);
  if (!run) return { success: false, error: 'Check run not found' };
  const cleanTx = transactionType === 'Purchase' || transactionType === 'Sales' ? transactionType : null;
  const defaultName = suggestClientReportFileName(run, cleanTx);
  const { canceled, filePath } = await dialog.showSaveDialog({
    title: cleanTx ? `Download ${cleanTx} Registration Status Excel` : 'Download Client Registration Status Excel',
    defaultPath: defaultName,
    filters: [{ name: 'Excel Files', extensions: ['xlsx'] }],
  });
  if (canceled || !filePath) return { success: false, cancelled: true };
  await writeClientReportExcel(run, filePath, { transactionType: cleanTx });
  db.appendAuditLog('CLIENT_REPORT_EXPORTED', run.internalRefNo, { runId, filePath, transactionType: cleanTx });
  return { success: true, filePath };
});

ipcMain.handle('checks:exportOriginalExcel', async (_, runId) => {
  const run = db.getCheckRunDetail(runId);
  if (!run) return { success: false, error: 'Check run not found' };
  if (!Array.isArray(run.originalSheets) || run.originalSheets.length === 0) {
    return {
      success: false,
      error: 'Original sheet rows were not stored for this older run. Please re-upload & run check to export in original row order.',
    };
  }

  const rowLookup = new Map();
  for (const r of run.rows || []) {
    const k = `${r.transactionType}::${r.dedupKey || r.validGstin || (r.validPan ? `PAN:${r.validPan}` : `NAME:${(r.clientPartyName || '').toLowerCase()}`)}`;
    if (!rowLookup.has(k)) rowLookup.set(k, r);
  }

  const regNumByGst = new Map();
  for (const reg of run.registrationDetails || []) {
    if (reg.checkLevel !== 'GST Level') continue;
    const g = reg.gstinChecked;
    if (!regNumByGst.has(g)) regNumByGst.set(g, new Set());
    if (reg.regNumber && reg.regNumber !== '–') regNumByGst.get(g).add(reg.regNumber);
  }

  const sheetsWithResults = run.originalSheets.map((sh) => {
    const rows = (sh.entries || []).map((entry) => {
      if (entry.skippedEmpty) {
        return {
          rawRow: entry.rawRow,
          status: 'Empty / Skipped',
          gstCheck: '–',
          regTypes: '–',
          regNumbers: '–',
          eprResult: '–',
          panStatus: '–',
          gstStatus: '–',
          legalName: '–',
        };
      }
      const key = `${entry.transactionType || sh.transactionType}::${entry.dedupKey}`;
      const matched = rowLookup.get(key);
      if (!matched) {
        return {
          rawRow: entry.rawRow,
          status: '–',
          gstCheck: '–',
          regTypes: '–',
          regNumbers: '–',
          eprResult: '–',
          panStatus: '–',
          gstStatus: '–',
          legalName: '–',
        };
      }
      const gstRegs = [matched.gstEligibleText, matched.gstNotEligibleText, matched.gstReviewText]
        .filter((t) => t && t !== '–')
        .join(', ');
      const panRegs = [matched.panEligibleText, matched.panNotEligibleText, matched.panReviewText]
        .filter((t) => t && t !== '–')
        .join(', ');

      let cpcbStatus = 'Unregistered';
      if (matched.gstOverallResult === 'Not Applicable – Foreign Party') cpcbStatus = 'Foreign Party';
      else if (matched.gstOverallResult === 'Insufficient Data') cpcbStatus = 'Insufficient Data';
      else if (gstRegs) cpcbStatus = 'Registered';
      else if (panRegs) cpcbStatus = 'Unregistered (Registered on PAN)';

      const regNums = regNumByGst.get(matched.validGstin || matched.validPan);
      const gstCheck =
        matched.gstCheckStatus || (gstRegs ? 'GST Available' : 'GST Not Available');
      const panCheckLabel =
        matched.panCheckStatus ||
        (matched.panOverallResult === 'EPR Eligible'
          ? 'PAN Eligible'
          : matched.panOverallResult === 'EPR Not Eligible'
          ? 'PAN Not Eligible'
          : matched.panOverallResult || 'Not Registered');

      return {
        rawRow: entry.rawRow,
        status: cpcbStatus,
        gstCheck,
        regTypes: gstRegs || '–',
        regNumbers: regNums ? Array.from(regNums).join(', ') : '–',
        eprResult: matched.gstOverallResult || '–',
        panStatus: panRegs ? `${panCheckLabel} (${panRegs})` : panCheckLabel,
        gstStatus: matched.gstStatus || '–',
        legalName: matched.gstLegalName || '–',
      };
    });
    return {
      fileName: sh.fileName,
      sheetName: sh.sheetName,
      headers: sh.headers,
      rows,
    };
  });

  const cleanRef = (run.internalRefNo || 'CSS').replace(/[^A-Za-z0-9_-]/g, '');
  const { canceled, filePath } = await dialog.showSaveDialog({
    title: 'Download Original Format Excel (All Entries)',
    defaultPath: `${cleanRef}_All_Entries_Status.xlsx`,
    filters: [{ name: 'Excel Files', extensions: ['xlsx'] }],
  });
  if (canceled || !filePath) return { success: false, cancelled: true };

  await writeOriginalOrderExcel({ sheetsWithResults, targetFilePath: filePath, includeEprEligibility: true });
  db.appendAuditLog('ORIGINAL_EXCEL_EXPORTED', run.internalRefNo, { runId, filePath });
  return { success: true, filePath };
});

ipcMain.handle('checks:exportConfirmationExcel', async (_, runId) => {
  const run = db.getCheckRunDetail(runId);
  if (!run) return { success: false, error: 'Check run not found' };

  const actionableRows = (run.rows || []).filter(
    (r) =>
      r.gstOverallResult !== 'EPR Eligible' &&
      r.gstOverallResult !== 'Not Applicable – Foreign Party'
  );
  if (actionableRows.length === 0) {
    return {
      success: false,
      error: 'All parties are already Eligible at GST level — nothing pending for client confirmation!',
    };
  }

  const cleanRef = (run.internalRefNo || 'CSS').replace(/[^A-Za-z0-9_-]/g, '');
  const { canceled, filePath } = await dialog.showSaveDialog({
    title: 'Download Client Confirmation Sheet (Actionable Parties Only)',
    defaultPath: `${cleanRef}_Client_Confirmation_Sheet.xlsx`,
    filters: [{ name: 'Excel Files', extensions: ['xlsx'] }],
  });
  if (canceled || !filePath) return { success: false, cancelled: true };

  await writeClientConfirmationExcel({ run, rows: actionableRows, targetFilePath: filePath });
  db.appendAuditLog('CONFIRMATION_SHEET_EXPORTED', run.internalRefNo, {
    runId,
    count: actionableRows.length,
    filePath,
  });
  return { success: true, filePath, count: actionableRows.length };
});

// ========================
// Quick Excel Check (No Client Entity Required)
// ========================

ipcMain.handle('quickCheck:run', async (event, payload) => {
  return quickCheckSheets(payload, (prog) => {
    event.sender.send('check:progress', prog);
  });
});

ipcMain.handle('quickCheck:exportExcel', async (_, sheetsWithResults) => {
  const { canceled, filePath } = await dialog.showSaveDialog({
    title: 'Download Quick Check Excel (All Entries)',
    defaultPath: `CPCB_Quick_Check_${new Date().toISOString().slice(0, 10)}.xlsx`,
    filters: [{ name: 'Excel Files', extensions: ['xlsx'] }],
  });
  if (canceled || !filePath) return { success: false, cancelled: true };
  await writeOriginalOrderExcel({ sheetsWithResults, targetFilePath: filePath, includeEprEligibility: false });
  db.appendAuditLog('QUICK_CHECK_EXPORTED', `${sheetsWithResults?.length || 0} sheet(s)`, { filePath });
  return { success: true, filePath };
});

// ========================
// BD Leads
// ========================

ipcMain.handle('bd:listLeads', async () => {
  const leads = Object.values(db.getBdLeads());
  const cfg = db.getConfig();
  const showClientNames = Boolean(cfg.flags?.showClientNamesInBdView);
  return leads
    .sort((a, b) => (b.seenDatasetCount || 1) - (a.seenDatasetCount || 1) || String(b.lastVerifiedAt).localeCompare(String(a.lastVerifiedAt)))
    .map((l) => (showClientNames ? l : { ...l, seenClients: undefined }));
});

ipcMain.handle('bd:updateLeadStatus', async (_, leadKey, status, remarks) => {
  const leads = db.getBdLeads();
  if (!leads[leadKey]) throw new Error('Lead not found');
  const now = new Date().toISOString();
  leads[leadKey] = {
    ...leads[leadKey],
    status,
    remarks: remarks !== undefined ? remarks : leads[leadKey].remarks,
    sharedAt: status === 'Shared with BD / Pushed to CRM' ? (leads[leadKey].sharedAt || now) : leads[leadKey].sharedAt,
    closedAt: status === 'Closed' ? now : leads[leadKey].closedAt,
  };
  db.saveBdLeads(leads);
  db.appendAuditLog('BD_LEAD_UPDATED', leadKey, { status });
  return leads[leadKey];
});

ipcMain.handle('bd:exportExcel', async (_, { onlyNew = false, markAsShared = true } = {}) => {
  const allLeads = Object.values(db.getBdLeads());
  const cfg = db.getConfig();
  const showClientNames = Boolean(cfg.flags?.showClientNamesInBdView);
  const toExport = allLeads.filter((l) => (onlyNew ? l.status === 'New' : l.status !== 'Closed'));
  if (toExport.length === 0) {
    return { success: false, error: 'No matching BD leads to export.' };
  }

  const { canceled, filePath } = await dialog.showSaveDialog({
    title: 'Export BD Leads Excel',
    defaultPath: `Climeto_BD_Leads_${new Date().toISOString().slice(0, 10)}.xlsx`,
    filters: [{ name: 'Excel Files', extensions: ['xlsx'] }],
  });
  if (canceled || !filePath) return { success: false, cancelled: true };

  await writeBdLeadsExcel(toExport, filePath, { showClientNames });

  if (markAsShared) {
    const leadsMap = db.getBdLeads();
    const now = new Date().toISOString();
    for (const l of toExport) {
      if (leadsMap[l.key] && leadsMap[l.key].status === 'New') {
        leadsMap[l.key].status = 'Shared with BD / Pushed to CRM';
        leadsMap[l.key].sharedAt = now;
      }
    }
    db.saveBdLeads(leadsMap);
  }

  db.appendAuditLog('BD_LEADS_EXPORTED', `${toExport.length} leads`, { onlyNew, markAsShared, filePath });
  return { success: true, filePath, count: toExport.length };
});

// ========================
// Legacy / CPCB Session Tools
// ========================

ipcMain.handle('utility:openCpcbLogin', async () => {
  openCpcbLoginWindow((sessionInfo) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('cpcb:token-captured', { success: true, ...sessionInfo });
    }
  });
  return { success: true };
});

ipcMain.handle('utility:clearCpcbSession', async () => {
  const sessionInfo = await clearSession();
  return { success: true, ...sessionInfo };
});

ipcMain.handle('utility:openFolder', async (_, targetPath) => {
  if (targetPath && fs.existsSync(targetPath)) {
    shell.showItemInFolder(targetPath);
    return true;
  }
  shell.openPath(db.getDbDir());
  return true;
});
