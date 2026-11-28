/**
 * Admin System Limits, Free Tier Quotas & Warning Alerts Controller
 * ------------------------------------------------------------
 * - Live meters for Browser LocalStorage Cache, Firebase Free Tier Reads/Writes,
 *   and Per-Assessment Enrollment Capacities
 * - Active warning/critical alerts with actionable step-by-step solutions
 *   and one-click remediation buttons
 * - Configurable alert thresholds
 */
(function (global) {
  'use strict';

  const {
    KEYS,
    getData,
    saveData,
    logActivity,
    exportBackupJSON,
    resetUsageMetrics,
    saveAlertConfig,
    evaluateSystemAlerts,
    onReady
  } = global.StorageManager;
  const { requireAdminAuth, renderPortalShell, escapeHtml, showToast, showConfirm } = global.AuthUI;

  function barColorClass(pct, warnPct) {
    if (pct >= 90) return 'bg-rose-600';
    if (pct >= warnPct) return 'bg-amber-500';
    return 'bg-emerald-500';
  }

  function renderAll() {
    const report = evaluateSystemAlerts();
    const { alerts, alertConfig, metrics, storage } = report;

    // Refresh sidebar alert badge
    renderPortalShell({
      role: 'admin',
      activePage: 'limits',
      pageTitle: 'Limits, Quotas & Alerts',
      pageSubtitle: 'Monitor free tier usage, browser cache size, and configure warning alerts',
      basePrefix: '../'
    });

    // 1. Live Quota Meters
    document.getElementById('meter-cache-text').textContent = `${storage.totalKb} KB / ${storage.limitKb} KB (${storage.pct}%)`;
    const cacheBar = document.getElementById('meter-cache-bar');
    cacheBar.style.width = `${Math.min(100, storage.pct)}%`;
    cacheBar.className = `h-full rounded-full transition-all duration-300 ${barColorClass(storage.pct, alertConfig.cacheWarnPct)}`;
    document.getElementById('meter-cache-sub').textContent = `${storage.photoCount} uploaded photo DP(s) using ${storage.avatarKb} KB`;

    document.getElementById('meter-reads-text').textContent = `${metrics.reads.toLocaleString()} / ${alertConfig.dailyReadsLimit.toLocaleString()} (${metrics.readsPct}%)`;
    const readsBar = document.getElementById('meter-reads-bar');
    readsBar.style.width = `${Math.min(100, metrics.readsPct)}%`;
    readsBar.className = `h-full rounded-full transition-all duration-300 ${barColorClass(metrics.readsPct, alertConfig.readsWarnPct)}`;
    document.getElementById('meter-reads-sub').textContent = `Tracked today (${metrics.date}) in this browser`;

    document.getElementById('meter-writes-text').textContent = `${metrics.writes.toLocaleString()} / ${alertConfig.dailyWritesLimit.toLocaleString()} (${metrics.writesPct}%)`;
    const writesBar = document.getElementById('meter-writes-bar');
    writesBar.style.width = `${Math.min(100, metrics.writesPct)}%`;
    writesBar.className = `h-full rounded-full transition-all duration-300 ${barColorClass(metrics.writesPct, alertConfig.writesWarnPct)}`;
    document.getElementById('meter-writes-sub').textContent = `Tracked today (${metrics.date}) in this browser`;

    // 2. Active Alerts + Solutions
    const alertsContainer = document.getElementById('active-alerts-list');
    if (alerts.length === 0) {
      alertsContainer.innerHTML = `
        <div class="p-5 rounded-2xl bg-emerald-50/80 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 flex items-center gap-3.5">
          <div class="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
            <i data-lucide="check-circle-2" class="w-5 h-5"></i>
          </div>
          <div>
            <div class="font-display font-bold text-sm text-emerald-900 dark:text-emerald-200">All Systems Within Safe Limits</div>
            <p class="text-xs text-emerald-700 dark:text-emerald-300 mt-0.5">
              No free-tier read/write warnings, browser cache thresholds, or assessment enrollment caps have been triggered.
            </p>
          </div>
        </div>
      `;
    } else {
      alertsContainer.innerHTML = alerts
        .map((al) => {
          const isCrit = al.severity === 'critical';
          const boxCls = isCrit
            ? 'bg-rose-50/70 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/35'
            : 'bg-amber-50/70 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/35';
          const badgeCls = isCrit
            ? 'bg-rose-600 text-white'
            : 'bg-amber-500 text-slate-950';

          return `
            <div class="p-5 rounded-2xl border ${boxCls} space-y-3">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div class="flex items-center gap-2">
                    <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase ${badgeCls}">${escapeHtml(al.severity)}</span>
                    <span class="text-xs font-mono font-semibold text-slate-500 dark:text-slate-400">${escapeHtml(al.currentText)}</span>
                  </div>
                  <h4 class="mt-2 font-display font-bold text-base text-slate-900 dark:text-white">${escapeHtml(al.title)}</h4>
                  <p class="mt-1 text-xs text-slate-600 dark:text-slate-300">${escapeHtml(al.summary)}</p>
                </div>
                ${
                  al.quickAction
                    ? `<button type="button" data-alert-action="${escapeHtml(al.quickAction.actionType)}" data-target-id="${escapeHtml(al.quickAction.targetId || '')}" class="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-700 text-white text-xs font-semibold shrink-0 transition">${escapeHtml(al.quickAction.label)}</button>`
                    : ''
                }
              </div>

              <div class="p-3.5 rounded-xl bg-white/80 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800">
                <div class="text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 mb-1.5">Recommended Solution</div>
                <ul class="list-disc list-inside space-y-1 text-xs text-slate-700 dark:text-slate-300">
                  ${al.solutions.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}
                </ul>
              </div>
            </div>
          `;
        })
        .join('');
    }

    // 3. LocalStorage Breakdown Table
    const breakdownBody = document.getElementById('storage-breakdown-tbody');
    breakdownBody.innerHTML = storage.byKey
      .map(
        (item) => `
        <tr class="border-b last:border-b-0 border-slate-100 dark:border-slate-800/80 text-xs">
          <td class="px-4 py-2.5 font-mono font-semibold text-slate-700 dark:text-slate-200">${escapeHtml(item.key)}</td>
          <td class="px-4 py-2.5 text-right font-semibold">${item.kb} KB</td>
        </tr>
      `
      )
      .join('');

    // 4. Assessment Enrollment Capacity Table
    const asmBody = document.getElementById('enrollment-capacity-tbody');
    const assessments = getData(KEYS.ASSESSMENTS, []).filter((a) => a.status === 'Published');
    const enrollments = getData(KEYS.ENROLLMENTS, []);
    if (assessments.length === 0) {
      asmBody.innerHTML = `<tr><td colspan="4" class="px-4 py-6 text-center text-xs text-slate-400">No published assessments yet.</td></tr>`;
    } else {
      asmBody.innerHTML = assessments
        .map((a) => {
          const count = enrollments.filter((e) => e.assessmentId === a.id).length;
          const limit = Number(a.enrollmentLimit) || 100;
          const pct = Math.min(100, Math.round((count / limit) * 100));
          return `
            <tr class="border-b last:border-b-0 border-slate-100 dark:border-slate-800/80 text-xs">
              <td class="px-4 py-3 font-semibold text-slate-900 dark:text-white">${escapeHtml(a.title)}</td>
              <td class="px-4 py-3 font-mono text-indigo-600 dark:text-indigo-400">${escapeHtml(a.enrollmentCode)}</td>
              <td class="px-4 py-3">
                <div class="flex items-center gap-2">
                  <div class="flex-1 h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden min-w-[80px]">
                    <div class="h-full ${barColorClass(pct, alertConfig.enrollmentWarnPct)}" style="width:${pct}%"></div>
                  </div>
                  <span class="font-semibold whitespace-nowrap">${count} / ${limit}</span>
                </div>
              </td>
              <td class="px-4 py-3 text-right">
                <button type="button" data-alert-action="increaseEnrollmentLimit" data-target-id="${escapeHtml(a.id)}" class="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300 hover:bg-indigo-100 font-semibold">+50 Seats</button>
              </td>
            </tr>
          `;
        })
        .join('');
    }

    // 5. Sync Config Form Inputs
    document.getElementById('cfg-reads-limit').value = alertConfig.dailyReadsLimit;
    document.getElementById('cfg-reads-warn').value = alertConfig.readsWarnPct;
    document.getElementById('cfg-writes-limit').value = alertConfig.dailyWritesLimit;
    document.getElementById('cfg-writes-warn').value = alertConfig.writesWarnPct;
    document.getElementById('cfg-cache-limit').value = alertConfig.cacheLimitKb;
    document.getElementById('cfg-cache-warn').value = alertConfig.cacheWarnPct;
    document.getElementById('cfg-enroll-warn').value = alertConfig.enrollmentWarnPct;
    document.getElementById('cfg-toast-alerts').checked = Boolean(alertConfig.showToastAlerts);

    if (global.lucide) global.lucide.createIcons();
  }

  async function handleAlertAction(actionType, targetId) {
    if (actionType === 'increaseEnrollmentLimit' && targetId) {
      const assessments = getData(KEYS.ASSESSMENTS, []);
      const idx = assessments.findIndex((a) => a.id === targetId);
      if (idx === -1) return;
      const oldLimit = Number(assessments[idx].enrollmentLimit) || 100;
      assessments[idx].enrollmentLimit = oldLimit + 50;
      saveData(KEYS.ASSESSMENTS, assessments);
      logActivity('assessment', `Increased enrollment limit for "${assessments[idx].title}" to ${assessments[idx].enrollmentLimit}`, 'Admin');
      showToast(`Enrollment limit increased to ${assessments[idx].enrollmentLimit}!`, 'success');
      renderAll();
    } else if (actionType === 'cleanSessions') {
      const sessions = getData(KEYS.EXAM_SESSIONS, []);
      const activeOnly = sessions.filter((s) => !s.submitted);
      const removed = sessions.length - activeOnly.length;
      saveData(KEYS.EXAM_SESSIONS, activeOnly);
      showToast(`Cleared ${removed} completed exam session cache record(s).`, 'success');
      renderAll();
    } else if (actionType === 'openFirebaseHelp') {
      document.getElementById('solutions-playbook')?.scrollIntoView({ behavior: 'smooth' });
    } else if (actionType === 'goDashboard') {
      window.location.href = 'dashboard.html#cloud-sync';
    }
  }

  function init() {
    if (!requireAdminAuth('login.html')) return;

    renderAll();

    document.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-alert-action]');
      if (!btn) return;
      handleAlertAction(btn.getAttribute('data-alert-action'), btn.getAttribute('data-target-id'));
    });

    document.getElementById('alert-config-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      saveAlertConfig({
        dailyReadsLimit: Math.max(100, Number(document.getElementById('cfg-reads-limit').value) || 50000),
        readsWarnPct: Math.min(99, Math.max(10, Number(document.getElementById('cfg-reads-warn').value) || 75)),
        dailyWritesLimit: Math.max(100, Number(document.getElementById('cfg-writes-limit').value) || 20000),
        writesWarnPct: Math.min(99, Math.max(10, Number(document.getElementById('cfg-writes-warn').value) || 75)),
        cacheLimitKb: Math.max(512, Number(document.getElementById('cfg-cache-limit').value) || 5120),
        cacheWarnPct: Math.min(99, Math.max(10, Number(document.getElementById('cfg-cache-warn').value) || 70)),
        enrollmentWarnPct: Math.min(99, Math.max(10, Number(document.getElementById('cfg-enroll-warn').value) || 80)),
        showToastAlerts: document.getElementById('cfg-toast-alerts').checked
      });
      showToast('Warning alert thresholds saved!', 'success');
      renderAll();
    });

    document.getElementById('btn-reset-alert-defaults')?.addEventListener('click', () => {
      saveAlertConfig({
        dailyReadsLimit: 50000,
        dailyWritesLimit: 20000,
        cacheLimitKb: 5120,
        readsWarnPct: 75,
        writesWarnPct: 75,
        cacheWarnPct: 70,
        enrollmentWarnPct: 80,
        showToastAlerts: true
      });
      showToast('Alert thresholds reset to defaults.', 'info');
      renderAll();
    });

    document.getElementById('btn-reset-usage-counter')?.addEventListener('click', async () => {
      const ok = await showConfirm({
        title: "Reset Today's Local Read/Write Counter?",
        message: 'This resets the local browser counter for today. Note: server-side Firebase daily quota only resets at midnight Pacific Time.',
        confirmText: 'Reset Counter',
        variant: 'warning'
      });
      if (!ok) return;
      resetUsageMetrics();
      showToast('Local read/write counter reset.', 'success');
      renderAll();
    });

    document.getElementById('btn-quick-backup')?.addEventListener('click', () => {
      exportBackupJSON();
      showToast('Full JSON backup downloaded.', 'success');
    });

    window.addEventListener('cloudsync', renderAll);
  }

  onReady(init);
})(window);
