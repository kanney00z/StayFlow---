import { UtilityBill, PropertyProfile, LeaseContract } from '../types';
import { formatCurrency, formatDateThai } from '../utils/formatters';

export const DEFAULT_LINE_CHANNEL_ACCESS_TOKEN = 
  'A3MYk1t4yDEYlqdELn6tu3DLHYlFLe4fOTht/6/HFCRB5SAuRl/3xLydLY2ucXjU5LERtRy7GBFjZKO4iydoPP6HQM7FqW+PF0UeMTeRddVYOz1ULrGSjnjieJh9KKvcm+ryfDjouZSEA9/wIwM+IwdB04t89/1O/w1cDnyilFU=';

export const DEFAULT_LINE_BOT_BASIC_ID = '@141xvjme';
export const DEFAULT_LINE_BOT_NAME = 'ห้องรายวันรายเดือน';

const STORAGE_KEY_LINE_TOKEN = 'stayflow_line_channel_token';
const STORAGE_KEY_LINE_TARGET = 'stayflow_line_target_id';

export function getStoredLineToken(): string {
  try {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem(STORAGE_KEY_LINE_TOKEN);
      if (saved && saved.trim()) return saved.trim();
    }
  } catch (err) {
    console.warn('Error reading stored LINE token:', err);
  }
  return DEFAULT_LINE_CHANNEL_ACCESS_TOKEN;
}

export function saveStoredLineToken(token: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY_LINE_TOKEN, token.trim());
    }
  } catch (err) {
    console.warn('Error saving LINE token:', err);
  }
}

export function getStoredLineTargetId(): string {
  try {
    if (typeof window !== 'undefined') {
      return window.localStorage.getItem(STORAGE_KEY_LINE_TARGET) || '';
    }
  } catch {
    // Ignore
  }
  return '';
}

export function saveStoredLineTargetId(id: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY_LINE_TARGET, id.trim());
    }
  } catch {
    // Ignore
  }
}

export interface LineBotInfoResponse {
  success: boolean;
  bot?: {
    userId: string;
    basicId: string;
    displayName: string;
    pictureUrl?: string;
    chatMode: string;
  };
  quota?: {
    type: string;
    value: number;
  };
  tokenMasked?: string;
  error?: string;
  isStaticOrNoBackend?: boolean;
}

/**
 * Robust JSON response parser that never throws "Unexpected end of JSON input"
 * Even if the server returns 404 HTML, empty body, or non-JSON data
 */
async function parseSafeResponse<T = any>(
  res: Response, 
  fallbackErrorMessage: string = 'เกิดข้อผิดพลาดในการเชื่อมต่อ'
): Promise<{ success: boolean; data?: T; error?: string; isStaticOrNoBackend?: boolean; details?: any }> {
  try {
    const text = await res.text();
    if (!text || !text.trim()) {
      if (res.ok) {
        return { success: true, data: {} as T };
      }
      return {
        success: false,
        error: `${fallbackErrorMessage} (เซิร์ฟเวอร์ตอบกลับว่างเปล่า HTTP ${res.status})`
      };
    }

    const trimmed = text.trim();
    const is404 = res.status === 404 || trimmed.includes('NOT_FOUND') || trimmed.includes('The page could not be found');

    // Check if the response is HTML or 404 routing error (such as a 404 page or SPA fallback index.html or Vercel NOT_FOUND)
    if (is404 || trimmed.startsWith('<') || trimmed.startsWith('<!DOCTYPE') || trimmed.includes('<html')) {
      return {
        success: false,
        isStaticOrNoBackend: true,
        error: is404
          ? 'ไม่พบบริการ Backend API (/api/line) บนโฮสติ้งนี้ — แนะนำให้ใช้ปุ่ม "เปิดแอป LINE เพื่อส่งตรง" หรือรอการดีพลอย Vercel Function ล่าสุด'
          : `เซิร์ฟเวอร์ตอบกลับเป็นหน้าเว็บ HTML (HTTP ${res.status}) แนะนำให้ใช้ปุ่ม "เปิดแอป LINE เพื่อส่งตรง"`
      };
    }

    let parsed: any = null;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return {
        success: false,
        error: `${fallbackErrorMessage} (${trimmed.slice(0, 100)})`
      };
    }

    if (!res.ok) {
      const errMsg = parsed?.error || parsed?.message || parsed?.details?.message || `${fallbackErrorMessage} (HTTP ${res.status})`;
      return {
        success: false,
        error: errMsg,
        details: parsed
      };
    }

    return {
      success: true,
      data: parsed
    };
  } catch (err: any) {
    return {
      success: false,
      error: err.message || fallbackErrorMessage
    };
  }
}

