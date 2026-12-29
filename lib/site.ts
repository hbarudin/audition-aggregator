// The sitewide description, used in page metadata and the home page's JSON-LD.
export const siteDescription =
  'Auditions for actors, singers, and dancers at theaters across the US: musicals, plays, opera, and summer stock, gathered in one place and updated daily.';

// Vercel sets VERCEL_PROJECT_PRODUCTION_URL (custom domain if one is attached)
// on every deployment; locally we fall back to the dev server.
export const siteUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  : `http://localhost:${process.env.PORT || 3000}`;
