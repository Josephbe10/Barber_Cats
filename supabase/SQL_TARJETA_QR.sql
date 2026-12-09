-- ============================================================================
-- THE BARBER CATS — TARJETA PRIVADA DE FIDELIDAD CON QR
-- Idempotente. Ejecutar completa en Supabase -> SQL Editor -> Run.
--
-- Seguridad:
--   * El token del QR/enlace es aleatorio (32 bytes, base64url) y solo lo
--     genera el administrador desde /admin. Nunca se entrega al reservar.
--   * En la base de datos se guarda ÚNICAMENTE el hash SHA-256 del token.
--   * La consulta pública es de solo lectura y exige el token completo;
--     el teléfono no sirve como credencial.
--   * Regenerar reemplaza el hash (el QR anterior deja de funcionar) y
--     revocar elimina la fila.
--   * No se reabren lookup_customer_public ni cancel_appointment_by_phone.
-- Requisito: políticas admin_all_* ya instaladas (SQL_PRODUCCION_Y_SEGURIDAD
-- / SQL_SIMULACION_SEGURA). Si faltan, esta migración falla y revierte.
-- ============================================================================

begin;

create extension if not exists pgcrypto;

-- 1. Hash del token vigente por cliente (un solo QR activo por cliente).
create table if not exists public.loyalty_card_tokens (
  customer_id uuid primary key
    references public.customers (id) on delete cascade,
  token_hash text not null unique
    check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.loyalty_card_tokens enable row level security;

-- 2. Sin acceso anónimo directo. Authenticated solo puede operar si la
--    política de administrador (paso 3) lo autoriza vía RLS.
revoke all on public.loyalty_card_tokens from public, anon;
grant select, insert, update, delete
  on public.loyalty_card_tokens to authenticated;

-- 3. Política de administrador: se copia la condición exacta de la política
--    admin_all_customers ya instalada, sin duplicar correos en este archivo.
do $$
declare
  v_qual text;
  v_with_check text;
begin
  select qual, with_check
    into v_qual, v_with_check
  from pg_policies
  where schemaname = 'public'
    and tablename = 'customers'
    and policyname = 'admin_all_customers';

  if v_qual is null then
    raise exception
      'Falta la política admin_all_customers; ejecuta primero SQL_PRODUCCION_Y_SEGURIDAD.sql y SQL_SIMULACION_SEGURA.sql.';
  end if;

  drop policy if exists "admin_all_loyalty_card_tokens"
    on public.loyalty_card_tokens;

  execute format(
    'create policy %I on public.loyalty_card_tokens '
    'for all to authenticated using (%s) with check (%s)',
    'admin_all_loyalty_card_tokens',
    v_qual,
    coalesce(v_with_check, v_qual)
  );
end $$;

-- 4. Consulta pública de solo lectura por token. Devuelve datos mínimos:
--    nombre, sellos, recompensas y próxima cita confirmada. Sin teléfono,
--    sin identificadores internos y sin acciones de escritura/cancelación.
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
  -- Formato exacto del token emitido: 32 bytes en base64url (43 caracteres).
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

commit;

-- Verificación (solo lectura): RLS, política, grants y RPC públicas.
select relname as tabla, relrowsecurity as rls_activo
from pg_class
where relnamespace = 'public'::regnamespace
  and relname = 'loyalty_card_tokens';

select tablename, policyname, roles, cmd
from pg_policies
where schemaname = 'public'
  and tablename = 'loyalty_card_tokens';

select has_table_privilege('anon', 'public.loyalty_card_tokens', 'select')
  as anon_puede_leer_tokens;

select p.proname as rpc,
       has_function_privilege('anon', p.oid, 'execute') as anon_puede_ejecutar
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('get_booked_slots', 'create_public_booking',
                    'get_loyalty_card_by_token',
                    'lookup_customer_public', 'cancel_appointment_by_phone')
order by p.proname;