export async function fetchLineBotInfo(customToken?: string): Promise<LineBotInfoResponse> {
  const token = customToken || getStoredLineToken();
  try {
    const url = `/api/line/bot-info?token=${encodeURIComponent(token)}`;
    const res = await fetch(url);
    const result = await parseSafeResponse<LineBotInfoResponse>(res, 'ไม่สามารถดึงข้อมูลบอท LINE ได้');

    if (!result.success) {
      return {
        success: false,
        error: result.error,
        isStaticOrNoBackend: result.isStaticOrNoBackend,
        bot: {
          userId: '',
          basicId: DEFAULT_LINE_BOT_BASIC_ID,
          displayName: DEFAULT_LINE_BOT_NAME,
          chatMode: 'bot'
        }
      };
    }
    return result.data || { success: true };
  } catch (err: any) {
    return {
      success: false,
      error: err.message || 'ไม่สามารถติดต่อเซิร์ฟเวอร์ LINE ได้'
    };
  }
}

export interface LineContact {
  userId: string;
  displayName: string;
  pictureUrl?: string;
  roomNumber?: string;
  tenantName?: string;
  lastMessage?: string;
  updatedAt: number;
}

const STORAGE_KEY_LINE_CONTACTS = 'stayflow_line_contacts';

export function getStoredLineContacts(): LineContact[] {
  try {
    if (typeof window !== 'undefined') {
      const raw = window.localStorage.getItem(STORAGE_KEY_LINE_CONTACTS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    }
  } catch {
    // Ignore
  }
  return [];
}

export function saveStoredLineContacts(contacts: LineContact[]): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY_LINE_CONTACTS, JSON.stringify(contacts));
    }
  } catch {
    // Ignore
  }
}

