/* BULK-MEMBER-STATEMENT-001
   One-shot printing for all member statements.
   Reuses the certified ReportModels.memberStatement() data projection,
   the existing ReportPrintRenderer composition and the existing print iframe.
   No balance calculations, DB writes, or alternate accounting rules live here. */
(function(root){
  'use strict';

  function compose(models, opts){
    opts=opts||{};
    if(!Array.isArray(models)||!models.length) return {error:'no_members'};
    if(!root.ReportPrintRenderer||typeof root.ReportPrintRenderer.compose!=='function')
      return {error:'print_renderer_unavailable'};
    var pages=[],css='',orientation='portrait';
    for(var i=0;i<models.length;i++){
      var model=models[i];
      if(!model||!root.ReportModel||!root.ReportModel.validate(model).ok)
        return {error:'invalid_member_statement',index:i};
      var built=root.ReportPrintRenderer.compose(model,{lang:opts.lang||root.LANG||'ar'});
      if(!built||built.error) return {error:(built&&built.error)||'compose_failed',index:i};
      if(i===0){css=built.css;orientation=built.orientation||'portrait';}
      pages.push('<section class="bulk-member-sheet'+(i===0?' first':'')+'" data-member-statement="'+i+'">'+built.html+'</section>');
    }
    css+='\n@media print{.bulk-member-sheet{break-before:page;page-break-before:always}.bulk-member-sheet.first{break-before:auto;page-break-before:auto}}';
    return {html:pages.join(''),css:css,orientation:orientation,count:pages.length};
  }

  function authorized(){
    return typeof can!=='undefined'&&can&&typeof can.print==='function'&&can.print();
  }

  function printAll(){
    if(!authorized()){
      if(typeof root.toast==='function')root.toast('ليست لديك صلاحية الطباعة','err');
      return {error:'permission_denied'};
    }
    if(typeof DB==='undefined'||!DB||!Array.isArray(DB.members)){
      if(typeof root.toast==='function')root.toast('بيانات الأعضاء غير متاحة حالياً','err');
      return {error:'members_unavailable'};
    }
    if(!root.ReportModels||typeof root.ReportModels.memberStatement!=='function'||
       !root.ReportPrintRenderer||typeof root.openPrintWin!=='function'){
      if(typeof root.toast==='function')root.toast('مكوّنات طباعة كشوف الأعضاء غير جاهزة','err');
      return {error:'report_components_unavailable'};
    }

    var from=document.getElementById('ms-from')?.value||'';
    var to=document.getElementById('ms-to')?.value||'';
    if(from&&to&&from>to){
      if(typeof root.toast==='function')root.toast('تاريخ البداية يجب أن يسبق تاريخ النهاية','err');
      return {error:'invalid_period'};
    }
    /* All members are included, including inactive records; this is a full
       family ledger run, not the active-member picker subset. */
    var coll;
    try{coll=new Intl.Collator('ar',{numeric:true,sensitivity:'base'});}catch(e){coll=null;}
    var members=DB.members.slice().sort(function(a,b){
      return coll?coll.compare(a.name||'',b.name||''):String(a.name||'').localeCompare(String(b.name||''));
    });
    if(!members.length){
      if(typeof root.toast==='function')root.toast('لا يوجد أعضاء لطباعة كشوفهم','warn');
      return {error:'no_members'};
    }

    var models=[];
    try{
      members.forEach(function(member){
        var model=root.ReportModels.memberStatement(member.id,from,to);
        if(!model)throw Error('missing_statement:'+member.id);
        models.push(model);
      });
      var built=compose(models,{lang:root.LANG||'ar'});
      if(built.error)throw Error(built.error);
      root.openPrintWin(built.css,built.html,'كشوف حساب جميع أعضاء العائلة');
      if(typeof root.toast==='function')root.toast('تم تجهيز '+built.count+' كشف حساب للطباعة','ok');
      return {status:'delivered',count:built.count};
    }catch(e){
      console.error('Bulk member statement print failed',e);
      if(typeof root.toast==='function')root.toast('تعذّر تجهيز كشوف جميع الأعضاء؛ لم تبدأ الطباعة','err');
      return {error:'bulk_print_failed'};
    }
  }

  root.BulkMemberStatementPrint={compose:compose,printAll:printAll};
  root.printAllMemberStatements=printAll;
  if(typeof module!=='undefined'&&module.exports)module.exports=root.BulkMemberStatementPrint;
})(typeof window!=='undefined'?window:globalThis);
