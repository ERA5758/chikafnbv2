// URL publik resmi Chika POS F&B: subdomain era5758.biz.id.
// Domain vercel.app lama TETAP aktif sebagai cadangan (deployment
// yang sama, webhook masuk diterima di kedua domain), tetapi semua
// tautan yang dihasilkan aplikasi (sitemap, canonical/OG, katalog,
// halaman bayar langganan, callback webhook) memakai subdomain
// baru. NEXT_PUBLIC_BASE_URL di hosting tetap override; nilai lama
// persis domain vercel.app (termasuk fallback lama chika-pos)
// dipetakan ke subdomain baru agar migrasi berlaku walau env
// hosting belum diperbarui manual.

export const DEFAULT_SITE_URL = 'https://fnb.era5758.biz.id';
export const LEGACY_SITE_URL = 'https://chikafnb.vercel.app';

// Fallback sitemap lama sebelum migrasi; ikut dipetakan bila
// terlanjur terpasang sebagai env di hosting.
const LEGACY_SITE_URLS = new Set([
  LEGACY_SITE_URL,
  'https://chika-pos.vercel.app',
]);

/** Normalisasi base URL: buang slash akhir, petakan domain lama. */
export function normalizeSiteUrl(value: string | undefined | null): string {
  const raw = String(value || '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (LEGACY_SITE_URLS.has(url.origin)) {
      return `${DEFAULT_SITE_URL}${url.pathname === '/' ? '' : url.pathname}`;
    }
    return raw;
  } catch {
    return raw;
  }
}

/**
 * Base URL publik: env NEXT_PUBLIC_BASE_URL (domain lama dipetakan
 * ke subdomain baru), selain itu subdomain resmi. Di dev lokal tanpa
 * env, tetap localhost:9002 agar tautan lokal tidak lari ke produksi.
 */
export function siteUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const configured = normalizeSiteUrl(env.NEXT_PUBLIC_BASE_URL);
  if (configured) return configured;
  return env.NODE_ENV === 'production' ? DEFAULT_SITE_URL : 'http://localhost:9002';
}
