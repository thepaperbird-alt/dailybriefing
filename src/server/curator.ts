import type {
  ArticleMetadata,
  GamesSubcategory,
  MainCategory,
  SourceConfig,
  Subcategory,
} from '../shared/types.ts';

const PAYWALLED_DOMAINS = [
  'medium.com',
  'towardsdatascience.com',
  'uxdesign.cc',
  'theaustralian.com.au',
  'afr.com',
  'wsj.com',
  'ft.com',
  'nytimes.com',
  'bloomberg.com',
  'economist.com',
  'thewest.com.au',
  'heraldsun.com.au',
  'dailytelegraph.com.au',
  'couriermail.com.au',
  'adelaidenow.com.au',
];

const PAYWALL_TEXT_PATTERNS = [
  /subscriber[\s-]only/i,
  /subscribers?\s+only/i,
  /unlock\s+this\s+article/i,
  /subscribe\s+to\s+read/i,
  /member[\s-]only\s+story/i,
  /members[\s-]only/i,
  /already\s+a\s+subscriber/i,
  /sign\s+in\s+to\s+continue\s+reading/i,
  /this\s+article\s+is\s+behind\s+a\s+paywall/i,
  /paid\s+subscribers\s+only/i,
  /\/subscriber\//i,
  /\/premium\//i,
];

const LOW_QUALITY_PATTERNS = [
  /\bblack\s+friday\b/i,
  /\bcyber\s+monday\b/i,
  /\bamazon\s+prime\s+day\b/i,
  /\bbest\s+deals?\b/i,
  /\bdiscount\s+code\b/i,
  /\bpromo\s+code\b/i,
  /\bsave\s+\$?\d+%/i,
  /\bsponsored\b/i,
  /\baffiliate\b/i,
  /\bdeal\s+alert\b/i,
  /\bcheapest\s+price\b/i,
  /\bwordle\b/i,
  /\bconnections\s+hints?\b/i,
  /\bstrands\s+hints?\b/i,
];

const CELEBRITY_GOSSIP_PATTERNS = [
  /\bkardashian\b/i,
  /\bjenner\b/i,
  /\breal\s+housewives\b/i,
  /\bmarried\s+at\s+first\s+sight\b/i,
  /\blove\s+island\b/i,
  /\bbachelor\b/i,
  /\bred\s+carpet\s+dress\b/i,
  /\bwardrobe\s+malfunction\b/i,
  /\bdating\s+rumou?rs?\b/i,
  /\bnet\s+worth\b/i,
  /\bplastic\s+surgery\b/i,
  /\bhoroscope\b/i,
  /\bastrology\b/i,
];

export interface RawFeedItem {
  title: string;
  url: string;
  author: string | null;
  publishedAt: string;
  imageUrl: string | null;
  summary: string;
  rawContent: string;
  categories: string[];
}

export interface CuratedCandidate {
  accepted: boolean;
  rejectReason?: string;
  category: MainCategory;
  subcategory: Subcategory;
  tags: string[];
  relevanceScore: number;
  metadata: ArticleMetadata;
  titleFingerprint: string;
}

/**
 * Generates a normalized token fingerprint for cross-source story deduplication.
 */
export function buildTitleFingerprint(title: string): string {
  const stopWords = new Set([
    'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of',
    'with', 'by', 'from', 'as', 'is', 'are', 'was', 'were', 'be', 'been', 'its',
    'it', 'this', 'that', 'how', 'why', 'what', 'new', 'review', 'says', 'after',
  ]);
  const tokens = title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stopWords.has(w));
  return Array.from(new Set(tokens)).sort().slice(0, 10).join(' ');
}

