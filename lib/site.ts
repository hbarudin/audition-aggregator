// Vercel sets VERCEL_PROJECT_PRODUCTION_URL (custom domain if one is attached)
// on every deployment; locally we fall back to the dev server.
export const siteUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  : `http://localhost:${process.env.PORT || 3000}`;
