
import { NextRequest, NextResponse } from 'next/server';
import { getFirebaseAdmin } from '@/lib/server/firebase-admin';
import { getWhatsappSettings } from '@/lib/server/whatsapp-settings';
import { sendWhatsappViaGateway } from '@/lib/server/whatsapp-gateway';
import { createHubInvoice, paymentHubConfig } from '@/lib/server/payment-hub';

async function internalSendWhatsapp(deviceId: string, target: string, message: string, isGroup: boolean = false) {
    try {
        await sendWhatsappViaGateway(deviceId, target, message, isGroup);
    } catch (error) {
        console.error("Failed to send WhatsApp message:", error);
    }
}

function formatWhatsappNumber(nomor: string | number): string {
    if (!nomor) return '';
    let nomorStr = String(nomor).replace(/\D/g, '');
    if (nomorStr.startsWith('0')) {
        return '62' + nomorStr.substring(1);
    }
    if (nomorStr.startsWith('8')) {
        return '62' + nomorStr;
    }
    return nomorStr;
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
            await requestRef.set(hubRequestData);
            (async () => {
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

        // Write to the root collection 'topUpRequests'
        const requestRef = await db.collection('topUpRequests').add(newRequestData);
        console.info(`Top-up request submitted to root collection for store ${storeId} by user ${uid}`);

        const successResponse = NextResponse.json({ success: true, requestId: requestRef.id });

        // --- Handle WhatsApp notifications in the background ---
        (async () => {
            try {
                const { deviceId, adminGroup } = await getWhatsappSettings("platform");
                if (!deviceId) {
                    console.warn("WhatsApp deviceId not configured. Skipping notifications.");
                    return;
                }
                
                // Notify platform admin
                if (adminGroup) {
                    const adminMessage = `*PENGAJUAN TOP UP BARU*\nToko: *${storeName}*\nAdmin: *${name}*\nJumlah: *Rp ${totalAmount.toLocaleString('id-ID')}* (+${tokensToAdd.toLocaleString('id-ID')} Token)\nMetode: *${method === 'qris' ? 'QRIS' : 'Transfer Bank'}*\nStatus: *Pending*\n\nMohon untuk segera diverifikasi melalui panel Superadmin.\n${proofUrl ? (String(proofUrl).startsWith('r2://') ? 'Bukti pembayaran: lihat di panel Superadmin.' : `Lihat bukti: ${proofUrl}`) : 'Verifikasi otomatis dari mutasi GoPay.'}`;
                    internalSendWhatsapp(deviceId, adminGroup, adminMessage, true);
                }
                
                // Notify user
                const userDoc = await db.collection('users').doc(uid).get();
                const userWhatsapp = userDoc.data()?.whatsapp;
                if (userWhatsapp) {
                    const userMessage = `Halo *${name}*, pengajuan top up Pradana Token Anda untuk toko *${storeName}* sebesar *Rp ${totalAmount.toLocaleString('id-ID')}* telah berhasil kami terima dan sedang dalam proses verifikasi.`;
                    const formattedPhone = formatWhatsappNumber(userWhatsapp);
                    internalSendWhatsapp(deviceId, formattedPhone, userMessage);
                }
            } catch (whatsappError) {
                console.error("Error sending top-up notifications:", whatsappError);
            }
        })();

        return successResponse;

    } catch (error) {
        console.error('Error in submitTopUpRequest:', error);
        return NextResponse.json({ error: (error as Error).message || 'An unknown error occurred.' }, { status: 500 });
    }
}
