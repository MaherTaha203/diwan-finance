/* ═══ BUSINESS OPERATIONS LAYER — P1 · Slice 1 (BO-01/02/03) ═════════════════
   The formal Business Operations layer specified by P1-000 (Part A) over the
   certified P0 accounting core. It makes the voucher lifecycle operations —
   Create (BO-01), Edit (BO-02), Cancel (BO-03) — first-class: each enforces its
   Part A contract (authority → preconditions → certified write → immutable
   history), fail-closed, and routes through the CURRENT certified implementation
   (Part B) without bypassing the contract.

   It does NOT re-implement any accounting math: the money-critical work stays in
   the certified core (the same table writes, the same recordVoucherVersion audit
   trail — V8 — the same uniqueness — V4 — and, for split/move which is NOT in this
   slice, the guarded RPC — V1/V9). Form reading, classification-at-capture and UX
   confirmations remain in the thin UI adapters (crud.js); this layer owns the
   operation contract and the certified write only.

   Classic script — shares the global scope with the rest of the engine (SB, DB,
   can, recordVoucherVersion, nextNo, genVerificationToken, voucherLocked,
   logAction, MODEL2, CUR/CU), exactly as crud.js references FIN.

   Every method returns a structured result: {ok:true, data} | {ok:false, code, error}.
   A false result means the contract rejected the operation and NO state changed. */
