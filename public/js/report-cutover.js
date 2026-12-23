/* ═══════════════════════════════════════════════════════════════════════════
   REPORT-001 · R6 — Member Statement cut-over glue.
   ---------------------------------------------------------------------------
   The pilot cut-over. Routes the LIVE Member Financial Statement — screen +
   print + PDF + Excel — through the unified engine (Report.render), replacing
   the bespoke builders behind a single flag:

       window.REPORT_ENGINE_MEMBER_STATEMENT   (default OFF)

   With the flag OFF (default) every legacy path runs UNCHANGED — this module is
   inert. With it ON, the four surfaces are served by the engine from ONE model
   (ReportModels.memberStatement → FIN.memberStatementView), so screen == print
   == PDF == Excel (spec §7.1). JSON stays on its legacy member-statement
   exporter (not in the parity gate). No FIN/DB/accounting change.

   The tiny guarded branches added to renderMemberStmt / prtMemberStmt delegate
   here; ALL new behaviour lives in this module so the legacy files carry only a
   one-line, flag-gated early return. (OUTPUT-002-C removed the then-orphaned
   window.exportMemberStmt entry point — Excel is served by the engine bar.)
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';

  /* flag default — OFF. Owner flips it (console / preview) to review parity. */
  if (typeof root.REPORT_ENGINE_MEMBER_STATEMENT === 'undefined') root.REPORT_ENGINE_MEMBER_STATEMENT = false;

  function lang() { return root.LANG === 'en' ? 'en' : 'ar'; }
  function el(id) { return (typeof document !== 'undefined') ? document.getElementById(id) : null; }
  function toastErr(key, fallback) { if (root.toast) root.toast((root.t ? root.t(key) : fallback) || fallback, 'err'); }
  function toastWarn(key, fallback) { if (root.toast) root.toast((root.t ? root.t(key) : fallback) || fallback, 'warn'); }

  /* ready only when every dependency is present (engine + model gatherer + FIN). */
  function ready() {
    return !!(root.REPORT_ENGINE_MEMBER_STATEMENT && root.Report && root.ReportModels &&
      typeof root.ReportModels.memberStatement === 'function' && root.FIN && root.FIN.memberStatementView);
  }

  /* gather the current selection → one canonical ReportModel (single source). */
  function gatherModel() {
    var sel = el('ms-member'); var mid = sel && sel.value;
    if (!mid) return null;
    var from = (el('ms-from') || {}).value || '';
    var to = (el('ms-to') || {}).value || '';
    return root.ReportModels.memberStatement(mid, from, to);
  }

  /* permission parity with the legacy paths. */
  function allow(target) {
    var can = root.can;
    if (!can) return true;
    if (target === 'excel') return !(can.export && !can.export());
    return !(can.print && !can.print());   // print / pdf
  }

  /* deliver an output — print/pdf/excel all go through the engine. */
  function deliver(target) {
    if (!ready()) return false;
    if (!allow(target)) { toastErr(target === 'excel' ? 'errors.no_permission' : 'errors.no_print', target === 'excel' ? 'لا توجد صلاحية' : 'لا توجد صلاحية طباعة'); return true; }
    var model = gatherModel();
    if (!model) { toastWarn('errors.select_member', 'اختر عضواً'); return true; }
    root.Report.render(model, target, { lang: lang() });
    return true;
  }

  /* render the on-screen statement (unified design) into #ms-out, with the
     engine-built output toolbar above it and one delegated click handler. */
  function renderScreen() {
    if (!ready()) return false;
    var out = el('ms-out'); if (!out) return true;
    var model = gatherModel();
    if (!model) { out.innerHTML = ''; return true; }
    var toolbar = '<div class="rpt-toolbar" id="ms-rpt-toolbar">' +
      root.Report.outputButtons('MEMBER_STATEMENT', { lang: lang(), can: root.can }) +
      '<button type="button" class="btn sm primary bulk-member-print-btn" title="طباعة كشوف جميع الأعضاء"><i class="ti ti-printer"></i><span>طباعة كشوف جميع الأعضاء</span></button>' + '</div>';
    /* REPORT-001 · R8-c — port the additive MemberLifecycle initial-state card that
       the legacy screen injected (P2·S1). It is app-chrome (its own theme vars), not
       part of the .rpt paper, so it sits above the rendered statement. Read-only. */
    var lc = '';
    try {
      var msel = el('ms-member'); var mid = msel && msel.value;
      if (mid && root.MemberLifecycle && typeof root.MemberLifecycle.initialStateCard === 'function') {
        lc = root.MemberLifecycle.initialStateCard(mid, lang() === 'en') || '';
      }
    } catch (e) { lc = ''; }
    out.innerHTML = toolbar + lc + '<div id="ms-rpt-mount"></div>';
    root.Report.render(model, 'screen', { mountId: 'ms-rpt-mount', lang: lang() });
    if (!out.__rptWired) { out.addEventListener('click', onOutputClick); out.__rptWired = true; }
    return true;
  }

  function onOutputClick(e) {
    var bulkBtn = e.target && e.target.closest && e.target.closest('.bulk-member-print-btn');
    if (bulkBtn) {
      if (typeof root.printAllMemberStatements === 'function') root.printAllMemberStatements();
      else toastWarn('errors.output_unavailable', 'خدمة طباعة كشوف جميع الأعضاء غير جاهزة');
      return;
    }
    var btn = e.target && e.target.closest && e.target.closest('.rpt-out-btn');
    if (!btn) return;
    var output = btn.getAttribute('data-output');
    if (output) deliver(output);
  }

  root.ReportCutover = {
    ready: ready,
    gatherModel: gatherModel,
    renderMemberScreen: renderScreen,
    deliverMember: deliver
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = root.ReportCutover;
})(typeof window !== 'undefined' ? window : globalThis);
