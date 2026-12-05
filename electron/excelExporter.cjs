const ExcelJS = require('exceljs');
const fs = require('fs');
const path = require('path');

function getTimestampString(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const mi = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  return `${yyyy}${mm}${dd}_${hh}${mi}${ss}`;
}

function getResultStyle(result) {
  const s = String(result || '');
  if (s.includes('Not Eligible')) {
    return { font: { bold: true, color: { argb: 'FFB91C1C' } }, fill: 'FFFEE2E2' };
  }
  if (s.includes('Eligible')) {
    return { font: { bold: true, color: { argb: 'FF15803D' } }, fill: 'FFDCFCE7' };
  }
  if (s.includes('Review Required') || s.includes('To Be Confirmed')) {
    return { font: { bold: true, color: { argb: 'FFB45309' } }, fill: 'FFFEF3C7' };
  }
  if (s.includes('Not Registered') || s.includes('GST Not Available')) {
    return { font: { bold: true, color: { argb: 'FF9F1239' } }, fill: 'FFFFE4E6' };
  }
  if (s.includes('GST Available')) {
    return { font: { bold: true, color: { argb: 'FF15803D' } }, fill: 'FFDCFCE7' };
  }
  return { font: { bold: true, color: { argb: 'FF475569' } }, fill: 'FFF1F5F9' };
}

function styleHeaderRow(sheet, bgHex = 'FF0F172A') {
  const row = sheet.getRow(1);
  row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgHex } };
  row.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  row.height = 28;
}

function suggestClientReportFileName(run) {
  const ref = (run.internalRefNo || 'CSS').replace(/[^A-Za-z0-9_-]/g, '');
  const cleanName = (run.entityName || 'Client')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  const fy = String(run.financialYear || '2026-27').replace(/[^A-Za-z0-9]/g, '');
  return `${ref}_${cleanName}_Registration_Status_FY${fy}.xlsx`;
}

/**
 * Generate 3-sheet Client Excel Report (Section 7.3)
 */