function mergeContacts(primary: LineContact[], secondary: LineContact[]): LineContact[] {
  const map = new Map<string, LineContact>();
  for (const c of secondary) {
    if (c?.userId) map.set(c.userId, c);
  }
  for (const c of primary) {
    if (!c?.userId) continue;
    const prev = map.get(c.userId);
    map.set(c.userId, {
      userId: c.userId,
      displayName: (c.displayName && !c.displayName.startsWith('ผู้ใช้ LINE')) ? c.displayName : (prev?.displayName || c.displayName),
      pictureUrl: c.pictureUrl || prev?.pictureUrl,
      roomNumber: c.roomNumber || prev?.roomNumber,
      tenantName: c.tenantName || prev?.tenantName,
      lastMessage: c.lastMessage || prev?.lastMessage,
      updatedAt: Math.max(c.updatedAt || 0, prev?.updatedAt || 0)
    });
  }
  return Array.from(map.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export interface LineContactsSyncResult {
  contacts: LineContact[];
  followersSupported: boolean;
  totalFollowers: number | null;
  targetedReaches: number | null;
  blocks: number | null;
  webhookEndpoint: string;
  webhookActive: boolean;
  isWebhookPointingToApp: boolean;
}

export async function syncLineContacts(
  refresh: boolean = false,
  customToken?: string
): Promise<LineContactsSyncResult> {
  const local = getStoredLineContacts();
  try {
    const token = customToken || getStoredLineToken();
    const qs = refresh
      ? `?refresh=1&token=${encodeURIComponent(token)}`
      : '';
    const res = await fetch(`/api/line/contacts${qs}`);
    const result = await parseSafeResponse<{
      contacts?: LineContact[];
      followersSupported?: boolean;
      totalFollowers?: number | null;
      targetedReaches?: number | null;
      blocks?: number | null;
      webhookEndpoint?: string;
      webhookActive?: boolean;
      isWebhookPointingToApp?: boolean;
    }>(res);
    if (result.success && Array.isArray(result.data?.contacts)) {
      const merged = mergeContacts(result.data.contacts, local);
      saveStoredLineContacts(merged);
      return {
        contacts: merged,
        followersSupported: Boolean(result.data?.followersSupported),
        totalFollowers: typeof result.data?.totalFollowers === 'number' ? result.data.totalFollowers : null,
        targetedReaches: typeof result.data?.targetedReaches === 'number' ? result.data.targetedReaches : null,
        blocks: typeof result.data?.blocks === 'number' ? result.data.blocks : null,
        webhookEndpoint: result.data?.webhookEndpoint || '',
        webhookActive: Boolean(result.data?.webhookActive),
        isWebhookPointingToApp: Boolean(result.data?.isWebhookPointingToApp)
      };
    }
  } catch {
    // Ignore
  }
  return {
    contacts: local,
    followersSupported: false,
    totalFollowers: null,
    targetedReaches: null,
    blocks: null,
    webhookEndpoint: '',
    webhookActive: false,
    isWebhookPointingToApp: false
  };
}

export async function updateLineWebhookEndpoint(
  endpointUrl: string,
  customToken?: string
): Promise<{ success: boolean; endpoint?: string; error?: string; testResult?: any }> {
  try {
    const token = customToken || getStoredLineToken();
    const res = await fetch('/api/line/webhook-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpointUrl: endpointUrl.trim(), token })
    });
    const result = await parseSafeResponse<{ endpoint?: string; testResult?: any }>(
      res,
      'ตั้งค่า Webhook ไม่สำเร็จ'
    );
    if (!result.success) {
      return { success: false, error: result.error };
    }
    return {
      success: true,
      endpoint: result.data?.endpoint || endpointUrl.trim(),
      testResult: result.data?.testResult
    };
  } catch (err: any) {
    return { success: false, error: err.message || 'ไม่สามารถติดต่อเซิร์ฟเวอร์ LINE ได้' };
  }
}

export async function fetchLineContacts(): Promise<LineContact[]> {
  const res = await syncLineContacts(false);
  return res.contacts;
}

export async function saveLineContact(
  userId: string,
  roomNumber?: string,
  tenantName?: string,
  customToken?: string,
  displayName?: string
): Promise<{ success: boolean; contact?: LineContact; profileFound?: boolean; error?: string }> {
  const cleanId = userId.trim();
  const token = customToken || getStoredLineToken();
  const fallbackContact: LineContact = {
    userId: cleanId,
    displayName: displayName?.trim() || `ผู้ใช้ LINE (${cleanId.slice(0, 8)}...)`,
    roomNumber: roomNumber?.trim() || undefined,
    tenantName: tenantName?.trim() || undefined,
    updatedAt: Date.now()
  };

  try {
    const res = await fetch('/api/line/contacts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: cleanId, roomNumber, tenantName, displayName, token })
    });
    const result = await parseSafeResponse<{ contact?: LineContact; profileFound?: boolean }>(res, 'บันทึกผู้รับ LINE ไม่สำเร็จ');
    if (result.success && result.data?.contact) {
      const merged = mergeContacts([result.data.contact], getStoredLineContacts());
      saveStoredLineContacts(merged);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('stayflow:line-contacts-updated'));
      }
      return {
        success: true,
        contact: result.data.contact,
        profileFound: result.data?.profileFound
      };
    }
    if (!result.isStaticOrNoBackend) {
      return { success: false, error: result.error };
    }
  } catch {
    // Fallback to local save below if backend unreachable
  }

  const merged = mergeContacts([fallbackContact], getStoredLineContacts());
  saveStoredLineContacts(merged);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('stayflow:line-contacts-updated'));
  }
  return { success: true, contact: fallbackContact, profileFound: false };
}

export async function deleteLineContact(userId: string): Promise<boolean> {
  const nextLocal = getStoredLineContacts().filter(c => c.userId !== userId);
  saveStoredLineContacts(nextLocal);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('stayflow:line-contacts-updated'));
  }
  try {
    const res = await fetch(`/api/line/contacts/${encodeURIComponent(userId)}`, { method: 'DELETE' });
    return res.ok;
  } catch {
    return true;
  }
}

