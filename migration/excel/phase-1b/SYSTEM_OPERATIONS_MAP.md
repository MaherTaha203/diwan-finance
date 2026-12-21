# SYSTEM_OPERATIONS_MAP — خريطة عمليات النظام الكاملة (تمهيد لإعادة برمجة السطح/الواجهة)

> تاريخ: 2026-12-21 · الفرع: `claude/new-session-7wqqjm` عند `c4af27c` (أمام `origin/main` بالتوثيق فقط).
> الغرض: حصر **كل عملية** في النظام الحالي (المدمجة والمشروطة بعلم تشغيل)، وتفصيل **ما تؤثر فيه (downstream)** و**ما تتأثر به (upstream)**، وربط **كل صفحة** (مالية وغير مالية) بمصادرها وعملياتها — تمهيداً لإعادة برمجة الواجهة مع **تخفيف التعقيد والمحافظة على التناسق التام وصفر أخطاء في البيانات**.
> **لا دمج، ولا تعديل على محرك الحساب.** هذا توثيق فقط.

---

## 0. أين وصل Codex (لقطة الحالة قبل البدء)

- **`main` تقدّم 70 commit** منذ آخر عملي (`e724bb4`) عبر دمج PRs:
  - **#318 PRINT-002** — هوية رسمية موحّدة للسندات/التقارير، رمز QR للتحقق فقط بلا عنوان موقع مرئي.
  - **#319 PRINT-003** — تأمين سند التحويل، كبح QR بلا رابط تحقق، منع قصّ KPI في الطباعة، إزالة روابط النسخ القديمة، fail-closed على صلاحية إعدادات الإخراج.
  - **#320 PRINT-004** — دمج ملاحظات الكشف، إزالة وسوم التصحيح والجداول المولّدة.
  - **#321 FIN-OPEN** — إظهار الرصيد الافتتاحي للديوان من 2026 **في نموذج الكشف/التقرير فقط** (presentation projection)، منفصلاً عن الإيراد، مع **إبقاء محرك الحساب byte-for-byte** (commit `138b904`).
  - توحيد عرض العملة RTL وإضافة `document-money.js` (منسّق عرض نقي) و`family-statement.js` (كشف العائلة بخصوصية).
- **PR #314** (تسليمات المرحلة 1A التوثيقية): **مفتوح، مسودة، mergeable=clean**، 13 ملفاً، +1015/-0، مُعاد تأسيسه على `main` الحالي، ويضيف اختبار CI للتقريب. أضيف ملف `EXCEL_SCOPE_AND_SIMPLIFICATIONS.md` من المالك.
- **الاختبارات:** `npm test` → **116 نجاح / 0 فشل** (نمت من 102؛ فشل golden-reference القديم زال). فحوص ecc-tools: Security ✅، Taxonomy/Reference Set محايدة، Hosted Promotion ✅ — **لا فشل**.
- **توقّفت هنا** ولم أدمج شيئاً، كما طُلب.

> ملاحظة أمانة: طبقة العرض على `main` (print/report-model/family-statement) تغيّرت 70 commit؛ قرأتها **مسحاً بنيوياً** (accessors ونقاط الاستدعاء) لا سطراً بسطر بالكامل. محرك الحساب (`fin.js`/`fin2.js`/`operations.js`) مؤكّد أنه محفوظ. المواضع الموسومة ⚠️ RE-READ أدناه تحتاج قراءة سطرية قبل إعادة برمجة السطح.

---

## 1. طبقات النظام (نموذج التبعية)

النظام مبني على **ثلاث طبقات صارمة**، التدفق فيها باتجاه واحد (أي تخفيف للتعقيد يجب أن يحافظ عليه):

