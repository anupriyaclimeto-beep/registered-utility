import React, { useState, useEffect } from 'react';
import {
  Building2,
  Briefcase,
  Database,
  UserCheck,
  ShieldCheck,
  LogOut,
} from 'lucide-react';
import EntityMasterView from './components/EntityMasterView';
import EntityWorkspace from './components/EntityWorkspace';
import BdLeadsView from './components/BdLeadsView';
import MasterDbView from './components/MasterDbView';
import AuthScreen from './components/AuthScreen';

export default function App() {
  const [nav, setNav] = useState('entities'); // 'entities' | 'bd' | 'master'
  const [selectedEntity, setSelectedEntity] = useState(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [authUser, setAuthUser] = useState(null);

  const [bootstrap, setBootstrap] = useState({
    config: {
      thresholdDays: 30,
      flags: {},
      currentUser: { name: 'Ops User', role: 'Ops' },
    },
    baseMeta: { totalRows: 0, uniqueGstins: 0, multiRegGstins: 0 },
    registrationTypes: [],
    eligibilityMatrix: {},
    bdLeadsCount: 0,
  });
  const [entities, setEntities] = useState([]);
  const [loading, setLoading] = useState(true);

  const hasApi = typeof window !== 'undefined' && Boolean(window.utilityApi);

  const isWebMode = Boolean(window.utilityApi?.isWebMode);

  const loadAll = async () => {
    if (!hasApi) {
      setLoading(false);
      return;
    }
    try {
      const [boot, ents] = await Promise.all([
        window.utilityApi.getBootstrap(),
        window.utilityApi.listEntities(),
      ]);
      if (boot) setBootstrap(boot);
      if (ents) setEntities(ents);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    async function init() {
      if (!hasApi) {
        setAuthChecked(true);
        setLoading(false);
        return;
      }
      if (isWebMode) {
        try {
          const user = await window.utilityApi.getCurrentUser();
          setAuthUser(user);
          setAuthChecked(true);
          if (!user) {
            setLoading(false);
            return;
          }
        } catch (_) {
          setAuthChecked(true);
          setLoading(false);
          return;
        }
      } else {
        setAuthUser({ name: 'Ops User', role: 'Ops' });
        setAuthChecked(true);
      }

      await loadAll();
    }
    init();
  }, []);

  useEffect(() => {
    if (!hasApi || !authUser) return undefined;
    return window.utilityApi.onBaseLoaded((meta) => {
      setBootstrap((prev) => ({ ...prev, baseMeta: meta }));
    });
  }, [hasApi, authUser?.id]);

  const handleAuthenticated = async (user) => {
    setAuthUser(user);
    setSelectedEntity(null);
    setNav('entities');
    setLoading(true);
    await loadAll();
  };

  const handleLogout = async () => {
    if (window.utilityApi?.logoutUser) {
      await window.utilityApi.logoutUser();
    }
    setAuthUser(null);
    setEntities([]);
    setSelectedEntity(null);
  };

  if (!hasApi) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100 p-6 text-center">
        <div className="bg-white rounded-2xl p-8 border border-slate-200 max-w-md space-y-2 shadow-sm">
          <h1 className="text-base font-bold text-slate-900">Initializing API Client...</h1>
        </div>
      </div>
    );
  }

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100 p-6 text-xs text-slate-500">
        Checking session...
      </div>
    );
  }

  if (isWebMode && !authUser) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  const currentUser = {
    name: authUser?.name || 'Ops User',
    email: authUser?.email || '',
    role: 'Ops',
  };

  return (
    <div className="flex flex-col h-screen bg-slate-100 text-slate-800">
      {/* Top Navbar */}
      <header className="bg-white border-b border-slate-200 px-5 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-emerald-600 to-teal-500 flex items-center justify-center text-white shadow-sm">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold text-slate-900 tracking-tight">
                Climeto Plastic EPR Party Status Utility
              </h1>
              <span className="px-2 py-0.5 text-[10px] font-semibold rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                Base Excel: {Number(bootstrap.baseMeta?.totalRows || 0).toLocaleString('en-IN')} rows
              </span>
            </div>
            <p className="text-[11px] text-slate-500">
              PIBO · SIMP · PWP Registration Check, EPR Eligibility Matrix &amp; BD Lead Engine
            </p>
          </div>
        </div>

        {/* Navigation + Role Switcher */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex p-1 bg-slate-100 rounded-xl border border-slate-200 gap-1">
            <button
              onClick={() => {
                setNav('entities');
                setSelectedEntity(null);
              }}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition ${
                nav === 'entities' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Building2 className="w-3.5 h-3.5 text-emerald-600" />
              Entities &amp; Checks
            </button>
            <button
              onClick={() => {
                setNav('bd');
                setSelectedEntity(null);
              }}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition ${
                nav === 'bd' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Briefcase className="w-3.5 h-3.5 text-indigo-600" />
              BD Leads
            </button>
            <button
              onClick={() => {
                setNav('master');
                setSelectedEntity(null);
              }}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition ${
                nav === 'master' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Database className="w-3.5 h-3.5 text-teal-600" />
              Master DB (Excel)
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
              <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span className="font-semibold text-slate-800">{currentUser.name}</span>
              <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold text-[10px]">Ops</span>
            </div>
            {isWebMode && (
              <button
                type="button"
                onClick={handleLogout}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 text-slate-600 text-xs font-semibold transition"
                title="Sign out"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Logout</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto p-3.5">
        {loading ? (
          <div className="p-12 text-center text-xs text-slate-500">
            Loading Base Excel &amp; Central Master Database...
          </div>
        ) : nav === 'entities' && selectedEntity ? (
          <EntityWorkspace
            entity={selectedEntity}
            currentUser={currentUser}
            onBack={() => {
              setSelectedEntity(null);
              loadAll();
            }}
          />
        ) : nav === 'entities' ? (
          <EntityMasterView
            entities={entities}
            registrationTypes={bootstrap.registrationTypes}
            flags={bootstrap.config?.flags}
            onSelectEntity={(ent) => setSelectedEntity(ent)}
            onRefreshEntities={loadAll}
          />
        ) : nav === 'bd' ? (
          <BdLeadsView flags={bootstrap.config?.flags} />
        ) : (
          <MasterDbView
            baseMeta={bootstrap.baseMeta}
            currentUser={currentUser}
            onBaseUpdated={(meta) => setBootstrap((prev) => ({ ...prev, baseMeta: meta }))}
          />
        )}
      </main>
    </div>
  );
}
