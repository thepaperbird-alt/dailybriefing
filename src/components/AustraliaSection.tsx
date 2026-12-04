import React from 'react';
import type { Article } from '../shared/types.ts';
import { FrontPageGrid } from './FrontPageGrid.tsx';
import { PerthRentalsFeed } from './PerthRentalsFeed.tsx';

export type AustraliaTab = 'all' | 'perth-wa' | 'national' | 'rentals';

interface AustraliaSectionProps {
  activeTab: AustraliaTab;
  articles: Article[];
  onToggleBookmark: (articleId: number) => void;
  onRecordView: (articleId: number) => void;
  onRefreshRentals: () => Promise<void>;
  isRefreshing: boolean;
}

export const AustraliaSection: React.FC<AustraliaSectionProps> = ({
  activeTab,
  articles,
  onToggleBookmark,
  onRecordView,
  onRefreshRentals,
  isRefreshing,
}) => {
  if (activeTab === 'rentals') {
    return (
      <PerthRentalsFeed
        onRefreshRentals={onRefreshRentals}
        isRefreshing={isRefreshing}
      />
    );
  }

  const perthWa = articles.filter((a) => a.subcategory === 'perth-wa');
  const national = articles.filter((a) => a.subcategory === 'national');

  if (activeTab === 'perth-wa') {
    return (
      <FrontPageGrid
        articles={perthWa}
        onToggleBookmark={onToggleBookmark}
        onRecordView={onRecordView}
        showCategoryKicker={false}
      />
    );
  }

  if (activeTab === 'national') {
    return (
      <FrontPageGrid
        articles={national}
        onToggleBookmark={onToggleBookmark}
        onRecordView={onRecordView}
        showCategoryKicker={false}
      />
    );
  }

  // Combined Australia view: Perth & WA prioritised first, then Australia National, then Perth Rentals
  return (
    <div className="space-y-14">
      {perthWa.length > 0 && (
        <div>
          <div className="flex items-baseline justify-between border-b border-[#141413]/15 pb-3 mb-7">
            <div>
              <h2 className="font-serif text-2xl font-bold text-[#141413]">
                Perth &amp; Western Australia
              </h2>
              <p className="text-xs text-[#62605A] mt-0.5">
                Local Perth, Fremantle, WA government, transport, healthcare &amp; housing developments
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-[#62605A]">
              {perthWa.length} stories
            </span>
          </div>
          <FrontPageGrid
            articles={perthWa.slice(0, 14)}
            onToggleBookmark={onToggleBookmark}
            onRecordView={onRecordView}
            showCategoryKicker={false}
          />
        </div>
      )}

      {national.length > 0 && (
        <div>
          <div className="flex items-baseline justify-between border-b border-[#141413]/15 pb-3 mb-7">
            <div>
              <h2 className="font-serif text-2xl font-bold text-[#141413]">
                Australia — National
              </h2>
              <p className="text-xs text-[#62605A] mt-0.5">
                National politics, immigration &amp; visa policy, economy, cost of living &amp; housing policy
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-[#62605A]">
              {national.length} stories
            </span>
          </div>
          <FrontPageGrid
            articles={national.slice(0, 12)}
            onToggleBookmark={onToggleBookmark}
            onRecordView={onRecordView}
            showCategoryKicker={false}
          />
        </div>
      )}

      <div className="pt-4 border-t-2 border-[#141413]">
        <PerthRentalsFeed
          onRefreshRentals={onRefreshRentals}
          isRefreshing={isRefreshing}
        />
      </div>
    </div>
  );
};
