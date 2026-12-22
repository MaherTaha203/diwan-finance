# DDL_MISSING_TABLES — تعريف الجداول الناقصة (annual_dues · contacts · reservations · user_roles)

> تاريخ: 2026-12-22 · الفرع `claude/new-session-7wqqjm` @ `05493cf`.
> الهدف: استكمال تعريف الجداول الأربعة التي كانت محمولة من المرحلة 1A (C12) وخريطة العمليات (§7).
> **قاعدة العمل: لا عمود بلا دليل.** كل عمود مربوط بمصدره (ترحيل أو سطر كود). ما لا يكشفه الكود (النوع الدقيق، القبول بالفراغ) موسوم «مستنتج» أو «غير معروف».
> **توثيق فقط — لم يُعدَّل أي كود أو ترحيل.**

---

## الخلاصة بلغة بسيطة

| الجدول | هل تعريفه موجود في المستودع؟ | درجة الثقة | أهم ملاحظة |
|---|---|---|---|
| `reservations` | ✅ نعم — ترحيل كامل | **مؤكّد 100%** | سليم؛ الحذف منطقي فقط، وتاريخ الحجز فريد |
| `user_roles` | ⚠️ جزئي — الجدول الأصلي أقدم من الترحيلات، والإضافات موثّقة | **عالية** | دور «مشاهد» أُلغي لكن تقرير المستخدمين ما زال يعرضه |
| `annual_dues` | ❌ لا | **متوسطة-عالية** (من الكود) | منع تكرار السنة في الواجهة فقط — لا قيد في القاعدة |
| `contacts` | ❌ لا | **متوسطة-عالية** (من الكود) | لا منع لتكرار الاسم |

**المطلوب لإغلاق 100%:** تصدير مخطط حيّ من الإنتاج للجداول الثلاثة غير الموثّقة (`pg_dump --schema-only -t annual_dues -t contacts -t user_roles`) لتأكيد الأنواع والقيود الافتراضية التي لا يكشفها الكود.

---

## 1) `reservations` — ✅ مؤكّد (المصدر: `supabase/migrations/20260713120000_create_reservations_module.sql`)

```sql
create table public.reservations (
  id            uuid primary key default gen_random_uuid(),
  res_date      date        not null,
  customer_name text        not null,
  phone         text        not null,
  res_type      text        not null check (res_type in (
    'wedding','engagement','henna','wedding_lunch','evening_party',
    'talbeh','small_party','large_party_two_floors','birthday',
    'graduation','lecture','general')),
  notes         text,
  is_deleted    boolean     not null default false,
  created_by    text,
  created_at    timestamptz not null default now(),
  updated_by    text,
  updated_at    timestamptz,
  deleted_by    text,
  deleted_at    timestamptz
);
create unique index uq_reservations_active_date on public.reservations (res_date) where (not is_deleted);
create index ix_reservations_active_range      on public.reservations (res_date) where (not is_deleted);
```

- **الصلاحيات (RLS):** قراءة/إدراج/تعديل لمن يملك `can_manage_reservations()` (دور `admin` أو `reservation`)؛ **لا توجد سياسة حذف عمداً** ⇒ الإلغاء حذف منطقي (`is_deleted`).
- **قاعدة عمل مهمة:** لا يمكن حجزان نشطان في **نفس التاريخ** (الفهرس الفريد الجزئي).
- **خارج المحرك المالي تماماً** — لا يمسّ الخزائن أو الذمم.

---

## 2) `user_roles` — ⚠️ ثقة عالية (الجدول الأصلي أقدم من سجل الترحيلات؛ الإضافات موثّقة)

