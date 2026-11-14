import { STUDIO_IMAGES } from '../data/initialCatalog';
import {
  CategoryId,
  ProductCondition,
  ProductVariationGroup,
} from '../types/store';
import { getSpecFieldsForCategory } from './categorySpecsConfig';

export interface ParsedProductResult {
  name: string;
  sku: string;
  brand: string;
  category: CategoryId;
  condition?: ProductCondition;
  price: number;
  shortSpec: string;
  shortDescription: string;
  description: string;
  specs?: Record<string, string>;
  processor: string;
  ram: string;
  storage: string;
  screenSize: string;
  color: string;
  os: string;
  graphics: string;
  ports: string;
  battery: string;
  weight: string;
  warranty: string;
  variations: ProductVariationGroup[];
  defaultImg: string;
  groundingSources?: Array<{ title?: string; url?: string }>;
}

const VALID_CATEGORIES: CategoryId[] = [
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

function detectCategoryFromInput(
  text: string,
  aiCategory?: string,
  categoryHint?: CategoryId
): { category: CategoryId; skuPrefix: string; defaultImg: string } {
  let detectedCategory: CategoryId =
    VALID_CATEGORIES.includes(aiCategory as CategoryId)
      ? (aiCategory as CategoryId)
      : categoryHint || 'laptops';

  const isExplicitLaptop =
    /\b(laptop|macbook|notebook|elitebook|probook|thinkpad|latitude|inspiron|xps\s*1[3456]|zbook|spectre|envy|pavilion|zenbook|vivobook|surface\s+laptop|chromebook)\b/i.test(
      text
    );

  if (!isExplicitLaptop) {
    if (
      /\b(iphone|galaxy\s+s\d|galaxy\s+a\d|galaxy\s+z|pixel\s+\d|redmi|xiaomi|infinix|tecno|oneplus|smartphone|oppo|vivo|realme|nokia)\b/i.test(
        text
      )
    ) {
      detectedCategory = 'phones';
    } else if (
      /\b(monitor|ultrasharp|odyssey|proart|ultragear|curved\s+display|4k\s+display|gaming\s+monitor|qhd\s+monitor)\b/i.test(
        text
      )
    ) {
      detectedCategory = 'monitors';
    } else if (
      /\b(printer|laserjet|officejet|pixma|ecotank|scanner|copier|toner|cartridge|all-in-one\s+printer)\b/i.test(
        text
      )
    ) {
      detectedCategory = 'printers';
    } else if (/\b(ipad|tablet|galaxy\s+tab|surface\s+pro|lenovo\s+tab)\b/i.test(text)) {
      detectedCategory = 'tablets';
    } else if (
      /\b(router|wifi|wi-fi|mesh|switch|unifi|mikrotik|tp-link|starlink|access\s+point|modem|orbi|deco)\b/i.test(
        text
      )
    ) {
      detectedCategory = 'networking';
    } else if (
      /\b(external\s+ssd|portable\s+ssd|hard\s+drive|external\s+hdd|flash\s+drive|nvme\s+enclosure|nas|sandisk\s+extreme|samsung\s+t[79]|crucial\s+x\d|seagate|western\s+digital|wd\s+my\s+passport)\b/i.test(
        text
      )
    ) {
      detectedCategory = 'storage';
    } else if (
      /\b(headphone|headset|earbud|airpods|wh-1000|keyboard|mouse|mx\s+master|charger|gan\s+charger|power\s*bank|cable|adapter|hub|dock|docking\s+station|speaker|webcam|backpack|sleeve|laptop\s+bag|stand|cooling\s+pad|stylus|apple\s+pencil)\b/i.test(
        text
      )
    ) {
      detectedCategory = 'accessories';
    } else if (
      /\b(mac\s+studio|mac\s+mini|imac|optiplex|prodesk|elitedesk|thinkcentre|workstation|desktop|all-in-one\s+pc|tower\s+pc)\b/i.test(
        text
      )
    ) {
      detectedCategory = 'desktops';
    } else if (
      /\b(ps5|playstation|xbox|nintendo\s+switch|steam\s+deck|rog\s+ally|gaming\s+console)\b/i.test(
        text
      )
    ) {
      detectedCategory = 'gaming';
    }
  }

  const skuPrefixMap: Record<CategoryId, string> = {
    laptops: 'LPT',
    phones: 'PHN',
    desktops: 'DSK',
    monitors: 'MON',
    printers: 'PRT',
    tablets: 'TBL',
    accessories: 'ACC',
    networking: 'NET',
    storage: 'STR',
    gaming: 'GAM',
  };

  const imgMap: Partial<Record<CategoryId, string>> = {
    laptops: STUDIO_IMAGES.laptopPro,
    phones: STUDIO_IMAGES.smartphoneUltra,
    monitors: STUDIO_IMAGES.monitorStudio,
    printers: STUDIO_IMAGES.printerLaser,
    tablets: STUDIO_IMAGES.tabletPro,
    networking: STUDIO_IMAGES.networkingRouter,
    accessories: STUDIO_IMAGES.headphonesAnc,
    desktops: STUDIO_IMAGES.desktopWorkstation,
  };

  return {
    category: detectedCategory,
    skuPrefix: skuPrefixMap[detectedCategory] || 'HW',
    defaultImg: imgMap[detectedCategory] || STUDIO_IMAGES.laptopPro,
  };
}

/**
 * Extracts exact user-written specifications from a raw input string
 * and merges/enforces them onto AI-generated fields WITHOUT overwriting
 * non-laptop categories with bogus laptop hardware specs.
 */
export function parseAndEnforceExactUserSpecs(
  rawInput: string,
  aiCandidate?: Partial<ParsedProductResult>,
  categoryHint?: CategoryId
): ParsedProductResult {
  const text = rawInput.trim();
  const { category: detectedCategory, skuPrefix, defaultImg } = detectCategoryFromInput(
    text,
    aiCandidate?.category,
    categoryHint
  );

  // 2. Detect Brand explicitly mentioned by user
  const brandPatterns: Array<[RegExp, string]> = [
    [/\b(apple|macbook|iphone|ipad|imac|airpods|mac\s+studio|mac\s+mini)\b/i, 'Apple'],
    [/\b(hp|hewlett|elitebook|probook|spectre|envy|pavilion|omen|victus|laserjet|zbook)\b/i, 'HP'],
    [/\b(dell|xps|latitude|inspiron|alienware|optiplex|precision|vostro|ultrasharp)\b/i, 'Dell'],
    [/\b(lenovo|thinkpad|ideapad|yoga|legion|thinkbook|thinkcentre)\b/i, 'Lenovo'],
    [/\b(samsung|galaxy|odyssey)\b/i, 'Samsung'],
    [/\b(asus|zenbook|vivobook|rog|tuf|proart)\b/i, 'ASUS'],
    [/\b(acer|swift|aspire|predator|nitro)\b/i, 'Acer'],
    [/\b(microsoft|surface|xbox)\b/i, 'Microsoft'],
    [/\b(sony|playstation|ps5|bravia|wh-1000)\b/i, 'Sony'],
    [/\b(google|pixel)\b/i, 'Google'],
    [/\b(canon|pixma|imageprograf)\b/i, 'Canon'],
    [/\b(epson|ecotank)\b/i, 'Epson'],
    [/\b(lg|ultrapc|gram|ultragear)\b/i, 'LG'],
    [/\b(ubiquiti|unifi)\b/i, 'Ubiquiti'],
    [/\b(tp-link|archer|deco)\b/i, 'TP-Link'],
    [/\b(logitech|mx\s+master|mx\s+keys)\b/i, 'Logitech'],
    [/\b(anker|ugreen|baseus|belkin)\b/i, 'Anker'],
    [/\b(keychron)\b/i, 'Keychron'],
    [/\b(sandisk|crucial|seagate|western\s+digital|kingston)\b/i, 'SanDisk'],
    [/\b(benq|aoc|msi|viewsonic|philips)\b/i, 'BenQ'],
  ];

  let explicitBrand = '';
  for (const [regex, brandName] of brandPatterns) {
    if (regex.test(text)) {
      explicitBrand = brandName;
      break;
    }
  }
  const finalBrand = explicitBrand || aiCandidate?.brand || 'Tech Sokoni';

  // Extract generation hint e.g. "10th Gen", "11th Gen"
  const genMatch = text.match(/\b(\d{1,2})(?:st|nd|rd|th)\s+gen\b/i);
  const genLabel = genMatch ? `${genMatch[1]}th Gen`.replace(/^1th/, '1st').replace(/^2th/, '2nd').replace(/^3th/, '3rd').replace(/^11th|^12th|^13th/, (m) => m) : '';

  // 3. Extract Explicit Processor if written by user (handles both "Core i5" and shorthand "i5" + "10th Gen")
  const cpuMatch =
    text.match(
      /\b((?:intel\s+)?core\s+(?:ultra\s+[579]|i[3579])(?:\s*-\s*\w+|\s+\d{4,5}\w*)?(?:\s+\d+(?:st|nd|rd|th)\s+gen)?)/i
    ) ||
    text.match(/\b(i[3579])(?:\s*-\s*\w+)?(?:\s+\d+(?:st|nd|rd|th)\s+gen)?(?=\b|[/\s,-])/i) ||
    text.match(/\b(apple\s+m[1234](?:\s+(?:pro|max|ultra))?|\bm[1234]\s+(?:pro|max|ultra)|\bm[1234](?:\s+chip)?)\b/i) ||
    text.match(/\b((?:amd\s+)?ryzen\s+[3579](?:\s+\d{4}\w*)?)\b/i) ||
    text.match(/\b(snapdragon\s+[\w\s]+?(?=\b\d+gb|\bstorage|\bram|$))/i) ||
    text.match(/\b(a1[56789]\s*(?:pro|bionic)?)\b/i) ||
    text.match(/\b(xeon\s+[\w-]+|celeron\s*\w*|pentium\s*\w*)\b/i);

  let explicitProcessor = cpuMatch ? (cpuMatch[1] || cpuMatch[0]).trim() : '';
  if (explicitProcessor && /^i[3579]\b/i.test(explicitProcessor)) {
    explicitProcessor = `Intel Core ${explicitProcessor.toLowerCase()}`;
  }
  if (explicitProcessor && genLabel && !/gen/i.test(explicitProcessor)) {
    explicitProcessor = `${explicitProcessor} (${genLabel})`;
  }

  // 4. Extract Explicit RAM & Storage (including shorthand like "i5/8/256", "8/256", "16/512", "16/1TB")
  const ramExplicitMatch =
    text.match(/\b(\d+\s*(?:GB|TB))\s*(?:unified\s*)?(?:RAM|Memory|LPDDR\w*|DDR\d)/i) ||
    text.match(/(?:RAM|Memory)[:\s]+(\d+\s*(?:GB|TB))/i);

  const storageExplicitMatch =
    text.match(
      /\b(\d+\s*(?:GB|TB))\s*(?:PCIe\s*)?(?:NVMe\s*)?(?:M\.2\s*)?(?:SSD|HDD|Storage|ROM|UFS)/i
    ) || text.match(/(?:Storage|SSD|ROM)[:\s]+(\d+\s*(?:GB|TB)(?:\s*SSD|\s*NVMe)?)/i);

  // Shorthand like "i5/8/256", "8/256", "16/512", "16GB/512GB"
  const tripleSlashMatch = text.match(/\bi[3579]\s*[/]\s*(\d{1,2})\s*[/]\s*(\d{2,4}(?:\s*TB)?)\b/i);
  const slashComboMatch =
    tripleSlashMatch ||
    text.match(/\b(\d{1,2})\s*(?:GB)?\s*[/]\s*(\d{2,4}\s*(?:GB|TB)?(?:\s*SSD)?)\b/i);

  const allCapacityTokens = Array.from(
    text.matchAll(/\b(\d+)\s*(GB|TB)\b/gi)
  ).map((m) => ({
    raw: `${m[1]}${m[2].toUpperCase()}`,
    val: Number(m[1]),
    unit: m[2].toUpperCase(),
  }));

  let explicitRam = ramExplicitMatch
    ? ramExplicitMatch[1].replace(/\s+/g, '').toUpperCase()
    : slashComboMatch
    ? `${slashComboMatch[1].replace(/[^\d]/g, '')}GB`
    : '';

  let explicitStorage = '';
  if (storageExplicitMatch) {
    explicitStorage = storageExplicitMatch[1].replace(/\s+/g, '').toUpperCase();
  } else if (slashComboMatch) {
    const rawStor = slashComboMatch[2].trim().toUpperCase();
    if (/^\d+$/.test(rawStor)) {
      const n = Number(rawStor);
      explicitStorage = n <= 8 ? `${n}TB` : `${n}GB`;
    } else {
      explicitStorage = rawStor.replace(/\s+/g, '');
    }
  }

  if (!explicitRam || !explicitStorage) {
    for (const tok of allCapacityTokens) {
      if (tok.unit === 'TB' && !explicitStorage) {
        explicitStorage = detectedCategory === 'storage' || detectedCategory === 'laptops' || detectedCategory === 'desktops' ? `${tok.raw} SSD` : tok.raw;
      } else if (tok.unit === 'GB') {
        if (tok.val <= 64 && !explicitRam && detectedCategory !== 'storage' && detectedCategory !== 'accessories') {
          explicitRam = tok.raw;
        } else if (tok.val >= 64 && !explicitStorage) {
          explicitStorage =
            detectedCategory === 'phones' || detectedCategory === 'tablets' || detectedCategory === 'accessories'
              ? tok.raw
              : `${tok.raw} SSD`;
        }
      }
    }
  }

  if (
    explicitStorage &&
    !/SSD|HDD|NVMe|UFS/i.test(explicitStorage) &&
    (detectedCategory === 'laptops' || detectedCategory === 'desktops')
  ) {
    explicitStorage = `${explicitStorage} SSD`;
  }

  // 5. Extract Explicit Screen Size
  const screenMatch =
    text.match(/\b(\d{1,2}(?:\.\d)?)\s*(?:"|''|inch|inches|-inch|in\b)/i) ||
    text.match(/\b(13\.3|13\.6|14\.0|14\.2|15\.6|16\.0|16\.2|17\.3|24|27|32|34|49)\b/);
  const explicitScreen = screenMatch ? `${screenMatch[1]}"` : '';

  // 6. Extract Explicit Color & OS & GPU & Price
  const colorMatch = text.match(
    /\b(Space\s+Black|Space\s+Gray|Space\s+Grey|Natural\s+Titanium|Black\s+Titanium|White\s+Titanium|Desert\s+Titanium|Platinum\s+Silver|Natural\s+Silver|Classic\s+Silver|Midnight|Starlight|Graphite|Obsidian|Silver|Black|White|Grey|Gray|Gold|Rose\s+Gold|Blue|Green|Titanium)\b/i
  );
  const explicitColor = colorMatch ? colorMatch[1] : '';

  const osMatch = text.match(
    /\b(Windows\s*11(?:\s*Pro|\s*Home)?|Windows\s*10(?:\s*Pro)?|macOS(?:\s*\w+)?|iOS\s*\d*|iPadOS\s*\d*|Android\s*\d*|Ubuntu|Linux|FreeDOS)\b/i
  );
  const explicitOs = osMatch ? osMatch[1] : '';

  const gpuMatch = text.match(
    /\b((?:NVIDIA\s+)?(?:GeForce\s+)?RTX\s*\d{4}(?:\s*Ti|\s*Super|\s*Ada)?|(?:NVIDIA\s+)?GTX\s*\d{4}|Intel\s+Iris\s+Xe|Intel\s+UHD\s+Graphics|Intel\s+Arc(?:\s+Pro)?|AMD\s+Radeon\s+\w+|Integrated\s+Graphics)\b/i
  );
  const explicitGpu = gpuMatch ? gpuMatch[1] : '';

  const priceMatch =
    text.match(/\b(?:KSh|KES|Kshs?|\$)\s*[:=.]?\s*(\d[\d,]*)/i) ||
    text.match(/\b(?:price)\s*[:=]?\s*(\d[\d,]*)/i);
  const explicitPrice = priceMatch
    ? Number(priceMatch[1].replace(/,/g, ''))
    : 0;

  // Build normalized category-aware specs map starting from AI's specs
  const aiSpecs: Record<string, string> = { ...(aiCandidate?.specs || {}) };
  // Merge top-level AI fields if present cleanly
  const topLevelKeys = ['processor', 'ram', 'storage', 'screenSize', 'color', 'os', 'graphics', 'ports', 'battery', 'weight', 'warranty'] as const;
  for (const k of topLevelKeys) {
    if (!aiSpecs[k] && aiCandidate?.[k]) {
      aiSpecs[k] = String(aiCandidate[k]);
    }
  }

  // Category-specific defaults ONLY for relevant fields (NEVER force laptop CPU/RAM/OS onto Monitors, Accessories, Printers, Networking, Storage!)
  const isComputeCategory = detectedCategory === 'laptops' || detectedCategory === 'desktops';
  const isMobileCategory = detectedCategory === 'phones' || detectedCategory === 'tablets';
  const isMonitor = detectedCategory === 'monitors';
  const isAccessory = detectedCategory === 'accessories';
  const isPrinter = detectedCategory === 'printers';
  const isNetworking = detectedCategory === 'networking';
  const isStorage = detectedCategory === 'storage';
  const isGaming = detectedCategory === 'gaming';

  const resolvedSpecs: Record<string, string> = {};

  if (isComputeCategory) {
    // Only preserve AI processor if it doesn't contradict explicit user processor family (e.g., i5 vs i7)
    let aiCpu = aiSpecs.processor || '';
    if (explicitProcessor) {
      const wantsI5 = /\bi5\b/i.test(explicitProcessor);
      const wantsI7 = /\bi7\b/i.test(explicitProcessor);
      const wantsI3 = /\bi3\b/i.test(explicitProcessor);
      const aiContradicts =
        (wantsI5 && !/\bi5\b/i.test(aiCpu)) ||
        (wantsI7 && !/\bi7\b/i.test(aiCpu)) ||
        (wantsI3 && !/\bi3\b/i.test(aiCpu)) ||
        (genLabel && !aiCpu.includes(genLabel.replace(/\D/g, '')));
      resolvedSpecs.processor = !aiContradicts && aiCpu.length > explicitProcessor.length
        ? aiCpu
        : explicitProcessor;
    } else {
      resolvedSpecs.processor =
        aiCpu || (finalBrand === 'Apple' ? 'Apple M-Series' : 'Intel Core i5');
    }

    resolvedSpecs.ram = explicitRam || aiSpecs.ram || '16GB';
    resolvedSpecs.storage = explicitStorage || aiSpecs.storage || '512GB SSD';
    if (detectedCategory === 'laptops') {
      const compact13Model = /\b(elitebook\s*830|elitebook\s*735|probook\s*430|xps\s*13|latitude\s*53\d0|latitude\s*73\d0|thinkpad\s*x13|thinkpad\s*x390|macbook\s*air\s*m1)\b/i.test(text);
      resolvedSpecs.screenSize = explicitScreen || aiSpecs.screenSize || (compact13Model ? '13.3" FHD IPS' : '14.0" FHD');
      resolvedSpecs.battery = aiSpecs.battery || 'Li-Ion Battery';
    } else if (aiSpecs.dimensions) {
      resolvedSpecs.dimensions = aiSpecs.dimensions;
    }
    resolvedSpecs.graphics = explicitGpu || aiSpecs.graphics || (finalBrand === 'Apple' ? 'Apple Integrated GPU' : 'Intel Integrated Graphics');
    resolvedSpecs.os = explicitOs || aiSpecs.os || (finalBrand === 'Apple' ? 'macOS' : 'Windows 11 Pro');
    resolvedSpecs.ports = aiSpecs.ports || 'USB-C / USB-A, HDMI, Wi-Fi, Bluetooth';
    resolvedSpecs.weight = aiSpecs.weight || (detectedCategory === 'desktops' ? '5.0 kg' : (/\b13\.\d"/.test(resolvedSpecs.screenSize || '') ? '1.25 kg' : '1.45 kg'));
  } else if (isMobileCategory) {
    resolvedSpecs.processor = explicitProcessor || aiSpecs.processor || (finalBrand === 'Apple' ? 'Apple Silicon Chip' : 'Octa-Core Mobile Processor');
    resolvedSpecs.ram = explicitRam || aiSpecs.ram || '8GB';
    resolvedSpecs.storage = explicitStorage || aiSpecs.storage || '256GB';
    resolvedSpecs.screenSize = explicitScreen || aiSpecs.screenSize || (detectedCategory === 'phones' ? '6.7" OLED' : '11.0" IPS Display');
    if (aiSpecs.camera) resolvedSpecs.camera = aiSpecs.camera;
    resolvedSpecs.battery = aiSpecs.battery || (detectedCategory === 'phones' ? 'Fast-Charging Li-Ion Battery' : 'All-Day Battery');
    if (aiSpecs.connectivity || aiSpecs.ports) resolvedSpecs.connectivity = aiSpecs.connectivity || aiSpecs.ports;
    resolvedSpecs.os = explicitOs || aiSpecs.os || (finalBrand === 'Apple' ? (detectedCategory === 'phones' ? 'iOS' : 'iPadOS') : 'Android');
    resolvedSpecs.weight = aiSpecs.weight || (detectedCategory === 'phones' ? '210 g' : '460 g');
  } else if (isMonitor) {
    const resToken = /\b(4k|uhd|3840\s*x\s*2160)\b/i.test(text)
      ? '3840 x 2160 (4K UHD)'
      : /\b(qhd|2k|2560\s*x\s*1440|1440p)\b/i.test(text)
      ? '2560 x 1440 (QHD)'
      : /\b(fhd|1080p|1920\s*x\s*1080)\b/i.test(text)
      ? '1920 x 1080 (Full HD)'
      : '';
    const panelToken = /\b(oled|qd-oled)\b/i.test(text)
      ? 'OLED'
      : /\b(ips\s*black|nano\s*ips|ips)\b/i.test(text)
      ? text.match(/\b(ips\s*black|nano\s*ips|ips)\b/i)![1].toUpperCase()
      : /\bva\b/i.test(text)
      ? 'VA Panel'
      : '';
    const hzMatch = text.match(/\b(60|75|100|120|144|165|180|240|360)\s*hz\b/i);
    resolvedSpecs.screenSize = explicitScreen || aiSpecs.screenSize || '27-inch';
    resolvedSpecs.resolution = resToken || aiSpecs.resolution || '1920 x 1080 / QHD';
    resolvedSpecs.panelType = panelToken || aiSpecs.panelType || 'IPS Anti-Glare Panel';
    resolvedSpecs.refreshRate = hzMatch ? `${hzMatch[1]}Hz` : aiSpecs.refreshRate || '60Hz';
    if (aiSpecs.responseTime) resolvedSpecs.responseTime = aiSpecs.responseTime;
    if (aiSpecs.colorGamut) resolvedSpecs.colorGamut = aiSpecs.colorGamut;
    resolvedSpecs.ports = aiSpecs.ports || 'HDMI, DisplayPort, USB-C';
    if (aiSpecs.vesaMount) resolvedSpecs.vesaMount = aiSpecs.vesaMount;
    if (aiSpecs.weight) resolvedSpecs.weight = aiSpecs.weight;
  } else if (isAccessory) {
    const accTypeMatch = text.match(
      /\b(wireless\s+mouse|gaming\s+mouse|mouse|mechanical\s+keyboard|keyboard|anc\s+headphones|headphones|earbuds|airpods|webcam|usb-c\s+hub|hub|docking\s+station|dock|charger|adapter|power\s+bank|speaker|microphone|stand|backpack|bag|sleeve)\b/i
    );
    const connTokens: string[] = [];
    if (/\bbluetooth\b/i.test(text)) connTokens.push('Bluetooth');
    if (/\bwireless\b/i.test(text)) connTokens.push('2.4GHz Wireless');
    if (/\busb-?c\b/i.test(text)) connTokens.push('USB-C');
    const inferredAccType = accTypeMatch
      ? accTypeMatch[1].replace(/\b\w/g, (c) => c.toUpperCase())
      : 'Computer & Mobile Accessory';
    resolvedSpecs.accessoryType = aiSpecs.accessoryType || inferredAccType;
    resolvedSpecs.connectivity = aiSpecs.connectivity || aiSpecs.ports || (connTokens.length > 0 ? connTokens.join(' + ') : 'USB-C / Wireless');
    resolvedSpecs.compatibility = aiSpecs.compatibility || 'Windows, macOS, iOS & Android';
    if (aiSpecs.powerOutput) resolvedSpecs.powerOutput = aiSpecs.powerOutput;
    if (aiSpecs.ports) resolvedSpecs.ports = aiSpecs.ports;
    if (aiSpecs.battery) resolvedSpecs.battery = aiSpecs.battery;
    if (aiSpecs.dimensions) resolvedSpecs.dimensions = aiSpecs.dimensions;
    if (aiSpecs.weight) resolvedSpecs.weight = aiSpecs.weight;
  } else if (isPrinter) {
    resolvedSpecs.printTechnology = aiSpecs.printTechnology || 'Laser / Inkjet Print Engine';
    resolvedSpecs.functions = aiSpecs.functions || 'Print, Scan & Copy';
    if (aiSpecs.printSpeed) resolvedSpecs.printSpeed = aiSpecs.printSpeed;
    if (aiSpecs.resolution) resolvedSpecs.resolution = aiSpecs.resolution;
    if (aiSpecs.paperHandling) resolvedSpecs.paperHandling = aiSpecs.paperHandling;
    resolvedSpecs.connectivity = aiSpecs.connectivity || aiSpecs.ports || 'Wi-Fi, Ethernet & USB';
    if (aiSpecs.consumables) resolvedSpecs.consumables = aiSpecs.consumables;
    if (aiSpecs.weight) resolvedSpecs.weight = aiSpecs.weight;
  } else if (isNetworking) {
    resolvedSpecs.wifiStandard = aiSpecs.wifiStandard || 'Wi-Fi 6 (802.11ax)';
    if (aiSpecs.throughput) resolvedSpecs.throughput = aiSpecs.throughput;
    if (aiSpecs.bands) resolvedSpecs.bands = aiSpecs.bands;
    resolvedSpecs.ports = aiSpecs.ports || 'Gigabit WAN / LAN Ports';
    if (aiSpecs.coverage) resolvedSpecs.coverage = aiSpecs.coverage;
    if (aiSpecs.security) resolvedSpecs.security = aiSpecs.security;
    if (aiSpecs.weight) resolvedSpecs.weight = aiSpecs.weight;
  } else if (isStorage) {
    resolvedSpecs.storage = explicitStorage || aiSpecs.storage || '1TB';
    resolvedSpecs.driveType = aiSpecs.driveType || 'NVMe Solid State Drive';
    resolvedSpecs.interfaceType = aiSpecs.interfaceType || aiSpecs.ports || 'USB 3.2 Type-C';
    if (aiSpecs.readWriteSpeed) resolvedSpecs.readWriteSpeed = aiSpecs.readWriteSpeed;
    if (aiSpecs.formFactor) resolvedSpecs.formFactor = aiSpecs.formFactor;
    resolvedSpecs.compatibility = aiSpecs.compatibility || 'Windows, macOS, Linux & USB-C Mobile';
    if (aiSpecs.weight) resolvedSpecs.weight = aiSpecs.weight;
  } else if (isGaming) {
    resolvedSpecs.processor = explicitProcessor || aiSpecs.processor || 'Custom Gaming CPU / GPU';
    resolvedSpecs.ram = explicitRam || aiSpecs.ram || '16GB';
    resolvedSpecs.storage = explicitStorage || aiSpecs.storage || '1TB SSD';
    if (aiSpecs.resolution) resolvedSpecs.resolution = aiSpecs.resolution;
    resolvedSpecs.ports = aiSpecs.ports || 'HDMI 2.1, USB-C, USB-A, Ethernet';
    if (aiSpecs.connectivity) resolvedSpecs.connectivity = aiSpecs.connectivity;
    resolvedSpecs.os = explicitOs || aiSpecs.os || 'Console / Windows 11';
    if (aiSpecs.weight) resolvedSpecs.weight = aiSpecs.weight;
  }

  // Copy any additional non-laptop custom keys returned by AI that match category fields
  const allowedCategoryKeys = new Set(getSpecFieldsForCategory(detectedCategory).map((f) => f.key));
  for (const [k, v] of Object.entries(aiSpecs)) {
    if (v && allowedCategoryKeys.has(k) && !resolvedSpecs[k]) {
      resolvedSpecs[k] = String(v);
    }
  }

  resolvedSpecs.color = explicitColor || aiSpecs.color || 'Black';
  resolvedSpecs.warranty = aiSpecs.warranty || '6 Months Official Tech Sokoni Warranty';

  const defaultCategoryPrice: Record<CategoryId, number> = {
    laptops: 42000,
    desktops: 48000,
    phones: 65000,
    tablets: 45000,
    monitors: 28000,
    accessories: 4500,
    printers: 32000,
    networking: 14000,
    storage: 12000,
    gaming: 75000,
  };

  const finalPrice =
    explicitPrice ||
    (aiCandidate?.price && Number(aiCandidate.price) > 0 ? Number(aiCandidate.price) : 0) ||
    defaultCategoryPrice[detectedCategory] ||
    35000;

  let cleanTitle = text
    .replace(/\b(?:KSh|KES|Kshs?|\$)\s*[:=.]?\s*\d[\d,]*/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleanTitle.length > 0) {
    cleanTitle = cleanTitle.charAt(0).toUpperCase() + cleanTitle.slice(1);
  } else {
    cleanTitle = aiCandidate?.name || `${finalBrand} Hardware`;
  }

  // Category-aware Key Configuration (`shortSpec`)
  const shortSpecCandidates: string[] = [];
  if (isMonitor) {
    shortSpecCandidates.push(
      resolvedSpecs.screenSize || '',
      resolvedSpecs.resolution || '',
      resolvedSpecs.panelType || '',
      resolvedSpecs.refreshRate || ''
    );
  } else if (isAccessory) {
    shortSpecCandidates.push(
      resolvedSpecs.accessoryType || '',
      resolvedSpecs.connectivity || '',
      resolvedSpecs.powerOutput || '',
      resolvedSpecs.compatibility || ''
    );
  } else if (isPrinter) {
    shortSpecCandidates.push(
      resolvedSpecs.printTechnology || '',
      resolvedSpecs.functions || '',
      resolvedSpecs.printSpeed || '',
      resolvedSpecs.connectivity || ''
    );
  } else if (isNetworking) {
    shortSpecCandidates.push(
      resolvedSpecs.wifiStandard || '',
      resolvedSpecs.throughput || '',
      resolvedSpecs.ports || ''
    );
  } else if (isStorage) {
    shortSpecCandidates.push(
      resolvedSpecs.storage || '',
      resolvedSpecs.driveType || '',
      resolvedSpecs.readWriteSpeed || '',
      resolvedSpecs.interfaceType || ''
    );
  } else {
    shortSpecCandidates.push(
      resolvedSpecs.processor || '',
      resolvedSpecs.ram ? `${resolvedSpecs.ram} RAM`.replace(/RAM\s+RAM/i, 'RAM') : '',
      resolvedSpecs.storage || '',
      resolvedSpecs.screenSize || '',
      resolvedSpecs.color || ''
    );
  }

  const finalShortSpec =
    aiCandidate?.shortSpec &&
    (!explicitRam || aiCandidate.shortSpec.includes(explicitRam)) &&
    (!explicitProcessor ||
      aiCandidate.shortSpec.toLowerCase().includes('i5') === explicitProcessor.toLowerCase().includes('i5'))
      ? aiCandidate.shortSpec
      : shortSpecCandidates.filter(Boolean).slice(0, 5).join(' · ');

  const finalShortDescription =
    aiCandidate?.shortDescription &&
    (!explicitRam || aiCandidate.shortDescription.includes(explicitRam))
      ? aiCandidate.shortDescription
      : `${cleanTitle} — ${finalShortSpec}. Verified genuine hardware at Tech Sokoni Kenya with ${resolvedSpecs.warranty}.`;

  const finalDescription =
    aiCandidate?.description &&
    (!explicitRam || aiCandidate.description.includes(explicitRam))
      ? aiCandidate.description
      : `${cleanTitle} offers dependable quality and authentic manufacturer specifications (${finalShortSpec}). Available for same-day Nairobi dispatch or nationwide delivery with official Tech Sokoni Kenya warranty support.`;

  const randomCode = Math.floor(100 + Math.random() * 899);
  const finalSku =
    aiCandidate?.sku && aiCandidate.sku.startsWith('TS-')
      ? aiCandidate.sku
      : `TS-${skuPrefix}-${randomCode}`;

  const variations: ProductVariationGroup[] = [];
  if ((isComputeCategory || isMobileCategory) && resolvedSpecs.storage && resolvedSpecs.ram) {
    variations.push(
      {
        id: `var-storage-${Date.now()}`,
        name: 'Storage',
        options: Array.from(
          new Set([resolvedSpecs.storage, '256GB SSD', '512GB SSD', '1TB NVMe SSD'])
        )
          .slice(0, 4)
          .map((label, idx) => ({
            id: `st-${idx}`,
            label,
            priceDelta: label === resolvedSpecs.storage ? 0 : idx * 10000,
            inStock: true,
          })),
      },
      {
        id: `var-ram-${Date.now() + 1}`,
        name: 'RAM',
        options: Array.from(new Set([resolvedSpecs.ram, '8GB', '16GB', '32GB']))
          .slice(0, 4)
          .map((label, idx) => ({
            id: `ram-${idx}`,
            label,
            priceDelta: label === resolvedSpecs.ram ? 0 : idx * 8000,
            inStock: true,
          })),
      }
    );
  } else {
    variations.push({
      id: `var-color-${Date.now()}`,
      name: 'Finish / Option',
      options: Array.from(new Set([resolvedSpecs.color, 'Black', 'Silver'])).slice(0, 3).map((label, idx) => ({
        id: `opt-${idx}`,
        label,
        priceDelta: 0,
        inStock: true,
      })),
    });
  }

  return {
    name: aiCandidate?.name || cleanTitle,
    sku: finalSku,
    brand: finalBrand,
    category: detectedCategory,
    condition: aiCandidate?.condition,
    price: finalPrice,
    shortSpec: finalShortSpec,
    shortDescription: finalShortDescription,
    description: finalDescription,
    specs: resolvedSpecs,
    processor: resolvedSpecs.processor || '',
    ram: resolvedSpecs.ram || '',
    storage: resolvedSpecs.storage || '',
    screenSize: resolvedSpecs.screenSize || '',
    color: resolvedSpecs.color || '',
    os: resolvedSpecs.os || '',
    graphics: resolvedSpecs.graphics || '',
    ports: resolvedSpecs.ports || resolvedSpecs.connectivity || '',
    battery: resolvedSpecs.battery || '',
    weight: resolvedSpecs.weight || '',
    warranty: resolvedSpecs.warranty || '6 Months Official Tech Sokoni Warranty',
    variations: Array.isArray(aiCandidate?.variations) && aiCandidate.variations.length > 0
      ? aiCandidate.variations
      : variations,
    defaultImg,
    groundingSources: aiCandidate?.groundingSources,
  };
}
