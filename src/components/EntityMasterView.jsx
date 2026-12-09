import React, { useState, useMemo, useEffect } from 'react';
import {
  Building2,
  Plus,
  Search,
  ArrowRight,
  Edit3,
  FileCheck2,
  X,
  AlertCircle,
  LayoutList,
  LayoutGrid,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { formatDateTime } from './helpers';

export default function EntityMasterView({
  entities,
  registrationTypes,
  flags,
  onSelectEntity,
  onRefreshEntities,
}) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [fyFilter, setFyFilter] = useState('all');
  const [sortBy, setSortBy] = useState('recent');
  const [viewMode, setViewMode] = useState('table'); // 'table' | 'cards'
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const [showModal, setShowModal] = useState(false);
  const [editingEntity, setEditingEntity] = useState(null);

  const [name, setName] = useState('');
  const [gstin, setGstin] = useState('');
  const [pan, setPan] = useState('');
  const [financialYear, setFinancialYear] = useState('2026-27');
  const [selectedTypes, setSelectedTypes] = useState(['PIBO – Producer']);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const availableClientTypes = useMemo(() => {
    return (registrationTypes || []).filter((t) => {
      if (!t.enabledAsClient) {
        if ((t.name === 'PWP – Waste to Energy' || t.name === 'PWP – Waste to Oil') && flags?.enableWteWtoClients) {
          return true;
        }
        return false;
      }
      return true;
    });
  }, [registrationTypes, flags]);

  const distinctFys = useMemo(() => {
    const set = new Set((entities || []).map((e) => e.financialYear).filter(Boolean));
    return [...set].sort().reverse();
  }, [entities]);

  const distinctTypes = useMemo(() => {
    const set = new Set();
    (entities || []).forEach((e) => (e.registrationTypes || []).forEach((t) => set.add(t)));
    return [...set].sort();
  }, [entities]);

  useEffect(() => {
    setPage(1);
  }, [search, typeFilter, fyFilter, sortBy, pageSize]);

  const openCreate = () => {
    setEditingEntity(null);
    setName('');
    setGstin('');
    setPan('');
    setFinancialYear('2026-27');
    setSelectedTypes(['PIBO – Producer']);
    setNotes('');
    setError('');
    setShowModal(true);
  };

  const openEdit = (ent, e) => {
    e.stopPropagation();
    setEditingEntity(ent);
    setName(ent.name || '');
    setGstin(ent.gstin || '');
    setPan(ent.pan || '');
    setFinancialYear(ent.financialYear || '2026-27');
    setSelectedTypes(ent.registrationTypes || []);
    setNotes(ent.notes || '');
    setError('');
    setShowModal(true);
  };

  const handleGstinChange = (val) => {
    const up = val.toUpperCase().replace(/\s+/g, '');
    setGstin(up);
    if (/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(up)) {
      setPan(up.slice(2, 12));
    }
  };

  const toggleType = (typeName) => {
    setSelectedTypes((prev) =>
      prev.includes(typeName) ? prev.filter((x) => x !== typeName) : [...prev, typeName]
    );
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setError('');
    if (!name.trim()) return setError('Client entity name is required.');
    if (gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) {
      return setError('Invalid 15-character GSTIN format.');
    }
    if (pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) {
      return setError('Invalid 10-character PAN format.');
    }
    if (selectedTypes.length === 0) {
      return setError('Select at least one plastic EPR registration type.');
    }

    setSaving(true);
    try {
      if (editingEntity) {
        await window.utilityApi.updateEntity(editingEntity.id, {
          name: name.trim(),
          gstin,
          pan,
          financialYear,
          registrationTypes: selectedTypes,
          notes,
        });
      } else {
        const created = await window.utilityApi.createEntity({
          name: name.trim(),
          gstin,
          pan,
          financialYear,
          registrationTypes: selectedTypes,
          notes,
        });
        await onRefreshEntities();
        setShowModal(false);
        onSelectEntity(created);
        return;
      }
      await onRefreshEntities();
      setShowModal(false);
    } catch (err) {
      setError(err.message || 'Could not save client entity.');
    } finally {
      setSaving(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (entities || []).filter((ent) => {
      if (typeFilter !== 'all' && !(ent.registrationTypes || []).includes(typeFilter)) {
        return false;
      }
      if (fyFilter !== 'all' && ent.financialYear !== fyFilter) {
        return false;
      }
      if (!q) return true;
      return (
        (ent.name || '').toLowerCase().includes(q) ||
        (ent.internalRefNo || '').toLowerCase().includes(q) ||
        (ent.gstin || '').toLowerCase().includes(q) ||
        (ent.pan || '').toLowerCase().includes(q)
      );
    });

    const sorted = [...list];
    if (sortBy === 'name') {
      sorted.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    } else if (sortBy === 'ref') {
      sorted.sort((a, b) => (a.internalRefNo || '').localeCompare(b.internalRefNo || ''));
    } else {
      sorted.sort((a, b) => {
        const aTime = a.latestRun?.createdAt || a.updatedAt || a.createdAt || '';
        const bTime = b.latestRun?.createdAt || b.updatedAt || b.createdAt || '';
        return String(bTime).localeCompare(String(aTime));
      });
    }
    return sorted;
  }, [entities, search, typeFilter, fyFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginated = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, safePage, pageSize]);

  return (
    <div className="max-w-7xl mx-auto space-y-3">
      {/* Compact Header & Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200 px-4 py-3 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
            <Building2 className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-slate-900">Client Entities</h2>
              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px] font-semibold">
                {entities.length}
              </span>
            </div>
            <p className="text-[11px] text-slate-500">
              Select a client to upload Purchase / Sales sheets and check CPCB status.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search client, CSS ref, GSTIN, PAN..."
              className="pl-8 pr-7 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg w-56 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2 top-1.5 text-slate-400 hover:text-slate-700"
                title="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {distinctTypes.length > 1 && (
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700 font-medium focus:outline-none"
            >
              <option value="all">All Types</option>
              {distinctTypes.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          )}

          {distinctFys.length > 1 && (
            <select
              value={fyFilter}
              onChange={(e) => setFyFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700 font-medium focus:outline-none"
            >
              <option value="all">All FY</option>
              {distinctFys.map((fy) => (
                <option key={fy} value={fy}>
                  FY {fy}
                </option>
              ))}
            </select>
          )}

          {entities.length > 1 && (
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700 font-medium focus:outline-none"
            >
              <option value="recent">Sort: Recent</option>
              <option value="name">Sort: Name A–Z</option>
              <option value="ref">Sort: Ref No</option>
            </select>
          )}

          <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`p-1.5 rounded-md transition ${
                viewMode === 'table' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
              }`}
              title="Compact List View"
            >
              <LayoutList className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`p-1.5 rounded-md transition ${
                viewMode === 'cards' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
              }`}
              title="Card Grid View"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            onClick={openCreate}
            className="flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg shadow-sm transition"
          >
            <Plus className="w-3.5 h-3.5" />
            New Client
          </button>
        </div>
      </div>

      {/* Entities List / Grid */}
      {filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center space-y-2.5">
          <Building2 className="w-9 h-9 text-slate-300 mx-auto" />
          <div className="text-sm font-semibold text-slate-700">
            {entities.length === 0 ? 'No client entities created yet' : 'No matching client entities'}
          </div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {entities.length === 0
              ? 'Create your first CSS client entity to upload Purchase or Sales files.'
              : 'Try clearing your search or filter selections.'}
          </p>
          {entities.length === 0 ? (
            <button
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-xl"
            >
              <Plus className="w-4 h-4" />
              Create First Client Entity
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setTypeFilter('all');
                setFyFilter('all');
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 border border-slate-200 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              Reset Filters
            </button>
          )}
        </div>
      ) : viewMode === 'table' ? (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Ref No</th>
                  <th className="px-4 py-2.5">Client Entity</th>
                  <th className="px-4 py-2.5">GSTIN / PAN</th>
                  <th className="px-4 py-2.5">Registration Type</th>
                  <th className="px-4 py-2.5">FY</th>
                  <th className="px-4 py-2.5">Last Check</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginated.map((ent) => (
                  <tr
                    key={ent.id}
                    onClick={() => onSelectEntity(ent)}
                    className="hover:bg-emerald-50/40 transition cursor-pointer group"
                  >
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white font-mono text-[11px] font-semibold">
                        {ent.internalRefNo}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-semibold text-slate-900 max-w-[260px] truncate">
                      {ent.name}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                      <div>{ent.gstin || '–'}</div>
                      <div className="text-slate-400">{ent.pan || '–'}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex flex-wrap gap-1">
                        {(ent.registrationTypes || []).map((t) => (
                          <span
                            key={t}
                            className="px-2 py-0.5 text-[10px] font-semibold rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 whitespace-nowrap"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap text-slate-600 font-medium">
                      {ent.financialYear}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap text-[11px] text-slate-500">
                      {ent.latestRun ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                          <FileCheck2 className="w-3.5 h-3.5" />
                          {formatDateTime(ent.latestRun.createdAt)}
                        </span>
                      ) : (
                        <span className="text-slate-400">No checks yet</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => openEdit(ent, e)}
                          className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700"
                          title="Edit entity details"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 group-hover:bg-emerald-600 text-emerald-700 group-hover:text-white font-semibold transition">
                          Open <ArrowRight className="w-3 h-3" />
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="px-4 py-2.5 border-t border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <div className="flex items-center gap-2">
              <span>
                Showing{' '}
                <strong className="text-slate-800">
                  {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filtered.length)}
                </strong>{' '}
                of <strong className="text-slate-800">{filtered.length}</strong> clients
              </span>
              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="px-2 py-1 rounded-md border border-slate-200 bg-white text-[11px] font-medium"
              >
                <option value={15}>15 / page</option>
                <option value={20}>20 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
              </select>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 font-medium"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Prev
                </button>
                <span className="px-2 text-[11px] font-semibold text-slate-700">
                  Page {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 font-medium"
                >
                  Next <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {paginated.map((ent) => (
              <div
                key={ent.id}
                onClick={() => onSelectEntity(ent)}
                className="bg-white rounded-xl border border-slate-200 hover:border-emerald-400 p-3.5 shadow-sm hover:shadow-md transition cursor-pointer flex flex-col justify-between gap-2.5"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white font-mono text-[10px] font-semibold">
                      {ent.internalRefNo}
                    </span>
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                        FY {ent.financialYear}
                      </span>
                      <button
                        onClick={(e) => openEdit(ent, e)}
                        className="p-1 rounded-md hover:bg-slate-100 text-slate-400 hover:text-slate-700"
                        title="Edit entity details"
                      >
                        <Edit3 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  <div>
                    <h3 className="text-xs font-bold text-slate-900 line-clamp-1">{ent.name}</h3>
                    <div className="text-[10px] text-slate-500 font-mono mt-0.5 truncate">
                      {ent.gstin || '–'} · {ent.pan || '–'}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1">
                    {(ent.registrationTypes || []).map((t) => (
                      <span
                        key={t}
                        className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-emerald-50 text-emerald-800 border border-emerald-200"
                      >
                        {t}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px]">
                  <span className="text-slate-400 truncate">
                    {ent.latestRun ? formatDateTime(ent.latestRun.createdAt) : 'No checks yet'}
                  </span>
                  <span className="text-emerald-600 font-semibold flex items-center gap-0.5 shrink-0">
                    Open <ArrowRight className="w-3 h-3" />
                  </span>
                </div>
              </div>
            ))}
          </div>

          {totalPages > 1 && (
            <div className="bg-white rounded-xl border border-slate-200 px-4 py-2 flex items-center justify-between text-xs text-slate-600">
              <span>
                Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filtered.length)} of{' '}
                {filtered.length}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Prev
                </button>
                <span className="px-2 text-[11px] font-semibold">
                  {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40"
                >
                  Next <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Create / Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSave}
            className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {editingEntity ? `Edit Client Entity (${editingEntity.internalRefNo})` : 'Create Client Entity'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Internal Reference Number is assigned permanently at creation and resets every April 1.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">Client Entity Name *</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. ABC Packaging Pvt. Ltd."
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Client GSTIN (15-char)</label>
                <input
                  type="text"
                  value={gstin}
                  maxLength={15}
                  onChange={(e) => handleGstinChange(e.target.value)}
                  placeholder="27AAAAA0000A1Z5"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono uppercase focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">PAN (auto-derived)</label>
                <input
                  type="text"
                  value={pan}
                  maxLength={10}
                  onChange={(e) => setPan(e.target.value.toUpperCase())}
                  placeholder="AAAAA0000A"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono uppercase focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Financial Year</label>
                <select
                  value={financialYear}
                  onChange={(e) => setFinancialYear(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                >
                  <option value="2023-24">FY 2023-24</option>
                  <option value="2024-25">FY 2024-25</option>
                  <option value="2025-26">FY 2025-26</option>
                  <option value="2026-27">FY 2026-27</option>
                  <option value="2027-28">FY 2027-28</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Notes (Optional)</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Ops manager / remarks"
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                Client Plastic EPR Registration Type(s) *
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto p-2 bg-slate-50 rounded-xl border border-slate-200">
                {availableClientTypes.map((t) => {
                  const checked = selectedTypes.includes(t.name);
                  return (
                    <label
                      key={t.id}
                      className={`flex items-center gap-2 p-2 rounded-lg border text-xs cursor-pointer transition ${
                        checked
                          ? 'bg-emerald-50 border-emerald-400 text-emerald-900 font-semibold'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleType(t.name)}
                        className="rounded text-emerald-600"
                      />
                      <span>{t.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="px-4 py-2 text-xs font-semibold rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-xs font-semibold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
              >
                {saving ? 'Saving...' : editingEntity ? 'Save Changes' : 'Create Entity'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
