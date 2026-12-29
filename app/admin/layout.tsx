import type { Metadata } from 'next';

// Inherited by every admin page, so new ones stay out of search results too.
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
