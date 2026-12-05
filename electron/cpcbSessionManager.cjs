const { BrowserWindow, session, app } = require('electron');
const path = require('path');
const fs = require('fs');

let activeToken = null;
let activeCookies = null; // Normalized "k=v; k2=v2" string
let savedAt = null;
let lastPingAt = null;
let lastPingOk = null;
let loginWindow = null;
let sessionLoaded = false;
let webRequestHooked = false;
let onTokenCapturedCallback = null;

function getSessionFile() {
  const base = (app && typeof app.getPath === 'function')
    ? app.getPath('userData')
    : (process.env.APPDATA ? path.join(process.env.APPDATA, 'cpcb-registered-utility') : path.join(__dirname, '..', 'data'));
  const dir = path.join(base, 'cpcb_store');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'session.json');
}

function serializeCookies(cookies) {
  if (!cookies) return null;
  if (typeof cookies === 'string') return cookies.trim() || null;
  if (Array.isArray(cookies)) {
    const pairs = cookies
      .filter((c) => c && c.name)
      .map((c) => `${c.name}=${c.value ?? ''}`);
    return pairs.length > 0 ? pairs.join('; ') : null;
  }
  return null;
}

function loadSavedSession() {
  sessionLoaded = true;
  try {
    const file = getSessionFile();
    if (fs.existsSync(file)) {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (data.token) activeToken = data.token;
      if (data.cookies) activeCookies = serializeCookies(data.cookies);
      if (data.savedAt) savedAt = data.savedAt;
      if (activeToken || activeCookies) {
        startKeepAliveHeartbeat();
      }
      return data;
    }
  } catch (err) {
    console.error('Error reading session file:', err);
  }
  return null;
}

let keepAliveTimer = null;

async function pingSession() {
  const token = getActiveToken();
  const cookieHeader = getCookieHeader();
  if (!token && !cookieHeader) return false;

  try {
    const axios = require('axios');
    const headers = {
      'Origin': 'https://epr.cpcb.gov.in',
      'Referer': 'https://epr.cpcb.gov.in/onboarding/sales-details/single-entry',
    };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (cookieHeader) headers['Cookie'] = cookieHeader;

    await axios.post(
      'https://epr.cpcb.gov.in/cpcbpwp/api/v1/pwp/sales/getCompanyNames?search=ping&page=1&limit=1',
      {},
      { headers, timeout: 10000 }
    );
    lastPingAt = new Date().toISOString();
    lastPingOk = true;
    console.log('[CPCB Keep-Alive] Heartbeat ping sent — session remains ACTIVE.');
    return true;
  } catch (e) {
    lastPingAt = new Date().toISOString();
    const status = e.response?.status;
    if (status === 401 || status === 403) {
      lastPingOk = false;
    }
    console.warn('[CPCB Keep-Alive] Ping notice:', e.message);
    return false;
  }
}

function startKeepAliveHeartbeat() {
  if (keepAliveTimer) clearInterval(keepAliveTimer);
  // Send keepalive heartbeat every 4 minutes to prevent CPCB idle session logout
  keepAliveTimer = setInterval(() => {
    pingSession();
  }, 4 * 60 * 1000);
}

function saveSession(token, cookies = undefined) {
  try {
    let changed = false;
    if (token && token !== activeToken) {
      activeToken = token;
      changed = true;
    }
    if (cookies !== undefined) {
      const normalized = serializeCookies(cookies);
      if (normalized && normalized !== activeCookies) {
        activeCookies = normalized;
        changed = true;
      }
    }
    if (!changed && savedAt) return false;

    savedAt = new Date().toISOString();
    lastPingOk = true;
    const file = getSessionFile();
    fs.writeFileSync(
      file,
      JSON.stringify({ token: activeToken, cookies: activeCookies, savedAt }, null, 2),
      'utf8'
    );
    startKeepAliveHeartbeat();
    return true;
  } catch (err) {
    console.error('Error saving session:', err);
    return false;
  }
}

function getActiveToken() {
  if (!sessionLoaded) loadSavedSession();
  return activeToken;
}

function getCookieHeader() {
  if (!sessionLoaded) loadSavedSession();
  return activeCookies;
}

function getSessionInfo() {
  if (!sessionLoaded) loadSavedSession();
  return {
    hasToken: Boolean(activeToken),
    hasCookies: Boolean(activeCookies),
    hasSession: Boolean(activeToken || activeCookies),
    savedAt,
    lastPingAt,
    lastPingOk,
  };
}

