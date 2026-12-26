
// USANG sejak 26 Des 2026 — jangan deploy (lihat
// functions/README-USANG.md). Semua perilaku di sini sudah
// pindah ke aplikasi utama Next.js tanpa Blaze: sinkron
// riwayat/status top-up di src/lib/server/topup-history.ts +
// topup-approval.ts, ringkasan harian di
// /api/cron/daily-sales-summary, antrean pujasera tidak lagi
// punya penulis/pembaca (order katalog lewat API langsung).
'use server';
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import * as logger from "firebase-functions/logger";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { initializeApp, getApps } from "firebase-admin/app";
import type { PointEarningSettings } from "./types";

// Initialize Firebase Admin SDK if not already initialized
if (getApps().length === 0) {
    initializeApp();
}
const db = getFirestore();

// Notifikasi WhatsApp TIDAK lagi dikirim dari Cloud Functions
// (26 Des 2026): hasil top-up dikirim aplikasi utama
// (decideTopUp) dan ringkasan harian lewat cron Next
// /api/cron/daily-sales-summary, keduanya dari nomor WhatsApp
// toko sendiri lewat MiraHub (sendStoreWhatsapp, idempoten
// storeWhatsappSends). Gateway nomor pusat di sini dinetralkan
// agar tidak ada kiriman pusat/dobel; yang tersisa di functions
// hanya sinkron subkoleksi top-up + antrean pujasera. Deploy
// functions terpisah tetap perlu agar versi lama yang mungkin
// masih hidup berhenti (firebase deploy --only functions).

/**
 * [LEGACY] Main function to handle all queued tasks for centralized payment.
 */
export const processPujaseraQueue = onDocumentCreated("Pujaseraqueue/{jobId}", async (event) => {
    const snapshot = event.data;
    if (!snapshot) {
        logger.info("No data associated with the event, exiting.");
        return;
    }

    const jobData = snapshot.data();
    const { type, payload } = jobData;

    try {
        await snapshot.ref.update({ status: 'processing', startedAt: FieldValue.serverTimestamp() });
        switch (type) {
            case 'pujasera-order':
                await handlePujaseraOrder(payload);
                await snapshot.ref.update({ status: 'completed', processedAt: FieldValue.serverTimestamp() });
                break;
            default:
                logger.warn(`Unknown job type: ${type}`);
                await snapshot.ref.update({ status: 'unknown_type', error: `Unknown job type: ${type}`, processedAt: FieldValue.serverTimestamp() });
        }
    } catch (error: any) {
        logger.error(`Failed to process job ${snapshot.id} of type ${type}:`, error);
        await snapshot.ref.update({ status: 'failed', error: error.message, processedAt: FieldValue.serverTimestamp() });
    }
});

/**
 * [NEW] Processes orders where payment is handled by each tenant individually.
 */
export const processIndividualTenantOrder = onDocumentCreated("PujaseraIndividualQueue/{jobId}", async (event) => {
    const snapshot = event.data;
    if (!snapshot) {
        logger.info("[Individual] No data associated with the event, exiting.");
        return;
    }
    const jobData = snapshot.data();
    const { type, payload } = jobData;

    try {
        await snapshot.ref.update({ status: 'processing', startedAt: FieldValue.serverTimestamp() });
        if (type === 'pujasera-order-individual') {
            await handleIndividualPujaseraOrder(payload);
            await snapshot.ref.update({ status: 'completed', processedAt: FieldValue.serverTimestamp() });
        } else {
             logger.warn(`[Individual] Unknown job type: ${type}`);
             await snapshot.ref.update({ status: 'unknown_type', error: `Unknown job type: ${type}`, processedAt: FieldValue.serverTimestamp() });
        }
    } catch (error: any) {
        logger.error(`[Individual] Failed to process job ${snapshot.id} of type ${type}:`, error);
        await snapshot.ref.update({ status: 'failed', error: error.message, processedAt: FieldValue.serverTimestamp() });
    }
});

