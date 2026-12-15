const DEFAULT_LINE_TOKEN = 
  process.env.LINE_CHANNEL_ACCESS_TOKEN ||
  'A3MYk1t4yDEYlqdELn6tu3DLHYlFLe4fOTht/6/HFCRB5SAuRl/3xLydLY2ucXjU5LERtRy7GBFjZKO4iydoPP6HQM7FqW+PF0UeMTeRddVYOz1ULrGSjnjieJh9KKvcm+ryfDjouZSEA9/wIwM+IwdB04t89/1O/w1cDnyilFU=';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://iyiwangdlyquteukhhva.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_GNoGpqaIcb1nEvpjEF96oQ_eeyr5P2r';

async function fetchProfile(userId: string, token: string): Promise<{ displayName?: string; pictureUrl?: string } | null> {
  try {
    const resp = await fetch(`https://api.line.me/v2/bot/profile/${encodeURIComponent(userId)}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!resp.ok) return null;
    const data: any = await resp.json();
    return {
      displayName: data?.displayName,
      pictureUrl: data?.pictureUrl
    };
  } catch {
    return null;
  }
}

async function matchRoomByMessage(msgText?: string): Promise<{ roomNumber?: string; tenantName?: string }> {
  if (!msgText) return {};
  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/rooms?select=number,current_tenant`, {
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
      }
    });
    if (!resp.ok) return {};
    const rooms: any = await resp.json();
    if (!Array.isArray(rooms)) return {};
    const lower = msgText.toLowerCase();
    const found = rooms.find((r: any) => r?.number && lower.includes(String(r.number).toLowerCase()));
    if (found) {
      return {
        roomNumber: String(found.number),
        tenantName: found.current_tenant?.name || undefined,
      };
    }
  } catch {
    // Non-fatal
  }
  return {};
}

async function readFallbackStoreContacts(): Promise<any[]> {
  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/utility_config?id=eq.line_contacts_store&select=water_calculation_type`, {
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
      }
    });
    if (!resp.ok) return [];
    const rows: any = await resp.json();
    const raw = Array.isArray(rows) && rows[0]?.water_calculation_type;
    if (typeof raw === 'string' && raw.startsWith('[')) {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    }
  } catch {
    // Ignore
  }
  return [];
}

async function upsertSupabaseContact(contact: any): Promise<void> {
  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/line_contacts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        Prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify({
        user_id: contact.userId,
        display_name: contact.displayName,
        picture_url: contact.pictureUrl || null,
        room_number: contact.roomNumber || null,
        tenant_name: contact.tenantName || null,
        last_message: contact.lastMessage || null,
        updated_at: new Date().toISOString(),
      }),
    });
    if (resp.ok) return;
  } catch {
    // Fallback below if table does not exist yet
  }

  try {
    const existing = await readFallbackStoreContacts();
    const map = new Map<string, any>();
    for (const c of existing) {
      if (c?.userId) map.set(c.userId, c);
    }
    const prev = map.get(contact.userId) || {};
    map.set(contact.userId, {
      userId: contact.userId,
      displayName: (contact.displayName && !contact.displayName.startsWith('ผู้ใช้ LINE')) ? contact.displayName : (prev.displayName || contact.displayName),
      pictureUrl: contact.pictureUrl || prev.pictureUrl,
      roomNumber: contact.roomNumber || prev.roomNumber,
      tenantName: contact.tenantName || prev.tenantName,
      lastMessage: contact.lastMessage || prev.lastMessage,
      updatedAt: Date.now(),
    });
    const nextList = Array.from(map.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 100);
    await fetch(`${SUPABASE_URL}/rest/v1/utility_config`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        Prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify({
        id: 'line_contacts_store',
        water_rate: 0,
        elec_rate: 0,
        common_fee: 0,
        internet_fee: 0,
        parking_fee: 0,
        trash_fee: 0,
        water_calculation_type: JSON.stringify(nextList),
        due_day_of_month: 5,
        updated_at: '1970-01-01T00:00:00.000Z',
      }),
    });
  } catch {
    // Non-fatal
  }
}

async function resolveContactRoom(userId: string): Promise<string | undefined> {
  try {
    const resp = await fetch(
      `${SUPABASE_URL}/rest/v1/line_contacts?user_id=eq.${encodeURIComponent(userId)}&select=room_number&limit=1`,
      {
        headers: {
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${SUPABASE_KEY}`,
        },
      }
    );
    if (resp.ok) {
      const rows: any = await resp.json();
      if (Array.isArray(rows) && rows[0]?.room_number) {
        return String(rows[0].room_number);
      }
    }
  } catch {
    // Fallback below
  }
  const fallback = await readFallbackStoreContacts();
  const match = fallback.find((c: any) => c?.userId === userId);
  return match?.roomNumber ? String(match.roomNumber) : undefined;
}

