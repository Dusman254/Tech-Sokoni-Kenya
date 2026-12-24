import zlib from 'node:zlib';
import { Product } from './src/types/store';

export interface ChatGptFeedItem {
  item_id: string;
  title: string;
  description: string;
  url: string;
  brand: string;
  seller_name: string;
  seller_url: string;
  image_url: string;
  additional_image_urls: string[];
  availability: 'in_stock' | 'out_of_stock';
  price: string;
  sale_price?: string;
  condition: 'new' | 'refurbished' | 'used';
  product_category: string;
  mpn: string;
  target_countries: string[];
  store_country: string;
  is_eligible_search: boolean;
  is_eligible_checkout: boolean;
  seller_privacy_policy: string;
  seller_tos: string;
  return_policy: string;
  color?: string;
  weight?: string;
}

const FEED_COLUMNS: Array<keyof ChatGptFeedItem> = [
  'item_id',
  'title',
  'description',
  'url',
  'brand',
  'seller_name',
  'seller_url',
  'image_url',
  'additional_image_urls',
  'availability',
  'price',
  'sale_price',
  'condition',
  'product_category',
  'mpn',
  'target_countries',
  'store_country',
  'is_eligible_search',
  'is_eligible_checkout',
  'seller_privacy_policy',
  'seller_tos',
  'return_policy',
  'color',
  'weight',
];

