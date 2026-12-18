'use client';

import { useActionState, useState, useEffect } from 'react';
import Link from 'next/link';
import { addTheater, checkAuditionPage, findSimilarTheaters, SimilarTheater } from './actions';
import { track } from '@/lib/analytics';
import NewTabNote from '@/components/NewTabNote';
import { logout } from '../admin/login/actions';
import type { Suggestion } from '@/lib/suggestion';
import type { ScrapeCheck, Verdict } from '@/lib/scrapeCheck';

/** A suggestion issue opened through its approve link, for an admin to review. */
export interface Prefill {
  issueNumber: number;
  fields?: Suggestion;
  duplicates?: SimilarTheater[];
  scrapeCheck?: ScrapeCheck;
  error?: string;
}

const VERDICT: Record<Verdict, { headline: string; box: string }> = {
  good: { headline: 'Looks scrapeable', box: 'border-success-border bg-success-muted text-success' },
  doubtful: { headline: 'Might not scrape well', box: 'border-warning-border bg-warning-muted text-warning' },
  bad: { headline: 'The scraper can’t use this page', box: 'border-destructive bg-destructive/10 text-destructive' },
};

/** Only http(s) is ever made a link: the URL may be a visitor's. */
function isWebUrl(raw: string): boolean {
  try {
    const { protocol } = new URL(raw);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

const ISSUE_URL = 'https://github.com/hbarudin/audition-aggregator/issues/';

const STATES = [
  'AK','AL','AR','AZ','CA','CO','CT','DC','DE','FL','GA','HI','IA','ID','IL',
  'IN','KS','KY','LA','MA','MD','ME','MI','MN','MO','MS','MT','NC','ND','NE',
  'NH','NJ','NM','NV','NY','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT',
  'VA','VT','WA','WI','WV','WY',
];

const inputClass = 'w-full rounded-md border border-input px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent';

export default function AddTheaterForm({ isAdmin, prefill }: { isAdmin: boolean; prefill?: Prefill }) {
  const [formState, action, pending] = useActionState(addTheater, null);
  // Dropped once the theater is saved, so the cleared form is a plain one.
  const [review, setReview] = useState(prefill);
  const fields = review?.fields;
  const [duplicates, setDuplicates] = useState<SimilarTheater[]>(prefill?.duplicates ?? []);
  const [confirmed, setConfirmed] = useState(false);
  const [checking, setChecking] = useState(false);

  const [name, setName] = useState(fields?.name ?? '');
  const [url, setUrl] = useState(fields?.audition_page_url ?? '');
  const [formKey, setFormKey] = useState(0);
  const [scrapeCheck, setScrapeCheck] = useState(prefill?.scrapeCheck);
  const [scraping, setScraping] = useState(false);

  useEffect(() => {
    if (formState && 'success' in formState && formState.success) {
      track('theater_suggest', {});
      setName('');
      setUrl('');
      setDuplicates([]);
      setConfirmed(false);
      setReview(undefined);
      setScrapeCheck(undefined);
      setFormKey((k) => k + 1);
    }
  }, [formState]);

  async function checkDuplicates(nextName = name, nextUrl = url) {
    setChecking(true);
    try {
      const results = await findSimilarTheaters(nextName, nextUrl);
      setDuplicates(results);
      setConfirmed(false);
    } finally {
      setChecking(false);
    }
  }

  async function runScrapeCheck() {
    setScraping(true);
    setScrapeCheck(undefined);
    try {
      setScrapeCheck((await checkAuditionPage(url)) ?? undefined);
    } finally {
      setScraping(false);
    }
  }

  const blockSubmit = duplicates.length > 0 && !confirmed;

  return (
    <main className="max-w-xl mx-auto px-4 py-10">
      <header className="mb-8 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">{isAdmin ? 'Add theater' : 'Suggest a theater'}</h1>
          <p className="text-muted-foreground text-sm mt-1">
            {isAdmin
              ? 'Add a new theater to the scraper'
              : 'Know a theater we should be checking for auditions? Tell us and we’ll review it for the daily update.'}
          </p>
        </div>
        <Link href="/" className="text-sm text-muted-foreground hover:text-foreground transition-colors mt-1">
          ← Back
        </Link>
      </header>

      {/* The admin and visitor forms look alike, and the login lasts 30 days,
          so it's easy to add a theater directly while meaning to test a
          suggestion. A suggestion review has its own banner instead. */}
      {isAdmin && !review && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-md border border-border px-4 py-3 text-sm text-muted-foreground">
          <p>You’re signed in as admin, so this adds the theater straight to the daily scrape. No review issue is filed.</p>
          <form action={logout}>
            <button type="submit" className="underline hover:text-foreground">Sign out</button>
          </form>
        </div>
      )}

      {/* Always mounted: a live region only announces changes to content it
          already holds, so one rendered alongside its message can be missed. */}
      <div role="status">
        {formState && 'success' in formState && formState.success && (
          <div className="mb-6 rounded-md border border-success-border bg-success-muted px-4 py-3 text-sm text-success">
            {formState.suggested ? (
              <>Thanks! <span className="font-medium">{formState.theaterName}</span> was sent for review.{' '}</>
            ) : (
              <><span className="font-medium">{formState.theaterName}</span> was added successfully.{' '}</>
            )}
            <Link href="/" className="underline hover:text-success">Go back to the home page</Link>
            {formState.warning && <p className="mt-2 text-warning">{formState.warning}</p>}
          </div>
        )}
      </div>

      {review && (
        <div className={`mb-6 rounded-md border px-4 py-3 text-sm ${review.error ? 'border-destructive text-destructive' : 'border-border text-muted-foreground'}`}>
          {review.error ?? 'Reviewing a visitor’s suggestion. Fix anything that’s off, then add it; the issue closes on save.'}{' '}
          <a href={`${ISSUE_URL}${review.issueNumber}`} target="_blank" rel="noreferrer" className="underline hover:text-foreground">
            Issue #{review.issueNumber}<NewTabNote />
          </a>
        </div>
      )}

      <form key={formKey} action={action} className="flex flex-col gap-5">
        {fields && <input type="hidden" name="suggestion" value={review.issueNumber} />}
        {/* Hidden from screen readers, which already announce each field
            as required from its `required` attribute. */}
        <p aria-hidden className="text-xs text-muted-foreground">
          <span className="text-destructive">*</span> Required
        </p>
        <div>
          <label className="block text-sm font-medium text-foreground/75 mb-1.5" htmlFor="name">
            Theater name <span aria-hidden className="text-destructive">*</span>
          </label>
          <input
            id="name"
            name="name"
            type="text"
            required
            className={inputClass}
            placeholder="e.g. Steppenwolf Theatre"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={(e) => checkDuplicates(e.target.value, url)}
          />
        </div>

        <div className="flex gap-3">
          <div className="min-w-0 flex-1">
            <label className="block text-sm font-medium text-foreground/75 mb-1.5" htmlFor="city">
              City <span aria-hidden className="text-destructive">*</span>
            </label>
            <input id="city" name="city" type="text" required className={inputClass} placeholder="e.g. Chicago" defaultValue={fields?.city} />
          </div>
          <div className="w-28">
            <label className="block text-sm font-medium text-foreground/75 mb-1.5" htmlFor="state">
              State <span aria-hidden className="text-destructive">*</span>
            </label>
            <select id="state" name="state" required className={`${inputClass} select-chevron pr-9`} defaultValue={fields?.state ?? ''}>
              <option value="">—</option>
              {STATES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-foreground/75 mb-1.5" htmlFor="audition_page_url">
            Audition page URL <span aria-hidden className="text-destructive">*</span>
          </label>
          <input
            id="audition_page_url"
            name="audition_page_url"
            type="url"
            required
            className={inputClass}
            placeholder="https://..."
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              // A result for the old address would vouch for the new one.
              setScrapeCheck(undefined);
            }}
            onBlur={(e) => checkDuplicates(name, e.target.value)}
          />
          {isAdmin && (
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              {isWebUrl(url) && (
                <a href={url} target="_blank" rel="noreferrer noopener" className="underline text-muted-foreground hover:text-foreground">
                  Open page<NewTabNote />
                </a>
              )}
              <button
                type="button"
                onClick={runScrapeCheck}
                disabled={scraping || !isWebUrl(url)}
                className="underline text-muted-foreground hover:text-foreground disabled:no-underline disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {scraping ? 'Checking…' : scrapeCheck ? 'Check again' : 'Check if it’ll scrape'}
              </button>
            </div>
          )}
          {/* Always mounted, so the result is announced when it arrives. */}
          <div role="status">
            {scrapeCheck && (
              <div className={`mt-3 rounded-md border px-4 py-3 text-sm ${VERDICT[scrapeCheck.verdict].box}`}>
                <p className="font-medium">{VERDICT[scrapeCheck.verdict].headline}</p>
                <ul className="mt-1 list-disc pl-5 space-y-0.5">
                  {scrapeCheck.findings.map((f) => <li key={f.text}>{f.text}</li>)}
                </ul>
              </div>
            )}
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-foreground/75 mb-1.5" htmlFor="notes">
            Notes
          </label>
          <textarea id="notes" name="notes" rows={3} className={inputClass} defaultValue={fields?.notes} placeholder={isAdmin ? 'e.g. Cloudflare protected, check back manually' : 'e.g. They post auditions under “Get Involved”'} />
        </div>

        {/* Honeypot for form-spamming bots: off-screen, out of the tab order,
            and hidden from screen readers, so only a bot fills it in. */}
        <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
          <label htmlFor="website">Website</label>
          <input id="website" name="website" type="text" tabIndex={-1} autoComplete="off" />
        </div>

        {/* The duplicate list itself is too long to read out as an
            announcement, so this says it arrived and how many there are. */}
        <p role="status" className={checking ? 'text-sm text-muted-foreground' : 'sr-only'}>
          {checking
            ? 'Checking for duplicates…'
            : duplicates.length === 1
              ? '1 similar theater already exists. Review it before saving.'
              : duplicates.length > 1
                ? `${duplicates.length} similar theaters already exist. Review them before saving.`
                : ''}
        </p>

        {!checking && duplicates.length > 0 && (
          <div className="rounded-md border border-warning-border bg-warning-muted p-4">
            <p className="text-sm font-medium text-warning mb-2">
              Similar theaters already exist — double-check before saving:
            </p>
            <ul className="text-sm text-warning space-y-1 mb-3">
              {duplicates.map((t) => (
                <li key={t.id}>
                  <span className="font-medium">{t.name}</span>
                  {' — '}{t.city}, {t.state}
                  {t.audition_page_url && (
                    <> · <a href={t.audition_page_url} target="_blank" rel="noreferrer" className="underline hover:text-warning">{t.audition_page_url}<NewTabNote /></a></>
                  )}
                </li>
              ))}
            </ul>
            <label className="flex items-center gap-2 text-sm text-warning cursor-pointer">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              I've reviewed these and this is a different theater
            </label>
          </div>
        )}

        {'error' in (formState ?? {}) && (
          <p role="alert" className="text-sm text-destructive">{(formState as { error: string }).error}</p>
        )}

        <button
          type="submit"
          disabled={pending || blockSubmit}
          className="self-start rounded-md bg-primary text-primary-foreground text-sm font-medium px-4 py-2 hover:bg-primary/85 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {pending ? (isAdmin ? 'Saving…' : 'Sending…') : isAdmin ? 'Add theater' : 'Suggest theater'}
        </button>
      </form>
    </main>
  );
}
