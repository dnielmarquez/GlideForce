-- Revierte 20261126000000_star_expiration.sql.
-- profiles.stars_balance NO se toca: queda con el saldo disponible actual.
-- Las transacciones 'expiration' ya registradas se conservan en el historial.

do $$
begin
  perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'expire-star-lots';
exception when others then null;
end $$;

begin;

drop trigger if exists star_lots_apply_transaction on public.star_transactions;
drop trigger if exists guard_stars_balance on public.profiles;
drop trigger if exists star_lots_on_profile_insert on public.profiles;

drop function if exists public.star_lots_apply_transaction();
drop function if exists public.guard_stars_balance();
drop function if exists public.star_lots_on_profile_insert();
drop function if exists public.get_my_star_lots();
drop function if exists public.expire_star_lots(uuid);

drop table if exists public.star_lot_consumptions;
drop table if exists public.star_lots;

alter table public.settings
  drop column if exists star_validity_days,
  drop column if exists star_refund_grace_days,
  drop column if exists star_expiration_started_at;

commit;
