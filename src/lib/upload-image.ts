import { getAuth } from 'firebase/auth';

// Upload gambar ke Cloudflare R2 lewat presigned URL dari server.
// Gambar dikompres dulu di perangkat (maks 1200px, WebP) supaya hemat
// kuota gratis R2 dan katalog cepat dibuka pelanggan.
// Bila R2 belum dikonfigurasi di server, melempar R2_NOT_CONFIGURED dan
// pemanggil jatuh kembali ke Firebase Storage seperti sebelumnya.

export const R2_NOT_CONFIGURED = 'R2_NOT_CONFIGURED';

export type UploadKind = 'products' | 'qris-images' | 'top-up-proofs';

async function compressImage(file: File): Promise<{ blob: Blob; contentType: string }> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') {
    return { blob: file, contentType: file.type };
  }
  try {
    const bitmap = await createImageBitmap(file);
    const maxSide = 1200;
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size < 300 * 1024) {
      return { blob: file, contentType: file.type };
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return { blob: file, contentType: file.type };
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', 0.82),
    );
    if (!blob) return { blob: file, contentType: file.type };
    return { blob, contentType: 'image/webp' };
  } catch {
    return { blob: file, contentType: file.type };
  }
}

/**
 * Mengembalikan URL publik untuk kind publik, atau `r2://<key>` untuk
 * bukti top-up privat.
 */
export async function uploadImageToR2(file: File, kind: UploadKind): Promise<string> {
  const user = getAuth().currentUser;
  if (!user) throw new Error('Belum login');
  const idToken = await user.getIdToken();
  const { blob, contentType } = await compressImage(file);

  const res = await fetch('/api/upload/presign', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ kind, contentType, size: blob.size }),
  });
  if (res.status === 501) throw new Error(R2_NOT_CONFIGURED);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'Gagal meminta izin upload');

  const put = await fetch(data.uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body: blob,
  });
  if (!put.ok) throw new Error(`Upload ke R2 gagal (${put.status})`);

  return data.publicUrl || `r2://${data.key}`;
}
