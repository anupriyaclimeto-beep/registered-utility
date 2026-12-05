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

function formatShortEntityType(rawType) {
  return String(rawType || '')
    .replace(/^PIBO\s*[–-]\s*/i, '')
    .replace(/^PWP\s*[–-]\s*/i, '')
    .replace(/\s*\(Large and Medium\)/i, '')
    .trim();
}

/**
 * Generate the exact 7-column grouped Excel matching user's template:
 * FY | Entity Name | GST | Location | Entity Type | PAN (App Nos.) | GST (App Nos.)
 * When 1 company has registrations under multiple Entity Types, A:D cells are merged vertically
 * and each Entity Type gets its own sub-row with its PAN & GST Application Numbers.
 */
async function writeClientReportExcel(run, targetFilePath) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Climeto EPR Utility';
  workbook.created = new Date();

  const allRows = [...(run.rows || [])];
  const txGroups = ['Purchase', 'Sales']
    .map((tx) => ({
      name: tx,
      rows: allRows.filter((r) => r.transactionType === tx).sort((a, b) => a.srNo - b.srNo),
    }))
    .filter((g) => g.rows.length > 0);

  if (txGroups.length === 0) {
    txGroups.push({ name: 'Status Summary', rows: allRows });
  }

  const thinBorder = {
    top: { style: 'thin', color: { argb: 'FF334155' } },
    left: { style: 'thin', color: { argb: 'FF334155' } },
    bottom: { style: 'thin', color: { argb: 'FF334155' } },
    right: { style: 'thin', color: { argb: 'FF334155' } },
  };

  const creamFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF9CC' } }; // Soft cream-yellow (Cols A-D)
  const whiteFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
  const unregFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
  const allRegs = run.registrationDetails || [];

  for (const grp of txGroups) {
    const ws = workbook.addWorksheet(grp.name.slice(0, 31));
    ws.views = [{ state: 'frozen', ySplit: 2 }];

    ws.columns = [
      { key: 'fy', width: 12 },
      { key: 'entityName', width: 30 },
      { key: 'gst', width: 20 },
      { key: 'location', width: 16 },
      { key: 'entityType', width: 20 },
      { key: 'gstApp', width: 22 },
      { key: 'gstRegGstin', width: 20 },
      { key: 'panApp', width: 22 },
      { key: 'panRegGstin', width: 20 },
    ];

    ws.getRow(1).values = [
      'FY',
      'Entity Name',
      'GST',
      'Location',
      'Entity Type',
      'As per GST',
      null,
      'As per PAN',
      null,
    ];
    ws.getRow(2).values = [
      null,
      null,
      null,
      null,
      null,
      'Application No.',
      'Registered GSTIN',
      'Application No.',
      'Registered GSTIN',
    ];

    ws.mergeCells('A1:A2');
    ws.mergeCells('B1:B2');
    ws.mergeCells('C1:C2');
    ws.mergeCells('D1:D2');
    ws.mergeCells('E1:E2');
    ws.mergeCells('F1:G1');
    ws.mergeCells('H1:I1');

    [1, 2].forEach((rowIdx) => {
      const hdrRow = ws.getRow(rowIdx);
      hdrRow.height = 22;
      for (let c = 1; c <= 9; c++) {
        const cell = hdrRow.getCell(c);
        cell.font = { bold: true, color: { argb: 'FF0F172A' }, size: 10 };
        cell.fill = whiteFill;
        cell.border = thinBorder;
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      }
    });

    const fyLabel = run.financialYear || '2026-27';

    grp.rows.forEach((r) => {
      const entityDisplay = r.clientPartyName || r.gstLegalName || '–';
      const locationDisplay =
        r.gstState && r.gstState !== '–' ? r.gstState : r.clientState || '–';
      const gstDisplay = r.clientGstin || '–';
      const targetKey = r.validGstin || r.validPan || r.clientGstin;

      const matchedRegs = allRegs.filter((reg) => {
        if (reg.transactionType !== r.transactionType) return false;
        if (reg.checkLevel === 'GST Level') {
          return reg.gstinChecked === targetKey || (r.validGstin && reg.regGstin === r.validGstin);
        }
        if (reg.checkLevel === 'PAN Level') {
          return (
            reg.gstinChecked === targetKey ||
            (r.validPan && reg.panChecked === r.validPan) ||
            (r.validPan && String(reg.regGstin || '').includes(r.validPan))
          );
        }
        return false;
      });

      const regRowMap = new Map();
      for (const reg of matchedRegs) {
        const typeKey = reg.regType || 'Registered';
        const appVal =
          reg.regNumber && reg.regNumber !== '–'
            ? String(reg.regNumber).trim()
            : reg.regGstin && reg.regGstin !== '–'
            ? String(reg.regGstin).trim()
            : 'Registered';
        const rowKey = `${typeKey}::${appVal}`;
        if (!regRowMap.has(rowKey)) {
          regRowMap.set(rowKey, {
            rawType: typeKey,
            shortType: formatShortEntityType(typeKey),
            hasPan: false,
            hasGst: false,
            appVal,
            gstRegGstins: new Set(),
            panRegGstins: new Set(),
          });
        }
        const entry = regRowMap.get(rowKey);
        const regGstinClean = reg.regGstin && reg.regGstin !== '–' ? String(reg.regGstin).trim() : '';
        if (reg.checkLevel === 'PAN Level') {
          entry.hasPan = true;
          if (regGstinClean) entry.panRegGstins.add(regGstinClean);
        }
        if (reg.checkLevel === 'GST Level') {
          entry.hasGst = true;
          if (regGstinClean) entry.gstRegGstins.add(regGstinClean);
        }
      }

      let subRows = Array.from(regRowMap.values()).sort((a, b) =>
        a.shortType.localeCompare(b.shortType)
      );

      if (subRows.length === 0) {
        let fallbackStatus = 'Unregistered';
        if (r.gstOverallResult === 'Not Applicable – Foreign Party') fallbackStatus = 'Foreign Party';
        else if (r.gstOverallResult === 'Insufficient Data') fallbackStatus = 'Insufficient Data';

        subRows = [
          {
            shortType: fallbackStatus,
            hasPan: false,
            hasGst: false,
            appVal: fallbackStatus,
            gstRegGstins: new Set(),
            panRegGstins: new Set(),
            isUnregistered: true,
          },
        ];
      }

      const startRowNum = ws.rowCount + 1;

      subRows.forEach((sub, idx) => {
        const gstAppText = sub.isUnregistered ? sub.appVal : sub.hasGst ? sub.appVal : 'Unregistered';
        const gstGstinList = Array.from(sub.gstRegGstins || []);
        const gstRegGstinText = sub.isUnregistered
          ? sub.appVal
          : sub.hasGst
          ? gstGstinList.join('\n') || '–'
          : 'Unregistered';

        const panAppText = sub.isUnregistered ? sub.appVal : sub.hasPan ? sub.appVal : 'Unregistered';
        const panGstinList = Array.from(sub.panRegGstins || []);
        const panRegGstinText = sub.isUnregistered
          ? sub.appVal
          : sub.hasPan
          ? panGstinList.join('\n') || '–'
          : 'Unregistered';

        const row = ws.addRow({
          fy: idx === 0 ? fyLabel : null,
          entityName: idx === 0 ? entityDisplay : null,
          gst: idx === 0 ? gstDisplay : null,
          location: idx === 0 ? locationDisplay : null,
          entityType: sub.shortType,
          gstApp: gstAppText,
          gstRegGstin: gstRegGstinText,
          panApp: panAppText,
          panRegGstin: panRegGstinText,
        });

        const lineCount = Math.max(gstGstinList.length || 1, panGstinList.length || 1);
        row.height = Math.max(21, lineCount * 15 + 6);

        for (let c = 1; c <= 9; c++) {
          const cell = row.getCell(c);
          cell.border = thinBorder;
          cell.font = { color: { argb: 'FF0F172A' }, size: 10 };
          cell.alignment = {
            vertical: 'middle',
            horizontal: c === 2 || c === 4 || c === 5 ? 'left' : 'center',
            wrapText: true,
          };
          if (c <= 4) {
            cell.fill = creamFill;
          } else if (c === 5) {
            if (sub.isUnregistered) {
              cell.fill = unregFill;
              cell.font = { color: { argb: 'FF64748B' }, size: 10 };
            } else {
              cell.fill = whiteFill;
              cell.font = { bold: true, color: { argb: 'FF0F172A' }, size: 10 };
            }
          } else {
            const valStr = String(cell.value || '');
            if (valStr === 'Unregistered' || valStr === 'Foreign Party' || valStr === 'Insufficient Data' || valStr === '–') {
              cell.fill = unregFill;
              cell.font = { color: { argb: 'FF64748B' }, size: 10 };
            } else {
              cell.fill = whiteFill;
            }
          }
        }
      });

      const endRowNum = ws.rowCount;
      if (endRowNum > startRowNum) {
        ws.mergeCells(`A${startRowNum}:A${endRowNum}`);
        ws.mergeCells(`B${startRowNum}:B${endRowNum}`);
        ws.mergeCells(`C${startRowNum}:C${endRowNum}`);
        ws.mergeCells(`D${startRowNum}:D${endRowNum}`);
      }
    });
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
