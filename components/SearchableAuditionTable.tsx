'use client';

import { useState, useEffect, useMemo } from 'react';
import { Audition } from '@/lib/types';
import AuditionTable from '@/components/AuditionTable';
import ListingTabs, { tabId } from '@/components/ListingTabs';
import { distanceMiles } from '@/lib/geo/distance';
import { resolveLocation, LocationLookup } from '@/app/actions/geocode';
import { Button } from '@/components/ui/button';
import { track } from '@/lib/analytics';
import {
  FLAGS,
  FlagKey,
  Filters,
  RADII,
  US_STATES,
  applyFilters,
  flagMatch,
} from '@/lib/filterParams';

function matches(audition: Audition, query: string): boolean {
  const needle = query.toLowerCase();
  const haystack = [audition.theater?.name ?? '', audition.show_name ?? '']
    .join(' ')
    .toLowerCase();
  return haystack.includes(needle);
}

// A bare town name can be in 28 states, which is more buttons than anyone
// reads. The ones we show first are the states with listings in them, so for
// most towns the whole answer is above the fold and this cap never bites.
const CHOICES_SHOWN = 6;

interface Props {
  auditions: Audition[];
  sort: string;
  direction: string;
  basePath: string;
  /** Read from the URL by the page, so a shared or reloaded link opens filtered. */
  initialFilters: Filters;
  /**
   * Split listings with no parsed date into their own "Ongoing / TBD" tab.
   * Upcoming only: on /past an undated row is one whose season has closed,
   * which is the opposite of ongoing.
   */
  groupUndated?: boolean;
}

/**
 * Splits rows into those with a parsed audition date and those without.
 *
 * Under a date sort, the dated rows are also re-sorted: the server sorts on
 * audition_date_start alone, so a row with only a deadline ("by Jul 26") has a
 * null start and would sink below every dated row. Here it is placed by its
 * deadline instead. The sort is stable, so ties keep the server's order (and
 * its id tiebreak). Any other sort is left exactly as it arrived.
 */
function splitUndated(rows: Audition[], dateSort: 'asc' | 'desc' | null) {
  const key = (a: Audition) => a.audition_date_start ?? a.audition_date_end;
  const dated = rows.filter((a) => key(a));
  if (dateSort) {
    const sign = dateSort === 'desc' ? -1 : 1;
    dated.sort((a, b) => sign * key(a)!.localeCompare(key(b)!));
  }
  const undated = rows.filter((a) => !key(a));
  return { dated, undated };
}

