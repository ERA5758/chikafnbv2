import { NextRequest, NextResponse } from 'next/server';
import { requireStoreAdmin } from '@/lib/server/store-admin-auth';
import { validateManualConnectionInput } from '@/lib/provisioning-core';
import {
  deleteHubConnection, ensureHubProvisioning, getHubConnection,
  publicProvisioningConnection, saveManualHubConnection,
} from '@/lib/server/provisioning';
import { getLastStoreWhatsappStatus } from '@/lib/server/store-whatsapp';

// Koneksi MiraHub toko (admin toko). API key + webhook secret
// disimpan terenkripsi di server dan TIDAK PERNAH dikembalikan ke
// klien — hanya status + 4 karakter terakhir API key.
//
// GET juga pemicu provisioning otomatis: toko yang belum terhubung
// dihubungkan mengikuti paketnya (trial/paket aktif/habis), dan
// kuota koneksi otomatis disinkronkan bila paket berubah/trial
// habis. Koneksi manual existing tidak pernah ditimpa dari GET ini;
// pindah ke otomatis hanya lewat POST .../provision yang eksplisit
// berperingatan. Env provisioning kosong/gagal = pesan jujur +
// fallback manual, bukan error halaman.

export async function GET(req: NextRequest) {
  const storeId = new URL(req.url).searchParams.get('storeId') || '';
  const auth = await requireStoreAdmin(req, storeId);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const result = await ensureHubProvisioning(storeId).catch(() => null);
  const conn = result
    ? result.connection
    : await getHubConnection(auth.ctx.db, storeId).catch(() => null);
  // Status notifikasi WhatsApp otomatis terakhir (pesanan siap,
  // top-up, ringkasan harian dari nomor toko): gagal belum
  // terhubung/pairing terlihat jelas di kartu ini, bukan diam.
  const lastWhatsappNotification = await getLastStoreWhatsappStatus(
    auth.ctx.db, storeId,
  ).catch(() => null);
  return NextResponse.json({
    success: true,
    provisioningStatus: result?.status || 'failed',
    lastWhatsappNotification,
    connection: publicProvisioningConnection(conn, {
      ownerEmail: result?.ownerEmail || '',
      provisioningMessage: result?.message || '',
    }),
  });
}

export async function PUT(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const storeId = String(body.storeId || '');
  const auth = await requireStoreAdmin(req, storeId);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const parsed = validateManualConnectionInput(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  try {
    const conn = await saveManualHubConnection(
      auth.ctx.db, storeId, parsed.value.apiKey, parsed.value.webhookSecret,
    );
    return NextResponse.json({
      success: true,
      connection: publicProvisioningConnection(conn, { ownerEmail: '' }),
    });
  } catch (error) {
    console.error('Save manual MiraHub connection error:', error);
    return NextResponse.json(
      { error: 'Koneksi manual gagal disimpan. Coba lagi sebentar.' },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  const storeId = new URL(req.url).searchParams.get('storeId') || '';
  const auth = await requireStoreAdmin(req, storeId);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const existing = await getHubConnection(auth.ctx.db, storeId).catch(() => null);
  if (existing?.source === 'provisioning') {
    // Koneksi otomatis dikelola mengikuti paket (termasuk kuota 0
    // saat masa habis); memutusnya diam-diam akan dibuat ulang oleh
    // pemicu berikutnya, jadi ditolak jujur.
    return NextResponse.json(
      { error: 'Koneksi otomatis mengikuti paket toko dan tidak bisa diputus dari sini. Pakai cara manual untuk menggantinya.' },
      { status: 400 },
    );
  }
  await deleteHubConnection(auth.ctx.db, storeId).catch(() => false);
  return NextResponse.json({
    success: true,
    connection: publicProvisioningConnection(null, { ownerEmail: '' }),
  });
}
