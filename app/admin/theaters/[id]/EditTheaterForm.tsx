'use client';

import { useActionState, useState } from 'react';
import { updateTheater, UpdateState } from './actions';
import { Theater } from '@/lib/types';

const US_STATES = [
  'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA',
  'KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ',
  'NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT',
  'VA','WA','WV','WI','WY',
];

export default function EditTheaterForm({ theater }: { theater: Theater }) {
  const [isActive, setIsActive] = useState(theater.is_active);
  const [state, action, pending] = useActionState<UpdateState, FormData>(updateTheater, null);

  return (
    <form action={action} className="flex flex-col gap-5">
      <input type="hidden" name="id" value={theater.id} />
      <input type="hidden" name="is_active" value={String(isActive)} />

      <div className="flex flex-col gap-1">
        <label htmlFor="name" className="text-sm font-medium text-foreground/75">Name</label>
        <input
          id="name"
          name="name"
          defaultValue={theater.name}
          required
          className="rounded-md border border-input px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
        />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="flex flex-col gap-1">
          <label htmlFor="city" className="text-sm font-medium text-foreground/75">City</label>
          <input
            id="city"
            name="city"
            defaultValue={theater.city}
            required
            className="rounded-md border border-input px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="state" className="text-sm font-medium text-foreground/75">State</label>
          <select
            id="state"
            name="state"
            defaultValue={theater.state}
            required
            className="select-chevron rounded-md border border-input px-3 pr-9 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
          >
            {US_STATES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Coordinates are derived from the city on save, never typed here, so
          this reports rather than edits. A theater reading "not geocoded" is
          missing from the radius filter until its city is corrected. */}
      <p className="-mt-3 text-xs text-muted-foreground">
        {theater.latitude != null && theater.longitude != null ? (
          <>
            Geocoded to {theater.latitude.toFixed(3)}, {theater.longitude.toFixed(3)} — re-derived
            from the city on every save.
          </>
        ) : (
          <>
            Not geocoded: this city is not in the lookup table, so this theater is left out of the
            radius filter. Check the spelling.
          </>
        )}
      </p>

      <div className="flex flex-col gap-1">
        <label htmlFor="audition_page_url" className="text-sm font-medium text-foreground/75">Audition page URL</label>
        <input
          id="audition_page_url"
          name="audition_page_url"
          defaultValue={theater.audition_page_url ?? ''}
          type="url"
          className="rounded-md border border-input px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
        />
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="notes" className="text-sm font-medium text-foreground/75">Notes</label>
        <textarea
          id="notes"
          name="notes"
          defaultValue={theater.notes}
          rows={3}
          className="rounded-md border border-input px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-ring"
        />
      </div>

      <label className="flex items-center gap-2 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={isActive}
          onChange={(e) => setIsActive(e.target.checked)}
          className="rounded"
        />
        <span className="text-sm font-medium text-foreground/75">Active (included in scrapes)</span>
      </label>

      {state && 'error' in state && (
        <p role="alert" className="text-sm text-destructive">{state.error}</p>
      )}

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="self-start rounded-md bg-primary text-primary-foreground text-sm font-medium px-4 py-2 hover:bg-primary/85 transition-colors disabled:opacity-40"
        >
          {pending ? 'Saving…' : 'Save changes'}
        </button>
        <p role="status" className="text-sm text-success">
          {state && 'success' in state ? 'Saved.' : ''}
        </p>
      </div>
    </form>
  );
}
