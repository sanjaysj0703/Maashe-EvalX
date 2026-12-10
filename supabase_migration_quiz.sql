-- ============================================================================
-- MAASHE EvalX — Live Quiz Feature Migration (RPCs & RLS Policies)
-- ============================================================================
-- Safe, additive migration using existing public.mcq_documents & public.profiles.
-- Run this once in Supabase Dashboard -> SQL Editor -> New Query.
-- ============================================================================

-- 1. RLS Policies on public.mcq_documents for Live Quiz collections
DROP POLICY IF EXISTS "Students read published quizzes" ON public.mcq_documents;
CREATE POLICY "Students read published quizzes"
  ON public.mcq_documents FOR SELECT
  USING (
    auth.uid() IS NOT NULL
    AND collection = 'mcq_quizzes'
    AND data->>'status' = 'Published'
  );

DROP POLICY IF EXISTS "Students read own quiz enrollments" ON public.mcq_documents;
CREATE POLICY "Students read own quiz enrollments"
  ON public.mcq_documents FOR SELECT
  USING (
    auth.uid() IS NOT NULL
    AND collection = 'mcq_quiz_enrollments'
    AND (
      data->>'userId' = auth.uid()::text
      OR data->>'userId' = public.current_legacy_user_id()
    )
  );

DROP POLICY IF EXISTS "Students insert own quiz enrollments" ON public.mcq_documents;
CREATE POLICY "Students insert own quiz enrollments"
  ON public.mcq_documents FOR INSERT
  WITH CHECK (
    auth.uid() IS NOT NULL
    AND collection = 'mcq_quiz_enrollments'
    AND data->>'userId' = auth.uid()::text
  );

DROP POLICY IF EXISTS "Students read own quiz answers" ON public.mcq_documents;
CREATE POLICY "Students read own quiz answers"
  ON public.mcq_documents FOR SELECT
  USING (
    auth.uid() IS NOT NULL
    AND collection = 'mcq_quiz_answers'
    AND (
      data->>'userId' = auth.uid()::text
      OR data->>'userId' = public.current_legacy_user_id()
    )
  );

