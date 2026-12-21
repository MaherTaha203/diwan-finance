const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const w={};
for(const name of ['document-money','report-layout','family-statement']){
 new Function('window',fs.readFileSync(path.join(__dirname,'../public/js/'+name+'.js'),'utf8'))(w);
}
test('central money preserves precision, zero and signs',()=>{
 for(const [n,v] of [[1234.56,'1,234.56'],[-12.5,'-12.5'],[0,'0']]){
 assert.equal(w.DocumentMoney.text(n),v);
 assert.ok(w.DocumentMoney.html(n).includes('<bdi dir="ltr">'+v+'</bdi><span>₪'));
 }
 assert.equal(w.DocumentMoney.plain(123.45),'123.45\u00a0₪');
});
test('report uses shared money markup',()=>{
 const h=w.ReportLayout.build({meta:{title:'test'},summary:[{key:'الإيرادات',format:'money',value:123.45}],sections:[]},{target:'print'}).html;
 assert.ok(h.includes(w.DocumentMoney.html(123.45)));
});
test('family report reconciles and hides private descriptions',()=>{
 const p=w.FamilyStatement.project({meta:{reportId:'FUND_STATEMENT'},sections:[{id:'ledger',rows:[{date:'2026-01-01',credit:123.45,debit:0,desc:'PRIVATE'},{date:'2026-01-02',credit:0,debit:23.45,desc:'صيانة'}],totals:{cells:{credit:123.45,debit:23.45,balance:100}}}]});
 assert.equal(p.net,100);
 const h=w.FamilyStatement.body(p);
 assert.ok(!h.includes('PRIVATE'));
 assert.ok(h.includes(w.DocumentMoney.html(123.45)));
});