async function writeClientReportExcel(run, targetFilePath) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Climeto EPR Utility';
  workbook.created = new Date();

  // ==================================
  // Sheet 1: Summary
  // ==================================
  const wsSum = workbook.addWorksheet('Summary');
  wsSum.columns = [
    { header: 'Field / Transaction Type', key: 'col1', width: 32 },
    { header: 'Total Parties / Value', key: 'col2', width: 18 },
    { header: 'EPR Eligible', key: 'col3', width: 16 },
    { header: 'EPR Not Eligible', key: 'col4', width: 18 },
    { header: 'Review Required', key: 'col5', width: 18 },
    { header: 'Not Registered', key: 'col6', width: 18 },
    { header: 'Confirmed by Client', key: 'col7', width: 20 },
  ];
  styleHeaderRow(wsSum, 'FF1E293B');

  wsSum.addRow({ col1: 'Client Entity Name', col2: run.entityName });
  wsSum.addRow({ col1: 'CSS Internal Reference No.', col2: run.internalRefNo });
  wsSum.addRow({ col1: 'Client Registration Type(s)', col2: (run.clientTypes || []).join(', ') });
  wsSum.addRow({ col1: 'Financial Year', col2: run.financialYear });
  wsSum.addRow({ col1: 'Checked On', col2: new Date(run.createdAt).toLocaleString('en-IN') });
  wsSum.addRow({});

  const subHdr = wsSum.addRow({
    col1: 'Transaction Type',
    col2: 'Total Parties',
    col3: 'EPR Eligible',
    col4: 'EPR Not Eligible',
    col5: 'Review Required',
    col6: 'Not Registered',
    col7: 'Confirmed by Client',
  });
  subHdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  subHdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
  subHdr.alignment = { vertical: 'middle', horizontal: 'center' };
  subHdr.height = 24;

  const summaryByTx = run.summaryByTx || {};
  for (const tx of ['Purchase', 'Sales', 'Scrap Sales']) {
    const b = summaryByTx[tx];
    if (!b || b.total === 0) continue;
    wsSum.addRow({
      col1: tx,
      col2: b.total,
      col3: b.eligible,
      col4: b.notEligible,
      col5: b.reviewRequired,
      col6: b.notRegistered,
      col7: b.confirmed,
    });
  }
  const ov = run.overallSummary || {};
  const totRow = wsSum.addRow({
    col1: 'TOTAL',
    col2: ov.total || 0,
    col3: ov.eligible || 0,
    col4: ov.notEligible || 0,
    col5: ov.reviewRequired || 0,
    col6: ov.notRegistered || 0,
    col7: ov.confirmed || 0,
  });
  totRow.font = { bold: true };

  // ==================================
  // Sheet 2: Party-wise Report (26 columns, strictly no BD tags)
  // ==================================
  const wsParty = workbook.addWorksheet('Party-wise Report');
  wsParty.views = [{ state: 'frozen', ySplit: 1 }];
  wsParty.columns = [
    { header: 'Sr. No.', key: 'srNo', width: 9 },
    { header: 'Source File / Sheet', key: 'sourceInfo', width: 28 },
    { header: 'Transaction Type', key: 'transactionType', width: 16 },
    { header: 'Party Name (Client File)', key: 'clientPartyName', width: 32 },
    { header: 'GSTIN (Client File)', key: 'clientGstin', width: 20 },
    { header: 'PAN (Client File)', key: 'clientPan', width: 15 },
    { header: 'State (Client File)', key: 'clientState', width: 18 },
    { header: 'Contact / Email (Client File)', key: 'clientContactEmail', width: 28 },
    { header: 'Legal / Trade Name (GST Portal)', key: 'gstLegalTrade', width: 34 },
    { header: 'GST Status', key: 'gstStatus', width: 15 },
    { header: 'State / Address (GST Portal)', key: 'gstStateAddr', width: 38 },
    { header: 'Contact Number (GST Portal)', key: 'gstContact', width: 18 },
    { header: 'Email ID (GST Portal)', key: 'gstEmail', width: 26 },
    { header: 'GST Level: EPR Eligible Registrations', key: 'gstEligibleText', width: 30 },
    { header: 'GST Level: EPR Not Eligible Registrations', key: 'gstNotEligibleText', width: 30 },
    { header: 'GST Level: Review Required Registrations', key: 'gstReviewText', width: 30 },
    { header: 'GST Level: Overall Result', key: 'gstOverallResult', width: 24 },
    { header: 'PAN Level: EPR Eligible Registrations', key: 'panEligibleText', width: 30 },
    { header: 'PAN Level: EPR Not Eligible Registrations', key: 'panNotEligibleText', width: 30 },
    { header: 'PAN Level: Review Required Registrations', key: 'panReviewText', width: 30 },
    { header: 'PAN Level: Overall Result', key: 'panOverallResult', width: 24 },
    { header: 'Flags', key: 'flagsText', width: 28 },
    { header: 'Data Source', key: 'dataSource', width: 22 },
    { header: 'Last Verified On', key: 'lastVerifiedText', width: 20 },
    { header: 'Client Confirmation Status', key: 'confirmationText', width: 26 },
    { header: 'Remarks', key: 'remarks', width: 28 },
  ];
  styleHeaderRow(wsParty, 'FF0F172A');
  wsParty.autoFilter = { from: 'A1', to: 'Z1' };

  const sortedRows = [...(run.rows || [])].sort((a, b) =>
    String(a.transactionType).localeCompare(String(b.transactionType)) || (a.srNo - b.srNo)
  );

  sortedRows.forEach((r, idx) => {
    const row = wsParty.addRow({
      srNo: idx + 1,
      sourceInfo: `${r.sourceFile} / ${r.sourceSheet}`,
      transactionType: r.transactionType,
      clientPartyName: r.clientPartyName,
      clientGstin: r.clientGstin,
      clientPan: r.clientPan,
      clientState: r.clientState,
      clientContactEmail: [r.clientContact, r.clientEmail].filter((x) => x && x !== '–').join('\n') || '–',
      gstLegalTrade:
        r.gstLegalName && r.gstLegalName !== '–'
          ? r.gstTradeName && r.gstTradeName !== '–' && r.gstTradeName !== r.gstLegalName
            ? `${r.gstLegalName}\n(${r.gstTradeName})`
            : r.gstLegalName
          : '–',
      gstStatus: r.gstStatus || '–',
      gstStateAddr: [r.gstState, r.gstAddress].filter((x) => x && x !== '–').join('\n') || '–',
      gstContact: r.gstContact || '–',
      gstEmail: r.gstEmail || '–',
      gstEligibleText: r.gstEligibleText || '–',
      gstNotEligibleText: r.gstNotEligibleText || '–',
      gstReviewText: r.gstReviewText || '–',
      gstOverallResult:
        r.gstCheckStatus && (r.gstCheckStatus === 'GST Available' || r.gstCheckStatus === 'GST Not Available')
          ? `${r.gstCheckStatus}\n(${r.gstOverallResult || '–'})`
          : r.gstOverallResult || '–',
      panEligibleText: r.panEligibleText || '–',
      panNotEligibleText: r.panNotEligibleText || '–',
      panReviewText: r.panReviewText || '–',
      panOverallResult: r.panCheckStatus || r.panOverallResult || '–',
      flagsText: (r.flags || []).length ? r.flags.join('\n') : '–',
      dataSource: r.dataSource || '–',
      lastVerifiedText: r.lastVerifiedAt ? new Date(r.lastVerifiedAt).toLocaleDateString('en-IN') : '–',
      confirmationText: r.clientConfirmed
        ? `Confirmed by Client\n(${r.confirmedBy || ''} ${r.confirmedAt ? new Date(r.confirmedAt).toLocaleDateString('en-IN') : ''})`
        : 'Pending',
      remarks: r.remarks || '',
    });

    let maxLines = 1;
    row.eachCell((cell) => {
      cell.alignment = { vertical: 'top', wrapText: true };
      const lines = String(cell.value || '').split('\n').length;
      if (lines > maxLines) maxLines = lines;
    });
    row.height = Math.max(20, maxLines * 15 + 6);

    const gstStyle = getResultStyle(r.gstOverallResult);
    const gstCell = row.getCell('gstOverallResult');
    gstCell.font = gstStyle.font;
    gstCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: gstStyle.fill } };

    const panStyle = getResultStyle(r.panOverallResult);
    const panCell = row.getCell('panOverallResult');
    panCell.font = panStyle.font;
    panCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: panStyle.fill } };
  });

  // ==================================
  // Sheet 3: Registration Details
  // ==================================
  const wsReg = workbook.addWorksheet('Registration Details');
  wsReg.views = [{ state: 'frozen', ySplit: 1 }];
  wsReg.columns = [
    { header: 'Party Name', key: 'partyName', width: 32 },
    { header: 'GSTIN / PAN Checked', key: 'gstinChecked', width: 22 },
    { header: 'Transaction Type', key: 'transactionType', width: 16 },
    { header: 'Check Level', key: 'checkLevel', width: 14 },
    { header: 'GSTIN of Registration', key: 'regGstin', width: 22 },
    { header: 'Registration Type', key: 'regType', width: 34 },
    { header: 'Registration / Application No.', key: 'regNumber', width: 26 },
    { header: 'State', key: 'state', width: 18 },
    { header: 'Registration Status', key: 'regStatus', width: 24 },
    { header: 'EPR Eligibility Result', key: 'eprResult', width: 20 },
    { header: 'Revoked / Inactive Detected On', key: 'revokedDate', width: 24 },
  ];
  styleHeaderRow(wsReg, 'FF1E293B');
  wsReg.autoFilter = { from: 'A1', to: 'K1' };

  for (const reg of run.registrationDetails || []) {
    const row = wsReg.addRow({
      ...reg,
      revokedDate: reg.revokedDetectedAt ? new Date(reg.revokedDetectedAt).toLocaleDateString('en-IN') : '–',
    });
    const st = getResultStyle(reg.eprResult);
    const cell = row.getCell('eprResult');
    cell.font = st.font;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: st.fill } };
  }

  await workbook.xlsx.writeFile(targetFilePath);
  return targetFilePath;
}

