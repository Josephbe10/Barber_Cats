-- ============================================================================
-- THE BARBER CATS — CICLOS DE FIDELIDAD E IDENTIDAD CANÓNICA POR TELÉFONO
-- Idempotente. Ejecutar completa en Supabase -> SQL Editor -> New query -> Run.
--
-- Qué hace:
--   1. Agrega loyalty_accounts.completed_cards_count (tarjetas completadas).
--      Al llegar a 10 sellos, la app reinicia visits_count a 0 (nueva
--      tarjeta) e incrementa este contador una sola vez; canjear el corte
--      gratis después NO vuelve a contarla.
--   2. Backfill seguro: tarjetas completadas = cortes gratis ya canjeados
--      (loyalty_events.cut_redeemed) + corte gratis pendiente de canjear.
--      Nunca disminuye un contador ya mayor.
--   3. get_loyalty_card_by_token devuelve también completed_cards_count
--      para mostrar "Tarjeta actual: X/10" y "Tarjetas completadas: N".
--   4. create_public_booking canoniza el teléfono a 10 dígitos (acepta
--      +52/521) y reutiliza el cliente existente aunque su registro
--      histórico tenga prefijo: no se duplica identidad ni se sobrescribe
--      el nombre canónico que ve el administrador.
--
-- Seguridad: no se reabren lookup_customer_public ni
-- cancel_appointment_by_phone; la respuesta pública sigue sin revelar si
-- el teléfono ya existía ni cuál es el nombre registrado.
-- Requisito: SQL_SIMULACION_SEGURA.sql y SQL_TARJETA_QR.sql ya ejecutados.
-- ============================================================================

begin;

-- 1. Contador histórico de tarjetas completadas.
alter table public.loyalty_accounts
  add column if not exists completed_cards_count integer not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'loyalty_accounts_completed_cards_nonneg'
  ) then
    alter table public.loyalty_accounts
      add constraint loyalty_accounts_completed_cards_nonneg
      check (completed_cards_count >= 0);
  end if;
end $$;

-- 2. Backfill desde eventos existentes (idempotente, nunca disminuye).
update public.loyalty_accounts l
set completed_cards_count = greatest(
  l.completed_cards_count,
  coalesce((
    select count(*)::integer
    from public.loyalty_events e
    where e.customer_id = l.customer_id
      and e.event_type = 'cut_redeemed'
  ), 0) + case when l.free_cut_reward_available then 1 else 0 end
);

-- 3. Tarjeta privada QR con contador de tarjetas completadas.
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
  where t.token_hash = encode(digest(p_token, 'sha256'), 'hex');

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

-- 4. Reservación pública con teléfono canónico e identidad consistente.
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

-- Verificación (solo lectura).
select column_name, data_type, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name = 'loyalty_accounts'
  and column_name = 'completed_cards_count';

select p.proname as rpc,
       has_function_privilege('anon', p.oid, 'execute') as anon_puede_ejecutar
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('get_booked_slots', 'create_public_booking',
                    'get_loyalty_card_by_token',
                    'lookup_customer_public', 'cancel_appointment_by_phone')
order by p.proname;

-- Duplicados históricos por los últimos 10 dígitos (revisar manualmente si
-- devuelve filas; esta migración no fusiona clientes automáticamente):
select right(regexp_replace(phone, '\D', '', 'g'), 10) as telefono_10,
       count(*) as registros
from public.customers
group by 1
having count(*) > 1
order by registros desc;
