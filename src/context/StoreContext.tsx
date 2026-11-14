import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  CATEGORIES,
  INITIAL_OFFERS,
  INITIAL_ORDERS,
  INITIAL_PRODUCTS,
  INITIAL_SETTINGS,
  STUDIO_IMAGES,
} from '../data/initialCatalog';
import {
  ActiveRoute,
  CartItem,
  CategoryFilterState,
  CategoryId,
  CategoryInfo,
  ClientAccount,
  MpesaPaymentStatus,
  MpesaTransaction,
  Offer,
  Order,
  OrderStatus,
  Product,
  ProductReview,
  SiteSettings,
  BookingConfig,
  ViewingAppointment,
  ViewingBookingStatus,
  ViewingLocation,
  ViewingAuditLog,
  WarrantyRegistration,
} from '../types/store';
import {
  auth,
  collection,
  createUserWithEmailAndPassword,
  db,
  doc,
  fetchOrCreateClientForFirebaseUser,
  googleProvider,
  handleFirestoreError,
  onAuthStateChanged,
  onSnapshot,
  OperationType,
  removeOfferFromFirestore,
  removeProductFromFirestore,
  saveCategoryToFirestore,
  saveClientToFirestore,
  saveMpesaTransactionToFirestore,
  saveOfferToFirestore,
  saveOrderToFirestore,
  deleteOrderFromFirestore,
  saveProductToFirestore,
  saveSettingsToFirestore,
  seedFirestoreIfEmpty,
  sendPasswordResetEmail,
  confirmPasswordReset,
  verifyPasswordResetCode,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  probeFirestoreAccess,
  updateProfile,
  saveViewingAppointmentToFirestore,
  deleteViewingAppointmentFromFirestore,
  saveViewingLocationToFirestore,
  deleteViewingLocationFromFirestore,
  saveBookingConfigToFirestore,
  ensureFirebaseAuth,
} from '../services/firebase';
import {
  DEFAULT_BOOKING_CONFIG,
  DEFAULT_VIEWING_LOCATIONS,
  INITIAL_VIEWING_APPOINTMENTS,
  formatViewingDateDisplay,
  generateDayTimeSlots,
  getCurrentNairobiTime,
  getNairobiDateString,
  isValidKenyanPhone,
  normalizeKenyanPhone,
  parseSlotToMinutes,
} from '../data/viewingConfig';
import { errorTracker } from '../services/errorTracker';
import { analyticsService } from '../services/analyticsService';
import {
  getPageTitleForRoute,
  getUrlForRoute,
  parseRouteFromUrl,
} from '../utils/urlRouter';

export interface EffectivePricing {
  originalPrice: number;
  finalPrice: number;
  hasDiscount: boolean;
  discountAmount: number;
  discountPercentage: number;
  activeOffer?: Offer;
  badgeLabel?: string;
}

const INITIAL_CLIENTS: ClientAccount[] = [];

interface StoreContextValue {
  // Active storefront products (excludes items in 30-day Recycle Bin)
  products: Product[];
  // Products currently in the 30-day Recycle Bin
  deletedProducts: Product[];
  categories: CategoryInfo[];
  offers: Offer[];
  orders: Order[];
  mpesaTransactions: MpesaTransaction[];
  settings: SiteSettings;
  cart: CartItem[];
  savedForLater: CartItem[];
  wishlist: string[];
  compareIds: string[];
  route: ActiveRoute;
  isRouteLoading: boolean;
  isCartOpen: boolean;
  isSearchOpen: boolean;
  isCheckoutOpen: boolean;
  searchQuery: string;
  toastMessage: string | null;

  // Client Auth
  clients: ClientAccount[];
  currentClient: ClientAccount | null;
  isFirebaseConnected: boolean;
  loginClient: (
    email: string,
    password: string
  ) => Promise<{ ok: boolean; requiresMfa?: boolean; client?: ClientAccount; error?: string }>;
  registerClient: (
    data: Omit<ClientAccount, 'id' | 'createdAt'>
  ) => Promise<{ ok: boolean; client?: ClientAccount; error?: string }>;
  loginWithGoogle: () => Promise<{
    ok: boolean;
    client?: ClientAccount;
    error?: string;
  }>;
  logoutClient: () => Promise<void>;
  updateClientProfile: (updates: Partial<ClientAccount>) => void;
  cancelClientOrder: (orderId: string) => void;
  resetPassword: (email: string) => Promise<{ ok: boolean; error?: string }>;
  verifyResetCode: (code: string) => Promise<{ ok: boolean; email?: string; error?: string }>;
  confirmNewPassword: (code: string, newPassword: string) => Promise<{ ok: boolean; error?: string }>;
  passwordResetCode: string | null;
  clearPasswordResetCode: () => void;

  // 6-digit Email OTP Password Reset (NO link flow)
  sendOtpResetCode: (email: string) => Promise<{ ok: boolean; message?: string; error?: string }>;
  verifyOtpResetCode: (email: string, code: string) => Promise<{ ok: boolean; resetToken?: string; error?: string }>;
  completeOtpPasswordReset: (email: string, resetToken: string, newPassword: string) => Promise<{ ok: boolean; message?: string; error?: string }>;

  // Two-Step Verification (MFA / 2FA)
  sendMfaCode: (email: string, purpose?: 'client_login' | 'admin_login') => Promise<{ ok: boolean; message?: string; error?: string }>;
  verifyMfaCode: (email: string, code: string, purpose?: 'client_login' | 'admin_login') => Promise<{ ok: boolean; verified?: boolean; client?: ClientAccount; error?: string }>;
  toggleClientMfa: (email: string, enabled: boolean) => Promise<{ ok: boolean; mfaEnabled?: boolean; error?: string }>;


  // Category Filters (Persisted in Local Storage)
  categoryFilters: Record<string, CategoryFilterState>;
  getCategoryFilters: (catKey: string) => CategoryFilterState;
  setCategoryFilters: (
    catKey: string,
    updates: Partial<CategoryFilterState>
  ) => void;
  resetCategoryFilters: (catKey: string) => void;

  // Admin Auth
  isAdminAuthenticated: boolean;
  authenticateAdmin: (code: string) => Promise<boolean>;
  logoutAdmin: () => void;
  getAdminHeaders: () => Record<string, string>;

  // Navigation & Overlays
  navigate: (nextRoute: ActiveRoute, skipSkeleton?: boolean) => void;
  setIsCartOpen: (open: boolean) => void;
  setIsSearchOpen: (open: boolean) => void;
  setIsCheckoutOpen: (open: boolean) => void;
  setSearchQuery: (q: string) => void;
  showToast: (msg: string) => void;

  // Pricing & Offer helpers
  formatPrice: (amount: number) => string;
  getEffectivePricing: (product: Product) => EffectivePricing;
  isOfferCurrentlyActive: (offer: Offer) => boolean;
  activeOffers: Offer[];
  expiredOrDisabledOffers: Offer[];

  // Cart, Wishlist & Compare actions
  addToCart: (
    productId: string,
    quantity?: number,
    openDrawer?: boolean,
    selectedVariations?: Record<string, string>,
    variationPriceDelta?: number
  ) => void;
  updateCartQuantity: (cartItemKeyOrProductId: string, quantity: number) => void;
  removeFromCart: (cartItemKeyOrProductId: string) => void;
  moveToSavedForLater: (cartItemKeyOrProductId: string) => void;
  moveToCartFromSaved: (cartItemKeyOrProductId: string) => void;
  removeFromSaved: (cartItemKeyOrProductId: string) => void;
  clearCart: () => void;
  toggleWishlist: (productId: string) => void;
  toggleCompare: (productId: string) => void;
  clearCompare: () => void;

  // Checkout & Reviews
  placeOrder: (
    orderData: Omit<Order, 'id' | 'orderNumber' | 'createdAt' | 'status'>
  ) => Order;
  addProductReview: (
    productId: string,
    review: Omit<ProductReview, 'id' | 'date' | 'verified'>
  ) => void;

  // Admin CRUD — Products & 30-Day Recycle Bin
  addProduct: (product: Omit<Product, 'id'>) => Product;
  updateProduct: (id: string, updates: Partial<Product>) => void;
  deleteProduct: (id: string) => void; // Moves to 30-day Recycle Bin
  restoreProduct: (id: string) => void; // Restores from Recycle Bin
  permanentlyDeleteProduct: (id: string) => void; // Permanent purge
  duplicateProduct: (id: string) => Product | undefined;
  getDaysRemainingInRecycleBin: (deletedAt?: string) => number;

  // Admin CRUD — Offers
  addOffer: (offer: Omit<Offer, 'id'>) => Offer;
  updateOffer: (id: string, updates: Partial<Offer>) => void;
  deleteOffer: (id: string) => void;

  // Admin CRUD — Orders, M-Pesa, Settings & Categories
  updateOrderStatus: (
    orderId: string,
    status: OrderStatus,
    trackingNote?: string
  ) => void;
  deleteOrder: (orderId: string) => Promise<boolean>;
  deleteViewingAppointment: (appointmentId: string) => Promise<boolean>;
  clearAllMockOrdersAndBookings: () => Promise<void>;
  submitMpesaConfirmation: (
    orderId: string,
    mpesaCode: string,
    mpesaMessage: string
  ) => void;
  verifyMpesaPayment: (
    orderId: string,
    status: MpesaPaymentStatus,
    mpesaCode?: string
  ) => void;
  recordManualMpesaMessage: (payload: {
    orderId?: string;
    customerName: string;
    customerPhone: string;
    amount: number;
    mpesaCode: string;
    mpesaMessage: string;
    status?: MpesaPaymentStatus;
  }) => void;
  updateSettings: (updates: Partial<SiteSettings>) => void;
  updateCategory: (id: CategoryId, updates: Partial<CategoryInfo>) => void;
  resetDemoData: () => void;
  restoreDatabase: (payload: {
    products: Product[];
    orders?: Order[];
    offers?: Offer[];
    categories?: CategoryInfo[];
    settings?: Partial<SiteSettings>;
  }) => Promise<void>;

  // "Book to View" In-Person Viewing Appointments & Locations
  viewingAppointments: ViewingAppointment[];
  viewingLocations: ViewingLocation[];
  bookingConfig: BookingConfig;
  isBookViewingModalOpen: boolean;
  bookViewingTargetProduct: Product | null;
  openBookViewingModal: (product?: Product) => void;
  closeBookViewingModal: () => void;
  createViewingAppointment: (
    data: Omit<
      ViewingAppointment,
      'id' | 'bookingReference' | 'status' | 'auditTrail' | 'createdAt' | 'updatedAt'
    >
  ) => Promise<{ ok: boolean; appointment?: ViewingAppointment; error?: string }>;
  updateViewingAppointmentStatus: (
    id: string,
    status: ViewingBookingStatus,
    reasonOrNote?: string,
    actor?: string
  ) => void;
  rescheduleViewingAppointment: (
    id: string,
    newDate: string,
    newTimeSlot: string,
    actor?: string,
    note?: string
  ) => void;
  addViewingInternalNote: (id: string, note: string) => void;
  assignViewingStaff: (id: string, staffName: string) => void;
  assignViewingLocation: (id: string, locationId: string) => void;
  updateViewingLocation: (id: string, updates: Partial<ViewingLocation>) => void;
  addViewingLocation: (loc: Omit<ViewingLocation, 'id'>) => ViewingLocation;
  deleteViewingLocation: (id: string) => void;
  updateBookingConfig: (updates: Partial<BookingConfig>) => void;
  getEffectiveViewingLocation: (product: Product) => ViewingLocation;
  getAvailableSlotsForDate: (
    dateStr: string,
    locationId?: string,
    excludeAppointmentId?: string
  ) => string[];
  isDateBlocked: (dateStr: string) => boolean;
  isSlotAvailable: (
    dateStr: string,
    timeSlot: string,
    locationId?: string,
    excludeAppointmentId?: string
  ) => boolean;
  warrantyRegistrations: WarrantyRegistration[];
  registerWarranty: (data: {
    serialNumber: string;
    modelName: string;
    category?: CategoryId;
    purchaseDate: string;
    orderNumber?: string;
    clientName?: string;
    clientEmail?: string;
    clientPhone?: string;
    notes?: string;
  }) => Promise<{ ok: boolean; registration?: WarrantyRegistration; error?: string }>;
  getWarrantyBySerial: (serial: string) => WarrantyRegistration | undefined;
}

const StoreContext = createContext<StoreContextValue | undefined>(undefined);

const STORAGE_KEYS = {
  ALL_PRODUCTS: 'tech_sokoni_products_live_v1',
  OFFERS: 'tech_sokoni_offers_live_v1',
  ORDERS: 'tech_sokoni_orders_live_v1',
  MPESA_TX: 'tech_sokoni_mpesa_tx_live_v1',
  CART: 'tech_sokoni_cart_live_v1',
  SAVED: 'tech_sokoni_saved_live_v1',
  WISHLIST: 'tech_sokoni_wishlist_live_v1',
  COMPARE: 'tech_sokoni_compare_live_v1',
  SETTINGS: 'tech_sokoni_settings_live_v1',
  CATEGORIES: 'tech_sokoni_categories_live_v1',
  CLIENTS: 'tech_sokoni_clients_live_v1',
  CURRENT_CLIENT: 'tech_sokoni_current_client_live_v1',
  CATEGORY_FILTERS: 'tech_sokoni_category_filters_live_v1',
  VIEWING_APPOINTMENTS: 'tech_sokoni_viewing_appointments_live_v1',
  VIEWING_LOCATIONS: 'tech_sokoni_viewing_locations_live_v1',
  BOOKING_CONFIG: 'tech_sokoni_booking_config_live_v1',
  WARRANTY_REGISTRATIONS: 'tech_sokoni_warranties_live_v1',
};

export const DEFAULT_CATEGORY_FILTERS: CategoryFilterState = {
  brand: 'all',
  priceBand: 'all',
  condition: 'all',
  inStockOnly: false,
  ram: 'all',
  storage: 'all',
  os: 'all',
  sortBy: 'featured',
};

const ADMIN_AUTH_STORAGE_KEY = 'tech_sokoni_admin_auth';
const ADMIN_KEY_STORAGE_KEY = 'tech_sokoni_admin_key';

