const DEFAULT_LINE_TOKEN = 
  process.env.LINE_CHANNEL_ACCESS_TOKEN ||
  'A3MYk1t4yDEYlqdELn6tu3DLHYlFLe4fOTht/6/HFCRB5SAuRl/3xLydLY2ucXjU5LERtRy7GBFjZKO4iydoPP6HQM7FqW+PF0UeMTeRddVYOz1ULrGSjnjieJh9KKvcm+ryfDjouZSEA9/wIwM+IwdB04t89/1O/w1cDnyilFU=';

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

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method === 'GET') {
    const token = getActiveLineToken(req.query?.token);
    let followersSupported = false;
    const contacts: any[] = [];
    if ((req.query?.refresh === '1' || req.query?.refresh === 'true') && token) {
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
            contacts.push({
              userId: uid,
              displayName: prof?.displayName || `ผู้ใช้ LINE (${uid.slice(0, 8)}...)`,
              pictureUrl: prof?.pictureUrl,
              updatedAt: Date.now()
            });
          }
        }
      } catch {
        // Non-fatal
      }
    }
    return res.status(200).json({ success: true, contacts, followersSupported });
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
      const profile = await fetchProfile(cleanId, token);
      return res.status(200).json({
        success: true,
        profileFound: Boolean(profile),
        contact: {
          userId: cleanId,
          displayName: profile?.displayName || displayName || `ผู้ใช้ LINE (${cleanId.slice(0, 8)}...)`,
          pictureUrl: profile?.pictureUrl,
          roomNumber: roomNumber?.toString().trim() || undefined,
          tenantName: tenantName?.toString().trim() || undefined,
          updatedAt: Date.now()
        }
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message || 'Internal server error' });
    }
  }

  if (req.method === 'DELETE') {
    return res.status(200).json({ success: true });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
