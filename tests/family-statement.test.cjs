const test=require('node:test');
const assert=require('node:assert/strict');
const F=require('../public/js/family-statement.js');
function model(rows,totals,period={from:'2026-02-10',to:'2026-11-12'}){
 return {meta:{reportId:'FUND_STATEMENT',period},sections:[{id:'ledger',rows,totals:{cells:totals}}]};
}
const movements=[
 {date:'2026-02-10',credit:19235,debit:null,name:'PRIVATE_NAME',desc:'PRIVATE_RECEIPT',note:'PRIVATE_NOTE'},
 {date:'2026-05-01',credit:null,debit:1000,name:'PRIVATE_PAYEE',desc:'صيانة',note:'PRIVATE_NOTE'},
 {date:'2026-10-31',credit:null,debit:15080,name:'PRIVATE_PAYEE',desc:'<script>PRIVATE_OTHER</script>'},
 {date:'2026-11-12',credit:null,debit:null,name:'PRIVATE_DONOR',desc:'تبرع',note:'تبرع ₪500 PRIVATE_NOTE'}
];
test('canonical totals and categorized expenses reconcile; no private fields survive',()=>{
 const p=F.project(model(movements,{credit:19235,debit:16080,balance:3155}));
 assert.deepEqual([p.income,p.expense,p.net],[19235,16080,3155]);
 assert.deepEqual(p.categories,[{label:'مصروفات أخرى',amount:15080},{label:'صيانة',amount:1000}]);
 assert.equal(p.rows.length,3);assert.equal(p.nonCash,1);
 for(const output of [JSON.stringify(p),F.body(p),F.summary(p)]){
   assert.doesNotMatch(output,/PRIVATE|<script>|500 PRIVATE/);
 }
 assert.match(F.body(p),/صافي حركة الفترة/);
 assert.match(F.summary(p),/3,155/);
});
test('rejects mismatch, malformed dates and invalid money',()=>{
 assert.throws(()=>F.project(model(movements,{credit:19235,debit:16080,balance:3156})),/unreconciled/);
 assert.throws(()=>F.project(model(movements,{credit:19235,debit:16080,balance:3155},{from:'<script>',to:''})),/invalid dates/);
 assert.throws(()=>F.project(model([{date:'2026-02-10',credit:1.001}],{credit:1.001,debit:0,balance:1.001})),/invalid precision/);
});
test('empty period and cent precision',()=>{
 assert.equal(F.project(model([],{credit:0,debit:0,balance:0})).rows.length,0);
 const p=F.project(model([{date:'2026-02-10',credit:0.3},{date:'2026-02-10',debit:0.1}],{credit:0.3,debit:0.1,balance:0.19999999999999998}));
 assert.equal(p.net,0.2);
});
test('negative period net stays signed',()=>{
 const p=F.project(model([{date:'2026-02-10',debit:25,desc:'ماء'}],{credit:0,debit:25,balance:-25}));
 assert.equal(p.net,-25);
});
test('family report integration is present and uses only the all-movement canonical model',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const html=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8');
 assert.match(html,/window\.FamilyStatement\.show\(\)/);
 assert.match(html,/\/js\/family-statement\.js\?v=0\.1/);
 const src=fs.readFileSync(path.join(__dirname,'../public/js/family-statement.js'),'utf8');
 assert.match(src,/root\.ReportModels\.fundStatement\('diwan',get\('diwan-stmt-from'\),get\('diwan-stmt-to'\),''\)/);
 assert.doesNotMatch(src,/ReportDeepLink|location\.href|\.from\(['"]receipts/);
});
