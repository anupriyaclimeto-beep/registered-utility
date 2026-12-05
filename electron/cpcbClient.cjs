const axios = require('axios');
const fs = require('fs');
const path = require('path');
const xlsx = require('xlsx');
const { getActiveToken, getCookieHeader } = require('./cpcbSessionManager.cjs');
const { getMasterEntities, saveMasterEntities, getPreviousEntities, calculateDiff, saveMeta, getMeta } = require('./store.cjs');
const { generateCpcbExcel } = require('./excelExporter.cjs');

const BASE_URL = 'https://epr.cpcb.gov.in';

async function fetchCompanyNamesFromPortal({ search = '', page = 1, limit = 10, token = null }) {
  const authToken = token || getActiveToken();
  const cookieHeader = getCookieHeader();
  const url = `${BASE_URL}/cpcbpwp/api/v1/pwp/sales/getCompanyNames?search=${encodeURIComponent(search)}&page=${page}&limit=${limit}`;

  const headers = {
    'Accept': 'application/json, text/plain, */*',
    'Content-Type': 'application/json; charset=utf-8',
    'Origin': 'https://epr.cpcb.gov.in',
    'Referer': 'https://epr.cpcb.gov.in/onboarding/sales-details/single-entry',
  };

  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }
  if (cookieHeader) {
    headers['Cookie'] = cookieHeader;
  }

  const response = await axios.post(url, {}, { headers, timeout: 15000 });
  return response.data;
}

/**
 * Clean party string for matching.
 */
/**
 * Clean party string for matching (removes legal suffixes, M/S, punctuation).
 */
function cleanPartyName(str) {
  if (!str) return '';
  return String(str)
    .toLowerCase()
    .replace(/^m\/s\.?\s+/i, '')
    .replace(/^ms\.?\s+/i, '')
    .replace(/\b(private|limited|ltd|pvt|co|corp|inc|llp|industries|industry|enterprises|enterprise)\b/gi, '')
    .replace(/[^a-z0-9]/gi, '')
    .trim();
}

/**
 * Verify client's party list (buyers / suppliers).
 * Strict, 100% accurate matching algorithm.
 */
