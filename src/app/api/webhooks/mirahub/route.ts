import { NextRequest, NextResponse } from 'next/server';
import { getFirebaseAdmin } from '@/lib/server/firebase-admin';
import {
  HUB_CONNECTIONS_COLLECTION, getHubConnection, hubCredentials,
  verifyMiraHubSignature,
} from '@/lib/server/provisioning';

// Webhook payment.paid dari MiraHub untuk aplikasi Chika POS F&B
// tenant. Konvensi external_id invoice asal Chika:
// chikafnb-{storeId}-{...}; external_id hanya dipakai MENEMUKAN toko
// pemilik secret, isi body tidak dipercaya sebelum tanda tangan
// HMAC (X-MiraHub-Signature: sha256=...) valid.
// Pelunasan order kasir/katalog tenant lewat MiraHub belum dibangun:
// webhook terverifikasi hanya dicatat sebagai tanda terima
// (lastWebhookAtMs) dan di-ack, tanpa mengubah order/saldo apa pun.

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
  const match = /^chikafnb-([A-Za-z0-9_-]+)-/.exec(externalId);
  if (!match) {
    return NextResponse.json({ error: 'Invoice tidak dikenal.' }, { status: 404 });
  }
  const storeId = match[1];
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
    return NextResponse.json({ ok: true, received: true });
  } catch (error) {
    console.error('Webhook MiraHub gagal diproses:', error);
    return NextResponse.json(
      { error: 'Webhook gagal diproses.' }, { status: 500 },
    );
  }
}
