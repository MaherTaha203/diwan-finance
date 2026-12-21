'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const page = readFileSync(require.resolve('../public/verify.html'), 'utf8');
const source = page.match(/<script>([\s\S]+?)<\/script>/)[1];
const token = 'tEsT1234567890';
async function render(status, data, pathname = '/verify/' + token) {
  const elements = {}, calls = [];
  const ctx = {
    window: { location: { pathname } },
    document: { getElementById(id) { return elements[id] ||= {style:{},classList:{add(){}}}; } },
    async fetch(url) { calls.push(url); return {status, json: async () => data}; }
  };
  await vm.runInNewContext(source, ctx);
  assert.doesNotMatch(JSON.stringify(elements), new RegExp(token));
  return {elements, calls, toggle: ctx.toggleLang};
}
test('transfer verification stays bilingual and reveals only official identity fields', async () => {
  const {elements, calls, toggle} = await render(200, {valid:true,document:{
    id:'TRN-1',type:'Internal Transfer Voucher',date:'2026-01-02',reason:'private',amount:99121
  }});
  assert.deepEqual(calls, ['/api/verify?id=' + token]);
  assert.equal(elements['doc-id-chip'].textContent, 'TRN-1');
  assert.match(elements.fields.innerHTML, /سند تحويل داخلي/);
  toggle();
  assert.match(elements.fields.innerHTML, /Internal Transfer Voucher/);
  assert.doesNotMatch(JSON.stringify(elements), /99121|private/);
  assert.match(page, /name="referrer" content="no-referrer"/);
});
test('cancellation, lookup failures and rate limits display neither token nor document details', async () => {
  for (const [code,state] of [[200,'cancelled'],[404,'invalid'],[429,'error'],[503,'error']]) {
    const {elements} = await render(code,{valid:false,error:code === 200 ? 'Document has been cancelled' : 'Unavailable'});
    assert.match(elements['badge-icon'].className,new RegExp(state));
    assert.equal(elements.fields.innerHTML,'');
  }
});
test('unrelated paths and malformed tokens do not trigger lookups', async () => {
  for (const path of ['/','/verify/','/other/'+token,'/verify/REC-0000000000','/verify/'+token+'/extra']) {
    assert.deepEqual((await render(200,{},path)).calls,[]);
  }
});