export function isValidLineBotTargetId(id?: string | null): boolean {
  if (!id || typeof id !== 'string') return false;
  const trimmed = id.trim();
  return (
    trimmed.length >= 20 &&
    !trimmed.startsWith('@') &&
    (trimmed.startsWith('U') || trimmed.startsWith('C') || trimmed.startsWith('R'))
  );
}

export function resolveBillLineRecipient(
  bill: Pick<UtilityBill, 'roomId' | 'roomNumber'>,
  contacts: LineContact[],
  tenants: Array<{ roomId?: string; roomNumber?: string; lineUserId?: string; status?: string }> = []
): { userId?: string; contact?: LineContact; source?: 'contact' | 'tenant' | 'storage' } {
  const roomKey = String(bill.roomNumber || '').trim().toLowerCase();
  if (roomKey) {
    const matchedContact = contacts.find(
      c => c.roomNumber && c.roomNumber.trim().toLowerCase() === roomKey && isValidLineBotTargetId(c.userId)
    );
    if (matchedContact) {
      return { userId: matchedContact.userId, contact: matchedContact, source: 'contact' };
    }
  }

  const matchedTenant = tenants.find(
    t =>
      t.status !== 'checked_out' &&
      isValidLineBotTargetId(t.lineUserId) &&
      ((bill.roomId && t.roomId === bill.roomId) ||
        (roomKey && t.roomNumber && t.roomNumber.trim().toLowerCase() === roomKey))
  );
  if (matchedTenant?.lineUserId) {
    const uid = matchedTenant.lineUserId.trim();
    const matchedContact = contacts.find(c => c.userId === uid);
    return { userId: uid, contact: matchedContact, source: 'tenant' };
  }

  try {
    if (typeof window !== 'undefined' && bill.roomNumber) {
      const savedUid = window.localStorage.getItem(`line_uid_${bill.roomNumber}`);
      if (isValidLineBotTargetId(savedUid)) {
        const uid = savedUid!.trim();
        const matchedContact = contacts.find(c => c.userId === uid);
        return { userId: uid, contact: matchedContact, source: 'storage' };
      }
    }
  } catch {
    // Ignore storage read error
  }

  return {};
}

export function isBillPendingLineSlipReview(bill: Pick<UtilityBill, 'paymentStatus' | 'slipImage'>): boolean {
  return bill.paymentStatus !== 'paid' && Boolean(bill.slipImage && bill.slipImage.trim().length > 0);
}

export interface SendBillOptions {
  targetUserId?: string; // specific LINE user ID (U...) or group ID (C... / R...)
  targetUserIds?: string[]; // multiple selected LINE recipients
  broadcast?: boolean; // broadcast to all friends of the bot
  customNote?: string;
  token?: string;
}

export async function sendLineBillReminder(
  bill: UtilityBill,
  property: PropertyProfile,
  options: SendBillOptions = {}
): Promise<{ success: boolean; mode?: string; recipient?: string; recipientContact?: LineContact | null; recipientContacts?: LineContact[]; error?: string; isStaticOrNoBackend?: boolean; details?: any }> {
  try {
    const token = options.token || getStoredLineToken();
    const res = await fetch('/api/line/send-bill', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bill,
        property,
        targetUserId: options.targetUserId,
        targetUserIds: options.targetUserIds,
        broadcast: options.broadcast || false,
        customMessage: options.customNote,
        token
      })
    });

    const result = await parseSafeResponse(res, 'ส่งบิลแจ้งเตือนไม่สำเร็จ');
    if (!result.success) {
      return {
        success: false,
        isStaticOrNoBackend: result.isStaticOrNoBackend,
        error: result.error,
        details: result.details
      };
    }

    return result.data || { success: true };
  } catch (err: any) {
    return {
      success: false,
      error: err.message || 'ส่งข้อความไม่สำเร็จ'
    };
  }
}

export interface SendContractOptions {
  targetUserId?: string;
  broadcast?: boolean;
  customNote?: string;
  token?: string;
}

