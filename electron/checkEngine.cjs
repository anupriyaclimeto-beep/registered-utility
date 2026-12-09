const store = require('./store.cjs');
const { normalizeFinancialYear, detectSheetFinancialYears, getRowFyExtractor } = require('./excelParser.cjs');
const {
  evaluateRegistrationsGroup,
  normalizeTransactionType,
  isTransactionTypeAllowed,
  ELIGIBLE,
  NOT_ELIGIBLE,
  REVIEW,
  TBC,
  NOT_REGISTERED,
} = require('./eligibility.cjs');

function computeCheckLabels({ validGstin, activeGstRegsCount, panOverallResult }) {
  const gstCheckStatus = validGstin && activeGstRegsCount > 0 ? 'GST Available' : 'GST Not Available';
  let panCheckStatus = panOverallResult || NOT_REGISTERED;
  if (panOverallResult === ELIGIBLE) panCheckStatus = 'PAN Eligible';
  else if (panOverallResult === NOT_ELIGIBLE) panCheckStatus = 'PAN Not Eligible';
  else if (panOverallResult === REVIEW || panOverallResult === TBC) panCheckStatus = 'PAN Review Required';
  return { gstCheckStatus, panCheckStatus };
}
const { fetchBulkGstDetails } = require('./gstClient.cjs');

function mergeRegistrationHistory(existingRegs = [], baseRecords = [], now) {
  const map = new Map();
  for (const old of existingRegs) {
    map.set(old.regKey, { ...old });
  }
  const activeKeys = new Set();

  for (const rec of baseRecords) {
    activeKeys.add(rec.regKey);
    const prev = map.get(rec.regKey);
    if (prev) {
      map.set(rec.regKey, {
        ...prev,
        gstin: rec.gstin || prev.gstin,
        pan: rec.pan || prev.pan,
        regType: rec.regType,
        regNumber: rec.regNumber || prev.regNumber,
        state: rec.state || prev.state,
        legalName: rec.legalName || prev.legalName,
        status: 'Active',
        lastSeenAt: now,
        revokedDetectedAt: null,
      });
    } else {
      map.set(rec.regKey, {
        regKey: rec.regKey,
        gstin: rec.gstin,
        pan: rec.pan,
        regType: rec.regType,
        regNumber: rec.regNumber,
        state: rec.state,
        legalName: rec.legalName,
        status: 'Active',
        firstSeenAt: now,
        lastSeenAt: now,
        revokedDetectedAt: null,
      });
    }
  }

  for (const [key, reg] of map.entries()) {
    if (reg.status === 'Active' && !activeKeys.has(key)) {
      reg.status = 'Inactive / Possibly Revoked';
      reg.revokedDetectedAt = now;
    }
  }

  return Array.from(map.values());
}

function buildTransactionSummary(rows) {
  const byTx = {};
  const initBucket = () => ({
    total: 0,
    eligible: 0,
    notEligible: 0,
    reviewRequired: 0,
    notRegistered: 0,
    confirmed: 0,
  });

  for (const tx of ['Purchase', 'Sales', 'Scrap Sales']) {
    byTx[tx] = initBucket();
  }
  const overall = initBucket();

  for (const r of rows) {
    const bucket = byTx[r.transactionType] || (byTx[r.transactionType] = initBucket());
    bucket.total++;
    overall.total++;

    if (r.gstOverallResult === ELIGIBLE) {
      bucket.eligible++;
      overall.eligible++;
    } else if (r.gstOverallResult === NOT_ELIGIBLE) {
      bucket.notEligible++;
      overall.notEligible++;
    } else if (r.gstOverallResult === REVIEW) {
      bucket.reviewRequired++;
      overall.reviewRequired++;
    } else {
      bucket.notRegistered++;
      overall.notRegistered++;
    }

    if (r.clientConfirmed) {
      bucket.confirmed++;
      overall.confirmed++;
    }
  }

  return { byTx, overall };
}

async function syncBdLeadsFromRun(userId, entity, runId, rows, now) {
  const leads = await store.getBdLeads(userId);
  const clientTypeLabel = (entity.registrationTypes || []).join(', ');

  for (const r of rows) {
    const flags = r.flags || [];
    if (
      flags.includes('Not Applicable – Foreign Party') ||
      flags.includes('Not Registered – Expected Source') ||
      flags.includes('Insufficient Data')
    ) {
      continue;
    }

    const leadKey = r.validGstin || (r.validPan ? `PAN:${r.validPan}` : '');
    if (!leadKey) continue;

    if (r.gstOverallResult === NOT_REGISTERED || r.gstOverallResult === NOT_ELIGIBLE) {
      const leadType =
        r.gstOverallResult === NOT_REGISTERED ? 'Not Registered' : 'Registered – EPR Not Eligible';
      const existing = leads[leadKey];
      const roleDesc = `${r.transactionType === 'Purchase' ? 'Supplier' : r.transactionType === 'Scrap Sales' ? 'Scrap Buyer' : 'Customer'} of ${clientTypeLabel}`;
      const seenEntry = {
        entityId: entity.id,
        internalRefNo: entity.internalRefNo,
        entityName: entity.name,
        runId,
      };

      const regSummary = [r.gstEligibleText, r.gstNotEligibleText, r.gstReviewText]
        .filter((t) => t && t !== '–')
        .join('\n') || '–';

      if (existing) {
        const seenClients = Array.isArray(existing.seenClients) ? [...existing.seenClients] : [];
        if (!seenClients.some((c) => c.entityId === entity.id)) {
          seenClients.push(seenEntry);
        }
        const roles = new Set(existing.rolesList || (existing.roleSeenInClientData ? [existing.roleSeenInClientData] : []));
        roles.add(roleDesc);

        leads[leadKey] = {
          ...existing,
          leadType,
          partyName: r.gstLegalName && r.gstLegalName !== '–' ? r.gstLegalName : (r.clientPartyName || existing.partyName),
          gstin: r.validGstin || existing.gstin,
          pan: r.validPan || existing.pan,
          state: r.gstState && r.gstState !== '–' ? r.gstState : (r.clientState || existing.state),
          gstContact: r.gstContact && r.gstContact !== '–' ? r.gstContact : existing.gstContact,
          gstEmail: r.gstEmail && r.gstEmail !== '–' ? r.gstEmail : existing.gstEmail,
          clientContact: r.clientContact && r.clientContact !== '–' ? r.clientContact : existing.clientContact,
          clientEmail: r.clientEmail && r.clientEmail !== '–' ? r.clientEmail : existing.clientEmail,
          currentRegistrations: regSummary,
          rolesList: Array.from(roles),
          roleSeenInClientData: Array.from(roles).join('; '),
          seenClients,
          seenDatasetCount: seenClients.length,
          panOverallResult: r.panOverallResult,
          lastVerifiedAt: now,
          status: existing.status === 'Closed' ? 'New' : existing.status,
          closedAt: existing.status === 'Closed' ? null : existing.closedAt,
        };
      } else {
        leads[leadKey] = {
          key: leadKey,
          leadType,
          partyName: r.gstLegalName && r.gstLegalName !== '–' ? r.gstLegalName : (r.clientPartyName || 'Unknown'),
          gstin: r.validGstin || '',
          pan: r.validPan || '',
          state: r.gstState && r.gstState !== '–' ? r.gstState : (r.clientState || '–'),
          gstContact: r.gstContact || '–',
          gstEmail: r.gstEmail || '–',
          clientContact: r.clientContact || '–',
          clientEmail: r.clientEmail || '–',
          currentRegistrations: regSummary,
          rolesList: [roleDesc],
          roleSeenInClientData: roleDesc,
          seenClients: [seenEntry],
          seenDatasetCount: 1,
          panOverallResult: r.panOverallResult,
          lastVerifiedAt: now,
          createdAt: now,
          status: 'New',
          sharedAt: null,
          closedAt: null,
          remarks: '',
        };
      }
    } else if (r.gstOverallResult === ELIGIBLE && leads[leadKey] && leads[leadKey].status !== 'Closed') {
      leads[leadKey] = {
        ...leads[leadKey],
        status: 'Closed',
        closedAt: now,
        lastVerifiedAt: now,
        panOverallResult: r.panOverallResult,
        closeReason: `EPR Eligible (${entity.internalRefNo})`,
      };
    }
  }

  await store.saveBdLeads(userId, leads);
}

