-- Ejecutar ANTES de la migración de vencimiento de estrellas y revisar el resultado.
-- Confirma cómo está hoy el trigger que actualiza profiles.stars_balance.

-- 1. Triggers sobre star_transactions y profiles
select c.relname as tabla, t.tgname, pg_get_triggerdef(t.oid) as definicion
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
 where c.relname in ('star_transactions', 'profiles')
   and not t.tgisinternal;

-- 2. Código de las funciones de esos triggers
select p.proname, pg_get_functiondef(p.oid) as definicion
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_proc p on p.oid = t.tgfoid
 where c.relname in ('star_transactions', 'profiles')
   and not t.tgisinternal;

-- 3. Restricciones y tipo de columnas de star_transactions
select conname, pg_get_constraintdef(oid) from pg_constraint
 where conrelid = 'public.star_transactions'::regclass;

select column_name, data_type, udt_name from information_schema.columns
 where table_schema = 'public' and table_name = 'star_transactions';

-- 4. ¿El saldo cacheado cuadra con el ledger? (las diferencias vienen de ediciones directas del admin)
select p.id, p.full_name, p.stars_balance, coalesce(sum(st.amount), 0) as ledger_sum
  from public.profiles p
  left join public.star_transactions st on st.member_id = p.id
 group by p.id, p.full_name, p.stars_balance
having p.stars_balance <> coalesce(sum(st.amount), 0);
