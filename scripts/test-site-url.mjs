// Uji base URL resmi Chika POS F&B sesudah migrasi subdomain.
// Jalankan: npm run test:site-url
import assert from 'node:assert/strict';
import {
  DEFAULT_SITE_URL,
  LEGACY_SITE_URL,
  normalizeSiteUrl,
  siteUrl,
} from '../src/lib/site-url.ts';

assert.equal(DEFAULT_SITE_URL, 'https://fnb.era5758.biz.id');
assert.equal(LEGACY_SITE_URL, 'https://chikafnb.vercel.app');
// Env kosong di produksi -> subdomain baru; dev lokal -> localhost:9002.
assert.equal(siteUrl({ NODE_ENV: 'production' }), 'https://fnb.era5758.biz.id');
assert.equal(siteUrl({ NODE_ENV: 'development' }), 'http://localhost:9002');
// Env lama persis dipetakan ke subdomain baru (migrasi sebelum
// env hosting diperbarui manual); slash akhir dibuang.
assert.equal(
  siteUrl({ NODE_ENV: 'production', NEXT_PUBLIC_BASE_URL: 'https://chikafnb.vercel.app/' }),
  'https://fnb.era5758.biz.id',
);
// Fallback sitemap lama chika-pos.vercel.app ikut dipetakan.
assert.equal(
  siteUrl({ NODE_ENV: 'production', NEXT_PUBLIC_BASE_URL: 'https://chika-pos.vercel.app' }),
  'https://fnb.era5758.biz.id',
);
assert.equal(normalizeSiteUrl('https://chikafnb.vercel.app/katalog/x'), 'https://fnb.era5758.biz.id/katalog/x');
// Override lain tetap dihormati apa adanya.
assert.equal(
  siteUrl({ NODE_ENV: 'production', NEXT_PUBLIC_BASE_URL: 'https://contoh.id/' }),
  'https://contoh.id',
);
assert.equal(normalizeSiteUrl(''), '');
console.log('test:site-url lolos');
