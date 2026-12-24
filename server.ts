if (!process.env.VERCEL && !process.env.AWS_LAMBDA_FUNCTION_NAME && !process.env.LAMBDA_TASK_ROOT) {
  try {
    const dotenv = await import('dotenv');
    dotenv.config();
  } catch {}
}
import express, { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  initServerDatabase,
  getPublicStorefrontData,
  getFullAdminData,
  addProduct,
  updateProduct,
  deleteProduct,
  restoreProduct,
  addOrder,
  updateOrderStatus,
  recordOrderMpesaConfirmation,
  deleteOrder,
  clearAllOrders,
  trackOrder,
  addViewingAppointment,
  updateViewingAppointment,
  deleteViewingAppointment,
  clearAllViewingAppointments,
  clearMockData,
  addViewingLocation,
  updateViewingLocation,
  deleteViewingLocation,
  updateBookingConfig,
  updateSiteSettings,
  getNotifications,
  addWarrantyRegistration,
  getWarrantyRegistrations,
  updateClientPassword,
  updateClientMfa,
  findClientByEmail,
  saveOrUpdateClient,
  verifyClientPassword,
} from './serverDb';
import {
  sendOrderNotificationEmail,
  sendMpesaConfirmationNotificationEmail,
  sendBookingNotificationEmail,
  sendWarrantyNotificationEmail,
  sendTestNotificationEmail,
  sendPasswordResetCodeEmail,
  sendTwoFactorCodeEmail,
  sendPasswordChangedConfirmationEmail,
  getAdminNotificationRecipient,
  getEmailTransporter,
  testSmtpConnection,
  formatSmtpError,
} from './serverNotificationService';
import {
  fetchLiveProductsFromFirestore,
  invalidateFirestoreProductsCache,
  isCleanRealProduct,
} from './serverFirestoreSync';
import {
  buildDynamicSitemapXml,
  syncRootSitemapFile,
  buildProductJsonLd,
} from './serverSitemap';
import {
  buildChatGptFeedRows,
  serializeChatGptJsonl,
  serializeChatGptCsv,
  serializeChatGptTsv,
  gzipUtf8,
  getFeedDirectoryEntries,
  buildFeedsIndexHtml,
} from './serverChatGptFeed';
import { Product } from './src/types/store';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ============================================================================
// Security & Rate Limiting (In-Memory Sliding Window)
// ============================================================================

interface RateLimitRecord {
  count: number;
  resetTime: number;
}

const rateLimitStore = new Map<string, RateLimitRecord>();

function createRateLimiter(options: { maxRequests: number; windowMs: number }) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip =
      (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() ||
      req.socket.remoteAddress ||
      'unknown-ip';

    const now = Date.now();
    const record = rateLimitStore.get(ip);

    if (!record || now > record.resetTime) {
      rateLimitStore.set(ip, {
        count: 1,
        resetTime: now + options.windowMs,
      });
      return next();
    }

    if (record.count >= options.maxRequests) {
      const retryAfterSeconds = Math.ceil((record.resetTime - now) / 1000);
      res.setHeader('Retry-After', retryAfterSeconds);
      return res.status(429).json({
        error: 'Too many requests. Please wait before trying again.',
        retryAfterSeconds,
      });
    }

    record.count++;
    next();
  };
}

// Clean up stale rate-limit records every 5 minutes (unref so process can exit cleanly in serverless)
const staleRateLimitCleanup = setInterval(() => {
  const now = Date.now();
  for (const [key, value] of rateLimitStore.entries()) {
    if (now > value.resetTime) {
      rateLimitStore.delete(key);
    }
  }
}, 5 * 60 * 1000);
if (staleRateLimitCleanup.unref) {
  staleRateLimitCleanup.unref();
}

// ============================================================================
// AI Daily Spending Cap Guard
// Protects billing from runaway loops or abuse
// ============================================================================

const AI_DAILY_CALL_LIMIT = 80; // Safe daily limit for auto-generation
let aiCallsToday = 0;
let aiUsageDay = new Date().toISOString().slice(0, 10);

function checkAndIncrementAiBudget(): boolean {
  const currentDay = new Date().toISOString().slice(0, 10);
  if (currentDay !== aiUsageDay) {
    aiUsageDay = currentDay;
    aiCallsToday = 0;
  }
  if (aiCallsToday >= AI_DAILY_CALL_LIMIT) {
    return false;
  }
  aiCallsToday++;
  return true;
}

// ============================================================================
// Diagnostic Telemetry Storage (Ring Buffer)
// ============================================================================

interface ServerTelemetryError {
  id: string;
  timestamp: string;
  message: string;
  url: string;
  ip: string;
}

const serverTelemetryErrors: ServerTelemetryError[] = [];
const MAX_SERVER_ERROR_LOGS = 50;

export const app = express();

// Handle URL prefix normalization for Vercel Serverless Function rewrites
app.use((req, _res, next) => {
  const forwardedUrl = (req.headers['x-forwarded-url'] as string) || (req.headers['x-matched-path'] as string);
  if (forwardedUrl && forwardedUrl.startsWith('/api')) {
    req.url = forwardedUrl;
  } else if (
    (process.env.VERCEL || process.env.VERCEL_ENV || process.env.AWS_LAMBDA_FUNCTION_NAME) &&
    req.url &&
    !req.url.startsWith('/api') &&
    !req.url.startsWith('/uploads') &&
    !req.url.startsWith('/assets') &&
    !req.url.startsWith('/media/') &&
    req.url !== '/feeds' &&
    !req.url.startsWith('/feeds/') &&
    req.url !== '/robots.txt' &&
    req.url !== '/sitemap.xml' &&
    req.url !== '/google-merchant.xml' &&
    req.url !== '/merchant-feed.xml' &&
    !req.url.startsWith('/@')
  ) {
    req.url = '/api' + (req.url.startsWith('/') ? req.url : '/' + req.url);
  }
  next();
});

// Security Headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  next();
});

app.use(express.json({ limit: '25mb' }));

// Uploads directory for persistent local product images
const uploadsDir = path.resolve(process.cwd(), 'uploads');
try {
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }
} catch {}
app.use('/uploads', express.static(uploadsDir));

