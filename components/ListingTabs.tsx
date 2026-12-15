'use client';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { ListingView } from '@/lib/filterParams';

const TABS: { view: ListingView; label: string }[] = [
  { view: 'scheduled', label: 'Scheduled' },
  { view: 'ongoing', label: 'Ongoing / TBD' },
];

/** Stable ids, so a control outside the tabs can hand focus to one. */
export const tabId = (view: ListingView) => `listing-tab-${view}`;

/**
 * Splits the upcoming list into listings with a parsed audition date and the
 * ones without. These used to sit at the end of a date sort, under a heading
 * nobody would scroll 178 rows to reach (#155), so each gets its own tab, with
 * a count so the second one is visibly worth opening.
 *
 * Roles, roving focus and arrow keys come from Base UI. Only the active panel
 * renders `children`, so the table is never built twice.
 */
export default function ListingTabs({
  view,
  counts,
  onChange,
  children,
}: {
  view: ListingView;
  counts: Record<ListingView, number>;
  onChange: (view: ListingView) => void;
  children: React.ReactNode;
}) {
  return (
    <Tabs value={view} onValueChange={(value) => onChange(value as ListingView)}>
      {/* activateOnFocus: switching is instant, so arrowing to a tab selects it. */}
      <TabsList variant="line" aria-label="Auditions" activateOnFocus className="mb-2">
        {TABS.map(({ view: v, label }) => (
          <TabsTrigger key={v} value={v} id={tabId(v)} className="px-3">
            {label}
            {/* The gap is only visual: without the hidden words, the tab's
                accessible name runs the two together as "Scheduled178". */}
            <span className="sr-only"> (</span>
            <span className="rounded-full bg-muted px-1.5 py-0.5 text-xs tabular-nums">
              {counts[v]}
            </span>
            <span className="sr-only">{counts[v] === 1 ? ' listing)' : ' listings)'}</span>
          </TabsTrigger>
        ))}
      </TabsList>
      {TABS.map(({ view: v }) => (
        <TabsContent key={v} value={v}>
          {v === view ? children : null}
        </TabsContent>
      ))}
    </Tabs>
  );
}
