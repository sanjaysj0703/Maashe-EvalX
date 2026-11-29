/**
 * Student Dashboard & Assessment Enrollment Controller
 * ------------------------------------------------------------
 * - Welcome banner & KPI cards
 * - Enrolled assessments list with Start / Resume / Retake / View Result
 * - Recent Results table
 * - Enrollment Code Modal with full validation:
 *   code exists, assessment published, enrollment enabled,
 *   expiry date not passed, enrollment limit not exceeded, no duplicates
 */
(function (global) {
  'use strict';

  const {
    KEYS,
    getData,
    saveData,
    generateId,
    logActivity,
    upsertDoc,
    queryByField,
    refreshCollection,
    callRpc,
    getQuestionCountForAssessment
  } = global.StorageManager;
  const {
    requireStudentAuth,
    renderPortalShell,
    escapeHtml,
    formatDate,
    formatDateTime,
    formatDuration,
    matchesStudentId,
    showToast
  } = global.AuthUI;

  let verifiedAssessment = null;
  let verifiedQuestionCount = 0;
  let highlightedAssessmentId = null;

  function validateEnrollmentCode(codeInput, serverSummary = null) {
    const code = (codeInput || '').trim().toUpperCase();
    if (!code) {
      return { ok: false, error: 'Please enter an assessment enrollment code.' };
    }

    const assessments = getData(KEYS.ASSESSMENTS, []);
    const asm = (serverSummary && serverSummary.found && serverSummary.assessment)
      ? serverSummary.assessment
      : assessments.find((a) => (a.enrollmentCode || '').toUpperCase() === code);
    if (!asm) {
      return { ok: false, error: `No assessment found with code "${code}".` };
    }

    if (asm.status !== 'Published') {
      return { ok: false, error: `This assessment is currently "${asm.status}" and not open for enrollment.` };
    }

    if (asm.enrollmentEnabled === false) {
      return { ok: false, error: 'Enrollment for this assessment has been disabled by the administrator.' };
    }

    const today = new Date().toISOString().split('T')[0];
    if (asm.enrollmentExpiry && today > asm.enrollmentExpiry) {
      return { ok: false, error: `Enrollment code expired on ${asm.enrollmentExpiry}.` };
    }
    if (asm.endDate && today > asm.endDate) {
      return { ok: false, error: `Assessment window closed on ${asm.endDate}.` };
    }

    const enrollments = getData(KEYS.ENROLLMENTS, []);
    const currentCount =
      serverSummary && typeof serverSummary.enrolledCount === 'number'
        ? serverSummary.enrolledCount
        : enrollments.filter((e) => e.assessmentId === asm.id).length;
    if (asm.enrollmentLimit && currentCount >= Number(asm.enrollmentLimit)) {
      return { ok: false, error: `Enrollment limit (${asm.enrollmentLimit}) has been reached.` };
    }

    const student = global.AuthUI.getStudentSession();
    if (enrollments.some((e) => matchesStudentId(e.userId, student) && e.assessmentId === asm.id)) {
      return { ok: false, error: 'You are already enrolled in this assessment.' };
    }

    const qCount =
      serverSummary && typeof serverSummary.questionCount === 'number'
        ? serverSummary.questionCount
        : (typeof getQuestionCountForAssessment === 'function'
            ? getQuestionCountForAssessment(asm.id)
            : getData(KEYS.QUESTIONS, []).filter((q) => q.assessmentId === asm.id).length);

    return { ok: true, assessment: asm, questionCount: qCount };
  }

  function renderDashboard(student) {
    const assessments = getData(KEYS.ASSESSMENTS, []);
    const enrollments = getData(KEYS.ENROLLMENTS, []).filter((e) => matchesStudentId(e.userId, student));
    const allResults = getData(KEYS.RESULTS, []).filter((r) => matchesStudentId(r.userId, student));
    const sessions = getData(KEYS.EXAM_SESSIONS, []).filter((s) => matchesStudentId(s.userId, student) && !s.submitted);

    const enrolledPairs = enrollments
      .map((enr) => {
        const asm = assessments.find((a) => a.id === enr.assessmentId);
        return asm ? { enrollment: enr, assessment: asm } : null;
      })
      .filter(Boolean);

    const completedAssessmentIds = new Set(allResults.map((r) => r.assessmentId));
    const availableCount = enrolledPairs.filter((p) => !completedAssessmentIds.has(p.assessment.id) && p.assessment.status === 'Published').length;
    const avgPct = allResults.length
      ? (allResults.reduce((s, r) => s + Number(r.percentage || 0), 0) / allResults.length).toFixed(1)
      : '0.0';

    document.getElementById('student-welcome-name').textContent = student.fullName;
    document.getElementById('stu-kpi-enrolled').textContent = enrolledPairs.length;
    document.getElementById('stu-kpi-completed').textContent = completedAssessmentIds.size;
    document.getElementById('stu-kpi-avg').textContent = `${avgPct}%`;
    document.getElementById('stu-kpi-available').textContent = availableCount;

    const today = new Date().toISOString().split('T')[0];

    // Render Enrolled Assessments
    const grid = document.getElementById('student-assessments-grid');
    if (enrolledPairs.length === 0) {
      grid.innerHTML = `
        <div class="col-span-full p-10 rounded-2xl bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 text-center">
          <p class="text-sm text-slate-500 dark:text-slate-400">You are not enrolled in any assessments yet. Click "Enroll in Assessment" and enter the code provided by your administrator.</p>
          <button type="button" id="empty-open-enroll" class="mt-4 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold">Enroll Now</button>
        </div>
      `;
      document.getElementById('empty-open-enroll')?.addEventListener('click', openEnrollModal);
    } else {
      grid.innerHTML = enrolledPairs
        .map(({ assessment: a, enrollment: enr }) => {
          const qCount = typeof getQuestionCountForAssessment === 'function'
            ? getQuestionCountForAssessment(a.id)
            : getData(KEYS.QUESTIONS, []).filter((q) => q.assessmentId === a.id).length;
          const activeSession = sessions.find((s) => s.assessmentId === a.id);
          const attempts = allResults
            .filter((r) => r.assessmentId === a.id)
            .sort((x, y) => new Date(y.submittedAt) - new Date(x.submittedAt));
          const latestResult = attempts[0];
          const isExpired = Boolean(a.endDate && today > a.endDate) || a.status !== 'Published';

          let statusLabel = 'Not Started';
          let statusCls = 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300';
          if (latestResult) {
            statusLabel = 'Completed';
            statusCls = 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300';
          } else if (activeSession) {
            statusLabel = 'In Progress';
            statusCls = 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300';
          } else if (isExpired) {
            statusLabel = 'Expired';
            statusCls = 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300';
          } else if (enr.enrolledAt) {
            statusLabel = 'Enrolled';
            statusCls = 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300';
          }

          let actionHtml = '';
          if (a.status !== 'Published' || (a.endDate && today > a.endDate)) {
            actionHtml = `<span class="inline-flex items-center px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-500">Closed / Expired</span>`;
          } else if (activeSession) {
            actionHtml = `<a href="exam.html?assessmentId=${encodeURIComponent(a.id)}" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold transition"><i data-lucide="play-circle" class="w-4 h-4"></i> Resume Exam</a>`;
          } else if (!latestResult) {
            actionHtml = `<a href="exam.html?assessmentId=${encodeURIComponent(a.id)}" class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition"><i data-lucide="play" class="w-4 h-4"></i> Start Exam</a>`;
          } else {
            const latestReq = global.RetakeService.getLatestRequestFor(student.id, a.id);
            const approvedReq = global.RetakeService.getApprovedRequest(student.id, a.id);
            let retakeControl = '';
            if (a.allowRetakes === false) {
              retakeControl = `<span class="inline-flex items-center px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold text-slate-500">Retakes Disabled</span>`;
            } else if (approvedReq) {
              retakeControl = `<a href="exam.html?assessmentId=${encodeURIComponent(a.id)}&retake=1" class="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition"><i data-lucide="rotate-ccw" class="w-3.5 h-3.5"></i> Start Approved Retake</a>`;
            } else if (latestReq && latestReq.status === 'Pending') {
              retakeControl = `<span class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[11px] font-semibold"><i data-lucide="clock" class="w-3 h-3"></i> Retake Pending</span>`;
            } else {
              retakeControl = `<button type="button" data-request-retake="${escapeHtml(a.id)}" class="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition"><i data-lucide="rotate-ccw" class="w-3.5 h-3.5"></i> Request Retake</button>`;
            }

            actionHtml = `
              <div class="flex flex-wrap items-center gap-2">
                <a href="result.html?resultId=${encodeURIComponent(latestResult.id)}" class="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition">View Result (${latestResult.percentage}%)</a>
                ${retakeControl}
              </div>
            `;
          }

          const highlightCls = highlightedAssessmentId === a.id
            ? 'ring-2 ring-indigo-500 ring-offset-2 dark:ring-offset-slate-950 border-indigo-500'
            : 'border-slate-200 dark:border-slate-800';

          return `
            <div data-enrolled-card="${escapeHtml(a.id)}" class="saas-card p-5 rounded-2xl bg-white dark:bg-slate-900 border ${highlightCls} shadow-xs flex flex-col justify-between transition-all duration-300">
              <div>
                <div class="flex items-center justify-between gap-2">
                  <span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">${escapeHtml(a.subject)}</span>
                  <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold ${statusCls}">${statusLabel}</span>
                </div>
                <h3 class="mt-3 font-display font-bold text-lg text-slate-900 dark:text-white">${escapeHtml(a.title)}</h3>
                <p class="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">${escapeHtml(a.description)}</p>
                <div class="mt-4 grid grid-cols-3 gap-2 text-center p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs">
                  <div><div class="text-slate-400">Questions</div><strong>${qCount}</strong></div>
                  <div><div class="text-slate-400">Duration</div><strong>${a.duration}m</strong></div>
                  <div><div class="text-slate-400">Enrolled</div><strong>${formatDate(enr.enrolledAt)}</strong></div>
                </div>
              </div>
              <div class="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                <span class="text-[11px] text-slate-400">Ends ${formatDate(a.endDate)}</span>
                ${actionHtml}
              </div>
            </div>
          `;
        })
        .join('');
    }

    // Render Recent Results
    const resultsTbody = document.getElementById('student-recent-results');
    const sortedResults = allResults.slice().sort((a, b) => new Date(b.submittedAt) - new Date(a.submittedAt));
    if (sortedResults.length === 0) {
      resultsTbody.innerHTML = `<tr><td colspan="6" class="px-4 py-8 text-center text-xs text-slate-400">You have not completed any exams yet.</td></tr>`;
    } else {
      resultsTbody.innerHTML = sortedResults
        .map((r) => {
          const badge = r.passed
            ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">Pass</span>'
            : '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">Fail</span>';
          return `
            <tr class="border-b border-slate-100 dark:border-slate-800/80 text-xs">
              <td class="px-4 py-3 font-semibold text-slate-900 dark:text-white">${escapeHtml(r.assessmentTitle)}</td>
              <td class="px-4 py-3 text-center">${r.obtainedMarks} / ${r.totalMarks}</td>
              <td class="px-4 py-3 text-center font-bold text-indigo-600 dark:text-indigo-400">${r.percentage}%</td>
              <td class="px-4 py-3 text-center">${badge}</td>
              <td class="px-4 py-3 text-slate-500">${formatDuration(r.timeTakenSeconds)}</td>
              <td class="px-4 py-3 text-right">
                <a href="result.html?resultId=${encodeURIComponent(r.id)}" class="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline">Details →</a>
              </td>
            </tr>
          `;
        })
        .join('');
    }

    // Render My Retake Requests
    const retakeTbody = document.getElementById('student-retake-requests');
    if (retakeTbody) {
      const myRequests = global.RetakeService.getRetakeRequests()
        .filter((r) => matchesStudentId(r.userId, student))
        .sort((a, b) => new Date(b.requestedAt) - new Date(a.requestedAt));

      const statusPalette = {
        Pending: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
        Approved: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
        Rejected: 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300',
        Used: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
      };

      if (myRequests.length === 0) {
        retakeTbody.innerHTML = `<tr><td colspan="5" class="px-4 py-6 text-center text-xs text-slate-400">No retake requests submitted yet.</td></tr>`;
      } else {
        retakeTbody.innerHTML = myRequests
          .map((req) => {
            const actionCell =
              req.status === 'Approved'
                ? `<a href="exam.html?assessmentId=${encodeURIComponent(req.assessmentId)}&retake=1" class="font-semibold text-emerald-600 dark:text-emerald-400 hover:underline">Start Retake →</a>`
                : `<span class="text-slate-400">${formatDate(req.requestedAt)}</span>`;
            return `
              <tr class="border-b border-slate-100 dark:border-slate-800/80 text-xs">
                <td class="px-4 py-3 font-semibold text-slate-900 dark:text-white">${escapeHtml(req.assessmentTitle)}</td>
                <td class="px-4 py-3 text-slate-600 dark:text-slate-300 max-w-[220px] truncate" title="${escapeHtml(req.reason)}">${escapeHtml(req.reason || '—')}</td>
                <td class="px-4 py-3"><span class="px-2 py-0.5 rounded-full text-[11px] font-bold ${statusPalette[req.status] || statusPalette.Pending}">${escapeHtml(req.status)}</span></td>
                <td class="px-4 py-3 text-slate-500">${escapeHtml(req.adminNote || '—')}</td>
                <td class="px-4 py-3 text-right">${actionCell}</td>
              </tr>
            `;
          })
          .join('');
      }
    }

    if (global.lucide) global.lucide.createIcons();
  }

  function openEnrollModal() {
    verifiedAssessment = null;
    verifiedQuestionCount = 0;
    document.getElementById('enroll-modal-title').textContent = 'Enroll in Assessment';
    document.getElementById('enroll-step-verify').classList.remove('hidden');
    document.getElementById('enroll-step-start').classList.add('hidden');
    document.getElementById('enroll-code-input').value = '';
    document.getElementById('enroll-feedback').classList.add('hidden');
    document.getElementById('enroll-preview-card').classList.add('hidden');
    document.getElementById('btn-confirm-enroll').disabled = true;
    const modal = document.getElementById('enroll-modal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    document.getElementById('enroll-code-input').focus();
  }

  function showDesktopStartScreen(asm, qCount) {
    const maxMarks = Math.round(qCount * Number(asm.marksPerQuestion || 1) * 100) / 100;
    const instructions = asm.instructions && String(asm.instructions).trim()
      ? String(asm.instructions).trim()
      : 'Read each question carefully. The countdown timer starts once you begin and auto-submits when time expires.';

    document.getElementById('enroll-modal-title').textContent = 'Enrollment Confirmed — Ready to Start';
    document.getElementById('enroll-step-verify').classList.add('hidden');
    const startPanel = document.getElementById('enroll-step-start');
    startPanel.innerHTML = `
      <div class="p-4 rounded-2xl bg-emerald-50/80 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2.5">
        <i data-lucide="check-circle-2" class="w-4 h-4 shrink-0"></i>
        <span>You are enrolled! Review the exam instructions below and click Start Exam when ready.</span>
      </div>

      <div class="space-y-3">
        <div>
          <span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">${escapeHtml(asm.subject)}</span>
          <h4 class="mt-2 font-display font-bold text-xl text-slate-900 dark:text-white">${escapeHtml(asm.title)}</h4>
        </div>

        <div class="grid grid-cols-3 gap-2.5 text-center p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs">
          <div>
            <div class="text-slate-400">Duration</div>
            <strong class="text-sm text-slate-900 dark:text-white">${asm.duration} mins</strong>
          </div>
          <div>
            <div class="text-slate-400">Total Questions</div>
            <strong class="text-sm text-slate-900 dark:text-white">${qCount}</strong>
          </div>
          <div>
            <div class="text-slate-400">Max Marks</div>
            <strong class="text-sm text-slate-900 dark:text-white">${maxMarks || qCount}</strong>
          </div>
        </div>

        <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs space-y-1">
          <div class="font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Exam Instructions</div>
          <p class="text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">${escapeHtml(instructions)}</p>
        </div>
      </div>

      <div class="flex flex-col sm:flex-row gap-2.5 pt-2">
        <a href="exam.html?assessmentId=${encodeURIComponent(asm.id)}" class="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold shadow-sm transition">
          <i data-lucide="play" class="w-4 h-4"></i> Start Exam
        </a>
        <button type="button" id="btn-close-after-enroll" class="py-2.5 px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition">
          Back to Dashboard
        </button>
      </div>
    `;
    startPanel.classList.remove('hidden');
    document.getElementById('btn-close-after-enroll')?.addEventListener('click', closeEnrollModal);
    if (global.lucide) global.lucide.createIcons({ nodes: [startPanel] });
  }

  function closeEnrollModal() {
    const modal = document.getElementById('enroll-modal');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }

  function init() {
    const student = requireStudentAuth('login.html');
    if (!student) return;

    renderPortalShell({
      role: 'student',
      activePage: 'dashboard',
      pageTitle: 'Student Dashboard',
      pageSubtitle: 'Manage your enrolled assessments and view exam analytics',
      basePrefix: '../'
    });

    renderDashboard(student);

    document.getElementById('student-assessments-grid')?.addEventListener('click', (e) => {
      const reqBtn = e.target.closest('button[data-request-retake]');
      if (!reqBtn) return;
      const asmId = reqBtn.getAttribute('data-request-retake');
      const asm = getData(KEYS.ASSESSMENTS, []).find((a) => a.id === asmId);
      const latestResult = getData(KEYS.RESULTS, [])
        .filter((r) => r.userId === student.id && r.assessmentId === asmId)
        .sort((a, b) => new Date(b.submittedAt) - new Date(a.submittedAt))[0];

      if (!asm) return;
      global.RetakeService.openRequestRetakeModal({
        student,
        assessment: asm,
        result: latestResult,
        onSubmitted: () => renderDashboard(student)
      });
    });

    document.getElementById('btn-open-enroll-modal')?.addEventListener('click', openEnrollModal);
    document.querySelector('[data-nav-action="openEnroll"]')?.addEventListener('click', (e) => {
      e.preventDefault();
      openEnrollModal();
    });
    document.getElementById('close-enroll-modal')?.addEventListener('click', closeEnrollModal);

    if (window.location.hash === '#enroll') {
      openEnrollModal();
    }

    // Quick code fill buttons inside modal
    document.querySelectorAll('[data-quick-code]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('enroll-code-input').value = btn.getAttribute('data-quick-code');
        document.getElementById('btn-verify-code').click();
      });
    });

    document.getElementById('btn-verify-code')?.addEventListener('click', async () => {
      const verifyBtn = document.getElementById('btn-verify-code');
      const code = document.getElementById('enroll-code-input').value.trim().toUpperCase();
      const feedback = document.getElementById('enroll-feedback');
      const preview = document.getElementById('enroll-preview-card');
      const enrollBtn = document.getElementById('btn-confirm-enroll');

      verifyBtn.disabled = true;
      verifyBtn.textContent = 'Verifying...';
      let serverSummary = null;
      try {
        if (code && typeof callRpc === 'function') {
          try {
            serverSummary = await callRpc('get_assessment_summary_by_code', { p_code: code });
          } catch {
            await Promise.allSettled([
              queryByField(KEYS.ASSESSMENTS, 'enrollmentCode', code),
              refreshCollection(KEYS.ASSESSMENTS),
              refreshCollection(KEYS.ENROLLMENTS)
            ]);
          }
        }
      } finally {
        verifyBtn.disabled = false;
        verifyBtn.textContent = 'Verify Code';
      }

      const check = validateEnrollmentCode(code, serverSummary);
      if (!check.ok) {
        verifiedAssessment = null;
        verifiedQuestionCount = 0;
        feedback.textContent = check.error;
        feedback.className = 'p-3 rounded-xl bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-300';
        preview.classList.add('hidden');
        enrollBtn.disabled = true;
        return;
      }

      verifiedAssessment = check.assessment;
      verifiedQuestionCount = Number(check.questionCount) || 0;

      feedback.textContent = 'Code verified! Review assessment details below and click Enroll Now.';
      feedback.className = 'p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300';
      preview.innerHTML = `
        <div class="font-bold text-sm text-slate-900 dark:text-white">${escapeHtml(verifiedAssessment.title)}</div>
        <div class="text-xs text-slate-500 dark:text-slate-400 mt-1">${escapeHtml(verifiedAssessment.description)}</div>
        <div class="mt-2.5 flex flex-wrap gap-3 text-xs font-medium text-indigo-600 dark:text-indigo-400">
          <span>Questions: ${verifiedQuestionCount}</span>
          <span>Duration: ${verifiedAssessment.duration} mins</span>
          <span>Pass: ${verifiedAssessment.passingPercentage}%</span>
        </div>
      `;
      preview.classList.remove('hidden');
      enrollBtn.disabled = false;
    });

    document.getElementById('btn-confirm-enroll')?.addEventListener('click', async () => {
      if (!verifiedAssessment) return;
      const enrollBtn = document.getElementById('btn-confirm-enroll');
      enrollBtn.disabled = true;
      enrollBtn.textContent = 'Enrolling...';

      try {
        let serverSummary = null;
        if (typeof callRpc === 'function') {
          try {
            serverSummary = await callRpc('get_assessment_summary_by_code', { p_code: verifiedAssessment.enrollmentCode });
          } catch {
            // fallback
          }
        }
        await Promise.allSettled([
          refreshCollection(KEYS.ASSESSMENTS),
          refreshCollection(KEYS.ENROLLMENTS)
        ]);
        const recheck = validateEnrollmentCode(verifiedAssessment.enrollmentCode, serverSummary);
        if (!recheck.ok) {
          showToast(recheck.error, 'error');
          return;
        }

        const newEnrollment = {
          id: generateId('ENR'),
          userId: student.id,
          assessmentId: verifiedAssessment.id,
          code: verifiedAssessment.enrollmentCode,
          enrolledAt: new Date().toISOString()
        };
        await upsertDoc(KEYS.ENROLLMENTS, newEnrollment);
        logActivity('user', `${student.fullName} enrolled in "${verifiedAssessment.title}"`, student.fullName);

        const enrolledAsm = verifiedAssessment;
        const qCount = verifiedQuestionCount || recheck.questionCount || 0;
        highlightedAssessmentId = enrolledAsm.id;
        renderDashboard(student);

        const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
        if (isMobile) {
          closeEnrollModal();
          showToast(`Enrolled in ${enrolledAsm.title}! Tap Start Exam below.`, 'success');
          setTimeout(() => {
            const card = document.querySelector(`[data-enrolled-card="${enrolledAsm.id}"]`);
            if (card) {
              card.scrollIntoView({ behavior: 'smooth', block: 'center' });
            } else {
              document.getElementById('enrolled-assessments-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
          }, 120);
        } else {
          showToast(`Enrolled in ${enrolledAsm.title}!`, 'success');
          showDesktopStartScreen(enrolledAsm, qCount);
        }

        setTimeout(() => {
          if (highlightedAssessmentId === enrolledAsm.id) {
            highlightedAssessmentId = null;
            renderDashboard(student);
          }
        }, 4000);
      } catch (err) {
        showToast(err.message || 'Enrollment failed. Please try again.', 'error');
      } finally {
        enrollBtn.disabled = false;
        enrollBtn.textContent = 'Enroll Now';
      }
    });

    window.addEventListener('cloudsync', () => renderDashboard(global.AuthUI.getStudentSession() || student));
  }

  global.StorageManager.onReady(init);
})(window);
