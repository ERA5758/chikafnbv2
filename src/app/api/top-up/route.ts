
import { NextRequest, NextResponse } from 'next/server';
import { getFirebaseAdmin } from '@/lib/server/firebase-admin';
import { getWhatsappSettings } from '@/lib/server/whatsapp-settings';
import { sendWhatsappViaGateway } from '@/lib/server/whatsapp-gateway';
import { createHubInvoice, paymentHubConfig } from '@/lib/server/payment-hub';
import { sendStoreWhatsapp } from '@/lib/server/store-whatsapp';
import { writeTopUpRequestWithHistory } from '@/lib/server/topup-history';

async function internalSendWhatsapp(deviceId: string, target: string, message: string, isGroup: boolean = false) {
    try {
        await sendWhatsappViaGateway(deviceId, target, message, isGroup);
    } catch (error) {
        console.error("Failed to send WhatsApp message:", error);
    }
}

export async function POST(req: NextRequest) {
    const { auth, db } = getFirebaseAdmin();
    const authorization = req.headers.get('Authorization');
    if (!authorization?.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized: Missing or invalid token' }, { status: 401 });
    }
    const idToken = authorization.split('Bearer ')[1];
    
    try {
        const decodedToken = await auth.verifyIdToken(idToken);
        const { uid, name } = decodedToken;
        const { storeId, storeName, amount, tokensToAdd, uniqueCode, totalAmount, proofUrl, paymentMethod } = await req.json();
        const method = paymentMethod === 'qris' ? 'qris' : 'bank-transfer';
        if (!Number.isFinite(Number(amount)) || Number(amount) < 25000) {
            return NextResponse.json({ error: 'Top up minimal Rp25.000.' }, { status: 400 });
        }

        // QRIS dibuat dulu sebelum bayar (bukti opsional, verifikasi
        // otomatis dari mutasi GoPay); transfer bank wajib bukti.
        if (!storeId || !storeName || !amount || !tokensToAdd || !totalAmount || (method !== 'qris' && !proofUrl)) {
            return NextResponse.json({ error: 'Missing required top-up data.' }, { status: 400 });
        }


        // Isolasi antar-toko: pengajuan (dan notifikasi dari
        // nomor toko) hanya untuk toko milik pengaju sendiri.
        const requesterDoc = await db.collection('users').doc(uid).get();
        const requester = requesterDoc.exists ? requesterDoc.data() : null;
        const isSuperadmin =
            (decodedToken as Record<string, unknown>).role === 'superadmin'
            || requester?.role === 'superadmin';
        if (!isSuperadmin && requester?.storeId !== storeId) {
            const storeDoc = await db.collection('stores').doc(String(storeId)).get();
            const adminUids = storeDoc.exists ? storeDoc.data()?.adminUids : null;
            if (!Array.isArray(adminUids) || !adminUids.includes(uid)) {
                return NextResponse.json(
                    { error: 'Anda tidak berhak mengajukan top-up untuk toko lain.' },
                    { status: 403 },
                );
            }
        }

        // Jalur payment hub (bila env terisi): invoice QRIS
        // dibuat hub dengan nominal unik global, pelunasan lewat
        // webhook /api/payment-hub/webhook + polling status hub.
        // Env kosong = jalur lama di bawah persis seperti sebelumnya.
        const hubConfig = method === 'qris' ? paymentHubConfig() : null;
        if (hubConfig) {
            const requestRef = db.collection('topUpRequests').doc();
            let hubInvoice;
            try {
                hubInvoice = await createHubInvoice(hubConfig, {
                    externalId: requestRef.id,
                    amount: Math.round(Number(amount)),
                    description: `Top-up token Chika POS F&B — ${storeName}`,
                });
            } catch (hubError) {
                return NextResponse.json(
                    { error: `Payment hub tidak bisa membuat invoice QRIS: ${(hubError as Error).message}` },
                    { status: 502 },
                );
            }
            const hubRequestData = {
                storeId,
                storeName,
                userId: uid,
                userName: name || 'User',
                amount: Math.round(Number(amount)),
                tokensToAdd,
                uniqueCode: hubInvoice.unique_code,
                totalAmount: hubInvoice.amount_payable,
                proofUrl: null,
                paymentMethod: method,
                status: 'pending' as const,
                requestedAt: new Date().toISOString(),
                hubInvoiceId: hubInvoice.invoice_id,
                hubMerchantName: hubInvoice.merchant_name,
            };
            // Root + riwayat subkoleksi toko atomik (pengganti
            // sinkron Cloud Function onTopUpRequestCreate).
            await writeTopUpRequestWithHistory(db, requestRef.id, hubRequestData);
            (async () => {
                // Hanya grup admin platform (pengecualian nomor
                // pusat); owner melihat status pengajuan + QRIS
                // di dashboard.
                try {
                    const { deviceId, adminGroup } = await getWhatsappSettings("platform");
                    if (deviceId && adminGroup) {
                        internalSendWhatsapp(deviceId, adminGroup,
                            `*PENGAJUAN TOP UP BARU*\nToko: *${storeName}*\nAdmin: *${name}*\nJumlah: *Rp ${hubInvoice.amount_payable.toLocaleString('id-ID')}* (+${Number(tokensToAdd).toLocaleString('id-ID')} Token)\nMetode: *QRIS*\nStatus: *Pending*\n\nVerifikasi otomatis dari mutasi GoPay lewat payment hub.`,
                            true);
                    }
                } catch (whatsappError) {
                    console.error("Error sending top-up notifications:", whatsappError);
                }
            })();
            return NextResponse.json({
                success: true,
                requestId: requestRef.id,
                uniqueCode: hubInvoice.unique_code,
                totalAmount: hubInvoice.amount_payable,
                tokensToAdd,
                hubInvoiceId: hubInvoice.invoice_id,
                qrisPayload: hubInvoice.qris_payload,
                merchantName: hubInvoice.merchant_name,
            });
        }

        if (method === 'qris') {
            // Nominal unik tidak boleh bentrok dengan pengajuan QRIS
            // pending lain, supaya pencocokan mutasi tidak ambigu.
            const clash = await db.collection('topUpRequests')
                .where('status', '==', 'pending')
                .where('paymentMethod', '==', 'qris')
                .where('totalAmount', '==', totalAmount)
                .limit(1)
                .get();
            if (!clash.empty) {
                return NextResponse.json(
                    { error: 'Nominal unik sedang dipakai pengajuan lain. Coba lagi untuk kode unik baru.', code: 'unique-amount-clash' },
                    { status: 409 },
                );
            }
        }

        const newRequestData = {
            storeId,
            storeName,
            userId: uid,
            userName: name || 'User',
            amount,
            tokensToAdd,
            uniqueCode,
            totalAmount,
            proofUrl: proofUrl || null,
            paymentMethod: method,
            status: 'pending' as const,
            requestedAt: new Date().toISOString(),
        };

        // Root 'topUpRequests' + riwayat subkoleksi toko atomik
        // (pengganti sinkron Cloud Function onTopUpRequestCreate;
        // id sama, idempoten).
        const requestRef = db.collection('topUpRequests').doc();
        await writeTopUpRequestWithHistory(db, requestRef.id, newRequestData);
        console.info(`Top-up request submitted for store ${storeId} by user ${uid}`);

        const successResponse = NextResponse.json({ success: true, requestId: requestRef.id });

        // --- Notifikasi WhatsApp di latar belakang ---
        // Grup admin platform = pengecualian nomor pusat
        // (penerima internal platform, bukan tenant). Konfirmasi
        // ke owner pengaju dikirim dari nomor WhatsApp toko
        // sendiri lewat MiraHub; belum terhubung/pairing = tidak
        // dikirim dari nomor pusat, tidak potong kuota, status
        // gagal tercatat, dan pengajuan tetap terlihat di
        // dashboard/superadmin. Idempoten per pengajuan.
        (async () => {
            try {
                const { deviceId, adminGroup } = await getWhatsappSettings("platform");
                if (deviceId && adminGroup) {
                    const adminMessage = `*PENGAJUAN TOP UP BARU*\nToko: *${storeName}*\nAdmin: *${name}*\nJumlah: *Rp ${totalAmount.toLocaleString('id-ID')}* (+${tokensToAdd.toLocaleString('id-ID')} Token)\nMetode: *${method === 'qris' ? 'QRIS' : 'Transfer Bank'}*\nStatus: *Pending*\n\nMohon untuk segera diverifikasi melalui panel Superadmin.\n${proofUrl ? (String(proofUrl).startsWith('r2://') ? 'Bukti pembayaran: lihat di panel Superadmin.' : `Lihat bukti: ${proofUrl}`) : 'Verifikasi otomatis dari mutasi GoPay.'}`;
                    internalSendWhatsapp(deviceId, adminGroup, adminMessage, true);
                }
            } catch (whatsappError) {
                console.error("Error sending top-up admin notification:", whatsappError);
            }
            try {
                const userWhatsapp = requester?.whatsapp;
                if (userWhatsapp) {
                    const userMessage = `Halo *${name}*, pengajuan top up Pradana Token Anda untuk toko *${storeName}* sebesar *Rp ${totalAmount.toLocaleString('id-ID')}* telah berhasil kami terima dan sedang dalam proses verifikasi.`;
                    const wa = await sendStoreWhatsapp(db, {
                        storeId,
                        to: userWhatsapp,
                        message: userMessage,
                        kind: 'topup_submitted',
                        eventId: requestRef.id,
                    });
                    if (!wa.sent) {
                        console.info(`Notifikasi pengajuan top-up ke owner tidak terkirim (${wa.status}) untuk toko ${storeId}.`);
                    }
                }
            } catch (whatsappError) {
                console.error("Error sending top-up user notification:", whatsappError);
            }
        })();

        return successResponse;

    } catch (error) {
        console.error('Error in submitTopUpRequest:', error);
        return NextResponse.json({ error: (error as Error).message || 'An unknown error occurred.' }, { status: 500 });
    }
}
