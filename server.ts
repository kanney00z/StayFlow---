import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { createServer as createViteServer } from 'vite';

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '15mb' }));

// -------------------------------------------------------------
// Server-Side Data Persistence & Real-time Sync Engine
// (Ensures data syncs across devices/tabs instantaneously via SSE + disk persistence)
// -------------------------------------------------------------
const DATA_DIR = path.join(process.cwd(), 'data');
const STATE_FILE = path.join(DATA_DIR, 'dorm_state.json');

try {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
} catch (e) {
  console.warn('Failed to ensure data dir:', e);
}

let inMemoryState: any = null;
try {
  if (fs.existsSync(STATE_FILE)) {
    const raw = fs.readFileSync(STATE_FILE, 'utf-8');
    if (raw) inMemoryState = JSON.parse(raw);
  }
} catch (e) {
  console.warn('Could not load saved state from disk:', e);
}

let stateVersion: number = typeof inMemoryState?.version === 'number' ? inMemoryState.version : (inMemoryState ? 1 : 0);
let lastSenderId: string = typeof inMemoryState?.senderId === 'string' ? inMemoryState.senderId : '';
const sseClients = new Set<Response>();

let persistTimer: ReturnType<typeof setTimeout> | null = null;
let isWritingDisk = false;
let pendingDiskWrite = false;

async function flushStateToDisk() {
  if (!inMemoryState) return;
  if (isWritingDisk) {
    pendingDiskWrite = true;
    return;
  }
  isWritingDisk = true;
  try {
    const tmpFile = `${STATE_FILE}.tmp`;
    const serialized = JSON.stringify(inMemoryState);
    await fs.promises.writeFile(tmpFile, serialized, 'utf-8');
    await fs.promises.rename(tmpFile, STATE_FILE);
  } catch (writeErr) {
    console.warn('Could not write state to disk:', writeErr);
  } finally {
    isWritingDisk = false;
    if (pendingDiskWrite) {
      pendingDiskWrite = false;
      void flushStateToDisk();
    }
  }
}

function persistStateToDisk() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void flushStateToDisk();
  }, 300);
}

