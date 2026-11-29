/**
 * Participant Management Controller
 * ------------------------------------------------------------
 * - Dynamic table: ID, Full Name, Email, Registration Date,
 *   Exams Attended, Average Percentage, Status, Actions
 * - Search by name/email, Filter, Column Sorting, Pagination
 * - View Details, Edit, Delete (persisted in LocalStorage)
 * - 5-Format Export Dropdown (All or Filtered)
 */
(function (global) {
  'use strict';

  const {
    KEYS,
    getData,
    saveData,
    logActivity,
    upsertDoc,
    refreshCollection,
    adminUpdateProfile,
    adminDeleteProfile
  } = global.StorageManager;
  const {
    requireAdminAuth,
    renderPortalShell,
    renderAvatarHtml,
    escapeHtml,
    formatDate,
    formatLocalDateLong,
    formatLocalTime,
    showToast,
    showConfirm
  } = global.AuthUI;
  const { exportRecords } = global.ExportService;

  const state = {
    search: '',
    departmentFilter: 'All',
    methodFilter: 'All',
    statusFilter: 'All',
    attendanceFilter: 'All',
    sortKey: 'registrationDate',
    sortDir: 'desc',
    page: 1,
    pageSize: 8,
    exportScope: 'filtered'
  };

  function enrichParticipants() {
    const users = getData(KEYS.USERS, []);
    const results = getData(KEYS.RESULTS, []);
    const enrollments = getData(KEYS.ENROLLMENTS, []);

    return users.map((u) => {
      const matchesUser = (rec) =>
        rec && (rec.userId === u.id || (u.legacyUserId && rec.userId === u.legacyUserId));
      const userResults = results.filter(matchesUser);
      const userEnrollments = enrollments.filter(matchesUser);
      const examsAttended = userResults.length;
      const avgPct = examsAttended
        ? Number((userResults.reduce((s, r) => s + Number(r.percentage || 0), 0) / examsAttended).toFixed(1))
        : 0;
      const regTimestamp = u.createdAt || u.registrationDate || null;
      return {
        ...u,
        participantCode: u.participantCode || u.id,
        department: u.department || 'General',
        registrationMethod: u.registrationMethod || 'Email & Password',
        registrationDate: regTimestamp,
        status: u.status || u.accountStatus || 'Active',
        examsAttended,
        enrolledCount: userEnrollments.length,
        avgPercentage: avgPct,
        resultsList: userResults
      };
    });
  }

  function populateDepartmentFilter(list) {
    const sel = document.getElementById('department-filter');
    if (!sel) return;
    const prev = state.departmentFilter;
    const depts = Array.from(new Set(list.map((p) => p.department || 'General'))).sort((a, b) => a.localeCompare(b));
    sel.innerHTML =
      '<option value="All">Department: All</option>' +
      depts.map((d) => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('');
    sel.value = depts.includes(prev) ? prev : 'All';
    state.departmentFilter = sel.value;
  }

  function getFilteredAndSorted() {
    let list = enrichParticipants();
    populateDepartmentFilter(list);
    const q = state.search.trim().toLowerCase();

    if (q) {
      list = list.filter(
        (p) =>
          (p.fullName || '').toLowerCase().includes(q) ||
          (p.email || '').toLowerCase().includes(q) ||
          (p.participantCode || '').toLowerCase().includes(q) ||
          (p.id || '').toLowerCase().includes(q)
      );
    }

    if (state.departmentFilter !== 'All') {
      list = list.filter((p) => (p.department || 'General') === state.departmentFilter);
    }

    if (state.methodFilter !== 'All') {
      list = list.filter((p) => (p.registrationMethod || 'Email & Password') === state.methodFilter);
    }

    if (state.statusFilter !== 'All') {
      list = list.filter((p) => (p.status || 'Active') === state.statusFilter);
    }

    if (state.attendanceFilter === 'Attended') {
      list = list.filter((p) => p.examsAttended > 0);
    } else if (state.attendanceFilter === 'None') {
      list = list.filter((p) => p.examsAttended === 0);
    }

    list.sort((a, b) => {
      let va = a[state.sortKey];
      let vb = b[state.sortKey];

      if (state.sortKey === 'registrationDate') {
        va = new Date(va || 0).getTime();
        vb = new Date(vb || 0).getTime();
      } else if (typeof va === 'string') {
        va = va.toLowerCase();
        vb = (vb || '').toLowerCase();
      }

      if (va < vb) return state.sortDir === 'asc' ? -1 : 1;
      if (va > vb) return state.sortDir === 'asc' ? 1 : -1;
      return 0;
    });

    return list;
  }

  function renderTable() {
    const tbody = document.getElementById('participants-tbody');
    const summaryEl = document.getElementById('participants-summary');
    const paginationEl = document.getElementById('participants-pagination');
    if (!tbody) return;

    const filtered = getFilteredAndSorted();
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / state.pageSize));
    if (state.page > totalPages) state.page = totalPages;

    const startIdx = (state.page - 1) * state.pageSize;
    const pageRows = filtered.slice(startIdx, startIdx + state.pageSize);

    // Update sort indicators
    document.querySelectorAll('[data-sort-key]').forEach((th) => {
      const key = th.getAttribute('data-sort-key');
      const indicator = th.querySelector('.sort-indicator');
      if (!indicator) return;
      if (key === state.sortKey) {
        indicator.textContent = state.sortDir === 'asc' ? '↑' : '↓';
        indicator.classList.add('text-indigo-600', 'dark:text-indigo-400');
      } else {
        indicator.textContent = '↕';
        indicator.classList.remove('text-indigo-600', 'dark:text-indigo-400');
      }
    });

    if (pageRows.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="11" class="px-4 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
            No participants match your current search or filters.
          </td>
        </tr>
      `;
    } else {
      tbody.innerHTML = pageRows
        .map((p) => {
          const isActive = (p.status || 'Active') === 'Active';
          const statusBadge = isActive
            ? '<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"><span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>Active</span>'
            : '<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"><span class="w-1.5 h-1.5 rounded-full bg-slate-400"></span>Inactive</span>';

          const isGoogle = (p.registrationMethod || '') === 'Google';
          const methodBadge = isGoogle
            ? '<span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">Google</span>'
            : '<span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">Email &amp; Password</span>';

          return `
            <tr class="hover:bg-slate-50/90 dark:hover:bg-slate-800/50 border-b border-slate-100 dark:border-slate-800/80">
              <td class="px-3.5 py-3.5 text-xs font-mono font-semibold text-indigo-600 dark:text-indigo-400 whitespace-nowrap" title="${escapeHtml(p.id)}">${escapeHtml(p.participantCode || p.id)}</td>
              <td class="px-3.5 py-3.5 font-semibold text-sm text-slate-900 dark:text-white whitespace-nowrap">${escapeHtml(p.fullName)}</td>
              <td class="px-3.5 py-3.5 text-sm text-slate-600 dark:text-slate-300 whitespace-nowrap">${escapeHtml(p.email)}</td>
              <td class="px-3.5 py-3.5 text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">${escapeHtml(p.department || 'General')}</td>
              <td class="px-3.5 py-3.5 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">${formatLocalDateLong(p.registrationDate)}</td>
              <td class="px-3.5 py-3.5 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">${formatLocalTime(p.registrationDate)}</td>
              <td class="px-3.5 py-3.5 whitespace-nowrap">${methodBadge}</td>
              <td class="px-3.5 py-3.5 text-sm font-semibold text-slate-800 dark:text-slate-200 text-center">${p.examsAttended}</td>
              <td class="px-3.5 py-3.5 text-sm font-semibold text-slate-800 dark:text-slate-200 text-center">
                <span class="${p.avgPercentage >= 70 ? 'text-emerald-600 dark:text-emerald-400' : p.examsAttended ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'}">
                  ${p.examsAttended ? p.avgPercentage + '%' : '—'}
                </span>
              </td>
              <td class="px-3.5 py-3.5 whitespace-nowrap">${statusBadge}</td>
              <td class="px-3.5 py-3.5 whitespace-nowrap">
                <div class="flex items-center gap-1.5">
                  <button type="button" data-action="view" data-id="${escapeHtml(p.id)}" title="View Details" class="p-1.5 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 transition">
                    <i data-lucide="eye" class="w-4 h-4"></i>
                  </button>
                  <button type="button" data-action="edit" data-id="${escapeHtml(p.id)}" title="Edit Participant" class="p-1.5 rounded-lg text-slate-500 hover:text-sky-600 hover:bg-sky-50 dark:hover:bg-sky-500/15 transition">
                    <i data-lucide="pencil" class="w-4 h-4"></i>
                  </button>
                  <button type="button" data-action="delete" data-id="${escapeHtml(p.id)}" title="Delete Participant" class="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/15 transition">
                    <i data-lucide="trash-2" class="w-4 h-4"></i>
                  </button>
                </div>
              </td>
            </tr>
          `;
        })
        .join('');
    }

    if (summaryEl) {
      const from = total === 0 ? 0 : startIdx + 1;
      const to = Math.min(startIdx + state.pageSize, total);
      summaryEl.textContent = `Showing ${from}–${to} of ${total} participants`;
    }

    if (paginationEl) {
      let buttons = '';
      buttons += `<button type="button" data-page="${state.page - 1}" ${state.page <= 1 ? 'disabled' : ''} class="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800">Prev</button>`;
      for (let i = 1; i <= totalPages; i++) {
        const activeCls =
          i === state.page
            ? 'bg-indigo-600 text-white border-indigo-600'
            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800';
        buttons += `<button type="button" data-page="${i}" class="px-3 py-1.5 rounded-lg text-xs font-semibold border ${activeCls}">${i}</button>`;
      }
      buttons += `<button type="button" data-page="${state.page + 1}" ${state.page >= totalPages ? 'disabled' : ''} class="px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800">Next</button>`;
      paginationEl.innerHTML = buttons;
    }

    if (global.lucide) global.lucide.createIcons({ nodes: [tbody] });
  }

  function openViewModal(id) {
    const p = enrichParticipants().find((item) => item.id === id);
    if (!p) return;

    const modal = document.getElementById('participant-view-modal');
    const body = document.getElementById('participant-view-body');
    const historyRows = p.resultsList.length
      ? p.resultsList
          .map(
            (r) => `
          <div class="flex items-center justify-between py-2.5 border-b last:border-b-0 border-slate-100 dark:border-slate-800 text-xs">
            <div>
              <div class="font-semibold text-slate-900 dark:text-white">${escapeHtml(r.assessmentTitle)}</div>
              <div class="text-slate-400">${formatDate(r.submittedAt)}</div>
            </div>
            <div class="text-right">
              <div class="font-bold ${r.passed ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}">${r.percentage}% (${r.passed ? 'Pass' : 'Fail'})</div>
              <div class="text-slate-400">${r.obtainedMarks}/${r.totalMarks} marks</div>
            </div>
          </div>
        `
          )
          .join('')
      : '<p class="text-xs text-slate-400 py-3">No exam attempts recorded yet.</p>';

    const extraDetails = [
      p.phone ? `Phone: ${escapeHtml(p.phone)}` : '',
      p.dob ? `DOB: ${escapeHtml(p.dob)}` : '',
      p.gender ? `Gender: ${escapeHtml(p.gender)}` : '',
      p.institution ? `Institution: ${escapeHtml(p.institution)}` : '',
      p.location ? `Location: ${escapeHtml(p.location)}` : ''
    ].filter(Boolean);

    body.innerHTML = `
      <div class="flex items-center gap-3.5 pb-4 mb-4 border-b border-slate-100 dark:border-slate-800">
        ${renderAvatarHtml(p, 'w-14 h-14', 'text-base')}
        <div class="min-w-0">
          <div class="font-display font-bold text-base text-slate-900 dark:text-white truncate">${escapeHtml(p.fullName)}</div>
          <div class="text-xs text-slate-500 dark:text-slate-400 break-all">${escapeHtml(p.email)}</div>
          <div class="mt-1 text-[11px] font-mono font-semibold text-indigo-600 dark:text-indigo-400">${escapeHtml(p.id)} • ${escapeHtml(p.status || 'Active')}</div>
        </div>
      </div>
      <div class="grid grid-cols-2 gap-3 text-xs">
        <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
          <div class="text-slate-400">Department</div>
          <div class="mt-0.5 font-semibold text-slate-900 dark:text-white">${escapeHtml(p.department || 'General')}</div>
        </div>
        <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
          <div class="text-slate-400">Registered (Local Time)</div>
          <div class="mt-0.5 font-semibold text-slate-900 dark:text-white">${formatLocalDateLong(p.registrationDate)} • ${formatLocalTime(p.registrationDate)}</div>
        </div>
        <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
          <div class="text-slate-400">Registration Method</div>
          <div class="mt-0.5 font-semibold text-slate-900 dark:text-white">${escapeHtml(p.registrationMethod || 'Email & Password')}</div>
        </div>
        <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70">
          <div class="text-slate-400">Enrolled / Average Score</div>
          <div class="mt-0.5 font-semibold text-slate-900 dark:text-white">${p.enrolledCount} enrolled • ${p.examsAttended ? p.avgPercentage + '%' : 'N/A'}</div>
        </div>
      </div>
      ${
        extraDetails.length || p.bio
          ? `<div class="mt-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-xs space-y-1">
              <div class="font-semibold text-slate-500 dark:text-slate-400">Personal Details</div>
              ${extraDetails.length ? `<div class="text-slate-700 dark:text-slate-200">${extraDetails.join(' • ')}</div>` : ''}
              ${p.bio ? `<div class="text-slate-600 dark:text-slate-300 italic">"${escapeHtml(p.bio)}"</div>` : ''}
            </div>`
          : ''
      }
      <div class="mt-4">
        <h4 class="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">Exam History</h4>
        <div class="rounded-xl border border-slate-200 dark:border-slate-800 px-3 max-h-48 overflow-y-auto">${historyRows}</div>
      </div>
    `;

    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  function openEditModal(id = null) {
    const users = enrichParticipants();
    const user = id ? users.find((u) => u.id === id) : null;
    if (!user) return;
    const modal = document.getElementById('participant-edit-modal');
    document.getElementById('edit-modal-title').textContent = `Edit Participant (${user.participantCode || user.id})`;
    document.getElementById('edit-user-id').value = user.id;
    document.getElementById('edit-full-name').value = user.fullName || '';
    document.getElementById('edit-email').value = user.email || '';
    document.getElementById('edit-department').value = user.department || 'General';
    document.getElementById('edit-status').value = user.status || 'Active';
    document.getElementById('edit-reg-timestamp').textContent = `${formatLocalDateLong(user.registrationDate)} • ${formatLocalTime(user.registrationDate)}`;
    document.getElementById('edit-reg-method').textContent = user.registrationMethod || 'Email & Password';

    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  async function handleSaveParticipant(e) {
    e.preventDefault();
    const id = document.getElementById('edit-user-id').value;
    const fullName = document.getElementById('edit-full-name').value.trim();
    const department = document.getElementById('edit-department').value.trim() || 'General';
    const status = document.getElementById('edit-status').value;

    if (!id || !fullName || fullName.length < 2) {
      showToast('Please provide a valid full name.', 'error');
      return;
    }

    const users = getData(KEYS.USERS, []);
    const idx = users.findIndex((u) => u.id === id);
    if (idx === -1) return;
    const existing = users[idx];

    try {
      if (existing._source === 'profiles' && typeof adminUpdateProfile === 'function') {
        const updatedProfile = await adminUpdateProfile(id, {
          fullName,
          department,
          accountStatus: status
        });
        if (updatedProfile) {
          users[idx] = { ...existing, ...updatedProfile };
        }
      } else {
        users[idx] = {
          ...existing,
          fullName,
          department,
          status
        };
        if (typeof upsertDoc === 'function') await upsertDoc(KEYS.USERS, users[idx]);
      }

      saveData(KEYS.USERS, users);
      logActivity('user', `Updated participant ${fullName} (${existing.participantCode || id})`, 'Admin');
      showToast('Participant updated in Supabase.', 'success');
      document.getElementById('participant-edit-modal').classList.add('hidden');
      document.getElementById('participant-edit-modal').classList.remove('flex');
      renderTable();
    } catch (err) {
      showToast(err.message || 'Failed to update participant.', 'error');
    }
  }

  async function handleDeleteParticipant(id) {
    const users = getData(KEYS.USERS, []);
    const target = users.find((u) => u.id === id);
    if (!target) return;

    const ok = await showConfirm({
      title: `Delete ${target.fullName}?`,
      message: 'This permanently deletes the participant profile and their enrollments.',
      confirmText: 'Delete Participant',
      variant: 'danger'
    });
    if (!ok) return;

    try {
      if (target._source === 'profiles' && typeof adminDeleteProfile === 'function') {
        await adminDeleteProfile(id);
      }
      saveData(KEYS.USERS, users.filter((u) => u.id !== id));
      saveData(KEYS.ENROLLMENTS, getData(KEYS.ENROLLMENTS, []).filter((e) => e.userId !== id));
      saveData(KEYS.EXAM_SESSIONS, getData(KEYS.EXAM_SESSIONS, []).filter((s) => s.userId !== id));
      logActivity('user', `Deleted participant ${target.fullName} (${target.participantCode || id})`, 'Admin');
      showToast('Participant deleted.', 'success');
      renderTable();
    } catch (err) {
      showToast(err.message || 'Failed to delete participant.', 'error');
    }
  }

  function handleExport(format) {
    const dataset = state.exportScope === 'all' ? enrichParticipants() : getFilteredAndSorted();
    const columns = [
      { key: 'participantCode', label: 'Participant ID' },
      { key: 'fullName', label: 'Full Name' },
      { key: 'email', label: 'Email ID' },
      { key: 'department', label: 'Department' },
      { key: 'registrationDateFormatted', label: 'Registration Date' },
      { key: 'registrationTimeFormatted', label: 'Registration Time' },
      { key: 'registrationMethod', label: 'Registration Method' },
      { key: 'examsAttended', label: 'Exams Attended' },
      { key: 'avgPercentageFormatted', label: 'Average Percentage' },
      { key: 'status', label: 'Account Status' }
    ];

    const rows = dataset.map((p) => ({
      ...p,
      participantCode: p.participantCode || p.id,
      registrationDateFormatted: formatLocalDateLong(p.registrationDate),
      registrationTimeFormatted: formatLocalTime(p.registrationDate),
      registrationMethod: p.registrationMethod || 'Email & Password',
      avgPercentageFormatted: p.examsAttended ? `${p.avgPercentage}%` : 'N/A',
      status: p.status || 'Active'
    }));

    exportRecords({
      format,
      filenameBase: `participants-${state.exportScope}`,
      title: 'MAASHE EvalX — Participants Report',
      subtitle: state.exportScope === 'all' ? 'All Registered Participants' : 'Filtered Participants View',
      columns,
      rows
    });
  }

  function init() {
    if (!requireAdminAuth('login.html')) return;

    renderPortalShell({
      role: 'admin',
      activePage: 'participants',
      pageTitle: 'Participant Management',
      pageSubtitle: 'Search, filter, sort, edit, and export registered candidates',
      basePrefix: '../'
    });

    renderTable();

    document.getElementById('participant-search')?.addEventListener('input', (e) => {
      state.search = e.target.value;
      state.page = 1;
      renderTable();
    });

    document.getElementById('department-filter')?.addEventListener('change', (e) => {
      state.departmentFilter = e.target.value;
      state.page = 1;
      renderTable();
    });

    document.getElementById('method-filter')?.addEventListener('change', (e) => {
      state.methodFilter = e.target.value;
      state.page = 1;
      renderTable();
    });

    document.getElementById('status-filter')?.addEventListener('change', (e) => {
      state.statusFilter = e.target.value;
      state.page = 1;
      renderTable();
    });

    document.getElementById('attendance-filter')?.addEventListener('change', (e) => {
      state.attendanceFilter = e.target.value;
      state.page = 1;
      renderTable();
    });

    document.getElementById('page-size-select')?.addEventListener('change', (e) => {
      state.pageSize = Number(e.target.value) || 8;
      state.page = 1;
      renderTable();
    });

    document.getElementById('export-scope-select')?.addEventListener('change', (e) => {
      state.exportScope = e.target.value;
    });

    // Column sorting
    document.querySelectorAll('[data-sort-key]').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.getAttribute('data-sort-key');
        if (state.sortKey === key) {
          state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          state.sortKey = key;
          state.sortDir = 'asc';
        }
        renderTable();
      });
    });

    // Row actions
    document.getElementById('participants-tbody')?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-action');
      const id = btn.getAttribute('data-id');
      if (action === 'view') openViewModal(id);
      if (action === 'edit') openEditModal(id);
      if (action === 'delete') handleDeleteParticipant(id);
    });

    // Pagination clicks
    document.getElementById('participants-pagination')?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-page]');
      if (!btn || btn.disabled) return;
      state.page = Number(btn.getAttribute('data-page'));
      renderTable();
    });

    // Add participant & modal close handlers
    document.getElementById('btn-add-participant')?.addEventListener('click', () => openEditModal(null));
    document.getElementById('participant-edit-form')?.addEventListener('submit', handleSaveParticipant);

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = document.getElementById(btn.getAttribute('data-close-modal'));
        if (target) {
          target.classList.add('hidden');
          target.classList.remove('flex');
        }
      });
    });

    // Export Dropdown
    const exportBtn = document.getElementById('export-dropdown-btn');
    const exportMenu = document.getElementById('export-dropdown-menu');
    exportBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      exportMenu?.classList.toggle('hidden');
    });
    document.addEventListener('click', () => exportMenu?.classList.add('hidden'));
    exportMenu?.querySelectorAll('button[data-format]').forEach((btn) => {
      btn.addEventListener('click', () => {
        exportMenu.classList.add('hidden');
        handleExport(btn.getAttribute('data-format'));
      });
    });

    document.getElementById('btn-refresh-participants')?.addEventListener('click', async () => {
      const btn = document.getElementById('btn-refresh-participants');
      if (btn) btn.disabled = true;
      try {
        await Promise.allSettled([
          refreshCollection(KEYS.USERS),
          refreshCollection(KEYS.RESULTS),
          refreshCollection(KEYS.ENROLLMENTS)
        ]);
        renderTable();
        showToast('Participants synced from cloud.', 'success');
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    window.addEventListener('cloudsync', renderTable);
  }

  global.StorageManager.onReady(init);
})(window);
