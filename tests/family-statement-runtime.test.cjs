'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');

function runtime(opening=10481){
  const DB={
    receipts:[
      {id:'PRIVATE_ID',fund_type:'diwan',receipt_date:'2026-01-01',amount_ils:100.30,amount:27,currency:'USD',payer_name:'PRIVATE_PAYER',notes:'PRIVATE_NOTE'},
      {id:'r2',fund_type:'diwan',receipt_date:'2026-02-10',amount_ils:200.10,payer_name:'PRIVATE_PAYER'},
      {id:'r3',fund_type:'food',receipt_date:'2026-02-11',amount_ils:98765},
      {id:'deleted',fund_type:'diwan',receipt_date:'2026-02-10',amount_ils:99999,is_deleted:true},
      {id:'don',fund_type:'donation',donation_display_fund:'diwan',receipt_date:'2026-02-12',amount_ils:55555,payer_name:'PRIVATE_DONOR',notes:'PRIVATE_DONATION'}
    ],
    payments:[
      {id:'p1',fund_type:'diwan',payment_date:'2026-01-15',amount_ils:20.10,beneficiary_name:'PRIVATE_BENEFICIARY',expense_type:'water'},
      {id:'p2',fund_type:'diwan',payment_date:'2026-02-15',amount_ils:250.20,beneficiary_name:'PRIVATE_BENEFICIARY',expense_type:'<script>PRIVATE_CATEGORY</script>'},
      {id:'p3',fund_type:'food',payment_date:'2026-02-15',amount_ils:87654},
      {id:'deleted',fund_type:'diwan',payment_date:'2026-02-15',amount_ils:88888,is_deleted:true}
    ],fiscal_snapshots:[]
  };
  const c=vm.createContext({DB,DIWAN_OPENING:opening,LOCKED_THROUGH_YEAR:2025,LANG:'ar',
    L:{expense:x=>x==='water'?'ماء':x},gmn:()=> 'PRIVATE_MEMBER',fmt:n=>String(n)});
  c.window=c;
  for(const f of ['fin','report-model','family-statement']){
    const src=fs.readFileSync(path.join(__dirname,'../public/js/'+f+'.js'),'utf8');
    vm.runInContext(src+(f==='fin'?'\nwindow.FIN=FIN;':''),c,{filename:f+'.js'});
  }
  return c;
}
const copy=x=>JSON.parse(JSON.stringify(x));
const gather=(c,from='2026-01-01',to='2026-12-31')=>c.ReportModels.fundStatement('diwan',from,to,'');
function reconciles(c,m,expected){
  const before=copy(m);
  assert.equal(c.ReportModel.validate(m).ok,true);
  const p=c.FamilyStatement.project(m);
  assert.deepEqual([p.income,p.expense,p.net,p.nonCash],expected);
  assert.deepEqual(copy(m),before,'source model is not mutated');
  for(const out of [JSON.stringify(p),c.FamilyStatement.body(p),c.FamilyStatement.summary(p)]){
    assert.doesNotMatch(out,/PRIVATE|<script>|98,?765|87,?654|99,?999|88,?888|55,?555/);
  }
  return p;
}
test('real FIN → canonical model → family: full period with nonzero opening',()=>{
  const c=runtime(),m=gather(c);
  const t=m.sections[0].totals.cells;
  assert.equal(Math.round(t.balance*100)/100,10511.10);
  const p=reconciles(c,m,[300.40,270.30,30.10,1]);
  assert.equal(p.rows.length,4);
  assert.deepEqual(copy(p.categories),[{label:'مصروفات أخرى',amount:250.20},{label:'ماء',amount:20.10}]);
});
test('real runtime: later period uses carried balance, not original opening',()=>{
  const c=runtime(),m=gather(c,'2026-02-01','2026-02-28');
  assert.equal(Math.round(m.sections[0].totals.cells.balance*100)/100,10511.10);
  reconciles(c,m,[200.10,250.20,-50.10,1]);
});
test('real runtime: opening only, zero opening, negative opening, and pre-2026',()=>{
  const c=runtime();
  reconciles(c,gather(c,'2026-03-01','2026-03-31'),[0,0,0,0]);
  c.DIWAN_OPENING=0;
  reconciles(c,gather(c),[300.40,270.30,30.10,1]);
  c.DIWAN_OPENING=-100;
  reconciles(c,gather(c),[300.40,270.30,30.10,1]);
  reconciles(c,gather(c,'2025-01-01','2025-12-31'),[0,0,0,0]);
});
test('exact archived fiscal year retains its own ledger and does not use today’s opening',()=>{
  const c=runtime();
  const archived={rows:[{date:'2025-04-01',cr:25.50,dr:0,run:25.50,name:'PRIVATE_ARCHIVE'}],
    totalCr:25.50,totalDr:0,opening:0,closing:25.50};
  c.DB.fiscal_snapshots.push({created_at:'2026-01-01',snapshot:{years:{2025:{diwan:archived}}}});
  const m=gather(c,'2025-01-01','2025-12-31');
  reconciles(c,m,[25.50,0,25.50,0]);
  assert.deepEqual(copy(c.DB.fiscal_snapshots[0].snapshot.years[2025].diwan),archived);
});
test('a real mismatch still blocks family projection even with an opening',()=>{
  const c=runtime(),m=gather(c);
  m.sections[0].totals.cells.balance+=0.01;
  assert.throws(()=>c.FamilyStatement.project(m),/unreconciled report/);
});
test('no opening is inferred from free text or unexplained discrepancy; malformed marker fails closed',()=>{
  const c=runtime(),m=gather(c);
  const sec=m.sections[0],opening=sec.rows.find(r=>Object.hasOwn(r,'_openingAmount'));
  assert.equal(opening._openingAmount,10481);
  for(const change of [
    s=>delete s.rows[0]._openingAmount,
    s=>s.rows.push(copy(s.rows[0])),
    s=>s.rows[0].credit=1,
    s=>s.rows[0]._openingAmount=10481.001,
    s=>s.rows[0]._openingAmount='10481',
    s=>s.totals.cells.credit+=0.01,
    s=>s.totals.cells.debit+=0.01,
    s=>s.rows[0]._openingAmount+=0.01
  ]){
    const altered=copy(m);
    change(altered.sections[0]);
    assert.throws(()=>c.FamilyStatement.project(altered),/invalid|unreconciled/);
  }
});