function broadcastServerSync(eventPayload: { version: number; updatedAt: number; senderId?: string; reason?: string }) {
  const payloadStr = `event: sync_update\ndata: ${JSON.stringify(eventPayload)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payloadStr);
    } catch {
      sseClients.delete(client);
    }
  }
}

app.get('/api/sync/stream', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  sseClients.add(res);
  try {
    res.write(
      `event: connected\ndata: ${JSON.stringify({
        version: stateVersion,
        updatedAt: inMemoryState?.updatedAt || null,
        senderId: lastSenderId,
        serverTime: Date.now()
      })}\n\n`
    );
  } catch {
    sseClients.delete(res);
    return;
  }

  const keepAlive = setInterval(() => {
    try {
      res.write(': keepalive\n\n');
    } catch {
      clearInterval(keepAlive);
      sseClients.delete(res);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(keepAlive);
    sseClients.delete(res);
  });
});

app.get('/api/sync/state', (req: Request, res: Response) => {
  const sinceVersionRaw = req.query.sinceVersion;
  const sinceVersion = typeof sinceVersionRaw === 'string' ? Number(sinceVersionRaw) : NaN;
  if (!Number.isNaN(sinceVersion) && sinceVersion >= stateVersion && inMemoryState) {
    res.json({
      success: true,
      unchanged: true,
      version: stateVersion,
      updatedAt: inMemoryState?.updatedAt || null,
      senderId: lastSenderId,
      serverTime: Date.now()
    });
    return;
  }

  res.json({
    success: true,
    data: inMemoryState,
    version: stateVersion,
    updatedAt: inMemoryState?.updatedAt || null,
    senderId: lastSenderId,
    serverTime: Date.now()
  });
});

app.post('/api/sync/state', (req: Request, res: Response) => {
  try {
    const payload = req.body;
    if (!payload || typeof payload !== 'object') {
      res.status(400).json({ success: false, error: 'Invalid payload' });
      return;
    }
    const updatedAt = Date.now();
    stateVersion += 1;
    lastSenderId = typeof payload.senderId === 'string' ? payload.senderId : '';
    const { mirrorOnly, ...cleanPayload } = payload;
    inMemoryState = {
      ...inMemoryState,
      ...cleanPayload,
      version: stateVersion,
      senderId: lastSenderId,
      updatedAt
    };
    persistStateToDisk();
    if (!mirrorOnly) {
      broadcastServerSync({
        version: stateVersion,
        updatedAt,
        senderId: lastSenderId,
        reason: 'state_update'
      });
    }
    res.json({ success: true, version: stateVersion, updatedAt });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.delete('/api/sync/booking/:id', (req: Request, res: Response) => {
  try {
    const bookingId = req.params.id;
    const senderId = typeof req.query.senderId === 'string' ? req.query.senderId : '';
    if (inMemoryState && Array.isArray(inMemoryState.bookings)) {
      inMemoryState.bookings = inMemoryState.bookings.filter((b: any) => b.id !== bookingId);
      stateVersion += 1;
      lastSenderId = senderId;
      inMemoryState.version = stateVersion;
      inMemoryState.senderId = senderId;
      inMemoryState.updatedAt = Date.now();
      persistStateToDisk();
      broadcastServerSync({ version: stateVersion, updatedAt: inMemoryState.updatedAt, senderId, reason: 'delete_booking' });
    }
    res.json({ success: true, version: stateVersion, updatedAt: inMemoryState?.updatedAt || Date.now() });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/sync/clear-bookings', (req: Request, res: Response) => {
  try {
    const { mode, senderId = '' } = req.body || {};
    if (inMemoryState && Array.isArray(inMemoryState.bookings)) {
      if (mode === 'all') {
        inMemoryState.bookings = [];
      } else {
        inMemoryState.bookings = inMemoryState.bookings.filter((b: any) => b.paymentStatus === 'pending');
      }
      stateVersion += 1;
      lastSenderId = senderId;
      inMemoryState.version = stateVersion;
      inMemoryState.senderId = senderId;
      inMemoryState.updatedAt = Date.now();
      persistStateToDisk();
      broadcastServerSync({ version: stateVersion, updatedAt: inMemoryState.updatedAt, senderId, reason: 'clear_bookings' });
    }
    res.json({ success: true, version: stateVersion, updatedAt: inMemoryState?.updatedAt || Date.now() });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.delete('/api/sync/tenant/:id', (req: Request, res: Response) => {
  try {
    const tenantId = req.params.id;
    const senderId = typeof req.query.senderId === 'string' ? req.query.senderId : '';
    if (inMemoryState && Array.isArray(inMemoryState.tenants)) {
      inMemoryState.tenants = inMemoryState.tenants.filter((t: any) => t.id !== tenantId);
      stateVersion += 1;
      lastSenderId = senderId;
      inMemoryState.version = stateVersion;
      inMemoryState.senderId = senderId;
      inMemoryState.updatedAt = Date.now();
      persistStateToDisk();
      broadcastServerSync({ version: stateVersion, updatedAt: inMemoryState.updatedAt, senderId, reason: 'delete_tenant' });
    }
    res.json({ success: true, version: stateVersion, updatedAt: inMemoryState?.updatedAt || Date.now() });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.delete('/api/sync/bill/:id', (req: Request, res: Response) => {
  try {
    const billId = req.params.id;
    const senderId = typeof req.query.senderId === 'string' ? req.query.senderId : '';
    if (inMemoryState && Array.isArray(inMemoryState.bills)) {
      inMemoryState.bills = inMemoryState.bills.filter((b: any) => b.id !== billId);
      stateVersion += 1;
      lastSenderId = senderId;
      inMemoryState.version = stateVersion;
      inMemoryState.senderId = senderId;
      inMemoryState.updatedAt = Date.now();
      persistStateToDisk();
      broadcastServerSync({ version: stateVersion, updatedAt: inMemoryState.updatedAt, senderId, reason: 'delete_bill' });
    }
    res.json({ success: true, version: stateVersion, updatedAt: inMemoryState?.updatedAt || Date.now() });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Default LINE Channel Access Token provided by user
const DEFAULT_LINE_TOKEN = 
  process.env.LINE_CHANNEL_ACCESS_TOKEN ||
  'A3MYk1t4yDEYlqdELn6tu3DLHYlFLe4fOTht/6/HFCRB5SAuRl/3xLydLY2ucXjU5LERtRy7GBFjZKO4iydoPP6HQM7FqW+PF0UeMTeRddVYOz1ULrGSjnjieJh9KKvcm+ryfDjouZSEA9/wIwM+IwdB04t89/1O/w1cDnyilFU=';

// Helper to get active token
function getActiveLineToken(customToken?: string): string {
  const t = (customToken && customToken.trim()) || DEFAULT_LINE_TOKEN;
  return t.trim();
}

// -------------------------------------------------------------
// LINE Contacts Store & Webhook Auto-Capture
// -------------------------------------------------------------
interface LineContactRecord {
  userId: string;
  displayName: string;
  pictureUrl?: string;
  roomNumber?: string;
  tenantName?: string;
  lastMessage?: string;
  updatedAt: number;
}

const LINE_CONTACTS_FILE = path.join(DATA_DIR, 'line_contacts.json');
let lineContacts: LineContactRecord[] = [];
try {
  const fromFile: LineContactRecord[] = fs.existsSync(LINE_CONTACTS_FILE)
    ? (JSON.parse(fs.readFileSync(LINE_CONTACTS_FILE, 'utf-8')) || [])
    : [];
  const fromState: LineContactRecord[] = Array.isArray(inMemoryState?.lineContacts)
    ? inMemoryState.lineContacts
    : [];
  const mergedMap = new Map<string, LineContactRecord>();
  for (const c of [...fromState, ...(Array.isArray(fromFile) ? fromFile : [])]) {
    if (c && typeof c.userId === 'string' && c.userId.trim()) {
      const prev = mergedMap.get(c.userId);
      if (!prev || (c.updatedAt || 0) >= (prev.updatedAt || 0)) {
        mergedMap.set(c.userId, c);
      }
    }
  }
  lineContacts = Array.from(mergedMap.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
} catch {
  lineContacts = [];
}

function saveLineContactsToDisk() {
  try {
    fs.writeFileSync(LINE_CONTACTS_FILE, JSON.stringify(lineContacts, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Could not persist LINE contacts:', err);
  }
  if (inMemoryState && typeof inMemoryState === 'object') {
    inMemoryState.lineContacts = lineContacts;
    persistStateToDisk();
  }
}

async function fetchLineUserProfile(userId: string, token: string): Promise<{ displayName?: string; pictureUrl?: string } | null> {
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

async function fetchLineFollowerInsights(token: string): Promise<{ totalFollowers: number | null; targetedReaches: number | null; blocks: number | null }> {
  // LINE Insight API uses JST (UTC+9) date format YYYYMMDD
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

async function fetchLineWebhookEndpointInfo(token: string): Promise<{ endpoint: string; active: boolean }> {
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

const SUPABASE_LINE_URL =
  process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://iyiwangdlyquteukhhva.supabase.co';
const SUPABASE_LINE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  'sb_publishable_GNoGpqaIcb1nEvpjEF96oQ_eeyr5P2r';

async function readSupabaseFallbackContacts(): Promise<LineContactRecord[]> {
  try {
    const resp = await fetch(`${SUPABASE_LINE_URL}/rest/v1/utility_config?id=eq.line_contacts_store&select=water_calculation_type`, {
      headers: {
        apikey: SUPABASE_LINE_KEY,
        Authorization: `Bearer ${SUPABASE_LINE_KEY}`,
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
    // Non-fatal
  }
  return [];
}

async function writeSupabaseFallbackContacts(list: LineContactRecord[]): Promise<void> {
  try {
    await fetch(`${SUPABASE_LINE_URL}/rest/v1/utility_config`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_LINE_KEY,
        Authorization: `Bearer ${SUPABASE_LINE_KEY}`,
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
        water_calculation_type: JSON.stringify(list.slice(0, 100)),
        due_day_of_month: 5,
        updated_at: '1970-01-01T00:00:00.000Z',
      }),
    });
  } catch {
    // Non-fatal
  }
}

async function readSupabaseLineContacts(): Promise<LineContactRecord[]> {
  let tableContacts: LineContactRecord[] = [];
  try {
    const resp = await fetch(`${SUPABASE_LINE_URL}/rest/v1/line_contacts?select=*&order=updated_at.desc`, {
      headers: {
        apikey: SUPABASE_LINE_KEY,
        Authorization: `Bearer ${SUPABASE_LINE_KEY}`,
      }
    });
    if (resp.ok) {
      const rows: any = await resp.json();
      if (Array.isArray(rows)) {
        tableContacts = rows.map((r: any) => ({
          userId: r.user_id,
          displayName: r.display_name,
          pictureUrl: r.picture_url || undefined,
          roomNumber: r.room_number || undefined,
          tenantName: r.tenant_name || undefined,
          lastMessage: r.last_message || undefined,
          updatedAt: r.updated_at ? new Date(r.updated_at).getTime() : Date.now(),
        }));
      }
    }
  } catch {
    // Table may not exist yet
  }
  const fallbackContacts = await readSupabaseFallbackContacts();
  const mergedMap = new Map<string, LineContactRecord>();
  for (const c of [...fallbackContacts, ...tableContacts]) {
    if (c?.userId) mergedMap.set(c.userId, c);
  }
  return Array.from(mergedMap.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

async function syncLineContactToSupabase(contact: LineContactRecord): Promise<void> {
  try {
    const resp = await fetch(`${SUPABASE_LINE_URL}/rest/v1/line_contacts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_LINE_KEY,
        Authorization: `Bearer ${SUPABASE_LINE_KEY}`,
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
    if (resp.ok) return;
  } catch {
    // Fallback below
  }
  const current = await readSupabaseFallbackContacts();
  const map = new Map<string, LineContactRecord>();
  for (const c of current) {
    if (c?.userId) map.set(c.userId, c);
  }
  map.set(contact.userId, contact);
  const nextList = Array.from(map.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  await writeSupabaseFallbackContacts(nextList);
}

