/* C15 · Atomic annual-dues application (BO-10) · static + behavioural tests.
   Proves (1) the migration defines apply_annual_dues_atomic with its guards
   (admin, per-year lock, duplicate refusal, obligation-only, balance = due),
   self-aborts on existing duplicates, adds both unique indexes and stays revoked
   from anon; (2) BO-10 routes EXCLUSIVELY through that RPC (no direct insert,
   no fallback) and maps its errors. Live database proof:
   tests/c15-annual-dues-atomic.sql, run on a dev/branch DB (never production). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const migDir = path.join(__dirname, '..', 'supabase', 'migrations');
const migFile = fs.readdirSync(migDir).find(f => /_c15_apply_annual_dues_atomic\.sql$/.test(f));
const sql = migFile ? fs.readFileSync(path.join(migDir, migFile), 'utf8').replace(/--[^\n]*/g, '') : '';
const fnBody = (sql.match(/create or replace function public\.apply_annual_dues_atomic[\s\S]*?end \$\$;/i) || [''])[0];

test('C15 migration ships and defines the atomic RPC', () => {
  assert.ok(migFile, 'migration *_c15_apply_annual_dues_atomic.sql exists');
  assert.ok(fnBody, 'defines public.apply_annual_dues_atomic');
  assert.match(fnBody, /language plpgsql/i);
  assert.match(fnBody, /security invoker/i, 'SECURITY INVOKER: existing RLS and triggers keep applying');
  assert.doesNotMatch(fnBody, /security definer/i);
  assert.match(fnBody, /set search_path to 'public'/i);
});

test('C15 RPC guards: admin, lock, duplicate year, empty list', () => {
  assert.match(fnBody, /auth\.uid\(\) is null or not public\.is_admin\(\)[\s\S]*?'dues_forbidden'/i);
  assert.match(fnBody, /pg_advisory_xact_lock\(hashtext\('c15:annual_dues'\), v_year\)/i);
  const lockAt = fnBody.search(/pg_advisory_xact_lock/i);
  const dupAt = fnBody.search(/'dues_duplicate_year'/i);
  const insAt = fnBody.search(/insert into public\.annual_dues/i);
  assert.ok(lockAt > 0 && lockAt < dupAt && dupAt < insAt, 'lock → duplicate check → insert, in that order');
  assert.match(fnBody, /jsonb_array_length\(p_subscriptions\) = 0[\s\S]*?'dues_no_subscriptions'/i);
});

test('C15 RPC keeps BO-10 obligation-only semantics', () => {
  assert.match(fnBody, /'dues_contract_no_payment'/i, 'refuses any non-zero paid amount');
  assert.match(fnBody, /'dues_year_mismatch'/i, 'refuses a row for another year');
  assert.match(fnBody, /'dues_bad_balance'/i, 'refuses balance <> due');
  assert.match(fnBody,
    /insert into public\.member_subscriptions \(member_id, year, due_amount_ils, paid_amount_ils, balance_ils\)\s*values \(v_member, v_year, v_due, 0, v_due\)/i,
    'writes paid = 0 and balance = due (P0/V3)');
  assert.match(fnBody, /insert into public\.annual_dues \(year, amount, applied_by, member_count\)/i,
    'explicit column list (no mass assignment)');
  assert.doesNotMatch(fnBody, /\b(update|delete)\s+(from\s+)?public\./i, 'never updates or deletes existing rows');
});

test('C15 migration self-guards, indexes and grants', () => {
  assert.match(sql, /'c15_abort_duplicate_annual_year'/i);
  assert.match(sql, /'c15_abort_duplicate_member_year'/i);
  const guardAt = sql.search(/c15_abort_duplicate_annual_year/i);
  assert.ok(guardAt > 0 && guardAt < sql.search(/create unique index/i), 'self-guard runs before the indexes');
  assert.match(sql, /create unique index if not exists uq_annual_dues_year\s+on public\.annual_dues \(year\)/i);
  assert.match(sql, /create unique index if not exists uq_member_subscriptions_member_year\s+on public\.member_subscriptions \(member_id, year\)/i);
  assert.match(sql, /revoke all on function public\.apply_annual_dues_atomic\(jsonb, jsonb\) from public, anon/i);
  assert.match(sql, /grant execute on function public\.apply_annual_dues_atomic\(jsonb, jsonb\) to authenticated/i);
  assert.doesNotMatch(sql, /grant[^;]*apply_annual_dues_atomic[^;]*\banon\b/i);
  assert.match(sql, /^\s*begin;[\s\S]*commit;\s*$/i, 'single transaction');
});

