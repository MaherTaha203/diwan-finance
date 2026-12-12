'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../public/js/fin.js'),'utf8');
const start=source.indexOf('  fundLedgerView(fund,from,to,typeFilter){');
const end=source.indexOf('\n  /* Member statement view:',start);
const method=source.slice(start,end).trim().replace(/,$/,'');
const entries=[{date:'2026-01-01',cr:100,dr:0,type:'cr'},{date:'2026-02-01',cr:0,dr:20,type:'dr'}];
const FIN={_r2:n=>Math.round(n*100)/100,fundLedger:(fund,from,to,filter)=>entries.filter(r=>(!from||r.date>=from)&&(!to||r.date<=to)&&(!filter||r.type===filter)).map(r=>({...r}))};
const settings={DIWAN_OPENING:10481};
FIN.fundLedgerView=vm.runInNewContext('({'+method+'}).fundLedgerView',{FIN,window:settings});
test('Diwan opening is separate from revenue and precedes same-day movement',()=>{
 const v=FIN.fundLedgerView('diwan','2026-01-01','2026-12-31','');
 assert.equal(v.opening,10481);assert.equal(v.totalCr,100);assert.equal(v.totalDr,20);assert.equal(v.closing,10561);assert.equal(v.rows[0].type,'open');
});
test('prior period carried once; 2025 and food unaffected',()=>{
 assert.equal(FIN.fundLedgerView('diwan','2026-02-01','2026-12-31','').opening,10581);
 assert.equal(FIN.fundLedgerView('diwan','2025-01-01','2025-12-31','').closing,0);
 assert.equal(FIN.fundLedgerView('food','2026-01-01','2026-12-31','').closing,80);
});

test('changing the setting updates the next statement without duplicate revenue',()=>{
 settings.DIWAN_OPENING=12000;
 try {const v=FIN.fundLedgerView('diwan','2026-01-01','2026-12-31','');assert.equal(v.opening,12000);assert.equal(v.closing,12080);assert.equal(v.totalCr,100);}
 finally {settings.DIWAN_OPENING=10481;}
});
