import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Send, MessageCircle, Copy, Check, ExternalLink, 
  AlertCircle, AlertTriangle, CheckCircle2, Clock, Sparkles, 
  CreditCard, X, Loader2, Share2, FileText,
  QrCode, Download, Image as ImageIcon, Users, UserPlus, RefreshCw, Trash2, Search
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
  syncLineContacts,
  updateLineWebhookEndpoint,
  getStoredLineContacts,
  saveLineContact,
  deleteLineContact,
  LineContact,
  LineContactsSyncResult,
  getStoredLineToken,
  getLineContactUri,
  DEFAULT_LINE_BOT_BASIC_ID,
  DEFAULT_LINE_BOT_NAME,
  getBillDueStatus
} from '../../lib/lineService';
import { subscribeToServerSync } from '../../lib/serverSync';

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
  const [activeTab, setActiveTab] = useState<'bot' | 'share'>('bot');
  const [showTextFallback, setShowTextFallback] = useState(false);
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
  const [lineContacts, setLineContacts] = useState<LineContact[]>(() => getStoredLineContacts());
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [isSyncingContacts, setIsSyncingContacts] = useState(false);
  const [showAddContactForm, setShowAddContactForm] = useState(false);
  const [newContactUserId, setNewContactUserId] = useState('');
  const [newContactRoom, setNewContactRoom] = useState('');
  const [newContactName, setNewContactName] = useState('');
  const [isAddingContact, setIsAddingContact] = useState(false);
  const [addContactError, setAddContactError] = useState('');
  const [contactSearch, setContactSearch] = useState('');
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [copiedBotLink, setCopiedBotLink] = useState(false);
  const [contactSyncMeta, setContactSyncMeta] = useState<Omit<LineContactsSyncResult, 'contacts'>>({
    followersSupported: false,
    totalFollowers: null,
    targetedReaches: null,
    blocks: null,
    webhookEndpoint: '',
    webhookActive: false,
    isWebhookPointingToApp: false
  });
  const [showWebhookConfig, setShowWebhookConfig] = useState(false);
  const [webhookInput, setWebhookInput] = useState('');
  const [isUpdatingWebhook, setIsUpdatingWebhook] = useState(false);
  const [webhookConfigMsg, setWebhookConfigMsg] = useState<{ success: boolean; text: string } | null>(null);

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

  // Initialize target and load bot info + LINE contacts
  useEffect(() => {
    if (isOpen && bill) {
      setSendResult(null);
      setCustomNote('');
      setActiveTab('bot');
      setShowTextFallback(false);
      setShowAddContactForm(false);
      setAddContactError('');
      setContactSearch('');
      setNewContactRoom(bill.roomNumber || '');
      setNewContactName(bill.tenantName || '');
      
      // Default to target from property or saved in storage
      const savedTarget = (
        localStorage.getItem(`line_uid_${bill.roomNumber}`) || 
        localStorage.getItem('last_line_user_id') || 
        property.lineNotifyTargetId || 
        'Uf8abfa5a3d0c7e8ef445167e555f3cb7'
      ).trim();
      setTargetUserId(savedTarget);
      setSelectedUserIds(savedTarget ? [savedTarget] : []);

      // Load bot status & saved LINE contacts (with refresh)
      setIsLoadingBot(true);
      Promise.all([
        fetchLineBotInfo().then((res) => {
          if (res.success && res.bot) setBotInfo(res.bot);
        }),
        syncLineContacts(true).then((syncRes) => {
          const { contacts, ...meta } = syncRes;
          setContactSyncMeta(meta);
          setLineContacts(contacts);
          if (meta.webhookEndpoint && meta.webhookEndpoint.includes('/api/line/webhook')) {
            setWebhookInput(meta.webhookEndpoint);
          } else if (typeof window !== 'undefined' && !window.location.origin.includes('ais-dev-')) {
            setWebhookInput(`${window.location.origin}/api/line/webhook`);
          }
          const roomMatch = contacts.find(
            c => c.roomNumber && c.roomNumber.toLowerCase() === bill.roomNumber.toLowerCase()
          );
          if (roomMatch && !localStorage.getItem(`line_uid_${bill.roomNumber}`)) {
            setTargetUserId(roomMatch.userId);
            setSelectedUserIds([roomMatch.userId]);
          } else if (savedTarget && !contacts.some(c => c.userId === savedTarget)) {
            // Ensure default/saved target ID appears in contacts with real LINE profile if valid
            if (savedTarget.startsWith('U') && savedTarget.length >= 30) {
              saveLineContact(savedTarget, bill.roomNumber, bill.tenantName).then(r => {
                if (r.success && r.contact) {
                  setLineContacts(prev => [r.contact!, ...prev.filter(c => c.userId !== r.contact!.userId)]);
                }
              });
            }
          }
        })
      ]).finally(() => setIsLoadingBot(false));
    }
  }, [isOpen, bill?.id, bill?.roomNumber, property.lineNotifyTargetId]);

  // Auto-refresh LINE contacts immediately if webhook receives a new friend/message (via SSE or Supabase Realtime)
  useEffect(() => {
    if (!isOpen) return;
    const refreshContactsNow = () => {
      syncLineContacts(true).then((syncRes) => {
        const { contacts, ...meta } = syncRes;
        setContactSyncMeta(meta);
        setLineContacts(contacts);
      });
    };
    const unsubscribeSse = subscribeToServerSync((evt) => {
      if (evt.reason === 'line_contact_added') {
        refreshContactsNow();
      }
    });
    const onSupabaseContacts = () => refreshContactsNow();
    window.addEventListener('stayflow:line-contacts-updated', onSupabaseContacts);
    return () => {
      unsubscribeSse();
      window.removeEventListener('stayflow:line-contacts-updated', onSupabaseContacts);
    };
  }, [isOpen]);

  if (!isOpen || !bill) return null;

  const dueStatus = getBillDueStatus(bill);
  const shareText = getLineShareText(bill, property, customNote);
  const webhookUrl = typeof window !== 'undefined' ? `${window.location.origin}/api/line/webhook` : '';
  const botInviteUrl = getLineContactUri(property.lineId || DEFAULT_LINE_BOT_BASIC_ID);
  const isPreviewHost = typeof window !== 'undefined' && (window.location.hostname.includes('ais-dev-') || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  const missingFollowersCount =
    contactSyncMeta.totalFollowers !== null && contactSyncMeta.totalFollowers > lineContacts.length
      ? contactSyncMeta.totalFollowers - lineContacts.length
      : 0;

  const handleRefreshContacts = async () => {
    setIsSyncingContacts(true);
    try {
      const syncRes = await syncLineContacts(true);
      const { contacts, ...meta } = syncRes;
      setContactSyncMeta(meta);
      setLineContacts(contacts);
    } finally {
      setIsSyncingContacts(false);
    }
  };

  const handleSaveWebhookUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!webhookInput.trim()) return;
    setIsUpdatingWebhook(true);
    setWebhookConfigMsg(null);
    try {
      const res = await updateLineWebhookEndpoint(webhookInput.trim(), getStoredLineToken());
      if (res.success) {
        setWebhookConfigMsg({
          success: true,
          text: `เชื่อมต่อ Webhook "${res.endpoint}" สำเร็จแล้ว! เมื่อผู้เช่าแอดหรือทักบอท รายชื่อจะเข้าทันที`
        });
        await handleRefreshContacts();
      } else {
        setWebhookConfigMsg({
          success: false,
          text: res.error || 'ไม่สามารถตั้งค่า Webhook ได้'
        });
      }
    } finally {
      setIsUpdatingWebhook(false);
    }
  };

  const handleToggleContact = (userId: string) => {
    setSendResult(null);
    setSelectedUserIds((prev) => {
      const exists = prev.includes(userId);
      const next = exists ? prev.filter(id => id !== userId) : [...prev, userId];
      if (next.length === 1) {
        setTargetUserId(next[0]);
      } else if (next.length === 0) {
        setTargetUserId('');
      } else {
        setTargetUserId(next[next.length - 1]);
      }
      return next;
    });
  };

  const handleAddLineContact = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUid = newContactUserId.trim();
    if (!cleanUid) {
      setAddContactError('กรุณากรอก LINE User ID (ขึ้นต้นด้วย U... 33 หลัก)');
      return;
    }
    if (cleanUid.startsWith('@') || (!cleanUid.startsWith('U') && !cleanUid.startsWith('C') && !cleanUid.startsWith('R')) || cleanUid.length < 20) {
      setAddContactError('LINE Bot ใช้เฉพาะ User ID ที่ขึ้นต้นด้วย U... (หรือรหัสกลุ่ม C...) เท่านั้น ไม่ใช่ @ID สำหรับค้นหาเพื่อน');
      return;
    }
    setIsAddingContact(true);
    setAddContactError('');
    try {
      const res = await saveLineContact(
        cleanUid,
        newContactRoom.trim() || undefined,
        newContactName.trim() || undefined,
        getStoredLineToken(),
        newContactName.trim() || undefined
      );
      if (res.success && res.contact) {
        setLineContacts(prev => [res.contact!, ...prev.filter(c => c.userId !== res.contact!.userId)]);
        setSelectedUserIds([res.contact.userId]);
        setTargetUserId(res.contact.userId);
        setNewContactUserId('');
        setShowAddContactForm(false);
      } else {
        setAddContactError(res.error || 'ไม่สามารถเพิ่มรายชื่อ LINE นี้ได้');
      }
    } finally {
      setIsAddingContact(false);
    }
  };

  const handleRemoveContact = async (e: React.MouseEvent, userId: string) => {
    e.stopPropagation();
    await deleteLineContact(userId);
    setLineContacts(prev => prev.filter(c => c.userId !== userId));
    setSelectedUserIds(prev => {
      const next = prev.filter(id => id !== userId);
      if (targetUserId === userId) {
        setTargetUserId(next[0] || '');
      }
      return next;
    });
  };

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

  const handleCopyBotInviteLink = () => {
    navigator.clipboard.writeText(botInviteUrl).catch(() => {});
    setCopiedBotLink(true);
    setTimeout(() => setCopiedBotLink(false), 2500);
  };

  const activeRecipientIds = isBroadcast
    ? []
    : (selectedUserIds.length > 0
        ? selectedUserIds
        : (targetUserId.trim() ? [targetUserId.trim()] : []));

  const selectedContacts = lineContacts.filter(c => activeRecipientIds.includes(c.userId));

  const handleSendViaBot = async () => {
    setIsSending(true);
    setSendResult(null);

    try {
      const targets = isBroadcast ? [] : activeRecipientIds;

      // Detect if user entered a standard LINE ID (like @kanney88 or kanney88)
      const invalidTarget = targets.find(t =>
        t.startsWith('@') ||
        (t.length < 30 && !t.startsWith('U') && !t.startsWith('C') && !t.startsWith('R'))
      );

      if (!isBroadcast && invalidTarget) {
        setSendResult({
          success: false,
          message: `ไม่สามารถส่งผ่านบอทได้ เนื่องจาก "${invalidTarget}" เป็น LINE ID (ไอดีค้นหาเพื่อน) ไม่ใช่ LINE User ID ของบอท\n\n💡 บอท LINE ต้องการ User ID ที่ขึ้นต้นด้วย U... (รหัส 33 หลัก) หรือ Group ID\n\n👉 วิธีที่สะดวกที่สุด: สลับไปที่แท็บ "ส่งเป็นรูปการ์ด (.PNG)" ด้านบน แล้วคัดลอก/แชร์รูปการ์ดบิลไปวางส่งหาคุณ ${invalidTarget.replace(/^@/, '')} ได้ทันทีเลยครับ`,
          isLineIdError: true
        });
        setIsSending(false);
        return;
      }

      const result = await sendLineBillReminder(bill, property, {
        targetUserId: targets.length === 1 ? targets[0] : undefined,
        targetUserIds: targets.length > 0 ? targets : undefined,
        broadcast: isBroadcast,
        customNote: customNote.trim() || undefined,
        token: getStoredLineToken()
      });

      if (result.success) {
        if (targets.length > 0) {
          localStorage.setItem('last_line_user_id', targets[0]);
          if (targets.length === 1) {
            localStorage.setItem(`line_uid_${bill.roomNumber}`, targets[0]);
          }
          if (Array.isArray(result.recipientContacts) && result.recipientContacts.length > 0) {
            setLineContacts(prev => {
              const updatedIds = new Set(result.recipientContacts!.map(c => c.userId));
              return [...result.recipientContacts!, ...prev.filter(c => !updatedIds.has(c.userId))];
            });
          } else if (result.recipientContact) {
            setLineContacts(prev => {
              const filtered = prev.filter(c => c.userId !== result.recipientContact!.userId);
              return [result.recipientContact!, ...filtered];
            });
          }
        }
        const namesList = (result.recipientContacts && result.recipientContacts.length > 0
          ? result.recipientContacts.map(c => c.displayName)
          : selectedContacts.map(c => c.displayName)
        ).filter(Boolean);
        const recSummary = namesList.length > 0 ? namesList.join(', ') : targets.join(', ');
        setSendResult({
          success: true,
          message: isBroadcast 
            ? 'ส่งการ์ดใบแจ้งหนี้พร้อม QR Code แบบ Broadcast ถึงเพื่อนทุกคนใน LINE OA เรียบร้อยแล้ว!'
            : (targets.length > 0 
                ? `ส่งการ์ดใบแจ้งหนี้พร้อม QR Code เข้า LINE คุณ ${recSummary} เรียบร้อยแล้ว!` 
                : 'ตรวจสอบโครงสร้างการ์ด LINE Bot สำเร็จเรียบร้อย!')
        });
      } else {
        const rawErr = String(result.details?.message || result.error || '');
        const firstTarget = targets[0] || '';
        let userFriendlyMsg = result.error || 'ส่งข้อความไม่สำเร็จ กรุณาลองใหม่อีกครั้ง หรือใช้ปุ่มส่งรูปการ์ดเข้า LINE';
        const isNotUserId = firstTarget && (firstTarget.startsWith('@') || firstTarget.length < 30);

        if (isNotUserId && (rawErr.toLowerCase().includes("'to'") || rawErr.includes('The property, \'to\''))) {
          userFriendlyMsg = `ไอดีผู้รับ "${firstTarget}" เป็น LINE ID ค้นหาเพื่อนทั่วไป ไม่ใช่ LINE User ID ของบอท\n\n👉 แนะนำ: สลับไปแท็บ "ส่งเป็นรูปการ์ด (.PNG)" ด้านบน แล้วกด "คัดลอกรูปการ์ดบิล" ไปวางส่งในแชทของคุณ ${firstTarget.replace(/^@/, '')} ได้ทันทีเลยครับ`;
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
                        {bill.internetFee > 0 && (
                          <div className="flex justify-between">
                            <span>5. ค่าอินเทอร์เน็ต</span>
                            <span className="font-semibold text-slate-900">{formatCurrency(bill.internetFee)}</span>
                          </div>
                        )}
                        {bill.parkingFee > 0 && (
                          <div className="flex justify-between">
                            <span>6. ค่าที่จอดรถ</span>
                            <span className="font-semibold text-slate-900">{formatCurrency(bill.parkingFee)}</span>
                          </div>
                        )}
                        {bill.trashFee > 0 && (
                          <div className="flex justify-between">
                            <span>7. ค่าขยะ</span>
                            <span className="font-semibold text-slate-900">{formatCurrency(bill.trashFee)}</span>
                          </div>
                        )}
                        {bill.otherFees > 0 && (
                          <div className="flex justify-between">
                            <span>8. {bill.otherFeesNote || 'อื่นๆ'}</span>
                            <span className="font-semibold text-slate-900">{formatCurrency(bill.otherFees)}</span>
                          </div>
                        )}
                        {bill.discount > 0 && (
                          <div className="flex justify-between text-emerald-600">
                            <span>ส่วนลด</span>
                            <span className="font-semibold">-{formatCurrency(bill.discount)}</span>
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
                      {isLoadingBot ? (
                        <Loader2 className="w-3.5 h-3.5 text-emerald-600 animate-spin" />
                      ) : (
                        <div className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                      )}
                      <span className="text-xs font-bold text-slate-800">
                        LINE Bot: {botInfo?.displayName || DEFAULT_LINE_BOT_NAME}
                      </span>
                    </div>
                    <span className="text-[11px] text-indigo-600 font-mono font-bold bg-indigo-50 px-2 py-0.5 rounded">
                      {botInfo?.basicId || DEFAULT_LINE_BOT_BASIC_ID}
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
                        setActiveTab('bot');
                        setSendResult(null);
                      }}
                      className={`py-2.5 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                        activeTab === 'bot'
                          ? 'bg-white text-emerald-700 shadow-sm border border-emerald-200'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Send className="w-4 h-4 text-[#06C755]" />
                      <span>ส่งเข้า LINE ทันที (การ์ดบิล)</span>
                      <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded font-semibold hidden sm:inline">
                        แนะนำ
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('share');
                        setSendResult(null);
                      }}
                      className={`py-2.5 px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                        activeTab === 'share'
                          ? 'bg-white text-indigo-700 shadow-sm border border-indigo-200'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <ImageIcon className="w-4 h-4 text-indigo-600" />
                      <span>ส่งเป็นรูปการ์ด (.PNG)</span>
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

                      {/* Optional Text-Only Fallback (Collapsed by default so visual bill card stays primary) */}
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => setShowTextFallback(prev => !prev)}
                            className="text-xs font-semibold text-slate-600 hover:text-slate-900 flex items-center gap-1.5 cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5 text-slate-500" />
                            <span>{showTextFallback ? 'ซ่อนข้อความสำรอง' : 'ดูข้อความสรุปสำรอง (กรณีส่งแบบข้อความ)'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleCopyText}
                            className="text-[11px] text-slate-700 hover:text-slate-900 font-bold flex items-center gap-1 bg-white border border-slate-200 hover:bg-slate-100 px-2.5 py-1 rounded-lg cursor-pointer transition-colors"
                          >
                            {copiedText ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                            <span>{copiedText ? 'คัดลอกแล้ว!' : 'คัดลอกข้อความ'}</span>
                          </button>
                        </div>
                        {showTextFallback && (
                          <div className="bg-white border border-slate-200 rounded-lg p-2.5 text-[11px] font-sans text-slate-600 leading-relaxed max-h-28 overflow-y-auto whitespace-pre-wrap select-all">
                            {shareText}
                          </div>
                        )}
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

                      {/* LINE Contacts Visual Picker & User ID Input */}
                      {!isBroadcast && (
                        <div className="space-y-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200">
                          {/* Contacts Header + Actions */}
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                              <Users className="w-3.5 h-3.5 text-[#06C755]" />
                              <span>คนใน LINE ที่จะส่งให้ ({lineContacts.length} คน)</span>
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={handleRefreshContacts}
                                disabled={isSyncingContacts}
                                className="px-2 py-1 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg text-[11px] font-semibold text-slate-700 flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-60"
                                title="ดึงรายชื่อและรูปโปรไฟล์ล่าสุดจาก LINE"
                              >
                                <RefreshCw className={`w-3 h-3 ${isSyncingContacts ? 'animate-spin text-[#06C755]' : ''}`} />
                                <span>รีเฟรช</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setShowAddContactForm(prev => !prev);
                                  setAddContactError('');
                                }}
                                className="px-2 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                              >
                                <UserPlus className="w-3 h-3" />
                                <span>{showAddContactForm ? 'ปิดฟอร์ม' : '+ เพิ่มคนใน LINE'}</span>
                              </button>
                            </div>
                          </div>

                          {/* Inline Add LINE Person Form */}
                          {showAddContactForm && (
                            <form
                              onSubmit={handleAddLineContact}
                              className="bg-white border border-emerald-200 rounded-xl p-3 space-y-2 shadow-xs"
                            >
                              <div className="text-[11px] font-bold text-emerald-900">
                                เพิ่มผู้รับ LINE ใหม่เข้ารายการ (ดึงชื่อและรูป LINE ให้อัตโนมัติ)
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  type="text"
                                  value={newContactName}
                                  onChange={(e) => setNewContactName(e.target.value)}
                                  placeholder="ชื่อผู้เช่า / ชื่อเล่น"
                                  className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-emerald-500"
                                />
                                <input
                                  type="text"
                                  value={newContactRoom}
                                  onChange={(e) => setNewContactRoom(e.target.value)}
                                  placeholder="เลขห้อง (เช่น 101)"
                                  className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-emerald-500"
                                />
                              </div>
                              <input
                                type="text"
                                value={newContactUserId}
                                onChange={(e) => setNewContactUserId(e.target.value)}
                                placeholder="วาง LINE User ID ที่ขึ้นต้นด้วย U... (33 หลัก)"
                                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-900 focus:outline-none focus:border-emerald-500"
                              />
                              {addContactError && (
                                <p className="text-[11px] text-rose-600 font-medium">{addContactError}</p>
                              )}
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setShowAddContactForm(false)}
                                  className="px-2.5 py-1 text-[11px] text-slate-500 hover:text-slate-700 cursor-pointer"
                                >
                                  ยกเลิก
                                </button>
                                <button
                                  type="submit"
                                  disabled={isAddingContact}
                                  className="px-3 py-1 bg-[#06C755] hover:bg-[#05b34c] text-white rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-60"
                                >
                                  {isAddingContact && <Loader2 className="w-3 h-3 animate-spin" />}
                                  <span>บันทึกเข้าลิสต์</span>
                                </button>
                              </div>
                            </form>
                          )}

                          {/* Search Bar when there are many contacts */}
                          {lineContacts.length > 4 && (
                            <div className="relative">
                              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                              <input
                                type="text"
                                value={contactSearch}
                                onChange={(e) => setContactSearch(e.target.value)}
                                placeholder="ค้นหาชื่อ LINE หรือเลขห้อง..."
                                className="w-full bg-white border border-slate-200 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-emerald-500"
                              />
                            </div>
                          )}

                          {/* Contact Cards Grid */}
                          {lineContacts.length > 0 ? (
                            <div className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
                              {lineContacts
                                .filter((c) => {
                                  if (!contactSearch.trim()) return true;
                                  const q = contactSearch.trim().toLowerCase();
                                  return (
                                    c.displayName.toLowerCase().includes(q) ||
                                    (c.roomNumber || '').toLowerCase().includes(q) ||
                                    (c.tenantName || '').toLowerCase().includes(q)
                                  );
                                })
                                .map((c) => {
                                  const isSelected = activeRecipientIds.includes(c.userId);
                                  const initials = (c.displayName || 'L').slice(0, 1).toUpperCase();
                                  return (
                                    <div
                                      key={c.userId}
                                      role="button"
                                      tabIndex={0}
                                      onClick={() => handleToggleContact(c.userId)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                          e.preventDefault();
                                          handleToggleContact(c.userId);
                                        }
                                      }}
                                      className={`group flex items-center justify-between gap-2.5 p-2 rounded-xl border transition-all cursor-pointer ${
                                        isSelected
                                          ? 'bg-emerald-50 border-emerald-500 ring-1 ring-emerald-500/30 shadow-xs'
                                          : 'bg-white border-slate-200 hover:border-emerald-300'
                                      }`}
                                    >
                                      <div className="flex items-center gap-2.5 min-w-0">
                                        {c.pictureUrl ? (
                                          <img
                                            src={c.pictureUrl}
                                            alt={c.displayName}
                                            className="w-9 h-9 rounded-full object-cover border border-slate-200 shrink-0"
                                          />
                                        ) : (
                                          <div className="w-9 h-9 rounded-full bg-emerald-100 text-emerald-700 font-bold text-xs flex items-center justify-center shrink-0">
                                            {initials}
                                          </div>
                                        )}
                                        <div className="min-w-0">
                                          <div className="flex items-center gap-1.5 flex-wrap">
                                            <span className="text-xs font-bold text-slate-900 truncate max-w-[140px]">
                                              {c.displayName}
                                            </span>
                                            {c.roomNumber && (
                                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                                isSelected ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'
                                              }`}>
                                                ห้อง {c.roomNumber}
                                              </span>
                                            )}
                                          </div>
                                          <div className="text-[10px] text-slate-400 font-mono truncate">
                                            {c.userId.slice(0, 10)}...{c.userId.slice(-6)}
                                            {c.lastMessage ? ` • "${c.lastMessage}"` : ''}
                                          </div>
                                        </div>
                                      </div>

                                      <div className="flex items-center gap-1.5 shrink-0">
                                        <span className={`w-5 h-5 rounded-full flex items-center justify-center border text-[10px] font-bold transition-colors ${
                                          isSelected
                                            ? 'bg-[#06C755] border-[#06C755] text-white'
                                            : 'bg-white border-slate-300 text-transparent'
                                        }`}>
                                          <Check className="w-3 h-3" />
                                        </span>
                                        <button
                                          type="button"
                                          onClick={(e) => handleRemoveContact(e, c.userId)}
                                          className="p-1 rounded-lg text-slate-300 hover:text-rose-500 hover:bg-rose-50 opacity-0 group-hover:opacity-100 transition-all cursor-pointer"
                                          title="ลบออกจากรายการ"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    </div>
                                  );
                                })}
                            </div>
                          ) : (
                            <div className="bg-white border border-dashed border-slate-300 rounded-xl p-3 text-center text-[11px] text-slate-500 space-y-1">
                              <div>ยังไม่มีรายชื่อผู้เช่าใน LINE OA</div>
                              <div>กด "+ เพิ่มคนใน LINE" หรือให้ผู้เช่าทักบอท {DEFAULT_LINE_BOT_BASIC_ID} เพื่อดึงชื่อขึ้นอัตโนมัติ</div>
                            </div>
                          )}

                          {/* Missing Followers & Webhook Diagnostic Card */}
                          {(missingFollowersCount > 0 || (!contactSyncMeta.followersSupported && !contactSyncMeta.isWebhookPointingToApp)) && (
                            <div className="bg-amber-50/90 border border-amber-200 rounded-xl p-3 space-y-2 text-[11px]">
                              <div className="flex items-start gap-2">
                                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                                <div className="space-y-1 text-amber-950 min-w-0 flex-1">
                                  <div className="font-bold">
                                    {missingFollowersCount > 0
                                      ? `LINE OA มีเพื่อนทั้งหมด ${contactSyncMeta.totalFollowers} คน (แสดงในรายการแล้ว ${lineContacts.length} คน — ยังไม่ขึ้นอีก ${missingFollowersCount} คน)`
                                      : 'ทำไมคนที่เพิ่งแอด LINE ยังไม่ขึ้นอัตโนมัติ?'}
                                  </div>
                                  {contactSyncMeta.isWebhookPointingToApp ? (
                                    <p className="text-amber-800 leading-relaxed">
                                      <span className="text-emerald-800 font-semibold">
                                        ✅ เชื่อมต่อ Webhook ที่ {contactSyncMeta.webhookEndpoint} แล้ว
                                      </span>
                                      <br />
                                      เนื่องจากบัญชี LINE OA ทั่วไปไม่เปิดดึงรายชื่อย้อนหลัง ให้ผู้เช่าคนที่แอดไว้ก่อนหน้า{' '}
                                      <strong>ส่งสติกเกอร์หรือทักข้อความมาที่แชท {DEFAULT_LINE_BOT_BASIC_ID} 1 ครั้ง</strong>{' '}
                                      ชื่อและรูปจะเด้งขึ้นในลิสต์นี้ให้อัตโนมัติทันทีครับ
                                    </p>
                                  ) : (
                                    <p className="text-amber-800 leading-relaxed">
                                      1. บัญชี LINE OA ทั่วไป (ยังไม่ Verified) จะไม่เปิด API ดึงรายชื่อเพื่อนย้อนหลัง — ระบบจะได้ User ID เมื่อ <strong>Webhook</strong> ส่งข้อมูลเข้ามาตอนแอด/ทักเท่านั้น
                                      <br />
                                      2. Webhook ปัจจุบันใน LINE ชี้ไปที่:{' '}
                                      <span className="font-mono bg-amber-100/80 px-1 py-0.5 rounded text-[10px] break-all">
                                        {contactSyncMeta.webhookEndpoint || 'ยังไม่ได้ตั้งค่า'}
                                      </span>
                                      {isPreviewHost && (
                                        <span className="block text-[10px] text-amber-700 mt-0.5">
                                          * ลิงก์ Preview ของเครื่องนี้ติดหน้าล็อกอิน Google จึงรับ Webhook ตรงจาก LINE ไม่ได้ (ต้อง Deploy บนโดเมนสาธารณะเช่น Vercel แล้วตั้ง Webhook เป็น /api/line/webhook)
                                        </span>
                                      )}
                                    </p>
                                  )}
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                <a
                                  href="https://chat.line.biz/"
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={() => {
                                    void handleCopyBillCardImage();
                                  }}
                                  className="px-2.5 py-1.5 bg-[#06C755] hover:bg-[#05b34c] text-white font-bold rounded-lg text-[11px] inline-flex items-center gap-1 shadow-xs transition-colors"
                                >
                                  <ImageIcon className="w-3 h-3" />
                                  <span>คัดลอกการ์ด+QR & เปิดแชท LINE OA ส่งเลย</span>
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setShowAddContactForm(true);
                                    setAddContactError('');
                                  }}
                                  className="px-2.5 py-1.5 bg-white hover:bg-amber-100 border border-amber-300 text-amber-900 font-bold rounded-lg text-[11px] cursor-pointer transition-colors"
                                >
                                  + กรอก User ID เพิ่มเอง
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setShowWebhookConfig(prev => !prev)}
                                  className="px-2.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 font-semibold rounded-lg text-[11px] cursor-pointer transition-colors"
                                >
                                  {showWebhookConfig ? 'ซ่อนตั้งค่า Webhook' : 'ตั้งค่า Webhook URL'}
                                </button>
                              </div>

                              {showWebhookConfig && (
                                <form onSubmit={handleSaveWebhookUrl} className="bg-white border border-amber-200 rounded-lg p-2.5 space-y-2 mt-1">
                                  <label className="text-[11px] font-bold text-slate-700 block">
                                    ใส่ URL ของเว็บที่เปิดสาธารณะ (เช่น https://your-app.vercel.app/api/line/webhook):
                                  </label>
                                  <div className="flex gap-1.5">
                                    <input
                                      type="url"
                                      value={webhookInput}
                                      onChange={(e) => setWebhookInput(e.target.value)}
                                      placeholder="https://your-domain.vercel.app/api/line/webhook"
                                      className="flex-1 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-slate-900 focus:outline-none focus:border-emerald-500"
                                    />
                                    <button
                                      type="submit"
                                      disabled={isUpdatingWebhook || !webhookInput.trim()}
                                      className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                                    >
                                      {isUpdatingWebhook && <Loader2 className="w-3 h-3 animate-spin" />}
                                      <span>บันทึก & ทดสอบ</span>
                                    </button>
                                  </div>
                                  {webhookConfigMsg && (
                                    <p className={`text-[11px] font-medium ${webhookConfigMsg.success ? 'text-emerald-700' : 'text-rose-600'}`}>
                                      {webhookConfigMsg.text}
                                    </p>
                                  )}
                                </form>
                              )}
                            </div>
                          )}

                          {/* Selected Recipient Summary Banner */}
                          {selectedContacts.length > 0 && (
                            <div className="bg-white border border-emerald-200 rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-[11px] font-bold text-emerald-700 shrink-0">กำลังจะส่งให้:</span>
                                <div className="flex items-center gap-1.5 truncate">
                                  {selectedContacts.slice(0, 3).map(sc => (
                                    <span key={sc.userId} className="inline-flex items-center gap-1 bg-emerald-50 border border-emerald-200 text-emerald-900 px-2 py-0.5 rounded-full text-[11px] font-bold">
                                      {sc.pictureUrl && (
                                        <img src={sc.pictureUrl} alt="" className="w-3.5 h-3.5 rounded-full object-cover" />
                                      )}
                                      <span className="truncate max-w-[90px]">{sc.displayName}</span>
                                    </span>
                                  ))}
                                  {selectedContacts.length > 3 && (
                                    <span className="text-[11px] font-bold text-emerald-700">
                                      +{selectedContacts.length - 3} คน
                                    </span>
                                  )}
                                </div>
                              </div>
                              {selectedContacts.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedUserIds([]);
                                    setTargetUserId('');
                                  }}
                                  className="text-[10px] text-slate-400 hover:text-slate-700 shrink-0 cursor-pointer"
                                >
                                  ล้างทั้งหมด
                                </button>
                              )}
                            </div>
                          )}

                          {/* Manual User ID field (synced with selection) */}
                          <div className="pt-1 border-t border-slate-200/80 space-y-1.5">
                            <div className="flex items-center justify-between">
                              <label className="text-[11px] font-bold text-slate-700">
                                หรือระบุ LINE User ID โดยตรง:
                              </label>
                              {lineContacts.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const allIds = lineContacts.map(c => c.userId);
                                    setSelectedUserIds(allIds);
                                    if (allIds[0]) setTargetUserId(allIds[0]);
                                  }}
                                  className="text-[10px] text-emerald-700 hover:underline font-bold cursor-pointer"
                                >
                                  เลือกทุกคนในลิสต์ ({lineContacts.length})
                                </button>
                              )}
                            </div>
                            <input
                              type="text"
                              value={targetUserId}
                              onChange={(e) => {
                                const val = e.target.value;
                                setTargetUserId(val);
                                const trimmed = val.trim();
                                setSelectedUserIds(trimmed ? [trimmed] : []);
                              }}
                              placeholder="ระบุ LINE User ID (ขึ้นต้นด้วย U... 33 หลัก)"
                              className={`w-full bg-white border rounded-lg px-3 py-1.5 text-xs font-mono text-slate-900 focus:outline-none ${
                                targetUserId.trim().startsWith('@') || (targetUserId.trim().length > 0 && targetUserId.trim().length < 30 && !targetUserId.trim().startsWith('U') && !targetUserId.trim().startsWith('C'))
                                  ? 'border-amber-400 bg-amber-50/30 focus:border-amber-500'
                                  : 'border-slate-200 focus:border-emerald-500'
                              }`}
                            />
                          </div>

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
                                <span>สลับไปแท็บ "ส่งเป็นรูปการ์ด (.PNG)" (วางส่งคนนี้ได้ทันที)</span>
                              </button>
                            </div>
                          )}

                          {/* Quick Invite & Webhook Helper */}
                          <div className="pt-1.5 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
                            <span className="truncate">
                              {contactSyncMeta.isWebhookPointingToApp
                                ? `✅ Webhook เชื่อมต่อแล้ว • ทักบอท ${DEFAULT_LINE_BOT_BASIC_ID} ชื่อจะขึ้นอัตโนมัติ`
                                : `💡 เมื่อตั้ง Webhook สาธารณะแล้ว ทักบอท ${DEFAULT_LINE_BOT_BASIC_ID} ชื่อจะขึ้นอัตโนมัติ`}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={handleCopyBotInviteLink}
                                className="px-2 py-0.5 bg-white hover:bg-emerald-50 border border-emerald-200 rounded font-semibold text-emerald-700 cursor-pointer"
                              >
                                {copiedBotLink ? 'คัดลอกลิงก์บอทแล้ว!' : 'คัดลอกลิงก์ให้ผู้เช่าทักบอท'}
                              </button>
                              {webhookUrl && (
                                <button
                                  type="button"
                                  onClick={handleCopyWebhookUrl}
                                  className="px-2 py-0.5 bg-white hover:bg-slate-100 border border-slate-200 rounded font-semibold text-indigo-600 cursor-pointer"
                                >
                                  {copiedWebhook ? 'คัดลอก URL แล้ว!' : 'Webhook URL'}
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Main Send Button for Bot */}
                      <button
                        type="button"
                        onClick={handleSendViaBot}
                        disabled={isSending}
                        className="w-full py-3.5 bg-[#06C755] hover:bg-[#05b34c] disabled:opacity-75 active:scale-[0.99] text-white font-bold rounded-xl text-sm flex items-center justify-center gap-2 shadow-lg shadow-emerald-950/20 transition-all cursor-pointer"
                      >
                        {isSending ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>กำลังส่งการ์ดบิลเข้า LINE...</span>
                          </>
                        ) : (
                          <>
                            <Send className="w-4 h-4" />
                            <span>
                              {isBroadcast 
                                ? 'ส่งบิลการ์ดนี้แบบ Broadcast ทุกคนใน LINE OA' 
                                : selectedContacts.length === 1
                                  ? `ส่งบิลการ์ดนี้ให้ "${selectedContacts[0].displayName}" ทาง LINE ทันที`
                                  : selectedContacts.length > 1
                                    ? `ส่งบิลการ์ดนี้ให้ ${selectedContacts.length} คนที่เลือกทาง LINE ทันที`
                                    : 'ส่งบิลการ์ดนี้เข้า LINE ทันที'}
                            </span>
                          </>
                        )}
                      </button>

                      {/* 1-Click PNG Card Image Quick Actions for 1-on-1 Personal LINE Chat */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                        <button
                          type="button"
                          onClick={handleCopyBillCardImage}
                          disabled={isRenderingCard}
                          className="py-2.5 px-3 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                        >
                          {copiedCardImg ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <ImageIcon className="w-3.5 h-3.5 text-emerald-700" />}
                          <span>{copiedCardImg ? 'คัดลอกรูปบิลแล้ว!' : 'คัดลอกรูปการ์ด+QR (วางใน LINE)'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleShareOrDownloadBillCard}
                          disabled={isRenderingCard || !billCardDataUrl}
                          className="py-2.5 px-3 bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                        >
                          <Share2 className="w-3.5 h-3.5 text-slate-600" />
                          <span>แชร์ / บันทึกรูปการ์ด (.PNG)</span>
                        </button>
                      </div>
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
