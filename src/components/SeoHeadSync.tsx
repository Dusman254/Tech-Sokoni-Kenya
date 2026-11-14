import React, { useEffect } from 'react';
import { useStore } from '../context/StoreContext';
import { getPageTitleForRoute, getUrlForRoute } from '../utils/urlRouter';
import { Product } from '../types/store';

function getCrawlableImageUrl(origin: string, product: Product, index = 0): string {
  const raw = product.images?.[index];
  if (raw && (raw.startsWith('https://') || raw.startsWith('http://'))) {
    return raw;
  }
  return `${origin}/media/products/${encodeURIComponent(product.id)}/${index}.jpg`;
}

function mapSchemaCondition(condition?: string): string {
  if (condition === 'Refurbished' || condition === 'Open Box') {
    return 'https://schema.org/RefurbishedCondition';
  }
  if (condition === 'Used') {
    return 'https://schema.org/UsedCondition';
  }
  return 'https://schema.org/NewCondition';
}

function buildProductSchema(origin: string, product: Product, finalPrice: number) {
  const images =
    product.images && product.images.length > 0
      ? product.images.slice(0, 5).map((_, idx) => getCrawlableImageUrl(origin, product, idx))
      : [`${origin}/media/products/${encodeURIComponent(product.id)}/0.jpg`];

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
            reviewsList.reduce((acc, r) => acc + (Number(r.rating) || 5), 0) /
            reviewsList.length
          ).toFixed(1)
        )
      : Number(product.rating) > 0
      ? Number(Number(product.rating).toFixed(1))
      : 0;

  const additionalProperty = [
    product.specs?.processor ? { '@type': 'PropertyValue', name: 'Processor', value: product.specs.processor } : null,
    product.specs?.ram ? { '@type': 'PropertyValue', name: 'RAM', value: product.specs.ram } : null,
    product.specs?.storage ? { '@type': 'PropertyValue', name: 'Storage', value: product.specs.storage } : null,
    product.specs?.screenSize ? { '@type': 'PropertyValue', name: 'Display', value: product.specs.screenSize } : null,
    product.specs?.os ? { '@type': 'PropertyValue', name: 'Operating System', value: product.specs.os } : null,
    product.specs?.warranty ? { '@type': 'PropertyValue', name: 'Warranty', value: product.specs.warranty } : null,
  ].filter(Boolean);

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
    itemCondition: mapSchemaCondition(product.condition),
    ...(additionalProperty.length > 0 ? { additionalProperty } : {}),
    offers: {
      '@type': 'Offer',
      url: productUrl,
      priceCurrency: 'KES',
      price: String(finalPrice),
      priceValidUntil: '2027-12-31',
      availability:
        product.stock > 0
          ? 'https://schema.org/InStock'
          : 'https://schema.org/OutOfStock',
      itemCondition: mapSchemaCondition(product.condition),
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
    ...(reviewsList.length > 0
      ? {
          review: reviewsList.slice(0, 10).map((r) => ({
            '@type': 'Review',
            author: {
              '@type': 'Person',
              name: r.author || 'Verified Tech Sokoni Customer',
            },
            datePublished: r.date || new Date().toISOString().slice(0, 10),
            name: r.title || `${product.name} Review`,
            reviewBody: r.comment || '',
            reviewRating: {
              '@type': 'Rating',
              ratingValue: String(r.rating || 5),
              bestRating: '5',
              worstRating: '1',
            },
          })),
        }
      : {}),
  };
}

