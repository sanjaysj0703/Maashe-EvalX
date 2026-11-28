/**
 * Retake Request & Admin Approval Controller
 * ------------------------------------------------------------
 * Shared RetakeService (used by Admin & Student portals) +
 * Admin Retake Requests page (admin/retake-requests.html).
 */
(function (global) {
  'use strict';

  const { KEYS, getData, saveData, generateId, logActivity } = global.StorageManager;
  const {
    requireAdminAuth,
    renderPortalShell,
    escapeHtml,
    formatDateTime,
    showToast,
    showConfirm
  } = global.AuthUI;

  /* ----------------------------------------------------------
   * Shared RetakeService API
   * ---------------------------------------------------------- */
  function getRetakeRequests() {
    return getData(KEYS.RETAKE_REQUESTS, []);
  }

  function getLatestRequestFor(userId, assessmentId) {
    const list = getRetakeRequests()
      .filter((r) => r.userId === userId && r.assessmentId === assessmentId)
      .sort((a, b) => new Date(b.requestedAt) - new Date(a.requestedAt));
    return list[0] || null;
  }

  function getApprovedRequest(userId, assessmentId) {
    return (
      getRetakeRequests().find(
        (r) => r.userId === userId && r.assessmentId === assessmentId && r.status === 'Approved'
      ) || null
    );
  }

  function canStudentStartRetake(userId, assessment) {
    if (!assessment) return { ok: false, reason: 'Assessment not found.' };
    if (assessment.allowRetakes === false) {
      return { ok: false, reason: 'Retakes are currently disabled for this assessment by the administrator.' };
    }
    const approved = getApprovedRequest(userId, assessment.id);
    if (!approved) {
      return {
        ok: false,
        reason: 'Retake requires administrator approval. Please submit a retake request first.'
      };
    }
    return { ok: true, approvedRequest: approved };
  }

  function submitRetakeRequest({ student, assessment, result, reason = '' }) {
    if (!student || !assessment) {
      return { ok: false, error: 'Missing student or assessment information.' };
    }
    if (assessment.allowRetakes === false) {
      return { ok: false, error: 'Retakes are disabled for this assessment by the administrator.' };
    }

    const existing = getRetakeRequests().filter(
      (r) => r.userId === student.id && r.assessmentId === assessment.id
    );
    if (existing.some((r) => r.status === 'Pending')) {
      return { ok: false, error: 'You already have a pending retake request for this assessment.' };
    }
    if (existing.some((r) => r.status === 'Approved')) {
      return { ok: false, error: 'Your retake request is already approved. You can start your retake now.' };
    }

    const reqRecord = {
      id: generateId('REQ'),
      userId: student.id,
      userName: student.fullName,
      userEmail: student.email,
      assessmentId: assessment.id,
      assessmentTitle: assessment.title,
      resultId: result ? result.id : null,
      previousPercentage: result ? result.percentage : null,
      reason: (reason || '').trim(),
      status: 'Pending',
      requestedAt: new Date().toISOString(),
      reviewedAt: null,
      reviewedBy: null,
      adminNote: ''
    };

    const all = getRetakeRequests();
    saveData(KEYS.RETAKE_REQUESTS, [reqRecord, ...all]);
    logActivity(
      'assessment',
      `${student.fullName} requested a retake for "${assessment.title}"`,
      student.fullName
    );
    return { ok: true, request: reqRecord };
  }

  function reviewRetakeRequest({ requestId, status, adminNote = '', adminName = 'Admin' }) {
    const all = getRetakeRequests();
    const idx = all.findIndex((r) => r.id === requestId);
    if (idx === -1) return { ok: false, error: 'Retake request not found.' };

    const target = all[idx];
    all[idx] = {
      ...target,
      status,
      adminNote: (adminNote || '').trim(),
      reviewedAt: new Date().toISOString(),
      reviewedBy: adminName
    };
    saveData(KEYS.RETAKE_REQUESTS, all);
    logActivity(
      'admin',
      `${adminName} ${status.toLowerCase()} retake request for ${target.userName} (${target.assessmentTitle})`,
      adminName
    );
    return { ok: true, request: all[idx] };
  }

  function markRetakeUsed(userId, assessmentId) {
    const all = getRetakeRequests();
    let updated = false;
    const next = all.map((r) => {
      if (!updated && r.userId === userId && r.assessmentId === assessmentId && r.status === 'Approved') {
        updated = true;
        return { ...r, status: 'Used', usedAt: new Date().toISOString() };
      }
      return r;
    });
    if (updated) saveData(KEYS.RETAKE_REQUESTS, next);
    return updated;
  }

  function openRequestRetakeModal({ student, assessment, result, onSubmitted }) {
    const existingModal = document.getElementById('retake-request-modal');
    if (existingModal) existingModal.remove();

    const overlay = document.createElement('div');
    overlay.id = 'retake-request-modal';
    overlay.className = 'fixed inset-0 z-[105] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-fade-in';
    overlay.innerHTML = `
      <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl animate-fade-up">
        <div class="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
          <div class="flex items-center gap-2.5">
            <div class="w-9 h-9 rounded-xl bg-indigo-100 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <i data-lucide="rotate-ccw" class="w-4 h-4"></i>
            </div>
            <div>
              <h3 class="font-display font-bold text-base text-slate-900 dark:text-white">Request Exam Retake</h3>
              <p class="text-xs text-slate-400 truncate max-w-[260px]">${escapeHtml(assessment.title)}</p>
            </div>
          </div>
          <button type="button" id="close-retake-req-modal" class="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800">
            <i data-lucide="x" class="w-4 h-4"></i>
          </button>
        </div>

        <form id="retake-request-form" class="mt-4 space-y-4">
          <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300">
            Your retake request will be sent to the administrator for approval. Once approved, you can start the retake exam from your dashboard or result page.
          </div>
          <div>
            <label for="retake-reason-input" class="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">Reason for Retake Request *</label>
            <textarea id="retake-reason-input" rows="3" required placeholder="Briefly explain why you are requesting a re-attempt..." class="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm outline-none focus:ring-2 focus:ring-indigo-500"></textarea>
          </div>
          <div class="flex justify-end gap-2 pt-1">
            <button type="button" id="cancel-retake-req-btn" class="px-4 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700">Cancel</button>
            <button type="submit" class="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white">Submit Request</button>
          </div>
        </form>
      </div>
    `;

    const close = () => overlay.remove();
    overlay.querySelector('#close-retake-req-modal').addEventListener('click', close);
    overlay.querySelector('#cancel-retake-req-btn').addEventListener('click', close);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
    });

    overlay.querySelector('#retake-request-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const reason = overlay.querySelector('#retake-reason-input').value;
      const res = submitRetakeRequest({ student, assessment, result, reason });
      if (!res.ok) {
        showToast(res.error, 'error');
        return;
      }
      showToast('Retake request submitted! Waiting for administrator approval.', 'success');
      close();
      if (typeof onSubmitted === 'function') onSubmitted(res.request);
    });

    document.body.appendChild(overlay);
    if (global.lucide) global.lucide.createIcons({ nodes: [overlay] });
    overlay.querySelector('#retake-reason-input').focus();
  }

  /* ----------------------------------------------------------
   * Admin Retake Requests Page (admin/retake-requests.html)
   * ---------------------------------------------------------- */
  function initAdminRetakeRequests() {
    const tbody = document.getElementById('retake-requests-tbody');
    if (!tbody) return;

    const admin = requireAdminAuth('login.html');
    if (!admin) return;

    const refreshShell = () => {
      renderPortalShell({
        role: 'admin',
        activePage: 'retake-requests',
        pageTitle: 'Retake Requests',
        pageSubtitle: 'Approve or decline student requests for exam re-attempts',
        basePrefix: '../'
      });
    };
    refreshShell();

    const searchInput = document.getElementById('retake-search');
    const statusFilter = document.getElementById('retake-status-filter');
    const assessmentFilter = document.getElementById('retake-assessment-filter');

    const assessments = getData(KEYS.ASSESSMENTS, []);
    assessmentFilter.innerHTML =
      '<option value="All">All Assessments</option>' +
      assessments.map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.title)}</option>`).join('');

    function getFiltered() {
      const q = (searchInput?.value || '').trim().toLowerCase();
      const st = statusFilter?.value || 'All';
      const asmId = assessmentFilter?.value || 'All';

      return getRetakeRequests()
        .slice()
        .sort((a, b) => new Date(b.requestedAt) - new Date(a.requestedAt))
        .filter((r) => {
          if (st !== 'All' && r.status !== st) return false;
          if (asmId !== 'All' && r.assessmentId !== asmId) return false;
          if (
            q &&
            !(r.userName || '').toLowerCase().includes(q) &&
            !(r.userEmail || '').toLowerCase().includes(q) &&
            !(r.assessmentTitle || '').toLowerCase().includes(q)
          ) {
            return false;
          }
          return true;
        });
    }

    function render() {
      const all = getRetakeRequests();
      document.getElementById('retake-kpi-pending').textContent = all.filter((r) => r.status === 'Pending').length;
      document.getElementById('retake-kpi-approved').textContent = all.filter((r) => r.status === 'Approved').length;
      document.getElementById('retake-kpi-rejected').textContent = all.filter((r) => r.status === 'Rejected').length;
      document.getElementById('retake-kpi-used').textContent = all.filter((r) => r.status === 'Used').length;

      const rows = getFiltered();
      if (rows.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="7" class="px-4 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
              No retake requests match your current filter.
            </td>
          </tr>
        `;
        return;
      }

      const badges = {
        Pending: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
        Approved: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
        Rejected: 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300',
        Used: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
      };

      tbody.innerHTML = rows
        .map((r) => {
          let actionsHtml = '';
          if (r.status === 'Pending') {
            actionsHtml = `
              <div class="flex items-center gap-1.5">
                <button type="button" data-action="approve" data-id="${escapeHtml(r.id)}" class="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition">Approve</button>
                <button type="button" data-action="reject" data-id="${escapeHtml(r.id)}" class="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition">Reject</button>
              </div>
            `;
          } else if (r.status === 'Approved') {
            actionsHtml = `
              <div class="flex items-center gap-1.5">
                <button type="button" data-action="revoke" data-id="${escapeHtml(r.id)}" class="px-2.5 py-1.5 rounded-lg border border-amber-400 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-500/10 text-xs font-semibold transition">Revoke</button>
                <button type="button" data-action="delete" data-id="${escapeHtml(r.id)}" title="Delete Record" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600"><i data-lucide="trash-2" class="w-4 h-4"></i></button>
              </div>
            `;
          } else {
            actionsHtml = `
              <button type="button" data-action="delete" data-id="${escapeHtml(r.id)}" title="Delete Record" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/15">
                <i data-lucide="trash-2" class="w-4 h-4"></i>
              </button>
            `;
          }

          return `
            <tr class="hover:bg-slate-50/90 dark:hover:bg-slate-800/50 border-b border-slate-100 dark:border-slate-800/80 text-xs">
              <td class="px-4 py-3.5">
                <div class="font-semibold text-slate-900 dark:text-white">${escapeHtml(r.userName)}</div>
                <div class="text-slate-400">${escapeHtml(r.userEmail)}</div>
              </td>
              <td class="px-4 py-3.5 font-medium text-slate-800 dark:text-slate-200 max-w-[200px] truncate" title="${escapeHtml(r.assessmentTitle)}">${escapeHtml(r.assessmentTitle)}</td>
              <td class="px-4 py-3.5 text-center font-bold text-indigo-600 dark:text-indigo-400">${r.previousPercentage !== null ? r.previousPercentage + '%' : '—'}</td>
              <td class="px-4 py-3.5 max-w-[240px]">
                <div class="text-slate-600 dark:text-slate-300">${escapeHtml(r.reason || '—')}</div>
                ${r.adminNote ? `<div class="mt-1 text-[11px] text-indigo-600 dark:text-indigo-400">Admin note: ${escapeHtml(r.adminNote)}</div>` : ''}
              </td>
              <td class="px-4 py-3.5 whitespace-nowrap text-slate-500">${formatDateTime(r.requestedAt)}</td>
              <td class="px-4 py-3.5 whitespace-nowrap">
                <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold ${badges[r.status] || badges.Pending}">${escapeHtml(r.status)}</span>
              </td>
              <td class="px-4 py-3.5 whitespace-nowrap">${actionsHtml}</td>
            </tr>
          `;
        })
        .join('');

      if (global.lucide) global.lucide.createIcons({ nodes: [tbody] });
    }

    function openDecisionModal(requestId, targetStatus) {
      const req = getRetakeRequests().find((r) => r.id === requestId);
      if (!req) return;

      document.getElementById('decision-req-id').value = req.id;
      document.getElementById('decision-req-status').value = targetStatus;
      document.getElementById('decision-modal-title').textContent =
        targetStatus === 'Approved' ? 'Approve Retake Request' : 'Reject Retake Request';
      document.getElementById('decision-modal-summary').textContent = `${req.userName} • ${req.assessmentTitle}`;
      document.getElementById('decision-admin-note').value = '';
      const submitBtn = document.getElementById('decision-submit-btn');
      submitBtn.textContent = targetStatus === 'Approved' ? 'Approve Retake' : 'Reject Request';
      submitBtn.className =
        targetStatus === 'Approved'
          ? 'px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white'
          : 'px-4 py-2 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white';

      const modal = document.getElementById('retake-decision-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }

    tbody.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-action');
      const id = btn.getAttribute('data-id');

      if (action === 'approve') {
        openDecisionModal(id, 'Approved');
      } else if (action === 'reject') {
        openDecisionModal(id, 'Rejected');
      } else if (action === 'revoke') {
        const ok = await showConfirm({
          title: 'Revoke Retake Approval?',
          message: 'This student will no longer be able to start the retake unless approved again.',
          confirmText: 'Revoke Approval',
          variant: 'warning'
        });
        if (!ok) return;
        reviewRetakeRequest({ requestId: id, status: 'Rejected', adminNote: 'Approval revoked by administrator', adminName: admin.name });
        showToast('Retake approval revoked.', 'info');
        refreshShell();
        render();
      } else if (action === 'delete') {
        const ok = await showConfirm({
          title: 'Delete Retake Request?',
          message: 'Remove this retake request record from LocalStorage?',
          confirmText: 'Delete',
          variant: 'danger'
        });
        if (!ok) return;
        saveData(KEYS.RETAKE_REQUESTS, getRetakeRequests().filter((r) => r.id !== id));
        showToast('Retake request deleted.', 'success');
        refreshShell();
        render();
      }
    });

    document.getElementById('retake-decision-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const requestId = document.getElementById('decision-req-id').value;
      const status = document.getElementById('decision-req-status').value;
      const adminNote = document.getElementById('decision-admin-note').value;

      reviewRetakeRequest({ requestId, status, adminNote, adminName: admin.name });
      showToast(`Retake request ${status.toLowerCase()}.`, status === 'Approved' ? 'success' : 'info');

      const modal = document.getElementById('retake-decision-modal');
      modal.classList.add('hidden');
      modal.classList.remove('flex');
      refreshShell();
      render();
    });

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const m = document.getElementById(btn.getAttribute('data-close-modal'));
        if (m) {
          m.classList.add('hidden');
          m.classList.remove('flex');
        }
      });
    });

    searchInput?.addEventListener('input', render);
    statusFilter?.addEventListener('change', render);
    assessmentFilter?.addEventListener('change', render);

    render();
    window.addEventListener('cloudsync', () => {
      refreshShell();
      render();
    });
  }

  global.StorageManager.onReady(initAdminRetakeRequests);

  global.RetakeService = {
    getRetakeRequests,
    getLatestRequestFor,
    getApprovedRequest,
    canStudentStartRetake,
    submitRetakeRequest,
    reviewRetakeRequest,
    markRetakeUsed,
    openRequestRetakeModal
  };
})(window);