/**
 * Export BD Leads Excel (Section 7.4)
 */
async function writeBdLeadsExcel(leads = [], targetFilePath, { showClientNames = false } = {}) {
  const workbook = new ExcelJS.Workbook();
  const ws = workbook.addWorksheet('BD Leads');
  ws.views = [{ state: 'frozen', ySplit: 1 }];

  const cols = [
    { header: 'Lead Type', key: 'leadType', width: 26 },
    { header: 'Party Name (GST Portal / File)', key: 'partyName', width: 34 },
    { header: 'GSTIN', key: 'gstin', width: 20 },
    { header: 'PAN', key: 'pan', width: 15 },
    { header: 'State', key: 'state', width: 18 },
    { header: 'Contact (GST Portal)', key: 'gstContact', width: 18 },
    { header: 'Email (GST Portal)', key: 'gstEmail', width: 26 },
    { header: 'Contact (Client File)', key: 'clientContact', width: 18 },
    { header: 'Email (Client File)', key: 'clientEmail', width: 26 },
    { header: 'Current Registration Type(s)', key: 'currentRegistrations', width: 32 },
    { header: 'Role Seen in Client Data', key: 'roleSeenInClientData', width: 30 },
    { header: 'No. of CSS Client Datasets', key: 'seenDatasetCount', width: 22 },
    { header: 'PAN-level Overall Result', key: 'panOverallResult', width: 22 },
    { header: 'Lead Status', key: 'status', width: 22 },
    { header: 'Last Verified On', key: 'lastVerifiedText', width: 18 },
  ];
  if (showClientNames) {
    cols.push({ header: 'CSS Client Names', key: 'clientNamesText', width: 38 });
  }
  ws.columns = cols;
  styleHeaderRow(ws, 'FF0F172A');
  ws.autoFilter = { from: 'A1', to: showClientNames ? 'P1' : 'O1' };

  for (const l of leads) {
    const row = ws.addRow({
      ...l,
      lastVerifiedText: l.lastVerifiedAt ? new Date(l.lastVerifiedAt).toLocaleDateString('en-IN') : '–',
      clientNamesText: (l.seenClients || []).map((c) => `${c.internalRefNo} (${c.entityName})`).join('\n'),
    });
    row.eachCell((cell) => {
      cell.alignment = { vertical: 'top', wrapText: true };
    });
  }

  await workbook.xlsx.writeFile(targetFilePath);
  return targetFilePath;
}

