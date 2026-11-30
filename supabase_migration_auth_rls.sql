-- ============================================================================
-- MAASHE EvalX — Supabase Auth, Profiles, Security RPCs & RLS Migration
-- ============================================================================
-- Safe, additive migration for the EXISTING Supabase project.
-- Preserves all existing rows in public.mcq_documents (assessments, questions,
-- enrollments, results, retake requests, legacy users, and admins).
--
-- Run this once in Supabase Dashboard -> SQL Editor -> New Query.
-- ============================================================================

-- 1. Participant & Admin Profiles Table (linked to auth.users.id)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  participant_code text UNIQUE NOT NULL DEFAULT ('STU-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))),
  full_name text NOT NULL,
  email text NOT NULL,
  department text NOT NULL DEFAULT 'General',
  avatar_url text,
  avatar_data text,
  registration_method text NOT NULL DEFAULT 'Email & Password',
  account_status text NOT NULL DEFAULT 'Active',
  role text NOT NULL DEFAULT 'student',
  legacy_user_id text,
  phone text,
  dob text,
  gender text,
  institution text,
  location text,
  bio text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Additive column safety (if a partial profiles table already existed)
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS participant_code text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS full_name text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS department text DEFAULT 'General';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS avatar_url text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS avatar_data text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS registration_method text DEFAULT 'Email & Password';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS account_status text DEFAULT 'Active';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS role text DEFAULT 'student';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS legacy_user_id text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS dob text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS gender text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS institution text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS location text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS bio text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Constraints & Indexes
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_registration_method_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_registration_method_check
      CHECK (registration_method IN ('Google', 'Email & Password'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_account_status_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_account_status_check
      CHECK (account_status IN ('Active', 'Inactive', 'Suspended'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_role_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_role_check
      CHECK (role IN ('student', 'admin'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_email_lower
  ON public.profiles (lower(email));

CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_participant_code
  ON public.profiles (participant_code);

CREATE INDEX IF NOT EXISTS idx_profiles_department
  ON public.profiles (department);

CREATE INDEX IF NOT EXISTS idx_profiles_registration_method
  ON public.profiles (registration_method);

CREATE INDEX IF NOT EXISTS idx_profiles_account_status
  ON public.profiles (account_status);

CREATE INDEX IF NOT EXISTS idx_profiles_created_at
  ON public.profiles (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_profiles_legacy_user_id
  ON public.profiles (legacy_user_id);

-- Performance indexes on existing mcq_documents JSONB fields
CREATE INDEX IF NOT EXISTS idx_mcq_documents_user_id
  ON public.mcq_documents ((data->>'userId'));

CREATE INDEX IF NOT EXISTS idx_mcq_documents_assessment_id
  ON public.mcq_documents ((data->>'assessmentId'));

-- 2. Security Helper Functions
CREATE OR REPLACE FUNCTION public.is_maashe_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND role = 'admin'
      AND account_status = 'Active'
  );
$$;

CREATE OR REPLACE FUNCTION public.current_legacy_user_id()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT legacy_user_id
  FROM public.profiles
  WHERE id = auth.uid()
  LIMIT 1;
$$;

-- 3. Profile Triggers (Authoritative Timestamp, Provider Detection & Column Protection)
CREATE OR REPLACE FUNCTION public.handle_profile_insert_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_auth_email text;
  v_auth_created_at timestamptz;
  v_app_meta jsonb;
  v_provider text;
  v_providers text;
  v_legacy_id text;
BEGIN
  SELECT email, created_at, raw_app_meta_data
    INTO v_auth_email, v_auth_created_at, v_app_meta
  FROM auth.users
  WHERE id = NEW.id;

  NEW.email := lower(trim(COALESCE(v_auth_email, NEW.email)));
  NEW.created_at := COALESCE(v_auth_created_at, NEW.created_at, now());
  NEW.updated_at := now();
  NEW.department := COALESCE(NULLIF(trim(NEW.department), ''), 'General');
  NEW.full_name := COALESCE(NULLIF(trim(NEW.full_name), ''), split_part(NEW.email, '@', 1));

  IF NEW.participant_code IS NULL OR trim(NEW.participant_code) = '' THEN
    NEW.participant_code := 'STU-' || upper(substr(replace(NEW.id::text, '-', ''), 1, 8));
  END IF;

  v_provider := lower(COALESCE(v_app_meta->>'provider', ''));
  v_providers := lower(COALESCE(v_app_meta->>'providers', ''));
  IF v_provider = 'google' OR v_providers LIKE '%google%' THEN
    NEW.registration_method := 'Google';
  ELSE
    NEW.registration_method := 'Email & Password';
  END IF;

  -- Prevent client-side privilege escalation on registration
  IF auth.uid() IS NOT NULL AND NOT public.is_maashe_admin() AND current_setting('app.claiming_admin', true) IS DISTINCT FROM 'on' THEN
    NEW.role := 'student';
    NEW.account_status := 'Active';
  ELSE
    NEW.role := COALESCE(NULLIF(NEW.role, ''), 'student');
    NEW.account_status := COALESCE(NULLIF(NEW.account_status, ''), 'Active');
  END IF;

  -- Link any pre-existing legacy participant row with the same email
  IF NEW.legacy_user_id IS NULL THEN
    SELECT id INTO v_legacy_id
    FROM public.mcq_documents
    WHERE collection = 'mcq_users'
      AND lower(trim(COALESCE(data->>'email', ''))) = NEW.email
    LIMIT 1;
    NEW.legacy_user_id := v_legacy_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_insert_defaults ON public.profiles;
CREATE TRIGGER trg_profiles_insert_defaults
  BEFORE INSERT ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_profile_insert_defaults();

CREATE OR REPLACE FUNCTION public.protect_profile_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Always keep identity, registration timestamp, registration method, and auth email immutable from table updates
  NEW.id := OLD.id;
  NEW.created_at := OLD.created_at;
  NEW.registration_method := OLD.registration_method;
  NEW.email := OLD.email;
  NEW.participant_code := OLD.participant_code;
  NEW.updated_at := now();

  -- Non-admins cannot alter department, account_status, role, or legacy linkage
  IF auth.uid() IS NOT NULL AND NOT public.is_maashe_admin() AND current_setting('app.claiming_admin', true) IS DISTINCT FROM 'on' THEN
    NEW.department := OLD.department;
    NEW.account_status := OLD.account_status;
    NEW.role := OLD.role;
    NEW.legacy_user_id := OLD.legacy_user_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_protect_columns ON public.profiles;
CREATE TRIGGER trg_profiles_protect_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_profile_columns();

-- 4. Duplicate Email Check RPC (returns existence & method only — no PII leaked)
CREATE OR REPLACE FUNCTION public.check_email_registration(check_email text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_email text := lower(trim(COALESCE(check_email, '')));
  v_method text;
  v_meta jsonb;
  v_exists boolean := false;
BEGIN
  IF v_email = '' THEN
    RETURN jsonb_build_object('exists', false, 'registration_method', null);
  END IF;

  SELECT p.registration_method INTO v_method
  FROM public.profiles p
  WHERE lower(p.email) = v_email
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object('exists', true, 'registration_method', v_method);
  END IF;

  SELECT raw_app_meta_data INTO v_meta
  FROM auth.users
  WHERE lower(email) = v_email
  LIMIT 1;

  IF FOUND THEN
    IF lower(COALESCE(v_meta->>'provider', '')) = 'google' OR lower(COALESCE(v_meta->>'providers', '')) LIKE '%google%' THEN
      v_method := 'Google';
    ELSE
      v_method := 'Email & Password';
    END IF;
    RETURN jsonb_build_object('exists', true, 'registration_method', v_method);
  END IF;

  SELECT true INTO v_exists
  FROM public.mcq_documents
  WHERE collection = 'mcq_users'
    AND lower(trim(COALESCE(data->>'email', ''))) = v_email
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object('exists', true, 'registration_method', 'Email & Password');
  END IF;

  RETURN jsonb_build_object('exists', false, 'registration_method', null);
END;
$$;

-- 5. Admin Access Bridge (claims role='admin' ONLY for existing mcq_admin emails or initial first-admin setup)
CREATE OR REPLACE FUNCTION public.claim_admin_access(
  p_full_name text DEFAULT NULL,
  p_department text DEFAULT 'Administration'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text;
  v_created_at timestamptz;
  v_is_legacy_admin boolean := false;
  v_admin_count integer := 0;
  v_profile public.profiles;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT lower(email), created_at INTO v_email, v_created_at
  FROM auth.users
  WHERE id = v_uid;

  IF v_email IS NULL THEN
    RAISE EXCEPTION 'Authenticated user record not found.';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.mcq_documents
    WHERE collection = 'mcq_admin'
      AND lower(trim(COALESCE(data->>'email', ''))) = v_email
  ) INTO v_is_legacy_admin;

  SELECT count(*) INTO v_admin_count
  FROM public.profiles
  WHERE role = 'admin';

  IF NOT v_is_legacy_admin AND v_admin_count > 0 AND NOT public.is_maashe_admin() THEN
    RAISE EXCEPTION 'Unauthorized: Only an existing administrator can grant admin access.';
  END IF;

  PERFORM set_config('app.claiming_admin', 'on', true);

  INSERT INTO public.profiles (
    id, participant_code, full_name, email, department, registration_method, account_status, role, created_at, updated_at
  )
  VALUES (
    v_uid,
    'ADM-' || upper(substr(replace(v_uid::text, '-', ''), 1, 8)),
    COALESCE(NULLIF(trim(p_full_name), ''), split_part(v_email, '@', 1)),
    v_email,
    COALESCE(NULLIF(trim(p_department), ''), 'Administration'),
    'Email & Password',
    'Active',
    'admin',
    COALESCE(v_created_at, now()),
    now()
  )
  ON CONFLICT (id) DO UPDATE
    SET role = 'admin',
        account_status = 'Active',
        full_name = COALESCE(NULLIF(trim(p_full_name), ''), public.profiles.full_name),
        department = COALESCE(NULLIF(trim(p_department), ''), public.profiles.department),
        updated_at = now()
  RETURNING * INTO v_profile;

  PERFORM set_config('app.claiming_admin', 'off', true);

  RETURN to_jsonb(v_profile);
END;
$$;

-- 6. Public Platform Stats RPC (safe aggregate counts for landing page without exposing rows)
CREATE OR REPLACE FUNCTION public.get_public_platform_stats()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'totalParticipants',
      (SELECT count(DISTINCT lower(email)) FROM (
        SELECT email FROM public.profiles WHERE role = 'student'
        UNION ALL
        SELECT COALESCE(data->>'email', '') AS email FROM public.mcq_documents WHERE collection = 'mcq_users'
      ) u WHERE trim(email) <> ''),
    'totalAssessments',
      (SELECT count(*) FROM public.mcq_documents WHERE collection = 'mcq_assessments'),
    'totalResults',
      (SELECT count(*) FROM public.mcq_documents WHERE collection = 'mcq_results')
  );
$$;

-- 7. Student Enrollment & Exam Security RPCs
CREATE OR REPLACE FUNCTION public.get_question_counts_by_assessment()
RETURNS TABLE(assessment_id text, question_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT d.data->>'assessmentId' AS assessment_id, count(*)::bigint AS question_count
  FROM public.mcq_documents d
  WHERE d.collection = 'mcq_questions'
    AND (
      public.is_maashe_admin()
      OR EXISTS (
        SELECT 1 FROM public.mcq_documents a
        WHERE a.collection = 'mcq_assessments'
          AND a.id = d.data->>'assessmentId'
          AND a.data->>'status' = 'Published'
      )
    )
  GROUP BY d.data->>'assessmentId';
$$;

CREATE OR REPLACE FUNCTION public.get_assessment_summary_by_code(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code text := upper(trim(COALESCE(p_code, '')));
  v_asm jsonb;
  v_asm_id text;
  v_enr_count bigint := 0;
  v_q_count bigint := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Please sign in to verify assessment codes.';
  END IF;

  SELECT id, data INTO v_asm_id, v_asm
  FROM public.mcq_documents
  WHERE collection = 'mcq_assessments'
    AND upper(trim(COALESCE(data->>'enrollmentCode', ''))) = v_code
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  SELECT count(*) INTO v_enr_count
  FROM public.mcq_documents
  WHERE collection = 'mcq_enrollments'
    AND data->>'assessmentId' = v_asm_id;

  SELECT count(*) INTO v_q_count
  FROM public.mcq_documents
  WHERE collection = 'mcq_questions'
    AND data->>'assessmentId' = v_asm_id;

  RETURN jsonb_build_object(
    'found', true,
    'assessment', v_asm,
    'enrolledCount', v_enr_count,
    'questionCount', v_q_count
  );
END;
$$;

-- Returns questions WITHOUT correctAnswer or explanation until after submission
CREATE OR REPLACE FUNCTION public.get_exam_questions_for_student(p_assessment_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_legacy_id text;
  v_status text;
  v_asm_status text;
  v_enrolled boolean := false;
  v_questions jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in to access exam questions.';
  END IF;

  SELECT legacy_user_id, account_status INTO v_legacy_id, v_status
  FROM public.profiles
  WHERE id = v_uid;

  IF COALESCE(v_status, 'Active') <> 'Active' THEN
    RAISE EXCEPTION 'Your account is currently inactive.';
  END IF;

  SELECT data->>'status' INTO v_asm_status
  FROM public.mcq_documents
  WHERE collection = 'mcq_assessments' AND id = p_assessment_id;

  IF v_asm_status IS DISTINCT FROM 'Published' AND NOT public.is_maashe_admin() THEN
    RAISE EXCEPTION 'This assessment is not currently published.';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.mcq_documents
    WHERE collection = 'mcq_enrollments'
      AND data->>'assessmentId' = p_assessment_id
      AND (
        data->>'userId' = v_uid::text
        OR (v_legacy_id IS NOT NULL AND data->>'userId' = v_legacy_id)
      )
  ) INTO v_enrolled;

  IF NOT v_enrolled AND NOT public.is_maashe_admin() THEN
    RAISE EXCEPTION 'You are not enrolled in this assessment.';
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', d.id,
        'assessmentId', d.data->>'assessmentId',
        'order', COALESCE((d.data->>'order')::integer, 0),
        'marks', d.data->'marks',
        'question', d.data->>'question',
        'optionA', d.data->>'optionA',
        'optionB', d.data->>'optionB',
        'optionC', d.data->>'optionC',
        'optionD', d.data->>'optionD'
      )
      ORDER BY COALESCE((d.data->>'order')::integer, 0) ASC, d.id ASC
    ),
    '[]'::jsonb
  ) INTO v_questions
  FROM public.mcq_documents d
  WHERE d.collection = 'mcq_questions'
    AND d.data->>'assessmentId' = p_assessment_id;

  RETURN v_questions;
END;
$$;

-- Server-side authoritative exam grading (prevents client score tampering)
CREATE OR REPLACE FUNCTION public.submit_exam_and_grade(
  p_assessment_id text,
  p_answers jsonb,
  p_time_taken integer,
  p_result_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles;
  v_asm jsonb;
  v_enrolled boolean := false;
  v_prior_count integer := 0;
  v_retake_id text;
  v_retake_data jsonb;
  v_q record;
  v_chosen text;
  v_correct integer := 0;
  v_incorrect integer := 0;
  v_unanswered integer := 0;
  v_q_total integer := 0;
  v_obtained numeric := 0;
  v_max numeric := 0;
  v_q_marks numeric := 1;
  v_neg_marking boolean := false;
  v_neg_marks numeric := 0;
  v_pct numeric := 0;
  v_passed boolean := false;
  v_total_sec integer := 60;
  v_elapsed integer := 1;
  v_res_id text;
  v_now text := to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_result jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to submit exam.';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND OR v_profile.account_status <> 'Active' THEN
    RAISE EXCEPTION 'Active participant profile required.';
  END IF;

  SELECT data INTO v_asm
  FROM public.mcq_documents
  WHERE collection = 'mcq_assessments' AND id = p_assessment_id;

  IF v_asm IS NULL THEN
    RAISE EXCEPTION 'Assessment not found.';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.mcq_documents
    WHERE collection = 'mcq_enrollments'
      AND data->>'assessmentId' = p_assessment_id
      AND (
        data->>'userId' = v_uid::text
        OR (v_profile.legacy_user_id IS NOT NULL AND data->>'userId' = v_profile.legacy_user_id)
      )
  ) INTO v_enrolled;

  IF NOT v_enrolled THEN
    RAISE EXCEPTION 'You are not enrolled in this assessment.';
  END IF;

  SELECT count(*) INTO v_prior_count
  FROM public.mcq_documents
  WHERE collection = 'mcq_results'
    AND data->>'assessmentId' = p_assessment_id
    AND (
      data->>'userId' = v_uid::text
      OR (v_profile.legacy_user_id IS NOT NULL AND data->>'userId' = v_profile.legacy_user_id)
    );

  IF v_prior_count > 0 THEN
    SELECT id, data INTO v_retake_id, v_retake_data
    FROM public.mcq_documents
    WHERE collection = 'mcq_retake_requests'
      AND data->>'assessmentId' = p_assessment_id
      AND data->>'status' = 'Approved'
      AND (
        data->>'userId' = v_uid::text
        OR (v_profile.legacy_user_id IS NOT NULL AND data->>'userId' = v_profile.legacy_user_id)
      )
    LIMIT 1;

    IF v_retake_id IS NULL THEN
      RAISE EXCEPTION 'Exam already submitted. Admin approval is required for a retake.';
    END IF;
  END IF;

  v_neg_marking := COALESCE((v_asm->>'negativeMarking')::boolean, false);
  v_neg_marks := COALESCE((v_asm->>'negativeMarks')::numeric, 0);
  v_total_sec := GREATEST(1, COALESCE((v_asm->>'duration')::integer, 15) * 60);
  v_elapsed := GREATEST(1, LEAST(v_total_sec, COALESCE(p_time_taken, 1)));

  FOR v_q IN
    SELECT id, data
    FROM public.mcq_documents
    WHERE collection = 'mcq_questions'
      AND data->>'assessmentId' = p_assessment_id
    ORDER BY COALESCE((data->>'order')::integer, 0) ASC
  LOOP
    v_q_total := v_q_total + 1;
    v_q_marks := COALESCE(NULLIF(v_q.data->>'marks', '')::numeric, NULLIF(v_asm->>'marksPerQuestion', '')::numeric, 1);
    v_max := v_max + v_q_marks;
    v_chosen := COALESCE(p_answers->>v_q.id, '');

    IF v_chosen = '' THEN
      v_unanswered := v_unanswered + 1;
    ELSIF v_chosen = COALESCE(v_q.data->>'correctAnswer', '') THEN
      v_correct := v_correct + 1;
      v_obtained := v_obtained + v_q_marks;
    ELSE
      v_incorrect := v_incorrect + 1;
      IF v_neg_marking THEN
        v_obtained := v_obtained - v_neg_marks;
      END IF;
    END IF;
  END LOOP;

  v_obtained := round(v_obtained, 2);
  v_max := round(v_max, 2);
  IF v_max > 0 THEN
    v_pct := round((v_obtained / v_max) * 100, 2);
  END IF;
  v_passed := v_pct >= COALESCE((v_asm->>'passingPercentage')::numeric, 60);

  v_res_id := COALESCE(NULLIF(trim(p_result_id), ''), 'RES-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)));

  v_result := jsonb_build_object(
    'id', v_res_id,
    'userId', v_uid::text,
    'userName', v_profile.full_name,
    'userEmail', v_profile.email,
    'assessmentId', p_assessment_id,
    'assessmentTitle', COALESCE(v_asm->>'title', 'Assessment'),
    'totalQuestions', v_q_total,
    'correctAnswers', v_correct,
    'incorrectAnswers', v_incorrect,
    'unansweredQuestions', v_unanswered,
    'obtainedMarks', v_obtained,
    'totalMarks', v_max,
    'percentage', v_pct,
    'passed', v_passed,
    'timeTakenSeconds', v_elapsed,
    'submittedAt', v_now,
    'answers', COALESCE(p_answers, '{}'::jsonb)
  );

  INSERT INTO public.mcq_documents (collection, id, data, updated_at)
  VALUES ('mcq_results', v_res_id, v_result, now())
  ON CONFLICT (collection, id) DO NOTHING;

  -- Mark approved retake as Used atomically
  IF v_retake_id IS NOT NULL THEN
    UPDATE public.mcq_documents
    SET data = v_retake_data || jsonb_build_object('status', 'Used', 'usedAt', v_now),
        updated_at = now()
    WHERE collection = 'mcq_retake_requests' AND id = v_retake_id;
  END IF;

  RETURN v_result;
END;
$$;

-- Returns answers + explanations ONLY after student has submitted that assessment
CREATE OR REPLACE FUNCTION public.get_review_questions_for_result(p_result_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_legacy_id text;
  v_res jsonb;
  v_asm jsonb;
  v_questions jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT legacy_user_id INTO v_legacy_id FROM public.profiles WHERE id = v_uid;

  SELECT data INTO v_res
  FROM public.mcq_documents
  WHERE collection = 'mcq_results' AND id = p_result_id;

  IF v_res IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;

  IF NOT public.is_maashe_admin()
     AND v_res->>'userId' <> v_uid::text
     AND (v_legacy_id IS NULL OR v_res->>'userId' <> v_legacy_id) THEN
    RAISE EXCEPTION 'Unauthorized result access.';
  END IF;

  SELECT data INTO v_asm
  FROM public.mcq_documents
  WHERE collection = 'mcq_assessments' AND id = v_res->>'assessmentId';

  IF v_asm IS NOT NULL AND COALESCE((v_asm->>'showResultsImmediately')::boolean, true) = false AND NOT public.is_maashe_admin() THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT COALESCE(
    jsonb_agg(d.data ORDER BY COALESCE((d.data->>'order')::integer, 0) ASC, d.id ASC),
    '[]'::jsonb
  ) INTO v_questions
  FROM public.mcq_documents d
  WHERE d.collection = 'mcq_questions'
    AND d.data->>'assessmentId' = v_res->>'assessmentId';

  RETURN v_questions;
END;
$$;

-- 8. Row Level Security Policies
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Profiles self or admin select" ON public.profiles;
CREATE POLICY "Profiles self or admin select"
  ON public.profiles FOR SELECT
  USING (auth.uid() = id OR public.is_maashe_admin());

DROP POLICY IF EXISTS "Profiles self or admin insert" ON public.profiles;
CREATE POLICY "Profiles self or admin insert"
  ON public.profiles FOR INSERT
  WITH CHECK (auth.uid() = id OR public.is_maashe_admin());

DROP POLICY IF EXISTS "Profiles self or admin update" ON public.profiles;
CREATE POLICY "Profiles self or admin update"
  ON public.profiles FOR UPDATE
  USING (auth.uid() = id OR public.is_maashe_admin())
  WITH CHECK (auth.uid() = id OR public.is_maashe_admin());

DROP POLICY IF EXISTS "Profiles admin delete" ON public.profiles;
CREATE POLICY "Profiles admin delete"
  ON public.profiles FOR DELETE
  USING (public.is_maashe_admin());

-- Tighten RLS on public.mcq_documents
ALTER TABLE public.mcq_documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow static client read/write" ON public.mcq_documents;

DROP POLICY IF EXISTS "Admin full access on mcq_documents" ON public.mcq_documents;
CREATE POLICY "Admin full access on mcq_documents"
  ON public.mcq_documents FOR ALL
  USING (public.is_maashe_admin())
  WITH CHECK (public.is_maashe_admin());

DROP POLICY IF EXISTS "Students read published assessments" ON public.mcq_documents;
CREATE POLICY "Students read published assessments"
  ON public.mcq_documents FOR SELECT
  USING (
    auth.uid() IS NOT NULL
    AND collection = 'mcq_assessments'
    AND data->>'status' = 'Published'
  );

DROP POLICY IF EXISTS "Students read own enrollments" ON public.mcq_documents;
CREATE POLICY "Students read own enrollments"
  ON public.mcq_documents FOR SELECT
  USING (
    auth.uid() IS NOT NULL
    AND collection = 'mcq_enrollments'
    AND (
      data->>'userId' = auth.uid()::text
      OR data->>'userId' = public.current_legacy_user_id()
    )
  );

DROP POLICY IF EXISTS "Students insert own enrollments" ON public.mcq_documents;
CREATE POLICY "Students insert own enrollments"
  ON public.mcq_documents FOR INSERT
  WITH CHECK (
    auth.uid() IS NOT NULL
    AND collection = 'mcq_enrollments'
    AND data->>'userId' = auth.uid()::text
  );

DROP POLICY IF EXISTS "Students read own results" ON public.mcq_documents;
CREATE POLICY "Students read own results"
  ON public.mcq_documents FOR SELECT
  USING (
    auth.uid() IS NOT NULL
    AND collection = 'mcq_results'
    AND (
      data->>'userId' = auth.uid()::text
      OR data->>'userId' = public.current_legacy_user_id()
    )
  );

DROP POLICY IF EXISTS "Students read own retake requests" ON public.mcq_documents;
CREATE POLICY "Students read own retake requests"
  ON public.mcq_documents FOR SELECT
  USING (
    auth.uid() IS NOT NULL
    AND collection = 'mcq_retake_requests'
    AND (
      data->>'userId' = auth.uid()::text
      OR data->>'userId' = public.current_legacy_user_id()
    )
  );

DROP POLICY IF EXISTS "Students insert own pending retake requests" ON public.mcq_documents;
CREATE POLICY "Students insert own pending retake requests"
  ON public.mcq_documents FOR INSERT
  WITH CHECK (
    auth.uid() IS NOT NULL
    AND collection = 'mcq_retake_requests'
    AND data->>'userId' = auth.uid()::text
    AND data->>'status' = 'Pending'
  );

-- Enable Realtime on profiles for live Admin Dashboard updates
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'profiles'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles;
  END IF;
END $$;

-- Grant RPC execution permissions
GRANT EXECUTE ON FUNCTION public.check_email_registration(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_platform_stats() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_admin_access(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_question_counts_by_assessment() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_assessment_summary_by_code(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_exam_questions_for_student(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_exam_and_grade(text, jsonb, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_review_questions_for_result(text) TO authenticated;