export async function sendLineContractNotice(
  contract: LeaseContract,
  property: PropertyProfile,
  options: SendContractOptions = {}
): Promise<{ success: boolean; mode?: string; recipient?: string; error?: string; isStaticOrNoBackend?: boolean; details?: any }> {
  try {
    const token = options.token || getStoredLineToken();
    const res = await fetch('/api/line/send-contract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contract,
        property,
        targetUserId: options.targetUserId,
        broadcast: options.broadcast || false,
        customMessage: options.customNote,
        token
      })
    });

    const result = await parseSafeResponse(res, 'ส่งสัญญาเช่าไม่สำเร็จ');
    if (!result.success) {
      return {
        success: false,
        isStaticOrNoBackend: result.isStaticOrNoBackend,
        error: result.error,
        details: result.details
      };
    }

    return result.data || { success: true };
  } catch (err: any) {
    return {
      success: false,
      error: err.message || 'ส่งข้อความสัญญาไม่สำเร็จ'
    };
  }
}

export function generateLineContractShareText(
  contract: LeaseContract,
  property: PropertyProfile,
  customNote?: string
): string {
  const propertyName = property?.name || 'หอพัก/อพาร์ตเมนต์';
  const phone = property?.phone ? `โทร. ${property.phone}` : '';
  const lineContact = property?.lineId ? `LINE: ${property.lineId}` : '';
  const startDateStr = formatDateThai(contract.startDate);
  const endDateStr = contract.endDate ? formatDateThai(contract.endDate) : 'ตามกำหนดสัญญา';

  let text = `📜 หนังสือสัญญาเช่าห้องพัก ${contract.roomNumber}\n`;
  text += `🏢 ${propertyName}\n`;
  text += `เลขที่สัญญา: ${contract.contractNumber}\n`;
  text += `---------------------------------\n`;
  text += `👤 ผู้เช่า: ${contract.lesseeName} (โทร. ${contract.lesseePhone || '-'})\n`;
  text += `🏠 ผู้ให้เช่า: ${contract.lessorName} (${phone})\n`;
  text += `🗓️ ระยะเวลาเช่า: ${startDateStr} ถึง ${endDateStr} (${contract.durationMonths} เดือน)\n`;
  text += `💵 ค่าเช่าห้องพัก: ${formatCurrency(contract.monthlyRent)} / เดือน\n`;
  text += `⏰ วันครบกำหนดชำระ: ทุกวันที่ ${contract.paymentDueDay} ของเดือน\n`;
  text += `🛡️ เงินประกันความเสียหาย: ${formatCurrency(contract.depositAmount)}\n`;
  text += `💧 ค่าน้ำ: ${contract.waterRateText || '-'} | ⚡ ค่าไฟ: ${contract.elecRateText || '-'}\n`;

  if (contract.rulesAndClauses && contract.rulesAndClauses.length > 0) {
    text += `---------------------------------\n`;
    text += `📌 ระเบียบและข้อตกลงสำคัญ (${contract.rulesAndClauses.length} ข้อ):\n`;
    contract.rulesAndClauses.slice(0, 5).forEach((rule, idx) => {
      text += `  ${idx + 1}. ${rule}\n`;
    });
    if (contract.rulesAndClauses.length > 5) {
      text += `  ...และข้อกำหนดอื่นๆ รวม ${contract.rulesAndClauses.length} ข้อ\n`;
    }
  }

  if (customNote && customNote.trim()) {
    text += `---------------------------------\n`;
    text += `💬 หมายเหตุ: ${customNote.trim()}\n`;
  }

  text += `---------------------------------\n`;
  text += `ขอบคุณครับ/ค่ะ 🙏 ${lineContact}`;
  return text;
}

const MAX_LINE_SHARE_ENCODED_LENGTH = 1600;

/**
 * Sanitize and build a LINE Official Account contact URL (https://line.me/R/ti/p/@...)
 */
export function getLineContactUri(lineIdRaw?: string): string {
  const defaultUri = `https://line.me/R/ti/p/${DEFAULT_LINE_BOT_BASIC_ID}`;
  if (!lineIdRaw || typeof lineIdRaw !== 'string') return defaultUri;
  const trimmed = lineIdRaw.trim();
  if (!trimmed || trimmed === '@premier_stay' || trimmed === '@apartment') return defaultUri;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      return new URL(trimmed.replace(/\s+/g, '')).toString();
    } catch {
      return defaultUri;
    }
  }
  const cleanId = trimmed.replace(/\s+/g, '').replace(/^@+/, '');
  if (/^[a-zA-Z0-9._-]+$/.test(cleanId)) {
    return `https://line.me/R/ti/p/@${cleanId}`;
  }
  return defaultUri;
}

