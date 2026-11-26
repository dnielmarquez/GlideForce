-- ════════════════════════════════════════════════════════════════════════════
-- Glideforce — Vencimiento de estrellas (sesiones) a los 60 días
--
-- Modelo: cada crédito de estrellas crea un "lote" (star_lots) con fecha de
-- vencimiento. Cada débito consume lotes vigentes en orden FIFO por vencimiento
-- (primero los que vencen antes, el saldo legado sin vencimiento al final).
-- profiles.stars_balance sigue siendo el saldo DISPONIBLE y lo sigue moviendo
-- el trigger de saldo ya existente sobre star_transactions.
--
-- Reglas de negocio:
--   • Saldo existente al momento de la migración = lote "legacy" que NO vence.
--   • Compras / bonos / ajustes positivos del admin = vencen en settings.star_validity_days (60).
--   • Reembolsos por cancelación vuelven al lote original con su vencimiento.
--     Si ese lote ya venció o vence en < settings.star_refund_grace_days (7),
--     se crea un lote de gracia que vence en 7 días.
--   • Vencimiento: public.expire_star_lots() (pg_cron cada hora + cron diario de Vercel).
-- ════════════════════════════════════════════════════════════════════════════

begin;

-- ─── 0. Preflight ────────────────────────────────────────────────────────────
do $$
begin
  if (select data_type from information_schema.columns
       where table_schema = 'public' and table_name = 'star_transactions' and column_name = 'id') <> 'uuid' then
    raise exception 'star_transactions.id no es uuid: revisar la migración antes de correrla';
  end if;
end $$;

-- ─── 1. Settings ─────────────────────────────────────────────────────────────
alter table public.settings
  add column if not exists star_validity_days         integer     not null default 60,
  add column if not exists star_refund_grace_days     integer     not null default 7,
  add column if not exists star_expiration_started_at timestamptz not null default now();

-- ─── 2. Nuevo tipo de transacción: 'expiration' ──────────────────────────────
do $$
declare
  r record;
  v_udt text;
  v_typtype "char";
  v_had_check boolean := false;
begin
  select c.udt_name into v_udt
    from information_schema.columns c
   where c.table_schema = 'public' and c.table_name = 'star_transactions' and c.column_name = 'type';

  select t.typtype into v_typtype from pg_type t where t.typname = v_udt;

  if v_typtype = 'e' then
    -- La columna es un ENUM
    execute format('alter type public.%I add value if not exists %L', v_udt, 'expiration');
  else
    -- La columna es texto: si tiene CHECK de tipos, reemplazarlo incluyendo 'expiration'.
    -- Si no tenía CHECK, no se agrega ninguno (no hay nada que bloquee 'expiration').
    for r in
      select conname from pg_constraint
       where conrelid = 'public.star_transactions'::regclass
         and contype = 'c'
         and pg_get_constraintdef(oid) ilike '%star_purchase%'
    loop
      execute format('alter table public.star_transactions drop constraint %I', r.conname);
      v_had_check := true;
    end loop;

    if v_had_check then
      alter table public.star_transactions
        add constraint star_transactions_type_check
        check (type in ('star_purchase','booking_charged','cancellation_refund','admin_adjustment','welcome_bonus','expiration'));
    end if;
  end if;
end $$;

-- ─── 3. Tablas de lotes ──────────────────────────────────────────────────────
create table if not exists public.star_lots (
  id                    uuid primary key default gen_random_uuid(),
  member_id             uuid not null references public.profiles(id) on delete cascade,
  source_transaction_id uuid references public.star_transactions(id) on delete set null,
  source                text not null check (source in ('purchase','bonus','adjustment','refund','refund_grace','legacy')),
  amount                integer not null check (amount > 0),
  remaining             integer not null check (remaining >= 0),
  expires_at            timestamptz,          -- NULL = no vence (saldo legado)
  expired_at            timestamptz,          -- cuándo se procesó el vencimiento
  expiry_notified_at    timestamptz,          -- cuándo se envió el email de aviso
  created_at            timestamptz not null default now()
);

create index if not exists star_lots_member_active_idx
  on public.star_lots (member_id, expires_at)
  where remaining > 0;

create index if not exists star_lots_expiring_idx
  on public.star_lots (expires_at)
  where remaining > 0 and expires_at is not null;

create table if not exists public.star_lot_consumptions (
  id             uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.star_transactions(id) on delete cascade,
  lot_id         uuid not null references public.star_lots(id) on delete cascade,
  member_id      uuid not null references public.profiles(id) on delete cascade,
  amount         integer not null check (amount > 0),
  refunded       integer not null default 0,
  created_at     timestamptz not null default now(),
  constraint star_lot_consumptions_refunded_chk check (refunded >= 0 and refunded <= amount)
);

create index if not exists star_lot_consumptions_tx_idx     on public.star_lot_consumptions (transaction_id);
create index if not exists star_lot_consumptions_member_idx on public.star_lot_consumptions (member_id);