/**
 * Core evaluation pipeline for prepared party items.
 */
async function evaluatePreparedItems(entity, items, { forceRefresh = false, onProgress = null } = {}) {
  const config = await store.getConfig();
  const matrix = await store.getEligibilityMatrix();
  const neededKeys = [];
  const neededGstins = [];
  const neededPans = [];
  for (const item of items) {
    if (item.skipCheck) continue;
    const mk = item.validGstin || (item.validPan ? `PAN:${item.validPan}` : '');
    if (mk) neededKeys.push(mk);
    if (item.validGstin) neededGstins.push(item.validGstin);
    if (item.validPan) neededPans.push(item.validPan);
  }
  const [partyMaster, baseLookup] = await Promise.all([
    store.getPartyMasterMap(neededKeys),
    store.bulkLookupBase(neededGstins, neededPans),
  ]);
  const updatedMasterEntries = {};
  const now = new Date().toISOString();
  const thresholdMs = (Number(config.thresholdDays) || 30) * 86400000;
  const clientTypes = entity.registrationTypes || [];
  const isImporterClient = clientTypes.some(
    (t) => t === 'PIBO – Importer' || t === 'SIMP – Importer of Raw Material'
  );
  const isRecyclerClient = clientTypes.includes('PWP – Recycler');

  if (onProgress) onProgress({ status: 'Checking Master Database & threshold...', percent: 15 });

function hasLiveGstData(entry) {
  const st = String(entry?.gstDetails?.gstStatus || '').trim();
  return Boolean(st && st !== '–' && !st.includes('Base Excel'));
}

  // Identify GSTINs needing fresh GST API call
  const hasGstZen = config.gstProvider === 'gstzen' && Boolean(config.gstzenToken);
  const hasClimeto = config.gstProvider === 'climeto' && Boolean(config.gstApiToken);
  const apiConfigured = hasGstZen || hasClimeto;

  const gstinsForApi = [];
  for (const item of items) {
    if (item.skipCheck || !item.validGstin) continue;
    const cached = partyMaster[item.validGstin];
    const ageMs = cached?.lastVerifiedAt ? Date.now() - new Date(cached.lastVerifiedAt).getTime() : Infinity;
    if (forceRefresh || !cached || ageMs > thresholdMs || (apiConfigured && !hasLiveGstData(cached))) {
      gstinsForApi.push(item.validGstin);
    }
  }

  let gstApiResults = new Map();

  if (gstinsForApi.length > 0 && apiConfigured) {
    const uniqueCount = new Set(gstinsForApi).size;
    if (onProgress) {
      onProgress({
        status: `Calling ${hasGstZen ? 'GSTZen' : 'Climeto'} GST API for ${uniqueCount} unique GSTINs...`,
        percent: 35,
      });
    }
    gstApiResults = await fetchBulkGstDetails(gstinsForApi, {
      provider: config.gstProvider || 'gstzen',
      gstzenApiUrl: config.gstzenApiUrl,
      gstzenToken: config.gstzenToken,
      apiUrl: config.gstApiUrl,
      bearerToken: config.gstApiToken,
      forceRefresh,
      timeoutMs: config.gstApiTimeoutMs,
      batchSize: config.gstBatchSize,
      onProgress,
    });
  }

  if (onProgress) onProgress({ status: 'Evaluating GST & PAN EPR Eligibility...', percent: 70 });

  const evaluatedRows = [];
  const registrationDetails = [];

  for (let idx = 0; idx < items.length; idx++) {
    if (idx > 0 && idx % 2000 === 0) {
      if (onProgress) {
        onProgress({
          status: `Evaluating parties (${idx.toLocaleString('en-IN')} / ${items.length.toLocaleString('en-IN')})...`,
          percent: Math.min(88, 70 + Math.round((idx / items.length) * 18)),
        });
      }
      await new Promise((r) => setImmediate(r));
    }
    const item = items[idx];
    const flags = [...(item.validationFlags || [])];
    const txType = item.transactionType;

    // 1. Foreign party or Insufficient Data
    if (item.specialStatus === 'Not Applicable – Foreign Party') {
      flags.push('Not Applicable – Foreign Party');
      evaluatedRows.push({
        id: `ROW-${idx + 1}`,
        srNo: idx + 1,
        sourceFile: item.sourceFile,
        sourceSheet: item.sourceSheet,
        transactionType: txType,
        financialYear: item.financialYear || '',
        occurrences: item.occurrences || 1,
        excelRowNum: item.excelRowNum || null,
        clientPartyName: item.clientPartyName || '–',
        clientGstin: item.rawGstin || '–',
        clientPan: item.rawPan || '–',
        clientState: item.clientState || '–',
        clientContact: item.clientContact || '–',
        clientEmail: item.clientEmail || '–',
        clientAddress: item.clientAddress || '–',
        validGstin: '',
        validPan: '',
        gstLegalName: '–',
        gstTradeName: '–',
        gstStatus: '–',
        gstState: '–',
        gstAddress: '–',
        gstContact: '–',
        gstEmail: '–',
        gstEligibleText: '–',
        gstNotEligibleText: '–',
        gstReviewText: '–',
        gstOverallResult: 'Not Applicable – Foreign Party',
        gstCheckStatus: 'Not Applicable – Foreign Party',
        panEligibleText: '–',
        panNotEligibleText: '–',
        panReviewText: '–',
        panOverallResult: 'Not Applicable – Foreign Party',
        panCheckStatus: 'Not Applicable – Foreign Party',
        flags,
        dataSource: 'Skipped (Foreign Party)',
        lastVerifiedAt: now,
        clientConfirmed: false,
        confirmedBy: null,
        confirmedAt: null,
        remarks: '',
        apiError: null,
      });
      continue;
    }

    if (item.specialStatus === 'Insufficient Data') {
      flags.push('Insufficient Data');
      evaluatedRows.push({
        id: `ROW-${idx + 1}`,
        srNo: idx + 1,
        sourceFile: item.sourceFile,
        sourceSheet: item.sourceSheet,
        transactionType: txType,
        financialYear: item.financialYear || '',
        occurrences: item.occurrences || 1,
        excelRowNum: item.excelRowNum || null,
        clientPartyName: item.clientPartyName || '–',
        clientGstin: item.rawGstin || '–',
        clientPan: item.rawPan || '–',
        clientState: item.clientState || '–',
        clientContact: item.clientContact || '–',
        clientEmail: item.clientEmail || '–',
        clientAddress: item.clientAddress || '–',
        validGstin: '',
        validPan: '',
        gstLegalName: '–',
        gstTradeName: '–',
        gstStatus: '–',
        gstState: '–',
        gstAddress: '–',
        gstContact: '–',
        gstEmail: '–',
        gstEligibleText: '–',
        gstNotEligibleText: '–',
        gstReviewText: '–',
        gstOverallResult: 'Insufficient Data',
        gstCheckStatus: 'Insufficient Data',
        panEligibleText: '–',
        panNotEligibleText: '–',
        panReviewText: '–',
        panOverallResult: 'Insufficient Data',
        panCheckStatus: 'Insufficient Data',
        flags,
        dataSource: 'Validation Failed',
        lastVerifiedAt: now,
        clientConfirmed: false,
        confirmedBy: null,
        confirmedAt: null,
        remarks: item.validationNote || 'No valid GSTIN or PAN provided',
        apiError: null,
      });
      continue;
    }

    // Domestic supplier flag for Importer clients on Purchase
    if (isImporterClient && txType === 'Purchase' && item.validGstin) {
      flags.push('Domestic Supplier Flag');
    }

    const masterKey = item.validGstin || `PAN:${item.validPan}`;
    const existingMaster = partyMaster[masterKey];
    const ageMs = existingMaster?.lastVerifiedAt
      ? Date.now() - new Date(existingMaster.lastVerifiedAt).getTime()
      : Infinity;
    const isReused = Boolean(
      existingMaster &&
        !forceRefresh &&
        ageMs <= thresholdMs &&
        (!apiConfigured || hasLiveGstData(existingMaster))
    );

    // Lookup Base Excel CPCB registrations at both GST & PAN level
    const baseGstRegs = item.validGstin ? (baseLookup.byGstin.get(item.validGstin) || []) : [];
    const basePanRegs = item.validPan ? (baseLookup.byPan.get(item.validPan) || []) : [];

    // Merge history on GST master entry
    const mergedGstRegs = mergeRegistrationHistory(
      existingMaster?.registrations || [],
      baseGstRegs,
      now
    );

    if (mergedGstRegs.some((r) => r.status === 'Inactive / Possibly Revoked')) {
      flags.push('Inactive / Possibly Revoked');
    }

    // GST Portal details
    let gstDetails = existingMaster?.gstDetails || null;
    let apiError = null;
    let dataSource = isReused ? 'Master Database' : 'Base Excel + Fresh Check';

    if (!isReused && item.validGstin && gstApiResults.has(item.validGstin)) {
      const apiRes = gstApiResults.get(item.validGstin);
      if (apiRes.ok && apiRes.data) {
        gstDetails = apiRes.data;
        dataSource = 'Fresh Check (GST API + Base Excel)';
      } else if (!apiRes.skipped) {
        apiError = apiRes.error || 'GST API error';
        dataSource = 'Base Excel (GST API Failed)';
      }
    } else if (!gstDetails && baseGstRegs.length > 0) {
      const first = baseGstRegs[0];
      gstDetails = {
        gstin: first.gstin,
        legalName: first.legalName,
        tradeName: first.legalName,
        gstStatus: 'Active (Base Excel)',
        state: first.state,
        address: first.address,
        contact: first.mobile,
        email: '',
      };
      if (!isReused) dataSource = 'Base Excel';
    } else if (!gstDetails && basePanRegs.length > 0) {
      const first = basePanRegs[0];
      gstDetails = {
        gstin: item.validGstin || '',
        legalName: first.legalName,
        tradeName: first.legalName,
        gstStatus: '–',
        state: first.state,
        address: first.address,
        contact: first.mobile,
        email: '',
      };
      if (!isReused) dataSource = 'Base Excel';
    }

    // Evaluate GST-level registrations
    const gstEval = item.validGstin
      ? evaluateRegistrationsGroup(matrix, clientTypes, txType, mergedGstRegs)
      : {
          eligibleText: '–',
          notEligibleText: '–',
          reviewText: '–',
          overallResult: NOT_REGISTERED,
          evaluatedDetails: [],
        };

    // Build PAN-level registrations (combine merged GST regs + other GSTINs of same PAN from Base Excel)
    const panRegMap = new Map();
    for (const r of mergedGstRegs) panRegMap.set(r.regKey, r);
    for (const r of basePanRegs) {
      if (!panRegMap.has(r.regKey)) {
        panRegMap.set(r.regKey, {
          ...r,
          status: 'Active',
          firstSeenAt: now,
          lastSeenAt: now,
          revokedDetectedAt: null,
        });
      }
    }
    const panRegsAll = Array.from(panRegMap.values());
    const panEval = item.validPan
      ? evaluateRegistrationsGroup(matrix, clientTypes, txType, panRegsAll)
      : {
          eligibleText: '–',
          notEligibleText: '–',
          reviewText: '–',
          overallResult: NOT_REGISTERED,
          evaluatedDetails: [],
        };

    // Expected Source handling for PWP Recycler Purchase
    let finalGstOverall = gstEval.overallResult;
    if (isRecyclerClient && txType === 'Purchase' && finalGstOverall === NOT_REGISTERED) {
      finalGstOverall = 'Not Registered – Expected Source';
      flags.push('Not Registered – Expected Source');
    }

    // Persist in Party Master (storing client-file & GST-portal contacts separately)
    const verifiedTimestamp = isReused ? existingMaster.lastVerifiedAt : now;
    const updatedMasterEntry = {
      key: masterKey,
      gstin: item.validGstin || '',
      pan: item.validPan || '',
      gstDetails: gstDetails || null,
      clientContactLatest: {
        partyName: item.clientPartyName || '',
        state: item.clientState || '',
        contact: item.clientContact || '',
        email: item.clientEmail || '',
        address: item.clientAddress || '',
        updatedAt: now,
      },
      registrations: mergedGstRegs,
      lastVerifiedAt: apiError ? (existingMaster?.lastVerifiedAt || now) : verifiedTimestamp,
      clientConfirmed: existingMaster?.clientConfirmed || false,
      confirmedBy: existingMaster?.confirmedBy || null,
      confirmedAt: existingMaster?.confirmedAt || null,
    };
    partyMaster[masterKey] = updatedMasterEntry;
    updatedMasterEntries[masterKey] = updatedMasterEntry;

    // Collect Registration Details rows (GST & PAN level)
    for (const reg of gstEval.evaluatedDetails) {
      registrationDetails.push({
        partyName: item.clientPartyName || gstDetails?.legalName || '–',
        regLegalName: reg.legalName || gstDetails?.legalName || '–',
        gstinChecked: item.validGstin || item.validPan || '–',
        panChecked: item.validPan || '–',
        sourceSheet: item.sourceSheet || '',
        transactionType: txType,
        checkLevel: 'GST Level',
        regGstin: reg.gstin || item.validGstin || '–',
        regType: reg.regType,
        regNumber: reg.regNumber || '–',
        state: reg.state || '–',
        regStatus: reg.status || 'Active',
        eprResult: reg.eprResult,
        revokedDetectedAt: reg.revokedDetectedAt || null,
      });
    }
    for (const reg of panEval.evaluatedDetails) {
      registrationDetails.push({
        partyName: item.clientPartyName || gstDetails?.legalName || '–',
        regLegalName: reg.legalName || gstDetails?.legalName || '–',
        gstinChecked: item.validGstin || item.validPan || '–',
        panChecked: item.validPan || '–',
        sourceSheet: item.sourceSheet || '',
        transactionType: txType,
        checkLevel: 'PAN Level',
        regGstin: reg.gstin || '–',
        regType: reg.regType,
        regNumber: reg.regNumber || '–',
        state: reg.state || '–',
        regStatus: reg.status || 'Active',
        eprResult: reg.eprResult,
        revokedDetectedAt: reg.revokedDetectedAt || null,
      });
    }

    const activeGstRegsCount = mergedGstRegs.filter((r) => r.status !== 'Inactive / Possibly Revoked').length;
    const { gstCheckStatus, panCheckStatus } = computeCheckLabels({
      validGstin: item.validGstin,
      activeGstRegsCount,
      panOverallResult: panEval.overallResult,
    });

    evaluatedRows.push({
      id: `ROW-${idx + 1}`,
      srNo: idx + 1,
      dedupKey: item.dedupKey || '',
      sourceFile: item.sourceFile,
      sourceSheet: item.sourceSheet,
      transactionType: txType,
      financialYear: item.financialYear || '',
      occurrences: item.occurrences || 1,
      excelRowNum: item.excelRowNum || null,
      clientPartyName: item.clientPartyName || '–',
      clientGstin: item.rawGstin || '–',
      clientPan: item.validPan || item.rawPan || '–',
      clientState: item.clientState || '–',
      clientContact: item.clientContact || '–',
      clientEmail: item.clientEmail || '–',
      clientAddress: item.clientAddress || '–',
      validGstin: item.validGstin || '',
      validPan: item.validPan || '',
      gstLegalName: gstDetails?.legalName || '–',
      gstTradeName: gstDetails?.tradeName || '–',
      gstStatus: gstDetails?.gstStatus || '–',
      gstState: gstDetails?.state || '–',
      gstAddress: gstDetails?.address || '–',
      gstContact: gstDetails?.contact || '–',
      gstEmail: gstDetails?.email || '–',
      gstEligibleText: gstEval.eligibleText,
      gstNotEligibleText: gstEval.notEligibleText,
      gstReviewText: gstEval.reviewText,
      gstOverallResult: finalGstOverall,
      gstCheckStatus,
      panEligibleText: panEval.eligibleText,
      panNotEligibleText: panEval.notEligibleText,
      panReviewText: panEval.reviewText,
      panOverallResult: panEval.overallResult,
      panCheckStatus,
      flags: [...new Set(flags)],
      dataSource,
      lastVerifiedAt: verifiedTimestamp,
      clientConfirmed: Boolean(updatedMasterEntry.clientConfirmed),
      confirmedBy: updatedMasterEntry.confirmedBy,
      confirmedAt: updatedMasterEntry.confirmedAt,
      remarks: item.validationNote || '',
      apiError,
    });
  }

  await store.savePartyMasterEntries(updatedMasterEntries);
  return { evaluatedRows, registrationDetails };
}

