/**
 * Authentication, Session Management & Shared Enterprise UI Shell
 * ------------------------------------------------------------
 * Handles:
 * - Admin registration & login against LocalStorage (mcq_admin)
 * - Student registration, login, remember me, password reset
 * - Light/Dark theme persistence
 * - Toast notifications, Confirmation modals, Loading overlay
 * - Responsive Sidebar & Topbar layout injection
 */
(function (global) {
  'use strict';

  const { KEYS, getData, saveData, generateId, logActivity, upsertDoc, queryByField, refreshCollection } = global.StorageManager;
  const { SESSION_KEYS } = global.APP_CONFIG;

  /* ----------------------------------------------------------
   * 1. HTML Escaping & Formatting Helpers
   * ---------------------------------------------------------- */
  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function formatDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function formatDuration(seconds) {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
    if (mins > 0) return `${mins}m ${secs}s`;
    return `${secs}s`;
  }

  function timeAgo(iso) {
    if (!iso) return '';
    const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
    if (diff < 60) return 'Just now';
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return `${Math.floor(diff / 86400)}d ago`;
  }

  /* ----------------------------------------------------------
   * 2. Theme Management (Light / Dark)
   * ---------------------------------------------------------- */
  function applyTheme(theme) {
    const isDark = theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    const settings = getData(KEYS.SETTINGS, { theme: 'light' });
    saveData(KEYS.SETTINGS, { ...settings, theme: isDark ? 'dark' : 'light' });
    document.querySelectorAll('[data-theme-icon]').forEach((el) => {
      el.setAttribute('data-lucide', isDark ? 'sun' : 'moon');
    });
    if (global.lucide) global.lucide.createIcons();
    window.dispatchEvent(new CustomEvent('themechange', { detail: { theme: isDark ? 'dark' : 'light' } }));
  }

  function initTheme() {
    const settings = getData(KEYS.SETTINGS, { theme: 'light' });
    applyTheme(settings.theme === 'dark' ? 'dark' : 'light');
  }

  function toggleTheme() {
    const isDark = document.documentElement.classList.contains('dark');
    applyTheme(isDark ? 'light' : 'dark');
  }

  /* ----------------------------------------------------------
   * 3. Toast Notifications & Confirmation Modal
   * ---------------------------------------------------------- */
  function ensureToastContainer() {
    let container = document.getElementById('toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toast-container';
      container.className = 'fixed bottom-5 right-5 z-[100] flex flex-col gap-2.5 max-w-sm w-full pointer-events-none px-4 sm:px-0';
      document.body.appendChild(container);
    }
    return container;
  }

  function showToast(message, type = 'info', duration = 3500) {
    const container = ensureToastContainer();
    const palette = {
      success: 'bg-emerald-600 text-white border-emerald-500',
      error: 'bg-rose-600 text-white border-rose-500',
      warning: 'bg-amber-500 text-slate-950 border-amber-400',
      info: 'bg-slate-900 dark:bg-indigo-600 text-white border-slate-700 dark:border-indigo-500'
    };
    const icons = {
      success: 'check-circle-2',
      error: 'alert-octagon',
      warning: 'alert-triangle',
      info: 'info'
    };

    const toast = document.createElement('div');
    toast.className = `toast-enter pointer-events-auto flex items-start gap-3 px-4 py-3 rounded-xl shadow-xl border text-sm font-medium ${palette[type] || palette.info}`;
    toast.innerHTML = `
      <i data-lucide="${icons[type] || 'info'}" class="w-5 h-5 shrink-0 mt-0.5"></i>
      <div class="flex-1 leading-snug">${escapeHtml(message)}</div>
      <button type="button" class="opacity-80 hover:opacity-100 shrink-0" aria-label="Dismiss">
        <i data-lucide="x" class="w-4 h-4"></i>
      </button>
    `;

    const closeBtn = toast.querySelector('button');
    const remove = () => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(8px)';
      toast.style.transition = 'all 0.2s ease';
      setTimeout(() => toast.remove(), 200);
    };
    closeBtn.addEventListener('click', remove);
    container.appendChild(toast);
    if (global.lucide) global.lucide.createIcons({ nodes: [toast] });

    if (duration > 0) {
      setTimeout(remove, duration);
    }
  }

  function showConfirm({
    title = 'Confirm Action',
    message = 'Are you sure you want to proceed?',
    confirmText = 'Confirm',
    cancelText = 'Cancel',
    variant = 'danger'
  }) {
    return new Promise((resolve) => {
      const existing = document.getElementById('global-confirm-modal');
      if (existing) existing.remove();

      const btnClass =
        variant === 'danger'
          ? 'bg-rose-600 hover:bg-rose-700 text-white'
          : variant === 'warning'
            ? 'bg-amber-500 hover:bg-amber-600 text-slate-950'
            : 'bg-indigo-600 hover:bg-indigo-700 text-white';

      const iconName = variant === 'danger' ? 'alert-triangle' : 'help-circle';
      const iconBg =
        variant === 'danger'
          ? 'bg-rose-100 text-rose-600 dark:bg-rose-500/20 dark:text-rose-400'
          : 'bg-indigo-100 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-400';

      const overlay = document.createElement('div');
      overlay.id = 'global-confirm-modal';
      overlay.className = 'fixed inset-0 z-[110] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-fade-in';
      overlay.innerHTML = `
        <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl animate-fade-up">
          <div class="flex items-start gap-4">
            <div class="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${iconBg}">
              <i data-lucide="${iconName}" class="w-5 h-5"></i>
            </div>
            <div class="flex-1">
              <h3 class="text-lg font-bold text-slate-900 dark:text-white">${escapeHtml(title)}</h3>
              <p class="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">${escapeHtml(message)}</p>
            </div>
          </div>
          <div class="mt-6 flex items-center justify-end gap-3">
            <button type="button" id="confirm-cancel-btn" class="px-4 py-2 rounded-xl text-sm font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
              ${escapeHtml(cancelText)}
            </button>
            <button type="button" id="confirm-ok-btn" class="px-4 py-2 rounded-xl text-sm font-semibold shadow-sm transition ${btnClass}">
              ${escapeHtml(confirmText)}
            </button>
          </div>
        </div>
      `;

      const cleanup = (result) => {
        overlay.remove();
        resolve(result);
      };

      overlay.querySelector('#confirm-cancel-btn').addEventListener('click', () => cleanup(false));
      overlay.querySelector('#confirm-ok-btn').addEventListener('click', () => cleanup(true));
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) cleanup(false);
      });

      document.body.appendChild(overlay);
      if (global.lucide) global.lucide.createIcons({ nodes: [overlay] });
    });
  }

  function showLoading(text = 'Processing...') {
    let loader = document.getElementById('global-loading-overlay');
    if (!loader) {
      loader = document.createElement('div');
      loader.id = 'global-loading-overlay';
      loader.className = 'fixed inset-0 z-[120] flex flex-col items-center justify-center bg-slate-950/50 backdrop-blur-sm';
      loader.innerHTML = `
        <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl px-7 py-6 shadow-2xl flex flex-col items-center gap-3">
          <div class="loader-spinner"></div>
          <span id="global-loading-text" class="text-sm font-medium text-slate-700 dark:text-slate-200"></span>
        </div>
      `;
      document.body.appendChild(loader);
    }
    loader.querySelector('#global-loading-text').textContent = text;
    loader.classList.remove('hidden');
  }

  function hideLoading() {
    const loader = document.getElementById('global-loading-overlay');
    if (loader) loader.classList.add('hidden');
  }

  /* ----------------------------------------------------------
   * 4. Authentication & Session Helpers
   * ---------------------------------------------------------- */
  function getAdminsList() {
    const raw = getData(KEYS.ADMIN, []);
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === 'object' && raw.email) return [raw];
    return [];
  }

  function getAdminSession() {
    try {
      const raw = sessionStorage.getItem(SESSION_KEYS.ADMIN_SESSION);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  const PERSISTED_STUDENT_KEY = 'mcq_student_persisted_session';

  function getStudentSession() {
    try {
      let raw = sessionStorage.getItem(SESSION_KEYS.STUDENT_SESSION);
      if (!raw) {
        raw = localStorage.getItem(PERSISTED_STUDENT_KEY);
        if (raw) {
          sessionStorage.setItem(SESSION_KEYS.STUDENT_SESSION, raw);
        }
      }
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const users = getData(KEYS.USERS, []);
      const fresh = users.find((u) => u.id === parsed.id);
      if (fresh) {
        if (fresh.status === 'Inactive' || fresh.status === 'Suspended') {
          sessionStorage.removeItem(SESSION_KEYS.STUDENT_SESSION);
          localStorage.removeItem(PERSISTED_STUDENT_KEY);
          return null;
        }
        return fresh;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  function validateAdminRegistration({ fullName, email, username, password, confirmPassword }) {
    const cleanName = (fullName || '').trim();
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanUsername = (username || '').trim().toLowerCase();

    if (!cleanName || cleanName.length < 2) {
      return { ok: false, error: 'Please enter your full name (at least 2 characters).' };
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      return { ok: false, error: 'Please enter a valid email address.' };
    }
    if (!cleanUsername || cleanUsername.length < 3 || !/^[a-z0-9._-]+$/i.test(cleanUsername)) {
      return { ok: false, error: 'Username must be at least 3 characters (letters, numbers, ., _, -).' };
    }
    if (!password || password.length < 6) {
      return { ok: false, error: 'Password must be at least 6 characters long.' };
    }
    if (password !== confirmPassword) {
      return { ok: false, error: 'Passwords do not match.' };
    }
    return { ok: true, cleanName, cleanEmail, cleanUsername };
  }

  function registerAdmin({ fullName, email, username, department, password, confirmPassword }) {
    const v = validateAdminRegistration({ fullName, email, username, password, confirmPassword });
    if (!v.ok) return v;

    const admins = getAdminsList();
    if (admins.some((a) => (a.email || '').toLowerCase() === v.cleanEmail)) {
      return { ok: false, error: 'An administrator account with this email already exists.' };
    }
    if (admins.some((a) => (a.username || '').toLowerCase() === v.cleanUsername)) {
      return { ok: false, error: 'This admin username is already taken.' };
    }

    const newAdmin = {
      id: generateId('ADM'),
      name: v.cleanName,
      email: v.cleanEmail,
      username: v.cleanUsername,
      department: (department || 'Administration').trim(),
      password,
      role: 'Platform Administrator',
      createdAt: new Date().toISOString()
    };

    saveData(KEYS.ADMIN, [newAdmin, ...admins]);
    logActivity('admin', `New administrator registered: ${newAdmin.name} (${newAdmin.email})`, newAdmin.name);
    return { ok: true, admin: newAdmin };
  }

  async function registerAdminAsync({ fullName, email, username, department, password, confirmPassword }) {
    const v = validateAdminRegistration({ fullName, email, username, password, confirmPassword });
    if (!v.ok) return v;

    try {
      const [cloudEmailHits, cloudUserHits] = await Promise.all([
        queryByField(KEYS.ADMIN, 'email', v.cleanEmail),
        queryByField(KEYS.ADMIN, 'username', v.cleanUsername)
      ]);
      const admins = getAdminsList();
      if (cloudEmailHits.length > 0 || admins.some((a) => (a.email || '').toLowerCase() === v.cleanEmail)) {
        return { ok: false, error: 'An administrator account with this email already exists.' };
      }
      if (cloudUserHits.length > 0 || admins.some((a) => (a.username || '').toLowerCase() === v.cleanUsername)) {
        return { ok: false, error: 'This admin username is already taken.' };
      }

      const newAdmin = {
        id: generateId('ADM'),
        name: v.cleanName,
        email: v.cleanEmail,
        username: v.cleanUsername,
        department: (department || 'Administration').trim(),
        password,
        role: 'Platform Administrator',
        createdAt: new Date().toISOString()
      };

      await upsertDoc(KEYS.ADMIN, newAdmin);
      logActivity('admin', `New administrator registered: ${newAdmin.name} (${newAdmin.email})`, newAdmin.name);
      return { ok: true, admin: newAdmin };
    } catch (err) {
      return { ok: false, error: err.message || 'Unable to save admin account to cloud database.' };
    }
  }

  async function loginAdminAsync(identifier, password, rememberMe = false) {
    try {
      const idNorm = (identifier || '').trim().toLowerCase();
      if (idNorm) {
        const field = idNorm.includes('@') ? 'email' : 'username';
        await queryByField(KEYS.ADMIN, field, idNorm);
      }
    } catch {
      // fall back to local cache if query fails
    }
    return loginAdmin(identifier, password, rememberMe);
  }

  async function resetAdminPasswordAsync(email, newPassword) {
    const cleanEmail = (email || '').trim().toLowerCase();
    if (!newPassword || newPassword.length < 6) {
      return { ok: false, error: 'New password must be at least 6 characters.' };
    }
    try {
      await queryByField(KEYS.ADMIN, 'email', cleanEmail);
      const admins = getAdminsList();
      const idx = admins.findIndex((a) => (a.email || '').toLowerCase() === cleanEmail);
      if (idx === -1) {
        return { ok: false, error: 'No administrator account found with that email address.' };
      }
      const updated = { ...admins[idx], password: newPassword };
      await upsertDoc(KEYS.ADMIN, updated);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message || 'Failed to update admin password.' };
    }
  }

  function loginAdmin(identifier, password, rememberMe = false) {
    const admins = getAdminsList();
    if (admins.length === 0) {
      return { ok: false, error: 'No administrator accounts exist yet. Please register an Admin account first.' };
    }

    const idNorm = (identifier || '').trim().toLowerCase();
    const admin = admins.find(
      (a) =>
        (a.email || '').toLowerCase() === idNorm ||
        (a.username || '').toLowerCase() === idNorm
    );

    if (!admin || password !== admin.password) {
      return { ok: false, error: 'Invalid administrator credentials. Please check your username/email and password.' };
    }

    const settings = getData(KEYS.SETTINGS, {});
    saveData(KEYS.SETTINGS, {
      ...settings,
      rememberedAdmin: rememberMe ? idNorm : ''
    });

    const session = {
      id: admin.id,
      name: admin.name,
      email: admin.email,
      username: admin.username,
      role: admin.role || 'Administrator',
      loggedInAt: new Date().toISOString()
    };
    sessionStorage.setItem(SESSION_KEYS.ADMIN_SESSION, JSON.stringify(session));
    logActivity('admin', `Admin ${session.name} signed into Admin Portal`, session.name);
    return { ok: true, admin: session };
  }

  function resetAdminPassword(email, newPassword) {
    const cleanEmail = (email || '').trim().toLowerCase();
    const admins = getAdminsList();
    const idx = admins.findIndex((a) => (a.email || '').toLowerCase() === cleanEmail);
    if (idx === -1) {
      return { ok: false, error: 'No administrator account found with that email address.' };
    }
    if (!newPassword || newPassword.length < 6) {
      return { ok: false, error: 'New password must be at least 6 characters.' };
    }
    admins[idx].password = newPassword;
    saveData(KEYS.ADMIN, admins);
    return { ok: true };
  }

  function logoutAdmin(redirectPath = 'login.html') {
    sessionStorage.removeItem(SESSION_KEYS.ADMIN_SESSION);
    window.location.href = redirectPath;
  }

  function requireAdminAuth(redirectPath = 'login.html') {
    const session = getAdminSession();
    if (!session) {
      window.location.href = redirectPath;
      return null;
    }
    return session;
  }

  function validateStudentRegistration({ fullName, email, password, confirmPassword }) {
    const cleanName = (fullName || '').trim();
    const cleanEmail = (email || '').trim().toLowerCase();

    if (!cleanName || cleanName.length < 2) {
      return { ok: false, error: 'Please enter your full name (at least 2 characters).' };
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(cleanEmail)) {
      return { ok: false, error: 'Please enter a valid email address.' };
    }
    if (!password || password.length < 6) {
      return { ok: false, error: 'Password must be at least 6 characters long.' };
    }
    if (password !== confirmPassword) {
      return { ok: false, error: 'Passwords do not match.' };
    }
    return { ok: true, cleanName, cleanEmail };
  }

  function registerStudent({ fullName, email, password, confirmPassword, department }) {
    const v = validateStudentRegistration({ fullName, email, password, confirmPassword });
    if (!v.ok) return v;

    const users = getData(KEYS.USERS, []);
    if (users.some((u) => (u.email || '').toLowerCase() === v.cleanEmail)) {
      return { ok: false, error: 'An account with this email already exists.' };
    }

    const newUser = {
      id: generateId('STU'),
      fullName: v.cleanName,
      email: v.cleanEmail,
      password,
      registrationDate: new Date().toISOString(),
      status: 'Active',
      department: (department || 'General').trim()
    };

    saveData(KEYS.USERS, [newUser, ...users]);
    logActivity('user', `New student registered: ${newUser.fullName} (${newUser.email})`, newUser.fullName);

    return { ok: true, user: newUser };
  }

  async function registerStudentAsync({ fullName, email, password, confirmPassword, department }) {
    const v = validateStudentRegistration({ fullName, email, password, confirmPassword });
    if (!v.ok) return v;

    try {
      const cloudMatches = await queryByField(KEYS.USERS, 'email', v.cleanEmail);
      const users = getData(KEYS.USERS, []);
      if (cloudMatches.length > 0 || users.some((u) => (u.email || '').toLowerCase() === v.cleanEmail)) {
        return { ok: false, error: 'An account with this email is already registered.' };
      }

      const newUser = {
        id: generateId('STU'),
        fullName: v.cleanName,
        email: v.cleanEmail,
        password,
        registrationDate: new Date().toISOString(),
        status: 'Active',
        department: (department || 'General').trim()
      };

      await upsertDoc(KEYS.USERS, newUser);
      logActivity('user', `New student registered: ${newUser.fullName} (${newUser.email})`, newUser.fullName);
      return { ok: true, user: newUser };
    } catch (err) {
      return { ok: false, error: err.message || 'Unable to register account in cloud database. Please try again.' };
    }
  }

  function loginStudent({ email, password, rememberMe }) {
    const cleanEmail = (email || '').trim().toLowerCase();
    const users = getData(KEYS.USERS, []);
    const user = users.find((u) => (u.email || '').toLowerCase() === cleanEmail);

    if (!user) {
      return { ok: false, error: 'No student account found with that email address.' };
    }
    if (user.status === 'Inactive' || user.status === 'Suspended') {
      return { ok: false, error: `Your account is currently marked as ${user.status}. Please contact the administrator.` };
    }
    if (user.password !== password) {
      return { ok: false, error: 'Incorrect password. Please try again or use Forgot Password.' };
    }

    const settings = getData(KEYS.SETTINGS, {});
    saveData(KEYS.SETTINGS, {
      ...settings,
      rememberedEmail: rememberMe ? cleanEmail : ''
    });

    const session = {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      loggedInAt: new Date().toISOString()
    };
    const serialized = JSON.stringify(session);
    sessionStorage.setItem(SESSION_KEYS.STUDENT_SESSION, serialized);
    localStorage.setItem(PERSISTED_STUDENT_KEY, serialized);
    logActivity('user', `${user.fullName} signed into Student Portal`, user.fullName);
    return { ok: true, user };
  }

  async function loginStudentAsync({ email, password, rememberMe }) {
    const cleanEmail = (email || '').trim().toLowerCase();
    try {
      if (cleanEmail) {
        await queryByField(KEYS.USERS, 'email', cleanEmail);
      }
    } catch {
      // fall back to local cache if transient network issue
    }
    const res = loginStudent({ email: cleanEmail, password, rememberMe });
    if (res.ok && typeof refreshCollection === 'function') {
      await Promise.allSettled([
        refreshCollection(KEYS.ASSESSMENTS),
        refreshCollection(KEYS.ENROLLMENTS),
        refreshCollection(KEYS.RESULTS)
      ]);
    }
    return res;
  }

  function resetStudentPassword(email, newPassword) {
    const cleanEmail = (email || '').trim().toLowerCase();
    const users = getData(KEYS.USERS, []);
    const idx = users.findIndex((u) => (u.email || '').toLowerCase() === cleanEmail);
    if (idx === -1) {
      return { ok: false, error: 'No student account found with that email address.' };
    }
    if (!newPassword || newPassword.length < 6) {
      return { ok: false, error: 'New password must be at least 6 characters.' };
    }
    users[idx].password = newPassword;
    saveData(KEYS.USERS, users);
    return { ok: true };
  }

  async function resetStudentPasswordAsync(email, newPassword) {
    const cleanEmail = (email || '').trim().toLowerCase();
    if (!newPassword || newPassword.length < 6) {
      return { ok: false, error: 'New password must be at least 6 characters.' };
    }
    try {
      await queryByField(KEYS.USERS, 'email', cleanEmail);
      const users = getData(KEYS.USERS, []);
      const idx = users.findIndex((u) => (u.email || '').toLowerCase() === cleanEmail);
      if (idx === -1) {
        return { ok: false, error: 'No student account found with that email address.' };
      }
      const updated = { ...users[idx], password: newPassword };
      await upsertDoc(KEYS.USERS, updated);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message || 'Failed to update password.' };
    }
  }

  function logoutStudent(redirectPath = 'login.html') {
    sessionStorage.removeItem(SESSION_KEYS.STUDENT_SESSION);
    localStorage.removeItem(PERSISTED_STUDENT_KEY);
    window.location.href = redirectPath;
  }

  function renderAvatarHtml(userOrSession, sizeClass = 'w-9 h-9', textClass = 'text-xs') {
    const name = userOrSession ? (userOrSession.fullName || userOrSession.name || 'User') : 'User';
    const initials = name
      .split(' ')
      .filter(Boolean)
      .map((n) => n[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || 'U';

    if (userOrSession && userOrSession.avatar && String(userOrSession.avatar).startsWith('data:image/')) {
      return `
        <div class="${sizeClass} rounded-full overflow-hidden ring-2 ring-indigo-500/20 bg-slate-100 dark:bg-slate-800 shrink-0">
          <img src="${userOrSession.avatar}" alt="${escapeHtml(name)}" class="w-full h-full object-cover" />
        </div>
      `;
    }

    return `
      <div class="${sizeClass} rounded-full bg-gradient-to-br from-indigo-600 to-blue-600 text-white font-bold ${textClass} flex items-center justify-center shrink-0">
        ${escapeHtml(initials)}
      </div>
    `;
  }

  function requireStudentAuth(redirectPath = 'login.html') {
    const session = getStudentSession();
    if (!session) {
      window.location.href = redirectPath;
      return null;
    }
    return session;
  }

  /* ----------------------------------------------------------
   * 5. Shared Sidebar & Topbar Layout Renderer
   * ---------------------------------------------------------- */
  function renderPortalShell({ role, activePage, pageTitle, pageSubtitle = '', basePrefix = '../' }) {
    const sidebarEl = document.getElementById('app-sidebar');
    const topbarEl = document.getElementById('app-topbar');

    const pendingRetakes = role === 'admin'
      ? getData(KEYS.RETAKE_REQUESTS, []).filter((r) => r.status === 'Pending').length
      : 0;
    const alertReport =
      role === 'admin' && global.StorageManager.evaluateSystemAlerts
        ? global.StorageManager.evaluateSystemAlerts()
        : { alerts: [], alertConfig: { showToastAlerts: false } };
    const activeAlertCount = alertReport.alerts.length;
    const hasCriticalAlert = alertReport.alerts.some((a) => a.severity === 'critical');

    const adminNav = [
      { key: 'dashboard', label: 'Dashboard', icon: 'layout-dashboard', href: 'dashboard.html' },
      { key: 'participants', label: 'Participants', icon: 'users', href: 'participants.html' },
      { key: 'assessments', label: 'Assessments', icon: 'clipboard-list', href: 'assessments.html' },
      { key: 'create-assessment', label: 'Create Assessment', icon: 'plus-circle', href: 'create-assessment.html' },
      { key: 'questions', label: 'Question Bank', icon: 'help-circle', href: 'questions.html' },
      { key: 'results', label: 'Results & Reports', icon: 'bar-chart-3', href: 'results.html' },
      { key: 'retake-requests', label: 'Retake Requests', icon: 'rotate-ccw', href: 'retake-requests.html', badge: pendingRetakes },
      {
        key: 'limits',
        label: 'Limits & Alerts',
        icon: 'shield-alert',
        href: 'limits.html',
        badge: activeAlertCount,
        badgeVariant: hasCriticalAlert ? 'danger' : 'warning'
      }
    ];

    const studentNav = [
      { key: 'dashboard', label: 'My Dashboard', icon: 'layout-dashboard', href: 'dashboard.html' },
      { key: 'profile', label: 'My Profile', icon: 'user-circle', href: 'profile.html' },
      { key: 'enroll', label: 'Enroll via Code', icon: 'key-round', href: '#enroll', action: 'openEnroll' }
    ];

    const navItems = role === 'admin' ? adminNav : studentNav;
    const session = role === 'admin' ? getAdminSession() : getStudentSession();
    const displayName = session ? (session.name || session.fullName) : (role === 'admin' ? 'Administrator' : 'Student');
    const displayEmail = session ? session.email : '';
    const avatarMarkup = renderAvatarHtml(session, 'w-9 h-9', 'text-xs');

    if (sidebarEl) {
      const brandHref = role === 'admin' ? 'dashboard.html' : `${basePrefix}index.html`;
      const switchViewHtml =
        role === 'admin'
          ? ''
          : `
              <a href="${basePrefix}index.html" class="flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition">
                <i data-lucide="home" class="w-4 h-4 shrink-0"></i>
                <span>Home Page</span>
              </a>
            `;
      sidebarEl.innerHTML = `
        <div class="flex flex-col h-full">
          <div class="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
            <a href="${brandHref}" class="flex items-center gap-3 group">
              <img src="${basePrefix}assets/images/logo.svg" alt="MAASHE EvalX Logo" class="w-9 h-9 rounded-xl shadow-sm group-hover:scale-105 transition" />
              <div>
                <div class="font-display font-bold text-base tracking-tight text-slate-900 dark:text-white leading-none">${global.APP_CONFIG.APP_NAME}</div>
                <div class="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 mt-1">${role === 'admin' ? 'Admin Console' : 'Student Portal'}</div>
              </div>
            </a>
            <button type="button" id="close-mobile-sidebar" class="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
              <i data-lucide="x" class="w-5 h-5"></i>
            </button>
          </div>

          <div class="flex-1 overflow-y-auto py-5 px-3 space-y-1">
            <div class="px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              ${role === 'admin' ? 'Management' : 'Navigation'}
            </div>
            ${navItems
              .map((item) => {
                const isActive = item.key === activePage;
                const cls = isActive
                  ? 'nav-link-active font-semibold'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70 font-medium';
                const extraAttr = item.action ? `data-nav-action="${item.action}"` : '';
                const badgeColor =
                  item.badgeVariant === 'danger'
                    ? 'bg-rose-600 text-white'
                    : 'bg-amber-500 text-slate-950';
                const badgeHtml = item.badge > 0
                  ? `<span class="ml-auto px-2 py-0.5 rounded-full text-[10px] font-bold ${badgeColor}">${item.badge}</span>`
                  : '';
                return `
                  <a href="${item.href}" ${extraAttr} class="flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm transition ${cls}">
                    <i data-lucide="${item.icon}" class="w-4 h-4 shrink-0"></i>
                    <span>${escapeHtml(item.label)}</span>
                    ${badgeHtml}
                  </a>
                `;
              })
              .join('')}

            <div class="pt-5 mt-5 border-t border-slate-200 dark:border-slate-800">
              <div class="px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">${role === 'admin' ? 'Session' : 'Switch View'}</div>
              ${switchViewHtml}
              <button type="button" id="sidebar-logout-btn" class="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition">
                <i data-lucide="log-out" class="w-4 h-4 shrink-0"></i>
                <span>Sign Out</span>
              </button>
            </div>
          </div>

          <div class="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
            ${
              role === 'student'
                ? `<a href="profile.html" title="Open My Profile" class="flex items-center gap-3 p-1.5 -m-1.5 rounded-xl hover:bg-slate-200/60 dark:hover:bg-slate-800 transition">
                    ${avatarMarkup}
                    <div class="min-w-0 flex-1">
                      <div class="text-sm font-semibold text-slate-900 dark:text-white truncate">${escapeHtml(displayName)}</div>
                      <div class="text-xs text-slate-500 dark:text-slate-400 truncate">${escapeHtml(displayEmail)}</div>
                    </div>
                    <i data-lucide="chevron-right" class="w-4 h-4 text-slate-400 shrink-0"></i>
                  </a>`
                : `<div class="flex items-center gap-3">
                    ${avatarMarkup}
                    <div class="min-w-0 flex-1">
                      <div class="text-sm font-semibold text-slate-900 dark:text-white truncate">${escapeHtml(displayName)}</div>
                      <div class="text-xs text-slate-500 dark:text-slate-400 truncate">${escapeHtml(displayEmail)}</div>
                    </div>
                  </div>`
            }
          </div>
        </div>
      `;
    }

    if (topbarEl) {
      const cloudState = global.StorageManager.getCloudStatus ? global.StorageManager.getCloudStatus() : { connected: false };
      const cloudLabel = cloudState.fallbackActive
        ? 'Supabase Fallback Active'
        : cloudState.provider === 'supabase'
          ? 'Cloud Synced (Supabase)'
          : 'Cloud Synced (Firebase)';
      const adminStatusPill = cloudState.connected
        ? `<span class="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${cloudState.fallbackActive ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300 border border-amber-200/70 dark:border-amber-500/30' : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/30'}">
              <span class="w-1.5 h-1.5 rounded-full ${cloudState.fallbackActive ? 'bg-amber-500' : 'bg-emerald-500'} animate-pulse"></span>
              ${cloudLabel}
            </span>`
        : `<a href="dashboard.html#cloud-sync" title="Configure Cloud Sync (Supabase or Firebase) for multi-device access" class="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300 border border-amber-200/70 dark:border-amber-500/30 hover:bg-amber-100 transition">
              <span class="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
              Local Browser Only
            </a>`;

      const topbarProfileBtn =
        role === 'student'
          ? `<a href="profile.html" title="My Profile" class="inline-flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-full border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
              ${renderAvatarHtml(session, 'w-7 h-7', 'text-[10px]')}
              <span class="hidden sm:inline text-xs font-semibold text-slate-700 dark:text-slate-200 max-w-[120px] truncate">${escapeHtml(displayName)}</span>
            </a>`
          : adminStatusPill;

      topbarEl.innerHTML = `
        <div class="h-16 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div class="flex items-center gap-3 min-w-0">
            <button type="button" id="open-mobile-sidebar" class="lg:hidden p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">
              <i data-lucide="menu" class="w-5 h-5"></i>
            </button>
            <div class="min-w-0">
              <h1 class="font-display font-bold text-lg sm:text-xl text-slate-900 dark:text-white truncate">${escapeHtml(pageTitle)}</h1>
              ${pageSubtitle ? `<p class="text-xs text-slate-500 dark:text-slate-400 truncate hidden sm:block">${escapeHtml(pageSubtitle)}</p>` : ''}
            </div>
          </div>

          <div class="flex items-center gap-2.5">
            ${topbarProfileBtn}
            <button type="button" id="topbar-theme-toggle" title="Toggle Light/Dark Mode" class="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
              <i data-lucide="moon" data-theme-icon class="w-4 h-4"></i>
            </button>
            <button type="button" id="topbar-logout-btn" title="Sign Out" class="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
              <i data-lucide="log-out" class="w-3.5 h-3.5"></i>
              <span>Logout</span>
            </button>
          </div>
        </div>
      `;
    }

    let backdrop = document.getElementById('mobile-sidebar-backdrop');
    if (!backdrop && sidebarEl) {
      backdrop = document.createElement('div');
      backdrop.id = 'mobile-sidebar-backdrop';
      backdrop.className = 'fixed inset-0 z-30 bg-slate-950/50 backdrop-blur-xs hidden lg:hidden';
      document.body.appendChild(backdrop);
    }

    const openSidebar = () => {
      if (!sidebarEl) return;
      sidebarEl.classList.remove('-translate-x-full');
      if (backdrop) backdrop.classList.remove('hidden');
    };
    const closeSidebar = () => {
      if (!sidebarEl) return;
      sidebarEl.classList.add('-translate-x-full');
      if (backdrop) backdrop.classList.add('hidden');
    };

    document.getElementById('open-mobile-sidebar')?.addEventListener('click', openSidebar);
    document.getElementById('close-mobile-sidebar')?.addEventListener('click', closeSidebar);
    backdrop?.addEventListener('click', closeSidebar);

    document.getElementById('topbar-theme-toggle')?.addEventListener('click', toggleTheme);

    const handleLogout = () => {
      if (role === 'admin') logoutAdmin('login.html');
      else logoutStudent('login.html');
    };
    document.getElementById('sidebar-logout-btn')?.addEventListener('click', handleLogout);
    document.getElementById('topbar-logout-btn')?.addEventListener('click', handleLogout);

    initTheme();
    if (global.lucide) global.lucide.createIcons();

    if (
      role === 'admin' &&
      activePage !== 'limits' &&
      activeAlertCount > 0 &&
      alertReport.alertConfig.showToastAlerts &&
      !sessionStorage.getItem('mcq_limit_toast_shown')
    ) {
      sessionStorage.setItem('mcq_limit_toast_shown', '1');
      showToast(
        `${activeAlertCount} system limit/quota alert(s) detected. Open "Limits & Alerts" for solutions.`,
        hasCriticalAlert ? 'error' : 'warning',
        5500
      );
    }
  }

  /* ----------------------------------------------------------
   * 6. Animated Show / Hide Password Toggle Enhancer
   * ---------------------------------------------------------- */
  function initPasswordToggles(root = document) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    const inputs = root.querySelectorAll('input[type="password"]');
    inputs.forEach((input) => {
      if (input.dataset && input.dataset.pwEnhanced === '1') return;
      if (!input.parentNode) return;

      if (input.dataset) input.dataset.pwEnhanced = '1';
      input.classList.add('pr-10');

      const wrapper = document.createElement('div');
      wrapper.className = 'relative pw-toggle-wrapper w-full';
      input.parentNode.insertBefore(wrapper, input);
      wrapper.appendChild(input);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        'pw-toggle-btn absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-700/60 focus:outline-none';
      btn.setAttribute('aria-label', 'Show password');
      btn.setAttribute('aria-pressed', 'false');
      btn.setAttribute('title', 'Show password');
      btn.innerHTML = `
        <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"></path>
          <circle class="pw-eye-pupil" cx="12" cy="12" r="3"></circle>
          <line class="pw-eye-slash" x1="3" y1="3" x2="21" y2="21"></line>
        </svg>
      `;

      btn.addEventListener('click', () => {
        const showing = input.type === 'text';
        input.type = showing ? 'password' : 'text';
        btn.classList.toggle('is-visible', !showing);
        btn.classList.toggle('text-indigo-600', !showing);
        btn.classList.toggle('dark:text-indigo-400', !showing);
        btn.classList.remove('pw-animating');
        void btn.offsetWidth; // trigger CSS keyframe restart
        btn.classList.add('pw-animating');

        const label = showing ? 'Show password' : 'Hide password';
        btn.setAttribute('aria-label', label);
        btn.setAttribute('aria-pressed', String(!showing));
        btn.setAttribute('title', label);
      });

      wrapper.appendChild(btn);
    });
  }

  initTheme();
  document.addEventListener('DOMContentLoaded', () => initPasswordToggles(document));

  global.AuthUI = {
    escapeHtml,
    formatDate,
    formatDateTime,
    formatDuration,
    timeAgo,
    initTheme,
    toggleTheme,
    applyTheme,
    showToast,
    showConfirm,
    showLoading,
    hideLoading,
    getAdminsList,
    getAdminSession,
    getStudentSession,
    registerAdmin,
    registerAdminAsync,
    loginAdmin,
    loginAdminAsync,
    resetAdminPassword,
    resetAdminPasswordAsync,
    logoutAdmin,
    requireAdminAuth,
    registerStudent,
    registerStudentAsync,
    loginStudent,
    loginStudentAsync,
    resetStudentPassword,
    resetStudentPasswordAsync,
    resetDemoStudentPassword: resetStudentPassword,
    logoutStudent,
    requireStudentAuth,
    renderAvatarHtml,
    renderPortalShell,
    initPasswordToggles
  };
})(window);
