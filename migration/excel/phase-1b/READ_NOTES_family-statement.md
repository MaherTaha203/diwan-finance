# READ_NOTES — قراءة سطرية: family-statement.js (+ تفاعل مع FIN-OPEN)

> تاريخ: 2026-12-21 · الفرع `claude/new-session-7wqqjm` @ `d808d4f`.
> قراءة سطرية كاملة لـ `public/js/family-statement.js` (108 أسطر). **توثيق فقط.**

---

## أ) البنية (مؤكّدة)

- **إسقاط آمن للعائلة** لنموذج `FUND_STATEMENT` (الديوان) — لا كتابة قاعدة بيانات (السطر 1).
- `project(model)` (14-41): يتحقق أن النموذج `FUND_STATEMENT`، يقرأ قسم `ledger` فقط، ويُعيد اشتقاق الإيراد/المصروف/الصافي **بالأغورات الصحيحة** (`cents()` مع حارس دقة)، ويرمي عند أي عدم تطابق.
- **الخصوصية:** يحذف الأسماء والملاحظات — بنود المصروفات تُطابَق بقائمة بيضاء (`labels`) وإلا «مصروفات أخرى»؛ الإيرادات تُعمَّم «إيرادات مسجّلة»؛ الحركات غير النقدية تُعدّ وتُستبعد.
- **الحارس التوفيقي (reconciliation guard):** `if(inSum!==income||outSum!==expense||income-expense!==net)throw Error('unreconciled report')` — يرفض العرض إن لم تتوافق الإجماليات.
- **البوابات:** `authorized()=can.print()`؛ `exportAllowed()=can.print()&&can.export()` (تنزيل HTML ومشاركة الملخص وراء الأخيرة).
- **الإخراج:** يستهلك `ReportModels.fundStatement('diwan',…)` (نفس النموذج الموحّد)؛ الطباعة عبر `openPrintWin` (يرث اعتماد CDN للخطوط من print.js — لكن بلا QR)؛ تنزيل HTML كـ Blob ذاتي الاحتواء؛ مشاركة عبر `navigator.share/clipboard`.

نيّة «صافي حركة الفترة»: المعلن في الواجهة (السطر 65) أنه **الفرق المسجّل بين الإيرادات والمصروفات** — أي صافي الحركة، **ليس** الرصيد الختامي بعد الافتتاح.

---

## ب) 🔴 تعارض محقّق: FIN-OPEN يكسر تقرير العائلة للديوان (regression)

**الأثر:** تقرير العائلة لصندوق الديوان **يفشل في الفتح** (toast: «تعذّر إعداد نسخة العائلة أو مطابقة إجمالياتها») كلما كان `DIWAN_OPENING ≠ 0` — وهي حالة الإنتاج من 2026 (FIN-OPEN بُني ليستخدم افتتاح الديوان المُهيّأ من 2026).

**الآلية (مثبتة بالمصدر + repro):**
1. `fundStatementRuntime('diwan',…)` يطبّق `diwanOpeningView` (report-model.js:304) على الفترات المفتوحة → `view.closing = (totalCr − totalDr) + opening` (report-model.js:295؛ ومؤكّد في `tests/fin-open-2026.test.cjs:10` → `closing = n + 80`).
2. `buildFundStatementModel` يضع `totals.cells.balance = v.closing` (report-model.js:277) ⇒ خلية الرصيد **تشمل الافتتاح**، بينما `credit`/`debit` **لا**.
3. `FamilyStatement.project()` يقرأ `net = cents(totals.balance)` (family-statement.js:22) ثم يفحص `income − expense !== net` (السطر 36) ⇒ `(totalCr−totalDr) !== (totalCr−totalDr+opening)` ⇒ **صحيح عند opening≠0 ⇒ يرمي `unreconciled report`**.
4. `show()` يلتقط الخطأ ويظهر toast ويعود (family-statement.js:82) ⇒ لا تقرير عائلي.

**إثبات تشغيلي (repro مستقل على الوحدات الفعلية):**
```
model totals.cells = {"credit":100,"debit":20,"balance":10561}   // balance = 80 + 10481
PROJECT THREW: unreconciled report
```

**السبب الجذري:** `net` في تقرير العائلة **يجب أن يكون صافي الحركة** (`income − expense`)، كما تصرّح واجهته نفسها، لا الرصيد الختامي الذي صار يحمل الافتتاح بعد FIN-OPEN. قراءة `totals.balance` لـ `net` صارت خاطئة لصندوق الديوان.

**إصلاح مقترح (أقل تدخّل، في طبقة العرض لا المحرك):** في `family-statement.js` اجعل `net = income − expense` (أو اطرح `opening` من خلية الرصيد قبل الفحص)، بحيث يبقى الحارس التوفيقي يفحص `inSum===income && outSum===expense` ويُشتق الصافي من الحركة. لا يمسّ المحرك ولا report-model. يحتاج اختبار انحدار: تقرير عائلة ديوان بافتتاح≠0 يُبنى ويتوفّق.

**الحالة: أُصلح بموافقة المالك** (commit لاحق على فرع المسودة، طبقة عرض فقط). التغيير في `family-statement.js`: `net = income − expense` بدل `cents(totals.balance)`، مع إبقاء حارس مجاميع الصفوف (`inSum===income && outSum===expense`). اختبار انحدار: `tests/family-statement-open.test.cjs` (ديوان بافتتاح 10481 → لا يرمي، net=80؛ وافتتاح 0 → يتوفّق). المحرك وreport-model لم يُمسّا؛ المجموعة الكاملة 118/118.

---

## ج) أثر على خريطة العمليات

- يُرفع الوسم ⚠️ RE-READ عن `family-statement.js` (قُرئ سطرياً). اكتملت قراءة مواضع العرض الثلاثة.
- **تعارض جديد C13 (🔴):** كسر تقرير العائلة للديوان عند افتتاح≠0 — يُضاف لسجل التعارضات، ويخالف ثابت «صفر أخطاء» في §5 من الخريطة (تناسق العرض).
- باقٍ من 1A: DDL الجداول، وحسم المالك C4 (التقريب) وC5 (قيمة العجز).
- بنود النسخة المستقلة (من print.js): تضمين الخطوط/QR محلياً، التحقق المحلي (C3)، مسار طباعة بلا كسر-علم.