/**
 * Prepare deduplicated party rows from selected sheets & mappings, then run check.
 */
async function runCheckForEntity(
  { userId = 'local-default', userName = 'Ops User', entityId, financialYear, sheets = [], forceRefresh = false, mergeDuplicates = true },
  onProgress
) {
  const entities = await store.getClientEntities(userId);
  const entity = entities.find((e) => e.id === entityId);
  if (!entity) throw new Error('Client entity not found');

  const clientTypes = entity.registrationTypes || [];
  const fallbackFy = normalizeFinancialYear(financialYear || entity.financialYear) || '2026-27';
  const detectedRunFyCounts = {};
  for (const sheet of sheets) {
    const txType = normalizeTransactionType(sheet.transactionType);
    const allowedCheck = isTransactionTypeAllowed(clientTypes, txType);
    if (!allowedCheck.allowed) {
      const err = new Error(`${sheet.fileName || 'Uploaded file'} (${sheet.sheetName || txType}): ${allowedCheck.reason}`);
      err.statusCode = 400;
      throw err;
    }
    const sheetHeaders =
      Array.isArray(sheet.headers) && sheet.headers.length > 0
        ? sheet.headers
        : sheet.rows?.[0]
        ? Object.keys(sheet.rows[0]).filter((k) => k !== '__excelRowNum')
        : [];
    const fyInfo = detectSheetFinancialYears(sheetHeaders, sheet.rows || []);
    for (const [fy, cnt] of Object.entries(fyInfo.counts || {})) {
      detectedRunFyCounts[fy] = (detectedRunFyCounts[fy] || 0) + cnt;
    }
  }
  const detectedRunFySorted = Object.entries(detectedRunFyCounts).sort((a, b) => b[1] - a[1]);
  const effectiveRunFy = detectedRunFySorted[0]?.[0] || fallbackFy;
  const isImporterClient = clientTypes.some(
    (t) => t === 'PIBO – Importer' || t === 'SIMP – Importer of Raw Material'
  );

  if (onProgress) onProgress({ status: 'Validating & preparing uploaded rows...', percent: 5 });

  let rawRowsTotal = 0;
  let emptySkippedCount = 0;
  let duplicateMergedCount = 0;

  const preparedItems = [];
  const originalSheets = [];
  for (const sheet of sheets) {
    const txType = normalizeTransactionType(sheet.transactionType);
    const map = sheet.mapping || {};
    const dedupMap = new Map();
    const sheetHeaders =
      Array.isArray(sheet.headers) && sheet.headers.length > 0
        ? sheet.headers
        : sheet.rows?.[0]
        ? Object.keys(sheet.rows[0]).filter((k) => k !== '__excelRowNum')
        : [];
    const sheetFyInfo = detectSheetFinancialYears(sheetHeaders, sheet.rows || []);
    const sheetPrimaryFy = sheetFyInfo.primaryFy || effectiveRunFy;
    const extractRowFy = getRowFyExtractor(sheetHeaders, sheet.rows || []);
    const sheetRowLinks = [];

    for (const row of sheet.rows || []) {
      rawRowsTotal++;
      const partyName = map.partyName ? String(row[map.partyName] || '').trim() : '';
      const rawGstin = map.gstin ? String(row[map.gstin] || '').trim().toUpperCase().replace(/\s+/g, '') : '';
      let rawPan = map.pan ? String(row[map.pan] || '').trim().toUpperCase().replace(/\s+/g, '') : '';
      const state = map.state ? String(row[map.state] || '').trim() : '';
      const contact = map.contact ? String(row[map.contact] || '').trim() : '';
      const email = map.email ? String(row[map.email] || '').trim() : '';
      const address = map.address ? String(row[map.address] || '').trim() : '';

      if (!partyName && !rawGstin && !rawPan) {
        emptySkippedCount++;
        sheetRowLinks.push({ rawRow: row, dedupKey: '', skippedEmpty: true });
        continue;
      }

      const validGstin = store.isValidGstin(rawGstin) ? rawGstin : '';
      if (!rawPan && validGstin) rawPan = store.derivePanFromGstin(validGstin);
      const validPan = store.isValidPan(rawPan) ? rawPan : '';

      const validationFlags = [];
      let validationNote = '';
      if (rawGstin && !validGstin) {
        validationNote = `Invalid GSTIN format in row ${row.__excelRowNum || '?'}: "${rawGstin}"`;
      } else if (rawPan && !validPan) {
        validationNote = `Invalid PAN format in row ${row.__excelRowNum || '?'}: "${rawPan}"`;
      }

      let specialStatus = null;
      let skipCheck = false;
      if (isImporterClient && txType === 'Purchase' && !rawGstin && !validPan) {
        specialStatus = 'Not Applicable – Foreign Party';
        skipCheck = true;
      } else if (!validGstin && !validPan) {
        specialStatus = 'Insufficient Data';
        skipCheck = true;
      }

      const dedupKey = validGstin || (validPan ? `PAN:${validPan}` : `NAME:${partyName.toLowerCase()}`);
      sheetRowLinks.push({ rawRow: row, dedupKey, transactionType: txType });

      if (mergeDuplicates && dedupMap.has(dedupKey)) {
        dedupMap.get(dedupKey).occurrences += 1;
        duplicateMergedCount++;
        continue;
      }

      const rowFy = extractRowFy(row) || sheetPrimaryFy;
      const item = {
        dedupKey,
        sourceFile: sheet.fileName,
        sourceSheet: sheet.sheetName,
        transactionType: txType,
        financialYear: rowFy,
        excelRowNum: row.__excelRowNum || null,
        occurrences: 1,
        clientPartyName: partyName,
        rawGstin,
        rawPan,
        validGstin,
        validPan,
        clientState: state,
        clientContact: contact,
        clientEmail: email,
        clientAddress: address,
        validationFlags,
        validationNote,
        specialStatus,
        skipCheck,
      };
      if (mergeDuplicates) dedupMap.set(dedupKey, item);
      preparedItems.push(item);
    }

    if (sheetRowLinks.length <= 25000) {
      originalSheets.push({
        fileName: sheet.fileName,
        sheetName: sheet.sheetName,
        transactionType: txType,
        headers: sheetHeaders,
        entries: sheetRowLinks,
      });
    }
  }

  const { evaluatedRows, registrationDetails } = await evaluatePreparedItems(entity, preparedItems, {
    forceRefresh,
    onProgress,
  });

  if (onProgress) onProgress({ status: 'Saving check run & updating BD leads...', percent: 90 });

  const now = new Date().toISOString();
  const runId = `RUN-${Date.now()}`;
  const uploadedTxTypes = new Set(sheets.map((s) => normalizeTransactionType(s.transactionType)));
  const newSheetsMeta = sheets.map((s) => ({
    fileName: s.fileName,
    sheetName: s.sheetName,
    transactionType: normalizeTransactionType(s.transactionType),
    mapping: s.mapping,
    rawRowCount: (s.rows || []).length,
  }));

  // Preserve previously checked transaction tabs (e.g. Purchase stays when Sales is uploaded separately)
  const prevRuns = await store.getCheckRuns(userId, entity.id);
  const prevDetail = prevRuns.length > 0 ? await store.getCheckRunDetail(userId, prevRuns[0].id) : null;
  const keptRows = prevDetail
    ? (prevDetail.rows || []).filter((r) => !uploadedTxTypes.has(r.transactionType))
    : [];
  const keptRegDetails = prevDetail
    ? (prevDetail.registrationDetails || []).filter((d) => !uploadedTxTypes.has(d.transactionType))
    : [];
  const keptOriginalSheets = prevDetail
    ? (prevDetail.originalSheets || []).filter((s) => !uploadedTxTypes.has(s.transactionType))
    : [];
  const keptSheetsMeta = prevDetail
    ? (prevDetail.sheetsMeta || []).filter((s) => !uploadedTxTypes.has(s.transactionType))
    : [];

  const txSrCounter = {};
  const combinedRows = [...keptRows, ...evaluatedRows].map((r, idx) => {
    const tx = r.transactionType || 'Purchase';
    txSrCounter[tx] = (txSrCounter[tx] || 0) + 1;
    return {
      ...r,
      id: `ROW-${idx + 1}`,
      srNo: txSrCounter[tx],
    };
  });
  const combinedRegDetails = [...keptRegDetails, ...registrationDetails];
  const combinedOriginalSheets = [...keptOriginalSheets, ...originalSheets];
  const combinedSheetsMeta = [...keptSheetsMeta, ...newSheetsMeta];
  const combinedRawRowsTotal = combinedSheetsMeta.reduce((sum, s) => sum + (s.rawRowCount || 0), 0) || rawRowsTotal;
  const combinedEmptySkipped = (prevDetail && keptRows.length > 0 ? prevDetail.emptySkippedCount || 0 : 0) + emptySkippedCount;
  const combinedDupMerged = combinedRows.reduce((sum, r) => sum + Math.max(0, (r.occurrences || 1) - 1), 0);

  const { byTx, overall } = buildTransactionSummary(combinedRows);
  const cfg = await store.getConfig();

  const runSummary = {
    id: runId,
    userId,
    entityId: entity.id,
    internalRefNo: entity.internalRefNo,
    entityName: entity.name,
    clientTypes: entity.registrationTypes,
    financialYear: effectiveRunFy,
    createdAt: now,
    createdBy: userName || cfg.currentUser?.name || 'Ops User',
    rawRowsTotal: combinedRawRowsTotal,
    emptySkippedCount: combinedEmptySkipped,
    duplicateMergedCount: combinedDupMerged,
    mergeDuplicates,
    sheetsMeta: combinedSheetsMeta,
    summaryByTx: byTx,
    overallSummary: overall,
    failedApiCount: combinedRows.filter((r) => r.apiError).length,
  };

  const fullPayload = {
    ...runSummary,
    rows: combinedRows,
    registrationDetails: combinedRegDetails,
    originalSheets: combinedOriginalSheets,
  };

  await store.saveCheckRun(userId, runSummary, fullPayload);
  await syncBdLeadsFromRun(userId, entity, runId, evaluatedRows, now);
  await store.appendAuditLog(
    userId,
    forceRefresh ? 'CHECK_RUN_FORCE_REFRESH' : 'CHECK_RUN_COMPLETED',
    entity.internalRefNo,
    {
      runId,
      uploadedTx: Array.from(uploadedTxTypes),
      totalParties: combinedRows.length,
      eligible: overall.eligible,
      notRegistered: overall.notRegistered,
    },
    userName
  );

  if (onProgress) onProgress({ status: 'Completed!', percent: 100 });
  return fullPayload;
}