// Initialize persistent server database (loads from disk or seeds initial catalog)
initServerDatabase();

  const ADMIN_SECRET_KEY = (process.env.ADMIN_ACCESS_KEY || '1940').trim();

  // Admin Authentication Middleware (Protecting admin-only data and mutations)
  function requireAdmin(req: Request, res: Response, next: NextFunction) {
    const adminKey = String(req.headers['x-admin-key'] || '').trim();
    if (adminKey && adminKey === ADMIN_SECRET_KEY) {
      return next();
    }
    return res.status(401).json({ error: 'Unauthorized: Admin authentication required.' });
  }

  // Admin Authorization Key Verification (rate-limited, never exposes secret key to unauthenticated clients)
  const adminVerifyRateLimiter = createRateLimiter({
    maxRequests: 20,
    windowMs: 10 * 60 * 1000,
  });

  app.post('/api/admin/verify-key', adminVerifyRateLimiter, (req: Request, res: Response) => {
    const provided = String(req.body?.key || '').trim();
    if (!provided || provided !== ADMIN_SECRET_KEY) {
      return res.status(401).json({ ok: false, error: 'Access denied. Invalid authorization key.' });
    }
    return res.json({ ok: true });
  });

  // Dedicated Product Image Upload (Saves image to disk permanently, returns public URL)
  app.post('/api/upload-image', (req: Request, res: Response) => {
    try {
      const image = req.body?.image || req.body?.imageData;
      if (!image || typeof image !== 'string') {
        return res.status(400).json({ error: 'Image data is required' });
      }

      // Check base64 format (supports data:image/xxx;base64,...)
      const matches = image.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
      let ext = 'jpg';
      let buffer: Buffer;

      if (matches && matches.length === 3) {
        const mime = matches[1].toLowerCase();
        if (mime.includes('png')) ext = 'png';
        else if (mime.includes('webp')) ext = 'webp';
        else if (mime.includes('gif')) ext = 'gif';
        else ext = 'jpg';
        buffer = Buffer.from(matches[2], 'base64');
      } else {
        buffer = Buffer.from(image, 'base64');
      }

      const filename = `prod-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const filePath = path.join(uploadsDir, filename);
      fs.writeFileSync(filePath, buffer);

      const publicUrl = `/uploads/${filename}`;
      return res.status(201).json({ ok: true, url: publicUrl, filename });
    } catch (err: any) {
      console.error('Error saving uploaded image:', err?.message || err);
      return res.status(500).json({ error: 'Failed to process image upload' });
    }
  });

  // 1b. Firebase Project Configuration endpoint (Allows switching to new backend account)
  app.get('/api/firebase-config', (_req, res) => {
    try {
      const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
      if (fs.existsSync(configPath)) {
        const raw = fs.readFileSync(configPath, 'utf-8');
        return res.json(JSON.parse(raw));
      }
    } catch {}
    res.json({});
  });

  app.post('/api/firebase-config', requireAdmin, (req, res) => {
    try {
      const newConfig = req.body;
      if (!newConfig || !newConfig.projectId || !newConfig.apiKey) {
        return res.status(400).json({ error: 'Valid projectId and apiKey are required' });
      }
      const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
      fs.writeFileSync(configPath, JSON.stringify(newConfig, null, 2), 'utf-8');
      return res.json({ ok: true, config: newConfig });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to update config' });
    }
  });

  // Helper: Merge live Firestore products with clean local inventory
  async function getActiveLiveProducts(): Promise<Product[]> {
    const localData = getPublicStorefrontData();
    const localClean = localData.products.filter((p) => isCleanRealProduct(p) && !p.deletedAt);
    const firestoreProducts = await fetchLiveProductsFromFirestore();
    if (firestoreProducts && firestoreProducts.length > 0) {
      return firestoreProducts.filter((p) => isCleanRealProduct(p) && !p.deletedAt);
    }
    return localClean;
  }

  function escapeXml(value: unknown): string {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function getPublicOrigin(req: Request): string {
    const forwardedProto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim();
    const forwardedHost = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim();
    const host = forwardedHost || req.get('host') || 'techsokoni.com';
    const isLocal = host.includes('localhost') || host.startsWith('127.0.0.1') || host.startsWith('0.0.0.0');
    const proto = forwardedProto || (isLocal ? req.protocol || 'http' : 'https');
    return `${proto}://${host}`;
  }

  function getImageExtensionFromDataUri(dataUri: string): string {
    const match = dataUri.match(/^data:image\/([a-zA-Z0-9.+-]+);base64,/i);
    const subtype = match?.[1]?.toLowerCase() || '';
    if (subtype.includes('png')) return 'png';
    if (subtype.includes('webp')) return 'webp';
    if (subtype.includes('gif')) return 'gif';
    return 'jpg';
  }

  function resolveProductImageUrl(product: Product, index: number, origin: string): string {
    const img = Array.isArray(product.images) ? product.images[index] : undefined;
    if (!img || typeof img !== 'string') {
      return `${origin}/tech-sokoni-logo.svg`;
    }
    if (img.startsWith('http://') || img.startsWith('https://')) {
      return img;
    }
    if (img.startsWith('/')) {
      return `${origin}${img}`;
    }
    if (img.startsWith('data:image/')) {
      const ext = getImageExtensionFromDataUri(img);
      return `${origin}/media/products/${encodeURIComponent(product.id)}/${index}.${ext}`;
    }
    return `${origin}/tech-sokoni-logo.svg`;
  }

  function getGoogleProductCategory(categoryId: string): string {
    switch (categoryId) {
      case 'laptops':
        return 'Electronics > Computers > Laptops';
      case 'phones':
        return 'Electronics > Communications > Telephony > Mobile Phones';
      case 'desktops':
        return 'Electronics > Computers > Desktop Computers';
      case 'monitors':
        return 'Electronics > Video > Computer Monitors';
      case 'tablets':
        return 'Electronics > Computers > Tablet Computers';
      case 'printers':
        return 'Electronics > Print, Copy, Scan & Fax > Printers, Copiers & Fax Machines';
      case 'networking':
        return 'Electronics > Networking';
      case 'storage':
        return 'Electronics > Computers > Components > Storage Devices';
      case 'gaming':
        return 'Electronics > Video Game Consoles';
      default:
        return 'Electronics > Computers > Computer Accessories';
    }
  }

  // 0a. Crawlable HTTPS Image Endpoint for Product Base64 / Media Assets (Google Merchant & Search Console)
  app.get(
    ['/media/products/:productId/:imageFile', '/api/media/products/:productId/:imageFile'],
    async (req: Request, res: Response) => {
      try {
        const productId = decodeURIComponent(req.params.productId || '');
        const imageFile = req.params.imageFile || '0.jpg';
        const indexMatch = imageFile.match(/^(\d+)/);
        const index = indexMatch ? Math.max(0, Number(indexMatch[1])) : 0;

        const products = await getActiveLiveProducts();
        let product = products.find((p) => p.id === productId);
        if (!product) {
          const localAll = getFullAdminData().allProducts;
          product = localAll.find((p) => p.id === productId);
        }

        const rawImage = product?.images?.[index] || product?.images?.[0];
        if (!rawImage || typeof rawImage !== 'string') {
          return res.status(404).send('Image not found');
        }

        if (rawImage.startsWith('http://') || rawImage.startsWith('https://')) {
          return res.redirect(302, rawImage);
        }

        if (rawImage.startsWith('/uploads/')) {
          const localPath = path.join(uploadsDir, path.basename(rawImage));
          if (fs.existsSync(localPath)) {
            res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400');
            return res.sendFile(localPath);
          }
          return res.redirect(302, rawImage);
        }

        const match = rawImage.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/i);
        if (!match) {
          return res.status(404).send('Unsupported image format');
        }

        const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1];
        const buffer = Buffer.from(match[2], 'base64');

        res.setHeader('Content-Type', mimeType);
        res.setHeader('Content-Length', String(buffer.length));
        res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400');
        return res.status(200).send(buffer);
      } catch (err: any) {
        console.error('[Media Endpoint Error]:', err?.message || err);
        return res.status(500).send('Unable to serve product image');
      }
    }
  );

  // 0b. Google Merchant Center Live Product XML Feed (RSS 2.0 + Google Shopping Namespace)
  app.get(
    [
      '/feeds/google-merchant.xml',
      '/google-merchant.xml',
      '/merchant-feed.xml',
      '/api/google-merchant-feed.xml',
    ],
    async (req: Request, res: Response) => {
      try {
        const origin = getPublicOrigin(req);
        const products = await getActiveLiveProducts();

        const itemsXml = products
          .map((p) => {
            const productUrl = `${origin}/product/${encodeURIComponent(p.id)}`;
            const primaryImage = resolveProductImageUrl(p, 0, origin);
            const extraImages = (Array.isArray(p.images) ? p.images.slice(1, 6) : [])
              .map((_, i) => resolveProductImageUrl(p, i + 1, origin))
              .filter((url) => url && url !== primaryImage);

            const condition =
              p.condition === 'Refurbished'
                ? 'refurbished'
                : p.condition === 'Used'
                ? 'used'
                : 'new';
            const availability = Number(p.stock) > 0 ? 'in_stock' : 'out_of_stock';
            const basePrice = Math.max(0, Math.round(Number(p.price) || 0));
            const salePrice =
              p.salePrice && Number(p.salePrice) > 0 && Number(p.salePrice) < basePrice
                ? Math.round(Number(p.salePrice))
                : null;
            const descriptionText = [
              p.description || p.shortDescription || p.shortSpec || p.name,
              p.specs?.processor ? `Processor: ${p.specs.processor}.` : '',
              p.specs?.ram ? `RAM: ${p.specs.ram}.` : '',
              p.specs?.storage ? `Storage: ${p.specs.storage}.` : '',
              p.specs?.warranty ? `Warranty: ${p.specs.warranty}.` : '',
            ]
              .filter(Boolean)
              .join(' ')
              .slice(0, 4900);

            return [
              '    <item>',
              `      <g:id>${escapeXml(p.id)}</g:id>`,
              `      <g:title>${escapeXml(p.name.slice(0, 150))}</g:title>`,
              `      <g:description>${escapeXml(descriptionText)}</g:description>`,
              `      <g:link>${escapeXml(productUrl)}</g:link>`,
              `      <g:image_link>${escapeXml(primaryImage)}</g:image_link>`,
              ...extraImages.map(
                (url) => `      <g:additional_image_link>${escapeXml(url)}</g:additional_image_link>`
              ),
              `      <g:condition>${condition}</g:condition>`,
              `      <g:availability>${availability}</g:availability>`,
              `      <g:price>${basePrice} KES</g:price>`,
              salePrice ? `      <g:sale_price>${salePrice} KES</g:sale_price>` : '',
              `      <g:brand>${escapeXml(p.brand || 'Tech Sokoni')}</g:brand>`,
              `      <g:mpn>${escapeXml(p.sku || p.id)}</g:mpn>`,
              `      <g:identifier_exists>no</g:identifier_exists>`,
              `      <g:google_product_category>${escapeXml(getGoogleProductCategory(p.category))}</g:google_product_category>`,
              `      <g:product_type>${escapeXml(p.category || 'laptops')}</g:product_type>`,
              '      <g:shipping>',
              '        <g:country>KE</g:country>',
              '        <g:service>Same-Day Nairobi &amp; Nationwide Express</g:service>',
              '        <g:price>0 KES</g:price>',
              '      </g:shipping>',
              '    </item>',
            ]
              .filter(Boolean)
              .join('\n');
          })
          .join('\n');

        const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:g="http://base.google.com/ns/1.0" version="2.0">
  <channel>
    <title>Tech Sokoni Kenya — Official Electronics &amp; Laptop Catalog</title>
    <link>${escapeXml(origin)}</link>
    <description>Live verified hardware inventory from Tech Sokoni Nairobi CBD Showroom. Instant M-Pesa Checkout &amp; 6-Month Warranty.</description>
${itemsXml}
  </channel>
</rss>`;

        res.setHeader('Content-Type', 'application/xml; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300');
        return res.status(200).send(xml);
      } catch (err: any) {
        console.error('[Google Merchant Feed Error]:', err?.message || err);
        return res.status(500).send('Failed to generate product feed');
      }
    }
  );

  // 0b2. Live Feed Directory (/feeds) & ChatGPT / OpenAI Product Feed Endpoints
  app.get(['/feeds', '/feeds/', '/api/feeds'], async (req: Request, res: Response) => {
    try {
      const origin = getPublicOrigin(req);
      const products = await getActiveLiveProducts();
      const wantsJson =
        String(req.headers.accept || '').includes('application/json') &&
        !String(req.headers.accept || '').includes('text/html');
      if (wantsJson) {
        return res.status(200).json({
          productCount: products.length,
          recommendedForChatGpt: `${origin.replace(/\/+$/, '')}/feeds/openai-products.jsonl.gz`,
          feeds: getFeedDirectoryEntries(origin),
        });
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300');
      return res.status(200).send(buildFeedsIndexHtml(origin, products.length));
    } catch (err: any) {
      console.error('[Feeds Directory Error]:', err?.message || err);
      return res.status(500).send('Failed to load feed directory');
    }
  });

  const serveChatGptFeed =
    (format: 'jsonl.gz' | 'csv.gz' | 'tsv.gz' | 'csv' | 'tsv' | 'txt' | 'jsonl') =>
    async (req: Request, res: Response) => {
      try {
        const origin = getPublicOrigin(req);
        const products = await getActiveLiveProducts();
        const rows = buildChatGptFeedRows({
          products,
          origin,
          resolveProductImageUrl,
          getProductCategory: getGoogleProductCategory,
        });

        res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300');
        res.setHeader('X-Product-Count', String(rows.length));

        if (format === 'jsonl.gz') {
          const payload = gzipUtf8(serializeChatGptJsonl(rows));
          res.setHeader('Content-Type', 'application/gzip');
          res.setHeader('Content-Disposition', 'inline; filename="openai-products.jsonl.gz"');
          res.setHeader('Content-Length', String(payload.length));
          return res.status(200).send(payload);
        }
        if (format === 'csv.gz') {
          const payload = gzipUtf8(serializeChatGptCsv(rows));
          res.setHeader('Content-Type', 'application/gzip');
          res.setHeader('Content-Disposition', 'inline; filename="openai-products.csv.gz"');
          res.setHeader('Content-Length', String(payload.length));
          return res.status(200).send(payload);
        }
        if (format === 'tsv.gz') {
          const payload = gzipUtf8(serializeChatGptTsv(rows));
          res.setHeader('Content-Type', 'application/gzip');
          res.setHeader('Content-Disposition', 'inline; filename="openai-products.tsv.gz"');
          res.setHeader('Content-Length', String(payload.length));
          return res.status(200).send(payload);
        }
        if (format === 'csv') {
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('Content-Disposition', 'inline; filename="openai-products.csv"');
          return res.status(200).send(serializeChatGptCsv(rows));
        }
        if (format === 'tsv') {
          res.setHeader('Content-Type', 'text/tab-separated-values; charset=utf-8');
          res.setHeader('Content-Disposition', 'inline; filename="openai-products.tsv"');
          return res.status(200).send(serializeChatGptTsv(rows));
        }
        if (format === 'txt') {
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.setHeader('Content-Disposition', 'inline; filename="openai-products.txt"');
          return res.status(200).send(serializeChatGptTsv(rows));
        }
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Content-Disposition', 'inline; filename="openai-products.jsonl"');
        return res.status(200).send(serializeChatGptJsonl(rows));
      } catch (err: any) {
        console.error(`[ChatGPT Feed ${format} Error]:`, err?.message || err);
        return res.status(500).send('Failed to generate ChatGPT product feed');
      }
    };

  app.get(
    ['/feeds/openai-products.jsonl.gz', '/feeds/chatgpt.jsonl.gz', '/api/feeds/openai-products.jsonl.gz'],
    serveChatGptFeed('jsonl.gz')
  );
  app.get(
    ['/feeds/openai-products.csv.gz', '/feeds/chatgpt.csv.gz', '/api/feeds/openai-products.csv.gz'],
    serveChatGptFeed('csv.gz')
  );
  app.get(
    ['/feeds/openai-products.tsv.gz', '/feeds/chatgpt.tsv.gz', '/api/feeds/openai-products.tsv.gz'],
    serveChatGptFeed('tsv.gz')
  );
  app.get(
    ['/feeds/openai-products.csv', '/feeds/chatgpt.csv', '/api/feeds/openai-products.csv'],
    serveChatGptFeed('csv')
  );
  app.get(
    ['/feeds/openai-products.tsv', '/feeds/chatgpt.tsv', '/api/feeds/openai-products.tsv'],
    serveChatGptFeed('tsv')
  );
  app.get(
    ['/feeds/openai-products.txt', '/feeds/chatgpt.txt', '/api/feeds/openai-products.txt'],
    serveChatGptFeed('txt')
  );
  app.get(
    ['/feeds/openai-products.jsonl', '/feeds/chatgpt.jsonl', '/api/feeds/openai-products.jsonl'],
    serveChatGptFeed('jsonl')
  );

  // 0c. Dynamic XML Sitemap for Google Search Console (indexes active product categories & individual products)
  app.get(['/sitemap.xml', '/api/sitemap.xml'], async (req: Request, res: Response) => {
    try {
      const origin = getPublicOrigin(req);
      const products = await getActiveLiveProducts();
      const categories = getPublicStorefrontData().categories || [];
      const xml = buildDynamicSitemapXml({ origin, products, categories });

      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300');
      return res.status(200).send(xml);
    } catch (err: any) {
      console.error('[Sitemap Error]:', err?.message || err);
      return res.status(500).send('Failed to generate sitemap');
    }
  });

  // 0d. Robots.txt for Google Search Console, Googlebot-Image & OpenAI ChatGPT Shopping Crawlers
  app.get(['/robots.txt', '/api/robots.txt'], (req: Request, res: Response) => {
    const origin = getPublicOrigin(req);
    const txt = `User-agent: *
Allow: /
Allow: /media/
Allow: /feeds/
Disallow: /admin
Disallow: /api/

User-agent: Googlebot
Allow: /

User-agent: Googlebot-Image
Allow: /

User-agent: OAI-SearchBot
Allow: /

User-agent: GPTBot
Allow: /

Sitemap: ${origin}/sitemap.xml
`;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.status(200).send(txt);
  });

  // 1. Data synchronization endpoint across all devices and browsers
  app.get('/api/db/sync', async (req, res) => {
    const isAdmin = String(req.headers['x-admin-key'] || '').trim() === ADMIN_SECRET_KEY;
    const liveProducts = await getActiveLiveProducts();
    if (isAdmin) {
      const full = getFullAdminData();
      return res.json({
        ...full,
        products: liveProducts,
      });
    }
    const pub = getPublicStorefrontData();
    return res.json({
      ...pub,
      products: liveProducts,
    });
  });

  // 2. Product Management (Admin-Protected, Synchronized Permanently)
  app.get('/api/products', async (_req, res) => {
    const products = await getActiveLiveProducts();
    res.json(products);
  });

  function refreshRootSitemapAsync(origin = 'https://techsokoni.com') {
    const categories = getPublicStorefrontData().categories || [];
    getActiveLiveProducts()
      .then((products) => syncRootSitemapFile({ origin, products, categories }))
      .catch(() => {});
  }

  app.post('/api/products', requireAdmin, (req, res) => {
    try {
      const product = addProduct(req.body);
      invalidateFirestoreProductsCache();
      refreshRootSitemapAsync(getPublicOrigin(req));
      res.status(201).json(product);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to add product' });
    }
  });

  app.put('/api/products/:id', requireAdmin, (req, res) => {
    try {
      const updated = updateProduct(req.params.id, req.body);
      invalidateFirestoreProductsCache();
      if (!updated) return res.status(404).json({ error: 'Product not found' });
      refreshRootSitemapAsync(getPublicOrigin(req));
      res.json(updated);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to update product' });
    }
  });

  app.delete('/api/products/:id', requireAdmin, (req, res) => {
    const permanent = req.query.permanent === 'true';
    const success = deleteProduct(req.params.id, permanent);
    invalidateFirestoreProductsCache();
    if (!success) return res.status(404).json({ error: 'Product not found' });
    refreshRootSitemapAsync(getPublicOrigin(req));
    res.json({ ok: true, message: permanent ? 'Permanently deleted' : 'Moved to recycle bin' });
  });

  app.post('/api/products/:id/restore', requireAdmin, (req, res) => {
    const restored = restoreProduct(req.params.id);
    invalidateFirestoreProductsCache();
    if (!restored) return res.status(404).json({ error: 'Product not found in recycle bin' });
    refreshRootSitemapAsync(getPublicOrigin(req));
    res.json(restored);
  });

  // 3. Customer Orders & Details (Placed by customers, viewed/managed by admin)
  app.post('/api/orders', async (req, res) => {
    try {
      const { customerName, customerPhone, shippingAddress, items } = req.body || {};
      if (!customerName || !customerPhone || !shippingAddress || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'Please provide full delivery and customer contact details.' });
      }
      const order = addOrder(req.body);

      // Await immediate email dispatch before completing HTTP response so serverless hosts (Vercel/Cloud Run)
      // never freeze or terminate the function before SMTP finishes sending to sirdusman@gmail.com.
      let emailNotification: { status?: string; recipient?: string; error?: string } | null = null;
      try {
        const log = await sendOrderNotificationEmail(order);
        emailNotification = {
          status: log.status,
          recipient: log.recipient,
          error: log.error,
        };
      } catch (err: any) {
        console.error('[Notification]: Error dispatching order notification:', err?.message || err);
        emailNotification = { status: 'failed', error: err?.message || 'Dispatch error' };
      }

      res.status(201).json({ ok: true, order, emailNotification });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to record order' });
    }
  });

  app.post('/api/orders/:id/mpesa-confirmation', async (req, res) => {
    try {
      const { mpesaCode, mpesaMessage, orderSnapshot } = req.body || {};
      const updated = recordOrderMpesaConfirmation(
        req.params.id,
        mpesaCode,
        mpesaMessage,
        orderSnapshot
      );
      if (!updated) {
        return res.status(404).json({ error: 'Order not found for M-Pesa confirmation' });
      }

      let emailNotification: { status?: string; recipient?: string; error?: string } | null = null;
      try {
        const log = await sendMpesaConfirmationNotificationEmail(
          updated,
          mpesaCode || updated.mpesaCode || '',
          mpesaMessage || updated.mpesaMessage || ''
        );
        emailNotification = {
          status: log.status,
          recipient: log.recipient,
          error: log.error,
        };
      } catch (err: any) {
        console.error('[Notification]: Error dispatching M-Pesa notification:', err?.message || err);
        emailNotification = { status: 'failed', error: err?.message || 'Dispatch error' };
      }

      res.json({ ok: true, order: updated, emailNotification });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to record M-Pesa confirmation' });
    }
  });

  app.get('/api/orders', requireAdmin, (_req, res) => {
    const db = getFullAdminData();
    res.json(db.orders);
  });

  app.put('/api/orders/:id', requireAdmin, (req, res) => {
    const { status, trackingNote } = req.body || {};
    const updated = updateOrderStatus(req.params.id, status, trackingNote);
    if (!updated) return res.status(404).json({ error: 'Order not found' });
    res.json(updated);
  });

  app.delete('/api/orders/:id', requireAdmin, (req, res) => {
    const success = deleteOrder(req.params.id);
    if (!success) return res.status(404).json({ error: 'Order not found' });
    res.json({ ok: true, id: req.params.id });
  });

  app.delete('/api/orders', requireAdmin, (_req, res) => {
    clearAllOrders();
    res.json({ ok: true, message: 'All orders cleared' });
  });

  // Public Order Tracking Endpoint (Does not expose private details of other clients)
  app.get('/api/orders/track', (req, res) => {
    const query = req.query.query as string;
    if (!query) return res.status(400).json({ error: 'Order reference or phone number is required.' });
    const order = trackOrder(query);
    if (!order) return res.status(404).json({ error: 'No order found matching the provided reference or phone number.' });
    res.json({
      id: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      customerName: order.customerName,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      shippingAddress: order.shippingAddress,
      city: order.city,
      trackingNote: order.trackingNote,
      paymentMethod: order.paymentMethod,
      mpesaStatus: order.mpesaStatus,
      total: order.total,
      items: order.items.map((i) => ({
        productName: i.productName,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        image: i.image,
      })),
    });
  });

  // 4. Viewing Appointments
  app.get('/api/viewings', requireAdmin, (_req, res) => {
    const db = getFullAdminData();
    res.json(db.viewingAppointments);
  });

  app.post('/api/viewings', async (req, res) => {
    try {
      const appt = addViewingAppointment(req.body);

      // Await email dispatch before completing HTTP response so serverless hosts never cut off SMTP
      let emailNotification: { status?: string; recipient?: string; error?: string } | null = null;
      try {
        const log = await sendBookingNotificationEmail(appt);
        emailNotification = { status: log.status, recipient: log.recipient, error: log.error };
      } catch (err: any) {
        console.error('[Notification]: Error dispatching booking notification:', err?.message || err);
      }

      res.status(201).json({ ok: true, appointment: appt, emailNotification });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to record appointment' });
    }
  });

  // 4b. Warranty Serial Registrations & Notifications
  app.post('/api/warranties', async (req, res) => {
    try {
      const { serialNumber, modelName, purchaseDate } = req.body || {};
      if (!serialNumber || !modelName || !purchaseDate) {
        return res.status(400).json({ error: 'Serial number, model, and purchase date are required.' });
      }
      const reg = addWarrantyRegistration(req.body);

      let emailNotification: { status?: string; recipient?: string; error?: string } | null = null;
      try {
        const log = await sendWarrantyNotificationEmail(reg);
        emailNotification = { status: log.status, recipient: log.recipient, error: log.error };
      } catch (err: any) {
        console.error('[Notification]: Error dispatching warranty notification:', err?.message || err);
      }

      res.status(201).json({ ok: true, registration: reg, emailNotification });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to register warranty' });
    }
  });

  app.get('/api/warranties', requireAdmin, (_req, res) => {
    res.json(getWarrantyRegistrations());
  });

  // 4c. Email Notification History & Test Dispatch
  app.get('/api/notifications', requireAdmin, (_req, res) => {
    const history = getNotifications();
    const transporter = getEmailTransporter();
    const recipient = getAdminNotificationRecipient();
    res.json({
      recipient,
      isSmtpConfigured: transporter.isConfigured,
      notifications: history,
    });
  });

  app.post('/api/notifications/verify-smtp', requireAdmin, async (req, res) => {
    try {
      const { smtpHost, smtpPort, smtpUser, smtpPass, smtpSecure } = req.body || {};
      const result = await testSmtpConnection({
        smtpHost,
        smtpPort: Number(smtpPort),
        smtpUser,
        smtpPass,
        smtpSecure: Boolean(smtpSecure),
      });
      return res.json(result);
    } catch (err: any) {
      return res.json({
        ok: false,
        error: formatSmtpError(err?.message),
        rawError: err?.message,
      });
    }
  });

  app.post('/api/notifications/test', requireAdmin, async (req, res) => {
    try {
      const targetEmail = req.body?.recipient || getAdminNotificationRecipient();
      const result = await sendTestNotificationEmail(targetEmail);
      if (result.status === 'failed') {
        return res.json({
          ok: false,
          error: result.error || 'Failed to dispatch via live SMTP',
          rawError: result.error,
          notification: result,
        });
      }
      res.json({
        ok: true,
        notification: result,
        isSimulated: result.status === 'simulated',
      });
    } catch (err: any) {
      res.status(500).json({ error: formatSmtpError(err?.message || 'Failed to send test notification') });
    }
  });

  app.post('/api/notifications/config', requireAdmin, (req, res) => {
    try {
      const { adminNotificationEmail, notifyOnNewOrder, notifyOnNewBooking, notifyOnWarrantyReg, smtpHost, smtpPort, smtpUser, smtpPass, smtpSecure } = req.body || {};
      const updated = updateSiteSettings({
        adminNotificationEmail,
        notifyOnNewOrder,
        notifyOnNewBooking,
        notifyOnWarrantyReg,
        smtpHost,
        smtpPort,
        smtpUser,
        smtpPass,
        smtpSecure,
      });
      res.json({ ok: true, settings: updated });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to update notification settings' });
    }
  });

  app.put('/api/viewings/:id', requireAdmin, (req, res) => {
    const { auditNote, actor, ...updates } = req.body || {};
    const updated = updateViewingAppointment(req.params.id, updates, auditNote, actor);
    if (!updated) return res.status(404).json({ error: 'Appointment not found' });
    res.json(updated);
  });

  app.delete('/api/viewings/:id', requireAdmin, (req, res) => {
    const success = deleteViewingAppointment(req.params.id);
    if (!success) return res.status(404).json({ error: 'Appointment not found' });
    res.json({ ok: true, id: req.params.id });
  });

  app.delete('/api/viewings', requireAdmin, (_req, res) => {
    clearAllViewingAppointments();
    res.json({ ok: true, message: 'All appointments cleared' });
  });

  app.post('/api/admin/clear-mock-data', requireAdmin, (_req, res) => {
    const summary = clearMockData();
    res.json({ ok: true, summary, message: 'Mock data cleared successfully. All showroom products are preserved.' });
  });

  // Viewing Locations & Config
  app.post('/api/viewings/locations', requireAdmin, (req, res) => {
    const loc = addViewingLocation(req.body);
    res.status(201).json(loc);
  });

  app.put('/api/viewings/locations/:id', requireAdmin, (req, res) => {
    const updated = updateViewingLocation(req.params.id, req.body);
    if (!updated) return res.status(404).json({ error: 'Location not found' });
    res.json(updated);
  });

  app.delete('/api/viewings/locations/:id', requireAdmin, (req, res) => {
    const success = deleteViewingLocation(req.params.id);
    if (!success) return res.status(404).json({ error: 'Location not found' });
    res.json({ ok: true });
  });

  app.put('/api/viewings/config', requireAdmin, (req, res) => {
    const updated = updateBookingConfig(req.body);
    res.json(updated);
  });

  // Site Settings
  app.put('/api/settings', requireAdmin, (req, res) => {
    const updated = updateSiteSettings(req.body);
    res.json(updated);
  });

  // ============================================================================
  // Client & Admin Authentication, Email OTP Password Reset, and MFA / 2FA
  // ============================================================================

  interface VerificationEntry {
    code: string;
    email: string;
    purpose: string;
    expiresAt: number;
    attempts: number;
    verifiedToken?: string;
    clientName?: string;
  }

  const verificationCodes = new Map<string, VerificationEntry>();

  function generate6DigitCode(): string {
    return Math.floor(100000 + Math.random() * 900000).toString();
  }

  // Rate limiter for security OTP codes (max 15 requests per 10 minutes per IP)
  const otpRateLimiter = createRateLimiter({
    maxRequests: 15,
    windowMs: 10 * 60 * 1000,
  });

  // Clean expired OTP verification entries every 5 minutes
  setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of verificationCodes.entries()) {
      if (now > entry.expiresAt) {
        verificationCodes.delete(key);
      }
    }
  }, 5 * 60 * 1000);

  // 1. Send Password Reset OTP Code (NO LINK - 6 DIGIT CODE STRICTLY)
  app.post('/api/auth/send-reset-code', otpRateLimiter, async (req: Request, res: Response) => {
    try {
      const email = (req.body?.email || '').trim().toLowerCase();
      if (!email || !email.includes('@')) {
        return res.status(400).json({ error: 'Please enter a valid email address.' });
      }

      const client = findClientByEmail(email);
      const code = generate6DigitCode();
      const key = `reset:${email}`;

      verificationCodes.set(key, {
        code,
        email,
        purpose: 'password_reset',
        expiresAt: Date.now() + 10 * 60 * 1000, // 10 minutes expiry
        attempts: 0,
        clientName: client?.name || email.split('@')[0],
      });

      console.log(`[AUTH-OTP]: Generated reset code ${code} for ${email}`);

      // Dispatch 6-digit OTP code directly to user's email
      const emailResult = await sendPasswordResetCodeEmail(email, code, client?.name);

      return res.json({
        ok: true,
        message: `A 6-digit verification code has been dispatched to ${email}.`,
        isSimulated: emailResult?.status === 'simulated',
      });
    } catch (err: any) {
      console.error('[AUTH-OTP]: Error sending password reset code:', err?.message || err);
      return res.status(500).json({ error: 'Failed to send verification code. Please try again.' });
    }
  });

  // 2. Verify 6-digit OTP Code
  app.post('/api/auth/verify-reset-code', (req: Request, res: Response) => {
    try {
      const email = (req.body?.email || '').trim().toLowerCase();
      const code = (req.body?.code || '').trim();

      if (!email || !code) {
        return res.status(400).json({ error: 'Email and verification code are required.' });
      }

      const key = `reset:${email}`;
      const entry = verificationCodes.get(key);

      if (!entry) {
        return res.status(400).json({
          error: 'No active verification code found or it has expired. Please request a new code.',
        });
      }

      if (Date.now() > entry.expiresAt) {
        verificationCodes.delete(key);
        return res.status(400).json({ error: 'This verification code has expired. Please request a new code.' });
      }

      if (entry.code !== code) {
        entry.attempts++;
        if (entry.attempts >= 5) {
          verificationCodes.delete(key);
          return res.status(400).json({
            error: 'Too many incorrect attempts. For security reasons, please request a new verification code.',
          });
        }
        return res.status(400).json({
          error: `Incorrect code. ${5 - entry.attempts} attempts remaining.`,
        });
      }

      // Generate secure one-time reset token
      const resetToken = `rst-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
      entry.verifiedToken = resetToken;

      return res.json({
        ok: true,
        resetToken,
        message: 'Code verified successfully. You can now set your new password.',
      });
    } catch (err: any) {
      console.error('[AUTH-OTP]: Error verifying reset code:', err?.message || err);
      return res.status(500).json({ error: 'Failed to verify code. Please try again.' });
    }
  });

  // 3. Complete Password Reset with New Password
  app.post('/api/auth/complete-password-reset', async (req: Request, res: Response) => {
    try {
      const email = (req.body?.email || '').trim().toLowerCase();
      const resetToken = (req.body?.resetToken || '').trim();
      const newPassword = (req.body?.newPassword || '').trim();

      if (!email || !resetToken || !newPassword) {
        return res.status(400).json({ error: 'Email, reset token, and new password are required.' });
      }

      if (newPassword.length < 6) {
        return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
      }

      const key = `reset:${email}`;
      const entry = verificationCodes.get(key);

      if (!entry || entry.verifiedToken !== resetToken) {
        return res.status(403).json({
          error: 'Invalid or expired password reset session. Please request a new code.',
        });
      }

      // Update password in database
      updateClientPassword(email, newPassword);

      // Clean up token
      verificationCodes.delete(key);

      // Send confirmation email
      sendPasswordChangedConfirmationEmail(email, entry.clientName).catch((err) => {
        console.error('[AUTH-OTP]: Error sending confirmation email:', err?.message || err);
      });

      return res.json({
        ok: true,
        message: 'Your password has been securely updated. You can now log in with your new password.',
      });
    } catch (err: any) {
      console.error('[AUTH-OTP]: Error updating password:', err?.message || err);
      return res.status(500).json({ error: 'Failed to update password.' });
    }
  });

  // 4. Send Multi-Factor Authentication (MFA / 2FA) 6-digit Code
  app.post('/api/auth/send-mfa-code', otpRateLimiter, async (req: Request, res: Response) => {
    try {
      const purpose = (req.body?.purpose || 'client_login') as 'client_login' | 'admin_login';
      let email = (req.body?.email || '').trim().toLowerCase();

      if (purpose === 'admin_login') {
        email = getAdminNotificationRecipient().toLowerCase();
      }

      if (!email || !email.includes('@')) {
        return res.status(400).json({ error: 'A valid email is required for two-step verification.' });
      }

      const client = findClientByEmail(email);
      const code = generate6DigitCode();
      const key = `mfa:${purpose}:${email}`;

      verificationCodes.set(key, {
        code,
        email,
        purpose,
        expiresAt: Date.now() + 10 * 60 * 1000,
        attempts: 0,
        clientName: purpose === 'admin_login' ? 'Showroom Admin' : client?.name || email.split('@')[0],
      });

      console.log(`[AUTH-MFA]: Generated ${purpose} MFA code ${code} for ${email}`);

      const contextLabel = purpose === 'admin_login' ? 'Administrator Security Gate' : 'Client Account Sign In';
      const emailResult = await sendTwoFactorCodeEmail(
        email,
        code,
        purpose,
        purpose === 'admin_login' ? 'Showroom Administrator' : client?.name
      );

      return res.json({
        ok: true,
        email,
        message: `Security code sent to ${email}.`,
        isSimulated: emailResult?.status === 'simulated',
      });
    } catch (err: any) {
      console.error('[AUTH-MFA]: Error sending MFA code:', err?.message || err);
      return res.status(500).json({ error: 'Failed to send two-step verification code.' });
    }
  });

  // 5. Verify Multi-Factor Authentication (MFA / 2FA) 6-digit Code
  app.post('/api/auth/verify-mfa-code', (req: Request, res: Response) => {
    try {
      const purpose = (req.body?.purpose || 'client_login') as 'client_login' | 'admin_login';
      let email = (req.body?.email || '').trim().toLowerCase();

      if (purpose === 'admin_login') {
        email = getAdminNotificationRecipient().toLowerCase();
      }

      const code = (req.body?.code || '').trim();

      if (!email || !code) {
        return res.status(400).json({ error: 'Email and verification code are required.' });
      }

      const key = `mfa:${purpose}:${email}`;
      const entry = verificationCodes.get(key);

      if (!entry) {
        return res.status(400).json({
          error: 'Verification code not found or has expired. Please request a new code.',
        });
      }

      if (Date.now() > entry.expiresAt) {
        verificationCodes.delete(key);
        return res.status(400).json({ error: 'This verification code has expired. Please request a new code.' });
      }

      if (entry.code !== code) {
        entry.attempts++;
        if (entry.attempts >= 5) {
          verificationCodes.delete(key);
          return res.status(400).json({
            error: 'Too many incorrect attempts. Please request a new code.',
          });
        }
        return res.status(400).json({
          error: `Incorrect security code. ${5 - entry.attempts} attempts remaining.`,
        });
      }

      // Validated
      verificationCodes.delete(key);

      let client = null;
      if (purpose === 'client_login') {
        client = findClientByEmail(email);
      }

      return res.json({
        ok: true,
        verified: true,
        client,
        message: 'Two-step verification verified successfully.',
      });
    } catch (err: any) {
      console.error('[AUTH-MFA]: Error verifying MFA code:', err?.message || err);
      return res.status(500).json({ error: 'Failed to verify two-step code.' });
    }
  });

  // 6. Direct Client Sign In with password check and MFA awareness
  app.post('/api/auth/client-login', (req: Request, res: Response) => {
    try {
      const email = (req.body?.email || '').trim().toLowerCase();
      const password = (req.body?.password || '').trim();

      if (!email || !password) {
        return res.status(400).json({ error: 'Email and password are required.' });
      }

      const client = findClientByEmail(email);
      if (!client || client.password !== password) {
        return res.status(401).json({ error: 'Incorrect email or password.' });
      }

      // If MFA is enabled for this client, flag that MFA challenge is required
      if (client.mfaEnabled) {
        return res.json({
          ok: true,
          requiresMfa: true,
          email: client.email,
          name: client.name,
        });
      }

      return res.json({
        ok: true,
        requiresMfa: false,
        client,
      });
    } catch (err: any) {
      return res.status(500).json({ error: 'Failed to process login.' });
    }
  });

  // 7. Client Registration
  app.post('/api/auth/client-register', (req: Request, res: Response) => {
    try {
      const { name, email, phone, password, defaultAddress, city, mfaEnabled } = req.body || {};
      if (!email || !password) {
        return res.status(400).json({ error: 'Email and password are required.' });
      }

      const saved = saveOrUpdateClient({
        name: name || email.split('@')[0],
        email: email.trim().toLowerCase(),
        phone: phone || '',
        password,
        defaultAddress: defaultAddress || '',
        city: city || 'Nairobi',
        mfaEnabled: Boolean(mfaEnabled),
      });

      return res.status(201).json({ ok: true, client: saved });
    } catch (err: any) {
      return res.status(500).json({ error: 'Failed to register account.' });
    }
  });

  // 8. Toggle Client MFA
  app.post('/api/auth/toggle-mfa', (req: Request, res: Response) => {
    try {
      const email = (req.body?.email || '').trim().toLowerCase();
      const enabled = Boolean(req.body?.enabled);

      if (!email) {
        return res.status(400).json({ error: 'Email is required.' });
      }

      const updated = updateClientMfa(email, enabled);
      return res.json({ ok: true, mfaEnabled: enabled, updated });
    } catch (err: any) {
      return res.status(500).json({ error: 'Failed to update two-step verification settings.' });
    }
  });

  // 9. Sync Client Profile
  app.post('/api/auth/sync-client', (req: Request, res: Response) => {
    try {
      const clientData = req.body;
      if (!clientData || !clientData.email) {
        return res.status(400).json({ error: 'Client email is required.' });
      }
      const saved = saveOrUpdateClient(clientData);
      return res.json({ ok: true, client: saved });
    } catch (err: any) {
      return res.status(500).json({ error: 'Failed to sync client profile.' });
    }
  });


  // Health check endpoint
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'healthy',
      store: 'Tech Sokoni Showroom',
      timestamp: new Date().toISOString(),
      aiBudgetRemaining: Math.max(0, AI_DAILY_CALL_LIMIT - aiCallsToday),
    });
  });

  // Client telemetry error ingestion endpoint
  app.post('/api/telemetry/error', (req, res) => {
    try {
      const { id, message, url, timestamp } = req.body || {};
      if (message) {
        const record: ServerTelemetryError = {
          id: id || `err-${Date.now()}`,
          timestamp: timestamp || new Date().toISOString(),
          message: String(message).slice(0, 300),
          url: String(url || '').slice(0, 200),
          ip: (req.headers['x-forwarded-for'] as string) || req.socket.remoteAddress || 'unknown',
        };
        serverTelemetryErrors.unshift(record);
        if (serverTelemetryErrors.length > MAX_SERVER_ERROR_LOGS) {
          serverTelemetryErrors.pop();
        }
      }
    } catch {}
    res.status(204).end();
  });

  // Client telemetry funnel event ingestion endpoint
  app.post('/api/telemetry/event', (_req, res) => {
    // Acknowledged for analytics tracking
    res.status(204).end();
  });

  // ============================================================================
  // "Book to View" In-Person Viewing Appointment Backend APIs
  // Concurrency-safe slot validation, Kenyan phone checks & spam rate limiting
  // ============================================================================

  const bookingRateLimiter = createRateLimiter({
    maxRequests: 30,
    windowMs: 10 * 60 * 1000, // 30 booking attempts per 10 mins per IP
  });

  // In-memory slot booking register to prevent double-booking collisions
  interface SlotBookingKey {
    date: string;
    slot: string;
    locationId: string;
    reference: string;
  }
  const confirmedServerSlots: SlotBookingKey[] = [];

  // Helper to validate Kenyan telephone numbers on backend
  function backendValidateKenyanPhone(phone: string): boolean {
    if (!phone || typeof phone !== 'string') return false;
    const clean = phone.replace(/[\s\-\(\)]/g, '');
    return (
      /^0[17]\d{8}$/.test(clean) ||
      /^254[17]\d{8}$/.test(clean) ||
      /^\+254[17]\d{8}$/.test(clean)
    );
  }

  // Helper to get today's date in East Africa Time (Africa/Nairobi UTC+3)
  function getNairobiToday(): string {
    const now = new Date();
    const utc = now.getTime() + now.getTimezoneOffset() * 60000;
    const eat = new Date(utc + 3600000 * 3);
    const y = eat.getFullYear();
    const m = String(eat.getMonth() + 1).padStart(2, '0');
    const d = String(eat.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  // Validate and submit viewing appointment
  app.post('/api/bookings/validate', bookingRateLimiter, (req: Request, res: Response) => {
    try {
      const {
        customerName,
        customerPhone,
        customerEmail,
        viewingDate,
        viewingTimeSlot,
        productId,
        productName,
        locationId,
      } = req.body || {};

      // 1. Mandatory field checks
      if (!customerName || typeof customerName !== 'string' || customerName.trim().length < 2) {
        return res.status(400).json({ error: 'Please enter your full legal name (minimum 2 characters).' });
      }

      if (!customerPhone || !backendValidateKenyanPhone(customerPhone)) {
        return res.status(400).json({
          error: 'Please provide a valid Kenyan mobile number (e.g. 0712 345 678, 0110 123 456, or +254 7XX XXX XXX).',
        });
      }

      if (customerEmail && typeof customerEmail === 'string' && customerEmail.trim()) {
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(customerEmail.trim())) {
          return res.status(400).json({ error: 'Please provide a valid email address or leave it blank.' });
        }
      }

      if (!viewingDate || !/^\d{4}-\d{2}-\d{2}$/.test(viewingDate)) {
        return res.status(400).json({ error: 'Please select a valid viewing appointment date (YYYY-MM-DD).' });
      }

      // 2. Prevent past dates in Africa/Nairobi
      const todayNairobi = getNairobiToday();
      if (viewingDate < todayNairobi) {
        return res.status(400).json({ error: 'Appointments cannot be booked for past dates.' });
      }

      if (!viewingTimeSlot || typeof viewingTimeSlot !== 'string') {
        return res.status(400).json({ error: 'Please select a preferred viewing time slot.' });
      }

      if (!productId || !productName) {
        return res.status(400).json({ error: 'Missing selected laptop details.' });
      }

      // 3. Concurrency / Collision Check
      const targetLoc = locationId || 'loc-nbi-cbd';
      const existingInSlot = confirmedServerSlots.filter(
        (s) => s.date === viewingDate && s.slot === viewingTimeSlot && s.locationId === targetLoc
      );

      const MAX_SLOT_CAPACITY = 2; // Maximum concurrent viewings per station
      if (existingInSlot.length >= MAX_SLOT_CAPACITY) {
        return res.status(409).json({
          error: 'This viewing slot was just reserved by another client. Please select another convenient time slot.',
          slotUnavailable: true,
        });
      }

      // Generate deterministic unique booking reference: TSV-YYYY-XXXX
      const year = new Date().getFullYear();
      const randomSuffix = Math.floor(1000 + Math.random() * 9000);
      const bookingReference = `TSV-${year}-${randomSuffix}`;

      // Reserve slot in server memory
      confirmedServerSlots.push({
        date: viewingDate,
        slot: viewingTimeSlot,
        locationId: targetLoc,
        reference: bookingReference,
      });

      return res.status(200).json({
        ok: true,
        bookingReference,
        message: 'Appointment details validated and slot reserved successfully.',
      });
    } catch (err: any) {
      console.error('[Booking Validation Error]:', err?.message);
      return res.status(500).json({ error: 'Server error processing booking reservation. Please try again.' });
    }
  });

  // Server-Side Gemini AI Endpoint with Strict Rate Limiting, Validation & Budget Cap
  const aiRateLimiter = createRateLimiter({
    maxRequests: 15,
    windowMs: 5 * 60 * 1000, // 15 requests per 5 minutes per IP
  });

  app.post('/api/ai/generate-product', aiRateLimiter, async (req: Request, res: Response) => {
    try {
      // 1. Server-side input validation
      const rawQuery = req.body?.query || req.body?.prompt;
      const categoryHint = typeof req.body?.categoryHint === 'string' ? req.body.categoryHint.trim() : '';
      if (typeof rawQuery !== 'string' || !rawQuery.trim()) {
        res.status(400).json({ error: 'Valid product title or specifications query is required.' });
        return;
      }

      const query = rawQuery.trim();
      if (query.length < 2 || query.length > 500) {
        res.status(400).json({
          error: 'Query length must be between 2 and 500 characters.',
        });
        return;
      }

      // 2. Spending Cap & Daily Limit Check
      if (!checkAndIncrementAiBudget()) {
        res.status(429).json({
          error: 'Daily AI generation capacity reached. Please enter specifications manually or retry tomorrow.',
          fallback: true,
        });
        return;
      }

      // 3. API Key existence verification
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        res.status(503).json({
          error: 'GEMINI_API_KEY not configured on server; exact input parser active.',
          fallback: true,
        });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const systemInstruction = `You are the Hardware Catalog Engine for Tech Sokoni Kenya (Nairobi electronics showroom).
Use Google Search to verify the real manufacturer datasheet for the requested product, and output ONLY a single valid JSON object (no markdown commentary outside the JSON).

CRITICAL RULES:
1. EXACT USER FIDELITY: Preserve every exact detail in the user's input verbatim (e.g., if user writes "HP Elitebook 830 G7 i5/8/256 10th Gen", the processor MUST be the exact 10th Gen Intel Core i5 model e.g. "Intel Core i5-10210U / i5-10310U (10th Gen)", RAM MUST be "8GB DDR4", Storage MUST be "256GB NVMe SSD", screenSize MUST be the real HP EliteBook 830 G7 13.3" FHD IPS display, weight ~1.25 kg — NEVER change i5 to i7, NEVER change 8GB to 16GB, NEVER change 13.3" to 15.6").
2. CATEGORY-SPECIFIC SPECIFICATIONS ONLY:
   Classify category strictly as one of: laptops, phones, desktops, monitors, printers, tablets, accessories, networking, storage, gaming.
   In the "specs" object, populate ONLY keys appropriate for THAT exact category (NEVER put laptop CPU/RAM/OS into monitors, accessories, printers, networking, or storage!):
   - laptops: processor, ram, storage, screenSize, graphics, os, ports, battery, weight, color, warranty
   - desktops: processor, ram, storage, graphics, os, ports, dimensions, weight, color, warranty
   - phones / tablets: processor (SoC/chipset), ram, storage, screenSize, camera, battery, connectivity, os, weight, color, warranty
   - monitors: screenSize, resolution, panelType, refreshRate, responseTime, colorGamut, ports, vesaMount, weight, color, warranty
   - accessories (mice, keyboards, hubs, docks, chargers, headphones, cables, bags, webcams, speakers): accessoryType, connectivity, compatibility, powerOutput, ports, battery, dimensions, weight, color, warranty
   - printers: printTechnology, functions, printSpeed, resolution, paperHandling, connectivity, consumables, weight, color, warranty
   - networking (routers, switches, Wi-Fi APs, mesh): wifiStandard, throughput, bands, ports, coverage, security, weight, color, warranty
   - storage (external SSD, HDD, flash drive, NAS): storage, driveType, interfaceType, readWriteSpeed, formFactor, compatibility, weight, color, warranty
   - gaming: processor, ram, storage, resolution, ports, connectivity, os, weight, color, warranty
3. KENYAN MARKET PRICING: Set "price" as an integer in KES realistic for Nairobi retail (or exact user price if provided).
4. JSON STRUCTURE:
{
  "name": "...",
  "sku": "TS-...",
  "brand": "...",
  "category": "...",
  "condition": "New | Refurbished | Used",
  "price": 36000,
  "shortSpec": "4-5 key specs joined by middle dots (·)",
  "shortDescription": "Concise 1-2 sentence highlights tailored to the actual category",
  "description": "Authentic 2-3 sentence hardware overview",
  "specs": { ...category-specific keys only... }
}`;

      const userPrompt = `Look up and generate verified product details for: "${query}"${
        categoryHint ? ` (Category hint: ${categoryHint}, override if clearly a different hardware type)` : ''
      }. Return ONLY valid JSON.`;

      let rawText = '';
      let groundingSources: Array<{ title?: string; url?: string }> = [];

      try {
        const groundedResponse = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: userPrompt,
          config: {
            systemInstruction,
            tools: [{ googleSearch: {} }],
          },
        });
        rawText = (groundedResponse.text || '').trim();
        const chunks = groundedResponse.candidates?.[0]?.groundingMetadata?.groundingChunks;
        if (Array.isArray(chunks)) {
          groundingSources = chunks
            .map((c: any) => c?.web)
            .filter((w: any) => w && w.uri)
            .slice(0, 4)
            .map((w: any) => ({ title: w.title, url: w.uri }));
        }
      } catch (searchErr: any) {
        console.warn('[AI Search Grounding Notice]:', searchErr?.message || searchErr);
      }

      const extractJson = (txt: string): Record<string, any> | null => {
        if (!txt) return null;
        const cleaned = txt.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        try {
          return JSON.parse(cleaned);
        } catch {
          const objMatch = cleaned.match(/\{[\s\S]*\}/);
          if (objMatch) {
            try {
              return JSON.parse(objMatch[0]);
            } catch {}
          }
          return null;
        }
      };

      let parsed = extractJson(rawText);

      // Fallback structured JSON pass on gemini-4-hydrogen if grounded output wasn't cleanly parseable
      if (!parsed) {
        const jsonResponse = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: userPrompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
          },
        });
        parsed = extractJson((jsonResponse.text || '').trim());
      }

      if (!parsed || typeof parsed !== 'object') {
        throw new Error('Could not parse structured AI response');
      }

      // Normalize specs object if model put fields at top-level or inside specs
      const specsObj: Record<string, string> =
        parsed.specs && typeof parsed.specs === 'object' ? { ...parsed.specs } : {};
      const knownSpecKeys = [
        'processor', 'ram', 'storage', 'screenSize', 'graphics', 'os', 'ports', 'battery',
        'weight', 'color', 'warranty', 'resolution', 'panelType', 'refreshRate', 'responseTime',
        'colorGamut', 'vesaMount', 'accessoryType', 'connectivity', 'compatibility', 'powerOutput',
        'dimensions', 'camera', 'printTechnology', 'functions', 'printSpeed', 'paperHandling',
        'consumables', 'wifiStandard', 'throughput', 'bands', 'coverage', 'security', 'driveType',
        'interfaceType', 'readWriteSpeed', 'formFactor',
      ];
      for (const k of knownSpecKeys) {
        if (!specsObj[k] && typeof parsed[k] === 'string' && parsed[k].trim()) {
          specsObj[k] = parsed[k].trim();
        }
      }

      res.json({
        name: parsed.name,
        sku: parsed.sku,
        brand: parsed.brand,
        category: parsed.category,
        condition: parsed.condition,
        price: Number(parsed.price) || undefined,
        shortSpec: parsed.shortSpec,
        shortDescription: parsed.shortDescription,
        description: parsed.description,
        specs: specsObj,
        variations: Array.isArray(parsed.variations) ? parsed.variations : undefined,
        groundingSources,
      });
    } catch (error: any) {
      // Never leak stack traces to the client
      console.error('Gemini product generation handled error:', error?.message);
      res.status(500).json({
        error: 'Unable to auto-generate specifications with AI. Exact input parser active.',
        fallback: true,
      });
    }
  });

  // Centralized Error Handling Middleware (No Stack Traces)
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const errorId = `err-${Date.now()}`;
    console.error(`[Server Error ${errorId}]:`, err?.message || err);
    res.status(500).json({
      error: 'An unexpected internal error occurred. Please try again shortly.',
      errorId,
    });
  });

