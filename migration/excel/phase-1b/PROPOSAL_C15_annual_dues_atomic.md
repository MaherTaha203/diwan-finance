# PROPOSAL_C15 — جعل «تطبيق الاشتراك السنوي» عملية واحدة لا تتجزّأ

> تاريخ: 2026-12-22 · الحالة: **اقتراح للمراجعة — لم يُنفَّذ شيء**.
> يمسّ قاعدة البيانات (ترحيل جديد)، لذلك يحتاج موافقة المالك قبل أي تنفيذ.

---

## 1) المشكلة بلغة بسيطة

عند الضغط على «تطبيق الاشتراك السنوي» يقوم النظام بخطوتين منفصلتين:
1. يحفظ سطر السنة في جدول `annual_dues`.
2. ثم يحفظ اشتراك كل عضو لتلك السنة في جدول `member_subscriptions`.

المصدر: `operations.js:324-329`. الخطوتان **ليستا في معاملة واحدة**.

**ماذا يحدث لو فشلت الخطوة الثانية** (انقطاع إنترنت، خطأ صلاحية، خطأ في صف واحد)؟
- يبقى سطر السنة محفوظاً، **لكن لا يوجد على أي عضو استحقاق لتلك السنة**.
- عند إعادة المحاولة يرفض النظام: «السنة مطبّقة مسبقاً» (`app.js:1226`)، لأنه يرى سطر السنة.
- النتيجة: **سنة عالقة** — تبدو مطبّقة في الشاشات، وكشوف الأعضاء لا تُظهرها. لا يمكن إصلاحها من الواجهة.

**وخطر ثانٍ:** منع تكرار السنة موجود في المتصفح فقط. لو ضغط مديران (أو نافذتان) في نفس اللحظة، قد تُطبَّق السنة مرتين ⇒ **استحقاق مضاعف على كل عضو**. لا يوجد قيد في القاعدة يمنع ذلك؛ لا على `annual_dues(year)` ولا على `member_subscriptions(member_id, year)` (لم أجد أياً منهما في الترحيلات).

## 2) لماذا هذا مهم

الاستحقاقات السنوية هي **أساس رصيد كل عضو** (`memberStatement` يقرأ `member_subscriptions`). أي نقص أو تكرار هنا يظهر مباشرة في كل الكشوف وتقرير المديونية — وهو يخالف هدف «صفر أخطاء».

## 3) الحل المقترح (أقل تغيير ممكن)

نفس الأسلوب المعتمد في إنشاء العضو (`create_member_atomic`، ترحيل `20260719140000`): **دالة واحدة في القاعدة تنفّذ الخطوتين معاً، إمّا تنجحان معاً أو تُلغيان معاً**.

### أ) ترحيل جديد — دالة ذرّية + قيود منع التكرار

```sql
-- 1) قيود منع التكرار (بعد التأكد من خلوّ الإنتاج من التكرار — انظر §4)
create unique index if not exists uq_annual_dues_year
  on public.annual_dues (year);
create unique index if not exists uq_member_subscriptions_member_year
  on public.member_subscriptions (member_id, year);

-- 2) الدالة الذرّية
create or replace function public.apply_annual_dues_atomic(
  p_dues          jsonb,   -- {year, amount, applied_by, member_count}
  p_subscriptions jsonb    -- [{member_id, year, due_amount_ils, paid_amount_ils:0, balance_ils}]
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_year int := (p_dues->>'year')::int;
  v_id   uuid;
  sub    jsonb;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'dues_forbidden' using errcode = '42501';
  end if;
  -- قفل على السنة: يمنع تطبيقين متزامنين لنفس السنة
  perform pg_advisory_xact_lock(hashtext('annual_dues:' || v_year));
  if exists (select 1 from public.annual_dues where year = v_year) then
    raise exception 'dues_duplicate_year' using errcode = 'P0001';
  end if;
  -- نفس قاعدة BO-10: توليد استحقاقات فقط، لا أي دفعة
  if exists (select 1 from jsonb_array_elements(p_subscriptions) s
             where coalesce((s->>'paid_amount_ils')::numeric, 0) <> 0) then
    raise exception 'dues_contract_no_payment' using errcode = 'P0001';
  end if;

  insert into public.annual_dues (year, amount, applied_by, member_count)
  values (v_year, (p_dues->>'amount')::numeric, p_dues->>'applied_by',
          (p_dues->>'member_count')::int)
  returning id into v_id;

  for sub in select * from jsonb_array_elements(p_subscriptions) loop
    insert into public.member_subscriptions (member_id, year, due_amount_ils, paid_amount_ils, balance_ils)
    values ((sub->>'member_id')::uuid, v_year,
            (sub->>'due_amount_ils')::numeric, 0,
            (sub->>'due_amount_ils')::numeric);   -- balance = due − 0 (يحترم قيد V3)
  end loop;

  return jsonb_build_object('annual_id', v_id);
end $$;

revoke all on function public.apply_annual_dues_atomic(jsonb, jsonb) from public, anon;
grant execute on function public.apply_annual_dues_atomic(jsonb, jsonb) to authenticated;
```