/**
 * LINE's https://line.me/R/msg/text/? endpoint redirects through social-plugins.line.me
 * and access.line.me, triple-encoding query parameters. When encodeURIComponent(text).length
 * exceeds ~2,150 chars (~240 Thai chars), social-plugins.line.me returns HTTP ERROR 400.
 * This helper guarantees the encoded payload never exceeds MAX_LINE_SHARE_ENCODED_LENGTH.
 */
export function buildSafeLineShareUrl(fullText: string, compactFallbackText?: string): string {
  const fullEncoded = encodeURIComponent(fullText);
  if (fullEncoded.length <= MAX_LINE_SHARE_ENCODED_LENGTH) {
    return `https://line.me/R/msg/text/?${fullEncoded}`;
  }

  const candidate = compactFallbackText && compactFallbackText.trim()
    ? compactFallbackText.trim()
    : fullText;

  if (encodeURIComponent(candidate).length <= MAX_LINE_SHARE_ENCODED_LENGTH) {
    return `https://line.me/R/msg/text/?${encodeURIComponent(candidate)}`;
  }

  // Safely trim by Unicode code points (avoiding split surrogate pairs / emojis)
  const chars = Array.from(candidate);
  let low = 0;
  let high = chars.length;
  const suffix = '...';
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const slice = chars.slice(0, mid).join('') + suffix;
    if (encodeURIComponent(slice).length <= MAX_LINE_SHARE_ENCODED_LENGTH) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  const safeText = chars.slice(0, low).join('') + suffix;
  return `https://line.me/R/msg/text/?${encodeURIComponent(safeText)}`;
}

export function getCompactLineContractShareText(
  contract: LeaseContract,
  property: PropertyProfile,
  customNote?: string
): string {
  const propertyName = property?.name || 'หอพัก';
  const startDateStr = formatDateThai(contract.startDate);
  const endDateStr = contract.endDate ? formatDateThai(contract.endDate) : 'ตามสัญญา';
  let text = `📜 สัญญาเช่าห้อง ${contract.roomNumber} (${propertyName})\n`;
  text += `ผู้เช่า: ${contract.lesseeName}\n`;
  text += `เช่า: ${startDateStr} - ${endDateStr}\n`;
  text += `ค่าเช่า: ${formatCurrency(contract.monthlyRent)}/ด. | ประกัน: ${formatCurrency(contract.depositAmount)}\n`;
  if (customNote && customNote.trim()) {
    text += `หมายเหตุ: ${customNote.trim()}\n`;
  }
  text += `ขอบคุณครับ/ค่ะ 🙏`;
  return text;
}

export function getLineContractShareUrl(
  contract: LeaseContract,
  property: PropertyProfile,
  customNote?: string
): string {
  const fullText = generateLineContractShareText(contract, property, customNote);
  const compactText = getCompactLineContractShareText(contract, property, customNote);
  return buildSafeLineShareUrl(fullText, compactText);
}

