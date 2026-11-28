/**
 * Centralized LocalStorage Data Management System
 * ------------------------------------------------------------
 * Manages:
 *   mcq_users, mcq_admin, mcq_assessments, mcq_questions,
 *   mcq_enrollments, mcq_results, mcq_exam_sessions, mcq_settings
 *
 * Clean empty-state initialization (no sample/demo records).
 */
(function (global) {
  'use strict';

  const KEYS = global.APP_CONFIG.STORAGE_KEYS;

  const DEFAULT_SETTINGS = {
    initialized: false,
    theme: 'light',
    rememberedEmail: '',
    rememberedAdmin: '',
    activities: []
  };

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

  function saveData(key, data) {
    try {
      localStorage.setItem(key, JSON.stringify(data));
      return true;
    } catch (err) {
      console.error('LocalStorage saveData error for key:', key, err);
      return false;
    }
  }

  function getData(key, fallback = []) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) {
        if (Array.isArray(fallback)) return [...fallback];
        if (fallback && typeof fallback === 'object') return { ...fallback };
        return fallback;
      }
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

  /**
   * Ensure all storage keys exist as clean empty collections on first visit.
   * Never seeds pre-populated records and never overwrites existing user data.
   */
  function initializeStorage(force = false) {
    const existingSettings = getData(KEYS.SETTINGS, null);
    if (!force && existingSettings && existingSettings.initialized) {
      if (!localStorage.getItem(KEYS.ADMIN)) saveData(KEYS.ADMIN, []);
      if (!localStorage.getItem(KEYS.USERS)) saveData(KEYS.USERS, []);
      if (!localStorage.getItem(KEYS.ASSESSMENTS)) saveData(KEYS.ASSESSMENTS, []);
      if (!localStorage.getItem(KEYS.QUESTIONS)) saveData(KEYS.QUESTIONS, []);
      if (!localStorage.getItem(KEYS.ENROLLMENTS)) saveData(KEYS.ENROLLMENTS, []);
      if (!localStorage.getItem(KEYS.RESULTS)) saveData(KEYS.RESULTS, []);
      if (!localStorage.getItem(KEYS.EXAM_SESSIONS)) saveData(KEYS.EXAM_SESSIONS, []);
      if (!localStorage.getItem(KEYS.RETAKE_REQUESTS)) saveData(KEYS.RETAKE_REQUESTS, []);
      return false;
    }

    const preservedTheme = existingSettings && existingSettings.theme ? existingSettings.theme : 'light';
    const existingAdmins = getData(KEYS.ADMIN, []);

    if (force || localStorage.getItem(KEYS.ADMIN) === null) {
      saveData(KEYS.ADMIN, Array.isArray(existingAdmins) && !force ? existingAdmins : []);
    }
    if (force || localStorage.getItem(KEYS.USERS) === null) saveData(KEYS.USERS, []);
    if (force || localStorage.getItem(KEYS.ASSESSMENTS) === null) saveData(KEYS.ASSESSMENTS, []);
    if (force || localStorage.getItem(KEYS.QUESTIONS) === null) saveData(KEYS.QUESTIONS, []);
    if (force || localStorage.getItem(KEYS.ENROLLMENTS) === null) saveData(KEYS.ENROLLMENTS, []);
    if (force || localStorage.getItem(KEYS.RESULTS) === null) saveData(KEYS.RESULTS, []);
    if (force || localStorage.getItem(KEYS.EXAM_SESSIONS) === null) saveData(KEYS.EXAM_SESSIONS, []);
    if (force || localStorage.getItem(KEYS.RETAKE_REQUESTS) === null) saveData(KEYS.RETAKE_REQUESTS, []);

    saveData(KEYS.SETTINGS, {
      ...DEFAULT_SETTINGS,
      theme: preservedTheme,
      initialized: true,
      activities: []
    });

    return true;
  }

  /**
   * Clear assessment, participant, enrollment, question, and result data
   * while preserving registered admin accounts and theme preference.
   */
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
    importBackupJSON
  };

  global.saveData = saveData;
  global.getData = getData;
  global.updateData = updateData;
  global.deleteData = deleteData;
  global.initializeDemoData = initializeStorage;

  initializeStorage(false);
})(window);
