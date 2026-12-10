/**
 * Dynamic MCQ Question Builder & Excel/CSV Importer
 * ------------------------------------------------------------
 * - Add, Edit, Delete, Duplicate, Reorder, Preview questions
 * - Bulk Add Multiple Questions modal
 * - Excel / CSV import via SheetJS + Excel template download
 */
(function (global) {
  'use strict';

  const { KEYS, getData, saveData, generateId, logActivity } = global.StorageManager;
  const { requireAdminAuth, renderPortalShell, escapeHtml, showToast, showConfirm } = global.AuthUI;

  const urlParams = new URLSearchParams(window.location.search);
  const isQuizMode = urlParams.get('mode') === 'quiz' || Boolean(urlParams.get('quizId'));
  const PARENT_STORAGE_KEY = isQuizMode ? KEYS.QUIZZES : KEYS.ASSESSMENTS;
  const QUESTION_STORAGE_KEY = isQuizMode ? KEYS.QUIZ_QUESTIONS : KEYS.QUESTIONS;
  const PARENT_ID_FIELD = isQuizMode ? 'quizId' : 'assessmentId';
  const ITEM_LABEL = isQuizMode ? 'quiz' : 'assessment';

  let activeAssessmentId = '';

  function getSelectedAssessment() {
    const parents = getData(PARENT_STORAGE_KEY, []);
    return parents.find((a) => a.id === activeAssessmentId) || null;
  }

  function getAssessmentQuestions(parentId) {
    return getData(QUESTION_STORAGE_KEY, [])
      .filter((q) => q[PARENT_ID_FIELD] === parentId)
      .sort((a, b) => (a.order || 0) - (b.order || 0));
  }

  function persistReordered(parentId, orderedList) {
    const others = getData(QUESTION_STORAGE_KEY, []).filter((q) => q[PARENT_ID_FIELD] !== parentId);
    const normalized = orderedList.map((q, idx) => ({ ...q, order: idx + 1 }));
    saveData(QUESTION_STORAGE_KEY, [...others, ...normalized]);
  }

  function populateAssessmentSelect() {
    const select = document.getElementById('question-assessment-select');
    if (!select) return;

    const parents = getData(PARENT_STORAGE_KEY, []);
    const paramId = isQuizMode ? urlParams.get('quizId') : urlParams.get('assessmentId');

    if (parents.length === 0) {
      select.innerHTML = `<option value="">No ${isQuizMode ? 'quizzes' : 'assessments'} created yet</option>`;
      activeAssessmentId = '';
      return;
    }

    if (!activeAssessmentId) {
      activeAssessmentId =
        paramId && parents.some((a) => a.id === paramId) ? paramId : parents[0].id;
    }

    select.innerHTML = parents
      .map(
        (a) =>
          `<option value="${escapeHtml(a.id)}" ${a.id === activeAssessmentId ? 'selected' : ''}>${escapeHtml(a.title)} (${escapeHtml(a.status || 'Draft')})</option>`
      )
      .join('');
  }

  function renderQuestionsList() {
    const listEl = document.getElementById('questions-list');
    const metaEl = document.getElementById('question-bank-meta');
    if (!listEl) return;

    const asm = getSelectedAssessment();
    if (!asm) {
      metaEl.innerHTML = `<span class="text-xs text-slate-400">Create a ${ITEM_LABEL} first to manage questions.</span>`;
      listEl.innerHTML = '';
      return;
    }

    const qs = getAssessmentQuestions(asm.id);
    const totalMarks = qs.reduce((s, q) => s + Number(q.marks || asm.marksPerQuestion || 1), 0);

    metaEl.innerHTML = isQuizMode
      ? `
      <div class="flex flex-wrap items-center justify-between gap-3 text-xs">
        <div class="flex flex-wrap items-center gap-2.5">
          <span class="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300 font-semibold">${qs.length} Quiz Questions</span>
          <span class="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300 font-semibold">${Number(asm.secondsPerQuestion) || 10}s per question</span>
          <span class="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 font-semibold">1st Place: ${asm.scoringRules?.firstPlacePoints ?? 1000} pts</span>
        </div>
        <div class="flex items-center gap-2">
          <a href="quizzes.html" class="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition">← Back to Quizzes</a>
          ${qs.length > 0 ? `<a href="live-quiz.html?quizId=${encodeURIComponent(asm.id)}" class="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold transition">Open Live Controller →</a>` : ''}
        </div>
      </div>
    `
      : `
      <div class="flex flex-wrap items-center gap-3 text-xs">
        <span class="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300 font-semibold">${qs.length} Questions in Bank</span>
        <span class="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 font-medium">Target: ${asm.totalQuestions}</span>
        <span class="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 font-semibold">Total Marks: ${totalMarks}</span>
      </div>
    `;

    // Default marks input when adding new question
    const marksInput = document.getElementById('q-marks');
    if (marksInput && !document.getElementById('q-edit-id').value) {
      marksInput.value = asm.marksPerQuestion || 2;
    }

    if (qs.length === 0) {
      listEl.innerHTML = `
        <div class="p-10 rounded-2xl bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 text-center text-sm text-slate-500 dark:text-slate-400">
          No questions in this assessment yet. Use the builder on the left or import from Excel/CSV.
        </div>
      `;
      return;
    }

    listEl.innerHTML = qs
      .map((q, idx) => {
        const opts = [
          { key: 'A', val: q.optionA },
          { key: 'B', val: q.optionB },
          { key: 'C', val: q.optionC },
          { key: 'D', val: q.optionD }
        ];
        return `
          <div class="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-3">
            <div class="flex items-start justify-between gap-3">
              <div class="flex items-start gap-2.5">
                <span class="w-7 h-7 rounded-lg bg-indigo-600 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">${idx + 1}</span>
                <div>
                  <h4 class="font-semibold text-sm text-slate-900 dark:text-white leading-snug">${escapeHtml(q.question)}</h4>
                  <span class="inline-block mt-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">Marks: ${q.marks || asm.marksPerQuestion} • Correct: Option ${escapeHtml(q.correctAnswer)}</span>
                </div>
              </div>
              <div class="flex items-center gap-1 shrink-0">
                <button type="button" data-action="move-up" data-id="${escapeHtml(q.id)}" ${idx === 0 ? 'disabled' : ''} title="Move Up" class="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 disabled:opacity-30 hover:bg-slate-100 dark:hover:bg-slate-800"><i data-lucide="arrow-up" class="w-4 h-4"></i></button>
                <button type="button" data-action="move-down" data-id="${escapeHtml(q.id)}" ${idx === qs.length - 1 ? 'disabled' : ''} title="Move Down" class="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 disabled:opacity-30 hover:bg-slate-100 dark:hover:bg-slate-800"><i data-lucide="arrow-down" class="w-4 h-4"></i></button>
                <button type="button" data-action="preview" data-id="${escapeHtml(q.id)}" title="Preview" class="p-1.5 rounded-lg text-slate-400 hover:text-sky-600 hover:bg-slate-100 dark:hover:bg-slate-800"><i data-lucide="eye" class="w-4 h-4"></i></button>
                <button type="button" data-action="duplicate" data-id="${escapeHtml(q.id)}" title="Duplicate" class="p-1.5 rounded-lg text-slate-400 hover:text-violet-600 hover:bg-slate-100 dark:hover:bg-slate-800"><i data-lucide="copy" class="w-4 h-4"></i></button>
                <button type="button" data-action="edit" data-id="${escapeHtml(q.id)}" title="Edit" class="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-slate-100 dark:hover:bg-slate-800"><i data-lucide="pencil" class="w-4 h-4"></i></button>
                <button type="button" data-action="delete" data-id="${escapeHtml(q.id)}" title="Delete" class="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/15"><i data-lucide="trash-2" class="w-4 h-4"></i></button>
              </div>
            </div>

            <div class="grid sm:grid-cols-2 gap-2 text-xs">
              ${opts
                .map((o) => {
                  const isCorrect = o.key === q.correctAnswer;
                  return `
                    <div class="px-3 py-2 rounded-xl border ${
                      isCorrect
                        ? 'border-emerald-300 dark:border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 font-semibold'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 text-slate-600 dark:text-slate-300'
                    }">
                      <span class="font-bold mr-1">${o.key}.</span> ${escapeHtml(o.val)}
                    </div>
                  `;
                })
                .join('')}
            </div>

            ${
              q.explanation
                ? `<div class="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/50 px-3 py-2 rounded-xl"><strong class="text-slate-700 dark:text-slate-200">Explanation:</strong> ${escapeHtml(q.explanation)}</div>`
                : ''
            }
          </div>
        `;
      })
      .join('');

    if (global.lucide) global.lucide.createIcons({ nodes: [listEl] });
  }

  function resetQuestionForm() {
    const asm = getSelectedAssessment();
    document.getElementById('q-form-title').textContent = 'Add New Question';
    document.getElementById('q-edit-id').value = '';
    document.getElementById('question-form').reset();
    document.getElementById('q-marks').value = asm ? asm.marksPerQuestion : 2;
    document.getElementById('q-cancel-edit').classList.add('hidden');
  }

  function handleSaveQuestion(e) {
    e.preventDefault();
    if (!activeAssessmentId) {
      showToast(`Select or create a ${ITEM_LABEL} first.`, 'error');
      return;
    }

    const editId = document.getElementById('q-edit-id').value;
    const question = document.getElementById('q-text').value.trim();
    const optionA = document.getElementById('q-opt-a').value.trim();
    const optionB = document.getElementById('q-opt-b').value.trim();
    const optionC = document.getElementById('q-opt-c').value.trim();
    const optionD = document.getElementById('q-opt-d').value.trim();
    const correctAnswer = document.getElementById('q-correct').value;
    const marks = Math.max(0.5, Number(document.getElementById('q-marks').value) || 1);
    const explanation = document.getElementById('q-explanation').value.trim();

    if (!question || !optionA || !optionB || !optionC || !optionD) {
      showToast('Question text and all four options are required.', 'error');
      return;
    }

    const allQs = getData(QUESTION_STORAGE_KEY, []);
    if (editId) {
      const updated = allQs.map((q) =>
        q.id === editId
          ? { ...q, question, optionA, optionB, optionC, optionD, correctAnswer, marks, explanation }
          : q
      );
      saveData(QUESTION_STORAGE_KEY, updated);
      showToast('Question updated.', 'success');
    } else {
      const currentOrder = getAssessmentQuestions(activeAssessmentId).length + 1;
      const newQ = {
        id: generateId(isQuizMode ? 'QQ' : 'Q'),
        [PARENT_ID_FIELD]: activeAssessmentId,
        order: currentOrder,
        question,
        optionA,
        optionB,
        optionC,
        optionD,
        correctAnswer,
        marks,
        explanation
      };
      saveData(QUESTION_STORAGE_KEY, [...allQs, newQ]);
      logActivity(isQuizMode ? 'quiz' : 'assessment', `Added question to ${ITEM_LABEL} ${activeAssessmentId}`, 'Admin');
      showToast('Question added to bank.', 'success');
    }

    resetQuestionForm();
    renderQuestionsList();
  }

  /* ----------------------------------------------------------
   * Bulk Add Multiple Questions Modal
   * ---------------------------------------------------------- */
  function createBulkRowHtml(index) {
    return `
      <div class="bulk-q-row p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-3">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold text-indigo-600 dark:text-indigo-400">Question #${index}</span>
          <button type="button" class="remove-bulk-row text-xs text-rose-500 hover:underline">Remove</button>
        </div>
        <input type="text" class="bulk-q-text w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm" placeholder="Enter question prompt..." required />
        <div class="grid sm:grid-cols-2 gap-2">
          <input type="text" class="bulk-opt-a px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" placeholder="Option A" required />
          <input type="text" class="bulk-opt-b px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" placeholder="Option B" required />
          <input type="text" class="bulk-opt-c px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" placeholder="Option C" required />
          <input type="text" class="bulk-opt-d px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" placeholder="Option D" required />
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
          <select class="bulk-correct px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
            <option value="A">Correct: A</option>
            <option value="B">Correct: B</option>
            <option value="C">Correct: C</option>
            <option value="D">Correct: D</option>
          </select>
          <input type="number" step="0.5" min="0.5" value="2" class="bulk-marks px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" placeholder="Marks" />
          <input type="text" class="bulk-exp sm:col-span-1 col-span-2 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" placeholder="Explanation (optional)" />
        </div>
      </div>
    `;
  }

  /* ----------------------------------------------------------
   * Excel / CSV Import via SheetJS
   * ---------------------------------------------------------- */
  function downloadQuestionTemplate() {
    if (!global.XLSX) {
      showToast('SheetJS library not available.', 'error');
      return;
    }
    const rows = [
      {
        Question: 'Enter your question prompt here',
        OptionA: 'First choice',
        OptionB: 'Second choice',
        OptionC: 'Third choice',
        OptionD: 'Fourth choice',
        CorrectAnswer: 'A',
        Marks: 2,
        Explanation: 'Optional explanation'
      }
    ];
    const ws = global.XLSX.utils.json_to_sheet(rows);
    const wb = global.XLSX.utils.book_new();
    global.XLSX.utils.book_append_sheet(wb, ws, 'QuestionsTemplate');
    global.XLSX.writeFile(wb, 'mcq-questions-template.xlsx');
    showToast('Question import Excel template downloaded.', 'success');
  }

  function handleImportFile(file) {
    if (!activeAssessmentId) {
      showToast(`Select a ${ITEM_LABEL} first.`, 'error');
      return;
    }
    if (!global.XLSX) {
      showToast('SheetJS library failed to load.', 'error');
      return;
    }

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const data = new Uint8Array(evt.target.result);
        const workbook = global.XLSX.read(data, { type: 'array' });
        const sheetName = workbook.SheetNames[0];
        const rows = global.XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: '' });

        if (!rows.length) {
          showToast('Uploaded spreadsheet is empty.', 'warning');
          return;
        }

        const asm = getSelectedAssessment();
        const existingQs = getAssessmentQuestions(activeAssessmentId);
        let order = existingQs.length;
        const imported = [];

        rows.forEach((row) => {
          const norm = {};
          Object.keys(row).forEach((k) => {
            norm[k.toLowerCase().replace(/[^a-z0-9]/g, '')] = row[k];
          });

          const qText = String(norm.question || norm.prompt || '').trim();
          const optA = String(norm.optiona || norm.a || '').trim();
          const optB = String(norm.optionb || norm.b || '').trim();
          const optC = String(norm.optionc || norm.c || '').trim();
          const optD = String(norm.optiond || norm.d || '').trim();
          let ans = String(norm.correctanswer || norm.correct || norm.answer || 'A').trim().toUpperCase();
          if (!['A', 'B', 'C', 'D'].includes(ans)) ans = 'A';

          if (qText && optA && optB && optC && optD) {
            order += 1;
            imported.push({
              id: generateId(isQuizMode ? 'QQ' : 'Q'),
              [PARENT_ID_FIELD]: activeAssessmentId,
              order,
              question: qText,
              optionA: optA,
              optionB: optB,
              optionC: optC,
              optionD: optD,
              correctAnswer: ans,
              marks: Number(norm.marks) || asm?.marksPerQuestion || 2,
              explanation: String(norm.explanation || '').trim()
            });
          }
        });

        if (imported.length === 0) {
          showToast('No valid MCQ rows found. Check column names: Question, OptionA, OptionB, OptionC, OptionD, CorrectAnswer.', 'error');
          return;
        }

        const allQs = getData(QUESTION_STORAGE_KEY, []);
        saveData(QUESTION_STORAGE_KEY, [...allQs, ...imported]);
        logActivity(isQuizMode ? 'quiz' : 'assessment', `Imported ${imported.length} questions from ${file.name}`, 'Admin');
        showToast(`Imported ${imported.length} questions successfully!`, 'success');
        renderQuestionsList();
      } catch (err) {
        console.error(err);
        showToast('Failed to parse Excel/CSV file.', 'error');
      }
    };
    reader.readAsArrayBuffer(file);
  }

  function init() {
    if (!requireAdminAuth('login.html')) return;

    renderPortalShell({
      role: 'admin',
      activePage: isQuizMode ? 'quizzes' : 'questions',
      pageTitle: isQuizMode ? 'Quiz Question Bank' : 'Question Bank Builder',
      pageSubtitle: isQuizMode
        ? 'Add, reorder, preview, bulk create, or import MCQs for your Live Quiz'
        : 'Add, reorder, preview, bulk create, or import MCQs from Excel/CSV',
      basePrefix: '../'
    });

    const selectLabel = document.querySelector('label[for="question-assessment-select"]');
    if (selectLabel && isQuizMode) selectLabel.textContent = 'Live Quiz:';

    populateAssessmentSelect();
    renderQuestionsList();

    document.getElementById('question-assessment-select')?.addEventListener('change', (e) => {
      activeAssessmentId = e.target.value;
      resetQuestionForm();
      renderQuestionsList();
    });

    document.getElementById('question-form')?.addEventListener('submit', handleSaveQuestion);
    document.getElementById('q-cancel-edit')?.addEventListener('click', resetQuestionForm);

    // Question list actions
    document.getElementById('questions-list')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-action');
      const id = btn.getAttribute('data-id');

      const qs = getAssessmentQuestions(activeAssessmentId);
      const idx = qs.findIndex((q) => q.id === id);
      if (idx === -1) return;

      if (action === 'move-up' && idx > 0) {
        [qs[idx - 1], qs[idx]] = [qs[idx], qs[idx - 1]];
        persistReordered(activeAssessmentId, qs);
        renderQuestionsList();
      } else if (action === 'move-down' && idx < qs.length - 1) {
        [qs[idx], qs[idx + 1]] = [qs[idx + 1], qs[idx]];
        persistReordered(activeAssessmentId, qs);
        renderQuestionsList();
      } else if (action === 'duplicate') {
        const clone = { ...qs[idx], id: generateId(isQuizMode ? 'QQ' : 'Q'), order: qs.length + 1 };
        const allQs = getData(QUESTION_STORAGE_KEY, []);
        saveData(QUESTION_STORAGE_KEY, [...allQs, clone]);
        showToast('Question duplicated.', 'success');
        renderQuestionsList();
      } else if (action === 'edit') {
        const q = qs[idx];
        document.getElementById('q-form-title').textContent = 'Edit Question';
        document.getElementById('q-edit-id').value = q.id;
        document.getElementById('q-text').value = q.question;
        document.getElementById('q-opt-a').value = q.optionA;
        document.getElementById('q-opt-b').value = q.optionB;
        document.getElementById('q-opt-c').value = q.optionC;
        document.getElementById('q-opt-d').value = q.optionD;
        document.getElementById('q-correct').value = q.correctAnswer;
        document.getElementById('q-marks').value = q.marks || 2;
        document.getElementById('q-explanation').value = q.explanation || '';
        document.getElementById('q-cancel-edit').classList.remove('hidden');
        document.getElementById('q-text').focus();
      } else if (action === 'preview') {
        const q = qs[idx];
        const body = document.getElementById('question-preview-body');
        body.innerHTML = `
          <div class="space-y-4">
            <div class="font-semibold text-base text-slate-900 dark:text-white">${escapeHtml(q.question)}</div>
            <div class="space-y-2 text-sm">
              <div class="p-3 rounded-xl border border-slate-200 dark:border-slate-700"><strong>A.</strong> ${escapeHtml(q.optionA)}</div>
              <div class="p-3 rounded-xl border border-slate-200 dark:border-slate-700"><strong>B.</strong> ${escapeHtml(q.optionB)}</div>
              <div class="p-3 rounded-xl border border-slate-200 dark:border-slate-700"><strong>C.</strong> ${escapeHtml(q.optionC)}</div>
              <div class="p-3 rounded-xl border border-slate-200 dark:border-slate-700"><strong>D.</strong> ${escapeHtml(q.optionD)}</div>
            </div>
            <div class="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-xs text-emerald-800 dark:text-emerald-200">
              <strong>Correct Answer:</strong> Option ${escapeHtml(q.correctAnswer)} (${q.marks || 2} marks)
              ${q.explanation ? `<div class="mt-1"><strong>Explanation:</strong> ${escapeHtml(q.explanation)}</div>` : ''}
            </div>
          </div>
        `;
        const modal = document.getElementById('question-preview-modal');
        modal.classList.remove('hidden');
        modal.classList.add('flex');
      } else if (action === 'delete') {
        const ok = await showConfirm({
          title: 'Delete Question?',
          message: 'Remove this MCQ from the assessment bank?',
          confirmText: 'Delete',
          variant: 'danger'
        });
        if (!ok) return;
        const remaining = qs.filter((q) => q.id !== id);
        persistReordered(activeAssessmentId, remaining);
        showToast('Question removed.', 'success');
        renderQuestionsList();
      }
    });

    // Bulk Add Modal
    const bulkModal = document.getElementById('bulk-questions-modal');
    const bulkRowsContainer = document.getElementById('bulk-rows-container');

    document.getElementById('btn-open-bulk')?.addEventListener('click', () => {
      if (!activeAssessmentId) {
        showToast('Create or select an assessment first.', 'warning');
        return;
      }
      bulkRowsContainer.innerHTML = createBulkRowHtml(1) + createBulkRowHtml(2);
      bulkModal.classList.remove('hidden');
      bulkModal.classList.add('flex');
    });

    document.getElementById('btn-add-bulk-row')?.addEventListener('click', () => {
      const count = bulkRowsContainer.querySelectorAll('.bulk-q-row').length + 1;
      bulkRowsContainer.insertAdjacentHTML('beforeend', createBulkRowHtml(count));
    });

    bulkRowsContainer?.addEventListener('click', (e) => {
      if (e.target.classList.contains('remove-bulk-row')) {
        const rows = bulkRowsContainer.querySelectorAll('.bulk-q-row');
        if (rows.length <= 1) {
          showToast('Keep at least one row.', 'warning');
          return;
        }
        e.target.closest('.bulk-q-row').remove();
      }
    });

    document.getElementById('bulk-questions-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const rows = bulkRowsContainer.querySelectorAll('.bulk-q-row');
      let order = getAssessmentQuestions(activeAssessmentId).length;
      const newQuestions = [];

      rows.forEach((row) => {
        const qText = row.querySelector('.bulk-q-text').value.trim();
        const optA = row.querySelector('.bulk-opt-a').value.trim();
        const optB = row.querySelector('.bulk-opt-b').value.trim();
        const optC = row.querySelector('.bulk-opt-c').value.trim();
        const optD = row.querySelector('.bulk-opt-d').value.trim();
        const correct = row.querySelector('.bulk-correct').value;
        const marks = Math.max(0.5, Number(row.querySelector('.bulk-marks').value) || 2);
        const exp = row.querySelector('.bulk-exp').value.trim();

        if (qText && optA && optB && optC && optD) {
          order++;
          newQuestions.push({
            id: generateId(isQuizMode ? 'QQ' : 'Q'),
            [PARENT_ID_FIELD]: activeAssessmentId,
            order,
            question: qText,
            optionA: optA,
            optionB: optB,
            optionC: optC,
            optionD: optD,
            correctAnswer: correct,
            marks,
            explanation: exp
          });
        }
      });

      if (newQuestions.length === 0) {
        showToast('Fill in all fields for at least one question.', 'error');
        return;
      }

      const allQs = getData(QUESTION_STORAGE_KEY, []);
      saveData(QUESTION_STORAGE_KEY, [...allQs, ...newQuestions]);
      showToast(`Added ${newQuestions.length} questions!`, 'success');
      bulkModal.classList.add('hidden');
      bulkModal.classList.remove('flex');
      renderQuestionsList();
    });

    // Import Excel / CSV
    const importInput = document.getElementById('input-import-questions');
    document.getElementById('btn-import-questions')?.addEventListener('click', () => importInput?.click());
    importInput?.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (f) handleImportFile(f);
      importInput.value = '';
    });
    document.getElementById('btn-download-template')?.addEventListener('click', downloadQuestionTemplate);

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const m = document.getElementById(btn.getAttribute('data-close-modal'));
        if (m) {
          m.classList.add('hidden');
          m.classList.remove('flex');
        }
      });
    });
  }

  global.StorageManager.onReady(init);
})(window);
