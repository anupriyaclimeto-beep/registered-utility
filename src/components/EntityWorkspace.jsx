import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeft,
  Upload,
  Columns,
  Play,
  Download,
  Mail,
  CheckCircle2,
  RefreshCw,
  AlertCircle,
  Search,
  Copy,
  Check,
  X,
  Eye,
  RotateCcw,
  ShieldAlert,
  Trash2,
  SlidersHorizontal,
  MoreVertical,
} from 'lucide-react';
import ColumnMappingModal from './ColumnMappingModal';
import {
  formatDateOnly,
  getResultBadgeClass,
  buildEmailDraft,
} from './helpers';

export default function EntityWorkspace({ entity, currentUser, onBack }) {
  const [allowedTxTypes, setAllowedTxTypes] = useState([
    { value: 'Purchase', label: 'Purchase' },
    { value: 'Sales', label: 'Sales (Packaging)' },
  ]);

  // Upload & Sheet state
  const [showUploadPanel, setShowUploadPanel] = useState(false);
  const [uploadedSheets, setUploadedSheets] = useState([]);
  const [uploadErrors, setUploadErrors] = useState([]);
  const [checkFy, setCheckFy] = useState(entity.financialYear || '2026-27');
  const [mergeDuplicates, setMergeDuplicates] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const [mappingSheetId, setMappingSheetId] = useState(null);

  // Check runs & Ops View state
  const [activeRun, setActiveRun] = useState(null);
  const [running, setRunning] = useState(false);
  const [checkProgress, setCheckProgress] = useState(null);

  // Tabs & Filters
  const [activeTab, setActiveTab] = useState('Purchase'); // 'Purchase' | 'Sales'
  const [sheetFilter, setSheetFilter] = useState('all'); // Sheet-wise sub-filter within tab
  const [gstFilters, setGstFilters] = useState([]); // Multi-select GST statuses
  const [panFilters, setPanFilters] = useState([]); // Multi-select PAN statuses
  const [entityTypeFilter, setEntityTypeFilter] = useState('all');
  const [flagFilter, setFlagFilter] = useState('all');
  const [confirmFilter, setConfirmFilter] = useState('all');
  const [stateFilter, setStateFilter] = useState('all');
  const [searchText, setSearchText] = useState('');
  const [sortAsc, setSortAsc] = useState(true);
  const [showFiltersDrawer, setShowFiltersDrawer] = useState(false);

  const showGstCol = gstFilters.length > 0 || panFilters.length === 0;
  const showPanCol = panFilters.length > 0 || gstFilters.length === 0;

  const toggleGroupFilter = (groupKey, value) => {
    const updater = groupKey === 'pan' ? setPanFilters : setGstFilters;
    updater((prev) => (prev.includes(value) ? prev.filter((x) => x !== value) : [...prev, value]));
  };
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 100;

  // Modals
  const [showEmailModal, setShowEmailModal] = useState(false);
  const [copiedSubject, setCopiedSubject] = useState(false);
  const [copiedBody, setCopiedBody] = useState(false);
  const [detailRow, setDetailRow] = useState(null);
  const [certModalData, setCertModalData] = useState(null);
  const [remarkDraft, setRemarkDraft] = useState('');
  const [toast, setToast] = useState(null);
  const showMsg = (text, type = 'info') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 4000);
  };

  useEffect(() => {
    let mounted = true;
    async function load() {
      const tx = await window.utilityApi.getAllowedTxTypes(entity.registrationTypes || []);
      const validTx = Array.isArray(tx) && tx.length > 0 ? tx : allowedTxTypes;
      if (mounted && Array.isArray(tx) && tx.length > 0) setAllowedTxTypes(tx);
      const runs = await window.utilityApi.listRunsForEntity(entity.id);
      if (!mounted) return;
      if (runs.length > 0) {
        const detail = await window.utilityApi.getRunDetail(runs[0].id);
        if (mounted) {
          setActiveRun(detail);
          setShowUploadPanel(false);
          const firstWithRows = ['Purchase', 'Sales'].find(
            (t) => (detail?.summaryByTx?.[t]?.total || 0) > 0
          );
          setActiveTab(firstWithRows || validTx[0]?.value || 'Purchase');
          setSheetFilter('all');
        }
      } else {
        setActiveRun(null);
        setShowUploadPanel(true);
        setActiveTab(validTx[0]?.value || 'Purchase');
        setSheetFilter('all');
      }
    }
    load();

    const unsub = window.utilityApi.onCheckProgress((prog) => setCheckProgress(prog));
    return () => {
      mounted = false;
      unsub();
    };
  }, [entity.id]);

  const handleFilesSelected = async (fileList) => {
    if (!fileList || fileList.length === 0) return;
    setUploadErrors([]);
    const payload = [];

    for (const file of Array.from(fileList)) {
      const b64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => resolve(String(e.target.result).split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      payload.push({ fileName: file.name, base64Data: b64 });
    }

    const res = await window.utilityApi.parseFiles(payload);
    if (res.errors?.length) setUploadErrors(res.errors);
    if (res.sheets?.length) {
      const defaultTx = allowedTxTypes[0]?.value || 'Purchase';
      const txWarnings = [];
      const prepared = [];
      for (const s of res.sheets) {
        const sheetLower = String(s.sheetName || '').toLowerCase();
        const fileLower = String(s.fileName || '').toLowerCase();
        const detectTx = (txt) => {
          if (/purch|procure|buy|inward/.test(txt)) return 'Purchase';
          if (/sale|sell|outward/.test(txt)) return 'Sales';
          return null;
        };
        const detectedTx = detectTx(sheetLower) || detectTx(fileLower);
        let guessedTx = defaultTx;
        let disallowedReason = '';

        if (detectedTx === 'Sales') {
          if (allowedTxTypes.some((t) => t.value === 'Sales')) guessedTx = 'Sales';
          else disallowedReason = `${s.fileName} (${s.sheetName}): Sales Excel is not accepted for Brand Owner clients (only Purchase allowed).`;
        } else if (detectedTx === 'Purchase') {
          if (allowedTxTypes.some((t) => t.value === 'Purchase')) guessedTx = 'Purchase';
          else disallowedReason = `${s.fileName} (${s.sheetName}): Purchase Excel is not accepted for Importer clients (only Sales allowed).`;
        }

        if (disallowedReason) {
          txWarnings.push(disallowedReason);
          continue;
        }

        let mapping = s.autoMapping;
        if (window.utilityApi?.redetectMapping) {
          const refined = await window.utilityApi.redetectMapping(s.id, guessedTx, s.headerRowIndex);
          if (refined) mapping = refined;
        }
        prepared.push({
          ...s,
          selected: true,
          transactionType: guessedTx,
          mapping,
          mappingConfirmed: false,
        });
      }
      if (txWarnings.length > 0) {
        setUploadErrors((prev) => [...prev, ...txWarnings]);
      }
      if (prepared.length > 0) {
        setUploadedSheets((prev) => [...prev, ...prepared]);
      }
    }
  };

  const toggleSheetSelected = (id) => {
    setUploadedSheets((prev) =>
      prev.map((s) => (s.id === id ? { ...s, selected: !s.selected } : s))
    );
  };

  const updateSheetTx = async (id, tx) => {
    const target = uploadedSheets.find((s) => s.id === id);
    let updatedMapping = null;
    if (target && !target.mappingConfirmed && window.utilityApi?.redetectMapping) {
      updatedMapping = await window.utilityApi.redetectMapping(id, tx, target.headerRowIndex);
    }
    setUploadedSheets((prev) =>
      prev.map((s) =>
        s.id === id
          ? {
              ...s,
              transactionType: tx,
              ...(updatedMapping ? { mapping: updatedMapping } : {}),
            }
          : s
      )
    );
  };

  const handleConfirmMapping = (sheetId, newMapping) => {
    setUploadedSheets((prev) =>
      prev.map((s) =>
        s.id === sheetId ? { ...s, mapping: newMapping, mappingConfirmed: true } : s
      )
    );
    setMappingSheetId(null);
  };

  const handleRunCheck = async (forceRefresh = false) => {
    const selected = uploadedSheets.filter((s) => s.selected);
    if (selected.length === 0) {
      showMsg('Please select at least one sheet to run check.', 'error');
      return;
    }
    setRunning(true);
    setCheckProgress({ status: 'Starting verification engine...', percent: 5 });
    try {
      const res = await window.utilityApi.runCheck({
        entityId: entity.id,
        financialYear: checkFy,
        forceRefresh,
        mergeDuplicates,
        sheets: selected.map((s) => ({
          fileName: s.fileName,
          sheetName: s.sheetName,
          transactionType: s.transactionType,
          headers: s.headers,
          mapping: s.mapping,
          rows: s.rows,
        })),
      });
      setActiveRun(res);
      setShowUploadPanel(false);
      setUploadedSheets([]);
      const firstTx = selected[0]?.transactionType || 'Purchase';
      setActiveTab(firstTx);
      setSheetFilter('all');
      showMsg(`Check completed: ${res.rows?.length || 0} parties verified.`, 'success');
    } catch (err) {
      showMsg('Check error: ' + err.message, 'error');
    } finally {
      setRunning(false);
      setCheckProgress(null);
    }
  };

  const handleDeleteRun = async (runId) => {
    if (!runId) return;
    await window.utilityApi.deleteRun(runId);
    setActiveRun(null);
    setShowUploadPanel(true);
    showMsg('All check results cleared.', 'success');
  };

  const handleClearActiveTab = async () => {
    if (!activeRun) return;
    const updated = await window.utilityApi.clearTransaction(activeRun.id, activeTab);
    if (!updated) {
      setActiveRun(null);
      setShowUploadPanel(true);
      showMsg(`${activeTab} results cleared.`, 'success');
    } else {
      setActiveRun(updated);
      const nextTx = ['Purchase', 'Sales'].find(
        (t) => (updated.summaryByTx?.[t]?.total || 0) > 0
      );
      if (nextTx) setActiveTab(nextTx);
      showMsg(`${activeTab} cleared; other tab data kept safe.`, 'success');
    }
  };

  const handleDownloadSummaryExcel = async () => {
    if (!activeRun) return;
    const res = await window.utilityApi.exportClientExcel(activeRun.id);
    if (res?.success) {
      showMsg('Excel downloaded successfully.', 'success');
    } else if (res?.error) {
      showMsg(res.error, 'error');
    }
  };

  const handleMarkConfirmation = async (payload) => {
    if (!activeRun) return;
    try {
      const updated = await window.utilityApi.markConfirmation(activeRun.id, payload);
      setActiveRun(updated);
      showMsg('Client confirmation status updated.', 'success');
    } catch (err) {
      showMsg(err.message, 'error');
    }
  };

  const handleRetryFailed = async () => {
    if (!activeRun) return;
    setRunning(true);
    try {
      const updated = await window.utilityApi.retryFailedRows(activeRun.id);
      setActiveRun(updated);
      showMsg('Retried failed GST API rows.', 'success');
    } catch (err) {
      showMsg(err.message, 'error');
    } finally {
      setRunning(false);
    }
  };

  const handleForceRefreshRow = async (rowId) => {
    if (!activeRun) return;
    setRunning(true);
    try {
      const updated = await window.utilityApi.forceRefreshRows(activeRun.id, [rowId]);
      setActiveRun(updated);
      const refreshed = updated.rows.find((r) => r.id === rowId);
      if (refreshed) setDetailRow(refreshed);
      showMsg('Row force-refreshed.', 'success');
    } catch (err) {
      showMsg(err.message, 'error');
    } finally {
      setRunning(false);
    }
  };

  const salesLabel = allowedTxTypes.find((t) => t.value === 'Sales')?.label || 'Sales';

  const availableTabSheets = useMemo(() => {
    if (!activeRun?.rows) return [];
    const txRows = activeRun.rows.filter((r) => r.transactionType === activeTab);
    const countMap = new Map();
    for (const r of txRows) {
      const sh = r.sourceSheet && String(r.sourceSheet).trim();
      if (!sh) continue;
      countMap.set(sh, (countMap.get(sh) || 0) + 1);
    }
    const ordered = [];
    (activeRun.sheetsMeta || []).forEach((m) => {
      if (
        m.transactionType === activeTab &&
        m.sheetName &&
        countMap.has(m.sheetName) &&
        !ordered.some((o) => o.name === m.sheetName)
      ) {
        ordered.push({ name: m.sheetName, count: countMap.get(m.sheetName) });
      }
    });
    for (const [name, count] of countMap.entries()) {
      if (!ordered.some((o) => o.name === name)) ordered.push({ name, count });
    }
    return ordered;
  }, [activeRun, activeTab]);

  const tabRows = useMemo(() => {
    if (!activeRun?.rows) return [];
    return activeRun.rows.filter(
      (r) =>
        r.transactionType === activeTab &&
        (sheetFilter === 'all' || r.sourceSheet === sheetFilter)
    );
  }, [activeRun, activeTab, sheetFilter]);

  const availableStates = useMemo(() => {
    const set = new Set();
    (activeRun?.rows || []).forEach((r) => {
      if (r.gstState && r.gstState !== '–') set.add(r.gstState);
      if (r.clientState && r.clientState !== '–') set.add(r.clientState);
    });
    return Array.from(set).sort();
  }, [activeRun]);

  const availableEntityTypes = useMemo(() => {
    const set = new Set();
    const stripCount = (s) => String(s || '').replace(/\s*\(\d+\)\s*$/, '').trim();
    tabRows.forEach((r) => {
      const blocks = [
        ...(showGstCol ? [r.gstEligibleText, r.gstNotEligibleText, r.gstReviewText] : []),
        ...(showPanCol ? [r.panEligibleText, r.panNotEligibleText, r.panReviewText] : []),
      ];
      blocks
        .filter((t) => t && t !== '–')
        .forEach((block) => {
          block.split('\n').forEach((line) => {
            const clean = stripCount(line);
            if (clean) set.add(clean);
          });
        });
    });
    return Array.from(set).sort();
  }, [tabRows, showGstCol, showPanCol]);

  const formatStatusLabel = (raw) => {
    switch (raw) {
      case 'EPR Eligible':
      case 'PAN Eligible':
        return 'Eligible';
      case 'EPR Not Eligible':
      case 'PAN Not Eligible':
        return 'Non-Eligible';
      case 'Not Registered':
        return 'Unregistered';
      case 'Review Required':
      case 'PAN Review Required':
        return 'Review Required';
      case 'Not Registered – Expected Source':
        return 'Unregistered (Expected)';
      case 'Not Applicable – Foreign Party':
        return 'Foreign Party';
      default:
        return raw || 'Unregistered';
    }
  };

  const parseEntityChips = (eligibleText, notEligibleText, reviewText) => {
    const out = [];
    const shortenType = (rawType) =>
      String(rawType || '')
        .replace(/^PIBO\s*[–-]\s*/i, '')
        .replace(/^PWP\s*[–-]\s*/i, '')
        .replace(/^SIMP\s*[–-]\s*/i, 'SIMP: ')
        .replace(/\s*\(Large and Medium\)/i, '')
        .trim();

    const pushGroup = (block, kind) => {
      if (!block || block === '–') return;
      for (const line of String(block).split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const m = trimmed.match(/^(.*?)\s*\((\d+)\)$/);
        const fullType = m ? m[1].trim() : trimmed;
        const count = m ? Number(m[2]) : 1;
        out.push({
          fullType,
          shortType: shortenType(fullType),
          count,
          kind,
        });
      }
    };

    pushGroup(eligibleText, 'eligible');
    pushGroup(reviewText, 'review');
    pushGroup(notEligibleText, 'notEligible');
    return out;
  };

  const hasActiveFilters =
    sheetFilter !== 'all' ||
    gstFilters.length > 0 ||
    panFilters.length > 0 ||
    entityTypeFilter !== 'all' ||
    flagFilter !== 'all' ||
    confirmFilter !== 'all' ||
    stateFilter !== 'all' ||
    searchText.trim() !== '';

  const clearAllFilters = () => {
    setSheetFilter('all');
    setGstFilters([]);
    setPanFilters([]);
    setEntityTypeFilter('all');
    setFlagFilter('all');
    setConfirmFilter('all');
    setStateFilter('all');
    setSearchText('');
  };

  const activeFilterCount = [
    gstFilters.length > 0,
    panFilters.length > 0,
    entityTypeFilter !== 'all',
    stateFilter !== 'all',
    flagFilter !== 'all',
    confirmFilter !== 'all',
  ].filter(Boolean).length;

  const dualStats = useMemo(() => {
    const isReg = (res) =>
      res &&
      res !== 'Not Registered' &&
      res !== 'Not Registered – Expected Source' &&
      res !== 'Not Applicable – Foreign Party' &&
      res !== 'Insufficient Data';
    const isUnreg = (res) =>
      res === 'Not Registered' || res === 'Not Registered – Expected Source';

    const gst = { total: tabRows.length, registered: 0, eligible: 0, notEligible: 0, review: 0, unregistered: 0 };
    const pan = { total: tabRows.length, registered: 0, eligible: 0, notEligible: 0, review: 0, unregistered: 0 };

    for (const r of tabRows) {
      if (isReg(r.gstOverallResult)) gst.registered++;
      if (r.gstOverallResult === 'EPR Eligible') gst.eligible++;
      else if (r.gstOverallResult === 'EPR Not Eligible') gst.notEligible++;
      else if (r.gstOverallResult === 'Review Required' || r.gstOverallResult === 'To Be Confirmed') gst.review++;
      else if (isUnreg(r.gstOverallResult)) gst.unregistered++;

      if (isReg(r.panOverallResult)) pan.registered++;
      if (r.panOverallResult === 'EPR Eligible') pan.eligible++;
      else if (r.panOverallResult === 'EPR Not Eligible') pan.notEligible++;
      else if (r.panOverallResult === 'Review Required' || r.panOverallResult === 'To Be Confirmed') pan.review++;
      else if (isUnreg(r.panOverallResult)) pan.unregistered++;
    }
    return { gst, pan };
  }, [tabRows]);

  const filteredPartyRows = useMemo(() => {
    const isRegResult = (res) =>
      res &&
      res !== 'Not Registered' &&
      res !== 'Not Registered – Expected Source' &&
      res !== 'Not Applicable – Foreign Party' &&
      res !== 'Insufficient Data';
    const isUnregResult = (res) =>
      res === 'Not Registered' || res === 'Not Registered – Expected Source';

    const matchesSelected = (res, selected) => {
      if (!selected || selected.length === 0) return true;
      return selected.some((f) => {
        if (f === 'REGISTERED') return isRegResult(res);
        if (f === 'Not Registered') return isUnregResult(res);
        if (f === 'Review Required') return res === 'Review Required' || res === 'To Be Confirmed';
        return res === f;
      });
    };

    return tabRows
      .filter((r) => {
        const basisBlocks = [
          ...(showGstCol ? [r.gstEligibleText, r.gstNotEligibleText, r.gstReviewText] : []),
          ...(showPanCol ? [r.panEligibleText, r.panNotEligibleText, r.panReviewText] : []),
        ];
        const basisEntityText = basisBlocks
          .filter((t) => t && t !== '–')
          .join('\n');

        if (entityTypeFilter !== 'all') {
          const lines = basisEntityText
            .split('\n')
            .map((l) => l.replace(/\s*\(\d+\)\s*$/, '').trim())
            .filter(Boolean);
          if (entityTypeFilter === 'NONE') {
            if (lines.length > 0) return false;
          } else if (!lines.includes(entityTypeFilter)) {
            return false;
          }
        }

        if (!matchesSelected(r.gstOverallResult, gstFilters)) return false;
        if (!matchesSelected(r.panOverallResult, panFilters)) return false;
        if (flagFilter !== 'all' && !(r.flags || []).includes(flagFilter)) return false;
        if (confirmFilter === 'confirmed' && !r.clientConfirmed) return false;
        if (confirmFilter === 'pending' && r.clientConfirmed) return false;
        if (stateFilter !== 'all' && r.gstState !== stateFilter && r.clientState !== stateFilter) return false;
        if (searchText.trim()) {
          const q = searchText.toLowerCase();
          return (
            (r.clientPartyName || '').toLowerCase().includes(q) ||
            (r.gstLegalName || '').toLowerCase().includes(q) ||
            (r.clientGstin || '').toLowerCase().includes(q) ||
            (r.clientPan || '').toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => (sortAsc ? a.srNo - b.srNo : b.srNo - a.srNo));
  }, [tabRows, gstFilters, panFilters, showGstCol, showPanCol, entityTypeFilter, flagFilter, confirmFilter, stateFilter, searchText, sortAsc]);

  const mappingSheet = uploadedSheets.find((s) => s.id === mappingSheetId) || null;
  const emailDraft = useMemo(
    () => buildEmailDraft(activeRun, currentUser?.name || 'Operations Team'),
    [activeRun, currentUser]
  );

  const copyText = async (text, which) => {
    await navigator.clipboard.writeText(text);
    if (which === 'subject') {
      setCopiedSubject(true);
      setTimeout(() => setCopiedSubject(false), 2000);
    } else {
      setCopiedBody(true);
      setTimeout(() => setCopiedBody(false), 2000);
    }
  };

  const activeSummary = activeRun?.summaryByTx?.[activeTab] || activeRun?.overallSummary || {};

  useEffect(() => {
    if (entityTypeFilter !== 'all' && entityTypeFilter !== 'NONE' && !availableEntityTypes.includes(entityTypeFilter)) {
      setEntityTypeFilter('all');
    }
  }, [availableEntityTypes, entityTypeFilter]);

  useEffect(() => {
    setPage(1);
  }, [activeTab, gstFilters, panFilters, entityTypeFilter, flagFilter, confirmFilter, stateFilter, searchText, sortAsc, activeRun?.id]);

  const activeListTotal = filteredPartyRows.length;
  const totalPages = Math.max(1, Math.ceil(activeListTotal / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedPartyRows = useMemo(
    () => filteredPartyRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredPartyRows, safePage]
  );

  return (
    <div className="max-w-[1600px] mx-auto space-y-2.5">
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl shadow-lg border text-xs font-semibold flex items-center gap-2 ${
            toast.type === 'error'
              ? 'bg-rose-600 text-white border-rose-700'
              : 'bg-slate-900 text-white border-slate-800'
          }`}
        >
          {toast.type === 'error' ? <AlertCircle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
          {toast.text}
        </div>
      )}

      {/* Compact Single-Row Client Header Bar */}
      <div className="bg-white rounded-xl border border-slate-200 px-3.5 py-2.5 shadow-sm flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <button
            onClick={onBack}
            className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600"
            title="Back to Client Entity Master"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white font-mono text-[11px] font-semibold">
              {entity.internalRefNo}
            </span>
            <h2 className="text-sm font-bold text-slate-900">{entity.name}</h2>
            {(entity.registrationTypes || []).map((t) => (
              <span key={t} className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold text-[10px]">
                {t}
              </span>
            ))}
            <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
              FY {activeRun?.financialYear || entity.financialYear}
            </span>
          </div>
        </div>

        {/* Primary Actions + Clean More Menu */}
        <div className="flex items-center gap-2 relative">
          <button
            onClick={() => setShowUploadPanel((v) => !v)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition"
          >
            <Upload className="w-3.5 h-3.5" />
            {showUploadPanel ? 'Close Upload' : 'Upload Excel'}
          </button>

          {activeRun && (
            <>
              <button
                onClick={handleDownloadSummaryExcel}
                className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 hover:bg-slate-800 text-white shadow-sm transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Excel</span>
              </button>

              <div className="relative">
                <button
                  onClick={() => setShowMoreMenu((v) => !v)}
                  className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 transition"
                  title="More actions (Email Draft, Confirm All, Clear)"
                >
                  <MoreVertical className="w-4 h-4" />
                </button>

                {showMoreMenu && (
                  <>
                    <div className="fixed inset-0 z-20" onClick={() => setShowMoreMenu(false)} />
                    <div className="absolute right-0 mt-1.5 w-60 bg-white rounded-xl shadow-lg border border-slate-200 py-1.5 z-30 text-xs">
                      <button
                        onClick={() => {
                          setShowMoreMenu(false);
                          handleDownloadConfirmation();
                        }}
                        className="w-full px-3.5 py-2 text-left hover:bg-emerald-50 flex items-center gap-2 text-emerald-800 font-semibold"
                        title="Export only Non-Eligible / Unregistered / Insufficient unique parties in 8 clean columns for client confirmation"
                      >
                        <Download className="w-3.5 h-3.5 text-emerald-600" />
                        Download Confirmation Sheet
                      </button>

                      <button
                        onClick={() => {
                          setShowMoreMenu(false);
                          setShowEmailModal(true);
                        }}
                        className="w-full px-3.5 py-2 text-left hover:bg-slate-50 flex items-center gap-2 text-slate-700 font-medium"
                      >
                        <Mail className="w-3.5 h-3.5 text-indigo-600" />
                        Open Email Draft
                      </button>

                      {tabRows.length > 0 && (
                        <button
                          onClick={() => {
                            setShowMoreMenu(false);
                            handleMarkConfirmation({ transactionType: activeTab, confirmed: true });
                          }}
                          className="w-full px-3.5 py-2 text-left hover:bg-slate-50 flex items-center gap-2 text-slate-700 font-medium"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          Confirm All {activeTab}
                        </button>
                      )}

                      {activeRun.failedApiCount > 0 && (
                        <button
                          onClick={() => {
                            setShowMoreMenu(false);
                            handleRetryFailed();
                          }}
                          disabled={running}
                          className="w-full px-3.5 py-2 text-left hover:bg-amber-50 flex items-center gap-2 text-amber-700 font-medium"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Retry Failed GST API ({activeRun.failedApiCount})
                        </button>
                      )}

                      <div className="my-1 border-t border-slate-100" />
                      {tabRows.length > 0 && (
                        <button
                          onClick={() => {
                            setShowMoreMenu(false);
                            handleClearActiveTab();
                          }}
                          className="w-full px-3.5 py-2 text-left hover:bg-amber-50 flex items-center gap-2 text-amber-700 font-medium"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Clear {activeTab} Only
                        </button>
                      )}
                      <button
                        onClick={() => {
                          setShowMoreMenu(false);
                          handleDeleteRun(activeRun.id);
                        }}
                        className="w-full px-3.5 py-2 text-left hover:bg-rose-50 flex items-center gap-2 text-rose-600 font-medium"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Clear All Results
                      </button>
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Compact Centered Upload Panel (Modal overlay when results already exist) */}
      {showUploadPanel && (
        <div
          className={
            activeRun
              ? 'fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4'
              : 'py-4'
          }
          onClick={activeRun ? () => setShowUploadPanel(false) : undefined}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl mx-auto bg-white rounded-2xl border border-slate-200 p-4 shadow-lg space-y-3"
          >
            {/* Compact Header */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-bold text-slate-900 text-sm">Upload Excel / CSV</span>
                {(!allowedTxTypes.some((t) => t.value === 'Sales') ||
                  !allowedTxTypes.some((t) => t.value === 'Purchase')) && (
                  <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-medium">
                    {!allowedTxTypes.some((t) => t.value === 'Sales')
                      ? 'Purchase only'
                      : 'Sales only'}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <label className="text-[11px] font-medium text-slate-600 flex items-center gap-1 bg-slate-50 px-2 py-1 rounded-lg border border-slate-200">
                  <span>FY:</span>
                  <select
                    value={checkFy}
                    onChange={(e) => setCheckFy(e.target.value)}
                    className="bg-transparent font-bold text-slate-800 focus:outline-none"
                  >
                    <option value="2025-26">2025-26</option>
                    <option value="2026-27">2026-27</option>
                    <option value="2027-28">2027-28</option>
                  </select>
                </label>
                {activeRun && (
                  <button
                    onClick={() => setShowUploadPanel(false)}
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                    title="Close Upload"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Compact Well-Proportioned Dropzone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={() => setIsDragging(false)}
              className={`border-2 border-dashed rounded-xl px-4 py-4 transition relative cursor-pointer text-center ${
                isDragging
                  ? 'border-emerald-500 bg-emerald-50/60'
                  : 'border-slate-300 hover:border-emerald-500 bg-slate-50/70 hover:bg-emerald-50/20'
              }`}
            >
              <input
                type="file"
                multiple
                accept=".xlsx,.xls,.xlsm,.csv,.pdf"
                onChange={(e) => {
                  handleFilesSelected(e.target.files);
                  e.target.value = '';
                }}
                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
              />
              <div className="flex flex-col items-center gap-1.5 text-xs">
                <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center">
                  <Upload className="w-4 h-4" />
                </div>
                <div className="font-semibold text-slate-800">
                  {uploadedSheets.length > 0
                    ? 'Add more Excel / CSV files'
                    : 'Click or drag & drop client Excel / CSV'}
                </div>
                <div className="text-[11px] text-slate-400">
                  .xlsx · .xls · .csv (PDF not supported)
                </div>
              </div>
            </div>

            {uploadErrors.length > 0 && (
              <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start justify-between gap-2">
                <div className="space-y-0.5">
                  {uploadErrors.map((err, i) => (
                    <div key={i} className="flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{err}</span>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setUploadErrors([])}
                  className="text-rose-400 hover:text-rose-700 p-0.5"
                  title="Dismiss"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {uploadedSheets.length > 0 && (
              <div className="space-y-2">
                <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
                  {uploadedSheets.map((s) => (
                    <div
                      key={s.id}
                      className={`px-3 py-2 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 transition ${
                        s.selected ? 'bg-emerald-50/30 border-emerald-200' : 'bg-slate-50 border-slate-200 opacity-60'
                      }`}
                    >
                      <label className="flex items-center gap-2.5 cursor-pointer min-w-0 flex-1">
                        <input
                          type="checkbox"
                          checked={s.selected}
                          onChange={() => toggleSheetSelected(s.id)}
                          className="rounded text-emerald-600 w-3.5 h-3.5 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 flex items-center gap-1.5 truncate">
                            <span className="truncate">{s.fileName}</span>
                            <span className="text-slate-400 shrink-0">·</span>
                            <span className="text-emerald-700 shrink-0">{s.sheetName}</span>
                            <span className="text-[11px] font-normal text-slate-500 shrink-0">
                              ({s.rowCount})
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            Party: <strong className="text-slate-700">{s.mapping?.partyName || '–'}</strong>
                            {' · '}
                            GSTIN: <strong className="text-slate-700">{s.mapping?.gstin || '–'}</strong>
                          </div>
                        </div>
                      </label>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <select
                          value={s.transactionType}
                          onChange={(e) => updateSheetTx(s.id, e.target.value)}
                          className="bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs font-semibold text-slate-800"
                        >
                          {allowedTxTypes.map((tx) => (
                            <option key={tx.value} value={tx.value}>
                              {tx.label}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          onClick={() => setMappingSheetId(s.id)}
                          className="flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-medium text-slate-700"
                        >
                          <Columns className="w-3 h-3 text-indigo-600" />
                          Cols {s.mappingConfirmed ? '✓' : ''}
                        </button>

                        <button
                          type="button"
                          onClick={() => setUploadedSheets((prev) => prev.filter((x) => x.id !== s.id))}
                          className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                          title="Remove sheet"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {checkProgress && (
                  <div className="px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-lg space-y-1">
                    <div className="flex justify-between text-[11px] font-semibold text-emerald-900">
                      <span>{checkProgress.status}</span>
                      <span>{checkProgress.percent}%</span>
                    </div>
                    <div className="w-full bg-emerald-200 rounded-full h-1.5 overflow-hidden">
                      <div
                        className="bg-emerald-600 h-1.5 transition-all duration-200"
                        style={{ width: `${checkProgress.percent}%` }}
                      />
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  <label className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={mergeDuplicates}
                      onChange={(e) => setMergeDuplicates(e.target.checked)}
                      className="rounded text-emerald-600"
                    />
                    <span>Merge repeated parties</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setUploadedSheets([])}
                      className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      disabled={running}
                      onClick={() => handleRunCheck(true)}
                      className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 disabled:opacity-50"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Force Refresh
                    </button>
                    <button
                      type="button"
                      disabled={running}
                      onClick={() => handleRunCheck(false)}
                      className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm disabled:opacity-50"
                    >
                      <Play className="w-3.5 h-3.5" />
                      {running ? 'Checking...' : 'Run Check'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Clean Modern Results Workspace */}
      {activeRun && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          {/* Row 1: Transaction Tabs + Search + Entity/More Filters */}
          <div className="px-4 py-2.5 border-b border-slate-100 space-y-2.5 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
                  {[
                    { key: 'Purchase', label: 'Purchase', count: activeRun.summaryByTx?.Purchase?.total || 0 },
                    { key: 'Sales', label: salesLabel, count: activeRun.summaryByTx?.Sales?.total || 0 },
                  ]
                    .filter((t) => allowedTxTypes.some((a) => a.value === t.key) || t.count > 0)
                    .map((t) => {
                      const isAct = activeTab === t.key;
                      return (
                        <button
                          key={t.key}
                          onClick={() => {
                            setActiveTab(t.key);
                            setSheetFilter('all');
                          }}
                          className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition flex items-center gap-1.5 ${
                            isAct
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <span>{t.label}</span>
                          <span className={`text-[11px] ${isAct ? 'text-emerald-700 font-bold' : 'text-slate-400'}`}>
                            ({t.count})
                          </span>
                        </button>
                      );
                    })}
                </div>

                <span className="text-[11px] text-slate-500 hidden md:inline">
                  {(() => {
                    const tabMeta = (activeRun.sheetsMeta || []).filter(
                      (s) => s.transactionType === activeTab
                    );
                    const shownMeta = tabMeta.length > 0 ? tabMeta : activeRun.sheetsMeta || [];
                    const tabRawCount = tabMeta.length > 0
                      ? tabMeta.reduce((sum, s) => sum + (s.rawRowCount || 0), 0)
                      : activeRun.rawRowsTotal ?? activeSummary.total ?? 0;
                    return (
                      <>
                        <strong className="text-slate-700">
                          {shownMeta.map((s) => s.fileName).join(', ')}
                        </strong>
                        {' · '}
                        {tabRawCount} rows →{' '}
                        <strong className="text-slate-800">{activeSummary.total || 0} companies</strong>
                      </>
                    );
                  })()}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    placeholder="Search company, GSTIN, PAN..."
                    className="pl-8 pr-7 py-1.5 border border-slate-200 rounded-xl bg-slate-50 w-64 focus:bg-white focus:outline-none focus:border-emerald-400 text-xs"
                  />
                  {searchText && (
                    <button
                      type="button"
                      onClick={() => setSearchText('')}
                      className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-700"
                      title="Clear search"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <select
                  value={entityTypeFilter}
                  onChange={(e) => setEntityTypeFilter(e.target.value)}
                  className={`border rounded-xl px-2.5 py-1.5 text-xs font-medium max-w-[180px] ${
                    entityTypeFilter !== 'all' ? 'bg-emerald-50 border-emerald-300 text-emerald-800 font-semibold' : 'bg-white border-slate-200 text-slate-700'
                  }`}
                >
                  <option value="all">Entity: All Types</option>
                  {availableEntityTypes.map((et) => (
                    <option key={et} value={et}>
                      {et}
                    </option>
                  ))}
                  <option value="NONE">Unregistered Only</option>
                </select>

                <button
                  onClick={() => setShowFiltersDrawer((v) => !v)}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition ${
                    showFiltersDrawer || stateFilter !== 'all' || flagFilter !== 'all' || confirmFilter !== 'all'
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                  title="More Filters (State, Confirmation, Sort)"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Filters</span>
                </button>

                {hasActiveFilters && (
                  <button
                    onClick={clearAllFilters}
                    className="px-2.5 py-1.5 rounded-xl bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 font-semibold text-xs flex items-center gap-1"
                  >
                    <X className="w-3.5 h-3.5" />
                    Reset
                  </button>
                )}
              </div>
            </div>

            {availableTabSheets.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100">
                <span className="text-[11px] font-semibold text-slate-500 mr-1">Sheets:</span>
                <button
                  type="button"
                  onClick={() => setSheetFilter('all')}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border transition ${
                    sheetFilter === 'all'
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  All Sheets ({availableTabSheets.reduce((s, sh) => s + sh.count, 0)})
                </button>
                {availableTabSheets.map((sh) => (
                  <button
                    key={sh.name}
                    type="button"
                    onClick={() => setSheetFilter(sh.name)}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border transition ${
                      sheetFilter === sh.name
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {sh.name} ({sh.count})
                  </button>
                ))}
              </div>
            )}

            {showFiltersDrawer && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 mb-1 uppercase">State</label>
                  <select
                    value={stateFilter}
                    onChange={(e) => setStateFilter(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg px-2 py-1.5 bg-white text-xs text-slate-700"
                  >
                    <option value="all">All States</option>
                    {availableStates.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 mb-1 uppercase">Confirmation</label>
                  <select
                    value={confirmFilter}
                    onChange={(e) => setConfirmFilter(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg px-2 py-1.5 bg-white text-xs text-slate-700"
                  >
                    <option value="all">All</option>
                    <option value="confirmed">Confirmed</option>
                    <option value="pending">Pending</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 mb-1 uppercase">Special Flag</label>
                  <select
                    value={flagFilter}
                    onChange={(e) => setFlagFilter(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg px-2 py-1.5 bg-white text-xs text-slate-700"
                  >
                    <option value="all">All Flags</option>
                    <option value="Domestic Supplier Flag">Domestic Supplier</option>
                    <option value="Inactive / Possibly Revoked">Possibly Revoked</option>
                    <option value="Not Registered – Expected Source">Expected Source</option>
                    <option value="Not Applicable – Foreign Party">Foreign Party</option>
                    <option value="Insufficient Data">Insufficient Data</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 mb-1 uppercase">Sort Order</label>
                  <button
                    onClick={() => setSortAsc((v) => !v)}
                    className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white hover:bg-slate-100 font-semibold text-slate-700 text-left"
                  >
                    Serial Order: {sortAsc ? '1 → N ↑' : 'N → 1 ↓'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Workspace Body: Vertical Summary Rail (Left) + Clean 6-Column Table (Right) */}
          <div className="flex flex-col lg:flex-row">
            {/* Vertical GST & PAN Summary Rail */}
            <aside className="lg:w-64 shrink-0 bg-slate-50/70 border-b lg:border-b-0 lg:border-r border-slate-100 p-3 space-y-3 text-xs">
              {[
                {
                  key: 'gst',
                  title: 'As per GST',
                  stats: dualStats.gst,
                  selected: gstFilters,
                  clear: () => setGstFilters([]),
                  barColor: 'bg-sky-500',
                },
                {
                  key: 'pan',
                  title: 'As per PAN',
                  stats: dualStats.pan,
                  selected: panFilters,
                  clear: () => setPanFilters([]),
                  barColor: 'bg-indigo-500',
                },
              ].map((group) => {
                const regPct = group.stats.total > 0 ? Math.round((group.stats.registered / group.stats.total) * 100) : 0;
                const isCardFiltered = group.selected.length > 0;
                const isRegActive = group.selected.includes('REGISTERED');

                const rows = [
                  {
                    label: 'Registered Eligible',
                    val: group.stats.eligible,
                    f: 'EPR Eligible',
                    dot: 'bg-emerald-500',
                    idleCls: 'hover:bg-emerald-50/80 text-slate-700',
                    activeCls: 'bg-emerald-600 text-white shadow-sm',
                    badgeIdle: 'bg-emerald-50 text-emerald-700 border-emerald-200',
                  },
                  {
                    label: 'Registered Non-Eligible',
                    val: group.stats.notEligible,
                    f: 'EPR Not Eligible',
                    dot: 'bg-rose-500',
                    idleCls: 'hover:bg-rose-50/80 text-slate-700',
                    activeCls: 'bg-rose-600 text-white shadow-sm',
                    badgeIdle: 'bg-rose-50 text-rose-700 border-rose-200',
                  },
                  ...(group.stats.review > 0
                    ? [
                        {
                          label: 'Review Required',
                          val: group.stats.review,
                          f: 'Review Required',
                          dot: 'bg-amber-500',
                          idleCls: 'hover:bg-amber-50/80 text-slate-700',
                          activeCls: 'bg-amber-600 text-white shadow-sm',
                          badgeIdle: 'bg-amber-50 text-amber-700 border-amber-200',
                        },
                      ]
                    : []),
                  {
                    label: 'Unregistered',
                    val: group.stats.unregistered,
                    f: 'Not Registered',
                    dot: 'bg-slate-400',
                    idleCls: 'hover:bg-slate-100 text-slate-700',
                    activeCls: 'bg-slate-800 text-white shadow-sm',
                    badgeIdle: 'bg-slate-100 text-slate-700 border-slate-200',
                  },
                ];

                return (
                  <div
                    key={group.key}
                    className={`rounded-xl border bg-white p-3 transition space-y-2.5 ${
                      isCardFiltered
                        ? group.key === 'pan'
                          ? 'border-indigo-300 ring-2 ring-indigo-500/15'
                          : 'border-slate-400 ring-2 ring-slate-900/10'
                        : 'border-slate-200/90'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                            group.key === 'pan'
                              ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                              : 'bg-slate-100 text-slate-800 border border-slate-200'
                          }`}
                        >
                          {group.title}
                        </span>
                        {isCardFiltered ? (
                          <button
                            type="button"
                            onClick={group.clear}
                            className="text-[10px] font-semibold text-rose-600 hover:text-rose-800 flex items-center gap-0.5"
                          >
                            <X className="w-3 h-3" /> Clear ({group.selected.length})
                          </button>
                        ) : (
                          <span className="text-[11px] font-bold text-slate-500">{regPct}%</span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleGroupFilter(group.key, 'REGISTERED')}
                        className={`w-full flex items-center justify-between px-2 py-1 rounded-lg border text-[11px] font-semibold transition ${
                          isRegActive
                            ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                            : 'bg-sky-50/70 text-sky-800 border-sky-200 hover:bg-sky-100'
                        }`}
                        title={`Toggle all ${group.title} Registered parties`}
                      >
                        <span className="flex items-center gap-1.5">
                          <span
                            className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                              isRegActive ? 'bg-white/20 border-white text-white' : 'bg-white border-sky-300'
                            }`}
                          >
                            {isRegActive && <Check className="w-2.5 h-2.5" />}
                          </span>
                          <span>Registered</span>
                        </span>
                        <span>
                          {group.stats.registered} / {group.stats.total}
                        </span>
                      </button>

                      <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                        <div className={`h-full ${group.barColor} rounded-full`} style={{ width: `${regPct}%` }} />
                      </div>
                    </div>

                    <div className="space-y-1 pt-1 border-t border-slate-100">
                      {rows.map((c) => {
                        const active = group.selected.includes(c.f);
                        return (
                          <button
                            key={c.label}
                            type="button"
                            onClick={() => toggleGroupFilter(group.key, c.f)}
                            className={`w-full px-2 py-1.5 rounded-lg text-[11px] font-medium transition flex items-center justify-between gap-2 ${
                              active ? c.activeCls : c.idleCls
                            }`}
                          >
                            <span className="flex items-center gap-1.5 truncate">
                              <span
                                className={`w-3.5 h-3.5 rounded flex items-center justify-center border shrink-0 ${
                                  active ? 'bg-white/20 border-white text-white' : 'bg-white border-slate-300'
                                }`}
                              >
                                {active && <Check className="w-2.5 h-2.5" />}
                              </span>
                              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${active ? 'bg-white' : c.dot}`} />
                              <span className="truncate">{c.label}</span>
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold border shrink-0 ${
                                active ? 'bg-white/20 text-white border-transparent' : c.badgeIdle
                              }`}
                            >
                              {c.val}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </aside>

            {/* Right Table Area */}
            <div className="flex-1 min-w-0 flex flex-col">
              {/* Clean Executive 6-Column Compliance Table */}
              <div className="overflow-y-auto max-h-[calc(100vh-250px)]">
                <table className="w-full text-left text-xs border-collapse table-fixed">
                  <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                    <tr>
                      <th className="px-4 py-3 w-[48px]">#</th>
                      <th className={`px-4 py-3 ${showGstCol && showPanCol ? 'w-[27%]' : 'w-[34%]'}`}>Company</th>
                      <th className={`px-4 py-3 ${showGstCol && showPanCol ? 'w-[21%]' : 'w-[26%]'}`}>GSTIN &amp; State</th>
                      {showGstCol && (
                        <th className={`px-4 py-3 ${showPanCol ? 'w-[21%]' : 'w-[30%]'}`}>As per GST</th>
                      )}
                      {showPanCol && (
                        <th className={`px-4 py-3 ${showGstCol ? 'w-[21%]' : 'w-[30%]'}`}>As per PAN</th>
                      )}
                      <th className="px-4 py-3 w-[90px] text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPartyRows.length === 0 ? (
                      <tr>
                        <td colSpan={4 + (showGstCol ? 1 : 0) + (showPanCol ? 1 : 0)} className="p-12 text-center text-slate-400">
                          No companies matching your selected filters.
                        </td>
                      </tr>
                    ) : (
                      pagedPartyRows.map((r) => {
                        const gstChips = parseEntityChips(
                          r.gstEligibleText,
                          r.gstNotEligibleText,
                          r.gstReviewText
                        );
                        const panChips = parseEntityChips(
                          r.panEligibleText,
                          r.panNotEligibleText,
                          r.panReviewText
                        );

                        const openCertModal = (row, level) => {
                          const targetKey = row.validGstin || row.validPan || row.clientGstin;
                          const matched = (activeRun?.registrationDetails || []).filter(
                            (reg) =>
                              reg.checkLevel === level &&
                              reg.transactionType === row.transactionType &&
                              (reg.gstinChecked === targetKey ||
                                (level === 'PAN Level' &&
                                  row.validPan &&
                                  String(reg.regGstin || '').includes(row.validPan)))
                          );
                          setCertModalData({ row, level, certs: matched });
                        };

                        const renderCheckSummary = (overallResult, chips, row, level) => {
                          const label = formatStatusLabel(overallResult);
                          const totalCerts = chips.reduce((s, c) => s + c.count, 0);
                          const isRegistered = chips.length > 0 || (
                            overallResult !== 'Not Registered' &&
                            overallResult !== 'Not Registered – Expected Source' &&
                            overallResult !== 'Not Applicable – Foreign Party' &&
                            overallResult !== 'Insufficient Data'
                          );
                          return (
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {isRegistered && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-50 text-sky-700 border border-sky-200">
                                    Registered
                                  </span>
                                )}
                                <span
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${getResultBadgeClass(
                                    overallResult
                                  )}`}
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full ${
                                      label === 'Eligible'
                                        ? 'bg-emerald-600'
                                        : label === 'Non-Eligible'
                                        ? 'bg-rose-600'
                                        : 'bg-slate-400'
                                    }`}
                                  />
                                  {label}
                                </span>
                              </div>
                              {chips.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => openCertModal(row, level)}
                                  className="text-left text-[11px] text-slate-600 hover:text-indigo-700 leading-snug group cursor-pointer"
                                  title="Click to view Registration No., Company Name & Check Basis"
                                >
                                  <span className="font-medium text-slate-800 group-hover:text-indigo-700 group-hover:underline">
                                    {chips.map((c) => c.shortType).join(', ')}
                                  </span>
                                  {totalCerts > 0 && (
                                    <span className="text-indigo-600 font-semibold group-hover:underline">
                                      {' · '}
                                      {totalCerts} {totalCerts === 1 ? 'Registration' : 'Registrations'} →
                                    </span>
                                  )}
                                </button>
                              )}
                            </div>
                          );
                        };

                        return (
                          <tr key={r.id} className="hover:bg-slate-50/70 transition-colors align-middle">
                            <td className="px-4 py-3.5 text-slate-400 font-medium">{r.srNo}</td>

                            {/* Company */}
                            <td className="px-4 py-3.5 break-words">
                              <div className="font-semibold text-slate-900 text-[13px] flex flex-wrap items-center gap-1.5">
                                <span>{r.clientPartyName}</span>
                                {r.occurrences > 1 && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-medium">
                                    {r.occurrences} rows
                                  </span>
                                )}
                              </div>
                              {r.gstLegalName && r.gstLegalName !== '–' && r.gstLegalName !== r.clientPartyName && (
                                <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                                  {r.gstLegalName}
                                </div>
                              )}
                              {(r.flags || []).length > 0 && (
                                <div className="flex flex-wrap gap-1 mt-1">
                                  {r.flags.map((f) => (
                                    <span key={f} className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-semibold">
                                      {f}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </td>

                            {/* GSTIN & State */}
                            <td className="px-4 py-3.5 break-words">
                              <div className="font-mono font-medium text-slate-800 text-[12px]">{r.clientGstin}</div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {r.gstState !== '–' ? r.gstState : r.clientState}
                                {r.clientPan && r.clientPan !== '–' ? ` · ${r.clientPan}` : ''}
                              </div>
                            </td>

                            {/* As per GST */}
                            {showGstCol && (
                              <td className="px-4 py-3.5 break-words">
                                {renderCheckSummary(r.gstOverallResult, gstChips, r, 'GST Level')}
                              </td>
                            )}

                            {/* As per PAN */}
                            {showPanCol && (
                              <td className="px-4 py-3.5 break-words">
                                {renderCheckSummary(r.panOverallResult, panChips, r, 'PAN Level')}
                              </td>
                            )}

                            {/* Action */}
                            <td className="px-4 py-3.5 text-right">
                              <div className="inline-flex items-center justify-end gap-1">
                                <button
                                  onClick={() =>
                                    handleMarkConfirmation({
                                      rowIds: [r.id],
                                      confirmed: !r.clientConfirmed,
                                    })
                                  }
                                  className={`p-1.5 rounded-lg transition ${
                                    r.clientConfirmed
                                      ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                      : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
                                  }`}
                                  title={r.clientConfirmed ? 'Confirmed — click to undo' : 'Mark Confirmed'}
                                >
                                  <CheckCircle2 className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={() => {
                                    setDetailRow(r);
                                    setRemarkDraft(r.remarks || '');
                                  }}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 hover:bg-slate-100 transition"
                                  title="View Full Details & Remarks"
                                >
                                  <Eye className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                </tbody>
              </table>
            </div>
            </div>
          </div>

          {/* Pagination Footer */}
            {activeListTotal > 0 && (
              <div className="px-4 py-3 border-t border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3 text-xs">
                <span className="text-slate-600">
                  Showing{' '}
                  <strong>
                    {((safePage - 1) * PAGE_SIZE + 1).toLocaleString('en-IN')}–
                    {Math.min(safePage * PAGE_SIZE, activeListTotal).toLocaleString('en-IN')}
                  </strong>{' '}
                  of <strong>{activeListTotal.toLocaleString('en-IN')}</strong> rows
                </span>
                <div className="flex items-center gap-2">
                  <button
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 font-semibold"
                  >
                    Previous
                  </button>
                  <span className="font-semibold text-slate-700">
                    Page {safePage} / {totalPages}
                  </span>
                  <button
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="px-3 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 font-semibold"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
      )}

      {/* Column Mapping Modal */}
      {mappingSheet && (
        <ColumnMappingModal
          sheet={mappingSheet}
          initialMapping={mappingSheet.mapping}
          onSheetUpdated={(reparsed) => {
            setUploadedSheets((prev) =>
              prev.map((s) =>
                s.id === reparsed.id
                  ? { ...s, ...reparsed, mapping: reparsed.autoMapping }
                  : s
              )
            );
          }}
          onConfirm={(m) => handleConfirmMapping(mappingSheet.id, m)}
          onClose={() => setMappingSheetId(null)}
        />
      )}

      {/* Email Draft Modal (Section 6.11) */}
      {showEmailModal && activeRun && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-3xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Mail className="w-4 h-4 text-indigo-600" />
                  Client Confirmation Email Draft
                </h3>
                <p className="text-xs text-slate-500">
                  Download the Excel report, attach it to your email, and copy the subject &amp; body below.
                </p>
              </div>
              <button onClick={() => setShowEmailModal(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-bold text-slate-700">Subject Line</label>
                  <button
                    onClick={() => copyText(emailDraft.subject, 'subject')}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-semibold"
                  >
                    {copiedSubject ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedSubject ? 'Copied!' : 'Copy Subject'}
                  </button>
                </div>
                <input
                  readOnly
                  value={emailDraft.subject}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-medium text-slate-800"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-bold text-slate-700">Email Body</label>
                  <button
                    onClick={() => copyText(emailDraft.body, 'body')}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-semibold"
                  >
                    {copiedBody ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedBody ? 'Copied!' : 'Copy Body'}
                  </button>
                </div>
                <textarea
                  readOnly
                  rows={16}
                  value={emailDraft.body}
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-sans text-xs text-slate-800 leading-relaxed"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 flex flex-wrap justify-end gap-2">
              <button
                onClick={handleDownloadConfirmation}
                className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                <Download className="w-3.5 h-3.5" />
                Download Confirmation Sheet
              </button>
              <button
                onClick={handleDownloadOriginal}
                className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-slate-900 hover:bg-slate-800 text-white"
              >
                <Download className="w-3.5 h-3.5" />
                Download Full Excel
              </button>
              <button
                onClick={() => setShowEmailModal(false)}
                className="px-4 py-2 text-xs font-semibold rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Certificate Numbers & Check Basis Modal (on clicking Certificates link) */}
      {certModalData && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full p-5 space-y-4 max-h-[85vh] flex flex-col text-xs">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-bold text-slate-900">{certModalData.row.clientPartyName}</h3>
                  <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-semibold">
                    {certModalData.level}
                  </span>
                </div>
                {certModalData.row.gstLegalName &&
                  certModalData.row.gstLegalName !== '–' &&
                  certModalData.row.gstLegalName !== certModalData.row.clientPartyName && (
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      CPCB / GST Name: <strong className="text-slate-700">{certModalData.row.gstLegalName}</strong>
                    </div>
                  )}
              </div>
              <button
                onClick={() => setCertModalData(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Check Basis Banner (Jiske base par check laga hai) */}
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Check Basis (Jiske base par check laga hai)
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-700">
                <span>
                  <strong>Checked On:</strong>{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    {certModalData.level === 'PAN Level'
                      ? `PAN ${certModalData.row.validPan || certModalData.row.clientPan}`
                      : `GSTIN ${certModalData.row.validGstin || certModalData.row.clientGstin}`}
                  </span>
                </span>
                <span>
                  <strong>Client Rule:</strong> {(entity.registrationTypes || []).join(', ')} ×{' '}
                  {certModalData.row.transactionType}
                </span>
              </div>
            </div>

            {/* Matched Registrations List */}
            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {certModalData.certs.length === 0 ? (
                <div className="p-6 text-center text-slate-400 bg-slate-50 rounded-xl">
                  No individual registration records found.
                </div>
              ) : (
                certModalData.certs.map((c, idx) => (
                  <div
                    key={idx}
                    className="p-3.5 rounded-xl border border-slate-200 bg-white hover:border-slate-300 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-semibold text-slate-400">#{idx + 1}</span>
                        <span className="font-mono font-bold text-slate-900 text-xs bg-slate-100 px-2 py-0.5 rounded-md">
                          Reg No: {c.regNumber || '–'}
                        </span>
                        {c.regNumber && c.regNumber !== '–' && (
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(c.regNumber);
                              showMsg(`Copied Reg No: ${c.regNumber}`, 'success');
                            }}
                            className="p-1 rounded text-slate-400 hover:text-indigo-700 hover:bg-indigo-50"
                            title="Copy Registration Number"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                            c.regStatus === 'Inactive / Possibly Revoked'
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          }`}
                        >
                          {c.regStatus || 'Active'}
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${getResultBadgeClass(
                            c.eprResult
                          )}`}
                        >
                          {formatStatusLabel(c.eprResult)}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-slate-600 pt-1 border-t border-slate-100">
                      <div>
                        <span className="text-slate-400">Registered Company:</span>{' '}
                        <strong className="text-slate-800">
                          {c.regLegalName && c.regLegalName !== '–'
                            ? c.regLegalName
                            : certModalData.row.gstLegalName !== '–'
                            ? certModalData.row.gstLegalName
                            : c.partyName}
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-400">Entity Type:</span>{' '}
                        <strong className="text-slate-800">{c.regType}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400">Registered GSTIN:</span>{' '}
                        <span className="font-mono font-semibold text-slate-800">{c.regGstin}</span>
                        {certModalData.level === 'PAN Level' &&
                          certModalData.row.validGstin &&
                          c.regGstin !== certModalData.row.validGstin && (
                            <span className="ml-1.5 px-1.5 py-0.2 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                              Other GSTIN of same PAN
                            </span>
                          )}
                      </div>
                      <div>
                        <span className="text-slate-400">State:</span>{' '}
                        <strong className="text-slate-700">{c.state}</strong>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="pt-2 border-t border-slate-100 flex justify-end">
              <button
                onClick={() => setCertModalData(null)}
                className="px-4 py-1.5 rounded-xl bg-slate-900 text-white font-semibold text-xs hover:bg-slate-800"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Row Detail & Remark Modal */}
      {detailRow && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto text-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">{detailRow.clientPartyName}</h3>
                <p className="text-slate-500 font-mono">
                  GSTIN: {detailRow.clientGstin} · PAN: {detailRow.clientPan} · {detailRow.transactionType}
                </p>
              </div>
              <button onClick={() => setDetailRow(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-bold text-slate-700">As per Client File</div>
                <div><strong>Party Name:</strong> {detailRow.clientPartyName}</div>
                <div><strong>State:</strong> {detailRow.clientState}</div>
                <div><strong>Contact:</strong> {detailRow.clientContact} · <strong>Email:</strong> {detailRow.clientEmail}</div>
                <div><strong>Occurrences in Sheet:</strong> {detailRow.occurrences || 1} row(s)</div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-bold text-slate-700">As per GST Portal / Base Excel</div>
                <div><strong>Legal Name:</strong> {detailRow.gstLegalName}</div>
                <div><strong>GST Status:</strong> {detailRow.gstStatus} · <strong>State:</strong> {detailRow.gstState}</div>
                <div><strong>Address:</strong> {detailRow.gstAddress}</div>
                <div><strong>Contact:</strong> {detailRow.gstContact} · <strong>Email:</strong> {detailRow.gstEmail}</div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-bold text-slate-700">GST-Level Result</div>
                <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold border ${getResultBadgeClass(detailRow.gstOverallResult)}`}>
                  {detailRow.gstOverallResult}
                </span>
                <div className="pt-1 whitespace-pre-line text-slate-600">
                  Eligible: {detailRow.gstEligibleText}{'\n'}Not Eligible: {detailRow.gstNotEligibleText}{'\n'}Review: {detailRow.gstReviewText}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-bold text-slate-700">PAN-Level Result</div>
                <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold border ${getResultBadgeClass(detailRow.panOverallResult)}`}>
                  {detailRow.panOverallResult}
                </span>
                <div className="pt-1 whitespace-pre-line text-slate-600">
                  Eligible: {detailRow.panEligibleText}{'\n'}Not Eligible: {detailRow.panNotEligibleText}{'\n'}Review: {detailRow.panReviewText}
                </div>
              </div>
            </div>

            <div className="space-y-1">
              <label className="font-bold text-slate-700">Ops Remarks</label>
              <textarea
                rows={2}
                value={remarkDraft}
                onChange={(e) => setRemarkDraft(e.target.value)}
                placeholder="Add follow-up remarks or client feedback..."
                className="w-full px-3 py-2 border border-slate-300 rounded-xl"
              />
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleForceRefreshRow(detailRow.id)}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 font-semibold"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  Force Refresh
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setDetailRow(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 font-semibold"
                >
                  Close
                </button>
                <button
                  onClick={async () => {
                    await handleMarkConfirmation({
                      rowIds: [detailRow.id],
                      confirmed: detailRow.clientConfirmed,
                      remarks: remarkDraft,
                    });
                    setDetailRow(null);
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                >
                  Save Remark
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
