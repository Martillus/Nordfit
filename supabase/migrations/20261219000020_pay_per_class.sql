-- NORDFIT · Pago del mes = clases hechas en el mes × precio por clase
-- El bono (clases al mes) ya no es un mínimo: solo indica las clases fijas previstas.
-- «Clases del mes» = sesiones programadas + canceladas tarde (las que cuentan).
create or replace function private.month_amount(p_client uuid, p_month date)
 returns numeric language sql stable security definer set search_path to '' as $$
  select round(c.price_per_session * private.month_used(c.id, p_month), 2)
  from public.clients c where c.id = p_client
$$;

-- Recalcula los pagos pendientes con la nueva regla
select private.refresh_payment(p.client_id, p.month) from public.payments p where p.status = 'pending';
