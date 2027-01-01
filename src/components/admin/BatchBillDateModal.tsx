import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, Check, CheckCircle2, Search, X } from 'lucide-react';
import { UtilityBill } from '../../types';
import { formatCurrency, formatDateThai } from '../../utils/formatters';

export type BillDateField = 'dueDate' | 'billingDate' | 'paidDate';

export interface BillDatePatchItem {
  billId: string;
  dueDate?: string;
  billingDate?: string;
  paidDate?: string;
}

interface BatchBillDateModalProps {
  isOpen: boolean;
  onClose: () => void;
  bills: UtilityBill[];
  onSaveDates: (items: BillDatePatchItem[]) => void;
  initialField?: BillDateField;
  initialMonthFilter?: string;
  initialSelectedIds?: string[];
  initialStatusFilter?: 'all' | 'unpaid' | 'paid';
  onSavedNotice?: (message: string) => void;
}

const toInputDate = (val?: string): string => {
  if (!val) return '';
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(val.trim());
  return match ? match[1] : '';
};

const addDaysIso = (days: number): string => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
};

const getNextMonthDayIso = (day: number): string => {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth() + 1, day);
  const y = next.getFullYear();
  const m = String(next.getMonth() + 1).padStart(2, '0');
  const d = String(next.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const getEndOfCurrentMonthIso = (): string => {
  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const y = end.getFullYear();
  const m = String(end.getMonth() + 1).padStart(2, '0');
  const d = String(end.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const getStartOfCurrentMonthIso = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}-01`;
};

export const BatchBillDateModal: React.FC<BatchBillDateModalProps> = ({
  isOpen,
  onClose,
  bills,
  onSaveDates,
  initialField = 'dueDate',
  initialMonthFilter = 'all',
  initialSelectedIds,
  initialStatusFilter = 'all',
  onSavedNotice,
}) => {
  const [targetField, setTargetField] = useState<BillDateField>(initialField);
  const [commonDate, setCommonDate] = useState<string>(() => addDaysIso(10));
  const [syncSameDate, setSyncSameDate] = useState<boolean>(true);
  const [monthFilter, setMonthFilter] = useState<string>(initialMonthFilter);
  const [statusFilter, setStatusFilter] = useState<'all' | 'unpaid' | 'paid'>(initialStatusFilter);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [rowDateOverrides, setRowDateOverrides] = useState<Record<string, string>>({});

  const availableMonths = useMemo(() => {
    const months = Array.from(new Set(bills.map((b) => b.monthYear).filter(Boolean)));
    return months.sort().reverse();
  }, [bills]);

  // Reset modal state on open
  useEffect(() => {
    if (!isOpen) return;
    setTargetField(initialField);
    setMonthFilter(initialMonthFilter);
    setStatusFilter(initialStatusFilter);
    setSearchQuery('');
    setSyncSameDate(true);
    setRowDateOverrides({});

    const defaultDate =
      initialField === 'dueDate'
        ? (() => {
            const firstMatch = bills.find((b) =>
              initialMonthFilter === 'all' ? b.paymentStatus !== 'paid' : b.monthYear === initialMonthFilter
            );
            return toInputDate(firstMatch?.dueDate) || getNextMonthDayIso(5);
          })()
        : new Date().toISOString().split('T')[0];

    setCommonDate(defaultDate);

    const initialSelection: Record<string, boolean> = {};
    if (initialSelectedIds && initialSelectedIds.length > 0) {
      for (const id of initialSelectedIds) {
        initialSelection[id] = true;
      }
    } else {
      for (const b of bills) {
        if (initialMonthFilter !== 'all' && b.monthYear !== initialMonthFilter) continue;
        if (initialStatusFilter === 'unpaid' && b.paymentStatus === 'paid') continue;
        if (initialStatusFilter === 'paid' && b.paymentStatus !== 'paid') continue;
        if (initialField === 'dueDate' && initialStatusFilter === 'all' && b.paymentStatus === 'paid') {
          continue;
        }
        initialSelection[b.id] = true;
      }
      // Fallback: if all bills in that scope were paid, select all matching monthFilter
      if (Object.keys(initialSelection).length === 0) {
        for (const b of bills) {
          if (initialMonthFilter !== 'all' && b.monthYear !== initialMonthFilter) continue;
          initialSelection[b.id] = true;
        }
      }
    }
    setSelectedIds(initialSelection);
  }, [isOpen, initialField, initialMonthFilter, initialStatusFilter, initialSelectedIds, bills]);

  const filteredBills = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bills
      .filter((b) => {
        if (monthFilter !== 'all' && b.monthYear !== monthFilter) return false;
        if (statusFilter === 'paid' && b.paymentStatus !== 'paid') return false;
        if (statusFilter === 'unpaid' && b.paymentStatus === 'paid') return false;
        if (q) {
          const matchRoom = b.roomNumber.toLowerCase().includes(q);
          const matchName = b.tenantName.toLowerCase().includes(q);
          const matchNum = b.billNumber.toLowerCase().includes(q);
          if (!matchRoom && !matchName && !matchNum) return false;
        }
        return true;
      })
      .sort((a, b) => a.roomNumber.localeCompare(b.roomNumber, 'th', { numeric: true }));
  }, [bills, monthFilter, statusFilter, searchQuery]);

  if (!isOpen) return null;

  const selectedBillsList = filteredBills.filter((b) => selectedIds[b.id]);
  const allFilteredSelected =
    filteredBills.length > 0 && filteredBills.every((b) => selectedIds[b.id]);

  const fieldLabel =
    targetField === 'dueDate'
      ? 'วันจ่ายบิล (ครบกำหนดชำระ)'
      : targetField === 'billingDate'
        ? 'วันที่ออกบิล'
        : 'วันที่ชำระเงิน';

  const getCurrentFieldValue = (bill: UtilityBill): string => {
    if (targetField === 'dueDate') return bill.dueDate;
    if (targetField === 'billingDate') return bill.billingDate;
    return bill.paidDate || '';
  };

  const getEffectiveNewDate = (bill: UtilityBill): string => {
    if (rowDateOverrides[bill.id] !== undefined) {
      return rowDateOverrides[bill.id];
    }
    return commonDate;
  };

  const handleCommonDateChange = (nextDate: string) => {
    setCommonDate(nextDate);
    if (syncSameDate) {
      setRowDateOverrides({});
    }
  };

  const handleApplySameDateToAll = () => {
    setSyncSameDate(true);
    setRowDateOverrides({});
  };

  const handleToggleAll = () => {
    const next = { ...selectedIds };
    const shouldSelect = !allFilteredSelected;
    for (const b of filteredBills) {
      next[b.id] = shouldSelect;
    }
    setSelectedIds(next);
  };

  const handleSelectUnpaidFiltered = () => {
    const next: Record<string, boolean> = {};
    for (const b of filteredBills) {
      if (b.paymentStatus !== 'paid') {
        next[b.id] = true;
      }
    }
    setSelectedIds(next);
  };

  const handleRowDateEdit = (billId: string, val: string) => {
    setSyncSameDate(false);
    setRowDateOverrides((prev) => ({ ...prev, [billId]: val }));
    setSelectedIds((prev) => ({ ...prev, [billId]: true }));
  };

  const handleSave = () => {
    const items: BillDatePatchItem[] = [];
    for (const bill of selectedBillsList) {
      const nextDate = getEffectiveNewDate(bill);
      if (!nextDate) continue;

      if (targetField === 'dueDate') {
        items.push({ billId: bill.id, dueDate: nextDate });
      } else if (targetField === 'billingDate') {
        items.push({ billId: bill.id, billingDate: nextDate });
      } else {
        // Preserve existing time suffix (HH:mm) if already recorded
        const existingTimeMatch = /\s(\d{2}:\d{2})$/.exec(bill.paidDate || '');
        const paidDateValue = existingTimeMatch ? `${nextDate} ${existingTimeMatch[1]}` : nextDate;
        items.push({ billId: bill.id, paidDate: paidDateValue });
      }
    }

    if (items.length === 0) return;
    onSaveDates(items);
    onSavedNotice?.(
      `อัปเดต${fieldLabel}เรียบร้อย ${items.length} บิล (${formatDateThai(commonDate)})`
    );
    onClose();
  };

  const presets =
    targetField === 'dueDate'
      ? [
          { label: 'วันที่ 1 เดือนหน้า', value: getNextMonthDayIso(1) },
          { label: 'วันที่ 5 เดือนหน้า', value: getNextMonthDayIso(5) },
          { label: 'สิ้นเดือนนี้', value: getEndOfCurrentMonthIso() },
          { label: '+7 วัน', value: addDaysIso(7) },
          { label: '+10 วัน', value: addDaysIso(10) },
        ]
      : [
          { label: 'วันนี้', value: addDaysIso(0) },
          { label: 'เมื่อวาน', value: addDaysIso(-1) },
          { label: 'วันที่ 1 เดือนนี้', value: getStartOfCurrentMonthIso() },
          { label: 'สิ้นเดือนนี้', value: getEndOfCurrentMonthIso() },
        ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-900/60 backdrop-blur-xs">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="batch-bill-date-title"
        className="w-full max-w-4xl max-h-[90vh] bg-white border border-slate-200 rounded-2xl shadow-2xl flex flex-col overflow-hidden text-slate-900"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-600 flex items-center justify-center shrink-0">
              <Calendar className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 id="batch-bill-date-title" className="text-base sm:text-lg font-bold text-slate-900 truncate">
                แก้วันจ่ายบิลพร้อมกันหลายห้อง
              </h2>
              <p className="text-xs text-slate-500">
                ตั้งวันที่เดียวกันให้ทุกบิลที่เลือก หรือปรับแก้แยกทีละห้องได้ทันทีก่อนบันทึก
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer shrink-0"
            aria-label="ปิดหน้าต่าง"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Date Configuration Section */}
        <div className="px-5 py-4 bg-slate-50/80 border-b border-slate-200 space-y-3 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Field Selector */}
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl text-xs">
              <button
                type="button"
                onClick={() => setTargetField('dueDate')}
                className={`px-3 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  targetField === 'dueDate'
                    ? 'bg-white text-indigo-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                วันจ่ายบิล (ครบกำหนด)
              </button>
              <button
                type="button"
                onClick={() => setTargetField('billingDate')}
                className={`px-3 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  targetField === 'billingDate'
                    ? 'bg-white text-indigo-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                วันที่ออกบิล
              </button>
              <button
                type="button"
                onClick={() => setTargetField('paidDate')}
                className={`px-3 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  targetField === 'paidDate'
                    ? 'bg-white text-indigo-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                วันที่ชำระเงิน
              </button>
            </div>

            {/* Common Date Input + Re-sync Button */}
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="batch-common-date" className="text-xs font-semibold text-slate-700 whitespace-nowrap">
                ตั้งวันเดียวกัน:
              </label>
              <input
                id="batch-common-date"
                type="date"
                value={commonDate}
                onChange={(e) => handleCommonDateChange(e.target.value)}
                className="bg-white border border-indigo-300 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 rounded-xl px-3 py-1.5 text-sm font-mono tabular-nums font-bold text-slate-900 outline-none cursor-pointer"
              />
              {!syncSameDate && (
                <button
                  type="button"
                  onClick={handleApplySameDateToAll}
                  className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  รีเซ็ตให้ทุกห้องใช้วันเดียวกัน
                </button>
              )}
            </div>
          </div>

          {/* Quick Presets */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-500 font-medium">เลือกด่วน:</span>
            {presets.map((preset) => {
              const active = commonDate === preset.value && syncSameDate;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setSyncSameDate(true);
                    setCommonDate(preset.value);
                    setRowDateOverrides({});
                  }}
                  className={`px-2.5 py-1 rounded-lg font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300 hover:text-indigo-700'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
            {commonDate && (
              <span className="text-slate-600 ml-auto font-mono tabular-nums">
                วันใหม่: <strong className="text-indigo-700">{formatDateThai(commonDate)}</strong>
              </span>
            )}
          </div>
        </div>

        {/* Filter & Multi-Select Bar */}
        <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={monthFilter}
              onChange={(e) => setMonthFilter(e.target.value)}
              className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-medium text-slate-800 outline-none cursor-pointer"
            >
              <option value="all">ทุกรอบเดือน ({bills.length} บิล)</option>
              {availableMonths.map((m) => (
                <option key={m} value={m}>
                  รอบบิล {m}
                </option>
              ))}
            </select>

            <div className="flex items-center bg-slate-100 p-0.5 rounded-xl text-xs">
              {(['all', 'unpaid', 'paid'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  className={`px-2.5 py-1 rounded-lg font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    statusFilter === status
                      ? 'bg-white text-slate-900 font-semibold shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {status === 'all' ? 'ทั้งหมด' : status === 'unpaid' ? 'รอชำระ' : 'ชำระแล้ว'}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหาห้อง, ผู้เช่า..."
                className="w-44 bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-2.5 py-1.5 text-xs text-slate-800 outline-none focus:bg-white focus:border-indigo-400"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={handleToggleAll}
              className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-medium transition-colors whitespace-nowrap cursor-pointer"
            >
              {allFilteredSelected ? 'ยกเลิกเลือกทั้งหมด' : `เลือกทั้งหมด (${filteredBills.length})`}
            </button>
            <button
              type="button"
              onClick={handleSelectUnpaidFiltered}
              className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg font-medium transition-colors whitespace-nowrap cursor-pointer"
            >
              เลือกเฉพาะรอชำระ
            </button>
          </div>
        </div>

        {/* Bills Table */}
        <div className="flex-1 overflow-y-auto">
          {filteredBills.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              ไม่พบบิลตามตัวกรองที่เลือก ลองเปลี่ยนรอบเดือนหรือสถานะบิลด้านบน
            </div>
          ) : (
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-500 text-[11px] z-10">
                <tr>
                  <th className="py-2.5 pl-5 pr-2 w-10">
                    <input
                      type="checkbox"
                      checked={allFilteredSelected}
                      onChange={handleToggleAll}
                      className="w-4 h-4 rounded accent-indigo-600 cursor-pointer"
                      aria-label="เลือกบิลทั้งหมด"
                    />
                  </th>
                  <th className="py-2.5 px-3 font-semibold">ห้อง / ผู้เช่า</th>
                  <th className="py-2.5 px-3 font-semibold">รอบบิล / เลขที่บิล</th>
                  <th className="py-2.5 px-3 font-semibold text-right">ยอดบิล</th>
                  <th className="py-2.5 px-3 font-semibold">วันเดิม</th>
                  <th className="py-2.5 pl-3 pr-5 font-semibold">วันใหม่ (แก้ไขรายห้องได้)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredBills.map((bill) => {
                  const isChecked = Boolean(selectedIds[bill.id]);
                  const currentVal = getCurrentFieldValue(bill);
                  const newDateVal = getEffectiveNewDate(bill);
                  const isPaid = bill.paymentStatus === 'paid';
                  const hasCustomOverride = rowDateOverrides[bill.id] !== undefined;

                  return (
                    <tr
                      key={bill.id}
                      className={`transition-colors ${
                        isChecked ? 'bg-indigo-50/30 hover:bg-indigo-50/50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-2.5 pl-5 pr-2">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() =>
                            setSelectedIds((prev) => ({ ...prev, [bill.id]: !prev[bill.id] }))
                          }
                          className="w-4 h-4 rounded accent-indigo-600 cursor-pointer"
                          aria-label={`เลือกห้อง ${bill.roomNumber}`}
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900">
                          ห้อง {bill.roomNumber} · {bill.tenantName}
                        </div>
                        <div className={`text-[11px] font-medium ${isPaid ? 'text-emerald-700' : 'text-amber-700'}`}>
                          {isPaid ? 'ชำระแล้ว' : 'รอชำระ'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums">
                        <div className="font-semibold text-slate-800">{bill.monthYear}</div>
                        <div className="text-[11px] text-slate-500">{bill.billNumber}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {formatCurrency(bill.grandTotal)}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-500">
                        {currentVal ? formatDateThai(currentVal) : '-'}
                      </td>
                      <td className="py-2.5 pl-3 pr-5">
                        {isChecked ? (
                          <div className="flex items-center gap-2">
                            <input
                              type="date"
                              value={newDateVal}
                              onChange={(e) => handleRowDateEdit(bill.id, e.target.value)}
                              className={`bg-white border rounded-lg px-2 py-1 text-xs font-mono tabular-nums font-semibold outline-none cursor-pointer ${
                                hasCustomOverride
                                  ? 'border-amber-400 text-amber-900'
                                  : 'border-indigo-300 text-indigo-900'
                              }`}
                            />
                            {newDateVal && (
                              <span className="text-[11px] text-slate-500 hidden sm:inline whitespace-nowrap">
                                {formatDateThai(newDateVal)}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">ไม่ได้เลือก</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-slate-600 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-indigo-600 shrink-0" />
            <span>
              เลือกแก้ไข <strong className="font-mono tabular-nums text-slate-900">{selectedBillsList.length}</strong> จาก {filteredBills.length} รายการ
              {syncSameDate && commonDate && (
                <>
                  {' · '}ใช้วันเดียวกัน: <strong className="text-indigo-700">{formatDateThai(commonDate)}</strong>
                </>
              )}
            </span>
          </div>

          <div className="flex items-center gap-2.5 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={selectedBillsList.length === 0 || (!commonDate && syncSameDate)}
              className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded-xl text-xs font-bold shadow-sm transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>บันทึก{fieldLabel} ({selectedBillsList.length} บิล)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
