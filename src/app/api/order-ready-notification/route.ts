
import { NextRequest, NextResponse } from 'next/server';
import { getFirebaseAdmin } from '@/lib/server/firebase-admin';
import { getOrderReadyFollowUp } from '@/ai/flows/order-ready-follow-up';
import { consumeUsage } from '@/lib/server/subscription';
import { getWhatsappSettings } from '@/lib/server/whatsapp-settings';
import { sendWhatsappViaGateway } from '@/lib/server/whatsapp-gateway';

async function internalSendWhatsapp(deviceId: string, target: string, message: string, isGroup: boolean = false) {
    try {
        return await sendWhatsappViaGateway(deviceId, target, message, isGroup);
    } catch (error) {
        console.error("Failed to send WhatsApp message:", error);
        throw error;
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
    const { auth } = getFirebaseAdmin();
    const authorization = req.headers.get('Authorization');
    if (!authorization?.startsWith('Bearer ')) {
      return NextResponse.json({ error: 'Unauthorized: Missing or invalid token' }, { status: 401 });
    }
    const idToken = authorization.split('Bearer ')[1];
    
    try {
        await auth.verifyIdToken(idToken);
        const { transaction, customer, store } = await req.json();

        if (!transaction || !store) {
            return NextResponse.json({ error: 'Missing required data' }, { status: 400 });
        }

        if (!customer?.phone) {
            return NextResponse.json({ error: `Pelanggan "${transaction.customerName}" tidak memiliki nomor WhatsApp.` }, { status: 412 });
        }

        // Gerbang kuota WhatsApp paket (kelebihan Rp20/pesan dari saldo token).
        await consumeUsage(store.id, 'whatsapp');

        const nameToAnnounce = customer?.name || transaction.customerName;
        const now = new Date();
        const currentTime = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;

        const { followUpMessage: text } = await getOrderReadyFollowUp({
            customerName: nameToAnnounce,
            storeName: store.name,
            itemsOrdered: transaction.items.map((item: any) => item.productName),
            currentTime: currentTime,
            notificationStyle: store.receiptSettings?.notificationStyle || 'fakta',
        });

        
        const { deviceId } = await getWhatsappSettings("platform");
        if (!deviceId) {
            return NextResponse.json({ error: 'WhatsApp Device ID tidak dikonfigurasi untuk toko ini.' }, { status: 412 });
        }
        const formattedPhone = formatWhatsappNumber(customer.phone);
        await internalSendWhatsapp(deviceId, formattedPhone, text);
        return NextResponse.json({ success: true, message: 'Pesan WhatsApp terkirim.' });

    } catch (error) {
        console.error('Error in sendOrderReadyNotification:', error);
        return NextResponse.json({ error: (error as Error).message || 'An unknown error occurred.' }, { status: 500 });
    }
}
