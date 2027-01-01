import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Bell,
  ChevronDown,
  ChevronUp,
  MessageCircle,
  CheckCircle2,
  Send,
  Receipt,
  Eye,
  Calendar,
} from 'lucide-react';
import { UtilityBill, PropertyProfile, Tenant } from '../../types';
import { formatCurrency, formatDateThai } from '../../utils/formatters';
import { getBillDueStatus, isBillPendingLineSlipReview } from '../../lib/lineService';
import { LineBatchBillModal } from './LineBatchBillModal';
import { BatchBillDateModal, BillDatePatchItem } from './BatchBillDateModal';

interface DueBillsAlertBannerProps {
  bills: UtilityBill[];
  property: PropertyProfile;
  tenants?: Tenant[];
  onOpenLineModal: (bill: UtilityBill) => void;
  onOpenInvoiceModal?: (bill: UtilityBill) => void;
  onUpdateBillStatus?: (billId: string, status: 'paid' | 'unpaid' | 'partial') => void;
  onBatchUpdateBillDates?: (items: BillDatePatchItem[]) => void;
}

export const DueBillsAlertBanner: React.FC<DueBillsAlertBannerProps> = ({
  bills,
  property,
  tenants = [],
  onOpenLineModal,
  onOpenInvoiceModal,
  onUpdateBillStatus,
  onBatchUpdateBillDates,
}) => {
  const [isExpanded, setIsExpanded] = useState(true);
  const [isBatchModalOpen, setIsBatchModalOpen] = useState(false);
  const [isBatchDateModalOpen, setIsBatchDateModalOpen] = useState(false);

  // Bills that already received a payment slip (e.g. from LINE) and await admin confirmation
  const pendingSlipBills = bills.filter((b) => isBillPendingLineSlipReview(b));

  // Filter bills that are unpaid and due/overdue or due soon (within 3 days)
  const dueBills = bills.filter((b) => {
    if (b.paymentStatus === 'paid') return false;
    const status = getBillDueStatus(b, 3);
    return status.isDue || status.isDueSoon;
  });

  if (dueBills.length === 0 && pendingSlipBills.length === 0) {
    return null;
  }

  const overdueCount = dueBills.filter((b) => getBillDueStatus(b).isOverdue).length;
  const totalDueAmount = dueBills.reduce((sum, b) => sum + Math.max(0, b.grandTotal - (b.paidAmount || 0)), 0);

  return (
    <div className="space-y-4">
      {/* Incoming Payment Slips from LINE Awaiting Verification */}
      {pendingSlipBills.length > 0 && (
        <div className="bg-emerald-50/90 border border-emerald-300 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <Receipt className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  สลิปแจ้งโอนใหม่รอตรวจสอบ ({pendingSlipBills.length} ห้อง)
                </h3>
                <p className="text-xs text-slate-600">
                  ระบบรับรูปสลิปจาก LINE และแนบเข้าบิลให้อัตโนมัติแล้ว · กดตรวจสลิปหรือยืนยันรับเงินได้ทันที
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {pendingSlipBills.map((bill) => (
              <div
                key={bill.id}
                className="bg-white border border-emerald-200 rounded-xl p-3 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {bill.slipImage && (
                    <button
                      type="button"
                      onClick={() => onOpenInvoiceModal?.(bill)}
                      className="w-12 h-14 rounded-lg overflow-hidden border border-slate-200 bg-slate-100 shrink-0 cursor-pointer hover:opacity-90 transition-opacity"
                      title="คลิกเพื่อดูรูปสลิปขนาดใหญ่"
                    >
                      <img
                        src={bill.slipImage}
                        alt={`สลิปห้อง ${bill.roomNumber}`}
                        className="w-full h-full object-cover"
                      />
                    </button>
                  )}
                  <div className="min-w-0">
                    <div className="font-bold text-sm text-slate-900 truncate">
                      ห้อง {bill.roomNumber} · {bill.tenantName}
                    </div>
                    <div className="text-xs font-mono tabular-nums font-bold text-emerald-700 mt-0.5">
                      {formatCurrency(bill.grandTotal)}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate mt-0.5">
                      {bill.paidDate ? `รับเมื่อ ${bill.paidDate}` : bill.paidMethod || 'ส่งสลิปผ่าน LINE'}
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5 shrink-0">
                  {onOpenInvoiceModal && (
                    <button
                      type="button"
                      onClick={() => onOpenInvoiceModal(bill)}
                      className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>ตรวจสลิป</span>
                    </button>
                  )}
                  {onUpdateBillStatus && (
                    <button
                      type="button"
                      onClick={() => onUpdateBillStatus(bill.id, 'paid')}
                      className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>ยืนยันรับเงิน</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Due & Overdue Bills Banner */}
      {dueBills.length > 0 && (
        <div className="bg-amber-50/70 border border-amber-300/80 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
          {/* Header Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
                <Bell className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  บิลที่ถึงกำหนด & เกินกำหนดชำระ ({dueBills.length} ห้อง)
                  {overdueCount > 0 && (
                    <span className="ml-2 text-xs font-bold text-rose-700">
                      · เกินกำหนด {overdueCount} ห้อง
                    </span>
                  )}
                </h3>
                <p className="text-xs text-slate-600">
                  ยอดค้างชำระรวม <strong className="text-rose-700 font-mono tabular-nums">{formatCurrency(totalDueAmount)}</strong> · ส่งแจ้งเตือน LINE รายห้องให้ผู้เช่าแต่ละห้อง
                </p>
              </div>
            </div>

            {/* Action Controls */}
            <div className="flex flex-wrap items-center gap-2 ml-auto">
              {onBatchUpdateBillDates && (
                <button
                  type="button"
                  onClick={() => setIsBatchDateModalOpen(true)}
                  className="px-3 py-2 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  title="แก้วันจ่ายบิลพร้อมกันให้เป็นวันเดียวกัน"
                >
                  <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                  <span>แก้วันจ่ายบิลพร้อมกัน</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsBatchModalOpen(true)}
                className="px-3.5 py-2 bg-[#06C755] hover:bg-[#05b34c] text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                title="ส่งการ์ดบิล LINE รายห้องถึงผู้เช่าที่ผูกไว้รวดเดียว"
              >
                <Send className="w-3.5 h-3.5" />
                <span>ส่งบิล LINE รายห้อง ({dueBills.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setIsExpanded(!isExpanded)}
                className="p-2 hover:bg-amber-200/50 rounded-xl text-slate-600 transition-colors cursor-pointer"
                aria-label={isExpanded ? 'ซ่อนรายการ' : 'แสดงรายการ'}
              >
                {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Expandable Room List */}
          <AnimatePresence>
            {isExpanded && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                className="overflow-hidden"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-2">
                  {dueBills.map((bill) => {
                    const status = getBillDueStatus(bill);
                    const hasSlip = isBillPendingLineSlipReview(bill);
                    return (
                      <div
                        key={bill.id}
                        className="bg-white border border-slate-200 rounded-xl p-3 flex flex-col justify-between gap-2 hover:border-slate-300 transition-colors"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-bold text-sm text-slate-900">ห้อง {bill.roomNumber}</span>
                              <span
                                className={`text-[11px] font-semibold ${
                                  status.isOverdue ? 'text-rose-700' : 'text-amber-700'
                                }`}
                              >
                                · {status.label}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 truncate max-w-[165px]">
                              {bill.tenantName}
                              {hasSlip ? ' · มีสลิปรอตรวจ' : ''}
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div className="text-xs font-mono tabular-nums font-bold text-slate-900">
                              {formatCurrency(bill.grandTotal)}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              กำหนด: {formatDateThai(bill.dueDate)}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 pt-1.5 border-t border-slate-100">
                          <button
                            type="button"
                            onClick={() => onOpenLineModal(bill)}
                            className="flex-1 py-1.5 bg-[#06C755] hover:bg-[#05b34c] text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <MessageCircle className="w-3 h-3" />
                            <span>แจ้งเตือนใน LINE</span>
                          </button>

                          {onOpenInvoiceModal && (
                            <button
                              type="button"
                              onClick={() => onOpenInvoiceModal(bill)}
                              className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
                              title="เปิดดูใบแจ้งหนี้"
                            >
                              {hasSlip ? 'ตรวจสลิป' : 'ดูบิล'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* Room-Mapped Batch LINE Sender Modal */}
      <LineBatchBillModal
        isOpen={isBatchModalOpen}
        onClose={() => setIsBatchModalOpen(false)}
        bills={bills}
        property={property}
        tenants={tenants}
        initialScope="due"
        onOpenSingleLineModal={onOpenLineModal}
      />

      {/* Batch Bill Date Editor Modal */}
      {onBatchUpdateBillDates && (
        <BatchBillDateModal
          isOpen={isBatchDateModalOpen}
          onClose={() => setIsBatchDateModalOpen(false)}
          bills={bills}
          onSaveDates={onBatchUpdateBillDates}
          initialField="dueDate"
          initialStatusFilter="unpaid"
          initialSelectedIds={dueBills.map((b) => b.id)}
        />
      )}
    </div>
  );
};