export default function SearchableAuditionTable({
  auditions,
  sort,
  direction,
  basePath,
  initialFilters,
  groupUndated = false,
}: Props) {
  const [query, setQuery] = useState(initialFilters.query);
  // Seeded rather than left to the debounce, so a filtered link renders
  // filtered on the first paint instead of flashing the full list.
  const [debouncedQuery, setDebouncedQuery] = useState(initialFilters.query);
  const [fromDate, setFromDate] = useState(initialFilters.fromDate);
  const [selectedState, setSelectedState] = useState(initialFilters.state);
  const [flags, setFlags] = useState<FlagKey[]>(initialFilters.flags);
  const [includeUnstated, setIncludeUnstated] = useState(initialFilters.includeUnstated);
  const [view, setView] = useState(initialFilters.view);

  const [locationInput, setLocationInput] = useState(initialFilters.near);
  const [radius, setRadius] = useState(initialFilters.radius);
  // Null means the reader is sorting by a column instead: the two cannot both
  // govern, and whichever was touched last wins.
  const [distanceSort, setDistanceSort] = useState<'asc' | 'desc' | null>('asc');
  // The query that produced the result is stored alongside it, so the state of
  // the lookup can be read off the current input rather than tracked in a
  // second state that could disagree with it.
  const [lookup, setLookup] = useState<{ query: string; result: LocationLookup } | null>(null);
  // The town whose full list of states has been asked for, stored the same way
  // the lookup is: a fresh town means a fresh list, and reading the expansion
  // off the current input is what keeps the two from disagreeing.
  const [expandedChoices, setExpandedChoices] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const location = locationInput.trim();

  // The filters as they should appear in a link. The search term goes in only
  // once debounced, the same moment it starts filtering the rows.
  const filters: Filters = {
    query: debouncedQuery,
    state: selectedState,
    fromDate,
    near: location,
    radius,
    flags,
    includeUnstated,
    // Without tabs there is no view to remember, so a stray ?view=ongoing on
    // /past is dropped rather than carried along.
    view: groupUndated ? view : 'scheduled',
  };
  const filterParams = applyFilters(new URLSearchParams(), filters).toString();

  // Mirrors the filters into the address bar. replaceState rather than
  // pushState: a history entry per keystroke would make Back useless. Next
  // syncs its router with native history calls, so this neither reloads nor
  // refetches. Sort and dir are read from the current URL and left as they are.
  useEffect(() => {
    const params = applyFilters(new URLSearchParams(window.location.search), filters);
    const search = params.toString();
    if (search === window.location.search.replace(/^\?/, '')) return;
    window.history.replaceState(null, '', search ? `?${search}` : window.location.pathname);
    // filterParams is the serialized form of `filters`, so it is the whole dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterParams]);

  // The lookup table lives on the server, so this is a round trip -- debounced
  // longer than the text search for that reason. A response for a query the
  // reader has already typed past is discarded rather than applied late.
  useEffect(() => {
    if (!location) return;
    let current = true;
    const timer = setTimeout(async () => {
      const result = await resolveLocation(location);
      if (current) setLookup({ query: location, result });
    }, 400);

    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [location]);

  const settled = lookup?.query === location ? lookup.result : null;
  const origin = settled?.kind === 'found' ? settled.location : null;
  const originStatus = !location ? 'idle' : !settled ? 'resolving' : settled.kind;

  // Twenty Princetons is a question the reader cannot answer from the names
  // alone, so each one is measured against the listings and carries the count.
  // Which state has theaters in it is far too weak a signal to sort on -- 17 of
  // the 20 Princetons are in states this site has listings in -- but which
  // Princeton has auditions near it picks out the right one immediately.
  const choices = useMemo(() => {
    if (settled?.kind !== 'choices') return [];
    const placed = auditions
      .map((a) => a.theater)
      .filter((t) => t?.latitude != null && t?.longitude != null)
      .map((t) => ({ latitude: t!.latitude!, longitude: t!.longitude! }));

    return settled.places
      .map((place) => ({
        label: `${settled.city}, ${place.state}`,
        nearby: placed.filter((t) => distanceMiles(place, t) <= radius).length,
      }))
      // Sort is stable, so towns with nothing near them keep their alphabetical
      // order behind the ones that do.
      .sort((a, b) => b.nearby - a.nearby);
  }, [settled, auditions, radius]);

  const shownChoices =
    expandedChoices === location ? choices : choices.slice(0, CHOICES_SHOWN);

  // Keyed by audition id rather than theater id: that is what the table has in
  // hand for each row, and two auditions at one theater share a distance.
  const distances = useMemo(() => {
    if (!origin) return null;
    const miles = new Map<string, number>();
    for (const audition of auditions) {
      const theater = audition.theater;
      if (theater?.latitude == null || theater?.longitude == null) continue;
      miles.set(
        audition.id,
        distanceMiles(origin, { latitude: theater.latitude, longitude: theater.longitude })
      );
    }
    return miles;
  }, [auditions, origin]);

  const matchesFilters = (a: Audition) => {
    if (debouncedQuery && !matches(a, debouncedQuery)) return false;
    if (fromDate) {
      if (!a.audition_date_start) return false;
      if (a.audition_date_start < fromDate) return false;
    }
    if (selectedState && a.theater?.state !== selectedState) return false;
    return true;
  };

  const withinRadius = (a: Audition) => {
    if (!distances) return true;
    const miles = distances.get(a.id);
    return miles !== undefined && miles <= radius;
  };

  const flagStatus = (a: Audition) => (flags.length ? flagMatch(a, flags) : 'yes');

  const matched = auditions.filter(matchesFilters);
  const withoutRadius = matched.filter((a) => {
    const status = flagStatus(a);
    return status === 'yes' || (status === 'unstated' && includeUnstated);
  });

  // Theaters we could not place are dropped while a radius is on -- there is no
  // honest way to say whether they are within it -- but they are counted, so
  // the reader knows the list is not the whole story.
  const filtered = distances ? withoutRadius.filter(withinRadius) : withoutRadius;

  // Listings that pass everything else but whose postings are silent on a flag
  // that is on. Counted whether or not they are showing, so the note can offer
  // to hide them again as easily as it offered to show them.
  const unstatedCount = flags.length
    ? matched.filter((a) => flagStatus(a) === 'unstated' && withinRadius(a)).length
    : 0;
  const unstatedTopics = FLAGS.filter((f) => flags.includes(f.key))
    .map((f) => f.unstated)
    .join(' or ');

  const toggleFlag = (key: FlagKey) =>
    setFlags((previous) =>
      previous.includes(key)
        ? previous.filter((k) => k !== key)
        // Kept in FLAGS order, so the URL and the note read the same however
        // the reader clicked them on.
        : FLAGS.map((f) => f.key).filter((k) => k === key || previous.includes(k))
    );

  // The URL drops `unstated` once no flag is on, so the state has to as well --
  // otherwise the next flag turned on would include the blanks, and a reload of
  // that same URL would not. Set during render, React's pattern for state that
  // follows other state, so no frame ever shows the two disagreeing.
  if (flags.length === 0 && includeUnstated) setIncludeUnstated(false);

  const unplaceable = distances
    ? withoutRadius.filter((a) => !distances.has(a.id)).length
    : 0;

  // Overrides the server's ordering, which is the point: the column headers
  // sort through the URL, and the distances only exist in the browser. It is
  // an override, though, so it has to stand down when a column header is
  // clicked -- otherwise the URL says "by date" and the rows say otherwise.
  const byDistance = Boolean(distances && distanceSort);
  const ordered =
    distances && distanceSort
      ? [...filtered].sort((a, b) => {
          const sign = distanceSort === 'asc' ? 1 : -1;
          return sign * ((distances.get(a.id) ?? 0) - (distances.get(b.id) ?? 0));
        })
      : filtered;

  // The tab is a filter, so it applies under every sort; split after all the
  // other filters so each tab's count is what that tab would show.
  const dateSort = sort === 'audition_dates' && !byDistance ? (direction === 'desc' ? 'desc' : 'asc') : null;
  const { dated, undated } = groupUndated
    ? splitUndated(ordered, dateSort)
    : { dated: ordered, undated: [] as Audition[] };
  const shown = view === 'ongoing' && groupUndated ? undated : dated;
  const otherCount = view === 'ongoing' ? dated.length : undated.length;
  const otherView = view === 'ongoing' ? 'scheduled' : 'ongoing';

  // Reported once the inputs settle, not per keystroke: the search term is
  // already debounced, and the lookup only settles once the reader stops
  // typing. The counts are read inside the effect but deliberately left out of
  // its dependencies, so a re-render alone never sends a second event.
  const resultCount = ordered.length;
  useEffect(() => {
    if (debouncedQuery) track('search', { search_term: debouncedQuery, results: resultCount });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQuery]);

  useEffect(() => {
    if (origin) track('location_set', { radius });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origin]);

  const flagList = flags.join(',');
  const filtersActive = Boolean(debouncedQuery || selectedState || fromDate || origin || flagList);
  useEffect(() => {
    if (filtersActive && resultCount === 0) {
      track('no_results', {
        search_term: debouncedQuery || undefined,
        state: selectedState || undefined,
        radius: origin ? radius : undefined,
        flags: flagList || undefined,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersActive && resultCount === 0, debouncedQuery, selectedState, fromDate, origin, radius, flagList, includeUnstated]);

  // The list, or why it is empty. Rendered inside the active tab when the
  // page has tabs, and on its own when it does not.
  const results =
    ordered.length === 0 ? (
      <div className="mt-16 text-center text-muted-foreground">
        <p className="text-lg font-medium">No auditions match your filters</p>
        <p className="text-sm mt-2">
          {origin
            ? `Nothing within ${radius} miles of ${origin.label}. Try a wider radius.`
            : 'Try adjusting your search, state, date, or filters.'}
        </p>
      </div>
    ) : shown.length === 0 ? (
      // Matches exist, just on the other tab: say so, or a search for a
      // theater whose only listing is "rolling" looks like it found nothing.
      <div className="mt-16 text-center text-muted-foreground">
        <p className="text-lg font-medium">
          {view === 'ongoing' ? 'No ongoing listings match' : 'No scheduled auditions match'}
        </p>
        <p className="text-sm mt-2">
          {otherCount === 1 ? '1 listing matches' : `${otherCount} listings match`} under{' '}
          <button
            type="button"
            onClick={() => {
              setView(otherView);
              // This button vanishes with the switch; without somewhere to
              // land, keyboard focus would fall back to the top of the page.
              document.getElementById(tabId(otherView))?.focus();
            }}
            className="text-link hover:underline"
          >
            {otherView === 'ongoing' ? 'Ongoing / TBD' : 'Scheduled'}
          </button>
          .
        </p>
      </div>
    ) : (
      <>
        {unplaceable > 0 && (
          <p className="mb-2 text-xs text-muted-foreground">
            {unplaceable === 1
              ? "1 audition is hidden: we don't have coordinates for its theater. " +
                'Clear the location to see it.'
              : `${unplaceable} auditions are hidden: we don't have coordinates for ` +
                'their theaters. Clear the location to see them.'}
          </p>
        )}
        <AuditionTable
          auditions={shown}
          sort={sort}
          direction={direction}
          basePath={basePath}
          filterParams={filterParams}
          query={debouncedQuery}
          distances={distances ?? undefined}
          distanceSort={distanceSort ?? undefined}
          onSortByDistance={() =>
            setDistanceSort((previous) => (previous === 'asc' ? 'desc' : 'asc'))
          }
          onSortByColumn={() => setDistanceSort(null)}
        />
      </>
    );

  return (
    <div>
      {/* Each control takes a full line on a phone and they share a row from
          sm up. Unwrapped, these three held one 635px line open and pushed the
          whole page into sideways scrolling. */}
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <input
          type="search"
          aria-label="Search theaters or shows"
          placeholder="Search theaters or shows…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="w-full sm:w-auto sm:flex-1 rounded-md border border-input px-3 py-1.5 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
        />
        <select
          aria-label="State"
          value={selectedState}
          onChange={(e) => setSelectedState(e.target.value)}
          className="w-full sm:w-auto select-chevron rounded-md border border-input px-3 pr-9 py-1.5 text-sm text-foreground/75 focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
        >
          <option value="">All states</option>
          {US_STATES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <div className="flex w-full sm:w-auto items-center gap-1.5 sm:shrink-0">
          <label htmlFor="from-date" className="text-sm text-muted-foreground whitespace-nowrap">
            {/* The full phrasing wants ~160px it does not have on a phone. */}
            <span className="sm:hidden">On or after</span>
            <span className="hidden sm:inline">Audition date on or after</span>
          </label>
          <input
            id="from-date"
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="min-w-0 flex-1 sm:flex-none rounded-md border border-input px-3 py-1.5 text-sm text-foreground/75 focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
          />
          {fromDate && (
            <button
              onClick={() => setFromDate('')}
              type="button"
              className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground text-lg leading-none"
              aria-label="Clear date filter"
            >
              ×
            </button>
          )}
        </div>
      </div>

      <div role="group" aria-labelledby="only-show" className="flex flex-wrap items-center gap-1.5 mb-4">
        <span id="only-show" className="mr-1.5 text-sm text-muted-foreground">
          Only show
        </span>
        {FLAGS.map((flag) => {
          const on = flags.includes(flag.key);
          return (
            <button
              key={flag.key}
              type="button"
              aria-pressed={on}
              onClick={() => toggleFlag(flag.key)}
              className={`inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                on
                  ? 'border-ring bg-muted text-foreground font-medium'
                  : 'border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              {on && <span aria-hidden className="text-success">✓</span>}
              {flag.label}
            </button>
          );
        })}
      </div>

      <div className="mb-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <label htmlFor="radius" className="text-sm text-muted-foreground whitespace-nowrap">
            Within
          </label>
          <select
            id="radius"
            value={radius}
            onChange={(e) => setRadius(Number(e.target.value))}
            className="select-chevron rounded-md border border-input px-3 pr-9 py-1.5 text-sm text-foreground/75 focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
          >
            {RADII.map((miles) => (
              <option key={miles} value={miles}>{miles} miles</option>
            ))}
          </select>
          <span className="text-sm text-muted-foreground">of</span>
          <input
            id="near"
            type="text"
            aria-label="Location: ZIP, or town and state"
            placeholder="ZIP, or town and state (Princeton, NJ)"
            value={locationInput}
            onChange={(e) => setLocationInput(e.target.value)}
            className="min-w-0 flex-1 sm:w-72 sm:flex-none rounded-md border border-input px-3 py-1.5 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
          />
          {locationInput && (
            <button
              onClick={() => setLocationInput('')}
              type="button"
              className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground text-lg leading-none"
              aria-label="Clear location filter"
            >
              ×
            </button>
          )}
          {/* Takes its own line on a phone rather than crushing the input. */}
          <span className="w-full sm:w-auto text-sm text-muted-foreground" aria-live="polite">
            {originStatus === 'resolving' && 'Looking up…'}
            {originStatus === 'none' && (
              <span className="text-destructive">
                Could not find that. Try a 5-digit ZIP, or a town with its state.
              </span>
            )}
            {originStatus === 'choices' &&
              settled?.kind === 'choices' &&
              (settled.places.length === 1
              ? 'Did you mean:'
              : `${settled.places.length} towns are called ${settled.city}. Which one?`)}
            {originStatus === 'found' && origin && `Measuring from ${origin.label}`}
          </span>
      </div>

      {/* Picking a choice writes it back into the box rather than setting the
          origin directly, so the text the reader sees is always the text the
          lookup ran on and there is no second place for the answer to live. */}
      {choices.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {shownChoices.map((choice) => (
            <Button
              key={choice.label}
              variant="outline"
              size="sm"
              onClick={() => setLocationInput(choice.label)}
            >
              {choice.label}
              <span className="text-muted-foreground">
                {choice.nearby === 1 ? '1 nearby' : `${choice.nearby} nearby`}
              </span>
            </Button>
          ))}
          {choices.length > shownChoices.length && (
            <Button variant="ghost" size="sm" onClick={() => setExpandedChoices(location)}>
              +{choices.length - shownChoices.length} more
            </Button>
          )}
        </div>
      )}
      </div>

      {/* Filtering happens as the reader types, with nothing else to tell a
          screen reader the list changed. Initial content is not announced,
          so this speaks only once a filter moves the count. */}
      <p role="status" className="sr-only">
        {shown.length === 1 ? '1 audition' : `${shown.length} auditions`}
      </p>

      {/* Above the empty state as well as the table: when every match is a
          listing that doesn't say, this note is the way out. */}
      {unstatedCount > 0 && (
        <p className="mb-2 text-xs text-muted-foreground">
          {includeUnstated
            ? `Including ${unstatedCount === 1 ? '1 audition whose posting doesn\'t' : `${unstatedCount} auditions whose postings don't`} say ${unstatedTopics}. `
            : `${unstatedCount === 1 ? '1 audition is hidden: its posting doesn\'t' : `${unstatedCount} auditions are hidden: their postings don't`} say ${unstatedTopics}. `}
          <button
            type="button"
            onClick={() => setIncludeUnstated(!includeUnstated)}
            className="text-link hover:underline"
          >
            {includeUnstated ? 'Hide them' : 'Show them'}
          </button>
        </p>
      )}

      {groupUndated ? (
        <ListingTabs
          view={view}
          counts={{ scheduled: dated.length, ongoing: undated.length }}
          onChange={setView}
        >
          {results}
        </ListingTabs>
      ) : (
        results
      )}
    </div>
  );
}
