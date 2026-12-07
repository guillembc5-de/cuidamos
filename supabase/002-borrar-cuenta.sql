-- Cuidamos · borrar la cuenta del usuario que lo pide (email incluido).
-- Pégalo en Supabase → SQL Editor → Run. Se puede ejecutar más de una vez.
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
