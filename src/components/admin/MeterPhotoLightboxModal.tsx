import React, { useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, Zap, Download, Upload, Trash2, ArrowRight, Camera, Loader2 } from 'lucide-react';

interface MeterPhotoLightboxModalProps {
  isOpen: boolean;
  onClose: () => void;
  roomNumber: string;
  monthYear?: string;
  prevElecMeter: number;
  currElecMeter: number;
  prevImage?: string;
  currImage?: string;
  onUploadPrev?: (file: File) => void | Promise<void>;
  onUploadCurr?: (file: File) => void | Promise<void>;
  onRemovePrev?: () => void;
  onRemoveCurr?: () => void;
}

export const MeterPhotoLightboxModal: React.FC<MeterPhotoLightboxModalProps> = ({
  isOpen,
  onClose,
  roomNumber,
  monthYear,
  prevElecMeter,
  currElecMeter,
  prevImage,
  currImage,
  onUploadPrev,
  onUploadCurr,
  onRemovePrev,
  onRemoveCurr,
}) => {
  const prevInputRef = useRef<HTMLInputElement>(null);
  const currInputRef = useRef<HTMLInputElement>(null);
  const [uploadingSide, setUploadingSide] = useState<'prev' | 'curr' | null>(null);

  if (!isOpen) return null;

  const handleFileSelect = async (side: 'prev' | 'curr', file: File) => {
    const fn = side === 'prev' ? onUploadPrev : onUploadCurr;
    if (!fn) return;
    setUploadingSide(side);
    try {
      await fn(file);
    } finally {
      setUploadingSide(null);
    }
  };

  const unitsUsed = Math.max(0, currElecMeter - prevElecMeter);

  const handleDownload = (dataUrl: string, label: string) => {
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `meter-${label}-room-${roomNumber}-${monthYear || 'current'}.jpg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <AnimatePresence>
      <div
        className="fixed inset-0 z-[75] flex items-center justify-center p-3 sm:p-6 bg-black/85 backdrop-blur-md overflow-y-auto"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95 }}
          className="relative max-w-4xl w-full bg-slate-900 border border-slate-700 rounded-3xl shadow-2xl overflow-hidden text-white flex flex-col max-h-[92vh]"
        >
          {/* Header */}
          <div className="p-4 sm:p-5 bg-slate-800/90 border-b border-slate-700 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/30 flex items-center justify-center">
                <Zap className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-sm sm:text-base text-white flex items-center gap-2 flex-wrap">
                  <span>รูปถ่ายหลักฐานมิเตอร์ไฟฟ้า (เดิม - ใหม่)</span>
                  <span className="px-2 py-0.5 rounded-md bg-indigo-500/30 text-indigo-300 font-mono text-xs">
                    ห้อง {roomNumber}
                  </span>
                  {monthYear && (
                    <span className="px-2 py-0.5 rounded-md bg-slate-700 text-slate-300 font-mono text-xs">
                      รอบ {monthYear}
                    </span>
                  )}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5 font-mono">
                  เดิม {prevElecMeter} ➔ ใหม่ {currElecMeter} (ใช้ไป {unitsUsed} หน่วย)
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-slate-700 hover:bg-rose-600 text-slate-200 hover:text-white transition-colors cursor-pointer"
              title="ปิด"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Comparison Grid */}
          <div className="p-4 sm:p-6 overflow-y-auto flex-1 bg-slate-950/60">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">
              {/* Prev Meter Photo Card */}
              <div className="bg-slate-900 border border-slate-700/80 rounded-2xl p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-[11px] font-semibold text-amber-300 uppercase tracking-wider block">
                      มิเตอร์ไฟเดิม (Previous)
                    </span>
                    <span className="text-lg font-mono font-bold text-white">{prevElecMeter}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {prevImage && (
                      <button
                        type="button"
                        onClick={() => handleDownload(prevImage, 'prev')}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer"
                        title="ดาวน์โหลดรูปมิเตอร์ไฟเดิม"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {onUploadPrev && (
                      <button
                        type="button"
                        disabled={uploadingSide === 'prev'}
                        onClick={() => prevInputRef.current?.click()}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 disabled:opacity-60 text-amber-300 border border-amber-500/30 text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        {uploadingSide === 'prev' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                        <span>{uploadingSide === 'prev' ? 'กำลังบันทึก...' : prevImage ? 'เปลี่ยนรูป' : 'แนบรูป'}</span>
                      </button>
                    )}
                    {prevImage && onRemovePrev && (
                      <button
                        type="button"
                        onClick={onRemovePrev}
                        className="p-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 transition-colors cursor-pointer"
                        title="ลบรูปมิเตอร์ไฟเดิม"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {onUploadPrev && (
                  <input
                    ref={prevInputRef}
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleFileSelect('prev', file);
                      e.target.value = '';
                    }}
                  />
                )}

                {prevImage ? (
                  <div className="flex-1 rounded-xl overflow-hidden border border-slate-700 bg-black flex items-center justify-center min-h-[240px]">
                    <img
                      src={prevImage}
                      alt={`มิเตอร์ไฟเดิม ห้อง ${roomNumber}`}
                      className="max-h-[48vh] w-full object-contain"
                    />
                  </div>
                ) : (
                  <div
                    onClick={() => onUploadPrev && uploadingSide !== 'prev' && prevInputRef.current?.click()}
                    className={`flex-1 rounded-xl border-2 border-dashed border-slate-700 bg-slate-900/50 flex flex-col items-center justify-center min-h-[240px] text-slate-500 gap-2 ${
                      onUploadPrev ? 'cursor-pointer hover:border-amber-500/60 hover:text-amber-300 transition-colors' : ''
                    }`}
                  >
                    {uploadingSide === 'prev' ? <Loader2 className="w-8 h-8 animate-spin text-amber-400" /> : <Camera className="w-8 h-8 opacity-60" />}
                    <span className="text-xs font-medium">
                      {uploadingSide === 'prev' ? 'กำลังบีบอัดและบันทึกรูป...' : onUploadPrev ? 'คลิกเพื่อถ่าย/แนบรูปมิเตอร์ไฟเดิม' : 'ยังไม่มีรูปมิเตอร์ไฟเดิม'}
                    </span>
                  </div>
                )}
              </div>

              {/* Curr Meter Photo Card */}
              <div className="bg-slate-900 border border-amber-500/40 rounded-2xl p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-[11px] font-semibold text-amber-400 uppercase tracking-wider block">
                      มิเตอร์ไฟใหม่ (Current)
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-lg font-mono font-bold text-white">{currElecMeter}</span>
                      <span className="text-xs font-mono text-emerald-400 flex items-center gap-1">
                        <ArrowRight className="w-3 h-3" /> +{unitsUsed} หน่วย
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {currImage && (
                      <button
                        type="button"
                        onClick={() => handleDownload(currImage, 'curr')}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer"
                        title="ดาวน์โหลดรูปมิเตอร์ไฟใหม่"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {onUploadCurr && (
                      <button
                        type="button"
                        disabled={uploadingSide === 'curr'}
                        onClick={() => currInputRef.current?.click()}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 disabled:opacity-60 text-amber-300 border border-amber-500/30 text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        {uploadingSide === 'curr' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                        <span>{uploadingSide === 'curr' ? 'กำลังบันทึก...' : currImage ? 'เปลี่ยนรูป' : 'แนบรูป'}</span>
                      </button>
                    )}
                    {currImage && onRemoveCurr && (
                      <button
                        type="button"
                        onClick={onRemoveCurr}
                        className="p-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 transition-colors cursor-pointer"
                        title="ลบรูปมิเตอร์ไฟใหม่"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {onUploadCurr && (
                  <input
                    ref={currInputRef}
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleFileSelect('curr', file);
                      e.target.value = '';
                    }}
                  />
                )}

                {currImage ? (
                  <div className="flex-1 rounded-xl overflow-hidden border border-slate-700 bg-black flex items-center justify-center min-h-[240px]">
                    <img
                      src={currImage}
                      alt={`มิเตอร์ไฟใหม่ ห้อง ${roomNumber}`}
                      className="max-h-[48vh] w-full object-contain"
                    />
                  </div>
                ) : (
                  <div
                    onClick={() => onUploadCurr && uploadingSide !== 'curr' && currInputRef.current?.click()}
                    className={`flex-1 rounded-xl border-2 border-dashed border-slate-700 bg-slate-900/50 flex flex-col items-center justify-center min-h-[240px] text-slate-500 gap-2 ${
                      onUploadCurr ? 'cursor-pointer hover:border-amber-500/60 hover:text-amber-300 transition-colors' : ''
                    }`}
                  >
                    {uploadingSide === 'curr' ? <Loader2 className="w-8 h-8 animate-spin text-amber-400" /> : <Camera className="w-8 h-8 opacity-60" />}
                    <span className="text-xs font-medium">
                      {uploadingSide === 'curr' ? 'กำลังบีบอัดและบันทึกรูป...' : onUploadCurr ? 'คลิกเพื่อถ่าย/แนบรูปมิเตอร์ไฟใหม่' : 'ยังไม่มีรูปมิเตอร์ไฟใหม่'}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
