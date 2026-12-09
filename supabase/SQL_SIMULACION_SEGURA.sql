-- ============================================================================
-- THE BARBER CATS — MIGRACIÓN PARA SIMULACIONES SEGURAS
-- Idempotente. Ejecutar completa en Supabase -> SQL Editor -> Run.
-- Cierra consulta/cancelación solo con teléfono y conserva reservar por RPC.
-- No crea OTP ni Turnstile; el abuso/spam residual se limita por teléfono,
-- pero una persona puede usar números distintos. No es hardening final.
-- ============================================================================

begin;

-- 1. Eliminar RPC inseguras si existen.
drop function if exists public.lookup_customer_public(text);
drop function if exists public.cancel_appointment_by_phone(uuid, text);

-- 2. RLS activo en todas las tablas del sistema.
alter table public.services enable row level security;
alter table public.customers enable row level security;
alter table public.appointments enable row level security;
alter table public.loyalty_accounts enable row level security;
alter table public.loyalty_events enable row level security;
alter table public.promotions enable row level security;

-- 3. Quitar políticas públicas/permisivas en tablas sensibles.
--    Se conservan las políticas admin_all_* ya instaladas.
do $$
declare pol record;
begin
  for pol in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename in ('customers','appointments','loyalty_accounts','loyalty_events')
      and policyname not like 'admin_all_%'
  loop
    execute format('drop policy if exists %I on %I.%I', pol.policyname, pol.schemaname, pol.tablename);
  end loop;
end $$;

-- 4. Grants directos mínimos. La escritura pública solo ocurre vía RPC.
revoke all on public.customers, public.appointments,
  public.loyalty_accounts, public.loyalty_events
  from public, anon;
revoke insert, update, delete on public.services, public.promotions
  from public, anon;
grant select on public.services, public.promotions to anon, authenticated;

-- 5. Disponibilidad: solo intervalos ocupados, sin datos personales.
create or replace function public.get_booked_slots(p_date date)
returns table (start_at timestamptz, end_at timestamptz, status text)
language sql
security definer
set search_path = public
as $$
  select a.start_at, a.end_at, a.status
  from public.appointments a
  where a.status <> 'cancelled'
    and (a.start_at at time zone 'America/Mexico_City')::date = p_date
  order by a.start_at asc;
$$;
revoke all on function public.get_booked_slots(date) from public;
grant execute on function public.get_booked_slots(date) to anon, authenticated;

