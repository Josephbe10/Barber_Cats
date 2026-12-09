-- BORRADO CONTROLADO DE DATOS GENERADOS POR scripts/simulate-reservations.mjs
-- Ejecutar únicamente en STAGING y después de revisar los registros afectados.
begin;
delete from public.loyalty_events
where customer_id in (select id from public.customers where full_name like 'SIMULACION BARBER CATS %');
delete from public.appointments
where customer_id in (select id from public.customers where full_name like 'SIMULACION BARBER CATS %');
delete from public.loyalty_accounts
where customer_id in (select id from public.customers where full_name like 'SIMULACION BARBER CATS %');
delete from public.customers
where full_name like 'SIMULACION BARBER CATS %';
commit;
