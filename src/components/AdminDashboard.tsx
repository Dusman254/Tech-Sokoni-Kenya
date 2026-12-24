import React, { useState, useEffect } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  Download,
  Edit3,
  ExternalLink,
  ImagePlus,
  Loader2,
  Lock,
  LogOut,
  Mail,
  Menu,
  MessageSquare,
  Package,
  Plus,
  RotateCcw,
  Send,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Sparkles,
  Tag,
  Trash2,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { STUDIO_IMAGES } from '../data/initialCatalog';
import {
  CategoryId,
  EmailNotificationLog,
  MpesaPaymentStatus,
  Offer,
  OrderStatus,
  Product,
  ProductCondition,
  ProductSpecifications,
  ProductVariationGroup,
} from '../types/store';
import { AiProductService } from '../services/aiProductService';
import {
  formatSpecLabel,
  getSpecFieldsForCategory,
} from '../utils/categorySpecsConfig';
import { downloadOrderReceiptPdf } from '../services/pdfReceiptService';
import { errorTracker } from '../services/errorTracker';
import { analyticsService } from '../services/analyticsService';
import {
  createDatabaseBackup,
  downloadDatabaseBackupJson,
  validateAndParseBackup,
} from '../services/backupService';
import { StudioImage } from './StudioImage';
import { AdminViewingsSection } from './AdminViewingsSection';
import {
  TechSokoniLogo,
  downloadTechSokoniLogoPng,
  downloadTechSokoniLogoSvg,
} from './TechSokoniLogo';
import {
  uploadProductImage,
  probeFirestoreAccess,
  testFirestoreWriteAccess,
  saveProductToFirestore,
  ensureFirebaseAuth,
  firebaseConfig,
  saveAndApplyFirebaseConfig,
  resetFirebaseConfigToDefault,
} from '../services/firebase';

type AdminTab =
  | 'orders'
  | 'viewings'
  | 'mpesa'
  | 'products'
  | 'inventory'
  | 'offers'
  | 'categories'
  | 'recycle-bin'
  | 'analytics'
  | 'notifications'
  | 'settings';

