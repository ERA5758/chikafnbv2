
import { NextRequest, NextResponse } from 'next/server';
import { getFirebaseAdmin } from '@/lib/server/firebase-admin';
import { getTransactionFeeSettings } from '@/lib/server/app-settings';
import { getWhatsappSettings } from '@/lib/server/whatsapp-settings';
import { sendWhatsappViaGateway } from '@/lib/server/whatsapp-gateway';
import { ensureHubProvisioning } from '@/lib/server/provisioning';
import type { UserRecord } from 'firebase-admin/auth';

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
  
  const { storeName, storeLocation, adminName, email, whatsapp, password, referralCode, catalogSlug } = await req.json();
  if (!storeName || !storeLocation || !adminName || !email || !whatsapp || !password || !catalogSlug) {
    return NextResponse.json({ error: 'Missing required registration data.' }, { status: 400 });
  }

  let newUser: UserRecord | null = null;

  try {
    const feeSettings = await getTransactionFeeSettings();
    const bonusTokens = feeSettings.newStoreBonusTokens || 0;

    const userRecord = await auth.createUser({ email, password, displayName: adminName });
    newUser = userRecord;
    const uid = newUser.uid;
    
    await auth.setCustomUserClaims(uid, { role: 'admin' });

    const batch = db.batch();
    const storeId = uid;
    const storeRef = db.collection('stores').doc(storeId);
    batch.set(storeRef, {
      name: storeName,
      location: storeLocation,
      pradanaTokenBalance: bonusTokens,
      // Trial 14 hari fitur Growth untuk toko baru.
      subscriptionPlan: 'growth',
      subscriptionBilling: 'trial',
      subscriptionOutlets: 1,
      subscriptionExpiry: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
      catalogSubscriptionExpiry: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
      isCatalogPublished: true,
      hasUsedTrial14: true,
      usagePeriod: new Date().toISOString().slice(0, 7),
      whatsappUsedThisPeriod: 0,
      aiUsedThisPeriod: 0,
      adminUids: [uid],
      createdAt: new Date().toISOString(),
      transactionCounter: 0,
      firstTransactionDate: null,
      referralCode: referralCode || '',
      catalogSlug: catalogSlug,
      // Satu Firestore F&B + retail: toko dari aplikasi ini F&B.
      storeType: 'fnb',
    });

    const userRef = db.collection('users').doc(uid);
    batch.set(userRef, {
      name: adminName,
      email: email,
      whatsapp: whatsapp,
      role: 'admin',
      status: 'active',
      storeId: storeRef.id,
    });

    await batch.commit();
    console.info(`New store and admin created successfully for ${email}`);

    // Provisioning MiraHub otomatis mengikuti trial (kuota Growth):
    // best-effort, env kosong/gagal tidak pernah menggagalkan
    // registrasi toko — status jujurnya dikembalikan ke klien dan
    // toko bisa menghubungkan dari Pengaturan -> Koneksi MiraHub.
    const provisioning = await ensureHubProvisioning(storeId, {
      ownerEmail: email,
    }).catch(() => null);

    // Pengecualian nomor pusat yang disengaja (audit 26 Des
    // 2026): (1) selamat datang owner baru — toko baru dibuat,
    // nomor WhatsApp toko belum terhubung/pairing di MiraHub
    // sehingga belum bisa mengirim dari nomor toko; (2) grup
    // admin platform — penerima internal platform. Notifikasi
    // toko berikutnya dikirim dari nomor toko lewat MiraHub
    // (sendStoreWhatsapp), bukan gateway pusat ini.
    (async () => {
        try {
            const { deviceId, adminGroup } = await getWhatsappSettings('platform');
            const welcomeMessage = `🎉 *Selamat Datang di Chika POS, ${adminName}!* 🎉\n\nToko Anda *"${storeName}"* telah berhasil dibuat dengan bonus *${bonusTokens} Pradana Token*.\n\nSilakan login untuk mulai mengelola bisnis Anda.`;
            const formattedPhone = formatWhatsappNumber(whatsapp);
            
            if (deviceId && formattedPhone) {
                internalSendWhatsapp(deviceId, formattedPhone, welcomeMessage);
            }

            if (deviceId && adminGroup) {
                const adminMessage = `*PENDAFTARAN TOKO BARU*\n\n*Nama Toko:* ${storeName}\n*Lokasi:* ${storeLocation}\n*Admin:* ${adminName}\n*Email:* ${email}\n*WhatsApp:* ${whatsapp}\n\nBonus ${bonusTokens} token telah diberikan.`;
                internalSendWhatsapp(deviceId, adminGroup, adminMessage, true);
            }
        } catch (whatsappError) {
            console.error("Error sending registration WhatsApp notifications:", whatsappError);
        }
    })();
    
    return NextResponse.json({
      success: true,
      storeId,
      provisioningStatus: provisioning?.status || 'failed',
      provisioningMessage: provisioning?.message || '',
    });

  } catch (error: any) {
    if (newUser) {
      await auth.deleteUser(newUser.uid).catch(delErr => console.error(`Failed to clean up orphaned user ${newUser?.uid}`, delErr));
    }
    console.error('Error in registerNewStore function:', error);
    
    let errorMessage = 'An unknown error occurred during registration.';
    if (error.code === 'auth/email-already-exists') {
        errorMessage = 'Email ini sudah terdaftar. Silakan gunakan email lain.';
    } else {
        errorMessage = error.message || errorMessage;
    }
    
    return NextResponse.json({ error: errorMessage }, { status: 500 });
  }
}
