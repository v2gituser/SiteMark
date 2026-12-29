import { useCallback, useEffect, useRef, useState } from 'react';
import { emptyState } from './lib/storage.js';
import { createRepo } from './lib/db/repo.js';
import {
  getSession,
  isCloudConfigured,
  onAuthChange,
  signOut,
} from './lib/auth/authClient.js';
import { createSyncEngine } from './lib/sync/syncEngine.js';
import { createSupabaseAdapter } from './lib/sync/supabaseAdapter.js';
import { equipmentLabel, localDate, makeId } from './lib/format.js';
import { generateWorkLog } from './lib/extraction.js';
import { mergeBackup, replaceWithBackup } from './lib/backup.js';
import { AGENT_TOOLS, executeAgentTool } from './lib/agentEngine.js';
import { isAIRefinerConfigured, refineEntriesOnline } from './lib/aiRefiner.js';
import { buildWorkLogPdf, downloadPdf, sha256Hex, sharePdf } from './lib/pdf/pdfReport.js';
import { compressImage } from './lib/media.js';
import { createTranslator, getInitialLang, saveLang } from './lib/i18n.js';
import { isNativePlatform, saveNativeFile } from './lib/native/platform.js';
import HomeView from './components/HomeView.jsx';
import JobsView from './components/JobsView.jsx';
import WorkLogView from './components/WorkLogView.jsx';
import GalleryView from './components/GalleryView.jsx';
import ExportReportView from './components/ExportReportView.jsx';
import PartEditorDialog from './components/PartEditorDialog.jsx';
import NavDrawer from './components/NavDrawer.jsx';
import SettingsView from './components/SettingsView.jsx';
import WorkLogEditorView from './components/WorkLogEditorView.jsx';
import JobDetailsView from './components/JobDetailsView.jsx';
import RecycleBinView from './components/RecycleBinView.jsx';
import ConfirmDialog from './components/ConfirmDialog.jsx';
import { BrandLockup } from './components/BrandMark.jsx';

const AI_ENDPOINT_ENV = import.meta.env.VITE_AI_REFINE_ENDPOINT || '';
const SUPABASE_URL_ENV = import.meta.env.VITE_SUPABASE_URL || '';
const SUPABASE_ANON_ENV = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

const CONTRAST_KEY = 'sitemark-contrast';
const THEME_KEY = 'sitemark-theme';
const VALID_THEMES = [
  'ocean',
  'graphite',
  'emerald',
  'amber',
  'indigo',
  'crimson',
  'sage',
  'midnight',
  'obsidian',
  'forest',
];
const DARK_THEMES = new Set(['midnight', 'obsidian', 'forest']);
const PROFILES_KEY = 'sitemark-profiles';
const ACTIVE_PROFILE_KEY = 'sitemark-active-profile';
const OWNER_KEY = 'sitemark-owner';
const ORG_KEY = 'sitemark-org';