function cleanSingleLine(value: unknown, maxLen: number): string {
  return String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function escapeTsvCell(value: string): string {
  return value.replace(/[\t\r\n]+/g, ' ').trim();
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatSpecLabelForFeed(key: string): string {
  return key
    .replace(/([A-Z])/g, ' $1')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

export function buildChatGptFeedRows(params: {
  products: Product[];
  origin: string;
  resolveProductImageUrl: (product: Product, index: number, origin: string) => string;
  getProductCategory: (categoryId: string) => string;
}): ChatGptFeedItem[] {
  const { products, origin, resolveProductImageUrl, getProductCategory } = params;
  const cleanOrigin = origin.replace(/\/+$/, '');

  return products
    .filter((p) => p && p.id && p.name && !p.deletedAt)
    .map((p) => {
      const basePrice = Math.max(0, Number(p.price) || 0);
      const salePriceNum =
        p.salePrice && Number(p.salePrice) > 0 && Number(p.salePrice) < basePrice
          ? Number(p.salePrice)
          : null;

      const primaryImage = resolveProductImageUrl(p, 0, cleanOrigin);
      const extraImages = (Array.isArray(p.images) ? p.images.slice(1, 6) : [])
        .map((_, i) => resolveProductImageUrl(p, i + 1, cleanOrigin))
        .filter((url) => url && url !== primaryImage && /^https?:\/\//i.test(url));

      const specSummary = Object.entries(p.specs || {})
        .filter(([, val]) => typeof val === 'string' && val.trim().length > 0)
        .slice(0, 10)
        .map(([k, val]) => `${formatSpecLabelForFeed(k)}: ${cleanSingleLine(val, 140)}`)
        .join('. ');

      const rawDescription = [
        p.description || p.shortDescription || p.shortSpec || p.name,
        p.shortSpec && !String(p.description || '').includes(p.shortSpec) ? p.shortSpec : '',
        specSummary,
      ]
        .filter(Boolean)
        .join(' ');

      const condition: ChatGptFeedItem['condition'] =
        p.condition === 'Refurbished'
          ? 'refurbished'
          : p.condition === 'Used'
          ? 'used'
          : 'new';

      const item: ChatGptFeedItem = {
        item_id: cleanSingleLine(p.id, 128),
        title: cleanSingleLine(p.name, 150),
        description: cleanSingleLine(rawDescription, 4900) || cleanSingleLine(p.name, 150),
        url: `${cleanOrigin}/product/${encodeURIComponent(p.id)}`,
        brand: cleanSingleLine(p.brand || 'Tech Sokoni', 70),
        seller_name: 'Tech Sokoni Kenya',
        seller_url: cleanOrigin,
        image_url: primaryImage,
        additional_image_urls: extraImages,
        availability: Number(p.stock) > 0 ? 'in_stock' : 'out_of_stock',
        price: `${basePrice.toFixed(2)} KES`,
        condition,
        product_category: getProductCategory(p.category),
        mpn: cleanSingleLine(p.sku || p.id, 70),
        target_countries: ['KE'],
        store_country: 'KE',
        is_eligible_search: true,
        is_eligible_checkout: false,
        seller_privacy_policy: `${cleanOrigin}/privacy`,
        seller_tos: `${cleanOrigin}/terms`,
        return_policy: `${cleanOrigin}/returns`,
      };

      if (salePriceNum !== null) {
        item.sale_price = `${salePriceNum.toFixed(2)} KES`;
      }
      if (p.specs?.color && p.specs.color.trim()) {
        item.color = cleanSingleLine(p.specs.color, 60);
      }
      if (p.specs?.weight && p.specs.weight.trim()) {
        item.weight = cleanSingleLine(p.specs.weight, 40);
      }

      return item;
    });
}

function serializeCellForTabular(item: ChatGptFeedItem, col: keyof ChatGptFeedItem): string {
  const val = item[col];
  if (val === undefined || val === null) return '';
  if (col === 'additional_image_urls' && Array.isArray(val)) {
    return val.map((u) => u.replace(/,/g, '%2C')).join(',');
  }
  if (Array.isArray(val)) {
    return val.join(',');
  }
  if (typeof val === 'boolean') {
    return val ? 'true' : 'false';
  }
  return String(val);
}

export function serializeChatGptJsonl(rows: ChatGptFeedItem[]): string {
  return rows
    .map((item) => {
      const clean: Record<string, unknown> = {};
      for (const col of FEED_COLUMNS) {
        const val = item[col];
        if (val === undefined || val === null) continue;
        if (typeof val === 'string' && val.trim() === '') continue;
        if (col === 'additional_image_urls' && Array.isArray(val) && val.length === 0) continue;
        clean[col] = val;
      }
      return JSON.stringify(clean);
    })
    .join('\n');
}

export function serializeChatGptCsv(rows: ChatGptFeedItem[]): string {
  const header = FEED_COLUMNS.join(',');
  const lines = rows.map((item) =>
    FEED_COLUMNS.map((col) => escapeCsvCell(serializeCellForTabular(item, col))).join(',')
  );
  return [header, ...lines].join('\n');
}

export function serializeChatGptTsv(rows: ChatGptFeedItem[]): string {
  const header = FEED_COLUMNS.join('\t');
  const lines = rows.map((item) =>
    FEED_COLUMNS.map((col) => escapeTsvCell(serializeCellForTabular(item, col))).join('\t')
  );
  return [header, ...lines].join('\n');
}

export function gzipUtf8(content: string): Buffer {
  return zlib.gzipSync(Buffer.from(content, 'utf-8'));
}

export function getFeedDirectoryEntries(origin: string) {
  const cleanOrigin = origin.replace(/\/+$/, '');
  return {
    chatgpt: [
      {
        label: 'ChatGPT Product Feed (JSONL GZ — Recommended)',
        format: '.jsonl.gz',
        url: `${cleanOrigin}/feeds/openai-products.jsonl.gz`,
      },
      {
        label: 'ChatGPT Product Feed (CSV GZ)',
        format: '.csv.gz',
        url: `${cleanOrigin}/feeds/openai-products.csv.gz`,
      },
      {
        label: 'ChatGPT Product Feed (TSV GZ)',
        format: '.tsv.gz',
        url: `${cleanOrigin}/feeds/openai-products.tsv.gz`,
      },
      {
        label: 'ChatGPT Product Feed (CSV)',
        format: '.csv',
        url: `${cleanOrigin}/feeds/openai-products.csv`,
      },
      {
        label: 'ChatGPT Product Feed (TSV)',
        format: '.tsv',
        url: `${cleanOrigin}/feeds/openai-products.tsv`,
      },
      {
        label: 'ChatGPT Product Feed (Tab-Separated TXT)',
        format: '.txt',
        url: `${cleanOrigin}/feeds/openai-products.txt`,
      },
    ],
    google: [
      {
        label: 'Google Merchant Center XML Feed',
        format: '.xml',
        url: `${cleanOrigin}/feeds/google-merchant.xml`,
      },
      {
        label: 'Google Search Console XML Sitemap',
        format: '.xml',
        url: `${cleanOrigin}/sitemap.xml`,
      },
      {
        label: 'Robots Directives',
        format: '.txt',
        url: `${cleanOrigin}/robots.txt`,
      },
    ],
  };
}

export function buildFeedsIndexHtml(origin: string, productCount: number): string {
  const dir = getFeedDirectoryEntries(origin);
  const renderRows = (items: Array<{ label: string; format: string; url: string }>) =>
    items
      .map(
        (item) => `
      <div class="row">
        <div>
          <div class="label">${escapeHtml(item.label)} <span class="fmt">${escapeHtml(item.format)}</span></div>
          <a class="url" href="${escapeHtml(item.url)}">${escapeHtml(item.url)}</a>
        </div>
        <button type="button" onclick="navigator.clipboard?.writeText('${escapeHtml(item.url)}');this.textContent='Copied';setTimeout(()=>this.textContent='Copy URL',1600);">Copy URL</button>
      </div>`
      )
      .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Tech Sokoni Kenya — Live Product Feeds</title>
  <style>
    body{font-family:ui-sans-serif,system-ui,-apple-system,sans-serif;background:#F4F3EF;color:#141413;margin:0;padding:40px 20px;line-height:1.5}
    .wrap{max-width:860px;margin:0 auto}
    h1{font-size:28px;margin:0 0 8px}
    p{color:#5E5D59;margin:0 0 28px}
    h2{font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:#6E6D68;margin:28px 0 12px}
    .card{background:#fff;border:1px solid rgba(20,20,19,.12);padding:8px 18px}
    .row{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:14px 0;border-bottom:1px solid rgba(20,20,19,.08)}
    .row:last-child{border-bottom:0}
    .label{font-weight:600;font-size:14px}
    .fmt{font-family:ui-monospace,monospace;font-size:11px;color:#6E6D68;font-weight:400;margin-left:6px}
    .url{font-family:ui-monospace,monospace;font-size:12px;color:#1F6F43;word-break:break-all}
    button{background:#141413;color:#F4F3EF;border:0;padding:8px 14px;font-size:11px;letter-spacing:.08em;text-transform:uppercase;cursor:pointer;white-space:nowrap}
    button:hover{background:#2B2B28}
    @media(max-width:600px){.row{flex-direction:column;align-items:flex-start}}
  </style>
</head>
<body>
  <div class="wrap">
    <h1>Tech Sokoni Kenya — Live Product Feeds</h1>
    <p>Currently serving <strong>${productCount}</strong> active products directly from your live catalog. Use one of the direct file links below instead of <code>/feeds</code>.</p>
    <h2>ChatGPT / OpenAI Shopping Feeds</h2>
    <div class="card">${renderRows(dir.chatgpt)}</div>
    <h2>Google Merchant Center &amp; Search Console</h2>
    <div class="card">${renderRows(dir.google)}</div>
  </div>
</body>
</html>`;
}