async function handleIndividualPujaseraOrder(payload: any) {
    const { pujaseraId, customer, cart, paymentMethod, deliveryOption, deliveryAddress } = payload;
    if (!pujaseraId || !customer || !cart || !Array.isArray(cart) || cart.length === 0) {
        throw new Error("Data pesanan individual tidak lengkap.");
    }

    const itemsByTenant: { [key: string]: { storeName: string, items: any[] } } = {};
    for (const item of cart) {
        if (!item.storeId || !item.storeName) continue;
        if (!itemsByTenant[item.storeId]) {
            itemsByTenant[item.storeId] = { storeName: item.storeName, items: [] };
        }
        itemsByTenant[item.storeId].items.push(item);
    }

    const feeSettingsDoc = await db.doc('appSettings/transactionFees').get();
    const feeSettings = feeSettingsDoc.data() || {};
    const feePercentage = feeSettings.feePercentage ?? 0.005;
    const minFeeRp = feeSettings.minFeeRp ?? 500;
    const maxFeeRp = feeSettings.maxFeeRp ?? 2500;
    const tokenValueRp = feeSettings.tokenValueRp ?? 1000;

    const batch = db.batch();
    const parentTransactionId = db.collection('dummy').doc().id; 
    let grandTotalAmount = 0;

    for (const tenantId in itemsByTenant) {
        const tenantInfo = itemsByTenant[tenantId];
        const tenantItems = tenantInfo.items;
        const tenantStoreRef = db.doc(`stores/${tenantId}`);
        
        const tenantStoreDoc = await tenantStoreRef.get();
        if (!tenantStoreDoc.exists) {
            logger.warn(`[Individual] Tenant store with ID ${tenantId} not found. Skipping.`);
            continue;
        }
        
        const tenantData = tenantStoreDoc.data()!;
        const tenantCounter = tenantData.transactionCounter || 0;
        const newReceiptNumber = tenantCounter + 1;

        const subtotal = tenantItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
        
        const taxRate = tenantData.financialSettings?.taxPercentage ?? 0;
        const serviceRate = tenantData.financialSettings?.serviceFeePercentage ?? 0;
        const taxAmount = subtotal * (taxRate / 100);
        const serviceFeeAmount = subtotal * (serviceRate / 100);
        const totalAmount = subtotal + taxAmount + serviceFeeAmount;
        
        grandTotalAmount += totalAmount; // Accumulate total amount for points calculation
        
        const newTransactionRef = db.collection('stores').doc(tenantId).collection('transactions').doc();
        
        batch.set(newTransactionRef, {
            receiptNumber: newReceiptNumber,
            storeId: tenantId,
            customerId: customer.id || 'N/A',
            customerName: customer.name || 'Guest',
            staffId: 'catalog-system',
            createdAt: new Date().toISOString(),
            items: tenantItems,
            subtotal,
            taxAmount,
            serviceFeeAmount,
            discountAmount: 0,
            totalAmount: totalAmount,
            paymentMethod,
            status: 'Diproses',
            notes: `Pesanan dari Katalog Publik #${String(parentTransactionId).substring(0,6)}`,
            parentTransactionId,
            pujaseraId: pujaseraId,
            deliveryOption: deliveryOption || 'pickup',
            deliveryAddress: deliveryAddress || '',
        });

        // Deduct token from each tenant based on their transaction amount
        const feeFromPercentage = totalAmount * feePercentage;
        const feeCappedAtMin = Math.max(feeFromPercentage, minFeeRp);
        const feeCappedAtMax = Math.min(feeCappedAtMin, maxFeeRp);
        const transactionFee = feeCappedAtMax / tokenValueRp;
        
        batch.update(tenantStoreRef, { 
            transactionCounter: FieldValue.increment(1),
            pradanaTokenBalance: FieldValue.increment(-transactionFee)
        });
    }
    
    // Fetch pujasera settings for points calculation
    const pujaseraStoreDoc = await db.doc(`stores/${pujaseraId}`).get();
    if (pujaseraStoreDoc.exists) {
        const pujaseraData = pujaseraStoreDoc.data()!;
        const pointSettings = (pujaseraData.pointEarningSettings || { rpPerPoint: 10000 }) as PointEarningSettings;
        if (pointSettings.rpPerPoint > 0) {
            const totalPointsEarned = Math.floor(grandTotalAmount / pointSettings.rpPerPoint);
            // Update customer's central loyalty points under the pujasera document
            if (customer.id !== 'N/A' && totalPointsEarned > 0) {
                const customerRef = db.doc(`stores/${pujaseraId}/customers/${customer.id}`);
                batch.update(customerRef, { loyaltyPoints: FieldValue.increment(totalPointsEarned) });
            }
        }
    }

    await batch.commit();
    logger.info(`[Individual] Successfully processed catalog order and distributed to ${Object.keys(itemsByTenant).length} tenants.`);
}