/**
 * Remove a single transaction type (e.g. Purchase or Sales) from the current run,
 * or delete the run entirely if no other transaction types remain.
 */
async function clearTransactionFromRun(runId, transactionType, { userId = 'local-default', userName = 'Ops User' } = {}) {
  const run = await store.getCheckRunDetail(userId, runId);
  if (!run) return null;
  const targetTx = normalizeTransactionType(transactionType);
  const remainingRows = (run.rows || []).filter((r) => r.transactionType !== targetTx);
  if (remainingRows.length === 0) {
    await store.deleteCheckRun(userId, runId);
    return null;
  }
  const txCounter = {};
  const renumberedRows = remainingRows.map((r, idx) => {
    txCounter[r.transactionType] = (txCounter[r.transactionType] || 0) + 1;
    return { ...r, id: `ROW-${idx + 1}`, srNo: txCounter[r.transactionType] };
  });
  const remainingRegDetails = (run.registrationDetails || []).filter((d) => d.transactionType !== targetTx);
  const remainingOriginalSheets = (run.originalSheets || []).filter((s) => s.transactionType !== targetTx);
  const remainingSheetsMeta = (run.sheetsMeta || []).filter((s) => s.transactionType !== targetTx);
  const { byTx, overall } = buildTransactionSummary(renumberedRows);

  const updated = {
    ...run,
    rawRowsTotal: remainingSheetsMeta.reduce((s, x) => s + (x.rawRowCount || 0), 0),
    duplicateMergedCount: renumberedRows.reduce((s, r) => s + Math.max(0, (r.occurrences || 1) - 1), 0),
    sheetsMeta: remainingSheetsMeta,
    summaryByTx: byTx,
    overallSummary: overall,
    failedApiCount: renumberedRows.filter((r) => r.apiError).length,
    rows: renumberedRows,
    registrationDetails: remainingRegDetails,
    originalSheets: remainingOriginalSheets,
  };
  const summary = { ...updated };
  delete summary.rows;
  delete summary.registrationDetails;
  delete summary.originalSheets;
  await store.saveCheckRun(userId, summary, updated);
  await store.appendAuditLog(userId, 'TRANSACTION_CLEARED', run.internalRefNo, { runId, transactionType: targetTx }, userName);
  return updated;
}