export async function sendLineTestMessage(
  targetId?: string,
  broadcast: boolean = false,
  customToken?: string
): Promise<{ success: boolean; error?: string; isStaticOrNoBackend?: boolean; details?: any }> {
  try {
    const token = customToken || getStoredLineToken();
    const testFlex = {
      type: 'flex',
      altText: '🔔 ทดสอบระบบแจ้งเตือน LINE ของหอพัก',
      contents: {
        type: 'bubble',
        header: {
          type: 'box',
          layout: 'vertical',
          backgroundColor: '#0F172A',
          paddingAll: '20px',
          contents: [
            {
              type: 'text',
              text: '🏢 NGR StayFlow - ระบบหอพัก',
              weight: 'bold',
              color: '#94A3B8',
              size: 'xs'
            },
            {
              type: 'text',
              text: 'ทดสอบการเชื่อมต่อ LINE สำเร็จ! 🚀',
              weight: 'bold',
              color: '#FFFFFF',
              size: 'md',
              margin: 'sm'
            }
          ]
        },
        body: {
          type: 'box',
          layout: 'vertical',
          paddingAll: '20px',
          contents: [
            {
              type: 'text',
              text: 'ระบบแจ้งเตือนยอดชำระค่าน้ำค่าไฟและค่าเช่าห้องพักพร้อมใช้งานแล้ว',
              size: 'xs',
              color: '#334155',
              wrap: true
            },
            {
              type: 'box',
              layout: 'vertical',
              margin: 'md',
              paddingAll: '12px',
              backgroundColor: '#F0FDF4',
              cornerRadius: '8px',
              borderColor: '#BBF7D0',
              borderWidth: '1px',
              contents: [
                {
                  type: 'text',
                  text: '✅ สถานะ: เชื่อมต่อ LINE Bot พร้อมใช้งาน',
                  size: 'xs',
                  color: '#166534',
                  weight: 'bold'
                },
                {
                  type: 'text',
                  text: 'สามารถส่งบิลสวยๆ เตือนผู้เช่าได้ทันทีเมื่อถึงกำหนดชำระ',
                  size: 'xxs',
                  color: '#15803D',
                  margin: 'xs'
                }
              ]
            }
          ]
        }
      }
    };

    const res = await fetch('/api/line/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: targetId,
        broadcast,
        messages: [testFlex],
        token
      })
    });

    const result = await parseSafeResponse(res, 'ส่งข้อความทดสอบไม่สำเร็จ');
    if (!result.success) {
      return {
        success: false,
        isStaticOrNoBackend: result.isStaticOrNoBackend,
        error: result.error,
        details: result.details
      };
    }

    return result.data || { success: true };
  } catch (err: any) {
    return { success: false, error: err.message || 'ส่งข้อความทดสอบไม่สำเร็จ' };
  }
}

/**
 * Format a rich text for standard LINE chat sharing (LINE URL / Clipboard)
 */
export function getLineShareText(
  bill: UtilityBill,
  property: PropertyProfile,
  customNote?: string
): string {
  const isOverdue = bill.paymentStatus === 'overdue';
  const statusEmoji = isOverdue ? '⚠️ [เกินกำหนดชำระ]' : '🔔 [แจ้งเตือนกำหนดชำระเงิน]';

  return `${statusEmoji}
📋 ใบแจ้งหนี้ห้อง ${bill.roomNumber} (${property.name})
ประจำเดือน: ${bill.monthYear}
ผู้เช่า: ${bill.tenantName} ${bill.tenantPhone ? `(โทร. ${bill.tenantPhone})` : ''}
----------------------------------------
1. ค่าเช่าห้องพัก: ${formatCurrency(bill.roomRentAmount)}
2. ค่าน้ำประปา (${bill.waterUnits} หน่วย): ${formatCurrency(bill.waterAmount)}
3. ค่าไฟฟ้า (${bill.elecUnits} หน่วย): ${formatCurrency(bill.elecAmount)}
${bill.commonFee > 0 ? `4. ค่าส่วนกลาง: ${formatCurrency(bill.commonFee)}\n` : ''}${bill.internetFee > 0 ? `5. ค่าอินเทอร์เน็ต: ${formatCurrency(bill.internetFee)}\n` : ''}${bill.parkingFee > 0 ? `6. ค่าที่จอดรถ: ${formatCurrency(bill.parkingFee)}\n` : ''}${bill.trashFee > 0 ? `7. ค่าขยะ: ${formatCurrency(bill.trashFee)}\n` : ''}${bill.otherFees > 0 ? `8. ${bill.otherFeesNote || 'อื่นๆ'}: ${formatCurrency(bill.otherFees)}\n` : ''}${bill.discount > 0 ? `ส่วนลด: -${formatCurrency(bill.discount)}\n` : ''}
💰 รวมยอดที่ต้องชำระทั้งสิ้น: ${formatCurrency(bill.grandTotal)}
${bill.paidAmount && bill.paidAmount > 0 ? `💵 ชำระแล้ว: ${formatCurrency(bill.paidAmount)} (คงเหลือ: ${formatCurrency(Math.max(0, bill.grandTotal - bill.paidAmount))})\n` : ''}📅 กำหนดชำระภายใน: ${formatDateThai(bill.dueDate)}
----------------------------------------
💳 ช่องทางการชำระเงิน:
${property.promptPayId ? `📲 พร้อมเพย์: ${property.promptPayId}\n👤 ชื่อบัญชี: ${property.promptPayName || property.name}` : ''}
${property.bankAccount ? `🏦 ธนาคาร: ${property.bankName} ${property.bankAccount}\n👤 ชื่อบัญชี: ${property.bankAccountName || property.promptPayName || property.name}` : ''}
${customNote ? `\n💬 ข้อความเพิ่มเติม: ${customNote}` : ''}
เมื่อโอนเงินแล้ว กรุณาส่งสลิปแจ้งโอนในแชทนี้ได้เลยครับ/ค่ะ 🙏`;
}

