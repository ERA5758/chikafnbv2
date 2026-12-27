import type { Firestore } from 'firebase-admin/firestore';
import { getFirebaseAdmin } from '@/lib/server/firebase-admin';

// Otorisasi staf toko F&B (admin/kasir/dapur toko itu atau
// superadmin) untuk aksi operasional seperti cek pembayaran QRIS
// katalog. Toko lain selalu ditolak.

export interface StoreStaffContext {
  uid: string;
  role: string;
  db: Firestore;
}

export async function requireStoreStaff(
  req: Request,
  storeId: string,
): Promise<{ ok: true; ctx: StoreStaffContext } | { ok: false; status: number; error: string }> {
  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Sesi tidak valid, silakan login lagi.' };
  }
  if (!storeId) return { ok: false, status: 400, error: 'storeId diperlukan.' };
  const { auth, db } = getFirebaseAdmin();
  let uid: string;
  let roleClaim: unknown;
  try {
    const decoded = await auth.verifyIdToken(authorization.split('Bearer ')[1]);
    uid = decoded.uid;
    roleClaim = (decoded as Record<string, unknown>).role;
  } catch {
    return { ok: false, status: 401, error: 'Sesi tidak valid, silakan login lagi.' };
  }
  const [userDoc, storeDoc] = await Promise.all([
    db.collection('users').doc(uid).get(),
    db.collection('stores').doc(storeId).get(),
  ]);
  if (!storeDoc.exists) return { ok: false, status: 404, error: 'Toko tidak ditemukan.' };
  const store = storeDoc.data() ?? {};
  if (store.storeType && store.storeType !== 'fnb') {
    return { ok: false, status: 403, error: 'Toko ini bukan toko Chika POS F&B.' };
  }
  const user = userDoc.data() ?? {};
  const isSuperadmin = roleClaim === 'superadmin' || user.role === 'superadmin';
  const isMember =
    (Array.isArray(store.adminUids) && store.adminUids.includes(uid)) ||
    user.storeId === storeId;
  if (!isSuperadmin && (!userDoc.exists || user.status !== 'active' || !isMember)) {
    return { ok: false, status: 403, error: 'Anda bukan staf toko ini.' };
  }
  return { ok: true, ctx: { uid, role: String(user.role || ''), db } };
}
