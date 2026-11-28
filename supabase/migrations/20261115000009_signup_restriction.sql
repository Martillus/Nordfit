-- NORDFIT · 9 · Solo pueden entrar las personas registradas
-- Hook «Before User Created» de Supabase Auth: antes de crear una cuenta de acceso comprueba que
-- el email esté dado de alta como cliente activo o como miembro activo del equipo. Si no, rechaza
-- el registro y no se envía enlace. Así nadie entra al área de clientes hasta que Sergio lo da de alta.
--
-- PASO MANUAL (no se puede activar desde SQL): en el panel de Supabase, Authentication → Hooks →
-- «Before User Created» → tipo Postgres function → public.hook_only_registered_users.

create or replace function public.hook_only_registered_users(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(nullif(trim(event -> 'user' ->> 'email'), ''));
begin
  if v_email is not null and (
       exists (select 1 from public.clients c where lower(c.email::text) = v_email and c.active)
    or exists (select 1 from public.staff s   where lower(s.email::text) = v_email and s.active)
  ) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'message', 'Este email no está registrado. Si eres cliente de Nordfit, pide a Sergio que te dé de alta.',
    'http_code', 403));
end $$;

grant execute on function public.hook_only_registered_users(jsonb) to supabase_auth_admin;
revoke execute on function public.hook_only_registered_users(jsonb) from authenticated, anon, public;
-- El enlace automático de cuentas (trigger en auth.users) usa funciones del esquema private
grant usage on schema private to supabase_auth_admin;
