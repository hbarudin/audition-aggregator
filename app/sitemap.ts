import type { MetadataRoute } from 'next';
import { siteUrl } from '@/lib/site';

export default function sitemap(): MetadataRoute.Sitemap {
  return ['/', '/theaters', '/past', '/add-theater'].map((path) => ({
    url: `${siteUrl}${path}`,
  }));
}