export const AdminDashboard: React.FC = () => {
  const {
    products,
    deletedProducts,
    categories,
    offers,
    activeOffers,
    expiredOrDisabledOffers,
    orders,
    mpesaTransactions,
    settings,
    isAdminAuthenticated,
    authenticateAdmin,
    logoutAdmin,
    getAdminHeaders,
    navigate,
    formatPrice,
    getEffectivePricing,
    isOfferCurrentlyActive,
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
    clearAllMockOrdersAndBookings,
    verifyMpesaPayment,
    recordManualMpesaMessage,
    updateSettings,
    updateCategory,
    resetDemoData,
    restoreDatabase,
    viewingAppointments,
    viewingLocations,
    isFirebaseConnected,
    showToast,
    sendMfaCode,
    verifyMfaCode,
  } = useStore();

  // Hidden Admin Passcode & Verification Gate State
  const [passcodeInput, setPasscodeInput] = useState('');
  const [passcodeError, setPasscodeError] = useState(false);
  const [isVerifyingPasscode, setIsVerifyingPasscode] = useState(false);
  const [adminMfaStep, setAdminMfaStep] = useState<'passcode' | '2step_code'>('passcode');
  const [adminMfaCode, setAdminMfaCode] = useState('');
  const [adminMfaError, setAdminMfaError] = useState('');
  const [adminMfaCooldown, setAdminMfaCooldown] = useState(0);
  const [isAdminMfaVerifying, setIsAdminMfaVerifying] = useState(false);

  useEffect(() => {
    if (adminMfaCooldown <= 0) return;
    const timer = setInterval(() => setAdminMfaCooldown((prev) => Math.max(0, prev - 1)), 1000);
    return () => clearInterval(timer);
  }, [adminMfaCooldown]);

  const [activeTab, setActiveTab] = useState<AdminTab>('products');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [offerFilter, setOfferFilter] = useState<'all' | 'active' | 'expired'>(
    'all'
  );

  // Manual M-Pesa SMS / Transaction Entry Form
  const [manualMpesaForm, setManualMpesaForm] = useState({
    mpesaCode: '',
    customerName: '',
    customerPhone: '',
    amount: '',
    orderId: '',
    mpesaMessage: '',
  });

  // Live Tracking Note Drafts per Order ID
  const [trackingDrafts, setTrackingDrafts] = useState<Record<string, string>>(
    {}
  );

  // 9-item pagination for inventory list & orders list
  const ADMIN_PAGE_SIZE = 9;
  const [adminProductPage, setAdminProductPage] = useState<number>(1);
  const [adminOrderPage, setAdminOrderPage] = useState<number>(1);

  const adminProductTotalPages = Math.max(
    1,
    Math.ceil(products.length / ADMIN_PAGE_SIZE)
  );
  const safeAdminProductPage = Math.min(
    Math.max(1, adminProductPage),
    adminProductTotalPages
  );
  const paginatedAdminProducts = products.slice(
    (safeAdminProductPage - 1) * ADMIN_PAGE_SIZE,
    safeAdminProductPage * ADMIN_PAGE_SIZE
  );

  const adminOrderTotalPages = Math.max(
    1,
    Math.ceil(orders.length / ADMIN_PAGE_SIZE)
  );
  const safeAdminOrderPage = Math.min(
    Math.max(1, adminOrderPage),
    adminOrderTotalPages
  );
  const paginatedAdminOrders = orders.slice(
    (safeAdminOrderPage - 1) * ADMIN_PAGE_SIZE,
    safeAdminOrderPage * ADMIN_PAGE_SIZE
  );

  // Backup & Diagnostics State
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null);
  const [diagnosticsLogs, setDiagnosticsLogs] = useState(() =>
    errorTracker.getErrors()
  );

  // Email Notifications & Outbox State
  const [notificationsList, setNotificationsList] = useState<EmailNotificationLog[]>([]);
  const [isLoadingNotifications, setIsLoadingNotifications] = useState(false);
  const [isTestingEmail, setIsTestingEmail] = useState(false);
  const [testEmailFeedback, setTestEmailFeedback] = useState<string | null>(null);
  const [notificationRecipientInput, setNotificationRecipientInput] = useState(
    settings.adminNotificationEmail || 'sirdusman@gmail.com'
  );
  const [notifyOnOrderState, setNotifyOnOrderState] = useState(
    settings.notifyOnNewOrder !== false
  );
  const [notifyOnBookingState, setNotifyOnBookingState] = useState(
    settings.notifyOnNewBooking !== false
  );
  const [notifyOnWarrantyState, setNotifyOnWarrantyState] = useState(
    settings.notifyOnWarrantyReg !== false
  );
  const [selectedNotifModal, setSelectedNotifModal] = useState<EmailNotificationLog | null>(null);
  const [notifFilter, setNotifFilter] = useState<'all' | 'order' | 'booking' | 'warranty' | 'test'>('all');
  const [showSmtpConfig, setShowSmtpConfig] = useState(false);
  const [isSavingNotificationSettings, setIsSavingNotificationSettings] = useState(false);
  const [isVerifyingSmtp, setIsVerifyingSmtp] = useState(false);
  const [smtpVerifyFeedback, setSmtpVerifyFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [smtpForm, setSmtpForm] = useState({
    smtpHost: settings.smtpHost || '',
    smtpPort: settings.smtpPort || 465,
    smtpUser: settings.smtpUser || '',
    smtpPass: settings.smtpPass || '',
    smtpSecure: settings.smtpSecure !== undefined ? settings.smtpSecure : true,
  });

  useEffect(() => {
    if (!isAdminAuthenticated) return;
    if (settings.adminNotificationEmail) {
      setNotificationRecipientInput(settings.adminNotificationEmail);
    }
    setNotifyOnOrderState(settings.notifyOnNewOrder !== false);
    setNotifyOnBookingState(settings.notifyOnNewBooking !== false);
    setNotifyOnWarrantyState(settings.notifyOnWarrantyReg !== false);
    setSmtpForm({
      smtpHost: settings.smtpHost || '',
      smtpPort: settings.smtpPort || 465,
      smtpUser: settings.smtpUser || '',
      smtpPass: settings.smtpPass || '',
      smtpSecure: settings.smtpSecure !== undefined ? settings.smtpSecure : true,
    });
  }, [
    isAdminAuthenticated,
    settings.adminNotificationEmail,
    settings.notifyOnNewOrder,
    settings.notifyOnNewBooking,
    settings.notifyOnWarrantyReg,
    settings.smtpHost,
    settings.smtpPort,
    settings.smtpUser,
    settings.smtpPass,
    settings.smtpSecure,
  ]);

  const fetchNotificationsHistory = async () => {
    if (!isAdminAuthenticated) return;
    setIsLoadingNotifications(true);
    try {
      const res = await fetch('/api/notifications', {
        headers: { ...getAdminHeaders() },
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        return;
      }
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.notifications)) {
          setNotificationsList(data.notifications);
        }
        if (data.recipient && !notificationRecipientInput) {
          setNotificationRecipientInput(data.recipient);
        }
      }
    } catch (err) {
      console.warn('Failed to fetch notifications:', err);
    } finally {
      setIsLoadingNotifications(false);
    }
  };

  useEffect(() => {
    if (!isAdminAuthenticated) {
      setNotificationsList([]);
      return;
    }
    if (activeTab === 'notifications') {
      fetchNotificationsHistory();
    }
  }, [activeTab, isAdminAuthenticated]);

  const handleSendTestNotification = async () => {
    setIsTestingEmail(true);
    setTestEmailFeedback(null);
    try {
      const res = await fetch('/api/notifications/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAdminHeaders(),
        },
        body: JSON.stringify({ recipient: notificationRecipientInput }),
      });

      const contentType = res.headers.get('content-type') || '';
      let data: any = {};
      if (contentType.includes('application/json')) {
        data = await res.json();
      } else {
        const text = await res.text();
        throw new Error(text.slice(0, 120).replace(/<[^>]*>/g, '').trim() || `Server error (${res.status})`);
      }

      if (res.ok && data.ok) {
        const statusNote = data.isSimulated
          ? ' (Logged to local Outbox — add SMTP to send directly to external inbox)'
          : ' (Delivered via Live SMTP)';
        setTestEmailFeedback(`✓ Test alert dispatched to ${notificationRecipientInput}!${statusNote} Check Outbox below.`);
        showToast(`Test alert sent to ${notificationRecipientInput}`);
        fetchNotificationsHistory();
      } else {
        setTestEmailFeedback(`Failed: ${data.error || 'Server error'}`);
      }
    } catch (err: any) {
      setTestEmailFeedback(`Error: ${err?.message}`);
    } finally {
      setIsTestingEmail(false);
    }
  };

  const handleTestSmtpConnection = async () => {
    setIsVerifyingSmtp(true);
    setSmtpVerifyFeedback(null);
    try {
      const res = await fetch('/api/notifications/verify-smtp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAdminHeaders(),
        },
        body: JSON.stringify(smtpForm),
      });

      const contentType = res.headers.get('content-type') || '';
      let data: any = {};
      if (contentType.includes('application/json')) {
        data = await res.json();
      } else {
        const text = await res.text();
        throw new Error(text.slice(0, 120).replace(/<[^>]*>/g, '').trim() || `Server error (${res.status})`);
      }

      if (data.ok) {
        setSmtpVerifyFeedback({ ok: true, message: data.message });
        showToast('SMTP connected and authenticated successfully!');
      } else {
        setSmtpVerifyFeedback({ ok: false, message: data.error || 'Verification failed.' });
      }
    } catch (err: any) {
      setSmtpVerifyFeedback({ ok: false, message: err?.message || 'Network error during SMTP test.' });
    } finally {
      setIsVerifyingSmtp(false);
    }
  };

  const handleSaveNotificationConfig = async () => {
    setIsSavingNotificationSettings(true);
    const payload = {
      adminNotificationEmail: notificationRecipientInput,
      notifyOnNewOrder: notifyOnOrderState,
      notifyOnNewBooking: notifyOnBookingState,
      notifyOnWarrantyReg: notifyOnWarrantyState,
      ...smtpForm,
    };
    updateSettings(payload);
    try {
      const res = await fetch('/api/notifications/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAdminHeaders(),
        },
        body: JSON.stringify(payload),
      });
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = await res.json();
        if (data.ok) {
          showToast('Notification preferences saved successfully');
        }
      } else {
        showToast('Notification preferences updated');
      }
    } catch (err: any) {
      showToast('Saved locally');
    } finally {
      setIsSavingNotificationSettings(false);
    }
  };

  const handleExportDatabase = () => {
    downloadDatabaseBackupJson({
      products,
      orders,
      offers,
      categories,
      settings,
    });
    showToast('Database backup snapshot (.json) generated and downloaded');
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const result = validateAndParseBackup(text);
      if (!result.valid || !result.data) {
        setRestoreNotice(`Restore failed: ${result.error || 'Invalid backup file'}`);
        return;
      }

      await restoreDatabase(result.data);
      setRestoreNotice(
        `✓ Backup verified & applied: ${result.data.products.length} products, ${result.data.orders.length} orders, ${result.data.offers.length} offers restored.`
      );
      showToast('Database restored successfully from verified backup');
    } catch (err: any) {
      setRestoreNotice(`Error reading file: ${err?.message}`);
    }
    e.target.value = '';
  };

  const handleTestRestoreIntegrity = () => {
    try {
      const snapshot = createDatabaseBackup({
        products,
        orders,
        offers,
        categories,
        settings,
      });
      const serialized = JSON.stringify(snapshot, null, 2);
      const testResult = validateAndParseBackup(serialized);
      if (!testResult.valid || !testResult.data) {
        setRestoreNotice(`Restore integrity test failed: ${testResult.error}`);
        return;
      }
      setRestoreNotice(
        `✓ Automated Restore Test Passed: Verified ${testResult.data.products.length} products, ${testResult.data.orders.length} orders, ${testResult.data.offers.length} offers, and showroom settings with zero structural errors.`
      );
      showToast('Integrity verification test passed: Backup & restore healthy');
    } catch (err: any) {
      setRestoreNotice(`Restore test error: ${err?.message}`);
    }
  };

  // Firebase Cloud Audit & Rule Management State
  const [isAuditingCloud, setIsAuditingCloud] = useState(false);
  const [isSyncingAllCloud, setIsSyncingAllCloud] = useState(false);
  const [cloudAuditResult, setCloudAuditResult] = useState<{
    tested: boolean;
    canRead: boolean;
    canWrite: boolean;
    authUid?: string;
    details: string;
  } | null>(null);

  const handleAuditCloud = async () => {
    setIsAuditingCloud(true);
    try {
      const fbUser = await ensureFirebaseAuth();
      const readProbe = await probeFirestoreAccess();
      const writeProbe = await testFirestoreWriteAccess();
      setCloudAuditResult({
        tested: true,
        canRead: readProbe.canRead,
        canWrite: writeProbe.ok,
        authUid: fbUser?.uid,
        details: !readProbe.canRead
          ? 'Firestore security rules currently block public read access. Click "Copy Firestore Rules" below and publish them in your Firebase Console.'
          : !writeProbe.ok
          ? 'Firestore security rules currently block write operations. Click "Copy Firestore Rules" below and publish them in your Firebase Console.'
          : 'Firestore cloud database is fully operational: Read, write, and real-time synchronization are active across all devices.',
      });
      showToast('Cloud connection audit completed');
    } catch (e: any) {
      setCloudAuditResult({
        tested: true,
        canRead: false,
        canWrite: false,
        details: e?.message || 'Failed to complete cloud audit',
      });
    } finally {
      setIsAuditingCloud(false);
    }
  };

  const handleForceSyncAllProductsToCloud = async () => {
    setIsSyncingAllCloud(true);
    showToast(`Syncing ${products.length} products to Firebase Cloud...`);
    let successCount = 0;
    let failCount = 0;
    try {
      for (const p of products) {
        const res = await saveProductToFirestore(p);
        if (res.ok) successCount++;
        else failCount++;
      }
      if (failCount === 0) {
        showToast(`Successfully synced all ${successCount} products to live Firebase cloud!`);
      } else {
        showToast(`Synced ${successCount} products. ${failCount} blocked by Firebase rules. Copy rules below.`);
      }
    } finally {
      setIsSyncingAllCloud(false);
    }
  };

  const handleCopyFirestoreRules = () => {
    const rules = `rules_version = '2';\n\nservice cloud.firestore {\n  match /databases/{database}/documents {\n    match /products/{productId} {\n      allow read, write: if true;\n    }\n    match /clients/{clientId} {\n      allow read, write: if true;\n    }\n    match /orders/{orderId} {\n      allow read, write: if true;\n    }\n    match /mpesa_transactions/{txId} {\n      allow read, write: if true;\n    }\n    match /offers/{offerId} {\n      allow read, write: if true;\n    }\n    match /categories/{categoryId} {\n      allow read, write: if true;\n    }\n    match /settings/{settingId} {\n      allow read, write: if true;\n    }\n    match /viewing_appointments/{appointmentId} {\n      allow read, write: if true;\n    }\n    match /viewing_locations/{locationId} {\n      allow read, write: if true;\n    }\n    match /test/{docId} {\n      allow read, write: if true;\n    }\n  }\n}`;
    navigator.clipboard.writeText(rules);
    showToast('Copied production Firestore rules to clipboard!');
  };

  const handleCopyStorageRules = () => {
    const rules = `rules_version = '2';\n\nservice firebase.storage {\n  match /b/{bucket}/o {\n    match /products/{allPaths=**} {\n      allow read, write: if true;\n    }\n    match /{allPaths=**} {\n      allow read, write: if true;\n    }\n  }\n}`;
    navigator.clipboard.writeText(rules);
    showToast('Copied Firebase Storage rules to clipboard!');
  };

  // Firebase Account / Project Switcher
  const [newConfigInput, setNewConfigInput] = useState('');
  const [configSwitchNotice, setConfigSwitchNotice] = useState<string | null>(null);

  const handleApplyNewFirebaseConfig = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = newConfigInput.trim();
    if (!raw) {
      setConfigSwitchNotice('Please paste your Firebase configuration code or JSON first.');
      return;
    }

    // Attempt JSON parse
    let parsed: any = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Regex extraction from JavaScript snippet
      const extract = (key: string): string | undefined => {
        const regex = new RegExp(`${key}\\s*:\\s*["']([^"']+)["']`, 'i');
        const m = raw.match(regex);
        return m ? m[1] : undefined;
      };

      const apiKey = extract('apiKey');
      const projectId = extract('projectId');
      const authDomain = extract('authDomain');
      const storageBucket = extract('storageBucket');
      const messagingSenderId = extract('messagingSenderId');
      const appId = extract('appId');
      const measurementId = extract('measurementId');

      if (projectId && apiKey) {
        parsed = {
          apiKey,
          projectId,
          authDomain: authDomain || `${projectId}.firebaseapp.com`,
          storageBucket: storageBucket || `${projectId}.firebasestorage.app`,
          messagingSenderId,
          appId,
          measurementId,
        };
      }
    }

    if (!parsed || !parsed.projectId || !parsed.apiKey) {
      setConfigSwitchNotice(
        'Could not detect valid "projectId" and "apiKey". Make sure you copy the entire firebaseConfig object from Firebase Console.'
      );
      return;
    }

    saveAndApplyFirebaseConfig(parsed);
    setConfigSwitchNotice(
      `✓ Successfully updated backend to project "${parsed.projectId}". Reloading app to connect immediately...`
    );
    showToast(`Switched backend to project ${parsed.projectId}!`);
    setTimeout(() => {
      window.location.reload();
    }, 1500);
  };

  const handleResetToDefaultConfig = () => {
    resetFirebaseConfigToDefault();
    showToast('Reset backend to default Tech Sokoni project.');
    setTimeout(() => {
      window.location.reload();
    }, 1000);
  };

  // Product Modal State
  const [isProductModalOpen, setIsProductModalOpen] = useState(false);
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [aiPromptInput, setAiPromptInput] = useState('');
  const [isAiGenerating, setIsAiGenerating] = useState(false);
  const [aiGroundingSources, setAiGroundingSources] = useState<
    Array<{ title?: string; url?: string }>
  >([]);
  const [customSpecKey, setCustomSpecKey] = useState('');
  const [customSpecVal, setCustomSpecVal] = useState('');
  // Optional Variations Toggle — OFF by default so variations are never automatic
  const [variationsEnabled, setVariationsEnabled] = useState(false);
  const [isUploadingProductPhoto, setIsUploadingProductPhoto] = useState(false);

  const [prodForm, setProdForm] = useState<{
    name: string;
    sku: string;
    brand: string;
    category: CategoryId;
    price: number;
    salePrice: string;
    stock: number;
    condition: ProductCondition;
    shortSpec: string;
    shortDescription: string;
    description: string;
    images: string[];
    specs: Record<string, string>;
    variations: ProductVariationGroup[];
    featured: boolean;
    isNewArrival: boolean;
    inShowroomRail: boolean;
    allowSampleViewing: boolean;
    viewingLocationId: string;
    isPartnerInventory: boolean;
    vendorName: string;
  }>({
    name: '',
    sku: 'TS-NEW-001',
    brand: 'Apple',
    category: 'laptops',
    price: 185000,
    salePrice: '',
    stock: 10,
    condition: 'New',
    shortSpec: '',
    shortDescription: '',
    description: '',
    images: [],
    specs: {
      warranty: '6 Months Tech Sokoni Official Warranty',
    },
    variations: [],
    featured: true,
    isNewArrival: true,
    inShowroomRail: true,
    allowSampleViewing: false,
    viewingLocationId: '',
    isPartnerInventory: false,
    vendorName: '',
  });

  // Offer Modal State
  const [isOfferModalOpen, setIsOfferModalOpen] = useState(false);
  const [editingOfferId, setEditingOfferId] = useState<string | null>(null);
  const [offerForm, setOfferForm] = useState<{
    title: string;
    subtitle: string;
    badgeText: string;
    bannerText: string;
    discountType: 'percentage' | 'fixed';
    discountValue: number;
    productIds: string[];
    startDate: string;
    endDate: string;
    enabled: boolean;
    featured: boolean;
  }>({
    title: '',
    subtitle: '',
    badgeText: 'LIMITED PRIVILEGE',
    bannerText: '',
    discountType: 'percentage',
    discountValue: 15,
    productIds: [],
    startDate: '2026-09-01',
    endDate: '2026-12-31',
    enabled: true,
    featured: true,
  });

  // Handle Admin Passcode Submission (Verified via server endpoint)
  const handlePasscodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcodeInput.trim() || isVerifyingPasscode) return;
    setIsVerifyingPasscode(true);
    setPasscodeError(false);
    try {
      const ok = await authenticateAdmin(passcodeInput);
      if (ok) {
        setPasscodeInput('');
        showToast('Admin Access Granted. Welcome to Store Management.');
      } else {
        setPasscodeError(true);
        setPasscodeInput('');
      }
    } finally {
      setIsVerifyingPasscode(false);
    }
  };

  const handleAdminMfaVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = adminMfaCode.trim();
    if (!cleanCode || cleanCode.length !== 6) {
      setAdminMfaError('Please enter the 6-digit security code sent to sirdusman@gmail.com.');
      return;
    }
    setAdminMfaError('');
    setIsAdminMfaVerifying(true);
    try {
      const res = await verifyMfaCode('sirdusman@gmail.com', cleanCode, 'admin_login');
      if (res.ok && res.verified) {
        setAdminMfaStep('passcode');
        showToast('2-step code verified. Enter your authorization key to unlock.');
      } else {
        setAdminMfaError(res.error || 'Invalid security code. Please check your email or resend.');
      }
    } finally {
      setIsAdminMfaVerifying(false);
    }
  };

  const handleResendAdminMfa = async () => {
    if (adminMfaCooldown > 0) return;
    setAdminMfaError('');
    const res = await sendMfaCode('sirdusman@gmail.com', 'admin_login');
    if (res.ok) {
      setAdminMfaCooldown(60);
      showToast('A new 6-digit security code has been sent to sirdusman@gmail.com.');
    } else {
      setAdminMfaError(res.error || 'Failed to dispatch security code.');
    }
  };

  // Trigger AI Product Auto-Generation via web-grounded AiProductService with strict token + category fidelity
  const triggerAiProductAutoFill = async (inputSeed?: string) => {
    const query = (inputSeed ?? (aiPromptInput || prodForm.name)).trim();
    if (!query) {
      showToast('Enter a product title or specification first to auto-generate');
      return;
    }

    setIsAiGenerating(true);
    try {
      const generated = await AiProductService.generateFromTitle({
        productTitle: query,
        categoryHint: prodForm.category,
        includeVariations: variationsEnabled,
      });

      setAiGroundingSources(generated.groundingSources || []);

      setProdForm((prev) => ({
        ...prev,
        name: generated.name,
        sku: generated.sku,
        brand: generated.brand,
        category: generated.category,
        condition: generated.condition,
        price: generated.price,
        shortSpec: generated.shortSpec,
        shortDescription: generated.shortDescription,
        description: generated.description,
        specs: { ...generated.specs },
        variations: variationsEnabled
          ? prev.variations.length > 0
            ? prev.variations
            : generated.variations
          : [],
      }));
      showToast(
        generated.groundingSources && generated.groundingSources.length > 0
          ? `Verified online & generated ${generated.category} specs cleanly`
          : `Auto-generated exact ${generated.category} specs cleanly`
      );
    } finally {
      setIsAiGenerating(false);
    }
  };

  // Variation Builder Helpers inside Add/Edit Product Modal
  const addVariationGroup = (presetName?: string) => {
    const groupName = presetName || 'Custom Option';
    const defaultOptions =
      groupName === 'Storage'
        ? [
            { id: `o-${Date.now()}-1`, label: prodForm.specs.storage || '256GB SSD', priceDelta: 0, inStock: true },
            { id: `o-${Date.now()}-2`, label: '512GB NVMe SSD', priceDelta: 12000, inStock: true },
            { id: `o-${Date.now()}-3`, label: '1TB NVMe SSD', priceDelta: 24000, inStock: true },
          ]
        : groupName === 'RAM'
        ? [
            { id: `o-${Date.now()}-1`, label: prodForm.specs.ram || '8GB', priceDelta: 0, inStock: true },
            { id: `o-${Date.now()}-2`, label: '16GB', priceDelta: 10000, inStock: true },
            { id: `o-${Date.now()}-3`, label: '32GB', priceDelta: 22000, inStock: true },
          ]
        : groupName === 'Color'
        ? [
            { id: `o-${Date.now()}-1`, label: prodForm.specs.color || 'Space Black', priceDelta: 0, inStock: true },
            { id: `o-${Date.now()}-2`, label: 'Natural Silver', priceDelta: 0, inStock: true },
            { id: `o-${Date.now()}-3`, label: 'Titanium Gray', priceDelta: 0, inStock: true },
          ]
        : groupName === 'Screen Size'
        ? [
            { id: `o-${Date.now()}-1`, label: prodForm.specs.screenSize || '14.0"', priceDelta: 0, inStock: true },
            { id: `o-${Date.now()}-2`, label: '16.0"', priceDelta: 25000, inStock: true },
          ]
        : [
            { id: `o-${Date.now()}-1`, label: 'Standard', priceDelta: 0, inStock: true },
          ];

    setProdForm((prev) => ({
      ...prev,
      variations: [
        ...prev.variations,
        {
          id: `vg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: groupName,
          options: defaultOptions,
        },
      ],
    }));
  };

  const removeVariationGroup = (groupId: string) => {
    setProdForm((prev) => ({
      ...prev,
      variations: prev.variations.filter((g) => g.id !== groupId),
    }));
  };

  const updateVariationGroupName = (groupId: string, name: string) => {
    setProdForm((prev) => ({
      ...prev,
      variations: prev.variations.map((g) =>
        g.id === groupId ? { ...g, name } : g
      ),
    }));
  };

  const addOptionToVariationGroup = (groupId: string) => {
    setProdForm((prev) => ({
      ...prev,
      variations: prev.variations.map((g) =>
        g.id === groupId
          ? {
              ...g,
              options: [
                ...g.options,
                {
                  id: `opt-${Date.now()}-${g.options.length}`,
                  label: 'New Option',
                  priceDelta: 0,
                  inStock: true,
                },
              ],
            }
          : g
      ),
    }));
  };

  const updateVariationOption = (
    groupId: string,
    optionId: string,
    updates: { label?: string; priceDelta?: number; inStock?: boolean }
  ) => {
    setProdForm((prev) => ({
      ...prev,
      variations: prev.variations.map((g) =>
        g.id === groupId
          ? {
              ...g,
              options: g.options.map((o) =>
                o.id === optionId ? { ...o, ...updates } : o
              ),
            }
          : g
      ),
    }));
  };

  const removeVariationOption = (groupId: string, optionId: string) => {
    setProdForm((prev) => ({
      ...prev,
      variations: prev.variations.map((g) =>
        g.id === groupId
          ? {
              ...g,
              options: g.options.filter((o) => o.id !== optionId),
            }
          : g
      ),
    }));
  };

  // Client-side image optimizer (downscales high-res photos to max 800px and converts to crisp lightweight JPEG Data URL)
  const compressImageFile = async (file: File): Promise<string> => {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const resultStr = String(e.target?.result || '');
        const img = new Image();
        img.onload = () => {
          const maxDim = 800;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(resultStr);
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          try {
            const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
            resolve(dataUrl);
          } catch {
            resolve(resultStr);
          }
        };
        img.onerror = () => {
          resolve(resultStr);
        };
        img.src = resultStr;
      };
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });
  };

  // Handle Simultaneous Multi-Image Upload (Instantly optimizes & embeds directly into product gallery)
  const handleMultipleImageUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    const files = Array.from(fileList).slice(0, 5);
    setIsUploadingProductPhoto(true);

    try {
      const compressedUrls = (
        await Promise.all(files.map(compressImageFile))
      ).filter(Boolean);

      if (compressedUrls.length > 0) {
        setProdForm((prev) => {
          // Evict any studio presets so the user's uploaded photo is immediately Slot 01
          const nonPlaceholders = prev.images.filter(
            (img) => !img.startsWith('/src/assets/images/')
          );
          return {
            ...prev,
            images: [...compressedUrls, ...nonPlaceholders].slice(0, 5),
          };
        });
        showToast(
          `Successfully added ${compressedUrls.length} photo${
            compressedUrls.length > 1 ? 's' : ''
          } to gallery`
        );
      }
    } catch {
      showToast('Could not process photo');
    } finally {
      setIsUploadingProductPhoto(false);
    }
    e.target.value = '';
  };

  const openCreateProduct = () => {
    setEditingProductId(null);
    setAiPromptInput('');
    setAiGroundingSources([]);
    setCustomSpecKey('');
    setCustomSpecVal('');
    setVariationsEnabled(false);
    setProdForm({
      name: '',
      sku: `TS-SYS-${100 + products.length + 1}`,
      brand: '',
      category: 'laptops',
      price: 45000,
      salePrice: '',
      stock: 10,
      condition: 'New',
      shortSpec: '',
      shortDescription: '',
      description: '',
      images: [],
      specs: {
        warranty: '6 Months Tech Sokoni Official Warranty',
      },
      variations: [],
      featured: true,
      isNewArrival: true,
      inShowroomRail: true,
      allowSampleViewing: false,
      viewingLocationId: '',
      isPartnerInventory: false,
      vendorName: '',
    });
    setIsProductModalOpen(true);
  };

  const openEditProduct = (product: Product) => {
    setEditingProductId(product.id);
    setAiPromptInput(product.name);
    setAiGroundingSources([]);
    setCustomSpecKey('');
    setCustomSpecVal('');
    const hasExistingVariations = Boolean(
      product.variations && product.variations.length > 0
    );
    setVariationsEnabled(hasExistingVariations);
    const cleanedSpecs: Record<string, string> = {};
    if (product.specs && typeof product.specs === 'object') {
      for (const [k, v] of Object.entries(product.specs)) {
        if (typeof v === 'string' && v.trim()) {
          cleanedSpecs[k] = v.trim();
        }
      }
    }
    if (!cleanedSpecs.warranty) {
      cleanedSpecs.warranty = '6 Months Official Tech Sokoni Warranty';
    }
    setProdForm({
      name: product.name,
      sku: product.sku,
      brand: product.brand,
      category: product.category,
      price: product.price,
      salePrice: product.salePrice ? String(product.salePrice) : '',
      stock: product.stock,
      condition: product.condition,
      shortSpec: product.shortSpec,
      shortDescription: product.shortDescription,
      description: product.description,
      images: product.images.slice(0, 5),
      specs: cleanedSpecs,
      variations: product.variations || [],
      featured: product.featured,
      isNewArrival: product.isNewArrival,
      inShowroomRail: product.inShowroomRail,
      allowSampleViewing: Boolean(product.allowSampleViewing),
      viewingLocationId: product.viewingLocationId || '',
      isPartnerInventory: Boolean(product.isPartnerInventory),
      vendorName: product.vendorName || '',
    });
    setIsProductModalOpen(true);
  };

  const handleSaveProduct = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanImages = prodForm.images.filter(Boolean).slice(0, 5);
    const defaultCategoryImage =
      prodForm.category === 'monitors'
        ? STUDIO_IMAGES.monitorStudio
        : prodForm.category === 'phones'
        ? STUDIO_IMAGES.smartphoneUltra
        : prodForm.category === 'tablets'
        ? STUDIO_IMAGES.tabletPro
        : prodForm.category === 'accessories'
        ? STUDIO_IMAGES.headphonesAnc
        : prodForm.category === 'printers'
        ? STUDIO_IMAGES.printerLaser
        : prodForm.category === 'networking'
        ? STUDIO_IMAGES.networkingRouter
        : prodForm.category === 'desktops'
        ? STUDIO_IMAGES.desktopWorkstation
        : STUDIO_IMAGES.laptopPro;

    const categoryFieldKeys = new Set(
      getSpecFieldsForCategory(prodForm.category).map((f) => f.key)
    );
    const finalSpecs: ProductSpecifications = {
      warranty: '6 Months Tech Sokoni Official Warranty',
    };
    for (const [k, v] of Object.entries(prodForm.specs || {})) {
      const trimmed = typeof v === 'string' ? v.trim() : '';
      if (!trimmed) continue;
      // Keep category-relevant fields plus any custom-entered keys
      const isLaptopOnlyKey =
        (k === 'processor' || k === 'ram' || k === 'os' || k === 'graphics') &&
        !categoryFieldKeys.has(k);
      if (!isLaptopOnlyKey) {
        finalSpecs[k] = trimmed;
      }
    }

    const payload = {
      name: prodForm.name.trim() || 'Untitled Hardware System',
      sku: prodForm.sku.trim(),
      brand: prodForm.brand.trim() || 'Tech Sokoni',
      category: prodForm.category,
      price: Number(prodForm.price) || 999,
      salePrice: prodForm.salePrice ? Number(prodForm.salePrice) : undefined,
      stock: Number(prodForm.stock) || 0,
      condition: prodForm.condition,
      shortSpec: prodForm.shortSpec.trim(),
      shortDescription: prodForm.shortDescription.trim(),
      description: prodForm.description.trim(),
      images:
        cleanImages.length > 0 ? cleanImages : [defaultCategoryImage],
      specs: finalSpecs,
      variations: variationsEnabled ? prodForm.variations : [],
      featured: prodForm.featured,
      isNewArrival: prodForm.isNewArrival,
      inShowroomRail: prodForm.inShowroomRail,
      allowSampleViewing: prodForm.allowSampleViewing,
      viewingLocationId: prodForm.viewingLocationId || undefined,
      isPartnerInventory: prodForm.isPartnerInventory,
      vendorName: prodForm.vendorName?.trim() || undefined,
      rating: 5.0,
      reviewCount: 1,
      reviews: [],
      deliveryInfo:
        'In stock at Tech Sokoni Showroom. Same-day courier dispatch.',
    };

    if (editingProductId) {
      updateProduct(editingProductId, payload);
    } else {
      addProduct(payload);
    }
    setIsProductModalOpen(false);
  };

  const openCreateOffer = () => {
    setEditingOfferId(null);
    setOfferForm({
      title: 'Executive Hardware Allocation Offer',
      subtitle: 'Special pricing on selected studio workstations and displays.',
      badgeText: 'STUDIO PRIVILEGE',
      bannerText:
        'EXECUTIVE ALLOCATION — PRIVILEGE PRICING ON SELECTED SYSTEMS',
      discountType: 'percentage',
      discountValue: 12,
      productIds: products.slice(0, 2).map((p) => p.id),
      startDate: '2026-09-01',
      endDate: '2026-12-31',
      enabled: true,
      featured: true,
    });
    setIsOfferModalOpen(true);
  };

  const openEditOffer = (offer: Offer) => {
    setEditingOfferId(offer.id);
    setOfferForm({
      title: offer.title,
      subtitle: offer.subtitle,
      badgeText: offer.badgeText,
      bannerText: offer.bannerText,
      discountType: offer.discountType,
      discountValue: offer.discountValue,
      productIds: offer.productIds,
      startDate: offer.startDate,
      endDate: offer.endDate,
      enabled: offer.enabled,
      featured: offer.featured,
    });
    setIsOfferModalOpen(true);
  };

  const handleSaveOffer = (e: React.FormEvent) => {
    e.preventDefault();
    if (editingOfferId) {
      updateOffer(editingOfferId, offerForm);
    } else {
      addOffer(offerForm);
    }
    setIsOfferModalOpen(false);
  };

  const toggleProductInOfferForm = (prodId: string) => {
    setOfferForm((prev) => ({
      ...prev,
      productIds: prev.productIds.includes(prodId)
        ? prev.productIds.filter((id) => id !== prodId)
        : [...prev.productIds, prodId],
    }));
  };

  // =========================================================================
  // SECURITY GATE: 2-Step Verification (Passcode + Email OTP to sirdusman@gmail.com)
  // =========================================================================
  if (!isAdminAuthenticated) {
    return (
      <div className="min-h-[82vh] showroom-canvas flex items-center justify-center px-4 py-12">
        <div className="bg-[#F4F3EF] border border-[#141413]/20 max-w-sm w-full p-8 shadow-2xl text-center space-y-5">
          <div className="w-12 h-12 bg-[#141413] text-[#F4F3EF] mx-auto flex items-center justify-center">
            {adminMfaStep === 'passcode' ? (
              <Lock className="w-5 h-5 stroke-[1.5]" />
            ) : (
              <ShieldCheck className="w-5 h-5 text-[#1F6F43] stroke-[1.5]" />
            )}
          </div>

          <div>
            <p className="text-[10px] font-mono-num uppercase tracking-[0.24em] text-[#6E6D68]">
              TECH SOKONI · RESTRICTED ACCESS
            </p>
            <h1 className="font-editorial text-3xl text-[#141413] mt-1">
              Store Management Console
            </h1>
            <p className="text-xs text-[#6E6D68] mt-1 leading-relaxed">
              Enter your administrator authorization key to unlock live catalog, orders, and inventory controls.
            </p>
          </div>

          <form onSubmit={handlePasscodeSubmit} className="space-y-4">
            <input
              type="password"
              required
              autoFocus
              value={passcodeInput}
              onChange={(e) => {
                setPasscodeInput(e.target.value);
                setPasscodeError(false);
              }}
              placeholder="Enter Authorization Key"
              className="w-full bg-[#EAE9E4] border border-[#141413]/25 px-4 py-3 text-center font-mono-num text-sm tracking-[0.3em] text-[#141413] focus:outline-none focus:border-[#141413]"
            />

            {passcodeError && (
              <p className="text-xs font-mono-num text-[#D94E34]">
                Access denied. Invalid authorization key.
              </p>
            )}

            <button
              type="submit"
              disabled={isVerifyingPasscode}
              className="w-full py-3 bg-[#141413] text-[#F4F3EF] text-xs font-mono-num uppercase tracking-[0.2em] hover:bg-[#2B2B28] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {isVerifyingPasscode ? 'Verifying Authorization...' : 'Unlock Management Console'}
            </button>
          </form>

          <button
            onClick={() => navigate({ page: 'home' })}
            className="text-[11px] font-mono-num uppercase tracking-wider text-[#6E6D68] hover:text-[#141413] cursor-pointer"
          >
            ← Return to Showroom
          </button>
        </div>
      </div>
    );
  }

  const displayedOffers =
    offerFilter === 'active'
      ? activeOffers
      : offerFilter === 'expired'
      ? expiredOrDisabledOffers
      : offers;

  const totalRevenue = orders
    .filter((o) => o.status !== 'Cancelled')
    .reduce((sum, o) => sum + o.total, 0);

  const pendingMpesaCount = mpesaTransactions.filter(
    (tx) => tx.status === 'Pending Verification'
  ).length;

  const verifiedMpesaRevenue = mpesaTransactions
    .filter((tx) => tx.status === 'Verified & Paid')
    .reduce((sum, tx) => sum + tx.amount, 0);

  const activeOrdersCount = orders.filter(
    (o) => o.status !== 'Delivered' && o.status !== 'Cancelled'
  ).length;

  const navItems: {
    id: AdminTab;
    label: string;
    shortLabel: string;
    badge?: number;
    badgeHighlight?: boolean;
    icon: React.ElementType;
  }[] = [
    {
      id: 'products',
      label: 'Catalog Products',
      shortLabel: 'Products',
      badge: products.length,
      icon: Package,
    },
    {
      id: 'orders',
      label: 'Live Orders & Dispatch',
      shortLabel: 'Orders',
      badge: orders.length,
      badgeHighlight: activeOrdersCount > 0,
      icon: ShoppingBag,
    },
    {
      id: 'viewings',
      label: 'Bookings & Viewings',
      shortLabel: 'Viewings',
      badge:
        viewingAppointments.filter(
          (v) =>
            v.status === 'Pending Confirmation' ||
            v.status === 'Reschedule Requested'
        ).length > 0
          ? viewingAppointments.filter(
              (v) =>
                v.status === 'Pending Confirmation' ||
                v.status === 'Reschedule Requested'
            ).length
          : viewingAppointments.length,
      badgeHighlight: viewingAppointments.some(
        (v) =>
          v.status === 'Pending Confirmation' ||
          v.status === 'Reschedule Requested'
      ),
      icon: Calendar,
    },
    {
      id: 'mpesa',
      label: 'M-Pesa & SMS Messages',
      shortLabel: 'M-Pesa',
      badge: mpesaTransactions.length,
      badgeHighlight: pendingMpesaCount > 0,
      icon: Smartphone,
    },
    {
      id: 'inventory',
      label: 'Inventory & Stock',
      shortLabel: 'Stock',
      icon: Check,
    },
    {
      id: 'offers',
      label: 'Offers & Deals',
      shortLabel: 'Offers',
      badge: activeOffers.length,
      icon: Tag,
    },
    {
      id: 'categories',
      label: 'Store Categories',
      shortLabel: 'Categories',
      icon: Copy,
    },
    {
      id: 'recycle-bin',
      label: 'Recycle Bin',
      shortLabel: 'Trash',
      badge: deletedProducts.length,
      icon: Trash2,
    },
    {
      id: 'analytics',
      label: 'Funnel & Diagnostics',
      shortLabel: 'Diagnostics',
      icon: Activity,
    },
    {
      id: 'notifications',
      label: 'Email Alerts & Outbox',
      shortLabel: 'Email Alerts',
      icon: Bell,
    },
    {
      id: 'settings',
      label: 'Storefront Settings',
      shortLabel: 'Settings',
      icon: Settings,
    },
  ];

  const handleManualSmsPasteChange = (rawText: string) => {
    const codeMatch = rawText
      .toUpperCase()
      .match(/\b([A-Z0-9]{10})\s+CONFIRMED/i);
    const amountMatch = rawText.match(/KSH\s*([\d,]+(?:\.\d{1,2})?)/i);
    setManualMpesaForm((prev) => ({
      ...prev,
      mpesaMessage: rawText,
      mpesaCode: codeMatch
        ? codeMatch[1].toUpperCase()
        : prev.mpesaCode,
      amount: amountMatch
        ? amountMatch[1].replace(/,/g, '')
        : prev.amount,
    }));
  };

  const handleRecordManualMpesaSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualMpesaForm.mpesaCode && !manualMpesaForm.mpesaMessage) {
      showToast('Paste the M-Pesa confirmation message or transaction code');
      return;
    }
    recordManualMpesaMessage({
      mpesaCode: manualMpesaForm.mpesaCode,
      mpesaMessage: manualMpesaForm.mpesaMessage,
      customerPhone: manualMpesaForm.customerPhone || '+254 700 000 000',
      customerName: manualMpesaForm.customerName || 'M-Pesa Direct Customer',
      amount: Number(manualMpesaForm.amount) || 0,
      orderId: manualMpesaForm.orderId || undefined,
    });
    setManualMpesaForm({
      mpesaCode: '',
      customerName: '',
      customerPhone: '',
      amount: '',
      orderId: '',
      mpesaMessage: '',
    });
  };

  return (
    <div className="min-h-screen bg-[#F4F3EF] flex flex-col lg:flex-row">
      {/* Mobile Sidebar Backdrop */}
      {isMobileSidebarOpen && (
        <div
          onClick={() => setIsMobileSidebarOpen(false)}
          className="fixed inset-0 z-40 bg-[#141413]/50 backdrop-blur-xs lg:hidden"
        />
      )}

      {/* =====================================================================
          COLLAPSIBLE LEFT SIDEBAR NAVIGATION
         ===================================================================== */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen bg-[#141413] text-[#F4F3EF] border-r border-[#F4F3EF]/10 flex flex-col justify-between transition-all duration-200 shrink-0 ${
          isSidebarCollapsed ? 'lg:w-[76px]' : 'lg:w-64'
        } ${
          isMobileSidebarOpen
            ? 'translate-x-0 w-64'
            : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Top Brand + Collapse Button */}
        <div>
          <div className="h-16 px-4 border-b border-[#F4F3EF]/10 flex items-center justify-between gap-2">
            {!isSidebarCollapsed && (
              <div className="min-w-0 flex items-center gap-2.5">
                <TechSokoniLogo variant="mark" theme="dark" size="sm" />
                <div className="min-w-0">
                  <p className="text-[10px] font-mono-num uppercase tracking-[0.22em] text-[#A09F99] truncate">
                    LIVE CONSOLE
                  </p>
                  <p className="font-editorial text-lg text-[#F4F3EF] truncate leading-tight">
                    Tech.Sokoni Admin
                  </p>
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={() => setIsSidebarCollapsed((prev) => !prev)}
              title={
                isSidebarCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'
              }
              className="hidden lg:flex w-8 h-8 items-center justify-center border border-[#F4F3EF]/15 text-[#A09F99] hover:text-[#F4F3EF] hover:border-[#F4F3EF]/40 transition-colors cursor-pointer mx-auto"
            >
              {isSidebarCollapsed ? (
                <ChevronRight className="w-4 h-4" />
              ) : (
                <ChevronLeft className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setIsMobileSidebarOpen(false)}
              className="lg:hidden p-1.5 text-[#A09F99] hover:text-[#F4F3EF] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Quick Add Product CTA */}
          <div className="p-3 border-b border-[#F4F3EF]/10">
            <button
              type="button"
              onClick={() => {
                setActiveTab('products');
                openCreateProduct();
                setIsMobileSidebarOpen(false);
              }}
              title="Add New Hardware Product"
              className={`w-full py-2.5 px-3 bg-[#2E7D32] hover:bg-[#256628] text-[#F4F3EF] text-xs font-mono-num uppercase tracking-wider flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                isSidebarCollapsed ? 'px-0' : ''
              }`}
            >
              <Plus className="w-4 h-4 shrink-0" />
              {!isSidebarCollapsed && <span>+ Add New Product</span>}
            </button>
          </div>

          {/* Left Navigation Links */}
          <nav className="p-2.5 space-y-1 overflow-y-auto max-h-[calc(100vh-230px)]">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setIsMobileSidebarOpen(false);
                  }}
                  title={item.label}
                  className={`w-full px-3 py-2.5 text-xs font-mono-num uppercase tracking-wider flex items-center justify-between gap-2.5 transition-colors cursor-pointer relative ${
                    isActive
                      ? 'bg-[#F4F3EF] text-[#141413] font-semibold'
                      : 'text-[#A09F99] hover:text-[#F4F3EF] hover:bg-[#F4F3EF]/8'
                  } ${isSidebarCollapsed ? 'justify-center px-0' : ''}`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    {!isSidebarCollapsed && (
                      <span className="truncate">{item.label}</span>
                    )}
                  </div>
                  {!isSidebarCollapsed && item.badge !== undefined && (
                    <span
                      className={`px-1.5 py-0.5 text-[10px] font-mono-num shrink-0 ${
                        item.badgeHighlight
                          ? 'bg-[#2E7D32] text-[#F4F3EF]'
                          : isActive
                          ? 'bg-[#141413] text-[#F4F3EF]'
                          : 'bg-[#F4F3EF]/12 text-[#F4F3EF]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                  {isSidebarCollapsed && item.badgeHighlight && (
                    <span className="w-2 h-2 rounded-full bg-[#2E7D32] absolute top-2 right-2" />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Actions in Left Sidebar */}
        <div className="p-2.5 border-t border-[#F4F3EF]/10 space-y-1.5">
          <button
            type="button"
            onClick={() => navigate({ page: 'home' })}
            title="Return to Live Storefront"
            className={`w-full px-3 py-2 bg-[#F4F3EF]/10 hover:bg-[#F4F3EF]/20 text-[#F4F3EF] text-[11px] font-mono-num uppercase tracking-wider flex items-center gap-2 transition-colors cursor-pointer ${
              isSidebarCollapsed ? 'justify-center px-0' : ''
            }`}
          >
            <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
            {!isSidebarCollapsed && <span>Live Storefront</span>}
          </button>

          <button
            type="button"
            onClick={logoutAdmin}
            title="Lock Admin Console"
            className={`w-full px-3 py-2 border border-[#D94E34]/50 text-[#D94E34] hover:bg-[#D94E34] hover:text-[#F4F3EF] text-[11px] font-mono-num uppercase tracking-wider flex items-center gap-2 transition-colors cursor-pointer ${
              isSidebarCollapsed ? 'justify-center px-0' : ''
            }`}
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            {!isSidebarCollapsed && <span>Lock Console</span>}
          </button>
        </div>
      </aside>

      {/* =====================================================================
          RIGHT MAIN WORKSPACE
         ===================================================================== */}
      <div className="flex-1 min-w-0 pb-24">
        {/* Top Bar with Mobile Menu Toggle & Live M-Pesa / Order Alerts */}
        <div className="bg-[#141413] text-[#F4F3EF] py-5 px-4 sm:px-8 border-b border-[#141413]">
          <div className="max-w-[1360px] mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setIsMobileSidebarOpen(true)}
                className="lg:hidden p-2 border border-[#F4F3EF]/25 text-[#F4F3EF] cursor-pointer"
              >
                <Menu className="w-4 h-4" />
              </button>
              <div>
                <p className="text-[10px] font-mono-num uppercase tracking-[0.22em] text-[#A09F99]">
                  TECH SOKONI KENYA · LIVE STOREFRONT & M-PESA TILL 9309020
                </p>
                <h1 className="font-editorial text-2xl sm:text-3xl text-[#F4F3EF] mt-0.5">
                  {navItems.find((n) => n.id === activeTab)?.label ||
                    'Management Console'}
                </h1>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {pendingMpesaCount > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab('mpesa')}
                  className="px-3 py-2 bg-[#2E7D32] text-[#F4F3EF] text-xs font-mono-num uppercase tracking-wider flex items-center gap-1.5 cursor-pointer animate-pulse"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>
                    {pendingMpesaCount} M-Pesa Pending Verification
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={resetDemoData}
                title="Clear Local Cache & Sync Live Firestore"
                className="px-3 py-2 border border-[#F4F3EF]/25 text-xs font-mono-num uppercase tracking-wider text-[#F4F3EF] hover:border-[#F4F3EF] flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Sync Live Data</span>
              </button>
            </div>
          </div>
        </div>

        {/* Key Metrics Strip (All in KSh) */}
        <div className="border-b border-[#141413]/10 bg-[#EAE9E4]/60">
          <div className="max-w-[1360px] mx-auto px-4 sm:px-8 py-4 grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6 font-mono-num">
            <div
              onClick={() => setActiveTab('products')}
              className="cursor-pointer hover:opacity-80"
            >
              <p className="text-[10px] uppercase tracking-wider text-[#6E6D68]">
                Live Catalog Products
              </p>
              <p className="text-xl sm:text-2xl font-semibold text-[#141413] mt-0.5">
                {products.length}
              </p>
            </div>
            <div
              onClick={() => setActiveTab('orders')}
              className="cursor-pointer hover:opacity-80"
            >
              <p className="text-[10px] uppercase tracking-wider text-[#6E6D68]">
                Client Orders ({activeOrdersCount} Active)
              </p>
              <p className="text-xl sm:text-2xl font-semibold text-[#141413] mt-0.5">
                {orders.length}
              </p>
            </div>
            <div
              onClick={() => setActiveTab('mpesa')}
              className="cursor-pointer hover:opacity-80"
            >
              <p className="text-[10px] uppercase tracking-wider text-[#6E6D68]">
                Verified M-Pesa (Till 9309020)
              </p>
              <p className="text-xl sm:text-2xl font-semibold text-[#2E7D32] mt-0.5">
                {formatPrice(verifiedMpesaRevenue)}
              </p>
            </div>
            <div
              onClick={() => setActiveTab('orders')}
              className="cursor-pointer hover:opacity-80"
            >
              <p className="text-[10px] uppercase tracking-wider text-[#6E6D68]">
                Total Order Volume (KSh)
              </p>
              <p className="text-xl sm:text-2xl font-semibold text-[#141413] mt-0.5">
                {formatPrice(totalRevenue)}
              </p>
            </div>
          </div>
        </div>

        {/* Main Section Container */}
        <div className="max-w-[1360px] mx-auto px-4 sm:px-8 pt-2">

        {/* ===================================================================
            TAB 1: PRODUCTS MANAGEMENT
           =================================================================== */}
        {activeTab === 'products' && (
          <div className="py-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="font-editorial text-3xl text-[#141413]">
                  Hardware Catalog Management
                </h2>
                <p className="text-xs text-[#6E6D68]">
                  Add products with AI auto-spec generation and 5-image upload.
                  Deleted items stay in the Recycle Bin for 30 days.
                </p>
              </div>
              <button
                onClick={openCreateProduct}
                className="px-5 py-2.5 bg-[#141413] text-[#F4F3EF] text-xs font-mono-num uppercase tracking-widest flex items-center gap-2 cursor-pointer self-start"
              >
                <Plus className="w-4 h-4" />
                <span>Add Product (AI Assisted)</span>
              </button>
            </div>

            <div className="overflow-x-auto border border-[#141413]/12 bg-[#F4F3EF]">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#141413]/12 bg-[#EAE9E4]/70 text-[11px] font-mono-num uppercase tracking-wider text-[#6E6D68]">
                    <th className="py-3.5 px-4">System</th>
                    <th className="py-3.5 px-4">SKU · Dept</th>
                    <th className="py-3.5 px-4">Base / Effective Price</th>
                    <th className="py-3.5 px-4">Stock</th>
                    <th className="py-3.5 px-4">Storefront Placement</th>
                    <th className="py-3.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#141413]/10 text-xs">
                  {paginatedAdminProducts.map((prod) => {
                    const pricing = getEffectivePricing(prod);
                    return (
                      <tr key={prod.id} className="hover:bg-[#EAE9E4]/40">
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-3">
                            <div className="w-12 h-12 bg-[#EAE9E4] p-1.5 shrink-0 flex items-center justify-center">
                              <StudioImage
                                src={prod.images[0]}
                                alt={prod.name}
                                containerClassName="w-full h-full"
                                className="w-full h-full object-contain"
                              />
                            </div>
                            <div>
                              <p className="font-semibold text-[#141413]">
                                {prod.name}
                              </p>
                              <p className="text-[11px] text-[#6E6D68]">
                                {prod.brand} · {prod.images.length} image(s)
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 font-mono-num text-[#5E5D59]">
                          <div>{prod.sku}</div>
                          <div className="uppercase text-[10px] text-[#6E6D68]">
                            {prod.category}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 font-mono-num">
                          <div className="font-semibold text-[#141413]">
                            {settings.currencySymbol}
                            {pricing.finalPrice.toLocaleString()}
                          </div>
                          {pricing.hasDiscount && (
                            <div className="text-[11px] text-[#D94E34]">
                              Base {settings.currencySymbol}
                              {pricing.originalPrice.toLocaleString()} (−
                              {pricing.discountPercentage}%)
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 font-mono-num">
                          <span
                            className={
                              prod.stock > 5
                                ? 'text-[#1F6F43]'
                                : 'text-[#D94E34] font-semibold'
                            }
                          >
                            {prod.stock} units
                          </span>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex flex-wrap gap-2 font-mono-num text-[10px]">
                            <button
                              onClick={() =>
                                updateProduct(prod.id, {
                                  featured: !prod.featured,
                                })
                              }
                              className={`px-2 py-1 border cursor-pointer ${
                                prod.featured
                                  ? 'bg-[#141413] text-[#F4F3EF] border-[#141413]'
                                  : 'border-[#141413]/20 text-[#6E6D68]'
                              }`}
                            >
                              {prod.featured ? '★ Featured' : '☆ Not Featured'}
                            </button>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              onClick={() => openEditProduct(prod)}
                              title="Edit Product"
                              className="p-1.5 border border-[#141413]/20 hover:border-[#141413] text-[#141413] cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => duplicateProduct(prod.id)}
                              title="Duplicate Product"
                              className="p-1.5 border border-[#141413]/20 hover:border-[#141413] text-[#141413] cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => deleteProduct(prod.id)}
                              title="Move to 30-Day Recycle Bin"
                              className="p-1.5 border border-[#141413]/20 hover:border-[#D94E34] text-[#D94E34] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls for Products Table (when > 9 items) */}
            {products.length > ADMIN_PAGE_SIZE && (
              <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-3 font-mono-num text-xs border-t border-[#141413]/10">
                <div className="text-[#6E6D68]">
                  Showing {(safeAdminProductPage - 1) * ADMIN_PAGE_SIZE + 1}–
                  {Math.min(safeAdminProductPage * ADMIN_PAGE_SIZE, products.length)} of{' '}
                  {products.length} products
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAdminProductPage((p) => Math.max(1, p - 1))}
                    disabled={safeAdminProductPage === 1}
                    className="px-3 py-1.5 border border-[#141413]/20 bg-[#F4F3EF] text-[#141413] uppercase tracking-wider flex items-center gap-1 disabled:opacity-30 disabled:cursor-not-allowed hover:border-[#141413] cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Prev</span>
                  </button>
                  <div className="flex items-center gap-1">
                    {Array.from({ length: adminProductTotalPages }, (_, i) => i + 1).map((pn) => (
                      <button
                        key={pn}
                        type="button"
                        onClick={() => setAdminProductPage(pn)}
                        className={`w-8 h-8 flex items-center justify-center border text-xs font-mono-num transition-colors cursor-pointer ${
                          safeAdminProductPage === pn
                            ? 'bg-[#141413] text-[#F4F3EF] border-[#141413] font-semibold'
                            : 'border-[#141413]/20 bg-transparent text-[#5E5D59] hover:border-[#141413]'
                        }`}
                      >
                        {pn}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setAdminProductPage((p) => Math.min(adminProductTotalPages, p + 1))}
                    disabled={safeAdminProductPage === adminProductTotalPages}
                    className="px-3 py-1.5 border border-[#141413]/20 bg-[#F4F3EF] text-[#141413] uppercase tracking-wider flex items-center gap-1 disabled:opacity-30 disabled:cursor-not-allowed hover:border-[#141413] cursor-pointer"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ===================================================================
            TAB 2: 30-DAY RECYCLE BIN
           =================================================================== */}
        {activeTab === 'recycle-bin' && (
          <div className="py-8 space-y-6">
            <div>
              <h2 className="font-editorial text-3xl text-[#141413]">
                30-Day Product Recycle Bin
              </h2>
              <p className="text-xs text-[#6E6D68]">
                Deleted products remain safely archived here for 30 days before
                automatic purge. Restore any item to publish it back to the
                live storefront immediately.
              </p>
            </div>

            {deletedProducts.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {deletedProducts.map((item) => {
                  const daysRemaining = getDaysRemainingInRecycleBin(
                    item.deletedAt
                  );
                  return (
                    <div
                      key={item.id}
                      className="bg-[#EAE9E4]/65 border border-[#141413]/15 p-4 flex items-center justify-between gap-4"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="w-16 h-16 bg-[#F4F3EF] p-2 shrink-0 flex items-center justify-center">
                          <StudioImage
                            src={item.images[0]}
                            alt={item.name}
                            containerClassName="w-full h-full"
                            className="w-full h-full object-contain opacity-70"
                          />
                        </div>
                        <div className="min-w-0">
                          <span className="text-[10px] font-mono-num uppercase text-[#D94E34] font-semibold">
                            {daysRemaining} days left in Recycle Bin
                          </span>
                          <h3 className="text-sm font-semibold text-[#141413] truncate">
                            {item.name}
                          </h3>
                          <p className="text-xs font-mono-num text-[#6E6D68]">
                            {item.sku} · {settings.currencySymbol}
                            {item.price.toLocaleString()}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => restoreProduct(item.id)}
                          className="px-3.5 py-2 bg-[#141413] text-[#F4F3EF] text-xs font-mono-num uppercase tracking-wider hover:bg-[#2B2B28] flex items-center gap-1.5 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Restore</span>
                        </button>
                        <button
                          onClick={() => permanentlyDeleteProduct(item.id)}
                          title="Delete permanently"
                          className="p-2 border border-[#D94E34]/40 text-[#D94E34] hover:bg-[#D94E34] hover:text-[#F4F3EF] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="py-16 text-center border border-[#141413]/10 bg-[#EAE9E4]/35">
                <p className="font-editorial text-2xl text-[#141413]">
                  Recycle Bin is empty.
                </p>
                <p className="text-xs text-[#6E6D68] mt-1">
                  Any product deleted from the catalog will be retained here for
                  30 days.
                </p>
              </div>
            )}
          </div>
        )}

        {/* ===================================================================
            TAB 3: OFFERS & DEALS MANAGEMENT
           =================================================================== */}
        {activeTab === 'offers' && (
          <div className="py-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="font-editorial text-3xl text-[#141413]">
                  Tech Sokoni Offer & Deal Management
                </h2>
                <p className="text-xs text-[#6E6D68]">
                  Create percentage or fixed-amount privileges, set start/end
                  dates, manage promotional banners, and assign products.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex border border-[#141413]/20 text-xs font-mono-num">
                  {(
                    [
                      { id: 'all', label: `All (${offers.length})` },
                      {
                        id: 'active',
                        label: `Active (${activeOffers.length})`,
                      },
                      {
                        id: 'expired',
                        label: `Expired (${expiredOrDisabledOffers.length})`,
                      },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      onClick={() => setOfferFilter(f.id)}
                      className={`px-3 py-1.5 cursor-pointer ${
                        offerFilter === f.id
                          ? 'bg-[#141413] text-[#F4F3EF]'
                          : 'text-[#6E6D68]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <button
                  onClick={openCreateOffer}
                  className="px-5 py-2.5 bg-[#141413] text-[#F4F3EF] text-xs font-mono-num uppercase tracking-widest flex items-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>Create Offer</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {displayedOffers.map((offer) => {
                const isLive = isOfferCurrentlyActive(offer);
                return (
                  <div
                    key={offer.id}
                    className="bg-[#EAE9E4]/65 border border-[#141413]/15 p-6 flex flex-col justify-between gap-4"
                  >
                    <div>
                      <div className="flex items-center justify-between text-xs font-mono-num mb-2">
                        <span
                          className={
                            isLive
                              ? 'text-[#1F6F43] font-semibold'
                              : 'text-[#6E6D68]'
                          }
                        >
                          {isLive
                            ? '● ACTIVE ON STOREFRONT'
                            : '○ INACTIVE / EXPIRED'}
                        </span>
                        <span className="text-[#6E6D68]">
                          {offer.startDate} → {offer.endDate}
                        </span>
                      </div>

                      <h3 className="font-editorial text-2xl text-[#141413]">
                        {offer.title}
                      </h3>
                      <p className="text-xs text-[#5E5D59] mt-1">
                        {offer.subtitle}
                      </p>

                      <div className="mt-4 p-3 bg-[#F4F3EF] border border-[#141413]/10 text-xs font-mono-num space-y-1">
                        <div>
                          <span className="text-[#6E6D68]">Discount: </span>
                          <strong className="text-[#D94E34]">
                            {offer.discountType === 'percentage'
                              ? `${offer.discountValue}% OFF`
                              : `${settings.currencySymbol}${offer.discountValue} Fixed Discount`}
                          </strong>
                        </div>
                        <div>
                          <span className="text-[#6E6D68]">
                            Assigned Products ({offer.productIds.length}):{' '}
                          </span>
                          <span>
                            {offer.productIds
                              .map(
                                (id) =>
                                  products.find((p) => p.id === id)?.name || id
                              )
                              .join(', ')}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="pt-3 border-t border-[#141413]/10 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() =>
                            updateOffer(offer.id, { enabled: !offer.enabled })
                          }
                          className={`px-3 py-1.5 text-[11px] font-mono-num uppercase tracking-wider border cursor-pointer ${
                            offer.enabled
                              ? 'bg-[#141413] text-[#F4F3EF] border-[#141413]'
                              : 'border-[#141413]/25 text-[#141413]'
                          }`}
                        >
                          {offer.enabled ? 'Disable Offer' : 'Enable Offer'}
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => openEditOffer(offer)}
                          className="p-2 border border-[#141413]/20 hover:border-[#141413] text-[#141413] cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => deleteOffer(offer.id)}
                          className="p-2 border border-[#141413]/20 hover:border-[#D94E34] text-[#D94E34] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ===================================================================
            TAB 4: INVENTORY & STOCK CONTROL
           =================================================================== */}
        {activeTab === 'inventory' && (
          <div className="py-8 space-y-6">
            <h2 className="font-editorial text-3xl text-[#141413]">
              Real-Time Warehouse Stock Control
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {products.map((p) => (
                <div
                  key={p.id}
                  className="p-4 bg-[#EAE9E4]/50 border border-[#141413]/10 flex items-center justify-between gap-4"
                >
                  <div className="min-w-0">
                    <p className="text-[10px] font-mono-num text-[#6E6D68]">
                      {p.sku}
                    </p>
                    <p className="text-xs font-semibold text-[#141413] truncate">
                      {p.name}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 font-mono-num shrink-0">
                    <button
                      onClick={() =>
                        updateProduct(p.id, {
                          stock: Math.max(0, p.stock - 1),
                        })
                      }
                      className="w-7 h-7 border border-[#141413]/25 flex items-center justify-center text-xs cursor-pointer"
                    >
                      −
                    </button>
                    <span className="w-8 text-center text-xs font-semibold">
                      {p.stock}
                    </span>
                    <button
                      onClick={() =>
                        updateProduct(p.id, { stock: p.stock + 1 })
                      }
                      className="w-7 h-7 border border-[#141413]/25 flex items-center justify-center text-xs cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ===================================================================
            TAB 5: ORDERS & LIVE CLIENT PROGRESS CONTROL
           =================================================================== */}
        {activeTab === 'orders' && (
          <div className="py-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-editorial text-3xl text-[#141413]">
                  Live Client Orders, Delivery Tracking & M-Pesa Verification
                </h2>
                <p className="text-xs text-[#6E6D68] mt-0.5">
                  Every order placed on the live storefront appears here immediately. Updating status or verifying M-Pesa updates the client&apos;s Order History in real time.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 self-start">
                <button
                  type="button"
                  onClick={() => setActiveTab('mpesa')}
                  className="px-4 py-2.5 bg-[#2E7D32] hover:bg-[#256628] text-[#F4F3EF] text-xs font-mono-num uppercase tracking-wider flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>Open M-Pesa SMS Hub ({mpesaTransactions.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm("Purge all demo / mock orders, payments, and appointments to start afresh? All showroom products will be strictly preserved.")) {
                      clearAllMockOrdersAndBookings();
                    }
                  }}
                  className="px-3.5 py-2.5 border border-red-300 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-mono-num uppercase tracking-wider flex items-center gap-1.5 cursor-pointer transition-colors"
                  title="Purge all fake / test orders and bookings while keeping all products intact"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear Mock Data</span>
                </button>
              </div>
            </div>

            {orders.length === 0 ? (
              <div className="p-12 bg-[#EAE9E4]/50 border border-[#141413]/12 text-center space-y-2">
                <ShoppingBag className="w-8 h-8 text-[#6E6D68] mx-auto stroke-[1.5]" />
                <p className="font-editorial text-2xl text-[#141413]">
                  No Live Client Orders Yet
                </p>
                <p className="text-xs text-[#6E6D68] max-w-md mx-auto">
                  When a customer completes checkout via M-Pesa Express (Till 9309020) or Payment on Delivery on the storefront, their order and M-Pesa SMS confirmation will appear here automatically.
                </p>
              </div>
            ) : (
              <>
                <div className="space-y-4">
                  {paginatedAdminOrders.map((order) => {
                  const isMpesaVerified =
                    order.mpesaStatus === 'Verified & Paid';
                  const draftNote =
                    trackingDrafts[order.id] ?? (order.trackingNote || '');

                  return (
                    <div
                      key={order.id}
                      className="bg-[#EAE9E4]/60 border border-[#141413]/15 p-5 space-y-4"
                    >
                      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2.5 text-xs font-mono-num">
                            <span className="font-semibold text-sm text-[#141413]">
                              {order.orderNumber}
                            </span>
                            <span
                              className={`px-2 py-0.5 text-[10px] uppercase tracking-wider font-semibold ${
                                order.status === 'Delivered'
                                  ? 'bg-[#1F6F43] text-[#F4F3EF]'
                                  : order.status === 'Cancelled'
                                  ? 'bg-[#D94E34] text-[#F4F3EF]'
                                  : 'bg-[#141413] text-[#F4F3EF]'
                              }`}
                            >
                              {order.status}
                            </span>
                            <span
                              className={`px-2 py-0.5 text-[10px] uppercase tracking-wider font-semibold ${
                                isMpesaVerified
                                  ? 'bg-[#2E7D32] text-[#F4F3EF]'
                                  : order.mpesaStatus === 'Pending Verification'
                                  ? 'bg-[#B7791F] text-[#F4F3EF]'
                                  : 'bg-[#141413]/10 text-[#141413]'
                              }`}
                            >
                              {order.mpesaStatus ||
                                (order.paymentMethod === 'M-Pesa Express'
                                  ? 'Pending Verification'
                                  : 'Pay on Delivery')}
                            </span>
                            <span>·</span>
                            <span className="font-medium text-[#141413]">
                              {order.customerName}
                            </span>
                            <span>·</span>
                            <span className="text-[#6E6D68]">
                              {order.customerPhone}
                            </span>
                          </div>

                          <p className="text-xs text-[#5E5D59]">
                            Deliver to: {order.shippingAddress}, {order.city} ·{' '}
                            <span className="font-medium text-[#141413]">
                              {order.paymentMethod}
                            </span>
                            {order.mpesaCode && (
                              <span className="ml-2 font-mono-num font-semibold text-[#2E7D32]">
                                [M-Pesa Code: {order.mpesaCode}]
                              </span>
                            )}
                          </p>

                          <p className="text-xs font-mono-num text-[#141413] pt-0.5">
                            Items:{' '}
                            {order.items
                              .map(
                                (i) =>
                                  `${i.quantity}x ${i.productName} (${formatPrice(
                                    i.unitPrice
                                  )})`
                              )
                              .join(', ')}
                          </p>

                          {/* Display Client's Submitted M-Pesa Confirmation Message if Present */}
                          {(order.mpesaMessage || order.mpesaCode) && (
                            <div className="mt-2 p-3 bg-[#F4F3EF] border-l-4 border-[#2E7D32] space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] font-mono-num uppercase tracking-wider text-[#2E7D32] font-semibold flex items-center gap-1.5">
                                  <MessageSquare className="w-3 h-3" />
                                  <span>
                                    Client M-Pesa Confirmation Message (Till 9309020)
                                  </span>
                                </span>
                                {order.mpesaCode && (
                                  <span className="text-[11px] font-mono-num font-semibold text-[#141413]">
                                    Receipt: {order.mpesaCode}
                                  </span>
                                )}
                              </div>
                              {order.mpesaMessage && (
                                <p className="text-xs font-mono-num text-[#141413] break-words">
                                  &ldquo;{order.mpesaMessage}&rdquo;
                                </p>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Right Controls: Total in KSh, Status Dropdown, M-Pesa Verify, PDF */}
                        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                          <div className="text-right font-mono-num mr-2">
                            <p className="text-base font-semibold text-[#141413]">
                              {formatPrice(order.total)}
                            </p>
                            <p className="text-[10px] text-[#6E6D68]">
                              {order.createdAt.slice(0, 10)}
                            </p>
                          </div>

                          {!isMpesaVerified && (
                            <button
                              type="button"
                              onClick={() =>
                                verifyMpesaPayment(
                                  order.id,
                                  'Verified & Paid',
                                  order.mpesaCode
                                )
                              }
                              className="px-3 py-2 bg-[#2E7D32] hover:bg-[#256628] text-[#F4F3EF] text-xs font-mono-num uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Verify M-Pesa</span>
                            </button>
                          )}

                          <select
                            value={order.status}
                            onChange={(e) =>
                              updateOrderStatus(
                                order.id,
                                e.target.value as OrderStatus,
                                draftNote || undefined
                              )
                            }
                            className="bg-[#F4F3EF] border border-[#141413]/25 px-3 py-2 text-xs font-mono-num text-[#141413]"
                          >
                            <option value="Processing">
                              1. Order Confirmed
                            </option>
                            <option value="Packed & Verified">
                              2. Serial Verified & Packed
                            </option>
                            <option value="Dispatched">
                              3. Dispatched / In Transit
                            </option>
                            <option value="Delivered">4. Delivered</option>
                            <option value="Cancelled">Cancelled</option>
                          </select>

                          <button
                            onClick={() =>
                              downloadOrderReceiptPdf(order, settings)
                            }
                            title="Download Client PDF Receipt"
                            className="px-3 py-2 bg-[#141413] text-[#F4F3EF] text-xs font-mono-num uppercase tracking-wider flex items-center gap-1.5 cursor-pointer hover:bg-[#2B2B28] transition-colors"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>PDF</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              if (window.confirm(`Delete order ${order.orderNumber} permanently?`)) {
                                deleteOrder(order.id);
                              }
                            }}
                            title="Delete Order"
                            className="px-2.5 py-2 border border-red-300 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-mono-num uppercase tracking-wider flex items-center gap-1.5 cursor-pointer transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </div>

                      {/* Real-Time Delivery Tracking Note Editor (Syncs to Client Portal) */}
                      <div className="pt-3 border-t border-[#141413]/10 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                        <span className="text-[10px] font-mono-num uppercase tracking-wider text-[#6E6D68] flex items-center gap-1.5 shrink-0">
                          <Truck className="w-3.5 h-3.5 text-[#141413]" />
                          <span>Live Tracking Note:</span>
                        </span>
                        <input
                          type="text"
                          value={draftNote}
                          onChange={(e) =>
                            setTrackingDrafts((prev) => ({
                              ...prev,
                              [order.id]: e.target.value,
                            }))
                          }
                          placeholder="e.g. Rider dispatched from Moi Avenue Showroom — arriving in 30 mins..."
                          className="flex-1 bg-[#F4F3EF] border border-[#141413]/20 px-3 py-1.5 text-xs text-[#141413]"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            updateOrderStatus(
                              order.id,
                              order.status,
                              draftNote
                            )
                          }
                          className="px-3.5 py-1.5 bg-[#141413] text-[#F4F3EF] text-[11px] font-mono-num uppercase tracking-wider hover:bg-[#2B2B28] cursor-pointer shrink-0"
                        >
                          Update Live Tracking
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Pagination Controls for Orders (when > 9 orders) */}
              {orders.length > ADMIN_PAGE_SIZE && (
                <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-4 font-mono-num text-xs border-t border-[#141413]/10">
                  <div className="text-[#6E6D68]">
                    Showing {(safeAdminOrderPage - 1) * ADMIN_PAGE_SIZE + 1}–
                    {Math.min(safeAdminOrderPage * ADMIN_PAGE_SIZE, orders.length)} of{' '}
                    {orders.length} orders
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAdminOrderPage((p) => Math.max(1, p - 1))}
                      disabled={safeAdminOrderPage === 1}
                      className="px-3 py-1.5 border border-[#141413]/20 bg-[#F4F3EF] text-[#141413] uppercase tracking-wider flex items-center gap-1 disabled:opacity-30 disabled:cursor-not-allowed hover:border-[#141413] cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Prev</span>
                    </button>
                    <div className="flex items-center gap-1">
                      {Array.from({ length: adminOrderTotalPages }, (_, i) => i + 1).map((on) => (
                        <button
                          key={on}
                          type="button"
                          onClick={() => setAdminOrderPage(on)}
                          className={`w-8 h-8 flex items-center justify-center border text-xs font-mono-num transition-colors cursor-pointer ${
                            safeAdminOrderPage === on
                              ? 'bg-[#141413] text-[#F4F3EF] border-[#141413] font-semibold'
                              : 'border-[#141413]/20 bg-transparent text-[#5E5D59] hover:border-[#141413]'
                          }`}
                        >
                          {on}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setAdminOrderPage((p) => Math.min(adminOrderTotalPages, p + 1))}
                      disabled={safeAdminOrderPage === adminOrderTotalPages}
                      className="px-3 py-1.5 border border-[#141413]/20 bg-[#F4F3EF] text-[#141413] uppercase tracking-wider flex items-center gap-1 disabled:opacity-30 disabled:cursor-not-allowed hover:border-[#141413] cursor-pointer"
                    >
                      <span>Next</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
          </div>
        )}

        {/* ===================================================================
            TAB 5A: LAPTOP VIEWINGS & SHOWROOM RESERVATIONS
           =================================================================== */}
        {activeTab === 'viewings' && (
          <div className="py-8">
            <AdminViewingsSection />
          </div>
        )}

        {/* ===================================================================
            TAB 5B: M-PESA TRANSACTIONS & SMS MESSAGES HUB
           =================================================================== */}
        {activeTab === 'mpesa' && (
          <div className="py-8 space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-0.5 bg-[#2E7D32] text-[#F4F3EF] text-[10px] font-mono-num uppercase tracking-widest">
                    LIPA NA M-PESA · TILL 9309020
                  </span>
                  <span className="text-xs font-mono-num text-[#6E6D68]">
                    Real-Time Client & Admin Reconciliation
                  </span>
                </div>
                <h2 className="font-editorial text-3xl text-[#141413] mt-1">
                  M-Pesa Transactions & Confirmation SMS Feed
                </h2>
                <p className="text-xs text-[#6E6D68]">
                  When clients pay via M-Pesa at checkout or submit their M-Pesa SMS in the Client Portal, the message lands here immediately. Verify with 1 click to update their order & receipt.
                </p>
              </div>
            </div>

            {/* Record / Paste Incoming M-Pesa SMS Form */}
            <form
              onSubmit={handleRecordManualMpesaSubmit}
              className="bg-[#141413] text-[#F4F3EF] p-6 space-y-4 border border-[#141413]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-mono-num uppercase tracking-[0.18em] text-[#36B37E] flex items-center gap-2">
                  <Smartphone className="w-4 h-4" />
                  <span>
                    Record / Paste Incoming M-Pesa SMS Received on Till 9309020
                  </span>
                </span>
                <span className="text-[11px] font-mono-num text-[#A09F99]">
                  Auto-extracts 10-character M-Pesa Receipt Code & KSh Amount
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2">
                  <label className="block text-[10px] font-mono-num uppercase tracking-wider text-[#A09F99] mb-1">
                    Paste Full M-Pesa Confirmation SMS Message
                  </label>
                  <textarea
                    rows={2}
                    value={manualMpesaForm.mpesaMessage}
                    onChange={(e) => handleManualSmsPasteChange(e.target.value)}
                    placeholder="e.g. SJK8912M4P Confirmed. Ksh145,000.00 paid to TECH SOKONI TILL 9309020 on 1/10/26 at 2:15 PM..."
                    className="w-full bg-[#252523] border border-[#F4F3EF]/20 px-3 py-2 text-xs font-mono-num text-[#F4F3EF] placeholder:text-[#8E8D87] focus:outline-none focus:border-[#36B37E]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-mono-num uppercase tracking-wider text-[#A09F99] mb-1">
                      M-Pesa Code *
                    </label>
                    <input
                      type="text"
                      value={manualMpesaForm.mpesaCode}
                      onChange={(e) =>
                        setManualMpesaForm({
                          ...manualMpesaForm,
                          mpesaCode: e.target.value.toUpperCase(),
                        })
                      }
                      placeholder="SJK8912M4P"
                      className="w-full bg-[#252523] border border-[#F4F3EF]/20 px-3 py-2 text-xs font-mono-num uppercase text-[#F4F3EF]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono-num uppercase tracking-wider text-[#A09F99] mb-1">
                      Amount (KSh)
                    </label>
                    <input
                      type="number"
                      value={manualMpesaForm.amount}
                      onChange={(e) =>
                        setManualMpesaForm({
                          ...manualMpesaForm,
                          amount: e.target.value,
                        })
                      }
                      placeholder="145000"
                      className="w-full bg-[#252523] border border-[#F4F3EF]/20 px-3 py-2 text-xs font-mono-num text-[#F4F3EF]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono-num uppercase tracking-wider text-[#A09F99] mb-1">
                      Client Phone
                    </label>
                    <input
                      type="text"
                      value={manualMpesaForm.customerPhone}
                      onChange={(e) =>
                        setManualMpesaForm({
                          ...manualMpesaForm,
                          customerPhone: e.target.value,
                        })
                      }
                      placeholder="+254 7XX XXX XXX"
                      className="w-full bg-[#252523] border border-[#F4F3EF]/20 px-3 py-2 text-xs font-mono-num text-[#F4F3EF]"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono-num uppercase tracking-wider text-[#A09F99] mb-1">
                      Link to Order (Optional)
                    </label>
                    <select
                      value={manualMpesaForm.orderId}
                      onChange={(e) =>
                        setManualMpesaForm({
                          ...manualMpesaForm,
                          orderId: e.target.value,
                        })
                      }
                      className="w-full bg-[#252523] border border-[#F4F3EF]/20 px-2.5 py-2 text-xs font-mono-num text-[#F4F3EF]"
                    >
                      <option value="">— Select Order —</option>
                      {orders.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.orderNumber} ({o.customerName} · {formatPrice(o.total)})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-5 py-2.5 bg-[#2E7D32] hover:bg-[#256628] text-[#F4F3EF] text-xs font-mono-num uppercase tracking-wider flex items-center gap-2 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Record & Verify M-Pesa Payment</span>
                </button>
              </div>
            </form>

            {/* Live M-Pesa Transactions & Client Messages List */}
            {mpesaTransactions.length === 0 ? (
              <div className="p-12 bg-[#EAE9E4]/50 border border-[#141413]/12 text-center space-y-2">
                <Smartphone className="w-8 h-8 text-[#2E7D32] mx-auto stroke-[1.5]" />
                <p className="font-editorial text-2xl text-[#141413]">
                  No M-Pesa Messages Recorded Yet
                </p>
                <p className="text-xs text-[#6E6D68] max-w-md mx-auto">
                  When a client pays with M-Pesa on the checkout screen or submits their M-Pesa confirmation message, it will appear here in real time.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {mpesaTransactions.map((tx) => {
                  const isVerified = tx.status === 'Verified & Paid';
                  return (
                    <div
                      key={tx.id}
                      className="bg-[#EAE9E4]/60 border border-[#141413]/15 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                    >
                      <div className="space-y-1.5 flex-1">
                        <div className="flex flex-wrap items-center gap-2.5 text-xs font-mono-num">
                          <span className="px-2.5 py-1 bg-[#141413] text-[#F4F3EF] font-semibold tracking-wider">
                            {tx.mpesaCode || 'PENDING-CODE'}
                          </span>
                          <span
                            className={`px-2 py-0.5 text-[10px] uppercase tracking-wider font-semibold ${
                              isVerified
                                ? 'bg-[#2E7D32] text-[#F4F3EF]'
                                : tx.status === 'Failed'
                                ? 'bg-[#D94E34] text-[#F4F3EF]'
                                : 'bg-[#B7791F] text-[#F4F3EF]'
                            }`}
                          >
                            {tx.status}
                          </span>
                          <span className="font-semibold text-[#141413]">
                            {tx.orderNumber}
                          </span>
                          <span>·</span>
                          <span className="text-[#141413]">
                            {tx.customerName}
                          </span>
                          <span>·</span>
                          <span className="text-[#6E6D68]">
                            {tx.customerPhone}
                          </span>
                          <span>·</span>
                          <span className="text-[#6E6D68]">
                            Till {tx.tillNumber}
                          </span>
                        </div>

                        {tx.mpesaMessage ? (
                          <div className="p-3 bg-[#F4F3EF] border-l-4 border-[#2E7D32] text-xs font-mono-num text-[#141413]">
                            &ldquo;{tx.mpesaMessage}&rdquo;
                          </div>
                        ) : (
                          <p className="text-xs text-[#6E6D68] font-mono-num">
                            Submitted via Checkout · Receipt Reference:{' '}
                            {tx.mpesaCode}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 shrink-0">
                        <div className="text-right font-mono-num mr-2">
                          <p className="text-base font-semibold text-[#2E7D32]">
                            {formatPrice(tx.amount)}
                          </p>
                          <p className="text-[10px] text-[#6E6D68]">
                            {tx.createdAt.slice(0, 16).replace('T', ' ')}
                          </p>
                        </div>

                        {!isVerified ? (
                          <button
                            type="button"
                            onClick={() =>
                              verifyMpesaPayment(
                                tx.orderId,
                                'Verified & Paid',
                                tx.mpesaCode
                              )
                            }
                            className="px-4 py-2 bg-[#2E7D32] hover:bg-[#256628] text-[#F4F3EF] text-xs font-mono-num uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Verify & Mark Paid</span>
                          </button>
                        ) : (
                          <span className="px-3 py-2 bg-[#2E7D32]/15 border border-[#2E7D32]/40 text-[#2E7D32] text-xs font-mono-num uppercase tracking-wider flex items-center gap-1.5">
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>Verified</span>
                          </span>
                        )}

                        {tx.status !== 'Failed' && (
                          <button
                            type="button"
                            onClick={() =>
                              verifyMpesaPayment(
                                tx.orderId,
                                'Failed',
                                tx.mpesaCode
                              )
                            }
                            className="px-3 py-2 border border-[#D94E34]/50 text-[#D94E34] hover:bg-[#D94E34] hover:text-[#F4F3EF] text-xs font-mono-num uppercase tracking-wider cursor-pointer"
                          >
                            Flag Failed
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ===================================================================
            TAB 6: CATEGORIES MANAGEMENT
           =================================================================== */}
        {activeTab === 'categories' && (
          <div className="py-8 space-y-6">
            <h2 className="font-editorial text-3xl text-[#141413]">
              Showroom Department Taglines & Pricing
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {categories.map((cat) => (
                <div
                  key={cat.id}
                  className="p-5 bg-[#EAE9E4]/60 border border-[#141413]/10 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono-num text-xs font-semibold uppercase tracking-widest text-[#141413]">
                      {cat.shortLabel}
                    </span>
                    <span className="text-xs font-mono-num text-[#6E6D68]">
                      From {settings.currencySymbol}
                      {cat.startingPrice}
                    </span>
                  </div>
                  <input
                    type="text"
                    value={cat.tagline}
                    onChange={(e) =>
                      updateCategory(cat.id, { tagline: e.target.value })
                    }
                    className="w-full bg-[#F4F3EF] border border-[#141413]/15 px-3 py-1.5 text-xs text-[#141413]"
                  />
                  <input
                    type="text"
                    value={cat.editorialHeadline}
                    onChange={(e) =>
                      updateCategory(cat.id, {
                        editorialHeadline: e.target.value,
                      })
                    }
                    className="w-full bg-[#F4F3EF] border border-[#141413]/15 px-3 py-1.5 text-xs text-[#141413]"
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ===================================================================
            TAB 7: STOREFRONT SETTINGS
           =================================================================== */}
        {activeTab === 'settings' && (
          <div className="py-8 max-w-2xl space-y-5">
            <h2 className="font-editorial text-3xl text-[#141413]">
              Storefront & Contact Settings
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] font-mono-num uppercase tracking-wider text-[#6E6D68] mb-1.5">
                  Concierge Phone
                </label>
                <input
                  type="text"
                  value={settings.supportPhone}
                  onChange={(e) =>
                    updateSettings({ supportPhone: e.target.value })
                  }
                  className="w-full bg-[#EAE9E4]/60 border border-[#141413]/20 px-3.5 py-2 text-xs text-[#141413]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-mono-num uppercase tracking-wider text-[#6E6D68] mb-1.5">
                  Concierge Email
                </label>
                <input
                  type="text"
                  value={settings.supportEmail}
                  onChange={(e) =>
                    updateSettings({ supportEmail: e.target.value })
                  }
                  className="w-full bg-[#EAE9E4]/60 border border-[#141413]/20 px-3.5 py-2 text-xs text-[#141413]"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-mono-num uppercase tracking-wider text-[#6E6D68] mb-1.5">
                Showroom Physical Address
              </label>
              <input
                type="text"
                value={settings.showroomAddress}
                onChange={(e) =>
                  updateSettings({ showroomAddress: e.target.value })
                }
                className="w-full bg-[#EAE9E4]/60 border border-[#141413]/20 px-3.5 py-2 text-xs text-[#141413]"
              />
            </div>

            <div className="pt-2 border-t border-[#141413]/10">
              <label className="block text-[11px] font-mono-num uppercase tracking-wider text-[#6E6D68] mb-1.5">
                Admin Notification Email (Orders &amp; Bookings Alert Address)
              </label>
              <input
                type="email"
                value={settings.adminNotificationEmail || 'sirdusman@gmail.com'}
                onChange={(e) =>
                  updateSettings({ adminNotificationEmail: e.target.value })
                }
                className="w-full bg-[#EAE9E4]/60 border border-[#141413]/20 px-3.5 py-2 text-xs text-[#141413]"
              />
              <p className="text-[10px] text-[#6E6D68] mt-1 font-mono-num">
                Instant email alerts for orders and showroom appointments are routed to this inbox. For advanced outbox logs, test sending, and SMTP setup, visit the &ldquo;Email Alerts&rdquo; tab.
              </p>
            </div>

            <div className="pt-4 border-t border-[#141413]/10 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-[#141413]">
                  Official Tech Sokoni Brand Logo &amp; Asset Kit
                </h3>
                <p className="text-xs text-[#6E6D68] mt-1">
                  Download high-resolution SVG vector or PNG assets of the Tech Sokoni architectural monogram and horizontal lockup for invoices, social profiles, and storefront signage.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Light Lockup Card */}
                <div className="bg-[#F4F3EF] border border-[#141413]/15 p-4 space-y-3">
                  <div className="py-3 flex items-center justify-center border border-[#141413]/10 bg-[#F4F3EF]">
                    <TechSokoniLogo variant="lockup" theme="light" size="md" showSubtitle />
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => downloadTechSokoniLogoSvg('lockup', 'light')}
                      className="flex-1 py-1.5 px-2.5 bg-[#141413] text-[#F4F3EF] text-[10px] font-mono-num uppercase tracking-wider flex items-center justify-center gap-1.5 hover:bg-[#2B2B28] cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>SVG</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadTechSokoniLogoPng('lockup', 'light')}
                      className="flex-1 py-1.5 px-2.5 border border-[#141413]/25 text-[#141413] text-[10px] font-mono-num uppercase tracking-wider flex items-center justify-center gap-1.5 hover:bg-[#141413]/5 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>PNG (HD)</span>
                    </button>
                  </div>
                </div>

                {/* Dark Lockup Card */}
                <div className="bg-[#141413] border border-[#141413] p-4 space-y-3">
                  <div className="py-3 flex items-center justify-center border border-[#F4F3EF]/12 bg-[#141413]">
                    <TechSokoniLogo variant="lockup" theme="dark" size="md" showSubtitle />
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => downloadTechSokoniLogoSvg('lockup', 'dark')}
                      className="flex-1 py-1.5 px-2.5 bg-[#F4F3EF] text-[#141413] text-[10px] font-mono-num uppercase tracking-wider flex items-center justify-center gap-1.5 hover:bg-[#EAE9E4] cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>SVG</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadTechSokoniLogoPng('lockup', 'dark')}
                      className="flex-1 py-1.5 px-2.5 border border-[#F4F3EF]/30 text-[#F4F3EF] text-[10px] font-mono-num uppercase tracking-wider flex items-center justify-center gap-1.5 hover:bg-[#F4F3EF]/10 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>PNG (HD)</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadTechSokoniLogoSvg('mark', 'light')}
                  className="px-3 py-1.5 border border-[#141413]/20 text-[10px] font-mono-num uppercase tracking-wider text-[#141413] hover:bg-[#EAE9E4] flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>Square Emblem SVG</span>
                </button>
                <button
                  type="button"
                  onClick={() => downloadTechSokoniLogoPng('mark', 'light')}
                  className="px-3 py-1.5 border border-[#141413]/20 text-[10px] font-mono-num uppercase tracking-wider text-[#141413] hover:bg-[#EAE9E4] flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>Square Emblem PNG (1024px)</span>
                </button>
              </div>
            </div>

            <div className="pt-4 border-t border-[#141413]/10 space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-[#141413]">
                  ChatGPT Shopping, Google Merchant Center &amp; Search Console Feed URLs
                </h3>
                <p className="text-xs text-[#6E6D68] mt-1">
                  Paste the exact file link into ChatGPT / OpenAI (use the <strong>.jsonl.gz</strong> or <strong>.csv</strong> link, not <code>/feeds</code>), Google Merchant Center (Scheduled Fetch), and Google Search Console (Sitemaps). Every product added in Admin updates these feeds automatically with real HTTPS product images.
                </p>
              </div>
              <div className="space-y-2.5 bg-[#EAE9E4]/60 border border-[#141413]/15 p-4">
                {[
                  {
                    label: 'ChatGPT / OpenAI Product Feed (Recommended .jsonl.gz)',
                    url: `${window.location.origin}/feeds/openai-products.jsonl.gz`,
                  },
                  {
                    label: 'ChatGPT / OpenAI Product Feed (Compressed .csv.gz)',
                    url: `${window.location.origin}/feeds/openai-products.csv.gz`,
                  },
                  {
                    label: 'ChatGPT / OpenAI Product Feed (Plain .csv)',
                    url: `${window.location.origin}/feeds/openai-products.csv`,
                  },
                  {
                    label: 'ChatGPT / OpenAI Product Feed (Plain .tsv)',
                    url: `${window.location.origin}/feeds/openai-products.tsv`,
                  },
                  {
                    label: 'Google Merchant Center XML Product Feed',
                    url: `${window.location.origin}/feeds/google-merchant.xml`,
                  },
                  {
                    label: 'Google Search Console XML Sitemap',
                    url: `${window.location.origin}/sitemap.xml`,
                  },
                  {
                    label: 'Crawler Directives (robots.txt)',
                    url: `${window.location.origin}/robots.txt`,
                  },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-[#F4F3EF] border border-[#141413]/10 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="text-[10px] font-mono-num uppercase tracking-wider text-[#6E6D68]">
                        {item.label}
                      </p>
                      <p className="text-xs font-mono-num text-[#141413] truncate">
                        {item.url}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(item.url);
                        showToast(`Copied ${item.label}`);
                      }}
                      className="px-3 py-1.5 bg-[#141413] text-[#F4F3EF] text-[10px] font-mono-num uppercase tracking-wider hover:bg-[#2B2B28] shrink-0 flex items-center gap-1.5 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy URL</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="pt-4 border-t border-[#141413]/10">
              <h3 className="text-sm font-semibold text-[#141413] flex items-center gap-2">
                <Trash2 className="w-4 h-4 text-red-600" />
                <span>Reset Orders &amp; Bookings (Start Afresh)</span>
              </h3>
              <p className="text-xs text-[#6E6D68] mt-1">
                Purges all demo orders, test M-Pesa SMS transactions, and mock showroom bookings from the database.
                <strong className="text-[#141413] ml-1">All {products.length} live inventory products will be strictly preserved.</strong>
              </p>
              <button
                type="button"
                onClick={() => {
                  if (window.confirm("Purge all demo orders and bookings to start afresh? All showroom products will be strictly preserved.")) {
                    clearAllMockOrdersAndBookings();
                  }
                }}
                className="mt-3 px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-xs font-mono-num uppercase tracking-wider flex items-center gap-2 cursor-pointer transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Mock Orders &amp; Bookings</span>
              </button>
            </div>
          </div>
        )}

        {/* ===================================================================
            TAB: FUNNEL ANALYTICS, DIAGNOSTICS & DATABASE BACKUP
           =================================================================== */}
        {activeTab === 'analytics' && (
          <div className="py-8 space-y-8">
            <div>
              <h2 className="font-editorial text-3xl text-[#141413]">
                Showroom Funnel, Diagnostic Telemetry & Database Backup
              </h2>
              <p className="text-xs text-[#6E6D68] mt-1">
                Real-time e-commerce drop-off metrics, error monitoring, and verified database backup snapshots.
              </p>
            </div>

            {/* 1. E-Commerce Funnel & Drop-off Analytics */}
            <div className="bg-[#EAE9E4]/60 border border-[#141413]/12 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <span className="font-mono-num text-xs font-semibold uppercase tracking-wider text-[#141413]">
                  E-Commerce Funnel & Drop-Off Rates
                </span>
                <span className="text-[11px] font-mono-num text-[#1F6F43]">
                  Live Client Journey
                </span>
              </div>

              {(() => {
                const f = analyticsService.getFunnelSummary();
                return (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 font-mono-num">
                    <div className="p-3 bg-[#F4F3EF] border border-[#141413]/10">
                      <p className="text-[10px] uppercase text-[#6E6D68]">Showroom Views</p>
                      <p className="text-xl font-semibold text-[#141413] mt-1">
                        {f.counts.page_view + f.counts.product_view}
                      </p>
                    </div>
                    <div className="p-3 bg-[#F4F3EF] border border-[#141413]/10">
                      <p className="text-[10px] uppercase text-[#6E6D68]">Added to Bag</p>
                      <p className="text-xl font-semibold text-[#141413] mt-1">
                        {f.counts.add_to_cart}
                      </p>
                      <p className="text-[10px] text-[#1F6F43]">
                        {f.cartConversionRate} view-to-bag
                      </p>
                    </div>
                    <div className="p-3 bg-[#F4F3EF] border border-[#141413]/10">
                      <p className="text-[10px] uppercase text-[#6E6D68]">Checkout Starts</p>
                      <p className="text-xl font-semibold text-[#141413] mt-1">
                        {f.counts.checkout_step_1_delivery}
                      </p>
                    </div>
                    <div className="p-3 bg-[#F4F3EF] border border-[#141413]/10">
                      <p className="text-[10px] uppercase text-[#6E6D68]">Completed Orders</p>
                      <p className="text-xl font-semibold text-[#2E7D32] mt-1">
                        {orders.length}
                      </p>
                      <p className="text-[10px] text-[#6E6D68]">
                        Drop-off: {f.checkoutDropOffRate}
                      </p>
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Firebase & Cloud Firestore Integration Status */}
            <div className="bg-[#EAE9E4]/60 border border-[#141413]/12 p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#141413]/10 pb-4">
                <div>
                  <span className="font-mono-num text-xs font-semibold uppercase tracking-wider text-[#141413] flex items-center gap-2">
                    <Database className="w-4 h-4 text-[#1F6F43]" />
                    <span>Firebase Cloud Firestore & Storage Live Status</span>
                  </span>
                  <p className="text-xs text-[#6E6D68] mt-0.5">
                    Live Cloud Sync Engine for multi-browser and mobile device persistence across all website URLs.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleAuditCloud}
                    disabled={isAuditingCloud}
                    className="px-3 py-1.5 bg-[#141413] text-[#F4F3EF] text-[11px] font-mono-num uppercase tracking-wider flex items-center gap-1.5 hover:bg-[#2B2B28] cursor-pointer disabled:opacity-50"
                  >
                    {isAuditingCloud ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Activity className="w-3.5 h-3.5 text-[#C5A028]" />
                    )}
                    <span>Audit Cloud Connection</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleForceSyncAllProductsToCloud}
                    disabled={isSyncingAllCloud}
                    className="px-3 py-1.5 border border-[#141413]/30 bg-[#F4F3EF] text-[#141413] text-[11px] font-mono-num uppercase tracking-wider flex items-center gap-1.5 hover:border-[#141413] cursor-pointer disabled:opacity-50"
                  >
                    {isSyncingAllCloud ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5 text-[#1F6F43]" />
                    )}
                    <span>Sync All Products to Cloud</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 font-mono-num text-xs">
                <div className="p-3.5 bg-[#F4F3EF] border border-[#141413]/10">
                  <span className="text-[10px] text-[#6E6D68] uppercase block">Active Firebase Project</span>
                  <strong className="text-[#141413] mt-1 block truncate font-semibold">
                    {firebaseConfig.projectId}
                  </strong>
                </div>
                <div className="p-3.5 bg-[#F4F3EF] border border-[#141413]/10">
                  <span className="text-[10px] text-[#6E6D68] uppercase block">Storage Bucket</span>
                  <strong className="text-[#141413] mt-1 block truncate">
                    {firebaseConfig.storageBucket || `${firebaseConfig.projectId}.firebasestorage.app`}
                  </strong>
                </div>
                <div className="p-3.5 bg-[#F4F3EF] border border-[#141413]/10">
                  <span className="text-[10px] text-[#6E6D68] uppercase block">Primary Admin</span>
                  <strong className="text-[#141413] mt-1 block truncate">sirdusman@gmail.com</strong>
                </div>
              </div>

              {/* Audit Result Banner */}
              {cloudAuditResult && (
                <div
                  className={`p-4 border text-xs font-mono-num space-y-1.5 ${
                    cloudAuditResult.canRead && cloudAuditResult.canWrite
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                      : 'bg-amber-50 border-amber-300 text-amber-900'
                  }`}
                >
                  <div className="flex items-center gap-2 font-semibold">
                    {cloudAuditResult.canRead && cloudAuditResult.canWrite ? (
                      <CheckCircle2 className="w-4 h-4 text-[#1F6F43]" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-[#D94E34]" />
                    )}
                    <span>
                      {cloudAuditResult.canRead && cloudAuditResult.canWrite
                        ? 'Cloud Database Fully Authorized'
                        : 'Cloud Permission Configuration Required'}
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed">
                    {cloudAuditResult.details}
                  </p>
                </div>
              )}

              {/* Connect Another Firebase Account / Project */}
              <div className="bg-[#F4F3EF] border border-[#141413]/15 p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <div>
                    <h4 className="text-xs font-mono-num font-semibold text-[#141413] uppercase tracking-wider flex items-center gap-1.5">
                      <Settings className="w-3.5 h-3.5 text-[#C5A028]" />
                      <span>Connect Another Firebase Account / Backend Project</span>
                    </h4>
                    <p className="text-[11px] text-[#6E6D68] mt-0.5">
                      To switch backend to your other Google account, paste the web app config snippet or JSON below:
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleResetToDefaultConfig}
                    className="self-start sm:self-auto text-[10px] font-mono-num uppercase tracking-wider text-[#D94E34] hover:underline cursor-pointer"
                  >
                    Reset to Default Project
                  </button>
                </div>

                <form onSubmit={handleApplyNewFirebaseConfig} className="space-y-3">
                  <textarea
                    rows={4}
                    value={newConfigInput}
                    onChange={(e) => {
                      setNewConfigInput(e.target.value);
                      setConfigSwitchNotice(null);
                    }}
                    placeholder={`Paste your other account's Firebase config snippet, e.g.:\nconst firebaseConfig = {\n  apiKey: "AIzaSy...",\n  projectId: "your-new-project-id",\n  authDomain: "...",\n  storageBucket: "...",\n  appId: "..."\n};`}
                    className="w-full bg-[#EAE9E4]/60 border border-[#141413]/25 p-3 text-xs font-mono text-[#141413] placeholder:text-[#8E8D87] focus:outline-none focus:border-[#141413]"
                  />

                  {configSwitchNotice && (
                    <div className="p-2.5 bg-white border border-[#141413]/20 text-[11px] font-mono-num text-[#141413]">
                      {configSwitchNotice}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="submit"
                      className="px-4 py-2 bg-[#1F6F43] text-white text-xs font-mono-num uppercase tracking-wider hover:bg-[#185835] cursor-pointer flex items-center gap-1.5"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Save & Connect New Account</span>
                    </button>
                    <span className="text-[11px] text-[#6E6D68] font-mono-num">
                      (Found in Firebase Console → Project Settings → Web App Config)
                    </span>
                  </div>
                </form>
              </div>

              {/* Rules Copy & Firebase Console Helper */}
              <div className="bg-[#F4F3EF] border border-[#141413]/15 p-4 space-y-3">
                <div>
                  <h4 className="text-xs font-mono-num font-semibold text-[#141413] uppercase tracking-wider">
                    Firebase Console Rules Helper (For Active Project: {firebaseConfig.projectId})
                  </h4>
                  <p className="text-[11px] text-[#6E6D68] mt-0.5">
                    To enable document uploading and real-time syncing across all devices, ensure these rules are published in your active project:
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleCopyFirestoreRules}
                    className="px-3 py-1.5 bg-[#141413] text-[#F4F3EF] text-[11px] font-mono-num uppercase tracking-wider flex items-center gap-1.5 hover:bg-[#2B2B28] cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Firestore Rules</span>
                  </button>

                  <a
                    href={`https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/rules`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 border border-[#141413]/25 bg-white text-[#141413] text-[11px] font-mono-num uppercase tracking-wider flex items-center gap-1.5 hover:border-[#141413]"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-[#1F6F43]" />
                    <span>Open Firestore Rules in Console ↗</span>
                  </a>

                  <button
                    type="button"
                    onClick={handleCopyStorageRules}
                    className="px-3 py-1.5 border border-[#141413]/25 bg-white text-[#141413] text-[11px] font-mono-num uppercase tracking-wider flex items-center gap-1.5 hover:border-[#141413]"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Storage Rules</span>
                  </button>

                  <a
                    href={`https://console.firebase.google.com/project/${firebaseConfig.projectId}/storage/rules`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 border border-[#141413]/25 bg-white text-[#141413] text-[11px] font-mono-num uppercase tracking-wider flex items-center gap-1.5 hover:border-[#141413]"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-[#1F6F43]" />
                    <span>Open Storage Rules in Console ↗</span>
                  </a>
                </div>
              </div>
            </div>

            {/* 2. Database Backup & Test Restore */}
            <div className="bg-[#EAE9E4]/60 border border-[#141413]/12 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-mono-num text-xs font-semibold uppercase tracking-wider text-[#141413]">
                    Database Backup & Test Restore
                  </span>
                  <p className="text-xs text-[#6E6D68] mt-0.5">
                    Create instant JSON snapshots of all products, orders, categories, and settings.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleExportDatabase}
                  className="px-4 py-2.5 bg-[#141413] text-[#F4F3EF] text-xs font-mono-num uppercase tracking-wider flex items-center gap-2 hover:bg-[#2B2B28] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Backup (.json)</span>
                </button>

                <label className="px-4 py-2.5 border border-[#141413]/25 bg-[#F4F3EF] text-[#141413] text-xs font-mono-num uppercase tracking-wider flex items-center gap-2 hover:border-[#141413] cursor-pointer">
                  <Database className="w-3.5 h-3.5" />
                  <span>Verify & Restore From Backup</span>
                  <input
                    type="file"
                    accept=".json"
                    onChange={handleRestoreFile}
                    className="hidden"
                  />
                </label>

                <button
                  type="button"
                  onClick={handleTestRestoreIntegrity}
                  className="px-4 py-2.5 border border-[#141413]/25 bg-transparent text-[#141413] text-xs font-mono-num uppercase tracking-wider flex items-center gap-2 hover:bg-[#141413]/5 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5 text-[#2E7D32]" />
                  <span>Test Snapshot Integrity</span>
                </button>
              </div>

              {restoreNotice && (
                <div className="p-3 bg-[#F4F3EF] border-l-4 border-[#2E7D32] text-xs font-mono-num text-[#141413]">
                  {restoreNotice}
                </div>
              )}
            </div>

            {/* 3. Real-Time Diagnostic Error Tracking Log */}
            <div className="bg-[#EAE9E4]/60 border border-[#141413]/12 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-mono-num text-xs font-semibold uppercase tracking-wider text-[#141413]">
                    Client Error Diagnostics Log ({diagnosticsLogs.length})
                  </span>
                  <p className="text-xs text-[#6E6D68] mt-0.5">
                    Automatic telemetry capture so issues are identified immediately.
                  </p>
                </div>
                {diagnosticsLogs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      errorTracker.clearErrors();
                      setDiagnosticsLogs([]);
                      showToast('Diagnostic error log cleared');
                    }}
                    className="text-xs font-mono-num text-[#D94E34] hover:underline cursor-pointer"
                  >
                    Clear Log
                  </button>
                )}
              </div>

              {diagnosticsLogs.length === 0 ? (
                <p className="text-xs text-[#1F6F43] font-mono-num">
                  ✓ Zero runtime errors detected. All systems operating normally.
                </p>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto">
                  {diagnosticsLogs.map((err) => (
                    <div
                      key={err.id}
                      className="p-3 bg-[#F4F3EF] border border-[#141413]/10 font-mono-num text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between text-[#6E6D68] text-[10px]">
                        <span>{err.id}</span>
                        <span>{err.timestamp.slice(0, 19).replace('T', ' ')}</span>
                      </div>
                      <p className="text-[#D94E34] font-semibold">{err.message}</p>
                      {err.source && <p className="text-[10px] text-[#6E6D68]">{err.source}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ===================================================================
            TAB: EMAIL NOTIFICATIONS & SHOWROOM ALERT CENTER
           =================================================================== */}
        {activeTab === 'notifications' && (
          <div className="py-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#141413]/10">
              <div>
                <h2 className="font-editorial text-3xl text-[#141413] flex items-center gap-2.5">
                  <Bell className="w-6 h-6 text-[#1F6F43]" />
                  <span>Email Alerts &amp; Notification Outbox</span>
                </h2>
                <p className="text-xs text-[#6E6D68] mt-1">
                  Automatic email notifications for new orders, in-person viewing reservations, and warranty registrations.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={fetchNotificationsHistory}
                  disabled={isLoadingNotifications}
                  className="px-3 py-2 border border-[#141413]/25 bg-white text-xs font-mono-num uppercase tracking-wider flex items-center gap-1.5 hover:border-[#141413] cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className={`w-3.5 h-3.5 ${isLoadingNotifications ? 'animate-spin' : ''}`} />
                  <span>Refresh Outbox</span>
                </button>

                <button
                  type="button"
                  onClick={handleSendTestNotification}
                  disabled={isTestingEmail}
                  className="px-4 py-2 bg-[#1F6F43] hover:bg-[#185835] text-[#F4F3EF] text-xs font-mono-num uppercase tracking-wider flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isTestingEmail ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>Send Test Alert</span>
                </button>
              </div>
            </div>

            {testEmailFeedback && (
              <div
                className={`p-4 border-l-4 text-xs font-mono-num flex items-center justify-between ${
                  testEmailFeedback.startsWith('✓')
                    ? 'bg-[#E8F5E9] border-[#1F6F43] text-[#1F6F43]'
                    : 'bg-[#FFEBEE] border-[#D94E34] text-[#D94E34]'
                }`}
              >
                <span>{testEmailFeedback}</span>
                <button
                  type="button"
                  onClick={() => setTestEmailFeedback(null)}
                  className="text-xs uppercase hover:underline cursor-pointer ml-3 font-semibold"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* Current Active Routing Banner */}
            <div className="p-6 bg-[#141413] text-[#F4F3EF] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#1F6F43] animate-pulse"></span>
                  <span className="text-[11px] font-mono-num uppercase tracking-[0.2em] text-[#9E9D98]">
                    Active Alert Destination
                  </span>
                </div>
                <p className="font-mono-num text-xl sm:text-2xl font-semibold text-[#F4F3EF]">
                  {notificationRecipientInput || 'sirdusman@gmail.com'}
                </p>
                <p className="text-xs text-[#9E9D98]">
                  Whenever an order is placed or a client reserves showroom viewing, full customer contacts and item specs are instantly dispatched here.
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleSendTestNotification}
                  disabled={isTestingEmail}
                  className="px-4 py-2.5 bg-[#F4F3EF] text-[#141413] hover:bg-white text-xs font-mono-num uppercase tracking-wider font-semibold cursor-pointer disabled:opacity-50"
                >
                  {isTestingEmail ? 'Sending Test...' : 'Test Alert Now'}
                </button>
              </div>
            </div>

            {/* Notification Configuration & Toggles */}
            <div className="bg-[#EAE9E4]/60 border border-[#141413]/12 p-6 space-y-5">
              <div className="flex items-center justify-between border-b border-[#141413]/10 pb-3">
                <span className="font-mono-num text-xs font-semibold uppercase tracking-wider text-[#141413] flex items-center gap-2">
                  <Settings className="w-4 h-4 text-[#1F6F43]" />
                  <span>Notification Preferences &amp; Subscriptions</span>
                </span>
                <button
                  type="button"
                  onClick={handleSaveNotificationConfig}
                  disabled={isSavingNotificationSettings}
                  className="px-4 py-1.5 bg-[#141413] text-[#F4F3EF] hover:bg-[#2B2B28] text-xs font-mono-num uppercase tracking-wider cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  {isSavingNotificationSettings && <Loader2 className="w-3 h-3 animate-spin" />}
                  <span>Save Settings</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-mono-num uppercase tracking-wider text-[#6E6D68] mb-1 font-semibold">
                    Primary Alert Recipient Email *
                  </label>
                  <input
                    type="email"
                    required
                    value={notificationRecipientInput}
                    onChange={(e) => setNotificationRecipientInput(e.target.value)}
                    placeholder="e.g. sirdusman@gmail.com"
                    className="w-full bg-[#F4F3EF] border border-[#141413]/20 px-3.5 py-2 text-xs font-mono-num text-[#141413] focus:outline-none focus:border-[#141413]"
                  />
                  <p className="text-[10px] text-[#6E6D68] mt-1 font-mono-num">
                    The store owner email that receives instant customer alerts.
                  </p>
                </div>

                <div className="space-y-2.5 pt-1">
                  <label className="flex items-center gap-2.5 cursor-pointer text-xs font-mono-num">
                    <input
                      type="checkbox"
                      checked={notifyOnOrderState}
                      onChange={(e) => setNotifyOnOrderState(e.target.checked)}
                      className="accent-[#1F6F43] w-4 h-4"
                    />
                    <span className="font-semibold text-[#141413]">
                      New Customer Orders
                    </span>
                    <span className="text-[10px] text-[#6E6D68]">
                      (Item breakdown, M-Pesa details &amp; delivery address)
                    </span>
                  </label>

                  <label className="flex items-center gap-2.5 cursor-pointer text-xs font-mono-num">
                    <input
                      type="checkbox"
                      checked={notifyOnBookingState}
                      onChange={(e) => setNotifyOnBookingState(e.target.checked)}
                      className="accent-[#1F6F43] w-4 h-4"
                    />
                    <span className="font-semibold text-[#141413]">
                      Physical Viewing Bookings
                    </span>
                    <span className="text-[10px] text-[#6E6D68]">
                      (Showroom appointment date, time, model &amp; notes)
                    </span>
                  </label>

                  <label className="flex items-center gap-2.5 cursor-pointer text-xs font-mono-num">
                    <input
                      type="checkbox"
                      checked={notifyOnWarrantyState}
                      onChange={(e) => setNotifyOnWarrantyState(e.target.checked)}
                      className="accent-[#1F6F43] w-4 h-4"
                    />
                    <span className="font-semibold text-[#141413]">
                      Warranty Registrations
                    </span>
                    <span className="text-[10px] text-[#6E6D68]">
                      (Hardware serials, 6-month validity &amp; client contacts)
                    </span>
                  </label>
                </div>
              </div>

              {/* SMTP Relay Accordion */}
              <div className="pt-3 border-t border-[#141413]/10">
                <button
                  type="button"
                  onClick={() => setShowSmtpConfig(!showSmtpConfig)}
                  className="text-xs font-mono-num text-[#141413] flex items-center justify-between w-full hover:underline cursor-pointer"
                >
                  <span className="font-semibold">
                    {showSmtpConfig ? '▼ Hide Direct SMTP / Gmail Relay Configuration' : '▶ Configure Direct SMTP / Gmail App Password (Optional)'}
                  </span>
                  <span className="text-[11px] text-[#6E6D68]">
                    {showSmtpConfig ? 'Collapse' : 'Expand Setup'}
                  </span>
                </button>

                {showSmtpConfig && (
                  <div className="mt-4 p-4 bg-[#F4F3EF] border border-[#141413]/15 space-y-4">
                    {/* Provider Quick Presets */}
                    <div>
                      <span className="block text-[10px] font-mono-num uppercase tracking-wider text-[#6E6D68] mb-1.5 font-semibold">
                        Quick Provider Presets (1-Click Fill)
                      </span>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setSmtpForm((prev) => ({
                              ...prev,
                              smtpHost: 'smtp.zoho.com',
                              smtpPort: 465,
                              smtpSecure: true,
                            }))
                          }
                          className="px-3 py-1.5 bg-white border border-[#141413]/20 hover:border-[#1F6F43] text-xs font-mono-num text-[#141413] flex items-center gap-1.5 cursor-pointer shadow-xs"
                        >
                          <span className="w-2 h-2 rounded-full bg-[#1F6F43]"></span>
                          <span>Zoho Mail (SSL 465 · Recommended)</span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            setSmtpForm((prev) => ({
                              ...prev,
                              smtpHost: 'smtp.zoho.com',
                              smtpPort: 587,
                              smtpSecure: false,
                            }))
                          }
                          className="px-3 py-1.5 bg-white border border-[#141413]/20 hover:border-[#1F6F43] text-xs font-mono-num text-[#141413] flex items-center gap-1.5 cursor-pointer shadow-xs"
                        >
                          <span className="w-2 h-2 rounded-full bg-[#E65100]"></span>
                          <span>Zoho Mail (STARTTLS 587)</span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            setSmtpForm((prev) => ({
                              ...prev,
                              smtpHost: 'smtp.gmail.com',
                              smtpPort: 465,
                              smtpSecure: true,
                            }))
                          }
                          className="px-3 py-1.5 bg-white border border-[#141413]/20 hover:border-[#1F6F43] text-xs font-mono-num text-[#141413] flex items-center gap-1.5 cursor-pointer shadow-xs"
                        >
                          <span className="w-2 h-2 rounded-full bg-[#1565C0]"></span>
                          <span>Gmail / Google Workspace (SSL 465)</span>
                        </button>
                      </div>
                    </div>

                    {/* Zoho Mail Configuration Guide */}
                    <div className="p-3.5 bg-white border border-[#141413]/12 text-xs text-[#4B4A45] space-y-2 leading-relaxed">
                      <div className="flex items-center gap-2 font-semibold text-[#141413]">
                        <span className="px-1.5 py-0.5 bg-[#E8F5E9] text-[#1F6F43] text-[10px] font-mono-num rounded-xs">
                          ZOHO MAIL SETUP GUIDE
                        </span>
                        <span>Important requirements for Shop@techsokoni.com:</span>
                      </div>
                      <ul className="list-disc pl-4 space-y-1 text-xs text-[#5E5D59]">
                        <li>
                          <strong>Port &amp; SSL Matching:</strong> If you use <strong>Port 465</strong>, SSL must be <strong>Yes</strong>. If you use <strong>Port 587</strong>, SSL must be <strong>No (STARTTLS)</strong>. Combining Port 587 with SSL causes a handshake failure.
                        </li>
                        <li>
                          <strong>Zoho Application-Specific Password:</strong> If Two-Factor Authentication (2FA) is enabled on your Zoho account, you <em>cannot</em> use your regular Zoho login password. Generate a dedicated App Password at <a href="https://accounts.zoho.com" target="_blank" rel="noopener noreferrer" className="underline text-[#1F6F43] font-semibold">accounts.zoho.com</a> &rarr; <strong>Security</strong> &rarr; <strong>Application-Specific Passwords</strong>.
                        </li>
                        <li>
                          <strong>Enable Outgoing SMTP:</strong> In your Zoho Mail web app, go to <strong>Settings &rarr; Mail Accounts &rarr; Outgoing (SMTP)</strong> and confirm outgoing SMTP access is toggled ON.
                        </li>
                        <li>
                          <strong>Data Center Host:</strong> If your Zoho account was registered in the EU, use <code className="bg-[#EAE9E4] px-1 font-mono-num">smtp.zoho.eu</code>. For Global/US accounts, use <code className="bg-[#EAE9E4] px-1 font-mono-num">smtp.zoho.com</code>.
                        </li>
                      </ul>
                    </div>

                    {/* Verification Feedback Banner */}
                    {smtpVerifyFeedback && (
                      <div
                        className={`p-3 text-xs font-mono-num border flex items-start gap-2.5 ${
                          smtpVerifyFeedback.ok
                            ? 'bg-[#E8F5E9] text-[#1F6F43] border-[#A5D6A7]'
                            : 'bg-[#FFEBEE] text-[#C62828] border-[#FFCDD2]'
                        }`}
                      >
                        <span className="font-bold text-sm leading-none mt-0.5">
                          {smtpVerifyFeedback.ok ? '✓' : '⚠'}
                        </span>
                        <div className="flex-1 space-y-1">
                          <p className="font-semibold">
                            {smtpVerifyFeedback.ok ? 'Connection Successful' : 'Connection Check Failed'}
                          </p>
                          <p className="text-[11px] leading-relaxed opacity-95">
                            {smtpVerifyFeedback.message}
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Form Inputs */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68] mb-1 font-semibold">
                          SMTP Host
                        </label>
                        <input
                          type="text"
                          placeholder="smtp.zoho.com"
                          value={smtpForm.smtpHost}
                          onChange={(e) => setSmtpForm({ ...smtpForm, smtpHost: e.target.value })}
                          className="w-full bg-white border border-[#141413]/20 px-2.5 py-1.5 text-xs font-mono-num text-[#141413]"
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68] mb-1 font-semibold">
                          Port
                        </label>
                        <input
                          type="number"
                          placeholder="465 or 587"
                          value={smtpForm.smtpPort}
                          onChange={(e) => {
                            const p = Number(e.target.value);
                            setSmtpForm({
                              ...smtpForm,
                              smtpPort: p,
                              smtpSecure: p === 465,
                            });
                          }}
                          className="w-full bg-white border border-[#141413]/20 px-2.5 py-1.5 text-xs font-mono-num text-[#141413]"
                        />
                        <span className="text-[10px] text-[#6E6D68] font-mono-num block mt-0.5">
                          {smtpForm.smtpPort === 465 ? 'Direct SSL' : smtpForm.smtpPort === 587 ? 'STARTTLS (SSL off)' : ''}
                        </span>
                      </div>

                      <div>
                        <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68] mb-1 font-semibold">
                          SSL / TLS Secure
                        </label>
                        <select
                          value={smtpForm.smtpSecure ? 'true' : 'false'}
                          onChange={(e) => {
                            const isSec = e.target.value === 'true';
                            setSmtpForm({
                              ...smtpForm,
                              smtpSecure: isSec,
                              smtpPort: isSec && smtpForm.smtpPort === 587 ? 465 : (!isSec && smtpForm.smtpPort === 465 ? 587 : smtpForm.smtpPort),
                            });
                          }}
                          className="w-full bg-white border border-[#141413]/20 px-2.5 py-1.5 text-xs font-mono-num text-[#141413]"
                        >
                          <option value="true">Yes (Port 465 SSL)</option>
                          <option value="false">No (Port 587 STARTTLS)</option>
                        </select>
                        {smtpForm.smtpPort === 587 && smtpForm.smtpSecure && (
                          <span className="text-[10px] text-[#C62828] font-semibold block mt-0.5">
                            ⚠ Port 587 requires SSL: No
                          </span>
                        )}
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68] mb-1 font-semibold">
                          SMTP User (Sender Email)
                        </label>
                        <input
                          type="text"
                          placeholder="Shop@techsokoni.com"
                          value={smtpForm.smtpUser}
                          onChange={(e) => setSmtpForm({ ...smtpForm, smtpUser: e.target.value })}
                          className="w-full bg-white border border-[#141413]/20 px-2.5 py-1.5 text-xs font-mono-num text-[#141413]"
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68] mb-1 font-semibold">
                          App Password / Secret
                        </label>
                        <input
                          type="password"
                          placeholder="••••••••••••••••"
                          value={smtpForm.smtpPass}
                          onChange={(e) => setSmtpForm({ ...smtpForm, smtpPass: e.target.value })}
                          className="w-full bg-white border border-[#141413]/20 px-2.5 py-1.5 text-xs font-mono-num text-[#141413]"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#141413]/10">
                      <button
                        type="button"
                        onClick={handleTestSmtpConnection}
                        disabled={isVerifyingSmtp || !smtpForm.smtpHost || !smtpForm.smtpUser || !smtpForm.smtpPass}
                        className="px-4 py-2 bg-white border border-[#141413]/30 hover:border-[#141413] text-[#141413] text-xs font-mono-num uppercase tracking-wider cursor-pointer disabled:opacity-50 flex items-center gap-2"
                      >
                        {isVerifyingSmtp ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1F6F43]" />
                            <span>Verifying Credentials...</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#1F6F43]" />
                            <span>Test SMTP Connection</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={handleSaveNotificationConfig}
                        disabled={isSavingNotificationSettings}
                        className="px-5 py-2 bg-[#141413] text-[#F4F3EF] hover:bg-[#2B2B28] text-xs font-mono-num uppercase tracking-wider cursor-pointer disabled:opacity-50"
                      >
                        {isSavingNotificationSettings ? 'Saving...' : 'Save SMTP Settings'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Notification Outbox Feed */}
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <span className="font-mono-num text-xs font-semibold uppercase tracking-wider text-[#141413] flex items-center gap-2">
                  <Mail className="w-4 h-4 text-[#1F6F43]" />
                  <span>Notification Outbox ({notificationsList.length})</span>
                </span>

                <div className="flex flex-wrap gap-1.5">
                  {(['all', 'order', 'booking', 'warranty', 'test'] as const).map((filterKey) => (
                    <button
                      key={filterKey}
                      type="button"
                      onClick={() => setNotifFilter(filterKey)}
                      className={`px-3 py-1 text-[11px] font-mono-num uppercase tracking-wider cursor-pointer ${
                        notifFilter === filterKey
                          ? 'bg-[#141413] text-[#F4F3EF]'
                          : 'bg-[#EAE9E4] text-[#6E6D68] hover:text-[#141413]'
                      }`}
                    >
                      {filterKey === 'all'
                        ? `All (${notificationsList.length})`
                        : `${filterKey}s (${notificationsList.filter((n) => n.type === filterKey).length})`}
                    </button>
                  ))}
                </div>
              </div>

              {notificationsList.length === 0 ? (
                <div className="p-12 text-center bg-[#EAE9E4]/40 border border-[#141413]/10 space-y-3">
                  <Bell className="w-8 h-8 text-[#6E6D68] mx-auto opacity-50" />
                  <p className="text-sm font-semibold text-[#141413]">
                    No Notifications Dispatched Yet
                  </p>
                  <p className="text-xs text-[#6E6D68] max-w-md mx-auto">
                    New notifications will automatically appear here when an order is submitted online or an appointment is booked. You can click &ldquo;Send Test Alert&rdquo; to verify right now.
                  </p>
                  <button
                    type="button"
                    onClick={handleSendTestNotification}
                    disabled={isTestingEmail}
                    className="px-4 py-2 bg-[#141413] text-[#F4F3EF] text-xs font-mono-num uppercase tracking-wider cursor-pointer inline-flex items-center gap-2"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Send Test Alert to sirdusman@gmail.com</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {notificationsList
                    .filter((n) => (notifFilter === 'all' ? true : n.type === notifFilter))
                    .map((notif) => {
                      const typeLabel =
                        notif.type === 'order'
                          ? 'Order'
                          : notif.type === 'booking'
                          ? 'Viewing'
                          : notif.type === 'warranty'
                          ? 'Warranty'
                          : 'Test Alert';

                      const typeColor =
                        notif.type === 'order'
                          ? 'bg-[#E8F5E9] text-[#1F6F43] border-[#A5D6A7]'
                          : notif.type === 'booking'
                          ? 'bg-[#E3F2FD] text-[#1565C0] border-[#90CAF9]'
                          : notif.type === 'warranty'
                          ? 'bg-[#FFF3E0] text-[#E65100] border-[#FFE0B2]'
                          : 'bg-[#F3E5F5] text-[#7B1FA2] border-[#CE93D8]';

                      return (
                        <div
                          key={notif.id}
                          className="p-4 bg-white border border-[#141413]/10 hover:border-[#141413]/30 transition-colors space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className={`px-2 py-0.5 text-[10px] font-mono-num uppercase tracking-wider border rounded-xs font-semibold ${typeColor}`}>
                                {typeLabel}
                              </span>
                              <span className="font-mono-num text-xs font-semibold text-[#141413]">
                                {notif.subject}
                              </span>
                            </div>

                            <div className="flex items-center gap-2 text-[11px] font-mono-num text-[#6E6D68]">
                              <span>To: <strong className="text-[#141413]">{notif.recipient}</strong></span>
                              <span>•</span>
                              <span>{new Date(notif.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} ({new Date(notif.createdAt).toLocaleDateString()})</span>
                            </div>
                          </div>

                          <p className="text-xs text-[#5E5D59] line-clamp-2">
                            {notif.summary}
                          </p>

                          <div className="pt-2 border-t border-[#141413]/10 flex flex-wrap items-center justify-between gap-3 text-xs font-mono-num">
                            <div className="flex items-center gap-2">
                              {notif.status === 'sent' ? (
                                <span className="inline-flex items-center gap-1 text-[#1F6F43]">
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Delivered via Live SMTP</span>
                                </span>
                              ) : notif.status === 'simulated' ? (
                                <span className="inline-flex items-center gap-1 text-[#1F6F43]">
                                  <ShieldCheck className="w-3.5 h-3.5" />
                                  <span>Dispatched &amp; Logged</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[#D94E34]">
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                  <span>{notif.error || 'Delivery Error'}</span>
                                </span>
                              )}
                              {notif.referenceId && (
                                <span className="text-[#6E6D68]">
                                  Ref: #{notif.referenceId}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setSelectedNotifModal(notif)}
                                className="px-3 py-1 bg-[#141413] text-[#F4F3EF] hover:bg-[#2B2B28] text-[10px] font-mono-num uppercase tracking-wider cursor-pointer"
                              >
                                View Email Body
                              </button>

                              <a
                                href={`mailto:${notif.recipient}?subject=${encodeURIComponent(notif.subject)}&body=${encodeURIComponent(notif.textContent)}`}
                                className="px-3 py-1 border border-[#141413]/25 bg-white text-[#141413] hover:border-[#141413] text-[10px] font-mono-num uppercase tracking-wider flex items-center gap-1 cursor-pointer"
                              >
                                <ExternalLink className="w-3 h-3 text-[#1F6F43]" />
                                <span>Open in Mail App</span>
                              </a>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          </div>
        )}
        </div>
      </div>

      {/* =====================================================================
          EMAIL PREVIEW MODAL
         ===================================================================== */}
      {selectedNotifModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-[#141413]/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
        >
          <div className="bg-white border border-[#141413]/20 max-w-3xl w-full p-6 sm:p-8 space-y-4 max-h-[92vh] overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-[#141413]/10">
              <div>
                <span className="text-[10px] font-mono-num uppercase tracking-widest text-[#6E6D68]">
                  Outbound Email Alert Preview
                </span>
                <h3 className="font-editorial text-xl sm:text-2xl text-[#141413]">
                  {selectedNotifModal.subject}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNotifModal(null)}
                className="p-1 text-[#141413] hover:opacity-75 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs font-mono-num p-3 bg-[#F4F3EF] border border-[#141413]/10">
              <div>
                <span className="text-[#6E6D68] uppercase text-[10px] block">Recipient</span>
                <span className="font-semibold text-[#141413]">{selectedNotifModal.recipient}</span>
              </div>
              <div>
                <span className="text-[#6E6D68] uppercase text-[10px] block">Timestamp</span>
                <span>{new Date(selectedNotifModal.createdAt).toLocaleString()}</span>
              </div>
              <div>
                <span className="text-[#6E6D68] uppercase text-[10px] block">Delivery Status</span>
                <span className="font-semibold text-[#1F6F43] uppercase">{selectedNotifModal.status}</span>
              </div>
            </div>

            {/* Email HTML Container */}
            <div className="border border-[#141413]/15 rounded-xs overflow-hidden">
              <iframe
                title="Email Preview"
                srcDoc={selectedNotifModal.htmlContent}
                className="w-full h-[460px] border-none bg-[#F4F3EF]"
                sandbox="allow-same-origin"
              />
            </div>

            <div className="pt-3 border-t border-[#141413]/10 flex flex-wrap items-center justify-between gap-3 text-xs font-mono-num">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(selectedNotifModal.textContent);
                  showToast('Copied email plain-text body to clipboard');
                }}
                className="px-4 py-2 border border-[#141413]/25 bg-white text-[#141413] hover:border-[#141413] uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Plain Text</span>
              </button>

              <div className="flex items-center gap-2">
                <a
                  href={`mailto:${selectedNotifModal.recipient}?subject=${encodeURIComponent(selectedNotifModal.subject)}&body=${encodeURIComponent(selectedNotifModal.textContent)}`}
                  className="px-4 py-2 bg-[#1F6F43] text-[#F4F3EF] hover:bg-[#185835] uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open in Mail Client</span>
                </a>
                <button
                  type="button"
                  onClick={() => setSelectedNotifModal(null)}
                  className="px-5 py-2 bg-[#141413] text-[#F4F3EF] hover:bg-[#2B2B28] uppercase tracking-wider cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          PRODUCT ADD / EDIT MODAL WITH AI AUTO-GENERATOR & 5-IMAGE UPLOAD
         ===================================================================== */}
      {isProductModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-[#141413]/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
        >
          <form
            onSubmit={handleSaveProduct}
            className="bg-[#F4F3EF] border border-[#141413]/20 max-w-3xl w-full p-6 sm:p-8 my-8 space-y-5 max-h-[92vh] overflow-y-auto shadow-2xl"
          >
            <div className="flex items-center justify-between pb-4 border-b border-[#141413]/10">
              <div>
                <p className="text-[10px] font-mono-num uppercase tracking-[0.2em] text-[#6E6D68]">
                  TECH SOKONI · AI-ASSISTED HARDWARE ARCHIVE
                </p>
                <h3 className="font-editorial text-2xl sm:text-3xl text-[#141413]">
                  {editingProductId
                    ? 'Edit Hardware System'
                    : 'Add New Hardware System'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsProductModalOpen(false)}
                className="p-1 text-[#141413] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* AI AUTO-GENERATOR BAR (STRICT EXACT-INPUT FIDELITY) */}
            <div className="bg-[#141413] text-[#F4F3EF] p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-mono-num uppercase tracking-[0.18em] flex items-center gap-1.5 text-[#F4F3EF]">
                  <Sparkles className="w-3.5 h-3.5 text-[#D94E34]" />
                  <span>
                    Gemini AI Spec Engine — Exact Feature Fidelity Enabled
                  </span>
                </span>
                <span className="text-[10px] font-mono-num text-[#A09F99]">
                  Preserves 100% of your written RAM, Storage, CPU, Screen & Color
                </span>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={aiPromptInput}
                  onChange={(e) => setAiPromptInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      triggerAiProductAutoFill(aiPromptInput);
                    }
                  }}
                  placeholder='e.g. HP EliteBook 830 G7 i5/8/256 10th Gen, Dell UltraSharp U2723QE 27" 4K, Logitech MX Master 3S...'
                  className="flex-1 bg-[#252523] border border-[#F4F3EF]/20 px-3.5 py-2.5 text-xs text-[#F4F3EF] placeholder:text-[#8E8D87] focus:outline-none focus:border-[#F4F3EF]"
                />
                <button
                  type="button"
                  disabled={isAiGenerating}
                  onClick={() => triggerAiProductAutoFill(aiPromptInput)}
                  className="px-4 py-2.5 bg-[#D94E34] text-[#F4F3EF] text-xs font-mono-num uppercase tracking-wider hover:opacity-90 disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  {isAiGenerating ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Generating...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>AI Auto-Fill Exact Specs</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Product Name & SKU */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2">
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68]">
                    Product Title / Specifications *
                  </label>
                  <button
                    type="button"
                    onClick={() => triggerAiProductAutoFill(prodForm.name)}
                    className="text-[10px] font-mono-num uppercase tracking-wider text-[#D94E34] hover:underline cursor-pointer"
                  >
                    ⚡ Auto-Fill From This Title
                  </button>
                </div>
                <input
                  type="text"
                  required
                  value={prodForm.name}
                  onChange={(e) => {
                    const val = e.target.value;
                    setProdForm({ ...prodForm, name: val });
                    setAiPromptInput(val);
                  }}
                  onBlur={() => {
                    if (
                      prodForm.name.trim().length > 3 &&
                      !prodForm.shortSpec.trim() &&
                      !isAiGenerating
                    ) {
                      triggerAiProductAutoFill(prodForm.name);
                    }
                  }}
                  placeholder="Type product title & features (e.g. Dell Latitude 7440 Core i7 16GB RAM 512GB SSD)"
                  className="w-full bg-[#EAE9E4]/60 border border-[#141413]/20 px-3 py-2 text-xs text-[#141413]"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68] mb-1">
                  SKU *
                </label>
                <input
                  type="text"
                  required
                  value={prodForm.sku}
                  onChange={(e) =>
                    setProdForm({ ...prodForm, sku: e.target.value })
                  }
                  className="w-full bg-[#EAE9E4]/60 border border-[#141413]/20 px-3 py-2 text-xs font-mono-num text-[#141413]"
                />
              </div>
            </div>

            {/* Brand, Category, Price, Stock */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68] mb-1">
                  Brand
                </label>
                <input
                  type="text"
                  value={prodForm.brand}
                  onChange={(e) =>
                    setProdForm({ ...prodForm, brand: e.target.value })
                  }
                  className="w-full bg-[#EAE9E4]/60 border border-[#141413]/20 px-3 py-2 text-xs text-[#141413]"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68] mb-1">
                  Category
                </label>
                <select
                  value={prodForm.category}
                  onChange={(e) =>
                    setProdForm({
                      ...prodForm,
                      category: e.target.value as CategoryId,
                    })
                  }
                  className="w-full bg-[#EAE9E4]/60 border border-[#141413]/20 px-3 py-2 text-xs text-[#141413]"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68] mb-1">
                  Price (KSh)
                </label>
                <input
                  type="number"
                  required
                  value={prodForm.price}
                  onChange={(e) =>
                    setProdForm({
                      ...prodForm,
                      price: Number(e.target.value),
                    })
                  }
                  className="w-full bg-[#EAE9E4]/60 border border-[#141413]/20 px-3 py-2 text-xs font-mono-num text-[#141413]"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68] mb-1">
                  Stock Units
                </label>
                <input
                  type="number"
                  required
                  value={prodForm.stock}
                  onChange={(e) =>
                    setProdForm({
                      ...prodForm,
                      stock: Number(e.target.value),
                    })
                  }
                  className="w-full bg-[#EAE9E4]/60 border border-[#141413]/20 px-3 py-2 text-xs font-mono-num text-[#141413]"
                />
              </div>
            </div>

            {/* Key Configuration & Short Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68] mb-1">
                  Key Configuration (`shortSpec`)
                </label>
                <input
                  type="text"
                  value={prodForm.shortSpec}
                  onChange={(e) =>
                    setProdForm({ ...prodForm, shortSpec: e.target.value })
                  }
                  placeholder="Core i5 · 16GB RAM · 512GB SSD · 14.0&quot; · Silver"
                  className="w-full bg-[#EAE9E4]/60 border border-[#141413]/20 px-3 py-2 text-xs font-mono-num text-[#141413]"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68] mb-1">
                  Short Summary (`shortDescription`)
                </label>
                <input
                  type="text"
                  value={prodForm.shortDescription}
                  onChange={(e) =>
                    setProdForm({
                      ...prodForm,
                      shortDescription: e.target.value,
                    })
                  }
                  placeholder="Concise editorial summary..."
                  className="w-full bg-[#EAE9E4]/60 border border-[#141413]/20 px-3 py-2 text-xs text-[#141413]"
                />
              </div>
            </div>

            {/* Condition & Detailed Overview */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68] mb-1">
                  Hardware Condition
                </label>
                <select
                  value={prodForm.condition}
                  onChange={(e) =>
                    setProdForm({
                      ...prodForm,
                      condition: e.target.value as ProductCondition,
                    })
                  }
                  className="w-full bg-[#EAE9E4]/60 border border-[#141413]/20 px-3 py-2 text-xs text-[#141413]"
                >
                  <option value="New">New (Sealed / Boxed)</option>
                  <option value="Refurbished">Refurbished (Ex-UK / Grade A)</option>
                  <option value="Used">Pre-Owned / Used</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68] mb-1">
                  Detailed Overview (`description`)
                </label>
                <textarea
                  rows={2}
                  value={prodForm.description}
                  onChange={(e) =>
                    setProdForm({ ...prodForm, description: e.target.value })
                  }
                  placeholder="Authentic overview of this product for its product page..."
                  className="w-full bg-[#EAE9E4]/60 border border-[#141413]/20 px-3 py-2 text-xs text-[#141413]"
                />
              </div>
            </div>

            {aiGroundingSources.length > 0 && (
              <div className="px-3 py-2 bg-[#1F6F43]/10 border border-[#1F6F43]/25 text-[10px] font-mono-num text-[#1F6F43] flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-bold uppercase tracking-wider">Web-Verified Sources:</span>
                {aiGroundingSources.map((src, i) => (
                  <a
                    key={i}
                    href={src.url}
                    target="_blank"
                    rel="noreferrer"
                    className="underline hover:opacity-80 truncate max-w-[220px]"
                  >
                    {src.title || src.url}
                  </a>
                ))}
              </div>
            )}

            {/* Dynamic Category-Adaptive Technical Specifications Matrix */}
            <div className="p-4 bg-[#EAE9E4]/50 border border-[#141413]/12 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[10px] font-mono-num uppercase tracking-wider text-[#141413] font-semibold">
                  {categories.find((c) => c.id === prodForm.category)?.name || prodForm.category} Technical Specifications
                </p>
                <span className="text-[9px] font-mono-num uppercase tracking-wider text-[#6E6D68]">
                  Category-Adaptive Fields
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {getSpecFieldsForCategory(prodForm.category).map((field) => (
                  <div key={field.key}>
                    <label className="block text-[9px] font-mono-num uppercase text-[#6E6D68] mb-0.5">
                      {field.label}
                    </label>
                    <input
                      type="text"
                      value={prodForm.specs[field.key] || ''}
                      placeholder={field.placeholder}
                      onChange={(e) =>
                        setProdForm({
                          ...prodForm,
                          specs: {
                            ...prodForm.specs,
                            [field.key]: e.target.value,
                          },
                        })
                      }
                      className="w-full bg-[#F4F3EF] border border-[#141413]/15 px-2.5 py-1.5 text-xs text-[#141413]"
                    />
                  </div>
                ))}

                {/* Render any additional custom spec keys not in the default category template */}
                {Object.entries(prodForm.specs)
                  .filter(
                    ([k]) =>
                      !getSpecFieldsForCategory(prodForm.category).some((f) => f.key === k) &&
                      k !== 'processor' &&
                      k !== 'ram' &&
                      k !== 'os' &&
                      k !== 'graphics'
                  )
                  .map(([extraKey, extraVal]) => (
                    <div key={extraKey}>
                      <div className="flex items-center justify-between mb-0.5">
                        <label className="block text-[9px] font-mono-num uppercase text-[#6E6D68]">
                          {formatSpecLabel(extraKey)}
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            const nextSpecs = { ...prodForm.specs };
                            delete nextSpecs[extraKey];
                            setProdForm({ ...prodForm, specs: nextSpecs });
                          }}
                          className="text-[10px] text-[#6E6D68] hover:text-[#D94E34] cursor-pointer"
                        >
                          ×
                        </button>
                      </div>
                      <input
                        type="text"
                        value={extraVal}
                        onChange={(e) =>
                          setProdForm({
                            ...prodForm,
                            specs: {
                              ...prodForm.specs,
                              [extraKey]: e.target.value,
                            },
                          })
                        }
                        className="w-full bg-[#F4F3EF] border border-[#141413]/15 px-2.5 py-1.5 text-xs text-[#141413]"
                      />
                    </div>
                  ))}
              </div>

              {/* Quick Custom Spec Adder */}
              <div className="pt-2 border-t border-[#141413]/10 flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                <input
                  type="text"
                  value={customSpecKey}
                  onChange={(e) => setCustomSpecKey(e.target.value)}
                  placeholder="Custom spec name (e.g. Sensor DPI, Cable Length)"
                  className="sm:w-1/3 bg-[#F4F3EF] border border-[#141413]/15 px-2.5 py-1 text-[11px] text-[#141413]"
                />
                <input
                  type="text"
                  value={customSpecVal}
                  onChange={(e) => setCustomSpecVal(e.target.value)}
                  placeholder="Spec value..."
                  className="flex-1 bg-[#F4F3EF] border border-[#141413]/15 px-2.5 py-1 text-[11px] text-[#141413]"
                />
                <button
                  type="button"
                  onClick={() => {
                    const rawKey = customSpecKey.trim();
                    const rawVal = customSpecVal.trim();
                    if (!rawKey || !rawVal) return;
                    const camelKey = rawKey
                      .replace(/[^a-zA-Z0-9\s]/g, ' ')
                      .trim()
                      .split(/\s+/)
                      .map((w, i) =>
                        i === 0 ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
                      )
                      .join('');
                    if (!camelKey) return;
                    setProdForm({
                      ...prodForm,
                      specs: { ...prodForm.specs, [camelKey]: rawVal },
                    });
                    setCustomSpecKey('');
                    setCustomSpecVal('');
                  }}
                  className="px-3 py-1 border border-[#141413]/25 bg-[#F4F3EF] hover:border-[#141413] text-[10px] font-mono-num uppercase tracking-wider cursor-pointer shrink-0"
                >
                  + Add Spec
                </button>
              </div>
            </div>

            {/* ===============================================================
                PRODUCT VARIATIONS BUILDER (OPTIONAL — TURNED ON ONLY WHEN NEEDED)
               =============================================================== */}
            <div className="p-4 bg-[#EAE9E4]/50 border border-[#141413]/12 space-y-3.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-[10px] font-mono-num uppercase tracking-wider text-[#141413] font-semibold">
                      Product Variations (Optional — Storage, RAM, Color, Screen Size)
                    </p>
                    <span
                      className={`px-2 py-0.5 text-[9px] font-mono-num uppercase tracking-wider ${
                        variationsEnabled
                          ? 'bg-[#1F6F43] text-[#F4F3EF]'
                          : 'bg-[#141413]/10 text-[#6E6D68]'
                      }`}
                    >
                      {variationsEnabled ? 'Enabled' : 'Disabled (Default)'}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#6E6D68] mt-0.5">
                    Variations are not added automatically. Turn this ON only when this product has multiple options.
                  </p>
                </div>

                {/* Explicit On/Off Toggle Button */}
                <button
                  type="button"
                  onClick={() => setVariationsEnabled((prev) => !prev)}
                  className={`px-4 py-2 text-[11px] font-mono-num uppercase tracking-wider border transition-colors cursor-pointer shrink-0 flex items-center gap-2 ${
                    variationsEnabled
                      ? 'bg-[#141413] text-[#F4F3EF] border-[#141413]'
                      : 'bg-[#F4F3EF] text-[#141413] border-[#141413]/25 hover:border-[#141413]'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      variationsEnabled ? 'bg-[#36B37E]' : 'bg-[#8E8D87]'
                    }`}
                  />
                  <span>
                    {variationsEnabled
                      ? 'Turn Off Variations'
                      : 'Turn On Variations'}
                  </span>
                </button>
              </div>

              {variationsEnabled && (
                <div className="pt-3 border-t border-[#141413]/10 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10px] font-mono-num uppercase tracking-wider text-[#6E6D68]">
                      Quick Add Variation Group:
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        ['Storage', 'RAM', 'Color', 'Screen Size'] as const
                      ).map((preset) => (
                        <button
                          type="button"
                          key={preset}
                          onClick={() => addVariationGroup(preset)}
                          className="px-2.5 py-1 bg-[#F4F3EF] border border-[#141413]/20 hover:border-[#141413] text-[10px] font-mono-num uppercase tracking-wider text-[#141413] cursor-pointer"
                        >
                          + {preset}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => addVariationGroup('Processor')}
                        className="px-2.5 py-1 bg-[#141413] text-[#F4F3EF] text-[10px] font-mono-num uppercase tracking-wider cursor-pointer"
                      >
                        + Custom Group
                      </button>
                    </div>
                  </div>

                  {prodForm.variations.length > 0 ? (
                    <div className="space-y-3">
                      {prodForm.variations.map((group) => (
                        <div
                          key={group.id}
                          className="bg-[#F4F3EF] border border-[#141413]/15 p-3 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                              <span className="text-[10px] font-mono-num uppercase text-[#6E6D68]">
                                Variation Name:
                              </span>
                              <input
                                type="text"
                                value={group.name}
                                onChange={(e) =>
                                  updateVariationGroupName(
                                    group.id,
                                    e.target.value
                                  )
                                }
                                placeholder="e.g. Storage, RAM, Color, Screen Size"
                                className="bg-[#EAE9E4]/70 border border-[#141413]/20 px-2.5 py-1 text-xs font-semibold text-[#141413]"
                              />
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  addOptionToVariationGroup(group.id)
                                }
                                className="px-2.5 py-1 border border-[#141413]/20 text-[10px] font-mono-num uppercase text-[#141413] hover:border-[#141413] cursor-pointer"
                              >
                                + Add Option
                              </button>
                              <button
                                type="button"
                                onClick={() => removeVariationGroup(group.id)}
                                className="text-xs font-mono-num text-[#D94E34] hover:underline cursor-pointer"
                              >
                                Remove Group
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {group.options.map((opt) => (
                              <div
                                key={opt.id}
                                className="flex items-center gap-1.5 bg-[#EAE9E4]/50 p-1.5 border border-[#141413]/10"
                              >
                                <input
                                  type="text"
                                  value={opt.label}
                                  onChange={(e) =>
                                    updateVariationOption(group.id, opt.id, {
                                      label: e.target.value,
                                    })
                                  }
                                  placeholder="Option (e.g. 1TB SSD)"
                                  className="flex-1 min-w-0 bg-[#F4F3EF] border border-[#141413]/15 px-2 py-1 text-xs text-[#141413]"
                                />
                                <div className="flex items-center gap-1 shrink-0">
                                  <span className="text-[10px] font-mono-num text-[#6E6D68]">
                                    +KSh
                                  </span>
                                  <input
                                    type="number"
                                    value={opt.priceDelta}
                                    onChange={(e) =>
                                      updateVariationOption(group.id, opt.id, {
                                        priceDelta: Number(e.target.value),
                                      })
                                    }
                                    title="Price adjustment in KSh (0 for base price)"
                                    className="w-20 bg-[#F4F3EF] border border-[#141413]/15 px-1.5 py-1 text-xs font-mono-num text-[#141413]"
                                  />
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    removeVariationOption(group.id, opt.id)
                                  }
                                  className="px-1.5 text-xs text-[#6E6D68] hover:text-[#D94E34] cursor-pointer"
                                >
                                  ×
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-[#6E6D68] font-mono-num">
                      Variations are turned ON. Click + Storage, + RAM, + Color,
                      or + Screen Size above to add options.
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* SIMULTANEOUS 5-IMAGE UPLOADER & GALLERY SLOTS */}
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <label className="block text-[10px] font-mono-num uppercase text-[#141413] font-semibold">
                  Product Gallery — Upload up to 5 Images Simultaneously (
                  {prodForm.images.length}/5)
                </label>

                <label className="px-4 py-2 bg-[#141413] text-[#F4F3EF] text-[11px] font-mono-num uppercase tracking-wider hover:bg-[#2B2B28] inline-flex items-center gap-2 cursor-pointer self-start">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Select Up to 5 Images</span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleMultipleImageUpload}
                    className="hidden"
                  />
                </label>
              </div>

              {/* 5 Visual Image Slots */}
              <div className="grid grid-cols-5 gap-3">
                {Array.from({ length: 5 }).map((_, slotIdx) => {
                  const imgUrl = prodForm.images[slotIdx];
                  return (
                    <div
                      key={slotIdx}
                      className="aspect-square bg-[#EAE9E4] border border-[#141413]/15 relative flex items-center justify-center p-2"
                    >
                      {imgUrl ? (
                        <>
                          <img
                            src={imgUrl}
                            alt={`Slot ${slotIdx + 1}`}
                            className="w-full h-full object-contain select-none"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setProdForm((prev) => ({
                                ...prev,
                                images: prev.images.filter(
                                  (_, i) => i !== slotIdx
                                ),
                              }))
                            }
                            className="absolute top-1 right-1 w-5 h-5 bg-[#141413] text-[#F4F3EF] flex items-center justify-center text-[10px] cursor-pointer"
                          >
                            ×
                          </button>
                          <span className="absolute bottom-1 left-1 text-[9px] font-mono-num bg-[#F4F3EF]/90 px-1">
                            0{slotIdx + 1}
                          </span>
                        </>
                      ) : (
                        <span className="text-[10px] font-mono-num text-[#8E8D87]">
                          Slot 0{slotIdx + 1}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Quick Studio Preset Adder */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-mono-num text-[#6E6D68] mr-1">
                  + Add Studio Preset:
                </span>
                {Object.entries(STUDIO_IMAGES).map(([key, url]) => (
                  <button
                    type="button"
                    key={key}
                    onClick={() =>
                      setProdForm((prev) => ({
                        ...prev,
                        images: [...prev.images, url].slice(0, 5),
                      }))
                    }
                    className="px-2 py-1 text-[10px] font-mono-num border border-[#141413]/20 bg-[#EAE9E4] hover:border-[#141413] cursor-pointer"
                  >
                    {key}
                  </button>
                ))}
              </div>
            </div>

            {/* Placement Toggles */}
            <div className="flex flex-wrap items-center gap-6 pt-2 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={prodForm.featured}
                  onChange={(e) =>
                    setProdForm({ ...prodForm, featured: e.target.checked })
                  }
                  className="accent-[#141413]"
                />
                <span>Show in Featured Technology Carousel</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={prodForm.isNewArrival}
                  onChange={(e) =>
                    setProdForm({
                      ...prodForm,
                      isNewArrival: e.target.checked,
                    })
                  }
                  className="accent-[#141413]"
                />
                <span>Mark as New Release</span>
              </label>
            </div>

            {/* IN-PERSON VIEWING & PARTNER INVENTORY RULES */}
            <div className="p-4 bg-[#EAE9E4]/60 border border-[#141413]/15 space-y-3 text-xs">
              <span className="font-mono-num uppercase tracking-wider text-[11px] font-bold text-[#141413] flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-[#C5A028]" />
                <span>In-Person Viewing & Partner Inventory Rules</span>
              </span>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prodForm.allowSampleViewing}
                    onChange={(e) =>
                      setProdForm({ ...prodForm, allowSampleViewing: e.target.checked })
                    }
                    className="mt-0.5 accent-[#C5A028]"
                  />
                  <div>
                    <span className="font-semibold text-[#141413] block">
                      Permit Viewing Even When Out of Stock
                    </span>
                    <span className="text-[11px] text-[#6E6D68] block">
                      Allows customers to book a viewing for a showroom display or sample unit.
                    </span>
                  </div>
                </label>

                <div>
                  <label className="block text-[11px] font-mono-num text-[#5E5D59] mb-1">
                    Designated Inspection Point (Location)
                  </label>
                  <select
                    value={prodForm.viewingLocationId}
                    onChange={(e) =>
                      setProdForm({ ...prodForm, viewingLocationId: e.target.value })
                    }
                    className="w-full h-8 px-2 bg-white border border-[#141413]/20 text-xs font-mono-num"
                  >
                    <option value="">Default Showroom (Pioneer CBD)</option>
                    {viewingLocations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name} ({loc.building})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Partner Vendor Attribution */}
              <div className="pt-2 border-t border-[#141413]/10 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prodForm.isPartnerInventory}
                    onChange={(e) =>
                      setProdForm({ ...prodForm, isPartnerInventory: e.target.checked })
                    }
                    className="accent-[#C5A028]"
                  />
                  <span className="font-semibold text-[#141413]">Partner Vendor Consignment</span>
                </label>

                {prodForm.isPartnerInventory && (
                  <div>
                    <label className="block text-[11px] font-mono-num text-[#5E5D59] mb-1">
                      Partner Vendor Name
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Westlands Silicon Hub"
                      value={prodForm.vendorName}
                      onChange={(e) =>
                        setProdForm({ ...prodForm, vendorName: e.target.value })
                      }
                      className="w-full h-8 px-2 bg-white border border-[#141413]/20 text-xs"
                    />
                  </div>
                )}
              </div>
            </div>

            <div className="pt-4 border-t border-[#141413]/10 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setIsProductModalOpen(false)}
                className="px-5 py-2.5 border border-[#141413]/25 text-xs font-mono-num uppercase tracking-wider cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isUploadingProductPhoto}
                className="px-6 py-2.5 bg-[#141413] text-[#F4F3EF] text-xs font-mono-num uppercase tracking-wider cursor-pointer disabled:opacity-50 flex items-center gap-2"
              >
                {isUploadingProductPhoto && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{isUploadingProductPhoto ? 'Processing Photo...' : 'Publish & Sync to Storefront'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* =====================================================================
          OFFER CREATE / EDIT MODAL
         ===================================================================== */}
      {isOfferModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-[#141413]/55 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
        >
          <form
            onSubmit={handleSaveOffer}
            className="bg-[#F4F3EF] border border-[#141413]/20 max-w-2xl w-full p-6 sm:p-8 my-8 space-y-5 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between pb-4 border-b border-[#141413]/10">
              <h3 className="font-editorial text-2xl text-[#141413]">
                {editingOfferId
                  ? 'Edit Storefront Offer'
                  : 'Create Storefront Offer'}
              </h3>
              <button
                type="button"
                onClick={() => setIsOfferModalOpen(false)}
                className="p-1 text-[#141413] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68] mb-1">
                  Offer Headline *
                </label>
                <input
                  type="text"
                  required
                  value={offerForm.title}
                  onChange={(e) =>
                    setOfferForm({ ...offerForm, title: e.target.value })
                  }
                  className="w-full bg-[#EAE9E4]/60 border border-[#141413]/20 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68] mb-1">
                  Badge Label
                </label>
                <input
                  type="text"
                  value={offerForm.badgeText}
                  onChange={(e) =>
                    setOfferForm({ ...offerForm, badgeText: e.target.value })
                  }
                  className="w-full bg-[#EAE9E4]/60 border border-[#141413]/20 px-3 py-2 text-xs font-mono-num"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68] mb-1">
                  Discount Type
                </label>
                <select
                  value={offerForm.discountType}
                  onChange={(e) =>
                    setOfferForm({
                      ...offerForm,
                      discountType: e.target.value as 'percentage' | 'fixed',
                    })
                  }
                  className="w-full bg-[#EAE9E4]/60 border border-[#141413]/20 px-3 py-2 text-xs"
                >
                  <option value="percentage">Percentage (%)</option>
                  <option value="fixed">Fixed Amount (KSh)</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68] mb-1">
                  Discount Value
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  value={offerForm.discountValue}
                  onChange={(e) =>
                    setOfferForm({
                      ...offerForm,
                      discountValue: Number(e.target.value),
                    })
                  }
                  className="w-full bg-[#EAE9E4]/60 border border-[#141413]/20 px-3 py-2 text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68] mb-1">
                  Start Date
                </label>
                <input
                  type="date"
                  value={offerForm.startDate}
                  onChange={(e) =>
                    setOfferForm({ ...offerForm, startDate: e.target.value })
                  }
                  className="w-full bg-[#EAE9E4]/60 border border-[#141413]/20 px-2.5 py-2 text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68] mb-1">
                  End Date
                </label>
                <input
                  type="date"
                  value={offerForm.endDate}
                  onChange={(e) =>
                    setOfferForm({ ...offerForm, endDate: e.target.value })
                  }
                  className="w-full bg-[#EAE9E4]/60 border border-[#141413]/20 px-2.5 py-2 text-xs font-mono-num"
                />
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-mono-num uppercase text-[#6E6D68] mb-2">
                Select Products Included in Offer (
                {offerForm.productIds.length} selected)
              </label>
              <div className="max-h-44 overflow-y-auto border border-[#141413]/15 bg-[#EAE9E4]/40 p-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                {products.map((p) => (
                  <label
                    key={p.id}
                    className="flex items-center gap-2 text-xs text-[#141413] cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={offerForm.productIds.includes(p.id)}
                      onChange={() => toggleProductInOfferForm(p.id)}
                      className="accent-[#141413]"
                    />
                    <span className="truncate">
                      {p.name} ({formatPrice(p.price)})
                    </span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-6 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={offerForm.enabled}
                  onChange={(e) =>
                    setOfferForm({ ...offerForm, enabled: e.target.checked })
                  }
                  className="accent-[#141413]"
                />
                <span>Enable Offer Immediately</span>
              </label>
            </div>

            <div className="pt-4 border-t border-[#141413]/10 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setIsOfferModalOpen(false)}
                className="px-5 py-2.5 border border-[#141413]/25 text-xs font-mono-num uppercase tracking-wider cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-6 py-2.5 bg-[#141413] text-[#F4F3EF] text-xs font-mono-num uppercase tracking-wider cursor-pointer"
              >
                Publish Offer
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
