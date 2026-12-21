'use client';

import { doc, getDoc } from 'firebase/firestore';
import { db } from './firebase';

// Payload QRIS statis milik platform (appSettings/qrisConfig), diatur
// superadmin. Dipakai dialog top-up untuk QR dinamis nominal unik.
// Payload ini memang tercetak publik di QR merchant platform.
export type PlatformQrisSettings = {
  payload: string;
  merchantName: string;
};

export async function getPlatformQrisSettings(): Promise<PlatformQrisSettings | null> {
  try {
    const snap = await getDoc(doc(db, 'appSettings', 'qrisConfig'));
    const payload = snap.data()?.payload;
    if (!payload) return null;
    return { payload, merchantName: snap.data()?.merchantName || '' };
  } catch (error) {
    console.error('Gagal memuat pengaturan QRIS platform:', error);
    return null;
  }
}
