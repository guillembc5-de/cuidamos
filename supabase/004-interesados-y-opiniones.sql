-- Cuidamos · interesados (página de presentación) y opiniones (dentro de la app).
-- Pégalo en Supabase → SQL Editor → Run. Se puede ejecutar más de una vez.
-- Cualquiera puede ESCRIBIR, nadie puede LEER desde la app: se leen en Table Editor.

create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  email text not null check (length(email) between 5 and 200 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role text check (role is null or length(role) <= 60),
  message text check (message is null or length(message) <= 1000),
  source text check (source is null or length(source) <= 60),
  created_at timestamptz not null default now()
);
alter table public.leads enable row level security;
revoke all on public.leads from anon, authenticated;
grant insert on public.leads to anon, authenticated;
drop policy if exists "dejar mi email" on public.leads;
create policy "dejar mi email" on public.leads for insert to anon, authenticated with check (true);

create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  rating int check (rating between 1 and 5),
  message text check (message is null or length(message) <= 2000),
  contact text check (contact is null or length(contact) <= 200),
  user_id uuid default auth.uid(),
  app_version text check (app_version is null or length(app_version) <= 20),
  created_at timestamptz not null default now()
);
alter table public.feedback enable row level security;
revoke all on public.feedback from anon, authenticated;
grant insert on public.feedback to anon, authenticated;
drop policy if exists "dar mi opinión" on public.feedback;
create policy "dar mi opinión" on public.feedback for insert to anon, authenticated
  with check (user_id is null or user_id = auth.uid());
