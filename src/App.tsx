import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Database,
  Download,
  FileSpreadsheet,
  Menu,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { createYggBenchmarkSpec, runSimulation } from './engine/index.ts';
import { triggerBrowserDownload } from './engine/exporters.ts';
import type { ScenarioSpecification } from './engine/types.ts';
import { QuickStudioView } from './components/QuickStudioView.tsx';
import { DataExplorerView } from './components/DataExplorerView.tsx';
import { YggBenchmarkView } from './components/YggBenchmarkView.tsx';
import { GovernanceTestsView } from './components/GovernanceTestsView.tsx';
import { UI_COPY, type UiLang } from './i18n/labels.ts';
import type { AiProviderStatus, WorkspaceTab } from './types/ui.ts';

const SAVED_SPECS_KEY = 'simulated-universe.saved-specs.v1';

function loadSavedSpecs(): ScenarioSpecification[] {
  try {
    const raw = localStorage.getItem(SAVED_SPECS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [lang, setLang] = useState<UiLang>('th');
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('studio');
  const [activeSpec, setActiveSpec] = useState<ScenarioSpecification>(() =>
    createYggBenchmarkSpec('M')
  );
  const [savedSpecs, setSavedSpecs] = useState<ScenarioSpecification[]>(loadSavedSpecs);
  const [aiStatus, setAiStatus] = useState<AiProviderStatus | null>(null);
  const [exportingMode, setExportingMode] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const copy = UI_COPY[lang];
  const simResult = useMemo(() => runSimulation(activeSpec), [activeSpec]);

  const navItems: Array<{
    id: WorkspaceTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'studio', label: copy.nav.studio, icon: Sparkles },
    { id: 'explorer', label: copy.nav.explorer, icon: Database },
    { id: 'ygg', label: copy.nav.ygg, icon: FileSpreadsheet },
    { id: 'settings', label: copy.nav.settings, icon: ShieldCheck },
  ];

  const refreshAiStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/ai/status');
      if (res.ok) {
        const data = (await res.json()) as AiProviderStatus;
        setAiStatus(data);
      }
    } catch {
      // Ignore transient offline status fetch error
    }
  }, []);

  useEffect(() => {
    refreshAiStatus();
  }, [refreshAiStatus]);

  const handleSaveSpec = (spec: ScenarioSpecification) => {
    setSavedSpecs((prev) => {
      const filtered = prev.filter((s) => s.id !== spec.id);
      const next = [{ ...spec, createdAt: new Date().toISOString() }, ...filtered];
      try {
        localStorage.setItem(SAVED_SPECS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const handleDeleteSavedSpec = (id: string) => {
    setSavedSpecs((prev) => {
      const next = prev.filter((s) => s.id !== id);
      try {
        localStorage.setItem(SAVED_SPECS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const handleExportXlsx = async (mode: 'source' | 'comparison' | 'bundle') => {
    setExportingMode(mode);
    setExportError(null);
    try {
      const response = await fetch('/api/export/xlsx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ spec: activeSpec, mode }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || `XLSX export failed (HTTP ${response.status}).`);
      }
      const blob = await response.blob();
      const safeSlug = activeSpec.id.replace(/[^a-zA-Z0-9_-]/g, '_');
      triggerBrowserDownload(
        `${safeSlug}_${mode}.xlsx`,
        blob,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
    } catch (err: unknown) {
      setExportError(err instanceof Error ? err.message : 'XLSX export error.');
    } finally {
      setExportingMode(null);
    }
  };

  const handleSelectSpec = (spec: ScenarioSpecification) => {
    setActiveSpec(spec);
    setExportError(null);
  };

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Clean 240px Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:fixed lg:inset-y-0 bg-white border-r border-slate-200 z-20">
        <div className="h-14 px-5 flex items-center gap-2.5 border-b border-slate-200">
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            className="text-blue-700 shrink-0"
          >
            <rect x="3" y="3" width="8" height="8" rx="1.5" stroke="currentColor" strokeWidth="2" />
            <rect x="13" y="3" width="8" height="8" rx="1.5" stroke="currentColor" strokeWidth="2" />
            <rect x="3" y="13" width="8" height="8" rx="1.5" stroke="currentColor" strokeWidth="2" />
            <circle cx="17" cy="17" r="4" fill="currentColor" />
          </svg>
          <span className="font-display font-bold text-sm tracking-tight text-slate-900 whitespace-nowrap">
            {copy.brand}
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Main Navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Bottom Language Switcher & Compact Active Summary */}
        <div className="p-4 border-t border-slate-200 space-y-3">
          <div className="flex items-center p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setLang('th')}
              className={`flex-1 py-1 text-xs font-medium rounded-md transition-colors ${
                lang === 'th' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              ไทย
            </button>
            <button
              type="button"
              onClick={() => setLang('en')}
              className={`flex-1 py-1 text-xs font-medium rounded-md transition-colors ${
                lang === 'en' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              English
            </button>
          </div>

          <div className="text-xs space-y-0.5">
            <div className="font-medium text-slate-800 truncate">{simResult.spec.name}</div>
            <div className="text-slate-500 font-mono tabular-nums">
              {simResult.rows.length.toLocaleString()} rows · {simResult.spec.seed}
            </div>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative w-64 bg-white h-full border-r border-slate-200 flex flex-col z-50">
            <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200">
              <span className="font-display font-bold text-sm text-slate-900">{copy.brand}</span>
              <button
                type="button"
                aria-label="Close navigation"
                onClick={() => setMobileNavOpen(false)}
                className="p-1.5 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg ${
                      active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200">
              <div className="flex items-center p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setLang('th')}
                  className={`flex-1 py-1 text-xs font-medium rounded-md ${
                    lang === 'th' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  ไทย
                </button>
                <button
                  type="button"
                  onClick={() => setLang('en')}
                  className={`flex-1 py-1 text-xs font-medium rounded-md ${
                    lang === 'en' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  English
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 lg:pl-60 flex flex-col min-w-0">
        <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-6 sticky top-0 z-10">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open menu"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 -ml-1.5 text-slate-600 rounded-md"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 truncate">
              <span className="text-slate-400 hidden sm:inline whitespace-nowrap">{copy.brand}</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="font-semibold text-slate-900 truncate">
                {navItems.find((n) => n.id === activeTab)?.label}
              </span>
            </div>
          </div>

          <button
            type="button"
            disabled={exportingMode !== null}
            onClick={() => handleExportXlsx('bundle')}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            {exportingMode === 'bundle' ? copy.downloading : copy.topAction}
          </button>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-6xl w-full mx-auto">
          {exportError && (
            <div
              role="alert"
              className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 flex items-center justify-between"
            >
              <span>{exportError}</span>
              <button
                type="button"
                onClick={() => setExportError(null)}
                className="text-red-600 hover:text-red-900 font-medium ml-4"
              >
                Dismiss
              </button>
            </div>
          )}

          {activeTab === 'studio' && (
            <QuickStudioView
              lang={lang}
              result={simResult}
              aiStatus={aiStatus}
              exportingMode={exportingMode}
              onSelectSpec={handleSelectSpec}
              onSaveSpec={handleSaveSpec}
              onExportXlsx={handleExportXlsx}
              onNavigate={setActiveTab}
              onRefreshAiStatus={refreshAiStatus}
            />
          )}

          {activeTab === 'explorer' && (
            <DataExplorerView
              lang={lang}
              result={simResult}
              onUpdateSpec={handleSelectSpec}
            />
          )}

          {activeTab === 'ygg' && (
            <YggBenchmarkView
              lang={lang}
              result={simResult}
              onSelectSpec={handleSelectSpec}
              onExportXlsx={handleExportXlsx}
              exportingMode={exportingMode}
            />
          )}

          {activeTab === 'settings' && (
            <GovernanceTestsView
              lang={lang}
              result={simResult}
              savedSpecs={savedSpecs}
              aiStatus={aiStatus}
              onSelectSpec={(spec) => {
                handleSelectSpec(spec);
                setActiveTab('studio');
              }}
              onDeleteSavedSpec={handleDeleteSavedSpec}
              onRefreshAiStatus={refreshAiStatus}
            />
          )}
        </main>

        <footer className="px-4 sm:px-6 lg:px-8 py-4 border-t border-slate-200 text-xs text-slate-500 flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>{copy.footerLeft}</span>
          <span>{copy.footerRight}</span>
        </footer>
      </div>
    </div>
  );
}