ملاحظات على التصميم:
- **صلاحية:** يتحقق داخل القاعدة أن المستدعي مدير (`is_admin()`)، بنفس أسلوب حراسة دوال التسوية (ترحيل `20261015100000`).
- **القفل الاستشاري + القيد الفريد:** حماية مزدوجة من الضغط المتزامن.
- **`year` يُفرض من رأس الطلب** على كل صفوف الاشتراك، فلا يمكن خلط سنوات.
- **لا تغيير في من يُحسب مستحقاً:** المتصفح ما زال يبني قائمة الأعضاء بنفس القاعدة الحالية (`app.js:1240-1243`)؛ الدالة تحفظ فقط. هذا يحافظ على السلوك كما هو.

### ب) تعديل صغير في الكود (`operations.js` — BO-10)

```js
/* بدل الإدراجين المنفصلين: */
const { data, error } = await SB.rpc('apply_annual_dues_atomic',
  { p_dues: duesRow, p_subscriptions: subscriptions || [] });
if (error) return fail(error.message.includes('dues_duplicate_year') ? 'E_DUPLICATE' : 'E_ATOMIC', error.message);
```
فحوص العقد الحالية في المتصفح (مدير، سنة ومبلغ صالحان، لا دفعة) **تبقى** كخط أول؛ القاعدة تصبح الخط الأخير.

## 4) قبل التنفيذ — فحص بيانات الإنتاج (إلزامي)

القيد الفريد سيفشل إن كان في الإنتاج تكرار حالي. يجب تشغيل هذا أولاً (قراءة فقط):

```sql
-- هل توجد سنة مطبّقة مرتين؟
select year, count(*) from public.annual_dues group by year having count(*) > 1;
-- هل لعضو اشتراكان لنفس السنة؟
select member_id, year, count(*) from public.member_subscriptions
group by member_id, year having count(*) > 1;
-- هل توجد سنة «عالقة» (مطبّقة بلا اشتراكات)؟
select a.year from public.annual_dues a
left join public.member_subscriptions s on s.year = a.year
group by a.year having count(s.id) = 0;
```
- إن رجعت النتائج **فارغة**: التنفيذ آمن مباشرة.
- إن وُجد تكرار أو سنة عالقة: **يحتاج قراراً منك** في كيفية التصحيح قبل إضافة القيد — لن أصحّح بيانات مالية من تلقاء نفسي.

## 5) الاختبارات المطلوبة

| # | الحالة | النتيجة المتوقعة |
|---|---|---|
| T1 | تطبيق سنة جديدة | سطر سنة واحد + اشتراك لكل عضو نشط |
| T2 | تطبيق نفس السنة مرة ثانية | رفض `dues_duplicate_year`، ولا يتغير أي صف |
| T3 | فشل صف اشتراك واحد (عضو غير موجود) | **لا يُحفظ شيء** — ولا سطر السنة |
| T4 | طلب فيه `paid_amount_ils ≠ 0` | رفض، ولا يُحفظ شيء |
| T5 | مستخدم غير مدير | رفض صلاحية |
| T6 | تطبيقان متزامنان لنفس السنة | ينجح واحد فقط |
| T7 | الكشوف بعد التطبيق | `verifyConsistency().allMatch === true` |

**ملاحظة:** الاختبار القديم `tests/business-operations-slice3.cjs:122` يتحقق أن BO-10 **لا** يستدعي RPC — يجب تحديثه ليتوقع الدالة الجديدة. (هذا الملف ليس ضمن `npm test` الحالي.)

## 6) التراجع إن لزم

- الكود: إعادة سطرَي الإدراج القديمين في BO-10.
- القاعدة: `drop function apply_annual_dues_atomic` — القيدان الفريدان يمكن إبقاؤهما (لا يضرّان) أو حذفهما.
- لا تُعدَّل أي بيانات موجودة في التنفيذ نفسه.

## 7) خارج النطاق (ملاحظة فقط)

- BO-10 لا يتحقق من قفل السنة المالية، وضابط القاعدة يستثني إدراج `member_subscriptions` عمداً. أي سنة بين 2020-2040 يمكن تطبيقها. لا أقترح تغييره هنا؛ أذكره للعلم.

## 8) القرارات المطلوبة منك

1. **الموافقة على الأسلوب** (دالة ذرّية + قيدان فريدان).
2. **تشغيل فحص §4 على الإنتاج** (أو السماح لي بتشغيله إن توفّر الوصول) قبل الترحيل.
3. **أين يُنفَّذ:** في فرع ومراجعة مستقلين عن PR #314 (أوصي بذلك — هذا تغيير وظيفي، و#314 توثيق).
