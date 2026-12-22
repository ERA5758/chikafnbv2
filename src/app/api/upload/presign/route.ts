import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getFirebaseAdmin } from '@/lib/server/firebase-admin';
import { getR2Config, presignR2Url, r2PublicUrl } from '@/lib/server/r2';

// Minta presigned URL untuk upload gambar langsung ke Cloudflare R2.
// Kunci objek selalu di bawah folder toko pengguna yang login, jadi
// tenant tidak bisa menulis ke folder toko lain.
// kind 'top-up-proofs' bersifat privat: yang dikembalikan hanya kuncinya
// (disimpan sebagai r2://<key>), dibaca superadmin lewat URL bertanda tangan.
const KINDS = {
  products: { public: true },
  'qris-images': { public: true },
  'top-up-proofs': { public: false },
} as const;

const EXT_BY_TYPE: Record<string, string> = {
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

export async function POST(req: NextRequest) {
  const cfg = getR2Config();
  if (!cfg) {
    return NextResponse.json(
      { error: 'r2-not-configured', message: 'Cloudflare R2 belum dikonfigurasi.' },
      { status: 501 },
    );
  }

  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { auth, db } = getFirebaseAdmin();
  let uid: string;
  try {
    uid = (await auth.verifyIdToken(authorization.split('Bearer ')[1])).uid;
  } catch {
    return NextResponse.json({ error: 'Token tidak valid' }, { status: 401 });
  }

  const userDoc = await db.collection('users').doc(uid).get();
  const user = userDoc.data();
  if (!userDoc.exists || user?.status !== 'active' || !user?.storeId) {
    return NextResponse.json({ error: 'Akun toko tidak aktif' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const kind = body?.kind as keyof typeof KINDS;
  const contentType = String(body?.contentType || '');
  const size = Number(body?.size || 0);
  if (!KINDS[kind]) {
    return NextResponse.json({ error: 'Jenis upload tidak dikenal' }, { status: 400 });
  }
  if (!EXT_BY_TYPE[contentType]) {
    return NextResponse.json({ error: 'Hanya gambar WebP/JPEG/PNG' }, { status: 400 });
  }
  if (!size || size > 5 * 1024 * 1024) {
    return NextResponse.json({ error: 'Ukuran gambar maks 5 MB' }, { status: 400 });
  }

  const key = `${kind}/${user.storeId}/${Date.now()}-${crypto.randomUUID()}.${EXT_BY_TYPE[contentType]}`;
  return NextResponse.json({
    uploadUrl: presignR2Url(cfg, 'PUT', key, 600),
    key,
    publicUrl: KINDS[kind].public ? r2PublicUrl(cfg, key) : null,
  });
}
