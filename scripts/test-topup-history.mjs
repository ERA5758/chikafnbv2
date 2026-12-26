// Uji pindah sinkron top-up dari Cloud Functions ke aplikasi
// sendiri (26 Des 2026, tanpa Blaze): pembuatan pengajuan
// menulis root topUpRequests + riwayat stores/{storeId}/
// topUpRequests id sama secara atomik (perilaku persis
// onTopUpRequestCreate lama), idempoten, isolasi antar-toko,
// tanpa storeId ditolak sebelum menulis. Plus cek statis:
// kedua jalur POST /api/top-up memakai helper, decideTopUp
// menyinkronkan status, tidak ada penulis/pembaca antrean
// pujasera lama di src/scripts, firebase.json tanpa functions,
// route cron GET + Bearer (401 tanpa secret), dan vercel.json
// belum memasang cron ringkasan (tertahan urutan penghapusan
// function lama agar tidak dobel). Firestore palsu di memori;
// tanpa data asli, jaringan, saldo, atau WhatsApp sungguhan.
// Jalankan: npm run test:topup-history
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  topUpHistoryRef,
  writeTopUpRequestWithHistory,
} from '../src/lib/server/topup-history.ts';

let checks = 0;
const ok = (fn) => { fn(); checks += 1; };

// --- Firestore palsu minimal (batch + ref berpath) ---
function fakeDb() {
  const docs = new Map();
  const refFor = (path) => ({
    path,
    collection: (name) => ({
      doc: (id) => refFor(`${path}/${name}/${id}`),
    }),
  });
  return {
    docs,
    collection: (name) => ({
      doc: (id) => refFor(`${name}/${id}`),
    }),
    batch: () => {
      const ops = [];
      return {
        set: (ref, data) => ops.push([ref.path, data]),
        commit: async () => {
          for (const [path, data] of ops) docs.set(path, { ...data });
        },
      };
    },
  };
}

const data = {
  storeId: 'toko1',
  storeName: 'Toko Satu',
  userId: 'user1',
  amount: 50000,
  tokensToAdd: 50,
  totalAmount: 50123,
  status: 'pending',
  requestedAt: '2026-12-26T14:00:00.000Z',
};

// 1. Root + riwayat toko tertulis, id sama, isi identik.
{
  const db = fakeDb();
  await writeTopUpRequestWithHistory(db, 'req1', data);
  ok(() => assert.deepEqual(db.docs.get('topUpRequests/req1'), data));
  ok(() => assert.deepEqual(db.docs.get('stores/toko1/topUpRequests/req1'), data));
  ok(() => assert.equal(db.docs.size, 2));
  ok(() => assert.equal(
    topUpHistoryRef(db, 'toko1', 'req1').path,
    'stores/toko1/topUpRequests/req1',
  ));

  // 2. Idempoten: tulis ulang id+data sama tidak menggandakan.
  await writeTopUpRequestWithHistory(db, 'req1', data);
  ok(() => assert.equal(db.docs.size, 2));
  ok(() => assert.deepEqual(db.docs.get('stores/toko1/topUpRequests/req1'), data));
}

// 3. Isolasi antar-toko: riwayat hanya di subkoleksi pemilik.
{
  const db = fakeDb();
  await writeTopUpRequestWithHistory(db, 'reqA', data);
  await writeTopUpRequestWithHistory(db, 'reqB', { ...data, storeId: 'toko2' });
  ok(() => assert.ok(db.docs.has('stores/toko1/topUpRequests/reqA')));
  ok(() => assert.ok(!db.docs.has('stores/toko2/topUpRequests/reqA')));
  ok(() => assert.ok(db.docs.has('stores/toko2/topUpRequests/reqB')));
  ok(() => assert.ok(!db.docs.has('stores/toko1/topUpRequests/reqB')));
}

// 4. Tanpa storeId: ditolak, tidak ada yang tertulis.
{
  const db = fakeDb();
  await assert.rejects(
    () => writeTopUpRequestWithHistory(db, 'reqX', { ...data, storeId: undefined }),
    /storeId/,
  );
  checks += 1;
  ok(() => assert.equal(db.docs.size, 0));
}

// --- Cek statis jalur aplikasi ---
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const topUpRoute = read('src/app/api/top-up/route.ts');
ok(() => assert.equal(
  (topUpRoute.match(/writeTopUpRequestWithHistory\(db,/g) || []).length,
  2,
  'kedua jalur pembuatan (payment hub + lama) menyinkronkan riwayat',
));
ok(() => assert.ok(!/collection\('topUpRequests'\)\.add\(/.test(topUpRoute),
  'tidak ada penulisan root tanpa riwayat'));

const approval = read('src/lib/server/topup-approval.ts');
ok(() => assert.ok(approval.includes('topUpHistoryRef(db, request.storeId, requestId)'),
  'decideTopUp menyinkronkan status ke riwayat toko'));
for (const caller of [
  'src/app/api/superadmin/top-ups/[id]/route.ts',
  'src/app/api/payment-hub/webhook/route.ts',
  'src/lib/server/topup-hub-verify.ts',
  'src/lib/server/topup-auto-verify.ts',
]) {
  ok(() => assert.ok(read(caller).includes('decideTopUp') || read(caller).includes('approveHubPaidTopUp'),
    `${caller} lewat jalur keputusan tunggal`));
}

// Audit antrean lama: nol penulis/pembaca di src + scripts.
function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const root = new URL('..', import.meta.url).pathname;
for (const dir of ['src', 'scripts']) {
  for (const file of walk(join(root, dir))) {
    if (file.endsWith('test-topup-history.mjs')) continue;
    const text = readFileSync(file, 'utf8');
    ok(() => assert.ok(
      !text.includes('Pujaseraqueue') && !text.includes('PujaseraIndividualQueue'),
      `${file} tidak menyentuh antrean lama`,
    ));
  }
}

// Konfigurasi: functions dicabut, folder ditandai usang.
const firebaseJson = JSON.parse(read('firebase.json'));
ok(() => assert.ok(!('functions' in firebaseJson), 'firebase.json tanpa functions/nodejs20'));
ok(() => assert.ok(read('functions/README-USANG.md').includes('USANG')));
ok(() => assert.ok(!read('package.json').includes('deploy --only functions')));

// Cron ringkasan: route GET + Bearer CRON_SECRET (401 tanpa
// secret); penjadwal vercel.json belum dipasang (tertahan
// urutan: function lama masih hidup, cron langsung aktif
// begitu ter-deploy sehingga berisiko dobel).
const cronRoute = read('src/app/api/cron/daily-sales-summary/route.ts');
ok(() => assert.ok(cronRoute.includes('export async function GET')));
ok(() => assert.ok(cronRoute.includes('Bearer ${secret}') && cronRoute.includes('status: 401')));
const vercelPath = join(root, 'vercel.json');
if (existsSync(vercelPath)) {
  const vercel = JSON.parse(readFileSync(vercelPath, 'utf8'));
  const crons = vercel.crons || [];
  ok(() => assert.ok(
    !crons.some((c) => String(c.path).includes('daily-sales-summary')),
    'cron ringkasan belum dipasang sebelum function lama dihapus',
  ));
} else {
  checks += 1; // belum ada vercel.json = cron belum aktif
}

console.log(`test:topup-history lolos (${checks} pemeriksaan)`);
