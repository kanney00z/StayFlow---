/**
 * Server-Side Sync Engine
 * Provides fallback local/cloud server persistence when third-party quotas (like Supabase) are exceeded.
 */
import { PropertyProfile, UtilityRateConfig, Room, Tenant, Booking, UtilityBill } from '../types';

export interface ServerSyncData {
  property?: PropertyProfile;
  utilityConfig?: UtilityRateConfig;
  rooms?: Room[];
  tenants?: Tenant[];
  bookings?: Booking[];
  bills?: UtilityBill[];
  updatedAt?: number;
  version?: number;
  senderId?: string;
}

// Track whether the hosting environment has an active Node/Express backend supporting /api/sync
let isServerSyncAvailable: boolean | null = null;

export function isServerSyncSupported(): boolean {
  return isServerSyncAvailable !== false;
}

/**
 * Helper to safely extract JSON without throwing SyntaxError if the server
 * returns an HTML error page or an SPA fallback (like index.html with <!doctype html>).
 */
async function parseJsonSafely(res: Response): Promise<{ success: boolean; data?: any }> {
  if (res.status === 404 || res.status === 405) {
    isServerSyncAvailable = false;
    return { success: false };
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType && !contentType.includes('application/json') && !contentType.includes('text/plain')) {
    isServerSyncAvailable = false;
    return { success: false };
  }

  try {
    const text = await res.text();
    const trimmed = text ? text.trim() : '';
    if (!trimmed || trimmed.startsWith('<') || trimmed.startsWith('<!DOCTYPE') || trimmed.includes('<html')) {
      isServerSyncAvailable = false;
      return { success: false };
    }
    const json = JSON.parse(trimmed);
    isServerSyncAvailable = true;
    return { success: true, data: json };
  } catch {
    isServerSyncAvailable = false;
    return { success: false };
  }
}

export async function fetchServerState(): Promise<ServerSyncData | null> {
  if (isServerSyncAvailable === false) return null;

  try {
    const res = await fetch('/api/sync/state', { cache: 'no-store' });
    const { success, data: json } = await parseJsonSafely(res);
    if (!success || !json) return null;

    if (json.success && json.data) {
      return {
        ...json.data,
        version: typeof json.version === 'number' ? json.version : json.data.version,
        updatedAt: json.updatedAt || json.data.updatedAt,
        senderId: json.senderId || json.data.senderId,
      };
    }
    return null;
  } catch {
    isServerSyncAvailable = false;
    return null;
  }
}

export async function saveServerState(
  data: ServerSyncData
): Promise<{ success: boolean; version?: number; updatedAt?: number }> {
  if (isServerSyncAvailable === false) return { success: false };

  try {
    const res = await fetch('/api/sync/state', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(data),
    });

    const { success, data: json } = await parseJsonSafely(res);
    if (!success || !json) return { success: false };

    return {
      success: Boolean(json.success),
      version: typeof json.version === 'number' ? json.version : undefined,
      updatedAt: typeof json.updatedAt === 'number' ? json.updatedAt : undefined,
    };
  } catch {
    isServerSyncAvailable = false;
    return { success: false };
  }
}

export function subscribeToServerSync(
  onUpdate: (evt: { version: number; updatedAt: number; senderId?: string; reason?: string }) => void,
  onStatusChange?: (connected: boolean) => void
): () => void {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined' || isServerSyncAvailable === false) {
    return () => {};
  }

  let closed = false;
  let es: EventSource | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const connect = () => {
    if (closed || isServerSyncAvailable === false) return;
    try {
      es = new EventSource('/api/sync/stream');

      es.addEventListener('connected', (event: MessageEvent) => {
        onStatusChange?.(true);
        try {
          const parsed = JSON.parse(event.data);
          if (parsed && typeof parsed.version === 'number' && parsed.version > 0) {
            onUpdate({
              version: parsed.version,
              updatedAt: parsed.updatedAt || Date.now(),
              senderId: parsed.senderId,
              reason: 'connected',
            });
          }
        } catch {
          // ignore
        }
      });

      es.addEventListener('sync_update', (event: MessageEvent) => {
        try {
          const parsed = JSON.parse(event.data);
          if (parsed && typeof parsed.version === 'number') {
            onUpdate(parsed);
          }
        } catch {
          // ignore
        }
      });

      es.onerror = () => {
        onStatusChange?.(false);
        if (es) {
          es.close();
          es = null;
        }
        if (!closed && isServerSyncAvailable !== false) {
          reconnectTimer = setTimeout(connect, 3000);
        }
      };
    } catch {
      onStatusChange?.(false);
    }
  };

  connect();

  return () => {
    closed = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (es) {
      es.close();
      es = null;
    }
    onStatusChange?.(false);
  };
}

export async function deleteBookingFromServer(bookingId: string, senderId?: string): Promise<boolean> {
  if (isServerSyncAvailable === false) return false;
  try {
    const q = senderId ? `?senderId=${encodeURIComponent(senderId)}` : '';
    const res = await fetch(`/api/sync/booking/${encodeURIComponent(bookingId)}${q}`, {
      method: 'DELETE',
    });
    const { success } = await parseJsonSafely(res);
    return success && res.ok;
  } catch {
    return false;
  }
}

export async function clearBookingsFromServer(mode: 'all' | 'paid_cancelled', senderId?: string): Promise<boolean> {
  if (isServerSyncAvailable === false) return false;
  try {
    const res = await fetch('/api/sync/clear-bookings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode, senderId }),
    });
    const { success } = await parseJsonSafely(res);
    return success && res.ok;
  } catch {
    return false;
  }
}

export async function deleteTenantFromServer(tenantId: string, senderId?: string): Promise<boolean> {
  if (isServerSyncAvailable === false) return false;
  try {
    const q = senderId ? `?senderId=${encodeURIComponent(senderId)}` : '';
    const res = await fetch(`/api/sync/tenant/${encodeURIComponent(tenantId)}${q}`, {
      method: 'DELETE',
    });
    const { success } = await parseJsonSafely(res);
    return success && res.ok;
  } catch {
    return false;
  }
}

export async function deleteBillFromServer(billId: string, senderId?: string): Promise<boolean> {
  if (isServerSyncAvailable === false) return false;
  try {
    const q = senderId ? `?senderId=${encodeURIComponent(senderId)}` : '';
    const res = await fetch(`/api/sync/bill/${encodeURIComponent(billId)}${q}`, {
      method: 'DELETE',
    });
    const { success } = await parseJsonSafely(res);
    return success && res.ok;
  } catch {
    return false;
  }
}


