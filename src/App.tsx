import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import { MotionConfig } from 'motion/react';
import { Navbar } from './components/Navbar';
import { AdminDashboard } from './components/admin/AdminDashboard';
import { CheckCircle2, X } from 'lucide-react';

const RoomManagement = lazy(() =>
  import('./components/admin/RoomManagement').then((m) => ({ default: m.RoomManagement }))
);
const UtilityCalculator = lazy(() =>
  import('./components/admin/UtilityCalculator').then((m) => ({ default: m.UtilityCalculator }))
);
const BookingTenantList = lazy(() =>
  import('./components/admin/BookingTenantList').then((m) => ({ default: m.BookingTenantList }))
);
const AdminSettings = lazy(() =>
  import('./components/admin/AdminSettings').then((m) => ({ default: m.AdminSettings }))
);
const InvoiceModal = lazy(() =>
  import('./components/admin/InvoiceModal').then((m) => ({ default: m.InvoiceModal }))
);
const ClientBookingView = lazy(() =>
  import('./components/client/ClientBookingView').then((m) => ({ default: m.ClientBookingView }))
);

import { 
  Room, Tenant, Booking, UtilityRateConfig, 
  UtilityBill, PropertyProfile, RoomStatus, LeaseContract 
} from './types';
import { getRoomOccupant, reconcileRoomsWithOccupants } from './utils/tenantResolver';
import { addMonthsToDate, addDaysToDate } from './utils/formatters';

import {
  INITIAL_PROPERTY_PROFILE,
  INITIAL_UTILITY_CONFIG,
  INITIAL_ROOMS,
  INITIAL_TENANTS,
  INITIAL_BOOKINGS,
  INITIAL_BILLS,
} from './data/initialData';

import { safeStorage } from './lib/storage';
import { 
  fetchServerState, 
  saveServerState, 
  subscribeToServerSync,
} from './lib/serverSync';

import {
  getSupabase,
  broadcastRealtimeChange,
  setActiveRealtimeChannel,
  fetchAllFromSupabase,
  syncAllToSupabase,
  savePropertyToCloud,
  saveUtilityConfigToCloud,
  saveTenantsToCloud,
  saveRoomsToCloud,
  saveBookingsToCloud,
  saveBillsToCloud,
  deleteBookingFromCloud,
  clearBookingsFromCloud,
  deleteTenantFromCloud,
  deleteBillFromCloud,
  clearBillsFromCloud,
  deleteRoomFromCloud,
  isSupabaseConfigured,
  parseAndApplySyncFromUrl,
  CLIENT_SESSION_ID,
  RealtimeSyncPayload
} from './lib/supabase';

