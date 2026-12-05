import React, { useState, useEffect } from 'react';
import {
  Settings,
  ShieldCheck,
  Save,
  Plus,
  HardDrive,
  FileText,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { formatDateTime } from './helpers';

const MATRIX_VALUES = ['EPR Eligible', 'EPR Not Eligible', 'Review Required', 'Not Applicable', 'To Be Confirmed'];

export default function AdminConfigView({
  config,
  registrationTypes,
  eligibilityMatrix,
  onConfigSaved,
  onTypesSaved,
  onMatrixSaved,
}) {
  const [subTab, setSubTab] = useState('general'); // 'general' | 'types' | 'matrix' | 'audit'
  const [localCfg, setLocalCfg] = useState(config);
  const [localTypes, setLocalTypes] = useState(registrationTypes || []);
  const [localMatrix, setLocalMatrix] = useState(eligibilityMatrix || {});
  const [selectedClientType, setSelectedClientType] = useState('PIBO – Producer');

  const [newTypeModule, setNewTypeModule] = useState('PWP');
  const [newTypeName, setNewTypeName] = useState('');

  const [auditLogs, setAuditLogs] = useState([]);
  const [backups, setBackups] = useState([]);
  const [testGstin, setTestGstin] = useState('06AACCI8751K1Z9');
  const [testResult, setTestResult] = useState(null);
  const [testingGst, setTestingGst] = useState(false);
  const [msg, setMsg] = useState(null);

  const isAdmin = config?.currentUser?.role === 'Admin';

  useEffect(() => {
    setLocalCfg(config);
  }, [config]);

  useEffect(() => {
    setLocalTypes(registrationTypes || []);
  }, [registrationTypes]);

  useEffect(() => {
    setLocalMatrix(eligibilityMatrix || {});
  }, [eligibilityMatrix]);

  const loadAdminExtras = async () => {
    const [logs, bks] = await Promise.all([
      window.utilityApi.getAuditLogs(200),
      window.utilityApi.listBackups(),
    ]);
    setAuditLogs(logs || []);
    setBackups(bks || []);
  };

  useEffect(() => {
    loadAdminExtras();
  }, [subTab]);

  const notify = (text, type = 'success') => {
    setMsg({ text, type });
    setTimeout(() => setMsg(null), 3500);
  };

  const handleSaveGeneral = async () => {
    try {
      const updated = await window.utilityApi.saveConfig({
        thresholdDays: Number(localCfg.thresholdDays) || 30,
        gstProvider: localCfg.gstProvider || 'gstzen',
        gstzenApiUrl: localCfg.gstzenApiUrl,
        gstzenToken: localCfg.gstzenToken,
        gstApiUrl: localCfg.gstApiUrl,
        gstApiToken: localCfg.gstApiToken,
        gstApiTimeoutMs: Number(localCfg.gstApiTimeoutMs) || 15000,
        gstBatchSize: Number(localCfg.gstBatchSize) || 20,
        flags: localCfg.flags,
      });
      onConfigSaved(updated);
      notify('Settings & Threshold saved.');
    } catch (e) {
      notify(e.message, 'error');
    }
  };

  const handleAddType = () => {
    if (!newTypeName.trim()) return;
    const id = newTypeName.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const updated = [
      ...localTypes,
      {
        id,
        module: newTypeModule,
        name: newTypeName.trim(),
        label: newTypeName.trim(),
        enabledAsClient: true,
        enabledAsCounterparty: true,
      },
    ];
    setLocalTypes(updated);
    setNewTypeName('');
  };

  const handleSaveTypes = async () => {
    try {
      const saved = await window.utilityApi.saveRegistrationTypes(localTypes);
      onTypesSaved(saved);
      notify('Registration Types Master saved.');
    } catch (e) {
      notify(e.message, 'error');
    }
  };

  const handleMatrixCellChange = (txType, counterpartyType, nextVal) => {
    setLocalMatrix((prev) => ({
      ...prev,
      [selectedClientType]: {
        ...(prev[selectedClientType] || {}),
        [txType]: {
          ...(prev[selectedClientType]?.[txType] || {}),
          [counterpartyType]: nextVal,
        },
      },
    }));
  };

  const handleSaveMatrix = async () => {
    try {
      const saved = await window.utilityApi.saveEligibilityMatrix(localMatrix);
      onMatrixSaved(saved);
      notify('EPR Eligibility Rule Matrix saved (applies to new checks; past runs retain snapshots).');
    } catch (e) {
      notify(e.message, 'error');
    }
  };

  const handleCreateBackup = async () => {
    try {
      const res = await window.utilityApi.createBackup();
      await loadAdminExtras();
      notify(`Backup created: ${res.backupName}`);
    } catch (e) {
      notify(e.message, 'error');
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-5">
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

      {!isAdmin && (
        <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
          You are currently viewing in <strong>{config?.currentUser?.role}</strong> role (read-only). Switch to <strong>Admin</strong> role in the top bar to modify Threshold, GST API, Registration Types, or the Rule Matrix.
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex p-1 bg-slate-100 rounded-xl border border-slate-200 gap-1">
          {[
            { key: 'general', label: 'Threshold, GST API & Flags', icon: Settings },
            { key: 'types', label: 'Registration Types Master', icon: ShieldCheck },
            { key: 'matrix', label: 'EPR Rule Matrix (Sec 8)', icon: FileText },
            { key: 'audit', label: 'Audit Logs & Backups', icon: HardDrive },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.key}
                onClick={() => setSubTab(t.key)}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg transition ${
                  subTab === t.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5 text-emerald-600" />
                {t.label}
              </button>
            );
          })}
        </div>

        <button
          onClick={() => window.utilityApi.openFolder('')}
          className="text-xs font-semibold text-indigo-600 hover:underline"
        >
          Open Database Folder
        </button>
      </div>

      {/* Tab 1: General, Threshold, GST API & Flags */}
      {subTab === 'general' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-6 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-4">
              <h3 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">
                Re-Verification Threshold &amp; GST Verification API
              </h3>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Master DB Re-Verification Threshold (Days)
                </label>
                <input
                  type="number"
                  min={1}
                  disabled={!isAdmin}
                  value={localCfg?.thresholdDays ?? 30}
                  onChange={(e) => setLocalCfg({ ...localCfg, thresholdDays: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl disabled:bg-slate-100"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  Parties verified within these many days are reused from Master DB without calling GST API.
                </p>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">GST API Provider</label>
                <select
                  disabled={!isAdmin}
                  value={localCfg?.gstProvider || 'gstzen'}
                  onChange={(e) => setLocalCfg({ ...localCfg, gstProvider: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white disabled:bg-slate-100 font-semibold"
                >
                  <option value="gstzen">GSTZen Validator API (Active — No User Login Required)</option>
                  <option value="climeto">Climeto Bulk GST API (Bearer Token)</option>
                  <option value="none">Offline Mode (Base Excel + Client File Only)</option>
                </select>
              </div>

              {(localCfg?.gstProvider || 'gstzen') === 'gstzen' && (
                <>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">GSTZen API URL</label>
                    <input
                      type="text"
                      disabled={!isAdmin}
                      value={localCfg?.gstzenApiUrl || ''}
                      onChange={(e) => setLocalCfg({ ...localCfg, gstzenApiUrl: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono disabled:bg-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">GSTZen API Token</label>
                    <input
                      type="password"
                      disabled={!isAdmin}
                      value={localCfg?.gstzenToken || ''}
                      onChange={(e) => setLocalCfg({ ...localCfg, gstzenToken: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono disabled:bg-slate-100"
                    />
                  </div>
                </>
              )}

              {localCfg?.gstProvider === 'climeto' && (
                <>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Climeto Bulk GST API URL</label>
                    <input
                      type="text"
                      disabled={!isAdmin}
                      value={localCfg?.gstApiUrl || ''}
                      onChange={(e) => setLocalCfg({ ...localCfg, gstApiUrl: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono disabled:bg-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Climeto Bearer Token</label>
                    <input
                      type="password"
                      disabled={!isAdmin}
                      value={localCfg?.gstApiToken || ''}
                      onChange={(e) => setLocalCfg({ ...localCfg, gstApiToken: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono disabled:bg-slate-100"
                    />
                  </div>
                </>
              )}

                <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">API Batch Size</label>
                  <input
                    type="number"
                    disabled={!isAdmin}
                    value={localCfg?.gstBatchSize ?? 20}
                    onChange={(e) => setLocalCfg({ ...localCfg, gstBatchSize: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Timeout (ms)</label>
                  <input
                    type="number"
                    disabled={!isAdmin}
                    value={localCfg?.gstApiTimeoutMs ?? 15000}
                    onChange={(e) => setLocalCfg({ ...localCfg, gstApiTimeoutMs: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl disabled:bg-slate-100"
                  />
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="font-semibold text-slate-700">Test Live GST API</div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={testGstin}
                    onChange={(e) => setTestGstin(e.target.value.toUpperCase())}
                    placeholder="Enter 15-char GSTIN"
                    className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono uppercase bg-white"
                  />
                  <button
                    type="button"
                    disabled={testingGst}
                    onClick={async () => {
                      setTestingGst(true);
                      setTestResult(null);
                      try {
                        const res = await window.utilityApi.testGstApi(testGstin);
                        setTestResult(res);
                      } catch (e) {
                        setTestResult({ result: { ok: false, error: e.message } });
                      } finally {
                        setTestingGst(false);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold disabled:opacity-50"
                  >
                    {testingGst ? 'Testing...' : 'Test GST API'}
                  </button>
                </div>
                {testResult && (
                  <pre className="p-2 bg-slate-900 text-emerald-400 rounded-lg text-[10px] font-mono overflow-x-auto max-h-32">
                    {JSON.stringify(testResult, null, 2)}
                  </pre>
                )}
              </div>
            </div>

            {/* Section 11 Feature Flags */}
            <div className="space-y-4">
              <h3 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">
                Section 11 Directors&apos; Confirmation Feature Flags
              </h3>

              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={Boolean(localCfg?.flags?.showClientNamesInBdView)}
                  onChange={(e) =>
                    setLocalCfg({
                      ...localCfg,
                      flags: { ...localCfg.flags, showClientNamesInBdView: e.target.checked },
                    })
                  }
                  className="mt-0.5 rounded text-emerald-600"
                />
                <div>
                  <div className="font-semibold text-slate-800">Show CSS Client Names in BD View</div>
                  <div className="text-[11px] text-slate-500">
                    When disabled (default), BD sees only the dataset count, not client names.
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={Boolean(localCfg?.flags?.enableWteWtoClients)}
                  onChange={(e) =>
                    setLocalCfg({
                      ...localCfg,
                      flags: { ...localCfg.flags, enableWteWtoClients: e.target.checked },
                    })
                  }
                  className="mt-0.5 rounded text-emerald-600"
                />
                <div>
                  <div className="font-semibold text-slate-800">Enable PWP – Waste to Energy &amp; Waste to Oil Clients</div>
                  <div className="text-[11px] text-slate-500">
                    Currently on hold per Section 2.2 &amp; 8.10 until Directors confirm.
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={Boolean(localCfg?.flags?.enableSimpManufacturerPurchase)}
                  onChange={(e) =>
                    setLocalCfg({
                      ...localCfg,
                      flags: { ...localCfg.flags, enableSimpManufacturerPurchase: e.target.checked },
                    })
                  }
                  className="mt-0.5 rounded text-emerald-600"
                />
                <div>
                  <div className="font-semibold text-slate-800">SIMP – Manufacturer of Raw Material (Purchase Confirmed)</div>
                  <div className="text-[11px] text-slate-500">
                    Marks Section 8.8 Purchase rules as confirmed once Directors decide.
                  </div>
                </div>
              </label>
            </div>
          </div>

          {isAdmin && (
            <div className="pt-3 border-t border-slate-100 flex justify-end">
              <button
                onClick={handleSaveGeneral}
                className="flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
              >
                <Save className="w-4 h-4" />
                Save Settings
              </button>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Registration Types Master */}
      {subTab === 'types' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Registration Types Master (Section 4)</h3>
              <p className="text-slate-500">
                Admin-maintained list (Industrial Composting excluded by default; add/enable/disable without code changes).
              </p>
            </div>
            {isAdmin && (
              <button
                onClick={handleSaveTypes}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
              >
                <Save className="w-4 h-4" />
                Save Types Master
              </button>
            )}
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-700 font-semibold">
                <tr>
                  <th className="px-3 py-2.5">#</th>
                  <th className="px-3 py-2.5">Module</th>
                  <th className="px-3 py-2.5">Registration Type Name</th>
                  <th className="px-3 py-2.5 text-center">Enabled as Client</th>
                  <th className="px-3 py-2.5 text-center">Enabled as Counterparty</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {localTypes.map((t, idx) => (
                  <tr key={t.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 text-slate-400">{idx + 1}</td>
                    <td className="px-3 py-2 font-semibold">{t.module}</td>
                    <td className="px-3 py-2">
                      <input
                        type="text"
                        disabled={!isAdmin}
                        value={t.name}
                        onChange={(e) => {
                          const next = [...localTypes];
                          next[idx] = { ...next[idx], name: e.target.value };
                          setLocalTypes(next);
                        }}
                        className="w-full px-2 py-1 border border-slate-200 rounded-lg disabled:bg-transparent disabled:border-transparent"
                      />
                    </td>
                    <td className="px-3 py-2 text-center">
                      <input
                        type="checkbox"
                        disabled={!isAdmin}
                        checked={Boolean(t.enabledAsClient)}
                        onChange={(e) => {
                          const next = [...localTypes];
                          next[idx] = { ...next[idx], enabledAsClient: e.target.checked };
                          setLocalTypes(next);
                        }}
                      />
                    </td>
                    <td className="px-3 py-2 text-center">
                      <input
                        type="checkbox"
                        disabled={!isAdmin}
                        checked={Boolean(t.enabledAsCounterparty)}
                        onChange={(e) => {
                          const next = [...localTypes];
                          next[idx] = { ...next[idx], enabledAsCounterparty: e.target.checked };
                          setLocalTypes(next);
                        }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2 pt-2">
              <select
                value={newTypeModule}
                onChange={(e) => setNewTypeModule(e.target.value)}
                className="border border-slate-300 rounded-xl px-2.5 py-2 bg-white"
              >
                <option value="PIBO">PIBO</option>
                <option value="SIMP">SIMP</option>
                <option value="PWP">PWP</option>
              </select>
              <input
                type="text"
                value={newTypeName}
                onChange={(e) => setNewTypeName(e.target.value)}
                placeholder="New registration type (e.g. PWP – Industrial Composting)"
                className="flex-1 min-w-[240px] px-3 py-2 border border-slate-300 rounded-xl"
              />
              <button
                onClick={handleAddType}
                className="flex items-center gap-1 px-4 py-2 rounded-xl bg-slate-900 text-white font-semibold"
              >
                <Plus className="w-4 h-4" />
                Add Type
              </button>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: EPR Rule Matrix Editor */}
      {subTab === 'matrix' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <label className="font-bold text-slate-800">Client Registration Type:</label>
              <select
                value={selectedClientType}
                onChange={(e) => setSelectedClientType(e.target.value)}
                className="border border-slate-300 rounded-xl px-3 py-2 bg-white font-semibold"
              >
                {Object.keys(localMatrix).map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </div>

            {isAdmin && (
              <button
                onClick={handleSaveMatrix}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
              >
                <Save className="w-4 h-4" />
                Save Rule Matrix
              </button>
            )}
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-700 font-semibold">
                <tr>
                  <th className="px-3 py-2.5">Counterparty Registration Type</th>
                  <th className="px-3 py-2.5">Purchase</th>
                  <th className="px-3 py-2.5">Sales</th>
                  <th className="px-3 py-2.5">Scrap Sales</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {localTypes.map((cp) => (
                  <tr key={cp.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-semibold text-slate-800">{cp.name}</td>
                    {['Purchase', 'Sales', 'Scrap Sales'].map((tx) => {
                      const val = localMatrix?.[selectedClientType]?.[tx]?.[cp.name] || 'EPR Not Eligible';
                      return (
                        <td key={tx} className="px-3 py-2">
                          <select
                            disabled={!isAdmin}
                            value={val}
                            onChange={(e) => handleMatrixCellChange(tx, cp.name, e.target.value)}
                            className={`border rounded-lg px-2 py-1 text-xs font-semibold disabled:opacity-80 ${
                              val === 'EPR Eligible'
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                : val === 'Review Required' || val === 'To Be Confirmed'
                                ? 'bg-amber-50 border-amber-200 text-amber-800'
                                : val === 'EPR Not Eligible'
                                ? 'bg-rose-50 border-rose-200 text-rose-800'
                                : 'bg-slate-50 border-slate-200 text-slate-600'
                            }`}
                          >
                            {MATRIX_VALUES.map((mv) => (
                              <option key={mv} value={mv}>
                                {mv}
                              </option>
                            ))}
                          </select>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 4: Audit Logs & Backups */}
      {subTab === 'audit' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs">
          <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Database Backups</h3>
              {isAdmin && (
                <button
                  onClick={handleCreateBackup}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-semibold"
                >
                  Backup Now
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              Automatic daily backups run on app startup. Latest 15 snapshots retained.
            </p>
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {backups.length === 0 ? (
                <div className="text-slate-400 p-4 text-center border rounded-xl">No backups yet.</div>
              ) : (
                backups.map((b) => (
                  <div key={b.name} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="font-mono font-semibold text-slate-800 truncate">{b.name}</div>
                    <div className="text-[11px] text-slate-500">{formatDateTime(b.createdAt)}</div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Audit Trail (Recent 200 Actions)</h3>
            <div className="overflow-x-auto max-h-96 border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 text-slate-700 font-semibold">
                  <tr>
                    <th className="px-3 py-2">Timestamp</th>
                    <th className="px-3 py-2">User (Role)</th>
                    <th className="px-3 py-2">Action</th>
                    <th className="px-3 py-2">Target</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2 whitespace-nowrap text-slate-500">{formatDateTime(log.timestamp)}</td>
                      <td className="px-3 py-2 font-medium">{log.user} ({log.role})</td>
                      <td className="px-3 py-2 font-mono text-[11px] font-semibold text-indigo-700">{log.action}</td>
                      <td className="px-3 py-2 text-slate-600">{log.target}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
