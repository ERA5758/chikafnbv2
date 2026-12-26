// Pencatatan pemakaian + rate-limit Follow Up Pesanan Cerdas
// (server saja, 26 Des 2026).
//
// Teks AI + Panggil Suara server memotong 0,1 Pradana Token per
// aksi yang benar-benar dibuat sesudah persetujuan owner/admin
// di Pengaturan (follow-up-billing.ts); di sini pemakaian
// dicatat agregat per toko dan dibatasi rate-limit pengaman
// 12/menit/pengguna/aksi. Kirim WhatsApp terpisah: kuota
// ditegakkan MiraHub mengikuti paket, tidak dipotong dobel
// lokal, tetapi tetap tercatat di sini.
//
// Catatan pemakaian: root followUpUsage/{storeId}_{yyyy-mm},
// server-only (default deny di firestore.rules), hanya hitungan
// agregat — teks/audio pelanggan tidak disimpan. Rate-limit
// jendela geser di memori instance server (pengaman, bukan
// penagihan); batas per pengguna per menit per jenis aksi.

import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { ttsRateLimitDecision } from '../tts-server-core.ts';

export const FOLLOW_UP_RATE_LIMITS = {
  text: 12,
  tts: 12,
  whatsapp: 12,
} as const;

const rateBuckets = new Map<string, number[]>();

export function checkFollowUpRateLimit(
  kind: keyof typeof FOLLOW_UP_RATE_LIMITS,
  uid: string,
  nowMs: number = Date.now(),
): { allowed: boolean; retryAfterSeconds: number } {
  const key = `${kind}:${uid}`;
  const decision = ttsRateLimitDecision(
    rateBuckets.get(key) || [],
    nowMs,
    FOLLOW_UP_RATE_LIMITS[kind],
  );
  rateBuckets.set(key, decision.timestamps);
  // Bersihkan bucket basi agar map tidak tumbuh tanpa batas.
  if (rateBuckets.size > 5000) {
    for (const [bucketKey, timestamps] of rateBuckets) {
      if (timestamps.every((t) => nowMs - t >= 60_000)) rateBuckets.delete(bucketKey);
    }
  }
  return { allowed: decision.allowed, retryAfterSeconds: decision.retryAfterSeconds };
}

export type FollowUpUsageKind =
  | 'text'
  | 'textCacheHit'
  | 'tts'
  | 'ttsCacheHit'
  | 'whatsapp';

const USAGE_FIELDS: Record<FollowUpUsageKind, string> = {
  text: 'textCount',
  textCacheHit: 'textCacheHitCount',
  tts: 'ttsCount',
  ttsCacheHit: 'ttsCacheHitCount',
  whatsapp: 'whatsappCount',
};

export function followUpUsageMonthKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7); // YYYY-MM
}

/** Catat satu pemakaian agregat; gagal catat tidak menggagalkan aksi. */
export async function recordFollowUpUsage(
  db: Firestore,
  storeId: string,
  kind: FollowUpUsageKind,
  chars: number = 0,
): Promise<void> {
  if (!storeId) return;
  const field = USAGE_FIELDS[kind];
  const month = followUpUsageMonthKey();
  try {
    await db
      .collection('followUpUsage')
      .doc(`${storeId}_${month}`)
      .set(
        {
          storeId,
          month,
          [field]: FieldValue.increment(1),
          ...(chars > 0 ? { [`${field}Chars`]: FieldValue.increment(chars) } : {}),
          updatedAtMs: Date.now(),
        },
        { merge: true },
      );
  } catch (error) {
    console.error('Gagal mencatat pemakaian follow up:', error);
  }
}
