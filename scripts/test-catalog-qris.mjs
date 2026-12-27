// Tes QRIS Katalog Publik F&B dari MiraHub + deteksi pembayaran
// otomatis/manual. Semua mock — tidak ada pembayaran sungguhan.
// Jalankan: npm run test:catalog-qris
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  catalogQrisExternalId,
  catalogQrisSourceFor,
  catalogQrisStatusLabel,
  parseCatalogQrisExternalId,
} from '../src/lib/catalog-qris-core.ts';
import {
  applyCatalogQrisPaid,
  checkCatalogQrisPayment,
  createCatalogQrisForTable,
} from '../src/lib/server/catalog-qris.ts';

let checks = 0;
const eq = (a, b, msg) => { assert.equal(a, b, msg); checks += 1; };
const ok = (v, msg) => { assert.ok(v, msg); checks += 1; };

function fakeDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, structuredClone(v)]));
  const makeRef = (path) => ({
    async get() {
      const data = store.get(path);
      return { exists: data !== undefined, id: path.split('/').pop(), data: () => structuredClone(data) };
    },
    async set(data, opts) {
      store.set(path, opts?.merge ? { ...(store.get(path) || {}), ...structuredClone(data) } : structuredClone(data));
    },
    async update(data) {
      store.set(path, { ...(store.get(path) || {}), ...structuredClone(data) });
    },
    collection: (name) => ({ doc: (id) => makeRef(`${path}/${name}/${id}`) }),
  });
  return {
    _store: store,
    collection: (name) => ({ doc: (id) => makeRef(`${name}/${id}`) }),
    async runTransaction(fn) {
      const tx = {
        get: (ref) => ref.get(),
        update: (ref, data) => { void ref.update(data); },
        set: (ref, data, opts) => { void ref.set(data, opts); },
      };
      return fn(tx);
    },
  };
}

const tableSeed = (over = {}) => ({
  name: 'Virtual #1',
  status: 'Terisi',
  isVirtual: true,
  currentOrder: {
    items: [], totalAmount: 50000, paymentMethod: 'QRIS',
    orderTime: '2026-12-27T00:00:00.000Z', ...over,
  },
});
const deps = (fetchFn, connection = { storeId: 'toko1' }) => ({
  fetchFn,
  baseUrl: 'https://hub.example.test',
  loadConnection: async () => connection,
  credentials: (c) => (c ? { apiKey: 'kunci-uji' } : null),
  now: () => 1_700_000_000_000,
});
const jsonRes = (status, json) => ({ status, json: async () => json });

eq(catalogQrisSourceFor({ connected: true, merchantState: 'ready', hasManualQris: true }).source, 'mirahub');
eq(catalogQrisSourceFor({ connected: true, merchantState: 'not_configured', hasManualQris: true }).source, 'manual');
eq(catalogQrisSourceFor({ connected: false, hasManualQris: false }).source, 'none');
eq(parseCatalogQrisExternalId(catalogQrisExternalId('toko1', 'meja1')).orderId, 'meja1');
eq(parseCatalogQrisExternalId('chikafnb-toko1-kat-meja1').storeId, 'toko1');

// Terhubung: invoice MiraHub merchant tenant toko.
{
  const db = fakeDb({
    'stores/toko1/tables/meja1': tableSeed(),
    'mirahubConnections/toko1': { storeId: 'toko1' },
  });
  let sentBody = null;
  const info = await createCatalogQrisForTable(db,
    { storeId: 'toko1', tableId: 'meja1', tableName: 'Virtual #1', totalAmount: 50000 },
    deps(async (url, init) => {
      sentBody = JSON.parse(init.body);
      return jsonRes(201, { ok: true, invoice: {
        id: 'inv_1', external_id: sentBody.external_id, amount: 50000,
        unique_code: 123, amount_payable: 50123, qris_payload: '000201payload',
        merchant_name: 'WARUNG SATU', status: 'pending',
        expires_at: '2026-12-28T00:00:00.000Z', paid_at: null,
      } });
    }));
  eq(info.source, 'mirahub');
  eq(info.amountPayable, 50123);
  eq(info.merchantName, 'WARUNG SATU');
  eq(sentBody.external_id, 'chikafnb-toko1-kat-meja1');
  eq(db._store.get('stores/toko1/tables/meja1').currentOrder.catalogQris.invoiceId, 'inv_1');
  eq(db._store.get('mirahubConnections/toko1').catalogMerchantState, 'ready');

  const paidEvent = {
    storeId: 'toko1', tableId: 'meja1', invoiceId: 'inv_1', amount: 50000,
    uniqueCode: 123, amountPayable: 50123, paidAtMs: 1_700_000_100_000,
    detectedVia: 'webhook',
  };
  eq((await applyCatalogQrisPaid(db, paidEvent)).applied, true);
  eq(db._store.get('stores/toko1/tables/meja1').currentOrder.catalogQris.status, 'paid');
  ok(db._store.get('stores/toko1/tables/meja1').currentOrder.paidAt);
  eq((await applyCatalogQrisPaid(db, paidEvent)).already, true, 'webhook ulang idempotent');

  // Toko lain: meja di bawah toko lain tidak ada / tidak berubah.
  const cross = await applyCatalogQrisPaid(db, { ...paidEvent, storeId: 'toko2' });
  eq(cross.notFound, true);
}

