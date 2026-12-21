/* ═══════════════════════════════════════════════════════════════════════════
   OUTPUT-002-C · Items 14/15 — «copy link» + «share», both bound to the SINGLE
   deep-link source (ReportDeepLink.current()).
   ---------------------------------------------------------------------------
   These sit in the same engine output bar as print/PDF/Excel (Report.outputButtons
   appends them as .rpt-out-btn[data-action]). A single document-level delegate wires
   every report's bar at once; the per-cutover handlers only act on [data-output], so
   there is no conflict. The link is internal + auth-gated (see report-deeplink.js) —
   NO public link or token is produced here (that stays in OUTPUT-003).
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';

  function t(ar, en) { return (root.LANG === 'en') ? en : ar; }
  function link() { return ''; }
  function notice() { if (typeof root.toast === 'function') root.toast(t('لأسباب أمنية، احفظ الكشف PDF ثم شارك الملف فقط.','For security, save the report as PDF and share only the file.'),'ok'); }
  function copyLink() { notice(); }
  function share() { notice(); }

  /* one delegate for every current + future engine output bar. */
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest && e.target.closest('.rpt-out-btn[data-action]');
      if (!btn) return;
      var a = btn.getAttribute('data-action');
      if (a === 'link') copyLink();
      else if (a === 'share') share();
      else if (a === 'settings') { if (typeof root.openOutputSettings === 'function') root.openOutputSettings(); }
    });
  }

  root.ReportShare = { copyLink: copyLink, share: share, link: link };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.ReportShare;
})(typeof window !== 'undefined' ? window : this);
