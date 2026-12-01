import React, { createContext, useCallback, useContext, useState, useEffect, useRef } from 'react';
import {
  ScreenId,
  Customer,
  CustomerProperty,
  Appointment,
  WorkRecord,
  Invoice,
  InvoiceLineItem,
  InvoiceTypeMode,
  SammelGroupMode,
  Inquiry,
  Offer,
  Order,
  Equipment,
  Material,
  PaymentItem,
  UsedMaterial,
  OfferItem,
  BusinessExpense,
  TaxSettings,
  DeletedTombstoneMap,
  EquipmentDynamicField,
  EquipmentImage,
  EquipmentDocument
} from '../types/index.ts';
import {
  resolveEquipmentDocuments,
  resolveEquipmentDynamicFields,
  resolveEquipmentImages,
  resolvePrimaryEquipmentPhoto,
  syncSpecsFromDynamicFields
} from '../utils/equipmentConfig.ts';
import {
  addDaysIso,
  buildLineItemsFromRecords,
  buildPaymentTermsClause,
  buildPersonalizedIntroText,
  buildSammelLineItemsFromRecords,
  computeNextCustomerNumber,
  computeNextInvoiceNumber,
  computeServicePeriod,
  getCustomerBillingRecipient,
  getTodayLocalIso,
  resolveCustomerNumber,
  sanitizeIntroTextSalutation
} from '../utils/invoicePdf.ts';
import {
  getNativeBackupMeta,
  isNativeAndroidApp,
  loadNativeStoreJson,
  registerNativeBackHandler,
  restoreNativeVerifiedBackup,
  runNativeVerifiedBackup,
  saveNativeStoreJson,
  subscribeNativeRemoteState,
  syncNativeCanGoBack
} from '../services/nativeBridge.ts';
import {
  consumeOAuthReturnScreen,
  isGoogleConnected
} from '../services/gmailService.ts';
import { buildLightWebBackupObject } from '../utils/backupZip.ts';
import {
  attachGoogleEventIdToNotes,
  cleanGoogleEventNotes,
  deleteAppointmentFromGoogleCalendar,
  extractGoogleEventId,
  fetchGoogleCalendarEvents,
  syncAppointmentToGoogleCalendar
} from '../services/googleCalendarService.ts';

// Re-export canonical data contracts (DATA-02, DATA-04, DATA-09, DATA-10, M11) directly from AppContext
export type {
  Customer,
  Order,
  WorkRecord,
  Material,
  UsedMaterial,
  CustomerProperty,
  Appointment,
  Invoice,
  InvoiceLineItem,
  PaymentItem,
  Inquiry,
  Offer,
  OfferItem,
  Equipment,
  BusinessExpense,
  TaxSettings,
  ScreenId
};

export type CustomerTab = 'objekte' | 'vorgaenge' | 'geld';

interface ReturnNavEntry {
  screen: ScreenId;
  customerId: string | null;
  customerTab: CustomerTab;
  customerWorkViewOpen?: boolean;
  customerTermineViewOpen?: boolean;
  invoiceId: string | null;
}

interface AppContextType {
  currentScreen: ScreenId;
  setCurrentScreen: (screen: ScreenId) => void;
  screenHistory: ScreenId[];
  canGoBack: boolean;
  canSystemGoBack: boolean;
  navigate: (screen: ScreenId) => void;
  switchMainTab: (screen: ScreenId) => void;
  goBack: () => void;
  triggerSystemBack: () => boolean;
  registerLocalBackLayer: (
    id: string,
    onBackRef: React.MutableRefObject<() => void>
  ) => () => void;

  // Selected contexts
  selectedCustomerId: string | null;
  setSelectedCustomerId: (id: string | null) => void;
  customerTab: CustomerTab;
  setCustomerTab: (tab: CustomerTab) => void;
  customerWorkViewOpen: boolean;
  setCustomerWorkViewOpen: (open: boolean) => void;
  customerTermineViewOpen: boolean;
  setCustomerTermineViewOpen: (open: boolean) => void;
  selectedPropertyId: string | null;
  setSelectedPropertyId: (id: string | null) => void;
  selectedInvoiceId: string | null;
  setSelectedInvoiceId: (id: string | null) => void;
  selectedWorkRecordId: string | null;
  setSelectedWorkRecordId: (id: string | null) => void;
  selectedEquipmentId: string | null;
  setSelectedEquipmentId: (id: string | null) => void;
  selectedMaterialId: string | null;
  setSelectedMaterialId: (id: string | null) => void;
  sendingInvoiceId: string | null;
  setSendingInvoiceId: (id: string | null) => void;
  preselectedWorkRecordIds: string[];
  setPreselectedWorkRecordIds: (ids: string[]) => void;
  prefilledWorkTitle: string | null;
  setPrefilledWorkTitle: (title: string | null) => void;
  selectedPlanungDate: string | null;
  setSelectedPlanungDate: (date: string | null) => void;

  // Modals & Panels
  isPlusMenuOpen: boolean;
  setIsPlusMenuOpen: (open: boolean) => void;
  isThreeDotsMenuOpen: boolean;
  setIsThreeDotsMenuOpen: (open: boolean) => void;
  isSearchOpen: boolean;
  setIsSearchOpen: (open: boolean) => void;
  activeModal: string | null;
  setActiveModal: (modal: string | null) => void;

  // Data
  customers: Customer[];
  properties: CustomerProperty[];
  appointments: Appointment[];
  workRecords: WorkRecord[];
  invoices: Invoice[];
  inquiries: Inquiry[];
  offers: Offer[];
  orders: Order[];
  equipments: Equipment[];
  materials: Material[];
  expenses: BusinessExpense[];
  taxSettings: TaxSettings;

  // Undo / confirmation notification state
  undoToast: {
    visible: boolean;
    message: string;
    actionLabel?: string;
    onUndo?: () => void;
  } | null;
  setUndoToast: React.Dispatch<React.SetStateAction<{
    visible: boolean;
    message: string;
    actionLabel?: string;
    onUndo?: () => void;
  } | null>>;

  // CRUD & Business operations
  addAppointment: (app: Partial<Appointment>) => Appointment;
  updateAppointment: (id: string, app: Partial<Appointment>) => void;
  deleteAppointment: (id: string) => void;

  addCustomer: (cust: Partial<Customer>) => Customer;
  updateCustomer: (id: string, cust: Partial<Customer>) => void;
  deleteCustomer: (id: string) => void;

  addProperty: (prop: Partial<CustomerProperty>) => CustomerProperty;
  updateProperty: (id: string, prop: Partial<CustomerProperty>) => void;
  deleteProperty: (id: string) => void;

  addWorkRecord: (work: Partial<WorkRecord>) => WorkRecord;
  updateWorkRecord: (id: string, work: Partial<WorkRecord>) => void;
  deleteWorkRecord: (id: string) => void;
  deleteWorkRecordsBatch: (ids: string[]) => void;
  toggleLcrWorkRecord: (id: string) => { success: boolean; reason?: string };
  setLcrWorkRecordsBatch: (ids: string[], lcrState: boolean) => number;

  createInvoiceFromRecords: (
    customerId: string,
    recordIds: string[],
    options?: {
      extraItems?: InvoiceLineItem[];
      customLineItems?: InvoiceLineItem[];
      issueDate?: string;
      dueDate?: string;
      servicePeriod?: string;
      invoiceNumber?: string;
      dueDays?: number;
      customerNumber?: string;
      paymentTermsText?: string;
      subjectText?: string;
      introText?: string;
      closingText?: string;
      taxNoteText?: string;
      footerGreetingText?: string;
      invoiceType?: InvoiceTypeMode;
      sammelGroupMode?: SammelGroupMode;
      hideSubObjectLocations?: boolean;
      isPauschal?: boolean;
      replaceInvoiceIds?: string[];
      paidInCash?: boolean;
      recipientName?: string;
      recipientAddition?: string;
      recipientStreet?: string;
      recipientZip?: string;
      recipientCity?: string;
      recipientCountry?: string;
      contactPerson?: string;
      referenceText?: string;
    }
  ) => Invoice;
  updateInvoice: (invoiceId: string, patch: Partial<Invoice>) => void;
  resetInvoiceToOpen: (invoiceId: string) => void;
  deleteInvoice: (invoiceId: string) => void;
  payInvoice: (invoiceId: string, customAmount?: number, customDate?: string) => void;
  updatePayment: (invoiceId: string, paymentId: string, patch: Partial<PaymentItem>) => void;
  deletePayment: (invoiceId: string, paymentId: string) => void;
  correctPayment: (invoiceId: string, paymentId: string, reason: string) => void;
  stornoInvoice: (invoiceId: string, reason: string) => Invoice;
  recordRefund: (invoiceId: string, amount: number, note: string) => void;

  addOrder: (order: Partial<Order>) => Order;
  updateOrder: (id: string, order: Partial<Order>) => void;
  updateOrdersStatusBatch: (ids: string[], status: Order['status']) => void;
  deleteOrder: (id: string) => void;
  deleteOrdersBatch: (ids: string[]) => void;
  deleteInquiry: (id: string) => void;
  deleteOffer: (id: string) => void;

  addEquipment: (eq: Partial<Equipment>) => Equipment;
  updateEquipment: (id: string, eq: Partial<Equipment>) => void;
  deleteEquipment: (id: string) => void;
  recordMaintenance: (
    equipmentId: string,
    plan: string,
    note: string,
    nextDate: string,
    performedDate?: string
  ) => void;
  addMaterial: (mat: Partial<Material>) => Material;
  updateMaterial: (id: string, mat: Partial<Material>) => void;
  deleteMaterial: (id: string) => void;

  // Gewinn- & Verlustrechnung / Pauschalierung
  addExpense: (exp: Omit<BusinessExpense, 'id'> & { id?: string }) => BusinessExpense;
  updateExpense: (id: string, patch: Partial<BusinessExpense>) => void;
  deleteExpense: (id: string) => void;
  updateTaxSettings: (patch: Partial<TaxSettings>) => void;

  // Backup & Restore
  lastBackupDate: string | null;
  performBackup: (forcePickTarget?: boolean) => Promise<boolean>;
  restoreBackup: (pickExternalFile?: boolean) => Promise<boolean>;
  importBackupData: (data: Record<string, unknown>, label?: string) => boolean;

  // Device orientation / Pixel frame toggle (for comfortable testing)
  pixelFrameEnabled: boolean;
  setPixelFrameEnabled: (enabled: boolean) => void;

  // Sync status & pending synchronization queue
  appSyncStatus: {
    pendingSyncCount: number;
    syncInFlight: boolean;
    online: boolean;
    revision: number;
    lastSyncAt: string | null;
    lastSyncError: string | null;
    lastActor: string | null;
    lastAndroidSyncAt: string | null;
  };
  flushPendingAppSync: () => Promise<void>;
  refreshFromServer: () => Promise<void>;

  // Google Kalender 2-Wege-Sync
  calendarSyncState: {
    syncing: boolean;
    connected: boolean;
    lastSyncedAt: string | null;
    error: string | null;
  };
  syncCalendarNow: (forceRefresh?: boolean) => Promise<void>;
}

const STORAGE_KEY = 'eisbaer_app_clean_v1';
const PENDING_SYNC_COUNT_KEY = `${STORAGE_KEY}_pending_sync_count`;
const LAST_KNOWN_REV_KEY = `${STORAGE_KEY}_last_known_rev`;
const LAST_SYNC_AT_KEY = `${STORAGE_KEY}_last_sync_at`;

function safeSetLocalStorage(key: string, value: string, fallbackLightValue?: () => string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    if (fallbackLightValue) {
      try {
        localStorage.setItem(key, fallbackLightValue());
      } catch {
        // Ignore browser localStorage quota exhaustion; NativeStoreManager & Cloud store full data
      }
    }
  }
}

const initialCustomers: Customer[] = [];
const initialProperties: CustomerProperty[] = [];
const initialAppointments: Appointment[] = [];
const initialWorkRecords: WorkRecord[] = [];
const initialInvoices: Invoice[] = [];
const initialEquipments: Equipment[] = [];
const initialMaterials: Material[] = [];
const initialInquiries: Inquiry[] = [];
const initialOffers: Offer[] = [];
const initialOrders: Order[] = [];
const initialExpenses: BusinessExpense[] = [];
const defaultTaxSettings: TaxSettings = {
  selected_year: 2026,
  preferred_method: 'auto_best',
  svs_paid: 0,
  workplace_allowance: 0,
  transit_ticket_full: 0,
  manual_extra_income: 0
};

const AppContext = createContext<AppContextType | null>(null);

