import { NextRequest, NextResponse } from 'next/server';
import { requireStoreStaff } from '@/lib/server/store-staff-auth';
import { checkCatalogQrisPayment } from '@/lib/server/catalog-qris';
import {
  catalogQrisStatusLabel,
  publicCatalogQris,
} from '@/lib/catalog-qris-core';
import { pushToStore } from '@/lib/server/web-push';

// Tombol "Cek pembayaran" staf + cek otomatis daftar meja:
// memeriksa ulang invoice MiraHub pesanan katalog toko pemanggil.
// Staf toko lain ditolak; idempotent, tidak dobel lunas.
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const storeId = typeof body?.storeId === 'string' ? body.storeId.trim() : '';
    const tableId = typeof body?.tableId === 'string' ? body.tableId.trim() : '';
    const mode = body?.mode === 'auto' ? 'auto-check' : 'manual-check';
    if (!storeId || !tableId) {
      return NextResponse.json({ error: 'Data pesanan tidak lengkap.' }, { status: 400 });
    }
    const auth = await requireStoreStaff(req, storeId);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
    const { db } = auth.ctx;
    const result = await checkCatalogQrisPayment(db, {
      storeId,
      tableId,
      detectedVia: mode,
    });
    if (result.status === 'none') {
      return NextResponse.json({ error: result.message }, { status: 404 });
    }
    if (result.applied) {
      const snap = await db.collection('stores').doc(storeId)
        .collection('tables').doc(tableId).get();
      const table = snap.data() ?? {};
      const order = table.currentOrder ?? {};
      await pushToStore(db, storeId, {
        title: 'Pembayaran QRIS katalog lunas',
        body: `${order.customer?.name || 'Pelanggan'} \u2022 Rp ${Number(order.totalAmount || 0).toLocaleString('id-ID')} (${table.name || 'katalog'}) terdeteksi ${mode === 'manual-check' ? 'cek manual' : 'otomatis'}.`,
        url: '/dashboard',
        tag: `order-paid-${tableId}`,
      }).catch(() => undefined);
    }
    return NextResponse.json({
      ok: true,
      status: result.status,
      applied: result.applied,
      already: result.already,
      throttled: result.throttled,
      message: result.message,
      catalogQris: publicCatalogQris(result.info),
      paymentStatusLabel: catalogQrisStatusLabel(result.info),
    });
  } catch (error) {
    console.error('Error checking catalog payment:', error);
    return NextResponse.json({ error: 'Gagal memeriksa pembayaran. Coba lagi.' }, { status: 500 });
  }
}
