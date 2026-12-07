-- Cuidamos · esquema de Supabase
-- Pégalo entero en Supabase → SQL Editor → New query → Run. Se puede ejecutar más de una vez.

create extension if not exists pgcrypto;

-- Una familia = un grupo que cuida a una persona. Se une gente con un código de 6 letras.
create table if not exists public.families (
  id uuid primary key default gen_random_uuid(),
  code text unique not null default upper(substr(md5(gen_random_uuid()::text), 1, 6)),
  created_at timestamptz not null default now()
);

-- Qué cuentas (usuarios con email) pertenecen a cada familia.
create table if not exists public.family_users (
  family_id uuid not null references public.families on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (family_id, user_id)
);

-- Todos los datos de la app: un registro por cosa (medicamento, toma, turno, cita, gasto…).
-- kind: settings | member | med | dose | shift | appt | expense | log
create table if not exists public.items (
  family_id uuid not null references public.families on delete cascade,
  kind text not null,
  id text not null,
  data jsonb,
  deleted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (family_id, kind, id)
);
create index if not exists items_family_updated on public.items (family_id, updated_at);

create or replace function public.touch_item() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  new.created_at := old.created_at;
  return new;
end $$;
drop trigger if exists items_touch on public.items;
create trigger items_touch before update on public.items for each row execute function public.touch_item();

-- ¿El usuario actual pertenece a esta familia?
create or replace function public.is_member(f uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from family_users where family_id = f and user_id = auth.uid());
$$;

-- Crear una familia nueva y entrar en ella.
create or replace function public.create_family() returns public.families
language plpgsql security definer set search_path = public as $$
declare fam families;
begin
  if auth.uid() is null then raise exception 'Hay que iniciar sesión'; end if;
  insert into families default values returning * into fam;
  insert into family_users (family_id, user_id) values (fam.id, auth.uid());
  return fam;
end $$;

-- Unirse a una familia con su código.
create or replace function public.join_family(p_code text) returns public.families
language plpgsql security definer set search_path = public as $$
declare fam families;
begin
  if auth.uid() is null then raise exception 'Hay que iniciar sesión'; end if;
  select * into fam from families where code = upper(trim(p_code));
  if fam.id is null then raise exception 'Código no válido'; end if;
  insert into family_users (family_id, user_id) values (fam.id, auth.uid()) on conflict do nothing;
  return fam;
end $$;

-- Salir de una familia.
create or replace function public.leave_family(f uuid) returns void
language sql security definer set search_path = public as $$
  delete from family_users where family_id = f and user_id = auth.uid();
$$;

revoke all on function public.create_family() from anon;
revoke all on function public.join_family(text) from anon;
revoke all on function public.leave_family(uuid) from anon;

-- Permisos de la API: sólo usuarios con sesión, y sólo lo que la app necesita.
revoke all on public.families, public.family_users, public.items from anon;
grant select on public.families, public.family_users to authenticated;
grant select, insert, update on public.items to authenticated;
grant execute on function public.is_member(uuid), public.create_family(), public.join_family(text), public.leave_family(uuid) to authenticated;

-- Seguridad: cada uno sólo ve y toca los datos de sus familias.
alter table public.families enable row level security;
alter table public.family_users enable row level security;
alter table public.items enable row level security;

drop policy if exists "ver mis familias" on public.families;
create policy "ver mis familias" on public.families for select to authenticated using (public.is_member(id));

drop policy if exists "ver miembros de mis familias" on public.family_users;
create policy "ver miembros de mis familias" on public.family_users for select to authenticated using (public.is_member(family_id));

drop policy if exists "leer datos de mi familia" on public.items;
create policy "leer datos de mi familia" on public.items for select to authenticated using (public.is_member(family_id));
drop policy if exists "crear datos en mi familia" on public.items;
create policy "crear datos en mi familia" on public.items for insert to authenticated with check (public.is_member(family_id));
drop policy if exists "cambiar datos de mi familia" on public.items;
create policy "cambiar datos de mi familia" on public.items for update to authenticated
  using (public.is_member(family_id)) with check (public.is_member(family_id));
-- No se borran filas: se marcan con deleted = true para que el resto de móviles se enteren.

-- Tiempo real: avisar a los móviles cuando cambia algo.
do $$ begin
  alter publication supabase_realtime add table public.items;
exception when duplicate_object then null; end $$;

-- Sale de todas sus familias; las familias que se quedan sin nadie se borran con todos sus datos.
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Hay que iniciar sesión'; end if;
  delete from auth.users where id = me;            -- arrastra family_users y sesiones
  delete from families f where not exists (select 1 from family_users u where u.family_id = f.id); -- arrastra items
end $$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
