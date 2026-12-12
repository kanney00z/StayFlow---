const DEFAULT_LINE_TOKEN = 
  process.env.LINE_CHANNEL_ACCESS_TOKEN ||
  'A3MYk1t4yDEYlqdELn6tu3DLHYlFLe4fOTht/6/HFCRB5SAuRl/3xLydLY2ucXjU5LERtRy7GBFjZKO4iydoPP6HQM7FqW+PF0UeMTeRddVYOz1ULrGSjnjieJh9KKvcm+ryfDjouZSEA9/wIwM+IwdB04t89/1O/w1cDnyilFU=';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://iyiwangdlyquteukhhva.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_GNoGpqaIcb1nEvpjEF96oQ_eeyr5P2r';

function getActiveLineToken(customToken?: string): string {
  const t = (customToken && customToken.trim()) || DEFAULT_LINE_TOKEN;
  return t.trim();
}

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

async function fetchFollowerInsights(token: string): Promise<{ totalFollowers: number | null; targetedReaches: number | null; blocks: number | null }> {
  const now = Date.now();
  const candidates = [0, 1, 2].map((daysAgo) => {
    const jstDate = new Date(now + 9 * 60 * 60 * 1000 - daysAgo * 86400000);
    return jstDate.toISOString().slice(0, 10).replace(/-/g, '');
  });

  for (const dateStr of candidates) {
    try {
      const resp = await fetch(`https://api.line.me/v2/bot/insight/followers?date=${dateStr}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!resp.ok) continue;
      const data: any = await resp.json();
      if (data?.status === 'ready' && typeof data.followers === 'number') {
        return {
          totalFollowers: data.followers,
          targetedReaches: typeof data.targetedReaches === 'number' ? data.targetedReaches : null,
          blocks: typeof data.blocks === 'number' ? data.blocks : null,
        };
      }
    } catch {
      // Try earlier date
    }
  }
  return { totalFollowers: null, targetedReaches: null, blocks: null };
}

async function fetchWebhookEndpointInfo(token: string): Promise<{ endpoint: string; active: boolean }> {
  try {
    const resp = await fetch('https://api.line.me/v2/bot/channel/webhook/endpoint', {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!resp.ok) return { endpoint: '', active: false };
    const data: any = await resp.json();
    return {
      endpoint: typeof data?.endpoint === 'string' ? data.endpoint : '',
      active: Boolean(data?.active)
    };
  } catch {
    return { endpoint: '', active: false };
  }
}

async function readSupabaseContacts(): Promise<any[]> {
  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/line_contacts?select=*&order=updated_at.desc`, {
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
      }
    });
    if (!resp.ok) return [];
    const rows: any = await resp.json();
    if (!Array.isArray(rows)) return [];
    return rows.map((r: any) => ({
      userId: r.user_id,
      displayName: r.display_name,
      pictureUrl: r.picture_url || undefined,
      roomNumber: r.room_number || undefined,
      tenantName: r.tenant_name || undefined,
      lastMessage: r.last_message || undefined,
      updatedAt: r.updated_at ? new Date(r.updated_at).getTime() : Date.now(),
    }));
  } catch {
    return [];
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
        updated_at: new Date(contact.updatedAt || Date.now()).toISOString(),
      }),
    });
  } catch {
    // Non-fatal if table does not exist yet
  }
}

async function deleteSupabaseContact(userId: string): Promise<void> {
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/line_contacts?user_id=eq.${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
      },
    });
  } catch {
    // Non-fatal
  }
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method === 'GET') {
    const token = getActiveLineToken(req.query?.token);
    const shouldRefresh = req.query?.refresh === '1' || req.query?.refresh === 'true';
    let followersSupported = false;
    let totalFollowers: number | null = null;
    let targetedReaches: number | null = null;
    let blocks: number | null = null;
    let webhookEndpoint = '';
    let webhookActive = false;

    const contacts = await readSupabaseContacts();
    const byId = new Map<string, any>();
    for (const c of contacts) {
      if (c?.userId) byId.set(c.userId, c);
    }

    if (shouldRefresh && token) {
      const [insights, whInfo] = await Promise.all([
        fetchFollowerInsights(token),
        fetchWebhookEndpointInfo(token),
      ]);
      totalFollowers = insights.totalFollowers;
      targetedReaches = insights.targetedReaches;
      blocks = insights.blocks;
      webhookEndpoint = whInfo.endpoint;
      webhookActive = whInfo.active;

      try {
        const folResp = await fetch('https://api.line.me/v2/bot/followers/ids?limit=100', {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (folResp.ok) {
          followersSupported = true;
          const folData: any = await folResp.json();
          const ids: string[] = Array.isArray(folData?.userIds) ? folData.userIds : [];
          for (const uid of ids.slice(0, 50)) {
            const prof = await fetchProfile(uid, token);
            const merged = {
              ...(byId.get(uid) || {}),
              userId: uid,
              displayName: prof?.displayName || byId.get(uid)?.displayName || `ผู้ใช้ LINE (${uid.slice(0, 8)}...)`,
              pictureUrl: prof?.pictureUrl || byId.get(uid)?.pictureUrl,
              updatedAt: Date.now()
            };
            byId.set(uid, merged);
            await upsertSupabaseContact(merged);
          }
        }
      } catch {
        // Non-fatal
      }
    }

    const reqHost = String(req.headers?.host || '').toLowerCase();
    const isWebhookPointingToApp = Boolean(
      webhookActive &&
      webhookEndpoint &&
      webhookEndpoint.includes('/api/line/webhook') &&
      (!reqHost || webhookEndpoint.toLowerCase().includes(reqHost) || !webhookEndpoint.includes('webhook.site'))
    );

    const list = Array.from(byId.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    return res.status(200).json({
      success: true,
      contacts: list,
      followersSupported,
      totalFollowers,
      targetedReaches,
      blocks,
      webhookEndpoint,
      webhookActive,
      isWebhookPointingToApp
    });
  }

  if (req.method === 'POST') {
    try {
      let body = req.body;
      if (typeof body === 'string') {
        try {
          body = JSON.parse(body);
        } catch {
          body = {};
        }
      }
      body = body || {};
      const { userId, roomNumber, tenantName, displayName, token: customToken } = body;
      if (!userId || typeof userId !== 'string' || !userId.trim()) {
        return res.status(400).json({ success: false, error: 'กรุณาระบุ LINE User ID' });
      }
      const cleanId = userId.trim();
      const token = getActiveLineToken(customToken);
      const profile = cleanId.startsWith('U') ? await fetchProfile(cleanId, token) : null;
      const contact = {
        userId: cleanId,
        displayName: profile?.displayName || displayName || `ผู้ใช้ LINE (${cleanId.slice(0, 8)}...)`,
        pictureUrl: profile?.pictureUrl,
        roomNumber: roomNumber?.toString().trim() || undefined,
        tenantName: tenantName?.toString().trim() || undefined,
        updatedAt: Date.now()
      };
      await upsertSupabaseContact(contact);
      return res.status(200).json({
        success: true,
        profileFound: Boolean(profile),
        contact
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message || 'Internal server error' });
    }
  }

  if (req.method === 'DELETE') {
    const urlParts = String(req.url || '').split('?')[0].split('/');
    const targetId = decodeURIComponent(urlParts[urlParts.length - 1] || '');
    if (targetId && targetId !== 'contacts') {
      await deleteSupabaseContact(targetId);
    }
    return res.status(200).json({ success: true });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
