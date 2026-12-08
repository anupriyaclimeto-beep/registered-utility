const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('utilityApi', {
  // Bootstrap & Auth
  getBootstrap: () => ipcRenderer.invoke('app:getBootstrap'),
  switchUser: (user) => ipcRenderer.invoke('app:switchUser', user),

  // Admin Config & Audit
  saveConfig: (patch) => ipcRenderer.invoke('admin:saveConfig', patch),
  saveRegistrationTypes: (types) => ipcRenderer.invoke('admin:saveRegistrationTypes', types),
  saveEligibilityMatrix: (matrix) => ipcRenderer.invoke('admin:saveEligibilityMatrix', matrix),
  getAuditLogs: (limit) => ipcRenderer.invoke('admin:getAuditLogs', limit),
  createBackup: () => ipcRenderer.invoke('admin:createBackup'),
  listBackups: () => ipcRenderer.invoke('admin:listBackups'),
  testGstApi: (gstin) => ipcRenderer.invoke('admin:testGstApi', gstin),

  // Base Excel & Master DB
  getBaseMeta: () => ipcRenderer.invoke('master:getBaseMeta'),
  importBaseExcel: () => ipcRenderer.invoke('master:importBaseExcel'),
  searchBase: (query, limit) => ipcRenderer.invoke('master:searchBase', query, limit),
  getCheckedParties: (query, limit) => ipcRenderer.invoke('master:getCheckedParties', query, limit),

  // Client Entities
  listEntities: () => ipcRenderer.invoke('entities:list'),
  createEntity: (payload) => ipcRenderer.invoke('entities:create', payload),
  updateEntity: (id, payload) => ipcRenderer.invoke('entities:update', id, payload),
  getAllowedTxTypes: (clientTypes) => ipcRenderer.invoke('entities:getAllowedTxTypes', clientTypes),

  // Upload, Check Runs & Exports
  parseFiles: (filesPayload) => ipcRenderer.invoke('upload:parseFiles', filesPayload),
  reparseSheetHeader: (sheetId, headerRowIndex, transactionType) =>
    ipcRenderer.invoke('upload:reparseSheetHeader', sheetId, headerRowIndex, transactionType),
  redetectMapping: (sheetId, transactionType, headerRowIndex) =>
    ipcRenderer.invoke('upload:redetectMapping', sheetId, transactionType, headerRowIndex),
  runCheck: (payload) => ipcRenderer.invoke('checks:run', payload),
  listRunsForEntity: (entityId) => ipcRenderer.invoke('checks:listForEntity', entityId),
  getRunDetail: (runId) => ipcRenderer.invoke('checks:getRunDetail', runId),
  deleteRun: (runId) => ipcRenderer.invoke('checks:deleteRun', runId),
  clearTransaction: (runId, transactionType) => ipcRenderer.invoke('checks:clearTransaction', runId, transactionType),
  retryFailedRows: (runId) => ipcRenderer.invoke('checks:retryFailed', runId),
  forceRefreshRows: (runId, rowIds) => ipcRenderer.invoke('checks:forceRefreshRows', runId, rowIds),
  markConfirmation: (runId, payload) => ipcRenderer.invoke('checks:markConfirmation', runId, payload),
  exportClientExcel: (runId, transactionType = null) =>
    ipcRenderer.invoke('checks:exportClientExcel', runId, transactionType),
  exportOriginalExcel: (runId) => ipcRenderer.invoke('checks:exportOriginalExcel', runId),
  exportConfirmationExcel: (runId) => ipcRenderer.invoke('checks:exportConfirmationExcel', runId),

  // Quick Excel Check
  runQuickCheck: (payload) => ipcRenderer.invoke('quickCheck:run', payload),
  exportQuickCheckExcel: (sheetsWithResults) => ipcRenderer.invoke('quickCheck:exportExcel', sheetsWithResults),

  // BD Leads
  listBdLeads: () => ipcRenderer.invoke('bd:listLeads'),
  updateBdLeadStatus: (leadKey, status, remarks) => ipcRenderer.invoke('bd:updateLeadStatus', leadKey, status, remarks),
  exportBdExcel: (opts) => ipcRenderer.invoke('bd:exportExcel', opts),

  // CPCB Session & OS helpers
  openCpcbLogin: () => ipcRenderer.invoke('utility:openCpcbLogin'),
  clearCpcbSession: () => ipcRenderer.invoke('utility:clearCpcbSession'),
  openFolder: (p) => ipcRenderer.invoke('utility:openFolder', p),

  // Events
  onCheckProgress: (cb) => {
    const handler = (_, data) => cb(data);
    ipcRenderer.on('check:progress', handler);
    return () => ipcRenderer.removeListener('check:progress', handler);
  },
  onBaseLoaded: (cb) => {
    const handler = (_, data) => cb(data);
    ipcRenderer.on('base:loaded', handler);
    return () => ipcRenderer.removeListener('base:loaded', handler);
  },
  onTokenCaptured: (cb) => {
    const handler = (_, data) => cb(data);
    ipcRenderer.on('cpcb:token-captured', handler);
    return () => ipcRenderer.removeListener('cpcb:token-captured', handler);
  },
});
