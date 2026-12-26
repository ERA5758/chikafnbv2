// Potongan Pradana Token Follow Up Cerdas (server saja,
// 26 Des 2026).
//
// Keputusan pengguna: tarif gabungan 0,25 Pradana Token —
// teks AI 0,1 + Panggil Suara server 0,15 (1 token = Rp1.000)
// per aksi yang benar-benar dibuat, hanya sesudah owner/admin
// menyetujui "Follow Up Cerdas" tarif ini di Pengaturan toko
// (field stores/{id}.followUpCerdasEnabled +
// followUpCerdasConsentVersion = 2; default mati/tidak ada
// untuk toko lama, dan persetujuan tarif lama tanpa versi 2
// wajib setuju ulang sebelum aksi berbayar jalan). Cache teks per
// transaksi, cache/putar ulang suara, dan fallback TTS lokal
// tidak sampai ke sini sehingga tidak memotong.
//
// Satu transaksi Firestore: cek catatan potongan idempoten
// stores/{id}/followUpCharges/{hash kunci} + persetujuan +
// saldo, lalu kurangi saldo pradanaTokenBalance yang sudah ada
// (tanpa saldo baru) tepat tarif aksi itu dan tulis riwayat yang terlihat
// tenant di stores/{id}/tokenAdjustments (rules: anggota toko
// boleh membaca, hanya server menulis). Saldo tidak cukup =
// ditolak utuh: tidak negatif, tanpa potongan sebagian.
// Klik dobel/retry dengan kunci yang sama hanya memotong
// sekali dan mengembalikan alreadyCharged.

import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  decideFollowUpCharge,
  followUpTokenCost,
  type FollowUpAction,
} from '../order-follow-up-core.ts';

export type FollowUpChargeAction = FollowUpAction;

export type FollowUpChargeResult =
  | {
      ok: true;
      /** true bila panggilan ini yang memotong; false bila kunci sudah pernah dipotong. */
      charged: boolean;
      alreadyCharged: boolean;
      chargeToken: number;
      balanceAfter: number;
    }
  | {
      ok: false;
      code: 'consent_off' | 'insufficient_balance' | 'store_not_found';
      message: string;
    };

export function followUpChargeDocId(chargeKey: string): string {
  return createHash('sha256').update(chargeKey).digest('hex');
}

const ACTION_LABELS: Record<FollowUpChargeAction, string> = {
  text: 'Follow Up Cerdas — teks AI',
  tts: 'Follow Up Cerdas — Panggil Suara',
};

/**
 * Potong tarif aksi itu (teks 0,1 / suara 0,15 token) untuk
 * satu aksi yang benar-benar dibuat.
 * Panggil SESUDAH pembuatan berhasil (teks AI bukan fallback /
 * suara server bukan cache) agar kegagalan provider dan
 * fallback lokal tidak memotong; persetujuan + saldo dicek
 * ulang di dalam transaksi, dan pemanggil wajib mengecek
 * persetujuan/saldo lebih dulu (checkFollowUpConsent) agar aksi
 * berbayar tidak jalan sama sekali selama mati/kurang saldo.
 */
export async function chargeFollowUpAction(
  db: Firestore,
  params: {
    storeId: string;
    transactionId: string;
    action: FollowUpChargeAction;
    chargeKey: string;
    actorUid: string;
  },
): Promise<FollowUpChargeResult> {
  const storeRef = db.collection('stores').doc(params.storeId);
  const chargeRef = storeRef
    .collection('followUpCharges')
    .doc(followUpChargeDocId(params.chargeKey));
  return db.runTransaction(async (tx) => {
    const [storeSnap, chargeSnap] = await Promise.all([
      tx.get(storeRef),
      tx.get(chargeRef),
    ]);
    if (!storeSnap.exists) {
      return {
        ok: false as const,
        code: 'store_not_found' as const,
        message: 'Toko tidak ditemukan.',
      };
    }
    const store = storeSnap.data() ?? {};
    const balance = typeof store.pradanaTokenBalance === 'number'
      ? store.pradanaTokenBalance
      : 0;
    if (chargeSnap.exists) {
      // Retry/klik dobel kunci yang sama: sudah dipotong sekali.
      // Laporkan nominal yang dulu benar-benar dipotong.
      const previous = chargeSnap.data() ?? {};
      return {
        ok: true as const,
        charged: false,
        alreadyCharged: true,
        chargeToken:
          typeof previous.amountToken === 'number'
            ? previous.amountToken
            : followUpTokenCost(params.action),
        balanceAfter: Math.round(balance * 100) / 100,
      };
    }
    const decision = decideFollowUpCharge({
      enabled: store.followUpCerdasEnabled,
      consentVersion: store.followUpCerdasConsentVersion,
      balance,
      action: params.action,
    });
    if (!decision.ok) {
      return { ok: false as const, code: decision.code, message: decision.message };
    }
    const balanceBefore = Math.round(balance * 100) / 100;
    const now = Date.now();
    tx.update(storeRef, { pradanaTokenBalance: decision.balanceAfter });
    tx.set(chargeRef, {
      action: params.action,
      amountToken: decision.chargeToken,
      transactionId: params.transactionId,
      actorUid: params.actorUid,
      balanceBefore,
      balanceAfter: decision.balanceAfter,
      createdAtMs: now,
      createdAt: new Date(now).toISOString(),
    });
    // Riwayat potongan terlihat tenant (subkoleksi yang sama
    // dengan penyesuaian token superadmin).
    tx.set(storeRef.collection('tokenAdjustments').doc(chargeRef.id), {
      amount: -decision.chargeToken,
      reason: ACTION_LABELS[params.action],
      balanceBefore,
      balanceAfter: decision.balanceAfter,
      actorUid: params.actorUid,
      transactionId: params.transactionId,
      createdAt: new Date(now).toISOString(),
    });
    return {
      ok: true as const,
      charged: true,
      alreadyCharged: false,
      chargeToken: decision.chargeToken,
      balanceAfter: decision.balanceAfter,
    };
  });
}

/**
 * Cek persetujuan + saldo dari potret toko yang sudah dimuat,
 * sebelum aksi berbayar dijalankan. Penegakan akhir tetap di
 * chargeFollowUpAction (transaksi).
 */
export function checkFollowUpConsent(
  store: Record<string, unknown>,
  action: FollowUpChargeAction,
):
  | { ok: true }
  | { ok: false; code: 'consent_off' | 'insufficient_balance'; message: string } {
  const decision = decideFollowUpCharge({
    enabled: store.followUpCerdasEnabled,
    consentVersion: store.followUpCerdasConsentVersion,
    balance: store.pradanaTokenBalance,
    action,
  });
  if (decision.ok) return { ok: true };
  return { ok: false, code: decision.code, message: decision.message };
}
