const DEFAULT_LINE_TOKEN = 
  process.env.LINE_CHANNEL_ACCESS_TOKEN ||
  'A3MYk1t4yDEYlqdELn6tu3DLHYlFLe4fOTht/6/HFCRB5SAuRl/3xLydLY2ucXjU5LERtRy7GBFjZKO4iydoPP6HQM7FqW+PF0UeMTeRddVYOz1ULrGSjnjieJh9KKvcm+ryfDjouZSEA9/wIwM+IwdB04t89/1O/w1cDnyilFU=';

function getActiveLineToken(customToken?: string): string {
  const t = (customToken && customToken.trim()) || DEFAULT_LINE_TOKEN;
  return t.trim();
}

function formatMoney(amount: number): string {
  return (amount || 0).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function formatDateThai(dateStr: string): string {
  if (!dateStr) return '-';
  const parts = dateStr.split('-');
  if (parts.length === 3) {
    const y = parseInt(parts[0], 10) + 543;
    const months = [
      '', 'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
      'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'
    ];
    const m = months[parseInt(parts[1], 10)] || parts[1];
    const d = parseInt(parts[2], 10);
    return `${d} ${m} ${y}`;
  }
  return dateStr;
}

function sanitizeLineContactUri(lineIdRaw?: string): string {
  const defaultUri = 'https://line.me/R/ti/p/@141xvjme';
  if (!lineIdRaw || typeof lineIdRaw !== 'string') return defaultUri;
  const trimmed = lineIdRaw.trim();
  if (!trimmed) return defaultUri;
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

function crc16(data: string): string {
  let crc = 0xFFFF;
  for (let i = 0; i < data.length; i++) {
    crc ^= (data.charCodeAt(i) << 8);
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xFFFF;
      } else {
        crc = (crc << 1) & 0xFFFF;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function formatPromptPayTarget(target: string): { type: '01' | '02' | '03'; formatted: string } {
  const cleaned = target.replace(/[^0-9]/g, '');
  if (cleaned.length === 13) return { type: '02', formatted: cleaned };
  if (cleaned.length === 15) return { type: '03', formatted: cleaned };
  let phone = cleaned;
  if (phone.startsWith('66') && phone.length === 11) {
    phone = '00' + phone;
  } else if (phone.startsWith('0') && (phone.length === 10 || phone.length === 9)) {
    phone = '0066' + phone.substring(1);
  } else if (phone.length === 9 && !phone.startsWith('0')) {
    phone = '0066' + phone;
  } else {
    phone = '0066' + phone.replace(/^0+/, '');
  }
  return { type: '01', formatted: phone };
}

function generatePromptPayPayload(target: string, amount?: number): string {
  if (!target) return '';
  const cleaned = target.replace(/[^0-9]/g, '');
  if (!cleaned) return '';
  const { type, formatted } = formatPromptPayTarget(cleaned);
  const tag00 = '000201';
  const isDynamic = typeof amount === 'number' && amount > 0;
  const tag01 = isDynamic ? '010212' : '010211';
  const aid = '0016A000000677010111';
  const targetTag = `${type}${String(formatted.length).padStart(2, '0')}${formatted}`;
  const tag29Value = `${aid}${targetTag}`;
  const tag29 = `29${String(tag29Value.length).padStart(2, '0')}${tag29Value}`;
  const tag53 = '5303764';
  let tag54 = '';
  if (isDynamic) {
    const amtStr = Number(amount).toFixed(2);
    tag54 = `54${String(amtStr.length).padStart(2, '0')}${amtStr}`;
  }
  const tag58 = '5802TH';
  const rawWithoutCrc = `${tag00}${tag01}${tag29}${tag53}${tag54}${tag58}6304`;
  const checksum = crc16(rawWithoutCrc);
  return `${rawWithoutCrc}${checksum}`;
}

function createBillFlexMessage(bill: any, property: any, customNote?: string) {
  const roomNumber = (bill.roomNumber || 'ไม่ระบุ').toString().trim();
  const tenantName = (bill.tenantName || 'ผู้เช่า').toString().trim();
  const grandTotal = formatMoney(bill.grandTotal);
  const dueDateStr = formatDateThai(bill.dueDate);
  const propertyName = (property?.name || 'StayFlow หอพัก/อพาร์ตเมนต์').toString().trim();

  const promptPay = (property?.promptPayId || '').toString().trim();
  const promptPayName = (property?.promptPayName || propertyName || '').toString().trim();
  const bankName = (property?.bankName || '').toString().trim();
  const bankAccount = (property?.bankAccount || '').toString().trim();
  const bankAccountName = (property?.bankAccountName || promptPayName || propertyName || '').toString().trim();
  const trimmedNote = (customNote && typeof customNote === 'string') ? customNote.trim() : '';

  const cleanPromptPay = promptPay.replace(/[^0-9]/g, '');
  const hasPromptPayQR = cleanPromptPay.length >= 9;
  let qrImageUrl = '';
  let qrZoomUrl = '';
  if (hasPromptPayQR) {
    const rawTotal = Number(bill.grandTotal) || 0;
    const qrPayload = generatePromptPayPayload(cleanPromptPay, rawTotal);
    if (qrPayload) {
      qrImageUrl = `https://quickchart.io/qr?size=400&margin=2&format=png&text=${encodeURIComponent(qrPayload)}`;
      qrZoomUrl = `https://quickchart.io/qr?size=600&margin=3&format=png&text=${encodeURIComponent(qrPayload)}`;
    }
  }

  const isOverdue = bill.paymentStatus === 'overdue';
  const isPaid = bill.paymentStatus === 'paid';
  const headerStatusText = isPaid
    ? '✓ ชำระเรียบร้อย'
    : isOverdue
      ? '⚠️ เกินกำหนดชำระ'
      : '🔔 ถึงกำหนดชำระ';
  const headerStatusColor = isPaid
    ? '#10B981'
    : isOverdue
      ? '#E11D48'
      : '#F59E0B';

  const itemRows: any[] = [
    {
      type: 'box',
      layout: 'horizontal',
      contents: [
        { type: 'text', text: '1. ค่าเช่าห้องพัก', size: 'xs', color: '#475569', flex: 6 },
        { type: 'text', text: `฿${formatMoney(bill.roomRentAmount)}`, size: 'xs', color: '#0F172A', weight: 'bold', align: 'end', flex: 4 }
      ]
    },
    {
      type: 'box',
      layout: 'horizontal',
      contents: [
        { type: 'text', text: `2. ค่าน้ำ (${bill.waterUnits || 0} หน่วย)`, size: 'xs', color: '#475569', flex: 6 },
        { type: 'text', text: `฿${formatMoney(bill.waterAmount)}`, size: 'xs', color: '#0F172A', weight: 'bold', align: 'end', flex: 4 }
      ]
    },
    {
      type: 'box',
      layout: 'horizontal',
      contents: [
        { type: 'text', text: `3. ค่าไฟ (${bill.elecUnits || 0} หน่วย)`, size: 'xs', color: '#475569', flex: 6 },
        { type: 'text', text: `฿${formatMoney(bill.elecAmount)}`, size: 'xs', color: '#0F172A', weight: 'bold', align: 'end', flex: 4 }
      ]
    }
  ];

  if (bill.commonFee && bill.commonFee > 0) {
    itemRows.push({
      type: 'box',
      layout: 'horizontal',
      contents: [
        { type: 'text', text: '4. ค่าส่วนกลาง', size: 'xs', color: '#475569', flex: 6 },
        { type: 'text', text: `฿${formatMoney(bill.commonFee)}`, size: 'xs', color: '#0F172A', weight: 'bold', align: 'end', flex: 4 }
      ]
    });
  }

  if (bill.internetFee && bill.internetFee > 0) {
    itemRows.push({
      type: 'box',
      layout: 'horizontal',
      contents: [
        { type: 'text', text: '5. ค่าอินเทอร์เน็ต', size: 'xs', color: '#475569', flex: 6 },
        { type: 'text', text: `฿${formatMoney(bill.internetFee)}`, size: 'xs', color: '#0F172A', weight: 'bold', align: 'end', flex: 4 }
      ]
    });
  }

  if (bill.parkingFee && bill.parkingFee > 0) {
    itemRows.push({
      type: 'box',
      layout: 'horizontal',
      contents: [
        { type: 'text', text: '6. ค่าที่จอดรถ', size: 'xs', color: '#475569', flex: 6 },
        { type: 'text', text: `฿${formatMoney(bill.parkingFee)}`, size: 'xs', color: '#0F172A', weight: 'bold', align: 'end', flex: 4 }
      ]
    });
  }

  if (bill.trashFee && bill.trashFee > 0) {
    itemRows.push({
      type: 'box',
      layout: 'horizontal',
      contents: [
        { type: 'text', text: '7. ค่าขยะ', size: 'xs', color: '#475569', flex: 6 },
        { type: 'text', text: `฿${formatMoney(bill.trashFee)}`, size: 'xs', color: '#0F172A', weight: 'bold', align: 'end', flex: 4 }
      ]
    });
  }

  if (bill.otherFees && bill.otherFees > 0) {
    const otherNote = (bill.otherFeesNote || '').toString().trim() || 'ค่าบริการอื่นๆ';
    itemRows.push({
      type: 'box',
      layout: 'horizontal',
      contents: [
        { type: 'text', text: `8. ${otherNote}`, size: 'xs', color: '#475569', flex: 6 },
        { type: 'text', text: `฿${formatMoney(bill.otherFees)}`, size: 'xs', color: '#0F172A', weight: 'bold', align: 'end', flex: 4 }
      ]
    });
  }

  if (bill.discount && bill.discount > 0) {
    itemRows.push({
      type: 'box',
      layout: 'horizontal',
      contents: [
        { type: 'text', text: 'ส่วนลดพิเศษ', size: 'xs', color: '#10B981', flex: 6 },
        { type: 'text', text: `-฿${formatMoney(bill.discount)}`, size: 'xs', color: '#10B981', weight: 'bold', align: 'end', flex: 4 }
      ]
    });
  }

  return {
    type: 'flex',
    altText: `📋 แจ้งเตือนกำหนดชำระค่าห้องพัก ${roomNumber} ยอด ฿${grandTotal} (${propertyName})`,
    contents: {
      type: 'bubble',
      size: 'giga',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#0F172A',
        paddingAll: '20px',
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            alignItems: 'center',
            justifyContent: 'space-between',
            contents: [
              {
                type: 'text',
                text: `🏢 ${propertyName}`,
                weight: 'bold',
                color: '#CBD5E1',
                size: 'sm',
                flex: 1
              },
              {
                type: 'box',
                layout: 'vertical',
                flex: 0,
                backgroundColor: headerStatusColor,
                cornerRadius: '14px',
                paddingStart: '10px',
                paddingEnd: '10px',
                paddingTop: '4px',
                paddingBottom: '4px',
                contents: [
                  {
                    type: 'text',
                    text: headerStatusText,
                    color: '#FFFFFF',
                    size: 'xxs',
                    weight: 'bold'
                  }
                ]
              }
            ]
          },
          {
            type: 'text',
            text: `ใบแจ้งหนี้ห้อง ${roomNumber}`,
            weight: 'bold',
            color: '#FFFFFF',
            size: 'xl',
            margin: 'md'
          },
          {
            type: 'text',
            text: `รอบเดือน ${bill.monthYear || 'ปัจจุบัน'} • เลขที่ ${bill.billNumber || '-'}`,
            color: '#94A3B8',
            size: 'xs',
            margin: 'xs'
          }
        ]
      },
      body: {
        type: 'box',
        layout: 'vertical',
        paddingAll: '20px',
        contents: [
          {
            type: 'box',
            layout: 'vertical',
            backgroundColor: '#F8FAFC',
            cornerRadius: '14px',
            paddingAll: '16px',
            borderColor: '#E2E8F0',
            borderWidth: '1px',
            contents: [
              {
                type: 'text',
                text: 'ยอดรวมที่ต้องชำระทั้งสิ้น',
                size: 'xs',
                color: '#64748B',
                align: 'center'
              },
              {
                type: 'text',
                text: `฿${grandTotal}`,
                size: 'xxl',
                weight: 'bold',
                color: '#0F172A',
                align: 'center',
                margin: 'xs'
              },
              {
                type: 'box',
                layout: 'horizontal',
                justifyContent: 'center',
                margin: 'sm',
                contents: [
                  {
                    type: 'text',
                    text: `🕒 กำหนดชำระภายใน: ${dueDateStr}`,
                    size: 'xs',
                    color: '#DC2626',
                    weight: 'bold'
                  }
                ]
              }
            ]
          },
          {
            type: 'box',
            layout: 'vertical',
            margin: 'lg',
            spacing: 'xs',
            contents: [
              {
                type: 'box',
                layout: 'horizontal',
                contents: [
                  { type: 'text', text: '👤 ผู้เช่า:', size: 'xs', color: '#64748B', flex: 3 },
                  { type: 'text', text: tenantName, size: 'xs', color: '#0F172A', weight: 'bold', flex: 7, align: 'end' }
                ]
              },
              {
                type: 'box',
                layout: 'horizontal',
                contents: [
                  { type: 'text', text: '📞 เบอร์ติดต่อ:', size: 'xs', color: '#64748B', flex: 3 },
                  { type: 'text', text: bill.tenantPhone || '-', size: 'xs', color: '#1E293B', flex: 7, align: 'end' }
                ]
              }
            ]
          },
          { type: 'separator', margin: 'md', color: '#F1F5F9' },
          {
            type: 'box',
            layout: 'vertical',
            margin: 'md',
            spacing: 'xs',
            contents: itemRows
          },
          {
            type: 'box',
            layout: 'vertical',
            margin: 'lg',
            paddingAll: '12px',
            backgroundColor: '#ECFDF5',
            cornerRadius: '12px',
            borderColor: '#A7F3D0',
            borderWidth: '1px',
            spacing: 'sm',
            contents: [
              {
                type: 'text',
                text: '💳 ช่องทางชำระเงิน',
                size: 'xs',
                weight: 'bold',
                color: '#166534'
              },
              ...(promptPay ? [{
                type: 'box',
                layout: 'vertical',
                backgroundColor: '#FFFFFF',
                cornerRadius: '8px',
                borderColor: '#D1FAE5',
                borderWidth: '1px',
                paddingAll: '10px',
                spacing: 'xs',
                contents: [
                  {
                    type: 'box',
                    layout: 'horizontal',
                    contents: [
                      { type: 'text', text: '📲 พร้อมเพย์:', size: 'xs', color: '#15803D', flex: 4 },
                      { type: 'text', text: promptPay, size: 'xs', color: '#0F172A', weight: 'bold', flex: 6, align: 'end' }
                    ]
                  },
                  {
                    type: 'box',
                    layout: 'horizontal',
                    contents: [
                      { type: 'text', text: '👤 ชื่อบัญชี:', size: 'xs', color: '#15803D', flex: 4 },
                      { type: 'text', text: promptPayName, size: 'xs', color: '#1E293B', weight: 'bold', flex: 6, align: 'end', wrap: true }
                    ]
                  }
                ]
              }] : []),
              ...(bankName && bankAccount ? [{
                type: 'box',
                layout: 'vertical',
                backgroundColor: '#FFFFFF',
                cornerRadius: '8px',
                borderColor: '#D1FAE5',
                borderWidth: '1px',
                paddingAll: '10px',
                spacing: 'xs',
                contents: [
                  {
                    type: 'box',
                    layout: 'horizontal',
                    contents: [
                      { type: 'text', text: '🏦 ธนาคาร:', size: 'xs', color: '#15803D', flex: 4 },
                      { type: 'text', text: `${bankName} ${bankAccount}`, size: 'xs', color: '#0F172A', weight: 'bold', flex: 6, align: 'end', wrap: true }
                    ]
                  },
                  {
                    type: 'box',
                    layout: 'horizontal',
                    contents: [
                      { type: 'text', text: '👤 ชื่อบัญชี:', size: 'xs', color: '#15803D', flex: 4 },
                      { type: 'text', text: bankAccountName, size: 'xs', color: '#1E293B', weight: 'bold', flex: 6, align: 'end', wrap: true }
                    ]
                  }
                ]
              }] : []),
              ...(!promptPay && !(bankName && bankAccount) ? [{
                type: 'text',
                text: '📲 ติดต่อหอพักเพื่อรับเลขที่บัญชีชำระเงิน',
                size: 'xs',
                color: '#15803D'
              }] : [])
            ]
          },
          ...(hasPromptPayQR && qrImageUrl ? [{
            type: 'box',
            layout: 'vertical',
            margin: 'md',
            paddingAll: '14px',
            backgroundColor: '#FFFFFF',
            cornerRadius: '14px',
            borderColor: '#CBD5E1',
            borderWidth: '1px',
            alignItems: 'center',
            contents: [
              {
                type: 'text',
                text: '📲 สแกน QR Code เพื่อชำระเงิน',
                size: 'xs',
                weight: 'bold',
                color: '#0F172A',
                align: 'center'
              },
              {
                type: 'box',
                layout: 'vertical',
                backgroundColor: '#DCFCE7',
                cornerRadius: '20px',
                paddingStart: '12px',
                paddingEnd: '12px',
                paddingTop: '4px',
                paddingBottom: '4px',
                margin: 'sm',
                contents: [
                  {
                    type: 'text',
                    text: `ยอดรวม: ฿${grandTotal} (ระบุยอดให้อัตโนมัติ)`,
                    size: 'xxs',
                    color: '#15803D',
                    weight: 'bold',
                    align: 'center'
                  }
                ]
              },
              {
                type: 'image',
                url: qrImageUrl,
                size: 'lg',
                aspectRatio: '1:1',
                aspectMode: 'fit',
                margin: 'sm',
                action: {
                  type: 'uri',
                  label: 'เปิดรูป QR',
                  uri: qrZoomUrl || qrImageUrl
                }
              },
              {
                type: 'text',
                text: `👤 ชื่อบัญชี: ${promptPayName}`,
                size: 'xs',
                color: '#1E293B',
                weight: 'bold',
                align: 'center',
                margin: 'sm',
                wrap: true
              },
              {
                type: 'text',
                text: 'สแกนได้ด้วยแอปธนาคารทุกแห่งในไทย',
                size: 'xxs',
                color: '#94A3B8',
                align: 'center',
                margin: 'xs'
              }
            ]
          }] : []),
          ...(trimmedNote ? [{
            type: 'box',
            layout: 'vertical',
            margin: 'md',
            paddingAll: '10px',
            backgroundColor: '#FEF3C7',
            cornerRadius: '8px',
            contents: [
              {
                type: 'text',
                text: `💬 ข้อความจากหอพัก: ${trimmedNote}`,
                size: 'xs',
                color: '#92400E',
                wrap: true
              }
            ]
          }] : [])
        ]
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        paddingAll: '16px',
        backgroundColor: '#F8FAFC',
        contents: [
          {
            type: 'button',
            style: 'primary',
            color: '#06C755',
            action: {
              type: 'uri',
              label: '💬 ส่งสลิปแจ้งโอน',
              uri: sanitizeLineContactUri(property?.lineId)
            }
          }
        ]
      }
    }
  };
}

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
    body = body || {};

    const { 
      bill, 
      property, 
      targetUserId, 
      targetUserIds,
      broadcast = false, 
      customMessage,
      token: customToken 
    } = body;

    const token = getActiveLineToken(customToken);

    if (!token) {
      return res.status(400).json({ error: 'LINE Channel Access Token is missing' });
    }

    if (!bill) {
      return res.status(400).json({ error: 'Bill data is required' });
    }

    const flexMessage = createBillFlexMessage(bill, property, customMessage);
    const messages = [flexMessage];

    const normalizedIds: string[] = Array.isArray(targetUserIds)
      ? Array.from(new Set(targetUserIds.map((x: any) => String(x || '').trim()).filter(Boolean)))
      : (targetUserId && typeof targetUserId === 'string' && targetUserId.trim() ? [targetUserId.trim()] : []);

    let endpoint = '';
    let payload: any = {};

    if (normalizedIds.length > 1 && normalizedIds.every(id => id.startsWith('U'))) {
      endpoint = 'https://api.line.me/v2/bot/message/multicast';
      payload = { to: normalizedIds, messages };
    } else if (normalizedIds.length >= 1) {
      endpoint = 'https://api.line.me/v2/bot/message/push';
      payload = { to: normalizedIds[0], messages };
    } else if (broadcast) {
      endpoint = 'https://api.line.me/v2/bot/message/broadcast';
      payload = { messages };
    } else {
      endpoint = 'https://api.line.me/v2/bot/message/validate/broadcast';
      payload = { messages };
    }

    const sendLineReq = async (ep: string, p: any) => {
      const response = await fetch(ep, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(p)
      });
      const respText = await response.text();
      let respData: any = {};
      try {
        respData = respText ? JSON.parse(respText) : {};
      } catch {
        respData = { raw: respText };
      }
      return { ok: response.ok, status: response.status, respData };
    };

    const firstRes = await sendLineReq(endpoint, payload);
    if (firstRes.ok && normalizedIds.length > 1 && endpoint.endsWith('/push')) {
      for (const extraId of normalizedIds.slice(1)) {
        await sendLineReq('https://api.line.me/v2/bot/message/push', { to: extraId, messages });
      }
    }

    if (!firstRes.ok) {
      return res.status(firstRes.status).json({
        success: false,
        error: firstRes.respData?.message || 'LINE API returned an error',
        details: firstRes.respData
      });
    }

    return res.status(200).json({
      success: true,
      mode: endpoint.includes('multicast')
        ? 'multicast'
        : endpoint.includes('broadcast')
          ? (broadcast ? 'broadcast' : 'validated')
          : 'push',
      recipient: normalizedIds.length > 0 ? normalizedIds.join(', ') : (broadcast ? 'all_friends' : 'syntax_validated'),
      flexMessage
    });
  } catch (err: any) {
    console.error('Vercel LINE send-bill error:', err);
    return res.status(500).json({ error: err.message || 'Internal server error' });
  }
}