/**
 * Compact bill summary guaranteed to stay well within LINE's URL limit
 */
export function getCompactLineShareText(
  bill: UtilityBill,
  property: PropertyProfile,
  customNote?: string
): string {
  const lines = [
    `🔔 บิลห้อง ${bill.roomNumber} (${bill.monthYear})`,
    `คุณ${bill.tenantName} | ครบกำหนด ${formatDateThai(bill.dueDate)}`,
    `เช่า ${formatCurrency(bill.roomRentAmount)} น้ำ ${formatCurrency(bill.waterAmount)} ไฟ ${formatCurrency(bill.elecAmount)}`,
    `💰 ยอดรวม: ${formatCurrency(bill.grandTotal)}`,
  ];
  if (property.promptPayId) {
    lines.push(`📲 พร้อมเพย์: ${property.promptPayId} (${property.promptPayName || property.name})`);
  }
  if (property.bankAccount) {
    lines.push(`🏦 ${property.bankName} ${property.bankAccount} (${property.bankAccountName || property.name})`);
  }
  if (customNote && customNote.trim()) {
    lines.push(`💬 ${customNote.trim()}`);
  }
  lines.push(`ส่งสลิปในแชทนี้ได้เลยครับ 🙏`);
  return lines.join('\n');
}

/**
 * Build 1-click LINE app share URL (safely bounded so social-plugins.line.me never returns HTTP 400)
 */
export function getLineShareUrl(
  bill: UtilityBill,
  property: PropertyProfile,
  customNote?: string
): string {
  const fullText = getLineShareText(bill, property, customNote);
  const compactText = getCompactLineShareText(bill, property, customNote);
  return buildSafeLineShareUrl(fullText, compactText);
}

/**
 * Check if a bill is due today, overdue, or due within specified days
 */
export function getBillDueStatus(bill: UtilityBill, daysThreshold: number = 3): {
  isDue: boolean;
  isOverdue: boolean;
  isDueSoon: boolean;
  daysRemaining: number;
  label: string;
} {
  if (bill.paymentStatus === 'paid') {
    return { isDue: false, isOverdue: false, isDueSoon: false, daysRemaining: 0, label: 'ชำระแล้ว' };
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const dueDate = new Date(bill.dueDate);
  dueDate.setHours(0, 0, 0, 0);

  const diffTime = dueDate.getTime() - today.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

  if (diffDays < 0) {
    return {
      isDue: true,
      isOverdue: true,
      isDueSoon: false,
      daysRemaining: diffDays,
      label: `เกินกำหนด ${Math.abs(diffDays)} วัน`
    };
  } else if (diffDays === 0) {
    return {
      isDue: true,
      isOverdue: false,
      isDueSoon: true,
      daysRemaining: 0,
      label: 'ครบกำหนดวันนี้'
    };
  } else if (diffDays <= daysThreshold) {
    return {
      isDue: true,
      isOverdue: false,
      isDueSoon: true,
      daysRemaining: diffDays,
      label: `ครบกำหนดใน ${diffDays} วัน`
    };
  }

  return {
    isDue: false,
    isOverdue: false,
    isDueSoon: false,
    daysRemaining: diffDays,
    label: `กำหนดชำระ ${formatDateThai(bill.dueDate)}`
  };
}
