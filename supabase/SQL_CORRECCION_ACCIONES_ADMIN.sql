-- ============================================================================
-- Barber_Cats · Corrección de acciones del administrador (2026-12-12)
-- Ejecutar completo en Supabase -> SQL Editor -> New query -> Run.
-- Idempotente: puede ejecutarse más de una vez sin duplicar nada.
--
-- Por qué: en producción, Regenerar QR / Revocar QR / Eliminar contacto
-- parecían no hacer nada. Causas corregidas:
--   1. La interfaz dependía de window.confirm/prompt (suprimibles en
--      móvil) y los avisos quedaban fuera de pantalla. Eso se corrige
--      en el código, no aquí.
--   2. Generar/revocar QR escribía directo en loyalty_card_tokens: si
--      RLS filtraba la operación, Supabase respondía sin error y con
--      0 filas, y el panel lo daba por bueno. Ahora hay RPCs
--      security definer que verifican administrador, confirman la fila
--      escrita/borrada y lanzan error claro si algo falla.
--   3. Se reaseguran columnas de archivo, tabla de cortes, políticas y
--      grants por si SQL_ADMIN_CLIENTES_REPORTES.sql quedó parcial.
-- Requisito: SQL_TARJETA_QR.sql y SQL_FIDELIDAD_CICLOS.sql ejecutados.
-- ============================================================================

begin;

create extension if not exists pgcrypto;

-- 1. Columnas y tablas base (por si faltaba alguna).
alter table public.customers
  add column if not exists archived_at timestamptz,
  add column if not exists archived_reason text;

create index if not exists customers_archived_at_idx
  on public.customers (archived_at);

create table if not exists public.loyalty_card_tokens (
  customer_id uuid primary key
    references public.customers (id) on delete cascade,
  token_hash text not null unique
    check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.loyalty_card_tokens enable row level security;

create table if not exists public.dashboard_resets (
  id uuid primary key default gen_random_uuid(),
  reset_at timestamptz not null default now(),
  period_start timestamptz,
  summary jsonb not null default '{}'::jsonb,
  created_by text,
  created_at timestamptz not null default now()
);

alter table public.dashboard_resets enable row level security;

-- 2. Grants y políticas de administrador.
revoke all on public.loyalty_card_tokens from public, anon;
grant select, insert, update, delete
  on public.loyalty_card_tokens to authenticated;

revoke all on public.dashboard_resets from public, anon;
grant select, insert, update, delete
  on public.dashboard_resets to authenticated;

drop policy if exists "admin_all_dashboard_resets" on public.dashboard_resets;
create policy "admin_all_dashboard_resets"
  on public.dashboard_resets for all
  to authenticated
  using (lower(auth.jwt() ->> 'email') = 'belloj565@gmail.com')
  with check (lower(auth.jwt() ->> 'email') = 'belloj565@gmail.com');

-- Política de tokens: misma condición que admin_all_customers si existe;
-- si no, condición explícita del administrador.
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
    v_qual := 'lower(auth.jwt() ->> ''email'') = ''belloj565@gmail.com''';
    v_with_check := v_qual;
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

-- 3. RPCs de QR con confirmación real de escritura/borrado.
create or replace function public.admin_issue_loyalty_card_token(
  p_customer_id uuid,
  p_token_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_archived timestamptz;
begin
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> 'belloj565@gmail.com' then
    raise exception 'Solo el administrador puede generar códigos QR.';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Hash de token inválido.';
  end if;
  select archived_at into v_archived
  from public.customers where id = p_customer_id;
  if not found then
    raise exception 'Cliente no encontrado.';
  end if;
  if v_archived is not null then
    raise exception 'Este contacto está archivado: restauralo antes de generar su QR.';
  end if;

  insert into public.loyalty_card_tokens (customer_id, token_hash, updated_at)
  values (p_customer_id, p_token_hash, now())
  on conflict (customer_id) do update
    set token_hash = excluded.token_hash,
        updated_at = now();

  return jsonb_build_object('issued', true, 'customer_id', p_customer_id);
end $$;

create or replace function public.admin_revoke_loyalty_card_token(
  p_customer_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted int;
begin
  if lower(coalesce(auth.jwt() ->> 'email', '')) <> 'belloj565@gmail.com' then
    raise exception 'Solo el administrador puede revocar códigos QR.';
  end if;
  delete from public.loyalty_card_tokens
  where customer_id = p_customer_id;
  get diagnostics v_deleted = row_count;
  -- Revocar cuando ya no había QR también es éxito idempotente.
  return jsonb_build_object(
    'revoked', true,
    'deleted_rows', v_deleted,
    'customer_id', p_customer_id
  );
end $$;

-- 4. RPCs de archivo/restauración/eliminación (reaseguro con respuesta
--    verificable: archived_at incluido).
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
  v_archived_at timestamptz;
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
  where id = p_customer_id
  returning archived_at into v_archived_at;

  if not found then
    raise exception 'Cliente no encontrado.';
  end if;

  return jsonb_build_object(
    'archived', true,
    'archived_at', v_archived_at,
    'future_cancelled', v_cancelled
  );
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

revoke all on function public.admin_issue_loyalty_card_token(uuid, text) from public, anon;
revoke all on function public.admin_revoke_loyalty_card_token(uuid) from public, anon;
revoke all on function public.admin_archive_customer(uuid, boolean, text) from public, anon;
revoke all on function public.admin_restore_customer(uuid) from public, anon;
revoke all on function public.admin_delete_customer_if_no_history(uuid) from public, anon;

grant execute on function public.admin_issue_loyalty_card_token(uuid, text) to authenticated;
grant execute on function public.admin_revoke_loyalty_card_token(uuid) to authenticated;
grant execute on function public.admin_archive_customer(uuid, boolean, text) to authenticated;
grant execute on function public.admin_restore_customer(uuid) to authenticated;
grant execute on function public.admin_delete_customer_if_no_history(uuid) to authenticated;

commit;

-- Verificación final (solo lectura): todo debe verse correcto.
select
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'customers'
      and column_name = 'archived_at'
  ) as customers_archived_at_ok,
  to_regclass('public.loyalty_card_tokens') is not null as tokens_ok,
  to_regclass('public.dashboard_resets') is not null as dashboard_resets_ok;

select tablename, policyname, roles, cmd
from pg_policies
where schemaname = 'public'
  and tablename in ('loyalty_card_tokens', 'dashboard_resets')
order by tablename, policyname;

select
  p.proname as rpc,
  has_function_privilege('anon', p.oid, 'execute') as anon_puede_ejecutar,
  has_function_privilege('authenticated', p.oid, 'execute') as authenticated_puede_ejecutar
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'create_public_booking', 'get_booked_slots', 'get_loyalty_card_by_token',
    'admin_issue_loyalty_card_token', 'admin_revoke_loyalty_card_token',
    'admin_archive_customer', 'admin_restore_customer',
    'admin_delete_customer_if_no_history'
  )
order by p.proname;
