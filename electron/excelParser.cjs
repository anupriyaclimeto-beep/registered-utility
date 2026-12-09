const path = require('path');
const xlsx = require('xlsx');

const SUPPORTED_EXTS = new Set(['.xlsx', '.xls', '.xlsm', '.csv']);

const INDIAN_STATES = new Set([
  'andhra pradesh', 'arunachal pradesh', 'assam', 'bihar', 'chhattisgarh', 'goa', 'gujarat',
  'haryana', 'himachal pradesh', 'jharkhand', 'karnataka', 'kerala', 'madhya pradesh',
  'maharashtra', 'manipur', 'meghalaya', 'mizoram', 'nagaland', 'odisha', 'orissa', 'punjab',
  'rajasthan', 'sikkim', 'tamil nadu', 'telangana', 'tripura', 'uttar pradesh', 'uttarakhand',
  'west bengal', 'delhi', 'new delhi', 'chandigarh', 'puducherry', 'pondicherry',
  'jammu and kashmir', 'ladakh', 'dadra and nagar haveli', 'daman and diu',
  'andaman and nicobar', 'lakshadweep',
]);

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^(?:\+?91[\s-]?)?[6-9][0-9]{9}$/;

const STANDARD_FIELDS = [
  { key: 'partyName', label: 'Party Name', required: true },
  { key: 'gstin', label: 'GSTIN', required: false },
  { key: 'pan', label: 'PAN', required: false },
  { key: 'state', label: 'State', required: false },
  { key: 'contact', label: 'Contact Number', required: false },
  { key: 'email', label: 'Email ID', required: false },
  { key: 'address', label: 'Address', required: false },
];

/**
 * Detect the most likely header row index (0-based) within the top 20 rows.
 */
function detectHeaderRowIndex(aoa) {
  let bestIdx = 0;
  let bestScore = -Infinity;
  const maxScan = Math.min(aoa.length, 20);

  for (let r = 0; r < maxScan; r++) {
    const row = aoa[r] || [];
    const nonEmpty = row.map((c) => String(c ?? '').trim()).filter(Boolean);
    if (nonEmpty.length < 2) continue;

    // Slight preference for earlier rows
    let score = nonEmpty.length - r * 0.5;
    for (const cell of nonEmpty) {
      const lc = cell.toLowerCase();
      const up = cell.toUpperCase().replace(/\s+/g, '');
      if (/party|vendor|supplier|buyer|customer|entity|company|name|recipient/.test(lc)) score += 5;
      if (/gst|gstin|pan|state|mobile|phone|contact|email|mail|address|city/.test(lc)) score += 4;
      if (/sr\.?\s*no|s\.?\s*no|sl\.?\s*no|invoice|date|qty|quantity|amount/.test(lc)) score += 2;
      // Penalize cells that look like actual data values
      if (GSTIN_REGEX.test(up) || PAN_REGEX.test(up) || EMAIL_REGEX.test(cell)) score -= 8;
      if (PHONE_REGEX.test(cell.replace(/\s+/g, '')) || /^\d+(\.\d+)?$/.test(cell)) score -= 4;
      if (INDIAN_STATES.has(lc)) score -= 3;
    }

    if (score > bestScore) {
      bestScore = score;
      bestIdx = r;
    }
  }
  return bestIdx;
}

const cachedSheetAoa = new Map();

/**
 * Extract unique clean headers and data rows from a worksheet starting at headerRowIndex.
 */