-- RLS: lectura propia o admin. Escritura solo vía funciones security definer / service role.
alter table public.star_lots             enable row level security;
alter table public.star_lot_consumptions enable row level security;

drop policy if exists star_lots_select on public.star_lots;
create policy star_lots_select on public.star_lots
  for select using (
    member_id = auth.uid()
    or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
  );

drop policy if exists star_lot_consumptions_select on public.star_lot_consumptions;
create policy star_lot_consumptions_select on public.star_lot_consumptions
  for select using (
    member_id = auth.uid()
    or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
  );

-- ─── 4. Backfill: saldo actual = lote legado sin vencimiento ─────────────────
insert into public.star_lots (member_id, source, amount, remaining, expires_at)
select p.id, 'legacy', p.stars_balance, p.stars_balance, null
  from public.profiles p
 where p.stars_balance > 0
   and not exists (select 1 from public.star_lots l where l.member_id = p.id);

-- ─── 5. Trigger: aplicar cada transacción a los lotes ────────────────────────
create or replace function public.star_lots_apply_transaction()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_validity  integer;
  v_grace     integer;
  v_started   timestamptz;
  v_need      integer;
  v_left      integer;
  v_take      integer;
  v_grace_amt integer := 0;
  v_lot       record;
  v_cons      record;
begin
  if new.type = 'expiration' or new.amount = 0 then
    return null;
  end if;

  select s.star_validity_days, s.star_refund_grace_days, s.star_expiration_started_at
    into v_validity, v_grace, v_started
    from public.settings s
   order by s.id
   limit 1;
  v_validity := coalesce(v_validity, 60);
  v_grace    := coalesce(v_grace, 7);

  -- Serializar movimientos del mismo miembro
  perform 1 from public.profiles where id = new.member_id for update;

  -- ── Débito: consumir lotes vigentes FIFO por vencimiento ──
  if new.amount < 0 then
    v_need := -new.amount;

    for v_lot in
      select l.id, l.remaining
        from public.star_lots l
       where l.member_id = new.member_id
         and l.remaining > 0
         and (l.expires_at is null or l.expires_at > now())
       order by l.expires_at asc nulls last, l.created_at asc
       for update
    loop
      exit when v_need = 0;
      v_take := least(v_need, v_lot.remaining);

      update public.star_lots set remaining = remaining - v_take where id = v_lot.id;

      insert into public.star_lot_consumptions (transaction_id, lot_id, member_id, amount)
      values (new.id, v_lot.id, new.member_id, v_take);

      v_need := v_need - v_take;
    end loop;

    if v_need > 0 then
      raise exception 'INSUFFICIENT_STARS'
        using hint = format('Faltan %s sesiones vigentes para el miembro %s', v_need, new.member_id);
    end if;

    return null;
  end if;

  -- ── Crédito por reembolso: devolver al lote original ──
  if new.type = 'cancellation_refund' then
    v_left := new.amount;

    if new.reference_id is not null then
      for v_cons in
        select c.id, c.lot_id, (c.amount - c.refunded) as refundable, l.expires_at, l.expired_at
          from public.star_lot_consumptions c
          join public.star_transactions t on t.id = c.transaction_id
          join public.star_lots l         on l.id = c.lot_id
         where c.member_id = new.member_id
           and t.type = 'booking_charged'
           and t.reference_id::text = new.reference_id::text
           and c.amount > c.refunded
         order by t.created_at desc, l.expires_at desc nulls first
         for update of c, l
      loop
        exit when v_left = 0;
        v_take := least(v_left, v_cons.refundable);

        update public.star_lot_consumptions set refunded = refunded + v_take where id = v_cons.id;

        if v_cons.expired_at is null
           and (v_cons.expires_at is null or v_cons.expires_at > now() + make_interval(days => v_grace)) then
          update public.star_lots set remaining = remaining + v_take where id = v_cons.lot_id;
        else
          v_grace_amt := v_grace_amt + v_take;
        end if;

        v_left := v_left - v_take;
      end loop;
    end if;

    if v_grace_amt > 0 then
      insert into public.star_lots (member_id, source_transaction_id, source, amount, remaining, expires_at)
      values (new.member_id, new.id, 'refund_grace', v_grace_amt, v_grace_amt, now() + make_interval(days => v_grace));
    end if;

    if v_left > 0 then
      -- Sin cargo rastreable en lotes:
      --   • reserva hecha con estrellas ANTES de la migración → vuelve como legado (no vence)
      --   • reserva pagada en COP / gratuita → crédito nuevo con vigencia completa
      if v_started is not null and exists (
           select 1 from public.bookings b
            where b.member_id = new.member_id
              and b.session_id::text = new.reference_id::text
              and b.stars_spent > 0
              and b.created_at < v_started
         ) then
        insert into public.star_lots (member_id, source_transaction_id, source, amount, remaining, expires_at)
        values (new.member_id, new.id, 'legacy', v_left, v_left, null);
      else
        insert into public.star_lots (member_id, source_transaction_id, source, amount, remaining, expires_at)
        values (new.member_id, new.id, 'refund', v_left, v_left, now() + make_interval(days => v_validity));
      end if;
    end if;

    return null;
  end if;

  -- ── Crédito normal: compra, bono, ajuste admin ──
  insert into public.star_lots (member_id, source_transaction_id, source, amount, remaining, expires_at)
  values (
    new.member_id,
    new.id,
    case new.type
      when 'star_purchase' then 'purchase'
      when 'welcome_bonus' then 'bonus'
      else 'adjustment'
    end,
    new.amount,
    new.amount,
    now() + make_interval(days => v_validity)
  );

  return null;
