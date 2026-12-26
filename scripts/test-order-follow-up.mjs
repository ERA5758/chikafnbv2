// Uji unit Follow Up Pesanan Cerdas Chika POS F&B (26 Des 2026):
// normalisasi nomor, idempotensi kirim/potongan, pemetaan
// status MiraHub (termasuk belum pairing), tarif gabungan
// 0,25 token (teks 0,1 + suara 0,15) + persetujuan default
// mati dan persetujuan tarif lama wajib setuju ulang,
// potongan transaksional tepat sekali (cache/retry tidak
// potong lagi, saldo kurang ditolak tanpa negatif), isolasi
// antar-toko, lebar modal HP + tanpa detail harga internal
// di permukaan tenant, voice TTS lokal
// perempuan id-ID, cache suara server, dan rate-limit.
// Tanpa data asli/Firebase sungguhan/jaringan; tidak mengirim
// WhatsApp apa pun. Jalankan: npm run test:order-follow-up
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FOLLOW_UP_CONSENT_VERSION,
  FOLLOW_UP_TEXT_TOKEN_COST,
  FOLLOW_UP_TOKEN_COST_TOTAL,
  FOLLOW_UP_TTS_TOKEN_COST,
  decideFollowUpCharge,
  followUpTokenCost,
  isFollowUpConsentCurrent,
  followUpChargeKey,
  followUpIdempotencyKey,
  followUpStatusMessage,
  mapMiraHubSendStatus,
  normalizeWhatsappPhone,
} from '../src/lib/order-follow-up-core.ts';
import {
  TTS_PITCH,
  TTS_RATE,
  buildOrderReadySpeechLines,
  hasIndonesianVoice,
  pickIndonesianVoice,
  splitSpeechLines,
} from '../src/lib/tts-voice.ts';
import {
  TTS_CACHE_TTL_MS,
  TTS_SERVER_MODEL,
  TTS_SERVER_SPEED,
  TTS_SERVER_VOICE,
  isTtsCacheFresh,
  ttsCacheKey,
  ttsRateLimitDecision,
} from '../src/lib/tts-server-core.ts';
import { chargeFollowUpAction } from '../src/lib/server/follow-up-billing.ts';
import { loadFollowUpActorContext } from '../src/lib/server/follow-up-context.ts';
import { checkFollowUpRateLimit } from '../src/lib/server/follow-up-usage.ts';
import { getCachedTtsAudio, synthesizeTtsAudio } from '../src/lib/server/tts.ts';

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}
async function checkAsync(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

// --- Nomor pelanggan dinormalisasi 0 -> 62; kosong/ngawur -> '' ---
check('normalisasi nomor WhatsApp', () => {
  assert.equal(normalizeWhatsappPhone('0812-3456-7890'), '6281234567890');
  assert.equal(normalizeWhatsappPhone('+62 812 3456 7890'), '6281234567890');
  assert.equal(normalizeWhatsappPhone('81234567890'), '6281234567890');
  assert.equal(normalizeWhatsappPhone(''), '');
  assert.equal(normalizeWhatsappPhone(undefined), '');
  assert.equal(normalizeWhatsappPhone('12345'), '');
  assert.equal(normalizeWhatsappPhone('0215551234'), '');
});

// --- Idempotensi kirim per toko+transaksi+jenis ---
check('kunci idempotensi kirim stabil dan beda antar-toko', () => {
  const key = followUpIdempotencyKey({ storeId: 'toko1', transactionId: 'tx1' });
  assert.equal(key, 'chika-fnb:toko1:tx1:order_follow_up');
  assert.equal(key, followUpIdempotencyKey({ storeId: 'toko1', transactionId: 'tx1' }));
  assert.notEqual(
    key,
    followUpIdempotencyKey({ storeId: 'toko2', transactionId: 'tx1' }),
  );
});

// --- Status MiraHub termasuk belum pairing ---
check('pemetaan status MiraHub dan pesan belum terhubung/pairing', () => {
  assert.equal(mapMiraHubSendStatus('sent'), 'sent');
  assert.equal(mapMiraHubSendStatus('not_paired'), 'not_paired');
  assert.equal(mapMiraHubSendStatus('quota_exceeded'), 'quota_exceeded');
  assert.equal(mapMiraHubSendStatus('invalid_number'), 'invalid_number');
  assert.equal(mapMiraHubSendStatus('unauthorized'), 'unauthorized');
  assert.equal(mapMiraHubSendStatus('aneh'), 'error');
  assert.match(followUpStatusMessage('not_connected'), /belum terhubung ke MiraHub/);
  assert.match(followUpStatusMessage('not_paired'), /belum terhubung \(pairing\)/);
  assert.match(followUpStatusMessage('no_phone'), /tidak ada/);
});

// --- Tarif gabungan 0,25 + persetujuan versi ---
check('tarif gabungan 0,25 (teks 0,1 + suara 0,15) dan keputusan potongan', () => {
  assert.equal(FOLLOW_UP_TEXT_TOKEN_COST, 0.1);
  assert.equal(FOLLOW_UP_TTS_TOKEN_COST, 0.15);
  assert.equal(FOLLOW_UP_TOKEN_COST_TOTAL, 0.25);
  assert.equal(followUpTokenCost('text') + followUpTokenCost('tts'), 0.25);
  const v = FOLLOW_UP_CONSENT_VERSION;
  // Default mati (field tidak ada) menolak tanpa potong.
  assert.equal(decideFollowUpCharge({ enabled: undefined, balance: 10 }).ok, false);
  assert.equal(
    decideFollowUpCharge({ enabled: false, consentVersion: v, balance: 10 }).code,
    'consent_off',
  );
  // Persetujuan tarif lama (enabled, tanpa versi / versi lama)
  // tidak bisa aksi berbayar sebelum setuju ulang.
  assert.equal(decideFollowUpCharge({ enabled: true, balance: 10 }).code, 'consent_off');
  assert.equal(
    decideFollowUpCharge({ enabled: true, consentVersion: v - 1, balance: 10, action: 'tts' }).code,
    'consent_off',
  );
  assert.equal(isFollowUpConsentCurrent({ followUpCerdasEnabled: true }), false);
  assert.equal(
    isFollowUpConsentCurrent({
      followUpCerdasEnabled: true, followUpCerdasConsentVersion: v,
    }),
    true,
  );
  // Saldo kurang dari tarif aksi itu ditolak, tidak negatif/sebagian.
  assert.equal(
    decideFollowUpCharge({ enabled: true, consentVersion: v, balance: 0.05 }).code,
    'insufficient_balance',
  );
  // Saldo 0,1 cukup teks tetapi tidak cukup suara 0,15.
  assert.equal(
    decideFollowUpCharge({ enabled: true, consentVersion: v, balance: 0.1, action: 'tts' }).code,
    'insufficient_balance',
  );
  assert.equal(decideFollowUpCharge({ enabled: true, consentVersion: v, balance: 0 }).ok, false);
  // Tepat tarif cukup dan habis tepat nol.
  assert.deepEqual(
    decideFollowUpCharge({ enabled: true, consentVersion: v, balance: 0.1, action: 'text' }),
    { ok: true, chargeToken: 0.1, balanceAfter: 0 },
  );
  assert.deepEqual(
    decideFollowUpCharge({ enabled: true, consentVersion: v, balance: 0.15, action: 'tts' }),
    { ok: true, chargeToken: 0.15, balanceAfter: 0 },
  );
  assert.equal(
    decideFollowUpCharge({ enabled: true, consentVersion: v, balance: 1.30000000004 }).balanceAfter,
    1.2,
  );
});

check('kunci potongan per klik: retry sama, klik baru beda', () => {
  const base = { storeId: 'toko1', transactionId: 'tx1', action: 'text' };
  assert.equal(
    followUpChargeKey({ ...base, requestId: 'klik-1' }),
    followUpChargeKey({ ...base, requestId: 'klik-1' }),
  );
  assert.notEqual(
    followUpChargeKey({ ...base, requestId: 'klik-1' }),
    followUpChargeKey({ ...base, requestId: 'klik-2' }),
  );
  assert.notEqual(
    followUpChargeKey({ ...base, requestId: 'klik-1' }),
    followUpChargeKey({ ...base, action: 'tts', requestId: 'klik-1' }),
  );
});

// --- Fake Firestore minimal untuk billing + konteks ---
function fakeDb(seed) {
  const docs = new Map(Object.entries(seed));
  function docRef(path) {
    return {
      id: path.split('/').pop(),
      path,
      collection: (name) => collectionRef(`${path}/${name}`),
      get: async () => snapshot(path),
      set: async (data, opts) => write(path, data, opts),
      update: async (data) => write(path, data, { merge: true }),
    };
  }
  function collectionRef(path) {
    return { doc: (id) => docRef(`${path}/${id || `auto-${docs.size}`}`) };
  }
  function snapshot(path) {
    return {
      exists: docs.has(path),
      data: () => docs.get(path),
    };
  }
  function write(path, data, opts) {
    docs.set(path, opts?.merge ? { ...(docs.get(path) || {}), ...data } : { ...data });
  }
  return {
    docs,
    collection: (name) => collectionRef(name),
    runTransaction: async (fn) => fn({
      get: async (ref) => snapshot(ref.path),
      update: (ref, data) => write(ref.path, data, { merge: true }),
      set: (ref, data, opts) => write(ref.path, data, opts),
    }),
  };
}

await checkAsync('default mati: potongan ditolak, saldo utuh, tanpa riwayat', async () => {
  const db = fakeDb({
    'stores/toko1': { name: 'Kedai', storeType: 'fnb', pradanaTokenBalance: 5 },
  });
  const result = await chargeFollowUpAction(db, {
    storeId: 'toko1', transactionId: 'tx1', action: 'text',
    chargeKey: 'k1', actorUid: 'admin1',
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'consent_off');
  assert.equal(db.docs.get('stores/toko1').pradanaTokenBalance, 5);
  assert.equal([...db.docs.keys()].filter((k) => k.includes('tokenAdjustments')).length, 0);
});

await checkAsync('persetujuan tarif lama: ditolak tanpa potong sebelum setuju ulang', async () => {
  const db = fakeDb({
    'stores/toko1': {
      name: 'Kedai', storeType: 'fnb',
      pradanaTokenBalance: 5, followUpCerdasEnabled: true,
    },
  });
  for (const action of ['text', 'tts']) {
    const result = await chargeFollowUpAction(db, {
      storeId: 'toko1', transactionId: 'tx1', action,
      chargeKey: `k-lama-${action}`, actorUid: 'admin1',
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'consent_off');
    assert.match(result.message, /Pengaturan/);
  }
  assert.equal(db.docs.get('stores/toko1').pradanaTokenBalance, 5);
  assert.equal([...db.docs.keys()].filter((k) => k.includes('tokenAdjustments')).length, 0);
});

await checkAsync('sesudah setuju ulang: teks 0,1 + suara 0,15 = 0,25 tepat sekali', async () => {
  const db = fakeDb({
    'stores/toko1': {
      name: 'Kedai', storeType: 'fnb',
      pradanaTokenBalance: 1, followUpCerdasEnabled: true,
      followUpCerdasConsentVersion: FOLLOW_UP_CONSENT_VERSION,
    },
  });
  const params = {
    storeId: 'toko1', transactionId: 'tx1', action: 'text',
    chargeKey: followUpChargeKey({
      storeId: 'toko1', transactionId: 'tx1', action: 'text', requestId: 'klik-1',
    }),
    actorUid: 'kasir1',
  };
  const first = await chargeFollowUpAction(db, params);
  assert.deepEqual(
    {
      ok: first.ok, charged: first.charged,
      chargeToken: first.chargeToken, balanceAfter: first.balanceAfter,
    },
    { ok: true, charged: true, chargeToken: 0.1, balanceAfter: 0.9 },
  );
  const retry = await chargeFollowUpAction(db, params);
  assert.equal(retry.ok, true);
  assert.equal(retry.charged, false);
  assert.equal(retry.alreadyCharged, true);
  assert.equal(db.docs.get('stores/toko1').pradanaTokenBalance, 0.9);
  // Riwayat terlihat tenant tepat satu baris -0,1.
  const history = [...db.docs.entries()]
    .filter(([k]) => k.includes('/tokenAdjustments/'));
  assert.equal(history.length, 1);
  assert.equal(history[0][1].amount, -0.1);
  assert.match(history[0][1].reason, /Follow Up Cerdas/);
  // Suara baru memotong 0,15; gabungan teks+suara tepat 0,25.
  const second = await chargeFollowUpAction(db, {
    ...params,
    action: 'tts',
    chargeKey: followUpChargeKey({
      storeId: 'toko1', transactionId: 'tx1', action: 'tts', requestId: 'klik-2',
    }),
  });
  assert.equal(second.chargeToken, 0.15);
  assert.equal(second.balanceAfter, 0.75);
  // Retry suara kunci sama tidak potong lagi.
  const secondRetry = await chargeFollowUpAction(db, {
    ...params,
    action: 'tts',
    chargeKey: followUpChargeKey({
      storeId: 'toko1', transactionId: 'tx1', action: 'tts', requestId: 'klik-2',
    }),
  });
  assert.equal(secondRetry.alreadyCharged, true);
  assert.equal(secondRetry.chargeToken, 0.15);
  assert.equal(db.docs.get('stores/toko1').pradanaTokenBalance, 0.75);
  const amounts = [...db.docs.entries()]
    .filter(([k]) => k.includes('/tokenAdjustments/'))
    .map(([, v]) => v.amount)
    .sort((a, b) => a - b);
  assert.deepEqual(amounts, [-0.15, -0.1]);
});

await checkAsync('saldo kurang untuk suara 0,15: ditolak, saldo tidak negatif/berubah', async () => {
  const db = fakeDb({
    'stores/toko1': {
      name: 'Kedai', storeType: 'fnb',
      pradanaTokenBalance: 0.1, followUpCerdasEnabled: true,
      followUpCerdasConsentVersion: FOLLOW_UP_CONSENT_VERSION,
    },
  });
  const result = await chargeFollowUpAction(db, {
    storeId: 'toko1', transactionId: 'tx1', action: 'tts',
    chargeKey: 'k-kurang', actorUid: 'kasir1',
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'insufficient_balance');
  assert.equal(db.docs.get('stores/toko1').pradanaTokenBalance, 0.1);
});

await checkAsync('isolasi antar-toko: anggota toko lain ditolak, nomor dari server', async () => {
  const db = fakeDb({
    'users/kasir1': { status: 'active', role: 'cashier', storeId: 'toko1' },
    'users/orangLain': { status: 'active', role: 'cashier', storeId: 'toko2' },
    'stores/toko1': { name: 'Kedai', storeType: 'fnb', adminUids: ['admin1'] },
    'stores/toko1/transactions/tx1': {
      storeId: 'toko1', customerId: 'cust1', customerName: 'Budi', receiptNumber: 7,
    },
    'stores/toko1/customers/cust1': { name: 'Budi', phone: '0812-3456-7890' },
  });
  const own = await loadFollowUpActorContext(db, 'kasir1', undefined, 'toko1', 'tx1');
  assert.equal(own.ok, true);
  assert.equal(own.ctx.customerPhone, '6281234567890');
  const other = await loadFollowUpActorContext(db, 'orangLain', undefined, 'toko1', 'tx1');
  assert.equal(other.ok, false);
  assert.equal(other.status, 403);
  const missing = await loadFollowUpActorContext(db, 'kasir1', undefined, 'toko1', 'txLain');
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 404);
});

// --- TTS server: model/voice/speed + cache TTL ---
check('TTS server coral speed 0,95 dan cache TTL 10 menit', () => {
  assert.equal(TTS_SERVER_MODEL, 'gpt-4o-mini-tts');
  assert.equal(TTS_SERVER_VOICE, 'coral');
  assert.equal(TTS_SERVER_SPEED, 0.95);
  assert.equal(TTS_CACHE_TTL_MS, 10 * 60_000);
  const now = 1_000_000;
  assert.equal(isTtsCacheFresh({ audioDataUri: 'x', createdAtMs: now }, now + 60_000), true);
  assert.equal(
    isTtsCacheFresh({ audioDataUri: 'x', createdAtMs: now }, now + TTS_CACHE_TTL_MS + 1),
    false,
  );
  assert.equal(ttsCacheKey('halo'), ttsCacheKey('halo'));
  assert.notEqual(ttsCacheKey('halo'), ttsCacheKey('halo!'));
  assert.equal(getCachedTtsAudio('teks yang belum pernah dibuat'), null);
});

await checkAsync('tanpa OPENAI_API_KEY sintesis gagal (jalur fallback lokal)', async () => {
  const previous = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    await assert.rejects(() => synthesizeTtsAudio('halo pelanggan'), /OPENAI_API_KEY/);
  } finally {
    if (previous !== undefined) process.env.OPENAI_API_KEY = previous;
  }
});

// --- TTS lokal fallback: perempuan id-ID, rate/pitch/jeda ---
check('voice lokal perempuan Indonesia dan baris ucapan', () => {
  assert.equal(TTS_RATE, 0.95);
  assert.equal(TTS_PITCH, 1.1);
  const voices = [
    { name: 'Microsoft Zira - English (United States)', lang: 'en-US', default: true },
    { name: 'Microsoft Andika - Indonesian (Indonesia)', lang: 'id-ID' },
    { name: 'Microsoft Gadis Online (Natural) - Indonesian (Indonesia)', lang: 'id-ID' },
  ];
  assert.equal(hasIndonesianVoice(voices), true);
  assert.match(pickIndonesianVoice(voices, 'female').name, /Gadis/);
  assert.equal(pickIndonesianVoice([], 'female'), null);
  const lines = buildOrderReadySpeechLines({
    customerName: 'Budi',
    receiptNumber: 7,
    message: '*Selamat siang, Kak Budi!*\n> _Pantun baris satu._\n> _Pantun baris dua._',
  });
  assert.match(lines[0], /Kak Budi.*Nota nomor 7/);
  assert.match(lines[lines.length - 1], /Sekali lagi, Kak Budi.*nota nomor 7/);
  assert.ok(lines.some((line) => line.includes('Pantun baris satu')));
  assert.ok(!lines.join(' ').includes('*'));
  assert.deepEqual(splitSpeechLines('Satu.\nDua.'), ['Satu.', 'Dua.']);
});

// --- Rate-limit 12/menit/pengguna/aksi ---
check('rate-limit 12 per menit per pengguna per aksi', () => {
  const now = Date.now();
  let timestamps = [];
  for (let i = 0; i < 12; i += 1) {
    const decision = ttsRateLimitDecision(timestamps, now + i, 12);
    assert.equal(decision.allowed, true);
    timestamps = decision.timestamps;
  }
  const blocked = ttsRateLimitDecision(timestamps, now + 100, 12);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 1);
  // Aksi berbeda bucket berbeda; pengguna sama teks tidak memblokir suara.
  for (let i = 0; i < 12; i += 1) {
    assert.equal(checkFollowUpRateLimit('text', 'pengguna-uji', now + i).allowed, true);
  }
  assert.equal(checkFollowUpRateLimit('text', 'pengguna-uji', now + 100).allowed, false);
  assert.equal(checkFollowUpRateLimit('tts', 'pengguna-uji', now + 100).allowed, true);
  assert.equal(checkFollowUpRateLimit('whatsapp', 'pengguna-uji', now + 100).allowed, true);
});

// --- Permukaan tenant: modal lebar HP + tanpa detail internal ---
check('modal Follow Up tidak melebar di HP, tombol membungkus, tanpa Rp20', () => {
  const dialog = readFileSync(
    new URL('../src/components/ui/dialog.tsx', import.meta.url), 'utf8',
  );
  const modal = readFileSync(
    new URL('../src/components/dashboard/order-ready-dialog.tsx', import.meta.url), 'utf8',
  );
  const card = readFileSync(
    new URL('../src/components/dashboard/follow-up-cerdas-card.tsx', import.meta.url), 'utf8',
  );
  // Komponen bersama: lebar dibatasi viewport, anak min-w-0,
  // tanpa scroll horizontal, scroll vertikal untuk isi panjang.
  assert.match(dialog, /w-\[calc\(100vw-1\.5rem\)\]/);
  assert.match(dialog, /\[&>\*\]:min-w-0/);
  assert.match(dialog, /overflow-x-hidden overflow-y-auto/);
  // Modal Follow Up: lebar HP kecil dibatasi, tombol panjang
  // membungkus (whitespace-normal + h-auto + min-w-0).
  assert.match(modal, /w-\[calc\(100vw-1rem\)\] max-w-\[calc\(100vw-1rem\)\]/);
  assert.ok((modal.match(/whitespace-normal/g) || []).length >= 5);
  assert.match(modal, /grid-cols-1/);
  // Tarif gabungan tampil; detail kelebihan harga internal tidak.
  for (const surface of [modal, card]) {
    assert.match(surface, /0,25 Pradana Token/);
    assert.match(surface, /0,15/);
    assert.doesNotMatch(surface, /Rp20|kelebihan Rp/);
  }
  assert.match(modal, /terhitung\s+kuota WhatsApp MiraHub/);
  assert.match(card, /needsReconsent/);
  assert.doesNotMatch(card, /memotong 0,1 Pradana Token per aksi/);
});

console.log(`\n${passed} pemeriksaan lolos.`);
