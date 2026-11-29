-- MAASHE EvalX — Supabase PostgreSQL Schema
-- Run this once in Supabase Dashboard -> SQL Editor -> New Query

CREATE TABLE IF NOT EXISTS public.mcq_documents (
  collection text NOT NULL,
  id text NOT NULL,
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection, id)
);

CREATE INDEX IF NOT EXISTS idx_mcq_documents_collection
  ON public.mcq_documents (collection);

CREATE INDEX IF NOT EXISTS idx_mcq_documents_email
  ON public.mcq_documents ((data->>'email'));

CREATE INDEX IF NOT EXISTS idx_mcq_documents_username
  ON public.mcq_documents ((data->>'username'));

CREATE INDEX IF NOT EXISTS idx_mcq_documents_code
  ON public.mcq_documents ((data->>'enrollmentCode'));

ALTER TABLE public.mcq_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow static client read/write" ON public.mcq_documents;
CREATE POLICY "Allow static client read/write"
  ON public.mcq_documents
  FOR ALL
  USING (true)
  WITH CHECK (true);

-- Enable Realtime updates on mcq_documents (optional but recommended for live Admin Dashboard)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'mcq_documents'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.mcq_documents;
  END IF;
END $$;
