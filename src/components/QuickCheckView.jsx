import React, { useState, useEffect, useMemo } from 'react';
import {
  Zap,
  Upload,
  Columns,
  Play,
  Download,
  Search,
  AlertCircle,
  CheckCircle2,
  X,
} from 'lucide-react';
import ColumnMappingModal from './ColumnMappingModal';

export default function QuickCheckView() {
  const [uploadedSheets, setUploadedSheets] = useState([]);
  const [uploadErrors, setUploadErrors] = useState([]);
  const [isDragging, setIsDragging] = useState(false);
  const [mappingSheetId, setMappingSheetId] = useState(null);

  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);

  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'Registered' | 'Unregistered' | 'Unregistered (Registered on PAN)' | 'Insufficient Data'
  const [searchText, setSearchText] = useState('');
  const [page, setPage] = useState(1);
  const [toast, setToast] = useState(null);
  const PAGE_SIZE = 100;

  useEffect(() => {
    const unsub = window.utilityApi.onCheckProgress((p) => setProgress(p));
    return () => unsub();
  }, []);

  const showMsg = (text, type = 'info') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 4000);
  };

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
      setUploadedSheets((prev) => [
        ...prev,
        ...res.sheets.map((s) => ({ ...s, selected: true, mapping: s.autoMapping })),
      ]);
      setResult(null);
    }
  };

  const handleRunQuickCheck = async () => {
    const selected = uploadedSheets.filter((s) => s.selected);
    if (selected.length === 0) {
      showMsg('Please select at least one sheet.', 'error');
      return;
    }
    setRunning(true);
    setProgress({ status: 'Starting Quick Check...', percent: 5 });
    try {
      const res = await window.utilityApi.runQuickCheck({
        sheets: selected.map((s) => ({
          fileName: s.fileName,
          sheetName: s.sheetName,
          headers: s.headers,
          mapping: s.mapping,
          rows: s.rows,
        })),
      });
      setResult(res);
      setActiveSheetIdx(0);
      setStatusFilter('all');
      setPage(1);
      showMsg(`Checked ${res.summary?.totalRows || 0} entries.`, 'success');
    } catch (e) {
      showMsg(e.message, 'error');
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };

  const handleExportExcel = async () => {
    if (!result?.sheetsWithResults?.length) return;
    const res = await window.utilityApi.exportQuickCheckExcel(result.sheetsWithResults);
    if (res?.success) showMsg('Excel saved in original row order!', 'success');
    else if (res?.error) showMsg(res.error, 'error');
  };

  const activeSheetResult = result?.sheetsWithResults?.[activeSheetIdx] || null;

  const filteredRows = useMemo(() => {
    const rows = activeSheetResult?.rows || [];
    return rows.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (searchText.trim()) {
        const q = searchText.toLowerCase();
        return (
          (r.partyName || '').toLowerCase().includes(q) ||
          (r.legalName || '').toLowerCase().includes(q) ||
          (r.gstin || '').toLowerCase().includes(q) ||
          (r.pan || '').toLowerCase().includes(q) ||
          (r.regTypes || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [activeSheetResult, statusFilter, searchText]);

  useEffect(() => {
    setPage(1);
  }, [activeSheetIdx, statusFilter, searchText]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedRows = filteredRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const mappingSheet = uploadedSheets.find((s) => s.id === mappingSheetId) || null;

  return (
    <div className="max-w-7xl mx-auto space-y-3">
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

      {/* Header */}
      <div className="bg-white rounded-xl border border-slate-200 px-4 py-3 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Zap className="w-4 h-4 text-emerald-600" />
            Quick Excel Check (No Client Setup Needed)
          </h2>
          <p className="text-xs text-slate-500">
            Upload any Excel/CSV directly — checks all entries against the 63,708-row Base Excel &amp; GSTZen API, and exports one Excel with all rows in original order.
          </p>
        </div>

        {result && (
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                setResult(null);
                setUploadedSheets([]);
              }}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
            >
              Check New File
            </button>
            <button
              onClick={handleExportExcel}
              className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 hover:bg-slate-800 text-white"
            >
              <Download className="w-3.5 h-3.5" />
              Download All Entries Excel (Original Order)
            </button>
          </div>
        )}
      </div>

      {/* Upload Box (shown when no result yet) */}
      {!result && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={() => setIsDragging(false)}
            className={`border-2 border-dashed rounded-2xl p-6 text-center transition relative cursor-pointer ${
              isDragging
                ? 'border-emerald-500 bg-emerald-50/60'
                : 'border-slate-300 hover:border-emerald-500 bg-slate-50/50 hover:bg-emerald-50/20'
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
            <Upload className="w-8 h-8 text-emerald-600 mx-auto mb-2" />
            <div className="text-xs font-bold text-slate-800">
              Click or drag &amp; drop any Excel / CSV file here
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              Every row stays in its original order (Registered &amp; Unregistered together in one download)
            </div>
          </div>

          {uploadErrors.length > 0 && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs space-y-1">
              {uploadErrors.map((err, i) => (
                <div key={i} className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{err}</span>
                </div>
              ))}
            </div>
          )}

          {uploadedSheets.length > 0 && (
            <div className="space-y-2.5">
              {uploadedSheets.map((s) => (
                <div
                  key={s.id}
                  className="p-3 rounded-xl border border-emerald-300 bg-emerald-50/30 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={s.selected}
                      onChange={() =>
                        setUploadedSheets((prev) =>
                          prev.map((x) => (x.id === s.id ? { ...x, selected: !x.selected } : x))
                        )
                      }
                      className="rounded text-emerald-600 w-4 h-4"
                    />
                    <div>
                      <div className="font-bold text-slate-900">
                        {s.fileName} → <span className="text-emerald-700">{s.sheetName}</span>{' '}
                        <span className="text-[11px] font-semibold text-slate-500">({s.rowCount} rows)</span>
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        Party: <strong>{s.mapping?.partyName || '–'}</strong> · GSTIN: <strong>{s.mapping?.gstin || '–'}</strong> · PAN: <strong>{s.mapping?.pan || '–'}</strong>
                      </div>
                    </div>
                  </label>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setMappingSheetId(s.id)}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 font-semibold"
                    >
                      <Columns className="w-3.5 h-3.5" />
                      Verify / Edit Columns
                    </button>
                    <button
                      onClick={() => setUploadedSheets((prev) => prev.filter((x) => x.id !== s.id))}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}

              {progress && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl space-y-1.5">
                  <div className="flex justify-between text-xs font-semibold text-emerald-900">
                    <span>{progress.status}</span>
                    <span>{progress.percent}%</span>
                  </div>
                  <div className="w-full bg-emerald-200 rounded-full h-2 overflow-hidden">
                    <div className="bg-emerald-600 h-2 transition-all" style={{ width: `${progress.percent}%` }} />
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  onClick={() => setUploadedSheets([])}
                  className="px-4 py-2 text-xs font-semibold rounded-xl border border-slate-200 text-slate-600"
                >
                  Clear
                </button>
                <button
                  disabled={running}
                  onClick={handleRunQuickCheck}
                  className="flex items-center gap-1.5 px-5 py-2 text-xs font-semibold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  {running ? 'Checking...' : 'Check All Entries'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Results View */}
      {result && (
        <div className="space-y-3">
          {/* Clickable Summary Pills */}
          <div className="bg-white rounded-xl border border-slate-200 px-3.5 py-2.5 shadow-sm flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { val: 'all', label: `All Entries: ${result.summary.totalRows}`, active: 'bg-slate-900 text-white border-slate-900', idle: 'bg-slate-50 text-slate-800 border-slate-200' },
                { val: 'Registered', label: `Registered: ${result.summary.registered}`, active: 'bg-emerald-600 text-white border-emerald-600', idle: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
                { val: 'Unregistered (Registered on PAN)', label: `PAN Registered: ${result.summary.panOnly}`, active: 'bg-amber-600 text-white border-amber-600', idle: 'bg-amber-50 text-amber-800 border-amber-200' },
                { val: 'Unregistered', label: `Unregistered: ${result.summary.unregistered}`, active: 'bg-rose-600 text-white border-rose-600', idle: 'bg-rose-50 text-rose-800 border-rose-200' },
                { val: 'Insufficient Data', label: `Insufficient Data: ${result.summary.insufficient}`, active: 'bg-slate-700 text-white border-slate-700', idle: 'bg-slate-100 text-slate-600 border-slate-200' },
              ].map((p) => (
                <button
                  key={p.val}
                  onClick={() => setStatusFilter(p.val)}
                  className={`px-2.5 py-1 rounded-lg border font-semibold transition ${
                    statusFilter === p.val ? p.active : p.idle
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              {result.sheetsWithResults.length > 1 && (
                <select
                  value={activeSheetIdx}
                  onChange={(e) => setActiveSheetIdx(Number(e.target.value))}
                  className="border border-slate-200 rounded-lg px-2 py-1 bg-slate-50 text-xs font-semibold"
                >
                  {result.sheetsWithResults.map((s, i) => (
                    <option key={i} value={i}>
                      {s.fileName} — {s.sheetName} ({s.rows.length})
                    </option>
                  ))}
                </select>
              )}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Search name, GSTIN, PAN..."
                  className="pl-8 pr-3 py-1 border border-slate-200 rounded-lg bg-slate-50 w-48 text-xs"
                />
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="overflow-y-auto max-h-[calc(100vh-280px)]">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 text-slate-700 font-semibold">
                  <tr>
                    <th className="px-3 py-2 w-12">#</th>
                    <th className="px-3 py-2">Party Name (File &amp; Base/GST)</th>
                    <th className="px-3 py-2">GSTIN / PAN</th>
                    <th className="px-3 py-2">CPCB Status / GST Check</th>
                    <th className="px-3 py-2">CPCB Entity Type &amp; Reg. No.</th>
                    <th className="px-3 py-2">PAN Check (Entity Type)</th>
                    <th className="px-3 py-2">GST Status (GSTZen)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedRows.map((r, i) => (
                    <tr key={i} className="hover:bg-slate-50 align-top">
                      <td className="px-3 py-2 text-slate-400">{(safePage - 1) * PAGE_SIZE + i + 1}</td>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-slate-900">{r.partyName}</div>
                        {r.legalName && r.legalName !== '–' && r.legalName !== r.partyName && (
                          <div className="text-[11px] text-slate-500">Portal/Base: {r.legalName}</div>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono">
                        <div>{r.gstin}</div>
                        <div className="text-[10px] text-slate-400">{r.pan}</div>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap space-y-1">
                        <div>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                              r.status === 'Registered'
                                ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                                : r.status.includes('PAN')
                                ? 'bg-amber-100 text-amber-800 border-amber-200'
                                : 'bg-red-50 text-red-700 border-red-200'
                            }`}
                          >
                            {r.status}
                          </span>
                        </div>
                        {r.gstCheck && (
                          <div className="text-[10px] font-semibold text-slate-600">{r.gstCheck}</div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-medium text-slate-800">{r.regTypes}</div>
                        {r.regNumbers !== '–' && (
                          <div className="text-[10px] font-mono text-slate-500">{r.regNumbers}</div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-slate-600">{r.panStatus}</td>
                      <td className="px-3 py-2">{r.gstStatus}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {filteredRows.length > 0 && (
              <div className="px-4 py-2.5 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between text-xs">
                <span className="text-slate-600">
                  Showing <strong>{(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filteredRows.length)}</strong> of{' '}
                  <strong>{filteredRows.length}</strong> entries
                </span>
                <div className="flex items-center gap-2">
                  <button
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1 rounded-lg border border-slate-200 bg-white disabled:opacity-40 font-semibold"
                  >
                    Previous
                  </button>
                  <span className="font-semibold text-slate-700">Page {safePage} / {totalPages}</span>
                  <button
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="px-3 py-1 rounded-lg border border-slate-200 bg-white disabled:opacity-40 font-semibold"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {mappingSheet && (
        <ColumnMappingModal
          sheet={mappingSheet}
          initialMapping={mappingSheet.mapping}
          onSheetUpdated={(reparsed) => {
            setUploadedSheets((prev) =>
              prev.map((s) => (s.id === reparsed.id ? { ...s, ...reparsed, mapping: reparsed.autoMapping } : s))
            );
          }}
          onConfirm={(m) => {
            setUploadedSheets((prev) => prev.map((s) => (s.id === mappingSheet.id ? { ...s, mapping: m } : s)));
            setMappingSheetId(null);
          }}
          onClose={() => setMappingSheetId(null)}
        />
      )}
    </div>
  );
}