async function deleteLineContactFromSupabase(userId: string): Promise<void> {
  try {
    await fetch(`${SUPABASE_LINE_URL}/rest/v1/line_contacts?user_id=eq.${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      headers: {
        apikey: SUPABASE_LINE_KEY,
        Authorization: `Bearer ${SUPABASE_LINE_KEY}`,
      },
    });
  } catch {
    // Non-fatal
  }
  const current = await readSupabaseFallbackContacts();
  await writeSupabaseFallbackContacts(current.filter((c) => c.userId !== userId));
}

function upsertLineContact(record: Partial<LineContactRecord> & { userId: string }, syncCloud: boolean = true): LineContactRecord {
  const existingIdx = lineContacts.findIndex(c => c.userId === record.userId);
  const existing = existingIdx >= 0 ? lineContacts[existingIdx] : undefined;
  const merged: LineContactRecord = {
    userId: record.userId,
    displayName: record.displayName || existing?.displayName || `ผู้ใช้ LINE (${record.userId.slice(0, 8)}...)`,
    pictureUrl: record.pictureUrl || existing?.pictureUrl,
    roomNumber: record.roomNumber !== undefined ? record.roomNumber : existing?.roomNumber,
    tenantName: record.tenantName !== undefined ? record.tenantName : existing?.tenantName,
    lastMessage: record.lastMessage !== undefined ? record.lastMessage : existing?.lastMessage,
    updatedAt: record.updatedAt || Date.now()
  };
  if (existingIdx >= 0) {
    lineContacts[existingIdx] = merged;
  } else {
    lineContacts.unshift(merged);
  }
  lineContacts.sort((a, b) => b.updatedAt - a.updatedAt);
  saveLineContactsToDisk();
  if (syncCloud) {
    void syncLineContactToSupabase(merged);
  }
  return merged;
}

// -------------------------------------------------------------
// LINE Bot API Endpoints
// -------------------------------------------------------------

// 1. Health check
app.get('/api/health', (req: Request, res: Response) => {
  res.json({ status: 'ok', serverTime: new Date().toISOString() });
});

// 1b. LINE Contacts Management (Captured via Webhook, Followers API, or saved manually)
app.get('/api/line/contacts', async (req: Request, res: Response) => {
  const shouldRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  const token = getActiveLineToken(req.query.token as string);
  let followersSupported = false;
  let totalFollowers: number | null = null;
  let targetedReaches: number | null = null;
  let blocks: number | null = null;
  let webhookEndpoint = '';
  let webhookActive = false;

  // Always pull shared LINE contacts from Supabase so Vercel webhook captures show up immediately
  try {
    const cloudContacts = await readSupabaseLineContacts();
    for (const cc of cloudContacts) {
      upsertLineContact(cc, false);
    }
  } catch {
    // Non-fatal
  }

  if (shouldRefresh && token) {
    const [insights, whInfo] = await Promise.all([
      fetchLineFollowerInsights(token),
      fetchLineWebhookEndpointInfo(token),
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
          if (typeof uid !== 'string' || !uid.trim()) continue;
          const existing = lineContacts.find(c => c.userId === uid);
          if (!existing || !existing.pictureUrl || existing.displayName.startsWith('ผู้ใช้ LINE')) {
            const prof = await fetchLineUserProfile(uid, token);
            upsertLineContact({
              userId: uid,
              displayName: prof?.displayName,
              pictureUrl: prof?.pictureUrl
            });
          }
        }
      }
    } catch {
      // Non-fatal: unverified LINE OA accounts restrict followers/ids
    }

    // Refresh existing contacts that are missing profile picture or displayName
    for (const c of lineContacts.slice(0, 30)) {
      if (!c.pictureUrl || c.displayName.startsWith('ผู้ใช้ LINE')) {
        const prof = await fetchLineUserProfile(c.userId, token);
        if (prof?.displayName || prof?.pictureUrl) {
          upsertLineContact({
            userId: c.userId,
            displayName: prof.displayName,
            pictureUrl: prof.pictureUrl
          });
        }
      }
    }
  }

  const reqHost = String(req.headers.host || '').toLowerCase();
  const isWebhookPointingToApp = Boolean(
    webhookActive &&
    webhookEndpoint &&
    webhookEndpoint.includes('/api/line/webhook') &&
    (!reqHost || webhookEndpoint.toLowerCase().includes(reqHost) || !webhookEndpoint.includes('webhook.site'))
  );

  res.json({
    success: true,
    contacts: lineContacts,
    followersSupported,
    totalFollowers,
    targetedReaches,
    blocks,
    webhookEndpoint,
    webhookActive,
    isWebhookPointingToApp
  });
});

app.post('/api/line/contacts', async (req: Request, res: Response) => {
  try {
    const { userId, roomNumber, tenantName, displayName, token: customToken } = req.body || {};
    if (!userId || typeof userId !== 'string' || !userId.trim()) {
      res.status(400).json({ success: false, error: 'กรุณาระบุ LINE User ID' });
      return;
    }
    const cleanId = userId.trim();
    const token = getActiveLineToken(customToken);
    const profile = cleanId.startsWith('U') ? await fetchLineUserProfile(cleanId, token) : null;
    const saved = upsertLineContact({
      userId: cleanId,
      displayName: profile?.displayName || displayName,
      pictureUrl: profile?.pictureUrl,
      roomNumber: roomNumber?.toString().trim() || undefined,
      tenantName: tenantName?.toString().trim() || undefined,
    });
    await syncLineContactToSupabase(saved);
    res.json({ success: true, contact: saved, profileFound: Boolean(profile) });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.delete('/api/line/contacts/:userId', async (req: Request, res: Response) => {
  const userId = req.params.userId;
  lineContacts = lineContacts.filter(c => c.userId !== userId);
  saveLineContactsToDisk();
  await deleteLineContactFromSupabase(userId);
  res.json({ success: true });
});

// 1b-2. Update & Test LINE Webhook Endpoint directly via Messaging API
app.post('/api/line/webhook-config', async (req: Request, res: Response) => {
  try {
    const { endpointUrl, token: customToken } = req.body || {};
    const token = getActiveLineToken(customToken);
    if (!token) {
      res.status(400).json({ success: false, error: 'LINE Channel Access Token is missing' });
      return;
    }
    const cleanUrl = typeof endpointUrl === 'string' ? endpointUrl.trim() : '';
    if (!cleanUrl || !cleanUrl.startsWith('https://')) {
      res.status(400).json({ success: false, error: 'Webhook URL ต้องขึ้นต้นด้วย https://' });
      return;
    }

    const putResp = await fetch('https://api.line.me/v2/bot/channel/webhook/endpoint', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ endpoint: cleanUrl })
    });

    if (!putResp.ok) {
      const errData: any = await putResp.json().catch(() => ({}));
      res.status(putResp.status).json({
        success: false,
        error: errData?.message || 'ไม่สามารถบันทึก Webhook URL ใน LINE ได้',
        details: errData
      });
      return;
    }

    // Test webhook delivery from LINE servers
    const testResp = await fetch('https://api.line.me/v2/bot/channel/webhook/test', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ endpoint: cleanUrl })
    });
    const testData: any = await testResp.json().catch(() => ({}));

    res.json({
      success: Boolean(testData?.success),
      endpoint: cleanUrl,
      testResult: testData,
      error: testData?.success
        ? undefined
        : `บันทึก URL แล้ว แต่ LINE ทดสอบยิง Webhook ไม่ผ่าน (${testData?.reason || testData?.detail || 'ปลายทางต้องตอบ HTTP 200 โดยไม่ติดหน้าล็อกอิน'})`
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Internal server error' });
  }
});

async function matchRoomFromCloudOrState(msgText?: string): Promise<{ roomNumber?: string; tenantName?: string }> {
  if (!msgText) return {};
  const lower = msgText.toLowerCase();
  const roomsList = Array.isArray(inMemoryState?.rooms) ? inMemoryState.rooms : [];
  const localMatch = roomsList.find((r: any) =>
    r?.number && lower.includes(String(r.number).toLowerCase())
  );
  if (localMatch) {
    return {
      roomNumber: String(localMatch.number),
      tenantName: localMatch.currentTenant?.name || undefined,
    };
  }
  try {
    const resp = await fetch(`${SUPABASE_LINE_URL}/rest/v1/rooms?select=number,current_tenant`, {
      headers: {
        apikey: SUPABASE_LINE_KEY,
        Authorization: `Bearer ${SUPABASE_LINE_KEY}`,
      }
    });
    if (resp.ok) {
      const rows: any = await resp.json();
      if (Array.isArray(rows)) {
        const cloudMatch = rows.find((r: any) => r?.number && lower.includes(String(r.number).toLowerCase()));
        if (cloudMatch) {
          return {
            roomNumber: String(cloudMatch.number),
            tenantName: cloudMatch.current_tenant?.name || undefined,
          };
        }
      }
    }
  } catch {
    // Non-fatal
  }
  return {};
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
): Promise<{ matched: boolean; billNumber?: string; grandTotal?: number; billId?: string }> {
  const receivedAtStr = new Date().toISOString().replace('T', ' ').slice(0, 16);
  const slipMethodLabel = 'โอนเงินผ่าน LINE (รอตรวจสอบ)';
  let targetBillId: string | undefined;
  let targetBillNumber: string | undefined;
  let targetGrandTotal: number | undefined;

  // 1. Check Supabase utility_bills first
  try {
    const resp = await fetch(
      `${SUPABASE_LINE_URL}/rest/v1/utility_bills?room_number=eq.${encodeURIComponent(roomNumber)}&order=billing_date.desc,created_at.desc&limit=10`,
      {
        headers: {
          apikey: SUPABASE_LINE_KEY,
          Authorization: `Bearer ${SUPABASE_LINE_KEY}`,
        },
      }
    );
    if (resp.ok) {
      const rows: any = await resp.json();
      if (Array.isArray(rows) && rows.length > 0) {
        const unpaidRow = rows.find((b: any) => b?.payment_status !== 'paid');
        if (unpaidRow) {
          targetBillId = String(unpaidRow.id);
          targetBillNumber = unpaidRow.bill_number ? String(unpaidRow.bill_number) : undefined;
          targetGrandTotal = Number(unpaidRow.grand_total || 0);

          await fetch(
            `${SUPABASE_LINE_URL}/rest/v1/utility_bills?id=eq.${encodeURIComponent(targetBillId)}`,
            {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                apikey: SUPABASE_LINE_KEY,
                Authorization: `Bearer ${SUPABASE_LINE_KEY}`,
              },
              body: JSON.stringify({
                slip_image: slipDataUrl,
                paid_method: slipMethodLabel,
                paid_date: receivedAtStr,
              }),
            }
          );
        }
      }
    }
  } catch {
    // Fallback to inMemoryState below
  }

  // 2. Sync inMemoryState.bills as well
  if (inMemoryState && Array.isArray(inMemoryState.bills)) {
    let memIdx = targetBillId
      ? inMemoryState.bills.findIndex((b: any) => b?.id === targetBillId)
      : -1;

    if (memIdx < 0 && !targetBillId) {
      memIdx = inMemoryState.bills.findIndex(
        (b: any) =>
          String(b?.roomNumber || '').toLowerCase() === roomNumber.toLowerCase() &&
          b?.paymentStatus !== 'paid'
      );
    }

    if (memIdx >= 0) {
      const existing = inMemoryState.bills[memIdx];
      targetBillId = targetBillId || String(existing.id);
      targetBillNumber = targetBillNumber || existing.billNumber;
      targetGrandTotal = targetGrandTotal ?? Number(existing.grandTotal || 0);
      inMemoryState.bills[memIdx] = {
        ...existing,
        slipImage: slipDataUrl,
        slipDate: receivedAtStr,
        paidDate: receivedAtStr,
        paidMethod: slipMethodLabel,
        note: existing.note
          ? `${existing.note}\n[รับสลิปจาก LINE เมื่อ ${receivedAtStr}]`
          : `ได้รับสลิปแจ้งโอนผ่าน LINE เมื่อ ${receivedAtStr} (รอตรวจสอบ)`,
      };
      inMemoryState.updatedAt = Date.now();
      persistStateToDisk();
    }
  }

  if (!targetBillId) {
    return { matched: false };
  }

  return {
    matched: true,
    billId: targetBillId,
    billNumber: targetBillNumber,
    grandTotal: targetGrandTotal,
  };
}

// 1c. LINE Webhook (auto-captures User ID, room binding, and incoming payment slip images)
app.get('/api/line/webhook', (_req: Request, res: Response) => {
  res.status(200).json({ ok: true, service: 'StayFlow LINE Webhook' });
});

app.post('/api/line/webhook', async (req: Request, res: Response) => {
  res.status(200).json({ ok: true });
  try {
    const events = Array.isArray(req.body?.events) ? req.body.events : [];
    const token = getActiveLineToken();
    let anyCaptured = false;
    let anySlipReceived = false;

    const sendLineReply = async (replyToken: string, text: string) => {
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
      const profile = isUser ? await fetchLineUserProfile(userId, token) : null;
      const msgType = ev?.type === 'message' ? ev?.message?.type : undefined;
      const msgText = msgType === 'text' ? String(ev.message.text || '').trim() : undefined;
      const roomMatch = await matchRoomFromCloudOrState(msgText);

      const savedContact = upsertLineContact({
        userId,
        displayName: profile?.displayName || (!isUser ? `กลุ่ม LINE (${userId.slice(0, 8)}...)` : undefined),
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
                : undefined)
      });
      anyCaptured = true;

      if (msgType === 'image' && ev?.message?.id) {
        let resolvedRoom = savedContact.roomNumber;
        if (!resolvedRoom) {
          const cloudContacts = await readSupabaseLineContacts();
          const cloudMatch = cloudContacts.find(c => c.userId === userId);
          resolvedRoom = cloudMatch?.roomNumber;
        }

        if (!resolvedRoom) {
          if (ev?.replyToken && isUser) {
            await sendLineReply(
              ev.replyToken,
              `📸 ได้รับรูปภาพของคุณแล้วครับ แต่ระบบยังไม่ทราบเลขห้องของคุณ\nกรุณาพิมพ์เลขห้องพัก (เช่น "101" หรือ "Dev") แล้วส่งสลิปใหม่อีกครั้งนะครับ 🙏`
            );
          }
          continue;
        }

        const imgRes = await fetchLineMessageImageDataUrl(String(ev.message.id), token);
        if (imgRes.tooLarge) {
          if (ev?.replyToken && isUser) {
            await sendLineReply(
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
          anySlipReceived = true;
          upsertLineContact({
            userId,
            lastMessage: `📸 ส่งสลิปห้อง ${resolvedRoom} (${attachRes.billNumber || 'รอบล่าสุด'})`
          });
          if (ev?.replyToken && isUser) {
            const totalLabel = typeof attachRes.grandTotal === 'number'
              ? `฿${formatMoney(attachRes.grandTotal)}`
              : '-';
            await sendLineReply(
              ev.replyToken,
              `✅ ได้รับสลิปแจ้งโอนห้อง ${resolvedRoom} เรียบร้อยแล้วครับ!\n📋 เลขที่บิล: ${attachRes.billNumber || '-'}\n💰 ยอดบิล: ${totalLabel}\n⏳ แอดมินกำลังตรวจสอบสลิปและยืนยันรับชำระให้นะครับ 🙏`
            );
          }
        } else if (ev?.replyToken && isUser) {
          await sendLineReply(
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
        await sendLineReply(ev.replyToken, replyText);
      }
    }

    if (anyCaptured || anySlipReceived) {
      stateVersion += 1;
      broadcastServerSync({
        version: stateVersion,
        updatedAt: Date.now(),
        reason: anySlipReceived ? 'line_slip_received' : 'line_contact_added'
      });
    }
  } catch (err) {
    console.warn('LINE webhook processing error:', err);
  }
});

// 2. LINE Bot info & quota
app.get('/api/line/bot-info', async (req: Request, res: Response) => {
  try {
    const token = getActiveLineToken(req.query.token as string);
    if (!token) {
      res.status(400).json({ error: 'LINE Channel Access Token is missing' });
      return;
    }

    // Call LINE bot info
    const infoResp = await fetch('https://api.line.me/v2/bot/info', {
      headers: { Authorization: `Bearer ${token}` }
    });

    if (!infoResp.ok) {
      const errText = await infoResp.text();
      res.status(infoResp.status).json({ 
        error: 'Failed to fetch LINE bot info', 
        details: errText 
      });
      return;
    }

    const botInfo = await infoResp.json();

    // Call LINE bot quota
    let quota = null;
    try {
      const quotaResp = await fetch('https://api.line.me/v2/bot/message/quota', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (quotaResp.ok) {
        quota = await quotaResp.json();
      }
    } catch {
      // Non-fatal
    }

    res.json({
      success: true,
      bot: botInfo,
      quota,
      tokenMasked: `${token.substring(0, 10)}...${token.substring(token.length - 8)}`
    });
  } catch (err: any) {
    console.error('LINE bot info error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

// 3. Send arbitrary LINE message (Push or Broadcast)
app.post('/api/line/send', async (req: Request, res: Response) => {
  try {
    const { to, messages, broadcast, token: customToken } = req.body;
    const token = getActiveLineToken(customToken);

    if (!token) {
      res.status(400).json({ error: 'LINE Channel Access Token is missing' });
      return;
    }

    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      res.status(400).json({ error: 'Messages array is required' });
      return;
    }

    let endpoint = '';
    let body: any = {};

    if (to && typeof to === 'string' && to.trim()) {
      // Push message to specific user / group
      endpoint = 'https://api.line.me/v2/bot/message/push';
      body = { to: to.trim(), messages };
    } else if (broadcast === true) {
      // Broadcast to all friends of the OA
      endpoint = 'https://api.line.me/v2/bot/message/broadcast';
      body = { messages };
    } else {
      // If neither target nor broadcast, perform validation check to verify syntax
      endpoint = 'https://api.line.me/v2/bot/message/validate/broadcast';
      body = { messages };
    }

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(body)
    });

    const respText = await response.text();
    let respData = {};
    try {
      respData = respText ? JSON.parse(respText) : {};
    } catch {
      respData = { raw: respText };
    }

    if (!response.ok) {
      res.status(response.status).json({
        success: false,
        error: 'LINE API returned an error',
        details: respData
      });
      return;
    }

    res.json({
      success: true,
      mode: endpoint.includes('broadcast') ? (broadcast ? 'broadcast' : 'validated') : 'push',
      target: to || (broadcast ? 'all_friends' : 'validated_syntax'),
      result: respData
    });
  } catch (err: any) {
    console.error('LINE send error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

// 4. Send Bill Reminder (Rich Flex Message)
app.post('/api/line/send-bill', async (req: Request, res: Response) => {
  try {
    const { 
      bill, 
      property, 
      targetUserId, 
      targetUserIds,
      broadcast = false, 
      customMessage,
      token: customToken 
    } = req.body;

    const token = getActiveLineToken(customToken);

    if (!bill) {
      res.status(400).json({ error: 'Bill data is required' });
      return;
    }

    // Build the Flex Message Bubble matching the visual bill card preview (includes embedded PromptPay QR)
    const flexMessage = createBillFlexMessage(bill, property, customMessage);
    const messages: any[] = [flexMessage];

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
      // Validate structure if no target is specified yet
      endpoint = 'https://api.line.me/v2/bot/message/validate/broadcast';
      payload = { messages };
    }

    const sendLineRequest = async (ep: string, bodyPayload: any) => {
      const response = await fetch(ep, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(bodyPayload)
      });
      const respText = await response.text();
      let respData = {};
      try {
        respData = respText ? JSON.parse(respText) : {};
      } catch {
        respData = { raw: respText };
      }
      return { ok: response.ok, status: response.status, respData };
    };

    let resultCall = await sendLineRequest(endpoint, payload);

    // If multiple non-User IDs (e.g. mix of Group ID + User ID), push remaining ones
    if (resultCall.ok && normalizedIds.length > 1 && endpoint.endsWith('/push')) {
      for (const extraId of normalizedIds.slice(1)) {
        await sendLineRequest('https://api.line.me/v2/bot/message/push', { to: extraId, messages });
      }
    }

    if (!resultCall.ok) {
      const respData = resultCall.respData;
      console.error('LINE API Bill error response:', resultCall.status, respData);
      const respStr = JSON.stringify(respData);
      const isToInvalid = respStr.includes("'to'") || (Array.isArray((respData as any)?.details) && (respData as any).details.some((d: any) => d.property === 'to'));
      const firstId = normalizedIds[0] || targetUserId || '';

      let errorMsg = (respData as any)?.message || 'LINE API returned an error';
      if (isToInvalid) {
        if (firstId && (firstId.startsWith('@') || firstId.length < 30)) {
          errorMsg = `ไอดีผู้รับ "${firstId}" เป็น LINE ID ค้นหาเพื่อนทั่วไป บอทส่งตรงไม่ได้ แนะนำให้สลับไปแท็บ "ส่งเป็นรูปการ์ด (.PNG)" ด้านบน`;
        } else {
          errorMsg = `ไม่สามารถส่งถึง LINE User ID "${firstId}" ได้ เนื่องจากผู้ใช้นี้ยังไม่ได้กดเพิ่มเพื่อนกับ LINE Official Account ของหอพัก หรือได้บล็อกบอทไว้`;
        }
      } else if (Array.isArray((respData as any)?.details) && (respData as any).details.length > 0) {
        const detailMsgs = (respData as any).details.map((d: any) => `${d.property ? d.property + ': ' : ''}${d.message}`).join(', ');
        errorMsg = `LINE แจ้งข้อผิดพลาด: ${detailMsgs}`;
      }

      res.status(resultCall.status).json({
        success: false,
        error: errorMsg,
        details: respData
      });
      return;
    }

    const recipientContacts: LineContactRecord[] = [];
    for (const cleanUid of normalizedIds) {
      const profile = await fetchLineUserProfile(cleanUid, token);
      const saved = upsertLineContact({
        userId: cleanUid,
        displayName: profile?.displayName,
        pictureUrl: profile?.pictureUrl,
        roomNumber: normalizedIds.length === 1 && bill?.roomNumber ? String(bill.roomNumber) : undefined,
        tenantName: normalizedIds.length === 1 && bill?.tenantName ? String(bill.tenantName) : undefined
      });
      recipientContacts.push(saved);
    }

    res.json({
      success: true,
      mode: endpoint.includes('multicast')
        ? 'multicast'
        : endpoint.includes('broadcast')
          ? (broadcast ? 'broadcast' : 'validated')
          : 'push',
      recipient: normalizedIds.length > 0 ? normalizedIds.join(', ') : (broadcast ? 'all_friends' : 'syntax_validated'),
      recipientContact: recipientContacts[0] || null,
      recipientContacts,
      flexMessage
    });
  } catch (err: any) {
    console.error('LINE send-bill error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

// 5. Send Lease Contract Notice (Rich Flex Message)
app.post('/api/line/send-contract', async (req: Request, res: Response) => {
  try {
    const { 
      contract, 
      property, 
      targetUserId, 
      broadcast = false, 
      customMessage,
      token: customToken 
    } = req.body;

    const token = getActiveLineToken(customToken);

    if (!contract) {
      res.status(400).json({ error: 'Contract data is required' });
      return;
    }

    // Build the Contract Flex Message
    const flexMessage = createContractFlexMessage(contract, property, customMessage);
    const messages = [flexMessage];

    let endpoint = '';
    let payload: any = {};

    if (targetUserId && targetUserId.trim()) {
      endpoint = 'https://api.line.me/v2/bot/message/push';
      payload = { to: targetUserId.trim(), messages };
    } else if (broadcast) {
      endpoint = 'https://api.line.me/v2/bot/message/broadcast';
      payload = { messages };
    } else {
      endpoint = 'https://api.line.me/v2/bot/message/validate/broadcast';
      payload = { messages };
    }

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(payload)
    });

    const respText = await response.text();
    let respData = {};
    try {
      respData = respText ? JSON.parse(respText) : {};
    } catch {
      respData = { raw: respText };
    }

    if (!response.ok) {
      console.error('LINE API Contract error response:', response.status, respData);
      let errorMsg = 'LINE API ส่งสัญญาเช่าไม่สำเร็จ';
      if (response.status === 401) {
        errorMsg = 'Channel Access Token ไม่ถูกต้องหรือหมดอายุ';
      } else if (response.status === 400 && targetUserId) {
        if (targetUserId.startsWith('@') || targetUserId.length < 30) {
          errorMsg = `ไอดีผู้รับ "${targetUserId}" เป็น LINE ID ค้นหาเพื่อนทั่วไป บอทส่งตรงไม่ได้`;
        } else {
          errorMsg = `ไม่สามารถส่งถึง LINE User ID "${targetUserId}" ได้ เนื่องจากผู้ใช้นี้ยังไม่ได้เป็นเพื่อนกับ LINE Official Account ของหอพัก`;
        }
      }

      res.status(response.status).json({
        success: false,
        error: errorMsg,
        details: respData
      });
      return;
    }

    res.json({
      success: true,
      mode: endpoint.includes('broadcast') ? (broadcast ? 'broadcast' : 'validated') : 'push',
      recipient: targetUserId || (broadcast ? 'all_friends' : 'syntax_validated'),
      flexMessage
    });
  } catch (err: any) {
    console.error('LINE send-contract error:', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  }
});

// Helper to format currency
function formatMoney(amount: number): string {
  return (amount || 0).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

// Helper to format date in Thai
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

// Helper to safely format LINE Contact URI without spaces or illegal characters
function sanitizeLineContactUri(lineIdRaw?: string): string {
  const defaultUri = 'https://line.me/R/ti/p/@141xvjme';
  if (!lineIdRaw || typeof lineIdRaw !== 'string') return defaultUri;

  const trimmed = lineIdRaw.trim();
  if (!trimmed) return defaultUri;

  // If already a valid http/https URL
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const cleanUrl = trimmed.replace(/\s+/g, '');
      const parsed = new URL(cleanUrl);
      return parsed.toString();
    } catch {
      return defaultUri;
    }
  }

  // Strip all whitespace and leading @
  const cleanId = trimmed.replace(/\s+/g, '').replace(/^@+/, '');
  if (/^[a-zA-Z0-9._-]+$/.test(cleanId)) {
    return `https://line.me/R/ti/p/@${cleanId}`;
  }

  return defaultUri;
}

// PromptPay EMVCo Payload generator for real bank scanning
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
  if (cleaned.length === 13) {
    return { type: '02', formatted: cleaned };
  }
  if (cleaned.length === 15) {
    return { type: '03', formatted: cleaned };
  }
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

// Helper to construct the gorgeous LINE Flex Message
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

  // PromptPay QR Code payload & fast PNG image URL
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

  // Construct item rows matching visual bill card preview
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
          // Grand total card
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

          // Tenant info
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

          // Itemized rows
          {
            type: 'box',
            layout: 'vertical',
            margin: 'md',
            spacing: 'xs',
            contents: itemRows
          },

          // Payment accounts (Green box with clean white inner cards matching preview)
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

          // PromptPay QR Code container (Scan to pay)
          ...(hasPromptPayQR && qrImageUrl ? [
            {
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
            }
          ] : []),

          // Optional custom note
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

// Helper to construct the Contract LINE Flex Message
function createContractFlexMessage(contract: any, property: any, customNote?: string) {
  const roomNumber = contract.roomNumber || 'ไม่ระบุ';
  const lesseeName = contract.lesseeName || 'ผู้เช่า';
  const monthlyRent = formatMoney(contract.monthlyRent);
  const depositAmount = formatMoney(contract.depositAmount);
  const contractNumber = contract.contractNumber || 'CTR-NEW';
  const propertyName = property?.name || 'StayFlow หอพัก/อพาร์ตเมนต์';

  const startDateThai = formatDateThai(contract.startDate);
  const endDateThai = contract.endDate ? formatDateThai(contract.endDate) : 'ตามกำหนดสัญญา';
  const durationText = contract.durationMonths ? `${contract.durationMonths} เดือน` : 'ระบุในสัญญา';

  return {
    type: 'flex',
    altText: `📜 สัญญาเช่าห้องพัก ${roomNumber} ผู้เช่า ${lesseeName} (${propertyName})`,
    contents: {
      type: 'bubble',
      size: 'giga',
      header: {
        type: 'box',
        layout: 'vertical',
        backgroundColor: '#1E1B4B', // Deep indigo
        paddingAll: '20px',
        contents: [
          {
            type: 'box',
            layout: 'horizontal',
            contents: [
              {
                type: 'text',
                text: `🏢 ${propertyName}`,
                weight: 'bold',
                color: '#A5B4FC',
                size: 'xs',
                flex: 1
              },
              {
                type: 'text',
                text: '📜 สัญญาเช่าห้องพัก',
                weight: 'bold',
                color: '#6366F1',
                size: 'xxs',
                align: 'end'
              }
            ]
          },
          {
            type: 'text',
            text: `สัญญาเช่าห้องพัก ${roomNumber}`,
            weight: 'bold',
            color: '#FFFFFF',
            size: 'xl',
            margin: 'md'
          },
          {
            type: 'text',
            text: `เลขที่สัญญา: ${contractNumber} • ผู้เช่า: ${lesseeName}`,
            color: '#C7D2FE',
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
          // Rent & Deposit Highlights
          {
            type: 'box',
            layout: 'horizontal',
            backgroundColor: '#EEF2FF',
            cornerRadius: '14px',
            paddingAll: '14px',
            borderColor: '#C7D2FE',
            borderWidth: '1px',
            contents: [
              {
                type: 'box',
                layout: 'vertical',
                flex: 1,
                contents: [
                  {
                    type: 'text',
                    text: 'ค่าเช่าห้องพัก',
                    size: 'xxs',
                    color: '#4F46E5',
                    align: 'center'
                  },
                  {
                    type: 'text',
                    text: `฿ ${monthlyRent}`,
                    size: 'lg',
                    weight: 'bold',
                    color: '#1E1B4B',
                    align: 'center',
                    margin: 'xs'
                  },
                  {
                    type: 'text',
                    text: '/ เดือน',
                    size: 'xxs',
                    color: '#6B7280',
                    align: 'center'
                  }
                ]
              },
              {
                type: 'box',
                layout: 'vertical',
                flex: 1,
                contents: [
                  {
                    type: 'text',
                    text: 'เงินประกันห้อง',
                    size: 'xxs',
                    color: '#4F46E5',
                    align: 'center'
                  },
                  {
                    type: 'text',
                    text: `฿ ${depositAmount}`,
                    size: 'lg',
                    weight: 'bold',
                    color: '#1E1B4B',
                    align: 'center',
                    margin: 'xs'
                  },
                  {
                    type: 'text',
                    text: 'ประกันความเสียหาย',
                    size: 'xxs',
                    color: '#6B7280',
                    align: 'center'
                  }
                ]
              }
            ]
          },

          // Terms Section
          {
            type: 'box',
            layout: 'vertical',
            margin: 'lg',
            spacing: 'sm',
            contents: [
              {
                type: 'box',
                layout: 'horizontal',
                contents: [
                  { type: 'text', text: 'ผู้เช่า', size: 'xs', color: '#64748B', flex: 4 },
                  { type: 'text', text: `${lesseeName} (${contract.lesseePhone || '-'})`, size: 'xs', color: '#0F172A', weight: 'bold', align: 'end', flex: 6, wrap: true }
                ]
              },
              {
                type: 'box',
                layout: 'horizontal',
                contents: [
                  { type: 'text', text: 'ระยะเวลาเช่า', size: 'xs', color: '#64748B', flex: 4 },
                  { type: 'text', text: `${startDateThai} ถึง ${endDateThai} (${durationText})`, size: 'xs', color: '#0F172A', weight: 'bold', align: 'end', flex: 6, wrap: true }
                ]
              },
              {
                type: 'box',
                layout: 'horizontal',
                contents: [
                  { type: 'text', text: 'กำหนดชำระค่าเช่า', size: 'xs', color: '#64748B', flex: 4 },
                  { type: 'text', text: `ภายในวันที่ ${contract.paymentDueDay || 5} ของทุกเดือน`, size: 'xs', color: '#0F172A', weight: 'bold', align: 'end', flex: 6 }
                ]
              },
              {
                type: 'box',
                layout: 'horizontal',
                contents: [
                  { type: 'text', text: 'ค่าน้ำประปา', size: 'xs', color: '#64748B', flex: 4 },
                  { type: 'text', text: contract.waterRateText || '-', size: 'xs', color: '#0F172A', weight: 'bold', align: 'end', flex: 6 }
                ]
              },
              {
                type: 'box',
                layout: 'horizontal',
                contents: [
                  { type: 'text', text: 'ค่าไฟฟ้า', size: 'xs', color: '#64748B', flex: 4 },
                  { type: 'text', text: contract.elecRateText || '-', size: 'xs', color: '#0F172A', weight: 'bold', align: 'end', flex: 6 }
                ]
              }
            ]
          },

          // Rules Summary
          {
            type: 'box',
            layout: 'vertical',
            margin: 'md',
            paddingAll: '12px',
            backgroundColor: '#F8FAFC',
            cornerRadius: '10px',
            contents: [
              {
                type: 'text',
                text: `📌 ระเบียบและข้อตกลงการพักอาศัย (${contract.rulesAndClauses?.length || 0} ข้อ)`,
                size: 'xs',
                weight: 'bold',
                color: '#334155'
              },
              {
                type: 'text',
                text: 'ผู้เช่าได้รับทราบและตกลงปฏิบัติตามระเบียบห้องพักเรียบร้อยแล้ว',
                size: 'xxs',
                color: '#64748B',
                margin: 'xs'
              }
            ]
          },

          // Optional custom note
          ...(customNote ? [{
            type: 'box',
            layout: 'vertical',
            margin: 'md',
            paddingAll: '10px',
            backgroundColor: '#FEF3C7',
            cornerRadius: '8px',
            contents: [
              {
                type: 'text',
                text: `💬 ข้อความเพิ่มเติม: ${customNote}`,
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
            color: '#4F46E5',
            action: {
              type: 'uri',
              label: '💬 ติดต่อหอพัก',
              uri: sanitizeLineContactUri(property?.lineId)
            }
          }
        ]
      }
    }
  };
}

// -------------------------------------------------------------
// Vite Middleware / Static Serving
// -------------------------------------------------------------
async function start() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[StayFlow] Server running on http://0.0.0.0:${PORT}`);
  });
}

start();