// Cek manual idempotent.
{
  const info = {
    source: 'mirahub', status: 'pending', invoiceId: 'inv_2',
    externalId: 'chikafnb-toko1-kat-meja2', amount: 50000, uniqueCode: 7,
    amountPayable: 50007, qrisPayload: 'x', merchantName: 'WARUNG SATU',
  };
  const db = fakeDb({ 'stores/toko1/tables/meja2': tableSeed({ catalogQris: info }) });
  const fetchPaid = async () => jsonRes(200, { ok: true, invoice: {
    id: 'inv_2', external_id: info.externalId, amount: 50000, unique_code: 7,
    amount_payable: 50007, qris_payload: 'x', merchant_name: 'WARUNG SATU',
    status: 'paid', expires_at: '', paid_at: '2026-12-27T10:00:00.000Z',
  } });
  const manual = await checkCatalogQrisPayment(db,
    { storeId: 'toko1', tableId: 'meja2', detectedVia: 'manual-check' }, deps(fetchPaid));
  eq(manual.applied, true);
  eq(catalogQrisStatusLabel(db._store.get('stores/toko1/tables/meja2').currentOrder.catalogQris),
    'Lunas — terdeteksi cek manual');
  eq((await checkCatalogQrisPayment(db,
    { storeId: 'toko1', tableId: 'meja2', detectedVia: 'manual-check' }, deps(fetchPaid))).already, true);
}

// Belum terhubung / merchant belum diatur: manual berlabel.
{
  const db = fakeDb({ 'stores/toko1/tables/meja3': tableSeed() });
  const info = await createCatalogQrisForTable(db,
    { storeId: 'toko1', tableId: 'meja3', totalAmount: 50000 },
    deps(async () => { throw new Error('tidak boleh dipanggil'); }, null));
  eq(info.source, 'manual');
  eq(info.fallbackReason, 'not_connected');
}
{
  const db = fakeDb({
    'stores/toko1/tables/meja4': tableSeed(),
    'mirahubConnections/toko1': { storeId: 'toko1' },
  });
  const info = await createCatalogQrisForTable(db,
    { storeId: 'toko1', tableId: 'meja4', totalAmount: 50000 },
    deps(async () => jsonRes(409, { ok: false, code: 'MERCHANT_NOT_CONFIGURED' })));
  eq(info.source, 'manual');
  eq(db._store.get('mirahubConnections/toko1').catalogMerchantState, 'not_configured');
}

// Audit statis UI/route.
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const settings = read('src/app/dashboard/views/catalog-settings.tsx');
ok(settings.includes('Sumber QRIS katalog'));
ok(settings.includes('Cadangan manual'));
const tables = read('src/app/dashboard/views/tables.tsx');
ok(tables.includes('Cek pembayaran'));
const katalog = read('src/app/katalog/[slug]/page.tsx');
ok(katalog.includes('exactPayload'));
ok(katalog.includes('terdeteksi otomatis'));
const webhook = read('src/app/api/webhooks/mirahub/route.ts');
ok(webhook.includes('verifyMiraHubSignature'));
ok(webhook.includes('applyCatalogQrisPaid'));
const checkRoute = read('src/app/api/catalog/payment-check/route.ts');
ok(checkRoute.includes('requireStoreStaff'));
const orderRoute = read('src/app/api/catalog/order/route.ts');
ok(orderRoute.includes('createCatalogQrisForTable'));
for (const [name, text] of [['settings', settings], ['tables', tables], ['katalog', katalog]]) {
  ok(!/MiraPay|MiraWA/.test(text), `nama internal tidak tampil (${name})`);
}

console.log(`test-catalog-qris: ${checks} pemeriksaan lolos`);