```
┌─ العرض (Presentation) ─ الصفحات، التقارير، الطباعة ─ تقرأ فقط ──────────────┐
│   D{} renderers · report-model.js · print.js · *-workspace.js · family-statement.js
│   تقرأ عبر: FinContract / FIN / FIN2 ، ولا تحسب أي رقم مالي بنفسها (IG-007/FD-013)
├─ الاشتقاق وقت القراءة (Read-time derivation) ─ المحرك المجمّد ──────────────┤
│   FIN (fin.js) · FIN2 (fin2.js) · FinContract (fin-contract.js)
│   + محركات نقية: allocation-engine · foodDonationAllocation · food-receipt-decision
│     · refund-engine · writeoff-engine · model2 (كتالوج)
│   المصدر الوحيد للرصيد: FIN.memberStatement().finalBalance
├─ الكتابة (Write / Business Operations) ─ العقود ─ تكتب ذرّياً + تدقيق ───────┤
│   BusinessOps (operations.js): BO-01…BO-16
│   + مسار التسوية الصريحة (receipt-settlement.js → RPCs) خلف علم
├─ البيانات (Data) ─ قراءة فقط في العميل ────────────────────────────────────┤
│   data.js: loadAllData (13 كياناً) + loadSettings ؛ DB.* في الذاكرة
└─ القاعدة (Supabase/Postgres) ─ ضوابط دستورية + RPC + RLS + triggers ────────┘
```

**قاعدة ذهبية للإعادة:** السطح الجديد يستهلك الطبقات أدناه كما هي؛ لا يُعاد حساب أي رقم مالي في الواجهة، ولا يُكتب أي سجل إلا عبر BusinessOps. تخفيف التعقيد = تقليل **عدد مسارات العرض** و**تكرار الـ wiring**، لا تغيير المحرك.

---

## 2. كتالوج عمليات الكتابة (BusinessOps — operations.js)

لكل عملية: **المُطلِق (صفحة/UI)** · **تتأثر بـ (upstream)** · **تؤثر في (downstream)** · **الحالة**.
المصدر: `public/js/operations.js` (BO-01…BO-16)، ونقاط الاستدعاء من المسح.

| # | العملية | المُطلِق (UI) | تتأثر بـ (upstream) | تؤثر في (downstream) | الحالة |
|---|---|---|---|---|---|
| BO-01 | إنشاء سند (قبض/صرف) | collection-workspace:241، payment-workspace:246، crud:199/258، receipt-settlement:8/13 | صلاحية كتابة، `amount_ils>0`، تاريخ غير مقفل، `movement_type` صالح، ترقيم فريد | جدول receipts/payments → كل كشوف الخزائن والعضو والتقارير التي تقرأ تلك الصفوف؛ سجل تدقيق | فعّال |
| BO-02 | تصحيح سند = إبطال + استبدال (FD-034) | crud:813/861 | مدير، سند نشط، غير مقفل، سبب إلزامي | إبطال الأصل + سند بديل مرتبط؛ لقطة نسخة؛ كل قارئ لتلك الصفوف | فعّال |
| BO-03 | إلغاء سند (حذف منطقي) | crud:828/873 | مدير، سند نشط، غير مقفل | `is_deleted=true` + لقطة؛ ومع العلم ON يبطل أسطر التسوية (PR-6)؛ كل القرّاء يستثنونه | فعّال |
| BO-04 | إعادة تصنيف (تصنيف فقط) | crud:546 | مدير، نشط، غير مقفل، سبب، تصنيف صالح | `movement_type/destination` فقط؛ لا يغيّر المبلغ؛ مسارات الخزائن/السجلات | فعّال |
| BO-05 | تقسيم/نقل سند (ذرّي) | crud:525 | مدير، أصل نشط، غير مقفل، سبب | سجلات ابن مرتبطة بالأصل؛ مجاميع الخزائن | فعّال |
| BO-07 | إنشاء عضو + جدول اشتراكاته (ذرّي، RPC) | member-lifecycle:8، dues-workspace:33/382، crud:310 | مدير، RPC `create_member_atomic` | members + member_subscriptions ذرّياً → كشف العضو، التأخر، تقرير المديونية | فعّال |
| BO-08 | تعديل عضو | member-lifecycle:173/281، crud:943 | مدير، العضو موجود | members (مع تجميد الافتتاحيات بعد إقفال 2026) → كشف العضو | فعّال |
| BO-09 | إلغاء/تعطيل عضو | member-lifecycle:296/297، crud:953 | مدير | `is_active=false` → نطاق تقرير المديونية وأهلية الشطب | فعّال |
| BO-10 | توليد استحقاقات سنة | app:1248، dues-workspace:366 | مدير، سنة+مبلغ صالح، **يرفض أي paid≠0** | annual_dues + member_subscriptions → التأخر والمديونية والكشف | فعّال |
| BO-11 | استرداد سند (حركة أولى، ليست إلغاء) | refund-ui:7، receipt-settlement:26 | **علم `MODEL2_ALLOCATION_ENABLED`**، مدير، أصل مؤهّل، غير مقفل، سبب، ≤ المتبقي، **يرفض استرداد تبرع (FD-032)** | جدول refunds → خروج من خزينة الأصل (FIN2) + **إعادة خلق ذمة العضو** read-time (fin.js) | مشروط (معطّل افتراضياً) |
| BO-12 | شطب ذمة (مغادرة/وفاة) | (خلف العلم؛ UI محدود) | العلم، مدير، `is_active===false`، ذمة>0 | member_write_offs (غير نقدي) → كشف العضو والمديونية | مشروط |
| BO-13 | شطب رصيد دائن | (خلف العلم) | العلم، مدير، `is_active===false`، رصيد>0 | member_write_offs (غير نقدي) → كشف العضو | مشروط |
| BO-14 | إقفال سنة مالية | app:1900/1908 | مدير، سنة > المقفلة، قاعدة 31 يناير، سبب، **لقطة إقفال إلزامية (IG-016)** | settings.locked_through_year + fiscal_snapshots + تدقيق → يقفل كل الكتابات في تلك السنة (ضابط القاعدة IG-004) ويجمّد الافتتاحيات (IG-005B عند ≥2026) | فعّال |
| BO-15 | إعادة فتح سنة | app:1918 | مدير، السنة مقفلة، سبب | locked_through_year→السنة−1 + تدقيق | فعّال |
| BO-16 | تحويل داخلي بين الخزائن | app:1928/1939 | مدير معتمد، صناديق من {food,diwan,historical_deficit} متمايزة، مبلغ>0، غير مقفل، سبب | internal_transfers (غير قابل للتعديل/الحذف) → يُنقص المصدر ويزيد الوجهة (FIN2)؛ **لا يمس ذمم الأعضاء ولا الإيراد/المصروف** | فعّال |

