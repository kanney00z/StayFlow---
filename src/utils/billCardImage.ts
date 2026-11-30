import { UtilityBill, PropertyProfile } from '../types';
import { formatCurrency, formatDateThai } from './formatters';
import { generatePromptPayQRDataUrl } from './promptpay';
import { getBankByCodeOrName } from './thaiBanks';
import { getBillDueStatus } from '../lib/lineService';

export interface GeneratedBillCardResult {
  dataUrl: string;
  blob: Blob;
  width: number;
  height: number;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number | { tl?: number; tr?: number; br?: number; bl?: number }
) {
  const radii = typeof r === 'number'
    ? { tl: r, tr: r, br: r, bl: r }
    : { tl: r.tl ?? 0, tr: r.tr ?? 0, br: r.br ?? 0, bl: r.bl ?? 0 };

  ctx.beginPath();
  ctx.moveTo(x + radii.tl, y);
  ctx.lineTo(x + w - radii.tr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radii.tr);
  ctx.lineTo(x + w, y + h - radii.br);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radii.br, y + h);
  ctx.lineTo(x + radii.bl, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radii.bl);
  ctx.lineTo(x, y + radii.tl);
  ctx.quadraticCurveTo(x, y, x + radii.tl, y);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  if (!text) return [''];
  const chars = Array.from(text);
  const lines: string[] = [];
  let current = '';

  for (const ch of chars) {
    if (ch === '\n') {
      lines.push(current);
      current = '';
      continue;
    }
    const test = current + ch;
    if (ctx.measureText(test).width > maxWidth && current.length > 0) {
      lines.push(current);
      current = ch;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

/**
 * Render a crisp, high-resolution PNG card of the bill (matching the LINE Flex Card preview)
 * complete with PromptPay QR Code image embedded inside, ready to copy/paste or share directly to LINE.
 */
export async function generateBillCardImage(
  bill: UtilityBill,
  property: PropertyProfile,
  customNote?: string
): Promise<GeneratedBillCardResult> {
  if (typeof document !== 'undefined' && (document as any).fonts?.ready) {
    try {
      await (document as any).fonts.ready;
    } catch {
      // Ignore font readiness errors
    }
  }

  const FONT_FAMILY = "'Prompt', 'Noto Sans Thai', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
  const MONO_FONT = "'JetBrains Mono', 'Prompt', ui-monospace, SFMono-Regular, Menlo, monospace";

  const width = 420;
  const padX = 20;
  const contentW = width - padX * 2;
  const scale = 2; // 840px crisp retina width

  // Prepare QR code locally (no CORS issues)
  const cleanPromptPay = (property.promptPayId || '').replace(/[^0-9]/g, '');
  let qrImg: HTMLImageElement | null = null;
  if (cleanPromptPay.length >= 9) {
    try {
      const qrDataUrl = await generatePromptPayQRDataUrl(cleanPromptPay, Number(bill.grandTotal) || 0);
      if (qrDataUrl) {
        qrImg = await loadImage(qrDataUrl);
      }
    } catch (err) {
      console.warn('Bill card QR generation warning:', err);
    }
  }

  const dueStatus = getBillDueStatus(bill);
  const isPaid = bill.paymentStatus === 'paid';
  const badgeText = isPaid
    ? '✓ ชำระเรียบร้อย'
    : dueStatus.isOverdue
      ? '⚠️ เกินกำหนดชำระ'
      : '🔔 ถึงกำหนดชำระ';
  const badgeColor = isPaid
    ? '#10B981'
    : dueStatus.isOverdue
      ? '#E11D48'
      : '#F59E0B';

  // Item breakdown
  const items: Array<{ label: string; value: string; isDiscount?: boolean }> = [
    { label: '1. ค่าเช่าห้องพัก', value: formatCurrency(bill.roomRentAmount) },
    { label: `2. ค่าน้ำ (${bill.waterUnits || 0} หน่วย)`, value: formatCurrency(bill.waterAmount) },
    { label: `3. ค่าไฟ (${bill.elecUnits || 0} หน่วย)`, value: formatCurrency(bill.elecAmount) },
  ];
  if (bill.commonFee > 0) items.push({ label: '4. ค่าส่วนกลาง', value: formatCurrency(bill.commonFee) });
  if (bill.internetFee > 0) items.push({ label: '5. ค่าอินเทอร์เน็ต', value: formatCurrency(bill.internetFee) });
  if (bill.parkingFee > 0) items.push({ label: '6. ค่าที่จอดรถ', value: formatCurrency(bill.parkingFee) });
  if (bill.trashFee > 0) items.push({ label: '7. ค่าขยะ', value: formatCurrency(bill.trashFee) });
  if (bill.otherFees > 0) items.push({ label: `8. ${bill.otherFeesNote || 'อื่นๆ'}`, value: formatCurrency(bill.otherFees) });
  if (bill.discount > 0) items.push({ label: 'ส่วนลด', value: `-${formatCurrency(bill.discount)}`, isDiscount: true });

  // Measure dynamic heights using a scratch canvas
  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d')!;

  const trimmedNote = (customNote || '').trim();
  mCtx.font = `500 12px ${FONT_FAMILY}`;
  const noteLines = trimmedNote ? wrapTextLines(mCtx, `💬 ${trimmedNote}`, contentW - 24) : [];

  const headerH = 104;
  const totalBoxH = 104;
  const tenantRowsH = 54;
  const itemsH = items.length * 24 + 8;

  const hasPromptPay = Boolean(property.promptPayId);
  const hasBank = Boolean(property.bankAccount);
  const promptPayInnerH = hasPromptPay ? 52 : 0;
  const bankInnerH = hasBank ? 56 : 0;
  const paymentInnerGap = hasPromptPay && hasBank ? 8 : 0;
  const paymentBoxH = 38 + promptPayInnerH + bankInnerH + paymentInnerGap + (!hasPromptPay && !hasBank ? 24 : 12);

  const qrBoxH = qrImg ? 290 : 0;
  const noteBoxH = noteLines.length > 0 ? noteLines.length * 18 + 20 : 0;

  const totalHeight =
    headerH +
    18 + // top body padding
    totalBoxH +
    14 +
    tenantRowsH +
    12 +
    itemsH +
    14 +
    paymentBoxH +
    (qrBoxH > 0 ? 14 + qrBoxH : 0) +
    (noteBoxH > 0 ? 12 + noteBoxH : 0) +
    20; // bottom padding

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = totalHeight * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);

  // Card Background
  ctx.fillStyle = '#FFFFFF';
  drawRoundedRect(ctx, 0, 0, width, totalHeight, 20);
  ctx.fill();

  // Header Dark Slate Navy (#0F172A)
  ctx.save();
  drawRoundedRect(ctx, 0, 0, width, headerH, { tl: 20, tr: 20, br: 0, bl: 0 });
  ctx.clip();
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, width, headerH);

  // Subtle accent gradient glow at top right
  const grad = ctx.createRadialGradient(width - 40, 20, 10, width - 40, 20, 160);
  grad.addColorStop(0, 'rgba(99, 102, 241, 0.16)');
  grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, headerH);
  ctx.restore();

  // Header Status Pill (top right)
  ctx.font = `700 11px ${FONT_FAMILY}`;
  const badgeTextW = ctx.measureText(badgeText).width;
  const badgeW = badgeTextW + 20;
  const badgeH = 22;
  const badgeX = width - padX - badgeW;
  const badgeY = 18;
  ctx.fillStyle = badgeColor;
  drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 11);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText(badgeText, badgeX + badgeW / 2, badgeY + badgeH / 2 + 0.5);

  // Header Property Name (top left)
  ctx.textAlign = 'left';
  ctx.fillStyle = '#CBD5E1';
  ctx.font = `700 13px ${FONT_FAMILY}`;
  const propLabel = `🏢 ${property.name || 'StayFlow หอพัก'}`;
  const maxPropW = badgeX - padX - 10;
  let truncatedProp = propLabel;
  while (ctx.measureText(truncatedProp).width > maxPropW && truncatedProp.length > 4) {
    truncatedProp = truncatedProp.slice(0, -2) + '…';
  }
  ctx.fillText(truncatedProp, padX, 29);

  // Header Main Title
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `800 22px ${FONT_FAMILY}`;
  ctx.fillText(`ใบแจ้งหนี้ห้อง ${bill.roomNumber}`, padX, 60);

  // Header Subtitle
  ctx.fillStyle = '#94A3B8';
  ctx.font = `500 12px ${FONT_FAMILY}`;
  ctx.fillText(`รอบเดือน ${bill.monthYear} • เลขที่ ${bill.billNumber}`, padX, 84);

  // Body cursor
  let y = headerH + 18;

  // 1. Grand Total Box
  ctx.fillStyle = '#F8FAFC';
  drawRoundedRect(ctx, padX, y, contentW, totalBoxH, 16);
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#64748B';
  ctx.font = `500 12px ${FONT_FAMILY}`;
  ctx.fillText('ยอดรวมที่ต้องชำระทั้งสิ้น', width / 2, y + 23);

  ctx.fillStyle = '#0F172A';
  ctx.font = `800 32px ${MONO_FONT}`;
  ctx.fillText(formatCurrency(bill.grandTotal), width / 2, y + 57);

  ctx.fillStyle = '#DC2626';
  ctx.font = `700 12.5px ${FONT_FAMILY}`;
  ctx.fillText(`🕒 กำหนดชำระภายใน: ${formatDateThai(bill.dueDate)}`, width / 2, y + 86);

  y += totalBoxH + 14;

  // 2. Tenant Details
  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748B';
  ctx.font = `500 13px ${FONT_FAMILY}`;
  ctx.fillText('👤 ผู้เช่า:', padX, y + 12);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#0F172A';
  ctx.font = `700 13px ${FONT_FAMILY}`;
  ctx.fillText(bill.tenantName || '-', width - padX, y + 12);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748B';
  ctx.font = `500 13px ${FONT_FAMILY}`;
  ctx.fillText('📞 เบอร์ติดต่อ:', padX, y + 36);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#1E293B';
  ctx.font = `500 13px ${FONT_FAMILY}`;
  ctx.fillText(bill.tenantPhone || '-', width - padX, y + 36);

  // Thin divider
  ctx.strokeStyle = '#F1F5F9';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padX, y + tenantRowsH);
  ctx.lineTo(width - padX, y + tenantRowsH);
  ctx.stroke();

  y += tenantRowsH + 12;

  // 3. Item Breakdown Rows
  for (const item of items) {
    ctx.textAlign = 'left';
    ctx.fillStyle = item.isDiscount ? '#059669' : '#475569';
    ctx.font = `500 12.5px ${FONT_FAMILY}`;
    ctx.fillText(item.label, padX, y + 10);

    ctx.textAlign = 'right';
    ctx.fillStyle = item.isDiscount ? '#059669' : '#0F172A';
    ctx.font = `700 12.5px ${FONT_FAMILY}`;
    ctx.fillText(item.value, width - padX, y + 10);
    y += 24;
  }

  y += 14;

  // 4. Green Payment Channels Container
  ctx.fillStyle = '#ECFDF5';
  drawRoundedRect(ctx, padX, y, contentW, paymentBoxH, 14);
  ctx.fill();
  ctx.strokeStyle = '#A7F3D0';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = '#166534';
  ctx.font = `700 12.5px ${FONT_FAMILY}`;
  ctx.fillText('💳 ช่องทางชำระเงิน', padX + 12, y + 20);

  let py = y + 36;
  const innerX = padX + 10;
  const innerW = contentW - 20;

  if (hasPromptPay) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    drawRoundedRect(ctx, innerX, py, innerW, promptPayInnerH, 10);
    ctx.fill();
    ctx.strokeStyle = '#D1FAE5';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#15803D';
    ctx.font = `500 12px ${FONT_FAMILY}`;
    ctx.fillText('📲 พร้อมเพย์:', innerX + 10, py + 16);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#0F172A';
    ctx.font = `700 12.5px ${MONO_FONT}`;
    ctx.fillText(property.promptPayId, innerX + innerW - 10, py + 16);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#15803D';
    ctx.font = `500 12px ${FONT_FAMILY}`;
    ctx.fillText('👤 ชื่อบัญชี:', innerX + 10, py + 37);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#1E293B';
    ctx.font = `700 12px ${FONT_FAMILY}`;
    ctx.fillText(property.promptPayName || property.name || '-', innerX + innerW - 10, py + 37);

    py += promptPayInnerH + paymentInnerGap;
  }

  if (hasBank) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    drawRoundedRect(ctx, innerX, py, innerW, bankInnerH, 10);
    ctx.fill();
    ctx.strokeStyle = '#D1FAE5';
    ctx.lineWidth = 1;
    ctx.stroke();

    const bankObj = getBankByCodeOrName(property.bankName || '');
    const badgeCol = bankObj?.color || '#138F2D';
    const shortCode = bankObj?.code ? bankObj.code.slice(0, 1) : 'B';

    // Mini Bank Badge (crisp vector circle/rounded rect)
    ctx.fillStyle = badgeCol;
    drawRoundedRect(ctx, innerX + 10, py + 8, 22, 22, 6);
    ctx.fill();
    ctx.fillStyle = bankObj?.textColor || '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.font = `800 11px ${FONT_FAMILY}`;
    ctx.fillText(shortCode, innerX + 21, py + 20);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#15803D';
    ctx.font = `500 12px ${FONT_FAMILY}`;
    ctx.fillText('ธนาคาร:', innerX + 38, py + 19);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#0F172A';
    ctx.font = `700 12px ${FONT_FAMILY}`;
    const bankLabel = `${property.bankName || ''} ${property.bankAccount || ''}`.trim();
    ctx.fillText(bankLabel, innerX + innerW - 10, py + 19);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#15803D';
    ctx.font = `500 12px ${FONT_FAMILY}`;
    ctx.fillText('👤 ชื่อบัญชี:', innerX + 10, py + 41);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#1E293B';
    ctx.font = `700 12px ${FONT_FAMILY}`;
    ctx.fillText(
      property.bankAccountName || property.promptPayName || property.name || '-',
      innerX + innerW - 10,
      py + 41
    );
  }

  if (!hasPromptPay && !hasBank) {
    ctx.textAlign = 'left';
    ctx.fillStyle = '#15803D';
    ctx.font = `500 12px ${FONT_FAMILY}`;
    ctx.fillText('ติดต่อหอพักเพื่อสอบถามเลขบัญชีชำระเงิน', padX + 12, y + 40);
  }

  y += paymentBoxH;

  // 5. White PromptPay QR Code Card
  if (qrImg) {
    y += 14;
    ctx.fillStyle = '#FFFFFF';
    drawRoundedRect(ctx, padX, y, contentW, qrBoxH, 16);
    ctx.fill();
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Title
    ctx.textAlign = 'center';
    ctx.fillStyle = '#0F172A';
    ctx.font = `700 13px ${FONT_FAMILY}`;
    ctx.fillText('📲 สแกน QR Code เพื่อชำระเงิน', width / 2, y + 24);

    // Green amount pill
    const pillText = `ยอดรวม: ${formatCurrency(bill.grandTotal)} (ระบุยอดให้อัตโนมัติ)`;
    ctx.font = `700 11.5px ${FONT_FAMILY}`;
    const pillW = Math.min(contentW - 24, ctx.measureText(pillText).width + 24);
    const pillX = (width - pillW) / 2;
    const pillY = y + 38;
    ctx.fillStyle = '#DCFCE7';
    drawRoundedRect(ctx, pillX, pillY, pillW, 24, 12);
    ctx.fill();
    ctx.strokeStyle = '#BBF7D0';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#15803D';
    ctx.fillText(pillText, width / 2, pillY + 12.5);

    // QR Frame + Image
    const qrFrameSize = 166;
    const qrFrameX = (width - qrFrameSize) / 2;
    const qrFrameY = y + 72;
    ctx.fillStyle = '#FFFFFF';
    drawRoundedRect(ctx, qrFrameX, qrFrameY, qrFrameSize, qrFrameSize, 12);
    ctx.fill();
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.stroke();

    const qrInnerSize = 152;
    ctx.drawImage(
      qrImg,
      (width - qrInnerSize) / 2,
      qrFrameY + (qrFrameSize - qrInnerSize) / 2,
      qrInnerSize,
      qrInnerSize
    );

    // Account name & footer note
    ctx.fillStyle = '#1E293B';
    ctx.font = `700 12.5px ${FONT_FAMILY}`;
    ctx.fillText(`👤 ชื่อบัญชี: ${property.promptPayName || property.name || '-'}`, width / 2, y + 256);

    ctx.fillStyle = '#94A3B8';
    ctx.font = `500 10.5px ${FONT_FAMILY}`;
    ctx.fillText('สแกนได้ด้วยแอปธนาคารทุกแห่งในไทย', width / 2, y + 275);

    y += qrBoxH;
  }

  // 6. Optional Custom Note
  if (noteLines.length > 0) {
    y += 12;
    ctx.fillStyle = '#FEF3C7';
    drawRoundedRect(ctx, padX, y, contentW, noteBoxH, 10);
    ctx.fill();
    ctx.strokeStyle = '#FDE68A';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#92400E';
    ctx.font = `500 12px ${FONT_FAMILY}`;
    noteLines.forEach((line, idx) => {
      ctx.fillText(line, padX + 12, y + 17 + idx * 18);
    });
  }

  // Outer subtle border
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, 0.75, 0.75, width - 1.5, totalHeight - 1.5, 20);
  ctx.stroke();

  const dataUrl = canvas.toDataURL('image/png');
  const blob: Blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('Failed to export bill card PNG blob'));
    }, 'image/png');
  });

  return { dataUrl, blob, width: width * scale, height: totalHeight * scale };
}
