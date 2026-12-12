const DEFAULT_LINE_TOKEN = 
  process.env.LINE_CHANNEL_ACCESS_TOKEN ||
  'A3MYk1t4yDEYlqdELn6tu3DLHYlFLe4fOTht/6/HFCRB5SAuRl/3xLydLY2ucXjU5LERtRy7GBFjZKO4iydoPP6HQM7FqW+PF0UeMTeRddVYOz1ULrGSjnjieJh9KKvcm+ryfDjouZSEA9/wIwM+IwdB04t89/1O/w1cDnyilFU=';

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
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
    const { endpointUrl, token: customToken } = body || {};
    const token = ((customToken && String(customToken).trim()) || DEFAULT_LINE_TOKEN).trim();
    const cleanUrl = typeof endpointUrl === 'string' ? endpointUrl.trim() : '';

    if (!cleanUrl || !cleanUrl.startsWith('https://')) {
      return res.status(400).json({ success: false, error: 'Webhook URL ต้องขึ้นต้นด้วย https://' });
    }

    const putResp = await fetch('https://api.line.me/v2/bot/channel/webhook/endpoint', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ endpoint: cleanUrl })
    });

    if (!putResp.ok) {
      const errData: any = await putResp.json().catch(() => ({}));
      return res.status(putResp.status).json({
        success: false,
        error: errData?.message || 'ไม่สามารถบันทึก Webhook URL ใน LINE ได้',
        details: errData
      });
    }

    const testResp = await fetch('https://api.line.me/v2/bot/channel/webhook/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ endpoint: cleanUrl })
    });
    const testData: any = await testResp.json().catch(() => ({}));

    return res.status(200).json({
      success: Boolean(testData?.success),
      endpoint: cleanUrl,
      testResult: testData,
      error: testData?.success
        ? undefined
        : `บันทึก URL แล้ว แต่ LINE ทดสอบยิง Webhook ไม่ผ่าน (${testData?.reason || testData?.detail || 'ปลายทางต้องตอบ HTTP 200 โดยไม่ติดหน้าล็อกอิน'})`
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message || 'Internal server error' });
  }
}
