import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Bookmark,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import type { RentalProperty, RentalsResponse } from '../shared/types.ts';
import { formatRelativeTime, safeHref } from '../lib/formatters.ts';
import { EditorialImage } from './EditorialImage.tsx';

interface PerthRentalsFeedProps {
  onRefreshRentals: () => Promise<void>;
  isRefreshing: boolean;
}

export const PerthRentalsFeed: React.FC<PerthRentalsFeedProps> = ({
  onRefreshRentals,
  isRefreshing,
}) => {
  const [data, setData] = useState<RentalsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [suburb, setSuburb] = useState('all');
  const [maxPrice, setMaxPrice] = useState('');
  const [minBeds, setMinBeds] = useState('0');
  const [propertyType, setPropertyType] = useState('all');
  const [shortlistedOnly, setShortlistedOnly] = useState(false);
  const [sort, setSort] = useState<'price_asc' | 'price_desc' | 'newest'>('price_asc');

  const fetchRentals = async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (suburb && suburb !== 'all') params.set('suburb', suburb);
      if (maxPrice) params.set('maxPrice', maxPrice);
      if (minBeds !== '0') params.set('minBeds', minBeds);
      if (propertyType !== 'all') params.set('propertyType', propertyType);
      if (shortlistedOnly) params.set('shortlistedOnly', 'true');
      params.set('sort', sort);

      const res = await fetch(`/api/rentals?${params.toString()}`);
      if (!res.ok) throw new Error('Could not load Perth rental listings.');
      const json: RentalsResponse = await res.json();
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load rentals.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchRentals();
  }, [suburb, maxPrice, minBeds, propertyType, shortlistedOnly, sort]);

  const handleToggleShortlist = async (property: RentalProperty) => {
    try {
      const res = await fetch(`/api/rentals/${property.id}/shortlist`, { method: 'POST' });
      if (!res.ok) return;
      const result = await res.json();
      setData((prev) =>
        prev
          ? {
              ...prev,
              properties: prev.properties.map((p) =>
                p.id === property.id ? { ...p, isShortlisted: result.isShortlisted } : p
              ),
            }
          : prev
      );
    } catch {
      // Ignore transient toggle errors
    }
  };

  const portalLinks = useMemo(() => {
    const cleanSuburb = suburb && suburb !== 'all' ? suburb.toLowerCase().replace(/\s+/g, '-') : 'perth';
    return [
      {
        name: 'REIWA',
        url:
          suburb && suburb !== 'all'
            ? `https://reiwa.com.au/rent/${cleanSuburb}-wa/`
            : 'https://reiwa.com.au/rent/',
      },
      {
        name: 'Realestate.com.au',
        url:
          suburb && suburb !== 'all'
            ? `https://www.realestate.com.au/rent/in-${encodeURIComponent(suburb)},+wa/list-1`
            : 'https://www.realestate.com.au/rent/in-perth+-+greater+region,+wa/list-1',
      },
      {
        name: 'Domain',
        url:
          suburb && suburb !== 'all'
            ? `https://www.domain.com.au/rent/${cleanSuburb}-wa/`
            : 'https://www.domain.com.au/rent/perth-wa-6000/',
      },
    ];
  }, [suburb]);

  const properties = data?.properties || [];
  const suburbs = data?.suburbs || [];

  return (
    <section aria-label="Perth Rental Properties" className="space-y-7">
      {/* Editorial Subheader & Direct Portal Links */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-[#141413]/15">
        <div>
          <h2 className="font-serif text-2xl sm:text-[26px] font-bold text-[#141413]">
            Perth Rental Properties
          </h2>
          <p className="text-xs sm:text-[13px] text-[#62605A] mt-1 max-w-2xl">
            Live currently available Perth &amp; Western Australia rental listings verified from
            public WA agency feeds. Expired listings are automatically removed on refresh.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <span className="text-[#8B8880]">Search portals directly:</span>
          {portalLinks.map((portal) => (
            <a
              key={portal.name}
              href={portal.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[#141413] font-medium hover:underline whitespace-nowrap"
            >
              {portal.name}
              <ExternalLink className="w-3 h-3" />
            </a>
          ))}
        </div>
      </div>

      {/* Filter Ribbon — Unboxed Editorial Controls */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 pb-5 border-b border-[#141413]/12 items-end">
        <label className="block">
          <span className="block text-[11px] uppercase tracking-[0.06em] text-[#62605A] mb-1.5">
            Suburb
          </span>
          <select
            value={suburb}
            onChange={(e) => setSuburb(e.target.value)}
            className="w-full h-9 px-2.5 bg-transparent border border-[#141413]/20 text-xs text-[#141413] focus:outline-none focus:border-[#141413]"
          >
            <option value="all">All Perth suburbs</option>
            {suburbs.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="block text-[11px] uppercase tracking-[0.06em] text-[#62605A] mb-1.5">
            Max Weekly Rent
          </span>
          <select
            value={maxPrice}
            onChange={(e) => setMaxPrice(e.target.value)}
            className="w-full h-9 px-2.5 bg-transparent border border-[#141413]/20 text-xs text-[#141413] font-mono focus:outline-none focus:border-[#141413]"
          >
            <option value="">Any price</option>
            <option value="550">Up to $550 / wk</option>
            <option value="650">Up to $650 / wk</option>
            <option value="750">Up to $750 / wk</option>
            <option value="850">Up to $850 / wk</option>
            <option value="1000">Up to $1,000 / wk</option>
            <option value="1300">Up to $1,300 / wk</option>
          </select>
        </label>

        <label className="block">
          <span className="block text-[11px] uppercase tracking-[0.06em] text-[#62605A] mb-1.5">
            Bedrooms
          </span>
          <select
            value={minBeds}
            onChange={(e) => setMinBeds(e.target.value)}
            className="w-full h-9 px-2.5 bg-transparent border border-[#141413]/20 text-xs text-[#141413] focus:outline-none focus:border-[#141413]"
          >
            <option value="0">Any bedrooms</option>
            <option value="1">1+ bedroom</option>
            <option value="2">2+ bedrooms</option>
            <option value="3">3+ bedrooms</option>
            <option value="4">4+ bedrooms</option>
          </select>
        </label>

        <label className="block">
          <span className="block text-[11px] uppercase tracking-[0.06em] text-[#62605A] mb-1.5">
            Property Type
          </span>
          <select
            value={propertyType}
            onChange={(e) => setPropertyType(e.target.value)}
            className="w-full h-9 px-2.5 bg-transparent border border-[#141413]/20 text-xs text-[#141413] focus:outline-none focus:border-[#141413]"
          >
            <option value="all">All types</option>
            <option value="House">House / Townhouse / Villa</option>
            <option value="Apartment">Apartment / Unit</option>
          </select>
        </label>

        <label className="block">
          <span className="block text-[11px] uppercase tracking-[0.06em] text-[#62605A] mb-1.5">
            Sort By
          </span>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as 'price_asc' | 'price_desc' | 'newest')}
            className="w-full h-9 px-2.5 bg-transparent border border-[#141413]/20 text-xs text-[#141413] focus:outline-none focus:border-[#141413]"
          >
            <option value="price_asc">Weekly Rent: Low to High</option>
            <option value="price_desc">Weekly Rent: High to Low</option>
            <option value="newest">Recently Verified</option>
          </select>
        </label>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShortlistedOnly((v) => !v)}
            className={`flex-1 h-9 px-3 text-xs font-medium border transition-colors whitespace-nowrap ${
              shortlistedOnly
                ? 'bg-[#141413] text-[#F7F5EC] border-[#141413]'
                : 'border-[#141413]/25 text-[#141413] hover:border-[#141413]'
            }`}
          >
            {shortlistedOnly ? 'Shortlist Active' : 'Shortlisted Only'}
          </button>
          <button
            type="button"
            onClick={async () => {
              await onRefreshRentals();
              await fetchRentals();
            }}
            disabled={isRefreshing}
            title="Re-verify active Perth rental listings"
            className="h-9 w-9 flex items-center justify-center border border-[#141413]/20 text-[#141413] hover:border-[#141413] disabled:opacity-50 shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Results Status Summary */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#62605A]">
        <span className="font-mono tabular-nums">
          {properties.length} live {properties.length === 1 ? 'listing' : 'listings'} available
          {data?.activeSources && data.activeSources.length > 0
            ? ` · Sources: ${data.activeSources.join(', ')}`
            : ''}
        </span>
        {data?.lastUpdatedAt && (
          <span className="tabular-nums">
            Last verified {formatRelativeTime(data.lastUpdatedAt)}
          </span>
        )}
      </div>

      {error && (
        <div className="py-6 border-y border-[#141413]/15 text-sm text-[#9A3412]">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="space-y-3 animate-pulse">
              <div className="aspect-[16/10] bg-[#EAE7DC]" />
              <div className="h-5 w-1/3 bg-[#EAE7DC]" />
              <div className="h-4 w-3/4 bg-[#EAE7DC]" />
              <div className="h-3 w-1/2 bg-[#EAE7DC]" />
            </div>
          ))}
        </div>
      ) : properties.length === 0 ? (
        <div className="py-12 text-center border border-[#141413]/12 px-6">
          <p className="font-serif text-xl text-[#141413]">
            No active Perth listings match these filters
          </p>
          <p className="mt-2 text-xs text-[#62605A] max-w-md mx-auto">
            Try clearing your suburb or price ceiling, or open the live filtered search on REIWA,
            Realestate.com.au, or Domain above.
          </p>
          {(suburb !== 'all' || maxPrice || minBeds !== '0' || propertyType !== 'all' || shortlistedOnly) && (
            <button
              type="button"
              onClick={() => {
                setSuburb('all');
                setMaxPrice('');
                setMinBeds('0');
                setPropertyType('all');
                setShortlistedOnly(false);
              }}
              className="mt-4 px-4 py-2 text-xs font-medium bg-[#141413] text-[#F7F5EC] hover:opacity-85"
            >
              Reset Rental Filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-10">
          {properties.map((prop) => (
            <article
              key={prop.id}
              className="group flex flex-col justify-between pb-6 border-b border-[#141413]/12"
            >
              <div>
                <a
                  href={safeHref(prop.listingUrl)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block mb-3.5"
                >
                  <EditorialImage
                    src={prop.imageUrl}
                    alt={prop.address}
                    sourceName={prop.sourceName}
                    aspectClass="aspect-[16/10]"
                    monochrome={false}
                  />
                </a>

                <div className="flex items-baseline justify-between gap-2">
                  <div className="font-mono text-lg font-medium text-[#141413] tabular-nums">
                    <span className="editorial-mark-yellow">{prop.priceText}</span>
                  </div>
                  <span className="text-[11px] uppercase tracking-[0.06em] text-[#62605A]">
                    {prop.propertyType}
                  </span>
                </div>

                <a
                  href={safeHref(prop.listingUrl)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block mt-2"
                >
                  <h3 className="font-serif text-[19px] leading-[1.25] font-bold text-[#141413] group-hover:opacity-75 transition-opacity">
                    {prop.suburb}
                    {prop.postcode ? ` ${prop.postcode}` : ''}
                  </h3>
                  <p className="text-xs text-[#62605A] mt-0.5">{prop.address}</p>
                </a>

                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#141413] font-mono tabular-nums">
                  {prop.bedrooms !== null && <span>{prop.bedrooms} Bed</span>}
                  {prop.bathrooms !== null && (
                    <>
                      <span className="text-[#8B8880]" aria-hidden="true">·</span>
                      <span>{prop.bathrooms} Bath</span>
                    </>
                  )}
                  {prop.parking !== null && (
                    <>
                      <span className="text-[#8B8880]" aria-hidden="true">·</span>
                      <span>{prop.parking} Car</span>
                    </>
                  )}
                </div>

                {prop.inspectionDate && (
                  <p className="mt-2 text-xs text-[#62605A]">
                    Inspection: <span className="text-[#141413]">{prop.inspectionDate}</span>
                  </p>
                )}
              </div>

              <div className="mt-4 pt-3 border-t border-[#141413]/8 flex items-center justify-between gap-2 text-xs text-[#62605A]">
                <div className="truncate">
                  <span>{prop.sourceName}</span>
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    Verified {formatRelativeTime(prop.lastVerifiedAt)}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleToggleShortlist(prop)}
                    aria-label={prop.isShortlisted ? 'Remove from shortlist' : 'Save to shortlist'}
                    title={prop.isShortlisted ? 'Shortlisted' : 'Save to shortlist'}
                    className={`p-1 transition-colors ${
                      prop.isShortlisted
                        ? 'text-[#141413]'
                        : 'text-[#8B8880] hover:text-[#141413]'
                    }`}
                  >
                    <Bookmark
                      className="w-4 h-4"
                      fill={prop.isShortlisted ? 'currentColor' : 'none'}
                    />
                  </button>
                  <a
                    href={safeHref(prop.listingUrl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-[#141413] font-medium hover:underline"
                  >
                    Listing
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
};