test('C15 behavioural SQL self-test ships and rolls back', () => {
  const p = path.join(__dirname, 'c15-annual-dues-atomic.sql');
  assert.ok(fs.existsSync(p));
  const s = fs.readFileSync(p, 'utf8');
  assert.match(s, /rollback;\s*$/);
  for (const t of ['T1', 'T2', 'T3', 'T4', 'T5', 'T7', 'T8', 'T9', 'T10']) assert.match(s, new RegExp(t + ' FAILED'));
});

/* ── BO-10 over stub globals ── */
function loadBO({ admin = true, rpcResult } = {}) {
  const code = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'operations.js'), 'utf8');
  const calls = { rpc: [], from: [], log: [] };
  const SB = {
    from(t) { calls.from.push(t); throw new Error('direct table access is forbidden in BO-10'); },
    async rpc(name, args) { calls.rpc.push({ name, args }); return rpcResult || { data: { annual_id: 'A1', subscriptions: 2 }, error: null }; },
  };
  const can = { admin: () => admin, write: () => true };
  const logAction = async (...a) => { calls.log.push(a); };
  const win = {}; const mod = { exports: {} };
  new Function('window', 'SB', 'DB', 'can', 'voucherLocked', 'recordVoucherVersion', 'nextNo', 'genVerificationToken', 'logAction', 'MODEL2', 'module', code)
    (win, SB, {}, can, () => false, async () => {}, () => 'N', () => 'T', logAction, { EVENTS: {} }, mod);
  return { BO: win.BusinessOps, calls };
}
const dues = { year: 2027, amount: 200, applied_by: 'admin', member_count: 2 };
const subs = [
  { member_id: 'm1', year: 2027, due_amount_ils: 200, paid_amount_ils: 0, balance_ils: 200 },
  { member_id: 'm2', year: 2027, due_amount_ils: 0, paid_amount_ils: 0, balance_ils: 0 },
];

test('BO-10 routes exclusively through apply_annual_dues_atomic', async () => {
  const { BO, calls } = loadBO();
  const r = await BO.applyAnnualDues({ duesRow: dues, subscriptions: subs, logLabel: 'L' });
  assert.deepEqual(r, { ok: true, data: { annual_id: 'A1' } });
  assert.equal(calls.rpc.length, 1);
  assert.equal(calls.rpc[0].name, 'apply_annual_dues_atomic');
  assert.equal(calls.rpc[0].args.p_dues, dues);
  assert.equal(calls.rpc[0].args.p_subscriptions, subs);
  assert.equal(calls.from.length, 0, 'no direct table write');
  assert.deepEqual(calls.log[0], ['add', 'L', 'annual_dues', 'A1'], 'audited with the new id');
});

test('BO-10 maps RPC failures and never falls back to direct inserts', async () => {
  let e = loadBO({ rpcResult: { data: null, error: { message: 'dues_duplicate_year' } } });
  let r = await e.BO.applyAnnualDues({ duesRow: dues, subscriptions: subs });
  assert.equal(r.code, 'E_DUPLICATE');
  assert.equal(e.calls.from.length, 0);
  assert.equal(e.calls.log.length, 0, 'nothing audited on failure');

  e = loadBO({ rpcResult: { data: null, error: { message: 'Could not find the function public.apply_annual_dues_atomic' } } });
  r = await e.BO.applyAnnualDues({ duesRow: dues, subscriptions: subs });
  assert.equal(r.code, 'E_ATOMIC', 'missing RPC fails closed');
  assert.equal(e.calls.from.length, 0);
});

test('BO-10 client pre-checks still short-circuit before the RPC', async () => {
  let e = loadBO({ admin: false });
  assert.equal((await e.BO.applyAnnualDues({ duesRow: dues, subscriptions: subs })).code, 'E_AUTH');
  e = loadBO();
  assert.equal((await e.BO.applyAnnualDues({ duesRow: { year: 2027, amount: 0 }, subscriptions: subs })).code, 'E_INPUT');
  const paid = subs.map((s, i) => (i ? s : Object.assign({}, s, { paid_amount_ils: 50 })));
  assert.equal((await e.BO.applyAnnualDues({ duesRow: dues, subscriptions: paid })).code, 'E_CONTRACT');
  assert.equal(e.calls.rpc.length, 0);
});

test('BO-10 contract declares atomicity (Law 7)', () => {
  const { BO } = loadBO();
  const c = BO.CONTRACT['BO-10'];
  assert.ok(c.laws.includes(7));
  assert.match(c.engine, /apply_annual_dues_atomic/);
});
