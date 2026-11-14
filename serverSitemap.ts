import fs from 'fs';
import path from 'path';
import { CategoryInfo, Product } from './src/types/store';

export function escapeXml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function getImageExtensionFromDataUri(dataUri: string): string {
  const match = dataUri.match(/^data:image\/([a-zA-Z0-9.+-]+);base64,/i);
  const subtype = match?.[1]?.toLowerCase() || '';
  if (subtype.includes('png')) return 'png';
  if (subtype.includes('webp')) return 'webp';
  if (subtype.includes('gif')) return 'gif';
  return 'jpg';
}

export function resolveProductImageUrl(product: Product, index: number, origin: string): string {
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

export function buildProductJsonLd(origin: string, product: Product) {
  const finalPrice =
    product.salePrice && Number(product.salePrice) > 0 && Number(product.salePrice) < Number(product.price)
      ? Math.round(Number(product.salePrice))
      : Math.max(0, Math.round(Number(product.price) || 0));

  const images =
    Array.isArray(product.images) && product.images.length > 0
      ? product.images.slice(0, 5).map((_, idx) => resolveProductImageUrl(product, idx, origin))
      : [`${origin}/tech-sokoni-logo.svg`];

  const productUrl = `${origin}/product/${encodeURIComponent(product.id)}`;
  const skuVal = product.sku || product.id;

  const reviewsList = Array.isArray(product.reviews) ? product.reviews : [];
  const reviewCount =
    reviewsList.length > 0
      ? reviewsList.length
      : Number(product.reviewCount) > 0
      ? Number(product.reviewCount)
      : 0;
  const ratingValue =
    reviewsList.length > 0
      ? Number(
          (
            reviewsList.reduce((acc, r) => acc + (Number(r.rating) || 5), 0) / reviewsList.length
          ).toFixed(1)
        )
      : Number(product.rating) > 0
      ? Number(Number(product.rating).toFixed(1))
      : 0;

  const itemCondition =
    product.condition === 'Refurbished'
      ? 'https://schema.org/RefurbishedCondition'
      : product.condition === 'Used'
      ? 'https://schema.org/UsedCondition'
      : 'https://schema.org/NewCondition';

  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    productID: product.id,
    sku: skuVal,
    mpn: skuVal,
    name: product.name,
    description:
      product.description ||
      product.shortDescription ||
      product.shortSpec ||
      `${product.name} available at Tech Sokoni Kenya`,
    image: images,
    url: productUrl,
    brand: {
      '@type': 'Brand',
      name: product.brand || 'Tech Sokoni',
    },
    category: product.category,
    itemCondition,
    offers: {
      '@type': 'Offer',
      url: productUrl,
      priceCurrency: 'KES',
      price: String(finalPrice),
      priceValidUntil: '2027-12-31',
      availability:
        Number(product.stock) > 0
          ? 'https://schema.org/InStock'
          : 'https://schema.org/OutOfStock',
      itemCondition,
      seller: {
        '@type': 'Organization',
        name: 'Tech Sokoni Kenya',
        url: origin,
      },
      shippingDetails: {
        '@type': 'OfferShippingDetails',
        shippingRate: {
          '@type': 'MonetaryAmount',
          value: '0',
          currency: 'KES',
        },
        shippingDestination: {
          '@type': 'DefinedRegion',
          addressCountry: 'KE',
        },
        deliveryTime: {
          '@type': 'ShippingDeliveryTime',
          handlingTime: {
            '@type': 'QuantitativeValue',
            minValue: 0,
            maxValue: 1,
            unitCode: 'DAY',
          },
          transitTime: {
            '@type': 'QuantitativeValue',
            minValue: 0,
            maxValue: 2,
            unitCode: 'DAY',
          },
        },
      },
      hasMerchantReturnPolicy: {
        '@type': 'MerchantReturnPolicy',
        applicableCountry: 'KE',
        returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
        merchantReturnDays: 14,
        returnMethod: 'https://schema.org/ReturnInStore',
        returnFees: 'https://schema.org/FreeReturn',
      },
    },
    ...(reviewCount > 0 && ratingValue > 0
      ? {
          aggregateRating: {
            '@type': 'AggregateRating',
            ratingValue: String(ratingValue),
            reviewCount: String(reviewCount),
            ratingCount: String(reviewCount),
            bestRating: '5',
            worstRating: '1',
          },
        }
      : {}),
  };
}

