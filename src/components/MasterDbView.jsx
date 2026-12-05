import React, { useState, useEffect, useRef } from 'react';
import {
  Database,
  FileSpreadsheet,
  Search,
  Upload,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { formatDateTime, formatDateOnly } from './helpers';

export default function MasterDbView({ baseMeta, currentUser, onBaseUpdated }) {
  const [subTab, setSubTab] = useState('base'); // 'base' | 'checked'
  const [query, setQuery] = useState('');
  const [baseRows, setBaseRows] = useState([]);
  const [checkedData, setCheckedData] = useState({ total: 0, items: [] });
  const [importing, setImporting] = useState(false);
  const [statusMsg, setStatusMsg] = useState(null);
  const baseFileInputRef = useRef(null);

  const loadData = async () => {
    if (subTab === 'base') {
      const rows = await window.utilityApi.searchBase(query, 100);
      setBaseRows(rows || []);
    } else {
      const res = await window.utilityApi.getCheckedParties(query, 100);
      setCheckedData(res || { total: 0, items: [] });
    }
  };

  useEffect(() => {
    loadData();
  }, [subTab, query]);

  const runImportWithPayload = async (filePayload = null) => {
    setImporting(true);
    setStatusMsg(null);
    try {
      const res = await window.utilityApi.importBaseExcel(filePayload);
      if (res?.success) {
        onBaseUpdated(res.meta);
        const diff = res.meta?.lastImportDiff;
        setStatusMsg({
          type: 'success',
          text: `Imported ${res.meta.totalRows.toLocaleString('en-IN')} rows (${res.meta.uniqueGstins.toLocaleString('en-IN')} unique GSTINs). ${
            diff ? `New: ${diff.newlyAddedCount}, Marked Inactive/Revoked: ${diff.revokedCount}` : ''
          }`,
        });
        await loadData();
      }
    } catch (err) {
      setStatusMsg({ type: 'error', text: err.message });
    } finally {
      setImporting(false);
    }
  };

  const handleImportBase = async () => {
    if (window.utilityApi?.isWebMode) {
      baseFileInputRef.current?.click();
      return;
    }
    await runImportWithPayload(null);
  };

  const handleBaseFilePicked = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const base64Data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (ev) => resolve(String(ev.target.result).split(',')[1]);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    await runImportWithPayload({ fileName: file.name, base64Data });
  };

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      {statusMsg && (
        <div
          className={`p-3 rounded-xl text-xs font-semibold flex items-center gap-2 border ${
            statusMsg.type === 'error'
              ? 'bg-rose-50 text-rose-700 border-rose-200'
              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
          }`}
        >
          {statusMsg.type === 'error' ? <AlertCircle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
          {statusMsg.text}
        </div>
      )}

      {/* Base Excel Summary Banner */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Database className="w-5 h-5 text-emerald-600" />
              CPCB Excel Master Base & Verified Party Database
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Source Excel: <code className="font-mono text-slate-700">{baseMeta?.sourceFile || 'CPCB_Master_Base.xlsx'}</code> · Last loaded:{' '}
              {formatDateTime(baseMeta?.importedAt)}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={baseFileInputRef}
              type="file"
              accept=".xlsx,.xls,.xlsm,.csv"
              onChange={handleBaseFilePicked}
              className="hidden"
            />
            <button
              onClick={handleImportBase}
              disabled={importing}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              {importing ? 'Importing Excel...' : 'Import Updated Base Excel'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-slate-500 font-medium">Base Excel Rows</div>
            <div className="text-xl font-bold text-slate-900 mt-0.5">
              {Number(baseMeta?.totalRows || 0).toLocaleString('en-IN')}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
            <div className="text-emerald-700 font-medium">Unique GSTINs</div>
            <div className="text-xl font-bold text-emerald-900 mt-0.5">
              {Number(baseMeta?.uniqueGstins || 0).toLocaleString('en-IN')}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-200">
            <div className="text-indigo-700 font-medium">Multi-Registration GSTINs</div>
            <div className="text-xl font-bold text-indigo-900 mt-0.5">
              {Number(baseMeta?.multiRegGstins || 0).toLocaleString('en-IN')}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200">
            <div className="text-amber-800 font-medium">Checked Party Master DB</div>
            <div className="text-xl font-bold text-amber-900 mt-0.5">
              {Number(checkedData.total || 0).toLocaleString('en-IN')}
            </div>
          </div>
        </div>

        {baseMeta?.typeCounts && (
          <div className="flex flex-wrap gap-2 text-[11px]">
            {Object.entries(baseMeta.typeCounts).map(([type, count]) => (
              <span key={type} className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 font-semibold">
                {type}: {Number(count).toLocaleString('en-IN')}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Browser */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex p-1 bg-slate-100 rounded-xl border border-slate-200 gap-1">
            <button
              onClick={() => setSubTab('base')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 ${
                subTab === 'base' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
              CPCB Base Excel Records
            </button>
            <button
              onClick={() => setSubTab('checked')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 ${
                subTab === 'checked' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              <Database className="w-3.5 h-3.5 text-indigo-600" />
              Verified Party Master ({checkedData.total})
            </button>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by GSTIN, PAN, Name, Reg No..."
              className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-xl bg-slate-50 w-72 focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        <div className="overflow-x-auto max-h-[480px]">
          {subTab === 'base' ? (
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 text-slate-700 font-semibold">
                <tr>
                  <th className="px-3 py-2.5">Legal / Entity Name</th>
                  <th className="px-3 py-2.5">GSTIN</th>
                  <th className="px-3 py-2.5">PAN</th>
                  <th className="px-3 py-2.5">Registration Type</th>
                  <th className="px-3 py-2.5">Registration No.</th>
                  <th className="px-3 py-2.5">State</th>
                  <th className="px-3 py-2.5">Mobile</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {baseRows.map((r, i) => (
                  <tr key={i} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-medium text-slate-900">{r.legalName}</td>
                    <td className="px-3 py-2 font-mono">{r.gstin || '–'}</td>
                    <td className="px-3 py-2 font-mono text-slate-500">{r.pan || '–'}</td>
                    <td className="px-3 py-2">
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-semibold">
                        {r.regType}
                      </span>
                    </td>
                    <td className="px-3 py-2 font-mono">{r.regNumber || '–'}</td>
                    <td className="px-3 py-2">{r.state || '–'}</td>
                    <td className="px-3 py-2 font-mono">{r.mobile || '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 text-slate-700 font-semibold">
                <tr>
                  <th className="px-3 py-2.5">GSTIN / PAN</th>
                  <th className="px-3 py-2.5">GST Portal Name</th>
                  <th className="px-3 py-2.5">Client File Name</th>
                  <th className="px-3 py-2.5">Registrations (incl. Revoked)</th>
                  <th className="px-3 py-2.5">Last Verified</th>
                  <th className="px-3 py-2.5">Client Confirmed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {checkedData.items.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-400">
                      No checked parties stored yet. Run a check inside any Client Entity.
                    </td>
                  </tr>
                ) : (
                  checkedData.items.map((p) => (
                    <tr key={p.key} className="hover:bg-slate-50 align-top">
                      <td className="px-3 py-2 font-mono">
                        <div className="font-semibold text-slate-900">{p.gstin || '–'}</div>
                        <div className="text-[11px] text-slate-400">{p.pan || '–'}</div>
                      </td>
                      <td className="px-3 py-2">{p.gstDetails?.legalName || '–'}</td>
                      <td className="px-3 py-2">{p.clientContactLatest?.partyName || '–'}</td>
                      <td className="px-3 py-2">
                        {(p.registrations || []).length === 0 ? (
                          <span className="text-slate-400">None</span>
                        ) : (
                          <div className="space-y-1">
                            {p.registrations.map((reg, idx) => (
                              <div key={idx} className="text-[11px]">
                                <span className="font-semibold">{reg.regType}</span> ({reg.regNumber}) —{' '}
                                <span className={reg.status === 'Active' ? 'text-emerald-700' : 'text-rose-700 font-semibold'}>
                                  {reg.status}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">{formatDateOnly(p.lastVerifiedAt)}</td>
                      <td className="px-3 py-2">{p.clientConfirmed ? 'Confirmed' : 'Pending'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
