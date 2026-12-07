-- Cuidamos · avisos push de medicación con la app cerrada.
-- Pégalo en Supabase → SQL Editor → Run. Se puede ejecutar más de una vez.
-- Antes: desplegar la Edge Function «avisos» (supabase/functions/avisos/index.ts) SIN «Verify JWT».

-- Cada móvil que acepta avisos deja aquí su suscripción.
create table if not exists public.push_subs (
  endpoint text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  family_id uuid not null references public.families on delete cascade,
  member_id text,                       -- quién es en la familia (para no avisarle de lo que acaba de dar él)
  tz text not null default 'Europe/Madrid',
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
alter table public.push_subs enable row level security;
revoke all on public.push_subs from anon;
grant select, insert, update, delete on public.push_subs to authenticated;

drop policy if exists "mis suscripciones: ver" on public.push_subs;
create policy "mis suscripciones: ver" on public.push_subs for select to authenticated using (user_id = auth.uid());
drop policy if exists "mis suscripciones: crear" on public.push_subs;
create policy "mis suscripciones: crear" on public.push_subs for insert to authenticated
  with check (user_id = auth.uid() and public.is_member(family_id));
drop policy if exists "mis suscripciones: cambiar" on public.push_subs;
create policy "mis suscripciones: cambiar" on public.push_subs for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and public.is_member(family_id));
drop policy if exists "mis suscripciones: borrar" on public.push_subs;
create policy "mis suscripciones: borrar" on public.push_subs for delete to authenticated using (user_id = auth.uid());

-- Avisos ya enviados (para no repetir). Sólo la Edge Function los toca.
create table if not exists public.push_sent (
  family_id uuid not null references public.families on delete cascade,
  key text not null,
  sent_at timestamptz not null default now(),
  primary key (family_id, key)
);
alter table public.push_sent enable row level security;
revoke all on public.push_sent from anon, authenticated;

-- Claves VAPID: la Edge Function las crea sola la primera vez. Nadie más puede leerlas.
create table if not exists public.push_keys (
  id int primary key default 1 check (id = 1),
  public_key text not null,
  private_key text not null
);
alter table public.push_keys enable row level security;
revoke all on public.push_keys from anon, authenticated;

-- La Edge Function entra con el rol de servicio: darle sólo lo que usa.
grant select, insert, update, delete on public.push_subs, public.push_sent, public.push_keys to service_role;
grant select on public.items to service_role;

-- Cada minuto, llamar a la función que mira qué tomas tocan y avisa.
create extension if not exists pg_net;
create extension if not exists pg_cron;
select cron.unschedule('cuidamos-avisos') where exists (select 1 from cron.job where jobname = 'cuidamos-avisos');
select cron.schedule('cuidamos-avisos', '* * * * *', $$
  select net.http_post(
    url := 'https://dxswbpzcaifodjhdmjqu.supabase.co/functions/v1/avisos',
    headers := '{"Content-Type": "application/json"}'::jsonb,
    body := '{}'::jsonb)
$$);
