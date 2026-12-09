-- Cuidamos · suscripción del plan Familia (Stripe), una por familia.
-- Pégalo en Supabase → SQL Editor → Run. Se puede ejecutar más de una vez.
-- La escribe sólo la Edge Function «stripe-webhook»; los miembros de la familia la pueden leer.

create table if not exists public.subscriptions (
  family_id uuid primary key references public.families on delete cascade,
  status text not null,                 -- active | trialing | past_due | canceled | unpaid | incomplete…
  plan text,                            -- month | year
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  stripe_customer text,
  stripe_subscription text unique,
  updated_at timestamptz not null default now()
);
alter table public.subscriptions enable row level security;
revoke all on public.subscriptions from anon, authenticated;
grant select on public.subscriptions to authenticated;
grant select, insert, update, delete on public.subscriptions to service_role;
drop policy if exists "ver la suscripción de mi familia" on public.subscriptions;
create policy "ver la suscripción de mi familia" on public.subscriptions for select to authenticated
  using (public.is_member(family_id));

-- La función necesita comprobar que la familia existe antes de guardar un pago
grant select on public.families to service_role;
