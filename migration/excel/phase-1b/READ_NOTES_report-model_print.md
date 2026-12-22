# READ_NOTES — قراءة سطرية: report-model.js و print.js

> تاريخ: 2026-12-21 · الفرع `claude/new-session-7wqqjm` @ `afb69d3`.
> قراءة سطرية كاملة للملفين الموسومين ⚠️ RE-READ في خريطة العمليات، بعد تغيّرات `main` الـ70.
> **توثيق فقط — لا تعديل على الكود.**

---

## أ) `public/js/report-model.js` (823 سطراً — النموذج الموحّد للتقارير)

### البنية (مؤكّدة)
- **مخطّط ReportModel مجمّد** (`meta / summary / sections`) + `validate()` نقي (أسطر 46-85). يحمل **بيانات + نيّة فقط**، بلا تنسيق/markup/DOM (تعليق السطر 5).
- **بناة نقيون (pure builders)** لكل تقرير — لا يقرؤون FIN/DB/DOM، الأرقام تمرّ كما هي (ضمان التطابق parity):
  `buildMemberStatementModel` (127)، `buildFundStatementModel` (224)، `buildAnnualDebtModel` (340)، `buildDelinquentModel` (392)، `buildDonationReportModel` (437)، `buildMembersList/ReceiptsList/PaymentsList/AnnualLog/UsersList`، `buildTreasuryPositionModel` (619)، `buildDuesSnapshotModel` (660)، `buildAuditLogModel` (700)، `buildConsistencyModel` (717).
- **جامعات وقت التشغيل (runtime gatherers)** تقرأ FIN/DB وتستدعي الباني: `memberStatementRuntime`، `fundStatementRuntime`، `annualDebtRuntime`، `delinquentRuntime`، `donationReportRuntime`، `membersList/annualLog/usersList Runtime`.
- **سطح واحد → أربعة مُصيّرات** (screen/print/pdf/excel) تستهلك النموذج ذاته ⇒ **يؤكّد IG-006/IG-007: لا حساب في العرض**.

### FIN-OPEN — `diwanOpeningView` (أسطر 282-296) — مؤكّد: إسقاط كشف فقط
- يُطبّق **على صندوق الديوان فقط** و**ليس على لقطة أرشيفية** (السطر 304: `if (fund==='diwan' && !arch)`).
- يقرأ `root.DIWAN_OPENING` بتاريخ `2026-01-01`؛ لو بدأت الفترة بعد التاريخ يرحّل حركة الديوان قبل `from` (credits−debits) ثم يضيف صف `type:'open'` ويعدّل `run` و`closing` (= `view.closing + amount`).
- **لا يمسّ FIN2/المحرك** (تعليق السطر 282). ملخص الكشف يضيف بطاقة الافتتاح لغير الغداء فقط حين توجد صفوف `type==='open'` (256-258).
- **خطر للترحيل:** هذا الافتتاح **يعيش في الكشف لا في الخزينة**؛ عند إعادة برمجة السطح يجب ألا يُنقل إلى حساب خزينة الديوان (ازدواج). يطابق ثابت §5-6 في الخريطة.

### P-DEFICIT-SPLIT — في `memberStatementRuntime` (أسطر 757-783) — عرض فقط
- يقسم صف سند الغداء إلى شريحتين (غداء + تسوية عجز تاريخي) للعرض، قارئاً `FIN2.settlementHistoricalByReceipt` (مشروط بعلم؛ فارغ حين OFF).
- **يحافظ على `finalBalance` والمجاميع byte-identical** (كل شريحة تحفظ المبلغ والرصيد الجاري). سقوط آمن عند الخطأ (try/catch → العرض غير المقسوم).

### خلاصة الملف
بنية ممتازة ونظيفة: **نموذج واحد، بناة نقيون، فصل تام عن العرض**. لا يحسب أي رقم مالي. هذا الملف **ليس مصدر تعقيد خطِر** — بل هو القالب الذي يجب أن يبني عليه السطح الجديد.

---

## ب) `public/js/print.js` (456 سطراً — محرك الطباعة)

