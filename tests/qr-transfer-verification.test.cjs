'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, '..', 'public', 'js', name + '.js'), 'utf8');
const app = read('app'), print = read('print');
const builder = app.slice(app.indexOf('window.buildTransferVoucher=function(t)'), app.indexOf('window.prtTransfer=function(id)'));
function render(verification_token, showQR = true) {
  const ctx = {
    window: { OutputProfile: { output: () => ({ showQR }) } },
    esc: String, reportHeader: () => '', reportFooter: () => '', fmtDate2: String,
    TR_FUND_AR: {}, FIN: { amountOf: t => t.amount_ils }, voucherMoney: n => n + ' ₪',
    voucherOrg: () => ({ signatoryTitle: 'توقيع الديوان' })
  };
  vm.runInNewContext(print.slice(print.indexOf('function reportDfoot('), print.indexOf('/* Amount in words')) + '\n' + builder, ctx);
  return ctx.window.buildTransferVoucher({ no: 'TRN-1', transfer_date: '2026-01-02',
    source_treasury: 'food', destination_treasury: 'diwan', amount_ils: 55.5, verification_token });
}
test('transfer data includes the saved token and the only URL is the QR verification target', () => {
  assert.match(read('data'), /from\('internal_transfers'\)\.select\('id,no,verification_token,/);
  const token = 'aBCDe1234567890';
  const html = render(token);
  const qr = 'data-qr-url="https://www.diwan-finance.com/verify/' + token + '"';
  assert.ok(html.includes(qr));
  assert.doesNotMatch(html.replace(qr, ''), /diwan-finance\.com|aBCDe1234567890|https?:/);
  assert.match(html, /55\.5 ₪/);
  assert.match(html, /توقيع الديوان/);
  assert.doesNotMatch(builder, /\.(insert|update|delete|upsert)\(/);
});
test('absent, invalid and disabled transfer QR never fall back to a homepage', () => {
  for (const value of [undefined, null, '', '123', 'a'.repeat(65), 'abcd1234/5678', '1234567890"']) {
    assert.doesNotMatch(render(value), /data-qr-url|diwan-finance\.com|qr-u/);
  }
  assert.doesNotMatch(render('Abcdef123456', false), /data-qr-url|diwan-finance\.com|qr-u/);
});