const ALLOWED_SLIP_MIME_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']);
const MAX_LINE_SLIP_BYTES = 4 * 1024 * 1024;

async function fetchLineMessageImageDataUrl(
  messageId: string,
  token: string
): Promise<{ dataUrl?: string; tooLarge?: boolean; error?: string }> {
  if (!messageId || !/^[a-zA-Z0-9_-]{1,128}$/.test(messageId)) {
    return { error: 'Invalid LINE message ID' };
  }
  try {
    const resp = await fetch(`https://api-data.line.me/v2/bot/message/${encodeURIComponent(messageId)}/content`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15000),
    });
    if (!resp.ok) {
      return { error: `LINE content fetch failed (${resp.status})` };
    }
    const rawType = (resp.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
    const mimeType = rawType === 'image/jpg' ? 'image/jpeg' : rawType;
    if (!ALLOWED_SLIP_MIME_TYPES.has(mimeType)) {
      return { error: 'Unsupported image content type' };
    }
    const contentLengthHeader = Number(resp.headers.get('content-length') || 0);
    if (contentLengthHeader > MAX_LINE_SLIP_BYTES) {
      return { tooLarge: true, error: 'Image too large' };
    }
    const arrayBuf = await resp.arrayBuffer();
    if (arrayBuf.byteLength === 0) {
      return { error: 'Empty image payload' };
    }
    if (arrayBuf.byteLength > MAX_LINE_SLIP_BYTES) {
      return { tooLarge: true, error: 'Image exceeds 4MB limit' };
    }
    const base64 = Buffer.from(arrayBuf).toString('base64');
    return { dataUrl: `data:${mimeType};base64,${base64}` };
  } catch (err: any) {
    return { error: err?.message || 'Failed to download LINE image' };
  }
}