/**
 * Retry only rows with API errors or force refresh selected rows inside an existing run.
 */
async function recheckRunRows(runId, { userId = 'local-default', userName = 'Ops User', rowIds = null, onlyFailed = false, forceRefresh = true } = {}) {
  const run = await store.getCheckRunDetail(userId, runId);
  if (!run) throw new Error('Check run not found');
  const entities = await store.getClientEntities(userId);
  const entity = entities.find((e) => e.id === run.entityId);
  if (!entity) throw new Error('Client entity not found');

  const targetIds = rowIds ? new Set(rowIds) : null;
  const rowsToRecheck = run.rows.filter((r) => {
    if (onlyFailed) return Boolean(r.apiError);
    if (targetIds) return targetIds.has(r.id);
    return true;
  });

  if (rowsToRecheck.length === 0) return run;

  const prepared = rowsToRecheck.map((r) => ({
    sourceFile: r.sourceFile,
    sourceSheet: r.sourceSheet,
    transactionType: r.transactionType,
    financialYear: r.financialYear || '',
    excelRowNum: r.excelRowNum,
    occurrences: r.occurrences || 1,
    clientPartyName: r.clientPartyName === '–' ? '' : r.clientPartyName,
    rawGstin: r.clientGstin === '–' ? '' : r.clientGstin,
    rawPan: r.clientPan === '–' ? '' : r.clientPan,
    validGstin: r.validGstin || '',
    validPan: r.validPan || '',
    clientState: r.clientState === '–' ? '' : r.clientState,
    clientContact: r.clientContact === '–' ? '' : r.clientContact,
    clientEmail: r.clientEmail === '–' ? '' : r.clientEmail,
    clientAddress: r.clientAddress === '–' ? '' : r.clientAddress,
    validationFlags: [],
    validationNote: r.remarks || '',
    specialStatus: r.flags?.includes('Not Applicable – Foreign Party')
      ? 'Not Applicable – Foreign Party'
      : r.flags?.includes('Insufficient Data')
      ? 'Insufficient Data'
      : null,
    skipCheck: r.flags?.includes('Not Applicable – Foreign Party') || r.flags?.includes('Insufficient Data'),
  }));

  const { evaluatedRows } = await evaluatePreparedItems(entity, prepared, { forceRefresh });

  const updatedMap = new Map();
  rowsToRecheck.forEach((orig, idx) => {
    const fresh = evaluatedRows[idx];
    updatedMap.set(orig.id, {
      ...fresh,
      id: orig.id,
      srNo: orig.srNo,
      clientConfirmed: orig.clientConfirmed,
      confirmedBy: orig.confirmedBy,
      confirmedAt: orig.confirmedAt,
      remarks: orig.remarks || fresh.remarks,
    });
  });

  run.rows = run.rows.map((r) => updatedMap.get(r.id) || r);
  const { byTx, overall } = buildTransactionSummary(run.rows);
  run.summaryByTx = byTx;
  run.overallSummary = overall;
  run.failedApiCount = run.rows.filter((r) => r.apiError).length;

  const summary = { ...run };
  delete summary.rows;
  delete summary.registrationDetails;

  await store.saveCheckRun(userId, summary, run);
  await syncBdLeadsFromRun(userId, entity, runId, Array.from(updatedMap.values()), new Date().toISOString());
  await store.appendAuditLog(userId, onlyFailed ? 'RETRY_FAILED_ROWS' : 'FORCE_REFRESH_ROWS', runId, { count: rowsToRecheck.length }, userName);
  return run;
}

