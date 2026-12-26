import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getFirebaseAdmin } from '@/lib/server/firebase-admin';
import {
  loadFollowUpActorContext,
  requireFollowUpAuth,
} from '@/lib/server/follow-up-context';
import {
  checkFollowUpRateLimit,
  recordFollowUpUsage,
} from '@/lib/server/follow-up-usage';
import {
  getHubConnection,
  hubCredentials,
  mirahubBaseUrl,
} from '@/lib/server/provisioning';
import {
  MIRAHUB_SEND_WHATSAPP_URL,
  followUpIdempotencyKey,
  isFollowUpConsentCurrent,
  followUpStatusMessage,
  mapMiraHubSendStatus,
  type FollowUpSendStatus,
} from '@/lib/order-follow-up-core';

// Follow Up Pesanan Cerdas — kirim WhatsApp pesanan siap
// (26 Des 2026).
//
// Pengirim BUKAN nomor pusat platform dan bukan device gateway
// bersama: pesan dikirim server-side lewat API MiraHub memakai
// kredensial koneksi MiraHub toko itu sendiri (provisioning
// otomatis mengikuti paket / manual, API key hanya di server),
// jadi pengirimnya nomor WhatsApp tenant toko yang terhubung
// (pairing) di MiraHub. Nomor pelanggan diambil server dari
// data transaksi/pelanggan toko, tidak dipercaya dari klien.
// Kuota WhatsApp ditegakkan MiraHub mengikuti paket; di sini
// kuota lokal TIDAK dipotong lagi agar tidak dobel, pemakaian
// hanya dicatat agregat per toko. Rincian kuota/harga internal
// tidak ditampilkan ke tenant.
//
// Bila koneksi MiraHub toko belum ada/belum pairing, respons
// status jelas + tautan dashboard MiraHub; tidak ada pengiriman
// cadangan dari nomor mana pun. Operator tetap bisa wa.me
// manual dari perangkatnya (tombol berlabel manual di dialog).
//
// Idempoten per toko+transaksi+jenis: catatan server-only
// orderFollowUpSends (root, default deny di rules) diklaim
// dalam transaksi Firestore dan kunci yang sama diteruskan ke
// MiraHub, jadi klik dobel/retry tidak mengirim dua kali.

const SENDS_COLLECTION = 'orderFollowUpSends';
const STALE_SENDING_MS = 5 * 60_000;

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status });
}

function statusBody(status: FollowUpSendStatus, extra: Record<string, unknown> = {}) {
  return {
    ok: status === 'sent' || status === 'already_sent',
    status,
    message: followUpStatusMessage(status),
    miraHubUrl: mirahubBaseUrl(),
    ...extra,
  };
}

function sendDocId(idempotencyKey: string): string {
  return createHash('sha256').update(idempotencyKey).digest('hex');
}

// Status koneksi/pengiriman + persetujuan untuk dialog, tanpa
// mengirim apa pun.
export async function GET(request: NextRequest) {
  const authResult = await requireFollowUpAuth(request);
  if (!authResult.ok) {
    return json({ error: authResult.error }, authResult.status);
  }
  const storeId = request.nextUrl.searchParams.get('storeId') || '';
  const transactionId = request.nextUrl.searchParams.get('transactionId') || '';
  if (!storeId || !transactionId) {
    return json({ error: 'storeId dan transactionId wajib diisi.' }, 400);
  }
  try {
    const { db } = getFirebaseAdmin();
    const loaded = await loadFollowUpActorContext(
      db, authResult.uid, authResult.roleClaim, storeId, transactionId,
    );
    if (!loaded.ok) return json({ error: loaded.error }, loaded.status);
    const { store, customerPhone } = loaded.ctx;
    const idempotencyKey = followUpIdempotencyKey({ storeId, transactionId });
    const [connection, sendSnap] = await Promise.all([
      getHubConnection(db, storeId).catch(() => null),
      db.collection(SENDS_COLLECTION).doc(sendDocId(idempotencyKey)).get(),
    ]);
    const connected = Boolean(connection && hubCredentials(connection));
    const alreadySent = sendSnap.exists && sendSnap.data()?.state === 'sent';
    return json({
      ok: true,
      connected,
      alreadySent,
      hasCustomerPhone: Boolean(customerPhone),
      // Persetujuan tarif sekarang saja; tarif lama = belum
      // aktif di modal sampai disetujui ulang di Pengaturan.
      followUpCerdasEnabled: isFollowUpConsentCurrent(store),
      pradanaTokenBalance:
        typeof store.pradanaTokenBalance === 'number' ? store.pradanaTokenBalance : 0,
      miraHubUrl: mirahubBaseUrl(),
      message: alreadySent
        ? followUpStatusMessage('already_sent')
        : !customerPhone
          ? followUpStatusMessage('no_phone')
          : !connected
            ? followUpStatusMessage('not_connected')
            : 'WhatsApp akan dikirim dari nomor WhatsApp toko yang terhubung di MiraHub.',
    });
  } catch (error) {
    console.error('Gagal membaca status follow up WhatsApp:', error);
    return json({ error: 'Gagal membaca status follow up WhatsApp.' }, 500);
  }
}

