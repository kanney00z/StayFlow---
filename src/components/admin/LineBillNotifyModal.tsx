import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Send, MessageCircle, Copy, Check, ExternalLink, 
  AlertCircle, AlertTriangle, CheckCircle2, Clock, Sparkles, 
  CreditCard, X, Loader2, Share2, Info, FileText,
  QrCode, Download, Image as ImageIcon
} from 'lucide-react';
import { UtilityBill, PropertyProfile } from '../../types';
import { formatCurrency, formatDateThai } from '../../utils/formatters';
import { BankLogo } from '../ui/BankLogo';
import { generatePromptPayQRDataUrl } from '../../utils/promptpay';
import { generateBillCardImage } from '../../utils/billCardImage';
import { 
  sendLineBillReminder, 
  getLineShareText, 
  fetchLineBotInfo,
  fetchLineContacts,
  saveLineContact,
  LineContact,
  getStoredLineToken,
  DEFAULT_LINE_BOT_BASIC_ID,
  DEFAULT_LINE_BOT_NAME,
  getBillDueStatus
} from '../../lib/lineService';

interface LineBillNotifyModalProps {
  isOpen: boolean;
  onClose: () => void;
  bill: UtilityBill | null;
  property: PropertyProfile;
}

export const LineBillNotifyModal: React.FC<LineBillNotifyModalProps> = ({
  isOpen,
  onClose,
  bill,
  property,
}) => {
  const [customNote, setCustomNote] = useState('');
  const [activeTab, setActiveTab] = useState<'share' | 'bot'>('share');
  const [targetUserId, setTargetUserId] = useState(() => {
    return localStorage.getItem('last_line_user_id') || 'Uf8abfa5a3d0c7e8ef445167e555f3cb7';
  });
  const [isBroadcast, setIsBroadcast] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [sendResult, setSendResult] = useState<{
    success: boolean;
    message: string;
    details?: any;
    isLineIdError?: boolean;
  } | null>(null);
  const [copiedText, setCopiedText] = useState(false);
  const [copiedQr, setCopiedQr] = useState(false);
  const [copiedCardImg, setCopiedCardImg] = useState(false);
  const [billCardDataUrl, setBillCardDataUrl] = useState<string>('');
  const [billCardBlob, setBillCardBlob] = useState<Blob | null>(null);
  const [isRenderingCard, setIsRenderingCard] = useState(false);
  const [botInfo, setBotInfo] = useState<any>(null);
  const [isLoadingBot, setIsLoadingBot] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [lineContacts, setLineContacts] = useState<LineContact[]>([]);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  // Generate PromptPay QR Code data URL for instant scanning & saving
  useEffect(() => {
    let active = true;
    const cleanPromptPay = property.promptPayId?.replace(/[^0-9]/g, '');
    if (cleanPromptPay && cleanPromptPay.length >= 9 && bill) {
      generatePromptPayQRDataUrl(cleanPromptPay, Number(bill.grandTotal) || 0)
        .then(url => {
          if (active) setQrDataUrl(url);
        })
        .catch(err => {
          console.error('Failed to generate PromptPay QR data url', err);
          if (active) setQrDataUrl('');
        });
    } else {
      setQrDataUrl('');
    }
    return () => {
      active = false;
    };
  }, [property.promptPayId, bill?.grandTotal]);

  // Render full high-DPI PNG Invoice Card (matching preview with embedded QR code)
  useEffect(() => {
    if (!isOpen || !bill) return;
    let active = true;
    setIsRenderingCard(true);
    generateBillCardImage(bill, property, customNote)
      .then((res) => {
        if (active) {
          setBillCardDataUrl(res.dataUrl);
          setBillCardBlob(res.blob);
        }
      })
      .catch((err) => {
        console.error('Failed to render bill card image', err);
        if (active) {
          setBillCardDataUrl('');
          setBillCardBlob(null);
        }
      })
      .finally(() => {
        if (active) setIsRenderingCard(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, bill, property, customNote]);

  const handleDownloadBillCard = () => {
    if (!billCardDataUrl || !bill) return;
    const link = document.createElement('a');
    link.href = billCardDataUrl;
    link.download = `Bill_Room_${bill.roomNumber}_${bill.grandTotal}THB.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleCopyBillCardImage = async () => {
    if (!bill) return;
    let blobToCopy = billCardBlob;
    if (!blobToCopy) {
      try {
        const res = await generateBillCardImage(bill, property, customNote);
        blobToCopy = res.blob;
        setBillCardDataUrl(res.dataUrl);
        setBillCardBlob(res.blob);
      } catch {
        return;
      }
    }
    try {
      if (navigator.clipboard && typeof ClipboardItem !== 'undefined' && blobToCopy) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blobToCopy })]);
        setCopiedCardImg(true);
        setSendResult({
          success: true,
          message: 'คัดลอกรูปการ์ดบิลพร้อม QR Code ลงคลิปบอร์ดแล้ว! เปิดแชท LINE ของผู้เช่าแล้วกดวาง (Ctrl+V / Paste) เพื่อส่งรูปสวยๆ ได้ทันที'
        });
        setTimeout(() => setCopiedCardImg(false), 3500);
        return;
      }
    } catch {
      // Fallback to share / download if ClipboardItem is blocked by browser
    }
    handleShareOrDownloadBillCard();
  };

  const handleShareOrDownloadBillCard = async () => {
    if (!bill) return;
    let blobToShare = billCardBlob;
    if (!blobToShare) {
      try {
        const res = await generateBillCardImage(bill, property, customNote);
        blobToShare = res.blob;
        setBillCardDataUrl(res.dataUrl);
        setBillCardBlob(res.blob);
      } catch {
        return;
      }
    }
    try {
      const file = new File([blobToShare], `Bill_Room_${bill.roomNumber}_${bill.grandTotal}THB.png`, {
        type: 'image/png',
      });
      if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: `ใบแจ้งหนี้ห้อง ${bill.roomNumber} (${property.name})`,
          files: [file],
        });
        setSendResult({
          success: true,
          message: 'เปิดหน้าต่างแชร์รูปการ์ดบิลเรียบร้อยแล้ว เลือกส่งเข้าแอป LINE ได้ทันที!'
        });
        return;
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
    }
    handleDownloadBillCard();
    setSendResult({
      success: true,
      message: `บันทึกรูปการ์ดบิล (Bill_Room_${bill.roomNumber}_${bill.grandTotal}THB.png) แล้ว! ส่งรูปนี้เข้าแชท LINE ให้ผู้เช่าสแกนจ่ายได้เลย`
    });
  };

  const handleDownloadQR = () => {
    if (!qrDataUrl || !bill) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = `PromptPay_QR_Room_${bill.roomNumber}_${bill.grandTotal}THB.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleCopyQRImage = async () => {
    if (!qrDataUrl || !bill) return;
    try {
      const resp = await fetch(qrDataUrl);
      const blob = await resp.blob();
      if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        setCopiedQr(true);
        setTimeout(() => setCopiedQr(false), 3000);
        return;
      }
    } catch {
      // Fallback to download if clipboard image write is unsupported
    }
    handleDownloadQR();
  };

  // Initialize target and load bot info
  useEffect(() => {
    if (isOpen && bill) {
      setSendResult(null);
      setCustomNote('');
      
      // Default to target from property or saved in storage
      const savedTarget = localStorage.getItem(`line_uid_${bill.roomNumber}`) || 
                          localStorage.getItem('last_line_user_id') || 
                          property.lineNotifyTargetId || 
                          'Uf8abfa5a3d0c7e8ef445167e555f3cb7';
      setTargetUserId(savedTarget);

      // Load bot status & saved LINE contacts
      setIsLoadingBot(true);
      Promise.all([
        fetchLineBotInfo().then((res) => {
          if (res.success && res.bot) setBotInfo(res.bot);
        }),
        fetchLineContacts().then((contacts) => {
          setLineContacts(contacts);
          const roomMatch = contacts.find(
            c => c.roomNumber && c.roomNumber.toLowerCase() === bill.roomNumber.toLowerCase()
          );
          if (roomMatch && !localStorage.getItem(`line_uid_${bill.roomNumber}`)) {
            setTargetUserId(roomMatch.userId);
          }
        })
      ]).finally(() => setIsLoadingBot(false));
    }
  }, [isOpen, bill?.id, bill?.roomNumber, property.lineNotifyTargetId]);

  if (!isOpen || !bill) return null;

  const dueStatus = getBillDueStatus(bill);
  const shareText = getLineShareText(bill, property, customNote);
  const webhookUrl = typeof window !== 'undefined' ? `${window.location.origin}/api/line/webhook` : '';

  const handleCopyText = () => {
    try {
      navigator.clipboard.writeText(shareText);
      setCopiedText(true);
      setTimeout(() => setCopiedText(false), 3000);
    } catch {
      // Fallback copy using textarea
      const el = document.createElement('textarea');
      el.value = shareText;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopiedText(true);
      setTimeout(() => setCopiedText(false), 3000);
    }
  };

  const handleCopyWebhookUrl = () => {
    if (!webhookUrl) return;
    navigator.clipboard.writeText(webhookUrl).catch(() => {});
    setCopiedWebhook(true);
    setTimeout(() => setCopiedWebhook(false), 2500);
  };

  const handleSendViaBot = async () => {
    setIsSending(true);
    setSendResult(null);

    try {
      const target = isBroadcast ? undefined : (targetUserId.trim() || undefined);

      // Detect if user entered a standard LINE ID (like @kanney88 or kanney88)
      if (!isBroadcast && target) {
        const isNotApiId = target.startsWith('@') || 
          (target.length < 30 && !target.startsWith('U') && !target.startsWith('C') && !target.startsWith('R'));
        
        if (isNotApiId) {
          setSendResult({
            success: false,
            message: `ไม่สามารถส่งผ่านบอทได้ เนื่องจาก "${target}" เป็น LINE ID (ไอดีค้นหาเพื่อน) ไม่ใช่ LINE User ID ของบอท\n\n💡 บอท LINE ต้องการ User ID ที่ขึ้นต้นด้วย U... (รหัส 33 หลัก) หรือ Group ID\n\n👉 วิธีที่สะดวกที่สุด: สลับไปที่แท็บ "เปิดแอป LINE / คัดลอกข้อความ" ด้านบน แล้วกดส่งหาคุณ ${target.replace(/^@/, '')} ได้ทันทีโดยไม่ต้องใช้ User ID ครับ`,
            isLineIdError: true
          });
          setIsSending(false);
          return;
        }
      }

      const result = await sendLineBillReminder(bill, property, {
        targetUserId: target,
        broadcast: isBroadcast,
        customNote: customNote.trim() || undefined,
        token: getStoredLineToken()
      });

      if (result.success) {
        if (target) {
          localStorage.setItem('last_line_user_id', target);
          localStorage.setItem(`line_uid_${bill.roomNumber}`, target);
          if (result.recipientContact) {
            setLineContacts(prev => {
              const filtered = prev.filter(c => c.userId !== result.recipientContact!.userId);
              return [result.recipientContact!, ...filtered];
            });
          } else {
            saveLineContact(target, bill.roomNumber, bill.tenantName).then(r => {
              if (r.success && r.contact) {
                setLineContacts(prev => [r.contact!, ...prev.filter(c => c.userId !== r.contact!.userId)]);
              }
            });
          }
        }
        const recName = result.recipientContact?.displayName
          ? `${result.recipientContact.displayName} (${target})`
          : target;
        setSendResult({
          success: true,
          message: isBroadcast 
            ? 'ส่งการ์ด Flex Card สวยๆ พร้อมรูป QR Code แบบ Broadcast ถึงเพื่อนทุกคนใน LINE OA เรียบร้อยแล้ว!'
            : (target 
                ? `ส่งการ์ด Flex Card + รูป QR Code ตรงเข้า LINE คุณ ${recName} สำเร็จเรียบร้อยแล้ว!` 
                : 'ตรวจสอบโครงสร้างการ์ด LINE Bot สำเร็จเรียบร้อย!')
        });
      } else {
        const rawErr = String(result.details?.message || result.error || '');
        let userFriendlyMsg = result.error || 'ส่งข้อความไม่สำเร็จ กรุณาลองใหม่อีกครั้ง หรือใช้ปุ่มส่งรูปการ์ดเข้า LINE';
        const isNotUserId = target && (target.startsWith('@') || target.length < 30);

        if (isNotUserId && (rawErr.toLowerCase().includes("'to'") || rawErr.includes('The property, \'to\''))) {
          userFriendlyMsg = `ไอดีผู้รับ "${target || ''}" เป็น LINE ID ค้นหาเพื่อนทั่วไป ไม่ใช่ LINE User ID ของบอท\n\n👉 แนะนำ: สลับไปแท็บ "ส่งรูปการ์ด / แชท LINE" ด้านบน แล้วกด "คัดลอกรูปการ์ดบิล" ไปวางส่งในแชทของคุณ ${target.replace(/^@/, '')} ได้ทันทีเลยครับ`;
        }

        setSendResult({
          success: false,
          message: userFriendlyMsg,
          details: result.details,
          isLineIdError: Boolean(isNotUserId)
        });
      }
    } catch (err: any) {
      setSendResult({
        success: false,
        message: err.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อ LINE API'
      });
    } finally {
      setIsSending(false);
    }
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/75 backdrop-blur-sm overflow-hidden">
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 10 }}
          className="bg-white rounded-2xl sm:rounded-3xl shadow-2xl max-w-4xl w-full border border-slate-200 overflow-hidden flex flex-col my-auto max-h-[90vh]"
        >
          {/* Header */}
          <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 px-5 sm:px-6 py-4 text-white flex items-center justify-between border-b border-slate-700/60 shrink-0">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#06C755] flex items-center justify-center shadow-lg shadow-emerald-950/40 shrink-0">
                <MessageCircle className="w-5 h-5 text-white" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-bold text-base sm:text-lg text-white">แจ้งเตือนกำหนดชำระผ่าน LINE</h3>
                  <span className="text-[10px] bg-[#06C755]/20 text-[#06C755] px-2 py-0.5 rounded-full font-bold border border-[#06C755]/30">
                    LINE Official Bot
                  </span>
                </div>
                <p className="text-xs text-slate-300">
                  ห้อง {bill.roomNumber} • ผู้เช่า: {bill.tenantName} • กำหนดชำระ: {formatDateThai(bill.dueDate)}
                </p>
              </div>
            </div>

            <button
              onClick={onClose}
              className="p-1.5 hover:bg-slate-700/60 rounded-xl text-slate-400 hover:text-white transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Modal Body */}
          <div className="p-5 sm:p-6 overflow-y-auto space-y-6 flex-1 bg-slate-50/50">
            {/* Status Alert Banner */}
            {dueStatus.isDue && (
              <div className={`p-3.5 rounded-2xl flex items-center justify-between gap-3 text-xs font-medium border ${
                dueStatus.isOverdue 
                  ? 'bg-rose-50 border-rose-200 text-rose-800' 
                  : 'bg-amber-50 border-amber-200 text-amber-800'
              }`}>
                <div className="flex items-center gap-2.5">
                  <Clock className={`w-4 h-4 shrink-0 ${dueStatus.isOverdue ? 'text-rose-600' : 'text-amber-600'}`} />
                  <span>
                    สถานะบิล: <strong>{dueStatus.label}</strong> (กำหนดชำระ {formatDateThai(bill.dueDate)})
                  </span>
                </div>
                <span className="text-xs font-bold font-mono">
                  ยอด {formatCurrency(bill.grandTotal)}
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left Column: Live LINE Flex Card Preview */}
              <div className="lg:col-span-6 space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[#06C755]" />
                    <span>ตัวอย่างการ์ด LINE Flex Message (แสดงในแชท LINE)</span>
                  </label>
                  <span className="text-[10px] text-slate-400 bg-slate-100 px-2 py-0.5 rounded-md">
                    รูปแบบพรีเมียม
                  </span>
                </div>

                {/* The Mock LINE Bubble Container */}
                <div className="bg-[#7494C0]/20 p-3.5 sm:p-4 rounded-2xl border border-slate-300/80 shadow-inner">
                  <div className="bg-white rounded-2xl shadow-xl overflow-hidden border border-slate-200 text-slate-900 max-w-sm mx-auto">
                    {/* Card Header */}
                    <div className="bg-slate-900 p-4 text-white">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-300 truncate">
                          🏢 {property.name || 'StayFlow หอพัก/อพาร์ตเมนต์'}
                        </span>
                        <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold shrink-0 ${
                          dueStatus.isOverdue ? 'bg-rose-500 text-white' : 'bg-amber-500 text-white'
                        }`}>
                          {dueStatus.isOverdue ? '⚠️ เกินกำหนดชำระ' : '🔔 ถึงกำหนดชำระ'}
                        </span>
                      </div>
                      <h4 className="text-lg font-bold text-white mt-1">
                        ใบแจ้งหนี้ห้อง {bill.roomNumber}
                      </h4>
                      <p className="text-[11px] text-slate-400">
                        รอบเดือน {bill.monthYear} • เลขที่ {bill.billNumber}
                      </p>
                    </div>

                    {/* Card Body */}
                    <div className="p-4 space-y-3">
                      {/* Big Amount Card */}
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-center">
                        <div className="text-[11px] text-slate-500">ยอดรวมที่ต้องชำระทั้งสิ้น</div>
                        <div className="text-2xl font-black text-slate-900 font-mono my-0.5">
                          {formatCurrency(bill.grandTotal)}
                        </div>
                        <div className="text-xs font-bold text-rose-600 flex items-center justify-center gap-1">
                          <Clock className="w-3 h-3" />
                          <span>กำหนดชำระภายใน: {formatDateThai(bill.dueDate)}</span>
                        </div>
                      </div>

                      {/* Tenant Row */}
                      <div className="text-xs space-y-1 py-1 border-b border-slate-100">
                        <div className="flex justify-between text-slate-600">
                          <span>👤 ผู้เช่า:</span>
                          <strong className="text-slate-900">{bill.tenantName}</strong>
                        </div>
                        <div className="flex justify-between text-slate-600">
                          <span>📞 เบอร์ติดต่อ:</span>
                          <span className="text-slate-800">{bill.tenantPhone || '-'}</span>
                        </div>
                      </div>

                      {/* Item Breakdown */}
                      <div className="text-[11px] space-y-1 text-slate-600">
                        <div className="flex justify-between">
                          <span>1. ค่าเช่าห้องพัก</span>
                          <span className="font-semibold text-slate-900">{formatCurrency(bill.roomRentAmount)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>2. ค่าน้ำ ({bill.waterUnits} หน่วย)</span>
                          <span className="font-semibold text-slate-900">{formatCurrency(bill.waterAmount)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>3. ค่าไฟ ({bill.elecUnits} หน่วย)</span>
                          <span className="font-semibold text-slate-900">{formatCurrency(bill.elecAmount)}</span>
                        </div>
                        {bill.commonFee > 0 && (
                          <div className="flex justify-between">
                            <span>4. ค่าส่วนกลาง</span>
                            <span className="font-semibold text-slate-900">{formatCurrency(bill.commonFee)}</span>
                          </div>
                        )}
                        {bill.otherFees > 0 && (
                          <div className="flex justify-between">
                            <span>5. {bill.otherFeesNote || 'อื่นๆ'}</span>
                            <span className="font-semibold text-slate-900">{formatCurrency(bill.otherFees)}</span>
                          </div>
                        )}
                      </div>

                      {/* Payment Method */}
                      <div className="bg-emerald-50/80 border border-emerald-200/80 rounded-lg p-2.5 text-[11px] text-emerald-900 space-y-1.5">
                        <div className="font-bold text-emerald-800 flex items-center gap-1 mb-0.5">
                          <CreditCard className="w-3 h-3 text-emerald-600" />
                          <span>ช่องทางชำระเงิน</span>
                        </div>
                        {property.promptPayId && (
                          <div className="bg-white/80 rounded p-1.5 border border-emerald-100 space-y-0.5">
                            <div className="flex justify-between items-center">
                              <span className="text-emerald-700">📲 พร้อมเพย์:</span>
                              <span className="font-mono font-bold text-slate-900">{property.promptPayId}</span>
                            </div>
                            <div className="flex justify-between items-center">
                              <span className="text-emerald-700">👤 ชื่อบัญชี:</span>
                              <span className="font-bold text-slate-800">{property.promptPayName || property.name}</span>
                            </div>
                          </div>
                        )}
                        {property.bankAccount && (
                          <div className="bg-white/80 rounded p-1.5 border border-emerald-100 space-y-0.5">
                            <div className="flex justify-between items-center">
                              <div className="flex items-center gap-1 text-emerald-700">
                                <BankLogo bank={property.bankName} size="xs" />
                                <span>ธนาคาร:</span>
                              </div>
                              <span className="font-semibold text-slate-900">{property.bankName} {property.bankAccount}</span>
                            </div>
                            <div className="flex justify-between items-center">
                              <span className="text-emerald-700">👤 ชื่อบัญชี:</span>
                              <span className="font-bold text-slate-800">{property.bankAccountName || property.promptPayName || property.name}</span>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* PromptPay QR Code Card in Preview */}
                      {property.promptPayId && (
                        <div className="bg-white rounded-xl border border-slate-200 p-2.5 flex flex-col items-center text-center shadow-xs">
                          <div className="text-[11px] font-bold text-slate-800 flex items-center gap-1 mb-1">
                            <QrCode className="w-3.5 h-3.5 text-emerald-600" />
                            <span>สแกน QR Code เพื่อชำระเงิน</span>
                          </div>
                          <div className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-100 px-2 py-0.5 rounded-full mb-1.5">
                            ยอดรวม: {formatCurrency(bill.grandTotal)} (ระบุยอดให้อัตโนมัติ)
                          </div>
                          {qrDataUrl ? (
                            <img 
                              src={qrDataUrl} 
                              alt="PromptPay QR Code" 
                              className="w-24 h-24 object-contain rounded-lg border border-slate-200 p-1 bg-white shadow-xs" 
                            />
                          ) : (
                            <div className="w-24 h-24 flex items-center justify-center bg-slate-50 border border-slate-200 rounded-lg text-slate-400 text-[10px]">
                              กำลังโหลด QR...
                            </div>
                          )}
                          <div className="text-[10px] text-slate-700 font-bold mt-1 max-w-[200px] truncate">
                            👤 ชื่อบัญชี: {property.promptPayName || property.name}
                          </div>
                          <div className="text-[9px] text-slate-400 mt-0.5">
                            สแกนได้ด้วยแอปธนาคารทุกแห่งในไทย
                          </div>
                        </div>
                      )}

                      {/* Custom Note Preview */}
                      {customNote && (
                        <div className="bg-amber-50 border border-amber-200 rounded-lg p-2 text-[11px] text-amber-800">
                          💬 {customNote}
                        </div>
                      )}
                    </div>

                    {/* Card Footer Buttons (Simulated LINE Buttons + Quick Card Image Copy) */}
                    <div className="p-3 bg-slate-50 border-t border-slate-200 space-y-2">
                      <button
                        type="button"
                        onClick={handleCopyBillCardImage}
                        disabled={isRenderingCard}
                        className="w-full py-2 bg-[#06C755] hover:bg-[#05b34c] text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition-colors cursor-pointer disabled:opacity-60"
                      >
                        {copiedCardImg ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>คัดลอกรูปการ์ดนี้แล้ว! วางในแชท LINE ได้เลย</span>
                          </>
                        ) : (
                          <>
                            <ImageIcon className="w-3.5 h-3.5" />
                            <span>คัดลอกรูปการ์ดนี้ (หน้าตาแบบนี้เลย + QR)</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Column: Send Options & Actions */}
              <div className="lg:col-span-6 space-y-4">
                {/* Bot Status Card */}
                <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                      <span className="text-xs font-bold text-slate-800">LINE Bot: {DEFAULT_LINE_BOT_NAME}</span>
                    </div>
                    <span className="text-[11px] text-indigo-600 font-mono font-bold bg-indigo-50 px-2 py-0.5 rounded">
                      {DEFAULT_LINE_BOT_BASIC_ID}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    เชื่อมต่อ Channel Access Token พร้อมใช้งาน สามารถส่งการ์ดแจ้งเตือนแบบอัตโนมัติ หรือส่งเข้าแอป LINE ของผู้เช่าได้ทันที
                  </p>
                </div>

                {/* Additional Note Input */}
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">
                    ข้อความเตือนเพิ่มเติม (ถ้ามี)
                  </label>
                  <input
                    type="text"
                    value={customNote}
                    onChange={(e) => setCustomNote(e.target.value)}
                    placeholder="เช่น รบกวนชำระเงินก่อน 18:00 น. หรือ แจ้งเปลี่ยนเลขมิเตอร์ใหม่"
                    className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                {/* Selection of Method Tabs */}
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2 bg-slate-100 p-1 rounded-xl border border-slate-200">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('share');
                        setSendResult(null);
                      }}
                      className={`py-2.5 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                        activeTab === 'share'
                          ? 'bg-white text-emerald-700 shadow-sm border border-emerald-200'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <MessageCircle className="w-4 h-4 text-[#06C755]" />
                      <span>ส่งรูปการ์ด / แชท LINE</span>
                      <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded font-semibold hidden sm:inline">
                        แนะนำ
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('bot');
                        setSendResult(null);
                      }}
                      className={`py-2.5 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                        activeTab === 'bot'
                          ? 'bg-white text-indigo-700 shadow-sm border border-indigo-200'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Send className="w-4 h-4 text-indigo-600" />
                      <span>ส่งผ่าน LINE Bot (Flex Card)</span>
                    </button>
                  </div>

                  {/* TAB 1: Beautiful Card Image Copy / Share + Text Fallback */}
                  {activeTab === 'share' && (
                    <motion.div
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="space-y-3"
                    >
                      {/* Primary Card Image Sending Section */}
                      <div className="bg-gradient-to-br from-emerald-50 via-teal-50/70 to-white border border-emerald-200 rounded-2xl p-3.5 space-y-3 shadow-xs">
                        <div className="flex items-start gap-2.5">
                          <div className="w-8 h-8 rounded-xl bg-[#06C755] text-white flex items-center justify-center shrink-0 shadow-xs">
                            <ImageIcon className="w-4 h-4" />
                          </div>
                          <div>
                            <div className="text-xs font-bold text-emerald-950">
                              ส่งเป็นรูปการ์ดบิลสวยๆ พร้อม QR Code (หน้าตาเหมือนตัวอย่างด้านซ้าย)
                            </div>
                            <p className="text-[11px] text-emerald-800 leading-relaxed mt-0.5">
                              กด <strong>"คัดลอกรูปการ์ดบิล"</strong> แล้วกดวาง (Ctrl+V) ในแชท LINE ได้เลย หรือกด <strong>"แชร์ / บันทึกรูป"</strong> บนมือถือ เพื่อส่งเข้า LINE เป็นรูปการ์ดพร้อม QR สแกนจ่ายทันที (ไม่เป็นลิงก์ตัวหนังสือ!)
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={handleCopyBillCardImage}
                            disabled={isRenderingCard}
                            className="py-3 px-3.5 bg-[#06C755] hover:bg-[#05b34c] active:scale-[0.99] text-white font-bold rounded-xl text-xs flex items-center justify-center gap-2 shadow-md shadow-emerald-950/15 transition-all cursor-pointer disabled:opacity-60"
                          >
                            {isRenderingCard ? (
                              <>
                                <Loader2 className="w-4 h-4 animate-spin" />
                                <span>กำลังสร้างรูปการ์ด...</span>
                              </>
                            ) : copiedCardImg ? (
                              <>
                                <Check className="w-4 h-4" />
                                <span>คัดลอกรูปการ์ดแล้ว! วางใน LINE ได้เลย</span>
                              </>
                            ) : (
                              <>
                                <ImageIcon className="w-4 h-4" />
                                <span>1. คัดลอกรูปการ์ดบิล (วางใน LINE)</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={handleShareOrDownloadBillCard}
                            disabled={isRenderingCard || !billCardDataUrl}
                            className="py-3 px-3.5 bg-emerald-700 hover:bg-emerald-800 active:scale-[0.99] text-white font-bold rounded-xl text-xs flex items-center justify-center gap-2 shadow-md shadow-emerald-950/15 transition-all cursor-pointer disabled:opacity-60"
                          >
                            <Download className="w-4 h-4" />
                            <span>2. แชร์ / บันทึกรูปการ์ด (.PNG)</span>
                          </button>
                        </div>

                        {/* Secondary standalone QR image buttons */}
                        {property.promptPayId && qrDataUrl && (
                          <div className="pt-2 border-t border-emerald-200/70 flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] text-emerald-900 font-medium flex items-center gap-1">
                              <QrCode className="w-3.5 h-3.5 text-emerald-700" />
                              ต้องการเฉพาะรูป QR Code เดี่ยว:
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={handleCopyQRImage}
                                className="px-2.5 py-1 bg-white hover:bg-emerald-100 border border-emerald-300 text-emerald-800 font-bold text-[11px] rounded-lg flex items-center gap-1 cursor-pointer transition-colors"
                              >
                                {copiedQr ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                <span>{copiedQr ? 'คัดลอก QR แล้ว' : 'คัดลอกรูป QR'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={handleDownloadQR}
                                className="px-2.5 py-1 bg-white hover:bg-emerald-100 border border-emerald-300 text-emerald-800 font-bold text-[11px] rounded-lg flex items-center gap-1 cursor-pointer transition-colors"
                              >
                                <Download className="w-3 h-3" />
                                <span>โหลดรูป QR</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Optional Text-Only Fallback (Collapsible/Compact) */}
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                            <FileText className="w-3.5 h-3.5 text-slate-500" />
                            <span>ตัวเลือกเสริม: ส่งแบบข้อความตัวอักษร</span>
                          </label>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={handleCopyText}
                              className="text-[11px] text-slate-700 hover:text-slate-900 font-bold flex items-center gap-1 bg-white border border-slate-200 hover:bg-slate-100 px-2.5 py-1 rounded-lg cursor-pointer transition-colors"
                            >
                              {copiedText ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                              <span>{copiedText ? 'คัดลอกแล้ว!' : 'คัดลอกข้อความ'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={handleShareOrDownloadBillCard}
                              disabled={isRenderingCard || !billCardDataUrl}
                              className="text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1 px-2.5 py-1 rounded-lg cursor-pointer transition-colors disabled:opacity-60"
                            >
                              <Share2 className="w-3 h-3" />
                              <span>แชร์รูปการ์ดเข้า LINE</span>
                            </button>
                          </div>
                        </div>
                        <div className="bg-white border border-slate-200 rounded-lg p-2.5 text-[11px] font-sans text-slate-600 leading-relaxed max-h-24 overflow-y-auto whitespace-pre-wrap select-all">
                          {shareText}
                        </div>
                      </div>

                      {/* Helpful Links */}
                      <div className="flex items-center justify-between text-[11px] text-slate-500 pt-0.5">
                        <a
                          href="https://chat.line.biz/"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-indigo-600 hover:text-indigo-800 hover:underline flex items-center gap-1 font-medium"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>เปิดห้องแชท LINE OA (chat.line.biz)</span>
                        </a>
                        <span>วางรูปการ์ด (Ctrl+V) ในแชท LINE ได้ทันที</span>
                      </div>
                    </motion.div>
                  )}

                  {/* TAB 2: LINE Bot Automated Sending */}
                  {activeTab === 'bot' && (
                    <motion.div
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="space-y-3"
                    >
                      {/* Sub-choice: Push vs Broadcast */}
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setIsBroadcast(false)}
                          className={`flex-1 p-2.5 rounded-xl border text-left text-xs cursor-pointer transition-all ${
                            !isBroadcast
                              ? 'border-indigo-500 bg-indigo-50/60 font-bold text-indigo-900'
                              : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                          }`}
                        >
                          <div>ส่งตรงหาผู้เช่าห้องนี้ (Push)</div>
                          <div className="text-[10px] text-slate-500 font-normal">ส่งเฉพาะห้อง {bill.roomNumber}</div>
                        </button>
                        <button
                          type="button"
                          onClick={() => setIsBroadcast(true)}
                          className={`flex-1 p-2.5 rounded-xl border text-left text-xs cursor-pointer transition-all ${
                            isBroadcast
                              ? 'border-indigo-500 bg-indigo-50/60 font-bold text-indigo-900'
                              : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                          }`}
                        >
                          <div>Broadcast เพื่อนทุกคน</div>
                          <div className="text-[10px] text-slate-500 font-normal">ส่งหาทุกคนใน LINE OA</div>
                        </button>
                      </div>

                      {/* User ID Field & Saved Contacts Picker if not broadcast */}
                      {!isBroadcast && (
                        <div className="space-y-2.5 bg-slate-50 p-3 rounded-xl border border-slate-200">
                          {lineContacts.length > 0 && (
                            <div className="space-y-1.5">
                              <span className="text-[11px] font-bold text-slate-700 block">
                                เลือกผู้รับ LINE ที่เคยเชื่อมต่อแล้ว (คลิกเลือกได้เลย):
                              </span>
                              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                                {lineContacts.map((c) => {
                                  const isSelected = targetUserId.trim() === c.userId;
                                  return (
                                    <button
                                      key={c.userId}
                                      type="button"
                                      onClick={() => setTargetUserId(c.userId)}
                                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] transition-all cursor-pointer ${
                                        isSelected
                                          ? 'bg-indigo-600 text-white border-indigo-600 font-bold shadow-xs'
                                          : 'bg-white text-slate-700 border-slate-200 hover:border-indigo-300'
                                      }`}
                                    >
                                      {c.pictureUrl && (
                                        <img
                                          src={c.pictureUrl}
                                          alt=""
                                          className="w-4 h-4 rounded-full object-cover shrink-0"
                                        />
                                      )}
                                      <span className="truncate max-w-[130px]">{c.displayName}</span>
                                      {c.roomNumber && (
                                        <span className={`px-1 rounded text-[10px] ${
                                          isSelected ? 'bg-indigo-500 text-white' : 'bg-slate-100 text-slate-600'
                                        }`}>
                                          ห้อง {c.roomNumber}
                                        </span>
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          <div className="flex items-center justify-between">
                            <label className="text-xs font-bold text-slate-800">
                              LINE User ID ของผู้เช่า:
                            </label>
                            {targetUserId && targetUserId !== 'Uf8abfa5a3d0c7e8ef445167e555f3cb7' && (
                              <button
                                type="button"
                                onClick={() => setTargetUserId('Uf8abfa5a3d0c7e8ef445167e555f3cb7')}
                                className="text-[10px] text-indigo-600 hover:underline font-semibold cursor-pointer"
                              >
                                ใช้รหัส Uf8abfa5...
                              </button>
                            )}
                          </div>
                          <input
                            type="text"
                            value={targetUserId}
                            onChange={(e) => setTargetUserId(e.target.value)}
                            placeholder="ระบุ LINE User ID (ขึ้นต้นด้วย U... 33 หลัก)"
                            className={`w-full bg-white border rounded-lg px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none ${
                              targetUserId.trim().startsWith('@') || (targetUserId.trim().length > 0 && targetUserId.trim().length < 30 && !targetUserId.trim().startsWith('U') && !targetUserId.trim().startsWith('C'))
                                ? 'border-amber-400 bg-amber-50/30 focus:border-amber-500'
                                : 'border-indigo-200 focus:border-indigo-500'
                            }`}
                          />

                          {/* Friendly hint when user types personal LINE ID */}
                          {(targetUserId.trim().startsWith('@') || (targetUserId.trim().length > 0 && targetUserId.trim().length < 30 && !targetUserId.trim().startsWith('U') && !targetUserId.trim().startsWith('C') && !targetUserId.trim().startsWith('R'))) && (
                            <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-amber-900 text-xs space-y-1.5">
                              <div className="font-bold flex items-center gap-1 text-amber-950">
                                <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                                <span>"{targetUserId.trim()}" คือ LINE ID ค้นหาเพื่อนทั่วไป</span>
                              </div>
                              <p className="text-[11px] text-amber-800 leading-relaxed">
                                บอท LINE จะรับเฉพาะ <strong>User ID 33 หลัก (ขึ้นต้นด้วย U...)</strong> เท่านั้น
                              </p>
                              <button
                                type="button"
                                onClick={() => setActiveTab('share')}
                                className="text-[11px] bg-[#06C755] hover:bg-[#05b34c] text-white font-bold px-3 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer transition-all"
                              >
                                <ImageIcon className="w-3.5 h-3.5" />
                                <span>สลับไปแท็บ "ส่งรูปการ์ด" (วางส่งคนนี้ได้ทันที)</span>
                              </button>
                            </div>
                          )}

                          <p className="text-[11px] text-slate-500 flex items-center gap-1">
                            <Info className="w-3 h-3 text-indigo-500 shrink-0" />
                            <span>บอทจะส่งการ์ด Flex Message + รูป QR Code สแกนจ่ายตรงเข้าแชทผู้เช่าทันที (ไม่ต้องกดลิงก์)</span>
                          </p>

                          {webhookUrl && (
                            <div className="pt-1.5 border-t border-slate-200 flex items-center justify-between gap-2 text-[10px] text-slate-500">
                              <span className="truncate">
                                💡 ดึงผู้เช่าที่ทัก LINE OA อัตโนมัติด้วย Webhook:
                              </span>
                              <button
                                type="button"
                                onClick={handleCopyWebhookUrl}
                                className="shrink-0 px-2 py-0.5 bg-white hover:bg-slate-100 border border-slate-200 rounded font-semibold text-indigo-600 cursor-pointer"
                              >
                                {copiedWebhook ? 'คัดลอก URL แล้ว!' : 'คัดลอก Webhook URL'}
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Main Send Button for Bot */}
                      <button
                        type="button"
                        onClick={handleSendViaBot}
                        disabled={isSending}
                        className="w-full py-3 bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-500 hover:to-indigo-600 disabled:opacity-75 active:scale-[0.99] text-white font-bold rounded-xl text-sm flex items-center justify-center gap-2 shadow-lg shadow-indigo-950/20 transition-all cursor-pointer"
                      >
                        {isSending ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>กำลังส่งข้อความผ่าน LINE Bot...</span>
                          </>
                        ) : (
                          <>
                            <Send className="w-4 h-4" />
                            <span>
                              {isBroadcast 
                                ? 'ส่ง Broadcast ถึงเพื่อนทุกคนใน LINE OA' 
                                : 'ส่งการ์ดแจ้งหนี้ผ่าน LINE Bot ทันที'}
                            </span>
                          </>
                        )}
                      </button>
                    </motion.div>
                  )}
                </div>

                {/* Send Result Banner */}
                {sendResult && (
                  <motion.div
                    initial={{ opacity: 0, y: -5 }}
                    animate={{ opacity: 1, y: 0 }}
                    className={`p-3.5 rounded-xl text-xs flex items-start gap-2.5 border ${
                      sendResult.success 
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900' 
                        : 'bg-rose-50 border-rose-200 text-rose-900'
                    }`}
                  >
                    {sendResult.success ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    )}
                    <div className="flex-1 space-y-1.5">
                      <div className="font-bold">
                        {sendResult.success ? 'ส่งสำเร็จเรียบร้อย!' : 'เกิดข้อผิดพลาดในการส่ง'}
                      </div>
                      <div className="text-[11px] leading-relaxed whitespace-pre-line">{sendResult.message}</div>

                      {!sendResult.success && (
                        <div className="pt-2 flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveTab('share');
                              handleCopyBillCardImage();
                            }}
                            className="px-3 py-1.5 bg-[#06C755] hover:bg-[#05b34c] text-white font-bold rounded-lg text-xs flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
                          >
                            <ImageIcon className="w-3.5 h-3.5" />
                            <span>คัดลอกรูปการ์ด+QR (วางส่งใน LINE คนนี้ทันที)</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveTab('share');
                              handleShareOrDownloadBillCard();
                            }}
                            className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg text-xs flex items-center gap-1.5 transition-all cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>บันทึกรูปการ์ด</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </motion.div>
                )}
              </div>
            </div>
          </div>

          {/* Modal Footer */}
          <div className="bg-slate-50 px-5 sm:px-6 py-3.5 border-t border-slate-200 flex items-center justify-between shrink-0 text-xs text-slate-500">
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />
              <span>รองรับทั้งการแจ้งเตือนเดี่ยว และระบบอัตโนมัติ</span>
            </span>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 text-slate-600 hover:text-slate-900 font-medium cursor-pointer"
            >
              ปิดหน้าต่าง
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
