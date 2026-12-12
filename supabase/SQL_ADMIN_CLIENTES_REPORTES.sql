-- ============================================================================
-- Barber_Cats · Administración de clientes y reportes (2026-12-12)
-- Ejecutar completo en Supabase -> SQL Editor -> New query -> Run.
-- Idempotente: puede ejecutarse más de una vez sin duplicar nada.
--
-- Qué hace:
--   1. Clientes archivados (eliminar contacto de forma reversible):
--      archived_at/archived_reason. Archivar oculta al cliente de los
--      activos, revoca su QR y bloquea nuevas reservas en línea con ese
--      teléfono, pero conserva citas/ingresos históricos para reportes.
--   2. dashboard_resets: cortes de contadores. "Reiniciar" NO borra
--      datos; guarda fecha/hora y resumen del periodo cerrado, y el
--      dashboard cuenta desde cero a partir del corte.
--   3. RPCs de administrador para archivar/restaurar/eliminar sin
--      historial. Solo la cuenta administradora puede ejecutarlas.
--   4. create_public_booking y get_loyalty_card_by_token respetan
--      clientes archivados.
-- Requisito: SQL_TARJETA_QR.sql y SQL_FIDELIDAD_CICLOS.sql ya ejecutados.
-- ============================================================================

begin;

-- 1. Archivo reversible de clientes.
alter table public.customers
  add column if not exists archived_at timestamptz,
  add column if not exists archived_reason text;

create index if not exists customers_archived_at_idx
  on public.customers (archived_at);

-- 2. Cortes de contadores del dashboard (sin borrar historial).
create table if not exists public.dashboard_resets (
  id uuid primary key default gen_random_uuid(),
  reset_at timestamptz not null default now(),
  period_start timestamptz,
  summary jsonb not null default '{}'::jsonb,
  created_by text,
  created_at timestamptz not null default now()
);

alter table public.dashboard_resets enable row level security;

drop policy if exists "admin_all_dashboard_resets" on public.dashboard_resets;
create policy "admin_all_dashboard_resets"
  on public.dashboard_resets for all
  to authenticated
  using (lower(auth.jwt() ->> 'email') = 'belloj565@gmail.com')
  with check (lower(auth.jwt() ->> 'email') = 'belloj565@gmail.com');

revoke all on public.dashboard_resets from anon;

