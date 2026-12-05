import React, { useState, useMemo } from 'react';
import { X, CheckCircle2, Columns, Eye, ArrowLeft } from 'lucide-react';

const STANDARD_FIELDS = [
  { key: 'partyName', label: 'Party Name', hint: 'Supplier / Customer / Scrap Buyer name' },
  { key: 'gstin', label: 'GSTIN', hint: '15-character GST number' },
  { key: 'pan', label: 'PAN', hint: '10-character PAN' },
  { key: 'state', label: 'State', hint: 'Indian state name or code' },
  { key: 'contact', label: 'Contact Number', hint: 'Mobile / Phone' },
  { key: 'email', label: 'Email ID', hint: 'Email address' },
  { key: 'address', label: 'Address', hint: 'Party address' },
];

export default function ColumnMappingModal({ sheet, initialMapping, onSheetUpdated, onConfirm, onClose }) {
  const [currentSheet, setCurrentSheet] = useState(sheet);
  const [mapping, setMapping] = useState(() => ({ ...(initialMapping || sheet.autoMapping || {}) }));
  const [previewCol, setPreviewCol] = useState(() => {
    const firstMapped = Object.values(initialMapping || sheet.autoMapping || {}).find(Boolean);
    return firstMapped || sheet.headers?.[0] || '';
  });

  const handleHeaderRowChange = async (newIdx) => {
    if (!window.utilityApi?.reparseSheetHeader) return;
    const reparsed = await window.utilityApi.reparseSheetHeader(
      currentSheet.id,
      newIdx,
      currentSheet.transactionType || null
    );
    if (reparsed) {
      const updatedSheet = { ...currentSheet, ...reparsed };
      setCurrentSheet(updatedSheet);
      setMapping(reparsed.autoMapping || {});
      const firstMapped = Object.values(reparsed.autoMapping || {}).find(Boolean);
      setPreviewCol(firstMapped || reparsed.headers?.[0] || '');
      if (onSheetUpdated) onSheetUpdated(updatedSheet);
    }
  };

  const mappedHeadersSet = useMemo(() => new Set(Object.values(mapping).filter(Boolean)), [mapping]);
  const unmappedHeaders = useMemo(
    () => (currentSheet.headers || []).filter((h) => !mappedHeadersSet.has(h)),
    [currentSheet.headers, mappedHeadersSet]
  );

  const handleFieldChange = (fieldKey, colHeader) => {
    setMapping((prev) => ({ ...prev, [fieldKey]: colHeader }));
    if (colHeader) setPreviewCol(colHeader);
  };

  const assignUnmappedToField = (colHeader, fieldKey) => {
    if (!fieldKey) return;
    setMapping((prev) => ({ ...prev, [fieldKey]: colHeader }));
    setPreviewCol(colHeader);
  };

  const samples = (currentSheet.samplesByColumn && previewCol && currentSheet.samplesByColumn[previewCol]) || [];

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-5xl w-full flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Columns className="w-4 h-4 text-emerald-600" />
              Column Mapping — {currentSheet.fileName} ({currentSheet.sheetName})
            </h3>
            <p className="text-xs text-slate-500">
              Review auto-mapped fields, change Header Row if needed, and inspect the first 5–6 sample values on the right.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5 bg-slate-100 px-2.5 py-1.5 rounded-xl border border-slate-200">
              <span>Header Row #:</span>
              <select
                value={currentSheet.headerRowIndex ?? 0}
                onChange={(e) => handleHeaderRowChange(Number(e.target.value))}
                className="bg-white border border-slate-300 rounded-lg px-2 py-0.5 text-xs font-bold"
              >
                {Array.from({ length: Math.min(currentSheet.totalRawRows || 10, 15) }, (_, i) => (
                  <option key={i} value={i}>
                    Row {i + 1}
                  </option>
                ))}
              </select>
            </label>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              title="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Standard Field Mapping + Unmapped Columns */}
          <div className="lg:col-span-7 space-y-5">
            <div className="space-y-2.5">
              <div className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                Standard Application Fields (Auto-Mapped)
              </div>
              <div className="space-y-2">
                {STANDARD_FIELDS.map((f) => {
                  const val = mapping[f.key] || '';
                  return (
                    <div
                      key={f.key}
                      onClick={() => val && setPreviewCol(val)}
                      className={`flex items-center justify-between gap-3 p-2.5 rounded-xl border text-xs transition ${
                        val
                          ? 'bg-emerald-50/50 border-emerald-200'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div>
                        <div className="font-semibold text-slate-800">{f.label}</div>
                        <div className="text-[11px] text-slate-400">{f.hint}</div>
                      </div>
                      <select
                        value={val}
                        onChange={(e) => handleFieldChange(f.key, e.target.value)}
                        className="bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs min-w-[200px] max-w-[240px]"
                      >
                        <option value="">-- Not Mapped --</option>
                        {(currentSheet.headers || []).map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Unmapped Columns */}
            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                Remaining Unmapped Columns ({unmappedHeaders.length})
              </div>
              {unmappedHeaders.length === 0 ? (
                <div className="text-xs text-slate-400 p-3 bg-slate-50 rounded-xl border border-slate-200">
                  All columns from this sheet are mapped.
                </div>
              ) : (
                <div className="max-h-44 overflow-y-auto space-y-1.5 p-2 bg-slate-50 rounded-xl border border-slate-200">
                  {unmappedHeaders.map((h) => (
                    <div
                      key={h}
                      onClick={() => setPreviewCol(h)}
                      className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs cursor-pointer transition ${
                        previewCol === h
                          ? 'bg-indigo-50 border-indigo-300'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <span className="font-medium text-slate-700 truncate">{h}</span>
                      <select
                        value=""
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => assignUnmappedToField(h, e.target.value)}
                        className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-[11px]"
                      >
                        <option value="">Map to field...</option>
                        {STANDARD_FIELDS.map((f) => (
                          <option key={f.key} value={f.key}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: Live 5-6 Sample Values Preview */}
          <div className="lg:col-span-5 flex flex-col">
            <div className="bg-slate-50 rounded-2xl border border-slate-200 p-4 space-y-3 sticky top-0">
              <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <Eye className="w-4 h-4 text-indigo-600" />
                  Column Sample Preview
                </span>
                <select
                  value={previewCol}
                  onChange={(e) => setPreviewCol(e.target.value)}
                  className="bg-white border border-slate-300 rounded-lg px-2 py-1 text-[11px] max-w-[180px]"
                >
                  {(currentSheet.headers || []).map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>

              <div className="text-[11px] text-slate-500">
                Showing first {samples.length} non-empty values for{' '}
                <span className="font-semibold text-slate-800">{previewCol || '–'}</span>:
              </div>

              {samples.length === 0 ? (
                <div className="p-4 bg-white rounded-xl border border-slate-200 text-xs text-slate-400 text-center">
                  No non-empty sample values in this column.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {samples.map((val, idx) => (
                    <div
                      key={idx}
                      className="px-3 py-2 bg-white rounded-lg border border-slate-200 text-xs font-mono text-slate-700 break-all"
                    >
                      <span className="text-slate-400 mr-2">{idx + 1}.</span>
                      {val}
                    </div>
                  ))}
                </div>
              )}

              <div className="text-[11px] text-slate-400 pt-2">
                Header row: Excel Row #{(currentSheet.headerRowIndex ?? 0) + 1} · Data rows found: <strong>{currentSheet.rowCount}</strong>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-100 flex items-center justify-between shrink-0 bg-slate-50/50 rounded-b-2xl">
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Cancel / Back
          </button>
          <button
            type="button"
            onClick={() => onConfirm(mapping)}
            className="flex items-center gap-1.5 px-5 py-2 text-xs font-semibold rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm"
          >
            <CheckCircle2 className="w-4 h-4" />
            Confirm Mapping
          </button>
        </div>
      </div>
    </div>
  );
}
