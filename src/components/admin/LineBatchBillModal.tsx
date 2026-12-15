import React, { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  Send,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Users,
  MessageCircle,
  Loader2,
  Link2,
  Check,
} from 'lucide-react';
import { PropertyProfile, Tenant, UtilityBill } from '../../types';
import { formatCurrency, formatDateThai } from '../../utils/formatters';
import {
  getBillDueStatus,
  getStoredLineContacts,
  getStoredLineToken,
  LineContact,
  resolveBillLineRecipient,
  saveLineContact,
  sendLineBillReminder,
  syncLineContacts,
} from '../../lib/lineService';

interface LineBatchBillModalProps {
  isOpen: boolean;
  onClose: () => void;
  bills: UtilityBill[];
  property: PropertyProfile;
  tenants?: Tenant[];
  initialMonthFilter?: string;
  initialScope?: 'due' | 'unpaid';
  onOpenSingleLineModal?: (bill: UtilityBill) => void;
}

type SendRowState = {
  status: 'idle' | 'sending' | 'success' | 'error';
  message?: string;
};

export const LineBatchBillModal: React.FC<LineBatchBillModalProps> = ({
  isOpen,
  onClose,
  bills,
  property,
  tenants = [],
  initialMonthFilter = 'all',
  initialScope = 'unpaid',
  onOpenSingleLineModal,
}) => {
  const [contacts, setContacts] = useState<LineContact[]>(() => getStoredLineContacts());
  const [isSyncingContacts, setIsSyncingContacts] = useState(false);
  const [scopeFilter, setScopeFilter] = useState<'due' | 'unpaid'>(initialScope);
  const [monthFilter, setMonthFilter] = useState<string>(initialMonthFilter);
  const [customNote, setCustomNote] = useState('');
  const [selectedBillIds, setSelectedBillIds] = useState<Record<string, boolean>>({});
  const [rowStates, setRowStates] = useState<Record<string, SendRowState>>({});
  const [isSending, setIsSending] = useState(false);
  const [bindingBillId, setBindingBillId] = useState<string | null>(null);
  const [batchSummary, setBatchSummary] = useState<{ sent: number; failed: number } | null>(null);

  const availableMonths = useMemo(() => {
    const months = Array.from(new Set(bills.map((b) => b.monthYear).filter(Boolean)));
    return months.sort().reverse();
  }, [bills]);

  // Refresh contacts and reset state when opened
  useEffect(() => {
    if (!isOpen) return;
    setScopeFilter(initialScope);
    setMonthFilter(initialMonthFilter);
    setRowStates({});
    setBatchSummary(null);

    let active = true;
    setIsSyncingContacts(true);
    syncLineContacts(true)
      .then((res) => {
        if (active) setContacts(res.contacts);
      })
      .finally(() => {
        if (active) setIsSyncingContacts(false);
      });

    const onUpdated = () => {
      syncLineContacts(false).then((res) => {
        if (active) setContacts(res.contacts);
      });
    };
    window.addEventListener('stayflow:line-contacts-updated', onUpdated);
    return () => {
      active = false;
      window.removeEventListener('stayflow:line-contacts-updated', onUpdated);
    };
  }, [isOpen, initialMonthFilter, initialScope]);

  const targetBills = useMemo(() => {
    return bills
      .filter((b) => {
        if (b.paymentStatus === 'paid') return false;
        if (monthFilter !== 'all' && b.monthYear !== monthFilter) return false;
        if (scopeFilter === 'due') {
          const due = getBillDueStatus(b, 3);
          return due.isDue || due.isDueSoon;
        }
        return true;
      })
      .sort((a, b) => a.roomNumber.localeCompare(b.roomNumber, 'th', { numeric: true }));
  }, [bills, monthFilter, scopeFilter]);

  const resolvedRows = useMemo(() => {
    return targetBills.map((bill) => {
      const recipient = resolveBillLineRecipient(bill, contacts, tenants);
      return {
        bill,
        recipientUserId: recipient.userId,
        recipientContact: recipient.contact,
        recipientSource: recipient.source,
      };
    });
  }, [targetBills, contacts, tenants]);

  // Auto-select all bills that have a valid mapped LINE recipient when filter/contacts change
  useEffect(() => {
    if (!isOpen) return;
    setSelectedBillIds((prev) => {
      const next: Record<string, boolean> = {};
      for (const row of resolvedRows) {
        if (row.recipientUserId) {
          next[row.bill.id] = prev[row.bill.id] !== undefined ? prev[row.bill.id] : true;
        } else {
          next[row.bill.id] = false;
        }
      }
      return next;
    });
  }, [isOpen, resolvedRows]);

  if (!isOpen) return null;

  const mappedRows = resolvedRows.filter((r) => Boolean(r.recipientUserId));
  const unmappedRows = resolvedRows.filter((r) => !r.recipientUserId);
  const selectedRows = mappedRows.filter((r) => selectedBillIds[r.bill.id]);
  const selectedTotalAmount = selectedRows.reduce(
    (sum, r) => sum + Math.max(0, r.bill.grandTotal - (r.bill.paidAmount || 0)),
    0
  );

  const handleRefreshContacts = async () => {
    setIsSyncingContacts(true);
    try {
      const res = await syncLineContacts(true);
      setContacts(res.contacts);
    } finally {
      setIsSyncingContacts(false);
    }
  };

  const handleBindContactToRoom = async (bill: UtilityBill, userId: string) => {
    if (!userId) return;
    setBindingBillId(bill.id);
    try {
      const contactObj = contacts.find((c) => c.userId === userId);
      const res = await saveLineContact(
        userId,
        bill.roomNumber,
        bill.tenantName,
        getStoredLineToken(),
        contactObj?.displayName
      );
      try {
        localStorage.setItem(`line_uid_${bill.roomNumber}`, userId);
      } catch {
        // Ignore storage error
      }
      if (res.success && res.contact) {
        setContacts((prev) => [res.contact!, ...prev.filter((c) => c.userId !== res.contact!.userId)]);
      } else {
        const refreshed = await syncLineContacts(false);
        setContacts(refreshed.contacts);
      }
      setSelectedBillIds((prev) => ({ ...prev, [bill.id]: true }));
    } finally {
      setBindingBillId(null);
    }
  };

  const handleToggleAllMapped = () => {
    const allSelected = mappedRows.length > 0 && mappedRows.every((r) => selectedBillIds[r.bill.id]);
    const next: Record<string, boolean> = { ...selectedBillIds };
    for (const r of mappedRows) {
      next[r.bill.id] = !allSelected;
    }
    setSelectedBillIds(next);
  };

  const handleBatchSend = async () => {
    if (selectedRows.length === 0 || isSending) return;
    setIsSending(true);
    setBatchSummary(null);

    const token = getStoredLineToken();
    const initialStates: Record<string, SendRowState> = {};
    for (const r of selectedRows) {
      initialStates[r.bill.id] = { status: 'idle' };
    }
    setRowStates(initialStates);

    let sent = 0;
    let failed = 0;

    for (const r of selectedRows) {
      if (!r.recipientUserId) continue;
      setRowStates((prev) => ({
        ...prev,
        [r.bill.id]: { status: 'sending' },
      }));

      try {
        const res = await sendLineBillReminder(r.bill, property, {
          targetUserId: r.recipientUserId,
          customNote: customNote.trim() || undefined,
          token,
        });
        if (res.success) {
          sent += 1;
          setRowStates((prev) => ({
            ...prev,
            [r.bill.id]: { status: 'success', message: 'ส่งสำเร็จ' },
          }));
        } else {
          failed += 1;
          setRowStates((prev) => ({
            ...prev,
            [r.bill.id]: { status: 'error', message: res.error || 'ส่งไม่สำเร็จ' },
          }));
        }
      } catch (err: any) {
        failed += 1;
        setRowStates((prev) => ({
          ...prev,
          [r.bill.id]: { status: 'error', message: err?.message || 'เชื่อมต่อไม่สำเร็จ' },
        }));
      }

      // Brief spacing between LINE push calls
      await new Promise((resolve) => setTimeout(resolve, 120));
    }

    setBatchSummary({ sent, failed });
    setIsSending(false);
  };

  const progressProcessed = Object.values(rowStates).filter(
    (s: SendRowState) => s.status === 'success' || s.status === 'error'
  ).length;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/75 backdrop-blur-xs overflow-hidden">
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 8 }}
          transition={{ duration: 0.16 }}
          className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]"
        >
          {/* Header */}
          <div className="bg-slate-900 px-5 sm:px-6 py-4 text-white flex items-center justify-between border-b border-slate-800 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#06C755] flex items-center justify-center shrink-0">
                <Send className="w-5 h-5 text-white" />
              </div>
              <div className="min-w-0">
                <h3 className="font-bold text-base sm:text-lg text-white truncate">
                  ส่งบิล LINE รายห้องแบบรวดเดียว
                </h3>
                <p className="text-xs text-slate-300 truncate">
                  ส่งการ์ดบิลพร้อม PromptPay QR เฉพาะตัวตรงถึง LINE ผู้เช่าแต่ละห้อง
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              disabled={isSending}
              className="p-2 hover:bg-slate-800 rounded-xl text-slate-400 hover:text-white transition-colors cursor-pointer disabled:opacity-40"
              aria-label="ปิดหน้าต่าง"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Filter & Contact Sync Toolbar */}
          <div className="px-5 sm:px-6 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Scope segmented control */}
              <div className="flex items-center bg-slate-200/70 p-1 rounded-xl text-xs">
                <button
                  type="button"
                  disabled={isSending}
                  onClick={() => setScopeFilter('unpaid')}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    scopeFilter === 'unpaid'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  บิลค้างชำระทั้งหมด
                </button>
                <button
                  type="button"
                  disabled={isSending}
                  onClick={() => setScopeFilter('due')}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    scopeFilter === 'due'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  เฉพาะใกล้/เกินกำหนด
                </button>
              </div>

              {/* Month filter */}
              <select
                value={monthFilter}
                disabled={isSending}
                onChange={(e) => setMonthFilter(e.target.value)}
                className="bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-800 outline-none cursor-pointer"
              >
                <option value="all">ทุกรอบเดือน</option>
                {availableMonths.map((m) => (
                  <option key={m} value={m}>
                    รอบบิล {m}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-3 text-xs text-slate-600">
              <span className="tabular-nums">
                พร้อมส่ง <strong className="text-emerald-700">{mappedRows.length}</strong> · ยังไม่ผูก{' '}
                <strong className="text-amber-700">{unmappedRows.length}</strong> ห้อง
              </span>
              <button
                type="button"
                onClick={handleRefreshContacts}
                disabled={isSyncingContacts || isSending}
                className="px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingContacts ? 'animate-spin' : ''}`} />
                <span>รีเฟรชรายชื่อ LINE</span>
              </button>
            </div>
          </div>

          {/* Body: Room Mapping Table */}
          <div className="p-5 sm:p-6 overflow-y-auto flex-1 space-y-4 bg-white">
            {/* Custom message input */}
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                ข้อความแจ้งเตือนเพิ่มเติมถึงทุกห้องที่เลือก (ถ้ามี)
              </label>
              <input
                type="text"
                value={customNote}
                disabled={isSending}
                onChange={(e) => setCustomNote(e.target.value)}
                placeholder="เช่น รบกวนโอนชำระและส่งสลิปในแชทนี้ภายในวันที่ 5 ของเดือนนะครับ"
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 text-xs text-slate-900 focus:bg-white focus:border-indigo-500 outline-none"
              />
            </div>

            {batchSummary && (
              <div
                className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
                  batchSummary.failed === 0
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold">
                  {batchSummary.failed === 0 ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                  )}
                  <span className="tabular-nums">
                    ส่งบิล LINE เสร็จสิ้น: สำเร็จ {batchSummary.sent} ห้อง
                    {batchSummary.failed > 0 ? ` · ไม่สำเร็จ ${batchSummary.failed} ห้อง` : ''}
                  </span>
                </div>
              </div>
            )}

            {resolvedRows.length === 0 ? (
              <div className="py-12 px-4 text-center border border-slate-200 rounded-2xl bg-slate-50/50 space-y-2">
                <div className="w-11 h-11 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                  <MessageCircle className="w-5 h-5" />
                </div>
                <p className="text-sm font-bold text-slate-800">ไม่พบบิลค้างชำระตามเงื่อนไขที่เลือก</p>
                <p className="text-xs text-slate-500">
                  ลองเปลี่ยนตัวกรองเป็น "บิลค้างชำระทั้งหมด" หรือ "ทุกรอบเดือน"
                </p>
              </div>
            ) : (
              <div className="border border-slate-200 rounded-2xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-3 px-3 w-10 text-center">
                          <input
                            type="checkbox"
                            checked={mappedRows.length > 0 && mappedRows.every((r) => selectedBillIds[r.bill.id])}
                            disabled={mappedRows.length === 0 || isSending}
                            onChange={handleToggleAllMapped}
                            className="w-4 h-4 accent-[#06C755] cursor-pointer"
                            aria-label="เลือกห้องที่ผูก LINE แล้วทั้งหมด"
                          />
                        </th>
                        <th className="py-3 px-3 font-semibold">ห้อง / ผู้เช่า</th>
                        <th className="py-3 px-3 font-semibold text-right">ยอดคงค้าง</th>
                        <th className="py-3 px-3 font-semibold">ผู้รับใน LINE</th>
                        <th className="py-3 px-3 font-semibold text-right">สถานะ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {resolvedRows.map(({ bill, recipientUserId, recipientContact }) => {
                        const isMapped = Boolean(recipientUserId);
                        const isChecked = Boolean(selectedBillIds[bill.id]);
                        const rowState = rowStates[bill.id];
                        const remaining = Math.max(0, bill.grandTotal - (bill.paidAmount || 0));

                        return (
                          <tr key={bill.id} className="hover:bg-slate-50/70 transition-colors">
                            <td className="py-3 px-3 text-center">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                disabled={!isMapped || isSending}
                                onChange={(e) =>
                                  setSelectedBillIds((prev) => ({
                                    ...prev,
                                    [bill.id]: e.target.checked,
                                  }))
                                }
                                className="w-4 h-4 accent-[#06C755] cursor-pointer disabled:opacity-30"
                                aria-label={`เลือกห้อง ${bill.roomNumber}`}
                              />
                            </td>

                            <td className="py-3 px-3">
                              <div className="flex items-center gap-2.5">
                                <span className="w-10 h-8 rounded-lg bg-slate-100 border border-slate-200 font-mono font-bold text-slate-900 flex items-center justify-center shrink-0">
                                  {bill.roomNumber}
                                </span>
                                <div className="min-w-0">
                                  <div className="font-semibold text-slate-900 truncate max-w-[160px]">
                                    {bill.tenantName}
                                  </div>
                                  <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                                    {bill.monthYear} · ครบกำหนด {formatDateThai(bill.dueDate)}
                                  </div>
                                </div>
                              </div>
                            </td>

                            <td className="py-3 px-3 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                              {formatCurrency(remaining)}
                            </td>

                            <td className="py-3 px-3">
                              {isMapped ? (
                                <div className="flex items-center gap-2 min-w-0">
                                  {recipientContact?.pictureUrl ? (
                                    <img
                                      src={recipientContact.pictureUrl}
                                      alt={recipientContact.displayName}
                                      referrerPolicy="no-referrer"
                                      className="w-7 h-7 rounded-full object-cover border border-slate-200 shrink-0"
                                    />
                                  ) : (
                                    <div className="w-7 h-7 rounded-full bg-emerald-100 text-emerald-700 font-bold flex items-center justify-center text-[11px] shrink-0">
                                      {(recipientContact?.displayName || 'L').slice(0, 1)}
                                    </div>
                                  )}
                                  <div className="min-w-0">
                                    <div className="font-semibold text-slate-900 truncate max-w-[170px]">
                                      {recipientContact?.displayName || 'ผู้รับ LINE ที่ผูกไว้'}
                                    </div>
                                    <div className="text-[10px] text-slate-400 font-mono truncate max-w-[170px]">
                                      {recipientUserId!.slice(0, 10)}...{recipientUserId!.slice(-6)}
                                    </div>
                                  </div>
                                </div>
                              ) : (
                                <div className="flex items-center gap-1.5">
                                  {contacts.length > 0 ? (
                                    <select
                                      defaultValue=""
                                      disabled={isSending || bindingBillId === bill.id}
                                      onChange={(e) => {
                                        if (e.target.value) {
                                          void handleBindContactToRoom(bill, e.target.value);
                                        }
                                      }}
                                      className="bg-amber-50 border border-amber-300 text-amber-900 rounded-lg px-2 py-1 text-[11px] font-semibold outline-none cursor-pointer max-w-[190px]"
                                    >
                                      <option value="" disabled>
                                        {bindingBillId === bill.id
                                          ? 'กำลังผูกห้อง...'
                                          : 'เลือกผู้ติดต่อ LINE ผูกห้องนี้...'}
                                      </option>
                                      {contacts.map((c) => (
                                        <option key={c.userId} value={c.userId}>
                                          {c.displayName}
                                          {c.roomNumber ? ` (ห้อง ${c.roomNumber})` : ''}
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <span className="text-[11px] text-amber-700 flex items-center gap-1">
                                      <Link2 className="w-3 h-3 shrink-0" />
                                      <span>ยังไม่มีผู้ติดต่อ LINE</span>
                                    </span>
                                  )}

                                  {onOpenSingleLineModal && (
                                    <button
                                      type="button"
                                      disabled={isSending}
                                      onClick={() => {
                                        onClose();
                                        onOpenSingleLineModal(bill);
                                      }}
                                      className="px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                                    >
                                      ตั้งค่า
                                    </button>
                                  )}
                                </div>
                              )}
                            </td>

                            <td className="py-3 px-3 text-right whitespace-nowrap">
                              {rowState?.status === 'sending' ? (
                                <span className="inline-flex items-center gap-1 text-indigo-700 font-semibold">
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  <span>กำลังส่ง...</span>
                                </span>
                              ) : rowState?.status === 'success' ? (
                                <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                                  <Check className="w-3.5 h-3.5" />
                                  <span>ส่งสำเร็จ</span>
                                </span>
                              ) : rowState?.status === 'error' ? (
                                <span
                                  className="inline-flex items-center gap-1 text-rose-600 font-semibold"
                                  title={rowState.message}
                                >
                                  <AlertCircle className="w-3.5 h-3.5" />
                                  <span className="max-w-[140px] truncate">{rowState.message || 'ส่งไม่สำเร็จ'}</span>
                                </span>
                              ) : isMapped ? (
                                <span className="text-slate-500">
                                  {isChecked ? 'พร้อมส่ง' : 'ข้าม'}
                                </span>
                              ) : (
                                <span className="text-amber-700">ยังไม่ผูก LINE</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {unmappedRows.length > 0 && (
              <p className="text-[11px] text-slate-500">
                หมายเหตุ: ห้องที่ยังไม่ผูก LINE สามารถเลือกชื่อผู้ติดต่อในตารางเพื่อผูกห้องได้ทันที หรือให้ผู้เช่าทักแชทบอทพร้อมพิมพ์เลขห้องพักของตน ระบบจะผูกให้อัตโนมัติ
              </p>
            )}
          </div>

          {/* Footer Action Bar */}
          <div className="px-5 sm:px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="text-xs text-slate-600 tabular-nums">
              {isSending ? (
                <span className="font-semibold text-indigo-700">
                  กำลังส่งบิล {progressProcessed} / {selectedRows.length} ห้อง...
                </span>
              ) : (
                <span>
                  เลือกส่ง <strong className="text-slate-900">{selectedRows.length}</strong> ห้อง · ยอดรวม{' '}
                  <strong className="font-mono text-slate-900">{formatCurrency(selectedTotalAmount)}</strong>
                </span>
              )}
            </div>

            <div className="flex items-center gap-2.5 ml-auto">
              <button
                type="button"
                onClick={onClose}
                disabled={isSending}
                className="px-4 py-2 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
              >
                ปิด
              </button>

              <button
                type="button"
                onClick={handleBatchSend}
                disabled={selectedRows.length === 0 || isSending}
                className="px-5 py-2.5 bg-[#06C755] hover:bg-[#05b34c] text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                {isSending ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>กำลังส่งรายห้อง...</span>
                  </>
                ) : (
                  <>
                    <Users className="w-4 h-4" />
                    <span>ส่งบิล LINE รายห้อง ({selectedRows.length} ห้อง)</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
