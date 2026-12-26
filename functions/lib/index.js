"use strict";
'use server';
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.onTopUpRequestCreate = exports.processIndividualTenantOrder = exports.processPujaseraQueue = void 0;
const firestore_1 = require("firebase-functions/v2/firestore");
const logger = __importStar(require("firebase-functions/logger"));
const firestore_2 = require("firebase-admin/firestore");
const app_1 = require("firebase-admin/app");
// Initialize Firebase Admin SDK if not already initialized
if ((0, app_1.getApps)().length === 0) {
    (0, app_1.initializeApp)();
}
const db = (0, firestore_2.getFirestore)();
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
exports.processPujaseraQueue = (0, firestore_1.onDocumentCreated)("Pujaseraqueue/{jobId}", async (event) => {
    const snapshot = event.data;
    if (!snapshot) {
        logger.info("No data associated with the event, exiting.");
        return;
    }
    const jobData = snapshot.data();
    const { type, payload } = jobData;
    try {
        await snapshot.ref.update({ status: 'processing', startedAt: firestore_2.FieldValue.serverTimestamp() });
        switch (type) {
            case 'pujasera-order':
                await handlePujaseraOrder(payload);
                await snapshot.ref.update({ status: 'completed', processedAt: firestore_2.FieldValue.serverTimestamp() });
                break;
            default:
                logger.warn(`Unknown job type: ${type}`);
                await snapshot.ref.update({ status: 'unknown_type', error: `Unknown job type: ${type}`, processedAt: firestore_2.FieldValue.serverTimestamp() });
        }
    }
    catch (error) {
        logger.error(`Failed to process job ${snapshot.id} of type ${type}:`, error);
        await snapshot.ref.update({ status: 'failed', error: error.message, processedAt: firestore_2.FieldValue.serverTimestamp() });
    }
});
/**
 * [NEW] Processes orders where payment is handled by each tenant individually.
 */