end;
$$;

drop trigger if exists star_lots_apply_transaction on public.star_transactions;
create trigger star_lots_apply_transaction
  after insert on public.star_transactions
  for each row execute function public.star_lots_apply_transaction();

-- ─── 6. Vencimiento ──────────────────────────────────────────────────────────
create or replace function public.expire_star_lots(p_member_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lot   record;
  v_count integer := 0;
begin
  for v_lot in
    select l.id, l.member_id, l.remaining
      from public.star_lots l
     where l.remaining > 0
       and l.expires_at is not null
       and l.expires_at <= now()
       and (p_member_id is null or l.member_id = p_member_id)
     order by l.member_id, l.expires_at
     for update skip locked
  loop
    update public.star_lots
       set remaining = 0, expired_at = now()
     where id = v_lot.id;

    insert into public.star_transactions (member_id, amount, type, reference_id, reference_type, note)
    values (v_lot.member_id, -v_lot.remaining, 'expiration', v_lot.id, 'manual', 'Vencimiento de sesiones no utilizadas');

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.expire_star_lots(uuid) from public, anon, authenticated;
grant execute on function public.expire_star_lots(uuid) to service_role;

-- Para el usuario logueado: procesa sus vencimientos pendientes y devuelve sus lotes activos
create or replace function public.get_my_star_lots()
returns table (
  id         uuid,
  source     text,
  amount     integer,
  remaining  integer,
  expires_at timestamptz,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return;
  end if;

  perform public.expire_star_lots(auth.uid());

  return query
    select l.id, l.source, l.amount, l.remaining, l.expires_at, l.created_at
      from public.star_lots l
     where l.member_id = auth.uid()
       and l.remaining > 0
     order by l.expires_at asc nulls last, l.created_at asc;
end;
$$;

revoke all on function public.get_my_star_lots() from public, anon;
grant execute on function public.get_my_star_lots() to authenticated;

-- ─── 7. Proteger stars_balance contra escrituras directas ────────────────────
-- Solo puede cambiar desde un trigger (el de saldo sobre star_transactions).
-- Un UPDATE directo (cliente o service role) tiene pg_trigger_depth() = 1 aquí.
create or replace function public.guard_stars_balance()
returns trigger
language plpgsql
as $$
begin
  if new.stars_balance is distinct from old.stars_balance and pg_trigger_depth() < 2 then
    raise exception 'STARS_BALANCE_READONLY'
      using hint = 'Modifica el saldo insertando en star_transactions (admin_adjustment)';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_stars_balance on public.profiles;
create trigger guard_stars_balance
  before update of stars_balance on public.profiles
  for each row execute function public.guard_stars_balance();

-- Perfiles creados con saldo inicial (p. ej. por otra función de registro) → lote vigente
create or replace function public.star_lots_on_profile_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_validity integer;
begin
  if coalesce(new.stars_balance, 0) > 0 then
    select s.star_validity_days into v_validity from public.settings s order by s.id limit 1;
    insert into public.star_lots (member_id, source, amount, remaining, expires_at)
    values (new.id, 'adjustment', new.stars_balance, new.stars_balance,
            now() + make_interval(days => coalesce(v_validity, 60)));
  end if;
  return null;
end;
$$;

drop trigger if exists star_lots_on_profile_insert on public.profiles;
create trigger star_lots_on_profile_insert
  after insert on public.profiles
  for each row execute function public.star_lots_on_profile_insert();

commit;

-- ─── 8. pg_cron (fuera de la transacción; si no está disponible, el cron de Vercel cubre) ──
do $$
begin
  create extension if not exists pg_cron;
  perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'expire-star-lots';
  perform cron.schedule('expire-star-lots', '5 * * * *', 'select public.expire_star_lots()');
exception when others then
  raise notice 'pg_cron no disponible (%). El vencimiento correrá desde /api/cron/reminders.', sqlerrm;
end $$;

-- ─── 9. Verificación post-migración (debe devolver 0 filas) ──────────────────
select p.id, p.stars_balance, coalesce(sum(l.remaining), 0) as lots_remaining
  from public.profiles p
  left join public.star_lots l on l.member_id = p.id and l.remaining > 0
 group by p.id, p.stars_balance
having p.stars_balance <> coalesce(sum(l.remaining), 0);
