import { NextRequest, NextResponse } from 'next/server';
import { requireStoreAdmin } from '@/lib/server/store-admin-auth';
import {
  ensureHubProvisioning, publicProvisioningConnection,
} from '@/lib/server/provisioning';

// Provisioning/sinkron MiraHub EKSPISIT oleh admin toko:
// menghubungkan otomatis toko yang belum terhubung, memindahkan
// koneksi manual ke otomatis (dengan konfirmasi UI: kredensial
// manual lama berhenti berlaku), atau menyinkronkan ulang kuota
// yang tertunda. confirm:true wajib agar tidak ada pindah diam-diam.

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const storeId = String(body.storeId || '');
  const auth = await requireStoreAdmin(req, storeId);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  if (body.confirm !== true) {
    return NextResponse.json(
      {
        error: 'Konfirmasi diperlukan: provisioning membuat kredensial MiraHub '
          + 'baru dan kredensial lama berhenti berlaku.',
      },
      { status: 400 },
    );
  }
  const result = await ensureHubProvisioning(storeId, { explicit: true });
  return NextResponse.json({
    success: result.status === 'provisioned' || result.status === 'already',
    provisioningStatus: result.status,
    message: result.message
      || (result.status === 'provisioned'
        ? 'Koneksi MiraHub otomatis terhubung mengikuti paket Chika POS.'
        : ''),
    connection: publicProvisioningConnection(result.connection, {
      ownerEmail: result.ownerEmail,
      provisioningMessage: result.message,
    }),
  });
}