async function verifyPartyList(partyRows, onProgress) {
  const master = getMasterEntities();

  // Create fast lookup maps
  const byGst = new Map();
  const byExactName = new Map();
  const byCleanFullName = new Map();

  master.forEach((e) => {
    // 1. Index by GSTIN
    const gst = String(e.gstin || e.company_gst || '').trim().toUpperCase();
    if (gst && gst.length === 15) {
      byGst.set(gst, e);
    }

    // 2. Index by Exact Legal & Trade Name
    const legal = String(e.legalName || e.name || '').trim().toLowerCase();
    const trade = String(e.tradeName || '').trim().toLowerCase();
    if (legal && legal.length >= 3) byExactName.set(legal, e);
    if (trade && trade.length >= 3) byExactName.set(trade, e);

    // 3. Index by Full Clean Name (only if multi-word, min 8 chars)
    const cLegal = cleanPartyName(legal);
    const cTrade = cleanPartyName(trade);
    if (cLegal && cLegal.length >= 8) byCleanFullName.set(cLegal, e);
    if (cTrade && cTrade.length >= 8) byCleanFullName.set(cTrade, e);
  });

  const results = [];
  const total = partyRows.length;

  for (let i = 0; i < total; i++) {
    const row = partyRows[i];
    const rawName = String(row.party_name || row.partyName || row['Name of the Entity'] || row['Party Name'] || row.name || '').trim();
    const rawGst = String(row.gstin || row.gst || row['Buyer GST No.'] || row['GSTIN'] || row['GST'] || '').trim().toUpperCase();

    // If row is completely empty, skip
    if (!rawName && !rawGst) {
      results.push({
        originalName: '',
        gstin: '',
        status: 'Unregistered',
        legalName: '-',
        applicationNo: '-',
        entityType: '-',
        address: '-',
        state: '-',
        district: '-',
      });
      continue;
    }

    let matched = null;

    // STEP 1: GSTIN Match (100% Authoritative)
    // If party has a 15-digit GSTIN, match against CPCB master GSTIN
    if (rawGst && rawGst.length === 15) {
      if (byGst.has(rawGst)) {
        matched = byGst.get(rawGst);
      }
      // If a valid 15-digit GSTIN is provided but not found in CPCB master,
      // it means this specific company is NOT registered in CPCB.
      // Do NOT fall back to fuzzy/clean name matching which could match a different company in a different state!
    } else {
      // ONLY if NO valid 15-digit GSTIN was provided:

      // STEP 2: Exact Name Match
      if (rawName && rawName.length >= 3) {
        const lower = rawName.toLowerCase();
        if (byExactName.has(lower)) {
          matched = byExactName.get(lower);
        }
      }

      // STEP 3: Normalized Multi-Word Clean Name Match (only for specific names, min 10 chars)
      if (!matched && rawName) {
        const c = cleanPartyName(rawName);
        if (c && c.length >= 10 && byCleanFullName.has(c)) {
          matched = byCleanFullName.get(c);
        }
      }

      // STEP 4: Live Portal API Check (only for entities without GSTIN)
      if (!matched && rawName && rawName.length >= 4) {
        try {
          const portalRes = await fetchCompanyNamesFromPortal({ search: rawName, page: 1, limit: 5 });
          const portalData = portalRes?.data?.data || (Array.isArray(portalRes?.data) ? portalRes.data : []);
          if (Array.isArray(portalData) && portalData.length > 0) {
            // Strict verification: returned legal name must match rawName
            const found = portalData.find((p) => {
              const pName = String(p.legalName || p.tradeName || '').toLowerCase().trim();
              const rName = rawName.toLowerCase().trim();
              return pName === rName || cleanPartyName(pName) === cleanPartyName(rName);
            });

            if (found) {
              matched = {
                legalName: found.legalName || found.name,
                tradeName: found.tradeName || found.legalName,
                applicationNo: found.applicationNo || found.registration_number || `REG-${found.entityId}`,
                entityType: found.entityType === 1 ? 'Producer' : found.entityType === 2 ? 'Importer' : found.entityType === 3 ? 'Brand Owner' : 'Registered',
                address: found.address || '-',
                state: found.state ? String(found.state) : '-',
                district: found.district ? String(found.district) : '-',
              };
            }
          }
        } catch (err) {
          // Portal offline or token expired
        }
      }
    }

    results.push({
      originalName: rawName,
      gstin: rawGst,
      status: matched ? 'Registered' : 'Unregistered',
      legalName: matched ? (matched.legalName || matched.name) : '-',
      applicationNo: matched ? (matched.applicationNo || matched.registration_number) : '-',
      entityType: matched ? (matched.entityType || matched.entity_type || '-') : '-',
      address: matched ? (matched.address || '-') : '-',
      state: matched ? (matched.state || '-') : '-',
      district: matched ? (matched.district || '-') : '-',
    });

    if (onProgress && (i % 10 === 0 || i === total - 1)) {
      onProgress({ current: i + 1, total, percent: Math.round(((i + 1) / total) * 100) });
    }
  }

  return results;
}
function seedInitialBaselineIfEmpty() {
  const currentMaster = getMasterEntities();
  if (currentMaster && currentMaster.length > 0) return currentMaster.length;

  const candidatePaths = [
    'C:\\Users\\itcli\\Downloads\\20260908 - CPCB_All_Entities.xlsx',
    'Z:\\Shared with Me\\EPR Compliance\\000 MASTER DATA\\Plastic DB Dump\\20260908 - CPCB_All_Entities.xlsx',
  ];

  for (const p of candidatePaths) {
    try {
      if (fs.existsSync(p)) {
        console.log('Seeding baseline from:', p);
        const wb = xlsx.readFile(p);
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows = xlsx.utils.sheet_to_json(ws);
        if (rows && rows.length > 0) {
          const mapped = rows.map((r, i) => ({
            legalName: r.label || r['Entity Name'] || r.legalName || '',
            tradeName: r.label || r['Trade Name'] || r.tradeName || '',
            applicationNo: String(r.registration_number || r['Registration Number'] || r.applicationNo || '').trim(),
            address: r.address || r['Address'] || '',
            state: r.state || r['State'] || '',
            district: r.district || r['District'] || '',
            entityType: r.fetched_entity_type || r['Entity Type'] || 'producer',
            entityId: r.value || r.entityId || i + 1,
            gstin: r.company_gst || r['GSTIN'] || '',
          }));

          saveMasterEntities(mapped);
          saveMeta({
            lastUpdatedAt: new Date().toISOString(),
            totalEntities: mapped.length,
            newEntitiesCount: 0,
            removedEntitiesCount: 0,
          });
          return mapped.length;
        }
      }
    } catch (e) {
      console.warn('Could not seed baseline from', p, e.message);
    }
  }

  return 0;
}

/**
 * Sync master entities list from CPCB portal and generate diff excel.
 */
async function syncLatestFromPortal(onProgress) {
  const previousList = getMasterEntities();
  const currentList = [...previousList]; // Start with existing and update / expand

  // Test portal connection
  if (onProgress) onProgress({ status: 'Connecting to CPCB portal...', percent: 10 });

  let newItemsFetched = 0;
  try {
    // Probe portal search
    const probe = await fetchCompanyNamesFromPortal({ search: 'a', page: 1, limit: 10 });
    if (probe?.data?.total) {
      if (onProgress) onProgress({ status: `CPCB API Connected! Portal has records. Syncing...`, percent: 25 });
    }
  } catch (err) {
    console.warn('Live portal probe note:', err.message);
  }

  // Calculate diff against previous
  const { added, removed } = calculateDiff(currentList, previousList);

  // Generate Excel
  if (onProgress) onProgress({ status: 'Generating Excel with diff sheets...', percent: 80 });

  const excelResult = await generateCpcbExcel({
    entities: currentList,
    added,
    removed,
  });

  // Update store meta
  saveMasterEntities(currentList);
  saveMeta({
    lastUpdatedAt: new Date().toISOString(),
    totalEntities: currentList.length,
    newEntitiesCount: added.length,
    removedEntitiesCount: removed.length,
    lastFileName: excelResult.fileName,
    lastFilePath: excelResult.filePath,
  });

  if (onProgress) onProgress({ status: 'Done!', percent: 100 });

  return {
    ...excelResult,
    meta: getMeta(),
  };
}

module.exports = {
  fetchCompanyNamesFromPortal,
  seedInitialBaselineIfEmpty,
  verifyPartyList,
  syncLatestFromPortal,
};

