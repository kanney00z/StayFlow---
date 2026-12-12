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

async function upsertSupabaseContact(contact: any): Promise<void> {
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/line_contacts`, {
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

      await upsertSupabaseContact({
        userId,
        displayName: profile?.displayName || (!isUser ? `กลุ่ม LINE (${userId.slice(0, 8)}...)` : `ผู้ใช้ LINE (${userId.slice(0, 8)}...)`),
        pictureUrl: profile?.pictureUrl,
        lastMessage: msgText || (ev?.type === 'follow' ? 'เพิ่มเพื่อนใหม่' : ev?.type === 'join' ? 'เชิญเข้ากลุ่ม' : undefined),
      });

      if (ev?.replyToken && isUser && (ev?.type === 'follow' || (msgText && /^(ลงทะเบียน|ห้อง|id|เช็ค|บิล)/i.test(msgText)))) {
        const replyText = `👋 สวัสดีครับ คุณ${profile?.displayName || ''}\nระบบบันทึกรายชื่อของคุณเรียบร้อยแล้ว (พิมพ์เลขห้องพักของท่าน เช่น "101" หรือ "Dev" เพื่อให้ระบบผูกห้องรับใบแจ้งหนี้อัตโนมัติ)`;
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
