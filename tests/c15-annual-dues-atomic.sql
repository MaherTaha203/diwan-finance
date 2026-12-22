-- C15 · apply_annual_dues_atomic · behavioural self-test.
-- Run against a DEV / branch database that has the C15 migration applied
-- (never production). Everything ROLLS BACK at the end; nothing persists.
--   psql "$DEV_DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/c15-annual-dues-atomic.sql
-- Every check RAISEs on failure; a clean run prints "C15 RPC: ALL CHECKS PASSED".
-- Uses test year 2099 so it never collides with a real applied year.
-- Fixtures are written by the privileged migration role; every RPC call runs as
-- the `authenticated` role with an admin JWT, i.e. the real client path, so the
-- tables' RLS policies apply exactly as they do for the app.

begin;

do $$
declare
  v_admin  uuid := gen_random_uuid();
  v_other  uuid := gen_random_uuid();
  m1 uuid := gen_random_uuid();
  m2 uuid := gen_random_uuid();
  v_res    jsonb;
  v_n      int;
  v_err    text;
  c_year   constant int := 2099;
  v_dues   jsonb := jsonb_build_object('year', 2099, 'amount', 200, 'applied_by', 'C15 test', 'member_count', 2);
  v_subs   jsonb;
begin
  insert into auth.users(id) values (v_admin), (v_other);
  insert into public.members(id, name, member_code, is_active, historical_balance_ils, historical_payments_ils) values
    (m1, 'C15 Test A', 'C15-A', true, 0, 0), (m2, 'C15 Test B', 'C15-B', true, 0, 0);
  insert into public.user_roles(user_id, role, is_disabled) values
    (v_admin, 'admin', false), (v_other, 'accountant', false);
  v_subs := jsonb_build_array(
    jsonb_build_object('member_id', m1, 'year', c_year, 'due_amount_ils', 200, 'paid_amount_ils', 0, 'balance_ils', 200),
    jsonb_build_object('member_id', m2, 'year', c_year, 'due_amount_ils', 0,   'paid_amount_ils', 0, 'balance_ils', 0));

  set local role authenticated;

  -- ── T5: a non-admin is refused, nothing written ─────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', v_other, 'role', 'authenticated')::text, true);
  begin
    perform public.apply_annual_dues_atomic(v_dues, v_subs);
    raise exception 'T5 FAILED: non-admin was allowed';
  exception when insufficient_privilege then
    -- The RPC's own guard must refuse (not merely RLS), whatever the table policies are.
    if sqlerrm <> 'dues_forbidden' then raise exception 'T5 FAILED: refused by % instead of the RPC admin guard', sqlerrm; end if;
  end;
  if exists (select 1 from public.annual_dues where year = c_year) then raise exception 'T5 FAILED: row written'; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);

  -- ── T4: a non-zero paid amount is refused, nothing written ─────────────────
  begin
    perform public.apply_annual_dues_atomic(v_dues, jsonb_set(v_subs, '{0,paid_amount_ils}', '50'));
    raise exception 'T4 FAILED: payment accepted';
  exception when others then
    if sqlerrm <> 'dues_contract_no_payment' then raise; end if;
  end;
  if exists (select 1 from public.annual_dues where year = c_year) then raise exception 'T4 FAILED: row written'; end if;

  -- ── T3: one bad row (unknown member) aborts EVERYTHING — no orphan dues row ─
  begin
    perform public.apply_annual_dues_atomic(v_dues,
      v_subs || jsonb_build_array(jsonb_build_object('member_id', gen_random_uuid(), 'year', c_year, 'due_amount_ils', 200, 'paid_amount_ils', 0, 'balance_ils', 200)));
    raise exception 'T3 FAILED: unknown member accepted';
  exception when foreign_key_violation then null;
  end;
  if exists (select 1 from public.annual_dues where year = c_year) then raise exception 'T3 FAILED: orphan dues row left behind'; end if;
  if exists (select 1 from public.member_subscriptions where year = c_year) then raise exception 'T3 FAILED: partial obligations left behind'; end if;

  -- ── T7 / T8: empty list and mismatched row year are refused ────────────────
  begin
    perform public.apply_annual_dues_atomic(v_dues, '[]'::jsonb);
    raise exception 'T7 FAILED: empty obligations accepted';
  exception when others then if sqlerrm <> 'dues_no_subscriptions' then raise; end if;
  end;
  begin
    perform public.apply_annual_dues_atomic(v_dues, jsonb_set(v_subs, '{0,year}', '2098'));
    raise exception 'T8 FAILED: mismatched year accepted';
  exception when others then if sqlerrm <> 'dues_year_mismatch' then raise; end if;
  end;
  if exists (select 1 from public.annual_dues where year = c_year) then raise exception 'T7/T8 FAILED: row written'; end if;

  -- ── T1: a valid apply writes one dues row + one obligation per member ──────
  v_res := public.apply_annual_dues_atomic(v_dues, v_subs);
  if v_res ->> 'annual_id' is null or (v_res ->> 'subscriptions')::int <> 2 then
    raise exception 'T1 FAILED: unexpected result %', v_res;
  end if;
  select count(*) into v_n from public.annual_dues where year = c_year;
  if v_n <> 1 then raise exception 'T1 FAILED: % dues rows', v_n; end if;
  select count(*) into v_n from public.member_subscriptions where year = c_year and member_id in (m1, m2);
  if v_n <> 2 then raise exception 'T1 FAILED: % obligation rows', v_n; end if;
  if exists (select 1 from public.member_subscriptions
             where year = c_year and (paid_amount_ils <> 0 or balance_ils <> due_amount_ils)) then
    raise exception 'T1 FAILED: obligation rows are not obligation-only (paid 0, balance = due)';
  end if;

  -- ── T2: the same year again is refused and changes nothing ─────────────────
  begin
    perform public.apply_annual_dues_atomic(v_dues, v_subs);
    raise exception 'T2 FAILED: duplicate year accepted';
  exception
    when unique_violation then raise exception 'T2 FAILED: duplicate refused only by the unique index, not by the RPC guard';
    when others then if sqlerrm <> 'dues_duplicate_year' then raise; end if;
  end;
  select count(*) into v_n from public.member_subscriptions where year = c_year and member_id in (m1, m2);
  if v_n <> 2 then raise exception 'T2 FAILED: duplicate changed obligations (% rows)', v_n; end if;

  reset role;

  -- ── T9: the database itself refuses a second row for the year ──────────────
  begin
    insert into public.annual_dues(year, amount) values (c_year, 1);
    raise exception 'T9 FAILED: unique index missing';
  exception when unique_violation then null;
  end;

  -- ── T10: anonymous callers cannot execute the function ─────────────────────
  if has_function_privilege('anon', 'public.apply_annual_dues_atomic(jsonb, jsonb)', 'execute') then
    raise exception 'T10 FAILED: anon can execute';
  end if;

  raise notice 'C15 RPC: ALL CHECKS PASSED';
end $$;

rollback;
