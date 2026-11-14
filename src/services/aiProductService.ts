import {
  CategoryId,
  ProductCondition,
  ProductVariationGroup,
} from '../types/store';
import {
  ParsedProductResult,
  parseAndEnforceExactUserSpecs,
} from '../utils/exactProductParser';

export type AiGeneratedProductPayload = Partial<ParsedProductResult> & {
  condition?: ProductCondition;
  specs?: Record<string, string>;
  groundingSources?: Array<{ title?: string; url?: string }>;
};

export interface GenerateProductServiceOptions {
  /**
   * Raw product title or specification string provided by the admin.
   */
  productTitle: string;
  /**
   * Optional category hint currently selected in the form.
   */
  categoryHint?: CategoryId;
  /**
   * Whether product variations are explicitly enabled by the admin.
   * Defaults to false so variations are NEVER auto-enabled unless requested.
   */
  includeVariations?: boolean;
}

export interface GeneratedProductFields {
  name: string;
  brand: string;
  category: CategoryId;
  condition: ProductCondition;
  sku: string;
  price: number;
  shortSpec: string;
  shortDescription: string;
  description: string;
  specs: Record<string, string>;
  variations: ProductVariationGroup[];
  groundingSources?: Array<{ title?: string; url?: string }>;
}

/**
 * Dedicated Admin Dashboard AI Service using the web-grounded Gemini API (/api/ai/generate-product)
 * combined with category-aware exact-token verification so every category (Laptops, Monitors,
 * Phones, Accessories, Printers, Networking, Storage) gets accurate, real-world specifications.
 */
export const AiProductService = {
  async generateFromTitle(
    options: GenerateProductServiceOptions
  ): Promise<GeneratedProductFields> {
    const query = options.productTitle.trim();
    if (!query) {
      throw new Error('Please provide a product title to auto-generate fields.');
    }

    let rawAiData: AiGeneratedProductPayload = {};

    try {
      const response = await fetch('/api/ai/generate-product', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: query,
          categoryHint: options.categoryHint,
          includeVariations: Boolean(options.includeVariations),
        }),
      });

      if (response.ok) {
        rawAiData = await response.json();
      }
    } catch {
      // Fallback to deterministic local parser if network/API is unreachable
    }

    const validCategories: CategoryId[] = [
      'laptops',
      'phones',
      'desktops',
      'monitors',
      'printers',
      'tablets',
      'accessories',
      'networking',
      'storage',
      'gaming',
    ];

    const resolvedCategoryHint: CategoryId = validCategories.includes(
      rawAiData.category as CategoryId
    )
      ? (rawAiData.category as CategoryId)
      : options.categoryHint || 'laptops';

    // Strictly enforce every feature/token present in the user's input title while preserving AI category specs
    const enforced = parseAndEnforceExactUserSpecs(
      query,
      {
        ...rawAiData,
        category: resolvedCategoryHint,
      },
      options.categoryHint
    );

    const validConditions: ProductCondition[] = ['New', 'Refurbished', 'Used'];
    const resolvedCondition: ProductCondition = validConditions.includes(
      rawAiData.condition as ProductCondition
    )
      ? (rawAiData.condition as ProductCondition)
      : /\b(refurbished|renewed)\b/i.test(query)
      ? 'Refurbished'
      : /\b(used|pre-owned|ex-uk)\b/i.test(query)
      ? 'Used'
      : 'New';

    return {
      name: enforced.name,
      brand: enforced.brand,
      category: enforced.category,
      condition: resolvedCondition,
      sku: enforced.sku,
      price: enforced.price > 0 ? enforced.price : 35000,
      shortSpec: enforced.shortSpec,
      shortDescription: enforced.shortDescription,
      description: enforced.description,
      specs: enforced.specs || {},
      variations: options.includeVariations ? enforced.variations : [],
      groundingSources: rawAiData.groundingSources,
    };
  },
};
