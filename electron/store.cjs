const fs = require('fs');
const path = require('path');
const { app } = require('electron');

function getDataDir() {
  const base = (app && typeof app.getPath === 'function')
    ? app.getPath('userData')
    : (process.env.APPDATA ? path.join(process.env.APPDATA, 'cpcb-registered-utility') : path.join(__dirname, '..', 'data'));
  const dir = path.join(base, 'cpcb_store');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

const META_FILE = () => path.join(getDataDir(), 'meta.json');
const MASTER_FILE = () => path.join(getDataDir(), 'entities_master.json');
const PREV_FILE = () => path.join(getDataDir(), 'entities_previous.json');

function getMeta() {
  try {
    const file = META_FILE();
    if (fs.existsSync(file)) {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    }
  } catch (e) {
    console.error('Error reading meta:', e);
  }
  return {
    lastUpdatedAt: null,
    totalEntities: 0,
    newEntitiesCount: 0,
    removedEntitiesCount: 0,
    lastFileName: null,
    lastFilePath: null,
    workDrivePath: 'Z:\\Shared with Me\\EPR Compliance\\000 MASTER DATA\\Plastic DB Dump',
  };
}

function saveMeta(data) {
  try {
    const current = getMeta();
    const updated = { ...current, ...data };
    fs.writeFileSync(META_FILE(), JSON.stringify(updated, null, 2), 'utf8');
    return updated;
  } catch (e) {
    console.error('Error saving meta:', e);
    return null;
  }
}

let cachedMaster = null;

function getMasterEntities() {
  if (cachedMaster && cachedMaster.length > 0) return cachedMaster;
  try {
    const file = MASTER_FILE();
    if (fs.existsSync(file)) {
      cachedMaster = JSON.parse(fs.readFileSync(file, 'utf8'));
      return cachedMaster;
    }
  } catch (e) {
    console.error('Error reading master entities:', e);
  }
  return [];
}

function saveMasterEntities(newEntities) {
  try {
    cachedMaster = newEntities;
    const masterFile = MASTER_FILE();
    const prevFile = PREV_FILE();

    // Backup current master to previous if exists
    if (fs.existsSync(masterFile)) {
      try { fs.copyFileSync(masterFile, prevFile); } catch (_) {}
    }

    fs.writeFileSync(masterFile, JSON.stringify(newEntities), 'utf8');
    return true;
  } catch (e) {
    console.error('Error saving master entities:', e);
    return false;
  }
}

function getPreviousEntities() {
  try {
    const file = PREV_FILE();
    if (fs.existsSync(file)) {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    }
  } catch (e) {
    console.error('Error reading previous entities:', e);
  }
  return [];
}

/**
 * Compare current list vs previous list to find additions and removals.
 */
function calculateDiff(currentList, previousList) {
  const prevMap = new Map();
  previousList.forEach((e) => {
    const key = (e.applicationNo || e.registration_number || e.legalName || e.name || '').trim().toLowerCase();
    if (key) prevMap.set(key, e);
  });

  const currMap = new Map();
  currentList.forEach((e) => {
    const key = (e.applicationNo || e.registration_number || e.legalName || e.name || '').trim().toLowerCase();
    if (key) currMap.set(key, e);
  });

  const added = [];
  currentList.forEach((e) => {
    const key = (e.applicationNo || e.registration_number || e.legalName || e.name || '').trim().toLowerCase();
    if (key && !prevMap.has(key)) {
      added.push(e);
    }
  });

  const removed = [];
  previousList.forEach((e) => {
    const key = (e.applicationNo || e.registration_number || e.legalName || e.name || '').trim().toLowerCase();
    if (key && !currMap.has(key)) {
      removed.push(e);
    }
  });

  return { added, removed };
}

module.exports = {
  getDataDir,
  getMeta,
  saveMeta,
  getMasterEntities,
  saveMasterEntities,
  getPreviousEntities,
  calculateDiff,
};

