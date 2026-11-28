-- NORDFIT · 12 · Las sesiones canceladas no se rellenan solas al generar el mes
create or replace function public.generate_month_sessions(p_month date, p_client uuid default null, p_from date default null)
returns int language plpgsql volatile security definer set search_path = '' as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_end   date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  c       record;
  d       date;
  sl      public.client_schedule;
  v_used  int;
  v_made  int := 0;
begin
  -- Desde el panel solo el dueño; sin sesión de usuario, las tareas programadas del servidor
  if (select auth.uid()) is not null and not private.is_owner() then
    raise exception 'Solo el dueño' using errcode = 'insufficient_privilege';
  end if;

  for c in
    select cl.id, cl.plan_code, cl.start_date, p.sessions_per_month
    from public.clients cl join public.plans p on p.code = cl.plan_code
    where cl.active and (p_client is null or cl.id = p_client)
      and exists (select 1 from public.client_schedule s where s.client_id = cl.id)
  loop
    -- Cuentan las sesiones vigentes y también las del horario que se cancelaron: una sesión cancelada
    -- no se vuelve a rellenar sola; queda para que el cliente la recupere dentro del mes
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
end $$;
