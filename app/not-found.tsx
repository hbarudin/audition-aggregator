import type { Metadata } from 'next';
import Link from 'next/link';

// The root not-found handles every unmatched URL, inside the root layout so the
// footer and feedback widget stay. Unmatched URLs aren't streamed, so Next
// answers with HTTP 404 and adds a noindex robots tag itself.
export const metadata: Metadata = { title: 'Page not found' };

const links = [
  { href: '/', label: 'Current auditions' },
  { href: '/past', label: 'Past auditions' },
  { href: '/theaters', label: 'All theaters' },
];

export default function NotFound() {
  return (
    <main className="max-w-4xl mx-auto px-4 py-10">
      <header className="mb-8">
        <p className="text-sm text-muted-foreground">
          <Link href="/" className="hover:text-foreground transition-colors">
            Audition Aggregator
          </Link>
        </p>
        <h1 className="text-2xl font-bold tracking-tight mt-1">Page not found</h1>
        <p className="text-muted-foreground text-sm mt-1">
          There&rsquo;s no page at this address. It may have moved, or the link may be mistyped.
        </p>
      </header>

      <nav aria-label="Where to go instead">
        <ul className="flex flex-col gap-2 text-sm">
          {links.map(({ href, label }) => (
            <li key={href}>
              <Link href={href} className="underline underline-offset-4 hover:text-foreground">
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </main>
  );
}
