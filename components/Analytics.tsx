'use client';

import { usePathname } from 'next/navigation';
import { GoogleAnalytics } from '@next/third-parties/google';
import { GA_ID } from '@/lib/analytics';

// Admin pages are only ever visited by the site's owner, so they are kept out
// of the counts. A client-side hop from a public page into /admin would still
// be seen by a tag already loaded; the GA internal-traffic filter covers that.
export default function Analytics() {
  const pathname = usePathname();
  if (!GA_ID || pathname.startsWith('/admin')) return null;
  return <GoogleAnalytics gaId={GA_ID} />;
}