### البنية (مؤكّدة)
- **`PRINT_TOKENS`** (VIS-1): نظام CSS واحد لكل مطبوع (سند/كشف/تقرير) — مصدر تصميم وحيد.
- **`openPrintWin`** (PR-1، 139-198): يُصيّر داخل **iframe خارج الشاشة نفس-الأصل** (لا نافذة منبثقة ⇒ يعمل على iOS)، يطبع عند `document.fonts.ready` بسقف أمان 3 ثوانٍ.
- **`savePrintPDF`** (PR-3): يوجّه إلى openPrintWin ⇒ «حفظ كـ PDF» الأصلي للمتصفح (ألغى html2canvas/jsPDF).
- **الهوية** (`voucherOrg/reportHeader/reportFooter`): تُقرأ من **`OutputProfile`** (مصدر هوية واحد)، و`BRAND_*` احتياط فقط. الشعار يتبع مفتاح Show-Logo.
- **`reportDfoot`**: QR + التوقيع **مشروطان بـ OutputProfile** (`showQR/showSignature`)؛ QR يظهر فقط مع رابط تحقق.
- **بناة السند** `buildRecVoucher/buildPayVoucher`: يقرآن `FIN.amountOf`، ويبنيان رابط تحقق. **هجين**: المحرك الموحّد يعيد استخدامهما عند `REPORT_ENGINE_VOUCHERS`.
- **مداخل الطباعة** (`prtStmt/prtMemberStmt/prtMembersList/prtAnnual`): توجّه إلى المحرك الموحّد (`ReportCutover*`) عند تفعيل العلم، وإلا **no-op (fail-closed، بلا مسار قديم)** — R8-b أزال باناة النصوص القديمة. كلها محروسة بـ `can.print()`.

### مخاطر/قيود حرجة للنسخة المستقلة (Excel/offline)
1. 🔴 **اعتماد شبكة خارجية في الطباعة:** الخطوط من `fonts.googleapis.com` ومكتبة QR من `cdnjs.cloudflare.com` (أسطر 152-153). **النسخة المستقلة بلا إنترنت يجب أن تضمّن الخطوط ومولّد QR محلياً** أو تسقط بأمان بلا تشويه.
2. 🔴 **QR للتحقق يشير إلى سحابة:** `https://www.diwan-finance.com/verify/<token>` (أسطر 344, 366). يطابق تعارض **C3** (تحقق محلي مقابل سحابي): النسخة المستقلة تحتاج آلية تحقق محلية، ولا تدّعي التكافؤ.
3. 🟠 **توجيه مشروط بأعلام REPORT_ENGINE_*:** مداخل الطباعة تعمل عبر `Report`/`ReportCutover*` فقط؛ مع إيقاف العلم تُصبح no-op (لا مسار قديم). في السطح الجديد يجب تثبيت مسار واحد صريح لا يعتمد علماً للكسر.
4. 🟢 **الهوية موحّدة في OutputProfile** — نقطة مثالية لإعادة الاستخدام بلا تكرار.

### خلاصة الملف
print.js نظيف ومعياري (tokens واحدة، هوية واحدة، iframe آمن)، لكنه **الطبقة الوحيدة ذات اعتماد شبكي** (خطوط + QR + رابط تحقق سحابي). هذه هي النقاط الثلاث التي يجب حسمها قبل النسخة المستقلة، لا أكثر.

---

## ج) أثر على خريطة العمليات

- يُرفع الوسم ⚠️ RE-READ عن `report-model.js` و`print.js` (قُرئا سطرياً). يبقى على `family-statement.js` وDDL الجداول وحسم المالك (C4/C5).
- **لا تناقضات جديدة** مع الثوابت الثمانية في §5 من الخريطة؛ بل تأكيد: العرض لا يحسب، والمحرك محفوظ.
- **بنود للنسخة المستقلة** (تُضاف لقائمة الحواجز): تضمين الخطوط ومولّد QR محلياً (P-1)، والتحقق المحلي بدل رابط السحابة (C3)، ومسار طباعة واحد بلا كسر-علم.
