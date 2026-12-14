-- NORDFIT · Precio por clase y clases al mes por cliente, clientes sin acceso, datos de pago
-- · Cada cliente tiene su propio precio por clase (el del plan es solo el precio de partida)
--   y su número de clases al mes (su bono). Importe del mes = precio por clase × clases al mes.
-- · «Clientes sin acceso» (p. ej. personas mayores): sin email ni área de cliente. Solo los
--   gestiona el equipo; su horario fijo genera sus sesiones y bloquea esas horas en la agenda.
-- · Lesiones y objetivos van en campos propios (antes iban dentro de notas).

-- Precio por clase de partida de cada plan (el mismo que la web pública: «desde»)
comment on column public.plans.single_price is 'Precio por clase y persona de partida. Al dar de alta a un cliente se propone este precio, que se puede cambiar para cada cliente.';
update public.plans set single_price = 40 where code = 'personal';
update public.plans set single_price = 25 where code = 'pareja';
update public.plans set single_price = 20 where code = 'grupo';

alter table public.clients
  add column price_per_session  numeric(8,2) check (price_per_session >= 0),
  add column sessions_per_month smallint check (sessions_per_month between 1 and 40),
  add column has_access         boolean not null default true,
  add column injuries           text not null default '',
  add column goals              text not null default '';
comment on column public.clients.price_per_session is 'Precio por clase que paga este cliente (puede ser distinto del de su plan).';
comment on column public.clients.sessions_per_month is 'Clases al mes de su bono.';
comment on column public.clients.has_access is 'false = cliente sin acceso: no tiene email ni área de cliente, solo lo gestiona el equipo.';

update public.clients c set
  price_per_session  = coalesce(c.price_per_session, p.single_price),
  sessions_per_month = coalesce(c.sessions_per_month, p.sessions_per_month)
from public.plans p where p.code = c.plan_code;

alter table public.clients
  alter column price_per_session set not null,
  alter column sessions_per_month set not null,
  alter column email drop not null,
  add constraint clients_access_needs_email check (not has_access or email is not null);

-- Un cliente sin acceso no tiene cuenta
create or replace function private.clients_no_access_no_user() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not new.has_access then
    new.user_id := null;
  end if;
  return new;
end $$;
create trigger clients_no_access_no_user before insert or update on public.clients
  for each row execute function private.clients_no_access_no_user();

-- ---------- Funciones que usaban el bono del plan ----------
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
  select c.id, v_cur, round(c.price_per_session * c.sessions_per_month, 2)
  from public.clients c
  where c.active and c.start_date < (v_cur + interval '1 month')::date
  on conflict (client_id, month) do nothing;
  get diagnostics v_p = row_count;
  return jsonb_build_object('sessions_created', v_s, 'payments_created', v_p);
end $function$;

create or replace function public.generate_month_sessions(p_month date, p_client uuid default null::uuid, p_from date default null::date)
 returns integer language plpgsql security definer set search_path to '' as $function$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_end   date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  c       record;
  d       date;
  sl      public.client_schedule;
  v_used  int;
  v_made  int := 0;
begin
  if (select auth.uid()) is not null and not private.is_owner() then
    raise exception 'Solo el dueño' using errcode = 'insufficient_privilege';
  end if;

  for c in
    select cl.id, cl.plan_code, cl.start_date, cl.sessions_per_month
    from public.clients cl
    where cl.active and (p_client is null or cl.id = p_client)
      and exists (select 1 from public.client_schedule s where s.client_id = cl.id)
  loop
    select count(*) into v_used from public.bookings
    where client_id = c.id and date between v_month and v_end
      and (status <> 'cancelled' or source = 'schedule');
    for d in
      select gs::date from generate_series(
        greatest(v_month, c.start_date, coalesce(p_from, v_month), private.local_today()), v_end, interval '1 day') gs
    loop
      exit when v_used >= c.sessions_per_month;
      continue when private.is_closed(d);
      perform private.lock_day(d);
      for sl in
        select * from public.client_schedule
        where client_id = c.id and weekday = extract(isodow from d) order by start_hour
      loop
        exit when v_used >= c.sessions_per_month;
        continue when private.is_absent(sl.trainer_id, d, sl.start_hour);
        continue when exists (select 1 from public.bookings
                              where client_id = c.id and schedule_origin = d and schedule_origin_hour = sl.start_hour);
        continue when exists (select 1 from public.bookings
                              where client_id = c.id and date = d and start_hour = sl.start_hour and status <> 'cancelled');
        insert into public.bookings (client_id, date, start_hour, trainer_id, plan_code, group_id, source,
                                     schedule_origin, schedule_origin_hour)
        values (c.id, d, sl.start_hour, sl.trainer_id, c.plan_code, sl.group_id, 'schedule', d, sl.start_hour);
        v_used := v_used + 1;
        v_made := v_made + 1;
      end loop;
    end loop;
  end loop;
  return v_made;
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
           coalesce(pay.amount, round(c.price_per_session * c.sessions_per_month, 2)),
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
  select c.id, v_month, round(c.price_per_session * c.sessions_per_month, 2), p_method, now()
  from public.clients c where c.id = v_client
  on conflict (client_id, month) do update
    set method = excluded.method, client_notified_at = now()
    where public.payments.status = 'pending'
  returning id into v_id;
  if v_id is null then raise exception 'Ese mes ya está pagado'; end if;
  return v_id;
end $function$;

create or replace function public.request_change(p_booking uuid, p_date date, p_hour numeric, p_trainer uuid default null::uuid, p_note text default ''::text)
 returns uuid language plpgsql security definer set search_path to '' as $function$
declare
  v_client uuid := private.my_client_id();
  b        public.bookings;
  s        record;
  v_total  int;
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
    select c.sessions_per_month into v_total from public.clients c where c.id = v_client;
    if private.month_used(v_client, p_date)
       + (select count(*) from public.change_requests r
          where r.client_id = v_client and r.booking_id is null and r.status = 'pending'
            and date_trunc('month', r.to_date) = date_trunc('month', p_date)) >= v_total then
      raise exception 'Ya tienes todas las sesiones de ese mes';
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

-- ---------- Datos de pago y contacto del estudio ----------
update public.settings set
  bank_holder   = 'Sergio Suárez Arroyo',
  iban          = 'ES52 0049 1108 2227 1049 9421',
  bizum_phone   = '687 38 69 17',
  contact_email = 'nordfit90@gmail.com';

-- Si se crea un cliente sin precio o sin clases al mes, se toman los de su plan
create or replace function private.clients_pricing_defaults() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.price_per_session is null or new.sessions_per_month is null then
    select coalesce(new.price_per_session, p.single_price, 0), coalesce(new.sessions_per_month, p.sessions_per_month)
      into new.price_per_session, new.sessions_per_month
    from public.plans p where p.code = new.plan_code;
  end if;
  return new;
end $$;
create trigger clients_pricing_defaults before insert on public.clients
  for each row execute function private.clients_pricing_defaults();