export async function POST(request: NextRequest) {
  const authResult = await requireFollowUpAuth(request);
  if (!authResult.ok) {
    return json({ error: authResult.error }, authResult.status);
  }
  const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const storeId = typeof payload?.storeId === 'string' ? payload.storeId.trim() : '';
  const transactionId =
    typeof payload?.transactionId === 'string' ? payload.transactionId.trim() : '';
  const message = typeof payload?.message === 'string' ? payload.message.trim() : '';
  if (!storeId || !transactionId || !message || message.length > 4096) {
    return json({ error: 'Data follow up tidak lengkap.' }, 400);
  }
  const rate = checkFollowUpRateLimit('whatsapp', authResult.uid);
  if (!rate.allowed) {
    return json(
      { error: `Terlalu banyak permintaan WhatsApp. Coba lagi dalam ${rate.retryAfterSeconds} detik.` },
      429,
    );
  }

  try {
    const { db } = getFirebaseAdmin();
    const loaded = await loadFollowUpActorContext(
      db, authResult.uid, authResult.roleClaim, storeId, transactionId,
    );
    if (!loaded.ok) return json({ error: loaded.error }, loaded.status);
    const { customerPhone } = loaded.ctx;

    if (!customerPhone) {
      return json(statusBody('no_phone'), 422);
    }

    const connection = await getHubConnection(db, storeId).catch(() => null);
    const credentials = connection ? hubCredentials(connection) : null;
    if (!credentials) {
      // Belum terhubung: jangan kirim dari nomor pusat/gateway.
      return json(statusBody('not_connected'), 409);
    }

    const idempotencyKey = followUpIdempotencyKey({ storeId, transactionId });
    const sendRef = db.collection(SENDS_COLLECTION).doc(sendDocId(idempotencyKey));

    // Klaim idempotensi lokal sebelum memanggil MiraHub.
    const claim = await db.runTransaction(async (tx) => {
      const snap = await tx.get(sendRef);
      const now = Date.now();
      if (snap.exists) {
        const data = snap.data() as Record<string, unknown>;
        if (data.state === 'sent') return 'already_sent' as const;
        if (
          data.state === 'sending' &&
          now - Number(data.updatedAtMs || 0) < STALE_SENDING_MS
        ) {
          return 'in_progress' as const;
        }
        // Gagal pasti / klaim basi: boleh coba lagi dengan kunci
        // idempotensi yang sama; MiraHub menjaga duplikat di sisinya.
      }
      tx.set(
        sendRef,
        {
          storeId,
          transactionId,
          kind: 'order_follow_up',
          state: 'sending',
          attempts: (snap.exists ? Number(snap.data()?.attempts || 0) : 0) + 1,
          updatedAtMs: now,
          createdAtMs: snap.exists ? Number(snap.data()?.createdAtMs || now) : now,
        },
        { merge: true },
      );
      return 'proceed' as const;
    });
    if (claim === 'already_sent') {
      return json(statusBody('already_sent'));
    }
    if (claim === 'in_progress') {
      return json(
        { ...statusBody('error'), message: 'Follow up sedang dikirim, tunggu sebentar.' },
        409,
      );
    }

    let hubStatus: FollowUpSendStatus = 'error';
    let duplicate = false;
    try {
      const response = await fetch(MIRAHUB_SEND_WHATSAPP_URL, {
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${credentials.apiKey}`,
        },
        body: JSON.stringify({
          to: customerPhone,
          message,
          idempotencyKey,
          kind: 'order_follow_up',
        }),
      });
      const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      hubStatus = mapMiraHubSendStatus(body?.status);
      duplicate = body?.duplicate === true;
      if (hubStatus === 'sent' && body?.ok !== true) hubStatus = 'error';
    } catch (error) {
      console.error('Gagal menghubungi MiraHub untuk follow up WhatsApp:', error);
      hubStatus = 'error';
    }

    await sendRef.set(
      {
        state: hubStatus === 'sent' ? 'sent' : 'failed',
        lastStatus: hubStatus,
        updatedAtMs: Date.now(),
        ...(hubStatus === 'sent' ? { sentAtMs: Date.now() } : {}),
      },
      { merge: true },
    );
    if (hubStatus === 'sent' && !duplicate) {
      await recordFollowUpUsage(db, storeId, 'whatsapp', message.length);
    }

    const httpStatus =
      hubStatus === 'sent'
        ? 200
        : hubStatus === 'not_paired'
          ? 409
          : hubStatus === 'quota_exceeded'
            ? 429
            : hubStatus === 'invalid_number'
              ? 422
              : hubStatus === 'unauthorized'
                ? 401
                : 502;
    return json(
      statusBody(duplicate && hubStatus === 'sent' ? 'already_sent' : hubStatus),
      httpStatus,
    );
  } catch (error) {
    console.error('Gagal mengirim follow up WhatsApp:', error);
    return json({ error: 'Gagal mengirim follow up WhatsApp.' }, 500);
  }
}
