-- NORDFIT · Clases extra y pago del mes = todas las clases del mes
-- · El bono (clases al mes) se cobra cada mes: precio por clase × clases del bono.
-- · El cliente puede pedir clases además de su bono (o sin bono: 0 clases al mes = paga
--   por clase). El entrenador o el dueño las aceptan como cualquier solicitud.
-- · Importe del mes = precio por clase × el mayor de (clases del bono, clases del mes).
--   «Clases del mes» = sesiones programadas + canceladas tarde (las que cuentan).
--   Recuperar una sesión cancelada con tiempo no cuesta: la cancelada deja de contar.
-- · El importe de los pagos pendientes se actualiza solo al añadir, mover o cancelar
--   sesiones y al cambiar el precio o el bono del cliente. Un mes ya pagado no se toca.

alter table public.clients drop constraint clients_sessions_per_month_check;
alter table public.clients add constraint clients_sessions_per_month_check
  check (sessions_per_month between 0 and 40);
comment on column public.clients.sessions_per_month is 'Clases al mes de su bono. 0 = sin bono: paga solo las clases que coge.';

-- Importe del mes de un cliente
create or replace function private.month_amount(p_client uuid, p_month date)
 returns numeric language sql stable security definer set search_path to '' as $$
  select round(c.price_per_session * greatest(c.sessions_per_month, private.month_used(c.id, p_month)), 2)
  from public.clients c where c.id = p_client
$$;

-- Recalcula el pago pendiente de ese mes (si existe)
create or replace function private.refresh_payment(p_client uuid, p_month date)
 returns void language plpgsql security definer set search_path to '' as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_amount numeric := private.month_amount(p_client, v_month);
begin
  update public.payments set amount = v_amount
  where client_id = p_client and month = v_month and status = 'pending'
    and amount is distinct from v_amount;
end $$;

create or replace function private.bookings_refresh_payment() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if tg_op <> 'INSERT' then
    perform private.refresh_payment(old.client_id, old.date);
  end if;
  if tg_op <> 'DELETE' and (tg_op = 'INSERT' or new.client_id <> old.client_id
       or date_trunc('month', new.date) <> date_trunc('month', old.date)) then
    perform private.refresh_payment(new.client_id, new.date);
  end if;
  return null;
end $$;
create trigger bookings_refresh_payment
  after insert or delete or update of status, date, client_id on public.bookings
  for each row execute function private.bookings_refresh_payment();

create or replace function private.clients_refresh_payments() returns trigger
language plpgsql security definer set search_path to '' as $$
declare m date;
begin
  for m in select p.month from public.payments p
           where p.client_id = new.id and p.status = 'pending'
             and p.month >= date_trunc('month', private.local_today())::date
  loop
    perform private.refresh_payment(new.id, m);
  end loop;
  return null;
end $$;
create trigger clients_refresh_payments
  after update of price_per_session, sessions_per_month on public.clients
  for each row execute function private.clients_refresh_payments();

-- ---------- Funciones que calculaban el importe solo con el bono ----------
create or replace function public.ensure_months()
 returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  v_cur  date := date_trunc('month', private.local_today())::date;
  v_s    int;
  v_p    int;
begin
  if (select auth.uid()) is not null and not private.is_owner() then
    raise exception 'Solo el dueño' using errcode = 'insufficient_privilege';
  end if;
  v_s := public.generate_month_sessions(v_cur) + public.generate_month_sessions((v_cur + interval '1 month')::date);
  insert into public.payments (client_id, month, amount)
  select c.id, v_cur, private.month_amount(c.id, v_cur)
  from public.clients c
  where c.active and c.start_date < (v_cur + interval '1 month')::date
  on conflict (client_id, month) do nothing;
  get diagnostics v_p = row_count;
  -- Por si algo cambió sin pasar por los disparadores
  update public.payments p set amount = private.month_amount(p.client_id, p.month)
  where p.status = 'pending' and p.month = v_cur
    and p.amount is distinct from private.month_amount(p.client_id, p.month);
  return jsonb_build_object('sessions_created', v_s, 'payments_created', v_p);
end $function$;

create or replace function public.month_usage(p_client uuid default null::uuid, p_month date default null::date)
 returns table(month date, sessions_total integer, sessions_used integer, sessions_left integer, amount numeric, payment_status payment_status, client_notified boolean)
 language plpgsql stable security definer set search_path to '' as $function$
#variable_conflict use_column
declare
  v_client uuid := coalesce(p_client, private.my_client_id());
  v_month  date := date_trunc('month', coalesce(p_month, private.local_today()))::date;