### مسار التسوية الصريحة (receipt-settlement.js) — خلف `RECEIPT_ALLOCATION_ENABLED` (افتراضي OFF)
| العملية | RPC | تؤثر في | الحالة |
|---|---|---|---|
| post() | `create_receipt_with_settlement` | يكتب receipt + أسطر allocation_records ذرّياً (المسار القديم saveRec يتوقف) | مشروط |
| cancel() | `void_receipt_settlement` | يبطل أسطر التسوية للسند الملغى (PR-6) | مشروط |
| refund() | `refund_receipt_settlement` | يعكس أسطر التسوية المختارة (PR-7) | مشروط |

### أعلام التشغيل الثلاثة (مستقلة — لا تُدمج)
- `MODEL2_ALLOCATION_ENABLED` (افتراضي false): يفعّل BO-11/12/13 وتسجيل التوزيع.
- `MODEL2_AUDIT_LOG_ENABLED` (افتراضي true): يفعّل مسجّلات `allocation_records` فقط.
- `RECEIPT_ALLOCATION_ENABLED` (افتراضي false): يفعّل مسار التسوية الصريحة وقراءة `allocation_records`.

---

## 3. كتالوج الاشتقاق وقت القراءة (المحرك — ما تتأثر به الصفحات)

هذه ليست «عمليات كتابة» بل **دوال اشتقاق** تقرأها كل الصفحات؛ تخفيف التعقيد يعني تقليل عدد الأماكن التي تستدعيها لا تكرارها.

