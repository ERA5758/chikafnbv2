// Uji notifikasi WhatsApp nomor toko F&B (26 Des 2026):
// pengirim = API key koneksi MiraHub toko itu sendiri (isolasi
// antar-toko), belum terhubung tidak memanggil MiraHub/tidak
// potong kuota, idempoten per peristiwa, status belum pairing
// jelas, dan sisa pengiriman gateway nomor pusat hanya grup
// admin platform + selamat datang owner baru. Firestore palsu di
// memori; tanpa data asli, jaringan, atau WhatsApp sungguhan.
// Jalankan: npm run test:store-whatsapp
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  mapStoreWhatsappStatus,
  storeWhatsappIdempotencyKey,
  storeWhatsappStatusMessage,
} from '../src/lib/store-whatsapp-core.ts';
import { sendStoreWhatsapp } from '../src/lib/server/store-whatsapp.ts';
import { yesterdayJakarta } from '../src/lib/server/daily-sales-summary.ts';

// --- Kunci idempoten: stabil, beda antar-toko/peristiwa/jenis ---
const key = storeWhatsappIdempotencyKey({
  storeId: 'toko1',
  kind: 'order_ready_notification',
  eventId: 'order1',
});
assert.equal(key, 'chikapos-fnb:toko1:order1:order_ready_notification');
assert.equal(
  key,
  storeWhatsappIdempotencyKey({
    storeId: 'toko1',
    kind: 'order_ready_notification',
    eventId: 'order1',
  }),
);
assert.notEqual(
  key,
  storeWhatsappIdempotencyKey({
    storeId: 'toko2',
    kind: 'order_ready_notification',
    eventId: 'order1',
  }),
);
assert.match(storeWhatsappStatusMessage('not_connected'), /belum terhubung ke MiraHub/);
assert.match(storeWhatsappStatusMessage('not_paired'), /belum pairing/);
assert.equal(mapStoreWhatsappStatus('not_paired'), 'not_paired');
assert.equal(mapStoreWhatsappStatus('aneh'), 'error');

// --- Firestore palsu minimal ---
function fakeDb() {
  const docs = new Map();
  const refFor = (path) => ({
    path,
    async get() {
      const data = docs.get(path);
      return { exists: data !== undefined, data: () => data };
    },
    async set(data, opts) {
      docs.set(path, opts?.merge ? { ...(docs.get(path) || {}), ...data } : data);
    },
  });
  return {
    docs,
    collection(name) {
      return { doc: (id) => refFor(`${name}/${id}`) };
    },
    async runTransaction(fn) {
      return fn({
        get: (ref) => ref.get(),
        set: (ref, data, opts) => {
          docs.set(
            ref.path,
            opts?.merge ? { ...(docs.get(ref.path) || {}), ...data } : data,
          );
        },
      });
    },
  };
}

function fakeFetch(calls, body = { ok: true, status: 'sent' }) {
  return async (url, init) => {
    calls.push({ url, init });
    return { json: async () => body };
  };
}

// --- Terkirim dari koneksi toko sendiri; API key toko lain tidak terpakai ---
{
  const db = fakeDb();
  const calls = [];
  const keys = { toko1: 'key-toko1', toko2: 'key-toko2' };
  const deps = {
    resolveApiKey: async (storeId) => keys[storeId] ?? null,
    fetchFn: fakeFetch(calls),
  };
  const input = {
    storeId: 'toko1',
    to: '0812-3456-7890',
    message: 'Pesanan siap',
    kind: 'order_ready_notification',
    eventId: 'order1',
  };
  const first = await sendStoreWhatsapp(db, input, deps);
  assert.equal(first.status, 'sent');
  assert.equal(first.sent, true);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /hub\.era5758\.biz\.id\/api\/integrations\/send-whatsapp$/);
  assert.equal(calls[0].init.headers.Authorization, 'Bearer key-toko1');
  const sentBody = JSON.parse(calls[0].init.body);
  assert.equal(sentBody.to, '6281234567890');
  assert.equal(sentBody.idempotencyKey, key);
  assert.equal(sentBody.kind, 'order_ready_notification');

  // Idempoten: percobaan ulang tidak memanggil MiraHub lagi
  // (kuota toko tidak terpotong dua kali).
  const retry = await sendStoreWhatsapp(db, input, deps);
  assert.equal(retry.status, 'already_sent');
  assert.equal(calls.length, 1);

  // Isolasi: toko2 peristiwa sama = kiriman sendiri, key sendiri.
  const other = await sendStoreWhatsapp(db, { ...input, storeId: 'toko2' }, deps);
  assert.equal(other.status, 'sent');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].init.headers.Authorization, 'Bearer key-toko2');
  assert.notEqual(JSON.parse(calls[1].init.body).idempotencyKey, key);
}