begin
  if v_client is null or not (
       v_client = private.my_client_id()
       or private.is_owner()
       or (private.is_staff() and private.trainer_sees_client(v_client))) then
    raise exception 'Sin acceso' using errcode = 'insufficient_privilege';
  end if;
  return query
    select v_month, c.sessions_per_month::int, private.month_used(c.id, v_month),
           greatest(0, c.sessions_per_month - private.month_used(c.id, v_month))::int,
           coalesce(pay.amount, private.month_amount(c.id, v_month)),
           coalesce(pay.status, 'pending'::public.payment_status),
           (pay.client_notified_at is not null and pay.status = 'pending')
    from public.clients c
    left join public.payments pay on pay.client_id = c.id and pay.month = v_month
    where c.id = v_client;
end $function$;

create or replace function public.notify_payment(p_month date, p_method payment_method)
 returns uuid language plpgsql security definer set search_path to '' as $function$
declare
  v_client uuid := private.my_client_id();
  v_month  date := date_trunc('month', p_month)::date;
  v_id     uuid;
begin
  if v_client is null then
    raise exception 'Solo disponible para clientes' using errcode = 'insufficient_privilege';
  end if;
  if v_month < date_trunc('month', private.local_today())::date - interval '2 months'
     or v_month > date_trunc('month', private.local_today())::date + interval '3 months' then
    raise exception 'Mes no válido';
  end if;
  insert into public.payments (client_id, month, amount, method, client_notified_at)
  values (v_client, v_month, private.month_amount(v_client, v_month), p_method, now())
  on conflict (client_id, month) do update
    set method = excluded.method, client_notified_at = now(), amount = excluded.amount
    where public.payments.status = 'pending'
  returning id into v_id;
  if v_id is null then raise exception 'Ese mes ya está pagado'; end if;
  return v_id;
end $function$;

-- Pedir clase: ya no se limita al bono (las que pasen del bono se cobran aparte).
-- Solo un tope de 12 solicitudes de clase pendientes por mes para evitar abusos.
create or replace function public.request_change(p_booking uuid, p_date date, p_hour numeric, p_trainer uuid default null::uuid, p_note text default ''::text)
 returns uuid language plpgsql security definer set search_path to '' as $function$
declare
  v_client uuid := private.my_client_id();
  b        public.bookings;
  s        record;
  v_id     uuid;
begin
  if v_client is null then
    raise exception 'Solo disponible para clientes' using errcode = 'insufficient_privilege';
  end if;
  perform private.lock_day(p_date);

  if p_booking is not null then
    select * into b from public.bookings where id = p_booking and client_id = v_client for update;
    if not found then raise exception 'Sesión no encontrada'; end if;
    if b.status <> 'scheduled' or private.slot_ts(b.date, b.start_hour) <= now() then
      raise exception 'Esta sesión ya no se puede cambiar';
    end if;
    if exists (select 1 from public.change_requests where booking_id = p_booking and status = 'pending') then
      raise exception 'Ya tienes un cambio pendiente para esa sesión';
    end if;
  else
    if private.slot_ts(p_date, p_hour) <= now() then
      raise exception 'Esa hora ya ha pasado';
    end if;
    if exists (select 1 from public.bookings
               where client_id = v_client and date = p_date and start_hour = p_hour and status = 'scheduled') then
      raise exception 'Ya tienes una sesión a esa hora';
    end if;
    if exists (select 1 from public.change_requests r
               where r.client_id = v_client and r.booking_id is null and r.status = 'pending'
                 and r.to_date = p_date and r.to_hour = p_hour) then
      raise exception 'Ya has pedido esa clase';
    end if;
    if (select count(*) from public.change_requests r
        where r.client_id = v_client and r.booking_id is null and r.status = 'pending'
          and date_trunc('month', r.to_date) = date_trunc('month', p_date)) >= 12 then
      raise exception 'Tienes muchas clases pendientes de confirmar ese mes. Espera a que te respondan.';
    end if;
  end if;

  select * into s from public.available_slots(p_date, p_trainer) a where a.start_hour = p_hour limit 1;
  if not found or not s.available then
    raise exception 'Ese hueco ya no está libre. Elige otro.';
  end if;

  insert into public.change_requests (client_id, booking_id, from_date, from_hour, from_trainer_id,
                                      to_date, to_hour, to_trainer_id, to_group_id, approver_id, note)
  values (v_client, b.id, b.date, b.start_hour, b.trainer_id,
          p_date, p_hour, s.trainer_id, s.group_id, coalesce(b.trainer_id, s.trainer_id), coalesce(p_note, ''))
  returning id into v_id;
  return v_id;
end $function$;

-- Pone al día los pagos pendientes que ya existen
update public.payments p set amount = private.month_amount(p.client_id, p.month)
where p.status = 'pending' and p.amount is distinct from private.month_amount(p.client_id, p.month);
