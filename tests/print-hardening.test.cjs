'use strict';
const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm'), path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('static output menus expose no copy-link action',()=>assert.doesNotMatch(read('public/index.html'),/data-action="link"/));
test('transfer voucher uses canonical amount and no system URL or QR',()=>{
 const app=read('public/js/app.js'), print=read('public/js/print.js');
 const builder=app.slice(app.indexOf('window.buildTransferVoucher=function(t){'),app.indexOf('window.prtTransfer=function(id)'));
 const foot=print.slice(print.indexOf('function reportDfoot('),print.indexOf('/* Amount in words'));
 const ctx={window:{},esc:x=>String(x),reportHeader:()=>'',reportFooter:()=>'',fmtDate2:x=>x,TR_FUND_AR:{food:'الغداء',diwan:'الديوان'},FIN:{amountOf:t=>t.amount_ils},voucherMoney:n=>String(n)+' ₪',voucherOrg:()=>({signatoryTitle:'توقيع الديوان'})};
 vm.createContext(ctx);vm.runInContext(foot+'\n'+builder,ctx);
 const html=ctx.window.buildTransferVoucher({no:'TRN-1',transfer_date:'2026-12-12',source_treasury:'diwan',destination_treasury:'food',amount_ils:55.5,currency:'ILS',reason:'test',approving_director:'director'});
 assert.match(html,/55\.5 ₪/);assert.match(html,/توقيع الديوان/);assert.doesNotMatch(html,/data-qr-url|diwan-finance\.com|qr-u/);
 assert.match(ctx.reportDfoot('https://www.diwan-finance.com/verify/testtoken'),/data-qr-url/);
});
test('print summary permits wrapping instead of clipping',()=>assert.match(read('public/js/report-layout.js'),/\.rpt-cards\{overflow:visible;flex-wrap:wrap\}/));

test('report engine fallback exposes no copy-link action',()=>assert.doesNotMatch(read('public/js/report-engine.js'),/data-action="link"/));
test('output settings deny access when permission provider is missing',()=>{const src=read('public/js/output-settings.js');const fn=src.match(/function isAdmin\(\) \{[^\n]+\}/)[0];for(const [permissions,expected] of [[undefined,false],[{admin:()=>false},false],[{admin:()=>true},true]]){const ctx={root:{can:permissions}};assert.equal(vm.runInNewContext(fn+';isAdmin()',ctx),expected);}});
