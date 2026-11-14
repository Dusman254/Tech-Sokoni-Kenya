import { Product } from './src/types/store';

const FIRESTORE_PROJECT_ID = 'techsokonikenya';
const FIRESTORE_PRODUCTS_URL = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents/products?pageSize=150`;

export const LEGACY_MOCK_PRODUCT_IDS = new Set([
  'prod-macbook-pro-16-m3',
  'prod-dell-xps-15-9530',
  'prod-hp-elitebook-840-g10',
  'prod-lenovo-thinkpad-x1-carbon-gen11',
  'prod-1792490891419-ibu1',
  'prod-1792510772392-akqa',
  'test-cross-browser-phone-prod-1',
  'connectivity-probe',
]);

let cachedProducts: Product[] | null = null;
let cacheTimestamp = 0;
const CACHE_TTL_MS = 20_000;

export function invalidateFirestoreProductsCache(): void {
  cachedProducts = null;
  cacheTimestamp = 0;
}

function decodeFirestoreValue(val: any): any {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('nullValue' in val) return undefined;
  if ('arrayValue' in val) {
    return (val.arrayValue?.values || [])
      .map(decodeFirestoreValue)
      .filter((v: any) => v !== undefined);
  }
  if ('mapValue' in val) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val.mapValue?.fields || {})) {
      const dec = decodeFirestoreValue(v);
      if (dec !== undefined) out[k] = dec;
    }
    return out;
  }
  return undefined;
}

export function isCleanRealProduct(p: Partial<Product> & { test?: boolean }): p is Product {
  if (!p || !p.id || !p.name) return false;
  if (p.test === true) return false;
  if (LEGACY_MOCK_PRODUCT_IDS.has(p.id)) return false;
  if (typeof p.name === 'string' && p.name.includes('(Test Sync)')) return false;
  return true;
}

export async function fetchLiveProductsFromFirestore(): Promise<Product[] | null> {
  const now = Date.now();
  if (cachedProducts && now - cacheTimestamp < CACHE_TTL_MS) {
    return cachedProducts;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(FIRESTORE_PRODUCTS_URL, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return cachedProducts;

    const json = await res.json();
    const docs = Array.isArray(json.documents) ? json.documents : [];
    const parsed: Product[] = [];

    for (const doc of docs) {
      const id = String(doc.name || '').split('/').pop() || '';
      const raw = decodeFirestoreValue({ mapValue: { fields: doc.fields || {} } }) || {};
      raw.id = id;
      if (isCleanRealProduct(raw)) {
        parsed.push(raw as Product);
      }
    }

    if (parsed.length > 0) {
      cachedProducts = parsed;
      cacheTimestamp = now;
      return parsed;
    }
    return cachedProducts;
  } catch {
    return cachedProducts;
  }
}
