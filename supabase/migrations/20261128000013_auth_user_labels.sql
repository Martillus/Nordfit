-- NORDFIT · 13 · Etiqueta en la lista de usuarios de Supabase (Authentication → Users)
-- Cada cuenta muestra si es Admin (equipo) o Cliente:
--   · Display name: «Sergio — Admin (dueño)», «Ana López — Cliente»
--   · app_metadata.nordfit_role: 'admin' o 'cliente' (solo lo cambia el servidor)
-- Se mantiene sola al enlazar una cuenta, cambiar el nombre o el cargo.

create or replace function private.label_auth_user(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  s public.staff;
  c public.clients;
  v_name text; v_role text;
begin
  if p_user is null then return; end if;
  select * into s from public.staff where user_id = p_user;
  if found then
    v_name := s.name || ' — Admin (' || s.title || ')' || case when s.active then '' else ' · inactivo' end;
    v_role := 'admin';
  else
    select * into c from public.clients where user_id = p_user;
    if not found then return; end if;
    v_name := c.full_name || ' — Cliente' || case when c.active then '' else ' · de baja' end;
    v_role := 'cliente';
  end if;
  update auth.users
    set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('display_name', v_name),
        raw_app_meta_data  = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('nordfit_role', v_role)
  where id = p_user;
end $$;

create or replace function private.label_auth_user_trg()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.label_auth_user(new.user_id);
  return null;
end $$;

create trigger staff_label_auth_user after insert or update of user_id, name, title, active on public.staff
  for each row execute function private.label_auth_user_trg();
create trigger clients_label_auth_user after insert or update of user_id, full_name, active on public.clients
  for each row execute function private.label_auth_user_trg();

-- Cuentas que ya existen
select private.label_auth_user(user_id) from public.staff where user_id is not null;
select private.label_auth_user(user_id) from public.clients where user_id is not null;
