// Tes ringkasan SuperApps read-only Chika POS F&B (Sprint 1,
// 27 Des 2026): auth secret + agregasi toko storeType fnb dari
// Firestore bersama F&B+Retail. Tanpa jaringan/akun.
// Jalankan: npm run test:superapps-summary
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  superappsSummaryAuth, summarizeChikaStores,
} from '../src/lib/superapps-summary-core.ts';

let passed = 0;
const check = (name, fn) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};

check('auth: env kosong nonaktif, salah/hilang ditolak, benar lolos', () => {
  assert.equal(superappsSummaryAuth('', 'apa-pun'), 'disabled');
  assert.equal(superappsSummaryAuth(undefined, 'apa-pun'), 'disabled');
  assert.equal(superappsSummaryAuth('rahasia-server', null), 'unauthorized');
  assert.equal(superappsSummaryAuth('rahasia-server', ''), 'unauthorized');
  assert.equal(superappsSummaryAuth('rahasia-server', 'salah'), 'unauthorized');
  assert.equal(superappsSummaryAuth('rahasia-server', 'rahasia-server'), 'ok');
});

check('agregasi: hanya toko fnb, trial/berbayar/expiring/usage periode ini', () => {
  const now = Date.UTC(2027, 0, 15, 12, 0, 0); // periode 2027-01
  const day = 24 * 60 * 60_000;
  const iso = (ms) => new Date(ms).toISOString();
  const rows = [
    { id: 'a', storeType: 'fnb', status: 'active', subscriptionBilling: 'monthly',
      subscriptionExpiry: iso(now + 30 * day), usagePeriod: '2027-01',
      whatsappUsedThisPeriod: 10, aiUsedThisPeriod: 4 },
    { id: 'b', storeType: 'fnb', status: 'active', subscriptionBilling: 'yearly',
      subscriptionExpiry: iso(now + 7 * day), usagePeriod: '2027-01',
      whatsappUsedThisPeriod: 1, aiUsedThisPeriod: 0 },
    { id: 'c', storeType: 'fnb', status: 'active', subscriptionBilling: 'trial',
      subscriptionExpiry: iso(now + 3 * day), usagePeriod: '2026-12',
      whatsappUsedThisPeriod: 99, aiUsedThisPeriod: 99 },
    { id: 'd', storeType: 'fnb', status: 'active', subscriptionBilling: 'trial',
      subscriptionExpiry: iso(now - day) },
    { id: 'e', storeType: 'fnb', status: 'inactive', subscriptionBilling: 'monthly',
      subscriptionExpiry: iso(now + 30 * day) },
    { id: 'f', storeType: 'fnb', status: 'active' },
    // Toko retail + belum terklasifikasi tidak masuk hitungan fnb.
    { id: 'g', storeType: 'retail', status: 'active', subscriptionBilling: 'monthly',
      subscriptionExpiry: iso(now + 30 * day), usagePeriod: '2027-01',
      whatsappUsedThisPeriod: 50, aiUsedThisPeriod: 50 },
    { id: 'h', status: 'active', subscriptionBilling: 'monthly',
      subscriptionExpiry: iso(now + 30 * day) },
  ];
  assert.deepEqual(
    summarizeChikaStores(rows, {
      storeType: 'fnb',
      userStoreIds: ['a', 'a', 'c', 'g', 'h', null, undefined],
      nowMs: now,
    }),
    {
      counts: { stores: 6, users: 3, activeSubscriptions: 2, trials: 1, expiringSoon: 2 },
      usage: { waUsed: 11, aiUsed: 4 },
      extra: { unclassifiedStores: 1, inactive: 1, expired: 1, withoutSubscriptionExpiry: 1 },
    },
  );
  // Query users gagal = field dilewati, bukan 0 karangan.
  const partial = summarizeChikaStores(rows, { storeType: 'fnb', nowMs: now });
  assert.equal('users' in partial.counts, false);
});

check('route: kontrak secret + app + tanpa data pribadi/mutasi/nama internal', () => {
  const route = readFileSync(
    'src/app/api/internal/superapps-summary/route.ts', 'utf8');
  assert.match(route, /SUPERAPPS_SUMMARY_SECRET/);
  assert.match(route, /x-superapps-secret/);
  assert.match(route, /app: 'chika-fnb'/);
  assert.match(route, /storeType: 'fnb'/);
  assert.doesNotMatch(route, /adminName|ownerEmail|pradanaTokenBalance|whatsappNumber/);
  assert.doesNotMatch(route, /runTransaction|\.batch\(|\.doc\([^)]*\)\.(set|update|delete)\(/);
  assert.doesNotMatch(route, /mirapay|mirawa|myrepublic/i);
});

console.log(`\n${passed} tes ringkasan SuperApps Chika F&B lolos.`);