// --- Belum terhubung: MiraHub tidak dipanggil, gagal jelas tercatat ---
{
  const db = fakeDb();
  const calls = [];
  const result = await sendStoreWhatsapp(
    db,
    {
      storeId: 'toko-baru',
      to: '081234567890',
      message: 'Halo',
      kind: 'topup_submitted',
      eventId: 'req1',
    },
    { resolveApiKey: async () => null, fetchFn: fakeFetch(calls) },
  );
  assert.equal(result.status, 'not_connected');
  assert.equal(result.sent, false);
  assert.equal(calls.length, 0, 'MiraHub tidak boleh dipanggil saat belum terhubung');
  const records = [...db.docs.values()];
  const sendRecord = records.find((r) => r.state === 'failed');
  assert.ok(sendRecord, 'catatan gagal-jelas harus ada');
  assert.equal(sendRecord.lastStatus, 'not_connected');
  assert.equal(sendRecord.storeId, 'toko-baru');
  // Status terakhir terlihat owner/admin di kartu MiraHub.
  const lastStatus = db.docs.get('storeWhatsappStatus/toko-baru');
  assert.equal(lastStatus.status, 'not_connected');
  assert.match(lastStatus.message, /belum terhubung ke MiraHub/);
}

// --- Belum pairing: status jelas dari MiraHub, tidak ada cadangan pusat ---
{
  const db = fakeDb();
  const calls = [];
  const result = await sendStoreWhatsapp(
    db,
    {
      storeId: 'toko1',
      to: '081234567890',
      message: 'Halo',
      kind: 'daily_sales_summary',
      eventId: '2026-12-25:admin1',
    },
    {
      resolveApiKey: async () => 'key-toko1',
      fetchFn: fakeFetch(calls, { ok: false, status: 'not_paired' }),
    },
  );
  assert.equal(result.status, 'not_paired');
  assert.equal(result.sent, false);
  assert.equal(calls.length, 1);
  assert.match(result.message, /belum pairing/);
}

// --- Nomor tidak valid/kosong: tidak dipanggil ---
for (const [to, status] of [['12345', 'invalid_number'], ['', 'no_phone']]) {
  const db = fakeDb();
  const calls = [];
  const result = await sendStoreWhatsapp(
    db,
    { storeId: 'toko1', to, message: 'Halo', kind: 'topup_decided', eventId: 'r1:completed' },
    { resolveApiKey: async () => 'key-toko1', fetchFn: fakeFetch(calls) },
  );
  assert.equal(result.status, status);
  assert.equal(calls.length, 0);
}

// --- Tanggal ringkasan harian = kemarin Asia/Jakarta ---
{
  const y = yesterdayJakarta(new Date('2026-12-26T00:30:00+07:00'));
  assert.equal(y.date, '2026-12-25');
  assert.equal(y.startIso, '2026-12-24T17:00:00.000Z');
  assert.equal(y.endIso, '2026-12-25T16:59:59.999Z');
}

// --- Sumber: sisa gateway pusat hanya pengecualian eksplisit ---
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
for (const path of [
  'src/app/api/order-ready-notification/route.ts',
  'functions/src/index.ts',
  'functions/lib/index.js',
]) {
  assert.ok(!read(path).includes('internalSendWhatsapp'), `${path} masih gateway pusat`);
  assert.ok(!read(path).includes('sendWhatsappViaGateway'), `${path} masih gateway pusat`);
}
assert.ok(read('src/app/api/order-ready-notification/route.ts').includes('sendStoreWhatsapp'));
assert.ok(read('src/app/api/top-up/route.ts').includes('sendStoreWhatsapp'));
assert.ok(read('src/lib/server/topup-approval.ts').includes('sendStoreWhatsapp'));
assert.ok(read('src/lib/server/daily-sales-summary.ts').includes('sendStoreWhatsapp'));
assert.ok(read('src/app/api/cron/daily-sales-summary/route.ts').includes('CRON_SECRET'));
// Kuota lokal lama order-ready tidak dobel dengan kuota MiraHub.
assert.ok(!read('src/app/api/order-ready-notification/route.ts').includes('consumeUsage'));
// Pengecualian pusat berlabel: selamat datang owner baru + grup admin.
assert.match(read('src/app/api/register/route.ts'), /Pengecualian nomor pusat/);
assert.match(read('src/lib/server/whatsapp-gateway.ts'), /HANYA untuk dua pengecualian/);
assert.match(read('src/app/api/top-up/route.ts'), /pengecualian nomor pusat/);
assert.match(read('src/lib/server/topup-approval.ts'), /pengecualian nomor\s*\/\/ pusat|pengecualian nomor pusat/);
// Order katalog publik tetap hanya Web Push, bukan WA.
assert.ok(read('src/app/api/catalog/order/route.ts').includes('pushToStore'));
assert.ok(!read('src/app/api/catalog/order/route.ts').includes('sendStoreWhatsapp'));
// Status gagal terlihat di kartu MiraHub Pengaturan.
assert.ok(read('src/components/dashboard/mirahub-connection-card.tsx').includes('Notifikasi WhatsApp otomatis terakhir'));
assert.ok(read('src/app/api/store/mirahub-connection/route.ts').includes('lastWhatsappNotification'));
// Tarif Follow Up gabungan 0,25 tidak diubah migrasi ini.
assert.match(read('src/lib/order-follow-up-core.ts'), /FOLLOW_UP_TOKEN_COST_TOTAL = 0\.25/);
// Nama internal tidak tampil ke tenant di berkas yang disentuh.
for (const path of [
  'src/lib/store-whatsapp-core.ts',
  'src/components/dashboard/mirahub-connection-card.tsx',
  'src/app/api/order-ready-notification/route.ts',
]) {
  assert.ok(!/MiraPay|MiraWA/.test(read(path)), `${path} memuat nama internal`);
}

console.log('test-store-whatsapp: semua lolos');