exports.processIndividualTenantOrder = (0, firestore_1.onDocumentCreated)("PujaseraIndividualQueue/{jobId}", async (event) => {
    const snapshot = event.data;
    if (!snapshot) {
        logger.info("[Individual] No data associated with the event, exiting.");
        return;
    }
    const jobData = snapshot.data();
    const { type, payload } = jobData;
    try {
        await snapshot.ref.update({ status: 'processing', startedAt: firestore_2.FieldValue.serverTimestamp() });
        if (type === 'pujasera-order-individual') {
            await handleIndividualPujaseraOrder(payload);
            await snapshot.ref.update({ status: 'completed', processedAt: firestore_2.FieldValue.serverTimestamp() });
        }
        else {
            logger.warn(`[Individual] Unknown job type: ${type}`);
            await snapshot.ref.update({ status: 'unknown_type', error: `Unknown job type: ${type}`, processedAt: firestore_2.FieldValue.serverTimestamp() });
        }
    }
    catch (error) {
        logger.error(`[Individual] Failed to process job ${snapshot.id} of type ${type}:`, error);
        await snapshot.ref.update({ status: 'failed', error: error.message, processedAt: firestore_2.FieldValue.serverTimestamp() });
    }
});
async function handleIndividualPujaseraOrder(payload) {
    var _a, _b, _c, _d, _e, _f, _g, _h;
    const { pujaseraId, customer, cart, paymentMethod, deliveryOption, deliveryAddress } = payload;
    if (!pujaseraId || !customer || !cart || !Array.isArray(cart) || cart.length === 0) {
        throw new Error("Data pesanan individual tidak lengkap.");
    }
    const itemsByTenant = {};
    for (const item of cart) {
        if (!item.storeId || !item.storeName)
            continue;
        if (!itemsByTenant[item.storeId]) {
            itemsByTenant[item.storeId] = { storeName: item.storeName, items: [] };
        }
        itemsByTenant[item.storeId].items.push(item);
    }
    const feeSettingsDoc = await db.doc('appSettings/transactionFees').get();
    const feeSettings = feeSettingsDoc.data() || {};
    const feePercentage = (_a = feeSettings.feePercentage) !== null && _a !== void 0 ? _a : 0.005;
    const minFeeRp = (_b = feeSettings.minFeeRp) !== null && _b !== void 0 ? _b : 500;
    const maxFeeRp = (_c = feeSettings.maxFeeRp) !== null && _c !== void 0 ? _c : 2500;
    const tokenValueRp = (_d = feeSettings.tokenValueRp) !== null && _d !== void 0 ? _d : 1000;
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
        const tenantData = tenantStoreDoc.data();
        const tenantCounter = tenantData.transactionCounter || 0;
        const newReceiptNumber = tenantCounter + 1;
        const subtotal = tenantItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
        const taxRate = (_f = (_e = tenantData.financialSettings) === null || _e === void 0 ? void 0 : _e.taxPercentage) !== null && _f !== void 0 ? _f : 0;
        const serviceRate = (_h = (_g = tenantData.financialSettings) === null || _g === void 0 ? void 0 : _g.serviceFeePercentage) !== null && _h !== void 0 ? _h : 0;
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
            notes: `Pesanan dari Katalog Publik #${String(parentTransactionId).substring(0, 6)}`,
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
            transactionCounter: firestore_2.FieldValue.increment(1),
            pradanaTokenBalance: firestore_2.FieldValue.increment(-transactionFee)
        });
    }
    // Fetch pujasera settings for points calculation
    const pujaseraStoreDoc = await db.doc(`stores/${pujaseraId}`).get();
    if (pujaseraStoreDoc.exists) {
        const pujaseraData = pujaseraStoreDoc.data();
        const pointSettings = (pujaseraData.pointEarningSettings || { rpPerPoint: 10000 });
        if (pointSettings.rpPerPoint > 0) {
            const totalPointsEarned = Math.floor(grandTotalAmount / pointSettings.rpPerPoint);
            // Update customer's central loyalty points under the pujasera document
            if (customer.id !== 'N/A' && totalPointsEarned > 0) {
                const customerRef = db.doc(`stores/${pujaseraId}/customers/${customer.id}`);
                batch.update(customerRef, { loyaltyPoints: firestore_2.FieldValue.increment(totalPointsEarned) });
            }
        }
    }
    await batch.commit();
    logger.info(`[Individual] Successfully processed catalog order and distributed to ${Object.keys(itemsByTenant).length} tenants.`);
}
async function handlePujaseraOrder(payload) {
    var _a, _b, _c, _d, _e, _f, _g, _h;
    const { pujaseraId, customer, cart, paymentMethod } = payload;
    if (!pujaseraId || !customer || !cart || cart.length === 0) {
        throw new Error("Data pesanan tidak lengkap.");
    }
    // Group items by tenant for distribution
    const itemsByTenant = {};
    for (const item of cart) {
        if (!item.storeId || !item.storeName)
            continue;
        if (!itemsByTenant[item.storeId]) {
            itemsByTenant[item.storeId] = { storeName: item.storeName, items: [] };
        }
        itemsByTenant[item.storeId].items.push(item);
    }
    const feeSettingsDoc = await db.doc('appSettings/transactionFees').get();
    const feeSettings = feeSettingsDoc.data() || {};
    const feePercentage = (_a = feeSettings.feePercentage) !== null && _a !== void 0 ? _a : 0.005;
    const minFeeRp = (_b = feeSettings.minFeeRp) !== null && _b !== void 0 ? _b : 500;
    const maxFeeRp = (_c = feeSettings.maxFeeRp) !== null && _c !== void 0 ? _c : 2500;
    const tokenValueRp = (_d = feeSettings.tokenValueRp) !== null && _d !== void 0 ? _d : 1000;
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
        const tenantData = tenantStoreDoc.data();
        const tenantCounter = tenantData.transactionCounter || 0;
        const newReceiptNumber = tenantCounter + 1;
        const subtotal = tenantItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
        // Calculate tax and service fee based on tenant's settings
        const taxRate = (_f = (_e = tenantData.financialSettings) === null || _e === void 0 ? void 0 : _e.taxPercentage) !== null && _f !== void 0 ? _f : 0;
        const serviceRate = (_h = (_g = tenantData.financialSettings) === null || _g === void 0 ? void 0 : _g.serviceFeePercentage) !== null && _h !== void 0 ? _h : 0;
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
            notes: `Pesanan dari Katalog Publik #${String(parentTransactionId).substring(0, 6)}`,
            parentTransactionId,
            pujaseraId: pujaseraId,
        });
        const feeFromPercentage = totalAmount * feePercentage;
        const feeCappedAtMin = Math.max(feeFromPercentage, minFeeRp);
        const feeCappedAtMax = Math.min(feeCappedAtMin, maxFeeRp);
        const transactionFee = feeCappedAtMax / tokenValueRp;
        batch.update(tenantStoreRef, {
            transactionCounter: firestore_2.FieldValue.increment(1),
            pradanaTokenBalance: firestore_2.FieldValue.increment(-transactionFee)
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
exports.onTopUpRequestCreate = (0, firestore_1.onDocumentCreated)("topUpRequests/{requestId}", async (event) => {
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
    }
    catch (error) {
        logger.error(`Failed to sync new top-up request ${snapshot.id} for store ${storeId}:`, error);
    }
});
// onTopUpRequestUpdate + sendDailySalesSummary (WhatsApp gateway
// nomor pusat) dihapus 26 Des 2026 — lihat catatan di atas.
//# sourceMappingURL=index.js.map