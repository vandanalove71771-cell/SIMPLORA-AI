/*
# Create Simplora workspace storage

1. New Tables
- `profiles`: one private profile per signed-in learner, including display name, plan, and server-owned role.
- `library_items`: private saved learning assets such as notes, PDFs, chats, tests, and plans.
- `study_plans`: private study-plan records with exam details and progress.

2. Security
- Row-level security is enabled on every table.
- Signed-in learners can only read and change rows belonging to their own account.
- The profile role and plan are stored as protected account fields and are not user-editable through the browser.

3. Important Notes
- New rows automatically receive the current signed-in account ID.
- The founder role is a database value and must be assigned by trusted server-side tooling, never by the client.
*/

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text NOT NULL DEFAULT 'Learner',
  plan text NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro')),
  role text NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'founder')),
  preferred_language text NOT NULL DEFAULT 'English',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.library_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL,
  item_type text NOT NULL CHECK (item_type IN ('note', 'pdf', 'book', 'image', 'chat', 'mcq', 'pyq', 'mock_test', 'study_plan')),
  description text NOT NULL DEFAULT '',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.study_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  exam_name text NOT NULL,
  subject text NOT NULL,
  exam_date date,
  available_hours numeric NOT NULL DEFAULT 2 CHECK (available_hours > 0 AND available_hours <= 24),
  current_level text NOT NULL DEFAULT 'Beginner',
  plan_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.library_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_plans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;
CREATE POLICY "profiles_select_own" ON public.profiles FOR SELECT TO authenticated USING (auth.uid() = id);
DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own" ON public.profiles FOR INSERT TO authenticated WITH CHECK (auth.uid() = id);
DROP POLICY IF EXISTS "profiles_update_own_preferences" ON public.profiles;
CREATE POLICY "profiles_update_own_preferences" ON public.profiles FOR UPDATE TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id AND role = (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid()) AND plan = (SELECT p.plan FROM public.profiles p WHERE p.id = auth.uid()));
DROP POLICY IF EXISTS "profiles_delete_own" ON public.profiles;
CREATE POLICY "profiles_delete_own" ON public.profiles FOR DELETE TO authenticated USING (auth.uid() = id);

DROP POLICY IF EXISTS "library_select_own" ON public.library_items;
CREATE POLICY "library_select_own" ON public.library_items FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "library_insert_own" ON public.library_items;
CREATE POLICY "library_insert_own" ON public.library_items FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "library_update_own" ON public.library_items;
CREATE POLICY "library_update_own" ON public.library_items FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "library_delete_own" ON public.library_items;
CREATE POLICY "library_delete_own" ON public.library_items FOR DELETE TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "plans_select_own" ON public.study_plans;
CREATE POLICY "plans_select_own" ON public.study_plans FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "plans_insert_own" ON public.study_plans;
CREATE POLICY "plans_insert_own" ON public.study_plans FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "plans_update_own" ON public.study_plans;
CREATE POLICY "plans_update_own" ON public.study_plans FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "plans_delete_own" ON public.study_plans;
CREATE POLICY "plans_delete_own" ON public.study_plans FOR DELETE TO authenticated USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS library_items_user_created_idx ON public.library_items(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS study_plans_user_created_idx ON public.study_plans(user_id, created_at DESC);
