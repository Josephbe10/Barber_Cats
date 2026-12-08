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

-- 5. RPC PÚBLICO SEGURO: Consultar tarjeta de fidelidad por teléfono exacto
-- Evita que un atacante descargue toda la tabla customers con SELECT *
create or replace function public.lookup_customer_public(p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean_phone text;
  v_customer record;
  v_loyalty record;
  v_events jsonb;
  v_upcoming jsonb;
begin
  v_clean_phone := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  if length(v_clean_phone) < 10 or length(v_clean_phone) > 15 then
    return jsonb_build_object('found', false);
  end if;

  select id, full_name, phone, marketing_opt_in, created_at
    into v_customer
  from public.customers
  where phone = v_clean_phone
  limit 1;

  if not found then
    return jsonb_build_object('found', false);
  end if;

  select id, customer_id, visits_count, facial_reward_available, free_cut_reward_available, updated_at
    into v_loyalty
  from public.loyalty_accounts
  where customer_id = v_customer.id
  limit 1;

  select coalesce(jsonb_agg(row_to_json(ev)), '[]'::jsonb)
    into v_events
  from (
    select id, customer_id, appointment_id, event_type, notes, created_at
    from public.loyalty_events
    where customer_id = v_customer.id
    order by created_at desc
    limit 15
  ) ev;

  select coalesce(jsonb_agg(row_to_json(ap)), '[]'::jsonb)
    into v_upcoming
  from (
    select
      a.id,
      a.customer_id,
      a.service_id,
      a.start_at,
      a.end_at,
      a.status,
      a.final_price,
      a.reminder_sent,
      a.created_at,
      jsonb_build_object(
        'id', s.id,
        'name', s.name,
        'price', s.price,
        'duration_minutes', s.duration_minutes,
        'active', s.active
      ) as service
    from public.appointments a
    left join public.services s on s.id = a.service_id
    where a.customer_id = v_customer.id
      and a.status <> 'cancelled'
      and a.start_at >= now() - interval '2 hours'
    order by a.start_at asc
    limit 5
  ) ap;

  return jsonb_build_object(
    'found', true,
    'customer', row_to_json(v_customer),
    'loyalty', case when v_loyalty.id is not null then row_to_json(v_loyalty) else null end,
    'events', v_events,
    'upcomingAppointments', v_upcoming
  );
end $$;

revoke all on function public.lookup_customer_public(text) from public;
grant execute on function public.lookup_customer_public(text) to anon, authenticated;

-- 6. RPC PÚBLICO ATÓMICO: Crear reservación validando horario, precio real y anti-empalme
create or replace function public.create_public_booking(
  p_full_name text,
  p_phone text,
  p_service_id uuid,
  p_start_at timestamptz,
  p_marketing_opt_in boolean default true,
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
  v_local_hour int;
  v_local_dow int;
  v_final_price numeric(10,2);
  v_customer record;
  v_loyalty record;
  v_appointment record;
  v_is_returning boolean := false;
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

  -- Normalizar segundos a 00 para evitar empalmes por milisegundos
  v_start_at := date_trunc('minute', p_start_at);
  v_end_at := v_start_at + make_interval(mins => v_service.duration_minutes);

  if v_start_at <= now() then
    raise exception 'Ese horario ya pasó. Elige una hora futura disponible.';
  end if;

  v_local_ts := v_start_at at time zone 'America/Mexico_City';
  v_local_hour := extract(hour from v_local_ts)::int;
  v_local_dow := extract(dow from v_local_ts)::int; -- 4 = Jueves

  if v_local_hour < 10 or v_local_hour >= 21 then
    raise exception 'El horario de atención es de 10:00 AM a 9:00 PM.';
  end if;

  if position('jueves' in lower(v_service.name)) > 0 and v_local_dow <> 4 then
    raise exception 'La Promo Jueves Estudiantes es exclusiva de los días jueves.';
  end if;

  -- Bloqueo transaccional por horario para prevenir race conditions simultáneas
  perform pg_advisory_xact_lock(hashtext(to_char(v_start_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI')));

  if exists (
    select 1
    from public.appointments a
    where a.status <> 'cancelled'
      and a.start_at < v_end_at
      and a.end_at > v_start_at
  ) then
    raise exception 'Ese horario acaba de ser reservado por otra persona. Elige otro horario disponible.';
  end if;

  -- Calcular precio real en servidor (previene manipulación de precios desde el navegador)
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

  -- Buscar o crear cliente
  select * into v_customer
  from public.customers
  where phone = v_clean_phone
  limit 1;

  if found then
    v_is_returning := true;
    update public.customers
      set full_name = v_clean_name,
          marketing_opt_in = coalesce(p_marketing_opt_in, marketing_opt_in)
    where id = v_customer.id
    returning * into v_customer;
  else
    insert into public.customers (full_name, phone, marketing_opt_in)
    values (v_clean_name, v_clean_phone, coalesce(p_marketing_opt_in, true))
    returning * into v_customer;
  end if;

  -- Asegurar cuenta de fidelidad
  select * into v_loyalty
  from public.loyalty_accounts
  where customer_id = v_customer.id
  limit 1;

  if not found then
    insert into public.loyalty_accounts (customer_id, visits_count)
    values (v_customer.id, 0)
    returning * into v_loyalty;
  end if;

  -- Insertar cita confirmada
  insert into public.appointments (
    customer_id,
    service_id,
    start_at,
    end_at,
    status,
    final_price,
    reminder_sent
  )
  values (
    v_customer.id,
    v_service.id,
    v_start_at,
    v_end_at,
    'confirmed',
    v_final_price,
    false
  )
  returning * into v_appointment;

  return jsonb_build_object(
    'appointment', row_to_json(v_appointment),
    'customer', row_to_json(v_customer),
    'loyalty', row_to_json(v_loyalty),
    'isReturningCustomer', v_is_returning
  );
end $$;

revoke all on function public.create_public_booking(text, text, uuid, timestamptz, boolean, uuid) from public;
grant execute on function public.create_public_booking(text, text, uuid, timestamptz, boolean, uuid) to anon, authenticated;

-- 7. RPC PÚBLICO SEGURO: Cancelar cita únicamente validando el teléfono del titular
create or replace function public.cancel_appointment_by_phone(
  p_appointment_id uuid,
  p_phone text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean_phone text;
  v_rows int;
begin
  v_clean_phone := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  if length(v_clean_phone) < 10 then
    raise exception 'Teléfono inválido.';
  end if;

  update public.appointments a
    set status = 'cancelled'
  from public.customers c
  where a.id = p_appointment_id
    and a.customer_id = c.id
    and c.phone = v_clean_phone
    and a.status = 'confirmed';

  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    raise exception 'No se encontró una cita confirmada asociada a ese teléfono.';
  end if;

  return true;
end $$;

revoke all on function public.cancel_appointment_by_phone(uuid, text) from public;
grant execute on function public.cancel_appointment_by_phone(uuid, text) to anon, authenticated;

-- 8. ACTIVAR ROW LEVEL SECURITY (RLS) ESTRICTO EN TODAS LAS TABLAS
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

-- 9. HABILITAR SUPABASE REALTIME EN TODAS LAS TABLAS DEL DASHBOARD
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