| الدالة | المصدر | تتأثر بـ (مدخلات) | تنتج (تؤثر في العرض) |
|---|---|---|---|
| `FIN.memberStatement(id,from,to)` | fin.js:33 | historical_balance_ils، historical_payments_ils، member_subscriptions، مقبوضات food، ق4، شطب، استرداد، البند 9 | **المصدر الوحيد للرصيد** + صفوف الكشف → كشف العضو، المديونية، تقرير المديونية |
| `FIN.memberBalance` | fin.js:24 | يفوّض لـ memberStatement | رصيد مفرد |
| `FIN.memberAllocation` | fin.js:189 | member_subscriptions، allocation_records (مشروط)، MODEL2Allocation | توزيع FD-002 + outstanding (=finalBalance) → حالة السنوات/التأخر |
| `FIN.memberDelinquency` | fin.js:142 | memberAllocation + subscriptionTruth | byYear + isDelinquent → صفحة المتأخرين، dues-workspace، لوحة الديون |
| `FIN.allocateFoodDonations` | fin.js:295 | تبرعات food، manual split، FOOD_OPENING، السنة المقفلة | perReceipt/perMember/totals (debt/deficit/current) → كشف العضو، سجل التبرعات، الخزائن |
| `FIN2.treasuryBalance(key)` | fin2.js:107 | صفوف مصنّفة (movement_type+destination)، refunds، internal_transfers، شرائح ق5/التسوية | رصيد كل خزينة |
| `FIN2.composed()` | fin2.js:299 | TREASURY_OPENINGS + الحركات + قاعدة الفائض | food/diwan/deficit_remaining/overflow → اللوحة، الخزائن |
| `FinContract.*` | fin-contract.js | واجهة واحدة | توجّه الخزائن لـ FIN2 والكشوف لـ FIN (مصدر واحد، منع ازدواج) |
| `FIN.fundLedger / fundLedgerView` | fin.js:355/412 | receipts/payments/تبرعات + شريحة العجز | صفوف الكشف + الرصيد الجاري → كشوف الصناديق، ورش العمل، التقارير |
| `FIN.debtReportRows` | fin.js:629 | كل الأعضاء، statement، الاشتراكات، resolutions | نموذج تقرير المديونية (شاشة/طباعة/Excel) |
| `FIN.verifyConsistency` | fin.js:696 | كل المسارات | 5 مطابقات/عضو + هويات الخزائن والبند 9 → **أداة التحقق من صفر أخطاء** |
| `FIN.treasuryPosition / donationRegister / cashMovement / dayTotals` | fin.js | المحرك | نماذج عرض اللوحة والتقارير |
| `FoodReceiptDecision.decide` | food-receipt-decision.js | وضع العضو + المبلغ + العجز | أسطر تخصيص سند الغداء (مسار التسوية) |
| **projectOpening (FIN-OPEN)** ⚠️ RE-READ | report-model.js:284-295 | `DIWAN_OPENING` الحيّ، تاريخ 2026-01-01 | يضيف صف افتتاح **في نموذج الكشف فقط**، منفصلاً عن الإيراد — **لا يمس FIN2** |

---

## 4. كتالوج الصفحات (23 صفحة) — مالية وغير مالية

المصدر: `public/index.html` (`id="pg-*"`)، `app.js` كائن `D{}` و`renderAll`، وورش العمل.
لكل صفحة: **الكيانات المقروءة** · **دوال المحرك** · **العمليات المتاحة منها**.

### أ) صفحات مالية — سندات/كشوف
| الصفحة | تقرأ | دوال المحرك | عمليات متاحة |
|---|---|---|---|
| `pg-dash` (اللوحة) | receipts/payments/members | treasuryPosition، composed، dayTotals، memberDelinquency، transferRegister، deficitEntries | — (عرض) + روابط |
| `pg-food-rec` | receipts(food) | amountOf | BO-01 (قبض)، BO-02/03، طباعة |
| `pg-food-pay` | payments(food) | amountOf | BO-01 (صرف)، BO-02/03، طباعة |
| `pg-diwan-rec` | receipts(diwan) | amountOf | BO-01، BO-02/03 |
| `pg-diwan-pay` | payments(diwan) | amountOf | BO-01، BO-02/03 |
| `pg-don` (التبرعات) | receipts(donation) | donationRegister، allocateFoodDonations، isInkindDonation | BO-01 (تبرع)، تصنيف |
| `pg-food-stmt` | food ledger | fundLedgerView، foodBalance، foodDeficitRemaining | — (كشف) + طباعة |
| `pg-diwan-stmt` | diwan ledger | fundLedgerView، diwanBalance، **FIN-OPEN opening** | — + طباعة |
| `pg-member-stmt` | member | memberStatementView، memberDonations، balanceLabel | — + طباعة (+ كشف العائلة) |
| `pg-treasury-workspace` | 3 خزائن | foodBalance، foodDeficitRemaining، foodSettlementReserve، fundLedger، cashMovement | BO-16 (تحويل) |
| `pg-collection-workspace` | food | foodBalance، fundLedger | BO-01 (قبض سريع) |
| `pg-payment-workspace` | food | foodBalance، fundLedger | BO-01 (صرف سريع) |
| `pg-dues-workspace` | subscriptions | memberDelinquency، subscriptionYears | BO-07، BO-10 |
| `pg-member-workspace` | member | memberDelinquency، memberStatement | BO-07/08/09 |
| `pg-members` | members | memberBalance، balanceLabel | BO-07/08/09 |
| `pg-annual` | annual_dues | renderAnnual | BO-10 |
| `pg-annual-debt` | members/subs | debtReportRows | — + تصدير |
| `pg-delinquent` | members | memberDelinquency، debtReportRows | — + تصدير |