-- 3. RPCs de administrador.
create or replace function public.admin_archive_customer(
  p_customer_id uuid,
  p_cancel_future boolean default false,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_future int;
  v_cancelled int := 0;
begin
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> 'belloj565@gmail.com' then
    raise exception 'Solo el administrador puede archivar clientes.';
  end if;

  select count(*) into v_future
  from public.appointments
  where customer_id = p_customer_id
    and status = 'confirmed'
    and start_at > now();

  if v_future > 0 and not coalesce(p_cancel_future, false) then
    raise exception 'El cliente tiene % cita(s) futura(s). Confirma su cancelación para archivar.', v_future;
  end if;

  if v_future > 0 then
    update public.appointments
    set status = 'cancelled'
    where customer_id = p_customer_id
      and status = 'confirmed'
      and start_at > now();
    get diagnostics v_cancelled = row_count;
  end if;

  delete from public.loyalty_card_tokens where customer_id = p_customer_id;

  update public.customers
  set archived_at = now(),
      archived_reason = nullif(trim(coalesce(p_reason, '')), '')
  where id = p_customer_id;

  if not found then
    raise exception 'Cliente no encontrado.';
  end if;

  return jsonb_build_object('archived', true, 'future_cancelled', v_cancelled);
end $$;

create or replace function public.admin_restore_customer(p_customer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> 'belloj565@gmail.com' then
    raise exception 'Solo el administrador puede restaurar clientes.';
  end if;
  update public.customers
  set archived_at = null, archived_reason = null
  where id = p_customer_id;
  if not found then
    raise exception 'Cliente no encontrado.';
  end if;
  return jsonb_build_object('restored', true);
end $$;

create or replace function public.admin_delete_customer_if_no_history(
  p_customer_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> 'belloj565@gmail.com' then
    raise exception 'Solo el administrador puede eliminar clientes.';
  end if;
  if exists (select 1 from public.appointments where customer_id = p_customer_id)
     or exists (select 1 from public.loyalty_events where customer_id = p_customer_id)
     or exists (
       select 1 from public.loyalty_accounts
       where customer_id = p_customer_id
         and (visits_count > 0
              or coalesce(completed_cards_count, 0) > 0
              or facial_reward_available
              or free_cut_reward_available)
     ) then
    raise exception 'Este cliente tiene historial: archívalo en lugar de eliminarlo para no romper los reportes.';
  end if;
  delete from public.loyalty_card_tokens where customer_id = p_customer_id;
  delete from public.loyalty_accounts where customer_id = p_customer_id;
  delete from public.customers where id = p_customer_id;
  if not found then
    raise exception 'Cliente no encontrado.';
  end if;
  return jsonb_build_object('deleted', true);
end $$;

revoke all on function public.admin_archive_customer(uuid, boolean, text) from public, anon;
revoke all on function public.admin_restore_customer(uuid) from public, anon;
revoke all on function public.admin_delete_customer_if_no_history(uuid) from public, anon;
grant execute on function public.admin_archive_customer(uuid, boolean, text) to authenticated;
grant execute on function public.admin_restore_customer(uuid) to authenticated;
grant execute on function public.admin_delete_customer_if_no_history(uuid) to authenticated;

-- 4. QR privado: un cliente archivado ya no puede consultar su tarjeta.
create or replace function public.get_loyalty_card_by_token(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_customer_id uuid;
  v_result jsonb;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    return null;
  end if;

  select t.customer_id
    into v_customer_id
  from public.loyalty_card_tokens t
  join public.customers c on c.id = t.customer_id
  where t.token_hash = encode(digest(p_token, 'sha256'), 'hex')
    and c.archived_at is null;

  if v_customer_id is null then
    return null;
  end if;

  select jsonb_build_object(
    'full_name', c.full_name,
    'visits_count', coalesce(l.visits_count, 0),
    'completed_cards_count', coalesce(l.completed_cards_count, 0),
    'facial_reward_available', coalesce(l.facial_reward_available, false),
    'free_cut_reward_available', coalesce(l.free_cut_reward_available, false),
    'next_appointment', (
      select jsonb_build_object(
        'start_at', a.start_at,
        'service_name', s.name
      )
      from public.appointments a
      join public.services s on s.id = a.service_id
      where a.customer_id = c.id
        and a.status = 'confirmed'
        and a.start_at > now()
      order by a.start_at asc
      limit 1
    )
  )
    into v_result
  from public.customers c
  left join public.loyalty_accounts l on l.customer_id = c.id
  where c.id = v_customer_id;

  return v_result;
end $$;

revoke all on function public.get_loyalty_card_by_token(text) from public;
grant execute on function public.get_loyalty_card_by_token(text)
  to anon, authenticated;

-- 5. Reservación pública: un teléfono archivado no puede agendar en línea.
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
  -- Identidad canónica mexicana de 10 dígitos: +52 y 521 son el mismo número.
  if length(v_clean_phone) = 13 and left(v_clean_phone, 3) = '521' then
    v_clean_phone := right(v_clean_phone, 10);
  elsif length(v_clean_phone) = 12 and left(v_clean_phone, 2) = '52' then
    v_clean_phone := right(v_clean_phone, 10);
  end if;
  if length(v_clean_phone) <> 10 then
    raise exception 'Ingresa un número de teléfono válido de 10 dígitos.';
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

  -- Busca también variantes históricas con prefijo para no duplicar al
  -- cliente; el registro más antiguo conserva el nombre canónico que ve
  -- el administrador, aunque quien reserva teclee otro nombre.
  select * into v_customer
  from public.customers
  where phone in (v_clean_phone, '52' || v_clean_phone, '521' || v_clean_phone)
  order by created_at asc
  limit 1;

  if found and v_customer.archived_at is not null then
    raise exception 'Este número no puede agendar en línea. Contacta a la barbería.';
  end if;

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

commit;

-- Verificación: columnas, tabla de cortes y permisos públicos mínimos.
select
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'customers'
      and column_name = 'archived_at'
  ) as customers_archived_at_ok,
  to_regclass('public.dashboard_resets') is not null as dashboard_resets_ok;

select
  p.proname as rpc,
  has_function_privilege('anon', p.oid, 'execute') as anon_puede_ejecutar
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'create_public_booking', 'get_booked_slots', 'get_loyalty_card_by_token',
    'admin_archive_customer', 'admin_restore_customer',
    'admin_delete_customer_if_no_history'
  )
order by p.proname;
