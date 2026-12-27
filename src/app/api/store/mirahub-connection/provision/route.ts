import { NextRequest, NextResponse } from 'next/server';
import { requireStoreAdmin } from '@/lib/server/store-admin-auth';
import {
  ensureHubProvisioning, publicProvisioningConnection,
} from '@/lib/server/provisioning';

// Provisioning ulang EKSPISIT oleh admin toko (tombol "Hubungkan
// ulang MiraHub" di Pengaturan -> Koneksi MiraHub): menyambung toko
// yang belum terhubung/hilang koneksinya, memindahkan koneksi manual
// ke otomatis (dengan konfirmasi UI: kredensial manual lama berhenti
// berlaku), atau menyinkronkan ulang kuota yang tertunda.
// Idempotent per toko (tenant MiraHub yang sama, tidak dobel),
// kredensial dirotasi + disimpan server-side, kuota mengikuti paket,
// tanpa tempel API key manual. confirm:true wajib agar tidak ada
// pindah/rotasi diam-diam. Hanya admin toko pemilik storeId yang
// bisa memanggilnya (requireStoreAdmin); secret provisioning tetap
// di env server dan tidak pernah dikembalikan ke klien.

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const storeId = String(body.storeId || '');
  const auth = await requireStoreAdmin(req, storeId);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (body.confirm !== true) {
    return NextResponse.json(
      {
        error: 'Konfirmasi diperlukan: hubungkan ulang membuat kredensial '
          + 'MiraHub baru dan kredensial lama berhenti berlaku.',
      },
      { status: 400 },
    );
  }
  const result = await ensureHubProvisioning(storeId, { explicit: true });
  const success = result.status === 'provisioned' || result.status === 'already';
  const fallbackMessage = {
    provisioned: 'Koneksi MiraHub terhubung ulang mengikuti paket Chika POS.',
    already: 'Koneksi MiraHub sudah terhubung dan kuota sudah mengikuti '
      + 'paket; tidak ada perubahan.',
    manual: 'Koneksi manual masih dipakai dan tidak diubah. '
      + 'Konfirmasi hubungkan ulang untuk pindah ke otomatis.',
    unavailable: 'Provisioning otomatis belum aktif. Pakai cara manual '
      + 'di bawah: tempel API key + webhook secret dari dashboard MiraHub.',
    failed: 'Hubungkan ulang MiraHub gagal. Koneksi yang sudah ada tidak '
      + 'diubah; coba lagi beberapa saat, atau pakai cara manual di bawah.',
    skipped: 'Hubungkan ulang belum bisa: data toko/email owner belum '
      + 'lengkap. Periksa email owner toko, lalu coba lagi.',
  }[result.status];
  return NextResponse.json({
    success,
    provisioningStatus: result.status,
    message: result.message || fallbackMessage,
    connection: publicProvisioningConnection(result.connection, {
      ownerEmail: result.ownerEmail,
      provisioningMessage: result.message,
    }),
  });
}