export function getStoredAdminKey(): string {
  try {
    return sessionStorage.getItem(ADMIN_KEY_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function getAdminHeaders(): Record<string, string> {
  const key = getStoredAdminKey();
  return key ? { 'x-admin-key': key } : {};
}

function getInitialAdminAuth(): boolean {
  try {
    return sessionStorage.getItem(ADMIN_AUTH_STORAGE_KEY) === '1' && Boolean(getStoredAdminKey());
  } catch {
    return false;
  }
}

function belongsToClient(
  record: { customerEmail?: string; clientId?: string } | null | undefined,
  client: ClientAccount | null
): boolean {
  if (!record || !client) return false;
  if (record.clientId && client.id && record.clientId === client.id) return true;
  if (
    record.customerEmail &&
    client.email &&
    record.customerEmail.trim().toLowerCase() === client.email.trim().toLowerCase()
  ) {
    return true;
  }
  return false;
}

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

function loadFromStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizeProduct(p: any): Product {
  if (!p || typeof p !== 'object') {
    return {
      id: `prod-fallback-${Date.now()}`,
      name: 'Showroom Hardware System',
      sku: 'TS-001',
      brand: 'Tech Sokoni',
      category: 'laptops',
      price: 1000,
      stock: 1,
      condition: 'New',
      shortSpec: '',
      shortDescription: '',
      description: '',
      images: [STUDIO_IMAGES.laptopPro],
      specs: { warranty: '6 Months Official Tech Sokoni Warranty' },
      reviews: [],
      variations: [],
      featured: false,
      isNewArrival: false,
      inShowroomRail: false,
      rating: 5,
      reviewCount: 0,
      deliveryInfo: 'In stock at Tech Sokoni Showroom',
    };
  }

  const name =
    typeof p.name === 'string' && p.name.trim()
      ? p.name.trim()
      : 'Showroom Hardware System';
  const price =
    typeof p.price === 'number' && !isNaN(p.price)
      ? p.price
      : Number(p.price) || 999;
  const brand =
    typeof p.brand === 'string' && p.brand.trim()
      ? p.brand.trim()
      : 'Tech Sokoni';
  const category =
    typeof p.category === 'string' && p.category ? p.category : 'laptops';
  const condition =
    typeof p.condition === 'string' && p.condition ? p.condition : 'New';

  const rawImages = Array.isArray(p.images)
    ? p.images.filter((img: any) => typeof img === 'string' && Boolean(img.trim()))
    : typeof p.image === 'string' && p.image.trim()
    ? [p.image.trim()]
    : [];

  const images = rawImages.length > 0 ? rawImages : [STUDIO_IMAGES.laptopPro];

  return {
    ...p,
    id: typeof p.id === 'string' && p.id ? p.id : `prod-${Date.now()}`,
    name,
    price,
    brand,
    category,
    condition,
    images,
    specs:
      p.specs && typeof p.specs === 'object'
        ? p.specs
        : {
            processor: '',
            ram: '',
            storage: '',
            screenSize: '',
            color: '',
            os: '',
            graphics: '',
            ports: '',
            battery: '',
            weight: '',
            warranty: '6 Months Official Tech Sokoni Warranty',
          },
    reviews: Array.isArray(p.reviews) ? p.reviews : [],
    variations: Array.isArray(p.variations) ? p.variations : [],
    shortSpec: typeof p.shortSpec === 'string' ? p.shortSpec : '',
    shortDescription:
      typeof p.shortDescription === 'string' ? p.shortDescription : '',
    description: typeof p.description === 'string' ? p.description : '',
    stock:
      typeof p.stock === 'number' && !isNaN(p.stock)
        ? p.stock
        : Number(p.stock) || 0,
    rating:
      typeof p.rating === 'number' && !isNaN(p.rating)
        ? p.rating
        : 5.0,
    reviewCount:
      typeof p.reviewCount === 'number' && !isNaN(p.reviewCount)
        ? p.reviewCount
        : Array.isArray(p.reviews) && p.reviews.length > 0
        ? p.reviews.length
        : 1,
  };
}

const MOCK_PRODUCT_IDS = new Set([
  'prod-macbook-pro-16-m3',
  'prod-dell-xps-15-9530',
  'prod-hp-elitebook-840-g10',
  'prod-lenovo-thinkpad-x1-carbon-gen11',
  'prod-1792490891419-ibu1',
  'prod-1792510772392-akqa',
  'test-cross-browser-phone-prod-1',
  'connectivity-probe',
]);

const MOCK_ORDER_IDS = new Set([
  'ord-1793374569543-ytvn',
  'ord-1792510778081-1dzp',
  'ord-1792490900805-7vcf',
]);

function isCleanRealProduct(p: Partial<Product> & { test?: boolean }): boolean {
  if (!p || !p.id || !p.name) return false;
  if (p.test === true) return false;
  if (MOCK_PRODUCT_IDS.has(p.id)) return false;
  if (typeof p.name === 'string' && p.name.includes('(Test Sync)')) return false;
  return true;
}

function isCleanRealOrder(o: Partial<Order>): boolean {
  if (!o || !o.id) return false;
  if (MOCK_ORDER_IDS.has(o.id)) return false;
  const email = (o.customerEmail || '').toLowerCase();
  if (
    email === 'wanjiku@example.com' ||
    email === 'alice.otieno@techsokoni.co.ke' ||
    email === 'grace.wanjiku@test.co.ke' ||
    email === 'verify@example.com'
  ) {
    return false;
  }
  return true;
}

const INITIAL_WARRANTIES: WarrantyRegistration[] = [];

export const StoreProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  // All products including soft-deleted ones (purging any older than 30 days or legacy mock items on boot)
  const [allProducts, setAllProducts] = useState<Product[]>(() => {
    const loaded = loadFromStorage<Product[]>(
      STORAGE_KEYS.ALL_PRODUCTS,
      INITIAL_PRODUCTS
    );
    const now = Date.now();
    return loaded
      .filter((p) => isCleanRealProduct(p))
      .map(normalizeProduct)
      .filter((p) => {
        if (!p.deletedAt) return true;
        const deletedTime = new Date(p.deletedAt).getTime();
        return now - deletedTime < THIRTY_DAYS_MS;
      });
  });

  const [categories, setCategories] = useState<CategoryInfo[]>(() =>
    loadFromStorage(STORAGE_KEYS.CATEGORIES, CATEGORIES)
  );
  const [offers, setOffers] = useState<Offer[]>(() =>
    loadFromStorage(STORAGE_KEYS.OFFERS, INITIAL_OFFERS)
  );
  const [currentClient, setCurrentClient] = useState<ClientAccount | null>(() =>
    loadFromStorage<ClientAccount | null>(STORAGE_KEYS.CURRENT_CLIENT, null)
  );
  const [isAdminAuthenticated, setIsAdminAuthenticated] =
    useState<boolean>(() => getInitialAdminAuth());

  const [orders, setOrders] = useState<Order[]>(() => {
    const initialClient = loadFromStorage<ClientAccount | null>(STORAGE_KEYS.CURRENT_CLIENT, null);
    const loaded = loadFromStorage(STORAGE_KEYS.ORDERS, INITIAL_ORDERS);
    const cleaned = Array.isArray(loaded)
      ? loaded.filter(
          (o) =>
            o.orderNumber !== 'TS-2026-1001' &&
            o.orderNumber !== 'TS-2026-1002' &&
            o.orderNumber !== 'TS-2026-1003' &&
            o.id !== 'ord-1793374569543-ytvn' &&
            o.id !== 'ord-1792510778081-1dzp' &&
            o.id !== 'ord-1792490900805-7vcf'
        )
      : [];
    return getInitialAdminAuth() ? cleaned : cleaned.filter((o) => belongsToClient(o, initialClient));
  });
  const [mpesaTransactions, setMpesaTransactions] = useState<MpesaTransaction[]>(
    () => {
      if (!getInitialAdminAuth()) return [];
      const loaded = loadFromStorage<MpesaTransaction[]>(STORAGE_KEYS.MPESA_TX, []);
      return Array.isArray(loaded)
        ? loaded.filter(
            (tx) => tx.orderNumber !== 'TS-2026-1003' && tx.id !== 'tx-1793374569543-7cwc'
          )
        : [];
    }
  );
  const [siteSettings, setSiteSettings] = useState<SiteSettings>(() => {
    const loaded = loadFromStorage(STORAGE_KEYS.SETTINGS, INITIAL_SETTINGS);
    return {
      ...loaded,
      currencySymbol:
        !loaded.currencySymbol || loaded.currencySymbol.trim() === '$'
          ? 'KSh '
          : loaded.currencySymbol,
    };
  });

  const [cart, setCart] = useState<CartItem[]>(() =>
    loadFromStorage(STORAGE_KEYS.CART, [])
  );
  const [savedForLater, setSavedForLater] = useState<CartItem[]>(() =>
    loadFromStorage(STORAGE_KEYS.SAVED, [])
  );
  const [wishlist, setWishlist] = useState<string[]>(() =>
    loadFromStorage(STORAGE_KEYS.WISHLIST, [])
  );
  const [compareIds, setCompareIds] = useState<string[]>(() =>
    loadFromStorage(STORAGE_KEYS.COMPARE, [])
  );

  const [clients, setClients] = useState<ClientAccount[]>(() => {
    const initialClient = loadFromStorage<ClientAccount | null>(STORAGE_KEYS.CURRENT_CLIENT, null);
    if (getInitialAdminAuth()) {
      return loadFromStorage(STORAGE_KEYS.CLIENTS, INITIAL_CLIENTS);
    }
    return initialClient ? [initialClient] : [];
  });

  // User-selected category filters (persisted in local storage so they remain applied when navigating back)
  const [categoryFilters, setCategoryFiltersState] = useState<
    Record<string, CategoryFilterState>
  >(() => loadFromStorage(STORAGE_KEYS.CATEGORY_FILTERS, {}));

  const [isFirebaseConnected, setIsFirebaseConnected] =
    useState<boolean>(false);

  const [route, setRoute] = useState<ActiveRoute>(() => parseRouteFromUrl());
  const [isRouteLoading, setIsRouteLoading] = useState(false);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [passwordResetCode, setPasswordResetCode] = useState<string | null>(null);

  const [warrantyRegistrations, setWarrantyRegistrations] = useState<
    WarrantyRegistration[]
  >(() =>
    loadFromStorage(STORAGE_KEYS.WARRANTY_REGISTRATIONS, INITIAL_WARRANTIES)
  );

  // "Book to View" State
  const [viewingAppointments, setViewingAppointments] = useState<
    ViewingAppointment[]
  >(() => {
    const initialClient = loadFromStorage<ClientAccount | null>(STORAGE_KEYS.CURRENT_CLIENT, null);
    const loaded = loadFromStorage(
      STORAGE_KEYS.VIEWING_APPOINTMENTS,
      INITIAL_VIEWING_APPOINTMENTS
    );
    const cleaned = Array.isArray(loaded)
      ? loaded.filter(
          (v) =>
            v.bookingReference !== 'TSV-2026-3338' &&
            v.bookingReference !== 'TSV-2026-7785' &&
            v.id !== 'viewing-1793374552630-twhd' &&
            v.id !== 'viewing-1792490919221-1yae' &&
            v.id !== 'viewing-tsv-2026-0001' &&
            v.id !== 'viewing-tsv-2026-0002'
        )
      : [];
    return getInitialAdminAuth() ? cleaned : cleaned.filter((v) => belongsToClient(v, initialClient));
  });
  const [viewingLocations, setViewingLocations] = useState<ViewingLocation[]>(
    () => loadFromStorage(STORAGE_KEYS.VIEWING_LOCATIONS, DEFAULT_VIEWING_LOCATIONS)
  );
  const [bookingConfig, setBookingConfig] = useState<BookingConfig>(() =>
    loadFromStorage(STORAGE_KEYS.BOOKING_CONFIG, DEFAULT_BOOKING_CONFIG)
  );
  const [isBookViewingModalOpen, setIsBookViewingModalOpen] = useState(false);
  const [bookViewingTargetProduct, setBookViewingTargetProduct] =
    useState<Product | null>(null);

  const openBookViewingModal = (product?: Product) => {
    const target = product || allProducts.find((p) => !p.deletedAt) || null;
    setBookViewingTargetProduct(target);
    if (target) {
      navigate({ page: 'book-viewing', productId: target.id });
      analyticsService.track('booking_form_started', {
        productId: target.id,
        productName: target.name,
        productPrice: target.price,
      });
    } else {
      navigate({ page: 'book-viewing' });
    }
  };

  const closeBookViewingModal = () => {
    setIsBookViewingModalOpen(false);
    setBookViewingTargetProduct(null);
    if (route.page === 'book-viewing') {
      navigate({ page: 'home' });
    }
  };

  // Detect password reset link from email & sync browser Back/Forward + document title
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const searchParams = new URLSearchParams(window.location.search);
      const hash = window.location.hash || '';
      const hashQuery = hash.includes('?')
        ? new URLSearchParams(hash.substring(hash.indexOf('?')))
        : null;

      const mode = searchParams.get('mode') || hashQuery?.get('mode');
      const oobCode = searchParams.get('oobCode') || hashQuery?.get('oobCode');

      if ((mode === 'resetPassword' || mode === 'reset-password' || !mode) && oobCode) {
        setPasswordResetCode(oobCode);
        setRoute({ page: 'client-portal' });
      }
    } catch {
      // Ignore query string parsing errors
    }

    const handlePopState = () => {
      const nextRoute = parseRouteFromUrl();
      setRoute(nextRoute);
      document.title = getPageTitleForRoute(nextRoute);
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = getPageTitleForRoute(route);
    }
  }, [route]);

  const clientsRef = useRef<ClientAccount[]>(clients);
  useEffect(() => {
    clientsRef.current = clients;
  }, [clients]);

  const isAdminAuthRef = useRef<boolean>(isAdminAuthenticated);
  useEffect(() => {
    isAdminAuthRef.current = isAdminAuthenticated;
  }, [isAdminAuthenticated]);

  const currentClientRef = useRef<ClientAccount | null>(currentClient);
  useEffect(() => {
    currentClientRef.current = currentClient;
  }, [currentClient]);

  // Verify stored admin session key against server on boot
  useEffect(() => {
    if (!isAdminAuthenticated) return;
    const storedKey = getStoredAdminKey();
    if (!storedKey) {
      setIsAdminAuthenticated(false);
      try {
        sessionStorage.removeItem(ADMIN_AUTH_STORAGE_KEY);
        sessionStorage.removeItem(ADMIN_KEY_STORAGE_KEY);
      } catch {}
      return;
    }
    fetch('/api/admin/verify-key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: storedKey }),
    })
      .then((res) => {
        if (!res.ok) {
          setIsAdminAuthenticated(false);
          try {
            sessionStorage.removeItem(ADMIN_AUTH_STORAGE_KEY);
            sessionStorage.removeItem(ADMIN_KEY_STORAGE_KEY);
          } catch {}
        }
      })
      .catch(() => {});
  }, []);

  // Active storefront products vs 30-day Recycle Bin products
  const products = useMemo(
    () => allProducts.filter((p) => !p.deletedAt),
    [allProducts]
  );

  const deletedProducts = useMemo(
    () => allProducts.filter((p) => Boolean(p.deletedAt)),
    [allProducts]
  );

  // ============================================================================
  // Permanent Server Database Synchronization (Cross-Device & Cross-Browser)
  // ============================================================================
  const syncWithServerDatabase = async (overrideAdmin?: boolean) => {
    const adminKey = getStoredAdminKey();
    const adminMode = (overrideAdmin !== undefined ? overrideAdmin : isAdminAuthenticated) && Boolean(adminKey);
    try {
      const headers: Record<string, string> = {};
      if (adminMode) {
        headers['x-admin-key'] = adminKey;
      }
      const res = await fetch('/api/db/sync', { headers });
      if (!res.ok) return;
      const data = await res.json();
      if (!data) return;

      if (adminMode && Array.isArray(data.allProducts) && data.allProducts.length > 0) {
        const cleanRemote = data.allProducts
          .filter((p: any) => isCleanRealProduct(p))
          .map(normalizeProduct);
        if (cleanRemote.length > 0) {
          setAllProducts(cleanRemote);
          try {
            localStorage.setItem(STORAGE_KEYS.ALL_PRODUCTS, JSON.stringify(cleanRemote));
          } catch {}
        }
      } else if (Array.isArray(data.products) && data.products.length > 0) {
        const cleanRemote = data.products
          .filter((p: any) => isCleanRealProduct(p))
          .map(normalizeProduct);
        if (cleanRemote.length > 0) {
          setAllProducts(cleanRemote);
          try {
            localStorage.setItem(STORAGE_KEYS.ALL_PRODUCTS, JSON.stringify(cleanRemote));
          } catch {}
        }
      }

      if (adminMode && Array.isArray(data.orders)) {
        setOrders(data.orders.filter(isCleanRealOrder));
      }
      if (adminMode && Array.isArray(data.viewingAppointments)) {
        setViewingAppointments(data.viewingAppointments);
      }
      if (adminMode && Array.isArray(data.clients)) {
        setClients(data.clients);
      }
      if (adminMode && Array.isArray(data.mpesaTransactions)) {
        setMpesaTransactions(data.mpesaTransactions);
      }
      if (Array.isArray(data.categories)) {
        setCategories(data.categories);
      }
      if (Array.isArray(data.offers)) {
        setOffers(data.offers);
      }
      if (Array.isArray(data.viewingLocations)) {
        setViewingLocations(data.viewingLocations);
      }
      if (data.bookingConfig) {
        setBookingConfig(data.bookingConfig);
      }
      if (data.settings) {
        setSiteSettings((prev) => ({ ...prev, ...data.settings }));
      }
    } catch {
      // Offline fallback
    }
  };

  // Immediate and polling synchronization to reflect live additions across all browsers
  useEffect(() => {
    syncWithServerDatabase();

    const onFocus = () => syncWithServerDatabase();
    window.addEventListener('focus', onFocus);

    const interval = setInterval(() => {
      syncWithServerDatabase();
    }, 4000);

    return () => {
      window.removeEventListener('focus', onFocus);
      clearInterval(interval);
    };
  }, [isAdminAuthenticated]);

  // Connect to Firebase Auth on boot
  useEffect(() => {
    errorTracker.init();
    let isMounted = true;
    const unsubAuth = onAuthStateChanged(auth, async (fbUser) => {
      if (!isMounted) return;
      if (fbUser) {
        try {
          const clientProfile = await fetchOrCreateClientForFirebaseUser(
            fbUser,
            clientsRef.current
          );
          if (!isMounted) return;
          setCurrentClient(clientProfile);
          setClients((prev) => {
            const exists = prev.some((c) => c.id === clientProfile.id);
            return exists
              ? prev.map((c) => (c.id === clientProfile.id ? clientProfile : c))
              : [clientProfile, ...prev];
          });
        } catch {}
      }
    });
    return () => {
      isMounted = false;
      unsubAuth();
    };
  }, []);

  // Connect to Firebase Firestore (strictly gating storewide admin collections behind isAdminAuthenticated)
  useEffect(() => {
    let isMounted = true;
    let unsubProducts: (() => void) | undefined;
    let unsubOrders: (() => void) | undefined;
    let unsubMpesa: (() => void) | undefined;
    let unsubOffers: (() => void) | undefined;
    let unsubCategories: (() => void) | undefined;
    let unsubClients: (() => void) | undefined;
    let unsubSettings: (() => void) | undefined;
    let unsubViewings: (() => void) | undefined;
    let unsubViewingLocations: (() => void) | undefined;
    let unsubBookingConfig: (() => void) | undefined;

    const cleanupListeners = () => {
      unsubProducts?.();
      unsubOrders?.();
      unsubMpesa?.();
      unsubOffers?.();
      unsubCategories?.();
      unsubClients?.();
      unsubSettings?.();
      unsubViewings?.();
      unsubViewingLocations?.();
      unsubBookingConfig?.();
      unsubProducts = undefined;
      unsubOrders = undefined;
      unsubMpesa = undefined;
      unsubOffers = undefined;
      unsubCategories = undefined;
      unsubClients = undefined;
      unsubSettings = undefined;
      unsubViewings = undefined;
      unsubViewingLocations = undefined;
      unsubBookingConfig = undefined;
    };

    const startFirestoreSyncIfPermitted = async () => {
      cleanupListeners();
      const probe = await probeFirestoreAccess();
      if (!isMounted) return;

      setIsFirebaseConnected(probe.connected);

      if (!probe.canRead) {
        return;
      }

      if (isAdminAuthRef.current) {
        await seedFirestoreIfEmpty({
          products: INITIAL_PRODUCTS,
          orders: INITIAL_ORDERS,
          offers: INITIAL_OFFERS,
          categories: CATEGORIES,
          settings: INITIAL_SETTINGS,
          clients: INITIAL_CLIENTS,
        }).catch(() => {});
      }

      if (!isMounted) return;

      try {
        unsubProducts = onSnapshot(
          collection(db, 'products'),
          (snap) => {
            if (!snap.empty) {
              const now = Date.now();
              const remoteProducts = snap.docs
                .map((d) => ({ ...d.data(), id: d.id } as Product & { test?: boolean }))
                .filter((p) => isCleanRealProduct(p))
                .map(normalizeProduct)
                .filter((p) => {
                  if (!p.deletedAt) return true;
                  const deletedTime = new Date(p.deletedAt).getTime();
                  return now - deletedTime < THIRTY_DAYS_MS;
                });
              setAllProducts(remoteProducts);
              try {
                localStorage.setItem(STORAGE_KEYS.ALL_PRODUCTS, JSON.stringify(remoteProducts));
              } catch {}
            }
          },
          (err) => {
            handleFirestoreError(err, OperationType.LIST, 'products', false);
          }
        );

        unsubOrders = onSnapshot(
          collection(db, 'orders'),
          (snap) => {
            const remoteOrders = snap.docs
              .map((d) => ({ ...d.data(), id: d.id } as Order))
              .filter((o) => isCleanRealOrder(o))
              .sort(
                (a, b) =>
                  new Date(b.createdAt).getTime() -
                  new Date(a.createdAt).getTime()
              );
            if (isAdminAuthRef.current) {
              setOrders(remoteOrders);
              try {
                localStorage.setItem(STORAGE_KEYS.ORDERS, JSON.stringify(remoteOrders));
              } catch {}
            } else {
              const client = currentClientRef.current;
              setOrders((prev) => {
                const sessionOwned = prev.filter((o) => !remoteOrders.some((r) => r.id === o.id));
                const clientOrders = client
                  ? remoteOrders.filter((o) => belongsToClient(o, client))
                  : [];
                return [...clientOrders, ...sessionOwned].filter(
                  (o, idx, arr) => arr.findIndex((x) => x.id === o.id) === idx
                );
              });
            }
          },
          (err) => {
            handleFirestoreError(err, OperationType.LIST, 'orders', false);
          }
        );

        if (isAdminAuthRef.current) {
          unsubMpesa = onSnapshot(
            collection(db, 'mpesa_transactions'),
            (snap) => {
              if (!isAdminAuthRef.current) return;
              const remoteTx = snap.docs
                .map((d) => ({ ...d.data(), id: d.id } as MpesaTransaction))
                .filter(
                  (tx) =>
                    tx.id !== 'tx-1793374569543-7cwc' &&
                    tx.orderNumber !== 'TS-2026-1003'
                )
                .sort(
                  (a, b) =>
                    new Date(b.createdAt).getTime() -
                    new Date(a.createdAt).getTime()
                );
              setMpesaTransactions(remoteTx);
            },
            (err) => {
              handleFirestoreError(
                err,
                OperationType.LIST,
                'mpesa_transactions',
                false
              );
            }
          );

          unsubClients = onSnapshot(
            collection(db, 'clients'),
            (snap) => {
              if (!isAdminAuthRef.current) return;
              if (!snap.empty) {
                const remoteClients = snap.docs.map(
                  (d) => ({ ...d.data(), id: d.id } as ClientAccount)
                );
                setClients((prev) => {
                  const byId = new Map<string, ClientAccount>();
                  prev.forEach((c) => byId.set(c.id, c));
                  remoteClients.forEach((c) => byId.set(c.id, c));
                  return Array.from(byId.values());
                });
              }
            },
            (err) => {
              handleFirestoreError(err, OperationType.LIST, 'clients', false);
            }
          );
        }

        unsubOffers = onSnapshot(
          collection(db, 'offers'),
          (snap) => {
            if (!snap.empty) {
              const remoteOffers = snap.docs.map(
                (d) => ({ ...d.data(), id: d.id } as Offer)
              );
              setOffers(remoteOffers);
            }
          },
          (err) => {
            handleFirestoreError(err, OperationType.LIST, 'offers', false);
          }
        );

        unsubCategories = onSnapshot(
          collection(db, 'categories'),
          (snap) => {
            if (!snap.empty) {
              const remoteCats = snap.docs.map(
                (d) => ({ ...d.data(), id: d.id } as CategoryInfo)
              );
              setCategories(remoteCats);
            }
          },
          (err) => {
            handleFirestoreError(err, OperationType.LIST, 'categories', false);
          }
        );

        unsubSettings = onSnapshot(
          doc(db, 'settings', 'storefront'),
          (snap) => {
            if (snap.exists()) {
              const remoteSettings = snap.data() as SiteSettings;
              setSiteSettings((prev) => ({
                ...prev,
                ...remoteSettings,
                smtpHost: isAdminAuthRef.current ? remoteSettings.smtpHost : undefined,
                smtpPort: isAdminAuthRef.current ? remoteSettings.smtpPort : undefined,
                smtpUser: isAdminAuthRef.current ? remoteSettings.smtpUser : undefined,
                smtpPass: isAdminAuthRef.current ? remoteSettings.smtpPass : undefined,
                smtpSecure: isAdminAuthRef.current ? remoteSettings.smtpSecure : undefined,
                adminNotificationEmail: isAdminAuthRef.current
                  ? remoteSettings.adminNotificationEmail
                  : undefined,
                currencySymbol:
                  !remoteSettings.currencySymbol ||
                  remoteSettings.currencySymbol.trim() === '$'
                    ? 'KSh '
                    : remoteSettings.currencySymbol,
              }));
            }
          },
          (err) => {
            handleFirestoreError(
              err,
              OperationType.GET,
              'settings/storefront',
              false
            );
          }
        );

        unsubViewings = onSnapshot(
          collection(db, 'viewing_appointments'),
          (snap) => {
            const remoteViewings = snap.docs
              .map((d) => ({ ...d.data(), id: d.id } as ViewingAppointment))
              .sort(
                (a, b) =>
                  new Date(b.createdAt).getTime() -
                  new Date(a.createdAt).getTime()
              );
            if (isAdminAuthRef.current) {
              setViewingAppointments(remoteViewings);
            } else {
              const client = currentClientRef.current;
              setViewingAppointments(
                client ? remoteViewings.filter((v) => belongsToClient(v, client)) : []
              );
            }
          },
          (err) => {
            handleFirestoreError(
              err,
              OperationType.LIST,
              'viewing_appointments',
              false
            );
          }
        );

        unsubViewingLocations = onSnapshot(
          collection(db, 'viewing_locations'),
          (snap) => {
            if (!snap.empty) {
              const remoteLocs = snap.docs.map(
                (d) => ({ ...d.data(), id: d.id } as ViewingLocation)
              );
              setViewingLocations(remoteLocs);
            }
          },
          (err) => {
            handleFirestoreError(
              err,
              OperationType.LIST,
              'viewing_locations',
              false
            );
          }
        );

        unsubBookingConfig = onSnapshot(
          doc(db, 'settings', 'booking_config'),
          (snap) => {
            if (snap.exists()) {
              setBookingConfig(snap.data() as BookingConfig);
            }
          },
          (err) => {
            handleFirestoreError(
              err,
              OperationType.GET,
              'settings/booking_config',
              false
            );
          }
        );
      } catch {}
    };

    startFirestoreSyncIfPermitted();

    const periodicProbe = setInterval(async () => {
      if (!isMounted) return;
      const probe = await probeFirestoreAccess();
      if (probe.canRead && !unsubProducts) {
        await startFirestoreSyncIfPermitted();
      }
    }, 25000);

    return () => {
      isMounted = false;
      clearInterval(periodicProbe);
      cleanupListeners();
    };
  }, [isAdminAuthenticated, currentClient?.id]);

  // Save to localStorage & sync across tabs
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEYS.ALL_PRODUCTS,
        JSON.stringify(allProducts)
      );
    } catch {}
  }, [allProducts]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.CATEGORIES, JSON.stringify(categories));
    } catch {}
  }, [categories]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.OFFERS, JSON.stringify(offers));
    } catch {}
  }, [offers]);

  useEffect(() => {
    if (!isAdminAuthenticated) return;
    try {
      localStorage.setItem(STORAGE_KEYS.ORDERS, JSON.stringify(orders));
    } catch {}
  }, [orders, isAdminAuthenticated]);

  useEffect(() => {
    if (!isAdminAuthenticated) return;
    try {
      localStorage.setItem(
        STORAGE_KEYS.MPESA_TX,
        JSON.stringify(mpesaTransactions)
      );
    } catch {}
  }, [mpesaTransactions, isAdminAuthenticated]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(siteSettings));
    } catch {}
  }, [siteSettings]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.CART, JSON.stringify(cart));
    } catch {}
  }, [cart]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.SAVED, JSON.stringify(savedForLater));
    } catch {}
  }, [savedForLater]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.WISHLIST, JSON.stringify(wishlist));
    } catch {}
  }, [wishlist]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEYS.CATEGORY_FILTERS,
        JSON.stringify(categoryFilters)
      );
    } catch {}
  }, [categoryFilters]);

  useEffect(() => {
    if (!isAdminAuthenticated) return;
    try {
      localStorage.setItem(
        STORAGE_KEYS.VIEWING_APPOINTMENTS,
        JSON.stringify(viewingAppointments)
      );
    } catch {}
  }, [viewingAppointments, isAdminAuthenticated]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEYS.VIEWING_LOCATIONS,
        JSON.stringify(viewingLocations)
      );
    } catch {}
  }, [viewingLocations]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEYS.BOOKING_CONFIG,
        JSON.stringify(bookingConfig)
      );
    } catch {}
  }, [bookingConfig]);

  const getCategoryFilters = (catKey: string): CategoryFilterState => {
    return categoryFilters[catKey] || { ...DEFAULT_CATEGORY_FILTERS };
  };

  const setCategoryFilters = (
    catKey: string,
    updates: Partial<CategoryFilterState>
  ) => {
    setCategoryFiltersState((prev) => {
      const current = prev[catKey] || { ...DEFAULT_CATEGORY_FILTERS };
      const updated = { ...current, ...updates };
      const next = { ...prev, [catKey]: updated };
      try {
        localStorage.setItem(
          STORAGE_KEYS.CATEGORY_FILTERS,
          JSON.stringify(next)
        );
      } catch {}
      return next;
    });
    analyticsService.track('filter_applied', { categoryId: catKey, ...updates });
  };

  const resetCategoryFilters = (catKey: string) => {
    setCategoryFiltersState((prev) => {
      const next = { ...prev, [catKey]: { ...DEFAULT_CATEGORY_FILTERS } };
      try {
        localStorage.setItem(
          STORAGE_KEYS.CATEGORY_FILTERS,
          JSON.stringify(next)
        );
      } catch {}
      return next;
    });
  };

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.COMPARE, JSON.stringify(compareIds));
    } catch {}
  }, [compareIds]);

  useEffect(() => {
    if (!isAdminAuthenticated) return;
    try {
      localStorage.setItem(STORAGE_KEYS.CLIENTS, JSON.stringify(clients));
    } catch {}
  }, [clients, isAdminAuthenticated]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEYS.CURRENT_CLIENT,
        JSON.stringify(currentClient)
      );
    } catch {}
  }, [currentClient]);

  // Real-time cross-tab synchronization listener
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (!e.key || !e.newValue) return;
      try {
        if (e.key === STORAGE_KEYS.ALL_PRODUCTS) {
          setAllProducts(JSON.parse(e.newValue));
        } else if (e.key === STORAGE_KEYS.OFFERS) {
          setOffers(JSON.parse(e.newValue));
        } else if (e.key === STORAGE_KEYS.CATEGORIES) {
          setCategories(JSON.parse(e.newValue));
        } else if (e.key === STORAGE_KEYS.ORDERS) {
          setOrders(JSON.parse(e.newValue));
        } else if (e.key === STORAGE_KEYS.MPESA_TX) {
          setMpesaTransactions(JSON.parse(e.newValue));
        } else if (e.key === STORAGE_KEYS.SETTINGS) {
          setSiteSettings(JSON.parse(e.newValue));
        }
      } catch {}
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  const navigate = (nextRoute: ActiveRoute, skipSkeleton = false) => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    try {
      const targetUrl = getUrlForRoute(nextRoute);
      if (
        typeof window !== 'undefined' &&
        nextRoute.page !== 'not-found' &&
        window.location.pathname !== targetUrl
      ) {
        window.history.pushState(null, '', targetUrl);
      }
    } catch {}
    if (!skipSkeleton) {
      setIsRouteLoading(true);
      setRoute(nextRoute);
      setTimeout(() => {
        setIsRouteLoading(false);
      }, 180);
    } else {
      setRoute(nextRoute);
    }
  };

  // Client Auth Actions (Firebase Auth + Server DB + Firestore `clients` sync)
  const loginClient = async (
    email: string,
    password: string
  ): Promise<{ ok: boolean; requiresMfa?: boolean; client?: ClientAccount; error?: string }> => {
    const normalized = email.trim().toLowerCase();
    const cleanPass = password.trim();

    if (!normalized || !cleanPass) {
      return { ok: false, error: 'Please enter both your email address and password.' };
    }

    // 1. Try server-side authentication with MFA check
    try {
      const resp = await fetch('/api/auth/client-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalized, password: cleanPass }),
      });
      const data = await resp.json();

      if (resp.ok && data.ok) {
        if (data.requiresMfa) {
          // Trigger MFA verification code dispatch
          await sendMfaCode(normalized, 'client_login');
          return { ok: true, requiresMfa: true, client: data.client };
        }
        if (data.client) {
          setCurrentClient(data.client);
          setClients((prev) => [
            data.client,
            ...prev.filter((c) => c.id !== data.client.id && c.email.toLowerCase() !== normalized),
          ]);
          showToast(`Welcome back, ${data.client.name}`);
          return { ok: true, client: data.client };
        }
      }
    } catch {}

    // 2. Try Firebase Auth
    try {
      const cred = await signInWithEmailAndPassword(auth, normalized, cleanPass);
      const clientProfile = await fetchOrCreateClientForFirebaseUser(
        cred.user,
        clientsRef.current
      );
      if (clientProfile.mfaEnabled) {
        await sendMfaCode(normalized, 'client_login');
        return { ok: true, requiresMfa: true, client: clientProfile };
      }
      setCurrentClient(clientProfile);
      setClients((prev) => {
        const exists = prev.some((c) => c.id === clientProfile.id);
        return exists
          ? prev.map((c) => (c.id === clientProfile.id ? clientProfile : c))
          : [clientProfile, ...prev];
      });
      showToast(`Welcome back, ${clientProfile.name}`);
      return { ok: true, client: clientProfile };
    } catch (fbErr: any) {
      // 3. Fallback: match local client if password strictly matches
      const localMatch = clients.find(
        (c) => c.email.toLowerCase() === normalized && c.password === cleanPass
      );
      if (localMatch) {
        if (localMatch.mfaEnabled) {
          await sendMfaCode(normalized, 'client_login');
          return { ok: true, requiresMfa: true, client: localMatch };
        }
        setCurrentClient(localMatch);
        showToast(`Welcome back, ${localMatch.name}`);
        return { ok: true, client: localMatch };
      }

      return {
        ok: false,
        error:
          'Incorrect email or password. Please verify your credentials or click "Forgot Password?" to reset.',
      };
    }
  };

  const registerClient = async (
    data: Omit<ClientAccount, 'id' | 'createdAt'>
  ): Promise<{ ok: boolean; client?: ClientAccount; error?: string }> => {
    const normalizedEmail = data.email.trim().toLowerCase();
    const pwd = data.password || 'password123';

    // Register on server database first
    fetch('/api/auth/client-register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...data, email: normalizedEmail, password: pwd }),
    }).catch(() => {});

    try {
      const cred = await createUserWithEmailAndPassword(
        auth,
        normalizedEmail,
        pwd
      );
      if (data.name) {
        await updateProfile(cred.user, { displayName: data.name }).catch(
          () => {}
        );
      }
      const created = await fetchOrCreateClientForFirebaseUser(
        cred.user,
        clientsRef.current,
        {
          name: data.name,
          phone: data.phone,
          defaultAddress: data.defaultAddress,
          city: data.city,
          password: pwd,
        }
      );
      setClients((prev) => [
        created,
        ...prev.filter((c) => c.id !== created.id),
      ]);
      setCurrentClient(created);
      showToast(`Account created for ${created.name}`);
      return { ok: true, client: created };
    } catch (fbErr: any) {
      const code = fbErr?.code || '';
      if (code === 'auth/email-already-in-use') {
        return {
          ok: false,
          error:
            'An account with this email already exists. Please switch to Sign In.',
        };
      }
      if (code === 'auth/weak-password') {
        return {
          ok: false,
          error: 'Password must be at least 6 characters long.',
        };
      }

      // Persist client account directly to Firestore `clients` collection even if Email/Password provider is not yet enabled in Firebase Console
      const created: ClientAccount = {
        ...data,
        email: normalizedEmail,
        authProvider: 'password',
        id: `client-${Date.now()}`,
        createdAt: new Date().toISOString(),
      };
      await saveClientToFirestore(created);
      setClients((prev) => [created, ...prev]);
      setCurrentClient(created);
      showToast(`Account created and saved to Firestore for ${created.name}`);
      return { ok: true, client: created };
    }
  };

  const loginWithGoogle = async (): Promise<{
    ok: boolean;
    client?: ClientAccount;
    error?: string;
  }> => {
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const clientProfile = await fetchOrCreateClientForFirebaseUser(
        cred.user,
        clientsRef.current
      );
      setClients((prev) => [
        clientProfile,
        ...prev.filter((c) => c.id !== clientProfile.id),
      ]);
      setCurrentClient(clientProfile);
      showToast(`Signed in with Google as ${clientProfile.name}`);
      return { ok: true, client: clientProfile };
    } catch (fbErr: any) {
      const code = fbErr?.code || '';
      if (code === 'auth/popup-closed-by-user') {
        return {
          ok: false,
          error: 'Google sign-in popup was closed before completing authentication.',
        };
      }
      if (code === 'auth/unauthorized-domain') {
        const domain =
          typeof window !== 'undefined' ? window.location.hostname : '';
        return {
          ok: false,
          error: `Google Sign-In requires "${domain}" to be added under Firebase Console (techsokonikenya) → Authentication → Settings → Authorized domains.`,
        };
      }
      if (code === 'auth/operation-not-allowed' || code === 'auth/configuration-not-found') {
        return {
          ok: false,
          error:
            'Please enable the Google Sign-In provider in your Firebase Console (techsokonikenya → Authentication → Sign-in method → Google).',
        };
      }
      return {
        ok: false,
        error:
          fbErr?.message ||
          'Google Sign-In could not be completed. Please try again.',
      };
    }
  };

  const logoutClient = async () => {
    try {
      await signOut(auth);
    } catch {}
    setCurrentClient(null);
    try {
      localStorage.removeItem(STORAGE_KEYS.CURRENT_CLIENT);
    } catch {}
    showToast('Signed out of Client Area');
  };

  const updateClientProfile = (updates: Partial<ClientAccount>) => {
    if (!currentClient) return;
    const updated = { ...currentClient, ...updates };
    setCurrentClient(updated);
    setClients((prev) =>
      prev.map((c) => (c.id === updated.id ? updated : c))
    );
    saveClientToFirestore(updated).catch(() => {});
    showToast('Client profile synced to Firestore');
  };

  const cancelClientOrder = (orderId: string) => {
    setOrders((prev) =>
      prev.map((o) => {
        if (o.id === orderId && o.status === 'Processing') {
          const updatedOrder: Order = { ...o, status: 'Cancelled' };
          saveOrderToFirestore(updatedOrder).catch(() => {});
          return updatedOrder;
        }
        return o;
      })
    );
    showToast('Order cancelled');
  };

  const resetPassword = async (
    email: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      return { ok: false, error: 'Please enter your registered email address.' };
    }
    try {
      // First attempt with actionCodeSettings returning directly to the app
      try {
        const actionCodeSettings = {
          url: `${window.location.origin}/?mode=resetPassword`,
          handleCodeInApp: true,
        };
        await sendPasswordResetEmail(auth, cleanEmail, actionCodeSettings);
      } catch {
        // Fall back to default email dispatch without custom continue URL
        await sendPasswordResetEmail(auth, cleanEmail);
      }
      showToast(`Password reset link dispatched to ${cleanEmail}`);
      return { ok: true };
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/user-not-found') {
        return {
          ok: false,
          error: 'No account found with this email address. Please sign up first.',
        };
      }
      if (code === 'auth/invalid-email') {
        return { ok: false, error: 'Invalid email address format.' };
      }
      return {
        ok: false,
        error:
          err?.message ||
          'Unable to dispatch reset email. Please contact showroom concierge.',
      };
    }
  };

  const verifyResetCode = async (
    code: string
  ): Promise<{ ok: boolean; email?: string; error?: string }> => {
    try {
      const email = await verifyPasswordResetCode(auth, code);
      return { ok: true, email };
    } catch (err: any) {
      const codeErr = err?.code || '';
      if (codeErr === 'auth/expired-action-code') {
        return {
          ok: false,
          error: 'This password reset link has expired. Please request a new reset email.',
        };
      }
      if (codeErr === 'auth/invalid-action-code') {
        return {
          ok: false,
          error: 'This password reset link is invalid or has already been used.',
        };
      }
      return {
        ok: false,
        error: err?.message || 'Invalid or expired password reset link.',
      };
    }
  };

  const confirmNewPassword = async (
    code: string,
    newPass: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!newPass || newPass.trim().length < 6) {
      return { ok: false, error: 'Password must be at least 6 characters long.' };
    }
    try {
      await confirmPasswordReset(auth, code, newPass.trim());
      showToast('Password updated successfully. Please sign in with your new password.');
      // Clean query params so browser refresh won't retry expired code
      if (typeof window !== 'undefined' && window.history?.replaceState) {
        const cleanUrl = window.location.origin + window.location.pathname;
        window.history.replaceState({}, document.title, cleanUrl);
      }
      setPasswordResetCode(null);
      return { ok: true };
    } catch (err: any) {
      const codeErr = err?.code || '';
      if (codeErr === 'auth/expired-action-code') {
        return {
          ok: false,
          error: 'This password reset link has expired. Please request a fresh reset link.',
        };
      }
      if (codeErr === 'auth/invalid-action-code') {
        return {
          ok: false,
          error: 'This password reset link is invalid or has already been used.',
        };
      }
      if (codeErr === 'auth/weak-password') {
        return {
          ok: false,
          error: 'Password is too weak. Please use at least 6 characters with mixed characters.',
        };
      }
      return {
        ok: false,
        error: err?.message || 'Failed to update password. Please try again.',
      };
    }
  };

  const clearPasswordResetCode = () => {
    setPasswordResetCode(null);
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      const cleanUrl = window.location.origin + window.location.pathname;
      window.history.replaceState({}, document.title, cleanUrl);
    }
  };

  // 6-Digit Email OTP Password Reset (Strict Requirement: Code sent to email, verified before new password)
  const sendOtpResetCode = async (
    email: string
  ): Promise<{ ok: boolean; message?: string; error?: string }> => {
    const clean = email.trim().toLowerCase();
    if (!clean || !clean.includes('@')) {
      return { ok: false, error: 'Please enter a valid email address.' };
    }
    try {
      const resp = await fetch('/api/auth/send-reset-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: clean }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        return { ok: false, error: data.error || 'Failed to send verification code.' };
      }
      return { ok: true, message: data.message };
    } catch (err: any) {
      return { ok: false, error: 'Network error sending verification code. Please check connection.' };
    }
  };

  const verifyOtpResetCode = async (
    email: string,
    code: string
  ): Promise<{ ok: boolean; resetToken?: string; error?: string }> => {
    const clean = email.trim().toLowerCase();
    const cleanCode = code.trim();
    if (!clean || !cleanCode) {
      return { ok: false, error: 'Email and 6-digit verification code are required.' };
    }
    try {
      const resp = await fetch('/api/auth/verify-reset-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: clean, code: cleanCode }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        return { ok: false, error: data.error || 'Invalid or expired verification code.' };
      }
      return { ok: true, resetToken: data.resetToken };
    } catch (err: any) {
      return { ok: false, error: 'Network error verifying code.' };
    }
  };

  const completeOtpPasswordReset = async (
    email: string,
    resetToken: string,
    newPassword: string
  ): Promise<{ ok: boolean; message?: string; error?: string }> => {
    const clean = email.trim().toLowerCase();
    const cleanPass = newPassword.trim();
    if (!clean || !resetToken || !cleanPass) {
      return { ok: false, error: 'All fields are required.' };
    }
    if (cleanPass.length < 6) {
      return { ok: false, error: 'Password must be at least 6 characters long.' };
    }
    try {
      const resp = await fetch('/api/auth/complete-password-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: clean, resetToken, newPassword: cleanPass }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        return { ok: false, error: data.error || 'Failed to update password.' };
      }
      // Update locally if client profile exists
      setClients((prev) =>
        prev.map((c) =>
          c.email.toLowerCase() === clean ? { ...c, password: cleanPass } : c
        )
      );
      showToast('Password updated! You can now log in with your new password.');
      return { ok: true, message: data.message };
    } catch (err: any) {
      return { ok: false, error: 'Network error saving new password.' };
    }
  };

  // Two-Step Verification (MFA) Methods
  const sendMfaCode = async (
    email: string,
    purpose: 'client_login' | 'admin_login' = 'client_login'
  ): Promise<{ ok: boolean; message?: string; error?: string }> => {
    try {
      const resp = await fetch('/api/auth/send-mfa-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase(), purpose }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        return { ok: false, error: data.error || 'Failed to send security code.' };
      }
      return { ok: true, message: data.message };
    } catch (err: any) {
      return { ok: false, error: 'Network error sending 2-step verification code.' };
    }
  };

  const verifyMfaCode = async (
    email: string,
    code: string,
    purpose: 'client_login' | 'admin_login' = 'client_login'
  ): Promise<{ ok: boolean; verified?: boolean; client?: ClientAccount; error?: string }> => {
    try {
      const resp = await fetch('/api/auth/verify-mfa-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          code: code.trim(),
          purpose,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        return { ok: false, error: data.error || 'Invalid security code.' };
      }
      if (purpose === 'client_login' && data.client) {
        setCurrentClient(data.client);
        setClients((prev) => [
          data.client,
          ...prev.filter((c) => c.id !== data.client.id && c.email.toLowerCase() !== data.client.email.toLowerCase()),
        ]);
        showToast(`Verification successful. Welcome back, ${data.client.name}`);
      }
      return { ok: true, verified: true, client: data.client };
    } catch (err: any) {
      return { ok: false, error: 'Network error verifying security code.' };
    }
  };

  const toggleClientMfa = async (
    email: string,
    enabled: boolean
  ): Promise<{ ok: boolean; mfaEnabled?: boolean; error?: string }> => {
    try {
      const resp = await fetch('/api/auth/toggle-mfa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase(), enabled }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        return { ok: false, error: data.error || 'Failed to update 2-step verification settings.' };
      }
      if (currentClient && currentClient.email.toLowerCase() === email.trim().toLowerCase()) {
        const updated = { ...currentClient, mfaEnabled: enabled };
        setCurrentClient(updated);
        setClients((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
        saveClientToFirestore(updated).catch(() => {});
      }
      showToast(
        enabled
          ? 'Two-step verification activated for your account.'
          : 'Two-step verification turned off.'
      );
      return { ok: true, mfaEnabled: enabled };
    } catch (err: any) {
      return { ok: false, error: 'Failed to update 2-step verification settings.' };
    }
  };

  // Admin Auth (Server-verified secret authorization key — never embedded in client bundle)
  const authenticateAdmin = async (code: string): Promise<boolean> => {
    const cleanCode = code.trim();
    if (!cleanCode) return false;
    try {
      const res = await fetch('/api/admin/verify-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: cleanCode }),
      });
      if (!res.ok) return false;
      const data = await res.json();
      if (!data?.ok) return false;
      try {
        sessionStorage.setItem(ADMIN_AUTH_STORAGE_KEY, '1');
        sessionStorage.setItem(ADMIN_KEY_STORAGE_KEY, cleanCode);
      } catch {}
      setIsAdminAuthenticated(true);
      ensureFirebaseAuth().catch(() => {});
      syncWithServerDatabase(true);
      showToast('Admin Console unlocked');
      return true;
    } catch {
      return false;
    }
  };

  const logoutAdmin = () => {
    setIsAdminAuthenticated(false);
    setMpesaTransactions([]);
    setClients(currentClient ? [currentClient] : []);
    setOrders((prev) => prev.filter((o) => belongsToClient(o, currentClient)));
    setViewingAppointments((prev) => prev.filter((v) => belongsToClient(v, currentClient)));
    try {
      sessionStorage.removeItem(ADMIN_AUTH_STORAGE_KEY);
      sessionStorage.removeItem(ADMIN_KEY_STORAGE_KEY);
      localStorage.removeItem(STORAGE_KEYS.ORDERS);
      localStorage.removeItem(STORAGE_KEYS.MPESA_TX);
      localStorage.removeItem(STORAGE_KEYS.CLIENTS);
      localStorage.removeItem(STORAGE_KEYS.VIEWING_APPOINTMENTS);
    } catch {}
    navigate({ page: 'home' });
  };

  const isOfferCurrentlyActive = (offer: Offer): boolean => {
    if (!offer.enabled) return false;
    const today = new Date().toISOString().slice(0, 10);
    if (offer.startDate && today < offer.startDate) return false;
    if (offer.endDate && today > offer.endDate) return false;
    return true;
  };

  const activeOffers = useMemo(
    () => offers.filter((o) => isOfferCurrentlyActive(o)),
    [offers]
  );

  const expiredOrDisabledOffers = useMemo(
    () => offers.filter((o) => !isOfferCurrentlyActive(o)),
    [offers]
  );

  const formatPrice = (amount: number): string => {
    const symbol = siteSettings.currencySymbol || 'KSh ';
    const numeric = Number.isFinite(amount) ? Math.round(amount) : 0;
    return `${symbol}${numeric.toLocaleString()}`;
  };

  const getEffectivePricing = (product: Product): EffectivePricing => {
    const originalPrice = product.price;
    let bestPrice =
      product.salePrice && product.salePrice < originalPrice
        ? product.salePrice
        : originalPrice;
    let appliedOffer: Offer | undefined;

    for (const offer of activeOffers) {
      if (offer.productIds.includes(product.id)) {
        const candidatePrice =
          offer.discountType === 'percentage'
            ? Math.round(originalPrice * (1 - offer.discountValue / 100))
            : Math.max(1, originalPrice - offer.discountValue);
        if (candidatePrice < bestPrice) {
          bestPrice = candidatePrice;
          appliedOffer = offer;
        }
      }
    }

    const hasDiscount = bestPrice < originalPrice;
    const discountAmount = hasDiscount ? originalPrice - bestPrice : 0;
    const discountPercentage = hasDiscount
      ? Math.round((discountAmount / originalPrice) * 100)
      : 0;

    return {
      originalPrice,
      finalPrice: bestPrice,
      hasDiscount,
      discountAmount,
      discountPercentage,
      activeOffer: appliedOffer,
      badgeLabel:
        appliedOffer?.badgeText ||
        (hasDiscount ? `SAVE ${discountPercentage}%` : undefined),
    };
  };

  const addToCart = (
    productId: string,
    quantity = 1,
    openDrawer = true,
    selectedVariations?: Record<string, string>,
    variationPriceDelta = 0
  ) => {
    const prod = products.find((p) => p.id === productId);
    if (!prod) return;
    const variationSuffix =
      selectedVariations && Object.keys(selectedVariations).length > 0
        ? Object.entries(selectedVariations)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => `${k}:${v}`)
            .join('|')
        : '';
    const cartItemKey = variationSuffix
      ? `${productId}__${variationSuffix}`
      : productId;

    setCart((prev) => {
      const existing = prev.find(
        (item) => (item.cartItemKey || item.productId) === cartItemKey
      );
      if (existing) {
        return prev.map((item) =>
          (item.cartItemKey || item.productId) === cartItemKey
            ? {
                ...item,
                quantity: Math.min(prod.stock || 99, item.quantity + quantity),
              }
            : item
        );
      }
      return [
        ...prev,
        {
          cartItemKey,
          productId,
          quantity,
          selectedVariations,
          variationPriceDelta,
        },
      ];
    });
    if (openDrawer) {
      setIsCartOpen(true);
    } else {
      showToast(`Added ${prod.name} to bag`);
    }
  };

  const updateCartQuantity = (
    cartItemKeyOrProductId: string,
    quantity: number
  ) => {
    if (quantity <= 0) {
      removeFromCart(cartItemKeyOrProductId);
      return;
    }
    setCart((prev) =>
      prev.map((item) =>
        (item.cartItemKey || item.productId) === cartItemKeyOrProductId ||
        item.productId === cartItemKeyOrProductId
          ? { ...item, quantity }
          : item
      )
    );
  };

  const removeFromCart = (cartItemKeyOrProductId: string) => {
    setCart((prev) =>
      prev.filter(
        (item) =>
          (item.cartItemKey || item.productId) !== cartItemKeyOrProductId &&
          item.productId !== cartItemKeyOrProductId
      )
    );
  };

  const moveToSavedForLater = (cartItemKeyOrProductId: string) => {
    const item = cart.find(
      (c) =>
        (c.cartItemKey || c.productId) === cartItemKeyOrProductId ||
        c.productId === cartItemKeyOrProductId
    );
    if (!item) return;
    removeFromCart(cartItemKeyOrProductId);
    setSavedForLater((prev) => {
      const itemKey = item.cartItemKey || item.productId;
      if (prev.some((s) => (s.cartItemKey || s.productId) === itemKey))
        return prev;
      return [...prev, { ...item }];
    });
    showToast('Saved for later');
  };

  const moveToCartFromSaved = (cartItemKeyOrProductId: string) => {
    const item = savedForLater.find(
      (s) =>
        (s.cartItemKey || s.productId) === cartItemKeyOrProductId ||
        s.productId === cartItemKeyOrProductId
    );
    if (!item) return;
    setSavedForLater((prev) =>
      prev.filter(
        (s) =>
          (s.cartItemKey || s.productId) !== cartItemKeyOrProductId &&
          s.productId !== cartItemKeyOrProductId
      )
    );
    addToCart(
      item.productId,
      item.quantity,
      false,
      item.selectedVariations,
      item.variationPriceDelta
    );
  };

  const removeFromSaved = (cartItemKeyOrProductId: string) => {
    setSavedForLater((prev) =>
      prev.filter(
        (s) =>
          (s.cartItemKey || s.productId) !== cartItemKeyOrProductId &&
          s.productId !== cartItemKeyOrProductId
      )
    );
  };

  const clearCart = () => setCart([]);

  const toggleWishlist = (productId: string) => {
    const prod = products.find((p) => p.id === productId);
    setWishlist((prev) => {
      const exists = prev.includes(productId);
      if (exists) {
        if (prod) showToast(`Removed ${prod.name} from wishlist`);
        return prev.filter((id) => id !== productId);
      } else {
        if (prod) showToast(`Saved ${prod.name} to wishlist`);
        return [...prev, productId];
      }
    });
  };

  const toggleCompare = (productId: string) => {
    const prod = products.find((p) => p.id === productId);
    setCompareIds((prev) => {
      if (prev.includes(productId)) {
        if (prod) showToast(`Removed ${prod.name} from comparison`);
        return prev.filter((id) => id !== productId);
      }
      if (prev.length >= 4) {
        showToast('Comparison limit is 4 systems at a time');
        return prev;
      }
      if (prod) showToast(`Added ${prod.name} to comparison`);
      return [...prev, productId];
    });
  };

  const clearCompare = () => setCompareIds([]);

  const placeOrder = (
    orderData: Omit<Order, 'id' | 'orderNumber' | 'createdAt' | 'status'>
  ): Order => {
    const nextNum = 1001 + orders.length;
    const nowIso = new Date().toISOString();
    const initialMpesaStatus: MpesaPaymentStatus =
      orderData.paymentMethod === 'M-Pesa Express'
        ? orderData.mpesaStatus || 'Pending Verification'
        : 'Pay on Delivery';

    const newOrder: Order = {
      ...orderData,
      clientId: currentClient?.id,
      id: `ord-${Date.now()}`,
      orderNumber: `TS-2026-${nextNum}`,
      mpesaStatus: initialMpesaStatus,
      status: 'Processing',
      trackingNote:
        orderData.paymentMethod === 'M-Pesa Express'
          ? orderData.mpesaCode
            ? `Order logged with M-Pesa Ref ${orderData.mpesaCode}. Awaiting dispatch from Kenyatta Pioneer Bldg Shop 514.`
            : 'Order logged. Awaiting Lipa Na M-Pesa Till 9309020 confirmation for immediate dispatch.'
          : 'Order logged for Payment on Delivery. Preparing package for rider dispatch.',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    setOrders((prev) => [newOrder, ...prev]);
    try {
      localStorage.setItem(STORAGE_KEYS.ORDERS, JSON.stringify([newOrder, ...orders]));
    } catch {}

    // Persist order and customer details to permanent server database
    fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newOrder),
    })
      .then((res) => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then((data) => {
        if (data?.order) {
          setOrders((prev) => {
            const filtered = prev.filter((o) => o.id !== newOrder.id && o.id !== data.order.id);
            return [data.order, ...filtered];
          });
        }
      })
      .catch((err) => console.warn('Failed to sync order to server:', err));

    saveOrderToFirestore(newOrder).catch(() => {});

    // Automatically log M-Pesa transaction message for Admin Dashboard when M-Pesa Express is selected or code/message provided
    if (
      newOrder.paymentMethod === 'M-Pesa Express' ||
      newOrder.mpesaCode ||
      newOrder.mpesaMessage
    ) {
      const mpesaTx: MpesaTransaction = {
        id: `mpesa-${Date.now()}`,
        orderId: newOrder.id,
        orderNumber: newOrder.orderNumber,
        clientId: newOrder.clientId,
        customerName: newOrder.customerName,
        customerPhone: newOrder.customerPhone,
        customerEmail: newOrder.customerEmail,
        amount: newOrder.total,
        tillNumber: '9309020',
        mpesaCode: (newOrder.mpesaCode || 'PENDING-CODE').toUpperCase(),
        mpesaMessage:
          newOrder.mpesaMessage ||
          (newOrder.mpesaCode
            ? `${newOrder.mpesaCode} Confirmed. Ksh${newOrder.total.toLocaleString()}.00 paid to TECH SOKONI KENYA (Till 9309020) by ${newOrder.customerName} (${newOrder.customerPhone}).`
            : `Awaiting M-Pesa SMS confirmation from ${newOrder.customerName} (${newOrder.customerPhone}) for KSh ${newOrder.total.toLocaleString()} to Till 9309020.`),
        status: initialMpesaStatus,
        createdAt: nowIso,
      };
      setMpesaTransactions((prev) => [mpesaTx, ...prev]);
      saveMpesaTransactionToFirestore(mpesaTx).catch(() => {});
    }

    // Decrement stock for ordered items and sync to Firestore
    setAllProducts((prev) =>
      prev.map((prod) => {
        const ordered = orderData.items.find((i) => i.productId === prod.id);
        if (!ordered) return prod;
        const updatedProd: Product = {
          ...prod,
          stock: Math.max(0, prod.stock - ordered.quantity),
        };
        saveProductToFirestore(updatedProd).catch(() => {});
        return updatedProd;
      })
    );

    clearCart();
    return newOrder;
  };

  const addProductReview = (
    productId: string,
    review: Omit<ProductReview, 'id' | 'date' | 'verified'>
  ) => {
    const newReview: ProductReview = {
      ...review,
      id: `rev-${Date.now()}`,
      date: 'September 2026',
      verified: true,
    };
    setAllProducts((prev) =>
      prev.map((p) => {
        if (p.id !== productId) return p;
        const nextReviews = [newReview, ...p.reviews];
        const avg =
          nextReviews.reduce((sum, r) => sum + r.rating, 0) /
          nextReviews.length;
        const updatedProd: Product = {
          ...p,
          reviews: nextReviews,
          reviewCount: p.reviewCount + 1,
          rating: Number(avg.toFixed(1)),
        };
        saveProductToFirestore(updatedProd).catch(() => {});
        return updatedProd;
      })
    );
    showToast('Review published. Thank you.');
  };

  // Admin Product & 30-Day Recycle Bin Management (Synced to Server Database & Firestore)
  const addProduct = (productData: Omit<Product, 'id'>): Product => {
    const created: Product = {
      ...productData,
      id: `prod-${Date.now()}`,
    };
    setAllProducts((prev) => {
      const next = [created, ...prev];
      try {
        localStorage.setItem(STORAGE_KEYS.ALL_PRODUCTS, JSON.stringify(next));
      } catch {}
      return next;
    });

    // Save permanently to server database (appears across all devices & browsers)
    fetch('/api/products', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-key': getStoredAdminKey(),
      },
      body: JSON.stringify(created),
    })
      .then((res) => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then((saved) => {
        if (saved && saved.id) {
          setAllProducts((prev) => {
            const filtered = prev.filter((p) => p.id !== created.id && p.id !== saved.id);
            const next = [saved, ...filtered];
            try {
              localStorage.setItem(STORAGE_KEYS.ALL_PRODUCTS, JSON.stringify(next));
            } catch {}
            return next;
          });
          saveProductToFirestore(saved).catch(() => {});
        }
      })
      .catch((err) => console.warn('Failed to sync product to server:', err));

    saveProductToFirestore(created).catch(() => {});
    showToast(`Published ${created.name} to live website`);
    return created;
  };

  const updateProduct = (id: string, updates: Partial<Product>) => {
    let targetUpdatedProd: Product | undefined;
    setAllProducts((prev) => {
      const next = prev.map((p) => {
        if (p.id !== id) return p;
        const updatedProd = { ...p, ...updates };
        targetUpdatedProd = updatedProd;
        return updatedProd;
      });
      try {
        localStorage.setItem(STORAGE_KEYS.ALL_PRODUCTS, JSON.stringify(next));
      } catch {}
      return next;
    });

    if (targetUpdatedProd) {
      saveProductToFirestore(targetUpdatedProd).then((res) => {
        if (res && !res.ok) {
          console.warn('Firestore cloud sync status:', res.error);
        }
      });
    }

    // Persist to server database
    fetch(`/api/products/${id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-key': getStoredAdminKey(),
      },
      body: JSON.stringify(updates),
    }).catch((err) => console.warn('Failed to update product on server:', err));

    // If stock was adjusted below cart quantity, cap cart items at available stock
    if (updates.stock !== undefined) {
      const nextStock = updates.stock;
      setCart((prev) =>
        prev
          .map((c) => (c.productId === id ? { ...c, quantity: Math.min(c.quantity, Math.max(1, nextStock)) } : c))
          .filter((c) => (c.productId === id && nextStock <= 0 ? false : true))
      );
    }
    showToast('Product updated & saved across storefront');
  };

  const deleteProduct = (id: string) => {
    const deletedAt = new Date().toISOString();
    setAllProducts((prev) =>
      prev.map((p) => {
        if (p.id !== id) return p;
        const updatedProd = { ...p, deletedAt };
        saveProductToFirestore(updatedProd).catch(() => {});
        return updatedProd;
      })
    );
    setCart((prev) => prev.filter((c) => c.productId !== id));

    fetch(`/api/products/${id}`, {
      method: 'DELETE',
      headers: { 'x-admin-key': getStoredAdminKey() },
    }).catch((err) => console.warn('Failed to delete product on server:', err));

    showToast('Moved product to Recycle Bin (retained for 30 days)');
  };

  const restoreProduct = (id: string) => {
    setAllProducts((prev) =>
      prev.map((p) => {
        if (p.id !== id) return p;
        const updatedProd = { ...p, deletedAt: undefined };
        saveProductToFirestore(updatedProd).catch(() => {});
        return updatedProd;
      })
    );

    fetch(`/api/products/${id}/restore`, {
      method: 'POST',
      headers: { 'x-admin-key': getStoredAdminKey() },
    }).catch((err) => console.warn('Failed to restore product on server:', err));

    showToast('Restored product to live Storefront');
  };

  const permanentlyDeleteProduct = (id: string) => {
    setAllProducts((prev) => prev.filter((p) => p.id !== id));
    removeProductFromFirestore(id).catch(() => {});

    fetch(`/api/products/${id}?permanent=true`, {
      method: 'DELETE',
      headers: { 'x-admin-key': getStoredAdminKey() },
    }).catch((err) => console.warn('Failed to purge product on server:', err));

    showToast('Permanently purged product from database');
  };

  const getDaysRemainingInRecycleBin = (deletedAt?: string): number => {
    if (!deletedAt) return 30;
    const elapsed = Date.now() - new Date(deletedAt).getTime();
    const remainingMs = Math.max(0, THIRTY_DAYS_MS - elapsed);
    return Math.max(1, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)));
  };

  const duplicateProduct = (id: string): Product | undefined => {
    const source = allProducts.find((p) => p.id === id);
    if (!source) return undefined;
    const copy: Product = {
      ...source,
      id: `prod-${Date.now()}`,
      sku: `${source.sku}-II`,
      name: `${source.name} (Edition II)`,
      deletedAt: undefined,
    };
    setAllProducts((prev) => [copy, ...prev]);
    saveProductToFirestore(copy).catch(() => {});

    fetch('/api/products', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-key': getStoredAdminKey(),
      },
      body: JSON.stringify(copy),
    }).catch((err) => console.warn('Failed to duplicate product on server:', err));

    showToast(`Duplicated ${source.name}`);
    return copy;
  };

  // Admin Offer Management
  const addOffer = (offerData: Omit<Offer, 'id'>): Offer => {
    const created: Offer = {
      ...offerData,
      id: `offer-${Date.now()}`,
    };
    setOffers((prev) => [created, ...prev]);
    saveOfferToFirestore(created).catch(() => {});
    showToast(`Offer "${created.title}" synced to Storefront`);
    return created;
  };

  const updateOffer = (id: string, updates: Partial<Offer>) => {
    setOffers((prev) =>
      prev.map((o) => {
        if (o.id !== id) return o;
        const updatedOffer = { ...o, ...updates };
        saveOfferToFirestore(updatedOffer).catch(() => {});
        return updatedOffer;
      })
    );
    showToast('Offer synced to Storefront');
  };

  const deleteOffer = (id: string) => {
    setOffers((prev) => prev.filter((o) => o.id !== id));
    removeOfferFromFirestore(id).catch(() => {});
    showToast('Offer removed');
  };

  const updateOrderStatus = (
    orderId: string,
    status: OrderStatus,
    trackingNote?: string
  ) => {
    const nowIso = new Date().toISOString();
    setOrders((prev) =>
      prev.map((o) => {
        if (o.id !== orderId) return o;
        const updatedOrder: Order = {
          ...o,
          status,
          trackingNote:
            trackingNote !== undefined ? trackingNote : o.trackingNote,
          updatedAt: nowIso,
        };
        saveOrderToFirestore(updatedOrder).catch(() => {});
        return updatedOrder;
      })
    );
    fetch(`/api/orders/${orderId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-key': getStoredAdminKey(),
      },
      body: JSON.stringify({ status, trackingNote }),
    }).catch((err) => console.warn('Failed to update order status on server:', err));

    showToast(`Order status updated to ${status}`);
  };

  const deleteOrder = async (orderId: string): Promise<boolean> => {
    setOrders((prev) => prev.filter((o) => o.id !== orderId));
    setMpesaTransactions((prev) => prev.filter((tx) => tx.orderId !== orderId));
    deleteOrderFromFirestore(orderId).catch(() => {});
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: 'DELETE',
        headers: {
          'x-admin-key': getStoredAdminKey(),
        },
      });
      showToast('Order removed from registry');
      return res.ok;
    } catch (err) {
      console.warn('Failed to delete order from server:', err);
      showToast('Order deleted locally');
      return true;
    }
  };

  const submitMpesaConfirmation = (
    orderId: string,
    mpesaCode: string,
    mpesaMessage: string
  ) => {
    const cleanCode = mpesaCode.trim().toUpperCase();
    const cleanMsg = mpesaMessage.trim();
    const nowIso = new Date().toISOString();

    let targetOrder: Order | undefined;
    setOrders((prev) =>
      prev.map((o) => {
        if (o.id !== orderId) return o;
        const updated: Order = {
          ...o,
          paymentMethod: 'M-Pesa Express',
          mpesaCode: cleanCode || o.mpesaCode,
          mpesaMessage: cleanMsg || o.mpesaMessage,
          mpesaStatus: 'Pending Verification',
          trackingNote: `M-Pesa payment message (${cleanCode || 'SMS'}) received. Admin verifying Till 9309020 settlement.`,
          updatedAt: nowIso,
        };
        targetOrder = updated;
        saveOrderToFirestore(updated).catch(() => {});
        return updated;
      })
    );

    setMpesaTransactions((prev) => {
      const existing = prev.find((tx) => tx.orderId === orderId);
      if (existing) {
        const updatedTx: MpesaTransaction = {
          ...existing,
          mpesaCode: cleanCode || existing.mpesaCode,
          mpesaMessage: cleanMsg || existing.mpesaMessage,
          status: 'Pending Verification',
        };
        saveMpesaTransactionToFirestore(updatedTx).catch(() => {});
        return prev.map((tx) => (tx.id === existing.id ? updatedTx : tx));
      } else if (targetOrder) {
        const createdTx: MpesaTransaction = {
          id: `mpesa-${Date.now()}`,
          orderId: targetOrder.id,
          orderNumber: targetOrder.orderNumber,
          clientId: targetOrder.clientId,
          customerName: targetOrder.customerName,
          customerPhone: targetOrder.customerPhone,
          customerEmail: targetOrder.customerEmail,
          amount: targetOrder.total,
          tillNumber: '9309020',
          mpesaCode: cleanCode || 'MPESA-SMS',
          mpesaMessage:
            cleanMsg ||
            `${cleanCode} Confirmed. Ksh${targetOrder.total.toLocaleString()}.00 paid to TECH SOKONI KENYA Till 9309020.`,
          status: 'Pending Verification',
          createdAt: nowIso,
        };
        saveMpesaTransactionToFirestore(createdTx).catch(() => {});
        return [createdTx, ...prev];
      }
      return prev;
    });

    // Immediately notify server so an email alert with the M-Pesa code is dispatched to the store owner
    const snapshot = targetOrder || orders.find((o) => o.id === orderId);
    fetch(`/api/orders/${encodeURIComponent(orderId)}/mpesa-confirmation`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mpesaCode: cleanCode,
        mpesaMessage: cleanMsg,
        orderSnapshot: snapshot,
      }),
    }).catch((err) => console.warn('Failed to sync M-Pesa confirmation to server:', err));

    showToast('M-Pesa payment confirmation sent to Admin Dashboard');
  };

  const verifyMpesaPayment = (
    orderId: string,
    status: MpesaPaymentStatus,
    mpesaCode?: string
  ) => {
    const nowIso = new Date().toISOString();
    const cleanCode = mpesaCode ? mpesaCode.trim().toUpperCase() : undefined;

    setOrders((prev) =>
      prev.map((o) => {
        if (o.id !== orderId) return o;
        const updatedOrder: Order = {
          ...o,
          mpesaStatus: status,
          mpesaCode: cleanCode || o.mpesaCode,
          trackingNote:
            status === 'Verified & Paid'
              ? `M-Pesa payment (${cleanCode || o.mpesaCode || 'Till 9309020'}) verified by Admin. Preparing express dispatch.`
              : o.trackingNote,
          updatedAt: nowIso,
        };
        saveOrderToFirestore(updatedOrder).catch(() => {});
        return updatedOrder;
      })
    );

    setMpesaTransactions((prev) =>
      prev.map((tx) => {
        if (tx.orderId !== orderId && tx.id !== orderId) return tx;
        const updatedTx: MpesaTransaction = {
          ...tx,
          status,
          mpesaCode: cleanCode || tx.mpesaCode,
          verifiedAt: status === 'Verified & Paid' ? nowIso : tx.verifiedAt,
        };
        saveMpesaTransactionToFirestore(updatedTx).catch(() => {});
        return updatedTx;
      })
    );

    showToast(
      status === 'Verified & Paid'
        ? 'M-Pesa payment verified & synced to Client Portal'
        : `M-Pesa status updated to ${status}`
    );
  };

  const recordManualMpesaMessage = (payload: {
    orderId?: string;
    customerName: string;
    customerPhone: string;
    amount: number;
    mpesaCode: string;
    mpesaMessage: string;
    status?: MpesaPaymentStatus;
  }) => {
    const nowIso = new Date().toISOString();
    const cleanCode = payload.mpesaCode.trim().toUpperCase();
    const matchedOrder = payload.orderId
      ? orders.find((o) => o.id === payload.orderId || o.orderNumber === payload.orderId)
      : undefined;

    const newTx: MpesaTransaction = {
      id: `mpesa-${Date.now()}`,
      orderId: matchedOrder?.id || payload.orderId || `manual-${Date.now()}`,
      orderNumber: matchedOrder?.orderNumber || payload.orderId || 'DIRECT-TILL',
      clientId: matchedOrder?.clientId,
      customerName: matchedOrder?.customerName || payload.customerName,
      customerPhone: matchedOrder?.customerPhone || payload.customerPhone,
      customerEmail: matchedOrder?.customerEmail || '',
      amount: payload.amount || matchedOrder?.total || 0,
      tillNumber: '9309020',
      mpesaCode: cleanCode || `MPESA-${Date.now().toString().slice(-5)}`,
      mpesaMessage: payload.mpesaMessage.trim(),
      status: payload.status || 'Verified & Paid',
      createdAt: nowIso,
      verifiedAt:
        (payload.status || 'Verified & Paid') === 'Verified & Paid'
          ? nowIso
          : undefined,
    };

    setMpesaTransactions((prev) => [newTx, ...prev]);
    saveMpesaTransactionToFirestore(newTx).catch(() => {});

    if (matchedOrder) {
      verifyMpesaPayment(
        matchedOrder.id,
        payload.status || 'Verified & Paid',
        cleanCode
      );
    } else {
      showToast(`Recorded M-Pesa message (${newTx.mpesaCode}) in Admin Ledger`);
    }
  };

  const updateSettings = (updates: Partial<SiteSettings>) => {
    setSiteSettings((prev) => {
      const next = { ...prev, ...updates };
      saveSettingsToFirestore(next).catch(() => {});
      return next;
    });
    showToast('Storefront settings synced to Firestore');
  };

  const updateCategory = (id: CategoryId, updates: Partial<CategoryInfo>) => {
    setCategories((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const next = { ...c, ...updates };
        saveCategoryToFirestore(next).catch(() => {});
        return next;
      })
    );
    showToast('Category updated on Storefront');
  };

  const resetDemoData = () => {
    setAllProducts(INITIAL_PRODUCTS);
    setCategories(CATEGORIES);
    setOffers(INITIAL_OFFERS);
    setOrders(INITIAL_ORDERS);
    setSiteSettings(INITIAL_SETTINGS);
    seedFirestoreIfEmpty({
      products: INITIAL_PRODUCTS,
      orders: INITIAL_ORDERS,
      offers: INITIAL_OFFERS,
      categories: CATEGORIES,
      settings: INITIAL_SETTINGS,
      clients: INITIAL_CLIENTS,
    }).catch(() => {});
    showToast('Storefront reset to factory showroom state');
  };

  const restoreDatabase = async (payload: {
    products: Product[];
    orders?: Order[];
    offers?: Offer[];
    categories?: CategoryInfo[];
    settings?: Partial<SiteSettings>;
  }) => {
    if (Array.isArray(payload.products)) {
      setAllProducts(payload.products);
      try {
        localStorage.setItem(STORAGE_KEYS.ALL_PRODUCTS, JSON.stringify(payload.products));
      } catch {}
      for (const prod of payload.products) {
        saveProductToFirestore(prod).catch(() => {});
      }
    }
    if (Array.isArray(payload.orders)) {
      setOrders(payload.orders);
      try {
        localStorage.setItem(STORAGE_KEYS.ORDERS, JSON.stringify(payload.orders));
      } catch {}
      for (const ord of payload.orders) {
        saveOrderToFirestore(ord).catch(() => {});
      }
    }
    if (Array.isArray(payload.offers)) {
      setOffers(payload.offers);
      try {
        localStorage.setItem(STORAGE_KEYS.OFFERS, JSON.stringify(payload.offers));
      } catch {}
      for (const off of payload.offers) {
        saveOfferToFirestore(off).catch(() => {});
      }
    }
    if (Array.isArray(payload.categories)) {
      setCategories(payload.categories);
      try {
        localStorage.setItem(STORAGE_KEYS.CATEGORIES, JSON.stringify(payload.categories));
      } catch {}
      for (const cat of payload.categories) {
        saveCategoryToFirestore(cat).catch(() => {});
      }
    }
    if (payload.settings) {
      const merged: SiteSettings = { ...siteSettings, ...payload.settings };
      setSiteSettings(merged);
      try {
        localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(merged));
      } catch {}
      saveSettingsToFirestore(merged).catch(() => {});
    }
    showToast('Database restore complete: All collections synced to local state and Firestore');
  };

  // ============================================================================
  // "Book to View" In-Person Viewing Appointments Implementation
  // ============================================================================

  const getEffectiveViewingLocation = (product: Product): ViewingLocation => {
    if (product.viewingLocationId) {
      const match = viewingLocations.find(
        (l) => l.id === product.viewingLocationId && l.active
      );
      if (match) return match;
    }
    const defaultLoc = viewingLocations.find(
      (l) => l.id === bookingConfig.defaultLocationId && l.active
    );
    return (
      defaultLoc ||
      viewingLocations.find((l) => l.active) ||
      viewingLocations[0] ||
      DEFAULT_VIEWING_LOCATIONS[0]
    );
  };

  const isDateBlocked = (dateStr: string): boolean => {
    if (!dateStr) return true;
    if (bookingConfig.blockedDates.includes(dateStr)) return true;
    const parts = dateStr.split('-');
    if (parts.length === 3) {
      const d = new Date(
        parseInt(parts[0], 10),
        parseInt(parts[1], 10) - 1,
        parseInt(parts[2], 10)
      );
      const dayOfWeek = d.getDay();
      if (!bookingConfig.workingDays.includes(dayOfWeek)) {
        return true;
      }
    }
    return false;
  };

  const getAvailableSlotsForDate = (
    dateStr: string,
    locationId?: string,
    excludeAppointmentId?: string
  ): string[] => {
    if (!bookingConfig.enabled || !dateStr) return [];
    if (isDateBlocked(dateStr)) return [];

    const todayNairobi = getNairobiDateString(0);
    if (dateStr < todayNairobi) return [];

    const allSlots = generateDayTimeSlots(
      bookingConfig.startHour,
      bookingConfig.endHour,
      bookingConfig.appointmentDurationMinutes
    );

    const currentTime = getCurrentNairobiTime();
    const isToday = dateStr === currentTime.dateStr;
    const minNoticeMinutes = isToday
      ? currentTime.hour * 60 +
        currentTime.minute +
        bookingConfig.minNoticeHours * 60
      : -1;

    const targetLocId = locationId || bookingConfig.defaultLocationId;

    return allSlots.filter((slot) => {
      // 1. Notice period filter for today
      if (isToday) {
        const slotMin = parseSlotToMinutes(slot);
        if (slotMin < minNoticeMinutes) return false;
      }

      // 2. Explicitly blocked slots in config
      const isBlockedSlot = bookingConfig.blockedSlots.some(
        (b) => b.date === dateStr && b.timeSlot === slot
      );
      if (isBlockedSlot) return false;

      // 3. Concurrency check based on saved active appointments
      const concurrentBookings = viewingAppointments.filter((app) => {
        if (excludeAppointmentId && app.id === excludeAppointmentId) return false;
        if (app.status === 'Cancelled' || app.status === 'No-show') return false;
        if (app.viewingDate !== dateStr || app.viewingTimeSlot !== slot) return false;
        if (targetLocId && app.locationId !== targetLocId) return false;
        return true;
      });

      return concurrentBookings.length < bookingConfig.maxConcurrentPerSlot;
    });
  };

  const isSlotAvailable = (
    dateStr: string,
    timeSlot: string,
    locationId?: string,
    excludeAppointmentId?: string
  ): boolean => {
    const available = getAvailableSlotsForDate(
      dateStr,
      locationId,
      excludeAppointmentId
    );
    return available.includes(timeSlot);
  };

  const createViewingAppointment = async (
    data: Omit<
      ViewingAppointment,
      'id' | 'bookingReference' | 'status' | 'auditTrail' | 'createdAt' | 'updatedAt'
    >
  ): Promise<{ ok: boolean; appointment?: ViewingAppointment; error?: string }> => {
    if (!data.customerName || data.customerName.trim().length < 2) {
      return { ok: false, error: 'Please enter your full legal name.' };
    }
    if (!isValidKenyanPhone(data.customerPhone)) {
      return {
        ok: false,
        error:
          'Please provide a valid Kenyan mobile number (e.g. 0712 345 678, 0110 123 456, or +254 7XX XXX XXX).',
      };
    }
    if (!data.viewingDate || !data.viewingTimeSlot) {
      return {
        ok: false,
        error: 'Please select an appointment date and preferred time slot.',
      };
    }

    // Live slot capacity validation
    if (
      !isSlotAvailable(data.viewingDate, data.viewingTimeSlot, data.locationId)
    ) {
      return {
        ok: false,
        error:
          'This viewing slot was just reserved or is no longer available. Please select another time slot.',
      };
    }

    let generatedReference = '';

    // Backend endpoint concurrency check
    try {
      const resp = await fetch('/api/bookings/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: data.customerName,
          customerPhone: data.customerPhone,
          customerEmail: data.customerEmail,
          viewingDate: data.viewingDate,
          viewingTimeSlot: data.viewingTimeSlot,
          productId: data.productId,
          productName: data.productName,
          locationId: data.locationId,
        }),
      });

      if (resp.status === 409) {
        return {
          ok: false,
          error:
            'This appointment slot was just reserved by another customer. Please choose another convenient time.',
        };
      }

      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        return {
          ok: false,
          error: errJson.error || 'Failed to validate appointment slot.',
        };
      }

      const okJson = await resp.json().catch(() => ({}));
      if (okJson.bookingReference) {
        generatedReference = okJson.bookingReference;
      }
    } catch {
      // Local fallback if offline
    }

    if (!generatedReference) {
      const year = new Date().getFullYear();
      const rand = Math.floor(1000 + Math.random() * 9000);
      generatedReference = `TSV-${year}-${rand}`;
    }

    const now = new Date().toISOString();
    const initialStatus: ViewingBookingStatus = bookingConfig.requireApproval
      ? 'Pending Confirmation'
      : 'Confirmed';

    const cleanPhone = normalizeKenyanPhone(data.customerPhone);

    const newAppointment: ViewingAppointment = {
      ...data,
      id: `viewing-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      bookingReference: generatedReference,
      customerPhone: cleanPhone,
      status: initialStatus,
      auditTrail: [
        {
          timestamp: now,
          action: 'Booking Created',
          newStatus: initialStatus,
          actor: data.customerName || 'customer',
          note: `Physical viewing reserved for ${data.productName} on ${formatViewingDateDisplay(
            data.viewingDate
          )} at ${data.viewingTimeSlot}.`,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };

    setViewingAppointments((prev) => [newAppointment, ...prev]);
    saveViewingAppointmentToFirestore(newAppointment).catch(() => {});

    // Persist to server database
    fetch('/api/viewings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newAppointment),
    }).catch((err) => console.warn('Failed to save viewing appointment on server:', err));

    analyticsService.track('booking_completed', {
      bookingReference: newAppointment.bookingReference,
      productId: newAppointment.productId,
      productName: newAppointment.productName,
      status: newAppointment.status,
    });

    showToast(`Appointment booked! Reference: ${newAppointment.bookingReference}`);
    return { ok: true, appointment: newAppointment };
  };

  const updateViewingAppointmentStatus = (
    id: string,
    status: ViewingBookingStatus,
    reasonOrNote?: string,
    actor = 'admin'
  ) => {
    const now = new Date().toISOString();
    setViewingAppointments((prev) =>
      prev.map((app) => {
        if (app.id !== id) return app;
        const auditEntry: ViewingAuditLog = {
          timestamp: now,
          action: `Status updated to ${status}`,
          previousStatus: app.status,
          newStatus: status,
          actor,
          note: reasonOrNote,
        };
        const updated: ViewingAppointment = {
          ...app,
          status,
          cancellationReason:
            status === 'Cancelled'
              ? reasonOrNote || app.cancellationReason
              : app.cancellationReason,
          auditTrail: [auditEntry, ...app.auditTrail],
          updatedAt: now,
        };
        saveViewingAppointmentToFirestore(updated).catch(() => {});
        fetch(`/api/viewings/${id}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'x-admin-key': getStoredAdminKey(),
          },
          body: JSON.stringify({ status, auditNote: reasonOrNote, actor }),
        }).catch((err) => console.warn('Failed to update viewing on server:', err));
        return updated;
      })
    );
    showToast(`Appointment status updated to ${status}`);
  };

  const rescheduleViewingAppointment = (
    id: string,
    newDate: string,
    newTimeSlot: string,
    actor = 'admin',
    note?: string
  ) => {
    const now = new Date().toISOString();
    setViewingAppointments((prev) =>
      prev.map((app) => {
        if (app.id !== id) return app;
        const prevDate = app.viewingDate;
        const prevSlot = app.viewingTimeSlot;
        const auditEntry: ViewingAuditLog = {
          timestamp: now,
          action: `Rescheduled from ${prevDate} ${prevSlot} to ${formatViewingDateDisplay(
            newDate
          )} at ${newTimeSlot}`,
          previousStatus: app.status,
          newStatus: 'Confirmed',
          actor,
          note,
        };
        const updated: ViewingAppointment = {
          ...app,
          viewingDate: newDate,
          viewingTimeSlot: newTimeSlot,
          status: 'Confirmed',
          auditTrail: [auditEntry, ...app.auditTrail],
          updatedAt: now,
        };
        saveViewingAppointmentToFirestore(updated).catch(() => {});
        fetch(`/api/viewings/${id}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'x-admin-key': getStoredAdminKey(),
          },
          body: JSON.stringify({
            viewingDate: newDate,
            viewingTimeSlot: newTimeSlot,
            status: 'Confirmed',
            auditNote: note,
            actor,
          }),
        }).catch((err) => console.warn('Failed to reschedule viewing on server:', err));
        return updated;
      })
    );
    showToast(
      `Appointment rescheduled to ${formatViewingDateDisplay(newDate)} at ${newTimeSlot}`
    );
  };

  const deleteViewingAppointment = async (appointmentId: string): Promise<boolean> => {
    setViewingAppointments((prev) => prev.filter((app) => app.id !== appointmentId));
    deleteViewingAppointmentFromFirestore(appointmentId).catch(() => {});
    try {
      const res = await fetch(`/api/viewings/${appointmentId}`, {
        method: 'DELETE',
        headers: {
          'x-admin-key': getStoredAdminKey(),
        },
      });
      showToast('Viewing appointment deleted');
      return res.ok;
    } catch (err) {
      console.warn('Failed to delete appointment from server:', err);
      showToast('Appointment removed locally');
      return true;
    }
  };

  const clearAllMockOrdersAndBookings = async (): Promise<void> => {
    const ordersToPurge = [...orders];
    const apptsToPurge = [...viewingAppointments];
    setOrders([]);
    setMpesaTransactions([]);
    setViewingAppointments([]);
    try {
      localStorage.setItem('tech_sokoni_orders', JSON.stringify([]));
      localStorage.setItem('tech_sokoni_mpesa_txs', JSON.stringify([]));
      localStorage.setItem('tech_sokoni_viewing_appointments', JSON.stringify([]));
    } catch {}

    // Permanently remove cleared orders & mock IDs from Firestore as well so they never return on refresh
    for (const o of ordersToPurge) {
      deleteOrderFromFirestore(o.id).catch(() => {});
    }
    for (const mockId of MOCK_ORDER_IDS) {
      deleteOrderFromFirestore(mockId).catch(() => {});
    }
    for (const a of apptsToPurge) {
      deleteViewingAppointmentFromFirestore(a.id).catch(() => {});
    }

    try {
      const res = await fetch('/api/admin/clear-mock-data', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-key': getStoredAdminKey(),
        },
      });
      if (res.ok) {
        showToast('All demo orders & bookings cleared. Products preserved.');
      } else {
        showToast('Orders and bookings cleared locally.');
      }
    } catch (err) {
      console.warn('Failed to clear mock data on server:', err);
      showToast('Orders and bookings cleared locally.');
    }
  };

  const addViewingInternalNote = (id: string, note: string) => {
    const now = new Date().toISOString();
    setViewingAppointments((prev) =>
      prev.map((app) => {
        if (app.id !== id) return app;
        const updated = {
          ...app,
          internalNotes: note,
          updatedAt: now,
        };
        saveViewingAppointmentToFirestore(updated).catch(() => {});
        return updated;
      })
    );
    showToast('Internal note saved');
  };

  const assignViewingStaff = (id: string, staffName: string) => {
    const now = new Date().toISOString();
    setViewingAppointments((prev) =>
      prev.map((app) => {
        if (app.id !== id) return app;
        const auditEntry: ViewingAuditLog = {
          timestamp: now,
          action: `Assigned to ${staffName}`,
          actor: 'admin',
        };
        const updated = {
          ...app,
          assignedStaff: staffName,
          auditTrail: [auditEntry, ...app.auditTrail],
          updatedAt: now,
        };
        saveViewingAppointmentToFirestore(updated).catch(() => {});
        return updated;
      })
    );
    showToast(`Assigned to ${staffName}`);
  };

  const assignViewingLocation = (id: string, locationId: string) => {
    const loc =
      viewingLocations.find((l) => l.id === locationId) ||
      DEFAULT_VIEWING_LOCATIONS[0];
    const now = new Date().toISOString();
    setViewingAppointments((prev) =>
      prev.map((app) => {
        if (app.id !== id) return app;
        const updated = {
          ...app,
          locationId: loc.id,
          locationSnapshot: loc,
          updatedAt: now,
        };
        saveViewingAppointmentToFirestore(updated).catch(() => {});
        return updated;
      })
    );
    showToast(`Assigned viewing location: ${loc.name}`);
  };

  const updateViewingLocation = (
    id: string,
    updates: Partial<ViewingLocation>
  ) => {
    setViewingLocations((prev) =>
      prev.map((l) => {
        if (l.id !== id) return l;
        const updated = { ...l, ...updates };
        saveViewingLocationToFirestore(updated).catch(() => {});
        return updated;
      })
    );
    showToast('Viewing location updated');
  };

  const addViewingLocation = (
    loc: Omit<ViewingLocation, 'id'>
  ): ViewingLocation => {
    const newLoc: ViewingLocation = {
      ...loc,
      id: `loc-${Date.now()}`,
    };
    setViewingLocations((prev) => [newLoc, ...prev]);
    saveViewingLocationToFirestore(newLoc).catch(() => {});
    showToast(`Added viewing location: ${newLoc.name}`);
    return newLoc;
  };

  const deleteViewingLocation = (id: string) => {
    setViewingLocations((prev) => prev.filter((l) => l.id !== id));
    deleteViewingLocationFromFirestore(id).catch(() => {});
    showToast('Viewing location deleted');
  };

  const updateBookingConfig = (updates: Partial<BookingConfig>) => {
    setBookingConfig((prev) => {
      const next = { ...prev, ...updates };
      saveBookingConfigToFirestore(next).catch(() => {});
      return next;
    });
    showToast('Booking configuration saved');
  };

  const registerWarranty = async (data: {
    serialNumber: string;
    modelName: string;
    category?: CategoryId;
    purchaseDate: string;
    orderNumber?: string;
    clientName?: string;
    clientEmail?: string;
    clientPhone?: string;
    notes?: string;
  }): Promise<{ ok: boolean; registration?: WarrantyRegistration; error?: string }> => {
    const cleanSerial = data.serialNumber.trim().toUpperCase();
    if (!cleanSerial) {
      return { ok: false, error: 'Hardware serial number is required.' };
    }
    if (!data.modelName.trim()) {
      return { ok: false, error: 'Product / Model name is required.' };
    }
    if (!data.purchaseDate) {
      return { ok: false, error: 'Purchase date is required.' };
    }

    // Check duplicate registration
    const existing = warrantyRegistrations.find(
      (w) => w.serialNumber.toUpperCase() === cleanSerial
    );
    if (existing) {
      return {
        ok: false,
        error: `Serial number ${cleanSerial} is already registered under ${existing.clientName || 'an existing client'}.`,
      };
    }

    // Calculate expiry (Purchase Date + 6 Months)
    let expiryStr = '';
    try {
      const pDate = new Date(data.purchaseDate);
      if (isNaN(pDate.getTime())) {
        const fallback = new Date();
        fallback.setMonth(fallback.getMonth() + 6);
        expiryStr = fallback.toISOString().split('T')[0];
      } else {
        pDate.setMonth(pDate.getMonth() + 6);
        expiryStr = pDate.toISOString().split('T')[0];
      }
    } catch {
      const fallback = new Date();
      fallback.setMonth(fallback.getMonth() + 6);
      expiryStr = fallback.toISOString().split('T')[0];
    }

    // Determine status
    const nowTime = Date.now();
    const expiryTime = new Date(expiryStr).getTime();
    const thirtyDays = 30 * 24 * 60 * 60 * 1000;
    let initialStatus: 'active' | 'expiring-soon' | 'expired' = 'active';
    if (nowTime > expiryTime) {
      initialStatus = 'expired';
    } else if (expiryTime - nowTime < thirtyDays) {
      initialStatus = 'expiring-soon';
    }

    const newReg: WarrantyRegistration = {
      id: `war-${Date.now()}`,
      serialNumber: cleanSerial,
      modelName: data.modelName.trim(),
      category: data.category || 'laptops',
      clientEmail: data.clientEmail?.trim() || currentClient?.email || 'customer@techsokoni.com',
      clientPhone: data.clientPhone?.trim() || currentClient?.phone || '0792620789',
      clientName: data.clientName?.trim() || currentClient?.name || 'Tech Sokoni Customer',
      orderNumber: data.orderNumber?.trim() || undefined,
      purchaseDate: data.purchaseDate,
      warrantyMonths: 6,
      warrantyExpiryDate: expiryStr,
      status: initialStatus,
      coverageSummary: '6 Months Official Tech Sokoni Hardware & Labor Coverage',
      notes: data.notes?.trim() || undefined,
      registeredAt: new Date().toISOString(),
    };

    setWarrantyRegistrations((prev) => {
      const updated = [newReg, ...prev];
      try {
        localStorage.setItem(
          STORAGE_KEYS.WARRANTY_REGISTRATIONS,
          JSON.stringify(updated)
        );
      } catch {}
      return updated;
    });

    // Sync to server database and trigger admin email alert
    fetch('/api/warranties', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newReg),
    }).catch((err) => console.warn('Failed to sync warranty to server:', err));

    showToast(`Warranty registered: ${cleanSerial} (6 Months Official Coverage)`);
    return { ok: true, registration: newReg };
  };

  const getWarrantyBySerial = (serial: string): WarrantyRegistration | undefined => {
    const clean = serial.trim().toUpperCase();
    return warrantyRegistrations.find((w) => w.serialNumber.toUpperCase() === clean);
  };

  return (
    <StoreContext.Provider
      value={{
        products,
        deletedProducts,
        warrantyRegistrations,
        registerWarranty,
        getWarrantyBySerial,
        categories,
        offers,
        orders,
        mpesaTransactions,
        settings: siteSettings,
        cart,
        savedForLater,
        wishlist,
        compareIds,
        route,
        isRouteLoading,
        isCartOpen,
        isSearchOpen,
        isCheckoutOpen,
        searchQuery,
        toastMessage,
        clients,
        currentClient,
        isFirebaseConnected,
        loginClient,
        registerClient,
        loginWithGoogle,
        logoutClient,
        updateClientProfile,
        cancelClientOrder,
        resetPassword,
        verifyResetCode,
        confirmNewPassword,
        passwordResetCode,
        clearPasswordResetCode,
        sendOtpResetCode,
        verifyOtpResetCode,
        completeOtpPasswordReset,
        sendMfaCode,
        verifyMfaCode,
        toggleClientMfa,
        categoryFilters,
        getCategoryFilters,
        setCategoryFilters,
        resetCategoryFilters,
        isAdminAuthenticated,
        authenticateAdmin,
        logoutAdmin,
        getAdminHeaders,
        navigate,
        setIsCartOpen,
        setIsSearchOpen,
        setIsCheckoutOpen,
        setSearchQuery,
        showToast,
        formatPrice,
        getEffectivePricing,
        isOfferCurrentlyActive,
        activeOffers,
        expiredOrDisabledOffers,
        addToCart,
        updateCartQuantity,
        removeFromCart,
        moveToSavedForLater,
        moveToCartFromSaved,
        removeFromSaved,
        clearCart,
        toggleWishlist,
        toggleCompare,
        clearCompare,
        placeOrder,
        addProductReview,
        addProduct,
        updateProduct,
        deleteProduct,
        restoreProduct,
        permanentlyDeleteProduct,
        duplicateProduct,
        getDaysRemainingInRecycleBin,
        addOffer,
        updateOffer,
        deleteOffer,
        updateOrderStatus,
        deleteOrder,
        deleteViewingAppointment,
        clearAllMockOrdersAndBookings,
        submitMpesaConfirmation,
        verifyMpesaPayment,
        recordManualMpesaMessage,
        updateSettings,
        updateCategory,
        resetDemoData,
        restoreDatabase,
        viewingAppointments,
        viewingLocations,
        bookingConfig,
        isBookViewingModalOpen,
        bookViewingTargetProduct,
        openBookViewingModal,
        closeBookViewingModal,
        createViewingAppointment,
        updateViewingAppointmentStatus,
        rescheduleViewingAppointment,
        addViewingInternalNote,
        assignViewingStaff,
        assignViewingLocation,
        updateViewingLocation,
        addViewingLocation,
        deleteViewingLocation,
        updateBookingConfig,
        getEffectiveViewingLocation,
        getAvailableSlotsForDate,
        isDateBlocked,
        isSlotAvailable,
      }}
    >
      {children}
    </StoreContext.Provider>
  );
};

export const useStore = (): StoreContextValue => {
  const ctx = useContext(StoreContext);
  if (!ctx) {
    throw new Error('useStore must be used within a StoreProvider');
  }
  return ctx;
};
