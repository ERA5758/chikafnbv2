import { NextRequest, NextResponse } from 'next/server';
import { getFirebaseAdmin } from '@/lib/server/firebase-admin';
import {
  HUB_CONNECTIONS_COLLECTION, getHubConnection, hubCredentials,
  verifyMiraHubSignature,
} from '@/lib/server/provisioning';
import { parseCatalogQrisExternalId } from '@/lib/catalog-qris-core';
import { applyCatalogQrisPaid } from '@/lib/server/catalog-qris';
import { pushToStore } from '@/lib/server/web-push';

// Webhook payment.paid dari MiraHub untuk aplikasi Chika POS F&B
// tenant. external_id chikafnb-{storeId}-kat-{tableId} hanya dipakai
// MENEMUKAN toko pemilik secret; isi body tidak dipercaya sebelum
// tanda tangan HMAC (X-MiraHub-Signature: sha256=...) valid.
// Pesanan katalog diterapkan lunas transaksional + idempotent per
// invoice (webhook berulang = already, 200). Event sah lain dicatat
// tanda terimanya (lastWebhookAtMs) dan di-ack.

export async function POST(req: NextRequest) {
  const rawBody = await req.text().catch(() => '');
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Body webhook tidak dikenal.' }, { status: 400 });
  }
  if (body.event !== 'payment.paid' || body.status !== 'paid') {
    return NextResponse.json({ error: 'Body webhook tidak dikenal.' }, { status: 400 });
  }
  const externalId = String(body.external_id || '');
  const catalogRef = parseCatalogQrisExternalId(externalId);
  const genericMatch = /^chikafnb-([A-Za-z0-9]+)-/.exec(externalId);
  const storeId = catalogRef?.storeId || genericMatch?.[1] || '';
  if (!storeId) {
    return NextResponse.json({ error: 'Invoice tidak dikenal.' }, { status: 404 });
  }
  try {
    const { db } = getFirebaseAdmin();
    const conn = await getHubConnection(db, storeId);
    const creds = hubCredentials(conn);
    const signature = req.headers.get('x-mirahub-signature');
    if (!creds || !verifyMiraHubSignature(creds.webhookSecret, rawBody, signature)) {
      return NextResponse.json(
        { error: 'Tanda tangan webhook tidak valid.' }, { status: 401 },
      );
    }
    await db.collection(HUB_CONNECTIONS_COLLECTION).doc(storeId).set(
      { lastWebhookAtMs: Date.now(), updatedAtMs: Date.now() },
      { merge: true },
    );

    if (!catalogRef) {
      return NextResponse.json({ ok: true, received: true });
    }
    const invoiceId = String(body.invoice_id || '');
    const amount = Number(body.amount);
    const amountPayable = Number(body.amount_payable);
    if (!invoiceId || !Number.isFinite(amount) || !Number.isFinite(amountPayable)) {
      return NextResponse.json({ error: 'Body webhook tidak lengkap.' }, { status: 400 });
    }
    const applied = await applyCatalogQrisPaid(db, {
      storeId,
      tableId: catalogRef.orderId,
      invoiceId,
      amount,
      uniqueCode: Math.max(0, Number(body.unique_code) || 0),
      amountPayable,
      paidAtMs: body.paid_at ? Date.parse(String(body.paid_at)) || Date.now() : Date.now(),
      detectedVia: 'webhook',
      knownInfo: {
        source: 'mirahub',
        status: 'pending',
        invoiceId,
        externalId,
        amount,
        uniqueCode: Math.max(0, Number(body.unique_code) || 0),
        amountPayable,
      },
    });
    if (applied.notFound) {
      return NextResponse.json({ error: 'Pesanan tidak ditemukan.' }, { status: 404 });
    }
    if (applied.mismatch) {
      return NextResponse.json(
        { error: 'Nominal/invoice webhook tidak cocok dengan pesanan; tidak ditandai lunas.' },
        { status: 400 },
      );
    }
    if (applied.applied) {
      const snap = await db.collection('stores').doc(storeId)
        .collection('tables').doc(catalogRef.orderId).get();
      const table = snap.data() ?? {};
      const order = table.currentOrder ?? {};
      await pushToStore(db, storeId, {
        title: 'Pembayaran QRIS katalog lunas',
        body: `${order.customer?.name || 'Pelanggan'} \u2022 Rp ${Number(order.totalAmount || 0).toLocaleString('id-ID')} (${table.name || 'katalog'}) terdeteksi otomatis.`,
        url: '/dashboard',
        tag: `order-paid-${catalogRef.orderId}`,
      }).catch(() => undefined);
    }
    return NextResponse.json({
      ok: true,
      status: 'paid',
      applied: applied.applied,
      already: applied.already,
    });
  } catch (error) {
    console.error('Webhook MiraHub gagal diproses:', error);
    return NextResponse.json(
      { error: 'Webhook gagal diproses.' }, { status: 500 },
    );
  }
}
