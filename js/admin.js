/**
 * Admin Dashboard Controller
 * ------------------------------------------------------------
 * - Summary KPIs
 * - Chart.js visualizations (Participation, Score Distribution, Performance)
 * - Recent Activities Feed
 * - JSON Backup Export / Import & Clear Workspace Data
 */
(function (global) {
  'use strict';

  const {
    KEYS,
    getData,
    clearWorkspaceData,
    exportBackupJSON,
    importBackupJSON,
    getCloudStatus,
    pushLocalDataToCloud,
    saveFirebaseOverride,
    clearFirebaseOverride,
    saveSupabaseOverride,
    clearSupabaseOverride,
    saveCloudModeOverride,
    clearCloudModeOverride,
    evaluateSystemAlerts,
    onReady
  } = global.StorageManager;
  const { requireAdminAuth, renderPortalShell, timeAgo, escapeHtml, showToast, showConfirm } = global.AuthUI;

  let charts = {};

  function destroyCharts() {
    Object.values(charts).forEach((ch) => {
      if (ch && typeof ch.destroy === 'function') ch.destroy();
    });
    charts = {};
  }

  function getChartColors() {
    const isDark = document.documentElement.classList.contains('dark');
    return {
      text: isDark ? '#cbd5e1' : '#475569',
      grid: isDark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(148, 163, 184, 0.22)'
    };
  }

  function renderCharts(assessments, enrollments, results) {
    if (!global.Chart) return;
    destroyCharts();
    const palette = getChartColors();

    // 1. Assessment Participation (Enrollments vs Attempts per assessment)
    const partCtx = document.getElementById('chart-participation');
    if (partCtx) {
      const labels = assessments.map((a) => (a.title.length > 22 ? a.title.slice(0, 22) + '…' : a.title));
      const enrolledCounts = assessments.map((a) => enrollments.filter((e) => e.assessmentId === a.id).length);
      const attemptCounts = assessments.map((a) => results.filter((r) => r.assessmentId === a.id).length);

      charts.participation = new global.Chart(partCtx, {
        type: 'bar',
        data: {
          labels: labels.length ? labels : ['No Assessments'],
          datasets: [
            {
              label: 'Enrolled',
              data: labels.length ? enrolledCounts : [0],
              backgroundColor: 'rgba(99, 102, 241, 0.85)',
              borderRadius: 6
            },
            {
              label: 'Submitted Attempts',
              data: labels.length ? attemptCounts : [0],
              backgroundColor: 'rgba(14, 165, 233, 0.85)',
              borderRadius: 6
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { labels: { color: palette.text, boxWidth: 12 } }
          },
          scales: {
            x: { ticks: { color: palette.text }, grid: { display: false } },
            y: { beginAtZero: true, ticks: { stepSize: 1, color: palette.text }, grid: { color: palette.grid } }
          }
        }
      });
    }

    // 2. Score Distribution (Buckets)
    const distCtx = document.getElementById('chart-score-distribution');
    if (distCtx) {
      const buckets = ['0-39%', '40-59%', '60-69%', '70-79%', '80-89%', '90-100%'];
      const counts = [0, 0, 0, 0, 0, 0];
      results.forEach((r) => {
        const p = Number(r.percentage) || 0;
        if (p < 40) counts[0]++;
        else if (p < 60) counts[1]++;
        else if (p < 70) counts[2]++;
        else if (p < 80) counts[3]++;
        else if (p < 90) counts[4]++;
        else counts[5]++;
      });

      charts.distribution = new global.Chart(distCtx, {
        type: 'doughnut',
        data: {
          labels: buckets,
          datasets: [
            {
              data: counts,
              backgroundColor: ['#f43f5e', '#f59e0b', '#eab308', '#38bdf8', '#6366f1', '#10b981'],
              borderWidth: 0
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '64%',
          plugins: {
            legend: { position: 'right', labels: { color: palette.text, boxWidth: 12, padding: 12 } }
          }
        }
      });
    }

    // 3. Assessment Performance (Average % & Pass Rate %)
    const perfCtx = document.getElementById('chart-performance');
    if (perfCtx) {
      const activeAssessments = assessments.filter((a) => results.some((r) => r.assessmentId === a.id));
      const labels = activeAssessments.map((a) => (a.title.length > 24 ? a.title.slice(0, 24) + '…' : a.title));
      const avgScores = activeAssessments.map((a) => {
        const sub = results.filter((r) => r.assessmentId === a.id);
        return sub.length ? Math.round(sub.reduce((s, r) => s + Number(r.percentage || 0), 0) / sub.length) : 0;
      });
      const passRates = activeAssessments.map((a) => {
        const sub = results.filter((r) => r.assessmentId === a.id);
        return sub.length ? Math.round((sub.filter((r) => r.passed).length / sub.length) * 100) : 0;
      });

      charts.performance = new global.Chart(perfCtx, {
        type: 'bar',
        data: {
          labels: labels.length ? labels : ['No Attempts Yet'],
          datasets: [
            {
              label: 'Average Score (%)',
              data: labels.length ? avgScores : [0],
              backgroundColor: 'rgba(79, 70, 229, 0.85)',
              borderRadius: 6
            },
            {
              label: 'Pass Rate (%)',
              data: labels.length ? passRates : [0],
              backgroundColor: 'rgba(16, 185, 129, 0.85)',
              borderRadius: 6
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { labels: { color: palette.text, boxWidth: 12 } }
          },
          scales: {
            x: { ticks: { color: palette.text }, grid: { display: false } },
            y: { beginAtZero: true, max: 100, ticks: { color: palette.text }, grid: { color: palette.grid } }
          }
        }
      });
    }
  }

  function renderActivities(activities) {
    const container = document.getElementById('recent-activities-list');
    if (!container) return;

    if (!activities || activities.length === 0) {
      container.innerHTML = `<div class="text-sm text-slate-500 dark:text-slate-400 py-8 text-center">No recent activities recorded yet.</div>`;
      return;
    }

    const iconMap = {
      result: { icon: 'award', cls: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400' },
      assessment: { icon: 'clipboard-check', cls: 'bg-indigo-100 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400' },
      user: { icon: 'user-plus', cls: 'bg-sky-100 text-sky-600 dark:bg-sky-500/15 dark:text-sky-400' },
      admin: { icon: 'shield-check', cls: 'bg-violet-100 text-violet-600 dark:bg-violet-500/15 dark:text-violet-400' },
      system: { icon: 'database', cls: 'bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400' }
    };

    container.innerHTML = activities
      .slice(0, 8)
      .map((act) => {
        const meta = iconMap[act.type] || iconMap.system;
        return `
          <div class="flex items-start gap-3 py-3 border-b last:border-b-0 border-slate-100 dark:border-slate-800/80">
            <div class="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${meta.cls}">
              <i data-lucide="${meta.icon}" class="w-4 h-4"></i>
            </div>
            <div class="flex-1 min-w-0">
              <p class="text-sm text-slate-800 dark:text-slate-200 leading-snug">${escapeHtml(act.message)}</p>
              <div class="mt-1 text-xs text-slate-400 dark:text-slate-500">${escapeHtml(act.actor)} • ${timeAgo(act.timestamp)}</div>
            </div>
          </div>
        `;
      })
      .join('');

    if (global.lucide) global.lucide.createIcons({ nodes: [container] });
  }

  function refreshDashboard() {
    const users = getData(KEYS.USERS, []);
    const assessments = getData(KEYS.ASSESSMENTS, []);
    const enrollments = getData(KEYS.ENROLLMENTS, []);
    const results = getData(KEYS.RESULTS, []);
    const settings = getData(KEYS.SETTINGS, { activities: [] });

    const avgScore = results.length
      ? (results.reduce((sum, r) => sum + Number(r.percentage || 0), 0) / results.length).toFixed(1)
      : '0.0';
    const highestScore = results.length
      ? Math.max(...results.map((r) => Number(r.percentage || 0))).toFixed(1)
      : '0.0';

    document.getElementById('kpi-participants').textContent = users.length;
    document.getElementById('kpi-assessments').textContent = assessments.length;
    document.getElementById('kpi-attempts').textContent = results.length;
    document.getElementById('kpi-avg-score').textContent = `${avgScore}%`;
    document.getElementById('kpi-highest-score').textContent = `${highestScore}%`;

    renderActivities(settings.activities || []);
    renderCharts(assessments, enrollments, results);
    renderDashboardAlerts();
  }

  function renderDashboardAlerts() {
    const container = document.getElementById('dashboard-limit-alert-banner');
    if (!container || typeof evaluateSystemAlerts !== 'function') return;

    const { alerts } = evaluateSystemAlerts();
    if (!alerts.length) {
      container.classList.add('hidden');
      container.innerHTML = '';
      return;
    }

    const hasCritical = alerts.some((a) => a.severity === 'critical');
    const styleCls = hasCritical
      ? 'bg-rose-50 dark:bg-rose-500/10 border-rose-300 dark:border-rose-500/40 text-rose-900 dark:text-rose-200'
      : 'bg-amber-50 dark:bg-amber-500/10 border-amber-300 dark:border-amber-500/40 text-amber-900 dark:text-amber-200';
    const btnCls = hasCritical
      ? 'bg-rose-600 hover:bg-rose-700 text-white'
      : 'bg-amber-500 hover:bg-amber-600 text-slate-950';

    container.className = `p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${styleCls}`;
    container.innerHTML = `
      <div class="flex items-start gap-3">
        <i data-lucide="alert-triangle" class="w-5 h-5 shrink-0 mt-0.5"></i>
        <div class="text-xs sm:text-sm">
          <div class="font-bold">${alerts.length} Active Quota / Limit Warning(s): ${escapeHtml(alerts[0].title)}</div>
          <div class="opacity-90 mt-0.5">${escapeHtml(alerts[0].summary)}</div>
        </div>
      </div>
      <a href="limits.html" class="px-4 py-2 rounded-xl text-xs font-bold shrink-0 text-center transition ${btnCls}">
        View Solutions &amp; Settings →
      </a>
    `;
    if (global.lucide) global.lucide.createIcons({ nodes: [container] });
  }

  function init() {
    const admin = requireAdminAuth('login.html');
    if (!admin) return;

    renderPortalShell({
      role: 'admin',
      activePage: 'dashboard',
      pageTitle: 'Admin Dashboard',
      pageSubtitle: 'Platform KPIs, assessment analytics, and browser backup controls',
      basePrefix: '../'
    });

    refreshDashboard();

    // Re-render charts cleanly when switching Light/Dark theme
    window.addEventListener('themechange', () => {
      const assessments = getData(KEYS.ASSESSMENTS, []);
      const enrollments = getData(KEYS.ENROLLMENTS, []);
      const results = getData(KEYS.RESULTS, []);
      renderCharts(assessments, enrollments, results);
    });

    // Data Backup & Workspace Controls
    document.getElementById('btn-export-backup')?.addEventListener('click', () => {
      exportBackupJSON();
      showToast('Full LocalStorage JSON backup downloaded.', 'success');
    });

    const importInput = document.getElementById('input-import-backup');
    document.getElementById('btn-import-backup')?.addEventListener('click', () => importInput?.click());
    importInput?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          importBackupJSON(reader.result);
          showToast('Backup JSON imported successfully!', 'success');
          refreshDashboard();
        } catch (err) {
          showToast(err.message || 'Invalid JSON backup file.', 'error');
        } finally {
          importInput.value = '';
        }
      };
      reader.readAsText(file);
    });

    document.getElementById('btn-clear-workspace')?.addEventListener('click', async () => {
      const ok = await showConfirm({
        title: 'Clear Workspace Data?',
        message: 'This removes all participants, assessments, questions, enrollments, and results while keeping your admin account.',
        confirmText: 'Clear All Data',
        variant: 'danger'
      });
      if (!ok) return;
      clearWorkspaceData();
      showToast('Workspace data cleared.', 'warning');
      refreshDashboard();
    });

    // Live Cloud Sync status & setup controls
    function renderCloudBanner() {
      const statusEl = document.getElementById('cloud-sync-status-badge');
      const descEl = document.getElementById('cloud-sync-desc');
      const pushBtn = document.getElementById('btn-push-cloud');
      const discBtn = document.getElementById('btn-disconnect-cloud');
      if (!statusEl) return;

      const st = getCloudStatus();
      const hasOverride = Boolean(
        localStorage.getItem('mcq_firebase_config_override') ||
        localStorage.getItem('mcq_supabase_config_override') ||
        localStorage.getItem('mcq_cloud_mode_override')
      );

      if (st.connected) {
        if (st.fallbackActive) {
          statusEl.className = 'px-2.5 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300';
          statusEl.textContent = 'Supabase Fallback Active';
          if (descEl) descEl.textContent = 'Firebase could not connect or hit quota — all students, enrollments, and results are syncing automatically via Supabase PostgreSQL.';
        } else if (st.provider === 'supabase') {
          statusEl.className = 'px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300';
          statusEl.textContent = 'Connected (Supabase PostgreSQL)';
          if (descEl) descEl.textContent = 'Unlimited API requests active! All participants, assessments, results, and retake requests sync live via Supabase PostgreSQL.';
        } else {
          statusEl.className = 'px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300';
          statusEl.textContent = st.supabaseConnected ? 'Connected (Firebase + Supabase Standby)' : 'Connected (Firebase Firestore)';
          if (descEl) {
            descEl.textContent = st.supabaseConnected
              ? 'Syncing live via Firebase Firestore with automatic Supabase PostgreSQL failover ready if Firebase fails.'
              : 'All participants, assessments, questions, results, and retake requests sync in real time via Firebase Firestore. Add Supabase in Setup Cloud Sync for unlimited automatic failover.';
          }
        }
        pushBtn?.classList.remove('hidden');
        if (hasOverride) discBtn?.classList.remove('hidden');
        else discBtn?.classList.add('hidden');
      } else {
        statusEl.className = 'px-2.5 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300';
        statusEl.textContent = st.error ? 'Connection Error' : 'Local Browser Only';
        if (descEl) {
          descEl.textContent = st.error
            ? `Cloud sync error: ${st.error}`
            : 'Currently saving in this browser only. Connect Supabase PostgreSQL or Firebase Firestore so friends on other devices appear here automatically.';
        }
        pushBtn?.classList.add('hidden');
        if (hasOverride) discBtn?.classList.remove('hidden');
        else discBtn?.classList.add('hidden');
      }
    }
    renderCloudBanner();

    const cloudModal = document.getElementById('cloud-setup-modal');
    const tabSb = document.getElementById('tab-setup-supabase');
    const tabFb = document.getElementById('tab-setup-firebase');
    const panelSb = document.getElementById('panel-setup-supabase');
    const panelFb = document.getElementById('panel-setup-firebase');

    function setSetupTab(which) {
      const isSb = which !== 'firebase';
      panelSb?.classList.toggle('hidden', !isSb);
      panelFb?.classList.toggle('hidden', isSb);
      if (tabSb && tabFb) {
        tabSb.className = isSb
          ? 'flex-1 py-2 px-3 rounded-lg bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs transition'
          : 'flex-1 py-2 px-3 rounded-lg text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition';
        tabFb.className = !isSb
          ? 'flex-1 py-2 px-3 rounded-lg bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs transition'
          : 'flex-1 py-2 px-3 rounded-lg text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition';
      }
    }
    tabSb?.addEventListener('click', () => setSetupTab('supabase'));
    tabFb?.addEventListener('click', () => setSetupTab('firebase'));

    document.getElementById('btn-open-cloud-setup')?.addEventListener('click', () => {
      try {
        const sbRaw = localStorage.getItem('mcq_supabase_config_override');
        const sbCfg = sbRaw ? JSON.parse(sbRaw) : (global.APP_CONFIG?.SUPABASE_CONFIG || {});
        if (sbCfg.url) document.getElementById('sb-url-input').value = sbCfg.url;
        if (sbCfg.anonKey) document.getElementById('sb-anon-input').value = sbCfg.anonKey;
        const st = getCloudStatus();
        if (st.mode) document.getElementById('sb-mode-select').value = st.mode === 'firebase' ? 'auto' : st.mode;
      } catch {
        // ignore prefill errors
      }
      setSetupTab('supabase');
      cloudModal?.classList.remove('hidden');
      cloudModal?.classList.add('flex');
    });
    document.getElementById('close-cloud-setup')?.addEventListener('click', () => {
      cloudModal?.classList.add('hidden');
      cloudModal?.classList.remove('flex');
    });

    document.getElementById('supabase-setup-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const url = document.getElementById('sb-url-input').value.trim();
      const anonKey = document.getElementById('sb-anon-input').value.trim();
      const mode = document.getElementById('sb-mode-select').value;
      if (!url.startsWith('https://') || !anonKey) {
        showToast('Enter a valid https:// Supabase Project URL and Anon Key.', 'error');
        return;
      }
      saveSupabaseOverride({ url, anonKey });
      saveCloudModeOverride(mode);
      showToast('Supabase configuration saved in this browser! Reloading to connect...', 'success');
      setTimeout(() => window.location.reload(), 700);
    });

    document.getElementById('cloud-setup-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const raw = document.getElementById('cloud-config-json').value.trim();
      try {
        // Accept JSON or JS object snippet pasted from Firebase console
        let parsed;
        try {
          parsed = JSON.parse(raw);
        } catch {
          const normalized = raw
            .replace(/^\s*(?:const|let|var)\s+\w+\s*=\s*/, '')
            .replace(/;\s*$/, '')
            .replace(/([{,]\s*)([A-Za-z0-9_]+)\s*:/g, '$1"$2":')
            .replace(/'/g, '"');
          parsed = JSON.parse(normalized);
        }
        if (!parsed || !parsed.apiKey || !parsed.projectId) {
          throw new Error('Config must include apiKey and projectId.');
        }
        saveFirebaseOverride(parsed);
        showToast('Firebase config saved in this browser! Reloading to connect...', 'success');
        setTimeout(() => window.location.reload(), 700);
      } catch (err) {
        showToast(err.message || 'Invalid Firebase config format.', 'error');
      }
    });

    document.getElementById('btn-push-cloud')?.addEventListener('click', async () => {
      try {
        await pushLocalDataToCloud();
        const st = getCloudStatus();
        const label = st.provider === 'supabase' ? 'Supabase PostgreSQL' : 'Cloud Database';
        showToast(`Local workspace data uploaded to ${label}!`, 'success');
      } catch (err) {
        showToast(err.message || 'Failed to upload to cloud.', 'error');
      }
    });

    document.getElementById('btn-disconnect-cloud')?.addEventListener('click', () => {
      clearFirebaseOverride();
      clearSupabaseOverride();
      clearCloudModeOverride();
      showToast('Browser cloud overrides cleared. Reloading...', 'info');
      setTimeout(() => window.location.reload(), 600);
    });

    window.addEventListener('cloudsync', () => {
      renderCloudBanner();
      refreshDashboard();
    });
  }

  onReady(init);
})(window);
