import React, { useState, useMemo, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Calculator, Droplets, Zap, Settings, RefreshCw, 
  FileText, CheckCircle2, AlertTriangle, ArrowRight,
  TrendingUp, Download, Check, Sparkles, Building, User,
  Plus, Edit3, ChevronRight, SlidersHorizontal, Eye, Trash2, RotateCcw,
  History, BarChart3, Search, Filter, Clock, MessageCircle, Camera, Image as ImageIcon, X, Calendar
} from 'lucide-react';
import { Room, UtilityRateConfig, UtilityBill, PropertyProfile, Tenant, Booking } from '../../types';
import { formatCurrency, formatDateThai, formatNumber } from '../../utils/formatters';
import { getRoomOccupant } from '../../utils/tenantResolver';
import { compressImageToBase64 } from '../../utils/slipHelpers';
import { RoomBillHistoryModal } from './RoomBillHistoryModal';
import { DueBillsAlertBanner } from './DueBillsAlertBanner';
import { LineBillNotifyModal } from './LineBillNotifyModal';
import { LineBatchBillModal } from './LineBatchBillModal';
import { BatchBillDateModal, BillDatePatchItem } from './BatchBillDateModal';
import { MeterPhotoLightboxModal } from './MeterPhotoLightboxModal';
import { isBillPendingLineSlipReview } from '../../lib/lineService';

interface UtilityCalculatorProps {
  rooms: Room[];
  tenants?: Tenant[];
  bookings?: Booking[];
  utilityConfig: UtilityRateConfig;
  onUpdateUtilityConfig: (newConfig: UtilityRateConfig) => void;
  onUpdateRoomMeters: (
    roomId: string,
    newWater: number,
    newElec: number,
    prevWater?: number,
    prevElec?: number,
    meterImages?: {
      prevElecMeterImage?: string | null;
      currElecMeterImage?: string | null;
    }
  ) => void;
  onUpdateRoomRate?: (roomId: string, newRate: number, rentalType: 'monthly' | 'daily') => void;
  onGenerateBill: (bill: UtilityBill) => void;
  onDeleteBill?: (billId: string) => void;
  onOpenInvoiceModal: (bill: UtilityBill) => void;
  onUpdateBillStatus?: (billId: string, status: 'paid' | 'unpaid') => void;
  onBatchUpdateBillDates?: (items: BillDatePatchItem[]) => void;
  onUpdateBillMeters?: (billId: string, readings: { prevElecMeter: number; currElecMeter: number }) => void;
  onUpdateBillMeterImages?: (
    billId: string,
    images: { prevElecMeterImage?: string | null; currElecMeterImage?: string | null }
  ) => void;
  existingBills: UtilityBill[];
  property: PropertyProfile;
}

