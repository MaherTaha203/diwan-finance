/* PRINT-002: presentation only; never changes accounting values. */
(function(root){
'use strict';
function text(n,absolute){var x=Number(n||0);if(!Number.isFinite(x))return '—';return (absolute?Math.abs(x):x).toLocaleString('en-US',{maximumFractionDigits:2});}
function plain(n,absolute){return text(n,absolute)+'\u00a0₪';}
function html(n,absolute){return '<span dir="rtl" style="display:inline-flex;direction:rtl;unicode-bidi:isolate;align-items:baseline;gap:.28em;white-space:nowrap;font-variant-numeric:tabular-nums"><bdi dir="ltr">'+text(n,absolute)+'</bdi><span>₪</span></span>';}
root.DocumentMoney=Object.freeze({text:text,plain:plain,html:html});
})(typeof window==='undefined'?globalThis:window);