### ب) صفحات غير مالية
| الصفحة | تقرأ/تكتب | عمليات | ملاحظات |
|---|---|---|---|
| `pg-reservations` | جدول reservations (insert/update) | حجوزات القاعة | **خارج المحرك المالي تماماً** — لا يمس الخزائن/الذمم (reservations.js) |
| `pg-users` | user_roles | إدارة المستخدمين والأدوار | صلاحيات (can.admin/write/print) تحكم كل العمليات أعلاه |
| `pg-audit` | audit_log (قراءة، 50 صفاً) | عرض التدقيق | كل BO يكتب هنا |
| `pg-settings` | settings | الأسعار، الافتتاحيات (مجمّدة بعد 2026)، locked_through_year، current_operating_year | يغذّي RATES، TREASURY_OPENINGS، FOOD/DIWAN_OPENING، الأعلام |
| `pg-bk` (النسخ الاحتياطي) | تصدير/استيراد | migrate2.js؛ renderSysInfo | نسخ/استعادة — يجب تحقق مسبق + نسخة أمان (شرط المشروع) |

### ج) طبقة الإخراج المشتركة (تقرأ الصفحات أعلاه)
- `report-model.js` (نموذج موحّد، IG-006/IG-007) → `report-render-{screen,print,pdf,excel,voucher}.js`.
- `print.js` (الطباعة A4، الهوية الرسمية PRINT-002/003/004) ⚠️ RE-READ.
- `family-statement.js` (كشف العائلة بخصوصية) + `document-money.js` (منسّق عرض نقي، لا يحسب) ⚠️ RE-READ.

---

## 5. ثوابت التناسق التي يجب ألا تُكسر (شرط «صفر أخطاء»)

أي إعادة برمجة للسطح يجب أن تحافظ على هذه الـ invariants (كلها يفحصها `FIN.verifyConsistency`):
1. **مصدر رصيد واحد:** كل رقم رصيد = `memberStatement().finalBalance`؛ لا صيغة ثانية في الواجهة.
2. **واجهة وصول واحدة:** العرض يقرأ عبر FinContract/FIN/FIN2 فقط؛ لا قراءة أعمدة خام وحسابها.
3. **amount_ils هو مبلغ المحاسبة الوحيد** (لا بديل من amount).
4. **الحذف منطقي دائماً** (`is_deleted`)؛ لا حذف نهائي للمال.
5. **الأعلام الثلاثة مستقلة**؛ العمليات المشروطة تبقى معطّلة حتى قرار صريح.
6. **الافتتاحيات تُعيَّن مرة واحدة** (TREASURY_OPENINGS)؛ `food_opening_balance` يفتح خزينة العجز لا الغداء؛ FIN-OPEN opening في الكشف فقط لا في الخزينة.
7. **الفترة المقفلة** تمنع كل كتابة (ضابط قاعدة حياديّ للدور).
8. **5 مطابقات لكل عضو** + هويات الخزائن + حفظ البند 9 تبقى خضراء.

---

## 6. مقترحات تخفيف التعقيد (مع الحفاظ على التناسق)

مرتّبة من الأقل خطراً للأعلى. كلها **تخفّف السطح/الـ wiring، لا المحرك**.

