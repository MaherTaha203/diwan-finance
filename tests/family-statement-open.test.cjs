/* C13 regression — FamilyStatement.project() must reconcile a Diwan FUND_STATEMENT
   model whose closing includes a non-zero FIN-OPEN opening.
   Before the fix: net was read from totals.balance (= opening + income−expense after
   FIN-OPEN), so income−expense !== net threw 'unreconciled report' and the family
   Diwan report failed to open whenever DIWAN_OPENING != 0 (production from 2026).
   After the fix: net = income − expense (the movement net the report's own tile and
   note declare), so the report reconciles; the opening lives only in the engine/
   statement projection, never in the family "net of the period". */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const nodePath = require('node:path');
/* Resolve modules relative to this test file, not an absolute path — the repo
   root differs between a local checkout and the CI runner. */
const JS = nodePath.join(__dirname, '..', 'public', 'js') + nodePath.sep;

// window shim so the browser-style modules attach to a shared global.
global.window = global; global.esc = s => String(s);
require(JS + 'document-money.js');
const rm = require(JS + 'report-model.js');
const fs = require(JS + 'family-statement.js');

/* Build a Diwan fund model exactly as fundStatementRuntime does after
   diwanOpeningView: two cash movements + an opening row, closing folds in opening,
   while credit/debit totals stay movement-only. */
function diwanModelWithOpening(opening) {
  const view = {
    rows: [
      { date: '2026-01-01', desc: 'رصيد افتتاحي', type: 'open', openingAmount: opening, cr: 0, dr: 0, run: opening },
      { date: '2026-03-01', name: 'x', desc: 'إيراد', cr: 100, dr: 0, run: opening + 100, type: 'cr' },
      { date: '2026-04-01', name: 'y', desc: 'كهرباء', cr: 0, dr: 20, run: opening + 80, type: 'dr' }
    ],
    totalCr: 100, totalDr: 20, opening: opening, closing: 80 + opening
  };
  return rm.buildFundStatementModel({ fund: 'diwan', view: view, figures: {},
    from: '2026-01-01', to: '2026-12-31', printDate: '2026-12-21' });
}

test('diwan family report reconciles with a non-zero opening (C13)', () => {
  const model = diwanModelWithOpening(10481);
  assert.strictEqual(model.sections[0].totals.cells.balance, 10561); // 80 + 10481
  let p;
  assert.doesNotThrow(() => { p = fs.project(model); }, 'project must not throw on a non-zero opening');
  assert.strictEqual(p.income, 100);
  assert.strictEqual(p.expense, 20);
  assert.strictEqual(p.net, 80);                 // income − expense, NOT the opening-inflated closing
  assert.notStrictEqual(p.net, 10561);           // net must never be the closing-with-opening
});

test('diwan family report still reconciles with a zero opening (regression safety)', () => {
  const p = fs.project(diwanModelWithOpening(0));
  assert.strictEqual(p.income, 100);
  assert.strictEqual(p.expense, 20);
  assert.strictEqual(p.net, 80);
});