| العمود | النوع | القيد/الافتراضي | الدليل | الثقة |
|---|---|---|---|---|
| `user_id` | uuid | مفتاح الربط بـ `auth.users`؛ صف واحد لكل مستخدم | كل السياسات `where user_id = auth.uid()`؛ `auth.js:77` `.eq('user_id',…).maybeSingle()` | مؤكّد (المفتاح الأساسي الدقيق غير معروف) |
| `role` | text | **check في (`admin`,`accountant`,`reservation`)**؛ **بلا افتراضي** | `auth003…:33-35` (حذف `viewer`)، `auth003…:30` (حذف الافتراضي) | مؤكّد |
| `email` | text | فريد بلا حساسية لحالة الأحرف إن وُجد | `auth001…:31,36` | مؤكّد |
| `phone` | text | فريد إن وُجد | `auth001…:32,37` | مؤكّد |
| `is_disabled` | boolean | `not null default false` | `auth001…:33` | مؤكّد |
| `full_name` | text | — | مقروء في دالة `auth003…:186`؛ يُكتب عبر Edge Function (`user-admin.js:144`) | مؤكّد الوجود؛ النوع مستنتج |
| `created_at` | timestamptz (مستنتج) | — | `user-admin.js:275` | مستنتج |

- **حارس آخر مدير:** trigger `trg_last_admin_guard` قبل التعديل/الحذف يمنع إزالة آخر مدير (`auth002…:86-88`).
- **تاريخ قيد الأدوار:** (مجهول) → `admin,accountant,viewer,reservation` (ترحيل الحجوزات) → **النهائي `admin,accountant,reservation`** (auth003). صفوف `viewer` القديمة حُوّلت إلى `accountant` **معطّلة**.

```sql
-- إعادة بناء (غير رسمية — تحتاج تأكيداً من تصدير الإنتاج)
create table public.user_roles (
  user_id     uuid not null references auth.users(id) on delete cascade, -- المفتاح الدقيق غير مؤكّد
  role        text not null check (role in ('admin','accountant','reservation')),
  full_name   text,
  email       text,
  phone       text,
  is_disabled boolean not null default false,
  created_at  timestamptz default now()   -- مستنتج
);
create unique index user_roles_email_uidx on public.user_roles (lower(email)) where email is not null;
create unique index user_roles_phone_uidx on public.user_roles (phone)        where phone is not null;
```

### 🟠 ملاحظة 1 (C14): تسمية الأدوار في «قائمة المستخدمين» قديمة
`report-model.js:609-610` يعرض: `role === 'admin' ? 'مدير' : 'مشاهد'`. بعد auth003 **لا يوجد دور مشاهد**؛ فالمحاسب ومسؤول الحجوزات يظهران كلاهما «مشاهد» — **تسمية خاطئة في التقرير المطبوع** (لا تمسّ أي رقم مالي). الإصلاح المقترح: خريطة صريحة للأدوار الثلاثة (مدير / محاسب / حجوزات).

### 🔴 ملاحظة 2: إدارة المستخدمين سحابية
الإنشاء/التعديل يمرّ عبر Edge Function `admin-users` (`user-admin.js:15`) — **النسخة المستقلة بلا إنترنت تحتاج تصميم إدارة مستخدمين محلياً** (يُضاف لحواجز النسخة المستقلة مع الخطوط/QR/التحقق).

---

## 3) `annual_dues` — ❌ بلا تعريف في المستودع (أُعيد بناؤه من الكود)

| العمود | النوع (مستنتج) | الدليل | ملاحظة |
|---|---|---|---|
| `id` | uuid/PK | `operations.js:324` `.insert(duesRow).select('id')` | يُعاد بعد الإدراج |
| `year` | integer | يُكتب `app.js:1249`؛ يُقارن رقمياً `dues-workspace.js:96` | مفتاح منطقي للسنة |
| `amount` | numeric | يُكتب `app.js:1249`؛ `Number(a.amount)` | قيمة اشتراك السنة للعضو |
| `member_count` | integer | يُكتب `app.js:1249` (`members.length`) | للعرض والسجل |
| `applied_by` | text | يُكتب `app.js:1249` (`full_name` أو email) | للتدقيق |
| `applied_at` | timestamptz | **يُقرأ فقط** (`app.js:1272`، `report-model.js:603`) ولا يكتبه الكود | ⇒ **افتراضي من القاعدة** (غالباً `now()`) |

