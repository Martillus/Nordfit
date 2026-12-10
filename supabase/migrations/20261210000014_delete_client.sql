-- NORDFIT · 14 · Borrar un cliente (solo el dueño)
-- Borra la ficha del cliente y todo lo suyo: horario fijo, sesiones, solicitudes, recordatorios,
-- pagos y justificantes, y su cuenta de acceso. Su pareja se queda sin pareja.
-- Queda constancia en el historial de cambios (audit_log). Para quien solo se va del estudio,
-- lo recomendable es darlo de baja (active = false) y conservar su historial.
create or replace function public.delete_client(p_client uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  c        public.clients;
  v_sess   int;
  v_pays   int;
  v_user   uuid;
begin
  if not private.is_owner() then
    raise exception 'Solo el dueño puede borrar clientes' using errcode = 'insufficient_privilege';
  end if;
  select * into c from public.clients where id = p_client for update;
  if not found then raise exception 'Este cliente ya no existe'; end if;

  select count(*) into v_sess from public.bookings where client_id = p_client;
  select count(*) into v_pays from public.payments where client_id = p_client;
  v_user := c.user_id;

  delete from public.payment_receipts where client_id = p_client;
  delete from public.payments where client_id = p_client;
  delete from public.clients where id = p_client;   -- el resto se borra en cascada

  -- Su cuenta de acceso, salvo que sea también de una persona del equipo
  if v_user is not null and not exists (select 1 from public.staff where user_id = v_user) then
    delete from auth.users where id = v_user;
  end if;
  return jsonb_build_object('name', c.full_name, 'sessions', v_sess, 'payments', v_pays);
end $$;
revoke all on function public.delete_client(uuid) from public, anon;
grant execute on function public.delete_client(uuid) to authenticated;
