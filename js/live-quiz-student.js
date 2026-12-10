(function (global) {
  'use strict';

  const { KEYS, getData, saveData, generateId, callRpc, refreshCollection } = global.StorageManager;
  const { requireStudentAuth, renderPortalShell, matchesStudentId, escapeHtml, showToast } = global.AuthUI;

  let currentUser = null;
  let activeQuizId = new URLSearchParams(window.location.search).get('quizId') || '';
  let liveStateData = null;
  let serverOffsetMs = 0;
  let pollTimer = null;
  let tickTimer = null;
  let submittingAnswer = false;
  let lastRenderedKey = '';

  function getMyEnrollments() {
    return getData(KEYS.QUIZ_ENROLLMENTS, []).filter((e) => matchesStudentId(e, currentUser));
  }

  function isEnrolledInQuiz(quizId) {
    return getMyEnrollments().some((e) => e.quizId === quizId);
  }

  async function enrollInQuizByCode(rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) {
      showToast('Enter a quiz enrollment code.', 'warning');
      return;
    }

    let quiz = null;
    const rpcRes = await callRpc('get_quiz_summary_by_code', { p_code: code });
    if (rpcRes && rpcRes.found && rpcRes.quiz) {
      quiz = rpcRes.quiz;
    } else {
      quiz = getData(KEYS.QUIZZES, []).find(
        (q) => (q.enrollmentCode || '').toUpperCase() === code && q.status === 'Published'
      );
    }

    if (!quiz) {
      showToast('Invalid or unpublished quiz code.', 'error');
      return;
    }
    if (quiz.enrollmentEnabled === false) {
      showToast('Enrollment is closed for this quiz.', 'error');
      return;
    }
    if (quiz.expiresAt && new Date(quiz.expiresAt).getTime() < Date.now()) {
      showToast('This quiz code has expired.', 'error');
      return;
    }

    if (!isEnrolledInQuiz(quiz.id)) {
      const enrollments = getData(KEYS.QUIZ_ENROLLMENTS, []);
      if (quiz.maxEnrollments && enrollments.filter((e) => e.quizId === quiz.id).length >= quiz.maxEnrollments) {
        showToast('Quiz enrollment limit reached.', 'error');
        return;
      }
      const newEnrollment = {
        id: generateId('QEN'),
        quizId: quiz.id,
        studentId: currentUser.id,
        studentEmail: currentUser.email,
        studentName: currentUser.name,
        enrolledAt: new Date().toISOString()
      };
      saveData(KEYS.QUIZ_ENROLLMENTS, [...enrollments, newEnrollment]);
      showToast(`Joined "${quiz.title}"!`, 'success');
    } else {
      showToast(`Opening "${quiz.title}"...`, 'info');
    }

    enterLiveQuiz(quiz.id);
  }

  async function enterLiveQuiz(quizId) {
    activeQuizId = quizId;
    lastRenderedKey = '';
    const url = new URL(window.location.href);
    url.searchParams.set('quizId', quizId);
    window.history.replaceState({}, '', url.toString());

    document.getElementById('student-live-stage')?.classList.remove('hidden');
    await syncLiveState();
    renderStudentStage();
  }

  function exitLiveQuiz() {
    activeQuizId = '';
    liveStateData = null;
    lastRenderedKey = '';
    const url = new URL(window.location.href);
    url.searchParams.delete('quizId');
    window.history.replaceState({}, '', url.toString());
    document.getElementById('student-live-stage')?.classList.add('hidden');
    renderQuizzesList();
  }

  async function syncLiveState() {
    if (!activeQuizId) return;

    const rpcState = await callRpc('get_live_quiz_state_for_student', { p_quiz_id: activeQuizId });
    if (rpcState && rpcState.quiz) {
      if (rpcState.serverNow) {
        serverOffsetMs = new Date(rpcState.serverNow).getTime() - Date.now();
      }
      liveStateData = rpcState;
      return;
    }

    // Local fallback when offline / testing without RPC
    const quiz = getData(KEYS.QUIZZES, []).find((q) => q.id === activeQuizId);
    if (!quiz) return;
    const qs = getData(KEYS.QUIZ_QUESTIONS, [])
      .filter((q) => q.quizId === activeQuizId)
      .sort((a, b) => (a.order || 0) - (b.order || 0));
    const idx = Number(quiz.currentQuestionIndex) || 0;
    const q = qs[idx] || null;
    const myAnswers = getData(KEYS.QUIZ_ANSWERS, []).filter(
      (a) => a.quizId === activeQuizId && matchesStudentId(a, currentUser)
    );
    const myAnswer = q ? myAnswers.find((a) => a.questionId === q.id) || null : null;
    const myTotalScore = myAnswers.reduce((s, a) => s + (Number(a.pointsAwarded) || 0), 0);

    liveStateData = {
      quiz,
      totalQuestions: qs.length,
      question: q
        ? {
            id: q.id,
            order: q.order,
            question: q.question,
            optionA: q.optionA,
            optionB: q.optionB,
            optionC: q.optionC,
            optionD: q.optionD,
            correctAnswer: quiz.liveState === 'reveal' ? q.correctAnswer : undefined,
            explanation: quiz.liveState === 'reveal' ? q.explanation : undefined
          }
        : null,
      myAnswer,
      myTotalScore,
      topThree: [],
      overallLeaderboard: []
    };
  }

  async function handleSelectOption(optionKey) {
    if (submittingAnswer || !liveStateData || !liveStateData.question) return;
    const quiz = liveStateData.quiz;
    if (quiz.liveState !== 'question') return;
    if (liveStateData.myAnswer) return;

    const nowServer = Date.now() + serverOffsetMs;
    const endsMs = quiz.questionEndsAt ? new Date(quiz.questionEndsAt).getTime() : nowServer + 10000;
    if (nowServer > endsMs) {
      showToast('Time expired! Answer is locked.', 'warning');
      return;
    }

    const startMs = quiz.questionStartedAt ? new Date(quiz.questionStartedAt).getTime() : nowServer;
    const elapsedMs = Math.max(50, Math.round(nowServer - startMs));

    submittingAnswer = true;
    try {
      const rpcAns = await callRpc('submit_quiz_answer', {
        p_quiz_id: quiz.id,
        p_question_id: liveStateData.question.id,
        p_selected_option: optionKey,
        p_client_elapsed_ms: elapsedMs
      });

      if (rpcAns && rpcAns.id) {
        liveStateData.myAnswer = rpcAns;
      } else {
        const ans = {
          id: generateId('QA'),
          quizId: quiz.id,
          questionId: liveStateData.question.id,
          studentId: currentUser.id,
          studentName: currentUser.name,
          selectedOption: optionKey,
          responseTimeMs: elapsedMs,
          submittedAt: new Date().toISOString(),
          pointsAwarded: 0
        };
        const all = getData(KEYS.QUIZ_ANSWERS, []);
        saveData(KEYS.QUIZ_ANSWERS, [...all, ans]);
        liveStateData.myAnswer = ans;
      }
      lastRenderedKey = '';
      renderStudentStage();
    } finally {
      submittingAnswer = false;
    }
  }

  function renderTopThreeCards(topThree) {
    if (!topThree || topThree.length === 0) {
      return '<p class="text-xs text-slate-400 text-center py-3">Top 3 leaderboard will appear once correct answers are scored.</p>';
    }
    const styles = [
      'bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-500/40',
      'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-600',
      'bg-orange-50 dark:bg-orange-500/15 border-orange-300 dark:border-orange-500/40'
    ];
    return `
      <div class="grid sm:grid-cols-3 gap-3 quiz-podium-celebrate">
        ${topThree
          .map(
            (item, i) => `
          <div class="p-3.5 rounded-xl border ${styles[i] || styles[2]} text-center space-y-1">
            <div class="text-[10px] font-extrabold uppercase tracking-wider text-indigo-600 dark:text-indigo-300">#${item.rank || i + 1} Fastest</div>
            <div class="font-display font-bold text-sm text-slate-900 dark:text-white truncate">${escapeHtml(item.userName)}</div>
            <div class="text-xs font-mono text-slate-500">${((Number(item.responseTimeMs) || 0) / 1000).toFixed(2)}s • <strong class="text-indigo-600 dark:text-indigo-400">+${item.pointsAwarded} pts</strong></div>
          </div>
        `
          )
          .join('')}
      </div>
    `;
  }

  function renderStudentStage() {
    const stage = document.getElementById('student-live-stage');
    if (!stage || !activeQuizId) return;

    if (!liveStateData || !liveStateData.quiz) {
      stage.innerHTML = '<div class="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-sm text-slate-500">Loading live quiz session...</div>';
      return;
    }

    const { quiz, totalQuestions, question, myAnswer, myTotalScore, topThree, overallLeaderboard } = liveStateData;
    const state = quiz.liveState || 'lobby';
    const qIndex = Number(quiz.currentQuestionIndex) || 0;
    const nowServer = Date.now() + serverOffsetMs;

    let renderKey = `${quiz.id}:${state}:${qIndex}:${myAnswer ? myAnswer.selectedOption : 'none'}`;

    if (state === 'lobby') {
      if (lastRenderedKey === renderKey) return;
      lastRenderedKey = renderKey;
      stage.innerHTML = `
        <div class="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs text-center space-y-5">
          <div class="flex justify-between items-center">
            <span class="px-3 py-1 rounded-full bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-xs font-bold">WAITING LOBBY</span>
            <button type="button" id="btn-exit-live-quiz" class="text-xs font-semibold text-slate-500 hover:text-rose-600">← Leave Lobby</button>
          </div>
          <div class="w-16 h-16 rounded-2xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto animate-pulse">
            <i data-lucide="hourglass" class="w-8 h-8"></i>
          </div>
          <div class="space-y-1.5">
            <h3 class="font-display font-extrabold text-2xl text-slate-900 dark:text-white">${escapeHtml(quiz.title)}</h3>
            <p class="text-sm text-slate-500 dark:text-slate-400">You're in! Waiting for the instructor to click <strong>Start Exam</strong>...</p>
          </div>
          <div class="inline-flex items-center gap-4 px-4 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300">
            <span>${totalQuestions} Questions</span>
            <span>•</span>
            <span>${Number(quiz.secondsPerQuestion) || 10}s / Question</span>
            <span>•</span>
            <span>1st Place: 1000 pts</span>
          </div>
        </div>
      `;
    } else if (state === 'countdown') {
      const startMs = quiz.countdownStartedAt ? new Date(quiz.countdownStartedAt).getTime() : nowServer;
      const countVal = Math.max(1, 3 - Math.floor((nowServer - startMs) / 1000));
      renderKey += `:${countVal}`;
      if (lastRenderedKey === renderKey) return;
      lastRenderedKey = renderKey;
      stage.innerHTML = `
        <div class="p-12 rounded-2xl bg-gradient-to-br from-indigo-600 to-violet-700 text-white text-center space-y-4 shadow-xl">
          <div class="text-xs font-bold uppercase tracking-widest text-indigo-100">Get Ready!</div>
          <div class="quiz-countdown-pop font-display font-extrabold text-7xl sm:text-8xl">${countVal}</div>
          <p class="text-sm text-indigo-100">First question is about to appear...</p>
        </div>
      `;
    } else if (state === 'question' && question) {
      const endsMs = quiz.questionEndsAt ? new Date(quiz.questionEndsAt).getTime() : nowServer + 10000;
      const remainingSec = Math.max(0, Math.ceil((endsMs - nowServer) / 1000));
      const totalSec = Number(quiz.secondsPerQuestion) || 10;
      const pct = Math.max(0, Math.min(100, (remainingSec / totalSec) * 100));
      const isLocked = Boolean(myAnswer) || remainingSec <= 0;
      renderKey += `:${remainingSec}:${isLocked}`;
      if (lastRenderedKey === renderKey) return;
      lastRenderedKey = renderKey;

      const isUrgent = remainingSec <= 3 && !isLocked;

      stage.innerHTML = `
        <div class="p-6 sm:p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-6 quiz-question-enter">
          <div class="flex items-center justify-between gap-3">
            <span class="px-3 py-1 rounded-full bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-xs font-bold">Question ${qIndex + 1} of ${totalQuestions}</span>
            <div class="flex items-center gap-3">
              <span class="text-xs font-semibold text-slate-500">Your Score: <strong class="text-indigo-600 dark:text-indigo-400">${myTotalScore || 0}</strong></span>
              <span class="px-3.5 py-1 rounded-full font-display font-extrabold text-base ${isUrgent ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300 quiz-timer-urgent' : 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200'}">${remainingSec}s</span>
            </div>
          </div>

          <div class="w-full h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div class="h-full transition-all duration-300 ${isUrgent ? 'bg-rose-500' : 'bg-indigo-600'}" style="width: ${pct}%"></div>
          </div>

          <h3 class="font-display font-bold text-xl sm:text-2xl text-slate-900 dark:text-white leading-snug">${escapeHtml(question.question)}</h3>

          <div class="grid sm:grid-cols-2 gap-3.5">
            ${['A', 'B', 'C', 'D']
              .map((k) => {
                const selected = myAnswer?.selectedOption === k;
                return `
                  <button type="button" data-option="${k}" ${isLocked ? 'disabled' : ''} class="quiz-option-btn text-left p-4 rounded-2xl border-2 transition ${
                    selected
                      ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-500/20 text-indigo-900 dark:text-white ring-2 ring-indigo-500/30'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 hover:border-indigo-400 hover:bg-indigo-50/40 dark:hover:bg-indigo-500/10'
                  } disabled:cursor-not-allowed">
                    <div class="flex items-center gap-3">
                      <span class="w-8 h-8 rounded-xl ${selected ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700'} font-display font-bold text-sm flex items-center justify-center shrink-0">${k}</span>
                      <span class="font-semibold text-sm">${escapeHtml(question['option' + k])}</span>
                    </div>
                  </button>
                `;
              })
              .join('')}
          </div>

          <div class="text-center text-xs font-semibold ${myAnswer ? 'text-emerald-600 dark:text-emerald-400' : remainingSec <= 0 ? 'text-rose-500' : 'text-slate-400'}">
            ${
              myAnswer
                ? `Answer locked (${escapeHtml(myAnswer.selectedOption)}) in ${((Number(myAnswer.responseTimeMs) || 0) / 1000).toFixed(2)}s! Waiting for timer to reveal answer...`
                : remainingSec <= 0
                  ? 'Time expired! Waiting for answer reveal...'
                  : 'Select one option before the timer ends. Answers lock immediately.'
            }
          </div>
        </div>
      `;
    } else if (state === 'reveal' && question) {
      if (lastRenderedKey === renderKey) return;
      lastRenderedKey = renderKey;
      const isCorrect = myAnswer && myAnswer.selectedOption === question.correctAnswer;
      const pts = Number(myAnswer?.pointsAwarded) || 0;

      stage.innerHTML = `
        <div class="p-6 sm:p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-6">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <span class="px-3 py-1 rounded-full ${isCorrect ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300' : 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'} text-xs font-bold">
              ${myAnswer ? (isCorrect ? `Correct! +${pts} pts` : `Incorrect (+${pts} pts)`) : 'No Answer Submitted (+0 pts)'}
            </span>
            <span class="text-xs font-bold text-slate-600 dark:text-slate-300">Total Score: <strong class="text-indigo-600 dark:text-indigo-400">${myTotalScore || 0} pts</strong></span>
          </div>

          <div class="grid sm:grid-cols-2 gap-3">
            ${['A', 'B', 'C', 'D']
              .map((k) => {
                const correctOpt = k === question.correctAnswer;
                const picked = myAnswer?.selectedOption === k;
                return `
                  <div class="p-3.5 rounded-xl border-2 text-sm ${
                    correctOpt
                      ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-900 dark:text-emerald-100 font-semibold quiz-reveal-correct'
                      : picked
                        ? 'border-rose-400 bg-rose-50 dark:bg-rose-500/10 text-rose-800 dark:text-rose-200'
                        : 'border-slate-200 dark:border-slate-800 opacity-60'
                  }">
                    <strong>${k}.</strong> ${escapeHtml(question['option' + k])}
                    ${correctOpt ? ' <span class="ml-1 text-xs font-bold">(Correct)</span>' : ''}
                  </div>
                `;
              })
              .join('')}
          </div>

          <div class="space-y-2">
            <h4 class="font-display font-bold text-sm text-slate-900 dark:text-white">Fastest Top 3 This Question</h4>
            ${renderTopThreeCards(topThree)}
          </div>
        </div>
      `;
    } else if (state === 'finished') {
      if (lastRenderedKey === renderKey) return;
      lastRenderedKey = renderKey;
      stage.innerHTML = `
        <div class="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-6 text-center">
          <div class="w-16 h-16 rounded-2xl bg-amber-100 dark:bg-amber-500/20 text-amber-600 flex items-center justify-center mx-auto quiz-podium-celebrate">
            <i data-lucide="trophy" class="w-8 h-8"></i>
          </div>
          <div>
            <h3 class="font-display font-extrabold text-2xl text-slate-900 dark:text-white">Quiz Complete!</h3>
            <p class="text-sm text-slate-500 mt-1">Your Final Score: <strong class="text-indigo-600 dark:text-indigo-400 text-lg">${myTotalScore || 0} pts</strong></p>
          </div>
          ${
            overallLeaderboard && overallLeaderboard.length > 0
              ? `<div class="max-w-md mx-auto text-left divide-y divide-slate-100 dark:divide-slate-800">
                  ${overallLeaderboard
                    .slice(0, 5)
                    .map(
                      (row, i) => `
                    <div class="py-2.5 flex items-center justify-between text-sm">
                      <span class="font-semibold">${i + 1}. ${escapeHtml(row.userName)}</span>
                      <span class="font-bold text-indigo-600 dark:text-indigo-400">${row.total_points} pts</span>
                    </div>
                  `
                    )
                    .join('')}
                </div>`
              : ''
          }
          <button type="button" id="btn-exit-live-quiz" class="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition">
            Back to All Quizzes
          </button>
        </div>
      `;
    }

    if (global.lucide) global.lucide.createIcons({ nodes: [stage] });
  }

  function renderQuizzesList() {
    const grid = document.getElementById('student-quizzes-grid');
    const countEl = document.getElementById('student-quiz-count');
    if (!grid) return;

    const quizzes = getData(KEYS.QUIZZES, []).filter((q) => q.status === 'Published');
    if (countEl) countEl.textContent = `${quizzes.length} published`;

    if (quizzes.length === 0) {
      grid.innerHTML = `
        <div class="col-span-full p-10 rounded-2xl bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 text-center text-sm text-slate-500">
          No live quizzes published yet. Ask your instructor for a quiz code!
        </div>
      `;
      return;
    }

    grid.innerHTML = quizzes
      .map((q) => {
        const enrolled = isEnrolledInQuiz(q.id);
        const state = q.liveState || 'lobby';
        return `
          <div class="saas-card p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4">
            <div class="space-y-2">
              <div class="flex items-center justify-between gap-2">
                <span class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">${escapeHtml(q.subject || 'Quiz')}</span>
                <span class="text-[11px] font-semibold ${enrolled ? 'text-emerald-600' : 'text-slate-400'}">${enrolled ? 'Enrolled' : 'Not Enrolled'}</span>
              </div>
              <h4 class="font-display font-bold text-base text-slate-900 dark:text-white">${escapeHtml(q.title)}</h4>
              <p class="text-xs text-slate-500 dark:text-slate-400">${Number(q.secondsPerQuestion) || 10}s / question • State: ${escapeHtml(state)}</p>
            </div>
            <div>
              ${
                enrolled
                  ? `<button type="button" data-enter-quiz="${escapeHtml(q.id)}" class="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition">Enter Live Quiz</button>`
                  : `<button type="button" data-join-code="${escapeHtml(q.enrollmentCode || '')}" class="w-full py-2.5 rounded-xl border border-indigo-300 dark:border-indigo-500/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/10 text-xs font-semibold transition">Enroll & Join</button>`
              }
            </div>
          </div>
        `;
      })
      .join('');
  }

  function init() {
    currentUser = requireStudentAuth('login.html');
    if (!currentUser) return;

    renderPortalShell({
      role: 'student',
      activePage: 'quizzes',
      pageTitle: 'Live Quizzes',
      pageSubtitle: 'Join with an enrollment code and compete on the real-time speed leaderboard',
      basePrefix: '../'
    });

    renderQuizzesList();

    if (activeQuizId) {
      enterLiveQuiz(activeQuizId);
    }

    document.getElementById('quiz-enroll-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      enrollInQuizByCode(document.getElementById('quiz-code-input')?.value);
    });

    document.getElementById('student-quizzes-grid')?.addEventListener('click', (e) => {
      const enterBtn = e.target.closest('[data-enter-quiz]');
      if (enterBtn) return enterLiveQuiz(enterBtn.getAttribute('data-enter-quiz'));

      const joinBtn = e.target.closest('[data-join-code]');
      if (joinBtn) return enrollInQuizByCode(joinBtn.getAttribute('data-join-code'));
    });

    document.getElementById('student-live-stage')?.addEventListener('click', (e) => {
      const exitBtn = e.target.closest('#btn-exit-live-quiz');
      if (exitBtn) return exitLiveQuiz();

      const optBtn = e.target.closest('button[data-option]');
      if (optBtn) return handleSelectOption(optBtn.getAttribute('data-option'));
    });

    tickTimer = setInterval(() => {
      if (activeQuizId && liveStateData) {
        renderStudentStage();
      }
    }, 300);

    pollTimer = setInterval(async () => {
      if (activeQuizId) {
        await syncLiveState();
        renderStudentStage();
      } else if (typeof refreshCollection === 'function') {
        await refreshCollection(KEYS.QUIZZES);
        renderQuizzesList();
      }
    }, 1000);

    window.addEventListener('cloudsync', async () => {
      if (activeQuizId) {
        await syncLiveState();
        renderStudentStage();
      } else {
        renderQuizzesList();
      }
    });

    window.addEventListener('beforeunload', () => {
      clearInterval(tickTimer);
      clearInterval(pollTimer);
    });
  }

  global.StorageManager.onReady(init);
})(window);
