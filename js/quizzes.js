(function (global) {
  'use strict';

  const { KEYS, getData, saveData, generateId, logActivity } = global.StorageManager;
  const { requireAdminAuth, renderPortalShell, escapeHtml, formatDate, showToast, showConfirm } = global.AuthUI;

  function generateQuizCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let token = '';
    for (let i = 0; i < 6; i++) {
      token += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return `QZ-${token}`;
  }

  function ensureQuizCodeUnique(candidate, excludeId) {
    const existing = getData(KEYS.QUIZZES, []);
    let code = candidate || generateQuizCode();
    while (existing.some((q) => q.id !== excludeId && (q.enrollmentCode || '').toUpperCase() === code.toUpperCase())) {
      code = generateQuizCode();
    }
    return code;
  }

  function renderQuizzes() {
    const grid = document.getElementById('quizzes-grid');
    if (!grid) return;

    const search = (document.getElementById('quiz-search')?.value || '').trim().toLowerCase();
    const statusFilter = document.getElementById('quiz-status-filter')?.value || 'ALL';

    const quizzes = getData(KEYS.QUIZZES, []);
    const allQuestions = getData(KEYS.QUIZ_QUESTIONS, []);
    const allEnrollments = getData(KEYS.QUIZ_ENROLLMENTS, []);

    const filtered = quizzes.filter((q) => {
      const matchSearch =
        !search ||
        (q.title || '').toLowerCase().includes(search) ||
        (q.subject || '').toLowerCase().includes(search) ||
        (q.enrollmentCode || '').toLowerCase().includes(search);
      const matchStatus = statusFilter === 'ALL' || q.status === statusFilter;
      return matchSearch && matchStatus;
    });

    if (filtered.length === 0) {
      grid.innerHTML = `
        <div class="col-span-full p-12 rounded-2xl bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-3">
          <div class="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto">
            <i data-lucide="zap" class="w-6 h-6"></i>
          </div>
          <h3 class="font-display font-bold text-base text-slate-900 dark:text-white">No Live Quizzes Found</h3>
          <p class="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">Create a Live Quiz, add questions using the same builder as Assessments, share the enrollment code, and launch a synchronized countdown.</p>
        </div>
      `;
      if (global.lucide) global.lucide.createIcons({ nodes: [grid] });
      return;
    }

    grid.innerHTML = filtered
      .map((q) => {
        const qCount = allQuestions.filter((item) => item.quizId === q.id).length;
        const enrolledCount = allEnrollments.filter((e) => e.quizId === q.id).length;
        const isPublished = q.status === 'Published';
        const codeEnabled = q.enrollmentEnabled !== false;
        const rules = q.scoringRules || {
          firstPlacePoints: 1000,
          secondPlacePoints: 800,
          thirdPlacePoints: 600,
          otherCorrectPoints: 400,
          incorrectPoints: 0
        };
        const liveState = q.liveState || 'lobby';
        const liveBadge =
          liveState === 'question' || liveState === 'countdown' || liveState === 'reveal'
            ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300 animate-pulse">LIVE NOW</span>'
            : liveState === 'finished'
              ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200">Completed</span>'
              : '';

        return `
          <article class="saas-card p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4">
            <div class="space-y-3">
              <div class="flex items-start justify-between gap-2">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">${escapeHtml(q.subject || 'General')}</span>
                  ${liveBadge}
                </div>
                <span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                  isPublished
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                    : 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                }">${escapeHtml(q.status || 'Draft')}</span>
              </div>

              <div>
                <h3 class="font-display font-bold text-base text-slate-900 dark:text-white leading-snug">${escapeHtml(q.title)}</h3>
                <p class="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">${escapeHtml(q.description || 'Synchronized live MCQ quiz.')}</p>
              </div>

              <!-- Key Metrics -->
              <div class="grid grid-cols-3 gap-2 pt-1 text-center">
                <div class="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                  <div class="font-display font-bold text-sm text-slate-900 dark:text-white">${qCount}</div>
                  <div class="text-[11px] text-slate-500">Questions</div>
                </div>
                <div class="p-2 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                  <div class="font-display font-bold text-sm text-slate-900 dark:text-white">${Number(q.secondsPerQuestion) || 10}s</div>
                  <div class="text-[11px] text-slate-500">Per Question</div>
                </div>
                <button type="button" data-action="view-enrolled" data-id="${escapeHtml(q.id)}" class="p-2 rounded-xl bg-indigo-50/70 dark:bg-indigo-500/10 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 transition text-center">
                  <div class="font-display font-bold text-sm text-indigo-700 dark:text-indigo-300">${enrolledCount}</div>
                  <div class="text-[11px] text-indigo-600 dark:text-indigo-400 underline">Enrolled</div>
                </button>
              </div>

              <!-- Scoring Rules Summary -->
              <div class="px-3 py-2 rounded-xl bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200/70 dark:border-amber-500/20 text-[11px] text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-1">
                <span><strong>1st:</strong> ${rules.firstPlacePoints}</span>
                <span><strong>2nd:</strong> ${rules.secondPlacePoints}</span>
                <span><strong>3rd:</strong> ${rules.thirdPlacePoints}</span>
                <span><strong>Other:</strong> ${rules.otherCorrectPoints}</span>
                <span><strong>Wrong:</strong> ${rules.incorrectPoints}</span>
              </div>

              <!-- Enrollment Code Box -->
              <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
                <div>
                  <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Enrollment Code</div>
                  <div class="font-mono font-bold text-sm text-slate-900 dark:text-white tracking-wider">${escapeHtml(q.enrollmentCode || '—')}</div>
                </div>
                <div class="flex items-center gap-1">
                  <button type="button" data-action="copy-code" data-code="${escapeHtml(q.enrollmentCode || '')}" title="Copy Code" class="p-1.5 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-white dark:hover:bg-slate-700 transition">
                    <i data-lucide="copy" class="w-4 h-4"></i>
                  </button>
                  <button type="button" data-action="regen-code" data-id="${escapeHtml(q.id)}" title="Regenerate Code" class="p-1.5 rounded-lg text-slate-500 hover:text-amber-600 hover:bg-white dark:hover:bg-slate-700 transition">
                    <i data-lucide="refresh-cw" class="w-4 h-4"></i>
                  </button>
                  <button type="button" data-action="toggle-code" data-id="${escapeHtml(q.id)}" title="${codeEnabled ? 'Disable Code' : 'Enable Code'}" class="p-1.5 rounded-lg ${codeEnabled ? 'text-emerald-600' : 'text-rose-500'} hover:bg-white dark:hover:bg-slate-700 transition">
                    <i data-lucide="${codeEnabled ? 'lock-open' : 'lock'}" class="w-4 h-4"></i>
                  </button>
                </div>
              </div>
            </div>

            <!-- Actions -->
            <div class="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div class="flex items-center gap-1.5">
                <a href="questions.html?mode=quiz&quizId=${encodeURIComponent(q.id)}" class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 transition">
                  <i data-lucide="list-checks" class="w-3.5 h-3.5"></i> Questions
                </a>
                <button type="button" data-action="edit" data-id="${escapeHtml(q.id)}" class="p-1.5 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-slate-100 dark:hover:bg-slate-800" title="Edit Quiz">
                  <i data-lucide="pencil" class="w-4 h-4"></i>
                </button>
                <button type="button" data-action="toggle-publish" data-id="${escapeHtml(q.id)}" class="p-1.5 rounded-lg text-slate-500 hover:text-emerald-600 hover:bg-slate-100 dark:hover:bg-slate-800" title="${isPublished ? 'Unpublish' : 'Publish'}">
                  <i data-lucide="${isPublished ? 'eye-off' : 'send'}" class="w-4 h-4"></i>
                </button>
                <button type="button" data-action="delete" data-id="${escapeHtml(q.id)}" class="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/15" title="Delete Quiz">
                  <i data-lucide="trash-2" class="w-4 h-4"></i>
                </button>
              </div>

              <a href="live-quiz.html?quizId=${encodeURIComponent(q.id)}" class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm transition">
                <i data-lucide="play" class="w-3.5 h-3.5"></i> Start Exam
              </a>
            </div>
          </article>
        `;
      })
      .join('');

    if (global.lucide) global.lucide.createIcons({ nodes: [grid] });
  }

  function openQuizModal(quiz) {
    const modal = document.getElementById('quiz-modal');
    const titleEl = document.getElementById('quiz-modal-title');
    const form = document.getElementById('quiz-form');
    if (!modal || !form) return;

    form.reset();
    if (quiz) {
      titleEl.textContent = 'Edit Live Quiz';
      document.getElementById('quiz-id').value = quiz.id;
      document.getElementById('quiz-title').value = quiz.title || '';
      document.getElementById('quiz-subject').value = quiz.subject || '';
      document.getElementById('quiz-seconds').value = Number(quiz.secondsPerQuestion) || 10;
      document.getElementById('quiz-desc').value = quiz.description || '';
      const r = quiz.scoringRules || {};
      document.getElementById('quiz-pts-1').value = r.firstPlacePoints ?? 1000;
      document.getElementById('quiz-pts-2').value = r.secondPlacePoints ?? 800;
      document.getElementById('quiz-pts-3').value = r.thirdPlacePoints ?? 600;
      document.getElementById('quiz-pts-other').value = r.otherCorrectPoints ?? 400;
      document.getElementById('quiz-pts-wrong').value = r.incorrectPoints ?? 0;
      document.getElementById('quiz-status').value = quiz.status || 'Published';
      document.getElementById('quiz-max-enrollments').value = quiz.maxEnrollments || '';
      document.getElementById('quiz-expiry').value = quiz.expiresAt ? String(quiz.expiresAt).slice(0, 10) : '';
    } else {
      titleEl.textContent = 'Create Live Quiz';
      document.getElementById('quiz-id').value = '';
      document.getElementById('quiz-seconds').value = 10;
      document.getElementById('quiz-pts-1').value = 1000;
      document.getElementById('quiz-pts-2').value = 800;
      document.getElementById('quiz-pts-3').value = 600;
      document.getElementById('quiz-pts-other').value = 400;
      document.getElementById('quiz-pts-wrong').value = 0;
      document.getElementById('quiz-status').value = 'Published';
    }

    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  function closeModal(id) {
    const m = document.getElementById(id);
    if (m) {
      m.classList.add('hidden');
      m.classList.remove('flex');
    }
  }

  function handleSaveQuiz(e) {
    e.preventDefault();
    const id = document.getElementById('quiz-id').value;
    const title = document.getElementById('quiz-title').value.trim();
    const subject = document.getElementById('quiz-subject').value.trim();
    const secondsPerQuestion = Math.max(5, Math.min(120, Number(document.getElementById('quiz-seconds').value) || 10));
    const description = document.getElementById('quiz-desc').value.trim();
    const status = document.getElementById('quiz-status').value;
    const maxRaw = document.getElementById('quiz-max-enrollments').value.trim();
    const maxEnrollments = maxRaw ? Math.max(1, Number(maxRaw)) : null;
    const expiryRaw = document.getElementById('quiz-expiry').value;
    const expiresAt = expiryRaw ? new Date(`${expiryRaw}T23:59:59`).toISOString() : null;

    const scoringRules = {
      firstPlacePoints: Math.max(0, Number(document.getElementById('quiz-pts-1').value) || 0),
      secondPlacePoints: Math.max(0, Number(document.getElementById('quiz-pts-2').value) || 0),
      thirdPlacePoints: Math.max(0, Number(document.getElementById('quiz-pts-3').value) || 0),
      otherCorrectPoints: Math.max(0, Number(document.getElementById('quiz-pts-other').value) || 0),
      incorrectPoints: Math.max(0, Number(document.getElementById('quiz-pts-wrong').value) || 0)
    };

    if (!title || !subject) {
      showToast('Quiz title and subject are required.', 'error');
      return;
    }

    const quizzes = getData(KEYS.QUIZZES, []);
    const now = new Date().toISOString();

    if (id) {
      const updated = quizzes.map((q) =>
        q.id === id
          ? {
              ...q,
              title,
              subject,
              secondsPerQuestion,
              description,
              scoringRules,
              status,
              maxEnrollments,
              expiresAt,
              updatedAt: now
            }
          : q
      );
      saveData(KEYS.QUIZZES, updated);
      logActivity('quiz', `Updated live quiz "${title}"`, 'Admin');
      showToast('Live quiz updated.', 'success');
    } else {
      const newId = generateId('QZ');
      const newQuiz = {
        id: newId,
        title,
        subject,
        secondsPerQuestion,
        description,
        scoringRules,
        status,
        maxEnrollments,
        expiresAt,
        enrollmentCode: ensureQuizCodeUnique('', newId),
        enrollmentEnabled: true,
        liveState: 'lobby',
        currentQuestionIndex: 0,
        createdAt: now,
        updatedAt: now
      };
      saveData(KEYS.QUIZZES, [newQuiz, ...quizzes]);
      logActivity('quiz', `Created live quiz "${title}"`, 'Admin');
      showToast('Live quiz created! Now add questions.', 'success');
    }

    closeModal('quiz-modal');
    renderQuizzes();
  }

  function showEnrolledModal(quizId) {
    const body = document.getElementById('quiz-enrolled-body');
    const modal = document.getElementById('quiz-enrolled-modal');
    if (!body || !modal) return;

    const enrollments = getData(KEYS.QUIZ_ENROLLMENTS, []).filter((e) => e.quizId === quizId);
    const users = getData(KEYS.USERS, []);

    if (enrollments.length === 0) {
      body.innerHTML = '<p class="text-sm text-slate-500 text-center py-6">No participants enrolled in this quiz yet.</p>';
    } else {
      body.innerHTML = `
        <div class="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          ${enrollments
            .map((e, idx) => {
              const user = users.find((u) => u.id === e.studentId || u.email === e.studentEmail);
              const name = e.studentName || user?.name || 'Student';
              const email = e.studentEmail || user?.email || '';
              return `
                <div class="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <div class="font-semibold text-slate-900 dark:text-white">${idx + 1}. ${escapeHtml(name)}</div>
                    <div class="text-slate-500">${escapeHtml(email)}</div>
                  </div>
                  <span class="text-slate-400">${formatDate(e.enrolledAt)}</span>
                </div>
              `;
            })
            .join('')}
        </div>
      `;
    }

    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  function init() {
    if (!requireAdminAuth('login.html')) return;

    renderPortalShell({
      role: 'admin',
      activePage: 'quizzes',
      pageTitle: 'Live Quizzes',
      pageSubtitle: 'Create speed-scored quizzes, share enrollment codes, and run synchronized live rounds',
      basePrefix: '../'
    });

    renderQuizzes();

    document.getElementById('quiz-search')?.addEventListener('input', renderQuizzes);
    document.getElementById('quiz-status-filter')?.addEventListener('change', renderQuizzes);
    document.getElementById('btn-new-quiz')?.addEventListener('click', () => openQuizModal(null));
    document.getElementById('quiz-form')?.addEventListener('submit', handleSaveQuiz);

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
    });

    document.getElementById('quizzes-grid')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-action');
      const id = btn.getAttribute('data-id');
      const quizzes = getData(KEYS.QUIZZES, []);
      const quiz = quizzes.find((q) => q.id === id);

      if (action === 'copy-code') {
        const code = btn.getAttribute('data-code');
        if (code && navigator.clipboard) {
          await navigator.clipboard.writeText(code);
          showToast(`Copied quiz code: ${code}`, 'success');
        }
        return;
      }

      if (!quiz) return;

      if (action === 'edit') {
        openQuizModal(quiz);
      } else if (action === 'view-enrolled') {
        showEnrolledModal(id);
      } else if (action === 'regen-code') {
        const newCode = ensureQuizCodeUnique('', id);
        saveData(KEYS.QUIZZES, quizzes.map((q) => (q.id === id ? { ...q, enrollmentCode: newCode } : q)));
        showToast(`New enrollment code: ${newCode}`, 'success');
        renderQuizzes();
      } else if (action === 'toggle-code') {
        const nextEnabled = quiz.enrollmentEnabled === false;
        saveData(KEYS.QUIZZES, quizzes.map((q) => (q.id === id ? { ...q, enrollmentEnabled: nextEnabled } : q)));
        showToast(nextEnabled ? 'Enrollment code enabled.' : 'Enrollment code disabled.', 'info');
        renderQuizzes();
      } else if (action === 'toggle-publish') {
        const nextStatus = quiz.status === 'Published' ? 'Draft' : 'Published';
        saveData(KEYS.QUIZZES, quizzes.map((q) => (q.id === id ? { ...q, status: nextStatus } : q)));
        showToast(`Quiz marked as ${nextStatus}.`, 'success');
        renderQuizzes();
      } else if (action === 'delete') {
        const ok = await showConfirm({
          title: 'Delete Live Quiz?',
          message: `Delete "${quiz.title}" and all its quiz questions?`,
          confirmText: 'Delete',
          variant: 'danger'
        });
        if (!ok) return;
        saveData(KEYS.QUIZZES, quizzes.filter((q) => q.id !== id));
        saveData(KEYS.QUIZ_QUESTIONS, getData(KEYS.QUIZ_QUESTIONS, []).filter((qq) => qq.quizId !== id));
        saveData(KEYS.QUIZ_ENROLLMENTS, getData(KEYS.QUIZ_ENROLLMENTS, []).filter((en) => en.quizId !== id));
        showToast('Live quiz deleted.', 'success');
        renderQuizzes();
      }
    });

    window.addEventListener('cloudsync', renderQuizzes);
  }

  global.StorageManager.onReady(init);
})(window);
