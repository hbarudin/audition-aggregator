'use server';

import { createClient } from '@supabase/supabase-js';
import { geocodeCityState } from '@/lib/geo';
import { describeOwners, theatersUsingUrl } from '@/lib/theaterUrl';

function serverClient() {
  return createClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

export interface SimilarTheater {
  id: string;
  name: string;
  city: string;
  state: string;
  audition_page_url: string | null;
}

export async function findSimilarTheaters(name: string, url: string): Promise<SimilarTheater[]> {
  const sb = serverClient();
  const found: SimilarTheater[] = [];

  if (name.trim().length >= 3) {
    const { data } = await sb
      .from('theaters')
      .select('id, name, city, state, audition_page_url')
      .ilike('name', `%${name.trim()}%`)
      .limit(5);
    if (data) found.push(...data);
  }

  // Matched loosely (www, scheme, trailing slash), so the warning catches the
  // same page typed a slightly different way.
  // Best-effort here, since this runs as the reader types; addTheater repeats
  // the check and refuses on failure.
  if (url.trim()) {
    try {
      found.push(...(await theatersUsingUrl(sb, url)));
    } catch {
      // the warning is a convenience; the save is the gate
    }
  }

  // deduplicate by id
  return [...new Map(found.map((t) => [t.id, t])).values()];
}

type FormState = { success: true; theaterName: string } | { error: string } | null;

export async function addTheater(_prevState: FormState, formData: FormData): Promise<FormState> {
  const name = (formData.get('name') as string).trim();
  const city = (formData.get('city') as string).trim();
  const state = (formData.get('state') as string).trim();
  const audition_page_url = (formData.get('audition_page_url') as string).trim() || null;
  const notes = (formData.get('notes') as string).trim() || '';

  if (!name || !city || !state) {
    return { error: 'Name, city, and state are required.' };
  }

  // Null when the city is not in the table. The row is still worth having;
  // scripts/geo/backfill-coordinates.ts picks it up if the city is corrected.
  const coordinates = geocodeCityState(city, state);

  // A similar name is only a warning (two theaters can share one), but a
  // shared audition page is always the same theater twice (#151).
  const sb = serverClient();
  if (audition_page_url) {
    const owners = await theatersUsingUrl(sb, audition_page_url);
    if (owners.length) {
      return { error: `That URL is already the audition page for ${describeOwners(owners)}.` };
    }
  }

  const { error } = await sb
    .from('theaters')
    .insert({
      name,
      city,
      state,
      latitude: coordinates?.latitude ?? null,
      longitude: coordinates?.longitude ?? null,
      audition_page_url,
      notes,
      is_active: true,
    });

  if (error) return { error: error.message };

  return { success: true, theaterName: name };
}
