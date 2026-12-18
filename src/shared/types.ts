export type MainCategory = 'design' | 'films-tv' | 'games' | 'ai' | 'australia';

export type DesignSubcategory = 'graphic-design' | 'ui-ux' | 'creative-tech';
export type FilmsSubcategory = 'film' | 'tv';
export type GamesSubcategory = 'coming' | 'leaving' | 'recent';
export type AiSubcategory = 'models-research' | 'products-tools' | 'industry-policy';
export type AustraliaSubcategory = 'perth-wa' | 'national';

export type Subcategory =
  | DesignSubcategory
  | FilmsSubcategory
  | GamesSubcategory
  | AiSubcategory
  | AustraliaSubcategory
  | 'general';

export interface AlsoCoveredBy {
  sourceName: string;
  url: string;
}

export interface ArticleMetadata {
  // Films & TV metadata (never invented; only when explicitly present)
  subjectTitle?: string;
  criticRating?: string;
  genre?: string;
  releaseDate?: string;
  isReview?: boolean;
  // Xbox Game Pass metadata
  gamePassBucket?: GamesSubcategory;
  confirmationStatus?: 'confirmed' | 'rumour';
  platforms?: string[];
  tiers?: string[];
  eventDate?: string;
  // Editorial presentation
  highlightPhrase?: string;
  alsoCoveredBy?: AlsoCoveredBy[];
}

export interface Article {
  id: number;
  canonicalUrl: string;
  url: string;
  title: string;
  sourceId: string;
  sourceName: string;
  author: string | null;
  publishedAt: string;
  imageUrl: string | null;
  summary: string;
  category: MainCategory;
  subcategory: Subcategory;
  tags: string[];
  relevanceScore: number;
  metadata: ArticleMetadata;
  accessVerified: boolean;
  collectedAt: string;
  lastVerifiedAt: string;
  isBookmarked?: boolean;
  viewedAt?: string | null;
}

export interface SourceConfig {
  id: string;
  name: string;
  siteUrl: string;
  feedUrl: string;
  feedType: 'rss' | 'html-aiga' | 'html-wagov' | 'personal-blog' | 'rental-bourkes' | 'rental-xceed' | 'portal-restricted';
  category: MainCategory | 'rentals';
  defaultSubcategory: Subcategory;
  authorityWeight: number;
  enabled: boolean;
  accessPolicy: 'free' | 'mixed-free-only' | 'restricted';
  lastFetchedAt: string | null;
  lastStatus: 'ok' | 'error' | 'restricted' | 'pending';
  lastError: string | null;
  itemCount: number;
  isCustom?: boolean;
}

export interface RentalProperty {
  id: number;
  canonicalUrl: string;
  listingUrl: string;
  sourceName: string;
  title: string;
  address: string;
  suburb: string;
  postcode: string | null;
  weeklyPrice: number | null;
  priceText: string;
  bedrooms: number | null;
  bathrooms: number | null;
  parking: number | null;
  propertyType: 'House' | 'Apartment' | 'Townhouse' | 'Villa' | 'Unit' | 'Property';
  imageUrl: string | null;
  inspectionDate: string | null;
  listedDate: string | null;
  lastVerifiedAt: string;
  isActive: boolean;
  isShortlisted?: boolean;
}

export interface FeedSummaryResponse {
  articles: Article[];
  total: number;
  lastUpdatedAt: string | null;
  isRefreshing: boolean;
  sourcesOnline: number;
  sourcesTotal: number;
}

export interface RentalsResponse {
  properties: RentalProperty[];
  suburbs: string[];
  lastUpdatedAt: string | null;
  activeSources: string[];
}