function setManualToken(token) {
  saveSession(token.trim());
}

async function clearSession() {
  activeToken = null;
  activeCookies = null;
  savedAt = null;
  lastPingAt = null;
  lastPingOk = null;
  if (keepAliveTimer) {
    clearInterval(keepAliveTimer);
    keepAliveTimer = null;
  }
  try {
    const file = getSessionFile();
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch (err) {
    console.error('Error removing session file:', err);
  }
  try {
    const ses = session.fromPartition('persist:cpcb_session');
    await ses.clearStorageData();
  } catch (err) {
    console.error('Error clearing Electron session storage:', err);
  }
  return getSessionInfo();
}

async function captureWindowSession(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const ses = win.webContents.session;
    const cookies = await ses.cookies.get({ domain: 'cpcb.gov.in' });
    let capturedToken = null;

    // Fallback: inspect web storage for JWT-like tokens in case login doesn't immediately emit an API call
    try {
      capturedToken = await win.webContents.executeJavaScript(`(() => {
        const stores = [window.localStorage, window.sessionStorage];
        for (const st of stores) {
          if (!st) continue;
          for (let i = 0; i < st.length; i++) {
            const k = st.key(i);
            const v = st.getItem(k);
            if (!v) continue;
            if (/^eyJ[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$/.test(v.trim())) {
              return v.trim();
            }
            if (/token|auth|jwt/i.test(k) && v.length > 50) {
              try {
                const parsed = JSON.parse(v);
                const candidate = parsed?.token || parsed?.accessToken || parsed?.access_token;
                if (typeof candidate === 'string' && candidate.length > 50) return candidate;
              } catch (_) {}
            }
          }
        }
        return null;
      })()`);
    } catch (_) {
      // Cross-origin or navigation in progress
    }

    const updated = saveSession(capturedToken, cookies);
    if (updated && onTokenCapturedCallback) {
      onTokenCapturedCallback(getSessionInfo());
    }
  } catch (err) {
    console.warn('Could not capture window session:', err.message);
  }
}

/**
 * Open a dedicated CPCB Login window in Electron using a persistent session partition.
 * Captures Bearer token and CPCB cookies across all *.cpcb.gov.in requests.
 */
function openCpcbLoginWindow(onSuccess) {
  onTokenCapturedCallback = onSuccess || onTokenCapturedCallback;

  if (loginWindow && !loginWindow.isDestroyed()) {
    loginWindow.focus();
    return;
  }

  loginWindow = new BrowserWindow({
    width: 1100,
    height: 750,
    title: 'CPCB EPR Portal Login (Session Saved Automatically)',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      partition: 'persist:cpcb_session',
    },
  });

  const ses = loginWindow.webContents.session;

  // Attach request interceptor once per persistent session partition
  if (!webRequestHooked) {
    webRequestHooked = true;
    ses.webRequest.onBeforeSendHeaders(
      { urls: ['https://*.cpcb.gov.in/*'] },
      (details, callback) => {
        const auth = details.requestHeaders['Authorization'] || details.requestHeaders['authorization'];
        const cookieHdr = details.requestHeaders['Cookie'] || details.requestHeaders['cookie'];
        const bearerToken =
          auth && auth.startsWith('Bearer ') && auth.length > 50
            ? auth.replace(/^Bearer\s+/i, '').trim()
            : null;

        if (bearerToken || cookieHdr) {
          const updated = saveSession(bearerToken, cookieHdr || undefined);
          if (updated && onTokenCapturedCallback) {
            onTokenCapturedCallback(getSessionInfo());
          }
        }
        callback({ requestHeaders: details.requestHeaders });
      }
    );
  }

  loginWindow.webContents.on('did-finish-load', () => {
    captureWindowSession(loginWindow);
  });
  loginWindow.webContents.on('did-navigate-in-page', () => {
    captureWindowSession(loginWindow);
  });

  loginWindow.loadURL('https://epr.cpcb.gov.in/login');

  loginWindow.on('closed', () => {
    loginWindow = null;
  });
}

module.exports = {
  loadSavedSession,
  saveSession,
  getActiveToken,
  getCookieHeader,
  getSessionInfo,
  setManualToken,
  clearSession,
  pingSession,
  openCpcbLoginWindow,
};

