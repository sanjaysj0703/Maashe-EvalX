/**
 * Assessment Management & Create/Edit Assessment Controller
 * ------------------------------------------------------------
 * Supports both:
 * - admin/assessments.html (list, publish/close, duplicate, preview,
 *   enrollment code generation & management, enrolled participants, delete)
 * - admin/create-assessment.html (create & edit assessment with all 15 fields)
 */
(function (global) {
  'use strict';

  const { KEYS, getData, saveData, generateId, logActivity } = global.StorageManager;
  const { requireAdminAuth, renderPortalShell, escapeHtml, formatDate, showToast, showConfirm } = global.AuthUI;

  /**
   * Generate a clean unique enrollment code like MATH4821 or SUBJ4821.
   */
  function generateUniqueEnrollmentCode(subjectOrTitle = 'EXAM') {
    const assessments = getData(KEYS.ASSESSMENTS, []);
    const existing = new Set(assessments.map((a) => (a.enrollmentCode || '').toUpperCase()));
    const prefix = (subjectOrTitle || 'EXAM')
      .replace(/[^A-Za-z0-9]/g, '')
      .toUpperCase()
      .slice(0, 5) || 'EXAM';

    let code = '';
    for (let i = 0; i < 30; i++) {
      const suffix = Math.floor(1000 + Math.random() * 9000);
      const candidate = `${prefix}${suffix}`;
      if (!existing.has(candidate)) {
        code = candidate;
        break;
      }
    }
    return code || `CODE${Date.now().toString().slice(-5)}`;
  }

  /* ==========================================================
   * PAGE 1: admin/assessments.html
   * ========================================================== */
  function initAssessmentsList() {
    const grid = document.getElementById('assessments-grid');
    if (!grid) return;

    const searchInput = document.getElementById('assessment-search');
    const statusSelect = document.getElementById('assessment-status-filter');

    function render() {
      const assessments = getData(KEYS.ASSESSMENTS, []);
      const questions = getData(KEYS.QUESTIONS, []);
      const enrollments = getData(KEYS.ENROLLMENTS, []);
      const results = getData(KEYS.RESULTS, []);

      const q = (searchInput?.value || '').trim().toLowerCase();
      const statusFilter = statusSelect?.value || 'All';

      const filtered = assessments.filter((a) => {
        const matchQ =
          !q ||
          (a.title || '').toLowerCase().includes(q) ||
          (a.subject || '').toLowerCase().includes(q) ||
          (a.enrollmentCode || '').toLowerCase().includes(q);
        const matchStatus = statusFilter === 'All' || a.status === statusFilter;
        return matchQ && matchStatus;
      });

      if (filtered.length === 0) {
        grid.innerHTML = `
          <div class="col-span-full p-12 rounded-2xl bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 text-center">
            <p class="text-sm text-slate-500 dark:text-slate-400">No assessments found. Create a new assessment to get started.</p>
            <a href="create-assessment.html" class="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold">Create Assessment</a>
          </div>
        `;
        return;
      }

      grid.innerHTML = filtered
        .map((a) => {
          const qCount = questions.filter((item) => item.assessmentId === a.id).length;
          const enrCount = enrollments.filter((e) => e.assessmentId === a.id).length;
          const resCount = results.filter((r) => r.assessmentId === a.id).length;

          const statusStyles = {
            Published: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30',
            Draft: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300 border-amber-200 dark:border-amber-500/30',
            Closed: 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300 border-rose-200 dark:border-rose-500/30'
          };

          const codeBadge = a.enrollmentCode
            ? `
              <div class="flex items-center gap-1.5">
                <code class="px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-mono text-xs font-bold">${escapeHtml(a.enrollmentCode)}</code>
                <button type="button" data-action="copy-code" data-code="${escapeHtml(a.enrollmentCode)}" title="Copy Code" class="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 transition">
                  <i data-lucide="copy" class="w-3.5 h-3.5"></i>
                </button>
              </div>
            `
            : `<span class="text-xs text-slate-400 italic">Publish to generate code</span>`;

          return `
            <div class="saas-card rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs p-5 flex flex-col justify-between">
              <div>
                <div class="flex items-start justify-between gap-3">
                  <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${statusStyles[a.status] || statusStyles.Draft}">${escapeHtml(a.status)}</span>
                  <span class="text-xs font-medium text-slate-400">${escapeHtml(a.subject)}</span>
                </div>

                <h3 class="mt-3 font-display font-bold text-lg text-slate-900 dark:text-white leading-snug">${escapeHtml(a.title)}</h3>
                <p class="mt-1.5 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">${escapeHtml(a.description || 'No description provided.')}</p>

                <div class="mt-4 grid grid-cols-3 gap-2 text-center p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                  <div>
                    <div class="text-[11px] text-slate-400">Questions</div>
                    <div class="text-sm font-bold text-slate-900 dark:text-white">${qCount} <span class="text-[11px] font-normal text-slate-400">/ ${a.totalQuestions}</span></div>
                  </div>
                  <div>
                    <div class="text-[11px] text-slate-400">Duration</div>
                    <div class="text-sm font-bold text-slate-900 dark:text-white">${a.duration}m</div>
                  </div>
                  <div>
                    <div class="text-[11px] text-slate-400">Pass %</div>
                    <div class="text-sm font-bold text-slate-900 dark:text-white">${a.passingPercentage}%</div>
                  </div>
                </div>

                <div class="mt-4 flex items-center justify-between text-xs">
                  <span class="text-slate-500 dark:text-slate-400">Enrollment Code:</span>
                  ${codeBadge}
                </div>
                <div class="mt-2 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>Enrolled: <strong class="text-slate-800 dark:text-slate-200">${enrCount}</strong> / ${a.enrollmentLimit || '∞'}</span>
                  <span>Attempts: <strong class="text-slate-800 dark:text-slate-200">${resCount}</strong></span>
                </div>
                <div class="mt-2 flex items-center justify-between text-xs">
                  <span class="text-slate-500 dark:text-slate-400">Retake Policy:</span>
                  <button type="button" data-action="toggle-retakes" data-id="${escapeHtml(a.id)}" class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold transition ${
                    a.allowRetakes !== false
                      ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300 hover:bg-indigo-100'
                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 hover:bg-slate-200'
                  }">
                    ${a.allowRetakes !== false ? 'Approval Required (On)' : 'Disabled (Off)'}
                  </button>
                </div>
              </div>

              <div class="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <div class="flex flex-wrap items-center gap-1.5">
                  <a href="questions.html?assessmentId=${encodeURIComponent(a.id)}" class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 transition">
                    <i data-lucide="list-checks" class="w-3.5 h-3.5"></i> Questions
                  </a>
                  <button type="button" data-action="code-modal" data-id="${escapeHtml(a.id)}" class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition">
                    <i data-lucide="key-round" class="w-3.5 h-3.5"></i> Code Settings
                  </button>
                  ${
                    a.status !== 'Published'
                      ? `<button type="button" data-action="publish" data-id="${escapeHtml(a.id)}" class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 transition"><i data-lucide="rocket" class="w-3.5 h-3.5"></i> Publish</button>`
                      : `<button type="button" data-action="close" data-id="${escapeHtml(a.id)}" class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 text-slate-950 hover:bg-amber-600 transition"><i data-lucide="lock" class="w-3.5 h-3.5"></i> Close</button>`
                  }
                </div>

                <div class="flex flex-wrap items-center justify-between gap-1 pt-1">
                  <div class="flex items-center gap-1">
                    <a href="create-assessment.html?id=${encodeURIComponent(a.id)}" title="Edit Assessment" class="p-1.5 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition"><i data-lucide="pencil" class="w-4 h-4"></i></a>
                    <button type="button" data-action="preview" data-id="${escapeHtml(a.id)}" title="Preview Assessment" class="p-1.5 rounded-lg text-slate-500 hover:text-sky-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition"><i data-lucide="eye" class="w-4 h-4"></i></button>
                    <button type="button" data-action="duplicate" data-id="${escapeHtml(a.id)}" title="Duplicate Assessment" class="p-1.5 rounded-lg text-slate-500 hover:text-violet-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition"><i data-lucide="copy-plus" class="w-4 h-4"></i></button>
                    <button type="button" data-action="enrolled" data-id="${escapeHtml(a.id)}" title="View Enrolled Participants" class="p-1.5 rounded-lg text-slate-500 hover:text-emerald-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition"><i data-lucide="users" class="w-4 h-4"></i></button>
                    <a href="results.html?assessmentId=${encodeURIComponent(a.id)}" title="View Assessment Results" class="p-1.5 rounded-lg text-slate-500 hover:text-amber-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition"><i data-lucide="bar-chart-2" class="w-4 h-4"></i></a>
                  </div>
                  <button type="button" data-action="delete" data-id="${escapeHtml(a.id)}" title="Delete Assessment" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/15 transition"><i data-lucide="trash-2" class="w-4 h-4"></i></button>
                </div>
              </div>
            </div>
          `;
        })
        .join('');

      if (global.lucide) global.lucide.createIcons({ nodes: [grid] });
    }

    function openEnrollmentCodeModal(id) {
      const assessments = getData(KEYS.ASSESSMENTS, []);
      const a = assessments.find((item) => item.id === id);
      if (!a) return;

      const enrollments = getData(KEYS.ENROLLMENTS, []).filter((e) => e.assessmentId === id);
      document.getElementById('code-modal-assessment-id').value = a.id;
      document.getElementById('code-modal-title').textContent = a.title;
      document.getElementById('code-modal-value').value = a.enrollmentCode || generateUniqueEnrollmentCode(a.subject || a.title);
      document.getElementById('code-modal-enabled').checked = a.enrollmentEnabled !== false;
      document.getElementById('code-modal-expiry').value = a.enrollmentExpiry || a.endDate || '';
      document.getElementById('code-modal-limit').value = a.enrollmentLimit || 100;
      document.getElementById('code-modal-count').textContent = `${enrollments.length} enrolled`;

      const modal = document.getElementById('enrollment-code-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }

    function openPreviewModal(id) {
      const a = getData(KEYS.ASSESSMENTS, []).find((item) => item.id === id);
      if (!a) return;
      const qs = getData(KEYS.QUESTIONS, []).filter((q) => q.assessmentId === id);

      const body = document.getElementById('assessment-preview-body');
      body.innerHTML = `
        <div class="space-y-4">
          <div class="p-4 rounded-xl bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30">
            <div class="text-xs font-semibold text-indigo-600 dark:text-indigo-300">${escapeHtml(a.subject)} • ${escapeHtml(a.status)}</div>
            <h4 class="font-display font-bold text-lg text-slate-900 dark:text-white mt-0.5">${escapeHtml(a.title)}</h4>
            <p class="text-xs text-slate-600 dark:text-slate-300 mt-1">${escapeHtml(a.description)}</p>
          </div>
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800"><strong>Duration:</strong> ${a.duration} mins</div>
            <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800"><strong>Passing:</strong> ${a.passingPercentage}%</div>
            <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800"><strong>Marks/Q:</strong> ${a.marksPerQuestion}</div>
            <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800"><strong>Neg. Marking:</strong> ${a.negativeMarking ? `-${a.negativeMarks}` : 'Off'}</div>
          </div>
          <div class="text-xs text-slate-600 dark:text-slate-300">
            <strong>Instructions:</strong> ${escapeHtml(a.instructions || 'None')}
          </div>
          <div>
            <h5 class="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">Questions Preview (${qs.length})</h5>
            <div class="space-y-2.5 max-h-60 overflow-y-auto pr-1">
              ${
                qs.length
                  ? qs
                      .map(
                        (q, i) => `
                  <div class="p-3 rounded-xl border border-slate-200 dark:border-slate-800 text-xs">
                    <div class="font-semibold text-slate-900 dark:text-white">Q${i + 1}. ${escapeHtml(q.question)} <span class="text-indigo-600 dark:text-indigo-400">(${q.marks || a.marksPerQuestion}m)</span></div>
                    <div class="mt-1.5 grid grid-cols-2 gap-1 text-slate-600 dark:text-slate-400">
                      <div>A) ${escapeHtml(q.optionA)}</div>
                      <div>B) ${escapeHtml(q.optionB)}</div>
                      <div>C) ${escapeHtml(q.optionC)}</div>
                      <div>D) ${escapeHtml(q.optionD)}</div>
                    </div>
                  </div>
                `
                      )
                      .join('')
                  : '<p class="text-xs text-slate-400 italic">No questions added yet.</p>'
              }
            </div>
          </div>
        </div>
      `;
      const modal = document.getElementById('assessment-preview-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }

    function openEnrolledModal(id) {
      const a = getData(KEYS.ASSESSMENTS, []).find((item) => item.id === id);
      if (!a) return;
      const enrollments = getData(KEYS.ENROLLMENTS, []).filter((e) => e.assessmentId === id);
      const users = getData(KEYS.USERS, []);
      const results = getData(KEYS.RESULTS, []);

      const body = document.getElementById('enrolled-participants-body');
      if (enrollments.length === 0) {
        body.innerHTML = `<p class="text-sm text-slate-500 py-6 text-center">No participants enrolled in ${escapeHtml(a.title)} yet.</p>`;
      } else {
        body.innerHTML = `
          <div class="text-xs text-slate-500 mb-3">${escapeHtml(a.title)} • Code: <code class="font-mono font-bold text-indigo-600">${escapeHtml(a.enrollmentCode || 'N/A')}</code></div>
          <div class="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto">
            ${enrollments
              .map((enr) => {
                const u = users.find((usr) => usr.id === enr.userId);
                const attempt = results.find((r) => r.userId === enr.userId && r.assessmentId === id);
                return `
                  <div class="py-2.5 flex items-center justify-between text-xs">
                    <div>
                      <div class="font-semibold text-slate-900 dark:text-white">${escapeHtml(u ? u.fullName : enr.userId)}</div>
                      <div class="text-slate-400">${escapeHtml(u ? u.email : '')} • Enrolled ${formatDate(enr.enrolledAt)}</div>
                    </div>
                    <span class="px-2 py-0.5 rounded-full font-semibold ${attempt ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}">
                      ${attempt ? `Attempted (${attempt.percentage}%)` : 'Enrolled'}
                    </span>
                  </div>
                `;
              })
              .join('')}
          </div>
        `;
      }
      const modal = document.getElementById('enrolled-participants-modal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }

    grid.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-action');
      const id = btn.getAttribute('data-id');

      if (action === 'copy-code') {
        const code = btn.getAttribute('data-code');
        navigator.clipboard?.writeText(code);
        showToast(`Copied code: ${code}`, 'success');
        return;
      }

      const assessments = getData(KEYS.ASSESSMENTS, []);
      const idx = assessments.findIndex((a) => a.id === id);
      if (idx === -1) return;

      if (action === 'publish') {
        const qCount = getData(KEYS.QUESTIONS, []).filter((q) => q.assessmentId === id).length;
        if (qCount === 0) {
          showToast('Add at least 1 question before publishing this assessment.', 'warning');
          return;
        }
        if (!assessments[idx].enrollmentCode) {
          assessments[idx].enrollmentCode = generateUniqueEnrollmentCode(assessments[idx].subject || assessments[idx].title);
        }
        assessments[idx].status = 'Published';
        assessments[idx].enrollmentEnabled = true;
        saveData(KEYS.ASSESSMENTS, assessments);
        logActivity('assessment', `Published "${assessments[idx].title}" (Code: ${assessments[idx].enrollmentCode})`, 'Admin');
        showToast(`Published! Enrollment code: ${assessments[idx].enrollmentCode}`, 'success');
        render();
      } else if (action === 'close') {
        assessments[idx].status = 'Closed';
        assessments[idx].enrollmentEnabled = false;
        saveData(KEYS.ASSESSMENTS, assessments);
        logActivity('assessment', `Closed assessment "${assessments[idx].title}"`, 'Admin');
        showToast('Assessment closed.', 'info');
        render();
      } else if (action === 'duplicate') {
        const orig = assessments[idx];
        const newId = generateId('ASM');
        const copy = {
          ...orig,
          id: newId,
          title: `${orig.title} (Copy)`,
          status: 'Draft',
          enrollmentCode: '',
          enrollmentEnabled: false,
          createdAt: new Date().toISOString()
        };
        saveData(KEYS.ASSESSMENTS, [copy, ...assessments]);
        // Clone questions too
        const allQs = getData(KEYS.QUESTIONS, []);
        const origQs = allQs.filter((q) => q.assessmentId === orig.id);
        const clonedQs = origQs.map((q) => ({ ...q, id: generateId('Q'), assessmentId: newId }));
        saveData(KEYS.QUESTIONS, [...allQs, ...clonedQs]);
        logActivity('assessment', `Duplicated "${orig.title}" as draft`, 'Admin');
        showToast('Assessment and its questions duplicated as Draft.', 'success');
        render();
      } else if (action === 'toggle-retakes') {
        const nextVal = assessments[idx].allowRetakes === false;
        assessments[idx].allowRetakes = nextVal;
        saveData(KEYS.ASSESSMENTS, assessments);
        logActivity('assessment', `${nextVal ? 'Enabled' : 'Disabled'} retake requests for "${assessments[idx].title}"`, 'Admin');
        showToast(nextVal ? 'Retake requests enabled (admin approval required).' : 'Retakes disabled for this assessment.', 'info');
        render();
      } else if (action === 'code-modal') {
        openEnrollmentCodeModal(id);
      } else if (action === 'preview') {
        openPreviewModal(id);
      } else if (action === 'enrolled') {
        openEnrolledModal(id);
      } else if (action === 'delete') {
        const ok = await showConfirm({
          title: `Delete "${assessments[idx].title}"?`,
          message: 'This deletes the assessment and all of its questions and enrollments.',
          confirmText: 'Delete Assessment',
          variant: 'danger'
        });
        if (!ok) return;
        saveData(KEYS.ASSESSMENTS, assessments.filter((a) => a.id !== id));
        saveData(KEYS.QUESTIONS, getData(KEYS.QUESTIONS, []).filter((q) => q.assessmentId !== id));
        saveData(KEYS.ENROLLMENTS, getData(KEYS.ENROLLMENTS, []).filter((enr) => enr.assessmentId !== id));
        logActivity('assessment', `Deleted assessment "${assessments[idx].title}"`, 'Admin');
        showToast('Assessment deleted.', 'success');
        render();
      }
    });

    // Enrollment Code Modal actions
    document.getElementById('btn-regenerate-code')?.addEventListener('click', () => {
      const id = document.getElementById('code-modal-assessment-id').value;
      const a = getData(KEYS.ASSESSMENTS, []).find((item) => item.id === id);
      document.getElementById('code-modal-value').value = generateUniqueEnrollmentCode(a?.subject || a?.title);
    });

    document.getElementById('btn-copy-modal-code')?.addEventListener('click', () => {
      const val = document.getElementById('code-modal-value').value;
      navigator.clipboard?.writeText(val);
      showToast(`Copied code: ${val}`, 'success');
    });

    document.getElementById('enrollment-code-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const id = document.getElementById('code-modal-assessment-id').value;
      const code = document.getElementById('code-modal-value').value.trim().toUpperCase();
      const enabled = document.getElementById('code-modal-enabled').checked;
      const expiry = document.getElementById('code-modal-expiry').value;
      const limit = Math.max(1, Number(document.getElementById('code-modal-limit').value) || 100);

      if (!code || code.length < 4) {
        showToast('Enrollment code must be at least 4 characters.', 'error');
        return;
      }

      const assessments = getData(KEYS.ASSESSMENTS, []);
      if (assessments.some((a) => a.id !== id && (a.enrollmentCode || '').toUpperCase() === code)) {
        showToast('Another assessment already uses this enrollment code.', 'error');
        return;
      }

      const idx = assessments.findIndex((a) => a.id === id);
      if (idx === -1) return;

      assessments[idx] = {
        ...assessments[idx],
        enrollmentCode: code,
        enrollmentEnabled: enabled,
        enrollmentExpiry: expiry,
        enrollmentLimit: limit
      };
      saveData(KEYS.ASSESSMENTS, assessments);
      logActivity('assessment', `Updated enrollment code settings for "${assessments[idx].title}"`, 'Admin');
      showToast('Enrollment code settings saved.', 'success');
      document.getElementById('enrollment-code-modal').classList.add('hidden');
      document.getElementById('enrollment-code-modal').classList.remove('flex');
      render();
    });

    searchInput?.addEventListener('input', render);
    statusSelect?.addEventListener('change', render);

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const m = document.getElementById(btn.getAttribute('data-close-modal'));
        if (m) {
          m.classList.add('hidden');
          m.classList.remove('flex');
        }
      });
    });

    render();
  }

  /* ==========================================================
   * PAGE 2: admin/create-assessment.html
   * ========================================================== */
  function initCreateEditAssessment() {
    const form = document.getElementById('assessment-form');
    if (!form) return;

    const params = new URLSearchParams(window.location.search);
    const editId = params.get('id');
    const assessments = getData(KEYS.ASSESSMENTS, []);
    const existing = editId ? assessments.find((a) => a.id === editId) : null;

    const negToggle = document.getElementById('asm-neg-marking');
    const negWrap = document.getElementById('asm-neg-marks-wrap');
    const syncNegToggle = () => {
      if (negWrap) negWrap.classList.toggle('hidden', !negToggle.checked);
    };
    negToggle?.addEventListener('change', syncNegToggle);

    const today = new Date().toISOString().split('T')[0];
    const nextMonth = new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0];

    if (existing) {
      document.getElementById('form-heading').textContent = 'Edit Assessment';
      document.getElementById('asm-title').value = existing.title || '';
      document.getElementById('asm-subject').value = existing.subject || '';
      document.getElementById('asm-description').value = existing.description || '';
      document.getElementById('asm-duration').value = existing.duration || 20;
      document.getElementById('asm-total-questions').value = existing.totalQuestions || 10;
      document.getElementById('asm-passing').value = existing.passingPercentage || 60;
      document.getElementById('asm-marks-per-q').value = existing.marksPerQuestion || 2;
      document.getElementById('asm-neg-marking').checked = Boolean(existing.negativeMarking);
      document.getElementById('asm-neg-marks').value = existing.negativeMarks || 0.5;
      document.getElementById('asm-instructions').value = existing.instructions || '';
      document.getElementById('asm-start-date').value = existing.startDate || today;
      document.getElementById('asm-end-date').value = existing.endDate || nextMonth;
      document.getElementById('asm-shuffle-q').checked = Boolean(existing.shuffleQuestions);
      document.getElementById('asm-shuffle-opt').checked = Boolean(existing.shuffleOptions);
      document.getElementById('asm-allow-retakes').checked = existing.allowRetakes !== false;
      document.getElementById('asm-show-results').checked = existing.showResultsImmediately !== false;
    } else {
      document.getElementById('asm-start-date').value = today;
      document.getElementById('asm-end-date').value = nextMonth;
    }
    syncNegToggle();

    function saveAssessment(publishNow) {
      const title = document.getElementById('asm-title').value.trim();
      const subject = document.getElementById('asm-subject').value.trim();
      if (!title || !subject) {
        showToast('Assessment Title and Subject are required.', 'error');
        return;
      }

      const startDate = document.getElementById('asm-start-date').value;
      const endDate = document.getElementById('asm-end-date').value;
      if (startDate && endDate && startDate > endDate) {
        showToast('End Date cannot be earlier than Start Date.', 'error');
        return;
      }

      const negEnabled = document.getElementById('asm-neg-marking').checked;
      const negMarks = negEnabled ? Math.max(0, Number(document.getElementById('asm-neg-marks').value) || 0) : 0;

      const payload = {
        id: existing ? existing.id : generateId('ASM'),
        title,
        subject,
        description: document.getElementById('asm-description').value.trim(),
        duration: Math.max(1, Number(document.getElementById('asm-duration').value) || 15),
        totalQuestions: Math.max(1, Number(document.getElementById('asm-total-questions').value) || 5),
        passingPercentage: Math.min(100, Math.max(0, Number(document.getElementById('asm-passing').value) || 60)),
        marksPerQuestion: Math.max(0.5, Number(document.getElementById('asm-marks-per-q').value) || 1),
        negativeMarking: negEnabled,
        negativeMarks: negMarks,
        instructions: document.getElementById('asm-instructions').value.trim(),
        startDate,
        endDate,
        shuffleQuestions: document.getElementById('asm-shuffle-q').checked,
        shuffleOptions: document.getElementById('asm-shuffle-opt').checked,
        allowRetakes: document.getElementById('asm-allow-retakes').checked,
        showResultsImmediately: document.getElementById('asm-show-results').checked,
        status: publishNow ? 'Published' : existing ? existing.status : 'Draft',
        enrollmentCode: existing ? existing.enrollmentCode : '',
        enrollmentEnabled: publishNow ? true : existing ? existing.enrollmentEnabled : false,
        enrollmentExpiry: existing?.enrollmentExpiry || endDate,
        enrollmentLimit: existing?.enrollmentLimit || 100,
        createdAt: existing ? existing.createdAt : new Date().toISOString()
      };

      if (publishNow && !payload.enrollmentCode) {
        payload.enrollmentCode = generateUniqueEnrollmentCode(subject || title);
      }

      const list = getData(KEYS.ASSESSMENTS, []);
      if (existing) {
        saveData(
          KEYS.ASSESSMENTS,
          list.map((a) => (a.id === existing.id ? payload : a))
        );
        logActivity('assessment', `Updated assessment "${payload.title}"`, 'Admin');
        showToast('Assessment updated!', 'success');
      } else {
        saveData(KEYS.ASSESSMENTS, [payload, ...list]);
        logActivity('assessment', `Created assessment "${payload.title}"`, 'Admin');
        showToast(
          publishNow
            ? `Assessment published! Enrollment Code: ${payload.enrollmentCode}`
            : 'Assessment saved as draft. Add questions next!',
          'success'
        );
      }

      const flush = global.StorageManager.flushCloudWrites ? global.StorageManager.flushCloudWrites() : Promise.resolve();
      flush.finally(() => {
        if (!existing) {
          window.location.href = `questions.html?assessmentId=${encodeURIComponent(payload.id)}`;
        } else {
          window.location.href = 'assessments.html';
        }
      });
    }

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      saveAssessment(false);
    });

    document.getElementById('btn-save-and-publish')?.addEventListener('click', () => {
      if (!form.reportValidity()) return;
      saveAssessment(true);
    });
  }

  function init() {
    if (!requireAdminAuth('login.html')) return;

    const isCreatePage = Boolean(document.getElementById('assessment-form'));
    renderPortalShell({
      role: 'admin',
      activePage: isCreatePage ? 'create-assessment' : 'assessments',
      pageTitle: isCreatePage ? 'Assessment Builder' : 'Assessment Management',
      pageSubtitle: isCreatePage
        ? 'Configure assessment settings, timing, scoring, and delivery rules'
        : 'Create, publish, duplicate, preview, and manage enrollment codes',
      basePrefix: '../'
    });

    initAssessmentsList();
    initCreateEditAssessment();
  }

  global.StorageManager.onReady(init);
})(window);
