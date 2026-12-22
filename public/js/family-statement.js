/* Family-safe projection of the canonical fund statement. No database writes. */
(function(root){
  'use strict';
  const labels=Object.freeze({
    'كهرباء':'كهرباء','Electricity':'كهرباء','ماء':'ماء','Water':'ماء',
    'تنظيف':'تنظيف','Cleaning':'تنظيف','صيانة':'صيانة','Maintenance':'صيانة',
    'مصاريف إطعام عزاء':'مصاريف إطعام عزاء','Funeral Food Expenses':'مصاريف إطعام عزاء'
  });
  const money=n=>root.DocumentMoney?root.DocumentMoney.plain(n):new Intl.NumberFormat('en-US',{minimumFractionDigits:0,maximumFractionDigits:2}).format(n)+' ₪';
  const amount=n=>root.DocumentMoney?root.DocumentMoney.html(n):esc(money(n));
  const safeDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)?s:'';
  const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const cents=n=>{if(typeof n!=='number'||!Number.isFinite(n))throw Error('invalid amount');const c=Math.round(n*100);if(!Number.isSafeInteger(c)||Math.abs(n*100-c)>0.00001)throw Error('invalid precision');return c;};
  function project(model){
    if(!model||model.meta?.reportId!=='FUND_STATEMENT')throw Error('invalid report');
    const sec=model.sections?.find(s=>s.id==='ledger');
    if(!sec||!Array.isArray(sec.rows)||!sec.totals?.cells)throw Error('missing ledger');
    const period=model.meta.period||{};
    const from=safeDate(period.from),to=safeDate(period.to);
    if(period.from&&!from||period.to&&!to||from&&to&&from>to)throw Error('invalid dates');
    const totals=sec.totals.cells;
    /* C13 FIX (FIN-OPEN interaction): «صافي حركة الفترة» is the recorded
       income−expense of the period's movements, as this report's own tile/note
       declare — NOT the ledger closing. After FIN-OPEN, totals.balance folds the
       Diwan opening into the closing, so reading net from it broke reconciliation
       (family Diwan report threw 'unreconciled report' whenever DIWAN_OPENING≠0).
       Derive net from the movement totals; the row-sum guard below still proves
       the displayed rows reconcile to the displayed credit/debit totals. */
    const income=cents(totals.credit),expense=cents(totals.debit),net=income-expense;
    const groups=new Map(),rows=[];
    let inSum=0,outSum=0,nonCash=0;
    for(const r of sec.rows){
      const cr=cents(r.credit??0),dr=cents(r.debit??0);
      if(cr<0||dr<0||cr&&dr)throw Error('invalid movement');
      if(!cr&&!dr){nonCash++;continue;}
      const date=safeDate(r.date);
      if(!date)throw Error('invalid movement date');
      const label=cr?'إيرادات مسجّلة':(Object.prototype.hasOwnProperty.call(labels,r.desc)?labels[r.desc]:'مصروفات أخرى');
      rows.push({date,label,credit:cr/100,debit:dr/100});
      inSum+=cr;outSum+=dr;
      if(dr)groups.set(label,(groups.get(label)||0)+dr);
    }
    if(inSum!==income||outSum!==expense)throw Error('unreconciled report');
    return {from:from||rows[0]?.date||'',to:to||rows[rows.length-1]?.date||'',
      income:income/100,expense:expense/100,net:net/100,nonCash,
      categories:Array.from(groups,([label,amount])=>({label,amount:amount/100})).sort((a,b)=>b.amount-a.amount),
      rows};
  }
  const CSS=`
    .family-report{direction:rtl;text-align:right;background:#fff;color:#182b43;font-family:"IBM Plex Sans Arabic",Arial,sans-serif;font-size:14px;line-height:1.65;padding:16px;max-width:920px;margin:auto}
    .family-report *{box-sizing:border-box}.family-report h1{font-size:23px;margin:0}.family-report h2{font-size:17px;margin:20px 0 8px}
    .family-report .fr-head{border-bottom:3px solid #203954;padding-bottom:10px;margin-bottom:16px}.family-report .fr-sub{color:#526176;font-size:13px}
    .family-report .fr-kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
    .family-report .fr-kpi{background:#f0f4f7;border:1px solid #d9e0e7;border-radius:8px;padding:6px;min-width:0;display:flex;align-items:center;gap:6px;white-space:nowrap}
    .family-report .fr-kpi strong{display:inline-flex;font-size:13px;font-variant-numeric:tabular-nums}
    .family-report table{border-collapse:collapse;width:100%;font-size:13px}.family-report th,.family-report td{padding:7px;border-bottom:1px solid #dce3e9;text-align:right}
    .family-report thead{background:#203954;color:white}.family-report tbody tr:nth-child(even){background:#f4f6f8}
    .family-report .fr-num{direction:ltr;text-align:left;white-space:nowrap}.family-report .fr-note{color:#526176;font-size:12px;margin:12px 0}
    .family-report .fr-footer{border-top:1px solid #dce3e9;margin-top:16px;padding-top:8px;font-size:12px}
    @page{size:A4 portrait;margin:13mm}
    @media print{.family-report{padding:0;max-width:none;font-size:12px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .family-report .fr-kpis{break-inside:avoid}.family-report h2{break-after:avoid}.family-report thead{display:table-header-group}.family-report tr{break-inside:avoid}}
    @media(max-width:420px){.family-report{padding:8px}.family-report .fr-kpis{gap:4px}.family-report .fr-kpi{padding:6px}.family-report td,.family-report th{padding:5px}}
  `;
  function body(p){
    const period=(p.from||'غير محدد')+' — '+(p.to||'غير محدد');
    const tile=(label,value)=>'<div class="fr-kpi">'+label+'<strong dir="ltr">'+amount(value)+'</strong></div>';
    const cat=p.categories.map(r=>'<tr><td>'+esc(r.label)+'</td><td class="fr-num">'+amount(r.amount)+'</td></tr>').join('');
    const rows=p.rows.map(r=>'<tr><td>'+esc(r.date)+'</td><td>'+esc(r.label)+'</td><td class="fr-num">'+(r.credit?amount(r.credit):'—')+'</td><td class="fr-num">'+(r.debit?amount(r.debit):'—')+'</td></tr>').join('');
    return '<article class="family-report" lang="ar" dir="rtl"><header class="fr-head"><div class="fr-sub">ديوان آل طه · سردا</div><h1>التقرير المالي للعائلة</h1><div class="fr-sub">صندوق الديوان | الفترة: '+esc(period)+'</div></header>'+
      '<div class="fr-kpis">'+tile('الإيرادات',p.income)+tile('المصروفات',p.expense)+tile('صافي حركة الفترة',p.net)+'</div>'+
      '<p class="fr-note">صافي حركة الفترة هو الفرق المسجل بين الإيرادات والمصروفات، ولا يمثل النقد المتوفر فعليًا أو الرصيد الافتتاحي.</p>'+
      '<h2>المصروفات حسب البند</h2><table><thead><tr><th>البند</th><th class="fr-num">المبلغ</th></tr></thead><tbody>'+(cat||'<tr><td colspan="2">لا توجد مصروفات</td></tr>')+'</tbody></table>'+
      '<h2>تفاصيل الحركات المالية</h2><table><thead><tr><th>التاريخ</th><th>البيان</th><th class="fr-num">إيراد</th><th class="fr-num">مصروف</th></tr></thead><tbody>'+(rows||'<tr><td colspan="4">لا توجد حركات</td></tr>')+'</tbody><tfoot><tr><th colspan="2">الإجمالي</th><th class="fr-num">'+amount(p.income)+'</th><th class="fr-num">'+amount(p.expense)+'</th></tr></tfoot></table>'+
      (p.nonCash?'<p class="fr-note">الحركات غير المؤثرة في إجماليات الصندوق، ومنها بعض التبرعات المسجلة في سجل مستقل، غير مدرجة في هذا الكشف.</p>':'')+
      '<footer class="fr-footer">إعداد لجنة ديوان آل طه · نسخة للاطلاع العائلي · جميع المبالغ بالشيكل</footer></article>';
  }
  function summary(p){
    return ['ديوان آل طه – التقرير المالي للعائلة','الفترة: '+(p.from||'غير محدد')+' — '+(p.to||'غير محدد'),'الإيرادات: '+money(p.income),'المصروفات: '+money(p.expense),'صافي حركة الفترة: '+money(p.net),'صافي الحركة لا يعني النقد المتوفر.',...p.categories.map(r=>r.label+': '+money(r.amount)),...(p.nonCash?['الحركات غير المؤثرة في إجماليات الصندوق غير مدرجة.']:[])].join('\n');
  }
  function authorized(){return typeof can!=='undefined'&&typeof can.print==='function'&&can.print();}
  function exportAllowed(){return authorized()&&typeof can.export==='function'&&can.export();}
  function show(){
    if(!authorized()||!root.REPORT_ENGINE_FUND_STATEMENT||!root.ReportModels)return;
    const get=id=>document.getElementById(id)?.value||'';
    let p;
    try{
      p=project(root.ReportModels.fundStatement('diwan',get('diwan-stmt-from'),get('diwan-stmt-to'),''));
    }catch(e){root.toast?.('تعذّر إعداد نسخة العائلة أو مطابقة إجمالياتها','err');return;}
    document.getElementById('family-report-dialog')?.remove();
    const dialog=document.createElement('dialog');
    dialog.id='family-report-dialog';dialog.setAttribute('aria-label','معاينة التقرير المالي للعائلة');
    dialog.style.cssText='width:min(96vw,960px);max-height:90vh;padding:12px;border:1px solid #aab8c5;border-radius:12px;background:white;color:#182b43;overflow:auto';
    const style=document.createElement('style');style.textContent=CSS;dialog.appendChild(style);
    const actions=document.createElement('div');actions.style.cssText='display:flex;gap:8px;flex-wrap:wrap;position:sticky;top:0;background:white;padding:8px;z-index:1';dialog.appendChild(actions);
    const hint=document.createElement('p');hint.textContent='هذه معاينة لكامل الحركات ضمن الفترة (بصرف النظر عن فلتر نوع الحركة). لا تتضمن أسماء أو ملاحظات اللجنة. راجعها قبل المشاركة.';hint.style.cssText='color:#526176;font-size:13px;padding:0 8px';dialog.appendChild(hint);
    const preview=document.createElement('div');preview.innerHTML=body(p);dialog.appendChild(preview);
    const status=document.createElement('p');status.setAttribute('role','status');actions.after(status);
    const add=(label,fn)=>{const b=document.createElement('button');b.type='button';b.className='btn sm';b.textContent=label;b.addEventListener('click',fn);actions.appendChild(b);};
    const print=()=>{if(authorized()&&typeof root.openPrintWin==='function')root.openPrintWin(CSS,body(p),'diwan-family-report-'+(p.to||'statement'));};
    add('إغلاق',()=>dialog.close());
    add('طباعة',print);
    add('حفظ PDF',()=>{if(!authorized())return;status.textContent='اختر حفظ كـ PDF من نافذة الطباعة.';print();});
    if(exportAllowed()){
      add('تنزيل نسخة HTML',()=>{if(!exportAllowed())return;const file=new Blob(['<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>التقرير المالي للعائلة</title><style>'+CSS+'</style>'+body(p)+'</html>'],{type:'text/html;charset=utf-8'});const url=URL.createObjectURL(file);const a=document.createElement('a');a.href=url;a.download='diwan-family-report-'+(p.to||'statement')+'.html';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
      add('مشاركة الملخص',async()=>{if(!exportAllowed())return;const text=summary(p);try{if(navigator.share){await navigator.share({title:'التقرير المالي للعائلة',text});}else if(navigator.clipboard){await navigator.clipboard.writeText(text);status.textContent='تم نسخ الملخص؛ يمكنك لصقه في واتساب.';}else{status.textContent='المشاركة غير متاحة؛ استخدم حفظ PDF.';}}catch(e){if(e.name!=='AbortError')status.textContent='تعذّرت المشاركة؛ استخدم حفظ PDF.';}});
    }
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    document.body.appendChild(dialog);
    if(typeof dialog.showModal==='function')dialog.showModal();else dialog.setAttribute('open','');
  }
  root.FamilyStatement={project,body,summary,show};
  if(typeof module!=='undefined'&&module.exports)module.exports=root.FamilyStatement;
})(typeof window!=='undefined'?window:globalThis);