export const UtilityCalculator: React.FC<UtilityCalculatorProps> = ({
  rooms,
  tenants = [],
  bookings = [],
  utilityConfig,
  onUpdateUtilityConfig,
  onUpdateRoomMeters,
  onUpdateRoomRate,
  onGenerateBill,
  onDeleteBill,
  onOpenInvoiceModal,
  onUpdateBillStatus,
  onBatchUpdateBillDates,
  onUpdateBillMeters,
  onUpdateBillMeterImages,
  existingBills,
  property,
}) => {
  const [selectedMonth, setSelectedMonth] = useState('2026-08');
  const [defaultDueDate, setDefaultDueDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() + 10);
    return d.toISOString().split('T')[0];
  });
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [activeTab, setActiveTab] = useState<'matrix' | 'all_bills' | 'simulator'>('matrix');
  const [statusFilter, setStatusFilter] = useState<'all' | 'occupied'>('occupied');
  const [searchQuery, setSearchQuery] = useState('');
  const [savedSuccessMsg, setSavedSuccessMsg] = useState<string | null>(null);
  const [billToDelete, setBillToDelete] = useState<UtilityBill | null>(null);
  const [selectedRoomForHistory, setSelectedRoomForHistory] = useState<Room | null>(null);
  const [lineNotifyBill, setLineNotifyBill] = useState<UtilityBill | null>(null);
  const [showBatchLineModal, setShowBatchLineModal] = useState(false);
  const [showBatchDateModal, setShowBatchDateModal] = useState(false);
  const [batchDateInitialSelectedIds, setBatchDateInitialSelectedIds] = useState<string[] | undefined>(undefined);
  const [selectedHistoryBillIds, setSelectedHistoryBillIds] = useState<Record<string, boolean>>({});
  const [quickBulkDueDate, setQuickBulkDueDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() + 10);
    return d.toISOString().split('T')[0];
  });
  const [editingDueBillId, setEditingDueBillId] = useState<string | null>(null);
  const [editingDueInput, setEditingDueInput] = useState<string>('');
  const [editingElecBillId, setEditingElecBillId] = useState<string | null>(null);
  const [editPrevElecInput, setEditPrevElecInput] = useState<string>('');
  const [editCurrElecInput, setEditCurrElecInput] = useState<string>('');
  const [photoLightboxRoomId, setPhotoLightboxRoomId] = useState<string | null>(null);
  const [photoLightboxBillId, setPhotoLightboxBillId] = useState<string | null>(null);
  const [uploadingElecPhotoKey, setUploadingElecPhotoKey] = useState<string | null>(null);
  const [editingRentRoomId, setEditingRentRoomId] = useState<string | null>(null);
  const [editingRentInput, setEditingRentInput] = useState<string>('');

  const photoLightboxBill = useMemo(
    () => (photoLightboxBillId ? existingBills.find((b) => b.id === photoLightboxBillId) || null : null),
    [existingBills, photoLightboxBillId]
  );

  // Resolve room rent amount (supports inline override / synced room & active tenant)
  const resolveRoomRent = (room: Room, occupant: ReturnType<typeof getRoomOccupant>): number => {
    if (!occupant && room.status !== 'occupied') return 0;
    if (occupant?.rentalType === 'daily') return room.dailyRate || 0;
    const activeTenant = tenants.find(
      (t) => t.status !== 'checked_out' && (t.roomId === room.id || t.roomNumber === room.number)
    );
    if (typeof room.monthlyRate === 'number' && room.monthlyRate >= 0) {
      return room.monthlyRate;
    }
    return activeTenant?.monthlyRent || 0;
  };

  const handleSaveInlineRent = (room: Room, rentalType: 'monthly' | 'daily') => {
    const parsed = parseFloat(editingRentInput);
    if (!isNaN(parsed) && parsed >= 0 && onUpdateRoomRate) {
      onUpdateRoomRate(room.id, parsed, rentalType);
      setSavedSuccessMsg(`อัปเดตราคาห้อง ${room.number} เป็น ${formatCurrency(parsed)} เรียบร้อยแล้ว`);
      setTimeout(() => setSavedSuccessMsg(null), 3000);
    }
    setEditingRentRoomId(null);
  };

  // All bills history tab state
  const [historyRoomFilter, setHistoryRoomFilter] = useState<string>('all');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'all' | 'paid' | 'unpaid'>('all');
  const [historyMonthFilter, setHistoryMonthFilter] = useState<string>('all');
  const [historySearchQuery, setHistorySearchQuery] = useState<string>('');

  // Helper: find latest bill for room & month
  const findLatestBillForRoomMonth = (
    billsList: UtilityBill[],
    room: Room,
    monthYear: string
  ): UtilityBill | undefined => {
    const matches = billsList.filter(
      b => (b.roomId === room.id || b.roomNumber === room.number) && b.monthYear === monthYear
    );
    if (matches.length === 0) return undefined;
    if (matches.length === 1) return matches[0];
    // Prefer newest bill by timestamp embedded in id (bill-<ts>-...) or billingDate or array order
    const getSortKey = (b: UtilityBill) => {
      const m = /^bill-(\d+)/.exec(b.id);
      if (m) return Number(m[1]);
      return b.billingDate ? new Date(b.billingDate).getTime() || 0 : 0;
    };
    return [...matches].sort((a, b) => getSortKey(b) - getSortKey(a))[0];
  };

  // Track which rooms the user has actively edited in the current month session
  const dirtyRoomsRef = useRef<Record<string, boolean>>({});
  const prevSelectedMonthRef = useRef<string>(selectedMonth);

  // Meter edit states per room
  const [meterDrafts, setMeterDrafts] = useState<{
    [roomId: string]: {
      prevWater: number;
      currWater: number;
      prevElec: number;
      currElec: number;
      prevElecImage?: string;
      currElecImage?: string;
      otherFee: number;
      otherNote: string;
      discount: number;
    };
  }>(() => {
    const initial: any = {};
    rooms.forEach((r) => {
      const existingBill = findLatestBillForRoomMonth(existingBills, r, selectedMonth);
      initial[r.id] = {
        prevWater: existingBill ? existingBill.prevWaterMeter : r.previousWaterMeter,
        currWater: existingBill ? existingBill.currWaterMeter : r.currentWaterMeter,
        prevElec: existingBill ? existingBill.prevElecMeter : r.previousElecMeter,
        currElec: existingBill ? existingBill.currElecMeter : r.currentElecMeter,
        prevElecImage: existingBill ? (existingBill.prevElecMeterImage ?? r.prevElecMeterImage) : r.prevElecMeterImage,
        currElecImage: existingBill ? (existingBill.currElecMeterImage ?? r.currElecMeterImage) : r.currElecMeterImage,
        otherFee: 0,
        otherNote: '',
        discount: 0,
      };
    });
    return initial;
  });

  const meterDraftsRef = useRef(meterDrafts);
  meterDraftsRef.current = meterDrafts;

  // Keep meterDrafts synchronized when rooms, existingBills, or selectedMonth update
  useEffect(() => {
    const monthChanged = prevSelectedMonthRef.current !== selectedMonth;
    if (monthChanged) {
      dirtyRoomsRef.current = {};
      prevSelectedMonthRef.current = selectedMonth;
    }

    setMeterDrafts((prev) => {
      let changed = false;
      const next = { ...prev };

      rooms.forEach((r) => {
        const existingBill = findLatestBillForRoomMonth(existingBills, r, selectedMonth);
        const targetPrevElecImage = existingBill
          ? (existingBill.prevElecMeterImage ?? r.prevElecMeterImage)
          : r.prevElecMeterImage;
        const targetCurrElecImage = existingBill
          ? (existingBill.currElecMeterImage ?? r.currElecMeterImage)
          : r.currElecMeterImage;

        if (!monthChanged && dirtyRoomsRef.current[r.id] && next[r.id]) {
          if (
            (targetPrevElecImage && next[r.id].prevElecImage !== targetPrevElecImage) ||
            (targetCurrElecImage && next[r.id].currElecImage !== targetCurrElecImage)
          ) {
            next[r.id] = {
              ...next[r.id],
              prevElecImage: targetPrevElecImage ?? next[r.id].prevElecImage,
              currElecImage: targetCurrElecImage ?? next[r.id].currElecImage,
            };
            changed = true;
          }
          return;
        }
        const targetPrevWater = existingBill ? existingBill.prevWaterMeter : r.previousWaterMeter;
        const targetCurrWater = existingBill ? existingBill.currWaterMeter : r.currentWaterMeter;
        const targetPrevElec = existingBill ? existingBill.prevElecMeter : r.previousElecMeter;
        const targetCurrElec = existingBill ? existingBill.currElecMeter : r.currentElecMeter;

        const cur = next[r.id];
        if (
          !cur ||
          cur.prevWater !== targetPrevWater ||
          cur.currWater !== targetCurrWater ||
          cur.prevElec !== targetPrevElec ||
          cur.currElec !== targetCurrElec ||
          cur.prevElecImage !== targetPrevElecImage ||
          cur.currElecImage !== targetCurrElecImage
        ) {
          next[r.id] = {
            prevWater: targetPrevWater,
            currWater: targetCurrWater,
            prevElec: targetPrevElec,
            currElec: targetCurrElec,
            prevElecImage: targetPrevElecImage,
            currElecImage: targetCurrElecImage,
            otherFee: cur?.otherFee ?? 0,
            otherNote: cur?.otherNote ?? '',
            discount: cur?.discount ?? 0,
          };
          changed = true;
        }
      });

      return changed ? next : prev;
    });
  }, [rooms, existingBills, selectedMonth]);

  // Rates draft for config modal
  const [tempRates, setTempRates] = useState<UtilityRateConfig>(utilityConfig);

  // Standalone simulator state
  const [simPrevWater, setSimPrevWater] = useState<number>(150);
  const [simCurrWater, setSimCurrWater] = useState<number>(168);
  const [simPrevElec, setSimPrevElec] = useState<number>(2400);
  const [simCurrElec, setSimCurrElec] = useState<number>(2640);
  const [simRentAmount, setSimRentAmount] = useState<number>(5000);
  const [simIncludeCommon, setSimIncludeCommon] = useState<boolean>(true);
  const [simIncludeInternet, setSimIncludeInternet] = useState<boolean>(true);

  // Filtered rooms
  const filteredRooms = useMemo(() => {
    return rooms.filter((r) => {
      const occupant = getRoomOccupant(r, tenants, bookings);
      const isOccupied = r.status === 'occupied' || Boolean(occupant);
      if (statusFilter === 'occupied' && !isOccupied) return false;
      if (searchQuery) {
        const query = searchQuery.toLowerCase();
        const matchesNum = r.number.toLowerCase().includes(query);
        const matchesTenant = (occupant?.name.toLowerCase().includes(query)) || (r.currentTenant?.name.toLowerCase().includes(query));
        return matchesNum || matchesTenant;
      }
      return true;
    });
  }, [rooms, tenants, bookings, statusFilter, searchQuery]);

  // Filtered bills for All Bills History tab
  const filteredAllBills = useMemo(() => {
    return existingBills.filter((b) => {
      if (historyRoomFilter !== 'all' && b.roomId !== historyRoomFilter && b.roomNumber !== historyRoomFilter) return false;
      if (historyStatusFilter !== 'all' && b.paymentStatus !== historyStatusFilter) return false;
      if (historyMonthFilter !== 'all' && b.monthYear !== historyMonthFilter) return false;
      if (historySearchQuery) {
        const q = historySearchQuery.toLowerCase();
        const matchesNum = b.roomNumber.toLowerCase().includes(q);
        const matchesTenant = b.tenantName.toLowerCase().includes(q);
        const matchesBill = b.billNumber.toLowerCase().includes(q);
        return matchesNum || matchesTenant || matchesBill;
      }
      return true;
    });
  }, [existingBills, historyRoomFilter, historyStatusFilter, historyMonthFilter, historySearchQuery]);

  // Summary stats for All Bills tab
  const allBillsStats = useMemo(() => {
    const totalCount = existingBills.length;
    const totalElecUnits = existingBills.reduce((s, b) => s + (b.elecUnits || 0), 0);
    const totalElecCost = existingBills.reduce((s, b) => s + (b.elecAmount || 0), 0);
    const totalWaterUnits = existingBills.reduce((s, b) => s + (b.waterUnits || 0), 0);
    const totalWaterCost = existingBills.reduce((s, b) => s + (b.waterAmount || 0), 0);
    const grandTotal = existingBills.reduce((s, b) => s + (b.grandTotal || 0), 0);
    const paidAmount = existingBills.filter(b => b.paymentStatus === 'paid').reduce((s, b) => s + (b.grandTotal || 0), 0);
    const unpaidAmount = existingBills.filter(b => b.paymentStatus === 'unpaid').reduce((s, b) => s + (b.grandTotal || 0), 0);

    return {
      totalCount,
      totalElecUnits,
      totalElecCost,
      totalWaterUnits,
      totalWaterCost,
      grandTotal,
      paidAmount,
      unpaidAmount,
    };
  }, [existingBills]);

  // Unique months available in existingBills
  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    existingBills.forEach(b => { if (b.monthYear) set.add(b.monthYear); });
    return Array.from(set).sort().reverse();
  }, [existingBills]);

  // Handle meter input change
  const handleMeterChange = (
    roomId: string,
    field: 'currWater' | 'currElec' | 'prevWater' | 'prevElec' | 'otherFee' | 'discount',
    val: number
  ) => {
    dirtyRoomsRef.current[roomId] = true;
    setMeterDrafts((prev) => ({
      ...prev,
      [roomId]: {
        ...prev[roomId],
        [field]: isNaN(val) ? 0 : val,
      },
    }));
  };

  // Upload & compress electricity meter photo (prev or curr) and persist immediately
  const handleUploadElecMeterImage = async (
    roomId: string,
    field: 'prevElecImage' | 'currElecImage',
    file: File
  ) => {
    const uploadKey = `${roomId}:${field}`;
    setUploadingElecPhotoKey(uploadKey);
    try {
      const base64 = await compressImageToBase64(file, 760, 0.7);
      const latestDraft = meterDraftsRef.current[roomId];
      setMeterDrafts((prev) => ({
        ...prev,
        [roomId]: {
          ...prev[roomId],
          [field]: base64,
        },
      }));

      const room = rooms.find((r) => r.id === roomId);
      if (room) {
        const imagePatch =
          field === 'prevElecImage'
            ? { prevElecMeterImage: base64 }
            : { currElecMeterImage: base64 };
        const existingBill = findLatestBillForRoomMonth(existingBills, room, selectedMonth);

        const hasDraftNumEdits = Boolean(
          latestDraft &&
            (latestDraft.currWater !== room.currentWaterMeter ||
              latestDraft.currElec !== room.currentElecMeter ||
              latestDraft.prevWater !== room.previousWaterMeter ||
              latestDraft.prevElec !== room.previousElecMeter)
        );

        if (existingBill && onUpdateBillMeterImages && !hasDraftNumEdits) {
          onUpdateBillMeterImages(existingBill.id, imagePatch);
        } else {
          onUpdateRoomMeters(
            roomId,
            latestDraft ? latestDraft.currWater : room.currentWaterMeter,
            latestDraft ? latestDraft.currElec : room.currentElecMeter,
            latestDraft ? latestDraft.prevWater : room.previousWaterMeter,
            latestDraft ? latestDraft.prevElec : room.previousElecMeter,
            imagePatch
          );
          if (existingBill) {
            if (onUpdateBillMeterImages) {
              onUpdateBillMeterImages(existingBill.id, imagePatch);
            } else {
              onGenerateBill({
                ...existingBill,
                ...imagePatch,
              });
            }
          }
        }
        setSavedSuccessMsg(
          `แนบรูป${field === 'prevElecImage' ? 'มิเตอร์ไฟเดิม' : 'มิเตอร์ไฟใหม่'} ห้อง ${room.number} เรียบร้อยแล้ว`
        );
        setTimeout(() => setSavedSuccessMsg(null), 2800);
      }
    } catch {
      setSavedSuccessMsg('ไม่สามารถอ่านไฟล์รูปภาพได้ กรุณาลองใหม่อีกครั้ง');
      setTimeout(() => setSavedSuccessMsg(null), 3000);
    } finally {
      setUploadingElecPhotoKey((curr) => (curr === uploadKey ? null : curr));
    }
  };

  // Remove electricity meter photo (prev or curr)
  const handleRemoveElecMeterImage = (
    roomId: string,
    field: 'prevElecImage' | 'currElecImage'
  ) => {
    const latestDraft = meterDraftsRef.current[roomId];
    setMeterDrafts((prev) => ({
      ...prev,
      [roomId]: {
        ...prev[roomId],
        [field]: undefined,
      },
    }));

    const room = rooms.find((r) => r.id === roomId);
    if (room) {
      const roomImagePatch =
        field === 'prevElecImage'
          ? { prevElecMeterImage: null }
          : { currElecMeterImage: null };
      const existingBill = findLatestBillForRoomMonth(existingBills, room, selectedMonth);

      if (existingBill && onUpdateBillMeterImages) {
        onUpdateBillMeterImages(existingBill.id, roomImagePatch);
      } else {
        onUpdateRoomMeters(
          roomId,
          latestDraft ? latestDraft.currWater : room.currentWaterMeter,
          latestDraft ? latestDraft.currElec : room.currentElecMeter,
          latestDraft ? latestDraft.prevWater : room.previousWaterMeter,
          latestDraft ? latestDraft.prevElec : room.previousElecMeter,
          roomImagePatch
        );
        if (existingBill) {
          onGenerateBill({
            ...existingBill,
            ...(field === 'prevElecImage'
              ? { prevElecMeterImage: undefined }
              : { currElecMeterImage: undefined }),
          });
        }
      }
    }
  };

  // Save meters to room state (and sync images on existing bill if issued)
  const handleSaveMeters = (roomId: string) => {
    const draft = meterDrafts[roomId];
    if (!draft) return;
    dirtyRoomsRef.current[roomId] = false;
    onUpdateRoomMeters(roomId, draft.currWater, draft.currElec, draft.prevWater, draft.prevElec, {
      prevElecMeterImage: draft.prevElecImage ?? null,
      currElecMeterImage: draft.currElecImage ?? null,
    });

    const room = rooms.find(r => r.id === roomId);
    if (room) {
      const existingBill = findLatestBillForRoomMonth(existingBills, room, selectedMonth);
      if (
        existingBill &&
        (existingBill.prevElecMeterImage !== draft.prevElecImage ||
          existingBill.currElecMeterImage !== draft.currElecImage)
      ) {
        onGenerateBill({
          ...existingBill,
          prevElecMeterImage: draft.prevElecImage,
          currElecMeterImage: draft.currElecImage,
        });
      }
    }

    setSavedSuccessMsg(`บันทึกมิเตอร์ห้อง ${room?.number} เรียบร้อยแล้ว`);
    setTimeout(() => setSavedSuccessMsg(null), 3000);
  };

  // Generate bill for a room (create or update/re-issue)
  const handleCreateBill = (room: Room) => {
    const occupant = getRoomOccupant(room, tenants, bookings);
    const isOccupied = room.status === 'occupied' || Boolean(occupant);
    if (!isOccupied) {
      setSavedSuccessMsg(`⚠️ ห้อง ${room.number} ไม่มีผู้เช่าพักอาศัย จึงไม่สามารถออกบิลได้`);
      setTimeout(() => setSavedSuccessMsg(null), 3500);
      return;
    }

    const draft = meterDrafts[room.id] || {
      prevWater: room.previousWaterMeter,
      currWater: room.currentWaterMeter,
      prevElec: room.previousElecMeter,
      currElec: room.currentElecMeter,
      otherFee: 0,
      otherNote: '',
      discount: 0,
    };

    const waterUnits = Math.max(0, draft.currWater - draft.prevWater);
    const elecUnits = Math.max(0, draft.currElec - draft.prevElec);
    const waterAmount = waterUnits * utilityConfig.waterRatePerUnit;
    const elecAmount = elecUnits * utilityConfig.elecRatePerUnit;
    const roomRent = resolveRoomRent(room, occupant);
    const commonFee = utilityConfig.commonFeeMonthly;
    const internetFee = utilityConfig.internetFeeMonthly;
    const trashFee = utilityConfig.trashFeeMonthly;
    const parkingFee = occupant ? utilityConfig.parkingFeeMonthly : 0;
    const otherFees = draft.otherFee || 0;
    const discount = draft.discount || 0;

    const subtotal = roomRent + waterAmount + elecAmount + commonFee + internetFee + trashFee + parkingFee + otherFees;
    const grandTotal = Math.max(0, subtotal - discount);

    const existingRoomBills = existingBills.filter(
      b => b.roomId === room.id || b.roomNumber === room.number
    );
    const sameMonthBills = existingBills.filter(
      b => (b.roomId === room.id || b.roomNumber === room.number) && b.monthYear === selectedMonth
    );

    const billNumberSuffix = sameMonthBills.length > 0 ? `-${sameMonthBills.length + 1}` : '';
    const billNumber = `INV-${selectedMonth.replace('-', '')}-${room.number}${billNumberSuffix}`;
    const todayStr = new Date().toISOString().split('T')[0];
    const fallbackDue = new Date();
    fallbackDue.setDate(fallbackDue.getDate() + 10);
    const dueDateStr = defaultDueDate || fallbackDue.toISOString().split('T')[0];

    const newBill: UtilityBill = {
      id: `bill-${Date.now()}-${room.id}-${Math.floor(Math.random() * 1000)}`,
      billNumber,
      roomId: room.id,
      roomNumber: room.number,
      tenantName: occupant?.name || room.currentTenant?.name || 'ผู้เช่าห้องพัก',
      tenantPhone: occupant?.phone || room.currentTenant?.phone || '',
      monthYear: selectedMonth,
      billingDate: todayStr,
      dueDate: dueDateStr,
      prevWaterMeter: draft.prevWater,
      currWaterMeter: draft.currWater,
      waterUnits,
      waterRate: utilityConfig.waterRatePerUnit,
      waterAmount,
      prevElecMeter: draft.prevElec,
      currElecMeter: draft.currElec,
      prevElecMeterImage: draft.prevElecImage ?? room.prevElecMeterImage,
      currElecMeterImage: draft.currElecImage ?? room.currElecMeterImage,
      elecUnits,
      elecRate: utilityConfig.elecRatePerUnit,
      elecAmount,
      roomRentAmount: roomRent,
      commonFee,
      internetFee,
      parkingFee,
      trashFee,
      otherFees,
      otherFeesNote: draft.otherNote,
      discount,
      subtotal,
      grandTotal,
      paymentStatus: 'unpaid', // Newly recorded bills start as unpaid
      note: `ใบแจ้งหนี้ค่าเช่าและค่าน้ำค่าไฟ ประจำเดือน ${selectedMonth}`,
    };

    // Synchronize current meter readings & photos into room state
    dirtyRoomsRef.current[room.id] = false;
    onUpdateRoomMeters(room.id, draft.currWater, draft.currElec, draft.prevWater, draft.prevElec, {
      prevElecMeterImage: (draft.prevElecImage ?? room.prevElecMeterImage) ?? null,
      currElecMeterImage: (draft.currElecImage ?? room.currElecMeterImage) ?? null,
    });

    // Save as new bill in history
    onGenerateBill(newBill);

    const totalRoomBills = existingRoomBills.length + 1;
    setSavedSuccessMsg(`🎉 ออกบิลใหม่ห้อง ${room.number} ประจำงวด ${selectedMonth} สำเร็จ! (ห้องนี้มีบิลสะสมทั้งหมด ${totalRoomBills} บิล)`);
    setTimeout(() => setSavedSuccessMsg(null), 4000);

    onOpenInvoiceModal(newBill);
  };

  // Batch generate for all occupied rooms
  const handleBatchGenerate = () => {
    const occupied = rooms.filter(r => r.status === 'occupied' || Boolean(getRoomOccupant(r, tenants, bookings)));
    if (occupied.length === 0) {
      setSavedSuccessMsg('⚠️ ไม่พบห้องที่มีผู้เช่าพักอาศัยสำหรับออกใบแจ้งหนี้');
      setTimeout(() => setSavedSuccessMsg(null), 3500);
      return;
    }
    occupied.forEach(r => {
      const occupant = getRoomOccupant(r, tenants, bookings);
      const draft = meterDrafts[r.id] || {
        prevWater: r.previousWaterMeter,
        currWater: r.currentWaterMeter,
        prevElec: r.previousElecMeter,
        currElec: r.currentElecMeter,
        prevElecImage: r.prevElecMeterImage,
        currElecImage: r.currElecMeterImage,
      };
      const waterUnits = Math.max(0, draft.currWater - draft.prevWater);
      const elecUnits = Math.max(0, draft.currElec - draft.prevElec);
      const waterAmount = waterUnits * utilityConfig.waterRatePerUnit;
      const elecAmount = elecUnits * utilityConfig.elecRatePerUnit;
      const roomRent = resolveRoomRent(r, occupant);
      const subtotal = roomRent + waterAmount + elecAmount + utilityConfig.commonFeeMonthly + utilityConfig.trashFeeMonthly;
      
      const billNumber = `INV-${selectedMonth.replace('-', '')}-${r.number}`;
      const existing = existingBills.find(b => b.roomId === r.id && b.monthYear === selectedMonth);

      const newBill: UtilityBill = {
        id: existing ? existing.id : `bill-${Date.now()}-${r.id}`,
        billNumber,
        roomId: r.id,
        roomNumber: r.number,
        tenantName: occupant?.name || r.currentTenant?.name || 'ผู้เช่า',
        tenantPhone: occupant?.phone || r.currentTenant?.phone || '',
        monthYear: selectedMonth,
        billingDate: new Date().toISOString().split('T')[0],
        dueDate: defaultDueDate || new Date(Date.now() + 10 * 86400000).toISOString().split('T')[0],
        prevWaterMeter: draft.prevWater,
        currWaterMeter: draft.currWater,
        waterUnits,
        waterRate: utilityConfig.waterRatePerUnit,
        waterAmount,
        prevElecMeter: draft.prevElec,
        currElecMeter: draft.currElec,
        prevElecMeterImage: draft.prevElecImage ?? existing?.prevElecMeterImage,
        currElecMeterImage: draft.currElecImage ?? existing?.currElecMeterImage,
        elecUnits,
        elecRate: utilityConfig.elecRatePerUnit,
        elecAmount,
        roomRentAmount: roomRent,
        commonFee: utilityConfig.commonFeeMonthly,
        internetFee: 0,
        parkingFee: 0,
        trashFee: utilityConfig.trashFeeMonthly,
        otherFees: 0,
        discount: 0,
        subtotal,
        grandTotal: subtotal,
        paymentStatus: existing?.paymentStatus || 'unpaid',
      };

      dirtyRoomsRef.current[r.id] = false;
      onUpdateRoomMeters(r.id, draft.currWater, draft.currElec, draft.prevWater, draft.prevElec, {
        prevElecMeterImage: (draft.prevElecImage ?? existing?.prevElecMeterImage) ?? null,
        currElecMeterImage: (draft.currElecImage ?? existing?.currElecMeterImage) ?? null,
      });
      onGenerateBill(newBill);
    });

    setSavedSuccessMsg(`ออก/อัปเดตใบแจ้งหนี้อัตโนมัติเรียบร้อยทั้งหมด ${occupied.length} ห้อง`);
    setTimeout(() => setSavedSuccessMsg(null), 3500);
  };

  // Simulator calculations
  const simWaterUnits = Math.max(0, simCurrWater - simPrevWater);
  const simWaterCost = simWaterUnits * utilityConfig.waterRatePerUnit;
  const simElecUnits = Math.max(0, simCurrElec - simPrevElec);
  const simElecCost = simElecUnits * utilityConfig.elecRatePerUnit;
  const simTotalUtilities = simWaterCost + simElecCost;
  const simCommonCost = simIncludeCommon ? utilityConfig.commonFeeMonthly : 0;
  const simInternetCost = simIncludeInternet ? utilityConfig.internetFeeMonthly : 0;
  const simGrandTotal = simRentAmount + simTotalUtilities + simCommonCost + simInternetCost;

  return (
    <div className="space-y-6">
      {/* Toast Notification */}
      <AnimatePresence>
        {savedSuccessMsg && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="fixed top-20 right-6 z-50 bg-emerald-600 text-white px-5 py-3 rounded-xl shadow-2xl flex items-center gap-3 border border-emerald-400"
          >
            <CheckCircle2 className="w-5 h-5 text-white" />
            <span className="font-semibold text-sm">{savedSuccessMsg}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Due & Overdue Bills Alert Banner with LINE Notification */}
      <DueBillsAlertBanner
        bills={existingBills}
        tenants={tenants}
        property={property}
        onOpenLineModal={(b) => setLineNotifyBill(b)}
        onOpenInvoiceModal={onOpenInvoiceModal}
        onUpdateBillStatus={onUpdateBillStatus}
        onBatchUpdateBillDates={onBatchUpdateBillDates}
      />

      {/* Header Banner & Live Unit Rate Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl md:rounded-3xl p-6 shadow-sm">
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-indigo-600 flex items-center justify-center text-white shadow-md shadow-indigo-100">
                <Calculator className="w-5 h-5 text-white" />
              </div>
              <div>
                <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
                  ระบบคำนวณค่าน้ำ-ค่าไฟ และจดมิเตอร์
                </h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  คำนวณยอดเงินอัตโนมัติตามเลขมิเตอร์ ออกบิลใบแจ้งหนี้พร้อม PromptPay QR Code
                </p>
              </div>
            </div>
          </div>

          {/* Current Rates Badges & Edit Button */}
          <div className="flex flex-wrap items-center gap-2.5 bg-slate-50 p-2.5 rounded-2xl border border-slate-200">
            <div className="flex items-center gap-2 px-3 py-1.5 bg-sky-50 border border-sky-200 rounded-xl text-xs">
              <Droplets className="w-4 h-4 text-sky-600" />
              <span className="text-slate-500">ค่าน้ำ:</span>
              <span className="font-bold text-sky-700 font-mono">{utilityConfig.waterRatePerUnit} ฿/หน่วย</span>
            </div>

            <div className="flex items-center gap-2 px-3 py-1.5 bg-amber-50 border border-amber-200 rounded-xl text-xs">
              <Zap className="w-4 h-4 text-amber-600" />
              <span className="text-slate-500">ค่าไฟ:</span>
              <span className="font-bold text-amber-700 font-mono">{utilityConfig.elecRatePerUnit} ฿/หน่วย</span>
            </div>

            <div className="flex items-center gap-2 px-3 py-1.5 bg-indigo-50 border border-indigo-200 rounded-xl text-xs">
              <Building className="w-4 h-4 text-indigo-600" />
              <span className="text-slate-500">ส่วนกลาง:</span>
              <span className="font-bold text-indigo-700 font-mono">{utilityConfig.commonFeeMonthly} ฿/ด.</span>
            </div>

            <button
              type="button"
              onClick={() => {
                setTempRates(utilityConfig);
                setShowConfigModal(true);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold shadow-sm transition-all cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>ตั้งราคาต่อหน่วย</span>
            </button>
          </div>
        </div>

        {/* Sub Navigation: Matrix vs All Bills vs Simulator */}
        <div className="flex flex-wrap items-center gap-2 mt-6 pt-4 border-t border-slate-100">
          <button
            type="button"
            onClick={() => setActiveTab('matrix')}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'matrix'
                ? 'bg-indigo-600 text-white shadow-md shadow-indigo-100'
                : 'bg-slate-100 text-slate-600 hover:text-slate-900 hover:bg-slate-200'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span>ตารางจดมิเตอร์รายห้อง (Meter Matrix)</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('all_bills')}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'all_bills'
                ? 'bg-indigo-600 text-white shadow-md shadow-indigo-100'
                : 'bg-slate-100 text-slate-600 hover:text-slate-900 hover:bg-slate-200'
            }`}
          >
            <History className="w-4 h-4" />
            <span>ประวัติการบันทึก & บิลทั้งหมด ({existingBills.length})</span>
            <span className="px-1.5 py-0.2 rounded-full text-[10px] font-mono bg-white/20 text-white font-bold">
              {existingBills.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('simulator')}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'simulator'
                ? 'bg-indigo-600 text-white shadow-md shadow-indigo-100'
                : 'bg-slate-100 text-slate-600 hover:text-slate-900 hover:bg-slate-200'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            <span>เครื่องคิดเลขค่าน้ำ-ไฟด่วน (Instant Sandbox)</span>
          </button>
        </div>
      </div>

      {/* Tab 1: Room-by-Room Meter Matrix */}
      {activeTab === 'matrix' && (
        <div className="space-y-4">
          {/* Controls Bar */}
          <div className="bg-white border border-slate-200 rounded-2xl md:rounded-3xl p-4 shadow-sm flex flex-col md:flex-row justify-between items-stretch md:items-center gap-4">
            <div className="flex flex-wrap items-center gap-3">
              {/* Month Selector */}
              <div className="flex items-center gap-2 bg-slate-50 px-3 py-2 rounded-xl border border-slate-200 text-xs">
                <span className="text-slate-500">รอบบิล:</span>
                <input
                  type="month"
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="bg-transparent text-slate-900 font-bold outline-none cursor-pointer"
                />
              </div>

              {/* Default Due Date for New/Batch Bills */}
              <div className="flex items-center gap-2 bg-slate-50 px-3 py-2 rounded-xl border border-slate-200 text-xs">
                <Calendar className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                <span className="text-slate-500 whitespace-nowrap">วันจ่ายบิล:</span>
                <input
                  type="date"
                  value={defaultDueDate}
                  onChange={(e) => setDefaultDueDate(e.target.value)}
                  className="bg-transparent text-slate-900 font-mono tabular-nums font-bold outline-none cursor-pointer"
                  title="กำหนดวันจ่ายบิลเริ่มต้นเมื่อออกบิลใหม่หรือออกบิลทุกห้อง"
                />
              </div>

              {/* Status Filter */}
              <div className="flex items-center bg-slate-100 p-1 rounded-xl text-xs">
                <button
                  type="button"
                  onClick={() => setStatusFilter('occupied')}
                  className={`px-3 py-1.5 rounded-lg font-medium transition-all cursor-pointer ${
                    statusFilter === 'occupied'
                      ? 'bg-white text-indigo-600 font-bold shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  เฉพาะห้องที่มีคนพัก ({rooms.filter(r => r.status === 'occupied' || Boolean(getRoomOccupant(r, tenants, bookings))).length})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('all')}
                  className={`px-3 py-1.5 rounded-lg font-medium transition-all cursor-pointer ${
                    statusFilter === 'all'
                      ? 'bg-white text-indigo-600 font-bold shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  ทุกห้อง ({rooms.length})
                </button>
              </div>
            </div>

            {/* Batch Actions */}
            <div className="flex flex-wrap items-center gap-2">
              {onBatchUpdateBillDates && existingBills.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setBatchDateInitialSelectedIds(undefined);
                    setShowBatchDateModal(true);
                  }}
                  className="w-full sm:w-auto px-3.5 py-2.5 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Calendar className="w-4 h-4 text-indigo-600" />
                  <span>แก้วันจ่ายบิลพร้อมกัน</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowBatchLineModal(true)}
                className="w-full sm:w-auto px-4 py-2.5 bg-[#06C755] hover:bg-[#05b34c] text-white rounded-xl text-xs font-bold shadow-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                <MessageCircle className="w-4 h-4" />
                <span>ส่งบิล LINE รวดเดียว (รายห้อง)</span>
              </button>

              <button
                type="button"
                onClick={handleBatchGenerate}
                className="w-full sm:w-auto px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold shadow-md shadow-indigo-100 flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                <FileText className="w-4 h-4" />
                <span>ออกใบแจ้งหนี้อัตโนมัติทุกห้อง (Batch Bill)</span>
              </button>
            </div>
          </div>

          {/* Meter Entry Matrix Table */}
          <div className="bg-white border border-slate-200 rounded-2xl md:rounded-3xl overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-slate-100 text-slate-500 uppercase tracking-wider text-[11px]">
                    <th className="py-3.5 px-4 font-semibold">ห้อง / ผู้เช่า</th>
                    <th className="py-3.5 px-3 font-semibold text-center bg-sky-50/50 text-sky-700">
                      <div className="flex items-center justify-center gap-1">
                        <Droplets className="w-3.5 h-3.5" />
                        <span>มิเตอร์น้ำเดิม</span>
                      </div>
                    </th>
                    <th className="py-3.5 px-3 font-semibold text-center bg-sky-50 text-sky-800">
                      <span>มิเตอร์น้ำใหม่</span>
                    </th>
                    <th className="py-3.5 px-3 font-semibold text-center text-sky-700">
                      <span>ใช้น้ำ (หน่วย/บาท)</span>
                    </th>
                    <th className="py-3.5 px-3 font-semibold text-center bg-amber-50/50 text-amber-700">
                      <div className="flex items-center justify-center gap-1">
                        <Zap className="w-3.5 h-3.5" />
                        <span>มิเตอร์ไฟเดิม</span>
                      </div>
                    </th>
                    <th className="py-3.5 px-3 font-semibold text-center bg-amber-50 text-amber-800">
                      <span>มิเตอร์ไฟใหม่</span>
                    </th>
                    <th className="py-3.5 px-3 font-semibold text-center text-amber-700">
                      <span>ใช้ไฟ (หน่วย/บาท)</span>
                    </th>
                    <th className="py-3.5 px-3 font-semibold text-right">ค่าเช่า + ส่วนกลาง</th>
                    <th className="py-3.5 px-4 font-semibold text-right text-emerald-700">ยอดรวมทั้งสิ้น</th>
                    <th className="py-3.5 px-4 font-semibold text-center whitespace-nowrap min-w-[280px]">จัดการ & ออกบิล</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRooms.map((room) => {
                    const draft = meterDrafts[room.id] || {
                      prevWater: room.previousWaterMeter,
                      currWater: room.currentWaterMeter,
                      prevElec: room.previousElecMeter,
                      currElec: room.currentElecMeter,
                      otherFee: 0,
                      otherNote: '',
                      discount: 0,
                    };

                    const waterUnits = Math.max(0, draft.currWater - draft.prevWater);
                    const waterCost = waterUnits * utilityConfig.waterRatePerUnit;
                    const isWaterNegative = draft.currWater < draft.prevWater;

                    const elecUnits = Math.max(0, draft.currElec - draft.prevElec);
                    const elecCost = elecUnits * utilityConfig.elecRatePerUnit;
                    const isElecNegative = draft.currElec < draft.prevElec;
                    const isHighElec = elecUnits > 300;

                    const occupant = getRoomOccupant(room, tenants, bookings);
                    const isRoomOccupied = room.status === 'occupied' || Boolean(occupant);
                    const rentAmount = isRoomOccupied ? resolveRoomRent(room, occupant) : 0;
                    const commonCost = isRoomOccupied ? (utilityConfig.commonFeeMonthly + utilityConfig.trashFeeMonthly) : 0;
                    const totalRoomBill = isRoomOccupied ? (rentAmount + commonCost + waterCost + elecCost) : (waterCost + elecCost);

                    // Existing bill status if already generated (always compare against latest bill for this room & month)
                    const existingBill = findLatestBillForRoomMonth(existingBills, room, selectedMonth);

                    // Check if meter reading or room rent in draft differs from what was saved in the existing bill
                    const isMeterModifiedFromBill = existingBill ? (
                      draft.currWater !== existingBill.currWaterMeter ||
                      draft.currElec !== existingBill.currElecMeter ||
                      draft.prevWater !== existingBill.prevWaterMeter ||
                      draft.prevElec !== existingBill.prevElecMeter
                    ) : false;
                    const isRentModifiedFromBill = existingBill ? existingBill.roomRentAmount !== rentAmount : false;

                    // Room bills count for electricity tracking
                    const roomBillsCount = existingBills.filter(
                      b => b.roomId === room.id || b.roomNumber === room.number
                    ).length;

                    return (
                      <tr 
                        key={room.id} 
                        className={`hover:bg-slate-50/70 transition-colors ${
                          !isRoomOccupied ? 'opacity-60 bg-slate-50/30' : ''
                        }`}
                      >
                        {/* Room & Tenant */}
                        <td className="py-3.5 px-4">
                          <div className="flex items-start gap-2.5">
                            <span className="w-11 h-9 rounded-lg bg-slate-100 border border-slate-200 font-bold text-slate-800 flex items-center justify-center text-sm font-mono shrink-0">
                              {room.number}
                            </span>
                            <div>
                              <div className="font-semibold text-slate-900">
                                {occupant ? (
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span>{occupant.name}</span>
                                    <span className={`text-[10px] px-1.5 py-0.2 rounded font-medium ${
                                      occupant.rentalType === 'daily'
                                        ? 'bg-sky-50 text-sky-700 border border-sky-200'
                                        : 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                                    }`}>
                                      {occupant.rentalType === 'daily' ? 'รายวัน' : 'รายเดือน'}
                                    </span>
                                  </div>
                                ) : (
                                  <span className="text-slate-400 font-normal italic">ไม่มีผู้เช่า</span>
                                )}
                              </div>
                              {occupant?.phone && (
                                <div className="text-[11px] text-slate-500 font-mono">
                                  📞 {occupant.phone}
                                </div>
                              )}
                              <div className="text-[11px] text-slate-500 flex items-center gap-2">
                                <span>{room.type}</span>
                                <span>•</span>
                                <span>ชั้น {room.floor}</span>
                              </div>
                              <button
                                type="button"
                                onClick={() => setSelectedRoomForHistory(room)}
                                className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200/80 text-[10px] font-semibold transition-colors cursor-pointer"
                                title={`คลิกเพื่อดูประวัติการบันทึกค่าไฟ ${roomBillsCount} ครั้งของห้อง ${room.number}`}
                              >
                                <History className="w-2.5 h-2.5 text-amber-600" />
                                <span>ประวัติค่าไฟ ({roomBillsCount} ครั้ง)</span>
                              </button>
                            </div>
                          </div>
                        </td>

                        {/* Prev Water Meter */}
                        <td className="py-3 px-3 text-center bg-sky-50/30">
                          <input
                            type="number"
                            value={draft.prevWater}
                            onChange={(e) => handleMeterChange(room.id, 'prevWater', parseFloat(e.target.value))}
                            className="w-16 bg-white border border-sky-200 rounded-lg py-1 px-1.5 text-center text-sky-800 font-mono text-xs focus:ring-1 focus:ring-sky-400 outline-none"
                          />
                        </td>

                        {/* Current Water Meter (Editable) */}
                        <td className="py-3 px-3 text-center bg-sky-50/50">
                          <div className="flex flex-col items-center">
                            <input
                              type="number"
                              value={draft.currWater}
                              onChange={(e) => handleMeterChange(room.id, 'currWater', parseFloat(e.target.value))}
                              className={`w-20 bg-white border rounded-lg py-1.5 px-2 text-center text-slate-900 font-mono font-bold text-sm outline-none transition-all ${
                                isWaterNegative 
                                   ? 'border-rose-400 bg-rose-50 text-rose-700' 
                                  : 'border-sky-300 focus:border-sky-500 focus:ring-2 focus:ring-sky-100'
                              }`}
                              placeholder="ใส่เลข"
                            />
                            {isWaterNegative && (
                              <span className="text-[10px] text-rose-600 mt-0.5">มิเตอร์น้อยกว่าเดิม</span>
                            )}
                          </div>
                        </td>

                        {/* Water Calc Result */}
                        <td className="py-3 px-3 text-center">
                          <div className="font-mono font-bold text-sky-700">{waterUnits} หน่วย</div>
                          <div className="text-[11px] text-slate-500">{formatCurrency(waterCost)}</div>
                        </td>

                        {/* Prev Elec Meter */}
                        <td className="py-3 px-3 text-center bg-amber-50/30">
                          <div className="flex flex-col items-center gap-1.5">
                            <input
                              type="number"
                              value={draft.prevElec}
                              onChange={(e) => handleMeterChange(room.id, 'prevElec', parseFloat(e.target.value))}
                              className="w-20 bg-white border border-amber-200 rounded-lg py-1 px-1.5 text-center text-amber-800 font-mono text-xs focus:ring-1 focus:ring-amber-400 outline-none"
                            />
                            <input
                              id={`upload-prev-elec-${room.id}`}
                              type="file"
                              accept="image/*"
                              className="sr-only"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) void handleUploadElecMeterImage(room.id, 'prevElecImage', file);
                                e.target.value = '';
                              }}
                            />
                            {draft.prevElecImage ? (
                              <div className="relative group flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => setPhotoLightboxRoomId(room.id)}
                                  className="relative w-14 h-9 rounded-lg overflow-hidden border border-amber-300 shadow-2xs cursor-pointer block bg-slate-900"
                                  title="คลิกเพื่อดู/เปรียบเทียบรูปมิเตอร์ไฟเดิม-ใหม่"
                                >
                                  <img
                                    src={draft.prevElecImage}
                                    alt={`มิเตอร์ไฟเดิม ${room.number}`}
                                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                                  />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveElecMeterImage(room.id, 'prevElecImage')}
                                  className="w-5 h-5 rounded-md bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 flex items-center justify-center cursor-pointer"
                                  title="ลบรูปมิเตอร์ไฟเดิม"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ) : (
                              <label
                                htmlFor={`upload-prev-elec-${room.id}`}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white hover:bg-amber-50 text-amber-700 border border-amber-200/80 text-[10px] font-medium cursor-pointer transition-colors"
                                title="แนบรูปมิเตอร์ไฟเดิม"
                              >
                                <Camera className="w-3 h-3" />
                                <span>{uploadingElecPhotoKey === `${room.id}:prevElecImage` ? 'กำลังอัปโหลด...' : 'แนบรูปเดิม'}</span>
                              </label>
                            )}
                          </div>
                        </td>

                        {/* Current Elec Meter (Editable) */}
                        <td className="py-3 px-3 text-center bg-amber-50/50">
                          <div className="flex flex-col items-center gap-1.5">
                            <input
                              type="number"
                              value={draft.currElec}
                              onChange={(e) => handleMeterChange(room.id, 'currElec', parseFloat(e.target.value))}
                              className={`w-24 bg-white border rounded-lg py-1.5 px-2 text-center text-slate-900 font-mono font-bold text-sm outline-none transition-all ${
                                isElecNegative 
                                  ? 'border-rose-400 bg-rose-50 text-rose-700' 
                                  : 'border-amber-300 focus:border-amber-500 focus:ring-2 focus:ring-amber-100'
                              }`}
                              placeholder="ใส่เลข"
                            />
                            {isHighElec && (
                              <span className="text-[10px] text-amber-700 flex items-center gap-0.5">
                                <AlertTriangle className="w-2.5 h-2.5 text-amber-600" /> ใช้ไฟเยอะ
                              </span>
                            )}
                            <input
                              id={`upload-curr-elec-${room.id}`}
                              type="file"
                              accept="image/*"
                              className="sr-only"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) void handleUploadElecMeterImage(room.id, 'currElecImage', file);
                                e.target.value = '';
                              }}
                            />
                            {draft.currElecImage ? (
                              <div className="relative group flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => setPhotoLightboxRoomId(room.id)}
                                  className="relative w-14 h-9 rounded-lg overflow-hidden border border-amber-400 shadow-2xs cursor-pointer block bg-slate-900"
                                  title="คลิกเพื่อดู/เปรียบเทียบรูปมิเตอร์ไฟเดิม-ใหม่"
                                >
                                  <img
                                    src={draft.currElecImage}
                                    alt={`มิเตอร์ไฟใหม่ ${room.number}`}
                                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                                  />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveElecMeterImage(room.id, 'currElecImage')}
                                  className="w-5 h-5 rounded-md bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 flex items-center justify-center cursor-pointer"
                                  title="ลบรูปมิเตอร์ไฟใหม่"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ) : (
                              <label
                                htmlFor={`upload-curr-elec-${room.id}`}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white hover:bg-amber-50 text-amber-800 border border-amber-300 text-[10px] font-semibold cursor-pointer transition-colors"
                                title="แนบรูปมิเตอร์ไฟใหม่"
                              >
                                <Camera className="w-3 h-3" />
                                <span>{uploadingElecPhotoKey === `${room.id}:currElecImage` ? 'กำลังอัปโหลด...' : 'แนบรูปใหม่'}</span>
                              </label>
                            )}
                          </div>
                        </td>

                        {/* Elec Calc Result */}
                        <td className="py-3 px-3 text-center">
                          <div className="font-mono font-bold text-amber-700">{elecUnits} หน่วย</div>
                          <div className="text-[11px] text-slate-500">{formatCurrency(elecCost)}</div>
                        </td>

                        {/* Rent + Common */}
                        <td className="py-3 px-3 text-right">
                          {editingRentRoomId === room.id && isRoomOccupied ? (
                            <div className="inline-flex flex-col items-end gap-1">
                              <div className="flex items-center gap-1">
                                <span className="text-[11px] text-slate-400 font-mono">฿</span>
                                <input
                                  type="number"
                                  min={0}
                                  autoFocus
                                  onFocus={(e) => e.target.select()}
                                  value={editingRentInput}
                                  onChange={(e) => setEditingRentInput(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      handleSaveInlineRent(room, occupant?.rentalType === 'daily' ? 'daily' : 'monthly');
                                    } else if (e.key === 'Escape') {
                                      setEditingRentRoomId(null);
                                    }
                                  }}
                                  className="w-20 bg-white border border-indigo-400 rounded-lg px-1.5 py-0.5 text-right font-mono font-bold text-slate-900 text-xs outline-none focus:ring-2 focus:ring-indigo-200"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleSaveInlineRent(room, occupant?.rentalType === 'daily' ? 'daily' : 'monthly')}
                                  className="p-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md cursor-pointer"
                                  title="บันทึกราคาค่าเช่า"
                                >
                                  <Check className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingRentRoomId(null)}
                                  className="p-1 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-md cursor-pointer"
                                  title="ยกเลิก"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                              <div className="text-[11px] text-slate-500">ส่วนกลาง +{commonCost}฿</div>
                            </div>
                          ) : (
                            <div>
                              {isRoomOccupied && onUpdateRoomRate ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingRentRoomId(room.id);
                                    setEditingRentInput(String(rentAmount));
                                  }}
                                  className="group inline-flex items-center gap-1 font-mono font-semibold text-slate-800 hover:text-indigo-700 cursor-pointer transition-colors"
                                  title="คลิกเพื่อแก้ไขราคาค่าเช่าห้องนี้"
                                >
                                  <span>{formatCurrency(rentAmount)}</span>
                                  <Edit3 className="w-3 h-3 text-slate-400 group-hover:text-indigo-600 transition-colors" />
                                </button>
                              ) : (
                                <div className="font-mono font-semibold text-slate-800">{formatCurrency(rentAmount)}</div>
                              )}
                              <div className="text-[11px] text-slate-500">ส่วนกลาง +{commonCost}฿</div>
                            </div>
                          )}
                        </td>

                        {/* Total Bill Amount */}
                        <td className="py-3 px-4 text-right">
                          <div className="font-mono font-bold text-slate-900 text-sm">
                            {formatCurrency(totalRoomBill)}
                          </div>
                          {existingBill && (
                            <div className="flex items-center justify-end gap-1 mt-0.5 flex-wrap">
                              <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                existingBill.paymentStatus === 'paid'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-amber-50 text-amber-700 border border-amber-200'
                              }`}>
                                {existingBill.paymentStatus === 'paid' ? 'ชำระแล้ว' : 'ออกบิลแล้ว'}
                              </span>
                              {isBillPendingLineSlipReview(existingBill) && (
                                <button
                                  type="button"
                                  onClick={() => onOpenInvoiceModal(existingBill)}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-[#06C755]/10 text-[#059c42] border border-[#06C755]/30 hover:bg-[#06C755]/20 cursor-pointer transition-colors"
                                  title="ผู้เช่าส่งสลิปโอนเงินผ่าน LINE แล้ว คลิกเพื่อตรวจสอบ"
                                >
                                  <ImageIcon className="w-2.5 h-2.5" />
                                  <span>มีสลิปรอตรวจ</span>
                                </button>
                              )}
                              {(isMeterModifiedFromBill || isRentModifiedFromBill) && (
                                <span
                                  className="inline-block px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-700 border border-rose-200"
                                  title={isRentModifiedFromBill ? 'ราคาห้องเปลี่ยนจากบิลเดิม' : 'มิเตอร์เปลี่ยนจากบิลเดิม'}
                                >
                                  {isRentModifiedFromBill && !isMeterModifiedFromBill ? 'ราคาเปลี่ยน' : 'ข้อมูลเปลี่ยน'}
                                </span>
                              )}
                            </div>
                          )}
                        </td>

                        {/* Action Buttons */}
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1.5 flex-nowrap">
                            <button
                              type="button"
                              onClick={() => setSelectedRoomForHistory(room)}
                              className="p-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 rounded-lg transition-all cursor-pointer border border-amber-200/80 shrink-0"
                              title={`ดูประวัติค่าไฟและบิลของห้อง ${room.number} (ห้องนี้มีบิลทั้งหมด ${roomBillsCount} ครั้ง)`}
                            >
                              <History className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                // Reset meter back to saved bill (if issued for this month) or previous room meter
                                const resetWaterPrev = existingBill ? existingBill.prevWaterMeter : room.previousWaterMeter;
                                const resetWaterCurr = existingBill ? existingBill.currWaterMeter : room.previousWaterMeter;
                                const resetElecPrev = existingBill ? existingBill.prevElecMeter : room.previousElecMeter;
                                const resetElecCurr = existingBill ? existingBill.currElecMeter : room.previousElecMeter;
                                dirtyRoomsRef.current[room.id] = false;
                                setMeterDrafts((prev) => ({
                                  ...prev,
                                  [room.id]: {
                                    ...prev[room.id],
                                    prevWater: resetWaterPrev,
                                    currWater: resetWaterCurr,
                                    prevElec: resetElecPrev,
                                    currElec: resetElecCurr,
                                  },
                                }));
                              }}
                              className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-700 rounded-lg transition-all cursor-pointer shrink-0"
                              title="ล้าง/รีเซ็ตมิเตอร์กลับเป็นค่าเดิม"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => handleSaveMeters(room.id)}
                              className="p-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-lg transition-all cursor-pointer border border-emerald-200/60 shrink-0"
                              title="บันทึกเลขมิเตอร์"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>

                            {existingBill ? (
                              <div className="flex items-center gap-1.5 shrink-0">
                                {(isMeterModifiedFromBill || isRentModifiedFromBill) ? (
                                  <button
                                    type="button"
                                    onClick={() => handleCreateBill(room)}
                                    className="flex items-center gap-1 px-2.5 py-1.5 bg-amber-500 hover:bg-amber-600 text-white font-bold rounded-lg text-xs shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0"
                                    title="ข้อมูลค่าเช่า/มิเตอร์มีการเปลี่ยนแปลง! กดเพื่อคำนวณและออกบิลฉบับแก้ไขใหม่"
                                  >
                                    <Sparkles className="w-3.5 h-3.5 text-amber-100" />
                                    <span className="whitespace-nowrap">ออกบิลใหม่</span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleCreateBill(room)}
                                    className="flex items-center gap-1 px-2 py-1.5 bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 border border-slate-200 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0"
                                    title="กดเพื่อออกบิลใหม่หรือคำนวณซ้ำ"
                                  >
                                    <RefreshCw className="w-3.5 h-3.5 text-slate-500" />
                                    <span className="whitespace-nowrap">ออกบิลใหม่</span>
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => onOpenInvoiceModal(existingBill)}
                                  className="flex items-center gap-1 px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0"
                                  title="ดูใบแจ้งหนี้"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span className="whitespace-nowrap">ดูบิล</span>
                                </button>
                                
                                {onDeleteBill && (
                                  <button
                                    type="button"
                                    onClick={() => setBillToDelete(existingBill)}
                                    className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-lg transition-all cursor-pointer shrink-0"
                                    title="ลบบิล/ยกเลิกใบแจ้งหนี้นี้"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            ) : isRoomOccupied ? (
                              <button
                                type="button"
                                onClick={() => handleCreateBill(room)}
                                className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0"
                                title="ออกใบแจ้งหนี้ห้องนี้"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                <span className="whitespace-nowrap">ออกบิล</span>
                              </button>
                            ) : (
                              <span 
                                className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 text-slate-400 border border-slate-200 rounded-lg text-xs font-medium cursor-not-allowed select-none"
                                title="ห้องว่าง ไม่มีผู้เช่าพักอาศัย ไม่สามารถออกบิลได้"
                              >
                                <span className="w-1.5 h-1.5 rounded-full bg-slate-300"></span>
                                <span>ห้องว่าง</span>
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: All Utility Records & Room Billing History */}
      {activeTab === 'all_bills' && (
        <div className="space-y-5">
          {/* Summary Stat Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
              <div className="flex items-center justify-between text-slate-500 mb-1">
                <span className="text-xs font-medium">บันทึกบิลทั้งหมด</span>
                <FileText className="w-4 h-4 text-indigo-600" />
              </div>
              <div className="text-xl font-bold text-slate-900 font-mono">
                {allBillsStats.totalCount} <span className="text-xs font-normal text-slate-500 font-sans">ฉบับ</span>
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                รวมทุกห้องในระบบ
              </div>
            </div>

            <div className="bg-white border border-amber-200/80 rounded-2xl p-4 shadow-xs bg-amber-50/20">
              <div className="flex items-center justify-between text-amber-800 mb-1">
                <span className="text-xs font-medium">การใช้ไฟฟ้ารวม</span>
                <Zap className="w-4 h-4 text-amber-600" />
              </div>
              <div className="text-xl font-bold text-amber-900 font-mono">
                {formatNumber(allBillsStats.totalElecUnits)} <span className="text-xs font-normal text-amber-700 font-sans">หน่วย</span>
              </div>
              <div className="text-[11px] text-amber-700 font-mono mt-1">
                รวม {formatCurrency(allBillsStats.totalElecCost)}
              </div>
            </div>

            <div className="bg-white border border-sky-200/80 rounded-2xl p-4 shadow-xs bg-sky-50/20">
              <div className="flex items-center justify-between text-sky-800 mb-1">
                <span className="text-xs font-medium">การใช้น้ำประปารวม</span>
                <Droplets className="w-4 h-4 text-sky-600" />
              </div>
              <div className="text-xl font-bold text-sky-900 font-mono">
                {formatNumber(allBillsStats.totalWaterUnits)} <span className="text-xs font-normal text-sky-700 font-sans">หน่วย</span>
              </div>
              <div className="text-[11px] text-sky-700 font-mono mt-1">
                รวม {formatCurrency(allBillsStats.totalWaterCost)}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
              <div className="flex items-center justify-between text-slate-500 mb-1">
                <span className="text-xs font-medium">ยอดเรียกเก็บรวม</span>
                <BarChart3 className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="text-xl font-bold text-slate-900 font-mono">
                {formatCurrency(allBillsStats.grandTotal)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
                <span className="text-emerald-700 font-semibold">ชำระแล้ว {formatCurrency(allBillsStats.paidAmount)}</span>
              </div>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="bg-white border border-slate-200 rounded-2xl md:rounded-3xl p-4 shadow-xs flex flex-col md:flex-row justify-between items-stretch md:items-center gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Room Filter */}
              <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-xl text-xs">
                <Building className="w-3.5 h-3.5 text-slate-500" />
                <select
                  value={historyRoomFilter}
                  onChange={(e) => setHistoryRoomFilter(e.target.value)}
                  className="bg-transparent text-slate-800 font-medium outline-none cursor-pointer"
                >
                  <option value="all">ทุกห้อง ({rooms.length} ห้อง)</option>
                  {rooms.map(r => {
                    const occ = getRoomOccupant(r, tenants, bookings);
                    return (
                      <option key={r.id} value={r.id}>
                        ห้อง {r.number} {occ ? `(${occ.name})` : ''}
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* Month Filter */}
              <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-xl text-xs">
                <Clock className="w-3.5 h-3.5 text-slate-500" />
                <select
                  value={historyMonthFilter}
                  onChange={(e) => setHistoryMonthFilter(e.target.value)}
                  className="bg-transparent text-slate-800 font-medium outline-none cursor-pointer"
                >
                  <option value="all">ทุกรอบเดือน</option>
                  {availableMonths.map(m => (
                    <option key={m} value={m}>รอบบิล {m}</option>
                  ))}
                </select>
              </div>

              {/* Status Filter */}
              <div className="flex items-center bg-slate-100 p-1 rounded-xl text-xs">
                <button
                  type="button"
                  onClick={() => setHistoryStatusFilter('all')}
                  className={`px-3 py-1 rounded-lg font-medium transition-all cursor-pointer ${
                    historyStatusFilter === 'all'
                      ? 'bg-white text-indigo-600 font-bold shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  ทั้งหมด ({existingBills.length})
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryStatusFilter('paid')}
                  className={`px-3 py-1 rounded-lg font-medium transition-all cursor-pointer ${
                    historyStatusFilter === 'paid'
                      ? 'bg-white text-emerald-700 font-bold shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  ชำระแล้ว ({existingBills.filter(b => b.paymentStatus === 'paid').length})
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryStatusFilter('unpaid')}
                  className={`px-3 py-1 rounded-lg font-medium transition-all cursor-pointer ${
                    historyStatusFilter === 'unpaid'
                      ? 'bg-white text-amber-700 font-bold shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  รอชำระ ({existingBills.filter(b => b.paymentStatus === 'unpaid').length})
                </button>
              </div>
            </div>

            {/* Search Input & Batch Actions */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:flex-initial">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="ค้นหาห้อง, ผู้เช่า, เลขที่บิล..."
                  value={historySearchQuery}
                  onChange={(e) => setHistorySearchQuery(e.target.value)}
                  className="w-full md:w-52 bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-800 outline-none focus:bg-white focus:border-indigo-500"
                />
              </div>
              {onBatchUpdateBillDates && (
                <button
                  type="button"
                  onClick={() => {
                    const checked = filteredAllBills
                      .filter((b) => selectedHistoryBillIds[b.id])
                      .map((b) => b.id);
                    setBatchDateInitialSelectedIds(checked.length > 0 ? checked : undefined);
                    setShowBatchDateModal(true);
                  }}
                  className="px-3.5 py-1.5 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                >
                  <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                  <span>แก้วันจ่ายบิลพร้อมกัน</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowBatchLineModal(true)}
                className="px-3.5 py-1.5 bg-[#06C755] hover:bg-[#05b34c] text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer transition-colors whitespace-nowrap"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>ส่งบิล LINE รวดเดียว</span>
              </button>
            </div>
          </div>

          {/* Inline Bulk Date Action Bar when rows are checked */}
          {onBatchUpdateBillDates && (() => {
            const selectedInTable = filteredAllBills.filter((b) => selectedHistoryBillIds[b.id]);
            if (selectedInTable.length === 0) return null;
            return (
              <div className="bg-indigo-50/80 border border-indigo-200 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2 font-semibold text-indigo-950">
                  <CheckCircle2 className="w-4 h-4 text-indigo-600 shrink-0" />
                  <span>
                    เลือกแล้ว <strong className="font-mono tabular-nums">{selectedInTable.length}</strong> บิล — ตั้งวันจ่ายบิลให้เหมือนกันทุกบิลที่เลือก:
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="date"
                    value={quickBulkDueDate}
                    onChange={(e) => setQuickBulkDueDate(e.target.value)}
                    className="bg-white border border-indigo-300 rounded-lg px-2.5 py-1.5 text-xs font-mono tabular-nums font-bold text-slate-900 outline-none cursor-pointer"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!quickBulkDueDate) return;
                      onBatchUpdateBillDates(
                        selectedInTable.map((b) => ({ billId: b.id, dueDate: quickBulkDueDate }))
                      );
                      setSavedSuccessMsg(
                        `อัปเดตวันจ่ายบิลทั้ง ${selectedInTable.length} รายการเป็นวันที่ ${formatDateThai(quickBulkDueDate)} เรียบร้อยแล้ว`
                      );
                      setTimeout(() => setSavedSuccessMsg(null), 3500);
                    }}
                    className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-bold transition-colors whitespace-nowrap cursor-pointer"
                  >
                    ใช้วันเดียวกันทั้ง {selectedInTable.length} บิล
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBatchDateInitialSelectedIds(selectedInTable.map((b) => b.id));
                      setShowBatchDateModal(true);
                    }}
                    className="px-3 py-1.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 rounded-lg font-semibold transition-colors whitespace-nowrap cursor-pointer"
                  >
                    ปรับแยก / แก้วันอื่น
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedHistoryBillIds({})}
                    className="px-2.5 py-1.5 text-slate-500 hover:text-slate-800 font-medium cursor-pointer"
                  >
                    ล้างที่เลือก
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Bills List Table */}
          <div className="bg-white border border-slate-200 rounded-2xl md:rounded-3xl overflow-hidden shadow-sm">
            {filteredAllBills.length === 0 ? (
              <div className="text-center py-12 px-4 space-y-3">
                <div className="w-12 h-12 bg-slate-100 text-slate-400 rounded-2xl flex items-center justify-center mx-auto">
                  <FileText className="w-6 h-6" />
                </div>
                <h4 className="text-sm font-bold text-slate-800">ไม่พบรายการบันทึกบิลตามเงื่อนไข</h4>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  ลองเปลี่ยนตัวกรอง หรือจดบันทึกมิเตอร์และออกบิลในแท็บ "ตารางจดมิเตอร์รายห้อง"
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50/80 border-b border-slate-100 text-slate-500 uppercase tracking-wider text-[11px]">
                      {onBatchUpdateBillDates && (
                        <th className="py-3 pl-4 pr-1 w-9">
                          <input
                            type="checkbox"
                            checked={
                              filteredAllBills.length > 0 &&
                              filteredAllBills.every((b) => selectedHistoryBillIds[b.id])
                            }
                            onChange={(e) => {
                              const checked = e.target.checked;
                              const next = { ...selectedHistoryBillIds };
                              for (const b of filteredAllBills) {
                                next[b.id] = checked;
                              }
                              setSelectedHistoryBillIds(next);
                            }}
                            className="w-4 h-4 rounded accent-indigo-600 cursor-pointer"
                            aria-label="เลือกบิลทั้งหมดในหน้านี้"
                          />
                        </th>
                      )}
                      <th className="py-3 px-4 font-semibold">ห้อง / ผู้เช่า</th>
                      <th className="py-3 px-3 font-semibold">รอบเดือน / วันจ่ายบิล</th>
                      <th className="py-3 px-3 font-semibold text-center bg-amber-50/40 text-amber-800">มิเตอร์ไฟฟ้า (kWh)</th>
                      <th className="py-3 px-3 font-semibold text-center bg-sky-50/40 text-sky-800">มิเตอร์น้ำ (m³)</th>
                      <th className="py-3 px-3 font-semibold text-right">ค่าเช่า + ส่วนกลาง</th>
                      <th className="py-3 px-4 font-semibold text-right">ยอดรวมสุทธิ</th>
                      <th className="py-3 px-3 font-semibold text-center">สถานะ</th>
                      <th className="py-3 px-4 font-semibold text-center">การจัดการ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {filteredAllBills.map((bill) => {
                      const matchedRoom = rooms.find(r => r.id === bill.roomId || r.number === bill.roomNumber);
                      const isPaid = bill.paymentStatus === 'paid';
                      const roomBillsCount = existingBills.filter(
                        b => b.roomId === bill.roomId || b.roomNumber === bill.roomNumber
                      ).length;

                      return (
                        <tr
                          key={bill.id}
                          className={`transition-colors ${
                            selectedHistoryBillIds[bill.id] ? 'bg-indigo-50/40 hover:bg-indigo-50/60' : 'hover:bg-slate-50/70'
                          }`}
                        >
                          {onBatchUpdateBillDates && (
                            <td className="py-3.5 pl-4 pr-1">
                              <input
                                type="checkbox"
                                checked={Boolean(selectedHistoryBillIds[bill.id])}
                                onChange={() =>
                                  setSelectedHistoryBillIds((prev) => ({
                                    ...prev,
                                    [bill.id]: !prev[bill.id],
                                  }))
                                }
                                className="w-4 h-4 rounded accent-indigo-600 cursor-pointer"
                                aria-label={`เลือกบิลห้อง ${bill.roomNumber}`}
                              />
                            </td>
                          )}
                          {/* Room & Tenant */}
                          <td className="py-3.5 px-4">
                            <div className="flex items-center gap-2.5">
                              <span className="w-10 h-8 rounded-lg bg-slate-100 border border-slate-200 font-bold text-slate-800 flex items-center justify-center text-xs font-mono">
                                {bill.roomNumber}
                              </span>
                              <div>
                                <div className="font-semibold text-slate-900">{bill.tenantName}</div>
                                {matchedRoom && (
                                  <button
                                    type="button"
                                    onClick={() => setSelectedRoomForHistory(matchedRoom)}
                                    className="text-[10px] text-amber-700 hover:text-amber-900 underline flex items-center gap-0.5 mt-0.5 cursor-pointer"
                                    title="ดูประวัติบิลทั้งหมดของห้องนี้"
                                  >
                                    <History className="w-2.5 h-2.5" />
                                    <span>บันทึกแล้ว {roomBillsCount} ครั้ง</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          </td>

                          {/* Month, Bill Number & Editable Due Date */}
                          <td className="py-3 px-3">
                            <div className="font-mono tabular-nums font-bold text-slate-900">{bill.monthYear}</div>
                            <div className="text-[11px] text-slate-400 font-mono tabular-nums">{bill.billNumber}</div>
                            {editingDueBillId === bill.id && onBatchUpdateBillDates ? (
                              <div className="mt-1 flex items-center gap-1">
                                <input
                                  type="date"
                                  value={editingDueInput}
                                  onChange={(e) => setEditingDueInput(e.target.value)}
                                  className="bg-white border border-indigo-400 rounded-md px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-slate-900 outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (editingDueInput) {
                                      onBatchUpdateBillDates([{ billId: bill.id, dueDate: editingDueInput }]);
                                      setSavedSuccessMsg(`อัปเดตวันจ่ายบิลห้อง ${bill.roomNumber} เป็น ${formatDateThai(editingDueInput)} แล้ว`);
                                      setTimeout(() => setSavedSuccessMsg(null), 3000);
                                    }
                                    setEditingDueBillId(null);
                                  }}
                                  className="p-1 bg-indigo-600 text-white rounded hover:bg-indigo-700 cursor-pointer"
                                  title="บันทึกวันจ่ายบิล"
                                >
                                  <Check className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingDueBillId(null)}
                                  className="p-1 bg-slate-100 text-slate-600 rounded hover:bg-slate-200 cursor-pointer"
                                  title="ยกเลิก"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ) : (
                              <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1 flex-wrap">
                                <span className="font-mono tabular-nums">
                                  ครบกำหนด {formatDateThai(bill.dueDate)}
                                </span>
                                {onBatchUpdateBillDates && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingDueBillId(bill.id);
                                      setEditingDueInput(bill.dueDate || '');
                                    }}
                                    className="text-indigo-600 hover:text-indigo-800 p-0.5 rounded hover:bg-indigo-50 cursor-pointer"
                                    title="แก้วันจ่ายบิลรายการนี้"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            )}
                          </td>

                          {/* Electricity Meter */}
                          <td className="py-3 px-3 text-center bg-amber-50/20">
                            {editingElecBillId === bill.id && onUpdateBillMeters ? (
                              (() => {
                                const prevParsed = parseFloat(editPrevElecInput);
                                const currParsed = parseFloat(editCurrElecInput);
                                const valid =
                                  Number.isFinite(prevParsed) &&
                                  Number.isFinite(currParsed) &&
                                  prevParsed >= 0 &&
                                  currParsed >= 0;
                                const previewUnits = valid ? Math.max(0, currParsed - prevParsed) : 0;
                                const previewAmount = previewUnits * (bill.elecRate || 0);
                                const isNegative = valid && currParsed < prevParsed;
                                const saveBillElec = () => {
                                  if (!valid) return;
                                  onUpdateBillMeters(bill.id, {
                                    prevElecMeter: prevParsed,
                                    currElecMeter: currParsed,
                                  });
                                  setEditingElecBillId(null);
                                  setSavedSuccessMsg(
                                    `อัปเดตเลขมิเตอร์ไฟห้อง ${bill.roomNumber} เป็น ${prevParsed} ➔ ${currParsed} (${previewUnits} หน่วย) แล้ว`
                                  );
                                  setTimeout(() => setSavedSuccessMsg(null), 3000);
                                };
                                return (
                                  <div className="inline-flex flex-col items-center gap-1">
                                    <div className="inline-flex items-center gap-1">
                                      <input
                                        type="number"
                                        min={0}
                                        value={editPrevElecInput}
                                        onChange={(e) => setEditPrevElecInput(e.target.value)}
                                        onFocus={(e) => e.target.select()}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') saveBillElec();
                                          if (e.key === 'Escape') setEditingElecBillId(null);
                                        }}
                                        className="w-16 bg-white border border-amber-300 focus:border-amber-500 rounded-md px-1.5 py-0.5 text-center font-mono tabular-nums text-xs text-slate-800 outline-none"
                                        aria-label="เลขมิเตอร์ไฟเดิม"
                                      />
                                      <span className="text-amber-600 font-bold text-xs">➔</span>
                                      <input
                                        type="number"
                                        min={0}
                                        autoFocus
                                        value={editCurrElecInput}
                                        onChange={(e) => setEditCurrElecInput(e.target.value)}
                                        onFocus={(e) => e.target.select()}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') saveBillElec();
                                          if (e.key === 'Escape') setEditingElecBillId(null);
                                        }}
                                        className={`w-16 bg-white border rounded-md px-1.5 py-0.5 text-center font-mono tabular-nums font-bold text-xs outline-none ${
                                          isNegative
                                            ? 'border-rose-400 text-rose-700'
                                            : 'border-amber-400 focus:border-amber-600 text-amber-900'
                                        }`}
                                        aria-label="เลขมิเตอร์ไฟใหม่"
                                      />
                                      <button
                                        type="button"
                                        disabled={!valid}
                                        onClick={saveBillElec}
                                        className="p-1 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white rounded-md cursor-pointer"
                                        title="บันทึกเลขมิเตอร์ไฟ"
                                      >
                                        <Check className="w-3 h-3" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setEditingElecBillId(null)}
                                        className="p-1 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-md cursor-pointer"
                                        title="ยกเลิก"
                                      >
                                        <X className="w-3 h-3" />
                                      </button>
                                    </div>
                                    <div className={`text-[10px] font-mono tabular-nums ${isNegative ? 'text-rose-600 font-semibold' : 'text-amber-700'}`}>
                                      {isNegative ? 'เลขใหม่น้อยกว่าเดิม (0 หน่วย)' : `${previewUnits} หน่วย (${formatCurrency(previewAmount)})`}
                                    </div>
                                  </div>
                                );
                              })()
                            ) : (
                              <>
                                {onUpdateBillMeters ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingElecBillId(bill.id);
                                      setEditPrevElecInput(String(bill.prevElecMeter ?? 0));
                                      setEditCurrElecInput(String(bill.currElecMeter ?? 0));
                                    }}
                                    className="group font-mono tabular-nums text-xs text-amber-900 inline-flex items-center justify-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200/70 hover:border-amber-400 transition-colors cursor-pointer"
                                    title="คลิกเพื่อแก้ไขเลขมิเตอร์ไฟ (เดิม ➔ ใหม่)"
                                  >
                                    <span className="text-slate-500">{bill.prevElecMeter}</span>
                                    <span className="text-amber-600">➔</span>
                                    <span className="font-bold">{bill.currElecMeter}</span>
                                    <Edit3 className="w-2.5 h-2.5 text-amber-600/70 group-hover:text-amber-800 ml-0.5" />
                                  </button>
                                ) : (
                                  <div className="font-mono tabular-nums text-xs text-amber-900">
                                    <span className="text-slate-400">{bill.prevElecMeter}</span>
                                    <span className="mx-1 text-amber-600">➔</span>
                                    <span className="font-bold">{bill.currElecMeter}</span>
                                  </div>
                                )}
                                <div className="font-mono tabular-nums font-bold text-amber-700 text-[11px] mt-0.5">
                                  {bill.elecUnits} หน่วย ({formatCurrency(bill.elecAmount)})
                                </div>
                              </>
                            )}
                            {(bill.prevElecMeterImage || bill.currElecMeterImage) ? (
                              <button
                                type="button"
                                onClick={() => setPhotoLightboxBillId(bill.id)}
                                className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100/80 hover:bg-amber-200 text-amber-900 border border-amber-300 text-[10px] font-semibold cursor-pointer transition-colors"
                                title="คลิกเพื่อดูรูปมิเตอร์ไฟเดิม-ใหม่"
                              >
                                <ImageIcon className="w-3 h-3" />
                                <span>
                                  ดูรูปมิเตอร์ ({bill.prevElecMeterImage && bill.currElecMeterImage ? 'เดิม+ใหม่' : bill.prevElecMeterImage ? 'เดิม' : 'ใหม่'})
                                </span>
                              </button>
                            ) : onUpdateBillMeterImages ? (
                              <button
                                type="button"
                                onClick={() => setPhotoLightboxBillId(bill.id)}
                                className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white hover:bg-amber-50 text-amber-700 border border-dashed border-amber-300 text-[10px] font-medium cursor-pointer transition-colors"
                                title="แนบ/ถ่ายรูปมิเตอร์ไฟ"
                              >
                                <Camera className="w-3 h-3" />
                                <span>+ แนบรูปมิเตอร์</span>
                              </button>
                            ) : null}
                          </td>

                          {/* Water Meter */}
                          <td className="py-3 px-3 text-center bg-sky-50/20">
                            <div className="font-mono text-xs text-sky-900">
                              <span className="text-slate-400">{bill.prevWaterMeter}</span>
                              <span className="mx-1 text-sky-600">➔</span>
                              <span className="font-bold">{bill.currWaterMeter}</span>
                            </div>
                            <div className="font-mono font-bold text-sky-700 text-[11px]">
                              {bill.waterUnits} หน่วย ({formatCurrency(bill.waterAmount)})
                            </div>
                          </td>

                          {/* Rent + Common */}
                          <td className="py-3 px-3 text-right">
                            <div className="font-mono font-semibold text-slate-800">
                              {formatCurrency(bill.roomRentAmount)}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              +ส่วนกลาง {formatCurrency(bill.commonFee + bill.trashFee)}
                            </div>
                          </td>

                          {/* Grand Total */}
                          <td className="py-3 px-4 text-right">
                            <div className="font-mono font-bold text-slate-900 text-sm">
                              {formatCurrency(bill.grandTotal)}
                            </div>
                          </td>

                          {/* Payment Status Toggle */}
                          <td className="py-3 px-3 text-center">
                            <div className="flex flex-col items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  if (onUpdateBillStatus) {
                                    onUpdateBillStatus(bill.id, isPaid ? 'unpaid' : 'paid');
                                  }
                                }}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all cursor-pointer ${
                                  isPaid
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                                    : 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
                                }`}
                                title="คลิกเพื่อสลับสถานะการชำระเงิน"
                              >
                                {isPaid ? (
                                  <>
                                    <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                    <span>ชำระแล้ว</span>
                                  </>
                                ) : (
                                  <>
                                    <AlertTriangle className="w-3 h-3 text-amber-600" />
                                    <span>รอชำระ</span>
                                  </>
                                )}
                              </button>
                              {isBillPendingLineSlipReview(bill) && (
                                <button
                                  type="button"
                                  onClick={() => onOpenInvoiceModal(bill)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-[#06C755]/10 text-[#059c42] border border-[#06C755]/30 hover:bg-[#06C755]/20 cursor-pointer transition-colors"
                                  title="ผู้เช่าส่งสลิปโอนเงินผ่าน LINE แล้ว คลิกเพื่อตรวจสอบ"
                                >
                                  <ImageIcon className="w-2.5 h-2.5" />
                                  <span>ตรวจสลิป LINE</span>
                                </button>
                              )}
                            </div>
                          </td>

                          {/* Actions */}
                          <td className="py-3 px-4 text-center">
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onOpenInvoiceModal(bill)}
                                className="flex items-center gap-1 px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-xs font-semibold transition-all cursor-pointer"
                                title="ดูใบแจ้งหนี้ฉบับเต็ม"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>ดูบิล</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => setLineNotifyBill(bill)}
                                className="flex items-center gap-1 px-2.5 py-1.5 bg-[#06C755] hover:bg-[#05b34c] text-white rounded-lg text-xs font-bold transition-all shadow-xs cursor-pointer"
                                title="ส่งแจ้งเตือนใน LINE"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                                <span>LINE</span>
                              </button>

                              {matchedRoom && (
                                <button
                                  type="button"
                                  onClick={() => setSelectedRoomForHistory(matchedRoom)}
                                  className="p-1.5 bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200/80 rounded-lg transition-all cursor-pointer"
                                  title={`ดูประวัติค่าไฟของห้อง ${matchedRoom.number}`}
                                >
                                  <History className="w-3.5 h-3.5" />
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => setBillToDelete(bill)}
                                className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-lg transition-all cursor-pointer"
                                title="ลบบันทึก/ใบแจ้งหนี้นี้"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 3: Standalone Interactive Meter Sandbox Calculator */}
      {activeTab === 'simulator' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Inputs Column */}
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl md:rounded-3xl p-6 shadow-sm space-y-6">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-indigo-600" />
                  <span>ทดลองคำนวณค่าน้ำค่าไฟด่วน (Live Calculator Playground)</span>
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  ปรับตัวเลขมิเตอร์น้ำและไฟเพื่อทดสอบสูตรคำนวณแบบสดๆ
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSimPrevWater(150);
                  setSimCurrWater(165);
                  setSimPrevElec(2500);
                  setSimCurrElec(2720);
                  setSimRentAmount(5000);
                }}
                className="flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" /> รีเซ็ต
              </button>
            </div>

            {/* Water Meter Section */}
            <div className="bg-sky-50/60 border border-sky-100 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Droplets className="w-5 h-5 text-sky-600" />
                  <span className="font-bold text-sky-900 text-sm">การคำนวณค่าน้ำประปา</span>
                </div>
                <span className="text-xs font-mono font-bold text-sky-700 bg-sky-100 px-2.5 py-0.5 rounded-full border border-sky-200">
                  อัตรา {utilityConfig.waterRatePerUnit} ฿/หน่วย
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs text-slate-600 block mb-1">เลขมิเตอร์น้ำเดิม (รอบก่อน)</label>
                  <input
                    type="number"
                    value={simPrevWater}
                    onChange={(e) => setSimPrevWater(parseFloat(e.target.value) || 0)}
                    className="w-full bg-white border border-slate-200 rounded-xl p-2.5 text-slate-900 font-mono text-sm focus:border-sky-500 outline-none"
                  />
                </div>

                <div>
                  <label className="text-xs text-slate-600 block mb-1">เลขมิเตอร์น้ำใหม่ (รอบปัจจุบัน)</label>
                  <input
                    type="number"
                    value={simCurrWater}
                    onChange={(e) => setSimCurrWater(parseFloat(e.target.value) || 0)}
                    className="w-full bg-white border border-sky-400 rounded-xl p-2.5 text-sky-800 font-mono font-bold text-sm focus:border-sky-500 outline-none"
                  />
                </div>
              </div>

              {/* Water Result formula */}
              <div className="bg-white border border-slate-200 rounded-xl p-3 flex items-center justify-between text-xs font-mono">
                <span className="text-slate-500">
                  สูตร: ({simCurrWater} - {simPrevWater}) = <span className="font-bold text-sky-700">{simWaterUnits} หน่วย</span> × {utilityConfig.waterRatePerUnit} ฿
                </span>
                <span className="text-base font-bold text-sky-700 font-mono">{formatCurrency(simWaterCost)}</span>
              </div>
            </div>

            {/* Electricity Meter Section */}
            <div className="bg-amber-50/60 border border-amber-100 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Zap className="w-5 h-5 text-amber-600" />
                  <span className="font-bold text-amber-900 text-sm">การคำนวณค่าไฟฟ้า</span>
                </div>
                <span className="text-xs font-mono font-bold text-amber-700 bg-amber-100 px-2.5 py-0.5 rounded-full border border-amber-200">
                  อัตรา {utilityConfig.elecRatePerUnit} ฿/หน่วย
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs text-slate-600 block mb-1">เลขมิเตอร์ไฟเดิม (รอบก่อน)</label>
                  <input
                    type="number"
                    value={simPrevElec}
                    onChange={(e) => setSimPrevElec(parseFloat(e.target.value) || 0)}
                    className="w-full bg-white border border-slate-200 rounded-xl p-2.5 text-slate-900 font-mono text-sm focus:border-amber-500 outline-none"
                  />
                </div>

                <div>
                  <label className="text-xs text-slate-600 block mb-1">เลขมิเตอร์ไฟใหม่ (รอบปัจจุบัน)</label>
                  <input
                    type="number"
                    value={simCurrElec}
                    onChange={(e) => setSimCurrElec(parseFloat(e.target.value) || 0)}
                    className="w-full bg-white border border-amber-400 rounded-xl p-2.5 text-amber-800 font-mono font-bold text-sm focus:border-amber-500 outline-none"
                  />
                </div>
              </div>

              {/* Elec Result formula */}
              <div className="bg-white border border-slate-200 rounded-xl p-3 flex items-center justify-between text-xs font-mono">
                <span className="text-slate-500">
                  สูตร: ({simCurrElec} - {simPrevElec}) = <span className="font-bold text-amber-700">{simElecUnits} หน่วย</span> × {utilityConfig.elecRatePerUnit} ฿
                </span>
                <span className="text-base font-bold text-amber-700 font-mono">{formatCurrency(simElecCost)}</span>
              </div>
            </div>

            {/* Rent & Fixed Fees */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
              <div>
                <label className="text-xs text-slate-600 block mb-1">ค่าเช่าห้องต่อเดือน (บาท)</label>
                <input
                  type="number"
                  value={simRentAmount}
                  onChange={(e) => setSimRentAmount(parseFloat(e.target.value) || 0)}
                  className="w-full bg-white border border-slate-200 rounded-xl p-2.5 text-slate-900 font-mono text-sm outline-none"
                />
              </div>

              <div className="flex items-center gap-2 pt-6">
                <input
                  type="checkbox"
                  id="simCommon"
                  checked={simIncludeCommon}
                  onChange={(e) => setSimIncludeCommon(e.target.checked)}
                  className="w-4 h-4 rounded text-indigo-600 accent-indigo-600"
                />
                <label htmlFor="simCommon" className="text-xs text-slate-700 cursor-pointer">
                  รวมค่าส่วนกลาง ({utilityConfig.commonFeeMonthly}฿)
                </label>
              </div>

              <div className="flex items-center gap-2 pt-6">
                <input
                  type="checkbox"
                  id="simInternet"
                  checked={simIncludeInternet}
                  onChange={(e) => setSimIncludeInternet(e.target.checked)}
                  className="w-4 h-4 rounded text-indigo-600 accent-indigo-600"
                />
                <label htmlFor="simInternet" className="text-xs text-slate-700 cursor-pointer">
                  รวมค่าอินเทอร์เน็ต ({utilityConfig.internetFeeMonthly}฿)
                </label>
              </div>
            </div>
          </div>

          {/* Result Card Column: Sleek Indigo Highlight Box */}
          <div className="bg-indigo-900 rounded-3xl p-6 text-white shadow-xl shadow-indigo-200/40 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between border-b border-indigo-800/80 pb-3">
                <span className="text-xs font-bold uppercase tracking-wider text-indigo-200">สรุปผลการคำนวณ</span>
                <span className="px-2 py-0.5 bg-indigo-500/20 text-indigo-200 border border-indigo-400/30 rounded-full text-[11px] font-semibold">
                  คำนวณเรียลไทม์
                </span>
              </div>

              <div className="space-y-3 mt-4 text-xs">
                <div className="flex justify-between py-1.5 border-b border-indigo-800/50">
                  <span className="text-indigo-200">ค่าเช่าห้องพัก:</span>
                  <span className="font-mono font-semibold text-white">{formatCurrency(simRentAmount)}</span>
                </div>

                <div className="flex justify-between py-1.5 border-b border-indigo-800/50 text-cyan-200">
                  <div className="flex items-center gap-1.5">
                    <Droplets className="w-3.5 h-3.5 text-cyan-300" />
                    <span>ค่าน้ำ ({simWaterUnits} หน่วย @ {utilityConfig.waterRatePerUnit}฿):</span>
                  </div>
                  <span className="font-mono font-bold text-white">{formatCurrency(simWaterCost)}</span>
                </div>

                <div className="flex justify-between py-1.5 border-b border-indigo-800/50 text-amber-200">
                  <div className="flex items-center gap-1.5">
                    <Zap className="w-3.5 h-3.5 text-amber-300" />
                    <span>ค่าไฟ ({simElecUnits} หน่วย @ {utilityConfig.elecRatePerUnit}฿):</span>
                  </div>
                  <span className="font-mono font-bold text-white">{formatCurrency(simElecCost)}</span>
                </div>

                {simIncludeCommon && (
                  <div className="flex justify-between py-1.5 border-b border-indigo-800/50">
                    <span className="text-indigo-200">ค่าส่วนกลาง:</span>
                    <span className="font-mono text-indigo-100">{formatCurrency(utilityConfig.commonFeeMonthly)}</span>
                  </div>
                )}

                {simIncludeInternet && (
                  <div className="flex justify-between py-1.5 border-b border-indigo-800/50">
                    <span className="text-indigo-200">ค่าอินเทอร์เน็ต:</span>
                    <span className="font-mono text-indigo-100">{formatCurrency(utilityConfig.internetFeeMonthly)}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-indigo-800/80">
              <div className="bg-indigo-950/60 p-4 rounded-2xl border border-indigo-800/60 text-center">
                <span className="text-xs text-indigo-300 font-medium">ยอดชำระสุทธิทั้งหมด</span>
                <div className="text-2xl sm:text-3xl font-extrabold text-white font-mono mt-1">
                  {formatCurrency(simGrandTotal)}
                </div>
                <div className="flex items-center justify-center gap-3 text-[11px] text-indigo-300 mt-2 font-mono">
                  <span>รวมค่าน้ำ+ไฟ: {formatCurrency(simTotalUtilities)}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Unit Rates Config Modal */}
      <AnimatePresence>
        {showConfigModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-lg bg-white border border-slate-200 rounded-3xl p-6 shadow-2xl space-y-5 text-slate-900"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                <div className="flex items-center gap-2">
                  <Settings className="w-5 h-5 text-indigo-600" />
                  <h3 className="text-lg font-bold text-slate-900">ตั้งค่าราคาต่อหน่วย (Utility Rates)</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowConfigModal(false)}
                  className="text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-4">
                {/* Water Rate */}
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1 flex items-center gap-1.5">
                    <Droplets className="w-3.5 h-3.5 text-sky-600" />
                    <span>อัตราค่าน้ำประปา (บาท / หน่วย)</span>
                  </label>
                  <input
                    type="number"
                    value={tempRates.waterRatePerUnit}
                    onChange={(e) => setTempRates({ ...tempRates, waterRatePerUnit: parseFloat(e.target.value) || 0 })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-slate-900 font-mono text-base focus:bg-white focus:border-indigo-500 outline-none"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">เช่น 18 บาท/หน่วย หรือ 20 บาท/หน่วย ตามระเบียบหอพัก</p>
                </div>

                {/* Electricity Rate */}
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1 flex items-center gap-1.5">
                    <Zap className="w-3.5 h-3.5 text-amber-600" />
                    <span>อัตราค่าไฟฟ้า (บาท / หน่วย)</span>
                  </label>
                  <input
                    type="number"
                    value={tempRates.elecRatePerUnit}
                    onChange={(e) => setTempRates({ ...tempRates, elecRatePerUnit: parseFloat(e.target.value) || 0 })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-slate-900 font-mono text-base focus:bg-white focus:border-indigo-500 outline-none"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">เช่น 7, 8 หรือ 9 บาท/หน่วย</p>
                </div>

                {/* Common Fee & Others */}
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">
                      ค่าบริการส่วนกลาง (บาท/เดือน)
                    </label>
                    <input
                      type="number"
                      value={tempRates.commonFeeMonthly}
                      onChange={(e) => setTempRates({ ...tempRates, commonFeeMonthly: parseFloat(e.target.value) || 0 })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-slate-900 font-mono text-sm outline-none"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">
                      ค่าอินเทอร์เน็ต (บาท/เดือน)
                    </label>
                    <input
                      type="number"
                      value={tempRates.internetFeeMonthly}
                      onChange={(e) => setTempRates({ ...tempRates, internetFeeMonthly: parseFloat(e.target.value) || 0 })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-slate-900 font-mono text-sm outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">
                      ค่าจอดรถยนต์ (บาท/เดือน)
                    </label>
                    <input
                      type="number"
                      value={tempRates.parkingFeeMonthly}
                      onChange={(e) => setTempRates({ ...tempRates, parkingFeeMonthly: parseFloat(e.target.value) || 0 })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-slate-900 font-mono text-sm outline-none"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">
                      ค่าเก็บขยะ (บาท/เดือน)
                    </label>
                    <input
                      type="number"
                      value={tempRates.trashFeeMonthly}
                      onChange={(e) => setTempRates({ ...tempRates, trashFeeMonthly: parseFloat(e.target.value) || 0 })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-slate-900 font-mono text-sm outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowConfigModal(false)}
                  className="px-4 py-2 bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-xl text-xs font-semibold cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onUpdateUtilityConfig(tempRates);
                    setShowConfigModal(false);
                    setSavedSuccessMsg('บันทึกอัตราค่าบริการใหม่เรียบร้อยแล้ว');
                    setTimeout(() => setSavedSuccessMsg(null), 3000);
                  }}
                  className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-semibold shadow-md shadow-indigo-100 cursor-pointer"
                >
                  บันทึกการตั้งค่า
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Delete Bill Confirmation Modal */}
      <AnimatePresence>
        {billToDelete && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-md bg-white border border-slate-200 rounded-3xl p-6 shadow-2xl space-y-4 text-slate-900"
            >
              <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
                <Trash2 className="w-6 h-6" />
              </div>
              <div className="text-center space-y-1">
                <h3 className="text-lg font-bold text-slate-900">
                  ยืนยันการลบใบแจ้งหนี้?
                </h3>
                <p className="text-xs text-slate-500">
                  คุณกำลังจะลบใบแจ้งหนี้เลขที่ <strong className="font-mono text-slate-800">{billToDelete.billNumber}</strong> (ห้อง {billToDelete.roomNumber})
                </p>
              </div>

              <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80 text-xs space-y-2 text-slate-600">
                <div className="flex justify-between">
                  <span>ผู้เช่า:</span>
                  <span className="font-bold text-slate-900">{billToDelete.tenantName}</span>
                </div>
                <div className="flex justify-between">
                  <span>ประจำเดือน:</span>
                  <span className="font-semibold text-slate-800">{billToDelete.monthYear}</span>
                </div>
                <div className="flex justify-between">
                  <span>ยอดรวมทั้งสิ้น:</span>
                  <span className="font-mono font-bold text-slate-900">{formatCurrency(billToDelete.grandTotal)}</span>
                </div>
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setBillToDelete(null)}
                  className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl text-xs transition-colors cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (onDeleteBill) {
                      onDeleteBill(billToDelete.id);
                    }
                    setBillToDelete(null);
                    setSavedSuccessMsg(`ลบใบแจ้งหนี้ ${billToDelete.billNumber} เรียบร้อยแล้ว`);
                    setTimeout(() => setSavedSuccessMsg(null), 3000);
                  }}
                  className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-semibold rounded-xl text-xs shadow-md shadow-rose-100 transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>ลบใบแจ้งหนี้</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Room Specific Bill & Electricity History Modal */}
      <AnimatePresence>
        {selectedRoomForHistory && (
          <RoomBillHistoryModal
            room={selectedRoomForHistory}
            bills={existingBills}
            property={property}
            onClose={() => setSelectedRoomForHistory(null)}
            onOpenInvoiceModal={(bill) => {
              onOpenInvoiceModal(bill);
            }}
            onUpdateBillStatus={onUpdateBillStatus}
            onUpdateBillMeters={onUpdateBillMeters}
            onUpdateBillMeterImages={onUpdateBillMeterImages}
            onDeleteBill={onDeleteBill}
            onGoToRecordMeter={() => {
              setSelectedRoomForHistory(null);
              setActiveTab('matrix');
            }}
          />
        )}
      </AnimatePresence>

      {/* LINE Notification Modal */}
      <LineBillNotifyModal
        isOpen={Boolean(lineNotifyBill)}
        onClose={() => setLineNotifyBill(null)}
        bill={lineNotifyBill}
        property={property}
      />

      {/* LINE Batch Bill Sender Modal */}
      <LineBatchBillModal
        isOpen={showBatchLineModal}
        onClose={() => setShowBatchLineModal(false)}
        bills={existingBills}
        tenants={tenants}
        property={property}
        initialScope="unpaid"
        initialMonthFilter={selectedMonth}
        onOpenSingleLineModal={(b) => setLineNotifyBill(b)}
      />

      {/* Batch Bill Date Editor Modal */}
      {onBatchUpdateBillDates && (
        <BatchBillDateModal
          isOpen={showBatchDateModal}
          onClose={() => setShowBatchDateModal(false)}
          bills={existingBills}
          onSaveDates={onBatchUpdateBillDates}
          initialField="dueDate"
          initialMonthFilter={activeTab === 'matrix' ? selectedMonth : historyMonthFilter}
          initialSelectedIds={batchDateInitialSelectedIds}
          onSavedNotice={(msg) => {
            setSavedSuccessMsg(msg);
            setTimeout(() => setSavedSuccessMsg(null), 3500);
          }}
        />
      )}

      {/* Electricity Meter Photo Comparison Lightbox (Matrix Edit Mode) */}
      {photoLightboxRoomId && (() => {
        const room = rooms.find(r => r.id === photoLightboxRoomId);
        const draft = room ? meterDrafts[room.id] : undefined;
        if (!room || !draft) return null;
        return (
          <MeterPhotoLightboxModal
            isOpen={true}
            onClose={() => setPhotoLightboxRoomId(null)}
            roomNumber={room.number}
            monthYear={selectedMonth}
            prevElecMeter={draft.prevElec}
            currElecMeter={draft.currElec}
            prevImage={draft.prevElecImage}
            currImage={draft.currElecImage}
            onUploadPrev={(file) => handleUploadElecMeterImage(room.id, 'prevElecImage', file)}
            onUploadCurr={(file) => handleUploadElecMeterImage(room.id, 'currElecImage', file)}
            onRemovePrev={() => handleRemoveElecMeterImage(room.id, 'prevElecImage')}
            onRemoveCurr={() => handleRemoveElecMeterImage(room.id, 'currElecImage')}
          />
        );
      })()}

      {/* Electricity Meter Photo Comparison Lightbox (All Bills Mode) */}
      {photoLightboxBill && (
        <MeterPhotoLightboxModal
          isOpen={true}
          onClose={() => setPhotoLightboxBillId(null)}
          roomNumber={photoLightboxBill.roomNumber}
          monthYear={photoLightboxBill.monthYear}
          prevElecMeter={photoLightboxBill.prevElecMeter}
          currElecMeter={photoLightboxBill.currElecMeter}
          prevImage={photoLightboxBill.prevElecMeterImage}
          currImage={photoLightboxBill.currElecMeterImage}
          onUploadPrev={
            onUpdateBillMeterImages
              ? async (file) => {
                  const base64 = await compressImageToBase64(file, 760, 0.7);
                  onUpdateBillMeterImages(photoLightboxBill.id, { prevElecMeterImage: base64 });
                }
              : undefined
          }
          onUploadCurr={
            onUpdateBillMeterImages
              ? async (file) => {
                  const base64 = await compressImageToBase64(file, 760, 0.7);
                  onUpdateBillMeterImages(photoLightboxBill.id, { currElecMeterImage: base64 });
                }
              : undefined
          }
          onRemovePrev={
            onUpdateBillMeterImages
              ? () => onUpdateBillMeterImages(photoLightboxBill.id, { prevElecMeterImage: null })
              : undefined
          }
          onRemoveCurr={
            onUpdateBillMeterImages
              ? () => onUpdateBillMeterImages(photoLightboxBill.id, { currElecMeterImage: null })
              : undefined
          }
        />
      )}
    </div>
  );
};