function extractSheetTable(ws, customHeaderRowIndex = null) {
  const aoa = xlsx.utils.sheet_to_json(ws, { header: 1, defval: '' });
  if (!aoa || aoa.length === 0) {
    return { headerRowIndex: 0, headers: [], rows: [], samplesByColumn: {} };
  }

  const headerRowIndex = customHeaderRowIndex !== null ? customHeaderRowIndex : detectHeaderRowIndex(aoa);
  const rawHeaderRow = aoa[headerRowIndex] || [];

  const maxCols = aoa.reduce((m, r) => Math.max(m, (r || []).length), rawHeaderRow.length);
  const seen = new Map();
  const headers = [];

  for (let c = 0; c < maxCols; c++) {
    let base = String(rawHeaderRow[c] ?? '').replace(/\s+/g, ' ').trim();
    if (!base) base = `Column_${c + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    headers.push(count > 0 ? `${base} (${count + 1})` : base);
  }

  const rows = [];
  for (let r = headerRowIndex + 1; r < aoa.length; r++) {
    const arr = aoa[r] || [];
    const hasAny = arr.some((v) => String(v ?? '').trim() !== '');
    if (!hasAny) continue;
    const obj = { __excelRowNum: r + 1 };
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = arr[c] !== undefined && arr[c] !== null ? String(arr[c]).trim() : '';
    }
    rows.push(obj);
  }

  // First 6 non-empty sample values per column for Column Mapping preview
  const samplesByColumn = {};
  for (const h of headers) {
    const vals = [];
    for (const row of rows) {
      const v = String(row[h] ?? '').trim();
      if (v) {
        vals.push(v);
        if (vals.length >= 6) break;
      }
    }
    samplesByColumn[h] = vals;
  }

  return { headerRowIndex, headers, rows, samplesByColumn };
}

function getRoleBias(headerLower, transactionType) {
  const isBuyerCol = /\b(buyer|customer|recipient|consignee|purchaser|billed\s*to|ship\s*to)\b/.test(headerLower);
  const isSellerCol = /\b(seller|supplier|vendor|consignor|billed\s*from)\b/.test(headerLower);
  const isSelfCol = /\b(self|own|our|client)\b/.test(headerLower);

  if (isSelfCol) return -60;
  if (transactionType === 'Sales' || transactionType === 'Scrap Sales') {
    if (isBuyerCol && !isSellerCol) return 45;
    if (isSellerCol && !isBuyerCol) return -45;
  } else if (transactionType === 'Purchase') {
    if (isSellerCol && !isBuyerCol) return 45;
    if (isBuyerCol && !isSellerCol) return -45;
  }
  return 0;
}

/**
 * Auto-detect standard field mappings using header keywords, regex patterns,
 * column value diversity (cardinality), and optional transactionType context.
 */
function autoDetectColumnMapping(headers, rows, transactionType = null) {
  const sampleRows = rows.slice(0, 200);
  const scores = {};
  for (const field of STANDARD_FIELDS) scores[field.key] = {};

  const colStats = headers.map((h) => {
    const hl = h.toLowerCase();
    const values = sampleRows.map((r) => String(r[h] || '').trim()).filter(Boolean);
    const nonEmptyCount = values.length;
    const n = Math.max(nonEmptyCount, 1);

    let gstHits = 0;
    let panHits = 0;
    let emailHits = 0;
    let phoneHits = 0;
    let stateHits = 0;
    let textHits = 0;
    const uniqueGst = new Set();
    const uniquePan = new Set();
    const uniqueAll = new Set();

    for (const v of values) {
      const upper = v.toUpperCase().replace(/\s+/g, '');
      uniqueAll.add(v.toLowerCase());
      if (GSTIN_REGEX.test(upper)) {
        gstHits++;
        uniqueGst.add(upper);
      } else if (PAN_REGEX.test(upper)) {
        panHits++;
        uniquePan.add(upper);
      }
      if (EMAIL_REGEX.test(v)) emailHits++;
      if (PHONE_REGEX.test(v.replace(/\s+/g, ''))) phoneHits++;
      if (INDIAN_STATES.has(v.toLowerCase())) stateHits++;
      if (/[a-zA-Z]{3,}/.test(v) && !GSTIN_REGEX.test(upper) && !PAN_REGEX.test(upper)) textHits++;
    }

    return {
      h,
      hl,
      values,
      nonEmptyCount,
      n,
      gstHits,
      panHits,
      emailHits,
      phoneHits,
      stateHits,
      textHits,
      uniqueGstCount: uniqueGst.size,
      uniquePanCount: uniquePan.size,
      uniqueTextCount: uniqueAll.size,
    };
  });

  const hasMultiUniqueGst = colStats.some((c) => c.gstHits >= 2 && c.uniqueGstCount > 1);
  const hasMultiUniquePan = colStats.some((c) => c.panHits >= 2 && c.uniquePanCount > 1);
  const hasMultiUniqueText = colStats.some(
    (c) =>
      c.textHits >= 2 &&
      c.uniqueTextCount > 1 &&
      /name|party|entity|buyer|customer|supplier|vendor|company/.test(c.hl) &&
      !/type|status|file|sheet|state|user/.test(c.hl)
  );

  for (const c of colStats) {
    const { h, hl, values, nonEmptyCount, n, gstHits, panHits, emailHits, phoneHits, stateHits, textHits } = c;
    const roleBias = getRoleBias(hl, transactionType);

    // GSTIN score (prefer counterparty multi-value column over constant self-GSTIN column)
    let sGst = (gstHits / n) * 100 + roleBias;
    if (/gst|gstin/.test(hl)) sGst += 50;
    if (/gst\s*(amount|amt|%|rate|tax|value|total|status)/.test(hl)) sGst -= 60;
    if (/pan/.test(hl) && !/gst/.test(hl)) sGst -= 40;
    if (nonEmptyCount > 0 && gstHits === 0) sGst -= 40;
    if (gstHits > 0 && nonEmptyCount >= 2) {
      if (c.uniqueGstCount > 1) sGst += 45 + Math.min(20, c.uniqueGstCount * 2);
      else if (c.uniqueGstCount === 1) sGst -= hasMultiUniqueGst ? 50 : 10;
    }
    scores.gstin[h] = sGst;

    // PAN score
    let sPan = (panHits / n) * 100 + roleBias;
    if (/\bpan\b|pan\s*(no|number|card)/.test(hl)) sPan += 50;
    if (/status|level|result|remark/.test(hl)) sPan -= 50;
    if (/gst/.test(hl)) sPan -= 40;
    if (nonEmptyCount > 0 && panHits === 0) sPan -= 40;
    if (panHits > 0 && nonEmptyCount >= 2) {
      if (c.uniquePanCount > 1) sPan += 40 + Math.min(15, c.uniquePanCount * 2);
      else if (c.uniquePanCount === 1) sPan -= hasMultiUniquePan ? 45 : 10;
    }
    scores.pan[h] = sPan;

    // Email score
    let sEmail = (emailHits / n) * 100 + Math.round(roleBias * 0.5);
    if (/e-?mail|mail\s*id/.test(hl)) sEmail += 50;
    scores.email[h] = sEmail;

    // Contact score
    let sContact = (phoneHits / n) * 100 + Math.round(roleBias * 0.5);
    if (/mobile|phone|contact|tel|cell/.test(hl)) sContact += 50;
    scores.contact[h] = sContact;

    // State score
    let sState = (stateHits / n) * 100 + Math.round(roleBias * 0.5);
    if (/\bstate\b|place of supply|pos/.test(hl)) sState += 50;
    scores.state[h] = sState;

    // Address score
    let sAddr = Math.round(roleBias * 0.5);
    if (/address|addr|location|street|city/.test(hl)) sAddr += 55;
    if (values.some((v) => v.length > 25 && v.includes(','))) sAddr += 20;
    scores.address[h] = sAddr;

    // Party Name score
    let sName = (textHits / n) * 20 + roleBias;
    if (/party\s*name|entity\s*name|name of|supplier\s*name|buyer\s*name|customer\s*name|vendor\s*name|company\s*name|legal\s*name|trade\s*name/.test(hl)) {
      sName += 65;
    } else if (/supplier|buyer|customer|vendor|company/.test(hl) && !/gst|pan|state|address|mobile|phone|email|code|id/.test(hl)) {
      sName += 50;
    } else if (/\bname\b/.test(hl) && !/file|sheet|state|user|product|item|category/.test(hl)) {
      sName += 40;
    }
    if (/type|status|remark|date|invoice|hsn|irn|ifsc|account|qty|quantity|amount|rate|uom|category|material|factor|mode|file/.test(hl)) {
      sName -= 45;
    }
    if (textHits > 0 && nonEmptyCount >= 2) {
      if (c.uniqueTextCount > 1) sName += 25 + Math.min(15, c.uniqueTextCount);
      else if (c.uniqueTextCount === 1 && hasMultiUniqueText) sName -= 50;
    }
    if (gstHits / n > 0.3 || panHits / n > 0.3 || emailHits / n > 0.3 || phoneHits / n > 0.3) sName -= 50;
    scores.partyName[h] = sName;
  }

  const mapping = {};
  const usedHeaders = new Set();
  const order = ['gstin', 'pan', 'email', 'contact', 'state', 'partyName', 'address'];

  for (const fieldKey of order) {
    let bestH = '';
    let bestVal = 25; // minimum confidence threshold
    for (const h of headers) {
      if (usedHeaders.has(h)) continue;
      const val = scores[fieldKey][h] || 0;
      if (val > bestVal) {
        bestVal = val;
        bestH = h;
      }
    }
    if (bestH) {
      mapping[fieldKey] = bestH;
      usedHeaders.add(bestH);
    } else {
      mapping[fieldKey] = '';
    }
  }

  return mapping;
}

function normalizeFinancialYear(rawVal) {
  const s = String(rawVal || '').trim().toUpperCase();
  if (!s) return null;
  // Matches: 2025-26, 2025-2026, FY 25-26, FY2025-26, 25/26, 2025 / 26
  const m4 = s.match(/\b(20\d{2})\s*[-/]\s*(?:20)?(\d{2})\b/);
  if (m4) {
    const startYear = Number(m4[1]);
    const endTwo = Number(m4[2]);
    if (endTwo === (startYear + 1) % 100) {
      return `${startYear}-${String(endTwo).padStart(2, '0')}`;
    }
  }
  const m2 = s.match(/(?:^|\bFY\s*|\b)(\d{2})\s*[-/]\s*(\d{2})\b/);
  if (m2) {
    const startTwo = Number(m2[1]);
    const endTwo = Number(m2[2]);
    if (startTwo >= 18 && startTwo <= 45 && endTwo === (startTwo + 1) % 100) {
      return `20${String(startTwo).padStart(2, '0')}-${String(endTwo).padStart(2, '0')}`;
    }
  }
  return null;
}

function fyFromYearMonth(year, month1To12) {
  if (!year || !month1To12 || month1To12 < 1 || month1To12 > 12) return null;
  if (year < 2015 || year > 2045) return null;
  const fyStart = month1To12 >= 4 ? year : year - 1;
  return `${fyStart}-${String((fyStart + 1) % 100).padStart(2, '0')}`;
}

function parseDateValueToFy(rawVal, preferMdy = false) {
  if (rawVal === null || rawVal === undefined) return null;
  if (typeof rawVal === 'number' && rawVal >= 40000 && rawVal <= 60000) {
    const d = new Date(Math.round((rawVal - 25569) * 86400 * 1000));
    if (!Number.isNaN(d.getTime())) {
      return fyFromYearMonth(d.getUTCFullYear(), d.getUTCMonth() + 1);
    }
  }
  const s = String(rawVal).trim();
  if (!s) return null;
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const serial = Number(s);
    if (serial >= 40000 && serial <= 60000) {
      const d = new Date(Math.round((serial - 25569) * 86400 * 1000));
      if (!Number.isNaN(d.getTime())) {
        return fyFromYearMonth(d.getUTCFullYear(), d.getUTCMonth() + 1);
      }
    }
  }

  // ISO YYYY-MM-DD or YYYY/MM/DD
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (iso) {
    return fyFromYearMonth(Number(iso[1]), Number(iso[2]));
  }

  // Slash or dash numeric: DD/MM/YYYY or MM/DD/YYYY (with 2 or 4 digit year)
  const num = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
  if (num) {
    const a = Number(num[1]);
    const b = Number(num[2]);
    let y = Number(num[3]);
    if (y < 100) y += 2000;
    let month;
    if (a > 12 && b >= 1 && b <= 12) month = b;
    else if (b > 12 && a >= 1 && a <= 12) month = a;
    else month = preferMdy ? a : b;
    return fyFromYearMonth(y, month);
  }

  // Text month like 11-Apr-2025 or Apr 2025
  const MONTHS = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
  };
  const txt = s.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[\s,-]*(?:20)?(\d{2,4})\b/i);
  if (txt) {
    const m = MONTHS[txt[1].toLowerCase()];
    let y = Number(txt[2]);
    if (y < 100) y += 2000;
    return fyFromYearMonth(y, m);
  }
  return null;
}

function getRowFyExtractor(headers = [], rows = []) {
  const fyHeaders = (headers || []).filter((h) => {
    const hl = String(h || '').toLowerCase();
    return /\b(fy|f\.?y\.?|fin(?:ancial)?\s*y(?:ea)?r)\b/.test(hl) && !/assessment/.test(hl);
  });

  const dateHeaders = (headers || []).filter((h) => {
    const hl = String(h || '').toLowerCase();
    return /\b(date|dt|invoice\s*date|bill\s*date)\b/.test(hl) && !/dob|birth|created|updated|due|valid|expir/.test(hl);
  });

  const datePrefs = dateHeaders.map((h) => {
    let dmyHints = 0;
    let mdyHints = 0;
    for (const r of rows || []) {
      const num = String(r?.[h] || '').trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
      if (num) {
        if (Number(num[1]) > 12) dmyHints++;
        if (Number(num[2]) > 12) mdyHints++;
      }
    }
    return { header: h, preferMdy: mdyHints > dmyHints };
  });

  return (row) => {
    for (const h of fyHeaders) {
      const fy = normalizeFinancialYear(row?.[h]);
      if (fy) return fy;
    }
    for (const dp of datePrefs) {
      const fy = parseDateValueToFy(row?.[dp.header], dp.preferMdy);
      if (fy) return fy;
    }
    return null;
  };
}

function detectSheetFinancialYears(headers = [], rows = []) {
  const fyHeaders = (headers || []).filter((h) => {
    const hl = String(h || '').toLowerCase();
    return /\b(fy|f\.?y\.?|fin(?:ancial)?\s*y(?:ea)?r)\b/.test(hl) && !/assessment/.test(hl);
  });

  const fyCounts = {};
  for (const h of fyHeaders) {
    for (const r of rows || []) {
      const fy = normalizeFinancialYear(r?.[h]);
      if (fy) fyCounts[fy] = (fyCounts[fy] || 0) + 1;
    }
  }
  const fyEntries = Object.entries(fyCounts).sort((a, b) => b[1] - a[1]);
  if (fyEntries.length > 0) {
    return {
      detectedFys: fyEntries.map(([k]) => k),
      primaryFy: fyEntries[0][0],
      source: 'fy_column',
      counts: fyCounts,
    };
  }

  const dateHeaders = (headers || []).filter((h) => {
    const hl = String(h || '').toLowerCase();
    return /\b(date|dt|invoice\s*date|bill\s*date)\b/.test(hl) && !/dob|birth|created|updated|due|valid|expir/.test(hl);
  });

  if (dateHeaders.length > 0) {
    const dateCounts = {};
    for (const h of dateHeaders) {
      let dmyHints = 0;
      let mdyHints = 0;
      for (const r of rows || []) {
        const num = String(r?.[h] || '').trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
        if (num) {
          if (Number(num[1]) > 12) dmyHints++;
          if (Number(num[2]) > 12) mdyHints++;
        }
      }
      const preferMdy = mdyHints > dmyHints;
      for (const r of rows || []) {
        const fy = parseDateValueToFy(r?.[h], preferMdy);
        if (fy) dateCounts[fy] = (dateCounts[fy] || 0) + 1;
      }
    }
    const dateEntries = Object.entries(dateCounts).sort((a, b) => b[1] - a[1]);
    if (dateEntries.length > 0) {
      return {
        detectedFys: dateEntries.map(([k]) => k),
        primaryFy: dateEntries[0][0],
        source: 'date_column',
        counts: dateCounts,
      };
    }
  }

  return { detectedFys: [], primaryFy: null, source: null, counts: {} };
}

/**
 * Parse a file buffer or path into sheets with smart header/column detection.
 * Rejects .pdf and unsupported extensions with clear messages.
 */
function parseUploadedFile({ fileName, base64Data = null, filePath = null }) {
  const ext = path.extname(fileName || '').toLowerCase();
  if (ext === '.pdf') {
    return {
      success: false,
      error: `PDF files are not supported ("${fileName}"). Please upload Excel (.xlsx, .xls, .xlsm) or .csv files.`,
    };
  }
  if (!SUPPORTED_EXTS.has(ext)) {
    return {
      success: false,
      error: `Unsupported file format "${ext || 'unknown'}" for "${fileName}". Supported formats: .xlsx, .xls, .xlsm, .csv.`,
    };
  }

  try {
    const wb = base64Data
      ? xlsx.read(Buffer.from(base64Data, 'base64'), { type: 'buffer' })
      : xlsx.readFile(filePath);

    const sheets = [];
    for (const sheetName of wb.SheetNames) {
      const ws = wb.Sheets[sheetName];
      const aoa = xlsx.utils.sheet_to_json(ws, { header: 1, defval: '' });
      const table = extractSheetTable(ws);
      if (table.headers.length === 0 || table.rows.length === 0) continue;
      const autoMapping = autoDetectColumnMapping(table.headers, table.rows);
      const fyInfo = detectSheetFinancialYears(table.headers, table.rows);
      const id = `${fileName}::${sheetName}`;
      cachedSheetAoa.set(id, { fileName, sheetName, aoa });
      sheets.push({
        id,
        fileName,
        sheetName,
        rowCount: table.rows.length,
        totalRawRows: aoa.length,
        headerRowIndex: table.headerRowIndex,
        headers: table.headers,
        samplesByColumn: table.samplesByColumn,
        autoMapping,
        detectedFys: fyInfo.detectedFys,
        primaryDetectedFy: fyInfo.primaryFy,
        fySource: fyInfo.source,
        rows: table.rows,
      });
    }

    if (sheets.length === 0) {
      return { success: false, error: `No non-empty data sheets found in "${fileName}".` };
    }

    return { success: true, fileName, sheets };
  } catch (err) {
    return { success: false, error: `Could not read "${fileName}": ${err.message}` };
  }
}

function reparseSheetWithHeaderRow(sheetId, headerRowIndex, transactionType = null) {
  const cached = cachedSheetAoa.get(sheetId);
  if (!cached) return null;
  const ws = xlsx.utils.aoa_to_sheet(cached.aoa);
  const table = extractSheetTable(ws, headerRowIndex);
  const autoMapping = autoDetectColumnMapping(table.headers, table.rows, transactionType);
  const fyInfo = detectSheetFinancialYears(table.headers, table.rows);
  return {
    id: sheetId,
    fileName: cached.fileName,
    sheetName: cached.sheetName,
    rowCount: table.rows.length,
    totalRawRows: cached.aoa.length,
    headerRowIndex: table.headerRowIndex,
    headers: table.headers,
    samplesByColumn: table.samplesByColumn,
    autoMapping,
    detectedFys: fyInfo.detectedFys,
    primaryDetectedFy: fyInfo.primaryFy,
    fySource: fyInfo.source,
    rows: table.rows,
  };
}

function redetectMappingForSheet(sheetId, transactionType = null, headerRowIndex = null) {
  const cached = cachedSheetAoa.get(sheetId);
  if (!cached) return null;
  const ws = xlsx.utils.aoa_to_sheet(cached.aoa);
  const table = extractSheetTable(ws, headerRowIndex);
  return autoDetectColumnMapping(table.headers, table.rows, transactionType);
}

module.exports = {
  STANDARD_FIELDS,
  SUPPORTED_EXTS,
  normalizeFinancialYear,
  detectSheetFinancialYears,
  getRowFyExtractor,
  parseUploadedFile,
  autoDetectColumnMapping,
  reparseSheetWithHeaderRow,
  redetectMappingForSheet,
};
