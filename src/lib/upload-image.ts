import { getAuth } from 'firebase/auth';

// Upload gambar ke Cloudflare R2 lewat server (tanpa CORS bucket).
// Gambar dikompres dulu di perangkat supaya hemat kuota R2, katalog
// cepat dibuka pelanggan, dan tidak perlu Vercel Image Optimization
// (next.config images.unoptimized): foto produk & QRIS maks 800px sisi
// terpanjang, bukti top-up maks 1200px. PNG foto produk dikonversi ke
// WebP; QRIS WebP kualitas 0,95 supaya tetap bisa dipindai.
// Bila R2 belum dikonfigurasi di server, melempar R2_NOT_CONFIGURED dan
// pemanggil jatuh kembali ke Firebase Storage seperti sebelumnya —
// jalur fallback itu wajib memakai prepareImageForUpload yang sama
// supaya batas dimensinya tidak terlewati.

export const R2_NOT_CONFIGURED = 'R2_NOT_CONFIGURED';

export type UploadKind = 'products' | 'qris-images' | 'top-up-proofs';

const LIMITS: Record<UploadKind, { maxSide: number; quality: number }> = {
  products: { maxSide: 800, quality: 0.82 },
  'qris-images': { maxSide: 800, quality: 0.95 },
  'top-up-proofs': { maxSide: 1200, quality: 0.82 },
};

/**
 * Resize + kompres gambar di perangkat sesuai jenis upload.
 * Mengembalikan blob siap unggah beserta content type-nya.
 */
export async function prepareImageForUpload(
  file: File,
  kind: UploadKind,
): Promise<{ blob: Blob; contentType: string }> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') {
    return { blob: file, contentType: file.type };
  }
  const { maxSide, quality } = LIMITS[kind];
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    // Sudah dalam batas dan formatnya ringan: pakai apa adanya.
    // PNG produk/QRIS tetap dikonversi ke WebP walau kecil.
    if (
      scale === 1 &&
      file.size < 300 * 1024 &&
      (file.type === 'image/webp' || kind === 'top-up-proofs')
    ) {
      return { blob: file, contentType: file.type };
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return { blob: file, contentType: file.type };
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', quality),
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
  const { blob, contentType } = await prepareImageForUpload(file, kind);

  const res = await fetch('/api/upload', {
    method: 'POST',
    headers: {
      'Content-Type': contentType,
      'x-upload-kind': kind,
      Authorization: `Bearer ${idToken}`,
    },
    body: blob,
  });
  if (res.status === 501) throw new Error(R2_NOT_CONFIGURED);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'Upload gambar gagal');

  return data.publicUrl || `r2://${data.key}`;
}
