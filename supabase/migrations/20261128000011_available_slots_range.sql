-- NORDFIT · 11 · Huecos libres de un rango de días en una sola llamada (calendario del cliente)
create or replace function public.available_slots_range(p_from date, p_to date, p_trainer uuid default null)
returns table (slot_date date, start_hour smallint, trainer_id uuid, group_id uuid,
               capacity smallint, free smallint, mine boolean, available boolean)
language plpgsql stable security definer set search_path = '' as $$
declare d date;
begin
  if p_to < p_from or p_to - p_from > 62 then raise exception 'Rango de fechas no válido'; end if;
  for d in select gs::date from generate_series(p_from, p_to, interval '1 day') gs loop
    return query select * from public.available_slots(d, p_trainer);
  end loop;
end $$;
revoke all on function public.available_slots_range(date, date, uuid) from public, anon;
grant execute on function public.available_slots_range(date, date, uuid) to authenticated;
