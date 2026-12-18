import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import FeedbackWidget from "@/components/FeedbackWidget";
import Analytics from "@/components/Analytics";
import { siteUrl } from "@/lib/site";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const description = "Theater auditions in one place, updated daily";

// Facebook and other link previews need absolute URLs for og:url and og:image,
// which metadataBase supplies.

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  // Each page names itself so tabs, history and screen readers can tell them apart.
  title: {
    template: "%s | Audition Aggregator",
    default: "Audition Aggregator",
  },
  description,
  // The preview image itself comes from app/opengraph-image.tsx.
  openGraph: {
    type: "website",
    siteName: "Audition Aggregator",
    title: "Audition Aggregator",
    description,
    url: "/",
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: "Audition Aggregator",
    description,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {children}
        {/* Twemoji is CC-BY 4.0, which requires credit wherever the graphic is used. */}
        <footer className="mt-auto px-4 py-6 text-center text-xs text-muted-foreground">
          {/* Buy Me a Coffee's image button rather than its embed script: the script
              injects the button with document.write, which doesn't run in a React
              tree, and a plain link loads no third-party JavaScript. */}
          <a
            href="https://www.buymeacoffee.com/theatergirl62"
            target="_blank"
            rel="noopener noreferrer"
            className="mb-3 inline-block"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- remote SVG, no optimization needed */}
            <img
              src="https://img.buymeacoffee.com/button-api/?text=Buy%20me%20a%20burrito%20bowl&emoji=%F0%9F%8C%AF&slug=theatergirl62&button_colour=FFDD00&font_colour=000000&font_family=Poppins&outline_colour=000000&coffee_colour=ffffff"
              alt="Buy me a burrito bowl"
              height={40}
              className="h-10 w-auto"
            />
          </a>
          <br />
          Star icon by{" "}
          <a
            href="https://github.com/jdecked/twemoji"
            className="underline hover:text-foreground"
          >
            Twemoji
          </a>
          , licensed{" "}
          <a
            href="https://creativecommons.org/licenses/by/4.0/"
            className="underline hover:text-foreground"
          >
            CC-BY 4.0
          </a>
        </footer>
        <FeedbackWidget />
      </body>
      <Analytics />
    </html>
  );

}