-- 2. Quiz Enrollment Code Verification RPC
CREATE OR REPLACE FUNCTION public.get_quiz_summary_by_code(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code text := upper(trim(COALESCE(p_code, '')));
  v_quiz jsonb;
  v_quiz_id text;
  v_enr_count bigint := 0;
  v_q_count bigint := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Please sign in to verify quiz codes.';
  END IF;

  SELECT id, data INTO v_quiz_id, v_quiz
  FROM public.mcq_documents
  WHERE collection = 'mcq_quizzes'
    AND upper(trim(COALESCE(data->>'enrollmentCode', ''))) = v_code
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  SELECT count(*) INTO v_enr_count
  FROM public.mcq_documents
  WHERE collection = 'mcq_quiz_enrollments'
    AND data->>'quizId' = v_quiz_id;

  SELECT count(*) INTO v_q_count
  FROM public.mcq_documents
  WHERE collection = 'mcq_quiz_questions'
    AND data->>'quizId' = v_quiz_id;

  RETURN jsonb_build_object(
    'found', true,
    'quiz', v_quiz,
    'enrolledCount', v_enr_count,
    'questionCount', v_q_count
  );
END;
$$;

-- 3. Admin: Start Live Quiz (triggers 3-2-1 countdown)
CREATE OR REPLACE FUNCTION public.start_live_quiz(p_quiz_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quiz jsonb;
  v_now text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_next jsonb;
BEGIN
  IF NOT public.is_maashe_admin() THEN
    RAISE EXCEPTION 'Only administrators can start a live quiz.';
  END IF;

  SELECT data INTO v_quiz
  FROM public.mcq_documents
  WHERE collection = 'mcq_quizzes' AND id = p_quiz_id;

  IF v_quiz IS NULL THEN
    RAISE EXCEPTION 'Quiz not found.';
  END IF;

  v_next := v_quiz || jsonb_build_object(
    'status', 'Published',
    'liveState', 'countdown',
    'currentQuestionIndex', 0,
    'countdownStartedAt', v_now,
    'questionStartedAt', null,
    'questionEndsAt', null
  );

  UPDATE public.mcq_documents
  SET data = v_next, updated_at = now()
  WHERE collection = 'mcq_quizzes' AND id = p_quiz_id;

  RETURN v_next;
END;
$$;

-- 4. Admin: Advance / Launch Question by Index (authoritative server timer)
CREATE OR REPLACE FUNCTION public.advance_quiz_question(p_quiz_id text, p_question_index integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quiz jsonb;
  v_sec integer;
  v_now_ts timestamptz := now();
  v_end_ts timestamptz;
  v_now text;
  v_end text;
  v_next jsonb;
BEGIN
  IF NOT public.is_maashe_admin() THEN
    RAISE EXCEPTION 'Only administrators can advance quiz questions.';
  END IF;

  SELECT data INTO v_quiz
  FROM public.mcq_documents
  WHERE collection = 'mcq_quizzes' AND id = p_quiz_id;

  IF v_quiz IS NULL THEN
    RAISE EXCEPTION 'Quiz not found.';
  END IF;

  v_sec := GREATEST(3, COALESCE((v_quiz->>'secondsPerQuestion')::integer, 10));
  v_end_ts := v_now_ts + make_interval(secs => v_sec);
  v_now := to_char(v_now_ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_end := to_char(v_end_ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');

  v_next := v_quiz || jsonb_build_object(
    'liveState', 'question',
    'currentQuestionIndex', GREATEST(0, COALESCE(p_question_index, 0)),
    'questionStartedAt', v_now,
    'questionEndsAt', v_end
  );

  UPDATE public.mcq_documents
  SET data = v_next, updated_at = now()
  WHERE collection = 'mcq_quizzes' AND id = p_quiz_id;

  RETURN v_next;
END;
$$;

-- 5. Student: Submit Single Quiz Answer (locked once submitted or expired)
CREATE OR REPLACE FUNCTION public.submit_quiz_answer(
  p_quiz_id text,
  p_question_id text,
  p_selected_option text,
  p_client_elapsed_ms integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles;
  v_quiz jsonb;
  v_q jsonb;
  v_enrolled boolean := false;
  v_ans_id text;
  v_existing jsonb;
  v_start_ts timestamptz;
  v_end_ts timestamptz;
  v_now_ts timestamptz := now();
  v_elapsed_ms integer;
  v_now text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_record jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND OR v_profile.account_status <> 'Active' THEN
    RAISE EXCEPTION 'Active participant profile required.';
  END IF;

  SELECT data INTO v_quiz
  FROM public.mcq_documents
  WHERE collection = 'mcq_quizzes' AND id = p_quiz_id;

  IF v_quiz IS NULL OR v_quiz->>'liveState' <> 'question' THEN
    RAISE EXCEPTION 'Question is not currently accepting answers.';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.mcq_documents
    WHERE collection = 'mcq_quiz_enrollments'
      AND data->>'quizId' = p_quiz_id
      AND (
        data->>'userId' = v_uid::text
        OR (v_profile.legacy_user_id IS NOT NULL AND data->>'userId' = v_profile.legacy_user_id)
      )
  ) INTO v_enrolled;

  IF NOT v_enrolled THEN
    RAISE EXCEPTION 'You are not enrolled in this quiz.';
  END IF;

  v_ans_id := p_quiz_id || '_' || p_question_id || '_' || v_uid::text;
  SELECT data INTO v_existing
  FROM public.mcq_documents
  WHERE collection = 'mcq_quiz_answers' AND id = v_ans_id;

  IF v_existing IS NOT NULL THEN
    RAISE EXCEPTION 'You have already submitted an answer for this question.';
  END IF;

  v_start_ts := (v_quiz->>'questionStartedAt')::timestamptz;
  v_end_ts := (v_quiz->>'questionEndsAt')::timestamptz;

  -- Allow 1500ms network transit grace past timer end, never allow late tampering
  IF v_end_ts IS NOT NULL AND v_now_ts > (v_end_ts + interval '1500 milliseconds') THEN
    RAISE EXCEPTION 'Time has expired for this question.';
  END IF;

  SELECT data INTO v_q
  FROM public.mcq_documents
  WHERE collection = 'mcq_quiz_questions' AND id = p_question_id AND data->>'quizId' = p_quiz_id;

  IF v_q IS NULL THEN
    RAISE EXCEPTION 'Quiz question not found.';
  END IF;

  v_elapsed_ms := GREATEST(50, ROUND(EXTRACT(EPOCH FROM (v_now_ts - v_start_ts)) * 1000)::integer);
  IF p_client_elapsed_ms IS NOT NULL AND p_client_elapsed_ms > 50 AND ABS(p_client_elapsed_ms - v_elapsed_ms) < 2500 THEN
    v_elapsed_ms := LEAST(v_elapsed_ms, p_client_elapsed_ms);
  END IF;

  v_record := jsonb_build_object(
    'id', v_ans_id,
    'quizId', p_quiz_id,
    'questionId', p_question_id,
    'questionIndex', COALESCE((v_quiz->>'currentQuestionIndex')::integer, 0),
    'userId', v_uid::text,
    'userName', v_profile.full_name,
    'userEmail', v_profile.email,
    'selectedOption', upper(trim(COALESCE(p_selected_option, ''))),
    'responseTimeMs', v_elapsed_ms,
    'submittedAt', v_now,
    'isCorrect', null,
    'pointsAwarded', 0,
    'rank', null
  );

  INSERT INTO public.mcq_documents (collection, id, data, updated_at)
  VALUES ('mcq_quiz_answers', v_ans_id, v_record, now())
  ON CONFLICT (collection, id) DO NOTHING;

  RETURN v_record;
END;
$$;

-- 6. Admin: Reveal Current Question Answer & Compute Fastest Top-3 Scores
CREATE OR REPLACE FUNCTION public.reveal_quiz_question(p_quiz_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quiz jsonb;
  v_q_idx integer;
  v_q record;
  v_rules jsonb;
  v_p1 integer;
  v_p2 integer;
  v_p3 integer;
  v_p_other integer;
  v_p_wrong integer;
  v_ans record;
  v_correct_rank integer := 0;
  v_pts integer;
  v_is_corr boolean;
  v_top3 jsonb;
  v_overall jsonb;
  v_next_quiz jsonb;
BEGIN
  IF NOT public.is_maashe_admin() THEN
    RAISE EXCEPTION 'Only administrators can reveal quiz answers.';
  END IF;

  SELECT data INTO v_quiz
  FROM public.mcq_documents
  WHERE collection = 'mcq_quizzes' AND id = p_quiz_id;

  IF v_quiz IS NULL THEN
    RAISE EXCEPTION 'Quiz not found.';
  END IF;

  v_q_idx := COALESCE((v_quiz->>'currentQuestionIndex')::integer, 0);
  v_rules := COALESCE(v_quiz->'scoringRules', '{}'::jsonb);
  v_p1 := COALESCE((v_rules->>'firstPlacePoints')::integer, 1000);
  v_p2 := COALESCE((v_rules->>'secondPlacePoints')::integer, 800);
  v_p3 := COALESCE((v_rules->>'thirdPlacePoints')::integer, 600);
  v_p_other := COALESCE((v_rules->>'otherCorrectPoints')::integer, 400);
  v_p_wrong := COALESCE((v_rules->>'incorrectPoints')::integer, 0);

  SELECT id, data INTO v_q
  FROM public.mcq_documents
  WHERE collection = 'mcq_quiz_questions'
    AND data->>'quizId' = p_quiz_id
  ORDER BY COALESCE((data->>'order')::integer, 0) ASC, id ASC
  OFFSET v_q_idx
  LIMIT 1;

  IF v_q.id IS NOT NULL THEN
    FOR v_ans IN
      SELECT id, data
      FROM public.mcq_documents
      WHERE collection = 'mcq_quiz_answers'
        AND data->>'quizId' = p_quiz_id
        AND data->>'questionId' = v_q.id
      ORDER BY COALESCE((data->>'responseTimeMs')::integer, 999999) ASC, (data->>'submittedAt') ASC
    LOOP
      v_is_corr := upper(COALESCE(v_ans.data->>'selectedOption', '')) = upper(COALESCE(v_q.data->>'correctAnswer', ''));
      IF v_is_corr THEN
        v_correct_rank := v_correct_rank + 1;
        IF v_correct_rank = 1 THEN v_pts := v_p1;
        ELSIF v_correct_rank = 2 THEN v_pts := v_p2;
        ELSIF v_correct_rank = 3 THEN v_pts := v_p3;
        ELSE v_pts := v_p_other;
        END IF;
      ELSE
        v_pts := v_p_wrong;
      END IF;

      UPDATE public.mcq_documents
      SET data = v_ans.data || jsonb_build_object(
        'isCorrect', v_is_corr,
        'pointsAwarded', v_pts,
        'rank', CASE WHEN v_is_corr THEN v_correct_rank ELSE null END
      ),
      updated_at = now()
      WHERE collection = 'mcq_quiz_answers' AND id = v_ans.id;
    END LOOP;
  END IF;

  v_next_quiz := v_quiz || jsonb_build_object('liveState', 'reveal');
  UPDATE public.mcq_documents
  SET data = v_next_quiz, updated_at = now()
  WHERE collection = 'mcq_quizzes' AND id = p_quiz_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'rank', (data->>'rank')::integer,
        'userId', data->>'userId',
        'userName', data->>'userName',
        'responseTimeMs', (data->>'responseTimeMs')::integer,
        'pointsAwarded', (data->>'pointsAwarded')::integer
      )
      ORDER BY (data->>'rank')::integer ASC
    ),
    '[]'::jsonb
  ) INTO v_top3
  FROM public.mcq_documents
  WHERE collection = 'mcq_quiz_answers'
    AND data->>'quizId' = p_quiz_id
    AND data->>'questionId' = COALESCE(v_q.id, '')
    AND (data->>'isCorrect')::boolean = true
    AND (data->>'rank')::integer <= 3;

  SELECT COALESCE(
    jsonb_agg(row_to_json(t) ORDER BY t.total_points DESC, t.avg_ms ASC),
    '[]'::jsonb
  ) INTO v_overall
  FROM (
    SELECT
      data->>'userId' AS "userId",
      max(data->>'userName') AS "userName",
      COALESCE(sum((data->>'pointsAwarded')::integer), 0) AS total_points,
      round(avg((data->>'responseTimeMs')::numeric))::integer AS avg_ms
    FROM public.mcq_documents
    WHERE collection = 'mcq_quiz_answers'
      AND data->>'quizId' = p_quiz_id
    GROUP BY data->>'userId'
  ) t;

  RETURN jsonb_build_object(
    'quiz', v_next_quiz,
    'correctAnswer', COALESCE(v_q.data->>'correctAnswer', ''),
    'explanation', COALESCE(v_q.data->>'explanation', ''),
    'topThree', v_top3,
    'overallLeaderboard', v_overall
  );
END;
$$;

-- 7. Student: Live Synced Quiz State & Safe Question Fetch (strips correctAnswer during 'question')
CREATE OR REPLACE FUNCTION public.get_live_quiz_state_for_student(p_quiz_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_quiz jsonb;
  v_q_idx integer;
  v_q_total integer;
  v_q record;
  v_q_payload jsonb := null;
  v_my_answer jsonb := null;
  v_top3 jsonb := '[]'::jsonb;
  v_overall jsonb := '[]'::jsonb;
  v_my_total integer := 0;
  v_state text;
  v_now text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT data INTO v_quiz
  FROM public.mcq_documents
  WHERE collection = 'mcq_quizzes' AND id = p_quiz_id;

  IF v_quiz IS NULL THEN
    RAISE EXCEPTION 'Quiz not found.';
  END IF;

  v_state := COALESCE(v_quiz->>'liveState', 'waiting');
  v_q_idx := COALESCE((v_quiz->>'currentQuestionIndex')::integer, 0);

  SELECT count(*) INTO v_q_total
  FROM public.mcq_documents
  WHERE collection = 'mcq_quiz_questions' AND data->>'quizId' = p_quiz_id;

  SELECT COALESCE(sum((data->>'pointsAwarded')::integer), 0) INTO v_my_total
  FROM public.mcq_documents
  WHERE collection = 'mcq_quiz_answers'
    AND data->>'quizId' = p_quiz_id
    AND data->>'userId' = v_uid::text;

  IF v_state IN ('question', 'reveal', 'finished') THEN
    SELECT id, data INTO v_q
    FROM public.mcq_documents
    WHERE collection = 'mcq_quiz_questions' AND data->>'quizId' = p_quiz_id
    ORDER BY COALESCE((data->>'order')::integer, 0) ASC, id ASC
    OFFSET v_q_idx
    LIMIT 1;

    IF v_q.id IS NOT NULL THEN
      v_q_payload := jsonb_build_object(
        'id', v_q.id,
        'question', v_q.data->>'question',
        'optionA', v_q.data->>'optionA',
        'optionB', v_q.data->>'optionB',
        'optionC', v_q.data->>'optionC',
        'optionD', v_q.data->>'optionD',
        'correctAnswer', CASE WHEN v_state IN ('reveal', 'finished') THEN v_q.data->>'correctAnswer' ELSE null END,
        'explanation', CASE WHEN v_state IN ('reveal', 'finished') THEN v_q.data->>'explanation' ELSE null END
      );

      SELECT data INTO v_my_answer
      FROM public.mcq_documents
      WHERE collection = 'mcq_quiz_answers'
        AND id = (p_quiz_id || '_' || v_q.id || '_' || v_uid::text);
    END IF;
  END IF;

  IF v_state IN ('reveal', 'finished') THEN
    IF v_q.id IS NOT NULL THEN
      SELECT COALESCE(
        jsonb_agg(
          jsonb_build_object(
            'rank', (data->>'rank')::integer,
            'userId', data->>'userId',
            'userName', data->>'userName',
            'responseTimeMs', (data->>'responseTimeMs')::integer,
            'pointsAwarded', (data->>'pointsAwarded')::integer
          )
          ORDER BY (data->>'rank')::integer ASC
        ),
        '[]'::jsonb
      ) INTO v_top3
      FROM public.mcq_documents
      WHERE collection = 'mcq_quiz_answers'
        AND data->>'quizId' = p_quiz_id
        AND data->>'questionId' = v_q.id
        AND (data->>'isCorrect')::boolean = true
        AND (data->>'rank')::integer <= 3;
    END IF;

    SELECT COALESCE(
      jsonb_agg(row_to_json(t) ORDER BY t.total_points DESC, t.avg_ms ASC),
      '[]'::jsonb
    ) INTO v_overall
    FROM (
      SELECT
        data->>'userId' AS "userId",
        max(data->>'userName') AS "userName",
        COALESCE(sum((data->>'pointsAwarded')::integer), 0) AS total_points,
        round(avg((data->>'responseTimeMs')::numeric))::integer AS avg_ms
      FROM public.mcq_documents
      WHERE collection = 'mcq_quiz_answers'
        AND data->>'quizId' = p_quiz_id
      GROUP BY data->>'userId'
    ) t;
  END IF;

  RETURN jsonb_build_object(
    'serverNow', v_now,
    'quiz', v_quiz,
    'totalQuestions', v_q_total,
    'question', v_q_payload,
    'myAnswer', v_my_answer,
    'myTotalScore', v_my_total,
    'topThree', v_top3,
    'overallLeaderboard', v_overall
  );
END;
$$;

-- 8. Admin: Finish Live Quiz
CREATE OR REPLACE FUNCTION public.finish_live_quiz(p_quiz_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quiz jsonb;
  v_next jsonb;
BEGIN
  IF NOT public.is_maashe_admin() THEN
    RAISE EXCEPTION 'Only administrators can finish a live quiz.';
  END IF;

  SELECT data INTO v_quiz
  FROM public.mcq_documents
  WHERE collection = 'mcq_quizzes' AND id = p_quiz_id;

  IF v_quiz IS NULL THEN
    RAISE EXCEPTION 'Quiz not found.';
  END IF;

  v_next := v_quiz || jsonb_build_object('liveState', 'finished');
  UPDATE public.mcq_documents
  SET data = v_next, updated_at = now()
  WHERE collection = 'mcq_quizzes' AND id = p_quiz_id;

  RETURN v_next;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_quiz_summary_by_code(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.start_live_quiz(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.advance_quiz_question(text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_quiz_answer(text, text, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reveal_quiz_question(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_live_quiz_state_for_student(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.finish_live_quiz(text) TO authenticated;
