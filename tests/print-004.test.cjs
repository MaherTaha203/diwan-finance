'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const L=require('../public/js/report-layout.js');
const M=require('../public/js/report-model.js');
test('only generated correction tags removed',()=>{
 assert.equal(L.cleanVoucherNote('تبرع · تصحيح للسند REC-00004 (FD-034)'),'تبرع');
 assert.equal(L.cleanVoucherNote('تصحيح السند PAY-123 (FD-034)'),'');
 assert.equal(L.cleanVoucherNote('تصحيح أعمال الصيانة www.diwan-finance.com'),'تصحيح أعمال الصيانة www.diwan-finance.com');
});
test('fund statement combines notes without changing figures or source',()=>{
 const note='ملاحظة طويلة '.repeat(40)+' · تصحيح للسند REC-00004 (FD-034)';
 const m=M.buildFundStatementModel({view:{rows:[{date:'2026-12-12',desc:'تبرع',note,cr:123.45,run:123.45}],totalCr:123.45,closing:123.45}});
 const before=JSON.stringify(m);
 const h=L.build(m,{lang:'ar',target:'print'}).html;
 assert.match(h,/البيان والملاحظات/);assert.ok(h.includes('ملاحظة طويلة '.repeat(39)));assert.doesNotMatch(h,/FD-034/);assert.match(h,/123\.45/);assert.equal(JSON.stringify(m),before);
 assert.match(L.REPORT_COMPONENT_CSS,/border:1px solid #a1a1aa/);assert.match(L.REPORT_COMPONENT_CSS,/table-header-group/);
});