```sql
-- إعادة بناء من الكود (غير رسمية — تحتاج تأكيداً من تصدير الإنتاج)
create table public.annual_dues (
  id           uuid primary key default gen_random_uuid(),  -- مستنتج
  year         integer not null,
  amount       numeric not null,
  member_count integer,
  applied_by   text,
  applied_at   timestamptz default now()                     -- مستنتج من أنه لا يُكتب
);
```

### 🔴 ملاحظة 3 (C15): منع تكرار السنة في الواجهة فقط
التحقق من عدم تطبيق نفس السنة مرتين موجود في المتصفح فقط (`app.js:1226`، `dues-workspace.js:222`)، ولا يوجد دليل على قيد `UNIQUE(year)` في القاعدة. **خطر:** ضغطتان متزامنتان (أو جلستان) قد تطبّقان نفس السنة مرتين ⇒ **استحقاقات مضاعفة على كل الأعضاء**. الإصلاح المقترح (يحتاج قرار المالك لأنه ترحيل قاعدة): `create unique index on annual_dues(year)` بعد التأكد من عدم وجود تكرار حالي في الإنتاج.

**خطر مرتبط — التطبيق ليس ذرّياً:** BO-10 (`operations.js:324-329`) يكتب على مرحلتين منفصلتين: صف `annual_dues` أولاً، ثم صفوف `member_subscriptions`. إن فشلت المرحلة الثانية يبقى صف السنة **بلا اشتراكات للأعضاء**، ولأن فحص التكرار في الواجهة يقرأ `DB.annual` فسيمنع إعادة المحاولة («السنة مطبّقة مسبقاً») ⇒ **حالة عالقة**: سنة تبدو مطبّقة ولا أحد عليه استحقاقها. للمقارنة: إنشاء العضو (BO-07) ذرّي عبر RPC `create_member_atomic`. المقترح: نقل BO-10 إلى RPC ذرّي مماثل (يحتاج قرار المالك — يمسّ قاعدة البيانات).

---

## 4) `contacts` — ❌ بلا تعريف في المستودع (أُعيد بناؤه من الكود)

| العمود | النوع (مستنتج) | الدليل |
|---|---|---|
| `id` | uuid/PK | `crud.js:120` `.insert({name}).select().single()` ثم `nc.id` |
| `name` | text | الإدراج الوحيد `crud.js:120`؛ القراءة `forms.js:349`، الترتيب `data.js:59` |

- **الربط:** `receipts.contact_id → contacts.id` (`crud.js:207,501`).
- **متى يُنشأ:** فقط عند اختيار «حفظ جهة الاتصال» صراحةً، و**أبداً من التبرعات** (FD-019 / IG-018، `crud.js:114-121`).
- كل التقارير تعتمد على `payer_name` المخزَّن داخل السند، لا على جدول جهات الاتصال.

```sql
-- إعادة بناء من الكود (غير رسمية)
create table public.contacts (
  id   uuid primary key default gen_random_uuid(),  -- مستنتج
  name text not null                                 -- not null مستنتج (يُمنع الاسم الفارغ قبل الإدراج)
);
```

### 🟡 ملاحظة 4 (C16): لا منع لتكرار الاسم
لا يوجد فحص قبل الإدراج ولا قيد معروف ⇒ حفظ نفس الاسم مرتين يُنشئ جهتي اتصال متطابقتين. **أثر منخفض** (لا يمسّ أرقاماً مالية؛ السندات تحمل اسم الدافع بنفسها)، لكنه يُربك قائمة الاختيار. مقترح: البحث عن اسم موجود قبل الإدراج.

---

## 5) الأثر على خطة إعادة البرمجة والنسخة المستقلة

- `reservations` جاهز للنقل كما هو (الثقة 100%).
- `user_roles`/`annual_dues`/`contacts`: يمكن البدء بالتعريفات أعلاه، **مع تأكيدها بتصدير حيّ** قبل قفل مخطط Excel.
- تعارضات جديدة تُضاف للسجل: **C14** (تسمية الأدوار)، **C15** (تكرار السنة — 🔴 الأهم)، **C16** (تكرار جهات الاتصال).
- حاجز جديد للنسخة المستقلة: **إدارة المستخدمين المحلية** بدل Edge Function.