export function buildDynamicSitemapXml(params: {
  origin: string;
  products: Product[];
  categories: CategoryInfo[];
}): string {
  const { origin, products, categories } = params;
  const activeProducts = products.filter((p) => !p.deletedAt);
  const today = new Date().toISOString().slice(0, 10);

  const staticRoutes = [
    { path: '/', priority: '1.0', changefreq: 'daily' },
    { path: '/deals', priority: '0.85', changefreq: 'daily' },
    { path: '/book-viewing', priority: '0.8', changefreq: 'weekly' },
    { path: '/track-shipment', priority: '0.6', changefreq: 'weekly' },
    { path: '/about', priority: '0.7', changefreq: 'monthly' },
    { path: '/contact', priority: '0.7', changefreq: 'monthly' },
    { path: '/faq', priority: '0.7', changefreq: 'monthly' },
    { path: '/warranty', priority: '0.7', changefreq: 'monthly' },
    { path: '/delivery-policy', priority: '0.65', changefreq: 'monthly' },
    { path: '/return-policy', priority: '0.65', changefreq: 'monthly' },
    { path: '/privacy-policy', priority: '0.5', changefreq: 'yearly' },
    { path: '/terms', priority: '0.5', changefreq: 'yearly' },
  ];

  // Dynamically index ONLY active product categories that currently contain live inventory
  const activeCategorySet = new Set(
    activeProducts.map((p) => String(p.category || '').trim()).filter(Boolean)
  );
  const matchedActiveCategories = categories
    .map((c) => c.id)
    .filter((id) => activeCategorySet.has(id));
  for (const id of activeCategorySet) {
    if (!matchedActiveCategories.includes(id as any)) {
      matchedActiveCategories.push(id as any);
    }
  }

  const categoryRoutes: { path: string; priority: string; changefreq: string }[] = [];
  if (activeProducts.length > 0) {
    categoryRoutes.push({
      path: '/category/all',
      priority: '0.9',
      changefreq: 'daily',
    });
  }
  for (const catId of matchedActiveCategories) {
    categoryRoutes.push({
      path: `/category/${encodeURIComponent(catId)}`,
      priority: '0.85',
      changefreq: 'daily',
    });
  }

  const pageXml = [...staticRoutes, ...categoryRoutes]
    .map(
      (r) => `  <url>
    <loc>${escapeXml(`${origin}${r.path}`)}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>${r.changefreq}</changefreq>
    <priority>${r.priority}</priority>
  </url>`
    )
    .join('\n');

  const productXml = activeProducts
    .map((p) => {
      const imageEntries = (Array.isArray(p.images) && p.images.length > 0 ? p.images.slice(0, 5) : [undefined])
        .map(
          (_, idx) => `    <image:image>
      <image:loc>${escapeXml(resolveProductImageUrl(p, idx, origin))}</image:loc>
      <image:title>${escapeXml(p.name)}</image:title>
    </image:image>`
        )
        .join('\n');

      return `  <url>
    <loc>${escapeXml(`${origin}/product/${encodeURIComponent(p.id)}`)}</loc>
    <lastmod>${today}</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.9</priority>
${imageEntries}
  </url>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${pageXml}
${productXml}
</urlset>
`;
}

export function syncRootSitemapFile(params: {
  origin?: string;
  products: Product[];
  categories: CategoryInfo[];
}): void {
  const isServerless = Boolean(
    process.env.VERCEL ||
      process.env.VERCEL_ENV ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.LAMBDA_TASK_ROOT
  );
  if (isServerless) return;

  try {
    const xml = buildDynamicSitemapXml({
      origin: params.origin || 'https://techsokoni.com',
      products: params.products,
      categories: params.categories,
    });
    const rootSitemapPath = path.resolve(process.cwd(), 'sitemap.xml');
    fs.writeFileSync(rootSitemapPath, xml, 'utf-8');
  } catch {
    // Ignore on read-only filesystems
  }
}
