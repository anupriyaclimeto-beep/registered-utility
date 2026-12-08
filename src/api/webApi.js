async function apiJson(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch (_) {
    throw new Error(text || `Request failed (${res.status})`);
  }
  if (!res.ok) {
    throw new Error(data?.error || data?.message || `Request failed (${res.status})`);
  }
  return data;
}

async function apiDownload(url, options = {}, fallbackName = 'export.xlsx') {
  const res = await fetch(url, { credentials: 'same-origin', ...options });
  if (!res.ok) {
    let errMsg = `Download failed (${res.status})`;
    try {
      const errData = await res.json();
      if (errData?.error) errMsg = errData.error;
    } catch (_) {}
    return { success: false, error: errMsg };
  }

  const blob = await res.blob();
  const disp = res.headers.get('content-disposition') || '';
  const match = disp.match(/filename\*?=(?:UTF-8''|")?([^";\n]+)"?/i);
  const fileName = match ? decodeURIComponent(match[1].replace(/"/g, '').trim()) : fallbackName;

  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);

  return { success: true, filePath: fileName, fileName };
}

function createEventBus() {
  let source = null;
  const listeners = {
    'check:progress': new Set(),
    'base:loaded': new Set(),
  };

  function ensureConnected() {
    if (source || typeof window === 'undefined' || typeof EventSource === 'undefined') return;
    source = new EventSource('/api/events', { withCredentials: true });
    ['check:progress', 'base:loaded'].forEach((evtName) => {
      source.addEventListener(evtName, (evt) => {
        try {
          const parsed = JSON.parse(evt.data);
          listeners[evtName].forEach((cb) => cb(parsed));
        } catch (_) {}
      });
    });
    source.onerror = () => {
      // Browser EventSource reconnects automatically
    };
  }

  return {
    subscribe(evtName, cb) {
      ensureConnected();
      listeners[evtName].add(cb);
      return () => listeners[evtName].delete(cb);
    },
    disconnect() {
      if (source) {
        source.close();
        source = null;
      }
    },
  };
}

export function installWebApi() {
  if (typeof window === 'undefined' || window.utilityApi) return;

  const bus = createEventBus();

  window.utilityApi = {
    isWebMode: true,

    // Auth (Web Multi-User)
    getCurrentUser: async () => {
      const res = await apiJson('/api/auth/me');
      return res?.user || null;
    },
    loginUser: async (credentials) => {
      const res = await apiJson('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(credentials || {}),
      });
      return res?.user || null;
    },
    registerUser: async (payload) => {
      const res = await apiJson('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload || {}),
      });
      return res?.user || null;
    },
    logoutUser: async () => {
      bus.disconnect();
      await apiJson('/api/auth/logout', { method: 'POST' });
      return true;
    },

    // Bootstrap & User
    getBootstrap: () => apiJson('/api/bootstrap'),
    switchUser: (user) =>
      apiJson('/api/switch-user', { method: 'POST', body: JSON.stringify(user || {}) }),

    // Base Excel & Master DB
    getBaseMeta: () => apiJson('/api/master/base-meta'),
    importBaseExcel: (filePayload) =>
      apiJson('/api/master/import-base', {
        method: 'POST',
        body: JSON.stringify(filePayload || {}),
      }),
    searchBase: (query = '', limit = 100) =>
      apiJson(`/api/master/search-base?q=${encodeURIComponent(query)}&limit=${encodeURIComponent(limit)}`),
    getCheckedParties: (query = '', limit = 100) =>
      apiJson(`/api/master/checked-parties?q=${encodeURIComponent(query)}&limit=${encodeURIComponent(limit)}`),

    // Client Entities
    listEntities: () => apiJson('/api/entities'),
    createEntity: (payload) =>
      apiJson('/api/entities', { method: 'POST', body: JSON.stringify(payload) }),
    updateEntity: (id, payload) =>
      apiJson(`/api/entities/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    getAllowedTxTypes: (clientTypes) =>
      apiJson('/api/entities/allowed-tx-types', {
        method: 'POST',
        body: JSON.stringify({ clientTypes }),
      }),

    // Upload, Check Runs & Exports
    parseFiles: (filesPayload) =>
      apiJson('/api/upload/parse', {
        method: 'POST',
        body: JSON.stringify({ files: filesPayload }),
      }),
    reparseSheetHeader: (sheetId, headerRowIndex, transactionType) =>
      apiJson('/api/upload/reparse-header', {
        method: 'POST',
        body: JSON.stringify({ sheetId, headerRowIndex, transactionType }),
      }),
    redetectMapping: (sheetId, transactionType, headerRowIndex) =>
      apiJson('/api/upload/redetect-mapping', {
        method: 'POST',
        body: JSON.stringify({ sheetId, transactionType, headerRowIndex }),
      }),
    runCheck: (payload) =>
      apiJson('/api/checks/run', { method: 'POST', body: JSON.stringify(payload) }),
    listRunsForEntity: (entityId) =>
      apiJson(`/api/checks/entity/${encodeURIComponent(entityId)}`),
    getRunDetail: (runId) =>
      apiJson(`/api/checks/run/${encodeURIComponent(runId)}`),
    deleteRun: (runId) =>
      apiJson(`/api/checks/run/${encodeURIComponent(runId)}`, { method: 'DELETE' }),
    clearTransaction: (runId, transactionType) =>
      apiJson(`/api/checks/run/${encodeURIComponent(runId)}/clear-tx`, {
        method: 'POST',
        body: JSON.stringify({ transactionType }),
      }),
    retryFailedRows: (runId) =>
      apiJson(`/api/checks/run/${encodeURIComponent(runId)}/retry-failed`, { method: 'POST' }),
    forceRefreshRows: (runId, rowIds) =>
      apiJson(`/api/checks/run/${encodeURIComponent(runId)}/force-refresh`, {
        method: 'POST',
        body: JSON.stringify({ rowIds }),
      }),
    markConfirmation: (runId, payload) =>
      apiJson(`/api/checks/run/${encodeURIComponent(runId)}/confirmation`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    exportClientExcel: (runId, transactionType = null) => {
      const qs = transactionType ? `?tx=${encodeURIComponent(transactionType)}` : '';
      const fallback = transactionType
        ? `${transactionType}_Registration_Status.xlsx`
        : 'Registration_Status.xlsx';
      return apiDownload(`/api/checks/run/${encodeURIComponent(runId)}/export-client${qs}`, {}, fallback);
    },
    exportOriginalExcel: (runId) =>
      apiDownload(`/api/checks/run/${encodeURIComponent(runId)}/export-original`, {}, 'All_Entries_Status.xlsx'),
    exportConfirmationExcel: (runId) =>
      apiDownload(`/api/checks/run/${encodeURIComponent(runId)}/export-confirmation`, {}, 'Client_Confirmation_Sheet.xlsx'),

    // BD Leads
    listBdLeads: () => apiJson('/api/bd/leads'),
    updateBdLeadStatus: (leadKey, status, remarks) =>
      apiJson(`/api/bd/leads/${encodeURIComponent(leadKey)}`, {
        method: 'PUT',
        body: JSON.stringify({ status, remarks }),
      }),
    exportBdExcel: (opts) =>
      apiDownload(
        '/api/bd/export',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(opts || {}),
        },
        'Climeto_BD_Leads.xlsx'
      ),

    // Events
    onCheckProgress: (cb) => bus.subscribe('check:progress', cb),
    onBaseLoaded: (cb) => bus.subscribe('base:loaded', cb),
  };
}
