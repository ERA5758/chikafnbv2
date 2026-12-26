import type { Firestore } from 'firebase-admin/firestore';

// Sinkron riwayat top-up toko, pengganti Cloud Function
// onTopUpRequestCreate (keputusan pengguna 26 Des 2026: ganti
// Cloud Functions, tanpa Blaze). Perilaku function lama persis:
// dokumen root topUpRequests/{requestId} disalin utuh ke
// stores/{storeId}/topUpRequests/{requestId} (id sama), yang
// dibaca dialog top-up dashboard sebagai riwayat toko. Di sini
// root + riwayat ditulis atomik satu batch oleh API pembuat
// pengajuan, jadi tidak bergantung trigger. Idempoten: menulis
// ulang id+data yang sama menghasilkan dokumen yang sama, dan
// bila function lama masih hidup sesaat, salinannya identik
// (tidak dobel). Pembaruan status (setujui/tolak/lunas) tetap
// disinkronkan decideTopUp dalam transaksi yang sama dengan
// perubahan saldo. Tidak mengubah saldo/kuota/harga; riwayat
// hanya masuk subkoleksi toko pemilik pengajuan (isolasi
// antar-toko mengikuti storeId pengajuan yang sudah divalidasi
// kepemilikannya di route pembuat).

export function topUpHistoryRef(db: Firestore, storeId: string, requestId: string) {
  return db.collection('stores').doc(storeId).collection('topUpRequests').doc(requestId);
}

export async function writeTopUpRequestWithHistory(
  db: Firestore,
  requestId: string,
  requestData: Record<string, unknown> & { storeId?: unknown },
): Promise<void> {
  const storeId = typeof requestData.storeId === 'string' ? requestData.storeId : '';
  if (!storeId) {
    throw new Error("Pengajuan top-up tidak punya 'storeId'; riwayat toko tidak ditulis.");
  }
  const batch = db.batch();
  batch.set(db.collection('topUpRequests').doc(requestId), requestData);
  batch.set(topUpHistoryRef(db, storeId, requestId), requestData);
  await batch.commit();
}