async function handlePujaseraOrder(payload: any) {
    const { pujaseraId, customer, cart, paymentMethod } = payload;
    
    if (!pujaseraId || !customer || !cart || cart.length === 0) {
        throw new Error("Data pesanan tidak lengkap.");
    }

    // Group items by tenant for distribution
    const itemsByTenant: { [key: string]: { storeName: string, items: any[] } } = {};
    for (const item of cart) {
        if (!item.storeId || !item.storeName) continue;
        if (!itemsByTenant[item.storeId]) {
            itemsByTenant[item.storeId] = { storeName: item.storeName, items: [] };
        }
        itemsByTenant[item.storeId].items.push(item);
    }

    const feeSettingsDoc = await db.doc('appSettings/transactionFees').get();
    const feeSettings = feeSettingsDoc.data() || {};
    const feePercentage = feeSettings.feePercentage ?? 0.005;
    const minFeeRp = feeSettings.minFeeRp ?? 500;
    const maxFeeRp = feeSettings.maxFeeRp ?? 2500;
    const tokenValueRp = feeSettings.tokenValueRp ?? 1000;

    const batch = db.batch();
    const parentTransactionId = db.collection('dummy').doc().id; // Generate a shared ID for this order group

    for (const tenantId in itemsByTenant) {
        const tenantInfo = itemsByTenant[tenantId];
        const tenantItems = tenantInfo.items;
        const tenantStoreRef = db.doc(`stores/${tenantId}`);
        const tenantStoreDoc = await tenantStoreRef.get();
        if (!tenantStoreDoc.exists) {
            logger.warn(`Tenant store with ID ${tenantId} not found. Skipping.`);
            continue;
        }
        const tenantData = tenantStoreDoc.data()!;
        const tenantCounter = tenantData.transactionCounter || 0;
        const newReceiptNumber = tenantCounter + 1;

        const subtotal = tenantItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
        
        // Calculate tax and service fee based on tenant's settings
        const taxRate = tenantData.financialSettings?.taxPercentage ?? 0;
        const serviceRate = tenantData.financialSettings?.serviceFeePercentage ?? 0;
        const taxAmount = subtotal * (taxRate / 100);
        const serviceFeeAmount = subtotal * (serviceRate / 100);
        const totalAmount = subtotal + taxAmount + serviceFeeAmount;
        
        const newTransactionRef = db.collection('stores').doc(tenantId).collection('transactions').doc();
        
        batch.set(newTransactionRef, {
            receiptNumber: newReceiptNumber,
            storeId: tenantId,
            customerId: customer.id || 'N/A',
            customerName: customer.name || 'Guest',
            staffId: 'catalog-system',
            createdAt: new Date().toISOString(),
            items: tenantItems,
            subtotal,
            taxAmount,
            serviceFeeAmount,
            discountAmount: 0,
            totalAmount: totalAmount,
            paymentMethod,
            status: 'Diproses',
            notes: `Pesanan dari Katalog Publik #${String(parentTransactionId).substring(0,6)}`,
            parentTransactionId,
            pujaseraId: pujaseraId,
        });

        const feeFromPercentage = totalAmount * feePercentage;
        const feeCappedAtMin = Math.max(feeFromPercentage, minFeeRp);
        const feeCappedAtMax = Math.min(feeCappedAtMin, maxFeeRp);
        const transactionFee = feeCappedAtMax / tokenValueRp;
        
        batch.update(tenantStoreRef, { 
            transactionCounter: FieldValue.increment(1),
            pradanaTokenBalance: FieldValue.increment(-transactionFee)
        });
    }

    await batch.commit();
    logger.info(`Successfully processed catalog order and distributed to ${Object.keys(itemsByTenant).length} tenants.`);
}


/**
 * Triggers when a new top-up request is created.
 * It syncs the request to the store's subcollection for history.
 * The notification is now handled by the API route.
 */
export const onTopUpRequestCreate = onDocumentCreated("topUpRequests/{requestId}", async (event) => {
    const snapshot = event.data;
    if (!snapshot) {
        logger.info("No data for onTopUpRequestCreate event, exiting.");
        return;
    }

    const requestData = snapshot.data();
    const { storeId } = requestData;

    if (!storeId) {
        logger.error("Top-up request is missing 'storeId'.", { id: snapshot.id });
        return;
    }

    try {
        // Sync data to the store's subcollection for their history
        const historyRef = db.collection('stores').doc(storeId).collection('topUpRequests').doc(snapshot.id);
        await historyRef.set(requestData);
        logger.info(`Synced top-up request ${snapshot.id} to store ${storeId}`);
    } catch (error) {
        logger.error(`Failed to sync new top-up request ${snapshot.id} for store ${storeId}:`, error);
    }
});


// onTopUpRequestUpdate + sendDailySalesSummary (WhatsApp gateway
// nomor pusat) dihapus 26 Des 2026 — lihat catatan di atas.