export default function App() {
  // Mode: Admin vs Client
  const [currentMode, setCurrentMode] = useState<'admin' | 'client'>('admin');
  const [adminTab, setAdminTab] = useState<'dashboard' | 'rooms' | 'utilities' | 'bookings' | 'settings'>('dashboard');

  // Real-Time Connection States (Supabase Realtime OR Server SSE)
  const [isSupabaseLive, setIsSupabaseLive] = useState<boolean>(false);
  const [isServerSseLive, setIsServerSseLive] = useState<boolean>(false);
  const isRealtimeConnected = isSupabaseLive || isServerSseLive;
  const isInitialCloudFetched = useRef(false);

  // Application Persistent / Memory States
  const [property, setProperty] = useState<PropertyProfile>(() => {
    return safeStorage.getItem('stayflow_property', INITIAL_PROPERTY_PROFILE);
  });

  const [utilityConfig, setUtilityConfig] = useState<UtilityRateConfig>(() => {
    return safeStorage.getItem('stayflow_utility_config', INITIAL_UTILITY_CONFIG);
  });

  const [rooms, setRooms] = useState<Room[]>(() => {
    try {
      const parsed: Room[] = safeStorage.getItem('stayflow_rooms', INITIAL_ROOMS);
      if (!Array.isArray(parsed)) return INITIAL_ROOMS;
      return parsed.map((r) => ({
        ...r,
        dailyRate: typeof r.dailyRate === 'number' ? r.dailyRate : 890,
        monthlyRate: typeof r.monthlyRate === 'number' ? r.monthlyRate : 4000,
        depositMonthly: typeof r.depositMonthly === 'number' ? r.depositMonthly : 5000,
        images: Array.isArray(r.images) && r.images.length > 0 ? r.images : (INITIAL_ROOMS.find(ir => ir.id === r.id)?.images || ['https://images.unsplash.com/photo-1590490360182-c33d57733427?auto=format&fit=crop&w=800&q=75']),
      }));
    } catch {
      return INITIAL_ROOMS;
    }
  });

  const [tenants, setTenants] = useState<Tenant[]>(() => {
    return safeStorage.getItem('stayflow_tenants', INITIAL_TENANTS);
  });

  const [bookings, setBookings] = useState<Booking[]>(() => {
    return safeStorage.getItem('stayflow_bookings', INITIAL_BOOKINGS);
  });

  const [bills, setBills] = useState<UtilityBill[]>(() => {
    return safeStorage.getItem('stayflow_bills', INITIAL_BILLS);
  });

  // Active Invoice Modal state
  const [selectedBillForInvoice, setSelectedBillForInvoice] = useState<UtilityBill | null>(null);
  const [isInvoiceModalOpen, setIsInvoiceModalOpen] = useState(false);
  const [syncToastMessage, setSyncToastMessage] = useState<string | null>(null);

  // Auto-detect Sync from URL on mount (runs before initDataHydration & Supabase subscription)
  useEffect(() => {
    const applied = parseAndApplySyncFromUrl();
    if (applied) {
      setSyncToastMessage('📱 ซิงค์ข้อมูลจากคอมพิวเตอร์สำเร็จ! เชื่อมต่อฐานข้อมูล Cloud เรียบร้อยแล้ว');
      setTimeout(() => setSyncToastMessage(null), 6000);
    }
  }, []);

  // LocalStorage persistence is handled atomically inside commitLocalMutation, applyRemoteState, and handleRefreshAllData

  // Authoritative sync tracking refs (prevents stale closures, clock-skew, & echo loops)
  const lastLocalSaveTimestamp = useRef<number>(0);
  const lastServerVersionRef = useRef<number>(0);
  const pendingCloudWritesRef = useRef<number>(0);
  const isHydratedRef = useRef<boolean>(false);
  const selectedBillIdRef = useRef<string | null>(null);
  const latestStateRef = useRef({
    property,
    utilityConfig,
    rooms,
    tenants,
    bookings,
    bills,
  });

  latestStateRef.current = {
    property,
    utilityConfig,
    rooms,
    tenants,
    bookings,
    bills,
  };
  selectedBillIdRef.current = selectedBillForInvoice?.id || null;

  // Apply remote state cleanly without triggering local save loops
  const applyRemoteState = (
    incoming: {
      property?: PropertyProfile;
      utilityConfig?: UtilityRateConfig;
      rooms?: Room[];
      tenants?: Tenant[];
      bookings?: Booking[];
      bills?: UtilityBill[];
    },
    options?: { preserveMissingMedia?: boolean }
  ) => {
    const curr = latestStateRef.current;
    const preserveMissingMedia = Boolean(options?.preserveMissingMedia);

    if (incoming.property && incoming.property.name) {
      const mergedProp: PropertyProfile = {
        ...curr.property,
        ...incoming.property,
        email: incoming.property.email || curr.property.email || '',
        wifiSsid: incoming.property.wifiSsid || curr.property.wifiSsid || '',
        wifiPass: incoming.property.wifiPass || curr.property.wifiPass || '',
      };
      latestStateRef.current.property = mergedProp;
      setProperty(mergedProp);
      safeStorage.setItem('stayflow_property', mergedProp);
    }

    if (incoming.utilityConfig) {
      latestStateRef.current.utilityConfig = incoming.utilityConfig;
      setUtilityConfig(incoming.utilityConfig);
      safeStorage.setItem('stayflow_utility_config', incoming.utilityConfig);
    }

    if (Array.isArray(incoming.rooms) && incoming.rooms.length > 0) {
      const nextRooms = preserveMissingMedia
        ? incoming.rooms.map((r) => {
            const localRoom = curr.rooms.find((lr) => lr.id === r.id);
            if (!localRoom) return r;
            return {
              ...r,
              prevElecMeterImage: r.prevElecMeterImage ?? localRoom.prevElecMeterImage,
              currElecMeterImage: r.currElecMeterImage ?? localRoom.currElecMeterImage,
            };
          })
        : incoming.rooms;
      latestStateRef.current.rooms = nextRooms;
      setRooms(nextRooms);
      safeStorage.setItem('stayflow_rooms', nextRooms);
    }

    if (Array.isArray(incoming.tenants)) {
      latestStateRef.current.tenants = incoming.tenants;
      setTenants(incoming.tenants);
      safeStorage.setItem('stayflow_tenants', incoming.tenants);
    }

    if (Array.isArray(incoming.bookings)) {
      latestStateRef.current.bookings = incoming.bookings;
      setBookings(incoming.bookings);
      safeStorage.setItem('stayflow_bookings', incoming.bookings);
    }

    if (Array.isArray(incoming.bills)) {
      const nextBills = preserveMissingMedia
        ? incoming.bills.map((b) => {
            const localBill = curr.bills.find((lb) => lb.id === b.id);
            if (!localBill) return b;
            return {
              ...b,
              prevElecMeterImage: b.prevElecMeterImage ?? localBill.prevElecMeterImage,
              currElecMeterImage: b.currElecMeterImage ?? localBill.currElecMeterImage,
              slipImage: b.slipImage ?? localBill.slipImage,
            };
          })
        : incoming.bills;
      latestStateRef.current.bills = nextBills;
      setBills(nextBills);
      safeStorage.setItem('stayflow_bills', nextBills);
      if (selectedBillIdRef.current) {
        const updatedOpenBill = nextBills.find(b => b.id === selectedBillIdRef.current);
        if (updatedOpenBill) {
          setSelectedBillForInvoice(updatedOpenBill);
        }
      }
    }
  };

  // Persist a local mutation atomically to localStorage, Server SSE, Supabase Broadcast, and Supabase DB
  const persistToServer = async (
    partialSnapshot: Partial<typeof latestStateRef.current>,
    options?: { mirrorOnly?: boolean }
  ) => {
    const res = await saveServerState({
      ...partialSnapshot,
      senderId: CLIENT_SESSION_ID,
      updatedAt: Date.now(),
      ...(options?.mirrorOnly ? { mirrorOnly: true } : {}),
    });
    if (res.success && typeof res.version === 'number') {
      lastServerVersionRef.current = Math.max(lastServerVersionRef.current, res.version);
    }
  };

  // Track in-flight cloud upserts so background realtime/focus refreshes don't overwrite unsaved edits
  const trackCloudWrite = async (work: () => Promise<any>) => {
    pendingCloudWritesRef.current += 1;
    try {
      await work();
      lastLocalSaveTimestamp.current = Date.now();
    } finally {
      pendingCloudWritesRef.current = Math.max(0, pendingCloudWritesRef.current - 1);
    }
  };

  // Helper to broadcast changes to other devices via Supabase
  const notifyRealtimeChange = (action: RealtimeSyncPayload['action'], data: any) => {
    const supabase = getSupabase();
    if (supabase) {
      broadcastRealtimeChange(supabase, 'stayflow_live_sync', action, data);
    }
  };

  // Real-time Initialization and Cloud / Server Hydration
  useEffect(() => {
    let isMounted = true;

    async function initDataHydration() {
      let cloudSuccess = false;
      let fetchedCloudData: Awaited<ReturnType<typeof fetchAllFromSupabase>> = null;

      // 1. Fetch from Supabase Cloud and Server in parallel
      const [cloudRes, serverRes] = await Promise.all([
        (isSupabaseConfigured() && !isInitialCloudFetched.current)
          ? (isInitialCloudFetched.current = true, fetchAllFromSupabase().catch((err) => {
              console.warn('Initial Supabase sync error (will fallback to server sync):', err);
              return null;
            }))
          : Promise.resolve(null),
        fetchServerState().catch(() => null),
      ]);

      if (!isMounted) return;

      fetchedCloudData = cloudRes;
      if (serverRes && typeof serverRes.version === 'number') {
        lastServerVersionRef.current = Math.max(lastServerVersionRef.current, serverRes.version);
      }

      if (fetchedCloudData) {
        const hasRooms = Array.isArray(fetchedCloudData.rooms) && fetchedCloudData.rooms.length > 0;
        const hasTenants = Array.isArray(fetchedCloudData.tenants) && fetchedCloudData.tenants.length > 0;
        cloudSuccess = Boolean(hasRooms || hasTenants || fetchedCloudData.property?.name);

        if (cloudSuccess) {
          // Preserve server-only property fields (email/wifi) if server already has them
          if (serverRes?.property && fetchedCloudData.property) {
            fetchedCloudData.property = {
              ...fetchedCloudData.property,
              email: fetchedCloudData.property.email || serverRes.property.email || '',
              wifiSsid: fetchedCloudData.property.wifiSsid || serverRes.property.wifiSsid || '',
              wifiPass: fetchedCloudData.property.wifiPass || serverRes.property.wifiPass || '',
            };
          }
          // Preserve meter & slip images from serverRes if cloud rows lacked them
          if (Array.isArray(serverRes?.rooms) && Array.isArray(fetchedCloudData.rooms)) {
            fetchedCloudData.rooms = fetchedCloudData.rooms.map((cr: Room) => {
              const sr = serverRes.rooms.find((r: Room) => r.id === cr.id);
              return sr
                ? {
                    ...cr,
                    prevElecMeterImage: cr.prevElecMeterImage ?? sr.prevElecMeterImage,
                    currElecMeterImage: cr.currElecMeterImage ?? sr.currElecMeterImage,
                  }
                : cr;
            });
          }
          if (Array.isArray(serverRes?.bills) && Array.isArray(fetchedCloudData.bills)) {
            fetchedCloudData.bills = fetchedCloudData.bills.map((cb: UtilityBill) => {
              const sb = serverRes.bills.find((b: UtilityBill) => b.id === cb.id);
              return sb
                ? {
                    ...cb,
                    prevElecMeterImage: cb.prevElecMeterImage ?? sb.prevElecMeterImage,
                    currElecMeterImage: cb.currElecMeterImage ?? sb.currElecMeterImage,
                    slipImage: cb.slipImage ?? sb.slipImage,
                  }
                : cb;
            });
          }
          applyRemoteState(fetchedCloudData, { preserveMissingMedia: true });
          lastLocalSaveTimestamp.current = Date.now();

          // Keep Server in sync with authoritative Supabase data if Server was empty (mirrorOnly prevents echo SSE broadcast)
          if (!serverRes || !Array.isArray(serverRes.rooms) || serverRes.rooms.length === 0) {
            persistToServer(latestStateRef.current, { mirrorOnly: true });
          }
        }
      }

      if (!cloudSuccess) {
        if (serverRes) {
          applyRemoteState(serverRes);
          lastLocalSaveTimestamp.current = Date.now();
        } else {
          // Seed server with initial state if neither Cloud nor Server had data
          lastLocalSaveTimestamp.current = Date.now();
          persistToServer(latestStateRef.current, { mirrorOnly: true });
        }
      }

      isHydratedRef.current = true;
    }

    initDataHydration();

    return () => {
      isMounted = false;
    };
  }, []);

  // 1. Server-Sent Events (SSE) Instant Multi-Device Sync + Fallback Poll
  useEffect(() => {
    let isMounted = true;
    let isPullingServer = false;

    const pullLatestFromServer = async (expectedVersion?: number) => {
      if (isPullingServer || !isMounted) return;
      if (expectedVersion !== undefined && expectedVersion <= lastServerVersionRef.current) return;
      isPullingServer = true;
      try {
        const sData = await fetchServerState(lastServerVersionRef.current);
        if (!isMounted || !sData) return;
        const serverVer = typeof sData.version === 'number' ? sData.version : 0;
        if (sData.unchanged) {
          if (serverVer > lastServerVersionRef.current) {
            lastServerVersionRef.current = serverVer;
          }
          return;
        }
        if (serverVer > lastServerVersionRef.current && sData.senderId !== CLIENT_SESSION_ID) {
          lastServerVersionRef.current = serverVer;
          applyRemoteState(sData);
        } else if (serverVer > lastServerVersionRef.current) {
          lastServerVersionRef.current = serverVer;
        }
      } catch {
        // Silent
      } finally {
        isPullingServer = false;
      }
    };

    const unsubscribeSse = subscribeToServerSync(
      (evt) => {
        if (!isMounted) return;
        if (evt.reason === 'line_contact_added' || evt.reason === 'line_slip_received') {
          window.dispatchEvent(new CustomEvent('stayflow:line-contacts-updated'));
        }
        if (evt.reason === 'line_slip_received') {
          setSyncToastMessage('ได้รับสลิปแจ้งโอนใหม่ผ่าน LINE แล้ว สามารถตรวจสอบและยืนยันยอดได้ที่แถบบิลรอตรวจสอบ');
          setTimeout(() => setSyncToastMessage(null), 6000);
        }
        if (evt.version > lastServerVersionRef.current) {
          if (evt.senderId && evt.senderId === CLIENT_SESSION_ID) {
            lastServerVersionRef.current = evt.version;
            return;
          }
          pullLatestFromServer(evt.version);
        }
      },
      (connected) => {
        if (isMounted) setIsServerSseLive(connected);
      }
    );

    // Lightweight version-only check every 45s (returns ~90 bytes when unchanged)
    const fallbackPoll = setInterval(() => {
      pullLatestFromServer();
    }, 45000);

    // Throttled re-sync when switching back to tab or unlocking mobile screen
    let lastFocusSyncAt = 0;
    let lastCloudFocusSyncAt = 0;
    const handleVisibilityOrFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastFocusSyncAt < 5000) return;
      lastFocusSyncAt = now;

      pullLatestFromServer();
      if (
        isSupabaseConfigured() &&
        pendingCloudWritesRef.current === 0 &&
        now - lastLocalSaveTimestamp.current > 3000 &&
        now - lastCloudFocusSyncAt > 20000
      ) {
        lastCloudFocusSyncAt = now;
        fetchAllFromSupabase().then((cloudData) => {
          if (
            cloudData &&
            isMounted &&
            pendingCloudWritesRef.current === 0 &&
            Date.now() - lastLocalSaveTimestamp.current > 3000
          ) {
            applyRemoteState(cloudData, { preserveMissingMedia: true });
          }
        }).catch(() => {});
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    window.addEventListener('online', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      isMounted = false;
      unsubscribeSse();
      clearInterval(fallbackPoll);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      window.removeEventListener('online', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, []);

  // 2. Supabase Real-Time Broadcast & Postgres Changes Channels (cross-origin / mobile sync)
  useEffect(() => {
    const supabase = getSupabase();
    if (!supabase) return;

    let cloudRefreshTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleCloudRefresh = () => {
      if (pendingCloudWritesRef.current > 0 || Date.now() - lastLocalSaveTimestamp.current < 3000) return;
      if (cloudRefreshTimer) clearTimeout(cloudRefreshTimer);
      cloudRefreshTimer = setTimeout(() => {
        if (pendingCloudWritesRef.current > 0 || Date.now() - lastLocalSaveTimestamp.current < 3000) return;
        fetchAllFromSupabase({ force: true }).then((cloudData) => {
          if (cloudData && pendingCloudWritesRef.current === 0) {
            applyRemoteState(cloudData, { preserveMissingMedia: true });
          }
        }).catch(() => {});
      }, 800);
    };

    const channel = supabase.channel('stayflow_live_sync', {
      config: {
        broadcast: { self: false },
      },
    });

    channel
      .on('broadcast', { event: 'STATE_CHANGED' }, ({ payload }: { payload: RealtimeSyncPayload }) => {
        if (!payload || payload.senderId === CLIENT_SESSION_ID) return;

        if (payload.action === 'REFRESH_FROM_CLOUD') {
          fetchAllFromSupabase({ force: true }).then((cloudData) => {
            if (cloudData) {
              applyRemoteState(cloudData, { preserveMissingMedia: true });
            }
          }).catch(() => {});
          return;
        }

        if (payload.action === 'ROOMS_UPDATE' && Array.isArray(payload.data)) {
          applyRemoteState({ rooms: payload.data });
        } else if (payload.action === 'BILLS_UPDATE' && Array.isArray(payload.data)) {
          applyRemoteState({ bills: payload.data });
        } else if (payload.action === 'BOOKINGS_UPDATE' && Array.isArray(payload.data)) {
          applyRemoteState({ bookings: payload.data });
        } else if (payload.action === 'TENANTS_UPDATE' && Array.isArray(payload.data)) {
          applyRemoteState({ tenants: payload.data });
        } else if (payload.action === 'PROPERTY_UPDATE' && payload.data) {
          applyRemoteState({ property: payload.data });
        } else if (payload.action === 'CONFIG_UPDATE' && payload.data) {
          applyRemoteState({ utilityConfig: payload.data });
        } else if (payload.action === 'FULL_SYNC' && payload.data) {
          applyRemoteState(payload.data);
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'utility_config' }, (payload: any) => {
        if (payload.new && payload.new.id === 'line_contacts_store') {
          window.dispatchEvent(new CustomEvent('stayflow:line-contacts-updated'));
          return;
        }
        if (Date.now() - lastLocalSaveTimestamp.current < 2500) return;
        if (payload.new) {
          const c = payload.new;
          const updated: UtilityRateConfig = {
            waterRatePerUnit: Number(c.water_rate ?? c.water_rate_per_unit ?? 18),
            waterBillingType: c.water_calculation_type || c.water_billing_type || 'unit',
            waterFlatRate: Number(c.water_flat_rate ?? 100),
            waterPerPersonRate: Number(c.water_per_person_rate ?? 100),
            elecRatePerUnit: Number(c.elec_rate ?? c.elec_rate_per_unit ?? 8),
            commonFeeMonthly: Number(c.common_fee ?? c.common_fee_monthly ?? 300),
            internetFeeMonthly: Number(c.internet_fee ?? c.internet_fee_monthly ?? 200),
            trashFeeMonthly: Number(c.trash_fee ?? c.trash_fee_monthly ?? 40),
            parkingFeeMonthly: Number(c.parking_fee ?? c.parking_fee_monthly ?? 300),
            minWaterCharge: Number(c.min_water_charge ?? 0),
            minElecCharge: Number(c.min_elec_charge ?? 0),
          };
          applyRemoteState({ utilityConfig: updated });
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'property_profile' }, (payload: any) => {
        if (Date.now() - lastLocalSaveTimestamp.current < 2500) return;
        if (payload.new) {
          const p = payload.new;
          const updated: PropertyProfile = {
            name: p.name || '',
            nameEn: p.name_en || '',
            tagline: p.notes || p.tagline || '',
            address: p.address || '',
            phone: p.phone || '',
            email: p.email || '',
            taxId: p.tax_id || '',
            bankName: p.bank_name || '',
            bankAccount: p.bank_account || '',
            bankAccountName: p.bank_account_name || '',
            promptPayId: p.prompt_pay_id || '',
            promptPayName: p.prompt_pay_name || '',
            lineId: p.line_id || '',
            wifiSsid: p.wifi_ssid || '',
            wifiPass: p.wifi_pass || '',
          };
          applyRemoteState({ property: updated });
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms' }, scheduleCloudRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tenants' }, scheduleCloudRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, scheduleCloudRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'utility_bills' }, (payload: any) => {
        if (
          payload?.eventType === 'UPDATE' &&
          payload?.new?.slip_image &&
          payload?.new?.paid_method === 'โอนเงินผ่าน LINE (รอตรวจสอบ)' &&
          Date.now() - lastLocalSaveTimestamp.current >= 3000
        ) {
          const roomNum = payload.new.room_number ? `ห้อง ${payload.new.room_number} ` : '';
          setSyncToastMessage(`ได้รับสลิปแจ้งโอน${roomNum}ผ่าน LINE แล้ว กดตรวจสอบได้ที่รายการบิล`);
          setTimeout(() => setSyncToastMessage(null), 6000);
        }
        scheduleCloudRefresh();
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setIsSupabaseLive(true);
          setActiveRealtimeChannel(channel);
        } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR') {
          setIsSupabaseLive(false);
          setActiveRealtimeChannel(null);
        }
      });

    return () => {
      if (cloudRefreshTimer) clearTimeout(cloudRefreshTimer);
      setActiveRealtimeChannel(null);
      supabase.removeChannel(channel);
    };
  }, []);

  // Unified local state commit helper (eliminates stale closures & keeps all sync layers aligned)
  const commitLocalMutation = (
    partial: Partial<typeof latestStateRef.current>,
    broadcasts?: Array<{ action: RealtimeSyncPayload['action']; data: any }>
  ) => {
    const now = Date.now();
    lastLocalSaveTimestamp.current = now;
    const nextSnapshot = {
      ...latestStateRef.current,
      ...partial,
    };
    latestStateRef.current = nextSnapshot;

    if (partial.property !== undefined) {
      setProperty(partial.property);
      safeStorage.setItem('stayflow_property', partial.property);
    }
    if (partial.utilityConfig !== undefined) {
      setUtilityConfig(partial.utilityConfig);
      safeStorage.setItem('stayflow_utility_config', partial.utilityConfig);
    }
    if (partial.rooms !== undefined) {
      setRooms(partial.rooms);
      safeStorage.setItem('stayflow_rooms', partial.rooms);
    }
    if (partial.tenants !== undefined) {
      setTenants(partial.tenants);
      safeStorage.setItem('stayflow_tenants', partial.tenants);
    }
    if (partial.bookings !== undefined) {
      setBookings(partial.bookings);
      safeStorage.setItem('stayflow_bookings', partial.bookings);
    }
    if (partial.bills !== undefined) {
      setBills(partial.bills);
      safeStorage.setItem('stayflow_bills', partial.bills);
    }

    // Send ONLY the changed entity slices to server (avoids re-uploading untouched Base64 photos)
    persistToServer(partial);
    if (broadcasts) {
      broadcasts.forEach(b => notifyRealtimeChange(b.action, b.data));
    }
  };

  // Handlers for Room updates
  const handleUpdateRoomStatus = (roomId: string, newStatus: RoomStatus) => {
    const curr = latestStateRef.current;
    const updated = curr.rooms.map(r => {
      if (r.id === roomId) {
        if (newStatus === 'available' || newStatus === 'cleaning' || newStatus === 'maintenance') {
          return { ...r, status: newStatus, currentTenant: undefined };
        }
        if (newStatus === 'occupied' && !r.currentTenant) {
          const occ = getRoomOccupant(r, curr.tenants, curr.bookings);
          return {
            ...r,
            status: newStatus,
            currentTenant: occ ? {
              id: occ.id,
              name: occ.name,
              phone: occ.phone,
              rentalType: occ.rentalType,
              startDate: occ.startDate || new Date().toISOString().split('T')[0],
            } : {
              id: `tenant-${r.id}`,
              name: 'ผู้เช่าห้องพัก',
              phone: '',
              rentalType: 'monthly' as const,
              startDate: new Date().toISOString().split('T')[0],
            }
          };
        }
        return { ...r, status: newStatus };
      }
      return r;
    });
    const changedRoom = updated.find(r => r.id === roomId);
    commitLocalMutation({ rooms: updated }, [{ action: 'ROOMS_UPDATE', data: updated }]);
    if (changedRoom) saveRoomsToCloud([changedRoom]);
  };

  // Sync unpaid bills when room rent rate changes (leaves paid historical bills untouched)
  const syncUnpaidBillsForRoomRent = (
    billsList: UtilityBill[],
    room: Room,
    newRentAmount: number
  ): { updatedBills: UtilityBill[]; changedBills: UtilityBill[] } => {
    const changedBills: UtilityBill[] = [];
    const updatedBills = billsList.map((b) => {
      const matchesRoom = b.roomId === room.id || b.roomNumber === room.number;
      if (!matchesRoom || b.paymentStatus === 'paid') return b;
      if (b.roomRentAmount === newRentAmount) return b;

      const subtotal =
        newRentAmount +
        (b.waterAmount || 0) +
        (b.elecAmount || 0) +
        (b.commonFee || 0) +
        (b.internetFee || 0) +
        (b.parkingFee || 0) +
        (b.trashFee || 0) +
        (b.otherFees || 0);
      const grandTotal = Math.max(0, subtotal - (b.discount || 0));
      const paidAmount = b.paidAmount || 0;
      const nextBill: UtilityBill = {
        ...b,
        roomRentAmount: newRentAmount,
        subtotal,
        grandTotal,
        remainingBalance: Math.max(0, grandTotal - paidAmount),
      };
      changedBills.push(nextBill);
      return nextBill;
    });
    return { updatedBills, changedBills };
  };

  // Sync active monthly tenants, active monthly bookings, and unpaid bills when a room's monthly rate updates
  const applySyncedRoomRateUpdate = (
    roomId: string,
    newRate: number,
    rentalType: 'monthly' | 'daily',
    explicitRoom?: Room
  ) => {
    const safeRate = Math.max(0, Number(newRate) || 0);
    const curr = latestStateRef.current;
    const baseRoom = explicitRoom || curr.rooms.find(r => r.id === roomId);
    if (!baseRoom) return;

    const updatedRooms = curr.rooms.map(r => {
      if (r.id !== roomId) return r;
      const source = explicitRoom ? explicitRoom : r;
      return rentalType === 'daily'
        ? { ...source, dailyRate: safeRate }
        : { ...source, monthlyRate: safeRate };
    });
    const changedRoom = updatedRooms.find(r => r.id === roomId);

    let updatedTenants = curr.tenants;
    const changedTenants: Tenant[] = [];
    let updatedBookings = curr.bookings;
    const changedBookings: Booking[] = [];

    if (rentalType === 'monthly') {
      updatedTenants = curr.tenants.map(t => {
        if (t.status !== 'checked_out' && (t.roomId === roomId || t.roomNumber === baseRoom.number)) {
          if (t.monthlyRent !== safeRate) {
            const nextT = { ...t, monthlyRent: safeRate };
            changedTenants.push(nextT);
            return nextT;
          }
        }
        return t;
      });

      // Keep the latest active monthly booking aligned with current room monthly rate
      const activeMonthlyBooking = curr.bookings.find(
        b =>
          b.rentalType === 'monthly' &&
          b.paymentStatus !== 'cancelled' &&
          (b.roomId === roomId || b.roomNumber === baseRoom.number)
      );
      if (activeMonthlyBooking) {
        const nextTotal = safeRate + (activeMonthlyBooking.deposit || 0);
        if (activeMonthlyBooking.roomRateTotal !== safeRate || activeMonthlyBooking.totalAmount !== nextTotal) {
          updatedBookings = curr.bookings.map(b => {
            if (b.id !== activeMonthlyBooking.id) return b;
            const nextB: Booking = {
              ...b,
              roomRateTotal: safeRate,
              totalAmount: nextTotal,
            };
            changedBookings.push(nextB);
            return nextB;
          });
        }
      }
    }

    const occupant = getRoomOccupant(changedRoom || baseRoom, updatedTenants, updatedBookings);
    const occupantRentalType = occupant?.rentalType || 'monthly';
    const shouldSyncBills = occupantRentalType === rentalType;
    const { updatedBills, changedBills } = shouldSyncBills
      ? syncUnpaidBillsForRoomRent(curr.bills, changedRoom || baseRoom, safeRate)
      : { updatedBills: curr.bills, changedBills: [] };

    const partial: Partial<typeof latestStateRef.current> = { rooms: updatedRooms };
    const broadcasts: Array<{ action: RealtimeSyncPayload['action']; data: any }> = [
      { action: 'ROOMS_UPDATE', data: updatedRooms },
    ];
    if (changedTenants.length > 0) {
      partial.tenants = updatedTenants;
      broadcasts.push({ action: 'TENANTS_UPDATE', data: updatedTenants });
    }
    if (changedBookings.length > 0) {
      partial.bookings = updatedBookings;
      broadcasts.push({ action: 'BOOKINGS_UPDATE', data: updatedBookings });
    }
    if (changedBills.length > 0) {
      partial.bills = updatedBills;
      broadcasts.push({ action: 'BILLS_UPDATE', data: updatedBills });
    }

    commitLocalMutation(partial, broadcasts);

    if (changedRoom) void trackCloudWrite(() => saveRoomsToCloud([changedRoom]));
    if (changedTenants.length > 0) void trackCloudWrite(() => saveTenantsToCloud(changedTenants));
    if (changedBookings.length > 0) void trackCloudWrite(() => saveBookingsToCloud(changedBookings));
    if (changedBills.length > 0) {
      void trackCloudWrite(() => saveBillsToCloud(changedBills));
      if (selectedBillIdRef.current) {
        const updatedOpenBill = changedBills.find(b => b.id === selectedBillIdRef.current);
        if (updatedOpenBill) setSelectedBillForInvoice(updatedOpenBill);
      }
    }
  };

  const handleUpdateRoom = (updatedRoom: Room) => {
    const curr = latestStateRef.current;
    const prevRoom = curr.rooms.find(r => r.id === updatedRoom.id);
    let roomToSave = updatedRoom;
    if (updatedRoom.status === 'occupied' && !updatedRoom.currentTenant) {
      const occ = getRoomOccupant(updatedRoom, curr.tenants, curr.bookings);
      if (occ) {
        roomToSave = {
          ...updatedRoom,
          currentTenant: {
            id: occ.id,
            name: occ.name,
            phone: occ.phone,
            rentalType: occ.rentalType,
            startDate: occ.startDate || new Date().toISOString().split('T')[0],
          }
        };
      }
    } else if (updatedRoom.status !== 'occupied' && updatedRoom.status !== 'reserved' && updatedRoom.currentTenant) {
      roomToSave = { ...updatedRoom, currentTenant: undefined };
    }

    const monthlyChanged = !prevRoom || prevRoom.monthlyRate !== roomToSave.monthlyRate;
    const dailyChanged = !prevRoom || prevRoom.dailyRate !== roomToSave.dailyRate;

    if (monthlyChanged) {
      applySyncedRoomRateUpdate(roomToSave.id, roomToSave.monthlyRate, 'monthly', roomToSave);
      return;
    }
    if (dailyChanged) {
      applySyncedRoomRateUpdate(roomToSave.id, roomToSave.dailyRate, 'daily', roomToSave);
      return;
    }

    const updated = curr.rooms.map(r => r.id === roomToSave.id ? roomToSave : r);
    commitLocalMutation({ rooms: updated }, [{ action: 'ROOMS_UPDATE', data: updated }]);
    void trackCloudWrite(() => saveRoomsToCloud([roomToSave]));
  };

  const handleUpdateRoomMonthlyRate = (roomId: string, newRate: number) => {
    applySyncedRoomRateUpdate(roomId, newRate, 'monthly');
  };

  const handleUpdateRoomRate = (roomId: string, newRate: number, rentalType: 'monthly' | 'daily') => {
    applySyncedRoomRateUpdate(roomId, newRate, rentalType);
  };

  const handleRefreshAllData = async () => {
    try {
      if (isSupabaseConfigured()) {
        const cloudData = await fetchAllFromSupabase({ force: true });
        if (cloudData) {
          applyRemoteState(cloudData, { preserveMissingMedia: true });
          persistToServer(latestStateRef.current, { mirrorOnly: true });
          return;
        }
      }
      const serverData = await fetchServerState();
      if (serverData && !serverData.unchanged) {
        if (typeof serverData.version === 'number') {
          lastServerVersionRef.current = Math.max(lastServerVersionRef.current, serverData.version);
        }
        applyRemoteState(serverData);
      }
    } catch {
      // Local reconcile
    }
    const curr = latestStateRef.current;
    const reconciled = reconcileRoomsWithOccupants(curr.rooms, curr.tenants, curr.bookings);
    latestStateRef.current.rooms = reconciled;
    setRooms(reconciled);
    safeStorage.setItem('stayflow_rooms', reconciled);
  };

  const handleAddRoom = (newRoom: Room) => {
    const updated = [newRoom, ...latestStateRef.current.rooms];
    commitLocalMutation({ rooms: updated }, [{ action: 'ROOMS_UPDATE', data: updated }]);
    saveRoomsToCloud([newRoom]);
  };

  const handleDeleteRoom = (roomId: string) => {
    const curr = latestStateRef.current;
    const removedTenants = curr.tenants.filter(t => t.roomId === roomId);
    const removedBills = curr.bills.filter(b => b.roomId === roomId);
    const updatedRooms = curr.rooms.filter(r => r.id !== roomId);
    const updatedTenants = curr.tenants.filter(t => t.roomId !== roomId);
    const updatedBills = curr.bills.filter(b => b.roomId !== roomId);

    commitLocalMutation(
      { rooms: updatedRooms, tenants: updatedTenants, bills: updatedBills },
      [
        { action: 'ROOMS_UPDATE', data: updatedRooms },
        { action: 'TENANTS_UPDATE', data: updatedTenants },
        { action: 'BILLS_UPDATE', data: updatedBills },
      ]
    );

    deleteRoomFromCloud(roomId);
    removedTenants.forEach(t => deleteTenantFromCloud(t.id));
    if (removedBills.length > 0) {
      clearBillsFromCloud(removedBills.map(b => b.id));
    }
  };

  // Handlers for Meter update
  const handleUpdateRoomMeters = (
    roomId: string,
    newWater: number,
    newElec: number,
    prevWater?: number,
    prevElec?: number,
    meterImages?: {
      prevElecMeterImage?: string | null;
      currElecMeterImage?: string | null;
    }
  ) => {
    const updated = latestStateRef.current.rooms.map(r => {
      if (r.id === roomId) {
        const nextPrevElecImage =
          meterImages && 'prevElecMeterImage' in meterImages
            ? meterImages.prevElecMeterImage || undefined
            : r.prevElecMeterImage;
        const nextCurrElecImage =
          meterImages && 'currElecMeterImage' in meterImages
            ? meterImages.currElecMeterImage || undefined
            : r.currElecMeterImage;
        return {
          ...r,
          previousWaterMeter: prevWater !== undefined ? prevWater : r.currentWaterMeter,
          currentWaterMeter: newWater,
          previousElecMeter: prevElec !== undefined ? prevElec : r.currentElecMeter,
          currentElecMeter: newElec,
          prevElecMeterImage: nextPrevElecImage,
          currElecMeterImage: nextCurrElecImage,
          meterLastUpdated: new Date().toISOString().split('T')[0],
        };
      }
      return r;
    });
    const changedRoom = updated.find(r => r.id === roomId);
    commitLocalMutation({ rooms: updated }, [{ action: 'ROOMS_UPDATE', data: updated }]);
    if (changedRoom) saveRoomsToCloud([changedRoom]);
  };

  // Handlers for Bills
  const handleGenerateBill = (newBill: UtilityBill) => {
    const currBills = latestStateRef.current.bills;
    const existingIdx = currBills.findIndex(b => b.id === newBill.id);
    let updated: UtilityBill[];
    if (existingIdx >= 0) {
      updated = [...currBills];
      updated[existingIdx] = newBill;
    } else {
      updated = [newBill, ...currBills];
    }
    commitLocalMutation({ bills: updated }, [{ action: 'BILLS_UPDATE', data: updated }]);
    saveBillsToCloud([newBill]);
  };

  const handleDeleteBill = (billId: string) => {
    const updated = latestStateRef.current.bills.filter(b => b.id !== billId);
    commitLocalMutation({ bills: updated }, [{ action: 'BILLS_UPDATE', data: updated }]);
    deleteBillFromCloud(billId);
  };

  const handleClearBills = () => {
    const deletedIds = latestStateRef.current.bills.map(b => b.id);
    commitLocalMutation({ bills: [] }, [{ action: 'BILLS_UPDATE', data: [] }]);
    clearBillsFromCloud(deletedIds);
  };

  const handleResetMeters = () => {
    const updated = latestStateRef.current.rooms.map(r => ({
      ...r,
      previousWaterMeter: 0,
      currentWaterMeter: 0,
      previousElecMeter: 0,
      currentElecMeter: 0,
      prevElecMeterImage: undefined,
      currElecMeterImage: undefined,
    }));
    commitLocalMutation({ rooms: updated }, [{ action: 'ROOMS_UPDATE', data: updated }]);
    saveRoomsToCloud(updated);
  };

  const handleUpdateProperty = async (newProp: PropertyProfile) => {
    commitLocalMutation({ property: newProp }, [{ action: 'PROPERTY_UPDATE', data: newProp }]);
    await savePropertyToCloud(newProp);
  };

  const handleUpdateUtilityConfig = async (newConfig: UtilityRateConfig) => {
    commitLocalMutation({ utilityConfig: newConfig }, [{ action: 'CONFIG_UPDATE', data: newConfig }]);
    await saveUtilityConfigToCloud(newConfig);
  };

  const handleResetDemoData = () => {
    const demoSnapshot = {
      property: INITIAL_PROPERTY_PROFILE,
      utilityConfig: INITIAL_UTILITY_CONFIG,
      rooms: INITIAL_ROOMS,
      tenants: INITIAL_TENANTS,
      bookings: INITIAL_BOOKINGS,
      bills: INITIAL_BILLS,
    };
    commitLocalMutation(demoSnapshot, [{ action: 'FULL_SYNC', data: demoSnapshot }]);
    syncAllToSupabase(demoSnapshot);
  };

  const handleUpdateBillStatus = (billId: string, status: 'paid' | 'unpaid' | 'partial') => {
    const updated = latestStateRef.current.bills.map(b => b.id === billId ? { 
      ...b, 
      paymentStatus: status,
      paidAmount: status === 'paid' ? b.grandTotal : (status === 'unpaid' ? 0 : b.paidAmount),
      remainingBalance: status === 'paid' ? 0 : (status === 'unpaid' ? b.grandTotal : b.remainingBalance),
      paidDate: status === 'paid' ? new Date().toISOString().replace('T', ' ').slice(0, 16) : undefined 
    } : b);

    const changedBill = updated.find(b => b.id === billId);
    commitLocalMutation({ bills: updated }, [{ action: 'BILLS_UPDATE', data: updated }]);
    if (changedBill) saveBillsToCloud([changedBill]);

    if (selectedBillForInvoice && selectedBillForInvoice.id === billId) {
      setSelectedBillForInvoice(changedBill || null);
    }
  };

  const handleUpdateBillPayment = (
    billId: string,
    paymentData: {
      paymentStatus: 'paid' | 'unpaid' | 'overdue' | 'partial';
      paidAmount?: number;
      remainingBalance?: number;
      paidDate?: string;
      paidMethod?: string;
      slipImage?: string;
      slipDate?: string;
      slipReference?: string;
      note?: string;
    }
  ) => {
    const updated = latestStateRef.current.bills.map(b => {
      if (b.id !== billId) return b;
      return {
        ...b,
        ...paymentData,
      };
    });

    const changedBill = updated.find(b => b.id === billId);
    commitLocalMutation({ bills: updated }, [{ action: 'BILLS_UPDATE', data: updated }]);
    if (changedBill) saveBillsToCloud([changedBill]);

    if (selectedBillForInvoice && selectedBillForInvoice.id === billId) {
      setSelectedBillForInvoice(prev => prev ? { ...prev, ...paymentData } : null);
    }
  };

  const handleBatchUpdateBillDates = (
    items: Array<{ billId: string; dueDate?: string; billingDate?: string; paidDate?: string }>
  ) => {
    if (!items || items.length === 0) return;
    const itemMap = new Map(items.map((item) => [item.billId, item]));
    const changedBills: UtilityBill[] = [];

    const updated = latestStateRef.current.bills.map((b) => {
      const patch = itemMap.get(b.id);
      if (!patch) return b;
      const nextBill: UtilityBill = {
        ...b,
        ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate } : {}),
        ...(patch.billingDate !== undefined ? { billingDate: patch.billingDate } : {}),
        ...(patch.paidDate !== undefined ? { paidDate: patch.paidDate } : {}),
      };
      changedBills.push(nextBill);
      return nextBill;
    });

    if (changedBills.length === 0) return;
    commitLocalMutation({ bills: updated }, [{ action: 'BILLS_UPDATE', data: updated }]);
    saveBillsToCloud(changedBills);

    if (selectedBillForInvoice && itemMap.has(selectedBillForInvoice.id)) {
      const updatedSelected = changedBills.find((b) => b.id === selectedBillForInvoice.id);
      if (updatedSelected) {
        setSelectedBillForInvoice(updatedSelected);
      }
    }
  };

  const handleUpdateBillMeterReadings = (
    billId: string,
    readings: { prevElecMeter: number; currElecMeter: number }
  ) => {
    const prevElec = Number(readings.prevElecMeter);
    const currElec = Number(readings.currElecMeter);
    if (!Number.isFinite(prevElec) || !Number.isFinite(currElec) || prevElec < 0 || currElec < 0) {
      return;
    }

    const targetBill = latestStateRef.current.bills.find((b) => b.id === billId);
    if (!targetBill) return;

    const elecUnits = Math.max(0, currElec - prevElec);
    const elecRate = Number(targetBill.elecRate) || 0;
    const elecAmount = elecUnits * elecRate;
    const subtotal =
      (Number(targetBill.roomRentAmount) || 0) +
      (Number(targetBill.waterAmount) || 0) +
      elecAmount +
      (Number(targetBill.commonFee) || 0) +
      (Number(targetBill.internetFee) || 0) +
      (Number(targetBill.parkingFee) || 0) +
      (Number(targetBill.trashFee) || 0) +
      (Number(targetBill.otherFees) || 0);
    const grandTotal = Math.max(0, subtotal - (Number(targetBill.discount) || 0));
    const remainingBalance =
      targetBill.paidAmount !== undefined
        ? Math.max(0, grandTotal - targetBill.paidAmount)
        : targetBill.paymentStatus === 'paid'
          ? 0
          : grandTotal;

    const updatedBills = latestStateRef.current.bills.map((b) =>
      b.id === billId
        ? {
            ...b,
            prevElecMeter: prevElec,
            currElecMeter: currElec,
            elecUnits,
            elecAmount,
            subtotal,
            grandTotal,
            remainingBalance,
          }
        : b
    );

    // Check if this is the newest bill for the room so the room meter readings stay synced
    const sameRoomBills = updatedBills.filter(
      (b) => b.roomId === targetBill.roomId || b.roomNumber === targetBill.roomNumber
    );
    const getBillSortKey = (b: UtilityBill) => {
      const m = /^bill-(\d+)/.exec(b.id);
      const idTs = m ? Number(m[1]) : 0;
      const dateTs = b.billingDate ? new Date(b.billingDate).getTime() || 0 : 0;
      return { month: b.monthYear || '', dateTs, idTs };
    };
    const latestRoomBill = [...sameRoomBills].sort((a, b) => {
      const ka = getBillSortKey(a);
      const kb = getBillSortKey(b);
      if (kb.month !== ka.month) return kb.month.localeCompare(ka.month);
      if (kb.dateTs !== ka.dateTs) return kb.dateTs - ka.dateTs;
      return kb.idTs - ka.idTs;
    })[0];

    const changedRooms: Room[] = [];
    const updatedRooms =
      latestRoomBill && latestRoomBill.id === billId
        ? latestStateRef.current.rooms.map((r) => {
            if (r.id === targetBill.roomId || r.number === targetBill.roomNumber) {
              const nextR = {
                ...r,
                previousElecMeter: prevElec,
                currentElecMeter: currElec,
                meterLastUpdated: new Date().toISOString().split('T')[0],
              };
              changedRooms.push(nextR);
              return nextR;
            }
            return r;
          })
        : latestStateRef.current.rooms;

    const changedBill = updatedBills.find((b) => b.id === billId);
    commitLocalMutation(
      { bills: updatedBills, ...(changedRooms.length > 0 ? { rooms: updatedRooms } : {}) },
      [
        { action: 'BILLS_UPDATE', data: updatedBills },
        ...(changedRooms.length > 0 ? [{ action: 'ROOMS_UPDATE' as const, data: updatedRooms }] : []),
      ]
    );
    if (changedBill) saveBillsToCloud([changedBill]);
    if (changedRooms.length > 0) saveRoomsToCloud(changedRooms);

    if (selectedBillForInvoice && selectedBillForInvoice.id === billId && changedBill) {
      setSelectedBillForInvoice(changedBill);
    }
  };

  const handleUpdateBillContract = (billId: string, contract: LeaseContract) => {
    const updated = latestStateRef.current.bills.map(b => {
      if (b.id !== billId) return b;
      return {
        ...b,
        attachedContract: contract,
      };
    });

    const changedBill = updated.find(b => b.id === billId);
    commitLocalMutation({ bills: updated }, [{ action: 'BILLS_UPDATE', data: updated }]);
    if (changedBill) saveBillsToCloud([changedBill]);

    if (selectedBillForInvoice && selectedBillForInvoice.id === billId) {
      setSelectedBillForInvoice(prev => prev ? { ...prev, attachedContract: contract } : null);
    }
  };

  const handleUpdateBillMeterImages = (
    billId: string,
    images: { prevElecMeterImage?: string | null; currElecMeterImage?: string | null }
  ) => {
    const targetBill = latestStateRef.current.bills.find(b => b.id === billId);
    if (!targetBill) return;

    const nextPrevImg =
      'prevElecMeterImage' in images ? images.prevElecMeterImage || undefined : targetBill.prevElecMeterImage;
    const nextCurrImg =
      'currElecMeterImage' in images ? images.currElecMeterImage || undefined : targetBill.currElecMeterImage;

    const updatedBills = latestStateRef.current.bills.map(b =>
      b.id === billId
        ? {
            ...b,
            prevElecMeterImage: nextPrevImg,
            currElecMeterImage: nextCurrImg,
          }
        : b
    );

    const changedRooms: Room[] = [];
    const updatedRooms = latestStateRef.current.rooms.map(r => {
      if (r.id === targetBill.roomId || r.number === targetBill.roomNumber) {
        const nextR = {
          ...r,
          prevElecMeterImage: nextPrevImg,
          currElecMeterImage: nextCurrImg,
        };
        changedRooms.push(nextR);
        return nextR;
      }
      return r;
    });

    const changedBill = updatedBills.find(b => b.id === billId);
    commitLocalMutation(
      { bills: updatedBills, rooms: updatedRooms },
      [
        { action: 'BILLS_UPDATE', data: updatedBills },
        { action: 'ROOMS_UPDATE', data: updatedRooms },
      ]
    );
    if (changedBill) saveBillsToCloud([changedBill]);
    if (changedRooms.length > 0) saveRoomsToCloud(changedRooms);

    if (selectedBillForInvoice && selectedBillForInvoice.id === billId) {
      setSelectedBillForInvoice(prev =>
        prev
          ? {
              ...prev,
              prevElecMeterImage: nextPrevImg,
              currElecMeterImage: nextCurrImg,
            }
          : null
      );
    }
  };

  const handleOpenInvoiceModal = (bill: UtilityBill) => {
    setSelectedBillForInvoice(bill);
    setIsInvoiceModalOpen(true);
  };

  // Handlers for Bookings & Tenants (atomic update across bookings, tenants, and rooms)
  const handleAddBooking = (newBooking: Booking) => {
    const curr = latestStateRef.current;
    const updatedBookings = [newBooking, ...curr.bookings];

    if (newBooking.rentalType === 'monthly') {
      const newTenant: Tenant = {
        id: `t-${Date.now()}`,
        name: newBooking.guestName,
        phone: newBooking.phone,
        email: newBooking.email,
        idCard: '1-1002-XXXXX-XX-X',
        roomNumber: newBooking.roomNumber,
        roomId: newBooking.roomId,
        rentalType: 'monthly',
        startDate: newBooking.checkInDate,
        endDate: newBooking.checkOutDate,
        depositAmount: newBooking.deposit,
        monthlyRent: newBooking.roomRateTotal,
        emergencyContact: 'ติดต่อฉุกเฉิน',
        emergencyPhone: newBooking.phone,
        status: 'active',
      };
      const updatedTenants = [newTenant, ...curr.tenants];
      const updatedRooms = curr.rooms.map(r => r.id === newBooking.roomId ? {
        ...r,
        status: 'occupied' as RoomStatus,
        currentTenant: {
          id: newTenant.id,
          name: newTenant.name,
          phone: newTenant.phone,
          rentalType: 'monthly' as const,
          startDate: newTenant.startDate,
          endDate: newTenant.endDate,
        }
      } : r);
      const changedRoom = updatedRooms.find(r => r.id === newBooking.roomId);

      commitLocalMutation(
        { bookings: updatedBookings, tenants: updatedTenants, rooms: updatedRooms },
        [
          { action: 'BOOKINGS_UPDATE', data: updatedBookings },
          { action: 'TENANTS_UPDATE', data: updatedTenants },
          { action: 'ROOMS_UPDATE', data: updatedRooms },
        ]
      );
      saveBookingsToCloud([newBooking]);
      saveTenantsToCloud([newTenant]);
      if (changedRoom) saveRoomsToCloud([changedRoom]);
    } else {
      const updatedRooms = curr.rooms.map(r => r.id === newBooking.roomId ? {
        ...r,
        status: 'reserved' as RoomStatus,
      } : r);
      const changedRoom = updatedRooms.find(r => r.id === newBooking.roomId);

      commitLocalMutation(
        { bookings: updatedBookings, rooms: updatedRooms },
        [
          { action: 'BOOKINGS_UPDATE', data: updatedBookings },
          { action: 'ROOMS_UPDATE', data: updatedRooms },
        ]
      );
      saveBookingsToCloud([newBooking]);
      if (changedRoom) saveRoomsToCloud([changedRoom]);
    }
  };

  const handleDeleteBooking = (bookingId: string) => {
    const curr = latestStateRef.current;
    const bookingToDelete = curr.bookings.find(b => b.id === bookingId);
    const updated = curr.bookings.filter(b => b.id !== bookingId);

    let updatedRooms = curr.rooms;
    let changedRoom: Room | undefined;
    if (bookingToDelete?.roomId) {
      const remainingForRoom = updated.filter(b => b.roomId === bookingToDelete.roomId);
      if (remainingForRoom.length === 0) {
        const roomObj = curr.rooms.find(r => r.id === bookingToDelete.roomId);
        if (roomObj && roomObj.status === 'reserved') {
          updatedRooms = curr.rooms.map(r => r.id === bookingToDelete.roomId ? { ...r, status: 'available' as RoomStatus } : r);
          changedRoom = updatedRooms.find(r => r.id === bookingToDelete.roomId);
        }
      }
    }

    commitLocalMutation(
      { bookings: updated, ...(changedRoom ? { rooms: updatedRooms } : {}) },
      [
        { action: 'BOOKINGS_UPDATE', data: updated },
        ...(changedRoom ? [{ action: 'ROOMS_UPDATE' as const, data: updatedRooms }] : []),
      ]
    );
    deleteBookingFromCloud(bookingId);
    if (changedRoom) {
      saveRoomsToCloud([changedRoom]);
    }
  };

  const handleClearBookings = (mode: 'all' | 'paid_cancelled') => {
    const currBookings = latestStateRef.current.bookings;
    let updated: Booking[];
    let deletedIds: string[] = [];
    if (mode === 'all') {
      deletedIds = currBookings.map(b => b.id);
      updated = [];
    } else {
      deletedIds = currBookings.filter(b => b.paymentStatus !== 'pending').map(b => b.id);
      updated = currBookings.filter(b => b.paymentStatus === 'pending');
    }

    commitLocalMutation({ bookings: updated }, [{ action: 'BOOKINGS_UPDATE', data: updated }]);
    clearBookingsFromCloud(deletedIds);
  };

  const handleDeleteTenant = (tenantId: string, roomId: string) => {
    const curr = latestStateRef.current;
    const updatedTenants = curr.tenants.filter(t => t.id !== tenantId);
    const updatedRooms = curr.rooms.map(r => r.id === roomId ? {
      ...r,
      status: 'available' as RoomStatus,
      currentTenant: undefined,
    } : r);
    const changedRoom = updatedRooms.find(r => r.id === roomId);

    commitLocalMutation(
      { tenants: updatedTenants, rooms: updatedRooms },
      [
        { action: 'TENANTS_UPDATE', data: updatedTenants },
        { action: 'ROOMS_UPDATE', data: updatedRooms },
      ]
    );
    deleteTenantFromCloud(tenantId);
    if (changedRoom) saveRoomsToCloud([changedRoom]);
  };

  const handleCheckOutTenant = (tenantId: string, roomId: string) => {
    const curr = latestStateRef.current;
    const updatedTenants = curr.tenants.filter(t => t.id !== tenantId);
    const updatedRooms = curr.rooms.map(r => r.id === roomId ? {
      ...r,
      status: 'cleaning' as RoomStatus,
      currentTenant: undefined,
    } : r);
    const changedRoom = updatedRooms.find(r => r.id === roomId);

    commitLocalMutation(
      { tenants: updatedTenants, rooms: updatedRooms },
      [
        { action: 'TENANTS_UPDATE', data: updatedTenants },
        { action: 'ROOMS_UPDATE', data: updatedRooms },
      ]
    );
    deleteTenantFromCloud(tenantId);
    if (changedRoom) saveRoomsToCloud([changedRoom]);
  };

  const handleUpdateBookingStatus = (bookingId: string, status: 'paid' | 'pending' | 'cancelled') => {
    const updated = latestStateRef.current.bookings.map(b => b.id === bookingId ? { ...b, paymentStatus: status } : b);
    const changedBooking = updated.find(b => b.id === bookingId);
    commitLocalMutation({ bookings: updated }, [{ action: 'BOOKINGS_UPDATE', data: updated }]);
    if (changedBooking) saveBookingsToCloud([changedBooking]);
  };

  const handleExtendBooking = (
    bookingId: string,
    newTotalUnits: number,
    options?: {
      addedAmount?: number;
      paymentStatus?: 'paid' | 'pending';
    }
  ) => {
    if (!newTotalUnits || newTotalUnits <= 0) return;
    const curr = latestStateRef.current;
    const targetBooking = curr.bookings.find(b => b.id === bookingId);
    if (!targetBooking) return;

    const newCheckOutDate = targetBooking.rentalType === 'monthly'
      ? addMonthsToDate(targetBooking.checkInDate, newTotalUnits)
      : addDaysToDate(targetBooking.checkInDate, newTotalUnits);

    const amountDelta = options?.addedAmount !== undefined ? options.addedAmount : 0;
    const nextStatus = options?.paymentStatus ?? targetBooking.paymentStatus;

    const updatedBookings = curr.bookings.map(b => {
      if (b.id !== bookingId) return b;
      return {
        ...b,
        checkOutDate: newCheckOutDate,
        durationUnits: newTotalUnits,
        roomRateTotal: Math.max(0, (b.roomRateTotal || 0) + amountDelta),
        totalAmount: Math.max(0, (b.totalAmount || 0) + amountDelta),
        paymentStatus: nextStatus,
      };
    });
    const changedBooking = updatedBookings.find(b => b.id === bookingId);

    let updatedTenants = curr.tenants;
    let changedTenant: Tenant | undefined;
    let updatedRooms = curr.rooms;
    let changedRoom: Room | undefined;

    if (targetBooking.rentalType === 'monthly') {
      const matchedTenant = curr.tenants.find(
        t =>
          t.status !== 'checked_out' &&
          (t.roomId === targetBooking.roomId || t.roomNumber === targetBooking.roomNumber)
      ) || curr.tenants.find(
        t => t.name === targetBooking.guestName && t.phone === targetBooking.phone && t.status !== 'checked_out'
      );

      if (matchedTenant) {
        updatedTenants = curr.tenants.map(t =>
          t.id === matchedTenant.id
            ? { ...t, endDate: newCheckOutDate, status: 'active' as const }
            : t
        );
        changedTenant = updatedTenants.find(t => t.id === matchedTenant.id);
      }

      updatedRooms = curr.rooms.map(r => {
        if ((r.id === targetBooking.roomId || r.number === targetBooking.roomNumber) && r.currentTenant) {
          const nextR = {
            ...r,
            currentTenant: {
              ...r.currentTenant,
              endDate: newCheckOutDate,
            },
          };
          changedRoom = nextR;
          return nextR;
        }
        return r;
      });
    }

    const broadcasts: Array<{ action: RealtimeSyncPayload['action']; data: any }> = [
      { action: 'BOOKINGS_UPDATE', data: updatedBookings },
    ];
    if (changedTenant) broadcasts.push({ action: 'TENANTS_UPDATE', data: updatedTenants });
    if (changedRoom) broadcasts.push({ action: 'ROOMS_UPDATE', data: updatedRooms });

    commitLocalMutation(
      {
        bookings: updatedBookings,
        ...(changedTenant ? { tenants: updatedTenants } : {}),
        ...(changedRoom ? { rooms: updatedRooms } : {}),
      },
      broadcasts
    );

    if (changedBooking) saveBookingsToCloud([changedBooking]);
    if (changedTenant) saveTenantsToCloud([changedTenant]);
    if (changedRoom) saveRoomsToCloud([changedRoom]);
  };

  const handleExtendTenant = (
    tenantId: string,
    newTotalMonths: number,
    options?: {
      addedAmount?: number;
      paymentStatus?: 'paid' | 'pending';
    }
  ) => {
    if (!newTotalMonths || newTotalMonths <= 0) return;
    const curr = latestStateRef.current;
    const targetTenant = curr.tenants.find(t => t.id === tenantId);
    if (!targetTenant) return;

    const newEndDate = addMonthsToDate(targetTenant.startDate, newTotalMonths);
    const amountDelta = options?.addedAmount !== undefined ? options.addedAmount : 0;

    const updatedTenants = curr.tenants.map(t =>
      t.id === tenantId
        ? { ...t, endDate: newEndDate, status: 'active' as const }
        : t
    );
    const changedTenant = updatedTenants.find(t => t.id === tenantId);

    let changedRoom: Room | undefined;
    const updatedRooms = curr.rooms.map(r => {
      if ((r.id === targetTenant.roomId || r.number === targetTenant.roomNumber) && r.currentTenant) {
        const nextR = {
          ...r,
          currentTenant: {
            ...r.currentTenant,
            endDate: newEndDate,
          },
        };
        changedRoom = nextR;
        return nextR;
      }
      return r;
    });

    const matchedBooking = curr.bookings.find(
      b =>
        b.rentalType === 'monthly' &&
        b.paymentStatus !== 'cancelled' &&
        (b.roomId === targetTenant.roomId || b.roomNumber === targetTenant.roomNumber)
    );

    let updatedBookings = curr.bookings;
    let changedBooking: Booking | undefined;
    if (matchedBooking) {
      const nextStatus = options?.paymentStatus ?? matchedBooking.paymentStatus;
      updatedBookings = curr.bookings.map(b =>
        b.id === matchedBooking.id
          ? {
              ...b,
              checkOutDate: newEndDate,
              durationUnits: newTotalMonths,
              roomRateTotal: Math.max(0, (b.roomRateTotal || 0) + amountDelta),
              totalAmount: Math.max(0, (b.totalAmount || 0) + amountDelta),
              paymentStatus: nextStatus,
            }
          : b
      );
      changedBooking = updatedBookings.find(b => b.id === matchedBooking.id);
    }

    const broadcasts: Array<{ action: RealtimeSyncPayload['action']; data: any }> = [
      { action: 'TENANTS_UPDATE', data: updatedTenants },
    ];
    if (changedRoom) broadcasts.push({ action: 'ROOMS_UPDATE', data: updatedRooms });
    if (changedBooking) broadcasts.push({ action: 'BOOKINGS_UPDATE', data: updatedBookings });

    commitLocalMutation(
      {
        tenants: updatedTenants,
        ...(changedRoom ? { rooms: updatedRooms } : {}),
        ...(changedBooking ? { bookings: updatedBookings } : {}),
      },
      broadcasts
    );

    if (changedTenant) saveTenantsToCloud([changedTenant]);
    if (changedRoom) saveRoomsToCloud([changedRoom]);
    if (changedBooking) saveBookingsToCloud([changedBooking]);
  };

  const handleUpdateBookingAmount = (
    bookingId: string,
    newTotalAmount: number,
    paymentMethod?: Booking['paymentMethod']
  ) => {
    const curr = latestStateRef.current;
    const targetBooking = curr.bookings.find(b => b.id === bookingId);
    if (!targetBooking) return;

    const safeAmount = Math.max(0, Number(newTotalAmount) || 0);
    const deposit = targetBooking.deposit || 0;
    const nextRoomRateTotal = safeAmount >= deposit ? safeAmount - deposit : safeAmount;

    const updatedBookings = curr.bookings.map(b => {
      if (b.id !== bookingId) return b;
      return {
        ...b,
        totalAmount: safeAmount,
        roomRateTotal: nextRoomRateTotal,
        ...(paymentMethod ? { paymentMethod } : {}),
      };
    });
    const changedBooking = updatedBookings.find(b => b.id === bookingId);

    // If this is the active monthly booking for an occupied room/tenant, also sync room monthlyRate, tenant monthlyRent & unpaid bills
    let updatedRooms = curr.rooms;
    let changedRoom: Room | undefined;
    let updatedTenants = curr.tenants;
    const changedTenants: Tenant[] = [];
    let updatedBills = curr.bills;
    let changedBills: UtilityBill[] = [];

    if (targetBooking.rentalType === 'monthly' && targetBooking.paymentStatus !== 'cancelled' && nextRoomRateTotal > 0) {
      const matchedRoom = curr.rooms.find(
        r => r.id === targetBooking.roomId || r.number === targetBooking.roomNumber
      );
      const latestActiveBookingForRoom = curr.bookings.find(
        b =>
          b.rentalType === 'monthly' &&
          b.paymentStatus !== 'cancelled' &&
          (b.roomId === targetBooking.roomId || b.roomNumber === targetBooking.roomNumber)
      );
      const isCurrentActiveBooking = !latestActiveBookingForRoom || latestActiveBookingForRoom.id === bookingId;

      if (matchedRoom && isCurrentActiveBooking) {
        if (matchedRoom.monthlyRate !== nextRoomRateTotal) {
          updatedRooms = curr.rooms.map(r =>
            r.id === matchedRoom.id ? { ...r, monthlyRate: nextRoomRateTotal } : r
          );
          changedRoom = updatedRooms.find(r => r.id === matchedRoom.id);
        }

        updatedTenants = curr.tenants.map(t => {
          if (
            t.status !== 'checked_out' &&
            (t.roomId === matchedRoom.id || t.roomNumber === matchedRoom.number)
          ) {
            if (t.monthlyRent !== nextRoomRateTotal) {
              const nextT = { ...t, monthlyRent: nextRoomRateTotal };
              changedTenants.push(nextT);
              return nextT;
            }
          }
          return t;
        });

        const syncedBills = syncUnpaidBillsForRoomRent(curr.bills, matchedRoom, nextRoomRateTotal);
        updatedBills = syncedBills.updatedBills;
        changedBills = syncedBills.changedBills;
      }
    }

    const partial: Partial<typeof latestStateRef.current> = { bookings: updatedBookings };
    const broadcasts: Array<{ action: RealtimeSyncPayload['action']; data: any }> = [
      { action: 'BOOKINGS_UPDATE', data: updatedBookings },
    ];
    if (changedRoom) {
      partial.rooms = updatedRooms;
      broadcasts.push({ action: 'ROOMS_UPDATE', data: updatedRooms });
    }
    if (changedTenants.length > 0) {
      partial.tenants = updatedTenants;
      broadcasts.push({ action: 'TENANTS_UPDATE', data: updatedTenants });
    }
    if (changedBills.length > 0) {
      partial.bills = updatedBills;
      broadcasts.push({ action: 'BILLS_UPDATE', data: updatedBills });
    }

    commitLocalMutation(partial, broadcasts);
    if (changedBooking) void trackCloudWrite(() => saveBookingsToCloud([changedBooking]));
    if (changedRoom) void trackCloudWrite(() => saveRoomsToCloud([changedRoom!]));
    if (changedTenants.length > 0) void trackCloudWrite(() => saveTenantsToCloud(changedTenants));
    if (changedBills.length > 0) void trackCloudWrite(() => saveBillsToCloud(changedBills));
  };

  const handleCloudDataSynced = (data: {
    property?: PropertyProfile;
    utilityConfig?: UtilityRateConfig;
    rooms?: Room[];
    tenants?: Tenant[];
    bookings?: Booking[];
    bills?: UtilityBill[];
  }) => {
    applyRemoteState(data);
    persistToServer(latestStateRef.current, { mirrorOnly: true });
  };

  const pendingBillsCount = bills.filter(b => b.paymentStatus === 'unpaid').length;

  return (
    <MotionConfig reducedMotion="user">
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col font-['Prompt',sans-serif]">
      {/* Top Main Navigation */}
      <Navbar
        currentMode={currentMode}
        onToggleMode={setCurrentMode}
        adminTab={adminTab}
        onSelectAdminTab={setAdminTab}
        property={property}
        pendingBillsCount={pendingBillsCount}
        isRealtimeConnected={isRealtimeConnected}
        isSupabaseConfigured={isSupabaseConfigured()}
      />

      {/* Sync Status Toast Alert */}
      {syncToastMessage && (
        <div className="fixed bottom-6 right-6 z-50 max-w-md bg-slate-900 text-white border border-emerald-500/50 p-4 rounded-2xl shadow-2xl flex items-center gap-3 animate-in fade-in slide-in-from-bottom-5 duration-300">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div className="flex-1 text-xs">
            <p className="font-bold text-emerald-300">การเชื่อมต่อเรียลไทม์</p>
            <p className="text-slate-200 mt-0.5">{syncToastMessage}</p>
          </div>
          <button
            type="button"
            onClick={() => setSyncToastMessage(null)}
            className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Container Body */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        <Suspense fallback={<div className="py-16 text-center text-xs text-slate-400">กำลังโหลด...</div>}>
          {currentMode === 'client' ? (
            <ClientBookingView
              rooms={rooms}
              bookings={bookings}
              tenants={tenants}
              property={property}
              onCompleteBooking={handleAddBooking}
            />
          ) : (
            <div>
              {adminTab === 'dashboard' && (
                <AdminDashboard
                  rooms={rooms}
                  bookings={bookings}
                  bills={bills}
                  tenants={tenants}
                  property={property}
                  onNavigateTab={setAdminTab}
                  onSelectRoom={(room) => {
                    setAdminTab('rooms');
                  }}
                  onOpenInvoiceModal={handleOpenInvoiceModal}
                  onUpdateBillStatus={handleUpdateBillStatus}
                  onBatchUpdateBillDates={handleBatchUpdateBillDates}
                  onNewBookingClick={() => setAdminTab('bookings')}
                  onUpdateRoomMonthlyRate={handleUpdateRoomMonthlyRate}
                  onRefreshData={handleRefreshAllData}
                />
              )}

              {adminTab === 'rooms' && (
                <RoomManagement
                  rooms={rooms}
                  tenants={tenants}
                  bookings={bookings}
                  onUpdateRoomStatus={handleUpdateRoomStatus}
                  onUpdateRoom={handleUpdateRoom}
                  onAddRoom={handleAddRoom}
                  onDeleteRoom={handleDeleteRoom}
                  onSelectRoomForBill={(room) => {
                    setAdminTab('utilities');
                  }}
                  bills={bills}
                  property={property}
                  onOpenInvoiceModal={handleOpenInvoiceModal}
                  onUpdateBillStatus={handleUpdateBillStatus}
                  onUpdateBillMeters={handleUpdateBillMeterReadings}
                  onUpdateBillMeterImages={handleUpdateBillMeterImages}
                  onDeleteBill={handleDeleteBill}
                />
              )}

              {adminTab === 'utilities' && (
                <UtilityCalculator
                  rooms={rooms}
                  tenants={tenants}
                  bookings={bookings}
                  utilityConfig={utilityConfig}
                  onUpdateUtilityConfig={handleUpdateUtilityConfig}
                  onUpdateRoomMeters={handleUpdateRoomMeters}
                  onUpdateRoomRate={handleUpdateRoomRate}
                  onGenerateBill={handleGenerateBill}
                  onDeleteBill={handleDeleteBill}
                  onOpenInvoiceModal={handleOpenInvoiceModal}
                  onUpdateBillStatus={handleUpdateBillStatus}
                  onBatchUpdateBillDates={handleBatchUpdateBillDates}
                  onUpdateBillMeters={handleUpdateBillMeterReadings}
                  onUpdateBillMeterImages={handleUpdateBillMeterImages}
                  existingBills={bills}
                  property={property}
                />
              )}

              {adminTab === 'bookings' && (
                <BookingTenantList
                  bookings={bookings}
                  tenants={tenants}
                  rooms={rooms}
                  property={property}
                  bills={bills}
                  onAddBooking={handleAddBooking}
                  onCheckOutTenant={handleCheckOutTenant}
                  onDeleteTenant={handleDeleteTenant}
                  onUpdateBookingStatus={handleUpdateBookingStatus}
                  onUpdateBookingAmount={handleUpdateBookingAmount}
                  onUpdateRoomMonthlyRate={handleUpdateRoomMonthlyRate}
                  onExtendBooking={handleExtendBooking}
                  onExtendTenant={handleExtendTenant}
                  onDeleteBooking={handleDeleteBooking}
                  onClearBookings={handleClearBookings}
                  onOpenInvoiceModal={handleOpenInvoiceModal}
                  onUpdateBillContract={handleUpdateBillContract}
                />
              )}

              {adminTab === 'settings' && (
                <AdminSettings
                  property={property}
                  utilityConfig={utilityConfig}
                  rooms={rooms}
                  tenants={tenants}
                  bookings={bookings}
                  bills={bills}
                  onUpdateProperty={handleUpdateProperty}
                  onUpdateUtilityConfig={handleUpdateUtilityConfig}
                  onClearBookings={() => handleClearBookings('all')}
                  onClearBills={handleClearBills}
                  onResetMeters={handleResetMeters}
                  onResetDemoData={handleResetDemoData}
                  onDataSyncedFromCloud={handleCloudDataSynced}
                  isRealtimeConnected={isRealtimeConnected}
                />
              )}
            </div>
          )}
        </Suspense>
      </main>

      {/* Official Invoice & Receipt Modal */}
      {isInvoiceModalOpen && (
        <Suspense fallback={null}>
          <InvoiceModal
            bill={selectedBillForInvoice}
            property={property}
            bills={bills}
            rooms={rooms}
            tenants={tenants}
            isOpen={isInvoiceModalOpen}
            onClose={() => {
              setIsInvoiceModalOpen(false);
              setSelectedBillForInvoice(null);
            }}
            onUpdateStatus={handleUpdateBillStatus}
            onUpdateBillPayment={handleUpdateBillPayment}
            onBatchUpdateBillDates={handleBatchUpdateBillDates}
            onUpdateBillContract={handleUpdateBillContract}
            onUpdateBillMeterImages={handleUpdateBillMeterImages}
          />
        </Suspense>
      )}

      {/* Footer */}
      <footer className="no-print bg-white border-t border-slate-200 py-6 text-center text-xs text-slate-500">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>
            {property.name} © 2026 • ระบบบริหารห้องพักรายวัน-รายเดือน & คิดค่าน้ำค่าไฟอัตโนมัติ
          </span>
          <span className="text-slate-400">
            โหมดปัจจุบัน: {currentMode === 'admin' ? '🛡️ แอดมินหลังบ้าน' : '🛎️ จองห้องพักสำหรับลูกค้า'}
          </span>
        </div>
      </footer>
    </div>
    </MotionConfig>
  );
}