/**
 * Mark Confirmed by Client (individual rows or full transaction list) & update remarks.
 */
async function updateRunRowConfirmation(runId, { userId = 'local-default', userName = 'Ops User', rowIds = null, transactionType = null, confirmed = true, remarks = undefined }) {
  const run = await store.getCheckRunDetail(userId, runId);
  if (!run) throw new Error('Check run not found');

  const cfg = await store.getConfig();
  const user = userName || cfg.currentUser?.name || 'Ops User';
  const now = new Date().toISOString();
  const updatedMasterEntries = {};
  const idSet = rowIds ? new Set(rowIds) : null;
  let updatedCount = 0;

  const targetKeys = run.rows
    .map((r) => r.validGstin || (r.validPan ? `PAN:${r.validPan}` : ''))
    .filter(Boolean);
  const partyMaster = await store.getPartyMasterMap(targetKeys);

  run.rows = run.rows.map((r) => {
    const matchId = idSet ? idSet.has(r.id) : false;
    const matchTx = transactionType ? r.transactionType === transactionType : false;
    if (!matchId && !matchTx) return r;

    updatedCount++;
    const next = {
      ...r,
      clientConfirmed: confirmed,
      confirmedBy: confirmed ? user : null,
      confirmedAt: confirmed ? now : null,
    };
    if (remarks !== undefined && matchId) {
      next.remarks = remarks;
    }

    const masterKey = r.validGstin || (r.validPan ? `PAN:${r.validPan}` : '');
    if (masterKey && partyMaster[masterKey]) {
      partyMaster[masterKey].clientConfirmed = confirmed;
      partyMaster[masterKey].confirmedBy = confirmed ? user : null;
      partyMaster[masterKey].confirmedAt = confirmed ? now : null;
      updatedMasterEntries[masterKey] = partyMaster[masterKey];
    }
    return next;
  });

  await store.savePartyMasterEntries(updatedMasterEntries);
  const { byTx, overall } = buildTransactionSummary(run.rows);
  run.summaryByTx = byTx;
  run.overallSummary = overall;

  const summary = { ...run };
  delete summary.rows;
  delete summary.registrationDetails;
  await store.saveCheckRun(userId, summary, run);

  await store.appendAuditLog(
    userId,
    'CLIENT_CONFIRMATION_UPDATED',
    runId,
    { confirmed, transactionType, updatedCount },
    user
  );
  return run;
}

