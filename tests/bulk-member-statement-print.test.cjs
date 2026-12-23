/* BULK-MEMBER-STATEMENT-001 — batch composition tests (no browser/DB). */
require('../public/js/report-engine.js');
require('../public/js/report-layout.js');
require('../public/js/report-model.js');
require('../public/js/report-render-print.js');
const Bulk=require('../public/js/bulk-member-statement-print.js');
const assert=require('node:assert/strict');

function model(name,code){
  return globalThis.buildMemberStatementModel({
    member:{name,member_code:code},
    printDate:'2026-12-23T00:00:00.000Z',
    view:{statement:{finalBalance:0},carried:0,histPaid:0,totSub:0,totPay:0,moves:[]}
  });
}
const a=model('أحمد','A-1'),b=model('محمد','B-2');
const built=Bulk.compose([a,b],{lang:'ar'});
assert.equal(built.error,undefined);
assert.equal(built.count,2);
assert.equal((built.html.match(/data-member-statement=/g)||[]).length,2);
assert.match(built.html,/data-member-statement="0"/);
assert.match(built.html,/data-member-statement="1"/);
assert.match(built.css,/break-before:page/);
assert.match(built.css,/@page\{size:A4 portrait/);
assert.ok(built.html.indexOf('أحمد')<built.html.indexOf('محمد'));
assert.equal(Bulk.compose([]).error,'no_members');
assert.equal(Bulk.compose([a,null]).error,'invalid_member_statement');
console.log('ALL PASS — bulk member statement composition');