1. **موجّه صفحات واحد بدل `D{}` + onclick المبعثرة** 🟢
   - اليوم: كائن `D{}` ضخم في app.js + `nav()` + onclick inline في index.html (1316 سطراً).
   - مقترح: جدول تعريفي واحد `{pageId → {dataSelector, engineReads[], ops[]}}` يولّد العرض والتنقّل والصلاحيات؛ يقلّل التكرار ويجعل الصفحات الجديدة بيانات لا كوداً.

2. **توحيد نقاط استدعاء BO-01** 🟢
   - اليوم: `createVoucher` يُستدعى من 6 مواضع (collection/payment/crud×2/receipt-settlement×2) بـ payload مبني يدوياً كل مرة.
   - مقترح: منشئ payload واحد (builder) لكل نوع سند؛ نقطة دخول واحدة للواجهة.

3. **طبقة عرض نقود واحدة** 🟢
   - `document-money.js` موجود بالفعل؛ وسّعه ليكون **المنسّق الوحيد** عبر كل الصفحات والطباعة (بعضها ما زال يستخدم `fmt` محلياً) — يقلّل تباين عرض RTL/العملة.

4. **دمج ورش العمل الأربع في إطار واحد** 🟡
   - collection/payment/treasury/dues/member workspaces تكرّر نفس بنية (رأس أرصدة + جدول + فعل). إطار workspace واحد بارامتري يقلّل ~100KB من التكرار.
   - شرط: يقرأ نفس دوال المحرك دون تغييرها.

5. **توحيد مسار التقارير** 🟡
   - `report-cutover*` (7 ملفات) + `report-render-*` (6 ملفات) + reports.js + report-model.js + report-engine.js = تشعّب كبير. وحّد تحت `report-model` (النموذج) + مُصيّر واحد بـ strategy حسب الوجهة (screen/print/pdf/excel/voucher).
   - شرط: النموذج يبقى المصدر الوحيد (IG-006).

6. **تقليص الأعلام في السطح الجديد** 🟡
   - وثّق أن السطح الجديد يقرأ حالة كل علم من مكان واحد (settings/flags module) بدل فحوص متفرّقة؛ **دون دمج الأعلام** (C6).

7. **لا تنقل منطق FIN-OPEN/الطباعة إلى الواجهة الجديدة قبل RE-READ** 🔴
   - projectOpening والطباعة تغيّرتا على main؛ أعد قراءتهما سطرياً وثبّت اختبارات قبل أي نقل، وإلا خطر ازدواج الافتتاح أو كسر هوية الطباعة.

---

## 7. ما يحتاج قراءة سطرية قبل إعادة البرمجة (محمول)

- ⚠️ `report-model.js` كاملاً (نما إلى 55KB؛ projectOpening + ملخصات الكشف المعدّلة PRINT-004).
- ⚠️ `print.js` + `report-render-*` (هوية PRINT-002/003/004، QR التحقق، fail-closed للإخراج).
- ⚠️ `family-statement.js` (خصوصية العائلة) و`document-money.js` (تأكيد أنه عرض نقي لا حساب).
- DDL الكامل لـ `annual_dues`/`contacts`/`reservations`/`user_roles` (ما زال غير متوفّر في المستودع — من 1A C12).
- حسم المالك المعلّق: قيمة العجز `-8639` مقابل إعداد الإنتاج، وقاعدة التقريب الموحّدة (من 1A C4/C5).

---

## 8. الخلاصة التنفيذية

- النظام منظّم في 3 طبقات صارمة؛ **التعقيد الحقيقي في طبقة السطح** (app.js 134KB، report/print المتشعّبة، ورش مكرّرة)، لا في المحرك (الذي محفوظ ومُتحقَّق بـ verifyConsistency).
- خريطة العمليات أعلاه تُظهر أن **كل رقم مالي يعود لمصدر واحد**؛ إعادة برمجة السطح آمنة ما دامت تستهلك FinContract/FIN/FIN2 ولا تعيد الحساب ولا تكتب إلا عبر BusinessOps.
- أكبر مكاسب تخفيف التعقيد: موجّه صفحات تعريفي، منشئ سند واحد، منسّق نقود واحد، وتوحيد مسار التقارير — كلها تحافظ على الثوابت الثمانية في §5.
- **لم يُدمج شيء، ولم يُمسّ المحرك.** PR #314 يبقى مسودة.