test('show uses only the complete Diwan ledger; permissions and sanitized output apply at delivery',async()=>{
  const c=runtime(),nodes=[],prints=[],toasts=[],shares=[],downloads=[];
  let role='reservation';
  c.can={print:()=>['admin','accountant'].includes(role),export:()=>role==='admin'};
  c.REPORT_ENGINE_FUND_STATEMENT=true;
  c.toast=(...a)=>toasts.push(a);
  c.openPrintWin=(css,html)=>prints.push(html);
  c.navigator={share:async({text})=>shares.push(text)};
  c.Blob=Blob;c.URL={createObjectURL:blob=>{downloads.push(blob);return 'blob:test';},revokeObjectURL(){}};
  c.setTimeout=fn=>fn();
  function element(tag){
    const e={tag,children:[],events:{},style:{},setAttribute(){},appendChild(child){this.children.push(child);},
      addEventListener(type,fn){this.events[type]=fn;},after(){},showModal(){this.open=true;},
      remove(){const i=nodes.indexOf(this);if(i>=0)nodes.splice(i,1);},
      close(){this.events.close?.();},click(){return this.events.click?.();}};
    return e;
  }
  c.document={
    createElement:element,body:{appendChild:e=>nodes.push(e)},
    getElementById:id=>({'diwan-stmt-from':{value:'2026-01-01'},'diwan-stmt-to':{value:'2026-12-31'},
      'diwan-stmt-type':{value:'dr'}}[id]||nodes.find(n=>n.id===id)||null)
  };
  const buttons=()=>nodes[0].children.find(e=>e.children.some(b=>b.tag==='button')).children;
  const button=label=>buttons().find(b=>b.textContent===label);
  c.FamilyStatement.show();
  assert.equal(nodes.length,0);
  role='accountant';
  c.FamilyStatement.show();
  assert.equal(nodes.length,1);assert.equal(nodes[0].open,true);
  assert.deepEqual(buttons().map(b=>b.textContent),['إغلاق','طباعة','حفظ PDF']);
  assert.match(nodes[0].children.find(e=>e.innerHTML).innerHTML,/300\.4/);
  button('طباعة').click();
  button('حفظ PDF').click();
  assert.equal(prints.length,2);
  role='reservation';
  button('طباعة').click();
  assert.equal(prints.length,2);
  button('إغلاق').click();
  role='admin';c.FamilyStatement.show();
  assert.ok(button('تنزيل نسخة HTML'));assert.ok(button('مشاركة الملخص'));
  button('تنزيل نسخة HTML').click();
  await button('مشاركة الملخص').click();
  role='accountant';button('تنزيل نسخة HTML').click();await button('مشاركة الملخص').click();
  assert.equal(downloads.length,1);assert.equal(shares.length,1);
  for(const out of [...prints,...shares,await downloads[0].text()]){
    assert.match(out,/300\.4/);assert.match(out,/270\.3/);
    assert.doesNotMatch(out,/PRIVATE|<script>|98,?765|87,?654|55,?555|10,?481/);
  }
  button('إغلاق').click();
  const actual=c.ReportModels.fundStatement;
  c.ReportModels.fundStatement=(...args)=>{const m=actual(...args);m.sections[0].totals.cells.balance+=1;return m;};
  c.FamilyStatement.show();
  assert.equal(nodes.length,0);
  assert.deepEqual(toasts,[['تعذّر إعداد نسخة العائلة أو مطابقة إجمالياتها','err']]);
});