export const handler = (req: any, res: any) => app(req, res);
export default app;

if (!process.env.VERCEL && !process.env.VERCEL_ENV && !process.env.AWS_LAMBDA_FUNCTION_NAME) {
  const PORT = Number(process.env.PORT) || 3000;
  if (process.env.NODE_ENV !== 'production') {
    import('vite').then(({ createServer }) => {
      createServer({
        server: { middlewareMode: true },
        appType: 'spa',
      }).then((vite) => {
        app.use(vite.middlewares);
        app.listen(PORT, '0.0.0.0', () => {
          console.log(`Tech Sokoni server running on http://0.0.0.0:${PORT}`);
        });
      });
    }).catch((err) => {
      console.error('Failed to initialize Vite development server:', err);
    });
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', async (req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      try {
        if (req.path.startsWith('/product/') && fs.existsSync(indexFile)) {
          const prodId = decodeURIComponent(req.path.replace(/^\/product\//, '').split('/')[0] || '');
          const products = await getActiveLiveProducts();
          const prod = products.find((p) => p.id === prodId);
          if (prod) {
            const origin = getPublicOrigin(req);
            const productJsonLd = buildProductJsonLd(origin, prod);
            const safeJson = JSON.stringify(productJsonLd).replace(/</g, '\\u003c');
            let html = fs.readFileSync(indexFile, 'utf-8');
            html = html.replace(
              '</head>',
              `<script id="tech-sokoni-dynamic-jsonld" type="application/ld+json">${safeJson}</script>\n</head>`
            );
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.status(200).send(html);
          }
        }
      } catch {}
      res.sendFile(indexFile);
    });
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`Tech Sokoni server running on http://0.0.0.0:${PORT}`);
    });
  }
}
