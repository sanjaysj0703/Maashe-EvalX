/**
 * Centralized Data Management System (LocalStorage + Firebase Firestore Sync)
 * ------------------------------------------------------------
 * - Works offline/locally with LocalStorage out of the box.
 * - When FIREBASE_CONFIG is configured in js/config.js (or saved via Admin Cloud Setup),
 *   hydrates collections from Firebase Firestore on page load, syncs writes per-document,
 *   and listens to real-time updates across devices on GitHub Pages.
 */
(function (global) {
  'use strict';

  const KEYS = global.APP_CONFIG.STORAGE_KEYS;
  const CLOUD_ARRAY_KEYS = [
    KEYS.ADMIN,
    KEYS.USERS,
    KEYS.ASSESSMENTS,
    KEYS.QUESTIONS,
    KEYS.ENROLLMENTS,
    KEYS.RESULTS,
    KEYS.RETAKE_REQUESTS
  ];
  const LOCAL_CLOUD_OVERRIDE_KEY = 'mcq_firebase_config_override';
  const LOCAL_SUPABASE_OVERRIDE_KEY = 'mcq_supabase_config_override';
  const LOCAL_CLOUD_MODE_OVERRIDE_KEY = 'mcq_cloud_mode_override';

  const DEFAULT_SETTINGS = {
    initialized: false,
    theme: 'light',
    rememberedEmail: '',
    rememberedAdmin: '',
    activities: []
  };

  const DEFAULT_ALERT_CONFIG = {
    dailyReadsLimit: 50000,
    dailyWritesLimit: 20000,
    cacheLimitKb: 5120,
    readsWarnPct: 75,
    writesWarnPct: 75,
    cacheWarnPct: 70,
    enrollmentWarnPct: 80,
    showToastAlerts: true
  };
  const USAGE_METRICS_KEY = 'mcq_usage_metrics';
  let storageQuotaError = '';

  let cloudDb = null;
  let supabaseClient = null;
  let activeProvider = null; // 'firebase' | 'supabase' | null
  let sbRealtimeChannel = null;
  let cloudEnabled = false;
  let cloudReady = false;
  let activitiesHydrated = false;
  let cloudError = null;
  let readyPromise = null;
  const memorySnapshots = {};
  const unsubscribers = [];
  const pendingWrites = new Set();
  const pendingDocIds = {};

  function markDocPending(key, id, isPending) {
    if (!pendingDocIds[key]) pendingDocIds[key] = new Set();
    if (isPending) pendingDocIds[key].add(String(id));
    else pendingDocIds[key].delete(String(id));
  }

  function mergePendingWithCloud(key, cloudItems) {
    const pend = pendingDocIds[key];
    if (!pend || pend.size === 0) return cloudItems;
    const localItems = getData(key, []);
    const mergedMap = new Map(cloudItems.map((i) => [String(i.id), i]));
    localItems.forEach((loc) => {
      if (loc && loc.id && pend.has(String(loc.id)) && !mergedMap.has(String(loc.id))) {
        mergedMap.set(String(loc.id), loc);
      }
    });
    return Array.from(mergedMap.values());
  }

  function trackWrite(promise) {
    if (!promise || typeof promise.finally !== 'function') return promise;
    pendingWrites.add(promise);
    promise.finally(() => pendingWrites.delete(promise));
    return promise;
  }

  async function flushCloudWrites(timeoutMs = 3500) {
    if (!pendingWrites.size) return true;
    const all = Promise.allSettled(Array.from(pendingWrites));
    const timer = new Promise((resolve) => setTimeout(resolve, timeoutMs));
    await Promise.race([all, timer]);
    return true;
  }

  function safeParse(raw, fallback) {
    if (raw === null || raw === undefined || raw === '') return fallback;
    try {
      const parsed = JSON.parse(raw);
      return parsed === null || parsed === undefined ? fallback : parsed;
    } catch (err) {
      console.warn('Corrupted LocalStorage JSON recovered with fallback:', err);
      return fallback;
    }
  }

  function cloneVal(val) {
    if (Array.isArray(val)) return val.map((x) => (x && typeof x === 'object' ? { ...x } : x));
    if (val && typeof val === 'object') return { ...val };
    return val;
  }

  function getActiveFirebaseConfig() {
    const cfg = global.APP_CONFIG.FIREBASE_CONFIG;
    if (cfg && cfg.apiKey && cfg.projectId) return cfg;
    try {
      const raw = localStorage.getItem(LOCAL_CLOUD_OVERRIDE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.apiKey && parsed.projectId) return parsed;
      }
    } catch {
      // ignore invalid override
    }
    return null;
  }

  function normalizeSupabaseUrl(rawUrl) {
    return String(rawUrl || '')
      .trim()
      .replace(/\/rest\/v1\/?.*$/i, '')
      .replace(/\/+$/, '');
  }

  function getActiveSupabaseConfig() {
    const cfg = global.APP_CONFIG.SUPABASE_CONFIG;
    if (cfg && cfg.url && cfg.anonKey) {
      return { url: normalizeSupabaseUrl(cfg.url), anonKey: String(cfg.anonKey).trim() };
    }
    try {
      const raw = localStorage.getItem(LOCAL_SUPABASE_OVERRIDE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.url && parsed.anonKey) {
          return { url: normalizeSupabaseUrl(parsed.url), anonKey: String(parsed.anonKey).trim() };
        }
      }
    } catch {
      // ignore invalid override
    }
    return null;
  }

  function getCloudMode() {
    let mode = global.APP_CONFIG.CLOUD_MODE || 'auto';
    try {
      const override = localStorage.getItem(LOCAL_CLOUD_MODE_OVERRIDE_KEY);
      if (override === 'auto' || override === 'supabase' || override === 'firebase') {
        mode = override;
      }
    } catch {
      // ignore
    }
    return mode === 'supabase' || mode === 'firebase' ? mode : 'auto';
  }

  function isCloudConfigured() {
    const mode = getCloudMode();
    if (mode === 'supabase') return Boolean(getActiveSupabaseConfig());
    if (mode === 'firebase') return Boolean(getActiveFirebaseConfig());
    return Boolean(getActiveFirebaseConfig() || getActiveSupabaseConfig());
  }

  function getCloudStatus() {
    const mode = getCloudMode();
    return {
      configured: isCloudConfigured(),
      connected: cloudEnabled && cloudReady,
      provider: activeProvider,
      fallbackActive: activeProvider === 'supabase' && Boolean(getActiveFirebaseConfig()) && mode === 'auto',
      firebaseConnected: Boolean(cloudDb),
      supabaseConnected: Boolean(supabaseClient),
      mode,
      error: cloudError
    };
  }

  function saveLocalOnly(key, data) {
    try {
      localStorage.setItem(key, JSON.stringify(data));
      storageQuotaError = '';
      return true;
    } catch (err) {
      console.error('LocalStorage save error for key:', key, err);
      if (err && (err.name === 'QuotaExceededError' || err.code === 22)) {
        storageQuotaError = 'Browser LocalStorage quota exceeded (5 MB limit reached).';
      }
      return false;
    }
  }

  function todayIsoDate() {
    return new Date().toISOString().slice(0, 10);
  }

  function getUsageMetrics() {
    const today = todayIsoDate();
    try {
      const raw = localStorage.getItem(USAGE_METRICS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.date === today) {
          return {
            date: today,
            reads: Number(parsed.reads) || 0,
            writes: Number(parsed.writes) || 0,
            quotaError: parsed.quotaError || ''
          };
        }
      }
    } catch {
      // ignore corrupted usage metrics
    }
    return { date: today, reads: 0, writes: 0, quotaError: '' };
  }

  function recordCloudUsage({ reads = 0, writes = 0, error = '' }) {
    const current = getUsageMetrics();
    const next = {
      date: current.date,
      reads: current.reads + Math.max(0, Number(reads) || 0),
      writes: current.writes + Math.max(0, Number(writes) || 0),
      quotaError: error || current.quotaError || ''
    };
    try {
      localStorage.setItem(USAGE_METRICS_KEY, JSON.stringify(next));
    } catch {
      // ignore if localStorage full
    }
    return next;
  }

  function resetUsageMetrics() {
    const fresh = { date: todayIsoDate(), reads: 0, writes: 0, quotaError: '' };
    saveLocalOnly(USAGE_METRICS_KEY, fresh);
    return fresh;
  }

  function getAlertConfig() {
    const settings = getData(KEYS.SETTINGS, DEFAULT_SETTINGS);
    return { ...DEFAULT_ALERT_CONFIG, ...(settings.alertConfig || {}) };
  }

  function saveAlertConfig(nextCfg) {
    const settings = getData(KEYS.SETTINGS, DEFAULT_SETTINGS);
    const merged = { ...DEFAULT_ALERT_CONFIG, ...(settings.alertConfig || {}), ...nextCfg };
    saveLocalOnly(KEYS.SETTINGS, { ...settings, alertConfig: merged });
    return merged;
  }

  function getStorageBreakdown() {
    const keys = Object.values(KEYS);
    let totalBytes = 0;
    const byKey = [];

    keys.forEach((k) => {
      const raw = localStorage.getItem(k) || '';
      const bytes = (k.length + raw.length) * 2; // UTF-16 browser LocalStorage unit estimate
      totalBytes += bytes;
      byKey.push({
        key: k,
        kb: Math.round((bytes / 1024) * 100) / 100
      });
    });

    const users = getData(KEYS.USERS, []);
    let avatarBytes = 0;
    let photoCount = 0;
    users.forEach((u) => {
      if (u && u.avatar && String(u.avatar).startsWith('data:image/') && !String(u.avatar).startsWith('data:image/svg+xml')) {
        avatarBytes += String(u.avatar).length * 2;
        photoCount++;
      }
    });

    const cfg = getAlertConfig();
    const limitKb = Math.max(512, Number(cfg.cacheLimitKb) || 5120);
    const totalKb = Math.round((totalBytes / 1024) * 100) / 100;
    const pct = Math.min(100, Math.round((totalKb / limitKb) * 1000) / 10);

    return {
      totalKb,
      totalMb: Math.round((totalKb / 1024) * 100) / 100,
      limitKb,
      pct,
      avatarKb: Math.round((avatarBytes / 1024) * 100) / 100,
      photoCount,
      quotaExceeded: Boolean(storageQuotaError),
      byKey: byKey.sort((a, b) => b.kb - a.kb)
    };
  }

  function evaluateSystemAlerts() {
    const cfg = getAlertConfig();
    const metrics = getUsageMetrics();
    const storage = getStorageBreakdown();
    const cloud = getCloudStatus();
    const assessments = getData(KEYS.ASSESSMENTS, []);
    const enrollments = getData(KEYS.ENROLLMENTS, []);
    const staleSessions = getData(KEYS.EXAM_SESSIONS, []).filter((s) => s.submitted).length;

    const readsPct = Math.min(100, Math.round((metrics.reads / Math.max(1, cfg.dailyReadsLimit)) * 1000) / 10);
    const writesPct = Math.min(100, Math.round((metrics.writes / Math.max(1, cfg.dailyWritesLimit)) * 1000) / 10);

    const alerts = [];

    // 1. LocalStorage Cache Alerts
    if (storage.quotaExceeded || storage.pct >= 90) {
      alerts.push({
        id: 'alert-cache-critical',
        category: 'cache',
        severity: 'critical',
        title: 'Browser Cache Limit Nearly Full / Exceeded',
        summary: `LocalStorage cache is at ${storage.totalKb} KB (${storage.pct}% of ${storage.limitKb} KB). New registrations or photos may fail to cache locally.`,
        currentText: `${storage.totalMb} MB / ${(storage.limitKb / 1024).toFixed(1)} MB`,
        solutions: [
          'Export a full JSON backup from Admin Dashboard, then clear old completed results or unused assessments.',
          `Clear ${staleSessions} completed exam session cache entry/entries immediately.`,
          storage.photoCount > 0
            ? `Uploaded DP photos currently use ${storage.avatarKb} KB across ${storage.photoCount} user(s). Ask new participants to use built-in avatars or clear unused photos.`
            : 'Remove inactive participant records no longer needed.'
        ],
        quickAction: { label: 'Clean Exam Sessions Cache', actionType: 'cleanSessions' }
      });
    } else if (storage.pct >= cfg.cacheWarnPct) {
      alerts.push({
        id: 'alert-cache-warn',
        category: 'cache',
        severity: 'warning',
        title: 'Browser Cache Usage High',
        summary: `LocalStorage usage reached ${storage.pct}% (${storage.totalKb} KB of ${storage.limitKb} KB threshold ${cfg.cacheWarnPct}%).`,
        currentText: `${storage.totalKb} KB / ${storage.limitKb} KB`,
        solutions: [
          'Download a JSON backup regularly before archiving older exam results.',
          'Encourage participants to use lightweight built-in SVG avatars for large cohorts.',
          'Clear completed exam session records to reclaim local space.'
        ],
        quickAction: { label: 'Clean Exam Sessions Cache', actionType: 'cleanSessions' }
      });
    }

    // 2. Firebase Free Tier Daily Reads
    if (metrics.quotaError || readsPct >= 95) {
      alerts.push({
        id: 'alert-reads-critical',
        category: 'reads',
        severity: 'critical',
        title: 'Firebase Free Tier Daily Reads Reached / Exhausted',
        summary: metrics.quotaError
          ? `Firestore reported a quota limit error: ${metrics.quotaError}`
          : `Estimated daily Firestore reads reached ${metrics.reads.toLocaleString()} (${readsPct}% of ${cfg.dailyReadsLimit.toLocaleString()}/day Spark limit).`,
        currentText: `${metrics.reads.toLocaleString()} / ${cfg.dailyReadsLimit.toLocaleString()} reads`,
        solutions: [
          'Open Firebase Console → Usage & Billing to verify exact project quota (Spark resets daily at midnight Pacific Time).',
          'Upgrade your Firebase project from Spark (Free) to Blaze (Pay-as-you-go) with a low monthly budget alert for high-traffic exams.',
          'Advise participants to avoid repeatedly refreshing pages during peak testing hours.'
        ],
        quickAction: { label: 'Open Firebase Usage Guide', actionType: 'openFirebaseHelp' }
      });
    } else if (readsPct >= cfg.readsWarnPct) {
      alerts.push({
        id: 'alert-reads-warn',
        category: 'reads',
        severity: 'warning',
        title: 'Firebase Free Tier Daily Reads Warning',
        summary: `Estimated daily reads reached ${readsPct}% (${metrics.reads.toLocaleString()} / ${cfg.dailyReadsLimit.toLocaleString()}).`,
        currentText: `${metrics.reads.toLocaleString()} / ${cfg.dailyReadsLimit.toLocaleString()} reads`,
        solutions: [
          'Monitor Firebase Console → Firestore → Usage for exact server-side read counts.',
          'Stagger large exam batches across different days or sessions to stay within 50,000 reads/day.',
          'Consider upgrading to Firebase Blaze if expecting >150 concurrent daily candidates.'
        ],
        quickAction: { label: 'Open Firebase Usage Guide', actionType: 'openFirebaseHelp' }
      });
    }

    // 3. Firebase Free Tier Daily Writes
    if (writesPct >= 95) {
      alerts.push({
        id: 'alert-writes-critical',
        category: 'writes',
        severity: 'critical',
        title: 'Firebase Free Tier Daily Writes Reached',
        summary: `Estimated daily Firestore writes reached ${metrics.writes.toLocaleString()} (${writesPct}% of ${cfg.dailyWritesLimit.toLocaleString()}/day Spark limit).`,
        currentText: `${metrics.writes.toLocaleString()} / ${cfg.dailyWritesLimit.toLocaleString()} writes`,
        solutions: [
          'Pause bulk question imports until daily quota resets (midnight Pacific Time).',
          'Upgrade Firebase Spark to Blaze in Firebase Console if running large simultaneous exams.'
        ],
        quickAction: { label: 'Open Firebase Usage Guide', actionType: 'openFirebaseHelp' }
      });
    } else if (writesPct >= cfg.writesWarnPct) {
      alerts.push({
        id: 'alert-writes-warn',
        category: 'writes',
        severity: 'warning',
        title: 'Firebase Free Tier Daily Writes Warning',
        summary: `Estimated daily writes reached ${writesPct}% (${metrics.writes.toLocaleString()} / ${cfg.dailyWritesLimit.toLocaleString()}).`,
        currentText: `${metrics.writes.toLocaleString()} / ${cfg.dailyWritesLimit.toLocaleString()} writes`,
        solutions: [
          'Batch question additions using "Add Multiple" or Excel import before publishing.',
          'Monitor Firebase Console → Firestore → Usage.'
        ],
        quickAction: { label: 'Open Firebase Usage Guide', actionType: 'openFirebaseHelp' }
      });
    }

    // 4. Cloud Sync Connection & Fallback Alerts
    if (cloud.fallbackActive) {
      alerts.push({
        id: 'alert-cloud-fallback',
        category: 'cloud',
        severity: 'warning',
        title: 'Automatic Failover Active: Using Supabase PostgreSQL',
        summary: `Firebase Firestore could not be used (${cloud.error || 'connection/quota issue'}). Data is syncing safely through Supabase PostgreSQL.`,
        currentText: 'Supabase Fallback',
        solutions: [
          'Your 100+ participants continue working normally with unlimited API requests on Supabase Free Tier.',
          'You can switch CLOUD_MODE to "supabase" in js/config.js to connect directly without waiting on Firebase.'
        ],
        quickAction: { label: 'Check Dashboard Sync', actionType: 'goDashboard' }
      });
    } else if (cloud.configured && !cloud.connected && cloud.error) {
      alerts.push({
        id: 'alert-cloud-error',
        category: 'cloud',
        severity: 'critical',
        title: 'Cloud Database Sync Disconnected',
        summary: `Unable to reach cloud database: ${cloud.error}`,
        currentText: 'Offline / Error',
        solutions: [
          'Configure Supabase PostgreSQL (Unlimited Free API Requests) in Dashboard -> Setup Cloud Sync as your primary database or automatic Firebase fallback.',
          'Or verify internet connectivity and Firestore Rules in Firebase Console.'
        ],
        quickAction: { label: 'Check Dashboard Sync', actionType: 'goDashboard' }
      });
    }

    // 5. Per-Assessment Enrollment Limits
    assessments
      .filter((a) => a.status === 'Published')
      .forEach((a) => {
        const limit = Number(a.enrollmentLimit) || 0;
        if (limit <= 0) return;
        const count = enrollments.filter((e) => e.assessmentId === a.id).length;
        const pct = Math.round((count / limit) * 100);
        if (count >= limit) {
          alerts.push({
            id: `alert-enr-full-${a.id}`,
            category: 'enrollment',
            severity: 'critical',
            title: `Enrollment Limit Reached: ${a.title}`,
            summary: `${count} of ${limit} seats are filled (Code: ${a.enrollmentCode}). New students trying to enroll will be blocked.`,
            currentText: `${count} / ${limit} enrolled`,
            solutions: [
              'Click "Increase Limit (+50)" below to immediately allow 50 more participants.',
              'Or open Assessments → Code Settings to set a custom enrollment limit or close enrollment.'
            ],
            quickAction: { label: 'Increase Limit (+50)', actionType: 'increaseEnrollmentLimit', targetId: a.id }
          });
        } else if (pct >= cfg.enrollmentWarnPct) {
          alerts.push({
            id: `alert-enr-warn-${a.id}`,
            category: 'enrollment',
            severity: 'warning',
            title: `Enrollment Almost Full: ${a.title}`,
            summary: `${count} of ${limit} seats filled (${pct}%). Approaching the ${cfg.enrollmentWarnPct}% threshold.`,
            currentText: `${count} / ${limit} enrolled`,
            solutions: [
              'Increase the enrollment limit in advance so upcoming candidates are not blocked.',
              'Review enrolled participants on the Assessments page.'
            ],
            quickAction: { label: 'Increase Limit (+50)', actionType: 'increaseEnrollmentLimit', targetId: a.id }
          });
        }
      });

    return {
      alerts,
      alertConfig: cfg,
      metrics: { ...metrics, readsPct, writesPct },
      storage,
      cloud,
      staleSessions
    };
  }

  function syncArrayDiffToCloud(key, nextArr) {
    if (!cloudEnabled || !activeProvider || !Array.isArray(nextArr)) return;
    const prevArr = Array.isArray(memorySnapshots[key]) ? memorySnapshots[key] : [];
    const prevMap = new Map(prevArr.filter((i) => i && i.id).map((i) => [i.id, JSON.stringify(i)]));
    const nextMap = new Map(nextArr.filter((i) => i && i.id).map((i) => [i.id, i]));

    nextArr.forEach((item) => {
      if (!item || !item.id) return;
      const serialized = JSON.stringify(item);
      if (prevMap.get(item.id) !== serialized) {
        trackWrite(
          writeDocToCloud(key, item).catch((err) => {
            console.error(`Cloud set error (${key}/${item.id}):`, err);
          })
        );
      }
    });

    prevMap.forEach((_, oldId) => {
      if (!nextMap.has(oldId)) {
        trackWrite(
          deleteDocFromCloud(key, oldId).catch((err) => {
            console.error(`Cloud delete error (${key}/${oldId}):`, err);
          })
        );
      }
    });

    memorySnapshots[key] = nextArr.map((i) => ({ ...i }));
  }

  function syncActivitiesToCloud(activities) {
    if (!cloudEnabled || !activeProvider || !activitiesHydrated || !Array.isArray(activities)) return;
    trackWrite(
      writeActivitiesToCloud(activities).catch((err) => console.error('Cloud activities sync error:', err))
    );
  }

  function saveData(key, data) {
    const ok = saveLocalOnly(key, data);
    if (CLOUD_ARRAY_KEYS.includes(key)) {
      syncArrayDiffToCloud(key, data);
    } else if (key === KEYS.SETTINGS && data && Array.isArray(data.activities)) {
      const prevAct = memorySnapshots.activitiesJson || '';
      const nextAct = JSON.stringify(data.activities);
      if (prevAct !== nextAct) {
        memorySnapshots.activitiesJson = nextAct;
        syncActivitiesToCloud(data.activities);
      }
    }
    return ok;
  }

  function getData(key, fallback = []) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return cloneVal(fallback);
      return safeParse(raw, fallback);
    } catch (err) {
      console.error('LocalStorage getData error for key:', key, err);
      return fallback;
    }
  }

  function updateData(key, updater, fallback = []) {
    const current = getData(key, fallback);
    let next;
    if (typeof updater === 'function') {
      next = updater(current);
    } else if (Array.isArray(current) && updater && typeof updater === 'object' && updater.id) {
      const exists = current.some((item) => item.id === updater.id);
      next = exists
        ? current.map((item) => (item.id === updater.id ? { ...item, ...updater } : item))
        : [...current, updater];
    } else if (!Array.isArray(current) && typeof current === 'object' && typeof updater === 'object') {
      next = { ...current, ...updater };
    } else {
      next = updater;
    }
    saveData(key, next);
    return next;
  }

  function deleteData(key, predicateOrId) {
    const current = getData(key, []);
    if (!Array.isArray(current)) {
      localStorage.removeItem(key);
      return true;
    }
    const next =
      typeof predicateOrId === 'function'
        ? current.filter((item) => !predicateOrId(item))
        : current.filter((item) => item.id !== predicateOrId);
    return saveData(key, next);
  }

  function generateId(prefix = 'ID') {
    const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
    const ts = Date.now().toString(36).slice(-4).toUpperCase();
    return `${prefix}-${ts}${rand}`;
  }

  function logActivity(type, message, actor = 'System') {
    const settings = getData(KEYS.SETTINGS, DEFAULT_SETTINGS);
    const activities = Array.isArray(settings.activities) ? settings.activities : [];
    const entry = {
      id: generateId('ACT'),
      type,
      message,
      actor,
      timestamp: new Date().toISOString()
    };
    const updated = [entry, ...activities].slice(0, 40);
    saveData(KEYS.SETTINGS, { ...DEFAULT_SETTINGS, ...settings, activities: updated });
    return entry;
  }

  function initializeStorage(force = false) {
    const existingSettings = getData(KEYS.SETTINGS, null);
    if (!force && existingSettings && existingSettings.initialized) {
      if (!localStorage.getItem(KEYS.ADMIN)) saveLocalOnly(KEYS.ADMIN, []);
      if (!localStorage.getItem(KEYS.USERS)) saveLocalOnly(KEYS.USERS, []);
      if (!localStorage.getItem(KEYS.ASSESSMENTS)) saveLocalOnly(KEYS.ASSESSMENTS, []);
      if (!localStorage.getItem(KEYS.QUESTIONS)) saveLocalOnly(KEYS.QUESTIONS, []);
      if (!localStorage.getItem(KEYS.ENROLLMENTS)) saveLocalOnly(KEYS.ENROLLMENTS, []);
      if (!localStorage.getItem(KEYS.RESULTS)) saveLocalOnly(KEYS.RESULTS, []);
      if (!localStorage.getItem(KEYS.EXAM_SESSIONS)) saveLocalOnly(KEYS.EXAM_SESSIONS, []);
      if (!localStorage.getItem(KEYS.RETAKE_REQUESTS)) saveLocalOnly(KEYS.RETAKE_REQUESTS, []);
      return false;
    }

    const preservedTheme = existingSettings && existingSettings.theme ? existingSettings.theme : 'light';
    const existingAdmins = getData(KEYS.ADMIN, []);

    if (force || localStorage.getItem(KEYS.ADMIN) === null) {
      saveLocalOnly(KEYS.ADMIN, Array.isArray(existingAdmins) && !force ? existingAdmins : []);
    }
    if (force || localStorage.getItem(KEYS.USERS) === null) saveLocalOnly(KEYS.USERS, []);
    if (force || localStorage.getItem(KEYS.ASSESSMENTS) === null) saveLocalOnly(KEYS.ASSESSMENTS, []);
    if (force || localStorage.getItem(KEYS.QUESTIONS) === null) saveLocalOnly(KEYS.QUESTIONS, []);
    if (force || localStorage.getItem(KEYS.ENROLLMENTS) === null) saveLocalOnly(KEYS.ENROLLMENTS, []);
    if (force || localStorage.getItem(KEYS.RESULTS) === null) saveLocalOnly(KEYS.RESULTS, []);
    if (force || localStorage.getItem(KEYS.EXAM_SESSIONS) === null) saveLocalOnly(KEYS.EXAM_SESSIONS, []);
    if (force || localStorage.getItem(KEYS.RETAKE_REQUESTS) === null) saveLocalOnly(KEYS.RETAKE_REQUESTS, []);

    saveLocalOnly(KEYS.SETTINGS, {
      ...DEFAULT_SETTINGS,
      theme: preservedTheme,
      initialized: true,
      activities: []
    });

    return true;
  }

  function clearWorkspaceData() {
    const settings = getData(KEYS.SETTINGS, DEFAULT_SETTINGS);
    const theme = settings.theme || 'light';
    saveData(KEYS.USERS, []);
    saveData(KEYS.ASSESSMENTS, []);
    saveData(KEYS.QUESTIONS, []);
    saveData(KEYS.ENROLLMENTS, []);
    saveData(KEYS.RESULTS, []);
    saveData(KEYS.EXAM_SESSIONS, []);
    saveData(KEYS.RETAKE_REQUESTS, []);
    saveData(KEYS.SETTINGS, {
      ...DEFAULT_SETTINGS,
      theme,
      initialized: true,
      activities: [
        {
          id: generateId('ACT'),
          type: 'system',
          message: 'Workspace assessment and participant data cleared by administrator',
          actor: 'Admin',
          timestamp: new Date().toISOString()
        }
      ]
    });
  }

  function exportBackupJSON() {
    const snapshot = {
      app: global.APP_CONFIG.APP_NAME,
      version: global.APP_CONFIG.VERSION,
      exportedAt: new Date().toISOString(),
      data: {
        [KEYS.ADMIN]: getData(KEYS.ADMIN, []),
        [KEYS.USERS]: getData(KEYS.USERS, []),
        [KEYS.ASSESSMENTS]: getData(KEYS.ASSESSMENTS, []),
        [KEYS.QUESTIONS]: getData(KEYS.QUESTIONS, []),
        [KEYS.ENROLLMENTS]: getData(KEYS.ENROLLMENTS, []),
        [KEYS.RESULTS]: getData(KEYS.RESULTS, []),
        [KEYS.EXAM_SESSIONS]: getData(KEYS.EXAM_SESSIONS, []),
        [KEYS.RETAKE_REQUESTS]: getData(KEYS.RETAKE_REQUESTS, []),
        [KEYS.SETTINGS]: getData(KEYS.SETTINGS, DEFAULT_SETTINGS)
      }
    };
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `maashe-evalx-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return snapshot;
  }

  function importBackupJSON(rawOrObj) {
    const parsed = typeof rawOrObj === 'string' ? JSON.parse(rawOrObj) : rawOrObj;
    if (!parsed || !parsed.data || typeof parsed.data !== 'object') {
      throw new Error('Invalid backup JSON structure. Missing "data" payload.');
    }
    const d = parsed.data;
    const requiredArrayKeys = [KEYS.USERS, KEYS.ASSESSMENTS, KEYS.QUESTIONS, KEYS.ENROLLMENTS, KEYS.RESULTS, KEYS.RETAKE_REQUESTS];
    for (const k of requiredArrayKeys) {
      if (d[k] !== undefined && !Array.isArray(d[k])) {
        throw new Error(`Invalid backup field "${k}": expected array.`);
      }
    }
    if (d[KEYS.ADMIN]) saveData(KEYS.ADMIN, Array.isArray(d[KEYS.ADMIN]) ? d[KEYS.ADMIN] : [d[KEYS.ADMIN]]);
    if (d[KEYS.USERS]) saveData(KEYS.USERS, d[KEYS.USERS]);
    if (d[KEYS.ASSESSMENTS]) saveData(KEYS.ASSESSMENTS, d[KEYS.ASSESSMENTS]);
    if (d[KEYS.QUESTIONS]) saveData(KEYS.QUESTIONS, d[KEYS.QUESTIONS]);
    if (d[KEYS.ENROLLMENTS]) saveData(KEYS.ENROLLMENTS, d[KEYS.ENROLLMENTS]);
    if (d[KEYS.RESULTS]) saveData(KEYS.RESULTS, d[KEYS.RESULTS]);
    if (d[KEYS.EXAM_SESSIONS]) saveData(KEYS.EXAM_SESSIONS, d[KEYS.EXAM_SESSIONS]);
    if (d[KEYS.RETAKE_REQUESTS]) saveData(KEYS.RETAKE_REQUESTS, d[KEYS.RETAKE_REQUESTS]);
    if (d[KEYS.SETTINGS]) saveData(KEYS.SETTINGS, { ...DEFAULT_SETTINGS, ...d[KEYS.SETTINGS], initialized: true });
    logActivity('system', 'Restored platform backup from JSON file', 'Admin');
    return true;
  }

  /* ----------------------------------------------------------
   * Firebase Firestore Loader & Real-Time Sync
   * ---------------------------------------------------------- */
  async function loadExternalScript(src, retries = 2) {
    if (typeof document === 'undefined' || !document.head) {
      throw new Error('No DOM head available');
    }
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        await new Promise((resolve, reject) => {
          const existing = Array.from(document.querySelectorAll('script')).find((s) => s.src === src);
          if (existing) {
            resolve();
            return;
          }
          const s = document.createElement('script');
          s.src = src;
          s.async = true;
          s.onload = () => resolve();
          s.onerror = () => {
            s.remove();
            reject(new Error(`Failed to load ${src}`));
          };
          document.head.appendChild(s);
        });
        return;
      } catch (err) {
        if (attempt === retries) throw err;
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
      }
    }
  }

  function applyCloudSnapshot(key, items) {
    const merged = mergePendingWithCloud(key, items);
    memorySnapshots[key] = merged.map((i) => ({ ...i }));
    saveLocalOnly(key, merged);
  }

  function mergeDocsIntoLocal(key, docs) {
    if (!Array.isArray(docs) || docs.length === 0) return;
    const current = getData(key, []);
    const map = new Map(current.filter((i) => i && i.id).map((i) => [String(i.id), i]));
    docs.forEach((d) => {
      if (d && d.id) map.set(String(d.id), d);
    });
    const next = Array.from(map.values());
    memorySnapshots[key] = next.map((i) => ({ ...i }));
    saveLocalOnly(key, next);
  }

  const SUPABASE_CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js';

  function isQuotaError(err) {
    return Boolean(err && (err.code === 'resource-exhausted' || /quota|resource-exhausted/i.test(err.message || '')));
  }

  async function connectSupabase(sbConfig) {
    if (!sbConfig || !sbConfig.url || !sbConfig.anonKey) return null;
    if (!global.supabase || typeof global.supabase.createClient !== 'function') {
      await loadExternalScript(SUPABASE_CDN);
    }
    if (!global.supabase || typeof global.supabase.createClient !== 'function') {
      throw new Error('Supabase SDK loaded without createClient.');
    }
    supabaseClient = global.supabase.createClient(sbConfig.url, sbConfig.anonKey);
    return supabaseClient;
  }

  async function sbGetAll(key) {
    const { data, error } = await supabaseClient
      .from('mcq_documents')
      .select('id, data')
      .eq('collection', key);
    if (error) throw new Error(error.message || 'Supabase fetch failed');
    return (data || []).map((row) => ({ id: row.id, ...(row.data || {}) }));
  }

  async function sbUpsert(key, docObj) {
    const idStr = String(docObj.id);
    const { error } = await supabaseClient
      .from('mcq_documents')
      .upsert(
        {
          collection: key,
          id: idStr,
          data: docObj,
          updated_at: new Date().toISOString()
        },
        { onConflict: 'collection,id' }
      );
    if (error) throw new Error(error.message || 'Supabase upsert failed');
    return docObj;
  }

  async function sbUpsertMany(key, items) {
    const rows = (items || [])
      .filter((item) => item && item.id)
      .map((item) => ({
        collection: key,
        id: String(item.id),
        data: item,
        updated_at: new Date().toISOString()
      }));
    if (rows.length === 0) return;
    for (let i = 0; i < rows.length; i += 200) {
      const chunk = rows.slice(i, i + 200);
      const { error } = await supabaseClient
        .from('mcq_documents')
        .upsert(chunk, { onConflict: 'collection,id' });
      if (error) throw new Error(error.message || 'Supabase batch upsert failed');
    }
  }

  async function sbDelete(key, id) {
    const { error } = await supabaseClient
      .from('mcq_documents')
      .delete()
      .eq('collection', key)
      .eq('id', String(id));
    if (error) throw new Error(error.message || 'Supabase delete failed');
  }

  async function sbQueryByField(key, field, value) {
    const { data, error } = await supabaseClient
      .from('mcq_documents')
      .select('id, data')
      .eq('collection', key)
      .eq(`data->>${field}`, String(value));
    if (error) throw new Error(error.message || 'Supabase filtered query failed');
    return (data || []).map((row) => ({ id: row.id, ...(row.data || {}) }));
  }

  async function sbGetActivities() {
    const { data, error } = await supabaseClient
      .from('mcq_documents')
      .select('data')
      .eq('collection', 'mcq_meta')
      .eq('id', 'activities')
      .limit(1);
    if (error) throw new Error(error.message || 'Supabase activities fetch failed');
    if (Array.isArray(data) && data.length > 0 && data[0].data && Array.isArray(data[0].data.items)) {
      return data[0].data.items;
    }
    return null;
  }

  async function sbSaveActivities(activities) {
    return sbUpsert('mcq_meta', { id: 'activities', items: (activities || []).slice(0, 40) });
  }

  function subscribeSupabaseRealtime() {
    if (!supabaseClient || sbRealtimeChannel || typeof supabaseClient.channel !== 'function') return;
    try {
      sbRealtimeChannel = supabaseClient
        .channel('mcq-documents-sync')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'mcq_documents' },
          async (payload) => {
            if (activeProvider !== 'supabase') return;
            const changedCol = (payload.new && payload.new.collection) || (payload.old && payload.old.collection);
            if (!changedCol) return;
            try {
              if (changedCol === 'mcq_meta') {
                const items = await sbGetActivities();
                if (Array.isArray(items)) {
                  const nextJson = JSON.stringify(items);
                  if (memorySnapshots.activitiesJson !== nextJson) {
                    memorySnapshots.activitiesJson = nextJson;
                    const settings = getData(KEYS.SETTINGS, DEFAULT_SETTINGS);
                    saveLocalOnly(KEYS.SETTINGS, { ...settings, activities: items });
                    if (typeof global.dispatchEvent === 'function') {
                      global.dispatchEvent(new CustomEvent('cloudsync', { detail: { key: KEYS.SETTINGS } }));
                    }
                  }
                }
              } else if (CLOUD_ARRAY_KEYS.includes(changedCol)) {
                const nextItems = await sbGetAll(changedCol);
                const prevJson = JSON.stringify(memorySnapshots[changedCol] || []);
                const nextJson = JSON.stringify(nextItems);
                if (prevJson !== nextJson) {
                  applyCloudSnapshot(changedCol, nextItems);
                  if (typeof global.dispatchEvent === 'function') {
                    global.dispatchEvent(new CustomEvent('cloudsync', { detail: { key: changedCol } }));
                  }
                }
              }
            } catch (err) {
              console.warn('Supabase realtime refresh error:', err);
            }
          }
        )
        .subscribe();
    } catch (err) {
      console.warn('Supabase realtime channel unavailable:', err);
    }
  }

  function mirrorToSupabase(fn) {
    if (activeProvider === 'firebase' && supabaseClient) {
      Promise.resolve().then(fn).catch(() => {});
    }
  }

  async function failoverToSupabase(fbErr) {
    if (fbErr && isQuotaError(fbErr)) {
      recordCloudUsage({ error: fbErr.message || 'Firestore quota exhausted' });
    }
    if (getCloudMode() !== 'auto') return false;
    const sbConfig = getActiveSupabaseConfig();
    if (!supabaseClient && !sbConfig) return false;
    try {
      if (!supabaseClient && sbConfig) {
        await connectSupabase(sbConfig);
      }
      if (!supabaseClient) return false;
      activeProvider = 'supabase';
      cloudEnabled = true;
      cloudReady = true;
      cloudError = `Firebase fallback active (${fbErr?.message || 'Firestore unavailable'})`;
      subscribeSupabaseRealtime();
      if (typeof global.dispatchEvent === 'function') {
        global.dispatchEvent(new CustomEvent('cloudsync', { detail: { provider: 'supabase', fallback: true } }));
      }
      return true;
    } catch (sbErr) {
      console.error('Supabase failover failed:', sbErr);
      return false;
    }
  }

  async function writeDocToCloud(key, item) {
    const idStr = String(item.id);
    if (activeProvider === 'supabase') {
      return sbUpsert(key, item);
    }
    if (activeProvider === 'firebase' && cloudDb) {
      recordCloudUsage({ writes: 1 });
      try {
        await cloudDb.collection(key).doc(idStr).set(item);
        mirrorToSupabase(() => sbUpsert(key, item));
        return item;
      } catch (err) {
        if (await failoverToSupabase(err)) {
          return sbUpsert(key, item);
        }
        throw err;
      }
    }
    return item;
  }

  async function deleteDocFromCloud(key, oldId) {
    const idStr = String(oldId);
    if (activeProvider === 'supabase') {
      return sbDelete(key, idStr);
    }
    if (activeProvider === 'firebase' && cloudDb) {
      recordCloudUsage({ writes: 1 });
      try {
        await cloudDb.collection(key).doc(idStr).delete();
        mirrorToSupabase(() => sbDelete(key, idStr));
        return;
      } catch (err) {
        if (await failoverToSupabase(err)) {
          return sbDelete(key, idStr);
        }
        throw err;
      }
    }
  }

  async function writeActivitiesToCloud(activities) {
    const trimmed = (activities || []).slice(0, 40);
    if (activeProvider === 'supabase') {
      return sbSaveActivities(trimmed);
    }
    if (activeProvider === 'firebase' && cloudDb) {
      recordCloudUsage({ writes: 1 });
      try {
        await cloudDb.collection('mcq_meta').doc('activities').set({ items: trimmed });
        mirrorToSupabase(() => sbSaveActivities(trimmed));
        return;
      } catch (err) {
        if (await failoverToSupabase(err)) {
          return sbSaveActivities(trimmed);
        }
        throw err;
      }
    }
  }

  async function hydrateFromProvider(provider) {
    await Promise.all(
      CLOUD_ARRAY_KEYS.map(async (key) => {
        let cloudItems;
        if (provider === 'supabase') {
          cloudItems = await sbGetAll(key);
        } else {
          const snap = await cloudDb.collection(key).get();
          recordCloudUsage({ reads: Math.max(1, snap.size) });
          cloudItems = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
        }

        if (cloudItems.length > 0) {
          applyCloudSnapshot(key, cloudItems);
        } else {
          const localItems = getData(key, []);
          if (Array.isArray(localItems) && localItems.length > 0) {
            if (provider === 'supabase') {
              await sbUpsertMany(key, localItems);
            } else {
              recordCloudUsage({ writes: localItems.length });
              await Promise.all(
                localItems
                  .filter((item) => item && item.id)
                  .map((item) => cloudDb.collection(key).doc(String(item.id)).set(item))
              );
            }
            memorySnapshots[key] = localItems.map((i) => ({ ...i }));
          } else {
            applyCloudSnapshot(key, []);
          }
        }
      })
    );

    if (provider === 'supabase') {
      const items = await sbGetActivities();
      if (Array.isArray(items)) {
        const settings = getData(KEYS.SETTINGS, DEFAULT_SETTINGS);
        memorySnapshots.activitiesJson = JSON.stringify(items);
        saveLocalOnly(KEYS.SETTINGS, { ...settings, activities: items });
      } else {
        const localSettings = getData(KEYS.SETTINGS, DEFAULT_SETTINGS);
        if (Array.isArray(localSettings.activities) && localSettings.activities.length > 0) {
          memorySnapshots.activitiesJson = JSON.stringify(localSettings.activities);
          await sbSaveActivities(localSettings.activities);
        }
      }
    } else {
      const actDoc = await cloudDb.collection('mcq_meta').doc('activities').get();
      recordCloudUsage({ reads: 1 });
      if (actDoc.exists && Array.isArray(actDoc.data().items)) {
        const settings = getData(KEYS.SETTINGS, DEFAULT_SETTINGS);
        const items = actDoc.data().items;
        memorySnapshots.activitiesJson = JSON.stringify(items);
        saveLocalOnly(KEYS.SETTINGS, { ...settings, activities: items });
      } else {
        const localSettings = getData(KEYS.SETTINGS, DEFAULT_SETTINGS);
        if (Array.isArray(localSettings.activities) && localSettings.activities.length > 0) {
          recordCloudUsage({ writes: 1 });
          memorySnapshots.activitiesJson = JSON.stringify(localSettings.activities);
          await cloudDb.collection('mcq_meta').doc('activities').set({ items: localSettings.activities.slice(0, 40) });
        }
      }
    }
    activitiesHydrated = true;
  }

  function isFastAuthPage() {
    try {
      const p = (global.location && global.location.pathname ? global.location.pathname : '').toLowerCase();
      return /\/(?:student|admin)\/(?:login|register)\.html$/.test(p);
    } catch {
      return false;
    }
  }

  function subscribeFirebaseRealtime() {
    if (!cloudDb) return;
    CLOUD_ARRAY_KEYS.forEach((key) => {
      const unsub = cloudDb.collection(key).onSnapshot((snap) => {
        if (activeProvider !== 'firebase') return;
        if (snap.metadata && snap.metadata.hasPendingWrites) return;
        const changeCount = typeof snap.docChanges === 'function' ? snap.docChanges().length : 0;
        if (changeCount > 0) recordCloudUsage({ reads: changeCount });
        const nextItems = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
        const prevJson = JSON.stringify(memorySnapshots[key] || []);
        const nextJson = JSON.stringify(nextItems);
        if (prevJson !== nextJson) {
          applyCloudSnapshot(key, nextItems);
          if (typeof global.dispatchEvent === 'function') {
            global.dispatchEvent(new CustomEvent('cloudsync', { detail: { key } }));
          }
        }
      });
      unsubscribers.push(unsub);
    });

    const unsubAct = cloudDb.collection('mcq_meta').doc('activities').onSnapshot((doc) => {
      if (activeProvider !== 'firebase') return;
      if (!doc.exists || (doc.metadata && doc.metadata.hasPendingWrites)) return;
      const items = doc.data().items;
      if (!Array.isArray(items)) return;
      const nextJson = JSON.stringify(items);
      if (memorySnapshots.activitiesJson !== nextJson) {
        memorySnapshots.activitiesJson = nextJson;
        const settings = getData(KEYS.SETTINGS, DEFAULT_SETTINGS);
        saveLocalOnly(KEYS.SETTINGS, { ...settings, activities: items });
        if (typeof global.dispatchEvent === 'function') {
          global.dispatchEvent(new CustomEvent('cloudsync', { detail: { key: KEYS.SETTINGS } }));
        }
      }
    });
    unsubscribers.push(unsubAct);
  }

  async function initCloudSync() {
    const mode = getCloudMode();
    const fbConfig = getActiveFirebaseConfig();
    const sbConfig = getActiveSupabaseConfig();
    const skipFullHydrate = isFastAuthPage();

    if (
      (mode === 'firebase' && !fbConfig) ||
      (mode === 'supabase' && !sbConfig) ||
      (mode === 'auto' && !fbConfig && !sbConfig)
    ) {
      cloudEnabled = false;
      activeProvider = null;
      cloudReady = true;
      return false;
    }

    // Prepare Supabase in advance when enabled for direct use or automatic fallback
    if (sbConfig && mode !== 'firebase') {
      try {
        await connectSupabase(sbConfig);
      } catch (sbInitErr) {
        console.warn('Supabase initialization warning:', sbInitErr);
        if (mode === 'supabase') {
          cloudError = sbInitErr.message || 'Supabase connection failed.';
          cloudEnabled = false;
          activeProvider = null;
          cloudReady = true;
          return false;
        }
      }
    }

    // Mode 1: Direct Supabase PostgreSQL
    if (mode === 'supabase') {
      try {
        activeProvider = 'supabase';
        cloudEnabled = true;
        if (!skipFullHydrate) {
          await hydrateFromProvider('supabase');
          subscribeSupabaseRealtime();
        }
        cloudReady = true;
        cloudError = null;
        return true;
      } catch (err) {
        console.error('Supabase Cloud Sync initialization failed:', err);
        cloudError = err.message || 'Supabase connection failed.';
        cloudEnabled = false;
        activeProvider = null;
        cloudReady = true;
        return false;
      }
    }

    // Mode 2: Try Firebase first (or fallback to Supabase if configured in 'auto' mode)
    if (fbConfig) {
      try {
        if (!global.firebase || !global.firebase.firestore) {
          await loadExternalScript('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
          await loadExternalScript('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore-compat.js');
        }

        const app = global.firebase.apps && global.firebase.apps.length
          ? global.firebase.apps[0]
          : global.firebase.initializeApp(fbConfig);

        cloudDb = app.firestore();
        try {
          cloudDb.settings({ experimentalAutoDetectLongPolling: true });
        } catch {
          // ignore if settings already applied
        }

        activeProvider = 'firebase';
        cloudEnabled = true;
        if (!skipFullHydrate) {
          await hydrateFromProvider('firebase');
          subscribeFirebaseRealtime();
          if (supabaseClient) subscribeSupabaseRealtime();
        }

        cloudReady = true;
        cloudError = null;
        return true;
      } catch (fbErr) {
        console.error('Firebase Cloud Sync initialization failed:', fbErr);
        cloudDb = null;

        if (mode === 'auto' && supabaseClient) {
          try {
            activeProvider = 'supabase';
            cloudEnabled = true;
            if (!skipFullHydrate) {
              await hydrateFromProvider('supabase');
              subscribeSupabaseRealtime();
            }
            cloudError = `Firebase fallback active (${fbErr.message || 'Firestore unavailable'})`;
            cloudReady = true;
            return true;
          } catch (sbErr) {
            console.error('Supabase fallback hydration failed:', sbErr);
            cloudError = `Firebase: ${fbErr.message}; Supabase fallback: ${sbErr.message}`;
          }
        } else {
          cloudError = fbErr.message || 'Cloud connection failed.';
        }

        cloudEnabled = false;
        activeProvider = null;
        cloudReady = true;
        return false;
      }
    }

    // Mode 3: 'auto' with only Supabase configured
    if (supabaseClient) {
      try {
        activeProvider = 'supabase';
        cloudEnabled = true;
        if (!skipFullHydrate) {
          await hydrateFromProvider('supabase');
          subscribeSupabaseRealtime();
        }
        cloudReady = true;
        cloudError = null;
        return true;
      } catch (err) {
        console.error('Supabase Cloud Sync initialization failed:', err);
        cloudError = err.message || 'Supabase connection failed.';
      }
    }

    cloudEnabled = false;
    activeProvider = null;
    cloudReady = true;
    return false;
  }

  function ensureReady() {
    if (!readyPromise) {
      readyPromise = initCloudSync();
    }
    return readyPromise;
  }

  async function ensureConnectedForAction() {
    await ensureReady();
    if (isCloudConfigured() && (!cloudEnabled || !activeProvider)) {
      readyPromise = initCloudSync();
      await readyPromise;
    }
    if (isCloudConfigured() && (!cloudEnabled || !activeProvider)) {
      throw new Error(cloudError || 'Unable to connect to cloud database. Please check your internet connection and try again.');
    }
    return Boolean(cloudEnabled && activeProvider);
  }

  /**
   * Atomically upsert a single document to the active cloud DB (Firebase or Supabase fallback) + LocalStorage.
   * Awaits server acknowledgement so concurrent registrations never silently drop.
   */
  async function upsertDoc(key, docObj) {
    if (!docObj || !docObj.id) {
      throw new Error('Document must have an id.');
    }
    const idStr = String(docObj.id);
    markDocPending(key, idStr, true);
    try {
      const connected = await ensureConnectedForAction();
      if (connected) {
        await writeDocToCloud(key, docObj);
      }
      mergeDocsIntoLocal(key, [docObj]);
      return docObj;
    } catch (err) {
      if (isQuotaError(err)) {
        recordCloudUsage({ error: err.message || 'Firestore write quota exhausted' });
      }
      throw err;
    } finally {
      markDocPending(key, idStr, false);
    }
  }

  /**
   * Live query by field (queries Firestore or Supabase directly when connected and merges into LocalStorage).
   */
  async function queryByField(key, field, value) {
    const connected = await ensureConnectedForAction();
    if (connected) {
      let docs;
      if (activeProvider === 'supabase') {
        docs = await sbQueryByField(key, field, value);
      } else {
        try {
          const snap = await cloudDb.collection(key).where(field, '==', value).get();
          recordCloudUsage({ reads: Math.max(1, snap.size) });
          docs = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
        } catch (err) {
          if (await failoverToSupabase(err)) {
            docs = await sbQueryByField(key, field, value);
          } else {
            throw err;
          }
        }
      }
      if (docs.length > 0) {
        mergeDocsIntoLocal(key, docs);
      }
      return docs;
    }
    const local = getData(key, []);
    return local.filter((item) => item && item[field] === value);
  }

  /**
   * Force-refresh a collection from the active cloud DB into LocalStorage.
   */
  async function refreshCollection(key) {
    const connected = await ensureConnectedForAction();
    if (!connected) return getData(key, []);
    let items;
    if (activeProvider === 'supabase') {
      items = await sbGetAll(key);
    } else {
      try {
        const snap = await cloudDb.collection(key).get();
        recordCloudUsage({ reads: Math.max(1, snap.size) });
        items = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
      } catch (err) {
        if (await failoverToSupabase(err)) {
          items = await sbGetAll(key);
        } else {
          throw err;
        }
      }
    }
    applyCloudSnapshot(key, items);
    return getData(key, []);
  }

  function onReady(callback) {
    if (typeof callback !== 'function') return;
    const run = () => {
      ensureReady().finally(() => callback());
    };
    if (typeof document === 'undefined' || document.readyState !== 'loading') {
      run();
    } else {
      document.addEventListener('DOMContentLoaded', run);
    }
  }

  async function pushLocalDataToCloud() {
    await ensureReady();
    if (!cloudEnabled || !activeProvider) {
      throw new Error('Cloud Sync is not connected yet.');
    }
    for (const key of CLOUD_ARRAY_KEYS) {
      const items = getData(key, []);
      if (activeProvider === 'supabase') {
        await sbUpsertMany(key, items);
      } else {
        try {
          for (const item of items) {
            if (item && item.id) {
              await cloudDb.collection(key).doc(String(item.id)).set(item);
            }
          }
          if (supabaseClient) await sbUpsertMany(key, items);
        } catch (err) {
          if (await failoverToSupabase(err)) {
            await sbUpsertMany(key, items);
          } else {
            throw err;
          }
        }
      }
      memorySnapshots[key] = items.map((i) => ({ ...i }));
    }
    const settings = getData(KEYS.SETTINGS, DEFAULT_SETTINGS);
    if (Array.isArray(settings.activities) && settings.activities.length) {
      await writeActivitiesToCloud(settings.activities);
    }
    return true;
  }

  function saveFirebaseOverride(configObj) {
    localStorage.setItem(LOCAL_CLOUD_OVERRIDE_KEY, JSON.stringify(configObj));
  }

  function clearFirebaseOverride() {
    localStorage.removeItem(LOCAL_CLOUD_OVERRIDE_KEY);
  }

  function saveSupabaseOverride(configObj) {
    localStorage.setItem(LOCAL_SUPABASE_OVERRIDE_KEY, JSON.stringify({
      url: String(configObj.url || '').trim(),
      anonKey: String(configObj.anonKey || '').trim()
    }));
  }

  function clearSupabaseOverride() {
    localStorage.removeItem(LOCAL_SUPABASE_OVERRIDE_KEY);
  }

  function saveCloudModeOverride(mode) {
    if (mode === 'auto' || mode === 'supabase' || mode === 'firebase') {
      localStorage.setItem(LOCAL_CLOUD_MODE_OVERRIDE_KEY, mode);
    } else {
      localStorage.removeItem(LOCAL_CLOUD_MODE_OVERRIDE_KEY);
    }
  }

  function clearCloudModeOverride() {
    localStorage.removeItem(LOCAL_CLOUD_MODE_OVERRIDE_KEY);
  }

  global.StorageManager = {
    KEYS,
    saveData,
    getData,
    updateData,
    deleteData,
    generateId,
    logActivity,
    initializeStorage,
    clearWorkspaceData,
    initializeDemoData: initializeStorage,
    clearDemoData: clearWorkspaceData,
    exportBackupJSON,
    importBackupJSON,
    isCloudConfigured,
    getCloudStatus,
    ensureReady,
    onReady,
    flushCloudWrites,
    upsertDoc,
    queryByField,
    refreshCollection,
    pushLocalDataToCloud,
    saveFirebaseOverride,
    clearFirebaseOverride,
    saveSupabaseOverride,
    clearSupabaseOverride,
    saveCloudModeOverride,
    clearCloudModeOverride,
    getUsageMetrics,
    resetUsageMetrics,
    getAlertConfig,
    saveAlertConfig,
    getStorageBreakdown,
    evaluateSystemAlerts
  };

  global.saveData = saveData;
  global.getData = getData;
  global.updateData = updateData;
  global.deleteData = deleteData;
  global.initializeDemoData = initializeStorage;

  initializeStorage(false);
  if (typeof document !== 'undefined' && document.head) {
    ensureReady();
  }
})(window);
