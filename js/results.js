/**
 * Results Controller (Admin Results Management & Student Result Page)
 * ------------------------------------------------------------
 * - On admin/results.html:
 *   Displays all exam results, filters by assessment/participant/status,
 *   5-format exports (Excel, CSV, JSON, Word, PDF), and answer breakdown modal.
 * - On student/result.html:
 *   Displays score summary, animated circular progress ring,
 *   motivational quote by percentage tier, Retake / Review Answers / Dashboard.
 */
(function (global) {
  'use strict';

  const { KEYS, getData, saveData, callRpc } = global.StorageManager;
  const {
    requireAdminAuth,
    requireStudentAuth,
    renderPortalShell,
    matchesStudentId,
    escapeHtml,
    formatDateTime,
    formatDuration,
    showToast,
    showConfirm
  } = global.AuthUI;

  function getMotivationalQuote(percentage) {
    const pct = Math.max(0, Math.min(100, Number(percentage) || 0));
    const list = global.APP_CONFIG.MOTIVATIONAL_QUOTES;
    for (const item of list) {
      if (pct >= item.min && pct <= item.max) return item;
    }
    return list[list.length - 1];
  }

  /* ==========================================================
   * ADMIN RESULTS MANAGEMENT (admin/results.html)
   * ========================================================== */
  function initAdminResults() {
    const tbody = document.getElementById('results-tbody');
    if (!tbody) return;
    if (!requireAdminAuth('login.html')) return;

    renderPortalShell({
      role: 'admin',
      activePage: 'results',
      pageTitle: 'Results & Performance Reports',
      pageSubtitle: 'Filter candidate attempts and export reports in 5 formats',
      basePrefix: '../'
    });

    const asmFilter = document.getElementById('filter-result-assessment');
    const participantInput = document.getElementById('filter-result-participant');
    const statusFilter = document.getElementById('filter-result-status');
    const exportScope = document.getElementById('result-export-scope');

    // Populate assessment dropdown
    const assessments = getData(KEYS.ASSESSMENTS, []);
    const params = new URLSearchParams(window.location.search);
    const paramAsm = params.get('assessmentId') || 'All';

    asmFilter.innerHTML =
      '<option value="All">All Assessments</option>' +
      assessments
        .map(
          (a) =>
            `<option value="${escapeHtml(a.id)}" ${a.id === paramAsm ? 'selected' : ''}>${escapeHtml(a.title)}</option>`
        )
        .join('');

    function getFilteredResults() {
      const results = getData(KEYS.RESULTS, []).slice().sort((a, b) => new Date(b.submittedAt) - new Date(a.submittedAt));
      const asmId = asmFilter.value;
      const q = (participantInput.value || '').trim().toLowerCase();
      const status = statusFilter.value;

      return results.filter((r) => {
        if (asmId !== 'All' && r.assessmentId !== asmId) return false;
        if (
          q &&
          !(r.userName || '').toLowerCase().includes(q) &&
          !(r.userEmail || '').toLowerCase().includes(q)
        ) {
          return false;
        }
        if (status === 'Pass' && !r.passed) return false;
        if (status === 'Fail' && r.passed) return false;
        return true;
      });
    }

    function render() {
      const rows = getFilteredResults();
      const summary = document.getElementById('results-count-summary');
      if (summary) summary.textContent = `Showing ${rows.length} result record(s)`;

      if (rows.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="12" class="px-4 py-12 text-center text-sm text-slate-500 dark:text-slate-400">
              No exam results match your filter criteria.
            </td>
          </tr>
        `;
        return;
      }

      tbody.innerHTML = rows
        .map((r) => {
          const badge = r.passed
            ? '<span class="px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">Pass</span>'
            : '<span class="px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">Fail</span>';

          return `
            <tr class="hover:bg-slate-50/90 dark:hover:bg-slate-800/50 border-b border-slate-100 dark:border-slate-800/80 text-xs">
              <td class="px-3.5 py-3 font-semibold text-slate-900 dark:text-white whitespace-nowrap">${escapeHtml(r.userName)}</td>
              <td class="px-3.5 py-3 text-slate-500 dark:text-slate-400">${escapeHtml(r.userEmail)}</td>
              <td class="px-3.5 py-3 font-medium text-slate-800 dark:text-slate-200 max-w-[180px] truncate" title="${escapeHtml(r.assessmentTitle)}">${escapeHtml(r.assessmentTitle)}</td>
              <td class="px-3 py-3 text-center font-semibold text-emerald-600 dark:text-emerald-400">${r.correctAnswers}</td>
              <td class="px-3 py-3 text-center font-semibold text-rose-600 dark:text-rose-400">${r.incorrectAnswers}</td>
              <td class="px-3 py-3 text-center text-slate-500">${r.unansweredQuestions}</td>
              <td class="px-3 py-3 text-center font-semibold">${r.obtainedMarks} / ${r.totalMarks}</td>
              <td class="px-3 py-3 text-center font-bold text-indigo-600 dark:text-indigo-400">${r.percentage}%</td>
              <td class="px-3 py-3 text-center">${badge}</td>
              <td class="px-3 py-3 whitespace-nowrap text-slate-500">${formatDuration(r.timeTakenSeconds)}</td>
              <td class="px-3 py-3 whitespace-nowrap text-slate-500">${formatDateTime(r.submittedAt)}</td>
              <td class="px-3 py-3 whitespace-nowrap">
                <button type="button" data-action="delete" data-id="${escapeHtml(r.id)}" title="Delete Result" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/15">
                  <i data-lucide="trash-2" class="w-4 h-4"></i>
                </button>
              </td>
            </tr>
          `;
        })
        .join('');

      if (global.lucide) global.lucide.createIcons({ nodes: [tbody] });
    }

    tbody.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-action="delete"]');
      if (!btn) return;
      const id = btn.getAttribute('data-id');
      const ok = await showConfirm({
        title: 'Delete Result Record?',
        message: 'Remove this exam attempt from LocalStorage?',
        confirmText: 'Delete',
        variant: 'danger'
      });
      if (!ok) return;
      saveData(KEYS.RESULTS, getData(KEYS.RESULTS, []).filter((r) => r.id !== id));
      showToast('Result deleted.', 'success');
      render();
    });

    [asmFilter, statusFilter].forEach((el) => el?.addEventListener('change', render));
    participantInput?.addEventListener('input', render);

    // Export dropdown
    const exportBtn = document.getElementById('results-export-btn');
    const exportMenu = document.getElementById('results-export-menu');
    exportBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      exportMenu?.classList.toggle('hidden');
    });
    document.addEventListener('click', () => exportMenu?.classList.add('hidden'));

    exportMenu?.querySelectorAll('button[data-format]').forEach((btn) => {
      btn.addEventListener('click', () => {
        exportMenu.classList.add('hidden');
        const format = btn.getAttribute('data-format');
        const dataset =
          exportScope?.value === 'all'
            ? getData(KEYS.RESULTS, [])
            : getFilteredResults();

        const columns = [
          { key: 'userName', label: 'Participant Name' },
          { key: 'userEmail', label: 'Email' },
          { key: 'assessmentTitle', label: 'Assessment Title' },
          { key: 'correctAnswers', label: 'Correct' },
          { key: 'incorrectAnswers', label: 'Incorrect' },
          { key: 'unansweredQuestions', label: 'Unanswered' },
          { key: 'obtainedMarks', label: 'Obtained Marks' },
          { key: 'totalMarks', label: 'Total Marks' },
          { key: 'percentageStr', label: 'Percentage' },
          { key: 'statusStr', label: 'Pass/Fail' },
          { key: 'timeTakenStr', label: 'Time Taken' },
          { key: 'submittedAtStr', label: 'Submission Date' }
        ];

        const formattedRows = dataset.map((r) => ({
          ...r,
          percentageStr: `${r.percentage}%`,
          statusStr: r.passed ? 'Pass' : 'Fail',
          timeTakenStr: formatDuration(r.timeTakenSeconds),
          submittedAtStr: formatDateTime(r.submittedAt)
        }));

        global.ExportService.exportRecords({
          format,
          filenameBase: 'maashe-evalx-results',
          title: 'MAASHE EvalX — Assessment Results Report',
          subtitle: exportScope?.value === 'all' ? 'All Results' : 'Filtered Results',
          columns,
          rows: formattedRows
        });
      });
    });

    render();
    window.addEventListener('cloudsync', render);
  }

  /* ==========================================================
   * STUDENT RESULT PAGE (student/result.html)
   * ========================================================== */
  async function initStudentResult() {
    const root = document.getElementById('student-result-root');
    if (!root) return;

    const student = requireStudentAuth('login.html');
    if (!student) return;

    renderPortalShell({
      role: 'student',
      activePage: 'dashboard',
      pageTitle: 'Assessment Result',
      pageSubtitle: 'Detailed score report and performance feedback',
      basePrefix: '../'
    });

    const params = new URLSearchParams(window.location.search);
    const resultId = params.get('resultId');
    const results = getData(KEYS.RESULTS, []);
    const result = resultId
      ? results.find((r) => r.id === resultId && matchesStudentId(r.userId, student))
      : results
          .filter((r) => matchesStudentId(r.userId, student))
          .sort((a, b) => new Date(b.submittedAt) - new Date(a.submittedAt))[0];

    if (!result) {
      root.innerHTML = `
        <div class="p-10 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center">
          <h2 class="font-display font-bold text-xl text-slate-900 dark:text-white">Result Not Found</h2>
          <p class="mt-2 text-sm text-slate-500">We could not locate that exam result in your browser storage.</p>
          <a href="dashboard.html" class="mt-5 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold">Back to Dashboard</a>
        </div>
      `;
      return;
    }

    const assessment = getData(KEYS.ASSESSMENTS, []).find((a) => a.id === result.assessmentId);
    let questions = getData(KEYS.QUESTIONS, [])
      .filter((q) => q.assessmentId === result.assessmentId)
      .sort((a, b) => (a.order || 0) - (b.order || 0));

    if (questions.length === 0 && typeof callRpc === 'function') {
      try {
        const reviewQs = await callRpc('get_review_questions_for_result', { p_result_id: result.id });
        if (Array.isArray(reviewQs)) questions = reviewQs;
      } catch {
        // ignore if immediate review disabled or RPC not deployed yet
      }
    }

    const pct = Number(result.percentage || 0);
    const visualPct = Math.max(0, Math.min(100, pct));
    const radius = 64;
    const circumference = 2 * Math.PI * radius;
    const dashOffset = circumference - (visualPct / 100) * circumference;
    const ringColor = result.passed ? '#10b981' : '#f43f5e';
    const quoteInfo = getMotivationalQuote(pct);

    const canRetake = assessment ? assessment.allowRetakes !== false : false;
    const canReview = assessment ? assessment.showResultsImmediately !== false : true;
    const approvedRetake = global.RetakeService ? global.RetakeService.getApprovedRequest(student.id, result.assessmentId) : null;
    const latestRetakeReq = global.RetakeService ? global.RetakeService.getLatestRequestFor(student.id, result.assessmentId) : null;

    let retakeActionHtml = '';
    if (!canRetake) {
      retakeActionHtml = `<span class="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-500">Retakes Disabled by Admin</span>`;
    } else if (approvedRetake) {
      retakeActionHtml = `
        <a href="exam.html?assessmentId=${encodeURIComponent(result.assessmentId)}&retake=1" class="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold shadow-sm transition">
          <i data-lucide="rotate-ccw" class="w-4 h-4"></i> Start Approved Retake
        </a>
      `;
    } else if (latestRetakeReq && latestRetakeReq.status === 'Pending') {
      retakeActionHtml = `
        <span class="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs sm:text-sm font-semibold">
          <i data-lucide="clock" class="w-4 h-4"></i> Retake Pending Admin Approval
        </span>
      `;
    } else {
      retakeActionHtml = `
        <button type="button" id="btn-request-retake" class="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold shadow-sm transition">
          <i data-lucide="rotate-ccw" class="w-4 h-4"></i> Request Retake
        </button>
      `;
    }

    root.innerHTML = `
      <div class="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-lg overflow-hidden animate-fade-up">
        <div class="bg-gradient-to-r from-slate-900 via-indigo-950 to-indigo-900 p-6 sm:p-8 text-white flex flex-col md:flex-row items-center justify-between gap-6">
          <div>
            <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${
              result.passed ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30' : 'bg-rose-500/20 text-rose-300 border border-rose-400/30'
            }">
              <i data-lucide="${result.passed ? 'check-circle-2' : 'x-circle'}" class="w-3.5 h-3.5"></i>
              ${result.passed ? 'PASSED' : 'NEEDS IMPROVEMENT'}
            </span>
            <h2 class="mt-3 font-display text-2xl sm:text-3xl font-extrabold">${escapeHtml(result.assessmentTitle)}</h2>
            <p class="mt-1 text-sm text-indigo-200">Candidate: <strong class="text-white">${escapeHtml(result.userName)}</strong> • Submitted ${formatDateTime(result.submittedAt)}</p>
          </div>

          <!-- Circular Progress Indicator -->
          <div class="relative w-40 h-40 shrink-0 flex items-center justify-center">
            <svg class="w-40 h-40" viewBox="0 0 160 160">
              <circle cx="80" cy="80" r="${radius}" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="12" />
              <circle id="result-progress-circle" class="circular-progress-ring" cx="80" cy="80" r="${radius}" fill="none" stroke="${ringColor}" stroke-width="12" stroke-linecap="round" stroke-dasharray="${circumference}" stroke-dashoffset="${circumference}" />
            </svg>
            <div class="absolute inset-0 flex flex-col items-center justify-center text-center">
              <span class="font-display text-3xl font-extrabold text-white">${pct}%</span>
              <span class="text-[11px] uppercase tracking-wider text-indigo-200">${quoteInfo.tier}</span>
            </div>
          </div>
        </div>

        <div class="p-6 sm:p-8 space-y-6">
          <!-- Motivational Quote Banner -->
          <div class="p-4 sm:p-5 rounded-2xl bg-indigo-50/80 dark:bg-indigo-500/10 border border-indigo-200/80 dark:border-indigo-500/25 flex items-start gap-3.5">
            <div class="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <i data-lucide="sparkles" class="w-5 h-5"></i>
            </div>
            <div>
              <div class="text-xs font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">${escapeHtml(quoteInfo.tier)} Performance Feedback</div>
              <p class="mt-1 text-sm sm:text-base font-medium text-slate-800 dark:text-slate-100 leading-relaxed">"${escapeHtml(quoteInfo.quote)}"</p>
            </div>
          </div>

          <!-- Score Metrics Grid -->
          <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
            <div class="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 text-center">
              <div class="text-xs text-slate-400">Obtained Marks</div>
              <div class="mt-1 font-display text-xl font-bold text-slate-900 dark:text-white">${result.obtainedMarks}</div>
            </div>
            <div class="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 text-center">
              <div class="text-xs text-slate-400">Maximum Marks</div>
              <div class="mt-1 font-display text-xl font-bold text-slate-900 dark:text-white">${result.totalMarks}</div>
            </div>
            <div class="p-4 rounded-2xl bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-center">
              <div class="text-xs text-emerald-600 dark:text-emerald-400">Correct</div>
              <div class="mt-1 font-display text-xl font-bold text-emerald-700 dark:text-emerald-300">${result.correctAnswers}</div>
            </div>
            <div class="p-4 rounded-2xl bg-rose-50/70 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-center">
              <div class="text-xs text-rose-600 dark:text-rose-400">Incorrect</div>
              <div class="mt-1 font-display text-xl font-bold text-rose-700 dark:text-rose-300">${result.incorrectAnswers}</div>
            </div>
            <div class="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 text-center">
              <div class="text-xs text-slate-400">Unanswered</div>
              <div class="mt-1 font-display text-xl font-bold text-slate-700 dark:text-slate-200">${result.unansweredQuestions}</div>
            </div>
            <div class="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 text-center">
              <div class="text-xs text-slate-400">Time Taken</div>
              <div class="mt-1 font-display text-xl font-bold text-indigo-600 dark:text-indigo-400">${formatDuration(result.timeTakenSeconds)}</div>
            </div>
          </div>

          <!-- Action Buttons -->
          <div class="flex flex-wrap items-center justify-between gap-3 pt-2">
            <a href="dashboard.html" class="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition">
              <i data-lucide="arrow-left" class="w-4 h-4"></i> Back to Dashboard
            </a>
            <div class="flex flex-wrap items-center gap-3">
              ${
                canReview
                  ? `<button type="button" id="btn-toggle-review" class="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-sm font-semibold transition">
                      <i data-lucide="file-check-2" class="w-4 h-4"></i> Review Answers
                    </button>`
                  : ''
              }
              ${retakeActionHtml}
            </div>
          </div>
        </div>
      </div>

      <!-- Answer Review Container -->
      <div id="answer-review-section" class="hidden mt-6 space-y-4"></div>
    `;

    // Animate SVG progress ring smoothly
    requestAnimationFrame(() => {
      setTimeout(() => {
        const circle = document.getElementById('result-progress-circle');
        if (circle) circle.style.strokeDashoffset = String(dashOffset);
      }, 60);
    });

    // Review Answers toggle
    const reviewBtn = document.getElementById('btn-toggle-review');
    const reviewSection = document.getElementById('answer-review-section');
    reviewBtn?.addEventListener('click', () => {
      const isHidden = reviewSection.classList.contains('hidden');
      if (!isHidden) {
        reviewSection.classList.add('hidden');
        return;
      }

      const answers = result.answers || {};
      reviewSection.innerHTML = `
        <h3 class="font-display font-bold text-lg text-slate-900 dark:text-white">Question-by-Question Review</h3>
        ${questions
          .map((q, idx) => {
            const chosen = answers[q.id];
            const isCorrect = chosen === q.correctAnswer;
            const opts = { A: q.optionA, B: q.optionB, C: q.optionC, D: q.optionD };
            return `
              <div class="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                <div class="flex items-start justify-between gap-3">
                  <div class="font-semibold text-sm text-slate-900 dark:text-white">Q${idx + 1}. ${escapeHtml(q.question)}</div>
                  <span class="px-2.5 py-0.5 rounded-full text-xs font-bold shrink-0 ${
                    !chosen
                      ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                      : isCorrect
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                        : 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'
                  }">${!chosen ? 'Unanswered' : isCorrect ? 'Correct' : 'Incorrect'}</span>
                </div>
                <div class="grid sm:grid-cols-2 gap-2 text-xs">
                  ${Object.entries(opts)
                    .map(([k, v]) => {
                      let cls = 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40';
                      if (k === q.correctAnswer) {
                        cls = 'border-emerald-400 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 font-semibold';
                      } else if (k === chosen && !isCorrect) {
                        cls = 'border-rose-400 bg-rose-50 dark:bg-rose-500/15 text-rose-800 dark:text-rose-200 font-semibold';
                      }
                      return `<div class="px-3 py-2 rounded-xl border ${cls}"><strong>${k}.</strong> ${escapeHtml(v)}</div>`;
                    })
                    .join('')}
                </div>
                ${
                  q.explanation
                    ? `<div class="text-xs text-slate-600 dark:text-slate-300 bg-indigo-50/60 dark:bg-indigo-500/10 px-3.5 py-2 rounded-xl"><strong>Explanation:</strong> ${escapeHtml(q.explanation)}</div>`
                    : ''
                }
              </div>
            `;
          })
          .join('')}
      `;
      reviewSection.classList.remove('hidden');
      reviewSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    document.getElementById('btn-request-retake')?.addEventListener('click', () => {
      if (!assessment || !global.RetakeService) return;
      global.RetakeService.openRequestRetakeModal({
        student,
        assessment,
        result,
        onSubmitted: () => initStudentResult()
      });
    });

    if (global.lucide) global.lucide.createIcons({ nodes: [root] });
  }

  global.StorageManager.onReady(() => {
    initAdminResults();
    initStudentResult();
  });

  global.ResultsHelper = { getMotivationalQuote };
})(window);
