-- ═══ C15 · Atomic annual-dues application (BO-10) ═══
-- Problem: BO-10 wrote the annual_dues row and the member_subscriptions rows as two
-- separate client calls. A failure between them left a year that looks applied
-- (the client duplicate-year check then refuses a retry) while no member carries
-- the obligation. Year uniqueness was enforced only in the browser, so two
-- concurrent applies could bill every member twice.
--
-- Fix (same pattern as create_member_atomic, P0/V2 · Law 7):
--   1. one RPC writes the dues row and every obligation row in a single transaction;
--   2. a per-year advisory lock plus unique indexes make a second apply of the same
--      year impossible, also under concurrency.
--
-- SECURITY INVOKER on purpose: every existing RLS policy and trigger on annual_dues
-- and member_subscriptions (admin write policies, the AUTH-002 write guard, ownership
-- stamps) keeps applying exactly as it did for the old direct inserts. The explicit
-- is_admin() check matches the client contract (can.admin()).
--
-- Unchanged: who is billed and for how much (still built by the certified caller),
-- obligation-only semantics (paid = 0), balance = due − paid (P0/V3 check).
-- No existing row is modified by this migration.

begin;

-- ── 0 · Self-guard: abort, changing nothing, if live data already holds duplicates.
do $$
begin
  if exists (select 1 from public.annual_dues group by year having count(*) > 1) then
    raise exception 'c15_abort_duplicate_annual_year'
      using detail = 'annual_dues already holds a year applied more than once. Resolve it before applying C15.';
  end if;
  if exists (select 1 from public.member_subscriptions group by member_id, year having count(*) > 1) then
    raise exception 'c15_abort_duplicate_member_year'
      using detail = 'member_subscriptions already holds more than one row for a member and year. Resolve it before applying C15.';
  end if;
end $$;

-- ── 1 · Database-level uniqueness (the last line of defence).
create unique index if not exists uq_annual_dues_year
  on public.annual_dues (year);
create unique index if not exists uq_member_subscriptions_member_year
  on public.member_subscriptions (member_id, year);

-- ── 2 · The atomic executor.
create or replace function public.apply_annual_dues_atomic(
  p_dues          jsonb,   -- {year, amount, applied_by, member_count}
  p_subscriptions jsonb    -- [{member_id, year, due_amount_ils, paid_amount_ils: 0, balance_ils}]
) returns jsonb
language plpgsql
security invoker
set search_path to 'public'
as $$
declare
  v_year    int;
  v_amount  numeric;
  v_id      uuid;
  v_sub     jsonb;
  v_member  uuid;
  v_due     numeric;
  v_count   int := 0;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'dues_forbidden'
      using detail = 'An enabled admin account is required', errcode = '42501';
  end if;

  if p_dues is null or jsonb_typeof(p_dues) <> 'object' then
    raise exception 'dues_bad_input' using detail = 'p_dues must be an object', errcode = 'P0001';
  end if;
  v_year   := nullif(p_dues ->> 'year', '')::int;
  v_amount := nullif(p_dues ->> 'amount', '')::numeric;
  if v_year is null or v_amount is null or v_amount <= 0 then
    raise exception 'dues_bad_input' using detail = 'year and a positive amount are required', errcode = 'P0001';
  end if;

  -- A dues row with no obligations is exactly the stuck state C15 removes.
  if p_subscriptions is null or jsonb_typeof(p_subscriptions) <> 'array'
     or jsonb_array_length(p_subscriptions) = 0 then
    raise exception 'dues_no_subscriptions'
      using detail = 'at least one member obligation row is required', errcode = 'P0001';
  end if;

  -- Serialise applies of the same year, then refuse a year already applied.
  perform pg_advisory_xact_lock(hashtext('c15:annual_dues'), v_year);
  if exists (select 1 from public.annual_dues where year = v_year) then
    raise exception 'dues_duplicate_year'
      using detail = format('year %s is already applied', v_year), errcode = 'P0001';
  end if;

  insert into public.annual_dues (year, amount, applied_by, member_count)
  values (v_year, v_amount, p_dues ->> 'applied_by', nullif(p_dues ->> 'member_count', '')::int)
  returning id into v_id;

  for v_sub in select * from jsonb_array_elements(p_subscriptions) loop
    v_member := nullif(v_sub ->> 'member_id', '')::uuid;
    v_due    := nullif(v_sub ->> 'due_amount_ils', '')::numeric;
    if v_member is null or v_due is null or v_due < 0 then
      raise exception 'dues_bad_subscription'
        using detail = 'each row needs member_id and a non-negative due_amount_ils', errcode = 'P0001';
    end if;
    if coalesce(nullif(v_sub ->> 'year', '')::int, v_year) <> v_year then
      raise exception 'dues_year_mismatch'
        using detail = format('row year %s differs from dues year %s', v_sub ->> 'year', v_year), errcode = 'P0001';
    end if;
    -- Obligation generation only: no payment, no second source of truth (BO-10 contract).
    if coalesce(nullif(v_sub ->> 'paid_amount_ils', '')::numeric, 0) <> 0 then
      raise exception 'dues_contract_no_payment'
        using detail = 'BO-10 generates obligations only; paid_amount_ils must be 0', errcode = 'P0001';
    end if;
    if nullif(v_sub ->> 'balance_ils', '') is not null
       and (v_sub ->> 'balance_ils')::numeric <> v_due then
      raise exception 'dues_bad_balance'
        using detail = 'balance_ils must equal due_amount_ils (paid is 0)', errcode = 'P0001';
    end if;

    insert into public.member_subscriptions (member_id, year, due_amount_ils, paid_amount_ils, balance_ils)
    values (v_member, v_year, v_due, 0, v_due);
    v_count := v_count + 1;
  end loop;

  return jsonb_build_object('annual_id', v_id, 'subscriptions', v_count);
end $$;

comment on function public.apply_annual_dues_atomic(jsonb, jsonb) is
  'C15 · Law 7 Atomicity — applies one year of annual dues: the annual_dues row and every member obligation row in one transaction (all-or-nothing), with per-year locking and duplicate-year refusal.';

revoke all on function public.apply_annual_dues_atomic(jsonb, jsonb) from public, anon;
grant execute on function public.apply_annual_dues_atomic(jsonb, jsonb) to authenticated;

commit;
