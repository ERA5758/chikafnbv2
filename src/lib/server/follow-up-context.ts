// Otorisasi aktor Follow Up Pesanan Cerdas (server saja,
// 26 Des 2026): anggota toko F&B pemilik transaksi (admin,
// kasir, dapur) atau superadmin. Isolasi antar-toko dijaga
// storeId transaksi + keanggotaan toko; data pelanggan/item
// diambil server dari transaksi, tidak dipercaya dari klien.

import type { Firestore } from 'firebase-admin/firestore';
import { normalizeWhatsappPhone } from '../order-follow-up-core.ts';

type StoreData = Record<string, unknown>;

export interface FollowUpActorContext {
  store: StoreData;
  transaction: StoreData;
  customerPhone: string;
  customerName: string;
}

export async function loadFollowUpActorContext(
  db: Firestore,
  uid: string,
  roleClaim: unknown,
  storeId: string,
  transactionId: string,
): Promise<
  | { ok: true; ctx: FollowUpActorContext }
  | { ok: false; status: number; error: string }
> {
  const [userSnap, txSnap, storeSnap] = await Promise.all([
    db.collection('users').doc(uid).get(),
    db.collection('stores').doc(storeId).collection('transactions').doc(transactionId).get(),
    db.collection('stores').doc(storeId).get(),
  ]);
  const user = userSnap.exists ? (userSnap.data() as StoreData) : null;
  const isSuperadmin = roleClaim === 'superadmin' || user?.role === 'superadmin';
  if (!isSuperadmin && (!user || user.status !== 'active')) {
    return { ok: false, status: 403, error: 'Akun tidak aktif atau tidak ditemukan.' };
  }
  if (!txSnap.exists || !storeSnap.exists) {
    return { ok: false, status: 404, error: 'Transaksi tidak ditemukan.' };
  }
  const transaction = txSnap.data() as StoreData;
  const store = storeSnap.data() as StoreData;
  if (store.storeType && store.storeType !== 'fnb') {
    return { ok: false, status: 403, error: 'Toko ini bukan toko Chika POS F&B.' };
  }
  if (transaction.storeId && transaction.storeId !== storeId) {
    return { ok: false, status: 404, error: 'Transaksi tidak ditemukan.' };
  }
  const isStoreMember =
    user?.storeId === storeId ||
    (Array.isArray(store.adminUids) && store.adminUids.includes(uid));
  if (!isSuperadmin && !isStoreMember) {
    return {
      ok: false,
      status: 403,
      error: 'Anda tidak berhak memakai follow up untuk pesanan toko lain.',
    };
  }

  // Nomor pelanggan dari data server: customerPhone transaksi
  // (bila ada), lalu dokumen pelanggan toko pemilik transaksi.
  let customerPhone = normalizeWhatsappPhone(transaction.customerPhone);
  let customerName = String(transaction.customerName || 'Pelanggan');
  const customerId = typeof transaction.customerId === 'string' ? transaction.customerId : '';
  if (customerId && customerId !== 'N/A') {
    const customerSnap = await db
      .collection('stores').doc(storeId).collection('customers').doc(customerId).get();
    if (customerSnap.exists) {
      const customer = customerSnap.data() as StoreData;
      if (!customerPhone) customerPhone = normalizeWhatsappPhone(customer.phone);
      if (customer.name) customerName = String(customer.name);
    }
  }

  return { ok: true, ctx: { store, transaction, customerPhone, customerName } };
}

/** Verifikasi Bearer token Firebase; kembalikan uid + klaim role. */
export async function requireFollowUpAuth(
  req: Request,
): Promise<
  | { ok: true; uid: string; roleClaim: unknown }
  | { ok: false; status: number; error: string }
> {
  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Sesi tidak valid, silakan login lagi.' };
  }
  const { getFirebaseAdmin } = await import('./firebase-admin');
  const { auth } = getFirebaseAdmin();
  try {
    const decoded = await auth.verifyIdToken(authorization.split('Bearer ')[1]);
    return {
      ok: true,
      uid: decoded.uid,
      roleClaim: (decoded as Record<string, unknown>).role,
    };
  } catch {
    return { ok: false, status: 401, error: 'Sesi tidak valid, silakan login lagi.' };
  }
}
