import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getFirebaseAdmin } from '@/lib/server/firebase-admin';
import { getR2Config, presignR2Url, r2PublicUrl } from '@/lib/server/r2';

// Upload gambar lewat server ke Cloudflare R2. Melewati server supaya
// browser tidak perlu CORS ke bucket R2. Gambar sudah dikompres di
// perangkat (WebP maks 800px; bukti top-up maks 1200px), jadi ukurannya kecil.
// Body: file mentah. Header: x-upload-kind, Content-Type gambar.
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

  const kind = req.headers.get('x-upload-kind') as keyof typeof KINDS;
  const contentType = (req.headers.get('content-type') || '').split(';')[0].trim();
  if (!KINDS[kind]) {
    return NextResponse.json({ error: 'Jenis upload tidak dikenal' }, { status: 400 });
  }
  if (!EXT_BY_TYPE[contentType]) {
    return NextResponse.json({ error: 'Hanya gambar WebP/JPEG/PNG' }, { status: 400 });
  }

  const body = Buffer.from(await req.arrayBuffer());
  if (!body.length || body.length > 5 * 1024 * 1024) {
    return NextResponse.json({ error: 'Ukuran gambar maks 5 MB' }, { status: 400 });
  }

  const key = `${kind}/${user.storeId}/${Date.now()}-${crypto.randomUUID()}.${EXT_BY_TYPE[contentType]}`;
  const put = await fetch(presignR2Url(cfg, 'PUT', key, 300), {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body,
  });
  if (!put.ok) {
    const detail = (await put.text().catch(() => '')).slice(0, 200);
    console.error('R2 PUT gagal', put.status, detail);
    return NextResponse.json(
      { error: `Upload ke R2 ditolak (${put.status}). Periksa token/bucket R2.` },
      { status: 502 },
    );
  }

  return NextResponse.json({
    key,
    publicUrl: KINDS[kind].public ? r2PublicUrl(cfg, key) : null,
  });
}