export const SeoHeadSync: React.FC = () => {
  const { route, products, categories, getEffectivePricing } = useStore();

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const origin = window.location.origin;
    const canonicalPath = getUrlForRoute(route);
    const canonicalUrl = `${origin}${canonicalPath}`;

    // 1. Sync Canonical Link
    let canonicalEl = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
    if (!canonicalEl) {
      canonicalEl = document.createElement('link');
      canonicalEl.rel = 'canonical';
      document.head.appendChild(canonicalEl);
    }
    canonicalEl.href = canonicalUrl;

    // 2. Determine dynamic Title, Description, OG Type & Image
    let title = getPageTitleForRoute(route);
    let description =
      'Genuine laptops, smartphones, desktops, and studio hardware in Nairobi, Kenya. Lipa Na M-Pesa Till 9309020 & free nationwide delivery with 6-month warranty.';
    let ogImage = `${origin}/tech-sokoni-logo.svg`;
    let ogType = 'website';

    const activeProd =
      route.page === 'product'
        ? products.find((p) => p.id === route.productId) || products[0]
        : undefined;

    if (route.page === 'product' && activeProd) {
      const pricing = getEffectivePricing(activeProd);
      title = `${activeProd.name} — KSh ${pricing.finalPrice.toLocaleString()} | Tech Sokoni Kenya`;
      description = `${activeProd.shortDescription || activeProd.shortSpec} KSh ${pricing.finalPrice.toLocaleString()} with 6-month warranty and same-day Nairobi delivery.`;
      ogImage = getCrawlableImageUrl(origin, activeProd, 0);
      ogType = 'product';
    } else if (route.page === 'info' && route.section === 'returns') {
      description =
        'Tech Sokoni Kenya 14-day return & exchange policy and 30-day factory defect replacement guarantee at Kenyatta Pioneer Bldg Shop 514, Nairobi.';
    } else if (products.length > 0) {
      ogImage = getCrawlableImageUrl(origin, products[0], 0);
    }

    document.title = title;

    const setMeta = (selector: string, attrName: string, attrVal: string, content: string) => {
      let el = document.querySelector(selector) as HTMLMetaElement | null;
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute(attrName, attrVal);
        document.head.appendChild(el);
      }
      el.content = content;
    };

    const removeMeta = (selector: string) => {
      const el = document.querySelector(selector);
      if (el) el.remove();
    };

    setMeta('meta[name="description"]', 'name', 'description', description);
    setMeta('meta[property="og:type"]', 'property', 'og:type', ogType);
    setMeta('meta[property="og:title"]', 'property', 'og:title', title);
    setMeta('meta[property="og:description"]', 'property', 'og:description', description);
    setMeta('meta[property="og:url"]', 'property', 'og:url', canonicalUrl);
    setMeta('meta[property="og:image"]', 'property', 'og:image', ogImage);
    setMeta('meta[name="twitter:title"]', 'name', 'twitter:title', title);
    setMeta('meta[name="twitter:description"]', 'name', 'twitter:description', description);
    setMeta('meta[name="twitter:image"]', 'name', 'twitter:image', ogImage);

    if (route.page === 'product' && activeProd) {
      const pricing = getEffectivePricing(activeProd);
      setMeta('meta[property="product:price:amount"]', 'property', 'product:price:amount', String(pricing.finalPrice));
      setMeta('meta[property="product:price:currency"]', 'property', 'product:price:currency', 'KES');
      setMeta(
        'meta[property="product:availability"]',
        'property',
        'product:availability',
        activeProd.stock > 0 ? 'instock' : 'oos'
      );
    } else {
      removeMeta('meta[property="product:price:amount"]');
      removeMeta('meta[property="product:price:currency"]');
      removeMeta('meta[property="product:availability"]');
    }

    // 3. Inject Dynamic Schema.org JSON-LD for Google Search Console Rich Results
    const scriptId = 'tech-sokoni-dynamic-jsonld';
    let scriptEl = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (!scriptEl) {
      scriptEl = document.createElement('script');
      scriptEl.id = scriptId;
      scriptEl.type = 'application/ld+json';
      document.head.appendChild(scriptEl);
    }

    const breadcrumbId = 'tech-sokoni-breadcrumb-jsonld';
    let breadcrumbEl = document.getElementById(breadcrumbId) as HTMLScriptElement | null;

    if (route.page === 'product' && activeProd) {
      const pricing = getEffectivePricing(activeProd);
      const productJsonLd = buildProductSchema(origin, activeProd, pricing.finalPrice);
      scriptEl.textContent = JSON.stringify(productJsonLd);

      if (!breadcrumbEl) {
        breadcrumbEl = document.createElement('script');
        breadcrumbEl.id = breadcrumbId;
        breadcrumbEl.type = 'application/ld+json';
        document.head.appendChild(breadcrumbEl);
      }
      const catInfo = categories.find((c) => c.id === activeProd.category);
      breadcrumbEl.textContent = JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Home',
            item: `${origin}/`,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: catInfo?.name || activeProd.category,
            item: `${origin}/category/${encodeURIComponent(activeProd.category)}`,
          },
          {
            '@type': 'ListItem',
            position: 3,
            name: activeProd.name,
            item: `${origin}/product/${encodeURIComponent(activeProd.id)}`,
          },
        ],
      });
    } else {
      if (breadcrumbEl) {
        breadcrumbEl.remove();
      }
      const graphs: any[] = [];
      if (route.page !== 'admin' && products.length > 0) {
        const listProducts =
          route.page === 'category' && route.categoryId !== 'all'
            ? products.filter((p) => p.category === route.categoryId)
            : products;

        graphs.push({
          '@context': 'https://schema.org',
          '@type': 'ItemList',
          name: 'Tech Sokoni Kenya Live Showroom Catalog',
          numberOfItems: listProducts.length,
          itemListElement: listProducts.slice(0, 50).map((prod, idx) => {
            const pricing = getEffectivePricing(prod);
            return {
              '@type': 'ListItem',
              position: idx + 1,
              url: `${origin}/product/${encodeURIComponent(prod.id)}`,
              item: buildProductSchema(origin, prod, pricing.finalPrice),
            };
          }),
        });
      }

      if (route.page === 'info' && route.section === 'faq') {
        graphs.push({
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: [
            {
              '@type': 'Question',
              name: 'Where is Tech Sokoni located in Nairobi?',
              acceptedAnswer: {
                '@type': 'Answer',
                text: 'Visit our Nairobi CBD showroom at Kenyatta Pioneer Building, 5th Floor, Shop 514, Kenyatta Avenue (Next to I&M Building).',
              },
            },
            {
              '@type': 'Question',
              name: 'How does Payment on Delivery and M-Pesa work?',
              acceptedAnswer: {
                '@type': 'Answer',
                text: 'You can inspect your laptop or phone upon arrival before paying via Cash or Lipa Na M-Pesa Buy Goods Till 9309020.',
              },
            },
            {
              '@type': 'Question',
              name: 'Do Tech Sokoni products come with warranty?',
              acceptedAnswer: {
                '@type': 'Answer',
                text: 'Yes, every system includes a 6-month official Tech Sokoni local and manufacturer warranty plus a 14-day return and exchange policy.',
              },
            },
          ],
        });
      }

      scriptEl.textContent = graphs.length > 0 ? JSON.stringify(graphs) : '';
    }
  }, [route, products, categories, getEffectivePricing]);

  return null;
};