export function jaccardSimilarity(fpA: string, fpB: string): number {
  if (!fpA || !fpB) return 0;
  const setA = new Set(fpA.split(' '));
  const setB = new Set(fpB.split(' '));
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Checks strict free-access policy: rejects paywalled domains or subscriber-only text.
 */
export function isPaywalledOrRestricted(item: RawFeedItem): boolean {
  try {
    const hostname = new URL(item.url).hostname.toLowerCase().replace(/^www\./, '');
    if (PAYWALLED_DOMAINS.some((d) => hostname === d || hostname.endsWith(`.${d}`))) {
      return true;
    }
  } catch {
    return true;
  }

  const combined = `${item.url} ${item.title} ${item.summary} ${item.rawContent.slice(0, 600)}`;
  return PAYWALL_TEXT_PATTERNS.some((re) => re.test(combined));
}

function selectHighlightPhrase(title: string, category: MainCategory): string | undefined {
  const words = title.trim().split(/\s+/);
  if (words.length < 4) return undefined;

  // Prefer quoted titles or colon-prefixed names, or strong topical nouns
  const quoteMatch = title.match(/['"‘“]([^'"’”]{3,28})['"’”]/);
  if (quoteMatch && quoteMatch[1]) {
    return quoteMatch[1];
  }

  const priorityTerms: Record<MainCategory, RegExp> = {
    design: /\b(Typography|Branding|Identity|Design System|Accessibility|Packaging|Illustration|Typeface|UX Research|Interface|Generative|Motion|Editorial|Architecture|Figma|Spatial)\b/i,
    'films-tv': /\b(Review|Cinema|Documentary|Series|Season|Festival|Cannes|Sundance|Venice|Netflix|HBO|Max|Apple TV\+|Prime Video|Hulu|Disney\+|Peacock|Paramount\+|Thriller|Drama|Streaming)\b/i,
    games: /\b(Day One|Game Pass|Ultimate|Leaving Soon|Coming Soon|Available Now|PC Game Pass)\b/i,
    ai: /\b(Gemini|Claude|GPT|OpenAI|DeepMind|Anthropic|LLM|Reasoning|Agents?|Open[\s-]Source|Multimodal|Benchmark|Robotics|Safety|Weights|Inference)\b/i,
    australia: /\b(Perth|Fremantle|Western Australia|WA|Housing|Rental|Metronet|Cost of Living|Medicare|Visa|Immigration|Interest Rates|RBA)\b/i,
  };

  const termMatch = title.match(priorityTerms[category]);
  if (termMatch && termMatch[0]) {
    return termMatch[0];
  }

  // Fallback: pick a crisp 2-word phrase in the middle of the headline
  const start = Math.min(Math.floor(words.length / 3), words.length - 2);
  const candidate = words.slice(start, start + 2).join(' ').replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, '');
  if (candidate.length >= 6 && candidate.length <= 24) {
    return candidate;
  }
  return undefined;
}

function classifyDesign(text: string, source: SourceConfig): { subcategory: Subcategory; tags: string[]; bonus: number } {
  const tags: string[] = [];
  let bonus = 0;

  const uiUxScore =
    (text.match(/\b(ui|ux|user experience|interface|usability|accessibility|wcag|design system|product design|interaction design|figma|css|web design|responsive|research|prototype|wireframe)\b/gi) || []).length;
  const creativeTechScore =
    (text.match(/\b(ai in design|generative|creative tech|creative coding|webgl|3d|shader|spatial|ar\/vr|machine learning|software|tool|workflow|experiment|interactive installation|robotic)\b/gi) || []).length;
  const graphicScore =
    (text.match(/\b(branding|brand identity|visual identity|typography|typeface|font|packaging|editorial|publication|book design|poster|illustration|motion graphics|animation|campaign|studio|rebrand|logo)\b/gi) || []).length;

  let subcategory: Subcategory = source.defaultSubcategory;
  if (uiUxScore > graphicScore && uiUxScore >= creativeTechScore && uiUxScore > 0) {
    subcategory = 'ui-ux';
  } else if (creativeTechScore > graphicScore && creativeTechScore > uiUxScore && creativeTechScore > 0) {
    subcategory = 'creative-tech';
  } else if (graphicScore > 0) {
    subcategory = 'graphic-design';
  }

  if (/\b(branding|identity|rebrand|logo)\b/i.test(text)) { tags.push('Branding'); bonus += 5; }
  if (/\b(typography|typeface|font|lettering)\b/i.test(text)) { tags.push('Typography'); bonus += 6; }
  if (/\b(packaging|dieline|bottle|box)\b/i.test(text)) { tags.push('Packaging'); bonus += 4; }
  if (/\b(illustration|illustrator|editorial)\b/i.test(text)) { tags.push('Editorial & Illustration'); bonus += 4; }
  if (/\b(design system|interface|ui|ux|usability)\b/i.test(text)) { tags.push('UI / UX'); bonus += 6; }
  if (/\b(accessibility|wcag|inclusive)\b/i.test(text)) { tags.push('Accessibility'); bonus += 5; }
  if (/\b(case study|behind the scenes|interview|research)\b/i.test(text)) { tags.push('Case Study'); bonus += 7; }
  if (/\b(generative|creative tech|ai|motion|3d|interactive)\b/i.test(text)) { tags.push('Creative Tech'); bonus += 4; }

  // Penalize generic SEO listicles
  if (/\b(top\s+\d+|best\s+\d+\s+free|\d+\s+best\s+laptops|\d+\s+best\s+tablets|buying guide|how to get .* free)\b/i.test(text)) {
    bonus -= 22;
  }

  return { subcategory, tags: Array.from(new Set(tags)).slice(0, 3), bonus };
}