function loadProfiles(fallbackOwner = '') {
  try {
    const raw = window.localStorage.getItem(PROFILES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch (_) {
    // ignore corrupt localStorage
  }
  return [
    {
      id: 'default-personal',
      name: 'Personal',
      type: 'personal',
      org: '',
      owner: fallbackOwner || '',
    },
  ];
}

function loadPref(key, fallback) {
  try {
    const val = window.localStorage.getItem(key);
    return val !== null ? val : fallback;
  } catch (_) {
    return fallback;
  }
}

function savePref(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch (_) {
    // ignore storage quota/privacy errors
  }
}

function createEmptyJob() {
  return {
    id: makeId(),
    date: localDate(),
    created: new Date().toISOString(),
    customer: '',
    site: '',
    job_number: '',
    equipment: { id: '', brand: '', model: '', serial: '' },
  };
}

async function downloadJson(data, filename) {
  const text = JSON.stringify(data, null, 2);
  if (isNativePlatform()) {
    return saveNativeFile({ filename, text, title: filename });
  }
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function App() {
  const [lang, setLang] = useState(getInitialLang);
  const t = createTranslator(lang);

  const [highContrast, setHighContrast] = useState(
    () => loadPref(CONTRAST_KEY, 'normal') === 'high'
  );
  const [theme, setTheme] = useState(() => {
    const saved = loadPref(THEME_KEY, 'ocean');
    return VALID_THEMES.includes(saved) ? saved : 'ocean';
  });
  const [defaultOwner, setDefaultOwner] = useState(() => loadPref(OWNER_KEY, ''));
  const [profiles, setProfiles] = useState(() => loadProfiles(loadPref(OWNER_KEY, '')));
  const [activeProfileId, setActiveProfileId] = useState(() => {
    const saved = loadPref(ACTIVE_PROFILE_KEY, '');
    return saved || 'default-personal';
  });
  const [activeOrgId, setActiveOrgId] = useState(() => loadPref(ORG_KEY, '') || null);

  const [state, setState] = useState(emptyState);
  const stateRef = useRef(state);
  stateRef.current = state;
  const repoRef = useRef(null);
  const persistGenRef = useRef(0);
  const persistChainRef = useRef(Promise.resolve());
  const syncEngineRef = useRef(null);
  const cloudConfigured = isCloudConfigured();
  const [session, setSession] = useState(null);
  const [syncStatus, setSyncStatus] = useState({ state: 'signed_out', pending: 0 });
  const [view, setView] = useState('home');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [highlightedRecordId, setHighlightedRecordId] = useState(null);
  const [editingRecord, setEditingRecord] = useState(null);
  const [editorInitialMode, setEditorInitialMode] = useState(null);
  const [editorInitialPhoto, setEditorInitialPhoto] = useState(null);
  const [gpsEnabled, setGpsEnabled] = useState(false);
  const [editingPart, setEditingPart] = useState(null);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [snackbar, setSnackbar] = useState(null);
  const [pdfHistory, setPdfHistory] = useState([]);
  const snackbarTimerRef = useRef(null);

  const refreshPdfHistory = useCallback(async () => {
    if (!repoRef.current?.listReports) return;
    try {
      const rows = await repoRef.current.listReports();
      setPdfHistory(rows);
    } catch (_) {
      // ignore
    }
  }, []);

  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  const aiConfig = {
    endpoint: AI_ENDPOINT_ENV,
    supabaseUrl: SUPABASE_URL_ENV,
    supabaseAnonKey: SUPABASE_ANON_ENV,
    accessToken: session?.access_token || '',
  };
  const aiConfigured = isAIRefinerConfigured(aiConfig);

  const showToast = useCallback((message, opts = {}) => {
    clearTimeout(snackbarTimerRef.current);
    setSnackbar({
      message,
      variant: opts.variant || 'info',
      undoRecord: opts.undoRecord || null,
    });
    snackbarTimerRef.current = setTimeout(() => {
      setSnackbar(null);
    }, opts.duration || 4000);
  }, []);

  useEffect(() => () => clearTimeout(snackbarTimerRef.current), []);

  const handleSelectLang = (next) => {
    if (next !== 'zh' && next !== 'en') return;
    setLang(next);
    saveLang(next);
    document.documentElement.lang = next === 'zh' ? 'zh-CN' : 'en';
  };

  const handleToggleHighContrast = (enabled) => {
    setHighContrast(enabled);
    savePref(CONTRAST_KEY, enabled ? 'high' : 'normal');
  };

  const handleSelectTheme = (next) => {
    if (!VALID_THEMES.includes(next)) return;
    setTheme(next);
    savePref(THEME_KEY, next);
  };

  const handleChangeDefaultOwner = (value) => {
    setDefaultOwner(value);
    savePref(OWNER_KEY, value);
    setProfiles((prev) => {
      const next = prev.map((p) => (p.id === activeProfileId ? { ...p, owner: value } : p));
      savePref(PROFILES_KEY, JSON.stringify(next));
      return next;
    });
  };

  const handleSelectProfile = (id) => {
    const found = profiles.find((p) => p.id === id);
    if (!found) return;
    setActiveProfileId(id);
    savePref(ACTIVE_PROFILE_KEY, id);
    setDefaultOwner(found.owner || '');
    savePref(OWNER_KEY, found.owner || '');
  };

  const handleAddProfile = ({ name, type, org, owner }) => {
    const trimmed = String(name || '').trim();
    if (!trimmed) return;
    const created = {
      id: makeId(),
      name: trimmed,
      type: type === 'company' || type === 'job' ? type : 'personal',
      org: String(org || '').trim(),
      owner: String(owner || '').trim(),
    };
    const next = [...profiles, created];
    setProfiles(next);
    savePref(PROFILES_KEY, JSON.stringify(next));
    setActiveProfileId(created.id);
    savePref(ACTIVE_PROFILE_KEY, created.id);
    setDefaultOwner(created.owner);
    savePref(OWNER_KEY, created.owner);
  };

  const handleDeleteProfile = (id) => {
    if (profiles.length <= 1) return;
    const next = profiles.filter((p) => p.id !== id);
    setProfiles(next);
    savePref(PROFILES_KEY, JSON.stringify(next));
    if (activeProfileId === id) {
      const fallback = next[0];
      setActiveProfileId(fallback.id);
      savePref(ACTIVE_PROFILE_KEY, fallback.id);
      setDefaultOwner(fallback.owner || '');
      savePref(OWNER_KEY, fallback.owner || '');
    }
  };

  const handleSelectOrg = (orgId) => {
    const next = orgId || null;
    setActiveOrgId(next);
    savePref(ORG_KEY, next || '');
  };

  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    document.title = t('appTitle');
  }, [lang, t]);

  useEffect(() => {
    document.documentElement.dataset.contrast = highContrast ? 'high' : 'normal';
  }, [highContrast]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    // Sync Capacitor status bar icons when switching between light and dark themes
    if (isNativePlatform() && window.Capacitor?.Plugins?.SystemBars?.setStyle) {
      window.Capacitor.Plugins.SystemBars.setStyle({
        style: DARK_THEMES.has(theme) ? 'DARK' : 'LIGHT',
      }).catch(() => {});
    }
  }, [theme]);

  // Android hardware / gesture Back button: dismiss top-most overlay or return to Jobs before exiting.
  const backInterceptorRef = useRef(null);
  const registerBackHandler = useCallback((fn) => {
    backInterceptorRef.current = fn;
    return () => {
      if (backInterceptorRef.current === fn) backInterceptorRef.current = null;
    };
  }, []);

  const navStateRef = useRef({});
  navStateRef.current = { confirmDialog, editingPart, editingRecord, drawerOpen, view };
  useEffect(() => {
    if (!isNativePlatform()) return undefined;
    let handle = null;
    let active = true;
    import('@capacitor/app').then(({ App: CapApp }) => {
      if (!active) return;
      CapApp.addListener('backButton', () => {
        const cur = navStateRef.current;
        if (cur.confirmDialog) {
          setConfirmDialog(null);
        } else if (cur.editingPart) {
          setEditingPart(null);
        } else if (cur.editingRecord) {
          setEditingRecord(null);
        } else if (cur.drawerOpen) {
          setDrawerOpen(false);
        } else if (backInterceptorRef.current?.()) {
          return;
        } else if (cur.view !== 'home') {
          setView('home');
        } else {
          CapApp.exitApp();
        }
      }).then((listener) => {
        if (active) handle = listener;
        else listener.remove();
      });
    });
    return () => {
      active = false;
      handle?.remove();
    };
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [view]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    let active = true;
    createRepo()
      .then(async (repo) => {
        if (!active) return;
        repoRef.current = repo;
        const loaded = await repo.loadSnapshot();
        if (!active) return;
        const picked =
          loaded.jobs.find((j) => j.id === loaded.currentJobId) ||
          loaded.jobs.find((j) => j.date === localDate()) ||
          loaded.jobs
            .slice()
            .sort((a, b) => (b.created || '').localeCompare(a.created || ''))[0] ||
          null;
        setState({
          ...loaded,
          currentJobId: picked?.id || null,
        });
        repo
          .listReports()
          .then((rows) => {
            if (active) setPdfHistory(rows);
          })
          .catch(() => {});
      })
      .catch((err) => {
        if (!active) return;
        setStorageUnavailable(true);
        setSaveError(`${t('storageUnavailable')}: ${err.message}${t('recordsInMemory')}`);
      });
    return () => {
      active = false;
    };
  }, []);

  // Optional cloud auth & background sync (inert when Supabase is not configured)
  useEffect(() => {
    if (!cloudConfigured) return;
    let unsub = () => {};
    let active = true;
    getSession()
      .then((s) => {
        if (active) setSession(s);
      })
      .catch(() => {});
    onAuthChange((s) => {
      if (active) setSession(s);
    })
      .then((fn) => {
        unsub = fn;
      })
      .catch(() => {});
    return () => {
      active = false;
      unsub();
    };
  }, [cloudConfigured]);

  useEffect(() => {
    if (!cloudConfigured || !session || !repoRef.current) {
      syncEngineRef.current?.stop();
      syncEngineRef.current = null;
      return;
    }
    const engine = createSyncEngine({
      repo: repoRef.current,
      adapter: createSupabaseAdapter(),
      onRetryPendingPdf: async () => {
        if (!repoRef.current?.listPendingPdfReports) return;
        const pendingReports = await repoRef.current.listPendingPdfReports();
        for (const rep of pendingReports) {
          try {
            const jobRecords = stateRef.current.records.filter(
              (r) => r.job_id === rep.job_id
            );
            const pdfBytes = await buildWorkLogPdf({
              job: rep.log?.job || stateRef.current.jobs.find((j) => j.id === rep.job_id),
              records: jobRecords,
              log: rep.log,
              lang: rep.lang || lang,
              watermark: rep.watermark ?? stateRef.current.watermark,
            });
            const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
            const hash = await sha256Hex(pdfBytes);
            await repoRef.current.attachReportPdf(rep.id, pdfBlob, hash);
          } catch (_) {
            // keep pdf_pending for next retry tick
          }
        }
      },
      onStatus: async (status) => {
        setSyncStatus(status);
        if (status.state === 'idle' && status.pulled > 0 && repoRef.current) {
          const genAtStart = persistGenRef.current;
          try {
            const refreshed = await repoRef.current.loadSnapshot();
            if (persistGenRef.current !== genAtStart) return;
            const merged = {
              ...refreshed,
              currentJobId: refreshed.currentJobId || stateRef.current.currentJobId,
            };
            stateRef.current = merged;
            setState(merged);
          } catch (_) {
            // keep current UI state if refresh fails
          }
        }
      },
    });
    syncEngineRef.current = engine;
    engine.start();
    return () => {
      engine.stop();
      syncEngineRef.current = null;
    };
  }, [cloudConfigured, session]);

  const persist = useCallback(
    (nextState) => {
      persistGenRef.current += 1;
      stateRef.current = nextState;
      setState(nextState);
      const run = persistChainRef.current
        .catch(() => {})
        .then(async () => {
          try {
            if (!repoRef.current) {
              repoRef.current = await createRepo();
            }
            await repoRef.current.saveSnapshot(nextState);
            setPending(false);
            setStorageUnavailable(false);
            setSaveError('');
            if (syncEngineRef.current) {
              syncEngineRef.current.syncOnce();
            }
            return true;
          } catch (err) {
            setPending(true);
            setStorageUnavailable(true);
            setSaveError(`${t('saveFailed')}: ${err.message}`);
            return false;
          }
        });
      persistChainRef.current = run;
      return run;
    },
    [t]
  );

  // Live Browser Agent Bridge: lets browser-capable AI agents (Playwright,
  // Claude in Chrome, AutoGPT browser plugins) operate SiteMark directly.
  useEffect(() => {
    const validViews = new Set([
      'home',
      'jobs',
      'worklog',
      'gallery',
      'jobDetails',
      'export',
      'trash',
      'settings',
      'editor',
    ]);
    window.SiteMarkAgent = {
      version: '0.1.0',
      tools: AGENT_TOOLS,
      async call(toolName, args = {}) {
        const { state: nextState, result, mutated } = executeAgentTool(
          stateRef.current,
          toolName,
          args
        );
        if (mutated) {
          const ok = await persist(nextState);
          if (!ok) {
            throw new Error('Failed to persist SiteMark state to IndexedDB');
          }
        }
        return result;
      },
      navigate(nextView) {
        if (!validViews.has(nextView)) {
          throw new Error(`Invalid view: ${nextView}`);
        }
        setView(nextView);
        return { view: nextView };
      },
      setLanguage(nextLang) {
        if (nextLang !== 'en' && nextLang !== 'zh') {
          throw new Error('Language must be "en" or "zh"');
        }
        setLang(nextLang);
        saveLang(nextLang);
        document.documentElement.lang = nextLang === 'zh' ? 'zh-CN' : 'en';
        return { lang: nextLang };
      },
    };
    return () => {
      delete window.SiteMarkAgent;
    };
  }, [persist]);

  // Background AI refinement: runs automatically when online and an endpoint is configured
  useEffect(() => {
    if (!isOnline || !aiConfigured) return;
    const queued = state.records.filter(
      (r) => r.ai_status === 'queued' && (r.text || '').trim()
    );
    if (queued.length === 0) return;

    let cancelled = false;
    const controller = new AbortController();
    const queuedIds = new Set(queued.map((r) => r.id));
    const sentTextById = new Map(queued.map((r) => [r.id, r.text]));

    setState((prev) => ({
      ...prev,
      records: prev.records.map((r) =>
        queuedIds.has(r.id) ? { ...r, ai_status: 'refining' } : r
      ),
    }));

    refineEntriesOnline(queued, { ...aiConfig, signal: controller.signal })
      .then((refinedList) => {
        if (cancelled || !refinedList) return;
        const byId = new Map(refinedList.map((item) => [item.id, item]));
        const cur = stateRef.current;
        let touched = false;
        const nextRecords = cur.records.map((r) => {
          if (!queuedIds.has(r.id)) return r;
          // Do not apply a stale refinement if the user edited the note while in flight
          if (r.text !== sentTextById.get(r.id)) return r;
          touched = true;
          const hit = byId.get(r.id);
          if (!hit) {
            return { ...r, ai_status: 'local' };
          }
          return {
            ...r,
            ai_status: 'refined',
            ai_refined_text: hit.text || null,
          };
        });
        if (touched) {
          persist({ ...cur, records: nextRecords });
        }
      })
      .catch((err) => {
        if (cancelled || err?.name === 'AbortError') return;
        const cur = stateRef.current;
        let touched = false;
        const nextRecords = cur.records.map((r) => {
          if (!queuedIds.has(r.id)) return r;
          if (r.text !== sentTextById.get(r.id)) return r;
          touched = true;
          return { ...r, ai_status: 'error' };
        });
        if (touched) {
          persist({ ...cur, records: nextRecords });
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [isOnline, aiConfigured, state.records]);

  const currentJob = state.jobs.find((j) => j.id === state.currentJobId) || null;
  const currentRecords = state.records.filter((r) => r.job_id === currentJob?.id);

  const currentJobSubtitle = currentJob
    ? [currentJob.customer, currentJob.site, equipmentLabel(currentJob.equipment)]
        .filter(Boolean)
        .join(' · ') || currentJob.date
    : t('noJobSelectedHint');

  const handleNewJob = () => {
    const job = { ...createEmptyJob(), org_id: activeOrgId };
    persist({
      ...state,
      jobs: [...state.jobs, job],
      currentJobId: job.id,
      log: null,
    });
    setView('worklog');
  };

  const handleStartWorkLog = () => {
    let job = currentJob || state.jobs.find((j) => j.date === localDate());
    let jobs = state.jobs;
    if (!job) {
      job = createEmptyJob();
      jobs = [...jobs, job];
    }
    persist({ ...state, jobs, currentJobId: job.id });
    setView('worklog');
  };

  const handleSwitchJobOnHome = (jobId) => {
    const found = state.jobs.find((j) => j.id === jobId);
    if (!found) return;
    persist({
      ...state,
      currentJobId: jobId,
      log: state.log?.job_id === jobId ? state.log : null,
    });
    const title =
      [found.customer, found.site, equipmentLabel(found.equipment)]
        .filter(Boolean)
        .join(' · ') || found.date;
    showToast(t('launcherSwitchedJobToast', { title }), { variant: 'info', duration: 2200 });
  };

  const handleSelectProfileFromHome = (id) => {
    const found = profiles.find((p) => p.id === id);
    if (!found) return;
    handleSelectProfile(id);
    showToast(t('launcherSwitchedProfileToast', { name: found.name }), {
      variant: 'info',
      duration: 2200,
    });
  };

  const handleSelectJob = (jobId) => {
    persist({
      ...state,
      currentJobId: jobId,
      log: state.log?.job_id === jobId ? state.log : null,
    });
    setView('worklog');
  };

  const applyJobMeta = (job, meta) => ({
    ...job,
    customer: meta.customer.trim(),
    site: meta.site.trim(),
    job_number: meta.jobNumber.trim(),
    equipment: {
      ...job.equipment,
      id: meta.equipmentId.trim(),
      brand: meta.brand.trim(),
      model: meta.model.trim(),
      serial: meta.serial.trim(),
    },
  });

  const handleSaveJobMeta = (meta) => {
    if (!currentJob) return;
    const updatedJob = applyJobMeta(currentJob, meta);
    persist({
      ...state,
      jobs: state.jobs.map((j) => (j.id === updatedJob.id ? updatedJob : j)),
      log: null,
    });
    navigator.vibrate?.(25);
    showToast(t('detailsSavedMsg'), { variant: 'success' });
  };

  const handleSaveEntry = async ({
    id,
    text,
    image,
    audio,
    gps,
    tags,
    watermark_enabled,
    watermark_text,
  }) => {
    let job = currentJob || state.jobs.find((j) => j.date === localDate());
    let jobs = state.jobs;
    if (!job) {
      job = createEmptyJob();
      jobs = [...jobs, job];
    }

    if (id) {
      const nextRecords = state.records.map((r) =>
        r.id === id
          ? {
              ...r,
              text,
              image,
              audio,
              gps,
              tags,
              watermark_enabled,
              watermark_text,
              ai_status: aiConfigured && text.trim() ? 'queued' : 'local',
              ai_refined_text: r.text === text ? r.ai_refined_text || null : null,
            }
          : r
      );
      const ok = await persist({
        ...state,
        jobs,
        records: nextRecords,
        currentJobId: job.id,
        log: null,
      });
      if (ok) {
        setEditingRecord(null);
        setEditorInitialMode(null);
        setEditorInitialPhoto(null);
        setView('worklog');
        navigator.vibrate?.(30);
        showToast(isOnline ? t('savedLocallyToast') : t('savedOfflineToast'), {
          variant: 'success',
        });
      }
      return ok;
    }

    const rec = {
      id: makeId(),
      source_id: `src-${makeId()}`,
      job_id: job.id,
      org_id: job.org_id || activeOrgId || null,
      customer: job.customer,
      site: job.site,
      equipment_id: job.equipment.id,
      equipment: { ...job.equipment },
      time: new Date().toISOString(),
      text,
      image,
      audio,
      gps,
      tags,
      watermark_enabled,
      watermark_text,
      ai_status: aiConfigured && text.trim() ? 'queued' : 'local',
    };

    const ok = await persist({
      ...state,
      jobs,
      records: [...state.records, rec],
      currentJobId: job.id,
      log: null,
    });
    if (ok) {
      setEditingRecord(null);
      setEditorInitialMode(null);
      setEditorInitialPhoto(null);
      setView('worklog');
      navigator.vibrate?.(30);
      showToast(isOnline ? t('savedLocallyToast') : t('savedOfflineToast'), {
        variant: 'success',
      });
    }
    return ok;
  };

  const handleNewEntry = (opts = null) => {
    const mode = typeof opts === 'string' ? opts : opts?.mode || null;
    const photoFile = typeof opts === 'object' && opts !== null ? opts.photoFile || null : null;
    setEditingRecord(null);
    setEditorInitialMode(mode);
    setEditorInitialPhoto(photoFile);
    setView('editor');
  };

  const handleEditRecord = (recordId) => {
    const rec = state.records.find((r) => r.id === recordId);
    if (!rec) return;
    setEditorInitialMode(null);
    setEditorInitialPhoto(null);
    setEditingRecord(rec);
    setView('editor');
  };

  const handleDeleteRecord = (recordId) => {
    const deleted = state.records.find((r) => r.id === recordId);
    if (!deleted) return;
    setConfirmDialog({
      title: t('deleteBtn'),
      message: t('confirmDeleteEntry'),
      confirmLabel: t('deleteBtn'),
      danger: true,
      onConfirm: () => {
        const trashedItem = { ...deleted, deleted_at: new Date().toISOString() };
        persist({
          ...state,
          records: state.records.filter((r) => r.id !== recordId),
          trash: [trashedItem, ...(state.trash || [])],
          log: null,
        });
        setEditingRecord(null);
        setView('worklog');
        showToast(t('deletedToast'), {
          variant: 'info',
          undoRecord: trashedItem,
          duration: 5000,
        });
      },
    });
  };

  const handleRestoreFromTrash = (recordId) => {
    const item = (state.trash || []).find((r) => r.id === recordId);
    if (!item) return;
    const { deleted_at, ...restored } = item;
    let jobs = state.jobs;
    let currentJobId = state.currentJobId;
    if (!jobs.some((j) => j.id === restored.job_id)) {
      const recreatedJob = {
        id: restored.job_id || makeId(),
        date: localDate(restored.time),
        created: new Date().toISOString(),
        customer: restored.customer || '',
        site: restored.site || '',
        job_number: '',
        equipment: restored.equipment || {
          id: restored.equipment_id || '',
          brand: '',
          model: '',
          serial: '',
        },
      };
      restored.job_id = recreatedJob.id;
      jobs = [...jobs, recreatedJob];
      if (!currentJobId) currentJobId = recreatedJob.id;
    }
    persist({
      ...state,
      jobs,
      records: [...state.records, restored],
      trash: (state.trash || []).filter((r) => r.id !== recordId),
      currentJobId,
      log: null,
    });
    navigator.vibrate?.(25);
    showToast(t('restoredToast'), { variant: 'success' });
  };

  const handleDeleteForever = (recordId) => {
    persist({
      ...state,
      trash: (state.trash || []).filter((r) => r.id !== recordId),
    });
  };

  const handleEmptyBin = () => {
    persist({
      ...state,
      trash: [],
    });
  };

  const handleUndoDelete = () => {
    if (!snackbar?.undoRecord) return;
    const targetId = snackbar.undoRecord.id;
    clearTimeout(snackbarTimerRef.current);
    setSnackbar(null);
    handleRestoreFromTrash(targetId);
  };

  const handleGenerate = () => {
    if (!currentJob) return;
    const log = generateWorkLog(currentRecords);
    log.job_id = currentJob.id;
    log.job = { ...currentJob, equipment: { ...currentJob.equipment } };
    persist({ ...state, log });
  };

  const handleRecordPdfExport = useCallback(
    async ({ job, filename, bytes, entryCount = 0 }) => {
      try {
        if (!repoRef.current) {
          repoRef.current = await createRepo();
        }
        const pdfBlob = new Blob([bytes], { type: 'application/pdf' });
        const jobTitle = job
          ? [job.date, job.customer, job.site, equipmentLabel(job.equipment)]
              .filter(Boolean)
              .join(' · ') || job.date
          : '';
        await repoRef.current.saveLocalPdfLog({
          job_id: job?.id || null,
          job_title: jobTitle,
          filename,
          pdf_blob: pdfBlob,
          entry_count: entryCount,
        });
        await refreshPdfHistory();
      } catch (_) {
        // non-fatal history log
      }
    },
    [refreshPdfHistory]
  );

  const handleDownloadHistoryPdf = async (item) => {
    if (!item?.pdf_blob) return;
    const bytes = new Uint8Array(await item.pdf_blob.arrayBuffer());
    await downloadPdf(bytes, item.filename || 'sitemark-report.pdf');
  };

  const handleShareHistoryPdf = async (item) => {
    if (!item?.pdf_blob) return;
    const bytes = new Uint8Array(await item.pdf_blob.arrayBuffer());
    await sharePdf(bytes, item.filename || 'sitemark-report.pdf');
  };

  const handleDeleteHistoryPdf = async (id) => {
    if (!repoRef.current?.deleteLocalPdfLog) return;
    await repoRef.current.deleteLocalPdfLog(id);
    await refreshPdfHistory();
  };

  const handleImportGalleryPhotos = async (files) => {
    if (!files?.length) return;
    if (files.length === 1) {
      handleNewEntry({ mode: 'photo', photoFile: files[0] });
      return;
    }
    let job = currentJob || state.jobs.find((j) => j.date === localDate());
    let jobs = state.jobs;
    if (!job) {
      job = {
        id: makeId(),
        date: localDate(),
        created: new Date().toISOString(),
        org_id: activeOrgId || null,
        customer: '',
        site: '',
        job_number: '',
        equipment: { id: '', name: '', brand: '', model: '', serial: '' },
      };
      jobs = [...jobs, job];
    }
    const createdRecords = [];
    for (const file of files) {
      try {
        const image = await compressImage(file, lang);
        if (!image) continue;
        createdRecords.push({
          id: makeId(),
          source_id: `src-${makeId()}`,
          job_id: job.id,
          org_id: job.org_id || activeOrgId || null,
          customer: job.customer,
          site: job.site,
          equipment_id: job.equipment?.id || '',
          equipment: { ...(job.equipment || {}) },
          time: new Date().toISOString(),
          text: '',
          image,
          audio: null,
          gps: null,
          tags: [],
          watermark_enabled: Boolean(state.watermark?.enabled ?? true),
          watermark_text: state.watermark?.customText || '',
          ai_status: 'local',
        });
      } catch (err) {
        showToast(err.message || t('saveFailed'), { variant: 'error' });
      }
    }
    if (!createdRecords.length) return;
    const ok = await persist({
      ...state,
      jobs,
      records: [...state.records, ...createdRecords],
      currentJobId: job.id,
      log: null,
    });
    if (ok) {
      showToast(t('galleryImportedToast', { count: createdRecords.length }), {
        variant: 'success',
      });
    }
  };

  const handleConfirm = async (confirmedBy) => {
    if (!state.log || state.log.needs_confirmation.length || pending || storageUnavailable) {
      return;
    }
    const nextLog = {
      ...state.log,
      confirmed_at: new Date().toISOString(),
      confirmed_by: confirmedBy,
    };
    const ok = await persist({ ...state, log: nextLog });
    if (!ok) {
      setState((prev) => {
        if (!prev.log) return prev;
        const copy = { ...prev.log };
        delete copy.confirmed_at;
        return { ...prev, log: copy };
      });
    } else {
      if (repoRef.current && nextLog.job_id) {
        const jobRecords = state.records.filter((r) => r.job_id === nextLog.job_id);
        const orgId = currentJob?.org_id || activeOrgId || null;
        buildWorkLogPdf({
          job: nextLog.job || currentJob,
          records: jobRecords,
          log: nextLog,
          lang,
          watermark: state.watermark,
        })
          .then(async (pdfBytes) => {
            const pdfBlob = new Blob([pdfBytes], { type: 'application/pdf' });
            const hash = await sha256Hex(pdfBytes);
            await repoRef.current.saveReportVersion({
              job_id: nextLog.job_id,
              org_id: orgId,
              log: nextLog,
              pdf_blob: pdfBlob,
              sha256: hash,
            });
            await refreshPdfHistory();
            syncEngineRef.current?.syncOnce();
          })
          .catch((err) => {
            showToast(`${t('pdfErrorMsg')}: ${err?.message || ''}`, { variant: 'error' });
            // Defer cloud sync until PDF generation succeeds so we never upload a null-PDF version
            repoRef.current
              ?.saveReportVersion({
                job_id: nextLog.job_id,
                org_id: orgId,
                log: nextLog,
                pdf_blob: null,
                deferSync: true,
                pdf_pending: true,
                lang,
                watermark: state.watermark,
              })
              .catch(() => {});
          });
      }
      navigator.vibrate?.(30);
    }
  };

  const handleResolveItem = (index, action, payload) => {
    if (!state.log) return;
    const nextLog = structuredClone(state.log);
    const item = nextLog.needs_confirmation[index];
    if (!item) return;

    const findTarget = () => {
      const values = nextLog.equipment.flatMap((e) => e[item.field] || []);
      return (
        values.find((x) => x.entry_id === item.target_id) ||
        (!item.target_id
          ? values.find((x) => item.source_ids?.some((s) => x.source_ids.includes(s)))
          : null)
      );
    };

    const target = findTarget();
    if (action === 'delete') {
      for (const e of nextLog.equipment) {
        e[item.field] = (e[item.field] || []).filter((x) => x !== target);
      }
    } else if (action === 'edit' && target) {
      if (item.field === 'readings') {
        target.unit = payload.unit;
        target.status = 'ok';
      } else {
        target.qty = payload.qty;
        target.model = payload.model;
        target.quantity_basis = 'technician_confirmed';
        delete target.quantity_note;
        delete target.quantity_note_key;
      }
    } else if (target) {
      target.status = 'confirmed';
      target.confirmed_unknown = true;
    }

    nextLog.needs_confirmation.splice(index, 1);
    nextLog.audit = nextLog.audit || [];
    nextLog.audit.push({
      action,
      time: new Date().toISOString(),
      item: item.text,
      target_id: item.target_id,
    });
    delete nextLog.confirmed_at;
    persist({ ...state, log: nextLog });
  };

  const handleSavePartEdit = (entryId, qty, model) => {
    if (!state.log) return;
    const nextLog = structuredClone(state.log);
    const part = nextLog.equipment
      .flatMap((e) => e.parts_used)
      .find((x) => x.entry_id === entryId);
    if (part) {
      part.qty = qty;
      part.model = model;
      part.quantity_basis = 'technician_confirmed';
      delete part.quantity_note;
      delete part.quantity_note_key;
    }
    nextLog.needs_confirmation = nextLog.needs_confirmation.filter(
      (x) => x.target_id !== entryId
    );
    nextLog.audit = nextLog.audit || [];
    nextLog.audit.push({
      action: 'edit',
      target_id: entryId,
      time: new Date().toISOString(),
      item: part?.name || '',
    });
    delete nextLog.confirmed_at;
    setEditingPart(null);
    persist({ ...state, log: nextLog });
  };

  const handleJumpToSource = (recordId) => {
    setView('worklog');
    setHighlightedRecordId(recordId);
    setTimeout(() => setHighlightedRecordId(null), 3500);
  };

  const handleDownloadReport = () => {
    if (!state.log?.confirmed_at || state.log.needs_confirmation.length || pending || storageUnavailable) {
      return;
    }
    downloadJson(state.log, 'work-log-report.json');
  };

  const handleDownloadBackup = () => {
    downloadJson(
      {
        jobs: state.jobs,
        records: state.records,
        trash: state.trash || [],
        log: state.log,
        settings: {
          watermark: state.watermark || null,
          currentJobId: state.currentJobId,
        },
      },
      'sitemark-backup.json'
    );
  };

  const handleRestoreBackup = async (backup, mode) => {
    const result =
      mode === 'replace'
        ? replaceWithBackup(backup)
        : mergeBackup(state, backup);
    const ok = await persist(result.state);
    return { ...result, ok };
  };

  const handleShare = () => {
    if (!state.log?.confirmed_at || state.log.needs_confirmation.length || pending || storageUnavailable) {
      return;
    }
    const text = [
      state.log.summary_count != null
        ? t('localSummary', { count: state.log.summary_count })
        : state.log.summary,
      ...state.log.open_issues.map((x) => x.text),
      ...state.log.follow_ups.map((x) => x.text),
      ...state.log.safety.map((x) => x.text),
    ].join('\n');
    if (navigator.share) {
      navigator.share({ text }).catch(() => {});
    } else {
      window.prompt(t('sharePrompt'), text);
    }
  };

  const handleChangeWatermark = (watermark) => {
    persist({ ...state, watermark });
  };

  const loadSampleNow = () => {
    const job = {
      id: 'sample',
      date: localDate(),
      created: new Date().toISOString(),
      customer: lang === 'zh' ? '华东制造' : 'East Manufacturing',
      site: 'Line 2',
      job_number: '',
      equipment: { id: 'PUMP-01', brand: '', model: '', serial: '' },
    };
    const texts =
      lang === 'zh'
        ? ['压力 4.2 bar 正常', '换了 bearing 6205 两个，遗留漏油，待订密封件']
        : ['pressure 4.2 bar normal', 'replaced bearing 6205 2 pcs, oil leak, follow up seal'];
    const records = texts.map((text, i) => ({
      id: `r${i}`,
      source_id: `src-r${i}`,
      job_id: job.id,
      customer: job.customer,
      site: job.site,
      equipment_id: job.equipment.id,
      equipment: { ...job.equipment },
      time: new Date().toISOString(),
      text,
      tags: i ? ['零件', '故障'] : ['读数'],
      image: null,
      ai_status: 'local',
    }));
    persist({
      ...state,
      jobs: [job],
      records,
      currentJobId: job.id,
      log: null,
    });
    setView('worklog');
  };

  const handleLoadSample = () => {
    if (state.records.length > 0) {
      setConfirmDialog({
        title: t('loadSampleBtn'),
        message: t('confirmReplaceSample'),
        confirmLabel: t('loadSampleBtn'),
        danger: true,
        onConfirm: loadSampleNow,
      });
      return;
    }
    loadSampleNow();
  };

  const handleDeleteJob = (jobId) => {
    const now = new Date().toISOString();
    const removedRecords = state.records
      .filter((r) => r.job_id === jobId)
      .map((r) => ({ ...r, deleted_at: now }));
    const remainingJobs = state.jobs.filter((j) => j.id !== jobId);
    const remainingRecords = state.records.filter((r) => r.job_id !== jobId);
    const nextJobId =
      state.currentJobId === jobId
        ? remainingJobs[0]?.id || null
        : state.currentJobId;
    persist({
      ...state,
      jobs: remainingJobs,
      records: remainingRecords,
      trash: [...removedRecords, ...(state.trash || [])],
      currentJobId: nextJobId,
      log: state.log?.job_id === jobId ? null : state.log,
    });
    setView('jobs');
    showToast(t('jobDeletedToast'), { variant: 'info' });
  };

  const handleClearData = () => {
    persist(emptyState());
    setView('jobs');
  };

  const handleSignOut = async () => {
    const unsynced = repoRef.current ? await repoRef.current.countOutbox().catch(() => 0) : 0;
    const doSignOut = async () => {
      await signOut();
      setSession(null);
      setSyncStatus({ state: 'signed_out', pending: unsynced });
    };
    if (unsynced > 0) {
      setConfirmDialog({
        title: t('signOutBtn'),
        message: t('signOutUnsyncedWarn', { count: unsynced }),
        confirmLabel: t('signOutBtn'),
        danger: false,
        onConfirm: doSignOut,
      });
      return;
    }
    await doSignOut();
  };

  const syncChipLabel =
    !cloudConfigured || !session
      ? null
      : syncStatus.state === 'syncing'
        ? t('syncSyncing')
        : syncStatus.state === 'error'
          ? t('syncError')
          : syncStatus.state === 'offline'
            ? t('syncOffline')
            : syncStatus.pending > 0
              ? t('syncPending', { count: syncStatus.pending })
              : t('syncIdle');

  const tabs = [
    [
      'jobs',
      t('tabJobs'),
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 7h6l2 2h10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
      </svg>,
    ],
    [
      'worklog',
      t('tabWorkLog'),
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
      </svg>,
    ],
    [
      'gallery',
      t('tabGallery'),
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="3" />
        <circle cx="8.5" cy="8.5" r="1.5" />
        <polyline points="21 15 16 10 5 21" />
      </svg>,
    ],
    [
      'export',
      t('tabExport'),
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
      </svg>,
    ],
  ];

  const bottomTabs = [
    [
      'home',
      t('navHome'),
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1v-9.5z" />
      </svg>,
    ],
    [
      'jobs',
      t('tabJobsShort'),
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 7h6l2 2h10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
      </svg>,
    ],
    [
      'worklog',
      t('tabWorkLogShort'),
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </svg>,
    ],
    [
      'gallery',
      t('tabGalleryShort'),
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="3" />
        <circle cx="8.5" cy="8.5" r="1.5" />
        <polyline points="21 15 16 10 5 21" />
      </svg>,
    ],
    [
      'export',
      t('tabExportShort'),
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
      </svg>,
    ],
  ];

  const activeProfile =
    profiles.find((p) => p.id === activeProfileId) || profiles[0] || null;

  // Dedicated full-screen Editor hides global Top App Bar and Bottom Nav
  if (view === 'editor') {
    return (
      <>
        <WorkLogEditorView
          initialRecord={editingRecord}
          initialMode={editorInitialMode}
          initialPhotoFile={editorInitialPhoto}
          currentJob={currentJob}
          watermark={state.watermark}
          lang={lang}
          gpsEnabled={gpsEnabled}
          saveError={saveError}
          onSave={handleSaveEntry}
          onDelete={handleDeleteRecord}
          onRequestConfirm={setConfirmDialog}
          onCancel={() => {
            setEditingRecord(null);
            setEditorInitialMode(null);
            setEditorInitialPhoto(null);
            setView('worklog');
          }}
        />
        <ConfirmDialog
          dialog={confirmDialog}
          lang={lang}
          onClose={() => setConfirmDialog(null)}
        />
      </>
    );
  }

  const isHome = view === 'home';

  const activeViewTitle =
    view === 'jobs'
      ? t('tabJobs')
      : view === 'worklog'
        ? t('tabWorkLog')
        : view === 'gallery'
          ? t('tabGallery')
          : view === 'export'
            ? t('tabExport')
            : view === 'settings'
              ? t('settingsTitle')
              : view === 'trash'
                ? t('recycleBinTitle')
                : view === 'jobDetails'
                  ? t('jobDetailsTitle')
                  : t('appTitle');

  const topStatusText = syncChipLabel || (isOnline ? t('online') : t('offline'));

  return (
    <>
      {!isHome && (
        <header className="top-app-bar">
          <button
            type="button"
            className="icon-btn"
            aria-label={t('menuLabel')}
            onClick={() => setDrawerOpen(true)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
          <div className="header-context">
            <h1 className="header-page-title">{activeViewTitle}</h1>
            <div className="header-meta-line" role="status">
              <span
                className={`header-status-dot${isOnline ? '' : ' is-offline'}`}
                aria-hidden="true"
              />
              <span className="header-status-text">{topStatusText}</span>
              {currentJobSubtitle ? (
                <>
                  <span className="header-meta-sep" aria-hidden="true">·</span>
                  <span className="header-job-sub">{currentJobSubtitle}</span>
                </>
              ) : null}
            </div>
          </div>
          <button
            type="button"
            className="header-brand-btn"
            aria-label={t('navHome')}
            onClick={() => setView('home')}
          >
            <BrandLockup size={26} compact />
          </button>
        </header>
      )}

      <NavDrawer
        open={drawerOpen}
        activeView={view}
        tabs={tabs}
        trashCount={(state.trash || []).length}
        lang={lang}
        onSelectView={setView}
        onClose={() => setDrawerOpen(false)}
      />

      <main className={isHome ? 'home-stage' : undefined}>
        {(pending || storageUnavailable) && (
          <div className="storage-banner" role="alert" aria-live="polite">
            <div className="error">
              {storageUnavailable ? t('storageUnavailable') : t('savePending')}
              {t('recordsInMemory')}{' '}
              <button type="button" onClick={() => persist(state)}>
                {t('retry')}
              </button>
            </div>
          </div>
        )}

        {view === 'home' && (
          <HomeView
            jobs={state.jobs}
            records={state.records}
            log={state.log}
            currentJobId={currentJob?.id || null}
            profiles={profiles}
            activeProfile={activeProfile}
            lang={lang}
            isOnline={isOnline}
            syncLabel={syncChipLabel}
            onOpenMenu={() => setDrawerOpen(true)}
            onSelectProfile={handleSelectProfileFromHome}
            onSwitchJob={handleSwitchJobOnHome}
            onNewJob={handleNewJob}
            onNewEntry={handleNewEntry}
            onStartWorkLog={handleStartWorkLog}
            onOpenJobs={() => setView('jobs')}
            onOpenGallery={() => setView('gallery')}
            onOpenExport={() => setView('export')}
            onOpenSettings={() => setView('settings')}
            onLoadSample={handleLoadSample}
            onSwitchLang={() => handleSelectLang(lang === 'zh' ? 'en' : 'zh')}
          />
        )}

        {view === 'jobs' && (
          <JobsView
            jobs={state.jobs}
            records={state.records}
            currentJobId={currentJob?.id || null}
            lang={lang}
            onSelectJob={handleSelectJob}
            onNewJob={handleNewJob}
            onStartWorkLog={handleStartWorkLog}
            onLoadSample={handleLoadSample}
            onSwitchLang={() => handleSelectLang(lang === 'zh' ? 'en' : 'zh')}
          />
        )}

        {view === 'worklog' && (
          <WorkLogView
            currentJob={currentJob}
            records={currentRecords}
            log={state.log}
            watermark={state.watermark}
            saveError={saveError}
            lang={lang}
            highlightedRecordId={highlightedRecordId}
            onNewEntry={handleNewEntry}
            onEditRecord={handleEditRecord}
            onOpenJobDetails={() => setView('jobDetails')}
            onRecordPdfExport={handleRecordPdfExport}
          />
        )}

        {view === 'gallery' && (
          <GalleryView
            jobs={state.jobs}
            records={state.records}
            currentJob={currentJob}
            watermark={state.watermark}
            lang={lang}
            onSnapPhoto={(file) => handleNewEntry({ mode: 'photo', photoFile: file })}
            onImportPhotos={handleImportGalleryPhotos}
            onEditRecord={handleEditRecord}
            onRegisterBackHandler={registerBackHandler}
          />
        )}

        {view === 'jobDetails' && (
          <JobDetailsView
            currentJob={currentJob}
            recordsCount={currentRecords.length}
            gpsEnabled={gpsEnabled}
            lang={lang}
            onToggleGps={setGpsEnabled}
            onSaveMeta={handleSaveJobMeta}
            onDeleteJob={handleDeleteJob}
            onRequestConfirm={setConfirmDialog}
            onBack={() => setView('worklog')}
          />
        )}

        {view === 'export' && (
          <ExportReportView
            currentJob={currentJob}
            records={state.records}
            log={state.log}
            watermark={state.watermark}
            defaultOwner={defaultOwner}
            pending={pending}
            storageUnavailable={storageUnavailable}
            lang={lang}
            onGenerate={handleGenerate}
            onConfirm={handleConfirm}
            onResolveItem={handleResolveItem}
            onEditPart={setEditingPart}
            onJumpToSource={handleJumpToSource}
            onDownloadReport={handleDownloadReport}
            onShare={handleShare}
            onRegisterBackHandler={registerBackHandler}
            onChangeWatermark={handleChangeWatermark}
            pdfHistory={pdfHistory}
            onRecordPdfExport={handleRecordPdfExport}
            onDownloadHistoryPdf={handleDownloadHistoryPdf}
            onShareHistoryPdf={handleShareHistoryPdf}
            onDeleteHistoryPdf={handleDeleteHistoryPdf}
          />
        )}

        {view === 'trash' && (
          <RecycleBinView
            trash={state.trash || []}
            lang={lang}
            onRestore={handleRestoreFromTrash}
            onDeleteForever={handleDeleteForever}
            onEmptyBin={handleEmptyBin}
            onRequestConfirm={setConfirmDialog}
          />
        )}

        {view === 'settings' && (
          <SettingsView
            lang={lang}
            highContrast={highContrast}
            theme={theme}
            defaultOwner={defaultOwner}
            profiles={profiles}
            activeProfileId={activeProfileId}
            recordsCount={state.records.length}
            onChangeLang={handleSelectLang}
            onToggleHighContrast={handleToggleHighContrast}
            onSelectTheme={handleSelectTheme}
            onChangeDefaultOwner={handleChangeDefaultOwner}
            onSelectProfile={handleSelectProfile}
            onAddProfile={handleAddProfile}
            onDeleteProfile={handleDeleteProfile}
            onDownloadBackup={handleDownloadBackup}
            onRestoreBackup={handleRestoreBackup}
            onClearData={handleClearData}
            onRequestConfirm={setConfirmDialog}
            cloudConfigured={cloudConfigured}
            session={session}
            syncStatus={syncStatus}
            activeOrgId={activeOrgId}
            onSelectOrg={handleSelectOrg}
            onSyncNow={() => syncEngineRef.current?.syncOnce()}
            onSignOut={handleSignOut}
          />
        )}

        <PartEditorDialog
          part={editingPart}
          lang={lang}
          onSave={handleSavePartEdit}
          onClose={() => setEditingPart(null)}
        />

        <ConfirmDialog
          dialog={confirmDialog}
          lang={lang}
          onClose={() => setConfirmDialog(null)}
        />
      </main>

      {snackbar && (
        <div
          className={`snackbar snackbar-${snackbar.variant}`}
          role="status"
          aria-live="polite"
        >
          <span>{snackbar.message}</span>
          {snackbar.undoRecord && (
            <button
              type="button"
              className="snackbar-action"
              onClick={handleUndoDelete}
            >
              {t('undoBtn')}
            </button>
          )}
        </div>
      )}

      {!isHome && (
        <nav className="bottom" aria-label={t('appTitle')}>
          {bottomTabs.map(([key, label, icon]) => (
            <button
              key={key}
              type="button"
              aria-current={view === key ? 'page' : undefined}
              onClick={() => setView(key)}
            >
              <span className="nav-pill">{icon}</span>
              <span className="nav-label">{label}</span>
            </button>
          ))}
        </nav>
      )}
    </>
  );
}