export const AppProvider: React.FC<{
  children: React.ReactNode;
  ownerAuthenticated?: boolean;
}> = ({ children, ownerAuthenticated = true }) => {
  const [initialBootScreen] = useState<ScreenId>(() => {
    const returned = consumeOAuthReturnScreen();
    if (
      returned === 'M02_PLANUNG' ||
      returned === 'M13_EINSTELLUNGEN' ||
      returned === 'M04_ABRECHNUNG'
    ) {
      return returned;
    }
    return 'M01_HEUTE';
  });
  const [currentScreen, setCurrentScreen] = useState<ScreenId>(initialBootScreen);
  const [screenHistory, setScreenHistory] = useState<ScreenId[]>(
    initialBootScreen === 'M01_HEUTE' ? ['M01_HEUTE'] : ['M01_HEUTE', initialBootScreen]
  );
  const [returnStack, setReturnStack] = useState<ReturnNavEntry[]>([]);
  const [localBackLayers, setLocalBackLayers] = useState<
    Array<{ id: string; onBackRef: React.MutableRefObject<() => void> }>
  >([]);
  const [popStateTick, setPopStateTick] = useState(0);

  const registerLocalBackLayer = useCallback(
    (id: string, onBackRef: React.MutableRefObject<() => void>) => {
      setLocalBackLayers((prev) => [...prev.filter((item) => item.id !== id), { id, onBackRef }]);
      return () => {
        setLocalBackLayers((prev) => prev.filter((item) => item.id !== id));
      };
    },
    []
  );

  const [selectedCustomerId, setSelectedCustomerIdState] = useState<string | null>(null);
  const [customerTab, setCustomerTab] = useState<CustomerTab>('objekte');
  const [customerWorkViewOpen, setCustomerWorkViewOpen] = useState(false);
  const [customerTermineViewOpen, setCustomerTermineViewOpen] = useState(false);
  const [selectedPropertyId, setSelectedPropertyId] = useState<string | null>(null);

  const setSelectedCustomerId = (id: string | null) => {
    setCustomerTab('objekte');
    setCustomerWorkViewOpen(false);
    setCustomerTermineViewOpen(false);
    setSelectedCustomerIdState(id);
  };
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [selectedWorkRecordId, setSelectedWorkRecordId] = useState<string | null>(null);
  const [selectedEquipmentId, setSelectedEquipmentId] = useState<string | null>(null);
  const [selectedMaterialId, setSelectedMaterialId] = useState<string | null>(null);
  const [sendingInvoiceId, setSendingInvoiceId] = useState<string | null>(null);
  const [preselectedWorkRecordIds, setPreselectedWorkRecordIds] = useState<string[]>([]);
  const [prefilledWorkTitle, setPrefilledWorkTitle] = useState<string | null>(null);
  const [selectedPlanungDate, setSelectedPlanungDate] = useState<string | null>(null);

  const [isPlusMenuOpen, setIsPlusMenuOpen] = useState(false);
  const [isThreeDotsMenuOpen, setIsThreeDotsMenuOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [activeModal, setActiveModal] = useState<string | null>(null);

  const [pixelFrameEnabled, setPixelFrameEnabled] = useState(true);

  // Undo / confirmation Toast
  const [undoToast, setUndoToast] = useState<{
    visible: boolean;
    message: string;
    actionLabel?: string;
    onUndo?: () => void;
  } | null>(null);

  // Clear any previously saved active work session data (REQ: Timer & Arbeit starten entfernt)
  useEffect(() => {
    localStorage.removeItem(`${STORAGE_KEY}_active_session`);
    localStorage.removeItem('eisbaer_active_session');
    localStorage.removeItem('active_work_session');
  }, []);

  // Data states initialized from localStorage or defaults
  const [customers, setCustomers] = useState<Customer[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_KEY}_customers`);
    return saved ? JSON.parse(saved) : initialCustomers;
  });

  const [properties, setProperties] = useState<CustomerProperty[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_KEY}_properties`);
    return saved ? JSON.parse(saved) : initialProperties;
  });

  const [appointments, setAppointments] = useState<Appointment[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_KEY}_appointments`);
    return saved ? JSON.parse(saved) : initialAppointments;
  });

  const [workRecords, setWorkRecords] = useState<WorkRecord[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_KEY}_workRecords`);
    return saved ? JSON.parse(saved) : initialWorkRecords;
  });

  const [invoices, setInvoices] = useState<Invoice[]>(() => {
    try {
      const saved = localStorage.getItem(`${STORAGE_KEY}_invoices`);
      const parsed: Invoice[] = saved ? JSON.parse(saved) : initialInvoices;
      if (!Array.isArray(parsed)) return initialInvoices;
      const origIds = new Set(
        parsed.filter((inv) => inv && inv.id && !inv.is_storno).map((inv) => inv.id)
      );
      return parsed.filter(
        (inv) =>
          inv &&
          inv.id &&
          (!inv.is_storno || (inv.storno_reference_id && origIds.has(inv.storno_reference_id)))
      );
    } catch {
      return initialInvoices;
    }
  });

  const [equipments, setEquipments] = useState<Equipment[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_KEY}_equipments`);
    return saved ? JSON.parse(saved) : initialEquipments;
  });

  const [materials, setMaterials] = useState<Material[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_KEY}_materials`);
    return saved ? JSON.parse(saved) : initialMaterials;
  });

  const [inquiries, setInquiries] = useState<Inquiry[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_KEY}_inquiries`);
    return saved ? JSON.parse(saved) : initialInquiries;
  });

  const [offers, setOffers] = useState<Offer[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_KEY}_offers`);
    return saved ? JSON.parse(saved) : initialOffers;
  });

  const [orders, setOrders] = useState<Order[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_KEY}_orders`);
    return saved ? JSON.parse(saved) : initialOrders;
  });

  const [expenses, setExpenses] = useState<BusinessExpense[]>(() => {
    const saved = localStorage.getItem(`${STORAGE_KEY}_expenses`);
    return saved ? JSON.parse(saved) : initialExpenses;
  });

  const [taxSettings, setTaxSettings] = useState<TaxSettings>(() => {
    const saved = localStorage.getItem(`${STORAGE_KEY}_taxSettings`);
    return saved ? { ...defaultTaxSettings, ...JSON.parse(saved) } : defaultTaxSettings;
  });

  const [deletedIds, setDeletedIds] = useState<DeletedTombstoneMap>(() => {
    try {
      const saved = localStorage.getItem(`${STORAGE_KEY}_deletedIds`);
      if (!saved) return {};
      const parsed = JSON.parse(saved) as DeletedTombstoneMap;
      return Object.fromEntries(
        Object.entries(parsed || {}).filter(([k]) => !k.startsWith('invoices:'))
      );
    } catch {
      return {};
    }
  });

  const [lastBackupDate, setLastBackupDate] = useState<string | null>(() => {
    const nativeMeta = getNativeBackupMeta();
    if (nativeMeta?.lastBackupDate) return nativeMeta.lastBackupDate;
    return localStorage.getItem(`${STORAGE_KEY}_lastBackupDate`) || null;
  });

  // Sync to localStorage (quota-safe even with multiple high-res customer/equipment/property photos)
  useEffect(() => {
    safeSetLocalStorage(
      `${STORAGE_KEY}_customers`,
      JSON.stringify(customers),
      () => JSON.stringify(customers.map((c) => ({ ...c, photo: null })))
    );
  }, [customers]);

  useEffect(() => {
    safeSetLocalStorage(
      `${STORAGE_KEY}_properties`,
      JSON.stringify(properties),
      () => JSON.stringify(properties.map((p) => ({ ...p, photos: [] })))
    );
  }, [properties]);

  useEffect(() => {
    safeSetLocalStorage(`${STORAGE_KEY}_appointments`, JSON.stringify(appointments));
  }, [appointments]);

  useEffect(() => {
    safeSetLocalStorage(
      `${STORAGE_KEY}_workRecords`,
      JSON.stringify(workRecords),
      () => JSON.stringify(workRecords.map((w) => ({ ...w, photos: [] })))
    );
  }, [workRecords]);

  useEffect(() => {
    safeSetLocalStorage(`${STORAGE_KEY}_invoices`, JSON.stringify(invoices));
  }, [invoices]);

  useEffect(() => {
    safeSetLocalStorage(
      `${STORAGE_KEY}_equipments`,
      JSON.stringify(equipments),
      () =>
        JSON.stringify(
          equipments.map((e) => ({
            ...e,
            photo: null,
            images: [],
            documents: []
          }))
        )
    );
  }, [equipments]);

  useEffect(() => {
    safeSetLocalStorage(`${STORAGE_KEY}_materials`, JSON.stringify(materials));
  }, [materials]);

  useEffect(() => {
    safeSetLocalStorage(`${STORAGE_KEY}_inquiries`, JSON.stringify(inquiries));
  }, [inquiries]);

  useEffect(() => {
    safeSetLocalStorage(`${STORAGE_KEY}_offers`, JSON.stringify(offers));
  }, [offers]);

  useEffect(() => {
    safeSetLocalStorage(`${STORAGE_KEY}_orders`, JSON.stringify(orders));
  }, [orders]);

  useEffect(() => {
    safeSetLocalStorage(`${STORAGE_KEY}_expenses`, JSON.stringify(expenses));
  }, [expenses]);

  useEffect(() => {
    safeSetLocalStorage(`${STORAGE_KEY}_taxSettings`, JSON.stringify(taxSettings));
  }, [taxSettings]);

  useEffect(() => {
    safeSetLocalStorage(`${STORAGE_KEY}_deletedIds`, JSON.stringify(deletedIds));
  }, [deletedIds]);

  // Live Bidirectional Sync mit Backend (für vollen lesenden & schreibenden MCP / ChatGPT-Plugin Zugriff)
  const serverSyncInitializedRef = useRef(false);
  const lastKnownRevisionRef = useRef<number>(
    (() => {
      const saved = Number(localStorage.getItem(LAST_KNOWN_REV_KEY) || '0');
      return Number.isFinite(saved) && saved >= 0 ? saved : 0;
    })()
  );
  const lastSyncedSnapshotJsonRef = useRef<string>('');
  const lastTrackedMutationJsonRef = useRef<string>('');
  const pendingSyncCountRef = useRef<number>(
    (() => {
      const saved = Number(localStorage.getItem(PENDING_SYNC_COUNT_KEY) || '0');
      return Number.isFinite(saved) && saved > 0 ? saved : 0;
    })()
  );

  const [appSyncStatus, setAppSyncStatus] = useState<{
    pendingSyncCount: number;
    syncInFlight: boolean;
    online: boolean;
    revision: number;
    lastSyncAt: string | null;
    lastSyncError: string | null;
    lastActor: string | null;
    lastAndroidSyncAt: string | null;
  }>(() => ({
    pendingSyncCount: pendingSyncCountRef.current,
    syncInFlight: false,
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    revision: lastKnownRevisionRef.current,
    lastSyncAt: localStorage.getItem(LAST_SYNC_AT_KEY),
    lastSyncError: null,
    lastActor: null,
    lastAndroidSyncAt: null
  }));

  const updateSyncMeta = useCallback(
    (patch: {
      pendingSyncCount?: number;
      syncInFlight?: boolean;
      online?: boolean;
      revision?: number;
      lastSyncAt?: string | null;
      lastSyncError?: string | null;
      lastActor?: string | null;
      lastAndroidSyncAt?: string | null;
    }) => {
      if (typeof patch.pendingSyncCount === 'number') {
        pendingSyncCountRef.current = Math.max(0, patch.pendingSyncCount);
        safeSetLocalStorage(PENDING_SYNC_COUNT_KEY, String(pendingSyncCountRef.current));
      }
      if (typeof patch.revision === 'number') {
        lastKnownRevisionRef.current = patch.revision;
        safeSetLocalStorage(LAST_KNOWN_REV_KEY, String(patch.revision));
      }
      if (patch.lastSyncAt) {
        safeSetLocalStorage(LAST_SYNC_AT_KEY, patch.lastSyncAt);
      }
      setAppSyncStatus((prev) => ({
        ...prev,
        ...patch,
        pendingSyncCount:
          typeof patch.pendingSyncCount === 'number'
            ? Math.max(0, patch.pendingSyncCount)
            : prev.pendingSyncCount
      }));
    },
    []
  );

  const capClientTombstones = (raw: DeletedTombstoneMap | undefined | null): DeletedTombstoneMap => {
    if (!raw || typeof raw !== 'object') return {};
    const entries = Object.entries(raw).filter(
      ([k, v]) =>
        typeof k === 'string' &&
        k.includes(':') &&
        !k.startsWith('invoices:') &&
        typeof v === 'string' &&
        v.length >= 10
    );
    if (entries.length <= 500) return Object.fromEntries(entries);
    entries.sort((a, b) => b[1].localeCompare(a[1]));
    return Object.fromEntries(entries.slice(0, 500));
  };

  const recordDeletedTombstones = (entries: Array<[string, string]>) => {
    const filteredEntries = entries.filter(([collection, id]) => collection !== 'invoices' && Boolean(id));
    if (filteredEntries.length === 0) return;
    const nowIso = new Date().toISOString();
    setDeletedIds((prev) => {
      const next = { ...prev };
      for (const [collection, id] of filteredEntries) {
        next[`${collection}:${id}`] = nowIso;
      }
      return capClientTombstones(next);
    });
  };

  const buildCurrentSnapshot = () => ({
    customers,
    properties,
    appointments,
    workRecords,
    invoices,
    inquiries,
    offers,
    orders,
    equipments,
    materials,
    expenses,
    taxSettings,
    deletedIds
  });

  const latestSnapshotRef = useRef<ReturnType<typeof buildCurrentSnapshot>>(buildCurrentSnapshot());
  latestSnapshotRef.current = buildCurrentSnapshot();
  const syncInFlightRef = useRef<boolean>(false);
  const mutationDebouncePendingRef = useRef<boolean>(false);

  const normalizeRemoteSnapshot = (
    remote: Partial<ReturnType<typeof buildCurrentSnapshot>> | null | undefined
  ): ReturnType<typeof buildCurrentSnapshot> => {
    const mergedDel = capClientTombstones({
      ...deletedIds,
      ...(remote?.deletedIds || {})
    });
    const filterNotDeleted = <T extends { id: string }>(
      arr: T[] | undefined,
      collection: string
    ): T[] =>
      Array.isArray(arr)
        ? arr.filter((item) => item && item.id && !mergedDel[`${collection}:${item.id}`])
        : [];

    return {
      customers: filterNotDeleted(remote?.customers, 'customers'),
      properties: filterNotDeleted(remote?.properties, 'properties'),
      appointments: filterNotDeleted(remote?.appointments, 'appointments'),
      workRecords: filterNotDeleted(remote?.workRecords, 'workRecords'),
      invoices: filterNotDeleted(remote?.invoices, 'invoices'),
      inquiries: filterNotDeleted(remote?.inquiries, 'inquiries'),
      offers: filterNotDeleted(remote?.offers, 'offers'),
      orders: filterNotDeleted(remote?.orders, 'orders'),
      equipments: filterNotDeleted(remote?.equipments, 'equipments'),
      materials: filterNotDeleted(remote?.materials, 'materials'),
      expenses: filterNotDeleted(remote?.expenses, 'expenses'),
      taxSettings:
        remote?.taxSettings && typeof remote.taxSettings === 'object'
          ? { ...defaultTaxSettings, ...remote.taxSettings }
          : { ...defaultTaxSettings },
      deletedIds: mergedDel
    };
  };

  const lastNativeSavedJsonRef = useRef<string>('');
  const nativeHydratedRef = useRef<boolean>(!isNativeAndroidApp());

  const applyServerData = (remote: Partial<ReturnType<typeof buildCurrentSnapshot>>) => {
    const normalized = normalizeRemoteSnapshot(remote);
    const serialized = JSON.stringify(normalized);
    lastSyncedSnapshotJsonRef.current = serialized;
    lastTrackedMutationJsonRef.current = serialized;
    if (isNativeAndroidApp()) {
      lastNativeSavedJsonRef.current = serialized;
      saveNativeStoreJson(serialized);
    }
    setCustomers(normalized.customers);
    setProperties(normalized.properties);
    setAppointments(normalized.appointments);
    setWorkRecords(normalized.workRecords);
    setInvoices(normalized.invoices);
    setInquiries(normalized.inquiries);
    setOffers(normalized.offers);
    setOrders(normalized.orders);
    setEquipments(normalized.equipments);
    setMaterials(normalized.materials);
    setExpenses(normalized.expenses);
    setTaxSettings(normalized.taxSettings);
    setDeletedIds(normalized.deletedIds);
  };

  const hasAnySnapshotRecords = (snap: Partial<ReturnType<typeof buildCurrentSnapshot>> | null | undefined): boolean => {
    if (!snap || typeof snap !== 'object') return false;
    return (
      (Array.isArray(snap.customers) && snap.customers.length > 0) ||
      (Array.isArray(snap.properties) && snap.properties.length > 0) ||
      (Array.isArray(snap.appointments) && snap.appointments.length > 0) ||
      (Array.isArray(snap.workRecords) && snap.workRecords.length > 0) ||
      (Array.isArray(snap.invoices) && snap.invoices.length > 0) ||
      (Array.isArray(snap.inquiries) && snap.inquiries.length > 0) ||
      (Array.isArray(snap.offers) && snap.offers.length > 0) ||
      (Array.isArray(snap.orders) && snap.orders.length > 0) ||
      (Array.isArray(snap.equipments) && snap.equipments.length > 0) ||
      (Array.isArray(snap.materials) && snap.materials.length > 0) ||
      (Array.isArray(snap.expenses) && snap.expenses.length > 0)
    );
  };

  const nextMonotonicIso = (prevIso?: string | null): string => {
    const nowMs = Date.now();
    if (!prevIso || typeof prevIso !== 'string') {
      return new Date(nowMs).toISOString();
    }
    const parsed = Date.parse(prevIso);
    if (Number.isNaN(parsed)) {
      return new Date(nowMs).toISOString();
    }
    return new Date(Math.max(nowMs, parsed + 1)).toISOString();
  };

  const preserveMediaIfSameTimestamp = <T extends Record<string, unknown>>(
    winner: T,
    other: T,
    sameTime: boolean
  ): T => {
    if (!sameTime) return winner;
    let patched: T = winner;
    if (
      ('photo' in other || 'photo' in winner) &&
      (!winner.photo || typeof winner.photo !== 'string') &&
      typeof other.photo === 'string' &&
      other.photo.length > 0
    ) {
      patched = { ...patched, photo: other.photo };
    }
    if (
      ('photos' in other || 'photos' in winner) &&
      (!Array.isArray(winner.photos) || winner.photos.length === 0) &&
      Array.isArray(other.photos) &&
      other.photos.length > 0
    ) {
      patched = { ...patched, photos: other.photos };
    }
    if (
      ('images' in other || 'images' in winner) &&
      (!Array.isArray(winner.images) || winner.images.length === 0) &&
      Array.isArray(other.images) &&
      other.images.length > 0
    ) {
      patched = { ...patched, images: other.images };
    }
    if (
      ('documents' in other || 'documents' in winner) &&
      (!Array.isArray(winner.documents) || winner.documents.length === 0) &&
      Array.isArray(other.documents) &&
      other.documents.length > 0
    ) {
      patched = { ...patched, documents: other.documents };
    }
    return patched;
  };

  const mergeCollectionById = <T extends { id: string; updated_at?: string }>(
    baseArr: T[] | undefined,
    primaryArr: T[] | undefined,
    collectionName?: string,
    tombstones?: DeletedTombstoneMap
  ): T[] => {
    const map = new Map<string, T>();
    if (Array.isArray(baseArr)) {
      for (const item of baseArr) {
        if (item && item.id) map.set(item.id, item);
      }
    }
    if (Array.isArray(primaryArr)) {
      for (const item of primaryArr) {
        if (!item || !item.id) continue;
        const existing = map.get(item.id);
        if (!existing) {
          map.set(item.id, item);
        } else {
          const baseTime = existing.updated_at || '';
          const primTime = item.updated_at || '';
          const sameTime = baseTime === primTime;
          if (!baseTime || (primTime && primTime >= baseTime)) {
            map.set(item.id, preserveMediaIfSameTimestamp(item, existing, sameTime));
          } else {
            map.set(item.id, preserveMediaIfSameTimestamp(existing, item, sameTime));
          }
        }
      }
    }
    const items = Array.from(map.values());
    if (!collectionName || !tombstones) return items;
    return items.filter((item) => {
      const delAt = tombstones[`${collectionName}:${item.id}`];
      if (!delAt) return true;
      const upd = item.updated_at || '';
      return Boolean(upd && upd > delAt);
    });
  };

  const mergeSnapshotsClientSide = (
    base: Partial<ReturnType<typeof buildCurrentSnapshot>> | null | undefined,
    primary: Partial<ReturnType<typeof buildCurrentSnapshot>>
  ): ReturnType<typeof buildCurrentSnapshot> => {
    const mergedTombstones = capClientTombstones({
      ...(base?.deletedIds || {}),
      ...(primary.deletedIds || {})
    });
    return {
      customers: mergeCollectionById(base?.customers, primary.customers, 'customers', mergedTombstones),
      properties: mergeCollectionById(base?.properties, primary.properties, 'properties', mergedTombstones),
      appointments: mergeCollectionById(base?.appointments, primary.appointments, 'appointments', mergedTombstones),
      workRecords: mergeCollectionById(base?.workRecords, primary.workRecords, 'workRecords', mergedTombstones),
      invoices: mergeCollectionById(base?.invoices, primary.invoices, 'invoices', mergedTombstones),
      inquiries: mergeCollectionById(base?.inquiries, primary.inquiries, 'inquiries', mergedTombstones),
      offers: mergeCollectionById(base?.offers, primary.offers, 'offers', mergedTombstones),
      orders: mergeCollectionById(base?.orders, primary.orders, 'orders', mergedTombstones),
      equipments: mergeCollectionById(base?.equipments, primary.equipments, 'equipments', mergedTombstones),
      materials: mergeCollectionById(base?.materials, primary.materials, 'materials', mergedTombstones),
      expenses: mergeCollectionById(base?.expenses, primary.expenses, 'expenses', mergedTombstones),
      taxSettings: {
        ...defaultTaxSettings,
        ...(base?.taxSettings || {}),
        ...(primary.taxSettings || {})
      },
      deletedIds: mergedTombstones
    };
  };

  // Hydrate from Kotlin atomic filesDir storage + live direct Pixel-Tunnel listener on Pixel 10 Pro
  useEffect(() => {
    if (!isNativeAndroidApp()) return;

    const localBootSnap = buildCurrentSnapshot();
    const rawNative = loadNativeStoreJson();
    if (rawNative) {
      try {
        const parsed = JSON.parse(rawNative) as Partial<ReturnType<typeof buildCurrentSnapshot>>;
        if (parsed && typeof parsed === 'object') {
          const nativeHasData =
            hasAnySnapshotRecords(parsed) ||
            Object.keys(parsed.deletedIds || {}).length > 0;
          if (nativeHasData && hasAnySnapshotRecords(localBootSnap)) {
            const mergedBoot = mergeSnapshotsClientSide(localBootSnap, parsed);
            applyServerData(mergedBoot);
          } else if (nativeHasData) {
            applyServerData(parsed);
          } else if (hasAnySnapshotRecords(localBootSnap)) {
            const mergedBoot = mergeSnapshotsClientSide(parsed, localBootSnap);
            applyServerData(mergedBoot);
          } else {
            applyServerData(parsed);
          }
        }
      } catch {
        const fallbackStr = JSON.stringify(localBootSnap);
        lastNativeSavedJsonRef.current = fallbackStr;
        saveNativeStoreJson(fallbackStr);
      }
    } else {
      const initialStr = JSON.stringify(localBootSnap);
      lastNativeSavedJsonRef.current = initialStr;
      saveNativeStoreJson(initialStr);
    }
    nativeHydratedRef.current = true;

    const unsubRemote = subscribeNativeRemoteState((stateJson, revision) => {
      try {
        const parsed = JSON.parse(stateJson) as Partial<ReturnType<typeof buildCurrentSnapshot>>;
        if (parsed && typeof parsed === 'object') {
          updateSyncMeta({
            revision,
            online: true,
            lastSyncAt: new Date().toISOString(),
            lastSyncError: null
          });
          applyServerData(parsed);
        }
      } catch {
        // Ignore malformed local tunnel payload
      }
    });

    return () => {
      unsubRemote();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Vollständig entkoppelt: Kein Server-Backend-Sync zwischen Android Infinity App und Web-App.
  const flushPendingAppSync = useCallback(async () => {
    updateSyncMeta({
      pendingSyncCount: 0,
      syncInFlight: false,
      lastSyncAt: new Date().toISOString(),
      lastSyncError: null
    });
  }, [updateSyncMeta]);

  const refreshFromServer = useCallback(async () => {
    updateSyncMeta({
      pendingSyncCount: 0,
      syncInFlight: false,
      lastSyncAt: new Date().toISOString(),
      lastSyncError: null
    });
  }, [updateSyncMeta]);

  useEffect(() => {
    const snap = buildCurrentSnapshot();
    const snapJson = JSON.stringify(snap);

    if (isNativeAndroidApp()) {
      if (!nativeHydratedRef.current) return;
      if (snapJson !== lastNativeSavedJsonRef.current) {
        lastNativeSavedJsonRef.current = snapJson;
        saveNativeStoreJson(snapJson);
        updateSyncMeta({
          pendingSyncCount: 0,
          revision: lastKnownRevisionRef.current + 1,
          lastSyncAt: new Date().toISOString(),
          lastSyncError: null
        });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    customers,
    properties,
    appointments,
    workRecords,
    invoices,
    inquiries,
    offers,
    orders,
    equipments,
    materials,
    expenses,
    taxSettings,
    deletedIds
  ]);

  // Navigation handlers
  const canGoBack = returnStack.length > 0;

  const switchMainTab = (screen: ScreenId) => {
    setReturnStack([]);
    setCustomerWorkViewOpen(false);
    setCustomerTermineViewOpen(false);
    if (screen === 'M03_KUNDEN') {
      setSelectedCustomerIdState(null);
      setCustomerTab('objekte');
    }
    if (screen === 'M04_ABRECHNUNG') {
      setSelectedInvoiceId(null);
    }
    setScreenHistory([screen]);
    setCurrentScreen(screen);
    setIsPlusMenuOpen(false);
    setIsThreeDotsMenuOpen(false);
    setIsSearchOpen(false);
  };

  const navigate = (screen: ScreenId) => {
    if (screen !== currentScreen) {
      setReturnStack(prev => [
        ...prev,
        {
          screen: currentScreen,
          customerId: selectedCustomerId,
          customerTab,
          customerWorkViewOpen,
          customerTermineViewOpen,
          invoiceId: selectedInvoiceId
        }
      ]);
      setScreenHistory(prev => [...prev, screen]);
    }
    setCurrentScreen(screen);
    setIsPlusMenuOpen(false);
    setIsThreeDotsMenuOpen(false);
    setIsSearchOpen(false);
  };

  const goBack = () => {
    if (
      currentScreen === 'M03_KUNDEN' &&
      selectedCustomerId &&
      (customerWorkViewOpen || customerTermineViewOpen)
    ) {
      setCustomerWorkViewOpen(false);
      setCustomerTermineViewOpen(false);
      return;
    }
    if (returnStack.length > 0) {
      const entry = returnStack[returnStack.length - 1];
      setReturnStack(prev => prev.slice(0, -1));
      setScreenHistory(prev => (prev.length > 1 ? prev.slice(0, -1) : [entry.screen]));
      setSelectedCustomerIdState(entry.customerId);
      setCustomerTab(entry.customerTab);
      setCustomerWorkViewOpen(Boolean(entry.customerWorkViewOpen));
      setCustomerTermineViewOpen(Boolean(entry.customerTermineViewOpen));
      setSelectedInvoiceId(entry.invoiceId);
      setCurrentScreen(entry.screen);
      return;
    }
    if (currentScreen === 'M03_KUNDEN' && selectedCustomerId) {
      setSelectedCustomerIdState(null);
      setCustomerTab('objekte');
      setCustomerWorkViewOpen(false);
      setCustomerTermineViewOpen(false);
      return;
    }
    if (currentScreen === 'M04_ABRECHNUNG' && selectedInvoiceId) {
      setSelectedInvoiceId(null);
      return;
    }
    switchMainTab('M01_HEUTE');
  };

  // Pixel 10 Pro Android Zurück-Funktion (Edge-Swipe, Predictive Back, Browser/PWA popstate & Escape)
  const canSystemGoBack = Boolean(
    localBackLayers.length > 0 ||
      sendingInvoiceId ||
      activeModal ||
      isPlusMenuOpen ||
      isThreeDotsMenuOpen ||
      isSearchOpen ||
      returnStack.length > 0 ||
      (currentScreen === 'M03_KUNDEN' && selectedCustomerId) ||
      (currentScreen === 'M04_ABRECHNUNG' && selectedInvoiceId) ||
      currentScreen !== 'M01_HEUTE'
  );

  const triggerSystemBack = (): boolean => {
    if (localBackLayers.length > 0) {
      const topLayer = localBackLayers[localBackLayers.length - 1];
      topLayer.onBackRef.current();
      return true;
    }
    if (sendingInvoiceId) {
      setSendingInvoiceId(null);
      return true;
    }
    if (activeModal) {
      setActiveModal(null);
      return true;
    }
    if (isSearchOpen) {
      setIsSearchOpen(false);
      return true;
    }
    if (isPlusMenuOpen) {
      setIsPlusMenuOpen(false);
      return true;
    }
    if (isThreeDotsMenuOpen) {
      setIsThreeDotsMenuOpen(false);
      return true;
    }
    if (
      returnStack.length > 0 ||
      (currentScreen === 'M03_KUNDEN' && selectedCustomerId) ||
      (currentScreen === 'M04_ABRECHNUNG' && selectedInvoiceId) ||
      currentScreen !== 'M01_HEUTE'
    ) {
      goBack();
      return true;
    }
    return false;
  };

  const canSystemGoBackRef = useRef(canSystemGoBack);
  const triggerSystemBackRef = useRef<() => boolean>(triggerSystemBack);
  const historyGuardPushedRef = useRef(false);
  const ignoringProgrammaticBackRef = useRef(false);

  useEffect(() => {
    canSystemGoBackRef.current = canSystemGoBack;
    triggerSystemBackRef.current = triggerSystemBack;
  });

  // Synchronisiere aktiven In-App-Back-Status mit Kotlin OnBackPressedDispatcher (Android 16 Predictive Back)
  useEffect(() => {
    syncNativeCanGoBack(canSystemGoBack);
  }, [canSystemGoBack]);

  // Browser / Mobile Chrome / PWA History-Guard (popstate)
  useEffect(() => {
    if (isNativeAndroidApp()) return;

    if (canSystemGoBack && !historyGuardPushedRef.current) {
      window.history.pushState({ eisbaerInternalBack: true }, '');
      historyGuardPushedRef.current = true;
    } else if (!canSystemGoBack && historyGuardPushedRef.current) {
      historyGuardPushedRef.current = false;
      if (window.history.state?.eisbaerInternalBack === true) {
        ignoringProgrammaticBackRef.current = true;
        window.history.back();
      }
    }
  }, [canSystemGoBack, popStateTick]);

  useEffect(() => {
    const handlePopState = () => {
      if (ignoringProgrammaticBackRef.current) {
        ignoringProgrammaticBackRef.current = false;
        return;
      }
      historyGuardPushedRef.current = false;
      if (canSystemGoBackRef.current) {
        triggerSystemBackRef.current();
        setPopStateTick((n) => n + 1);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && canSystemGoBackRef.current) {
        e.preventDefault();
        triggerSystemBackRef.current();
      }
    };

    if (!isNativeAndroidApp()) {
      window.addEventListener('popstate', handlePopState);
    }
    window.addEventListener('keydown', handleKeyDown);

    const unregisterNativeBack = registerNativeBackHandler(() => {
      return triggerSystemBackRef.current();
    });

    return () => {
      if (!isNativeAndroidApp()) {
        window.removeEventListener('popstate', handlePopState);
      }
      window.removeEventListener('keydown', handleKeyDown);
      unregisterNativeBack();
    };
  }, []);

  // Google Kalender 2-Wege-Synchronisation (Pixel 10 Pro Gerätekonto + Google Calendar API)
  const [calendarSyncState, setCalendarSyncState] = useState<{
    syncing: boolean;
    connected: boolean;
    lastSyncedAt: string | null;
    error: string | null;
  }>({
    syncing: false,
    connected: isNativeAndroidApp() || isGoogleConnected(),
    lastSyncedAt: null,
    error: null
  });
  const calendarSyncLockRef = useRef(false);
  const appointmentsRef = useRef(appointments);
  appointmentsRef.current = appointments;
  const customersRef = useRef(customers);
  customersRef.current = customers;
  const deletedIdsRef = useRef(deletedIds);
  deletedIdsRef.current = deletedIds;

  const syncCalendarNow = useCallback(async (forceRefresh = false) => {
    if (calendarSyncLockRef.current) return;
    const isConnected = isNativeAndroidApp() || isGoogleConnected();
    if (!isConnected) {
      setCalendarSyncState((prev) => ({ ...prev, connected: false }));
      return;
    }

    calendarSyncLockRef.current = true;
    setCalendarSyncState((prev) => ({ ...prev, syncing: true, connected: true, error: null }));

    try {
      const todayIso = getTodayLocalIso();
      const startIso = addDaysIso(todayIso, -14);
      const endIso = addDaysIso(todayIso, 60);

      // 1. Lokale Termine ohne Google-Event-ID in den Google Kalender pushen
      const currentApps = appointmentsRef.current;
      const unsyncedApps = currentApps.filter(
        (a) => !extractGoogleEventId(a.notes) && a.date >= startIso && a.date <= endIso
      );
      const pushedIdMap = new Map<string, string>();
      for (const app of unsyncedApps) {
        const custName = customersRef.current.find((c) => c.id === app.customer_id)?.name || null;
        const pushedEventId = await syncAppointmentToGoogleCalendar(app, custName);
        if (pushedEventId) {
          pushedIdMap.set(app.id, pushedEventId);
        }
      }

      // 2. Google Kalender Termine abrufen und mit App-Terminen zusammenführen
      const gEvents = await fetchGoogleCalendarEvents(startIso, endIso, forceRefresh);
      const tombstones = deletedIdsRef.current || {};

      setAppointments((prev) => {
        let changed = false;
        const next = prev.map((a) => {
          const newlyPushedId = pushedIdMap.get(a.id);
          if (newlyPushedId && !extractGoogleEventId(a.notes)) {
            changed = true;
            return {
              ...a,
              notes: attachGoogleEventIdToNotes(a.notes, newlyPushedId)
            };
          }
          return a;
        });

        for (const ev of gEvents) {
          const gEventId = ev.googleEventId || ev.id;
          const gKey = `${gEventId}_${ev.date}`;
          if (tombstones[`gcal:${gKey}`] || tombstones[`gcal:${gEventId}`]) continue;

          // Prüfen, ob Termin bereits verknüpft ist
          const existingIdx = next.findIndex((a) => {
            const linkedId = extractGoogleEventId(a.notes);
            if (linkedId && linkedId === gEventId) return true;
            // Oder exakter Treffer am selben Tag + gleicher Titel (Vermeidung von Duplikaten)
            if (
              !linkedId &&
              a.date === ev.date &&
              (a.title || '').trim().toLowerCase() === ev.title.trim().toLowerCase()
            ) {
              return true;
            }
            return false;
          });

          if (existingIdx >= 0) {
            const existing = next[existingIdx];
            const linkedId = extractGoogleEventId(existing.notes);
            const nextNotes =
              linkedId === gEventId
                ? existing.notes
                : attachGoogleEventIdToNotes(existing.notes || ev.notes || '', gEventId);
            const nextStartTime = ev.start_time ?? existing.start_time;
            const nextEndTime = ev.end_time ?? existing.end_time;
            const nextDuration = ev.duration_minutes || existing.duration_minutes;
            const nextAddress = ev.address || existing.address;

            if (
              existing.notes !== nextNotes ||
              existing.date !== ev.date ||
              existing.start_time !== nextStartTime ||
              existing.end_time !== nextEndTime ||
              existing.duration_minutes !== nextDuration ||
              existing.address !== nextAddress
            ) {
              changed = true;
              next[existingIdx] = {
                ...existing,
                date: ev.date,
                start_time: nextStartTime,
                end_time: nextEndTime,
                duration_minutes: nextDuration,
                address: nextAddress,
                notes: nextNotes
              };
            }
          } else {
            // Automatische Kundenzuordnung, falls Kundenname im Kalendertitel vorkommt
            const lowerTitle = ev.title.toLowerCase();
            const matchedCustomer = customersRef.current.find(
              (c) => c.name.trim().length > 2 && lowerTitle.includes(c.name.trim().toLowerCase())
            );
            const matchedProp = matchedCustomer
              ? properties.find((p) => p.customer_id === matchedCustomer.id)
              : undefined;

            changed = true;
            next.push({
              id: `app-gcal-${gEventId}-${ev.date}`,
              title: ev.title || 'Kalendertermin',
              date: ev.date,
              start_time: ev.start_time,
              end_time: ev.end_time,
              duration_minutes: ev.duration_minutes || 60,
              customer_id: matchedCustomer?.id || null,
              property_id: matchedProp?.id || null,
              address: ev.address || matchedProp?.address || matchedCustomer?.street || null,
              notes: attachGoogleEventIdToNotes(cleanGoogleEventNotes(ev.notes), gEventId),
              tour_order: next.filter((a) => a.date === ev.date).length + 1
            });
          }
        }

        return changed ? next : prev;
      });

      setCalendarSyncState({
        syncing: false,
        connected: true,
        lastSyncedAt: new Date().toISOString(),
        error: null
      });
    } catch {
      setCalendarSyncState((prev) => ({
        ...prev,
        syncing: false,
        error: 'Google Kalender Synchronisation fehlgeschlagen'
      }));
    } finally {
      calendarSyncLockRef.current = false;
    }
  }, [properties]);

  // Automatischer Kalender-Sync beim Start, bei Fokus und alle 3 Minuten
  useEffect(() => {
    const timer = setTimeout(() => {
      void syncCalendarNow(false);
    }, 600);

    const interval = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void syncCalendarNow(false);
      }
    }, 180000);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncCalendarNow(false);
      }
    };
    window.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
      window.removeEventListener('visibilitychange', onVisibility);
    };
  }, [syncCalendarNow]);

  // Automatische Konsistenzprüfung zwischen Rechnungen, Stornobelegen und Arbeitsaufzeichnungen (Offene Stunden)
  useEffect(() => {
    // 1. Falls eine Originalrechnung entfernt wurde, die eine Stornorechnung verursacht hat -> Stornorechnung ebenfalls endgültig entfernen
    const origIds = new Set(invoices.filter((inv) => !inv.is_storno).map((inv) => inv.id));
    const hasOrphanedStorno = invoices.some(
      (inv) => inv.is_storno && (!inv.storno_reference_id || !origIds.has(inv.storno_reference_id))
    );
    if (hasOrphanedStorno) {
      setInvoices((prev) =>
        prev.filter(
          (inv) => !inv.is_storno || (inv.storno_reference_id && origIds.has(inv.storno_reference_id))
        )
      );
      return;
    }

    const activeInvoices = invoices.filter((inv) => !inv.is_storno && inv.status !== 'cancelled');
    const activeInvoiceById = new Map(activeInvoices.map((inv) => [inv.id, inv]));

    // Zuordnung: workRecord.id -> aktive invoice.id
    const recordToInvoiceMap = new Map<string, string>();
    for (const inv of activeInvoices) {
      for (const wid of inv.work_record_ids || []) {
        if (wid) recordToInvoiceMap.set(wid, inv.id);
      }
      for (const li of inv.line_items || []) {
        if (li.id.startsWith('li-')) {
          const recId = li.id.slice(3);
          if (recId && !recordToInvoiceMap.has(recId)) {
            recordToInvoiceMap.set(recId, inv.id);
          }
        }
      }
    }

    let needsWorkUpdate = false;
    const reconciledWork = workRecords.map((w) => {
      const targetInvoiceId = recordToInvoiceMap.get(w.id) || null;
      if (targetInvoiceId) {
        if (w.settlement_id !== targetInvoiceId || w.is_lcr) {
          needsWorkUpdate = true;
          return {
            ...w,
            settlement_id: targetInvoiceId,
            is_lcr: false
          };
        }
        return w;
      }

      // Falls w.settlement_id gesetzt ist, aber die Rechnung nicht mehr existiert, storniert ist
      // oder diese Arbeit nicht mehr in der Rechnung enthalten ist -> sofort wieder für Offene Stunden freigeben!
      if (w.settlement_id) {
        const linkedInv = activeInvoiceById.get(w.settlement_id);
        const invHasExplicitRecords =
          linkedInv &&
          ((linkedInv.work_record_ids && linkedInv.work_record_ids.length > 0) ||
            (linkedInv.line_items && linkedInv.line_items.some((li) => li.id.startsWith('li-'))));
        if (!linkedInv || invHasExplicitRecords) {
          needsWorkUpdate = true;
          return {
            ...w,
            settlement_id: null
          };
        }
      }
      return w;
    });

    if (needsWorkUpdate) {
      setWorkRecords(reconciledWork);
    }
  }, [invoices, workRecords]);

  // CRUD Implementations
  const addAppointment = (app: Partial<Appointment>): Appointment => {
    const todayIso = getTodayLocalIso();
    const nowIso = new Date().toISOString();
    const targetDate = app.date || todayIso;
    const newApp: Appointment = {
      id: app.id || `app-${Date.now()}`,
      title: app.title?.trim() || 'Termin', // Optional title -> default 'Termin' per REQ-013
      date: targetDate,
      start_time: app.start_time !== undefined ? app.start_time : null,
      end_time: app.end_time !== undefined ? app.end_time : null,
      duration_minutes: app.duration_minutes || null,
      customer_id: app.customer_id || null,
      property_id: app.property_id || null,
      address: app.address || null,
      notes: app.notes || '',
      tour_order: appointments.filter(a => a.date === targetDate).length + 1,
      created_at: app.created_at || nowIso,
      updated_at: app.updated_at || nowIso
    };
    setAppointments(prev => [...prev, newApp]);

    // Sofort mit Google Kalender synchronisieren, falls noch keine Google-Event-ID vorhanden
    const existingGId = extractGoogleEventId(newApp.notes);
    if (!existingGId) {
      const custName = customers.find((c) => c.id === newApp.customer_id)?.name || null;
      void syncAppointmentToGoogleCalendar(newApp, custName).then((googleEventId) => {
        if (googleEventId) {
          setAppointments((prev) =>
            prev.map((a) =>
              a.id === newApp.id
                ? {
                    ...a,
                    notes: attachGoogleEventIdToNotes(a.notes, googleEventId),
                    updated_at: new Date().toISOString()
                  }
                : a
            )
          );
        }
      });
    }

    return newApp;
  };

  const updateAppointment = (id: string, updated: Partial<Appointment>) => {
    const existing = appointments.find((a) => a.id === id);
    const nowIso = nextMonotonicIso(existing?.updated_at);
    const merged: Appointment | null = existing
      ? { ...existing, ...updated, updated_at: nowIso }
      : null;
    setAppointments(prev =>
      prev.map(a => (a.id === id ? { ...a, ...updated, updated_at: nextMonotonicIso(a.updated_at) } : a))
    );

    if (merged) {
      const gEventId = extractGoogleEventId(merged.notes);
      const custName = customers.find((c) => c.id === merged.customer_id)?.name || null;
      void syncAppointmentToGoogleCalendar(merged, custName).then((newGoogleEventId) => {
        if (newGoogleEventId && newGoogleEventId !== gEventId) {
          setAppointments((prev) =>
            prev.map((a) =>
              a.id === id
                ? {
                    ...a,
                    notes: attachGoogleEventIdToNotes(a.notes, newGoogleEventId),
                    updated_at: new Date().toISOString()
                  }
                : a
            )
          );
        }
      });
    }
  };

  const deleteAppointment = (id: string) => {
    const target = appointments.find((a) => a.id === id);
    const tombstones: Array<[string, string]> = [['appointments', id]];
    const gEventId = target ? extractGoogleEventId(target.notes) : null;
    if (gEventId && target) {
      tombstones.push(['gcal', `${gEventId}_${target.date}`]);
      tombstones.push(['gcal', gEventId]);
      void deleteAppointmentFromGoogleCalendar(gEventId);
    }
    recordDeletedTombstones(tombstones);
    setAppointments(prev => prev.filter(a => a.id !== id));
  };

  const addCustomer = (cust: Partial<Customer>): Customer => {
    const todayIso = getTodayLocalIso();
    const resolvedCustNum =
      cust.customer_number?.trim() || computeNextCustomerNumber(customers);
    const newCust: Customer = {
      id: cust.id || `c-${Date.now()}`,
      customer_number: resolvedCustNum,
      name: cust.name?.trim() || 'Neuer Kunde',
      company: cust.company || '',
      photo: cust.photo ?? null,
      phone: cust.phone || '',
      email: cust.email || '',
      street: cust.street || '',
      city: cust.city || '',
      zip: cust.zip || '',
      notes: cust.notes || '',
      active: cust.active ?? true,
      electronic_invoice_consent: cust.electronic_invoice_consent ?? false,
      electronic_invoice_consent_date: cust.electronic_invoice_consent ? (cust.electronic_invoice_consent_date || todayIso) : null,
      default_billing_customer_id: cust.default_billing_customer_id || null,
      billing_mode: cust.billing_mode || 'standard',
      hide_sub_object_locations_on_invoice: Boolean(cust.hide_sub_object_locations_on_invoice),
      garden_area: cust.garden_area || null,
      created_at: cust.created_at || new Date().toISOString(),
      updated_at: cust.updated_at || new Date().toISOString()
    };
    setCustomers(prev => [...prev, newCust]);
    return newCust;
  };

  const updateCustomer = (id: string, cust: Partial<Customer>) => {
    const existing = customers.find(c => c.id === id);
    const nextMode = cust.billing_mode ?? existing?.billing_mode ?? 'standard';
    const nextBillingCustId =
      nextMode === 'divergent_recipient'
        ? (cust.default_billing_customer_id !== undefined
            ? cust.default_billing_customer_id
            : existing?.default_billing_customer_id ?? null)
        : null;
    const nextCustomerNumber =
      cust.customer_number !== undefined
        ? cust.customer_number.trim() || existing?.customer_number
        : existing?.customer_number;

    setCustomers(prev =>
      prev.map(c =>
        c.id === id
          ? {
              ...c,
              ...cust,
              customer_number: nextCustomerNumber,
              billing_mode: nextMode,
              default_billing_customer_id: nextBillingCustId,
              updated_at: nextMonotonicIso(c.updated_at)
            }
          : c
      )
    );

    // Offene (noch nicht abgerechnete) Arbeitsaufzeichnungen dieses Kunden synchronisieren
    if (cust.billing_mode !== undefined || cust.default_billing_customer_id !== undefined) {
      setWorkRecords(prev =>
        prev.map(w =>
          w.customer_id === id && !w.settlement_id
            ? { ...w, billing_customer_id: nextBillingCustId }
            : w
        )
      );
    }

    if (cust.name?.trim() || cust.customer_number !== undefined) {
      const nextName = cust.name?.trim();
      setInvoices(prev =>
        prev.map(inv => {
          if (inv.customer_id !== id) return inv;
          return {
            ...inv,
            billing_customer_name: nextName || inv.billing_customer_name,
            customer_number:
              nextCustomerNumber && (!inv.customer_number || inv.status !== 'paid')
                ? nextCustomerNumber
                : inv.customer_number
          };
        })
      );
    }
  };

  const deleteCustomer = (id: string) => {
    const target = customers.find(c => c.id === id);
    if (!target) return;

    const prevCustomers = [...customers];
    const prevProps = [...properties];
    const prevApps = [...appointments];
    const prevWorks = [...workRecords];
    const prevInquiries = [...inquiries];
    const prevOffers = [...offers];
    const prevOrders = [...orders];
    const prevDeletedIds = { ...deletedIds };

    const deletedPropIds = new Set(
      properties.filter(p => p.customer_id === id).map(p => p.id)
    );

    const tombstoneList: Array<[string, string]> = [['customers', id]];
    properties.filter(p => p.customer_id === id).forEach(p => tombstoneList.push(['properties', p.id]));
    appointments.filter(a => a.customer_id === id).forEach(a => tombstoneList.push(['appointments', a.id]));
    workRecords.filter(w => w.customer_id === id && !w.settlement_id).forEach(w => tombstoneList.push(['workRecords', w.id]));
    inquiries.filter(i => i.customer_id === id).forEach(i => tombstoneList.push(['inquiries', i.id]));
    offers.filter(o => o.customer_id === id).forEach(o => tombstoneList.push(['offers', o.id]));
    orders.filter(o => o.customer_id === id).forEach(o => tombstoneList.push(['orders', o.id]));
    recordDeletedTombstones(tombstoneList);

    setCustomers(prev =>
      prev
        .filter(c => c.id !== id)
        .map(c =>
          c.default_billing_customer_id === id
            ? { ...c, billing_mode: 'standard', default_billing_customer_id: null }
            : c
        )
    );
    setProperties(prev => prev.filter(p => p.customer_id !== id));
    setAppointments(prev =>
      prev
        .filter(a => a.customer_id !== id)
        .map(a =>
          a.property_id && deletedPropIds.has(a.property_id)
            ? { ...a, property_id: null }
            : a
        )
    );
    // Nicht abgerechnete Arbeiten des Kunden entfernen; bereits abgerechnete Arbeiten für Belegintegrität behalten
    setWorkRecords(prev =>
      prev
        .filter(w => !(w.customer_id === id && !w.settlement_id))
        .map(w => ({
          ...w,
          billing_customer_id: w.billing_customer_id === id ? null : w.billing_customer_id,
          property_id:
            w.property_id && deletedPropIds.has(w.property_id) ? null : w.property_id
        }))
    );
    setInquiries(prev => prev.filter(i => i.customer_id !== id));
    setOffers(prev => prev.filter(o => o.customer_id !== id));
    setOrders(prev => prev.filter(o => o.customer_id !== id));

    if (selectedCustomerId === id) {
      setSelectedCustomerId(null);
    }
    if (selectedPropertyId && deletedPropIds.has(selectedPropertyId)) {
      setSelectedPropertyId(null);
    }

    setUndoToast({
      visible: true,
      message: `Kunde „${target.name}“ gelöscht`,
      actionLabel: 'Rückgängig',
      onUndo: () => {
        setCustomers(prevCustomers);
        setProperties(prevProps);
        setAppointments(prevApps);
        setWorkRecords(prevWorks);
        setInquiries(prevInquiries);
        setOffers(prevOffers);
        setOrders(prevOrders);
        setDeletedIds(prevDeletedIds);
      }
    });
  };

  const addOrder = (order: Partial<Order>): Order => {
    const newOrder: Order = {
      id: order.id || `ord-${Date.now()}`,
      order_id: order.order_id,
      customer_id: order.customer_id || (customers[0]?.id ?? ''),
      billing_customer_id: order.billing_customer_id || null,
      property_id: order.property_id || null,
      offer_id: order.offer_id || null,
      inquiry_id: order.inquiry_id || null,
      title: order.title?.trim() || 'Neuer Auftrag',
      status: order.status || 'geplant',
      customer_visible: order.customer_visible ?? true,
      notes: order.notes || '',
      scheduled_date: order.scheduled_date || null,
      planned_hours: order.planned_hours || null,
      estimated_amount: order.estimated_amount || null,
      accounting_amount: order.accounting_amount || null,
      created_at: order.created_at || new Date().toISOString(),
      updated_at: order.updated_at || new Date().toISOString()
    };
    setOrders(prev => [newOrder, ...prev]);
    return newOrder;
  };

  const updateOrder = (id: string, order: Partial<Order>) => {
    setOrders(prev => prev.map(o => o.id === id ? { ...o, ...order, updated_at: nextMonotonicIso(o.updated_at) } : o));
  };

  const updateOrdersStatusBatch = (ids: string[], status: Order['status']) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    setOrders(prev =>
      prev.map(o => (idSet.has(o.id) ? { ...o, status, updated_at: nextMonotonicIso(o.updated_at) } : o))
    );
  };

  const deleteOrder = (id: string) => {
    const target = orders.find(o => o.id === id);
    if (!target) return;
    const snapshot = [...orders];
    const prevDeletedIds = { ...deletedIds };
    recordDeletedTombstones([['orders', id]]);
    setOrders(prev => prev.filter(o => o.id !== id));
    setUndoToast({
      visible: true,
      message: `Auftrag „${target.title}“ gelöscht`,
      actionLabel: 'Rückgängig',
      onUndo: () => {
        setOrders(snapshot);
        setDeletedIds(prevDeletedIds);
      }
    });
  };

  const deleteInquiry = (id: string) => {
    const target = inquiries.find(i => i.id === id);
    if (!target) return;
    const snapshot = [...inquiries];
    const prevDeletedIds = { ...deletedIds };
    recordDeletedTombstones([['inquiries', id]]);
    setInquiries(prev => prev.filter(i => i.id !== id));
    setUndoToast({
      visible: true,
      message: `Anfrage „${target.title}“ gelöscht`,
      actionLabel: 'Rückgängig',
      onUndo: () => {
        setInquiries(snapshot);
        setDeletedIds(prevDeletedIds);
      }
    });
  };

  const deleteOffer = (id: string) => {
    const target = offers.find(o => o.id === id);
    if (!target) return;
    const snapshot = [...offers];
    const prevDeletedIds = { ...deletedIds };
    recordDeletedTombstones([['offers', id]]);
    setOffers(prev => prev.filter(o => o.id !== id));
    setUndoToast({
      visible: true,
      message: `Angebot „${target.title}“ gelöscht`,
      actionLabel: 'Rückgängig',
      onUndo: () => {
        setOffers(snapshot);
        setDeletedIds(prevDeletedIds);
      }
    });
  };

  const deleteOrdersBatch = (ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    const snapshot = [...orders];
    const prevDeletedIds = { ...deletedIds };
    const removed = orders.filter(o => idSet.has(o.id));
    if (removed.length === 0) return;

    recordDeletedTombstones(removed.map(o => ['orders', o.id]));
    setOrders(prev => prev.filter(o => !idSet.has(o.id)));
    setUndoToast({
      visible: true,
      message: `${removed.length} ${removed.length === 1 ? 'Auftrag' : 'Aufträge'} gelöscht`,
      actionLabel: 'Rückgängig',
      onUndo: () => {
        setOrders(snapshot);
        setDeletedIds(prevDeletedIds);
      }
    });
  };

  const addProperty = (prop: Partial<CustomerProperty>): CustomerProperty => {
    const nowIso = new Date().toISOString();
    const newProp: CustomerProperty = {
      id: prop.id || `p-${Date.now()}`,
      customer_id: prop.customer_id || selectedCustomerId || (customers[0]?.id ?? ''),
      name: prop.name?.trim() || 'Hausgarten',
      property_type: prop.property_type || 'Hausgarten',
      address: prop.address?.trim() || '',
      area_sqm: prop.area_sqm !== undefined ? prop.area_sqm : null,
      hedge_length_m: prop.hedge_length_m !== undefined ? prop.hedge_length_m : null,
      access_info: prop.access_info?.trim() || '',
      features: prop.features || [],
      photos: prop.photos || [],
      notes: prop.notes?.trim() || '',
      created_at: prop.created_at || nowIso.slice(0, 10),
      updated_at: nowIso
    };
    setProperties(prev => [...prev, newProp]);
    return newProp;
  };

  const updateProperty = (id: string, prop: Partial<CustomerProperty>) => {
    setProperties(prev =>
      prev.map(p =>
        p.id === id
          ? { ...p, ...prop, updated_at: nextMonotonicIso(p.updated_at) }
          : p
      )
    );
  };

  const deleteProperty = (id: string) => {
    const target = properties.find(p => p.id === id);
    if (!target) return;
    const prevProps = [...properties];
    const prevWorks = [...workRecords];
    const prevApps = [...appointments];
    const prevOrders = [...orders];
    const prevDeletedIds = { ...deletedIds };

    recordDeletedTombstones([['properties', id]]);
    setProperties(prev => prev.filter(p => p.id !== id));
    setWorkRecords(prev => prev.map(w => (w.property_id === id ? { ...w, property_id: null } : w)));
    setAppointments(prev => prev.map(a => (a.property_id === id ? { ...a, property_id: null } : a)));
    setOrders(prev => prev.map(o => (o.property_id === id ? { ...o, property_id: null } : o)));
    if (selectedPropertyId === id) {
      setSelectedPropertyId(null);
    }

    setUndoToast({
      visible: true,
      message: `Objekt „${target.name}“ gelöscht`,
      actionLabel: 'Rückgängig',
      onUndo: () => {
        setProperties(prevProps);
        setWorkRecords(prevWorks);
        setAppointments(prevApps);
        setOrders(prevOrders);
        setDeletedIds(prevDeletedIds);
      }
    });
  };

  const addWorkRecord = (work: Partial<WorkRecord>): WorkRecord => {
    const hours = work.hours !== undefined ? work.hours : 9;
    const rate = work.hourly_rate !== undefined ? work.hourly_rate : 50;
    const mats = work.materials || [];
    const matCost =
      work.material_cost !== undefined
        ? work.material_cost
        : mats.some((m) => m.total !== null)
          ? Math.round(mats.reduce((s, m) => s + (m.total || 0), 0) * 100) / 100
          : null;
    const accounting_amount =
      work.accounting_amount !== undefined
        ? work.accounting_amount
        : hours !== null && rate !== null
          ? Math.round((hours * rate + (matCost || 0)) * 100) / 100
          : null;
    const resolvedCustId = work.customer_id || (customers[0]?.id ?? '');
    const workCust = customers.find(c => c.id === resolvedCustId);
    const autoBillingCustId =
      workCust?.billing_mode === 'divergent_recipient' && workCust.default_billing_customer_id
        ? workCust.default_billing_customer_id
        : null;

    const newRec: WorkRecord = {
      id: work.id || `w-${Date.now()}`,
      work_record_id: work.work_record_id,
      work_date: work.work_date || getTodayLocalIso(),
      title: work.title?.trim() || 'Gartenarbeit',
      customer_id: resolvedCustId,
      billing_customer_id:
        work.billing_customer_id !== undefined ? work.billing_customer_id : autoBillingCustId,
      property_id: work.property_id || null,
      order_id: work.order_id || null,
      appointment_id: work.appointment_id || null,
      session_id: work.session_id || null,
      hours: hours,
      start_time: work.start_time || '07:00',
      end_time: work.end_time || '17:00',
      break_minutes: work.break_minutes !== undefined ? work.break_minutes : 60,
      hourly_rate: rate,
      accounting_amount: accounting_amount,
      material_cost: matCost,
      disposal_cost: work.disposal_cost || null,
      billable: work.billable ?? true,
      is_lcr: work.is_lcr || false,
      settlement_id: null,
      customer_visible: work.customer_visible ?? true,
      notes: work.notes || '',
      materials: mats,
      photos: work.photos || [],
      created_at: work.created_at || new Date().toISOString(),
      updated_at: work.updated_at || new Date().toISOString()
    };
    setWorkRecords(prev => [newRec, ...prev]);
    return newRec;
  };

  const updateWorkRecord = (id: string, work: Partial<WorkRecord>) => {
    const prevRecord = workRecords.find((w) => w.id === id);
    const nextRecords = workRecords.map(w => {
      if (w.id === id) {
        const rate =
          work.hourly_rate !== undefined
            ? work.hourly_rate
            : w.hourly_rate !== null && w.hourly_rate > 0
              ? w.hourly_rate
              : w.hours && w.hours > 0 && w.accounting_amount
                ? Math.round((w.accounting_amount / w.hours) * 100) / 100
                : 50;
        const mats = work.materials !== undefined ? work.materials : w.materials;
        const matCost =
          work.material_cost !== undefined
            ? work.material_cost
            : mats && mats.some((m) => m.total !== null)
              ? Math.round(mats.reduce((s, m) => s + (m.total || 0), 0) * 100) / 100
              : null;

        let hours = work.hours !== undefined ? work.hours : w.hours;
        let accounting_amount: number | null;

        if (work.accounting_amount !== undefined) {
          accounting_amount = work.accounting_amount;
          // Wenn nur der Betrag geändert wurde (ohne explizite Stundenänderung), Stunden passend nachführen
          if (
            work.hours === undefined &&
            accounting_amount !== null &&
            rate !== null &&
            rate > 0 &&
            (!matCost || matCost === 0)
          ) {
            hours = Math.round((accounting_amount / rate) * 100) / 100;
          }
        } else if (hours !== null && rate !== null) {
          accounting_amount = Math.round((hours * rate + (matCost || 0)) * 100) / 100;
        } else {
          accounting_amount = w.accounting_amount;
        }

        return {
          ...w,
          ...work,
          hours,
          materials: mats,
          material_cost: matCost,
          hourly_rate: rate,
          accounting_amount,
          updated_at: nextMonotonicIso(w.updated_at)
        };
      }
      return w;
    });

    setWorkRecords(nextRecords);

    const edited = nextRecords.find(w => w.id === id);
    if (!edited) return;

    const prevSettlementId = prevRecord?.settlement_id || null;
    const nextSettlementId = edited.settlement_id;

    // Alle betroffenen Rechnungen synchronisieren (sowohl Positionstexte/Einzelposten als auch Gesamtsumme)
    setInvoices(prev =>
      prev.map(inv => {
        if (inv.is_storno) return inv;
        const wasInInvoice =
          inv.id === prevSettlementId ||
          inv.work_record_ids.includes(id) ||
          (inv.line_items || []).some(li => li.id === `li-${id}`);
        const isNowInInvoice =
          nextSettlementId === inv.id ||
          (work.settlement_id === undefined && inv.work_record_ids.includes(id));

        if (!wasInInvoice && !isNowInInvoice) return inv;

        // Fall 1: Arbeitsaufzeichnung wurde aus dieser Rechnung gelöst (z.B. Freigabe zurück in Offene Stunden)
        if (work.settlement_id === null && wasInInvoice) {
          const nextWorkIds = inv.work_record_ids.filter(wid => wid !== id);
          let nextLineItems = (inv.line_items || []).filter(li => li.id !== `li-${id}`);
          const boundRecords = nextRecords.filter(
            r => r.settlement_id === inv.id || nextWorkIds.includes(r.id)
          );
          const boundSum =
            Math.round(
              boundRecords.reduce((s, r) => s + (r.accounting_amount || 0), 0) * 100
            ) / 100;

          if (
            inv.is_pauschal &&
            nextLineItems.length === 1 &&
            (nextLineItems[0].id === 'li-pauschal-main' || nextLineItems[0].id === 'pauschal-main')
          ) {
            nextLineItems =
              boundRecords.length > 0
                ? [
                    {
                      ...nextLineItems[0],
                      unit_price_label: `${boundSum.toFixed(2).replace('.', ',')} €`,
                      amount: boundSum
                    }
                  ]
                : [];
          }

          const nextTotal =
            nextLineItems.length > 0
              ? Math.round(nextLineItems.reduce((s, li) => s + li.amount, 0) * 100) / 100
              : boundSum;
          const paidSum = Math.round(inv.payments.reduce((s, p) => s + p.amount, 0) * 100) / 100;
          const nextStatus =
            inv.status === 'cancelled'
              ? 'cancelled'
              : paidSum >= nextTotal && nextTotal > 0
                ? 'paid'
                : paidSum > 0
                  ? 'partially_paid'
                  : 'unpaid';
          return {
            ...inv,
            work_record_ids: nextWorkIds,
            line_items: nextLineItems,
            total_amount: nextTotal,
            status: nextStatus
          };
        }

        // Fall 2: Arbeitsaufzeichnung ist Teil dieser Rechnung -> Position und Summe aktualisieren
        const rebuiltItem = buildLineItemsFromRecords([edited], [], {
          billingCustomerId: inv.customer_id,
          customers,
          properties
        })[0];

        const nextWorkIds = inv.work_record_ids.includes(id)
          ? inv.work_record_ids
          : [...inv.work_record_ids, id];

        let nextLineItems = inv.line_items ? [...inv.line_items] : [];
        if (rebuiltItem && !inv.is_pauschal) {
          const liIdx = nextLineItems.findIndex(li => li.id === `li-${id}`);
          if (liIdx >= 0) {
            nextLineItems[liIdx] = rebuiltItem;
          } else if (nextLineItems.length > 0) {
            nextLineItems.push(rebuiltItem);
          }
        }

        const boundRecords = nextRecords.filter(
          r => r.settlement_id === inv.id || nextWorkIds.includes(r.id)
        );
        const boundSum = Math.round(
          boundRecords.reduce((s, r) => s + (r.accounting_amount || 0), 0) * 100
        ) / 100;

        // Freie Zusatzpositionen (z. B. li-extra-*, li-discount-* oder manuelle Positionen) beibehalten:
        // Bei Regierechnungen (!inv.is_pauschal) enthält nextLineItems bereits die aktualisierte Arbeitsposition (li-<workId>)
        // sowie alle Zusatzpositionen. Bei Pauschalrechnungen bleibt der vereinbarte Pauschalbetrag erhalten.
        const nextTotal = inv.is_pauschal
          ? inv.total_amount > 0
            ? inv.total_amount
            : boundSum
          : nextLineItems.length > 0
            ? Math.round(nextLineItems.reduce((s, li) => s + li.amount, 0) * 100) / 100
            : boundSum;

        if (
          inv.is_pauschal &&
          nextLineItems.length === 1 &&
          (nextLineItems[0].id === 'li-pauschal-main' || nextLineItems[0].id === 'pauschal-main')
        ) {
          nextLineItems = [
            {
              ...nextLineItems[0],
              unit_price_label: `${nextTotal.toFixed(2).replace('.', ',')} €`,
              amount: nextTotal
            }
          ];
        }

        const nextServicePeriod =
          boundRecords.length > 0
            ? computeServicePeriod(boundRecords, inv.issue_date)
            : inv.service_period;

        const paidSum = Math.round(inv.payments.reduce((s, p) => s + p.amount, 0) * 100) / 100;
        const nextStatus =
          inv.status === 'cancelled'
            ? 'cancelled'
            : paidSum >= nextTotal && nextTotal > 0
              ? 'paid'
              : paidSum > 0
                ? 'partially_paid'
                : 'unpaid';

        return {
          ...inv,
          work_record_ids: nextWorkIds,
          line_items: nextLineItems,
          service_period: nextServicePeriod,
          total_amount: nextTotal,
          status: nextStatus
        };
      })
    );
  };

  const deleteWorkRecord = (id: string) => {
    recordDeletedTombstones([['workRecords', id]]);
    const remainingRecords = workRecords.filter(w => w.id !== id);
    setWorkRecords(remainingRecords);
    setInvoices(prev =>
      prev.map(inv => {
        if (
          !inv.work_record_ids.includes(id) &&
          !(inv.line_items || []).some(li => li.id === `li-${id}`)
        ) {
          return inv;
        }
        const nextWorkIds = inv.work_record_ids.filter(wid => wid !== id);
        const nextLineItems = (inv.line_items || []).filter(li => li.id !== `li-${id}`);
        const boundRecords = remainingRecords.filter(
          r => r.settlement_id === inv.id || nextWorkIds.includes(r.id)
        );
        const nextTotal =
          nextLineItems.length > 0 && !inv.is_pauschal
            ? Math.round(nextLineItems.reduce((s, li) => s + li.amount, 0) * 100) / 100
            : Math.round(boundRecords.reduce((s, r) => s + (r.accounting_amount || 0), 0) * 100) /
              100;
        return {
          ...inv,
          work_record_ids: nextWorkIds,
          line_items: nextLineItems,
          total_amount: nextTotal
        };
      })
    );
  };

  const deleteWorkRecordsBatch = (ids: string[]) => {
    const deletableIds = ids.filter(id => {
      const rec = workRecords.find(w => w.id === id);
      return rec && !rec.settlement_id;
    });
    if (deletableIds.length === 0) return;
    const idSet = new Set(deletableIds);
    const snapshot = [...workRecords];
    const prevDeletedIds = { ...deletedIds };

    recordDeletedTombstones(deletableIds.map(id => ['workRecords', id]));
    setWorkRecords(prev => prev.filter(w => !idSet.has(w.id)));
    setUndoToast({
      visible: true,
      message: `${deletableIds.length} ${deletableIds.length === 1 ? 'Aufzeichnung' : 'Aufzeichnungen'} gelöscht`,
      actionLabel: 'Rückgängig',
      onUndo: () => {
        setWorkRecords(snapshot);
        setDeletedIds(prevDeletedIds);
      }
    });
  };

  const setLcrWorkRecordsBatch = (ids: string[], lcrState: boolean): number => {
    const idSet = new Set(ids);
    let changed = 0;
    setWorkRecords(prev =>
      prev.map(w => {
        if (idSet.has(w.id) && !w.settlement_id && w.is_lcr !== lcrState) {
          changed++;
          return { ...w, is_lcr: lcrState };
        }
        return w;
      })
    );
    return changed;
  };

  // Toggle L.C.R. on a work record (REQ-015/016/017):
  // Can only be switched if the work is UNBOUND (not attached to an issued invoice).
  const toggleLcrWorkRecord = (id: string): { success: boolean; reason?: string } => {
    const record = workRecords.find(w => w.id === id);
    if (!record) return { success: false, reason: 'Datensatz nicht gefunden' };
    if (record.settlement_id) {
      return {
        success: false,
        reason: 'Gesperrt: Diese Arbeit ist fest an eine ausgestellte Rechnung gebunden. Stornierung nötig.'
      };
    }
    const nextState = !record.is_lcr;
    setWorkRecords(prev => prev.map(w => w.id === id ? { ...w, is_lcr: nextState } : w));
    return { success: true };
  };

  // Billing & Invoices (Design: Michael Hafner - Grünraum Handwerk, RE-75/2026)
  const createInvoiceFromRecords = (
    customerId: string,
    recordIds: string[],
    options?: {
      extraItems?: InvoiceLineItem[];
      customLineItems?: InvoiceLineItem[];
      issueDate?: string;
      dueDate?: string;
      servicePeriod?: string;
      invoiceNumber?: string;
      dueDays?: number;
      customerNumber?: string;
      paymentTermsText?: string;
      subjectText?: string;
      introText?: string;
      closingText?: string;
      taxNoteText?: string;
      footerGreetingText?: string;
      invoiceType?: InvoiceTypeMode;
      sammelGroupMode?: SammelGroupMode;
      hideSubObjectLocations?: boolean;
      isPauschal?: boolean;
      replaceInvoiceIds?: string[];
      paidInCash?: boolean;
      recipientName?: string;
      recipientAddition?: string;
      recipientStreet?: string;
      recipientZip?: string;
      recipientCity?: string;
      recipientCountry?: string;
      contactPerson?: string;
      referenceText?: string;
    }
  ): Invoice => {
    const replaceIds = (options?.replaceInvoiceIds || []).filter(Boolean);
    const replacedInvoices = invoices.filter((inv) => replaceIds.includes(inv.id));

    // Alle Arbeitsaufzeichnungen sammeln: direkt gewählte + jene aus zusammengefassten Rechnungen
    const recordIdsFromReplacedInvoices = [
      ...replacedInvoices.flatMap((inv) => inv.work_record_ids),
      ...workRecords
        .filter((w) => w.settlement_id && replaceIds.includes(w.settlement_id))
        .map((w) => w.id)
    ];
    const allBoundRecordIds = Array.from(
      new Set([...recordIds, ...recordIdsFromReplacedInvoices])
    );

    const selectedRecords = workRecords.filter((w) => allBoundRecordIds.includes(w.id));
    const rawCust = customers.find((c) => c.id === customerId);
    const divergentRecipient = getCustomerBillingRecipient(rawCust, customers);
    const cust = divergentRecipient || rawCust;
    const effectiveCustomerId = cust?.id || customerId;
    const issueDate = options?.issueDate || getTodayLocalIso();
    const paidInCash = Boolean(options?.paidInCash);
    const dueDays = paidInCash ? 0 : (options?.dueDays ?? 14);
    const dueDate = options?.dueDate?.trim() || addDaysIso(issueDate, dueDays);

    const invoiceType: InvoiceTypeMode =
      options?.invoiceType ||
      (options?.isPauschal
        ? 'pauschal'
        : replaceIds.length > 0 || selectedRecords.length > 1
          ? 'sammel'
          : 'standard');

    const hideSubObjectLocations =
      options?.hideSubObjectLocations ?? Boolean(cust?.hide_sub_object_locations_on_invoice);

    const lineItems =
      options?.customLineItems && options.customLineItems.length > 0
        ? options.customLineItems
        : invoiceType === 'sammel'
          ? buildSammelLineItemsFromRecords(
              selectedRecords,
              options?.extraItems || [],
              options?.sammelGroupMode || 'chronological',
              {
                billingCustomerId: effectiveCustomerId,
                customers,
                properties,
                hideSubObjectLocations
              }
            )
          : buildLineItemsFromRecords(selectedRecords, options?.extraItems || [], {
              billingCustomerId: effectiveCustomerId,
              customers,
              properties,
              hideSubObjectLocations
            });
    const total = Math.round(lineItems.reduce((sum, item) => sum + item.amount, 0) * 100) / 100;

    const remainingInvoicesForNumber =
      replaceIds.length > 0 ? invoices.filter((i) => !replaceIds.includes(i.id)) : invoices;
    const autoInvoiceNum = computeNextInvoiceNumber(remainingInvoicesForNumber, issueDate).formatted;
    const invoiceNum = options?.invoiceNumber?.trim() || autoInvoiceNum;

    const servicePeriod =
      options?.servicePeriod?.trim() || computeServicePeriod(selectedRecords, issueDate);

    const paymentTermsText =
      options?.paymentTermsText?.trim() || buildPaymentTermsClause(dueDays, paidInCash);

    const resolvedCustomerNum =
      options?.customerNumber?.trim() ||
      cust?.customer_number?.trim() ||
      resolveCustomerNumber(effectiveCustomerId, customers);

    // Falls der Kunde noch keine Kundennummer gespeichert hatte oder sie geändert wurde, im Kundenkonto hinterlegen
    if (cust && resolvedCustomerNum && cust.customer_number !== resolvedCustomerNum) {
      setCustomers((prev) =>
        prev.map((c) =>
          c.id === effectiveCustomerId
            ? { ...c, customer_number: resolvedCustomerNum, updated_at: new Date().toISOString() }
            : c
        )
      );
    }

    // Eventuelle Zahlungen aus zusammengefassten Rechnungen übernehmen
    const carriedPayments: PaymentItem[] = replacedInvoices.flatMap((inv) => inv.payments || []);
    const initialPayments: PaymentItem[] =
      paidInCash && total > 0
        ? [
            {
              id: `pay-cash-${Date.now()}`,
              date: issueDate,
              amount: total,
              is_reversal: false,
              reversal_of: null,
              note: 'Barzahlung bei Rechnungslegung'
            }
          ]
        : carriedPayments;

    const carriedPaidSum = Math.round(initialPayments.reduce((s, p) => s + p.amount, 0) * 100) / 100;
    const initialStatus: Invoice['status'] =
      (paidInCash && total > 0) || (carriedPaidSum >= total && total > 0)
        ? 'paid'
        : carriedPaidSum > 0
          ? 'partially_paid'
          : 'unpaid';

    const recipientName = options?.recipientName?.trim() || cust?.name || 'Kunde';
    const resolvedIntroText = options?.introText?.trim()
      ? sanitizeIntroTextSalutation(options.introText, recipientName, cust)
      : buildPersonalizedIntroText(
          recipientName,
          Boolean(options?.isPauschal || invoiceType === 'pauschal'),
          cust,
          invoiceType
        );

    const newInvoice: Invoice = {
      id: `inv-${Date.now()}`,
      invoice_number: invoiceNum,
      customer_id: effectiveCustomerId,
      customer_number: resolvedCustomerNum,
      billing_customer_name: recipientName,
      recipient_addition: options?.recipientAddition?.trim() || undefined,
      recipient_street:
        options?.recipientStreet !== undefined ? options.recipientStreet.trim() : cust?.street || '',
      recipient_zip:
        options?.recipientZip !== undefined ? options.recipientZip.trim() : cust?.zip || '',
      recipient_city:
        options?.recipientCity !== undefined ? options.recipientCity.trim() : cust?.city || '',
      recipient_country: options?.recipientCountry?.trim() || 'Österreich',
      contact_person: options?.contactPerson?.trim() || undefined,
      reference_text: options?.referenceText?.trim() || undefined,
      service_period: servicePeriod,
      subject_text: options?.subjectText?.trim() || undefined,
      intro_text: resolvedIntroText,
      closing_text: options?.closingText?.trim() || undefined,
      tax_note_text: options?.taxNoteText !== undefined ? options.taxNoteText : undefined,
      footer_greeting_text: options?.footerGreetingText?.trim() || undefined,
      invoice_type: invoiceType,
      sammel_group_mode: invoiceType === 'sammel' ? options?.sammelGroupMode || 'by_service' : undefined,
      hide_sub_object_locations: hideSubObjectLocations || undefined,
      is_pauschal: Boolean(
        options?.isPauschal || invoiceType === 'pauschal' || invoiceType === 'monatspauschale'
      ),
      merged_invoice_ids: replaceIds.length > 0 ? replaceIds : undefined,
      line_items: lineItems,
      issue_date: issueDate,
      due_date: dueDate,
      payment_terms_text: paymentTermsText,
      paid_in_cash: paidInCash,
      total_amount: total,
      status: initialStatus,
      work_record_ids: allBoundRecordIds,
      is_storno: false,
      storno_reference_id: null,
      storno_reason: null,
      payments: initialPayments,
      open_refund_amount: 0,
      sent_at: null,
      sent_via: null
    };

    // Zusammengefasste alte Rechnungen werden direkt ersetzt (nirgends als gelöscht vermerken)

    // Betreffende Arbeitsaufzeichnungen als abgerechnet markieren und dem Rechnungsempfänger-Konto zuordnen
    const boundSet = new Set(allBoundRecordIds);
    setWorkRecords((prev) =>
      prev.map((w) =>
        boundSet.has(w.id)
          ? {
              ...w,
              settlement_id: newInvoice.id,
              is_lcr: false,
              billing_customer_id:
                w.customer_id !== customerId ? customerId : w.billing_customer_id,
              updated_at: new Date().toISOString()
            }
          : w
      )
    );
    setInvoices((prev) => [
      newInvoice,
      ...prev.filter((inv) => !replaceIds.includes(inv.id))
    ]);
    return newInvoice;
  };

  const updateInvoice = (invoiceId: string, patch: Partial<Invoice>) => {
    const existing = invoices.find(i => i.id === invoiceId);
    if (!existing) return;

    const nextCustomerId = patch.customer_id ?? existing.customer_id;
    const cust = customers.find(c => c.id === nextCustomerId);
    const nextBillingName =
      patch.billing_customer_name !== undefined
        ? patch.billing_customer_name
        : patch.customer_id && cust
          ? cust.name
          : existing.billing_customer_name;

    const nextTotal =
      patch.total_amount !== undefined
        ? Math.round(patch.total_amount * 100) / 100
        : existing.total_amount;

    let nextPayments = patch.payments !== undefined ? patch.payments : [...existing.payments];
    let nextStatus = patch.status ?? existing.status;
    let nextPaidInCash =
      patch.paid_in_cash !== undefined ? patch.paid_in_cash : Boolean(existing.paid_in_cash);

    const linkedStornoIdsToDelete: string[] = [];

    if (!existing.is_storno) {
      const currentPaid = nextPayments.reduce((s, p) => s + p.amount, 0);

      if (patch.status === 'paid' && currentPaid < nextTotal) {
        const diff = Math.round((nextTotal - currentPaid) * 100) / 100;
        nextPayments = [
          ...nextPayments,
          {
            id: `pay-${Date.now()}`,
            date: patch.issue_date || existing.issue_date || getTodayLocalIso(),
            amount: diff,
            is_reversal: false,
            reversal_of: null,
            note: 'Zahlung erfasst (Bearbeitung)'
          }
        ];
      } else if (patch.status === 'unpaid' && existing.status !== 'unpaid') {
        nextPayments = [];
        nextPaidInCash = false;
      } else if (patch.status === undefined && nextStatus !== 'cancelled') {
        nextStatus =
          currentPaid >= nextTotal && nextTotal > 0
            ? 'paid'
            : currentPaid > 0
              ? 'partially_paid'
              : 'unpaid';
      }

      // Wenn eine stornierte Rechnung wieder in den Offen-/Bezahlt-Status versetzt wird, verknüpfte Stornobelege endgültig entfernen
      if (existing.status === 'cancelled' && nextStatus !== 'cancelled') {
        for (const inv of invoices) {
          if (inv.is_storno && inv.storno_reference_id === invoiceId) {
            linkedStornoIdsToDelete.push(inv.id);
          }
        }
      }

      // Synchronisiere Arbeitsaufzeichnungen bei Statuswechsel auf/von Storniert oder Änderung der zugeordneten Arbeiten
      if (nextStatus === 'cancelled' && existing.status !== 'cancelled') {
        const releaseIds = new Set(existing.work_record_ids);
        setWorkRecords(prev =>
          prev.map(w =>
            w.settlement_id === invoiceId || releaseIds.has(w.id)
              ? { ...w, settlement_id: null }
              : w
          )
        );
      } else if (existing.status === 'cancelled' && nextStatus !== 'cancelled') {
        const targetRecordIds = patch.work_record_ids ?? existing.work_record_ids;
        setWorkRecords(prev =>
          prev.map(w =>
            targetRecordIds.includes(w.id) && !w.settlement_id && !w.is_lcr
              ? { ...w, settlement_id: invoiceId }
              : w
          )
        );
      } else if (patch.work_record_ids !== undefined && nextStatus !== 'cancelled') {
        const nextSet = new Set(patch.work_record_ids);
        const prevSet = new Set(existing.work_record_ids);
        setWorkRecords(prev =>
          prev.map(w => {
            if (nextSet.has(w.id) && w.settlement_id !== invoiceId) {
              return {
                ...w,
                settlement_id: invoiceId,
                is_lcr: false,
                updated_at: new Date().toISOString()
              };
            }
            if (!nextSet.has(w.id) && (w.settlement_id === invoiceId || prevSet.has(w.id))) {
              return {
                ...w,
                settlement_id: null,
                updated_at: new Date().toISOString()
              };
            }
            return w;
          })
        );
      }
    }

    // Wenn total_amount geändert wurde und die Rechnung genau 1 Pauschal-/Hauptposition hat, Positionsbetrag synchron halten
    let nextLineItems = patch.line_items !== undefined ? patch.line_items : existing.line_items;
    if (
      patch.line_items === undefined &&
      patch.total_amount !== undefined &&
      nextLineItems &&
      nextLineItems.length === 1
    ) {
      nextLineItems = [
        {
          ...nextLineItems[0],
          unit_price_label: `${nextTotal.toFixed(2).replace('.', ',')} €`,
          amount: nextTotal
        }
      ];
    }

    const finalPaid = nextPayments.reduce((s, p) => s + p.amount, 0);
    const nextOpenRefund =
      nextStatus === 'cancelled' && !existing.is_storno ? Math.max(0, finalPaid) : 0;

    setInvoices(prev =>
      prev
        .filter(inv => !linkedStornoIdsToDelete.includes(inv.id))
        .map(inv =>
          inv.id === invoiceId
            ? {
                ...inv,
                ...patch,
                customer_id: nextCustomerId,
                billing_customer_name: nextBillingName,
                line_items: nextLineItems,
                total_amount: nextTotal,
                paid_in_cash: nextPaidInCash,
                payments: nextPayments,
                status: nextStatus,
                storno_reason: nextStatus === 'cancelled' ? (patch.storno_reason ?? inv.storno_reason) : null,
                open_refund_amount:
                  patch.open_refund_amount !== undefined ? patch.open_refund_amount : nextOpenRefund
              }
            : inv
        )
    );
  };

  const resetInvoiceToOpen = (invoiceId: string) => {
    const target = invoices.find(i => i.id === invoiceId);
    if (!target) return;

    // Wenn ein Stornobeleg übergeben wird, die zugehörige Originalrechnung in den Offenstatus versetzen
    if (target.is_storno && target.storno_reference_id) {
      deleteInvoice(target.id);
      return;
    }

    const snapshotInvoices = [...invoices];
    const snapshotWorkRecords = [...workRecords];

    const linkedStornos = invoices.filter(
      i => i.is_storno && i.storno_reference_id === invoiceId
    );
    const stornoIds = new Set(linkedStornos.map(s => s.id));

    // Gebundene Arbeiten der Rechnung wieder aktiv an die Rechnung binden (falls sie zuvor storniert war)
    const boundIds = new Set(target.work_record_ids);
    const updatedRecords = workRecords.map(w =>
      boundIds.has(w.id) && (!w.settlement_id || w.settlement_id === invoiceId)
        ? { ...w, settlement_id: invoiceId, is_lcr: false }
        : w
    );
    setWorkRecords(updatedRecords);

    // Verrechnete Gesamtsumme anhand der Positionen bzw. verknüpften Arbeiten aktualisieren
    const actualBound = updatedRecords.filter(
      w => w.settlement_id === invoiceId || boundIds.has(w.id)
    );
    const boundSum =
      Math.round(actualBound.reduce((s, r) => s + (r.accounting_amount || 0), 0) * 100) / 100;
    const lineItemSum =
      target.line_items && target.line_items.length > 0
        ? Math.round(target.line_items.reduce((s, li) => s + li.amount, 0) * 100) / 100
        : 0;
    const refreshedTotal =
      target.is_pauschal
        ? target.total_amount > 0
          ? target.total_amount
          : boundSum
        : lineItemSum > 0
          ? lineItemSum
          : boundSum > 0
            ? boundSum
            : target.total_amount;

    setInvoices(prev =>
      prev
        .filter(i => !stornoIds.has(i.id))
        .map(i =>
          i.id === invoiceId
            ? {
                ...i,
                status: 'unpaid',
                payments: [],
                paid_in_cash: false,
                open_refund_amount: 0,
                storno_reason: null,
                total_amount: refreshedTotal
              }
            : i
        )
    );

    setUndoToast({
      visible: true,
      message: `${target.invoice_number} auf Offen gesetzt`,
      actionLabel: 'Rückgängig',
      onUndo: () => {
        setInvoices(snapshotInvoices);
        setWorkRecords(snapshotWorkRecords);
      }
    });
  };

  const deleteInvoice = (invoiceId: string) => {
    const target = invoices.find(i => i.id === invoiceId);
    if (!target) return;

    if (target.is_storno) {
      // Wenn ein Stornobeleg selbst gelöscht wird: Ursprüngliche Rechnung reaktivieren, falls vorhanden
      const origId = target.storno_reference_id;
      const otherStornoExists =
        origId !== null &&
        invoices.some(i => i.id !== invoiceId && i.is_storno && i.storno_reference_id === origId);
      const origInvoice = origId ? invoices.find(i => i.id === origId) : undefined;

      if (selectedInvoiceId === invoiceId) {
        setSelectedInvoiceId(null);
      }
      if (sendingInvoiceId === invoiceId) {
        setSendingInvoiceId(null);
      }
      setReturnStack(prev =>
        prev.map(entry => (entry.invoiceId === invoiceId ? { ...entry, invoiceId: null } : entry))
      );

      setInvoices(prev =>
        prev
          .filter(i => i.id !== invoiceId)
          .map(i => {
            if (origId && i.id === origId && !otherStornoExists) {
              const paidSum = i.payments.reduce((s, p) => s + p.amount, 0);
              const restoredStatus =
                paidSum >= i.total_amount && i.total_amount > 0
                  ? 'paid'
                  : paidSum > 0
                    ? 'partially_paid'
                    : 'unpaid';
              return {
                ...i,
                status: restoredStatus,
                storno_reason: null,
                open_refund_amount: 0
              };
            }
            return i;
          })
      );

      if (origInvoice && !otherStornoExists) {
        setWorkRecords(prev =>
          prev.map(w =>
            origInvoice.work_record_ids.includes(w.id) && !w.settlement_id && !w.is_lcr
              ? { ...w, settlement_id: origInvoice.id }
              : w
          )
        );
      }
    } else {
      // Originalrechnung wird entfernt -> Zugehörige Stornorechnungen ebenfalls endgültig löschen,
      // gebundene Arbeiten in den Offenstatus versetzen und gelöschte Rechnungen nirgends vermerken oder speichern.
      const linkedStornos = invoices.filter(
        i =>
          i.is_storno &&
          (i.storno_reference_id === invoiceId ||
            (target.invoice_number && i.storno_reason?.includes(target.invoice_number)))
      );
      const deleteIds = new Set([invoiceId, ...linkedStornos.map(s => s.id)]);

      if (selectedInvoiceId && deleteIds.has(selectedInvoiceId)) {
        setSelectedInvoiceId(null);
      }
      if (sendingInvoiceId && deleteIds.has(sendingInvoiceId)) {
        setSendingInvoiceId(null);
      }
      setReturnStack(prev =>
        prev.map(entry =>
          entry.invoiceId && deleteIds.has(entry.invoiceId)
            ? { ...entry, invoiceId: null }
            : entry
        )
      );

      const boundWorkIds = new Set(target.work_record_ids);

      setInvoices(prev =>
        prev
          .filter(i => !deleteIds.has(i.id))
          .map(i => {
            const nextMerged = i.merged_invoice_ids?.filter(mid => !deleteIds.has(mid));
            return {
              ...i,
              merged_invoice_ids: nextMerged && nextMerged.length > 0 ? nextMerged : undefined
            };
          })
      );

      setWorkRecords(prev =>
        prev.map(w =>
          w.settlement_id === invoiceId ||
          (boundWorkIds.has(w.id) && (!w.settlement_id || w.settlement_id === invoiceId))
            ? { ...w, settlement_id: null, is_lcr: false, updated_at: new Date().toISOString() }
            : w
        )
      );
    }
  };

  // Pay invoice immediately with instant undo protection (REQ-018, ILL-007, CONS-10)
  const payInvoice = (invoiceId: string, customAmount?: number, customDate?: string) => {
    const targetInvoice = invoices.find(i => i.id === invoiceId);
    if (!targetInvoice) return;

    const remaining =
      Math.round(
        (targetInvoice.total_amount -
          targetInvoice.payments.reduce((s, p) => s + p.amount, 0)) *
          100
      ) / 100;
    const amountToPay =
      customAmount !== undefined ? Math.round(customAmount * 100) / 100 : remaining;
    if (amountToPay <= 0) return;
    const paymentDate = customDate || getTodayLocalIso();
    const snapshotInvoices = [...invoices];

    const note =
      customAmount === undefined ? 'Vollständige Zahlung verbucht' : 'Teilzahlung gebucht';
    executePayment(invoiceId, amountToPay, paymentDate, note);

    setUndoToast({
      visible: true,
      message: `Zahlung von ${amountToPay.toFixed(2).replace('.', ',')} € verbucht`,
      actionLabel: 'Rückgängig',
      onUndo: () => {
        setInvoices(snapshotInvoices);
        setUndoToast(null);
      }
    });
  };

  const executePayment = (invoiceId: string, amount: number, date: string, note: string) => {
    setInvoices(prev => prev.map(inv => {
      if (inv.id === invoiceId) {
        const newPayment: PaymentItem = {
          id: `pay-${Date.now()}`,
          date,
          amount,
          is_reversal: false,
          reversal_of: null,
          note
        };
        const allPayments = [...inv.payments, newPayment];
        const totalPaid = allPayments.reduce((s, p) => s + p.amount, 0);
        const status = totalPaid >= inv.total_amount ? 'paid' : (totalPaid > 0 ? 'partially_paid' : 'unpaid');
        return {
          ...inv,
          payments: allPayments,
          status: status
        };
      }
      return inv;
    }));
  };

  const updatePayment = (invoiceId: string, paymentId: string, patch: Partial<PaymentItem>) => {
    setInvoices(prev =>
      prev.map(inv => {
        if (inv.id !== invoiceId) return inv;
        const updatedPayments = inv.payments.map(p =>
          p.id === paymentId
            ? {
                ...p,
                ...patch,
                amount:
                  patch.amount !== undefined ? Math.round(patch.amount * 100) / 100 : p.amount
              }
            : p
        );
        const totalPaid = Math.round(updatedPayments.reduce((s, p) => s + p.amount, 0) * 100) / 100;
        const nextStatus =
          inv.status === 'cancelled'
            ? 'cancelled'
            : totalPaid >= inv.total_amount && inv.total_amount > 0
              ? 'paid'
              : totalPaid > 0
                ? 'partially_paid'
                : 'unpaid';
        const nextRefund =
          inv.status === 'cancelled' && !inv.is_storno ? Math.max(0, totalPaid) : inv.open_refund_amount;

        return {
          ...inv,
          payments: updatedPayments,
          status: nextStatus,
          open_refund_amount: nextRefund
        };
      })
    );
  };

  const deletePayment = (invoiceId: string, paymentId: string) => {
    const snapshotInvoices = [...invoices];
    setInvoices(prev =>
      prev.map(inv => {
        if (inv.id !== invoiceId) return inv;
        const updatedPayments = inv.payments.filter(p => p.id !== paymentId);
        const totalPaid = Math.round(updatedPayments.reduce((s, p) => s + p.amount, 0) * 100) / 100;
        const nextStatus =
          inv.status === 'cancelled'
            ? 'cancelled'
            : totalPaid >= inv.total_amount && inv.total_amount > 0
              ? 'paid'
              : totalPaid > 0
                ? 'partially_paid'
                : 'unpaid';
        const nextRefund =
          inv.status === 'cancelled' && !inv.is_storno ? Math.max(0, totalPaid) : inv.open_refund_amount;

        return {
          ...inv,
          payments: updatedPayments,
          status: nextStatus,
          open_refund_amount: nextRefund
        };
      })
    );

    setUndoToast({
      visible: true,
      message: 'Zahlungseintrag gelöscht',
      actionLabel: 'Rückgängig',
      onUndo: () => {
        setInvoices(snapshotInvoices);
      }
    });
  };

  // Payment correction / Gegenbuchung (ILL-008)
  const correctPayment = (invoiceId: string, paymentId: string, reason: string) => {
    setInvoices(prev => prev.map(inv => {
      if (inv.id === invoiceId) {
        const origPayment = inv.payments.find(p => p.id === paymentId);
        if (!origPayment) return inv;

        const reversalPayment: PaymentItem = {
          id: `rev-${Date.now()}`,
          date: getTodayLocalIso(),
          amount: -origPayment.amount,
          is_reversal: true,
          reversal_of: origPayment.id,
          note: `Gegenbuchung: ${reason}`
        };

        const updatedPayments = [...inv.payments, reversalPayment];
        const totalPaid = updatedPayments.reduce((s, p) => s + p.amount, 0);
        const status = totalPaid >= inv.total_amount ? 'paid' : (totalPaid > 0 ? 'partially_paid' : 'unpaid');

        return {
          ...inv,
          payments: updatedPayments,
          status
        };
      }
      return inv;
    }));
  };

  // Storno / Rechnungsstorno (ILL-008, ILL-009)
  const stornoInvoice = (invoiceId: string, reason: string): Invoice => {
    const orig = invoices.find(i => i.id === invoiceId);
    if (!orig) throw new Error('Rechnung nicht gefunden');

    const totalPaid = orig.payments.reduce((s, p) => s + p.amount, 0);

    const existingStornoNums = invoices
      .filter(i => i.is_storno)
      .map(i => {
        const m = i.invoice_number.match(/S(\d+)/);
        return m ? parseInt(m[1], 10) : 0;
      });
    const nextStornoSeq = (existingStornoNums.length > 0 ? Math.max(...existingStornoNums) : 0) + 1;
    const stornoYear = getTodayLocalIso().slice(0, 4);
    const stornoNum = `RE-S${String(nextStornoSeq).padStart(2, '0')}/${stornoYear}`;

    const stornoItems = orig.line_items?.map(li => ({
      ...li,
      id: `storno-${li.id}`,
      amount: -Math.abs(li.amount)
    }));

    const stornoToday = getTodayLocalIso();
    const stornoDoc: Invoice = {
      id: `storno-${Date.now()}`,
      invoice_number: stornoNum,
      customer_id: orig.customer_id,
      billing_customer_name: orig.billing_customer_name,
      recipient_street: orig.recipient_street,
      recipient_zip: orig.recipient_zip,
      recipient_city: orig.recipient_city,
      service_period: orig.service_period,
      line_items: stornoItems,
      issue_date: stornoToday,
      due_date: stornoToday,
      total_amount: -orig.total_amount,
      status: 'cancelled',
      work_record_ids: orig.work_record_ids,
      is_storno: true,
      storno_reference_id: orig.id,
      storno_reason: reason,
      payments: [],
      open_refund_amount: totalPaid > 0 ? totalPaid : 0,
      sent_at: null,
      sent_via: null
    };

    // Mark original invoice as cancelled; if paid, set open_refund_amount
    setInvoices(prev => [
      stornoDoc,
      ...prev.map(i => i.id === invoiceId ? {
        ...i,
        status: 'cancelled' as const,
        open_refund_amount: totalPaid
      } : i)
    ]);

    // Unbind work records so they become open again (unless L.C.R.)
    setWorkRecords(prev => prev.map(w => orig.work_record_ids.includes(w.id) ? { ...w, settlement_id: null } : w));

    return stornoDoc;
  };

  // Record refund for paid cancelled invoice (ILL-009)
  // Wichtig: Die negative Rückzahlungsbuchung darf nur 1x (auf der Originalrechnung) verbucht werden,
  // damit sie in der Einnahmen-Ausgaben-Rechnung (GuV) nicht doppelt abgezogen wird.
  const recordRefund = (invoiceId: string, amount: number, note: string) => {
    const todayIso = getTodayLocalIso();
    const cleanAmount = Math.max(0, Math.round(amount * 100) / 100);
    if (cleanAmount <= 0) return;

    setInvoices(prev =>
      prev.map(inv => {
        if (inv.id === invoiceId) {
          const remainingRefund = Math.max(
            0,
            Math.round((inv.open_refund_amount - cleanAmount) * 100) / 100
          );
          const refundPayment: PaymentItem = {
            id: `ref-${Date.now()}`,
            date: todayIso,
            amount: -cleanAmount,
            is_reversal: false,
            reversal_of: null,
            note: `Tatsächliche Rückzahlung: ${note}`
          };
          return {
            ...inv,
            open_refund_amount: remainingRefund,
            payments: [...inv.payments, refundPayment]
          };
        }
        if (inv.storno_reference_id === invoiceId) {
          const remainingRefund = Math.max(
            0,
            Math.round((inv.open_refund_amount - cleanAmount) * 100) / 100
          );
          return {
            ...inv,
            open_refund_amount: remainingRefund
          };
        }
        return inv;
      })
    );
  };

  // Equipment & Zubehör (Universelle Geräteverwaltung Infinity)
  const addEquipment = (eq: Partial<Equipment>): Equipment => {
    const nowIso = new Date().toISOString();
    const itemType = eq.item_type || 'geraet';
    const intervalMonths = eq.interval_months || 6;
    const lastMaint = eq.last_maintenance || getTodayLocalIso();
    const manufacturer = (eq.manufacturer || '').trim();
    const model = (eq.model || '').trim();
    const rawName = (eq.name || '').trim();
    const resolvedName =
      rawName ||
      [manufacturer, model].filter(Boolean).join(' ').trim() ||
      (eq.category || '').trim() ||
      (itemType === 'zubehoer' ? 'Zubehör' : 'Gerät');

    const dynamicFields: EquipmentDynamicField[] = resolveEquipmentDynamicFields(eq);
    const syncedSpecs = syncSpecsFromDynamicFields(dynamicFields);
    for (const [k, v] of Object.entries(eq.specs || {})) {
      if (
        k !== 'created_at' &&
        k !== 'updated_at' &&
        k !== 'has_photo' &&
        k !== 'photo_count' &&
        v !== undefined &&
        v !== null &&
        String(v).trim() !== '' &&
        !(k in syncedSpecs)
      ) {
        syncedSpecs[k.trim()] = String(v).trim();
      }
    }

    const normalizedImages: EquipmentImage[] = resolveEquipmentImages({
      ...eq,
      name: resolvedName
    });
    const primaryPhoto = resolvePrimaryEquipmentPhoto({
      ...eq,
      images: normalizedImages
    });
    const normalizedDocs: EquipmentDocument[] = resolveEquipmentDocuments(eq);

    const newEq: Equipment = {
      id: eq.id || `eq-${Date.now()}`,
      item_type: itemType,
      category: (eq.category || '').trim() || (itemType === 'zubehoer' ? 'Zubehör' : 'Allgemein'),
      parent_equipment_id: eq.parent_equipment_id || null,
      manufacturer,
      name: resolvedName,
      model,
      serial_number: (eq.serial_number || '').trim(),
      purchase_date: eq.purchase_date ? eq.purchase_date.trim() : null,
      purchase_price:
        eq.purchase_price !== undefined && eq.purchase_price !== null && Number.isFinite(Number(eq.purchase_price))
          ? Math.round(Number(eq.purchase_price) * 100) / 100
          : null,
      dealer: (eq.dealer || '').trim(),
      photo: primaryPhoto,
      images: normalizedImages,
      documents: normalizedDocs,
      specs: syncedSpecs,
      custom_fields: dynamicFields,
      custom_sections: Array.isArray(eq.custom_sections)
        ? Array.from(new Set(eq.custom_sections.map((s) => s.trim()).filter(Boolean)))
        : [],
      quantity: eq.quantity !== undefined ? eq.quantity : itemType === 'zubehoer' ? 1 : null,
      notes: eq.notes || '',
      status: eq.status || 'einsatzbereit',
      last_maintenance: lastMaint,
      next_maintenance: eq.next_maintenance || addDaysIso(lastMaint, intervalMonths * 30),
      maintenance_plan:
        eq.maintenance_plan !== undefined
          ? eq.maintenance_plan
          : itemType === 'zubehoer'
            ? ''
            : '',
      interval_months: intervalMonths,
      history: eq.history || [],
      created_at: eq.created_at || nowIso,
      updated_at: eq.updated_at || nowIso
    };
    setEquipments(prev => [newEq, ...prev]);
    return newEq;
  };

  const updateEquipment = (id: string, patch: Partial<Equipment>) => {
    setEquipments(prev =>
      prev.map(eq => {
        if (eq.id !== id) return eq;
        const nextIso = nextMonotonicIso(eq.updated_at);
        const mergedCandidate: Equipment = {
          ...eq,
          ...patch
        };

        const manufacturer = (mergedCandidate.manufacturer || '').trim();
        const model = (mergedCandidate.model || '').trim();
        const rawName = (mergedCandidate.name || '').trim();
        const resolvedName =
          rawName ||
          [manufacturer, model].filter(Boolean).join(' ').trim() ||
          eq.name ||
          'Gerät';

        let nextCustomFields: EquipmentDynamicField[];
        let nextSpecs: Record<string, string>;

        if (patch.custom_fields !== undefined) {
          nextCustomFields = resolveEquipmentDynamicFields({
            custom_fields: patch.custom_fields,
            specs: patch.specs !== undefined ? patch.specs : undefined
          });
          nextSpecs = syncSpecsFromDynamicFields(nextCustomFields);
        } else if (patch.specs !== undefined) {
          nextCustomFields = resolveEquipmentDynamicFields({
            custom_fields: eq.custom_fields,
            specs: patch.specs
          });
          nextSpecs = syncSpecsFromDynamicFields(nextCustomFields);
        } else {
          nextCustomFields = resolveEquipmentDynamicFields(eq);
          nextSpecs = eq.specs || syncSpecsFromDynamicFields(nextCustomFields);
        }

        let nextImages: EquipmentImage[];
        let nextPhoto: string | null;
        if (patch.images !== undefined) {
          nextImages = resolveEquipmentImages({
            images: patch.images,
            photo: patch.photo !== undefined ? patch.photo : undefined,
            name: resolvedName
          });
          nextPhoto = resolvePrimaryEquipmentPhoto({ images: nextImages, photo: null });
        } else if (patch.photo !== undefined) {
          if (patch.photo === null) {
            const existingImgs = resolveEquipmentImages(eq).filter((img) => img.url !== eq.photo);
            nextImages = resolveEquipmentImages({ images: existingImgs, photo: null });
            nextPhoto = resolvePrimaryEquipmentPhoto({ images: nextImages, photo: null });
          } else {
            const existingImgs = resolveEquipmentImages(eq).map((img) => ({
              ...img,
              is_primary: img.url === patch.photo
            }));
            if (!existingImgs.some((img) => img.url === patch.photo)) {
              existingImgs.unshift({
                id: `img-${Date.now()}`,
                url: patch.photo,
                title: resolvedName,
                is_primary: true,
                source: 'own',
                created_at: nextIso
              });
            }
            nextImages = resolveEquipmentImages({ images: existingImgs, photo: patch.photo });
            nextPhoto = patch.photo;
          }
        } else {
          nextImages = resolveEquipmentImages(eq);
          nextPhoto = resolvePrimaryEquipmentPhoto({ images: nextImages, photo: eq.photo });
        }

        const nextDocs =
          patch.documents !== undefined
            ? resolveEquipmentDocuments({ documents: patch.documents })
            : resolveEquipmentDocuments(eq);

        return {
          ...eq,
          ...patch,
          manufacturer,
          model,
          name: resolvedName,
          serial_number: (mergedCandidate.serial_number || '').trim(),
          purchase_date: mergedCandidate.purchase_date ? mergedCandidate.purchase_date.trim() : null,
          purchase_price:
            mergedCandidate.purchase_price !== undefined &&
            mergedCandidate.purchase_price !== null &&
            Number.isFinite(Number(mergedCandidate.purchase_price))
              ? Math.round(Number(mergedCandidate.purchase_price) * 100) / 100
              : null,
          dealer: (mergedCandidate.dealer || '').trim(),
          photo: nextPhoto,
          images: nextImages,
          documents: nextDocs,
          specs: nextSpecs,
          custom_fields: nextCustomFields,
          custom_sections:
            patch.custom_sections !== undefined
              ? Array.from(new Set(patch.custom_sections.map((s) => s.trim()).filter(Boolean)))
              : eq.custom_sections || [],
          created_at: eq.created_at || nextIso,
          updated_at: nextIso
        };
      })
    );
  };

  const deleteEquipment = (id: string) => {
    const target = equipments.find(eq => eq.id === id);
    if (!target) return;
    const prevSnapshot = [...equipments];
    const prevDeletedIds = { ...deletedIds };

    recordDeletedTombstones([['equipments', id]]);
    setEquipments(prev =>
      prev
        .filter(eq => eq.id !== id)
        .map(eq =>
          eq.parent_equipment_id === id
            ? { ...eq, parent_equipment_id: null, updated_at: nextMonotonicIso(eq.updated_at) }
            : eq
        )
    );
    if (selectedEquipmentId === id) {
      setSelectedEquipmentId(null);
    }

    const typeLabel = target.item_type === 'zubehoer' ? 'Zubehör' : 'Gerät';
    setUndoToast({
      visible: true,
      message: `${typeLabel} „${target.name}“ gelöscht`,
      actionLabel: 'Rückgängig',
      onUndo: () => {
        setEquipments(prevSnapshot);
        setDeletedIds(prevDeletedIds);
      }
    });
  };

  const recordMaintenance = (
    equipmentId: string,
    plan: string,
    note: string,
    nextDate: string,
    performedDate?: string
  ) => {
    const maintDate = performedDate?.trim() || getTodayLocalIso();
    setEquipments(prev =>
      prev.map(eq => {
        if (eq.id === equipmentId) {
          const nextIso = nextMonotonicIso(eq.updated_at);
          return {
            ...eq,
            status: 'einsatzbereit',
            last_maintenance: maintDate,
            next_maintenance: nextDate,
            maintenance_plan: plan,
            history: [{ date: maintDate, note, plan }, ...(eq.history || [])],
            created_at: eq.created_at || nextIso,
            updated_at: nextIso
          };
        }
        return eq;
      })
    );
  };

  const addMaterial = (mat: Partial<Material>): Material => {
    const newMat: Material = {
      id: mat.id || `mat-${Date.now()}`,
      entry_id: mat.entry_id,
      name: mat.name?.trim() || 'Neues Material',
      unit: mat.unit || 'Stück',
      price_per_unit: mat.price_per_unit !== undefined ? mat.price_per_unit : null,
      cost_price_per_unit: mat.cost_price_per_unit || null,
      category: mat.category || 'Allgemein',
      item_number: mat.item_number || '',
      notes: mat.notes || '',
      active: mat.active ?? true,
      created_at: mat.created_at || new Date().toISOString(),
      updated_at: mat.updated_at || new Date().toISOString()
    };
    setMaterials(prev => [...prev, newMat]);
    return newMat;
  };

  const updateMaterial = (id: string, mat: Partial<Material>) => {
    setMaterials(prev => prev.map(m => m.id === id ? { ...m, ...mat, updated_at: nextMonotonicIso(m.updated_at) } : m));
  };

  const deleteMaterial = (id: string) => {
    const target = materials.find(m => m.id === id);
    if (!target) return;
    const snapshot = [...materials];
    const prevDeletedIds = { ...deletedIds };
    recordDeletedTombstones([['materials', id]]);
    setMaterials(prev => prev.filter(m => m.id !== id));
    if (selectedMaterialId === id) {
      setSelectedMaterialId(null);
    }
    setUndoToast({
      visible: true,
      message: `Material „${target.name}“ gelöscht`,
      actionLabel: 'Rückgängig',
      onUndo: () => {
        setMaterials(snapshot);
        setDeletedIds(prevDeletedIds);
      }
    });
  };

  const addExpense = (exp: Omit<BusinessExpense, 'id'> & { id?: string }): BusinessExpense => {
    const nowIso = new Date().toISOString();
    const newExp: BusinessExpense = {
      id: exp.id || `exp-${Date.now()}`,
      date: exp.date || getTodayLocalIso(),
      title: exp.title.trim() || 'Betriebsausgabe',
      amount: Math.max(0, Math.round(exp.amount * 100) / 100),
      category: exp.category || 'sonstiges',
      useful_life_years: exp.useful_life_years ?? null,
      notes: exp.notes?.trim() || '',
      created_at: exp.created_at || nowIso,
      updated_at: exp.updated_at || nowIso
    };
    setExpenses(prev => [newExp, ...prev]);
    return newExp;
  };

  const updateExpense = (id: string, patch: Partial<BusinessExpense>) => {
    setExpenses(prev =>
      prev.map(e => {
        if (e.id !== id) return e;
        const nextIso = nextMonotonicIso(e.updated_at);
        return {
          ...e,
          ...patch,
          amount:
            patch.amount !== undefined
              ? Math.max(0, Math.round(patch.amount * 100) / 100)
              : e.amount,
          created_at: e.created_at || nextIso,
          updated_at: nextIso
        };
      })
    );
  };

  const deleteExpense = (id: string) => {
    const target = expenses.find(e => e.id === id);
    if (!target) return;
    const snapshot = [...expenses];
    const prevDeletedIds = { ...deletedIds };
    recordDeletedTombstones([['expenses', id]]);
    setExpenses(prev => prev.filter(e => e.id !== id));

    setUndoToast({
      visible: true,
      message: `Ausgabe „${target.title}“ gelöscht`,
      actionLabel: 'Rückgängig',
      onUndo: () => {
        setExpenses(snapshot);
        setDeletedIds(prevDeletedIds);
      }
    });
  };

  const updateTaxSettings = (patch: Partial<TaxSettings>) => {
    setTaxSettings(prev => ({ ...prev, ...patch }));
  };

  // Backup & Restore (REQ-020 bis REQ-022, M12 – echt verifiziertes ZIP über Kotlin SAF auf Pixel 10 Pro + schlankes Web-Notfall-Backup)
  const performBackup = async (forcePickTarget = false): Promise<boolean> => {
    const nowIso = new Date().toISOString();
    const backupData = {
      version: '1.0.3',
      date: nowIso,
      customers,
      properties,
      appointments,
      workRecords,
      invoices,
      equipments,
      materials,
      inquiries,
      offers,
      orders,
      expenses,
      taxSettings,
      deletedIds
    };
    const lightBackupData = buildLightWebBackupObject(backupData);
    const jsonPayload = JSON.stringify(backupData);
    const lightJsonPayload = JSON.stringify(lightBackupData);
    safeSetLocalStorage('hausgarten_backup_file', isNativeAndroidApp() ? jsonPayload : lightJsonPayload);

    if (isNativeAndroidApp()) {
      try {
        const res = await runNativeVerifiedBackup(jsonPayload, forcePickTarget);
        if (!res.ok) return false;
        const verifiedTime = res.isoTimestamp || nowIso;
        setLastBackupDate(verifiedTime);
        safeSetLocalStorage(`${STORAGE_KEY}_lastBackupDate`, verifiedTime);
        return true;
      } catch {
        return false;
      }
    }

    setLastBackupDate(nowIso);
    safeSetLocalStorage(`${STORAGE_KEY}_lastBackupDate`, nowIso);
    return true;
  };

  const importBackupData = (data: Record<string, unknown>, label?: string): boolean => {
    if (!data || typeof data !== 'object') return false;
    const normalizedSource = isNativeAndroidApp() ? data : buildLightWebBackupObject(data);

    const prevSnapshot = {
      customers: [...customers],
      properties: [...properties],
      appointments: [...appointments],
      workRecords: [...workRecords],
      invoices: [...invoices],
      equipments: [...equipments],
      materials: [...materials],
      inquiries: [...inquiries],
      offers: [...offers],
      orders: [...orders],
      expenses: [...expenses],
      taxSettings: { ...taxSettings },
      deletedIds: { ...deletedIds }
    };

    if (Array.isArray(normalizedSource.customers)) setCustomers(normalizedSource.customers as Customer[]);
    if (Array.isArray(normalizedSource.properties)) setProperties(normalizedSource.properties as CustomerProperty[]);
    if (Array.isArray(normalizedSource.appointments)) setAppointments(normalizedSource.appointments as Appointment[]);
    if (Array.isArray(normalizedSource.workRecords)) setWorkRecords(normalizedSource.workRecords as WorkRecord[]);
    if (Array.isArray(normalizedSource.invoices)) setInvoices(normalizedSource.invoices as Invoice[]);
    if (Array.isArray(normalizedSource.equipments)) setEquipments(normalizedSource.equipments as Equipment[]);
    if (Array.isArray(normalizedSource.materials)) setMaterials(normalizedSource.materials as Material[]);
    if (Array.isArray(normalizedSource.inquiries)) setInquiries(normalizedSource.inquiries as Inquiry[]);
    if (Array.isArray(normalizedSource.offers)) setOffers(normalizedSource.offers as Offer[]);
    if (Array.isArray(normalizedSource.orders)) setOrders(normalizedSource.orders as Order[]);
    if (Array.isArray(normalizedSource.expenses)) setExpenses(normalizedSource.expenses as BusinessExpense[]);
    if (normalizedSource.taxSettings && typeof normalizedSource.taxSettings === 'object') {
      setTaxSettings({ ...defaultTaxSettings, ...(normalizedSource.taxSettings as Partial<TaxSettings>) });
    }
    if (normalizedSource.deletedIds && typeof normalizedSource.deletedIds === 'object') {
      setDeletedIds(capClientTombstones(normalizedSource.deletedIds as DeletedTombstoneMap));
    }

    const backupDateStr =
      typeof normalizedSource.date === 'string' && normalizedSource.date.length >= 10
        ? normalizedSource.date
        : new Date().toISOString();
    setLastBackupDate(backupDateStr);
    safeSetLocalStorage(`${STORAGE_KEY}_lastBackupDate`, backupDateStr);
    safeSetLocalStorage('hausgarten_backup_file', JSON.stringify(normalizedSource));

    setUndoToast({
      visible: true,
      message: label
        ? `Notfall-Sicherung (${label}) übernommen`
        : 'Sicherung erfolgreich wiederhergestellt',
      actionLabel: 'Rückgängig',
      onUndo: () => {
        setCustomers(prevSnapshot.customers);
        setProperties(prevSnapshot.properties);
        setAppointments(prevSnapshot.appointments);
        setWorkRecords(prevSnapshot.workRecords);
        setInvoices(prevSnapshot.invoices);
        setEquipments(prevSnapshot.equipments);
        setMaterials(prevSnapshot.materials);
        setInquiries(prevSnapshot.inquiries);
        setOffers(prevSnapshot.offers);
        setOrders(prevSnapshot.orders);
        setExpenses(prevSnapshot.expenses);
        setTaxSettings(prevSnapshot.taxSettings);
        setDeletedIds(prevSnapshot.deletedIds);
      }
    });

    return true;
  };

  const restoreBackup = async (pickExternalFile = false): Promise<boolean> => {
    try {
      let rawBackup: string | null = null;
      if (isNativeAndroidApp()) {
        rawBackup = await restoreNativeVerifiedBackup(pickExternalFile);
      } else {
        rawBackup = localStorage.getItem('hausgarten_backup_file');
      }
      if (!rawBackup) return false;

      const data = JSON.parse(rawBackup) as Record<string, unknown>;
      return importBackupData(data);
    } catch {
      return false;
    }
  };

  return (
    <AppContext.Provider
      value={{
        currentScreen,
        setCurrentScreen,
        screenHistory,
        canGoBack,
        canSystemGoBack,
        navigate,
        switchMainTab,
        goBack,
        triggerSystemBack,
        registerLocalBackLayer,
        selectedCustomerId,
        setSelectedCustomerId,
        customerTab,
        setCustomerTab,
        customerWorkViewOpen,
        setCustomerWorkViewOpen,
        customerTermineViewOpen,
        setCustomerTermineViewOpen,
        selectedPropertyId,
        setSelectedPropertyId,
        selectedInvoiceId,
        setSelectedInvoiceId,
        selectedWorkRecordId,
        setSelectedWorkRecordId,
        selectedEquipmentId,
        setSelectedEquipmentId,
        selectedMaterialId,
        setSelectedMaterialId,
        sendingInvoiceId,
        setSendingInvoiceId,
        preselectedWorkRecordIds,
        setPreselectedWorkRecordIds,
        prefilledWorkTitle,
        setPrefilledWorkTitle,
        selectedPlanungDate,
        setSelectedPlanungDate,
        isPlusMenuOpen,
        setIsPlusMenuOpen,
        isThreeDotsMenuOpen,
        setIsThreeDotsMenuOpen,
        isSearchOpen,
        setIsSearchOpen,
        activeModal,
        setActiveModal,
        customers,
        properties,
        appointments,
        workRecords,
        invoices,
        inquiries,
        offers,
        orders,
        equipments,
        materials,
        expenses,
        taxSettings,
        undoToast,
        setUndoToast,
        addAppointment,
        updateAppointment,
        deleteAppointment,
        addCustomer,
        updateCustomer,
        deleteCustomer,
        addProperty,
        updateProperty,
        deleteProperty,
        addWorkRecord,
        updateWorkRecord,
        deleteWorkRecord,
        deleteWorkRecordsBatch,
        toggleLcrWorkRecord,
        setLcrWorkRecordsBatch,
        createInvoiceFromRecords,
        updateInvoice,
        resetInvoiceToOpen,
        deleteInvoice,
        payInvoice,
        updatePayment,
        deletePayment,
        correctPayment,
        stornoInvoice,
        recordRefund,
        addOrder,
        updateOrder,
        updateOrdersStatusBatch,
        deleteOrder,
        deleteOrdersBatch,
        deleteInquiry,
        deleteOffer,
        addEquipment,
        updateEquipment,
        deleteEquipment,
        recordMaintenance,
        addMaterial,
        updateMaterial,
        deleteMaterial,
        addExpense,
        updateExpense,
        deleteExpense,
        updateTaxSettings,
        lastBackupDate,
        performBackup,
        restoreBackup,
        importBackupData,
        pixelFrameEnabled,
        setPixelFrameEnabled,
        appSyncStatus,
        flushPendingAppSync,
        refreshFromServer,
        calendarSyncState,
        syncCalendarNow
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};

/**
 * Registriert einen lokalen Dialog / Lightbox / Auswahlmodus auf dem Pixel 10 Pro Zurück-Stack (LIFO).
 * Solange `isActive === true`, schließt die Android-Zurück-Geste zuerst diese Ebene.
 */
export function usePixelBackLayer(isActive: boolean, onBack: () => void): void {
  const { registerLocalBackLayer } = useApp();
  const idRef = useRef(`back_${Math.random().toString(36).slice(2, 10)}`);
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!isActive) return;
    return registerLocalBackLayer(idRef.current, onBackRef);
  }, [isActive, registerLocalBackLayer]);
}
