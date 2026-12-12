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

    for (const ev of events) {
      const userId = ev?.source?.userId || ev?.source?.groupId || ev?.source?.roomId;
      if (!userId || typeof userId !== 'string') continue;

      const isUser = userId.startsWith('U');
      const profile = isUser ? await fetchProfile(userId, token) : null;
      const msgText = ev?.type === 'message' && ev?.message?.type === 'text' ? String(ev.message.text || '').trim() : undefined;
      const roomMatch = await matchRoomByMessage(msgText);

      await upsertSupabaseContact({
        userId,
        displayName: profile?.displayName || (!isUser ? `กลุ่ม LINE (${userId.slice(0, 8)}...)` : `ผู้ใช้ LINE (${userId.slice(0, 8)}...)`),
        pictureUrl: profile?.pictureUrl,
        roomNumber: roomMatch.roomNumber,
        tenantName: roomMatch.tenantName,
        lastMessage: msgText || (ev?.type === 'follow' ? 'เพิ่มเพื่อนใหม่' : ev?.type === 'join' ? 'เชิญเข้ากลุ่ม' : undefined),
      });

      if (ev?.replyToken && isUser && (ev?.type === 'follow' || (msgText && /^(ลงทะเบียน|ห้อง|id|เช็ค|บิล)/i.test(msgText)))) {
        const replyText = roomMatch.roomNumber
          ? `✅ ลงทะเบียนรับบิลห้อง ${roomMatch.roomNumber} เรียบร้อยแล้วครับ!\n👤 ชื่อ LINE: ${profile?.displayName || '-'}\nรหัสผู้รับ: ${userId}`
          : `👋 สวัสดีครับ คุณ${profile?.displayName || ''}\nระบบบันทึกรายชื่อของคุณเรียบร้อยแล้ว (พิมพ์เลขห้องพักของท่าน เช่น "101" หรือ "Dev" เพื่อให้ระบบผูกห้องรับใบแจ้งหนี้อัตโนมัติ)`;
        await fetch('https://api.line.me/v2/bot/message/reply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            replyToken: ev.replyToken,
            messages: [{ type: 'text', text: replyText }]
          })
        }).catch(() => {});
      }
    }
  } catch (err) {
    console.warn('Webhook error:', err);
  }

  return res.status(200).json({ ok: true });
}