/**
 * Export all rows in their exact original Excel order & columns, with CPCB & GST status appended.
 */
async function writeOriginalOrderExcel({ sheetsWithResults = [], targetFilePath, includeEprEligibility = false }) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Climeto EPR Utility';
  workbook.created = new Date();

  const usedSheetNames = new Set();
  for (let sIdx = 0; sIdx < sheetsWithResults.length; sIdx++) {
    const sh = sheetsWithResults[sIdx];
    let safeName = String(sh.sheetName || `Sheet${sIdx + 1}`)
      .replace(/[\\/*?:[\]]/g, '_')
      .slice(0, 28);
    if (usedSheetNames.has(safeName)) safeName = `${safeName}_${sIdx + 1}`.slice(0, 31);
    usedSheetNames.add(safeName);

    const ws = workbook.addWorksheet(safeName);
    ws.views = [{ state: 'frozen', ySplit: 1 }];

    const origHeaders = (sh.headers || []).filter((h) => h !== '__excelRowNum');
    const usedHeadersLower = new Set(origHeaders.map((h) => String(h).toLowerCase().trim()));
    const pickHeader = (preferred, fallback) => {
      if (!usedHeadersLower.has(preferred.toLowerCase())) {
        usedHeadersLower.add(preferred.toLowerCase());
        return preferred;
      }
      usedHeadersLower.add(fallback.toLowerCase());
      return fallback;
    };

    const cols = origHeaders.map((h, i) => ({
      header: h,
      key: `orig_${i}`,
      width: 22,
    }));

    cols.push(
      { header: pickHeader('CPCB Status', 'CPCB Verified Status'), key: '__cpcbStatus', width: 26 },
      { header: pickHeader('CPCB Entity Type(s)', 'CPCB Verified Entity Type(s)'), key: '__regTypes', width: 32 },
      { header: pickHeader('CPCB Registration No(s)', 'CPCB Verified Reg. No(s)'), key: '__regNumbers', width: 26 },
      { header: pickHeader('GST Check', 'CPCB GST Check'), key: '__gstCheck', width: 22 },
      ...(includeEprEligibility
        ? [{ header: pickHeader('EPR Eligibility (GST Level)', 'CPCB EPR Eligibility (GST Level)'), key: '__eprResult', width: 24 }]
        : []),
      { header: pickHeader('PAN Check (Based on Entity Type)', 'CPCB PAN Check (Entity Type)'), key: '__panStatus', width: 34 },
      { header: pickHeader('GST Status (GSTZen / Portal)', 'GST Portal Status (GSTZen)'), key: '__gstStatus', width: 22 },
      { header: pickHeader('Legal Name (GSTZen / Base)', 'Verified Legal Name (GSTZen / Base)'), key: '__legalName', width: 34 }
    );

    ws.columns = cols;
    styleHeaderRow(ws, 'FF0F172A');

    for (const item of sh.rows || []) {
      const rowData = {};
      origHeaders.forEach((h, i) => {
        rowData[`orig_${i}`] = item.rawRow?.[h] ?? '';
      });
      rowData.__cpcbStatus = item.status || '–';
      rowData.__regTypes = item.regTypes || '–';
      rowData.__regNumbers = item.regNumbers || '–';
      rowData.__gstCheck = item.gstCheck || (item.status === 'Registered' ? 'GST Available' : 'GST Not Available');
      if (includeEprEligibility) rowData.__eprResult = item.eprResult || '–';
      rowData.__panStatus = item.panStatus || '–';
      rowData.__gstStatus = item.gstStatus || '–';
      rowData.__legalName = item.legalName || '–';

      const row = ws.addRow(rowData);
      const statusCell = row.getCell('__cpcbStatus');
      if (item.status === 'Registered') {
        statusCell.font = { bold: true, color: { argb: 'FF15803D' } };
        statusCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
      } else if (String(item.status || '').includes('Unregistered')) {
        statusCell.font = { bold: true, color: { argb: 'FFB91C1C' } };
        statusCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
      }
    }
  }

  await workbook.xlsx.writeFile(targetFilePath);
  return targetFilePath;
}

/**
 * Export clean 8-column Client Confirmation Sheet containing only actionable parties
 * (Unregistered, Non-Eligible, Review Required, Insufficient Data — excluding Eligible parties).
 */
async function writeClientConfirmationExcel({ run, rows = null, targetFilePath }) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Climeto EPR Utility';
  workbook.created = new Date();

  const sourceRows = Array.isArray(rows) ? rows : run?.rows || [];
  const formatShortResult = (res, elig, notElig, rev) => {
    const cleanTypes = [elig, notElig, rev]
      .filter((t) => t && t !== '–')
      .map((b) =>
        b
          .split('\n')
          .map((l) => l.replace(/^PIBO\s*[–-]\s*/i, '').replace(/\s*\(Large and Medium\)/i, '').trim())
          .join(', ')
      )
      .join(', ');
    if (res === 'EPR Eligible') return cleanTypes ? `Eligible (${cleanTypes})` : 'Eligible';
    if (res === 'EPR Not Eligible') return cleanTypes ? `Non-Eligible (${cleanTypes})` : 'Non-Eligible';
    if (res === 'Not Registered' || res === 'Not Registered – Expected Source') return 'Unregistered';
    if (res === 'Review Required' || res === 'To Be Confirmed') {
      return cleanTypes ? `Review Required (${cleanTypes})` : 'Review Required';
    }
    return res || 'Unregistered';
  };

  const ws = workbook.addWorksheet('Client Confirmation');
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.columns = [
    { header: 'Sr. No.', key: 'srNo', width: 9 },
    { header: 'Transaction Type', key: 'transactionType', width: 16 },
    { header: 'Company Name', key: 'companyName', width: 34 },
    { header: 'GSTIN (Given in Data)', key: 'gstin', width: 22 },
    { header: 'State', key: 'state', width: 18 },
    { header: 'Status as per GST', key: 'gstStatusText', width: 32 },
    { header: 'Status as per PAN', key: 'panStatusText', width: 34 },
    { header: 'Client Confirmation / Remarks', key: 'clientReply', width: 38 },
  ];
  styleHeaderRow(ws, 'FF0F172A');
  ws.autoFilter = { from: 'A1', to: 'H1' };

  sourceRows.forEach((r, idx) => {
    const gstText = formatShortResult(
      r.gstOverallResult,
      r.gstEligibleText,
      r.gstNotEligibleText,
      r.gstReviewText
    );
    const panText = formatShortResult(
      r.panOverallResult,
      r.panEligibleText,
      r.panNotEligibleText,
      r.panReviewText
    );
    const companyDisplay =
      r.gstLegalName && r.gstLegalName !== '–' && r.gstLegalName !== r.clientPartyName
        ? `${r.clientPartyName}\n(${r.gstLegalName})`
        : r.clientPartyName || '–';

    const row = ws.addRow({
      srNo: idx + 1,
      transactionType: r.transactionType || '–',
      companyName: companyDisplay,
      gstin: r.clientGstin || '–',
      state: r.gstState && r.gstState !== '–' ? r.gstState : r.clientState || '–',
      gstStatusText: gstText,
      panStatusText: panText,
      clientReply: r.remarks || '',
    });

    row.eachCell((cell) => {
      cell.alignment = { vertical: 'middle', wrapText: true };
    });
    row.height = companyDisplay.includes('\n') ? 32 : 22;

    const gstSt = getResultStyle(r.gstOverallResult);
    const gstCell = row.getCell('gstStatusText');
    gstCell.font = gstSt.font;
    gstCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: gstSt.fill } };

    const panSt = getResultStyle(r.panOverallResult);
    const panCell = row.getCell('panStatusText');
    panCell.font = panSt.font;
    panCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: panSt.fill } };

    // Highlight empty Client Reply column softly for client input
    const replyCell = row.getCell('clientReply');
    replyCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFBEB' } };
  });

  await workbook.xlsx.writeFile(targetFilePath);
  return targetFilePath;
}

module.exports = {
  getTimestampString,
  suggestClientReportFileName,
  writeClientReportExcel,
  writeBdLeadsExcel,
  writeOriginalOrderExcel,
  writeClientConfirmationExcel,
};
