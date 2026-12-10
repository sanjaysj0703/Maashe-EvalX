(function (global) {
  'use strict';

  const { KEYS, getData, saveData, callRpc, refreshCollection, logActivity } = global.StorageManager;
  const { requireAdminAuth, renderPortalShell, escapeHtml, showToast } = global.AuthUI;

  const urlParams = new URLSearchParams(window.location.search);
  let activeQuizId = urlParams.get('quizId') || '';

  let tickTimer = null;
  let pollTimer = null;
  let lastRevealResult = null;
  let autoRevealing = false;
  let autoAdvancing = false;

  function getQuiz() {
    const quizzes = getData(KEYS.QUIZZES, []);
    if (!activeQuizId && quizzes.length > 0) {
      activeQuizId = quizzes[0].id;
    }
    return quizzes.find((q) => q.id === activeQuizId) || null;
  }

  function updateQuizLocal(patch) {
    const quizzes = getData(KEYS.QUIZZES, []);
    const updated = quizzes.map((q) => (q.id === activeQuizId ? { ...q, ...patch } : q));
    saveData(KEYS.QUIZZES, updated);
  }

  function getQuizQuestions() {
    return getData(KEYS.QUIZ_QUESTIONS, [])
      .filter((q) => q.quizId === activeQuizId)
      .sort((a, b) => (a.order || 0) - (b.order || 0));
  }

  function getQuizEnrollments() {
    return getData(KEYS.QUIZ_ENROLLMENTS, []).filter((e) => e.quizId === activeQuizId);
  }

  function getScoringRules(quiz) {
    return (
      quiz?.scoringRules || {
        firstPlacePoints: 1000,
        secondPlacePoints: 800,
        thirdPlacePoints: 600,
        otherCorrectPoints: 400,
        incorrectPoints: 0
      }
    );
  }

  function formatMs(ms) {
    const val = Math.max(0, Number(ms) || 0);
    return `${(val / 1000).toFixed(2)}s`;
  }

  function computeLocalReveal(quiz, question) {
    const rules = getScoringRules(quiz);
    const answers = getData(KEYS.QUIZ_ANSWERS, []).filter(
      (a) => a.quizId === quiz.id && a.questionId === question.id
    );
    const correctSorted = answers
      .filter((a) => a.selectedOption === question.correctAnswer)
      .sort((a, b) => (a.responseTimeMs || 0) - (b.responseTimeMs || 0));

    const scoredMap = {};
    correctSorted.forEach((a, idx) => {
      const pts =
        idx === 0
          ? rules.firstPlacePoints
          : idx === 1
            ? rules.secondPlacePoints
            : idx === 2
              ? rules.thirdPlacePoints
              : rules.otherCorrectPoints;
      scoredMap[a.id] = { pts, isCorrect: true, rank: idx + 1 };
    });

    const allAnswers = getData(KEYS.QUIZ_ANSWERS, []).map((a) => {
      if (a.quizId !== quiz.id || a.questionId !== question.id) return a;
      if (scoredMap[a.id]) {
        return { ...a, isCorrect: true, pointsAwarded: scoredMap[a.id].pts, rank: scoredMap[a.id].rank };
      }
      return { ...a, isCorrect: false, pointsAwarded: rules.incorrectPoints, rank: null };
    });
    saveData(KEYS.QUIZ_ANSWERS, allAnswers);

    const topThree = correctSorted.slice(0, 3).map((a, idx) => ({
      rank: idx + 1,
      userId: a.studentId,
      userName: a.studentName || 'Student',
      responseTimeMs: a.responseTimeMs || 0,
      pointsAwarded: scoredMap[a.id].pts
    }));

    const totals = {};
    allAnswers
      .filter((a) => a.quizId === quiz.id)
      .forEach((a) => {
        if (!totals[a.studentId]) {
          totals[a.studentId] = { userId: a.studentId, userName: a.studentName || 'Student', total_points: 0, total_ms: 0, count: 0 };
        }
        totals[a.studentId].total_points += Number(a.pointsAwarded) || 0;
        totals[a.studentId].total_ms += Number(a.responseTimeMs) || 0;
        totals[a.studentId].count += 1;
      });

    const overallLeaderboard = Object.values(totals)
      .map((t) => ({
        userId: t.userId,
        userName: t.userName,
        total_points: t.total_points,
        avg_ms: t.count ? Math.round(t.total_ms / t.count) : 0
      }))
      .sort((a, b) => b.total_points - a.total_points || a.avg_ms - b.avg_ms);

    return {
      quiz: { ...quiz, liveState: 'reveal' },
      correctAnswer: question.correctAnswer,
      explanation: question.explanation || '',
      topThree,
      overallLeaderboard
    };
  }

  async function handleStartExam() {
    const quiz = getQuiz();
    const qs = getQuizQuestions();
    if (!quiz) return;
    if (qs.length === 0) {
      showToast('Add at least one question before starting the live quiz.', 'error');
      return;
    }

    lastRevealResult = null;
    autoAdvancing = false;
    autoRevealing = false;

    const res = await callRpc('start_live_quiz', { p_quiz_id: quiz.id });
    if (res && res.id) {
      updateQuizLocal(res);
    } else {
      updateQuizLocal({
        status: 'Published',
        liveState: 'countdown',
        currentQuestionIndex: 0,
        countdownStartedAt: new Date().toISOString()
      });
    }
    logActivity('quiz', `Started live quiz "${quiz.title}"`, 'Admin');
    showToast('3-2-1 Countdown started for all enrolled participants!', 'success');
    renderStage();
  }

  async function handleAdvanceQuestion(index) {
    if (autoAdvancing) return;
    autoAdvancing = true;
    try {
      const quiz = getQuiz();
      if (!quiz) return;
      lastRevealResult = null;
      autoRevealing = false;

      const res = await callRpc('advance_quiz_question', {
        p_quiz_id: quiz.id,
        p_question_index: index
      });
      if (res && res.id) {
        updateQuizLocal(res);
      } else {
        const now = Date.now();
        const sec = Number(quiz.secondsPerQuestion) || 10;
        updateQuizLocal({
          liveState: 'question',
          currentQuestionIndex: index,
          questionStartedAt: new Date(now).toISOString(),
          questionEndsAt: new Date(now + sec * 1000).toISOString()
        });
      }
      renderStage();
    } finally {
      autoAdvancing = false;
    }
  }

  async function handleRevealQuestion() {
    if (autoRevealing) return;
    autoRevealing = true;
    try {
      const quiz = getQuiz();
      const qs = getQuizQuestions();
      if (!quiz) return;
      const currentQ = qs[quiz.currentQuestionIndex || 0];
      if (!currentQ) return;

      const res = await callRpc('reveal_quiz_question', { p_quiz_id: quiz.id });
      if (res && res.quiz) {
        lastRevealResult = res;
        updateQuizLocal(res.quiz);
      } else {
        lastRevealResult = computeLocalReveal(quiz, currentQ);
        updateQuizLocal(lastRevealResult.quiz);
      }
      renderStage();
    } finally {
      autoRevealing = false;
    }
  }

  async function handleFinishQuiz() {
    const quiz = getQuiz();
    if (!quiz) return;
    const res = await callRpc('finish_live_quiz', { p_quiz_id: quiz.id });
    if (res && res.id) {
      updateQuizLocal(res);
    } else {
      updateQuizLocal({ liveState: 'finished' });
    }
    logActivity('quiz', `Finished live quiz "${quiz.title}"`, 'Admin');
    showToast('Live quiz finished! Final standings published.', 'success');
    renderStage();
  }

  function handleResetLobby() {
    const quiz = getQuiz();
    if (!quiz) return;
    lastRevealResult = null;
    updateQuizLocal({
      liveState: 'lobby',
      currentQuestionIndex: 0,
      countdownStartedAt: null,
      questionStartedAt: null,
      questionEndsAt: null
    });
    showToast('Quiz reset to Lobby.', 'info');
    renderStage();
  }

  function renderPodiumHtml(topThree) {
    if (!topThree || topThree.length === 0) {
      return '<div class="p-6 rounded-xl bg-slate-50 dark:bg-slate-800/50 text-center text-xs text-slate-500">No correct answers recorded for this question.</div>';
    }
    const medals = [
      { bg: 'bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-500/40', badge: 'bg-amber-500 text-white', label: '1st Place' },
      { bg: 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-600', badge: 'bg-slate-500 text-white', label: '2nd Place' },
      { bg: 'bg-orange-50 dark:bg-orange-500/15 border-orange-300 dark:border-orange-500/40', badge: 'bg-orange-500 text-white', label: '3rd Place' }
    ];
    return `
      <div class="grid sm:grid-cols-3 gap-3 quiz-podium-celebrate">
        ${topThree
          .map((item, idx) => {
            const style = medals[idx] || medals[2];
            return `
              <div class="p-4 rounded-2xl border ${style.bg} flex flex-col justify-between gap-2">
                <div class="flex items-center justify-between">
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${style.badge}">${style.label}</span>
                  <span class="font-mono text-xs font-semibold text-slate-500 dark:text-slate-300">${formatMs(item.responseTimeMs)}</span>
                </div>
                <div class="font-display font-bold text-sm text-slate-900 dark:text-white truncate">${escapeHtml(item.userName)}</div>
                <div class="font-display font-extrabold text-lg text-indigo-600 dark:text-indigo-400">+${Number(item.pointsAwarded) || 0} pts</div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  function renderSidebarPanels(quiz) {
    const enrollments = getQuizEnrollments();
    const users = getData(KEYS.USERS, []);
    const rules = getScoringRules(quiz);

    const rulesEl = document.getElementById('live-scoring-rules');
    if (rulesEl) {
      rulesEl.innerHTML = `
        <div class="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800"><span class="font-semibold text-amber-600">1st Fastest Correct</span><span class="font-bold">${rules.firstPlacePoints} pts</span></div>
        <div class="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800"><span class="font-semibold text-slate-600 dark:text-slate-300">2nd Fastest Correct</span><span class="font-bold">${rules.secondPlacePoints} pts</span></div>
        <div class="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800"><span class="font-semibold text-orange-600">3rd Fastest Correct</span><span class="font-bold">${rules.thirdPlacePoints} pts</span></div>
        <div class="flex justify-between py-1.5 border-b border-slate-100 dark:border-slate-800"><span class="text-emerald-600 font-medium">Other Correct Answers</span><span class="font-bold">${rules.otherCorrectPoints} pts</span></div>
        <div class="flex justify-between py-1.5"><span class="text-rose-500 font-medium">Incorrect / Timeout</span><span class="font-bold">${rules.incorrectPoints} pts</span></div>
      `;
    }

    const countEl = document.getElementById('live-enrolled-count');
    if (countEl) countEl.textContent = String(enrollments.length);

    const listEl = document.getElementById('live-enrolled-list');
    if (listEl) {
      if (enrollments.length === 0) {
        listEl.innerHTML = '<p class="text-slate-400 py-4 text-center">Waiting for students to join with the code...</p>';
      } else {
        listEl.innerHTML = enrollments
          .map((e, i) => {
            const u = users.find((x) => x.id === e.studentId || x.email === e.studentEmail);
            return `
              <div class="py-2 flex items-center justify-between gap-2">
                <span class="font-semibold text-slate-800 dark:text-slate-200 truncate">${i + 1}. ${escapeHtml(e.studentName || u?.name || 'Student')}</span>
                <span class="text-[11px] text-slate-400 shrink-0">Joined</span>
              </div>
            `;
          })
          .join('');
      }
    }
  }

  function renderStage() {
    const quiz = getQuiz();
    const stage = document.getElementById('live-admin-stage');
    if (!stage) return;

    if (!quiz) {
      stage.innerHTML = `
        <div class="p-10 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-3">
          <h3 class="font-display font-bold text-lg">No Quiz Selected</h3>
          <a href="quizzes.html" class="inline-flex px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold">Go to Live Quizzes</a>
        </div>
      `;
      return;
    }

    const qs = getQuizQuestions();
    const enrollments = getQuizEnrollments();
    const state = quiz.liveState || 'lobby';
    const qIndex = Number(quiz.currentQuestionIndex) || 0;
    const currentQ = qs[qIndex];

    document.getElementById('live-quiz-title').textContent = quiz.title;
    document.getElementById('live-quiz-meta').textContent = `${quiz.subject || 'General'} • ${qs.length} Questions • ${Number(quiz.secondsPerQuestion) || 10}s per question`;
    document.getElementById('live-quiz-code').textContent = quiz.enrollmentCode || '—';
    const secInput = document.getElementById('live-seconds-input');
    if (secInput && document.activeElement !== secInput) {
      secInput.value = Number(quiz.secondsPerQuestion) || 10;
    }

    const pill = document.getElementById('live-quiz-status-pill');
    if (pill) {
      pill.textContent = state.toUpperCase();
    }

    renderSidebarPanels(quiz);

    if (state === 'lobby') {
      stage.innerHTML = `
        <div class="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs text-center space-y-6">
          <div class="w-16 h-16 rounded-2xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto">
            <i data-lucide="radio" class="w-8 h-8"></i>
          </div>
          <div class="space-y-2">
            <h3 class="font-display font-extrabold text-2xl text-slate-900 dark:text-white">Ready to Launch Live Quiz</h3>
            <p class="text-sm text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
              Share enrollment code <strong class="font-mono text-indigo-600 dark:text-indigo-400">${escapeHtml(quiz.enrollmentCode)}</strong> with students.
              When you click <strong>Start Exam</strong>, all enrolled students see a synchronized <strong>3, 2, 1</strong> countdown before Question 1.
            </p>
          </div>
          <div class="flex flex-wrap items-center justify-center gap-3">
            <button type="button" id="btn-admin-start-exam" ${qs.length === 0 ? 'disabled' : ''} class="inline-flex items-center gap-2 px-7 py-3.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white font-display font-bold text-base shadow-lg shadow-indigo-600/25 transition">
              <i data-lucide="play" class="w-5 h-5"></i> Start Exam (${enrollments.length} Enrolled)
            </button>
            <a href="questions.html?mode=quiz&quizId=${encodeURIComponent(quiz.id)}" class="px-5 py-3.5 rounded-2xl border border-slate-300 dark:border-slate-700 text-sm font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition">
              Edit Questions (${qs.length})
            </a>
          </div>
        </div>
      `;
    } else if (state === 'countdown') {
      const startMs = quiz.countdownStartedAt ? new Date(quiz.countdownStartedAt).getTime() : Date.now();
      const elapsedSec = Math.floor((Date.now() - startMs) / 1000);
      const countVal = Math.max(0, 3 - elapsedSec);
      if (countVal <= 0) {
        handleAdvanceQuestion(0);
      }
      stage.innerHTML = `
        <div class="p-12 rounded-2xl bg-gradient-to-br from-indigo-600 to-violet-700 text-white text-center space-y-4 shadow-xl">
          <div class="text-xs font-bold uppercase tracking-widest text-indigo-100">Starting Synchronized Quiz</div>
          <div key="${countVal}" class="quiz-countdown-pop font-display font-extrabold text-7xl sm:text-8xl">${countVal > 0 ? countVal : 'GO!'}</div>
          <p class="text-sm text-indigo-100">Students are seeing the countdown now...</p>
        </div>
      `;
    } else if (state === 'question' && currentQ) {
      const endsMs = quiz.questionEndsAt ? new Date(quiz.questionEndsAt).getTime() : Date.now() + (Number(quiz.secondsPerQuestion) || 10) * 1000;
      const remainingSec = Math.max(0, Math.ceil((endsMs - Date.now()) / 1000));
      const totalSec = Number(quiz.secondsPerQuestion) || 10;
      const pct = Math.max(0, Math.min(100, (remainingSec / totalSec) * 100));
      const answerCount = getData(KEYS.QUIZ_ANSWERS, []).filter(
        (a) => a.quizId === quiz.id && a.questionId === currentQ.id
      ).length;

      if (remainingSec <= 0) {
        handleRevealQuestion();
      }

      stage.innerHTML = `
        <div class="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-5">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <span class="px-3 py-1 rounded-full bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-xs font-bold">Question ${qIndex + 1} of ${qs.length}</span>
            <div class="flex items-center gap-3">
              <span class="text-xs font-semibold text-slate-500">${answerCount} / ${enrollments.length} answered</span>
              <span class="px-3 py-1 rounded-full text-sm font-display font-extrabold ${remainingSec <= 3 ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300 quiz-timer-urgent' : 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200'}">${remainingSec}s</span>
            </div>
          </div>

          <div class="w-full h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div class="h-full transition-all duration-300 ${remainingSec <= 3 ? 'bg-rose-500' : 'bg-indigo-600'}" style="width: ${pct}%"></div>
          </div>

          <h3 class="font-display font-bold text-xl text-slate-900 dark:text-white">${escapeHtml(currentQ.question)}</h3>

          <div class="grid sm:grid-cols-2 gap-3 text-sm">
            ${['A', 'B', 'C', 'D']
              .map((k) => `<div class="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50"><strong>${k}.</strong> ${escapeHtml(currentQ['option' + k])}</div>`)
              .join('')}
          </div>

          <div class="pt-2 flex justify-end">
            <button type="button" id="btn-admin-reveal-now" class="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-sm font-semibold transition">
              Reveal Answer Now
            </button>
          </div>
        </div>
      `;
    } else if (state === 'reveal' && currentQ) {
      const reveal = lastRevealResult || computeLocalReveal(quiz, currentQ);
      const isLast = qIndex + 1 >= qs.length;

      stage.innerHTML = `
        <div class="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-6">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <span class="px-3 py-1 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-bold">Question ${qIndex + 1} Answer Revealed</span>
            <div class="flex items-center gap-2">
              ${
                isLast
                  ? '<button type="button" id="btn-admin-finish-quiz" class="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition">Finish Quiz & Show Final Podium</button>'
                  : `<button type="button" id="btn-admin-next-q" data-next="${qIndex + 1}" class="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition">Next Question (${qIndex + 2}/${qs.length}) →</button>`
              }
            </div>
          </div>

          <div class="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-300 dark:border-emerald-500/40 quiz-reveal-correct">
            <div class="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">Correct Answer</div>
            <div class="font-display font-bold text-base text-emerald-900 dark:text-emerald-100 mt-0.5">
              Option ${escapeHtml(currentQ.correctAnswer)}: ${escapeHtml(currentQ['option' + currentQ.correctAnswer])}
            </div>
            ${currentQ.explanation ? `<p class="text-xs text-emerald-800 dark:text-emerald-200 mt-1">${escapeHtml(currentQ.explanation)}</p>` : ''}
          </div>

          <div class="space-y-3">
            <h4 class="font-display font-bold text-sm text-slate-900 dark:text-white">Question ${qIndex + 1} Top 3 Fastest Correct Students</h4>
            ${renderPodiumHtml(reveal.topThree)}
          </div>
        </div>
      `;
    } else if (state === 'finished') {
      const allAnswers = getData(KEYS.QUIZ_ANSWERS, []).filter((a) => a.quizId === quiz.id);
      const totals = {};
      allAnswers.forEach((a) => {
        if (!totals[a.studentId]) {
          totals[a.studentId] = { name: a.studentName || 'Student', points: 0 };
        }
        totals[a.studentId].points += Number(a.pointsAwarded) || 0;
      });
      const ranked = Object.values(totals).sort((a, b) => b.points - a.points);

      stage.innerHTML = `
        <div class="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-6">
          <div class="text-center space-y-2">
            <div class="w-14 h-14 rounded-2xl bg-amber-100 dark:bg-amber-500/20 text-amber-600 flex items-center justify-center mx-auto">
              <i data-lucide="trophy" class="w-7 h-7"></i>
            </div>
            <h3 class="font-display font-extrabold text-2xl text-slate-900 dark:text-white">Quiz Completed!</h3>
            <p class="text-sm text-slate-500">Final cumulative standings across all ${qs.length} questions.</p>
          </div>

          <div class="divide-y divide-slate-100 dark:divide-slate-800">
            ${
              ranked.length === 0
                ? '<p class="text-center text-sm text-slate-400 py-4">No answers submitted.</p>'
                : ranked
                    .slice(0, 10)
                    .map(
                      (r, i) => `
                  <div class="py-3 flex items-center justify-between text-sm">
                    <div class="flex items-center gap-3">
                      <span class="w-7 h-7 rounded-full ${i === 0 ? 'bg-amber-500 text-white' : i === 1 ? 'bg-slate-400 text-white' : i === 2 ? 'bg-orange-500 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'} font-bold text-xs flex items-center justify-center">${i + 1}</span>
                      <span class="font-semibold text-slate-900 dark:text-white">${escapeHtml(r.name)}</span>
                    </div>
                    <span class="font-display font-bold text-indigo-600 dark:text-indigo-400">${r.points} pts</span>
                  </div>
                `
                    )
                    .join('')
            }
          </div>

          <div class="flex justify-center gap-3">
            <button type="button" id="btn-admin-reset-lobby" class="px-5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition">Reset to Lobby</button>
            <a href="quizzes.html" class="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition">Back to Quizzes</a>
          </div>
        </div>
      `;
    }

    if (global.lucide) global.lucide.createIcons({ nodes: [stage] });
  }

  function init() {
    if (!requireAdminAuth('login.html')) return;

    renderPortalShell({
      role: 'admin',
      activePage: 'quizzes',
      pageTitle: 'Live Quiz Controller',
      pageSubtitle: 'Synchronized 3-2-1 countdown, real-time timer, and Top 3 speed leaderboard',
      basePrefix: '../'
    });

    renderStage();

    document.getElementById('live-admin-stage')?.addEventListener('click', (e) => {
      const startBtn = e.target.closest('#btn-admin-start-exam');
      if (startBtn) return handleStartExam();

      const revealBtn = e.target.closest('#btn-admin-reveal-now');
      if (revealBtn) return handleRevealQuestion();

      const nextBtn = e.target.closest('#btn-admin-next-q');
      if (nextBtn) return handleAdvanceQuestion(Number(nextBtn.getAttribute('data-next')) || 0);

      const finishBtn = e.target.closest('#btn-admin-finish-quiz');
      if (finishBtn) return handleFinishQuiz();

      const resetBtn = e.target.closest('#btn-admin-reset-lobby');
      if (resetBtn) return handleResetLobby();
    });

    document.getElementById('btn-copy-live-code')?.addEventListener('click', async () => {
      const code = document.getElementById('live-quiz-code')?.textContent;
      if (code && code !== '—' && navigator.clipboard) {
        await navigator.clipboard.writeText(code);
        showToast(`Copied code: ${code}`, 'success');
      }
    });

    document.getElementById('btn-save-seconds')?.addEventListener('click', () => {
      const val = Math.max(5, Math.min(120, Number(document.getElementById('live-seconds-input')?.value) || 10));
      updateQuizLocal({ secondsPerQuestion: val });
      showToast(`Question timer updated to ${val} seconds.`, 'success');
      renderStage();
    });

    tickTimer = setInterval(() => {
      const quiz = getQuiz();
      if (quiz && (quiz.liveState === 'countdown' || quiz.liveState === 'question')) {
        renderStage();
      }
    }, 350);

    pollTimer = setInterval(async () => {
      if (typeof refreshCollection === 'function') {
        await refreshCollection(KEYS.QUIZ_ENROLLMENTS);
        await refreshCollection(KEYS.QUIZ_ANSWERS);
      }
    }, 2000);

    window.addEventListener('cloudsync', renderStage);
    window.addEventListener('beforeunload', () => {
      clearInterval(tickTimer);
      clearInterval(pollTimer);
    });
  }

  global.StorageManager.onReady(init);
})(window);
