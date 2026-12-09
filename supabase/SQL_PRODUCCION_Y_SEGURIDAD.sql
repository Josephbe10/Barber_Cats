-- ============================================================================
-- THE BARBER CATS — SCRIPT DE PRODUCCIÓN, SEGURIDAD (RLS) Y ANTI-EMPALMES
-- Ejecuta este archivo completo una sola vez en Supabase -> SQL Editor -> Run
-- ============================================================================

-- 1. Índice único para impedir doble reserva en el mismo horario exacto
create unique index if not exists unique_active_appointment_slot
  on public.appointments (start_at)
  where status <> 'cancelled';

-- 2. Tabla de promociones y alertas del día
create table if not exists public.promotions (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  message text not null,
  promo_date date,
  promo_price numeric(10,2),
  active boolean default true,
  created_at timestamptz default now()
);

-- 3. Validaciones de integridad a nivel base de datos (previenen datos corruptos)
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'appointments_valid_time_range'
  ) then
    alter table public.appointments
      add constraint appointments_valid_time_range check (end_at > start_at);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'appointments_non_negative_price'
  ) then
    alter table public.appointments
      add constraint appointments_non_negative_price check (final_price >= 0);
  end if;
end $$;

-- 4. RPC PÚBLICO SEGURO: Consultar SOLO horarios ocupados (sin exponer nombres ni teléfonos)
create or replace function public.get_booked_slots(p_date date)
returns table (
  start_at timestamptz,
  end_at timestamptz,
  status text
)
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

-- 5. RPC PÚBLICO ATÓMICO: Crear reservación validando horario, precio real y anti-empalme
-- No existe consulta ni cancelación pública solo con teléfono.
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

-- 6. ACTIVAR ROW LEVEL SECURITY (RLS) ESTRICTO EN TODAS LAS TABLAS
alter table public.services enable row level security;
alter table public.customers enable row level security;
alter table public.appointments enable row level security;
alter table public.loyalty_accounts enable row level security;
alter table public.loyalty_events enable row level security;
alter table public.promotions enable row level security;

-- Limpiar políticas viejas permisivas si existen
do $$
declare
  pol record;
begin
  for pol in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename in ('services', 'customers', 'appointments', 'loyalty_accounts', 'loyalty_events', 'promotions')
  loop
    execute format('drop policy if exists %I on %I.%I', pol.policyname, pol.schemaname, pol.tablename);
  end loop;
end $$;

-- Políticas públicas de lectura SOLO para catálogo activo y promociones activas
create policy "public_read_active_services"
  on public.services for select
  to anon, authenticated
  using (active = true);

create policy "public_read_active_promotions"
  on public.promotions for select
  to anon, authenticated
  using (active = true);

-- Políticas de control total EXCLUSIVAS para el administrador (belloj565@gmail.com)
create policy "admin_all_services"
  on public.services for all
  to authenticated
  using (lower(auth.jwt() ->> 'email') = 'belloj565@gmail.com')
  with check (lower(auth.jwt() ->> 'email') = 'belloj565@gmail.com');

create policy "admin_all_customers"
  on public.customers for all
  to authenticated
  using (lower(auth.jwt() ->> 'email') = 'belloj565@gmail.com')
  with check (lower(auth.jwt() ->> 'email') = 'belloj565@gmail.com');

create policy "admin_all_appointments"
  on public.appointments for all
  to authenticated
  using (lower(auth.jwt() ->> 'email') = 'belloj565@gmail.com')
  with check (lower(auth.jwt() ->> 'email') = 'belloj565@gmail.com');

create policy "admin_all_loyalty_accounts"
  on public.loyalty_accounts for all
  to authenticated
  using (lower(auth.jwt() ->> 'email') = 'belloj565@gmail.com')
  with check (lower(auth.jwt() ->> 'email') = 'belloj565@gmail.com');

create policy "admin_all_loyalty_events"
  on public.loyalty_events for all
  to authenticated
  using (lower(auth.jwt() ->> 'email') = 'belloj565@gmail.com')
  with check (lower(auth.jwt() ->> 'email') = 'belloj565@gmail.com');

create policy "admin_all_promotions"
  on public.promotions for all
  to authenticated
  using (lower(auth.jwt() ->> 'email') = 'belloj565@gmail.com')
  with check (lower(auth.jwt() ->> 'email') = 'belloj565@gmail.com');

-- 7. HABILITAR SUPABASE REALTIME EN TODAS LAS TABLAS DEL DASHBOARD
do $$
begin
  begin
    alter publication supabase_realtime add table public.appointments;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.customers;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.loyalty_accounts;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.loyalty_events;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.promotions;
  exception when duplicate_object then null;
  end;
end $$;
