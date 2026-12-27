// Ringkasan read-only SuperApps ERA5758 (Sprint 1, 27 Des 2026):
// agregat angka saja untuk dashboard superadmin tunggal, diambil
// server-to-server dari GET /api/internal/superapps-summary.
// File ini murni (tanpa Firebase/jaringan) agar auth + agregasi bisa
// dites; pembacaan Firestore ada di route-nya. TIDAK ada data pribadi
// toko/pengguna (nama/email/nomor), saldo token/biaya per toko, atau
// mutasi di sini.
//
// Chika POS F&B dan Retail berbagi satu Firestore (koleksi stores +
// users yang sama, dibedakan field storeType — pola panel superadmin
// existing). Karena itu agregasi WAJIB memfilter storeType aplikasi
// ini; toko lama belum terklasifikasi dilaporkan apa adanya di
// extra.unclassifiedStores, tidak ditebak masuk aplikasi mana pun.

import { createHash, timingSafeEqual } from 'node:crypto';

export type SuperappsSummaryAuth = 'ok' | 'unauthorized' | 'disabled';

/**
 * Auth server-to-server: env SUPERAPPS_SUMMARY_SECRET kosong =
 * endpoint nonaktif aman (503), secret salah/hilang = 401.
 * Perbandingan konstan-waktu atas hash SHA-256 agar panjang secret
 * tidak bocor lewat waktu respons (pola secret existing).
 */
export function superappsSummaryAuth(
  envSecret: string | undefined,
  given: string | null,
): SuperappsSummaryAuth {
  const expected = String(envSecret ?? '');
  if (!expected) return 'disabled';
  if (!given) return 'unauthorized';
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b) ? 'ok' : 'unauthorized';
}

export interface SuperappsStoreRow {
  id?: unknown;
  storeType?: unknown;
  status?: unknown;
  subscriptionBilling?: unknown;
  subscriptionExpiry?: unknown;
  usagePeriod?: unknown;
  whatsappUsedThisPeriod?: unknown;
  aiUsedThisPeriod?: unknown;
}

const DAY_MS = 24 * 60 * 60_000;

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Agregasi toko satu aplikasi Chika. Definisi jujur dari field nyata
 * toko (src/lib/types.ts + gerbang kuota existing):
 * - stores: toko dengan storeType aplikasi ini.
 * - users: dokumen users yang storeId-nya toko aplikasi ini
 *   (pengguna tanpa toko, mis. superadmin, tidak dihitung; field
 *   dilewati bila query users gagal).
 * - activeSubscriptions: subscriptionBilling monthly/yearly,
 *   subscriptionExpiry masih di masa depan, status bukan inactive.
 * - trials: subscriptionBilling trial dan belum kedaluwarsa.
 * - expiringSoon: subscriptionExpiry berakhir dalam <=7 hari.
 * - usage: whatsappUsedThisPeriod/aiUsedThisPeriod toko yang
 *   usagePeriod-nya sama dengan periode berjalan existing
 *   (YYYY-MM UTC, sama seperti consumeUsage).
 * - extra: unclassifiedStores (Firestore bersama, belum
 *   terklasifikasi), inactive, expired, withoutSubscriptionExpiry.
 */
export function summarizeChikaStores(
  rows: SuperappsStoreRow[],
  opts: { storeType: 'fnb' | 'retail'; userStoreIds?: unknown[]; nowMs: number },
) {
  const now = opts.nowMs;
  const period = new Date(now).toISOString().slice(0, 7);
  const mine = rows.filter((r) => r.storeType === opts.storeType);
  const unclassifiedStores = rows.filter(
    (r) => r.storeType !== 'fnb' && r.storeType !== 'retail',
  ).length;
  let activeSubscriptions = 0;
  let trials = 0;
  let expiringSoon = 0;
  let inactive = 0;
  let expired = 0;
  let withoutSubscriptionExpiry = 0;
  let waUsed = 0;
  let aiUsed = 0;
  for (const row of mine) {
    if (row.usagePeriod === period) {
      waUsed += num(row.whatsappUsedThisPeriod);
      aiUsed += num(row.aiUsedThisPeriod);
    }
    if (row.status === 'inactive') {
      inactive += 1;
      continue;
    }
    const expiryRaw = row.subscriptionExpiry;
    const expiresAt = typeof expiryRaw === 'string' && expiryRaw
      ? new Date(expiryRaw).getTime() : NaN;
    if (!Number.isFinite(expiresAt)) {
      withoutSubscriptionExpiry += 1;
      continue;
    }
    if (expiresAt <= now) {
      expired += 1;
      continue;
    }
    if (row.subscriptionBilling === 'trial') trials += 1;
    else if (row.subscriptionBilling === 'monthly' || row.subscriptionBilling === 'yearly') {
      activeSubscriptions += 1;
    }
    if (expiresAt <= now + 7 * DAY_MS) expiringSoon += 1;
  }
  const myIds = new Set(mine.map((r) => String(r.id ?? '')).filter(Boolean));
  const users = opts.userStoreIds === undefined
    ? undefined
    : opts.userStoreIds.filter((id) => myIds.has(String(id ?? ''))).length;
  return {
    counts: {
      stores: mine.length,
      ...(users === undefined ? {} : { users }),
      activeSubscriptions,
      trials,
      expiringSoon,
    },
    usage: { waUsed, aiUsed },
    extra: { unclassifiedStores, inactive, expired, withoutSubscriptionExpiry },
  };
}
