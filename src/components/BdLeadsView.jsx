import React, { useState, useEffect, useMemo } from 'react';
import {
  Briefcase,
  Search,
  Download,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { formatDateOnly, getResultBadgeClass } from './helpers';

export default function BdLeadsView({ flags }) {
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [leadTypeFilter, setLeadTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [stateFilter, setStateFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [msg, setMsg] = useState(null);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 100;

  const loadLeads = async () => {
    setLoading(true);
    try {
      const data = await window.utilityApi.listBdLeads();
      setLeads(data || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLeads();
  }, []);

  const states = useMemo(() => {
    const s = new Set();
    leads.forEach((l) => {
      if (l.state && l.state !== '–') s.add(l.state);
    });
    return Array.from(s).sort();
  }, [leads]);

  const filtered = useMemo(() => {
    return leads.filter((l) => {
      if (leadTypeFilter !== 'all' && l.leadType !== leadTypeFilter) return false;
      if (statusFilter !== 'all' && l.status !== statusFilter) return false;
      if (stateFilter !== 'all' && l.state !== stateFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          (l.partyName || '').toLowerCase().includes(q) ||
          (l.gstin || '').toLowerCase().includes(q) ||
          (l.pan || '').toLowerCase().includes(q) ||
          (l.currentRegistrations || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [leads, leadTypeFilter, statusFilter, stateFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedLeads = useMemo(
    () => filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filtered, safePage]
  );

  const handleStatusChange = async (leadKey, nextStatus) => {
    await window.utilityApi.updateBdLeadStatus(leadKey, nextStatus);
    await loadLeads();
  };

  const handleExport = async (onlyNew) => {
    const res = await window.utilityApi.exportBdExcel({ onlyNew, markAsShared: true });
    if (res?.success) {
      setMsg({ type: 'success', text: `Exported ${res.count} BD leads to Excel.` });
      await loadLeads();
    } else if (res?.error) {
      setMsg({ type: 'error', text: res.error });
    }
    setTimeout(() => setMsg(null), 4000);
  };

  const newCount = leads.filter((l) => l.status === 'New').length;
  const sharedCount = leads.filter((l) => l.status === 'Shared with BD / Pushed to CRM').length;
  const closedCount = leads.filter((l) => l.status === 'Closed').length;

  return (
    <div className="max-w-[1500px] mx-auto space-y-5">
      {msg && (
        <div
          className={`p-3 rounded-xl text-xs font-semibold flex items-center gap-2 border ${
            msg.type === 'error'
              ? 'bg-rose-50 text-rose-700 border-rose-200'
              : 'bg-emerald-50 text-emerald-800 border-emerald-200'
          }`}
        >
          {msg.type === 'error' ? <AlertCircle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
          {msg.text}
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Briefcase className="w-5 h-5 text-indigo-600" />
            BD Leads (Deduplicated by GSTIN & PAN)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Parties marked <strong>Not Registered</strong> or <strong>EPR Not Eligible</strong> (excluding Expected Source, Foreign, Insufficient Data). Repeat appearances increment dataset count instead of creating duplicates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={loadLeads}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            onClick={() => handleExport(true)}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm"
          >
            <Download className="w-3.5 h-3.5" />
            Export New Leads ({newCount})
          </button>
          <button
            onClick={() => handleExport(false)}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-slate-900 hover:bg-slate-800 text-white"
          >
            <Download className="w-3.5 h-3.5" />
            Export All Open
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Total Unique Leads</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{leads.length}</div>
        </div>
        <div className="bg-indigo-50/70 rounded-2xl border border-indigo-200 p-4 shadow-sm">
          <div className="text-[11px] font-semibold text-indigo-700 uppercase">New (Unshared)</div>
          <div className="text-2xl font-bold text-indigo-900 mt-1">{newCount}</div>
        </div>
        <div className="bg-amber-50/70 rounded-2xl border border-amber-200 p-4 shadow-sm">
          <div className="text-[11px] font-semibold text-amber-700 uppercase">Shared / Pushed</div>
          <div className="text-2xl font-bold text-amber-900 mt-1">{sharedCount}</div>
        </div>
        <div className="bg-emerald-50/70 rounded-2xl border border-emerald-200 p-4 shadow-sm">
          <div className="text-[11px] font-semibold text-emerald-700 uppercase">Auto-Closed (Registered)</div>
          <div className="text-2xl font-bold text-emerald-900 mt-1">{closedCount}</div>
        </div>
      </div>

      {/* Filters & Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex flex-wrap items-center gap-3 text-xs">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search party, GSTIN, PAN..."
              className="pl-8 pr-3 py-1.5 border border-slate-200 rounded-lg bg-slate-50 w-56"
            />
          </div>

          <select
            value={leadTypeFilter}
            onChange={(e) => setLeadTypeFilter(e.target.value)}
            className="border border-slate-200 rounded-lg px-2.5 py-1.5 bg-slate-50"
          >
            <option value="all">All Lead Types</option>
            <option value="Not Registered">Not Registered</option>
            <option value="Registered – EPR Not Eligible">Registered – EPR Not Eligible</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="border border-slate-200 rounded-lg px-2.5 py-1.5 bg-slate-50"
          >
            <option value="all">All Statuses</option>
            <option value="New">New</option>
            <option value="Shared with BD / Pushed to CRM">Shared with BD / Pushed to CRM</option>
            <option value="Closed">Closed</option>
          </select>

          <select
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            className="border border-slate-200 rounded-lg px-2.5 py-1.5 bg-slate-50"
          >
            <option value="all">All States</option>
            {states.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div className="overflow-x-auto max-h-[520px]">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 text-slate-700 font-semibold">
              <tr>
                <th className="px-3 py-2.5">Lead Type</th>
                <th className="px-3 py-2.5">Party Name (GST Portal / File)</th>
                <th className="px-3 py-2.5">GSTIN / PAN</th>
                <th className="px-3 py-2.5">State</th>
                <th className="px-3 py-2.5">Contact & Email (GST Portal)</th>
                <th className="px-3 py-2.5">Contact & Email (Client File)</th>
                <th className="px-3 py-2.5">Current Reg. Type(s)</th>
                <th className="px-3 py-2.5">Role Seen in Client Data</th>
                <th className="px-3 py-2.5 text-center">Datasets Seen</th>
                <th className="px-3 py-2.5">PAN Result</th>
                <th className="px-3 py-2.5">Last Verified</th>
                <th className="px-3 py-2.5">Lead Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={12} className="p-8 text-center text-slate-400">
                    No BD leads match the current filters.
                  </td>
                </tr>
              ) : (
                pagedLeads.map((l) => (
                  <tr key={l.key} className="hover:bg-slate-50 align-top">
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                          l.leadType === 'Not Registered'
                            ? 'bg-red-50 text-red-700 border-red-200'
                            : 'bg-rose-100 text-rose-800 border-rose-200'
                        }`}
                      >
                        {l.leadType}
                      </span>
                    </td>
                    <td className="px-3 py-2 font-semibold text-slate-900">{l.partyName}</td>
                    <td className="px-3 py-2 font-mono text-slate-700">
                      <div>{l.gstin || '–'}</div>
                      <div className="text-[11px] text-slate-400">{l.pan || '–'}</div>
                    </td>
                    <td className="px-3 py-2">{l.state}</td>
                    <td className="px-3 py-2 text-slate-600">
                      <div>{l.gstContact}</div>
                      <div className="text-[11px] text-slate-400">{l.gstEmail}</div>
                    </td>
                    <td className="px-3 py-2 text-slate-600">
                      <div>{l.clientContact}</div>
                      <div className="text-[11px] text-slate-400">{l.clientEmail}</div>
                    </td>
                    <td className="px-3 py-2 whitespace-pre-line">{l.currentRegistrations}</td>
                    <td className="px-3 py-2 max-w-[200px] text-slate-600">{l.roleSeenInClientData}</td>
                    <td className="px-3 py-2 text-center">
                      <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 font-bold">
                        {l.seenDatasetCount || 1}
                      </span>
                      {flags?.showClientNamesInBdView && Array.isArray(l.seenClients) && (
                        <div className="text-[10px] text-slate-400 mt-1 text-left">
                          {l.seenClients.map((c) => c.internalRefNo).join(', ')}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${getResultBadgeClass(l.panOverallResult)}`}>
                        {l.panOverallResult}
                      </span>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">{formatDateOnly(l.lastVerifiedAt)}</td>
                    <td className="px-3 py-2">
                      <select
                        value={l.status}
                        onChange={(e) => handleStatusChange(l.key, e.target.value)}
                        className="border border-slate-200 rounded-lg px-2 py-1 text-[11px] bg-white font-semibold"
                      >
                        <option value="New">New</option>
                        <option value="Shared with BD / Pushed to CRM">Shared / Pushed</option>
                        <option value="Closed">Closed</option>
                      </select>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {filtered.length > 0 && (
          <div className="px-4 py-3 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between text-xs">
            <span className="text-slate-600">
              Showing <strong>{((safePage - 1) * PAGE_SIZE + 1).toLocaleString('en-IN')}–{Math.min(safePage * PAGE_SIZE, filtered.length).toLocaleString('en-IN')}</strong> of <strong>{filtered.length.toLocaleString('en-IN')}</strong> leads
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
  );
}