function classifyFilmsTv(item: RawFeedItem, source: SourceConfig): {
  accepted: boolean;
  subcategory: Subcategory;
  tags: string[];
  bonus: number;
  metadata: ArticleMetadata;
} {
  const combined = `${item.title} ${item.summary} ${item.categories.join(' ')}`;

  // Filter out celebrity gossip
  if (CELEBRITY_GOSSIP_PATTERNS.some((re) => re.test(combined))) {
    return { accepted: false, subcategory: 'film', tags: [], bonus: -100, metadata: {} };
  }

  const tags: string[] = [];
  let bonus = 0;

  const isUsOtt =
    /\b(netflix|hbo|\bmax\b|apple tv\+?|prime video|amazon prime|hulu|disney\+?|peacock|paramount\+?|showtime|starz|amc\+?|fx on hulu|mgm\+?|streaming release|ott|now streaming|what to watch)\b/i.test(combined);

  const isTv =
    source.defaultSubcategory === 'tv' ||
    /\b(tv review|tv shows?|television|series review|season \d|limited series|miniseries|episode|finale|premiere|showrunner|docuseries|sitcom|drama series|comedy series|renewed|canceled|cancelled)\b/i.test(combined) ||
    (isUsOtt && !/\b(theatrical|box office|in theaters|in cinemas|feature film|movie review)\b/i.test(combined));

  const subcategory: Subcategory = isTv ? 'tv' : 'film';

  const isReview =
    source.id === 'roger-ebert' ||
    /\b(review|critique|stars?|rating|rated)\b/i.test(item.title) ||
    item.categories.some((c) => /review/i.test(c));

  if (isReview) {
    tags.push('Review');
    bonus += 12;
  }
  if (source.id === 'roger-ebert') {
    bonus += 10;
  }

  // Extract ONLY explicit critic ratings — NEVER invent or compute scores
  let criticRating: string | undefined;
  const rawSearch = `${item.title} ${item.summary} ${item.rawContent.slice(0, 800)}`;

  // e.g. "★★★★", "★★★½", "4/5", "3.5/4", "4 out of 5 stars"
  const starSymbols = rawSearch.match(/[★⭐]{1,5}½?/);
  const fracMatch = rawSearch.match(/\b([0-5](?:\.[05])?)\s*(?:out of|\/)\s*(4|5)\s*(?:stars?)?\b/i);
  const scorePercent = source.id === 'rotten-tomatoes' ? rawSearch.match(/\b(\d{2,3})%\s*(?:Tomatometer|Fresh|Rotten)?\b/i) : null;

  if (fracMatch) {
    criticRating = `${fracMatch[1]} / ${fracMatch[2]} stars`;
  } else if (starSymbols) {
    const full = (starSymbols[0].match(/[★⭐]/g) || []).length;
    const half = starSymbols[0].includes('½') ? '.5' : '';
    const maxScale = source.id === 'roger-ebert' ? 4 : 5;
    criticRating = `${full}${half} / ${maxScale} stars`;
  } else if (scorePercent) {
    criticRating = `${scorePercent[1]}% Tomatometer`;
  }

  // Extract genre if clearly mentioned
  const genreMatch = combined.match(
    /\b(Documentary|Thriller|Horror|Sci-Fi|Science Fiction|Drama|Comedy|Animation|Animated|Biopic|Crime|Mystery|Action|Romance|Noir|Historical|Musical|Satire|Indie)\b/i
  );
  const genre = genreMatch ? genreMatch[1] : undefined;

  if (/\b(cannes|venice|sundance|berlinale|tiff|festival)\b/i.test(combined)) {
    tags.push('Festival');
    bonus += 6;
  }
  if (/\b(documentary|docuseries)\b/i.test(combined)) {
    tags.push('Documentary');
    bonus += 4;
  }
  if (isUsOtt) {
    tags.push('US OTT');
    bonus += 6;
  }
  if (subcategory === 'tv' && !tags.includes('Television')) {
    tags.push('Television');
  }

  // Extract clean subject title from "Film Title review – ..." or "Review: Film Title"
  let subjectTitle: string | undefined;
  const beforeReview = item.title.match(/^([^:–—|]{2,48}?)\s+review\b/i);
  const afterReview = item.title.match(/^review:\s*([^–—|]{2,48})/i);
  if (beforeReview) subjectTitle = beforeReview[1].replace(/[‘’'"]/g, '').trim();
  else if (afterReview) subjectTitle = afterReview[1].replace(/[‘’'"]/g, '').trim();

  const metadata: ArticleMetadata = {
    subjectTitle,
    criticRating,
    genre,
    isReview,
    releaseDate: item.publishedAt.slice(0, 10),
  };

  return {
    accepted: true,
    subcategory,
    tags: Array.from(new Set(tags)).slice(0, 3),
    bonus,
    metadata,
  };
}

function classifyGamePass(item: RawFeedItem, source: SourceConfig): {
  accepted: boolean;
  subcategory: GamesSubcategory;
  tags: string[];
  bonus: number;
  metadata: ArticleMetadata;
} {
  const combined = `${item.title} ${item.summary} ${item.categories.join(' ')}`;

  // STRICT REQUIREMENT: ONLY Xbox Game Pass coverage. Reject general gaming / PlayStation / Nintendo.
  const mentionsGamePass = /\b(game\s*pass|xbox\s+game\s+pass|pc\s+game\s+pass|gamepass)\b/i.test(combined);
  if (source.id !== 'xbox-wire-gamepass' && !mentionsGamePass) {
    return { accepted: false, subcategory: 'coming', tags: [], bonus: -100, metadata: {} };
  }

  // Reject unrelated PlayStation/Nintendo centric headlines even if they mention Game Pass in passing
  if (/\b(ps\s*plus|playstation\s+plus|nintendo\s+switch\s+online|ps5\s+exclusive)\b/i.test(item.title) && !/game\s*pass/i.test(item.title)) {
    return { accepted: false, subcategory: 'coming', tags: [], bonus: -100, metadata: {} };
  }

  const tags: string[] = [];
  let bonus = source.id === 'xbox-wire-gamepass' ? 16 : 6;

  // Determine confirmed vs rumour/speculation clearly
  const isRumour =
    source.id !== 'xbox-wire-gamepass' &&
    /\b(rumou?r|leak|leaked|speculation|reportedly|hints?\s+at|might\s+come|could\s+be\s+coming|teased|allegedly)\b/i.test(combined);
  const confirmationStatus: 'confirmed' | 'rumour' = isRumour ? 'rumour' : 'confirmed';
  if (isRumour) {
    bonus -= 10;
    tags.push('Rumour / Speculation');
  } else {
    tags.push('Confirmed');
  }

  // Classify into Coming / Leaving / Recently Added
  let bucket: GamesSubcategory = 'coming';
  if (/\b(leaving\s+soon|leaving\s+xbox\s+game\s+pass|leaving\s+game\s+pass|last\s+chance|removed|departing|leaves?\s+game\s+pass)\b/i.test(combined)) {
    bucket = 'leaving';
    tags.push('Leaving Soon');
    bonus += 8;
  } else if (/\b(available\s+now|out\s+now|added\s+today|just\s+added|now\s+on\s+game\s+pass|joins?\s+game\s+pass\s+today|shadow\s*drop|live\s+now)\b/i.test(combined)) {
    bucket = 'recent';
    tags.push('Recently Added');
    bonus += 7;
  } else {
    bucket = 'coming';
    tags.push('Coming Soon');
    if (/\bday\s*one\b/i.test(combined)) {
      tags.push('Day One');
      bonus += 8;
    }
  }

  // Extract platforms mentioned
  const platforms: string[] = [];
  if (/\b(console|xbox\s+series|xbox\s+one)\b/i.test(combined)) platforms.push('Console');
  if (/\b(pc\s+game\s+pass|\bpc\b|windows)\b/i.test(combined)) platforms.push('PC');
  if (/\b(cloud|xcloud|cloud\s+gaming)\b/i.test(combined)) platforms.push('Cloud');
  if (platforms.length === 0) platforms.push('Xbox & PC');

  // Extract tiers explicitly mentioned
  const tiers: string[] = [];
  if (/\bultimate\b/i.test(combined)) tiers.push('Ultimate');
  if (/\b(premium|standard)\b/i.test(combined)) tiers.push('Standard / Premium');
  if (/\b(essential|core)\b/i.test(combined)) tiers.push('Core / Essential');
  if (/\bpc\s+game\s+pass\b/i.test(combined)) tiers.push('PC');

  // Extract date mention if present in title/summary
  const dateMatch = combined.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}\b/i);

  return {
    accepted: true,
    subcategory: bucket,
    tags: Array.from(new Set(tags)).slice(0, 3),
    bonus,
    metadata: {
      gamePassBucket: bucket,
      confirmationStatus,
      platforms,
      tiers: tiers.length > 0 ? tiers : undefined,
      eventDate: dateMatch ? dateMatch[0] : undefined,
    },
  };
}

function classifyAustralia(item: RawFeedItem, source: SourceConfig): {
  accepted: boolean;
  subcategory: Subcategory;
  tags: string[];
  bonus: number;
} {
  const combined = `${item.title} ${item.summary} ${item.categories.join(' ')}`;

  if (CELEBRITY_GOSSIP_PATTERNS.some((re) => re.test(combined))) {
    return { accepted: false, subcategory: 'national', tags: [], bonus: -100 };
  }

  const tags: string[] = [];
  let bonus = 0;

  const isPerthWa =
    source.defaultSubcategory === 'perth-wa' ||
    /\b(perth|fremantle|western australia|\bwa\b|wa government|roger cook|metronet|subiaco|joondalup|mandurah|bunbury|pilbara|kimberley|rottnest|swan river|cottesloe|scarborough|cockburn|kwinana|midland)\b/i.test(combined);

  const subcategory: Subcategory = isPerthWa ? 'perth-wa' : 'national';

  // Prioritise Perth & WA strongly over national stories
  if (isPerthWa) {
    tags.push('Perth & WA');
    bonus += 14;
  } else {
    tags.push('Australia');
  }

  if (/\b(housing|rent|rental|property|real estate|mortgage|homeless|reiwa|vacancy)\b/i.test(combined)) {
    tags.push('Housing & Rental');
    bonus += 9;
  }
  if (/\b(metronet|rail|train|transport|infrastructure|road|highway|airport|ferry)\b/i.test(combined)) {
    tags.push('Infrastructure');
    bonus += 7;
  }
  if (/\b(cost of living|inflation|rba|interest rate|economy|budget|tax|superannuation|wage|salary|jobs|employment)\b/i.test(combined)) {
    tags.push('Economy & Cost of Living');
    bonus += 8;
  }
  if (/\b(health|hospital|medicare|nurse|ambulance|mental health|doctor)\b/i.test(combined)) {
    tags.push('Healthcare');
    bonus += 7;
  }
  if (/\b(visa|immigration|migration|citizenship|border|skilled worker|international student)\b/i.test(combined)) {
    tags.push('Immigration & Visas');
    bonus += 8;
  }
  if (/\b(school|university|education|tafe|hecs|student)\b/i.test(combined)) {
    tags.push('Education');
    bonus += 5;
  }
  if (/\b(government|premier|minister|parliament|policy|election|legislation)\b/i.test(combined)) {
    tags.push('Policy');
    bonus += 5;
  }

  // Deprioritise pure sports match recaps in Australia news feed
  if (/\b(afl|nrl|cricket|ashes|bigh bash|scorecard|defeats|thrash|premiership ladder|match report)\b/i.test(item.title)) {
    bonus -= 18;
  }

  return {
    accepted: true,
    subcategory,
    tags: Array.from(new Set(tags)).slice(0, 3),
    bonus,
  };
}

function classifyAi(item: RawFeedItem, source: SourceConfig): {
  accepted: boolean;
  subcategory: Subcategory;
  tags: string[];
  bonus: number;
} {
  const combined = `${item.title} ${item.summary} ${item.categories.join(' ')}`;

  // For broad developer blogs like Simon Willison, only accept AI / LLM / ML entries
  if (source.id === 'simon-willison') {
    const isAiPost = /\b(ai|llm|llms|gpt|claude|gemini|openai|anthropic|deepmind|model|models|agent|agents|prompt|vision|diffusion|hugging\s*face|weights|llama|qwen|mistral|deepseek|mcp|neural|machine learning)\b/i.test(
      combined
    );
    if (!isAiPost) {
      return { accepted: false, subcategory: 'products-tools', tags: [], bonus: -100 };
    }
  }

  const tags: string[] = [];
  let bonus = 4;

  const researchScore = (
    combined.match(
      /\b(research|paper|benchmark|weights|open[\s-]source|open[\s-]weights|training|reasoning|multimodal|architecture|deepmind|hugging\s*face|breakthrough|science|alpha|robotics|foundation model|transformer|diffusion)\b/gi
    ) || []
  ).length;

  const policyScore = (
    combined.match(
      /\b(regulation|policy|safety|governance|lawsuit|copyright|antitrust|funding|valuation|billion|acquisition|datacenter|data center|chips|nvidia|compute|senate|eu ai act|ethics|layoffs)\b/gi
    ) || []
  ).length;

  const productScore = (
    combined.match(
      /\b(launch|launches|release|released|feature|agent|agents|coding|assistant|app|api|sdk|tool|tools|workflow|update|preview|workspace|browser|video|image generation|voice)\b/gi
    ) || []
  ).length;

  let subcategory: Subcategory =
    source.feedType === 'personal-blog' ? 'products-tools' : source.defaultSubcategory;
  if (researchScore > productScore && researchScore >= policyScore && researchScore > 0) {
    subcategory = 'models-research';
  } else if (policyScore > productScore && policyScore > researchScore && policyScore > 0) {
    subcategory = 'industry-policy';
  } else if (productScore > 0) {
    subcategory = 'products-tools';
  }

  if (/\b(deepmind|openai|anthropic|gemini|claude|gpt|llama|deepseek|qwen|mistral)\b/i.test(combined)) {
    tags.push('Frontier Models');
    bonus += 6;
  }
  if (/\b(open[\s-]source|open[\s-]weights|hugging\s*face)\b/i.test(combined)) {
    tags.push('Open Source');
    bonus += 5;
  }
  if (/\b(agent|agents|coding|api|tool|sdk|mcp)\b/i.test(combined)) {
    tags.push('Agents & Tools');
    bonus += 4;
  }
  if (/\b(research|paper|benchmark|science|robotics)\b/i.test(combined)) {
    tags.push('Research');
    bonus += 5;
  }
  if (/\b(policy|safety|regulation|copyright|compute|nvidia)\b/i.test(combined)) {
    tags.push('Industry & Policy');
    bonus += 3;
  }

  if (['google-deepmind', 'openai-news', 'google-ai-blog', 'huggingface-blog'].includes(source.id)) {
    bonus += 7;
  }

  return {
    accepted: true,
    subcategory,
    tags: Array.from(new Set(tags)).slice(0, 3),
    bonus,
  };
}

export function classifyPersonalBlogCategory(item: RawFeedItem): 'design' | 'films-tv' | 'ai' {
  const titleAndUrl = `${item.title} ${item.url}`;
  const fullText = `${item.title} ${item.url} ${item.summary} ${item.rawContent.slice(0, 800)} ${item.categories.join(' ')}`;

  const aiTitleMatches = (
    titleAndUrl.match(
      /\b(ai|artificial[- ]intelligence|chatgpt|llm|llms|openai|gemini|claude|midjourney|generative|upscale|learning[- ]models?)\b/gi
    ) || []
  ).length;
  const aiBodyMatches = (
    fullText.match(
      /\b(ai|artificial intelligence|chatgpt|gpt-?\d*|llm|llms|openai|gemini|claude|midjourney|stable diffusion|generative|machine learning|upscale|prompting)\b/gi
    ) || []
  ).length;

  const filmTitleMatches = (
    titleAndUrl.match(
      /\b(film|films|movie|movies|cinema|cinematic|tv|television|presumed[- ]innocent|scare|snowfall|jurassic|studio[- ]ghibli|65[- ]million[- ]years)\b/gi
    ) || []
  ).length;
  const filmBodyMatches = (
    fullText.match(
      /\b(film|films|movie|movies|cinema|cinematic|tv show|tv shows|television|series|sopranos|breaking bad|snowfall|presumed innocent|thriller|horror|suspense|screenplay|director|netflix|prime video|hbo)\b/gi
    ) || []
  ).length;

  const designMatches = (
    fullText.match(
      /\b(design|designer|designers|branding|logo|ui|ux|typography|gestalt|aesthetic|portfolio|case study|concept art|3d|illustration|creative career|creative)\b/gi
    ) || []
  ).length;

  // Explicit AI headline/topic wins for AI section (including AI in art/design tools)
  if (aiTitleMatches >= 1 || aiBodyMatches >= 3) {
    return 'ai';
  }

  // Explicit cinema / television essays go to Films & TV (unless purely design-focused)
  if (filmTitleMatches >= 1 || (filmBodyMatches >= 2 && designMatches <= 1)) {
    return 'films-tv';
  }

  return 'design';
}

/**
 * Main editorial curation function: filters paywalls/noise, classifies discipline,
 * extracts structured metadata, and scores relevance (0–100).
 */
export function curateArticle(item: RawFeedItem, source: SourceConfig): CuratedCandidate {
  const isPersonalBlog = source.feedType === 'personal-blog' || source.id === 'mahesh-ravi-blog';
  const category: MainCategory = isPersonalBlog
    ? classifyPersonalBlogCategory(item)
    : (source.category as MainCategory);
  const titleFingerprint = buildTitleFingerprint(item.title);

  // 1. Strict Free-Access Policy
  if (isPaywalledOrRestricted(item)) {
    return {
      accepted: false,
      rejectReason: 'paywalled-or-subscription-only',
      category,
      subcategory: source.defaultSubcategory,
      tags: [],
      relevanceScore: 0,
      metadata: {},
      titleFingerprint,
    };
  }

  // 2. Reject promotional / deal / clickbait spam
  const combinedText = `${item.title} ${item.summary}`;
  if (!isPersonalBlog && LOW_QUALITY_PATTERNS.some((re) => re.test(combinedText))) {
    return {
      accepted: false,
      rejectReason: 'promotional-or-low-quality',
      category,
      subcategory: source.defaultSubcategory,
      tags: [],
      relevanceScore: 0,
      metadata: {},
      titleFingerprint,
    };
  }

  // 3. Category-specific classification & strict filtering
  let subcategory: Subcategory = source.defaultSubcategory;
  let tags: string[] = [];
  let bonus = 0;
  let metadata: ArticleMetadata = {};

  if (category === 'design') {
    const res = classifyDesign(combinedText, source);
    subcategory = res.subcategory;
    tags = res.tags;
    bonus = res.bonus;
    // Design is the most important section overall on the main front page
    bonus += 6;
  } else if (category === 'films-tv') {
    const res = classifyFilmsTv(item, source);
    if (!res.accepted) {
      return {
        accepted: false,
        rejectReason: 'irrelevant-celebrity-gossip',
        category,
        subcategory: 'film',
        tags: [],
        relevanceScore: 0,
        metadata: {},
        titleFingerprint,
      };
    }
    subcategory = res.subcategory;
    tags = res.tags;
    bonus = res.bonus;
    metadata = res.metadata;
  } else if (category === 'games') {
    const res = classifyGamePass(item, source);
    if (!res.accepted) {
      return {
        accepted: false,
        rejectReason: 'non-gamepass-gaming',
        category,
        subcategory: 'coming',
        tags: [],
        relevanceScore: 0,
        metadata: {},
        titleFingerprint,
      };
    }
    subcategory = res.subcategory;
    tags = res.tags;
    bonus = res.bonus;
    metadata = res.metadata;
  } else if (category === 'ai') {
    const res = classifyAi(item, source);
    if (!res.accepted) {
      return {
        accepted: false,
        rejectReason: 'non-ai-post',
        category,
        subcategory: 'products-tools',
        tags: [],
        relevanceScore: 0,
        metadata: {},
        titleFingerprint,
      };
    }
    subcategory = res.subcategory;
    tags = res.tags;
    bonus = res.bonus;
  } else if (category === 'australia') {
    const res = classifyAustralia(item, source);
    if (!res.accepted) {
      return {
        accepted: false,
        rejectReason: 'irrelevant-gossip',
        category,
        subcategory: 'national',
        tags: [],
        relevanceScore: 0,
        metadata: {},
        titleFingerprint,
      };
    }
    subcategory = res.subcategory;
    tags = res.tags;
    bonus = res.bonus;
  }

  const pubMs = Date.parse(item.publishedAt);
  const ageHours = Number.isNaN(pubMs)
    ? 48
    : Math.max(0, (Date.now() - pubMs) / (1000 * 60 * 60));

  if (isPersonalBlog) {
    const label = ageHours > 24 * 90 ? 'From the Archive' : 'Personal Essay';
    tags = Array.from(new Set([label, ...tags])).slice(0, 3);
    bonus += 3;
  }

  // 4. Recency decay calculation (personal blog archive spotlights are intentionally featured)
  let recencyPoints = 0;
  if (isPersonalBlog) {
    recencyPoints = 20;
  } else if (ageHours <= 6) recencyPoints = 24;
  else if (ageHours <= 24) recencyPoints = 20;
  else if (ageHours <= 48) recencyPoints = 15;
  else if (ageHours <= 96) recencyPoints = 10;
  else if (ageHours <= 168) recencyPoints = 5;
  else if (ageHours <= 336) recencyPoints = 0;
  else recencyPoints = -12;

  // Image presence adds modest editorial presentation weight
  const imageBonus = item.imageUrl ? 4 : 0;

  // Base authority scaled to 0..52 + recency + editorial bonus
  const authorityScore = (source.authorityWeight / 100) * 52;
  const rawScore = authorityScore + recencyPoints + bonus + imageBonus;
  const relevanceScore = Math.max(1, Math.min(100, Math.round(rawScore * 10) / 10));

  metadata.highlightPhrase = selectHighlightPhrase(item.title, category);

  return {
    accepted: true,
    category,
    subcategory,
    tags,
    relevanceScore,
    metadata,
    titleFingerprint,
  };
}
