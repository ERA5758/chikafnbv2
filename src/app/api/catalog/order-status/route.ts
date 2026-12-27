import { NextRequest, NextResponse } from 'next/server';
import { createHash, timingSafeEqual } from 'node:crypto';
import { getFirebaseAdmin } from '@/lib/server/firebase-admin';
import { checkCatalogQrisPayment } from '@/lib/server/catalog-qris';
import {
  catalogQrisStatusLabel,
  publicCatalogQris,
} from '@/lib/catalog-qris-core';
import { pushToStore } from '@/lib/server/web-push';

// Status pesanan katalog untuk pembeli (token acak saat pesanan
// dibuat; server hanya menyimpan hash). Polling ini sekaligus
// deteksi otomatis pembayaran QRIS MiraHub (throttle 15 detik),
// melengkapi webhook yang hanya tersedia di paket tertentu.
export async function POST(req: NextRequest) {
  const { db } = getFirebaseAdmin();
  try {
    const payload = await req.json().catch(() => null);
    const storeId = typeof payload?.storeId === 'string' ? payload.storeId.trim() : '';
    const tableId = typeof payload?.tableId === 'string' ? payload.tableId.trim() : '';
    const token = typeof payload?.token === 'string' ? payload.token : '';
    if (!storeId || !tableId || !token) {
      return NextResponse.json({ error: 'Pesanan tidak ditemukan.' }, { status: 404 });
    }
    const ref = db.collection('stores').doc(storeId).collection('tables').doc(tableId);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: 'Pesanan tidak ditemukan.' }, { status: 404 });
    }
    const table = snap.data() ?? {};
    const order = table.currentOrder ?? null;
    const expected = Buffer.from(String(order?.statusTokenHash || ''), 'hex');
    const actual = Buffer.from(createHash('sha256').update(token).digest('hex'), 'hex');
    if (!order || expected.length === 0 || expected.length !== actual.length
      || !timingSafeEqual(expected, actual)) {
      return NextResponse.json({ error: 'Pesanan tidak ditemukan.' }, { status: 404 });
    }

    let current = order;
    if (order.catalogQris?.source === 'mirahub' && order.catalogQris.status === 'pending') {
      const checked = await checkCatalogQrisPayment(db, {
        storeId,
        tableId,
        detectedVia: 'auto-check',
      }).catch(() => null);
      if (checked?.applied) {
        await pushToStore(db, storeId, {
          title: 'Pembayaran QRIS katalog lunas',
          body: `${order.customer?.name || 'Pelanggan'} \u2022 Rp ${Number(order.totalAmount || 0).toLocaleString('id-ID')} (${table.name || 'katalog'}) terdeteksi otomatis.`,
          url: '/dashboard',
          tag: `order-paid-${tableId}`,
        }).catch(() => undefined);
      }
      if (checked && !checked.throttled) {
        const fresh = await ref.get();
        if (fresh.exists) current = fresh.data()?.currentOrder ?? current;
      }
    }

    return NextResponse.json({
      tableId,
      tableName: table.name || null,
      status: table.status || null,
      paymentMethod: current.paymentMethod || null,
      totalAmount: current.totalAmount,
      paidAt: current.paidAt || null,
      catalogQris: publicCatalogQris(current.catalogQris),
      paymentStatusLabel: catalogQrisStatusLabel(current.catalogQris),
    });
  } catch (error) {
    console.error('Error checking catalog order status:', error);
    return NextResponse.json({ error: 'Gagal memeriksa status pesanan.' }, { status: 500 });
  }
}
