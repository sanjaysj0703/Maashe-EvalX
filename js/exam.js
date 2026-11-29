/**
 * Examination Engine Controller (student/exam.html)
 * ------------------------------------------------------------
 * - One question at a time, 4 selectable options
 * - Next, Previous, Mark for Review, Clear Answer
 * - Question Navigation Panel + Answered / Unanswered counters
 * - Countdown Timer with auto-submit at 00:00
 * - Progress bar & confirmation modal before submission
 * - Continuous LocalStorage persistence in mcq_exam_sessions
 *   for refresh recovery & post-submission lock
 */
(function (global) {
  'use strict';

  const { KEYS, getData, saveData, generateId, logActivity, upsertDoc, callRpc } = global.StorageManager;
  const { requireStudentAuth, matchesStudentId, escapeHtml, showToast, showConfirm, toggleTheme } = global.AuthUI;

  let sessionState = null;
  let assessment = null;
  let orderedQuestions = [];
  let timerInterval = null;
  let isSubmitting = false;

  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function formatTimer(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  }

  function persistSession() {
    if (!sessionState) return;
    const all = getData(KEYS.EXAM_SESSIONS, []);
    const idx = all.findIndex((s) => s.id === sessionState.id);
    if (idx === -1) all.push(sessionState);
    else all[idx] = sessionState;
    saveData(KEYS.EXAM_SESSIONS, all);
  }

  function renderNavigationAndCounters() {
    const navGrid = document.getElementById('question-nav-grid');
    const total = orderedQuestions.length;
    const answeredCount = orderedQuestions.filter((q) => Boolean(sessionState.answers[q.id])).length;
    const unansweredCount = total - answeredCount;
    const markedCount = orderedQuestions.filter((q) => Boolean(sessionState.marked[q.id])).length;

    document.getElementById('counter-answered').textContent = answeredCount;
    document.getElementById('counter-unanswered').textContent = unansweredCount;
    document.getElementById('counter-marked').textContent = markedCount;

    const pct = total ? Math.round((answeredCount / total) * 100) : 0;
    document.getElementById('exam-progress-bar').style.width = `${pct}%`;
    document.getElementById('exam-progress-label').textContent = `${answeredCount} of ${total} answered (${pct}%)`;

    navGrid.innerHTML = orderedQuestions
      .map((q, idx) => {
        const isCurrent = idx === sessionState.currentIndex;
        const isAnswered = Boolean(sessionState.answers[q.id]);
        const isMarked = Boolean(sessionState.marked[q.id]);

        let cls = 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700';
        if (isAnswered && isMarked) {
          cls = 'bg-violet-600 text-white border-violet-600';
        } else if (isMarked) {
          cls = 'bg-amber-400 text-slate-950 border-amber-500';
        } else if (isAnswered) {
          cls = 'bg-emerald-600 text-white border-emerald-600';
        }

        const ring = isCurrent ? 'ring-2 ring-offset-2 ring-indigo-600 dark:ring-offset-slate-900' : '';

        return `
          <button type="button" data-jump-index="${idx}" class="h-10 rounded-xl text-xs font-bold border transition ${cls} ${ring}">
            ${idx + 1}
          </button>
        `;
      })
      .join('');
  }

  function renderCurrentQuestion() {
    const q = orderedQuestions[sessionState.currentIndex];
    if (!q) return;

    const total = orderedQuestions.length;
    const idx = sessionState.currentIndex;
    const selectedOpt = sessionState.answers[q.id] || '';
    const isMarked = Boolean(sessionState.marked[q.id]);

    document.getElementById('q-badge').textContent = `Question ${idx + 1} of ${total}`;
    document.getElementById('q-marks-badge').textContent = `${q.marks || assessment.marksPerQuestion} Mark(s)`;
    document.getElementById('q-prompt').textContent = q.question;

    // Determine option display order (original or shuffled for this question)
    const optOrder = (sessionState.optionOrders && sessionState.optionOrders[q.id]) || ['A', 'B', 'C', 'D'];
    const labels = ['A', 'B', 'C', 'D'];
    const optionsContainer = document.getElementById('q-options-container');

    optionsContainer.innerHTML = optOrder
      .map((origKey, displayIdx) => {
        const displayLetter = labels[displayIdx];
        const optText = q[`option${origKey}`];
        const isSelected = selectedOpt === origKey;

        return `
          <button type="button" data-select-option="${origKey}" class="option-card w-full text-left p-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 flex items-start gap-3.5 ${isSelected ? 'selected' : ''}">
            <span class="w-8 h-8 rounded-xl flex items-center justify-center text-xs font-bold shrink-0 ${
              isSelected
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
            }">${displayLetter}</span>
            <span class="text-sm sm:text-base font-medium text-slate-800 dark:text-slate-100 pt-1">${escapeHtml(optText)}</span>
          </button>
        `;
      })
      .join('');

    // Mark for review button state
    const markBtn = document.getElementById('btn-mark-review');
    if (isMarked) {
      markBtn.className = 'inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-amber-400 text-slate-950 transition';
      markBtn.innerHTML = '<i data-lucide="flag" class="w-4 h-4"></i> Marked for Review';
    } else {
      markBtn.className = 'inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold border border-amber-300 dark:border-amber-600 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-500/10 transition';
      markBtn.innerHTML = '<i data-lucide="flag" class="w-4 h-4"></i> Mark for Review';
    }

    document.getElementById('btn-prev-question').disabled = idx === 0;
    document.getElementById('btn-next-question').disabled = idx === total - 1;

    renderNavigationAndCounters();
    if (global.lucide) global.lucide.createIcons();
  }

  async function evaluateAndSubmit(autoSubmitted = false) {
    if (isSubmitting || !sessionState || sessionState.submitted) return;
    isSubmitting = true;
    if (timerInterval) clearInterval(timerInterval);

    const student = global.AuthUI.getStudentSession();
    const totalAllowedSec = Number(assessment.duration || 15) * 60;
    const elapsedSec = Math.max(
      1,
      Math.min(totalAllowedSec, Math.round((Date.now() - sessionState.startedAtMs) / 1000))
    );
    const clientResultId = generateId('RES');

    let resultRecord = null;
    if (typeof callRpc === 'function') {
      try {
        resultRecord = await callRpc('submit_exam_and_grade', {
          p_assessment_id: assessment.id,
          p_answers: sessionState.answers || {},
          p_time_taken: elapsedSec,
          p_result_id: clientResultId
        });
      } catch (rpcErr) {
        // Only fall back to client evaluation if RPC is not deployed yet
        if (!/could not find the function|does not exist|unavailable/i.test(rpcErr?.message || '')) {
          isSubmitting = false;
          showToast(rpcErr.message || 'Unable to submit exam. Please try again.', 'error');
          return;
        }
      }
    }

    if (!resultRecord) {
      let correct = 0;
      let incorrect = 0;
      let unanswered = 0;
      let obtainedMarks = 0;
      let maxMarks = 0;

      orderedQuestions.forEach((q) => {
        const qMarks = Number(q.marks || assessment.marksPerQuestion || 1);
        maxMarks += qMarks;
        const chosen = sessionState.answers[q.id];
        if (!chosen) {
          unanswered++;
        } else if (chosen === q.correctAnswer) {
          correct++;
          obtainedMarks += qMarks;
        } else {
          incorrect++;
          if (assessment.negativeMarking) {
            obtainedMarks -= Number(assessment.negativeMarks || 0);
          }
        }
      });

      obtainedMarks = Math.round(obtainedMarks * 100) / 100;
      maxMarks = Math.round(maxMarks * 100) / 100;
      const rawPct = maxMarks > 0 ? (obtainedMarks / maxMarks) * 100 : 0;
      const percentage = Math.round(rawPct * 100) / 100;
      const passed = percentage >= Number(assessment.passingPercentage || 60);

      resultRecord = {
        id: clientResultId,
        userId: student.id,
        userName: student.fullName,
        userEmail: student.email,
        assessmentId: assessment.id,
        assessmentTitle: assessment.title,
        totalQuestions: orderedQuestions.length,
        correctAnswers: correct,
        incorrectAnswers: incorrect,
        unansweredQuestions: unanswered,
        obtainedMarks,
        totalMarks: maxMarks,
        percentage,
        passed,
        timeTakenSeconds: elapsedSec,
        submittedAt: new Date().toISOString(),
        answers: { ...sessionState.answers }
      };

      if (typeof upsertDoc === 'function') {
        await upsertDoc(KEYS.RESULTS, resultRecord).catch(() => {});
      }
      if (global.RetakeService) {
        global.RetakeService.markRetakeUsed(student.id, assessment.id);
      }
    }

    const cachedResults = getData(KEYS.RESULTS, []);
    if (!cachedResults.some((r) => r.id === resultRecord.id)) {
      cachedResults.push(resultRecord);
      saveData(KEYS.RESULTS, cachedResults);
    }

    // Lock exam session
    sessionState.submitted = true;
    sessionState.submittedAt = resultRecord.submittedAt;
    sessionState.resultId = resultRecord.id;
    persistSession();

    logActivity(
      'result',
      `${student.fullName} completed "${assessment.title}" with ${resultRecord.percentage}% (${resultRecord.passed ? 'Pass' : 'Fail'})`,
      student.fullName
    );

    showToast(
      autoSubmitted ? 'Time expired! Exam auto-submitted.' : 'Exam submitted successfully!',
      autoSubmitted ? 'warning' : 'success'
    );

    const flush = global.StorageManager.flushCloudWrites ? global.StorageManager.flushCloudWrites() : Promise.resolve();
    flush.finally(() => {
      window.location.href = `result.html?resultId=${encodeURIComponent(resultRecord.id)}`;
    });
  }

  function startCountdown() {
    const timerEl = document.getElementById('exam-timer-display');
    const timerBadge = document.getElementById('exam-timer-badge');

    const tick = () => {
      const remaining = Math.ceil((sessionState.endsAtMs - Date.now()) / 1000);
      timerEl.textContent = formatTimer(remaining);

      if (remaining <= 60) {
        timerBadge.className = 'flex items-center gap-2 px-4 py-2 rounded-xl bg-rose-600 text-white font-mono font-bold text-sm animate-pulse';
      } else if (remaining <= 300) {
        timerBadge.className = 'flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-500 text-slate-950 font-mono font-bold text-sm';
      }

      if (remaining <= 0) {
        clearInterval(timerInterval);
        evaluateAndSubmit(true);
      }
    };

    tick();
    timerInterval = setInterval(tick, 1000);
  }

  async function init() {
    const student = requireStudentAuth('login.html');
    if (!student) return;

    const params = new URLSearchParams(window.location.search);
    const assessmentId = params.get('assessmentId');
    const isRetake = params.get('retake') === '1';

    assessment = getData(KEYS.ASSESSMENTS, []).find((a) => a.id === assessmentId);
    const enrolled = getData(KEYS.ENROLLMENTS, []).some(
      (e) => matchesStudentId(e.userId, student) && e.assessmentId === assessmentId
    );

    if (!assessment || !enrolled || assessment.status !== 'Published') {
      showToast('You are not enrolled in this published assessment.', 'error');
      setTimeout(() => (window.location.href = 'dashboard.html'), 700);
      return;
    }

    let bankQuestions = [];
    if (typeof callRpc === 'function') {
      try {
        const rpcQuestions = await callRpc('get_exam_questions_for_student', { p_assessment_id: assessment.id });
        if (Array.isArray(rpcQuestions)) {
          bankQuestions = rpcQuestions;
        }
      } catch {
        // Fallback to local questions when RPC not deployed yet
      }
    }
    if (bankQuestions.length === 0) {
      bankQuestions = getData(KEYS.QUESTIONS, [])
        .filter((q) => q.assessmentId === assessment.id)
        .sort((a, b) => (a.order || 0) - (b.order || 0));
    }

    if (bankQuestions.length === 0) {
      showToast('This assessment has no questions yet.', 'error');
      setTimeout(() => (window.location.href = 'dashboard.html'), 700);
      return;
    }

    // Check existing sessions
    const sessions = getData(KEYS.EXAM_SESSIONS, []);
    let active = sessions.find(
      (s) => matchesStudentId(s.userId, student) && s.assessmentId === assessment.id && !s.submitted
    );

    // If no active unsubmitted session, check if already submitted & require admin retake approval
    if (!active) {
      const priorResult = getData(KEYS.RESULTS, []).find(
        (r) => matchesStudentId(r.userId, student) && r.assessmentId === assessment.id
      );
      if (priorResult) {
        if (!isRetake) {
          window.location.href = `result.html?resultId=${encodeURIComponent(priorResult.id)}`;
          return;
        }
        const retakeCheck = global.RetakeService
          ? global.RetakeService.canStudentStartRetake(student.id, assessment)
          : { ok: assessment.allowRetakes !== false, reason: 'Retakes are disabled for this assessment.' };

        if (!retakeCheck.ok) {
          showToast(retakeCheck.reason, 'error');
          setTimeout(() => {
            window.location.href = `result.html?resultId=${encodeURIComponent(priorResult.id)}`;
          }, 900);
          return;
        }
      }

      const qOrder = (assessment.shuffleQuestions ? shuffleArray(bankQuestions) : bankQuestions).map((q) => q.id);
      const optionOrders = {};
      bankQuestions.forEach((q) => {
        optionOrders[q.id] = assessment.shuffleOptions ? shuffleArray(['A', 'B', 'C', 'D']) : ['A', 'B', 'C', 'D'];
      });

      const nowMs = Date.now();
      active = {
        id: generateId('SES'),
        userId: student.id,
        assessmentId: assessment.id,
        questionOrder: qOrder,
        optionOrders,
        answers: {},
        marked: {},
        currentIndex: 0,
        startedAtMs: nowMs,
        endsAtMs: nowMs + Number(assessment.duration || 15) * 60 * 1000,
        submitted: false
      };
      sessionState = active;
      persistSession();
    } else {
      sessionState = active;
      showToast('Resumed your active exam session.', 'info');
    }

    // Hydrate ordered questions
    orderedQuestions = sessionState.questionOrder
      .map((qid) => bankQuestions.find((q) => q.id === qid))
      .filter(Boolean);

    if (orderedQuestions.length === 0) orderedQuestions = bankQuestions;

    document.getElementById('exam-title').textContent = assessment.title;
    document.getElementById('exam-subtitle').textContent = `${assessment.subject} • Pass: ${assessment.passingPercentage}%${
      assessment.negativeMarking ? ` • Negative: -${assessment.negativeMarks}` : ''
    }`;

    // Bind Option selection
    document.getElementById('q-options-container').addEventListener('click', (e) => {
      if (sessionState.submitted) return;
      const btn = e.target.closest('button[data-select-option]');
      if (!btn) return;
      const q = orderedQuestions[sessionState.currentIndex];
      sessionState.answers[q.id] = btn.getAttribute('data-select-option');
      persistSession();
      renderCurrentQuestion();
    });

    // Clear answer
    document.getElementById('btn-clear-answer').addEventListener('click', () => {
      if (sessionState.submitted) return;
      const q = orderedQuestions[sessionState.currentIndex];
      delete sessionState.answers[q.id];
      persistSession();
      renderCurrentQuestion();
    });

    // Mark for review
    document.getElementById('btn-mark-review').addEventListener('click', () => {
      if (sessionState.submitted) return;
      const q = orderedQuestions[sessionState.currentIndex];
      sessionState.marked[q.id] = !sessionState.marked[q.id];
      persistSession();
      renderCurrentQuestion();
    });

    // Prev / Next
    document.getElementById('btn-prev-question').addEventListener('click', () => {
      if (sessionState.currentIndex > 0) {
        sessionState.currentIndex--;
        persistSession();
        renderCurrentQuestion();
      }
    });
    document.getElementById('btn-next-question').addEventListener('click', () => {
      if (sessionState.currentIndex < orderedQuestions.length - 1) {
        sessionState.currentIndex++;
        persistSession();
        renderCurrentQuestion();
      }
    });

    // Question Navigator click
    document.getElementById('question-nav-grid').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-jump-index]');
      if (!btn) return;
      sessionState.currentIndex = Number(btn.getAttribute('data-jump-index'));
      persistSession();
      renderCurrentQuestion();
    });

    // Submit confirmation modal
    document.getElementById('btn-submit-exam').addEventListener('click', async () => {
      const total = orderedQuestions.length;
      const answered = orderedQuestions.filter((q) => Boolean(sessionState.answers[q.id])).length;
      const unanswered = total - answered;
      const marked = orderedQuestions.filter((q) => Boolean(sessionState.marked[q.id])).length;

      const ok = await showConfirm({
        title: 'Submit Assessment?',
        message: `Answered: ${answered} | Unanswered: ${unanswered} | Marked for Review: ${marked}. Once submitted, you cannot edit your answers.`,
        confirmText: 'Submit Final Answers',
        cancelText: 'Continue Exam',
        variant: unanswered > 0 ? 'warning' : 'info'
      });

      if (ok) evaluateAndSubmit(false);
    });

    document.getElementById('exam-theme-toggle')?.addEventListener('click', toggleTheme);

    renderCurrentQuestion();
    startCountdown();
  }

  global.StorageManager.onReady(init);
})(window);