/**
 * Quick Check Mode: No client entity or client registration type required.
 * Checks all rows in uploaded sheets against CPCB Base Excel (GST + PAN) + GSTZen API
 * and returns every row in exact original order with Registered / Unregistered + details.
 */
async function quickCheckSheets({ userId = 'local-default', userName = 'Ops User', sheets = [] }, onProgress) {
  const config = await store.getConfig();
  const now = new Date().toISOString();
  const thresholdMs = (Number(config.thresholdDays) || 30) * 86400000;
  const hasGstZen = config.gstProvider === 'gstzen' && Boolean(config.gstzenToken);
  const hasClimeto = config.gstProvider === 'climeto' && Boolean(config.gstApiToken);
  const apiConfigured = hasGstZen || hasClimeto;

  if (onProgress) onProgress({ status: 'Reading uploaded rows...', percent: 10 });

  const allGstins = [];
  const allPans = [];
  const allMasterKeys = [];
  for (const sheet of sheets) {
    const map = sheet.mapping || {};
    for (const row of sheet.rows || []) {
      const rawGstin = map.gstin ? String(row[map.gstin] || '').trim().toUpperCase().replace(/\s+/g, '') : '';
      let rawPan = map.pan ? String(row[map.pan] || '').trim().toUpperCase().replace(/\s+/g, '') : '';
      const validGstin = store.isValidGstin(rawGstin) ? rawGstin : '';
      if (!rawPan && validGstin) rawPan = store.derivePanFromGstin(validGstin);
      const validPan = store.isValidPan(rawPan) ? rawPan : '';
      if (validGstin) allGstins.push(validGstin);
      if (validPan) allPans.push(validPan);
      const mk = validGstin || (validPan ? `PAN:${validPan}` : '');
      if (mk) allMasterKeys.push(mk);
    }
  }
  const [partyMaster, baseLookup] = await Promise.all([
    store.getPartyMasterMap(allMasterKeys),
    store.bulkLookupBase(allGstins, allPans),
  ]);
  const updatedMasterEntries = {};

  const uniqueGstinSet = new Set();
  for (const rawGstin of allGstins) {
    const cached = partyMaster[rawGstin];
    const ageMs = cached?.lastVerifiedAt ? Date.now() - new Date(cached.lastVerifiedAt).getTime() : Infinity;
    if (!cached || ageMs > thresholdMs || (apiConfigured && !hasLiveGstData(cached))) {
      uniqueGstinSet.add(rawGstin);
    }
  }

  let gstApiResults = new Map();
  if (uniqueGstinSet.size > 0 && apiConfigured) {
    if (onProgress) {
      onProgress({
        status: `Calling ${hasGstZen ? 'GSTZen' : 'Climeto'} GST API for ${uniqueGstinSet.size} unique GSTINs...`,
        percent: 30,
      });
    }
    gstApiResults = await fetchBulkGstDetails(Array.from(uniqueGstinSet), {
      provider: config.gstProvider || 'gstzen',
      gstzenApiUrl: config.gstzenApiUrl,
      gstzenToken: config.gstzenToken,
      apiUrl: config.gstApiUrl,
      bearerToken: config.gstApiToken,
      timeoutMs: config.gstApiTimeoutMs,
      batchSize: config.gstBatchSize,
      onProgress,
    });
  }

  if (onProgress) onProgress({ status: 'Matching against CPCB Base Excel (GST & PAN)...', percent: 75 });

  let totalRows = 0;
  let registeredCount = 0;
  let panOnlyCount = 0;
  let unregisteredCount = 0;
  let insufficientCount = 0;
  const sheetsWithResults = [];

  for (const sheet of sheets) {
    const map = sheet.mapping || {};
    const headers =
      Array.isArray(sheet.headers) && sheet.headers.length > 0
        ? sheet.headers
        : sheet.rows?.[0]
        ? Object.keys(sheet.rows[0]).filter((k) => k !== '__excelRowNum')
        : [];
    const outRows = [];

    for (const row of sheet.rows || []) {
      totalRows++;
      const partyName = map.partyName ? String(row[map.partyName] || '').trim() : '';
      const rawGstin = map.gstin ? String(row[map.gstin] || '').trim().toUpperCase().replace(/\s+/g, '') : '';
      let rawPan = map.pan ? String(row[map.pan] || '').trim().toUpperCase().replace(/\s+/g, '') : '';
      const validGstin = store.isValidGstin(rawGstin) ? rawGstin : '';
      if (!rawPan && validGstin) rawPan = store.derivePanFromGstin(validGstin);
      const validPan = store.isValidPan(rawPan) ? rawPan : '';

      if (!validGstin && !validPan) {
        insufficientCount++;
        outRows.push({
          rawRow: row,
          partyName: partyName || '–',
          gstin: rawGstin || '–',
          pan: rawPan || '–',
          status: 'Insufficient Data',
          gstCheck: 'Insufficient Data',
          regTypes: '–',
          regNumbers: '–',
          panStatus: '–',
          gstStatus: '–',
          legalName: '–',
          state: '–',
        });
        continue;
      }

      const masterKey = validGstin || `PAN:${validPan}`;
      const existingMaster = partyMaster[masterKey];
      const baseGstRegs = validGstin ? (baseLookup.byGstin.get(validGstin) || []) : [];
      const basePanRegs = validPan ? (baseLookup.byPan.get(validPan) || []) : [];

      let gstDetails = existingMaster?.gstDetails || null;
      if (validGstin && gstApiResults.has(validGstin)) {
        const apiRes = gstApiResults.get(validGstin);
        if (apiRes.ok && apiRes.data) gstDetails = apiRes.data;
      } else if (!gstDetails && baseGstRegs.length > 0) {
        gstDetails = {
          gstin: baseGstRegs[0].gstin,
          legalName: baseGstRegs[0].legalName,
          tradeName: baseGstRegs[0].legalName,
          gstStatus: 'Active (Base Excel)',
          state: baseGstRegs[0].state,
          address: baseGstRegs[0].address,
          contact: baseGstRegs[0].mobile,
          email: '',
        };
      }

      // Update Master DB cache for reuse
      if (!existingMaster || (validGstin && gstApiResults.has(validGstin))) {
        const nextEntry = {
          key: masterKey,
          gstin: validGstin,
          pan: validPan,
          gstDetails,
          clientContactLatest: existingMaster?.clientContactLatest || { partyName, updatedAt: now },
          registrations: mergeRegistrationHistory(existingMaster?.registrations || [], baseGstRegs, now),
          lastVerifiedAt: now,
          clientConfirmed: existingMaster?.clientConfirmed || false,
          confirmedBy: existingMaster?.confirmedBy || null,
          confirmedAt: existingMaster?.confirmedAt || null,
        };
        partyMaster[masterKey] = nextEntry;
        updatedMasterEntries[masterKey] = nextEntry;
      }

      let status = 'Unregistered';
      let regTypes = '–';
      let regNumbers = '–';
      let panStatus = basePanRegs.length > 0 ? `Registered (${[...new Set(basePanRegs.map((r) => r.regType))].join(', ')})` : 'Unregistered';

      if (baseGstRegs.length > 0) {
        status = 'Registered';
        registeredCount++;
        const counts = {};
        for (const r of baseGstRegs) counts[r.regType] = (counts[r.regType] || 0) + 1;
        regTypes = Object.entries(counts).map(([t, c]) => `${t} (${c})`).join(', ');
        regNumbers = [...new Set(baseGstRegs.map((r) => r.regNumber).filter(Boolean))].join(', ') || '–';
      } else if (basePanRegs.length > 0) {
        status = 'Unregistered (Registered on PAN)';
        panOnlyCount++;
      } else {
        unregisteredCount++;
      }

      outRows.push({
        rawRow: row,
        partyName: partyName || gstDetails?.legalName || '–',
        gstin: validGstin || rawGstin || '–',
        pan: validPan || '–',
        status,
        gstCheck: baseGstRegs.length > 0 ? 'GST Available' : 'GST Not Available',
        regTypes,
        regNumbers,
        panStatus,
        gstStatus: gstDetails?.gstStatus || '–',
        legalName: gstDetails?.legalName || baseGstRegs[0]?.legalName || basePanRegs[0]?.legalName || '–',
        state: gstDetails?.state || baseGstRegs[0]?.state || '–',
      });
    }

    sheetsWithResults.push({
      fileName: sheet.fileName,
      sheetName: sheet.sheetName,
      headers,
      rows: outRows,
    });
  }

  await store.savePartyMasterEntries(updatedMasterEntries);
  await store.appendAuditLog(
    userId,
    'QUICK_CHECK_COMPLETED',
    `${sheets.length} sheet(s)`,
    { totalRows, registeredCount, panOnlyCount, unregisteredCount },
    userName
  );

  if (onProgress) onProgress({ status: 'Done!', percent: 100 });
  return {
    summary: {
      totalRows,
      registered: registeredCount,
      panOnly: panOnlyCount,
      unregistered: unregisteredCount,
      insufficient: insufficientCount,
    },
    sheetsWithResults,
  };
}

module.exports = {
  runCheckForEntity,
  recheckRunRows,
  updateRunRowConfirmation,
  clearTransactionFromRun,
  buildTransactionSummary,
  quickCheckSheets,
};
