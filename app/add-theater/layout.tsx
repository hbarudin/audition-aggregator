import type { Metadata } from 'next';

// The page is a client component, which cannot export metadata, so its
// title is set here.
export const metadata: Metadata = { title: 'Add a theater' };

export default function AddTheaterLayout({ children }: { children: React.ReactNode }) {
  return children;
}
