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

  const DEFAULT_SETTINGS = {
    initialized: false,
    theme: 'light',
    rememberedEmail: '',
    rememberedAdmin: '',
    activities: []
  };

  let cloudDb = null;
  let cloudEnabled = false;
  let cloudReady = false;
  let cloudError = null;
  let readyPromise = null;
  const memorySnapshots = {};
  const unsubscribers = [];
  const pendingWrites = new Set();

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

  function isCloudConfigured() {
    return Boolean(getActiveFirebaseConfig());
  }

  function getCloudStatus() {
    return {
      configured: isCloudConfigured(),
      connected: cloudEnabled && cloudReady,
      error: cloudError
    };
  }

  function saveLocalOnly(key, data) {
    try {
      localStorage.setItem(key, JSON.stringify(data));
      return true;
    } catch (err) {
      console.error('LocalStorage save error for key:', key, err);
      return false;
    }
  }

  function syncArrayDiffToCloud(key, nextArr) {
    if (!cloudDb || !cloudEnabled || !Array.isArray(nextArr)) return;
    const prevArr = Array.isArray(memorySnapshots[key]) ? memorySnapshots[key] : [];
    const prevMap = new Map(prevArr.filter((i) => i && i.id).map((i) => [i.id, JSON.stringify(i)]));
    const nextMap = new Map(nextArr.filter((i) => i && i.id).map((i) => [i.id, i]));

    const col = cloudDb.collection(key);

    nextArr.forEach((item) => {
      if (!item || !item.id) return;
      const serialized = JSON.stringify(item);
      if (prevMap.get(item.id) !== serialized) {
        trackWrite(
          col.doc(String(item.id)).set(item).catch((err) => {
            console.error(`Firestore set error (${key}/${item.id}):`, err);
          })
        );
      }
    });

    prevMap.forEach((_, oldId) => {
      if (!nextMap.has(oldId)) {
        trackWrite(
          col.doc(String(oldId)).delete().catch((err) => {
            console.error(`Firestore delete error (${key}/${oldId}):`, err);
          })
        );
      }
    });

    memorySnapshots[key] = nextArr.map((i) => ({ ...i }));
  }

  function syncActivitiesToCloud(activities) {
    if (!cloudDb || !cloudEnabled || !Array.isArray(activities)) return;
    trackWrite(
      cloudDb
        .collection('mcq_meta')
        .doc('activities')
        .set({ items: activities.slice(0, 40) })
        .catch((err) => console.error('Firestore activities sync error:', err))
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
  function loadExternalScript(src) {
    return new Promise((resolve, reject) => {
      if (typeof document === 'undefined' || !document.head) {
        reject(new Error('No DOM head available'));
        return;
      }
      const existing = Array.from(document.querySelectorAll('script')).find((s) => s.src === src);
      if (existing) {
        resolve();
        return;
      }
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error(`Failed to load ${src}`));
      document.head.appendChild(s);
    });
  }

  function applyCloudSnapshot(key, items) {
    memorySnapshots[key] = items.map((i) => ({ ...i }));
    saveLocalOnly(key, items);
  }

  async function initCloudSync() {
    const fbConfig = getActiveFirebaseConfig();
    if (!fbConfig) {
      cloudEnabled = false;
      cloudReady = true;
      return false;
    }

    try {
      if (!global.firebase || !global.firebase.firestore) {
        await loadExternalScript('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
        await loadExternalScript('https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore-compat.js');
      }

      const app = global.firebase.apps && global.firebase.apps.length
        ? global.firebase.apps[0]
        : global.firebase.initializeApp(fbConfig);

      cloudDb = app.firestore();
      cloudEnabled = true;

      // Initial hydrate from Firestore (or migrate existing local items if cloud collection is empty)
      await Promise.all(
        CLOUD_ARRAY_KEYS.map(async (key) => {
          const snap = await cloudDb.collection(key).get();
          const cloudItems = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
          if (cloudItems.length > 0) {
            applyCloudSnapshot(key, cloudItems);
          } else {
            const localItems = getData(key, []);
            if (Array.isArray(localItems) && localItems.length > 0) {
              await Promise.all(
                localItems
                  .filter((item) => item && item.id)
                  .map((item) => cloudDb.collection(key).doc(String(item.id)).set(item))
              );
              memorySnapshots[key] = localItems.map((i) => ({ ...i }));
            } else {
              applyCloudSnapshot(key, []);
            }
          }
        })
      );

      // Hydrate or migrate activities
      const actDoc = await cloudDb.collection('mcq_meta').doc('activities').get();
      if (actDoc.exists && Array.isArray(actDoc.data().items)) {
        const settings = getData(KEYS.SETTINGS, DEFAULT_SETTINGS);
        const items = actDoc.data().items;
        memorySnapshots.activitiesJson = JSON.stringify(items);
        saveLocalOnly(KEYS.SETTINGS, { ...settings, activities: items });
      } else {
        const localSettings = getData(KEYS.SETTINGS, DEFAULT_SETTINGS);
        if (Array.isArray(localSettings.activities) && localSettings.activities.length > 0) {
          memorySnapshots.activitiesJson = JSON.stringify(localSettings.activities);
          await cloudDb.collection('mcq_meta').doc('activities').set({ items: localSettings.activities.slice(0, 40) });
        }
      }

      // Subscribe to real-time updates
      CLOUD_ARRAY_KEYS.forEach((key) => {
        const unsub = cloudDb.collection(key).onSnapshot((snap) => {
          if (snap.metadata && snap.metadata.hasPendingWrites) return;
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

      cloudReady = true;
      cloudError = null;
      return true;
    } catch (err) {
      console.error('Firebase Cloud Sync initialization failed:', err);
      cloudError = err.message || 'Cloud connection failed.';
      cloudEnabled = false;
      cloudReady = true;
      return false;
    }
  }

  function ensureReady() {
    if (!readyPromise) {
      readyPromise = initCloudSync();
    }
    return readyPromise;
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
    if (!cloudDb || !cloudEnabled) {
      throw new Error('Firebase Cloud Sync is not connected yet.');
    }
    for (const key of CLOUD_ARRAY_KEYS) {
      const items = getData(key, []);
      for (const item of items) {
        if (item && item.id) {
          await cloudDb.collection(key).doc(String(item.id)).set(item);
        }
      }
      memorySnapshots[key] = items.map((i) => ({ ...i }));
    }
    const settings = getData(KEYS.SETTINGS, DEFAULT_SETTINGS);
    if (Array.isArray(settings.activities) && settings.activities.length) {
      await cloudDb.collection('mcq_meta').doc('activities').set({ items: settings.activities.slice(0, 40) });
    }
    return true;
  }

  function saveFirebaseOverride(configObj) {
    localStorage.setItem(LOCAL_CLOUD_OVERRIDE_KEY, JSON.stringify(configObj));
  }

  function clearFirebaseOverride() {
    localStorage.removeItem(LOCAL_CLOUD_OVERRIDE_KEY);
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
    pushLocalDataToCloud,
    saveFirebaseOverride,
    clearFirebaseOverride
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