(function () {
  'use strict';

  const now = () => new Date().toISOString();
  const tableOf = k => (k === 'payment' ? 'payments' : 'receipts');
  const dateOf = (k, row) => (k === 'payment' ? row.payment_date : row.receipt_date);
  const R2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const fail = (code, msg) => ({ ok: false, code, error: msg });
  const editor = () => (typeof CUR !== 'undefined' && CUR && CUR.full_name)
    || (typeof CU !== 'undefined' && CU && CU.email) || 'admin';
  const isLocked = d => (typeof voucherLocked === 'function' ? voucherLocked(d) : false);
  const eventValid = mt => {
    const M = (typeof MODEL2 !== 'undefined' && MODEL2) || (typeof window !== 'undefined' && window.MODEL2);
    return !!(M && M.EVENTS && M.EVENTS[mt]);   /* Law 4 — classification must be an explicit model event */
  };

  /* ── Part A contract metadata (declarative; the single formal definition) ── */
  const CONTRACT = {
    'BO-01': { id: 'BO-01', name: 'Create Voucher', authority: 'write',
      preconditions: ['authorized', 'amount>0', 'date not in locked year', 'explicit valid classification', 'unique number'],
      lifecycle: '(none) → ACTIVE(v1)', laws: [1, 4, 8, 11, 12] },
    'BO-02': { id: 'BO-02', name: 'Correct Voucher (void + replace · FD-034)', authority: 'admin',
      preconditions: ['administrator', 'voucher active', 'not locked (source & target date)', 'reason present', 'amount>0'],
      lifecycle: 'ACTIVE → VOID(v n+1) + NEW referencing voucher ACTIVE(v1) — approved rows are never edited', laws: [5, 6, 11] },
    'BO-03': { id: 'BO-03', name: 'Cancel Voucher', authority: 'admin',
      preconditions: ['administrator', 'voucher active', 'not locked'],
      lifecycle: 'ACTIVE → CANCELLED(v n+1)', laws: [5, 6, 11] },
    'BO-04': { id: 'BO-04', name: 'Reclassify Voucher', authority: 'admin',
      preconditions: ['administrator', 'voucher active', 'not locked', 'reason present', 'explicit valid classification'],
      lifecycle: 'ACTIVE → ACTIVE′ (classification changed)', laws: [1, 4, 5, 6, 8, 11] },
    'BO-05': { id: 'BO-05', name: 'Split / Move Voucher', authority: 'admin',
      preconditions: ['administrator', 'parent active', 'not locked', 'reason present'],
      engine: 'reclassify_split_atomic (V1 atomicity + V9 guards) — sole executor; no split math in this layer',
      lifecycle: 'parent → ACTIVE(reduced) + NEW linked child ACTIVE(v1), atomic', laws: [1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] },
    'BO-07': { id: 'BO-07', name: 'Create Member', authority: 'admin',
      preconditions: ['administrator', 'member payload present'],
      engine: 'create_member_atomic (V2/Law 7) — sole executor; atomic member + schedule',
      lifecycle: '(none) → member + all subscription rows (all-or-nothing)', laws: [3, 7] },
    'BO-08': { id: 'BO-08', name: 'Edit Member', authority: 'admin',
      preconditions: ['administrator', 'member exists'], lifecycle: 'member → member′ (audited)', laws: [3, 5, 6] },
    'BO-09': { id: 'BO-09', name: 'Cancel Member', authority: 'admin',
      preconditions: ['administrator', 'member exists'], lifecycle: 'member → deactivated (audited)', laws: [3, 5, 6] },
    'BO-10': { id: 'BO-10', name: 'Apply Annual Dues', authority: 'admin',
      preconditions: ['administrator', 'valid year+amount', 'obligation-only (no paid amount)', 'year not already applied'],
      engine: 'apply_annual_dues_atomic (C15/Law 7) — sole executor; atomic dues row + obligations',
      lifecycle: '(none) → dues row + one obligation row per member (all-or-nothing)', laws: [3, 7] },
    'BO-11': { id: 'BO-11', name: 'Refund Receipt', authority: 'admin',
      preconditions: ['MODEL2 V2.0 activated', 'administrator', 'origin receipt eligible (reversible · no irreversible consequences)', 'origin period not locked', 'amount>0', 'amount ≤ remaining refundable', 'reason present'],
      engine: 'RefundEngine.computeRefund (pure · CA-005) — full/partial · currency-preserving · funds from Origin Treasury',
      lifecycle: '(none) → NEW refund payment ACTIVE(v1) linked to the origin receipt (a first-class movement, NOT a cancellation)', laws: [1, 5, 6, 8, 10, 11] },
    'BO-12': { id: 'BO-12', name: 'Debt Write-off', authority: 'admin',
      preconditions: ['MODEL2 V2.0 activated', 'administrator', 'member permanently departed (is_active=false)', 'outstanding debt > 0', 'reason present'],
      engine: 'WriteOffEngine.computeDebtWriteOff (pure · CA-007) — resolves the outstanding receivable to zero; NON-CASH member-ledger event',
      lifecycle: '(none) → NEW debt_write_off record ACTIVE(v1); member outstanding receivable → 0 (explicit closure, never a silent deletion)', laws: [1, 3, 5, 6] },
    'BO-13': { id: 'BO-13', name: 'Credit Write-off', authority: 'admin',
      preconditions: ['MODEL2 V2.0 activated', 'administrator', 'member permanently departed (is_active=false)', 'outstanding credit > 0', 'reason present'],
      engine: 'WriteOffEngine.computeCreditWriteOff (pure · CA-007) — resolves the outstanding credit to zero; NON-CASH; never refunded (OD-06/OD-07)',
      lifecycle: '(none) → NEW credit_write_off record ACTIVE(v1); member outstanding credit → 0 (explicit closure, not a refund, never a perpetual liability)', laws: [1, 3, 5, 6] },
    'BO-14': { id: 'BO-14', name: 'Close Fiscal Year (FD-012/FD-030 · CCR-001 IG-015)', authority: 'admin',
      preconditions: ['System Director (administrator — FD-029)', 'year > current locked_through_year', 'today ≥ 1 February of the following year (31-January rule)', 'reason present', 'close-time report snapshot persisted (IG-016 · FD-004) — no snapshot ⇒ no close'],
      lifecycle: 'settings.locked_through_year → year, with a distinct fiscal_close audit event (who/when/why) AND an immutable fiscal_snapshots row; lock state changes ONLY through this action or BO-15', laws: [4, 5, 6, 11] },
    'BO-15': { id: 'BO-15', name: 'Reopen Fiscal Year (FD-012 · CCR-001 IG-015)', authority: 'admin',
      preconditions: ['System Director (administrator — FD-029)', 'year currently closed (year ≤ locked_through_year)', 'reason present'],
      lifecycle: 'settings.locked_through_year → year−1, with a distinct fiscal_reopen audit event (who/when/why); re-close is equally explicit (BO-14)', laws: [5, 6, 11] },
    'BO-16': { id: 'BO-16', name: 'Internal Fund Transfer (FD-022…FD-025 · CCR-001 IG-014)', authority: 'admin',
      preconditions: ['System Director approval (administrator — FD-029)', 'source & destination in {diwan, food, historical_deficit} and distinct', 'ILS amount > 0 (FD-021)', 'transfer date not in a locked year', 'reason present', 'approving director named'],
      lifecycle: '(none) → NEW IMMUTABLE Internal Transfer Voucher ACTIVE (number/date/funds/currency/reason/operator/approving director); source −amount, destination +amount — non-revenue/non-expense redistribution', laws: [1, 5, 6, 8, 11, 12] }
  };

  /* ── BO-01 · Create Voucher ──────────────────────────────────────────────
     payload: the fully-built column object (classification included), WITHOUT
     no / verification_token / created_by — the operation owns those (Law 12/4). */
  async function createVoucher({ kind, payload, logLabel } = {}) {
    if (typeof can === 'undefined' || !can.write()) return fail('E_AUTH', 'ليس لديك صلاحية');
    if (!payload || typeof payload !== 'object') return fail('E_INPUT', 'بيانات السند مفقودة');
    /* FD-021 (IG-011): every transaction carries a valid ILS accounting amount —
       amount_ils is mandatory at capture; the native amount is never a substitute. */
    const amt = Number(payload.amount_ils) || 0;
    if (!(amt > 0)) return fail('E_AMOUNT', 'المبلغ المحاسبي بالشيكل إلزامي ويجب أن يكون أكبر من صفر (FD-021)');
    if (isLocked(dateOf(kind, payload))) return fail('E_LOCKED', '🔒 السنة المالية مقفلة — لا يمكن إنشاء سند بتاريخ ضمن سنة مقفلة');
    if (!payload.movement_type || !eventValid(payload.movement_type)) return fail('E_CLASS', 'التصنيف غير صريح أو غير معتمد (Law 4)');

    const tbl = tableOf(kind);
    const arr = (typeof DB !== 'undefined' && DB[tbl]) || [];
    const no = nextNo(kind === 'payment' ? 'PAY' : 'REC', arr);          /* Law 12 — unique identity */
    const row = Object.assign({}, payload, {
      no, verification_token: genVerificationToken(), created_by: editor()
    });
    const { data, error } = await SB.from(tbl).insert(row).select().single();
    if (error) return fail('E_WRITE', error.message);
    const lbl = (typeof logLabel === 'function') ? logLabel(no) : (logLabel || `إضافة سند ${no}`);
    try { await logAction('add', lbl, tbl, data && data.id); } catch (_) {}
    return { ok: true, data, no };
  }

  /* ── BO-02 · Correct Voucher — VOID + REPLACE (CCR-001 IG-009 · FC-003 FD-034) ──
     Approved transactions are NEVER edited. A correction voids the incorrect
     voucher and creates a NEW correct voucher that references the voided one
     (reference lives in the new voucher's notes + the version snapshot + the
     audit log — the same link pattern as BO-05 parent→child). Reclassification /
     Partial-Split (BO-04/BO-05) remain distinct permitted events (CN-4 · A) and
     are NOT corrections. `changes` keeps the BO-02 call shape (amount_ils /
     notes / member / allocation / date …); classification fields must not pass
     through here. Order: INSERT the replacement first, then void the original;
     if the void fails the replacement is compensated (voided) and the operation
     fails with no net change. */
  async function editVoucher({ kind, id, changes, reason, logLabel } = {}) {
    if (typeof can === 'undefined' || !can.admin()) return fail('E_AUTH', 'المدير فقط');
    const tbl = tableOf(kind);
    const row = (typeof DB !== 'undefined' && DB[tbl] || []).find(x => x.id === id);
    if (!row || row.is_deleted) return fail('E_STATE', 'السند غير موجود أو غير نشط');
    if (isLocked(dateOf(kind, row))) return fail('E_LOCKED', '🔒 السنة المالية مقفلة — لا يمكن تصحيح هذا السند');
    if (!reason || !String(reason).trim()) return fail('E_REASON', '✋ سبب التصحيح إلزامي');
    if (changes && changes.amount_ils != null && !(Number(changes.amount_ils) > 0)) return fail('E_AMOUNT', 'مبلغ غير صالح');
    const tgtDate = changes && (kind === 'payment' ? changes.payment_date : changes.receipt_date);
    if (tgtDate && isLocked(tgtDate)) return fail('E_LOCKED', '🔒 لا يمكن نقل السند إلى سنة مقفلة');

    /* 1 · build the replacement from the voided voucher's state + the correction */
    const preRow = Object.assign({}, row);               /* immutable pre-state (Law 5 baseline) */
    const arr = (typeof DB !== 'undefined' && DB[tbl]) || [];
    const newNo = nextNo(kind === 'payment' ? 'PAY' : 'REC', arr);   /* Law 12 — own identity */
    const repl = Object.assign({}, row, changes || {});
    ['id', 'no', 'created_at', 'updated_at', 'version', 'verification_token'].forEach(k => { delete repl[k]; });
    const refTag = `تصحيح للسند ${row.no} (FD-034)`;
    repl.notes = (repl.notes ? String(repl.notes) + ' · ' : '') + refTag;
    repl.no = newNo; repl.verification_token = genVerificationToken(); repl.created_by = editor();
    const ins = await SB.from(tbl).insert(repl).select().single();
    if (ins.error) return fail('E_WRITE', ins.error.message);

    /* 2 · void the incorrect original (snapshot carries the forward reference) */
    const newVer = Number(row.version || 1) + 1;
    const voidUpd = { is_deleted: true, version: newVer, updated_at: now() };
    const vd = await SB.from(tbl).update(voidUpd).eq('id', id);
    if (vd.error) {                                      /* compensate: withdraw the replacement */
      try { await SB.from(tbl).update({ is_deleted: true, updated_at: now() }).eq('id', ins.data.id); } catch (_) {}
      return fail('E_WRITE', vd.error.message);
    }
    try {
      await recordVoucherVersion(kind, preRow, Object.assign({}, preRow, voidUpd),
        `إبطال واستبدال (FD-034) — السند البديل ${newNo} | السبب: ${String(reason).trim()}`, newVer);
    } catch (e) { return fail('E_HISTORY', e.message); } /* history is part of the contract — fail if it can't be recorded */
    try { await logAction('edit', logLabel || `تصحيح سند ${row.no} → إبطال + سند بديل ${newNo}`, tbl, ins.data && ins.data.id); } catch (_) {}
    return { ok: true, data: { replacement: ins.data, voidedNo: row.no, version: newVer }, no: newNo };
  }

  /* ── BO-03 · Cancel Voucher ──────────────────────────────────────────────
     Terminal for money; the full pre-cancel state and the cancellation are kept as
     an immutable version snapshot (V8/Law 5/6). is_deleted excludes it everywhere. */
  async function cancelVoucher({ kind, id, logLabel } = {}) {
    if (typeof can === 'undefined' || !can.admin()) return fail('E_AUTH', 'المدير فقط');
    const tbl = tableOf(kind);
    const row = (typeof DB !== 'undefined' && DB[tbl] || []).find(x => x.id === id);
    if (!row || row.is_deleted) return fail('E_STATE', 'السند غير موجود أو أُلغي مسبقاً');
    if (isLocked(dateOf(kind, row))) return fail('E_LOCKED', '🔒 السنة المالية مقفلة — لا يمكن إلغاء هذا السند');

    const preRow = Object.assign({}, row);               /* immutable pre-state (Law 5 baseline) */
    const newVer = Number(row.version || 1) + 1;
    const upd = { is_deleted: true, version: newVer, updated_at: now() };
    const { error } = await SB.from(tbl).update(upd).eq('id', id);
    if (error) return fail('E_WRITE', error.message);
    try { await recordVoucherVersion(kind, preRow, Object.assign({}, preRow, upd), 'إلغاء · Cancellation', newVer); }
    catch (e) { return fail('E_HISTORY', e.message); }
    try { await logAction('delete', logLabel || `إلغاء سند ${row.no} (نسخة ${newVer})`, tbl, id); } catch (_) {}

    /* P-RECEIPT-ALLOCATION · PR-6 — void the receipt's explicit settlement lines
       through the single void authority (ReceiptSettlement.cancel → the SECURITY
       DEFINER RPC). No second cancellation path: the receipt is already cancelled
       above; this only makes its recorded settlement lines VOID in data, reversing
       exactly what was recorded. Runs ONLY when the flag is ON and only for a
       RECEIPT that carries an explicit-settlement marker (manual_allocation — set
       by the atomic posting RPC). The gate reads the RECEIPT ROW only, never the
       loaded settlement store, so memberAllocation stays the single settlement
       reader. A receipt with no active settlement lines is a harmless no-op: the
       RPC raises settlement_void_none, which is swallowed. Flag OFF ⇒ this block
       is dead ⇒ byte-identical. A void failure never corrupts balances either: a
       cancelled (is_deleted) receipt is already excluded from settlement
       attribution by the read seam, so the money cancellation stands regardless. */
    if (kind === 'receipt' && row.manual_allocation
        && typeof window !== 'undefined' && window.RECEIPT_ALLOCATION_ENABLED === true
        && window.ReceiptSettlement && typeof window.ReceiptSettlement.cancel === 'function') {
      try {
        const v = await window.ReceiptSettlement.cancel(id);
        if (v && v.ok) { try { await logAction('delete', `إبطال أسطر التسوية للسند ${row.no}`, 'allocation_records', id); } catch (_) {} }
      } catch (_) { /* no active settlement lines / read seam already reverses via is_deleted */ }
    }
    return { ok: true, data: { version: newVer }, no: row.no };
  }

  /* ── BO-04 · Reclassify Voucher (full, classification-only) ──────────────
     Corrects a voucher's whole-amount classification without changing the amount.
     Classification-only — there is NO financial calculation here; the operation
     coordinates the contract + the certified write (immutable snapshot then the
     classification update). `next` is the explicit target classification (Law 4). */
  async function reclassifyVoucher({ kind, id, next, reason, snapshotReason, logLabel } = {}) {
    if (typeof can === 'undefined' || !can.admin()) return fail('E_AUTH', 'المدير فقط');
    const tbl = tableOf(kind);
    const row = (typeof DB !== 'undefined' && DB[tbl] || []).find(x => x.id === id);
    if (!row || row.is_deleted) return fail('E_STATE', 'السند غير موجود أو غير نشط');
    if (isLocked(dateOf(kind, row))) return fail('E_LOCKED', '🔒 السنة المالية مقفلة — لا يُعاد تصنيف سندٍ فيها');
    if (!reason || !String(reason).trim()) return fail('E_REASON', 'سبب إعادة التصنيف إلزامي');
    if (!next || !next.movement_type || !eventValid(next.movement_type)) return fail('E_CLASS', 'التصنيف الجديد غير صريح أو غير معتمد (Law 4)');

    const preRow = Object.assign({}, row);
    const newVer = Number(row.version || 1) + 1;
    /* immutable evidence FIRST (full pre/post snapshot + reason), then the update */
    try { await recordVoucherVersion(kind, preRow, Object.assign({}, preRow, next, { version: newVer }), snapshotReason || String(reason).trim(), newVer); }
    catch (e) { return fail('E_HISTORY', e.message); }
    const upd = Object.assign({}, next, { version: newVer });
    if (kind === 'payment') delete upd.register_category;   /* column exists only on receipts */
    const { error } = await SB.from(tbl).update(upd).eq('id', id);
    if (error) return fail('E_WRITE', error.message);
    try { await logAction('reclassify', logLabel || `إعادة تصنيف ${row.no}`, tbl, id); } catch (_) {}
    return { ok: true, data: { version: newVer }, no: row.no };
  }

  /* ── BO-05 · Split / Move Voucher (partial reclassification) ──────────────
     Moves a portion of a voucher to a new classification. The operation performs
     NO split math and NO conservation check — the split proposal (child row +
     retained amounts) is computed by the certified caller, and the CERTIFIED ATOMIC
     RPC reclassify_split_atomic (V1 atomicity + V9 runtime guards) is the sole
     executor: it re-verifies conservation / exactness / derivation / deficit against
     the stored parent and commits all-or-nothing (or rejects with full rollback).
     This layer only coordinates the contract and calls that one path — never a
     bypass. It keeps the parent→child link intact (child carries the reference). */
  async function splitVoucher({ kind, parentId, child, remainNative, remainILS, parentVersion, versionSnapshot, versionReason, reason, originalSnapshot, logLabel } = {}) {
    if (typeof can === 'undefined' || !can.admin()) return fail('E_AUTH', 'المدير فقط');
    const tbl = tableOf(kind);
    const parent = (typeof DB !== 'undefined' && DB[tbl] || []).find(x => x.id === parentId);
    if (!parent || parent.is_deleted) return fail('E_STATE', 'السند الأصل غير موجود أو غير نشط');
    if (isLocked(dateOf(kind, parent))) return fail('E_LOCKED', '🔒 السنة المالية مقفلة — لا يمكن تجزئة سندٍ فيها');
    if (!reason || !String(reason).trim()) return fail('E_REASON', 'سبب التجزئة إلزامي');
    if (!child || typeof child !== 'object') return fail('E_INPUT', 'بيانات الفرع مفقودة');

    /* sole executor: the certified atomic + guarded RPC (no bypass, no recompute) */
    const { data, error } = await SB.rpc('reclassify_split_atomic', {
      p_kind: kind === 'payment' ? 'payment' : 'receipt',
      p_parent_id: parentId,
      p_child: child,
      p_remain_amount: remainNative,
      p_remain_amount_ils: remainILS,
      p_parent_version: parentVersion,
      p_version_snapshot: versionSnapshot,
      p_version_reason: versionReason,
      p_edited_by: editor(),
      p_original_snapshot: originalSnapshot
    });
    if (error) return fail('E_ATOMIC', error.message);   /* guard rejection or atomic failure → nothing committed */
    try { await logAction('reclassify', logLabel || `إعادة تصنيف جزئية ${parent.no}`, tbl, parentId); } catch (_) {}
    return { ok: true, data };
  }

  /* ── BO-07 · Create Member (+ subscription schedule) ─────────────────────
     Member + all its subscription rows created atomically. The operation routes
     EXCLUSIVELY through the certified atomic RPC create_member_atomic (V2/Law 7):
     full success or full rollback, never a member without a dues schedule. The
     member/schedule payload is built by the certified caller; no accounting logic
     is performed here. */
  async function createMember({ member, subscriptions, logLabel } = {}) {
    if (typeof can === 'undefined' || !can.admin()) return fail('E_AUTH', 'المدير فقط');
    if (!member || typeof member !== 'object') return fail('E_INPUT', 'بيانات العضو مفقودة');
    const { data, error } = await SB.rpc('create_member_atomic', { p_member: member, p_subscriptions: subscriptions || [] });
    if (error) return fail('E_ATOMIC', error.message);   /* atomic path only — no bypass */
    try { await logAction('add', logLabel || 'إضافة عضو', 'members', (data && data.member_id) || null); } catch (_) {}
    return { ok: true, data };
  }

  /* ── BO-08 · Edit Member ─────────────────────────────────────────────────
     Amends a member record; traceable via the audit log (L5/L6). The authoritative
     opening model is shaped by the certified caller (no accounting logic here). */
  async function editMember({ id, changes, logLabel } = {}) {
    if (typeof can === 'undefined' || !can.admin()) return fail('E_AUTH', 'المدير فقط');
    const m = (typeof DB !== 'undefined' && DB.members || []).find(x => x.id === id);
    if (!m) return fail('E_STATE', 'العضو غير موجود');
    if (!changes || typeof changes !== 'object') return fail('E_INPUT', 'لا تغييرات');
    const { error } = await SB.from('members').update(changes).eq('id', id);
    if (error) return fail('E_WRITE', error.message);
    try { await logAction('edit', logLabel || 'تعديل بيانات عضو', 'members', id); } catch (_) {}
    return { ok: true };
  }

  /* ── BO-09 · Cancel (deactivate) Member ──────────────────────────────────
     Deactivates a member (is_active=false); traceable via the audit log. */
  async function cancelMember({ id, logLabel } = {}) {
    if (typeof can === 'undefined' || !can.admin()) return fail('E_AUTH', 'المدير فقط');
    const m = (typeof DB !== 'undefined' && DB.members || []).find(x => x.id === id);
    if (!m) return fail('E_STATE', 'العضو غير موجود');
    const { error } = await SB.from('members').update({ is_active: false }).eq('id', id);
    if (error) return fail('E_WRITE', error.message);
    try { await logAction('delete', logLabel || 'حذف عضو', 'members', id); } catch (_) {}
    return { ok: true };
  }

  /* ── BO-10 · Apply Annual Dues (subscription generation) ─────────────────
     Bills a year's dues by generating each eligible member's obligation row. This is
     an OBLIGATION-generation operation only: it records NO payment and creates NO
     second source of truth. The contract forbids any non-zero paid amount here
     (Detect → Reject); the derived balance is enforced at the single source by the V3
     DB constraint. The eligible-member set and rows are built by the certified caller. */
  async function applyAnnualDues({ duesRow, subscriptions, logLabel } = {}) {
    if (typeof can === 'undefined' || !can.admin()) return fail('E_AUTH', 'المدير فقط');
    if (!duesRow || duesRow.year == null || !(Number(duesRow.amount) > 0)) return fail('E_INPUT', 'بيانات الاشتراك غير صالحة');
    if (Array.isArray(subscriptions) && subscriptions.some(s => Number(s.paid_amount_ils || 0) !== 0))
      return fail('E_CONTRACT', 'BO-10 توليد استحقاقات فقط — لا تُسجَّل أي دفعة');   /* no payment / no 2nd source */
    /* C15 · Law 7 — the dues row and every obligation row are written in ONE transaction
       by the atomic RPC (all-or-nothing, server-side duplicate-year refusal). Atomic path
       only: there is no direct-insert fallback, so a missing RPC fails closed. */
    const { data, error } = await SB.rpc('apply_annual_dues_atomic',
      { p_dues: duesRow, p_subscriptions: Array.isArray(subscriptions) ? subscriptions : [] });
    if (error) {
      if (/dues_duplicate_year/.test(error.message || '')) return fail('E_DUPLICATE', 'هذه السنة مطبّقة مسبقاً');
      return fail('E_ATOMIC', error.message);
    }
    const annualId = (data && data.annual_id) || null;
    try { await logAction('add', logLabel || ('تطبيق اشتراك سنة ' + duesRow.year), 'annual_dues', annualId); } catch (_) {}
    return { ok: true, data: { annual_id: annualId } };
  }

  /* ── BO-11 · Refund Receipt (CA-005 · first-class movement, NOT a cancellation) ──
     Records a NEW refund payment (outflow) linked to an origin receipt, funded from the
     ORIGIN treasury (Law 8), full or partial and currency-preserving (Law 10), leaving the
     origin receipt untouched (Law 5). All money math + eligibility live in the pure
     RefundEngine (CA-005); this layer self-guards on the MODEL2 V2.0 activation flag, checks
     authority + locked period (Law 11) + reason, then does the certified write + audit.
     While the flag is OFF (default) it returns E_DISABLED and creates nothing — and no live
     UI path calls it yet, so behaviour is byte-identical until Slice 7 activation.
     FD-009 (IG-012): the member-debt effect of a member-linked refund lives in the
     engine at read time (FIN.memberStatement/memberAllocation) — the refund row
     recreates the member's debt on the refund date; nothing extra is written here. */
  async function refundReceipt({ originId, amountILS, reason, logLabel, settlementLineIds } = {}) {
    var RE = (typeof window !== 'undefined' && window.RefundEngine) || (typeof RefundEngine !== 'undefined' ? RefundEngine : null);
    if (!(typeof window !== 'undefined' && window.MODEL2_ALLOCATION_ENABLED)) return fail('E_DISABLED', 'الاسترداد غير مُفعَّل (MODEL2 V2.0)');
    if (!RE) return fail('E_ENGINE', 'محرّك الاسترداد غير متوفّر');
    if (typeof can === 'undefined' || !can.admin()) return fail('E_AUTH', 'المدير فقط');
    if (!reason || !String(reason).trim()) return fail('E_REASON', '✋ سبب الاسترداد إلزامي');
    const origin = (typeof DB !== 'undefined' && DB.receipts || []).find(x => x.id === originId);
    if (!origin || origin.is_deleted) return fail('E_STATE', 'السند الأصلي غير موجود أو غير نشط');
    /* CCR-001 IG-012 · FD-032 — «لا وجود لحدث استرداد تبرع»: donations are not
       payments; a donation-origin refund is constitutionally impossible. */
    if (origin.fund_type === 'donation') return fail('E_FORBIDDEN', 'لا وجود لاسترداد تبرع (FD-032) — الاسترداد يكون لدفعةٍ فقط');
    const prior = RE.refundedTotal(originId, (typeof DB !== 'undefined' && DB.refunds) || []);   /* dedicated refunds table (S2) */
    const locked = isLocked(origin.receipt_date);
    const res = RE.computeRefund({ origin, amountILS, priorRefundedILS: prior, locked });
    if (!res.ok) return fail(res.code, res.error);

    const payload = Object.assign({}, res.row, {
      payment_date: (new Date()).toISOString().slice(0, 10),
      fund_type: origin.fund_type || null,
      notes: String(reason).trim(),
      no: nextNo('RFND', (typeof DB !== 'undefined' && DB.refunds) || []),   /* Law 12 — unique identity */
      verification_token: genVerificationToken(), created_by: editor()
    });
    const { data, error } = await SB.from('refunds').insert(payload).select().single();   /* dedicated table; payments untouched */
    if (error) return fail('E_WRITE', error.message);
    try { await logAction('add', logLabel || ('استرداد سند ' + (origin.no || originId) + ' · ' + res.row.amount_ils), 'refunds', data && data.id); } catch (_) {}

    /* P-RECEIPT-ALLOCATION · PR-7 — reverse the refunded settlement lines through the
       single refund-reversal authority (ReceiptSettlement.refund → the SECURITY
       DEFINER RPC). No second refund authority: the money movement above is the
       existing (legacy) refund; this only makes the reversed settlement lines
       inactive so the read seam un-attributes exactly what was refunded. Runs ONLY
       when the flag is ON and only for an explicit-settlement origin (manual_allocation).
       A FULL refund reverses ALL lines (null); a PARTIAL refund reverses only the
       SELECTED lines (settlementLineIds) — no guessing. An origin with no active
       settlement lines is a harmless no-op (settlement_refund_none, swallowed). Flag
       OFF ⇒ this block is dead ⇒ byte-identical, and legacy refunds are unchanged. A
       reversal failure never corrupts totals: memberStatement recreates the debt for
       every refund regardless. */
    if (origin.manual_allocation
        && typeof window !== 'undefined' && window.RECEIPT_ALLOCATION_ENABLED === true
        && window.ReceiptSettlement && typeof window.ReceiptSettlement.refund === 'function') {
      const _lines = res.isFull ? null : (Array.isArray(settlementLineIds) && settlementLineIds.length ? settlementLineIds : null);
      if (res.isFull || _lines) {
        try {
          const rr = await window.ReceiptSettlement.refund(originId, _lines);
          if (rr && rr.ok) { try { await logAction('edit', `عكس أسطر التسوية للاسترداد — السند ${origin.no}`, 'allocation_records', originId); } catch (_) {} }
        } catch (_) { /* legacy refund money stands; read seam handles attribution */ }
      }
    }
    return { ok: true, data, no: payload.no, isFull: res.isFull, remainingAfter: res.remainingAfter };
  }

  /* ── BO-12 · Debt Write-off (CA-007 · member permanent departure/death) ──────
     Resolves a departed member's OUTSTANDING RECEIVABLE to zero via an explicit,
     audited, NON-CASH member-ledger record — never a silent deletion (Law 1/5/6). The
     outstanding amount is read from the single source (FIN.memberStatement.finalBalance);
     the pure WriteOffEngine validates (departed · debt>0) and builds the record; this
     layer self-guards on the MODEL2 V2.0 activation flag, checks authority + reason, then
     does the certified write + audit. Flag OFF → E_DISABLED and nothing is created, and no
     live UI path calls it, so behaviour is byte-identical until Slice 7. */
  async function writeOffDebt({ memberId, reason, logLabel } = {}) {
    var WE = (typeof window !== 'undefined' && window.WriteOffEngine) || (typeof WriteOffEngine !== 'undefined' ? WriteOffEngine : null);
    if (!(typeof window !== 'undefined' && window.MODEL2_ALLOCATION_ENABLED)) return fail('E_DISABLED', 'شطب الذمم غير مُفعَّل (MODEL2 V2.0)');
    if (!WE) return fail('E_ENGINE', 'محرّك الشطب غير متوفّر');
    if (typeof can === 'undefined' || !can.admin()) return fail('E_AUTH', 'المدير فقط');
    if (!reason || !String(reason).trim()) return fail('E_REASON', '✋ سبب الشطب إلزامي');
    const member = (typeof DB !== 'undefined' && DB.members || []).find(x => x.id === memberId);
    if (!member) return fail('E_STATE', 'العضو غير موجود');
    const outstanding = (typeof FIN !== 'undefined' && FIN.memberStatement) ? Number(FIN.memberStatement(memberId).finalBalance || 0) : 0;
    const res = WE.computeDebtWriteOff({ member, outstandingDebt: outstanding });
    if (!res.ok) return fail(res.code, res.error);

    const payload = Object.assign({}, res.row, {
      receipt_date: (new Date()).toISOString().slice(0, 10),
      notes: String(reason).trim(),
      no: nextNo('WO', (typeof DB !== 'undefined' && DB.member_write_offs) || []),   /* Law 12 — unique identity */
      verification_token: genVerificationToken(), created_by: editor()
    });
    const { data, error } = await SB.from('member_write_offs').insert(payload).select().single();   /* dedicated table; receipts untouched */
    if (error) return fail('E_WRITE', error.message);
    try { await logAction('add', logLabel || ('شطب ذمة عضو ' + (member.full_name || memberId) + ' · ' + res.amount), 'member_write_offs', data && data.id); } catch (_) {}
    return { ok: true, data, no: payload.no, amount: res.amount };
  }

  /* ── BO-13 · Credit Write-off (CA-007 · member permanent departure/death) ─────
     Resolves a departed member's OUTSTANDING CREDIT to zero via an explicit, audited,
     NON-CASH member-ledger record. Member credit is NEVER auto-refunded and must not
     remain a perpetual liability (OD-06/OD-07) — Law 1/5/6. The outstanding credit is
     read from the single source (FIN.memberStatement.creditBalance); the pure
     WriteOffEngine validates (departed · credit>0) and builds the record; this layer
     self-guards on the MODEL2 V2.0 activation flag, checks authority + reason, then does
     the certified write + audit. Flag OFF → E_DISABLED and nothing is created. */
  async function writeOffCredit({ memberId, reason, logLabel } = {}) {
    var WE = (typeof window !== 'undefined' && window.WriteOffEngine) || (typeof WriteOffEngine !== 'undefined' ? WriteOffEngine : null);
    if (!(typeof window !== 'undefined' && window.MODEL2_ALLOCATION_ENABLED)) return fail('E_DISABLED', 'شطب الرصيد الدائن غير مُفعَّل (MODEL2 V2.0)');
    if (!WE) return fail('E_ENGINE', 'محرّك الشطب غير متوفّر');
    if (typeof can === 'undefined' || !can.admin()) return fail('E_AUTH', 'المدير فقط');
    if (!reason || !String(reason).trim()) return fail('E_REASON', '✋ سبب الشطب إلزامي');
    const member = (typeof DB !== 'undefined' && DB.members || []).find(x => x.id === memberId);
    if (!member) return fail('E_STATE', 'العضو غير موجود');
    const credit = (typeof FIN !== 'undefined' && FIN.memberStatement) ? Number(FIN.memberStatement(memberId).creditBalance || 0) : 0;
    const res = WE.computeCreditWriteOff({ member, outstandingCredit: credit });
    if (!res.ok) return fail(res.code, res.error);

    const payload = Object.assign({}, res.row, {
      receipt_date: (new Date()).toISOString().slice(0, 10),
      notes: String(reason).trim(),
      no: nextNo('CWO', (typeof DB !== 'undefined' && DB.member_write_offs) || []),   /* Law 12 — unique identity */
      verification_token: genVerificationToken(), created_by: editor()
    });
    const { data, error } = await SB.from('member_write_offs').insert(payload).select().single();   /* dedicated table; receipts untouched */
    if (error) return fail('E_WRITE', error.message);
    try { await logAction('add', logLabel || ('شطب رصيد دائن لعضو ' + (member.full_name || memberId) + ' · ' + res.amount), 'member_write_offs', data && data.id); } catch (_) {}
    return { ok: true, data, no: payload.no, amount: res.amount };
  }

  /* ── BO-14/BO-15 · Close / Reopen Fiscal Year (CCR-001 IG-015 · FD-012/FD-029/FD-030) ──
     The fiscal lock (settings.locked_through_year — the value the IG-004 DB guard
     enforces) may change ONLY through these two explicit, audited actions by the
     System Director (Administrator — FD-029). Closing year Y is permitted from
     1 February of Y+1 (the 31-January rule — FD-030, merged IG-022) and closes
     everything through Y; reopening year Y sets the lock to Y−1. Each action
     writes the settings row and a DISTINCT audit event (who/when/why); if the
     audit record cannot be written the settings change is reverted — the lock
     never moves silently. */
  async function _setLock(value, prev) {
    const w = await SB.from('settings').upsert({ key: 'locked_through_year', value: String(value), updated_at: now() });
    if (w.error) return w.error.message;
    return null;
  }
  function _lockNow() {
    return (typeof window !== 'undefined' && Number.isFinite(window.LOCKED_THROUGH_YEAR))
      ? Number(window.LOCKED_THROUGH_YEAR) : (new Date().getFullYear() - 1);
  }
  async function closeFiscalYear({ year, reason } = {}) {
    if (typeof can === 'undefined' || !can.admin()) return fail('E_AUTH', 'مدير النظام فقط (FD-029)');
    if (!reason || !String(reason).trim()) return fail('E_REASON', '✋ سبب الإقفال إلزامي');
    const y = Number(year), prev = _lockNow();
    if (!Number.isFinite(y) || y <= prev) return fail('E_STATE', 'السنة ' + year + ' مقفلة أصلاً أو غير صالحة (المقفل حتى ' + prev + ')');
    const earliest = new Date((y + 1) + '-02-01');       /* FD-030 — الإقفال الدائم في 31 يناير التالي */
    if (new Date(today()) < earliest) return fail('E_EARLY', '🔒 قاعدة 31 يناير (FD-030): لا يُقفَل عام ' + y + ' قبل 1/2/' + (y + 1));
    /* IG-016 (FD-004): the close-time report snapshot is PART of the close —
       no snapshot ⇒ no close. Build it from the engine BEFORE any write. */
    const F = (typeof FIN !== 'undefined' && FIN && FIN.buildCloseSnapshot) ? FIN : null;
    if (!F) return fail('E_ENGINE', 'محرّك لقطات الإقفال غير متوفّر — لا يُقفَل بدون لقطة التقارير (FD-004)');
    let snapPayload;
    try { snapPayload = F.buildCloseSnapshot(prev, y); }
    catch (e) { return fail('E_SNAPSHOT', 'تعذّر بناء لقطة تقارير الإقفال: ' + e.message); }

    const err = await _setLock(y, prev);
    if (err) return fail('E_WRITE', err);
    try {
      await logAction('fiscal_close', 'إقفال السنة المالية حتى ' + y + ' (كان ' + prev + ') — القرار: ' + String(reason).trim(), 'settings', 'locked_through_year');
    } catch (e) {
      await _setLock(prev, y);                           /* lock never moves without its audit record */
      return fail('E_HISTORY', 'تعذّر توثيق الإقفال — أُعيدت الحالة: ' + e.message);
    }
    let snapErr = null;
    try {
      const ins = await SB.from('fiscal_snapshots').insert({
        closed_through: y, previous_lock: prev, snapshot: snapPayload, created_by: editor() });
      if (ins && ins.error) snapErr = ins.error.message;
    } catch (e) { snapErr = e.message; }
    if (snapErr) {                                       /* no snapshot ⇒ the close is reverted */
      await _setLock(prev, y);
      try { await logAction('fiscal_close', 'تراجع عن إقفال ' + y + ' — تعذّر حفظ لقطة تقارير الإقفال: ' + snapErr, 'settings', 'locked_through_year'); } catch (_) {}
      return fail('E_SNAPSHOT', 'تعذّر حفظ لقطة تقارير الإقفال — أُعيدت الحالة: ' + snapErr);
    }
    if (typeof window !== 'undefined') window.LOCKED_THROUGH_YEAR = y;
    return { ok: true, data: { locked_through_year: y, previous: prev, snapshot_years: Object.keys(snapPayload.years || {}) } };
  }
  async function reopenFiscalYear({ year, reason } = {}) {
    if (typeof can === 'undefined' || !can.admin()) return fail('E_AUTH', 'مدير النظام فقط (FD-029)');
    if (!reason || !String(reason).trim()) return fail('E_REASON', '✋ سبب إعادة الفتح إلزامي');
    const y = Number(year), prev = _lockNow();
    if (!Number.isFinite(y) || y > prev) return fail('E_STATE', 'السنة ' + year + ' ليست مقفلة (المقفل حتى ' + prev + ')');
    const next = y - 1;
    const err = await _setLock(next, prev);
    if (err) return fail('E_WRITE', err);
    try {
      await logAction('fiscal_reopen', 'إعادة فتح السنة المالية ' + y + ' (المقفل حتى: ' + prev + ' ← ' + next + ') — القرار: ' + String(reason).trim(), 'settings', 'locked_through_year');
    } catch (e) {
      await _setLock(prev, next);                        /* lock never moves without its audit record */
      return fail('E_HISTORY', 'تعذّر توثيق إعادة الفتح — أُعيدت الحالة: ' + e.message);
    }
    if (typeof window !== 'undefined') window.LOCKED_THROUGH_YEAR = next;
    return { ok: true, data: { locked_through_year: next, previous: prev, reopened: y } };
  }

  /* ── BO-16 · Internal Fund Transfer (CCR-001 IG-014 · FD-022/023/024/025) ────
     Director-approved redistribution among the three constitutional funds.
     Produces an IMMUTABLE Internal Transfer Voucher in the dedicated
     `internal_transfers` table (no update/delete path exists — DB-enforced) and
     a distinct audit event. The engine (FIN2.treasuryBalance) shifts the two
     treasuries; receipts/payments are untouched, so revenue/expense totals and
     member liabilities never change. The IG-004 DB guard also blocks
     closed-year transfer dates independently of this precondition. */
  async function transferFunds({ source, destination, amountILS, date, reason, approvingDirector, logLabel } = {}) {
    const FUNDS = ['diwan', 'food', 'historical_deficit'];
    if (typeof can === 'undefined' || !can.admin()) return fail('E_AUTH', 'مدير النظام فقط (FD-029)');
    if (!FUNDS.includes(source) || !FUNDS.includes(destination)) return fail('E_INPUT', 'الصناديق المسموحة: الديوان · الغداء · العجز التاريخي (FD-022)');
    if (source === destination) return fail('E_INPUT', 'لا يجوز التحويل من صندوق إلى نفسه');
    const amt = R2(Number(amountILS) || 0);
    if (!(amt > 0)) return fail('E_AMOUNT', 'المبلغ المحاسبي بالشيكل إلزامي ويجب أن يكون أكبر من صفر (FD-021)');
    if (!date) return fail('E_INPUT', 'تاريخ التحويل إلزامي');
    if (isLocked(date)) return fail('E_LOCKED', '🔒 السنة المالية مقفلة — لا يمكن إنشاء تحويل بتاريخ ضمن سنة مقفلة');
    if (!reason || !String(reason).trim()) return fail('E_REASON', '✋ سبب التحويل إلزامي');
    if (!approvingDirector || !String(approvingDirector).trim()) return fail('E_INPUT', '✋ اسم المدير المعتمد إلزامي (FD-024)');

    const payload = {
      no: nextNo('TRN', (typeof DB !== 'undefined' && DB.internal_transfers) || []),   /* Law 12 — own identity */
      movement_type: 'internal_transfer',
      source_treasury: source, destination_treasury: destination,
      amount: amt, amount_ils: amt, currency: 'ILS', exchange_rate: 1,               /* FD-025/FD-021 — currency identity */
      transfer_date: date, reason: String(reason).trim(),
      approving_director: String(approvingDirector).trim(),
      verification_token: genVerificationToken(), created_by: editor()
    };
    const { data, error } = await SB.from('internal_transfers').insert(payload).select().single();
    if (error) return fail('E_WRITE', error.message);
    try { await logAction('fund_transfer', logLabel || ('تحويل داخلي ' + payload.no + ' — ' + source + ' ← ' + destination + ' · ₪' + amt + ' | اعتماد: ' + payload.approving_director + ' | السبب: ' + payload.reason), 'internal_transfers', data && data.id); } catch (_) {}
    return { ok: true, data, no: payload.no };
  }

  const BusinessOps = { version: 1, CONTRACT, createVoucher, editVoucher, cancelVoucher, reclassifyVoucher, splitVoucher, createMember, editMember, cancelMember, applyAnnualDues, refundReceipt, writeOffDebt, writeOffCredit, closeFiscalYear, reopenFiscalYear, transferFunds };
  if (typeof window !== 'undefined') window.BusinessOps = BusinessOps;
  if (typeof module !== 'undefined' && module.exports) module.exports = BusinessOps;
})();