-- 6. Reservación pública validada, con límites por teléfono.
create or replace function public.create_public_booking(
  p_full_name text,
  p_phone text,
  p_service_id uuid,
  p_start_at timestamptz,
  p_marketing_opt_in boolean default false,
  p_promo_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean_phone text;
  v_clean_name text;
  v_service record;
  v_promo record;
  v_start_at timestamptz;
  v_end_at timestamptz;
  v_local_ts timestamp;
  v_local_end_ts timestamp;
  v_local_dow int;
  v_final_price numeric(10,2);
  v_customer record;
  v_appointment record;
begin
  v_clean_phone := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  if length(v_clean_phone) < 10 or length(v_clean_phone) > 15 then
    raise exception 'Ingresa un número de teléfono válido de al menos 10 dígitos.';
  end if;

  v_clean_name := left(trim(coalesce(p_full_name, '')), 80);
  if length(v_clean_name) < 2 then
    raise exception 'Ingresa tu nombre completo para registrar la cita.';
  end if;

  select * into v_service
  from public.services
  where id = p_service_id and active = true
  limit 1;
  if not found then
    raise exception 'El servicio seleccionado no está disponible.';
  end if;

  v_start_at := date_trunc('minute', p_start_at);
  v_end_at := v_start_at + make_interval(mins => v_service.duration_minutes);

  if v_start_at <= now() then
    raise exception 'Ese horario ya pasó. Elige una hora futura disponible.';
  end if;
  if v_start_at > now() + interval '60 days' then
    raise exception 'Solo se puede reservar con hasta 60 días de anticipación.';
  end if;

  v_local_ts := v_start_at at time zone 'America/Mexico_City';
  v_local_end_ts := v_end_at at time zone 'America/Mexico_City';
  v_local_dow := extract(dow from v_local_ts)::int;

  if extract(minute from v_local_ts)::int not in (0, 30) then
    raise exception 'Elige un horario en punto o y media.';
  end if;
  if v_local_ts::time < time '10:00'
     or v_local_end_ts::date <> v_local_ts::date
     or v_local_end_ts::time > time '21:00' then
    raise exception 'El horario de atención es de 10:00 AM a 9:00 PM.';
  end if;
  if position('jueves' in lower(v_service.name)) > 0 and v_local_dow <> 4 then
    raise exception 'La Promo Jueves Estudiantes es exclusiva de los días jueves.';
  end if;

  -- Serializa por teléfono y por horario: límites y anti-empalme sin carreras.
  perform pg_advisory_xact_lock(hashtext('barber-phone:' || v_clean_phone));
  perform pg_advisory_xact_lock(hashtext('barber-slot:' || to_char(v_start_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI')));

  if exists (
    select 1 from public.appointments a
    where a.status <> 'cancelled'
      and a.start_at < v_end_at
      and a.end_at > v_start_at
  ) then
    raise exception 'Ese horario acaba de ser reservado por otra persona. Elige otro horario disponible.';
  end if;

  v_final_price := v_service.price;
  if p_promo_id is not null then
    select * into v_promo
    from public.promotions
    where id = p_promo_id
      and active = true
      and (promo_date is null or promo_date = v_local_ts::date)
    limit 1;
    if found and v_promo.promo_price is not null and v_promo.promo_price >= 0 then
      v_final_price := v_promo.promo_price;
    end if;
  end if;

  select * into v_customer
  from public.customers
  where phone = v_clean_phone
  limit 1;

  if not found then
    insert into public.customers (full_name, phone, marketing_opt_in)
    values (v_clean_name, v_clean_phone, coalesce(p_marketing_opt_in, false))
    returning * into v_customer;
  end if;
  -- Si el teléfono ya existe no se sobrescriben nombre ni consentimiento:
  -- quien reserva no ha demostrado ser titular del número.

  -- Límites razonables contra abuso en simulaciones públicas.
  if (
    select count(*) from public.appointments a
    where a.customer_id = v_customer.id
      and a.status = 'confirmed'
      and a.start_at > now()
  ) >= 3 then
    raise exception 'Este teléfono ya tiene 3 citas futuras. Contacta a la barbería para hacer cambios.';
  end if;
  if (
    select count(*) from public.appointments a
    where a.customer_id = v_customer.id
      and a.created_at > now() - interval '24 hours'
  ) >= 5 then
    raise exception 'Se alcanzó el límite diario de reservaciones para este teléfono.';
  end if;

  insert into public.loyalty_accounts (customer_id, visits_count)
  select v_customer.id, 0
  where not exists (
    select 1 from public.loyalty_accounts where customer_id = v_customer.id
  );

  insert into public.appointments (
    customer_id, service_id, start_at, end_at, status, final_price, reminder_sent
  )
  values (
    v_customer.id, v_service.id, v_start_at, v_end_at,
    'confirmed', v_final_price, false
  )
  returning * into v_appointment;

  -- Respuesta mínima: no expone IDs internos del cliente ni su fidelidad,
  -- y no confirma si el teléfono ya estaba registrado.
  return jsonb_build_object(
    'appointment', jsonb_build_object(
      'id', v_appointment.id,
      'service_id', v_appointment.service_id,
      'start_at', v_appointment.start_at,
      'end_at', v_appointment.end_at,
      'status', v_appointment.status,
      'final_price', v_appointment.final_price
    ),
    'customer', jsonb_build_object(
      'full_name', v_clean_name,
      'phone', v_clean_phone
    ),
    'loyalty', null,
    'isReturningCustomer', false
  );
end $$;

revoke all on function public.create_public_booking(text, text, uuid, timestamptz, boolean, uuid) from public;
grant execute on function public.create_public_booking(text, text, uuid, timestamptz, boolean, uuid) to anon, authenticated;

-- 7. Fallar (y revertir) si el panel quedaría sin políticas de administrador.
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname='public' and tablename='customers'
      and policyname like 'admin_all_%'
  ) or not exists (
    select 1 from pg_policies
    where schemaname='public' and tablename='appointments'
      and policyname like 'admin_all_%'
  ) then
    raise exception 'Faltan políticas admin_all_*; ejecuta primero SQL_PRODUCCION_Y_SEGURIDAD.sql.';
  end if;
end $$;

commit;

-- Verificación (solo lectura): RLS, políticas y RPC públicas restantes.
select relname as tabla, relrowsecurity as rls_activo
from pg_class
where relnamespace = 'public'::regnamespace
  and relname in ('services','customers','appointments','loyalty_accounts','loyalty_events','promotions')
order by relname;

select tablename, policyname, roles, cmd
from pg_policies
where schemaname = 'public'
order by tablename, policyname;

select p.proname as rpc,
       has_function_privilege('anon', p.oid, 'execute') as anon_puede_ejecutar
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('get_booked_slots','create_public_booking',
                    'lookup_customer_public','cancel_appointment_by_phone')
order by p.proname;