async function attachLineSlipToRoomBill(
  roomNumber: string,
  slipDataUrl: string
): Promise<{ matched: boolean; billNumber?: string; grandTotal?: number }> {
  try {
    const resp = await fetch(
      `${SUPABASE_URL}/rest/v1/utility_bills?room_number=eq.${encodeURIComponent(roomNumber)}&order=billing_date.desc,created_at.desc&limit=10`,
      {
        headers: {
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${SUPABASE_KEY}`,
        },
      }
    );
    if (!resp.ok) return { matched: false };
    const rows: any = await resp.json();
    if (!Array.isArray(rows) || rows.length === 0) return { matched: false };
    const unpaidRow = rows.find((b: any) => b?.payment_status !== 'paid');
    if (!unpaidRow) return { matched: false };

    const receivedAtStr = new Date().toISOString().replace('T', ' ').slice(0, 16);
    const patchResp = await fetch(
      `${SUPABASE_URL}/rest/v1/utility_bills?id=eq.${encodeURIComponent(String(unpaidRow.id))}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${SUPABASE_KEY}`,
        },
        body: JSON.stringify({
          slip_image: slipDataUrl,
          paid_method: 'โอนเงินผ่าน LINE (รอตรวจสอบ)',
          paid_date: receivedAtStr,
        }),
      }
    );
    if (!patchResp.ok) return { matched: false };
    return {
      matched: true,
      billNumber: unpaidRow.bill_number ? String(unpaidRow.bill_number) : undefined,
      grandTotal: Number(unpaidRow.grand_total || 0),
    };
  } catch {
    return { matched: false };
  }
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method === 'GET') {
    return res.status(200).json({ ok: true, service: 'StayFlow LINE Webhook' });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        body = {};
      }
    }

    const events = Array.isArray(body?.events) ? body.events : [];
    const token = DEFAULT_LINE_TOKEN.trim();

    const sendReply = async (replyToken: string, text: string) => {
      await fetch('https://api.line.me/v2/bot/message/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          replyToken,
          messages: [{ type: 'text', text }]
        })
      }).catch(() => {});
    };

    for (const ev of events) {
      const userId = ev?.source?.userId || ev?.source?.groupId || ev?.source?.roomId;
      if (!userId || typeof userId !== 'string') continue;

      const isUser = userId.startsWith('U');
      const profile = isUser ? await fetchProfile(userId, token) : null;
      const msgType = ev?.type === 'message' ? ev?.message?.type : undefined;
      const msgText = msgType === 'text' ? String(ev.message.text || '').trim() : undefined;
      const roomMatch = await matchRoomByMessage(msgText);

      await upsertSupabaseContact({
        userId,
        displayName: profile?.displayName || (!isUser ? `กลุ่ม LINE (${userId.slice(0, 8)}...)` : `ผู้ใช้ LINE (${userId.slice(0, 8)}...)`),
        pictureUrl: profile?.pictureUrl,
        roomNumber: roomMatch.roomNumber,
        tenantName: roomMatch.tenantName,
        lastMessage:
          msgText ||
          (msgType === 'image'
            ? '📸 ส่งรูปสลิปแจ้งโอน'
            : ev?.type === 'follow'
              ? 'เพิ่มเพื่อนใหม่'
              : ev?.type === 'join'
                ? 'เชิญเข้ากลุ่ม'
                : undefined),
      });

      if (msgType === 'image' && ev?.message?.id) {
        const resolvedRoom = roomMatch.roomNumber || await resolveContactRoom(userId);
        if (!resolvedRoom) {
          if (ev?.replyToken && isUser) {
            await sendReply(
              ev.replyToken,
              `📸 ได้รับรูปภาพของคุณแล้วครับ แต่ระบบยังไม่ทราบเลขห้องของคุณ\nกรุณาพิมพ์เลขห้องพัก (เช่น "101" หรือ "Dev") แล้วส่งสลิปใหม่อีกครั้งนะครับ 🙏`
            );
          }
          continue;
        }

        const imgRes = await fetchLineMessageImageDataUrl(String(ev.message.id), token);
        if (imgRes.tooLarge) {
          if (ev?.replyToken && isUser) {
            await sendReply(
              ev.replyToken,
              `⚠️ รูปสลิปมีขนาดใหญ่เกิน 4MB กรุณาแคปหน้าจอหรือย่อขนาดรูปแล้วส่งใหม่อีกครั้งนะครับ`
            );
          }
          continue;
        }
        if (!imgRes.dataUrl) {
          continue;
        }

        const attachRes = await attachLineSlipToRoomBill(resolvedRoom, imgRes.dataUrl);
        if (attachRes.matched) {
          await upsertSupabaseContact({
            userId,
            displayName: profile?.displayName || `ผู้ใช้ LINE (${userId.slice(0, 8)}...)`,
            pictureUrl: profile?.pictureUrl,
            roomNumber: resolvedRoom,
            lastMessage: `📸 ส่งสลิปห้อง ${resolvedRoom} (${attachRes.billNumber || 'รอบล่าสุด'})`,
          });
          if (ev?.replyToken && isUser) {
            const totalLabel = typeof attachRes.grandTotal === 'number'
              ? `฿${attachRes.grandTotal.toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
              : '-';
            await sendReply(
              ev.replyToken,
              `✅ ได้รับสลิปแจ้งโอนห้อง ${resolvedRoom} เรียบร้อยแล้วครับ!\n📋 เลขที่บิล: ${attachRes.billNumber || '-'}\n💰 ยอดบิล: ${totalLabel}\n⏳ แอดมินกำลังตรวจสอบสลิปและยืนยันรับชำระให้นะครับ 🙏`
            );
          }
        } else if (ev?.replyToken && isUser) {
          await sendReply(
            ev.replyToken,
            `📸 ได้รับรูปสลิปของห้อง ${resolvedRoom} แล้วครับ แต่ขณะนี้ไม่พบบิลที่มียอดค้างชำระในระบบ\nหากมีข้อสงสัยติดต่อผู้ดูแลหอพักได้เลยครับ`
          );
        }
        continue;
      }

      if (ev?.replyToken && isUser && (ev?.type === 'follow' || roomMatch.roomNumber || (msgText && /^(ลงทะเบียน|ห้อง|id|เช็ค|บิล)/i.test(msgText)))) {
        const replyText = roomMatch.roomNumber
          ? `✅ ลงทะเบียนรับบิลห้อง ${roomMatch.roomNumber} เรียบร้อยแล้วครับ!\n👤 ชื่อ LINE: ${profile?.displayName || '-'}\nรหัสผู้รับ: ${userId}`
          : `👋 สวัสดีครับ คุณ${profile?.displayName || ''}\nระบบบันทึกรายชื่อของคุณเรียบร้อยแล้ว (พิมพ์เลขห้องพักของท่าน เช่น "101" หรือ "Dev" เพื่อให้ระบบผูกห้องรับใบแจ้งหนี้อัตโนมัติ)`;
        await sendReply(ev.replyToken, replyText);
      }
    }
  } catch (err) {
    console.warn('Webhook error:', err);
  }

  return res.status(200).json({ ok: true });
}
