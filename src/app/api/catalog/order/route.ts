import { NextRequest, NextResponse } from 'next/server';
import { createHash, randomBytes } from 'node:crypto';
import { getFirebaseAdmin } from '@/lib/server/firebase-admin';
import type { OrderPayload, Table } from '@/lib/types';
import { pushToStore } from '@/lib/server/web-push';
import { createCatalogQrisForTable } from '@/lib/server/catalog-qris';
import { publicCatalogQris } from '@/lib/catalog-qris-core';

// Pesanan katalog publik F&B -> meja virtual.
//
// Harga/nama produk + pajak/biaya layanan/total dihitung ulang di
// server dari data toko (angka klien tidak dipercaya), penting
// karena total yang sama menjadi nominal invoice QRIS MiraHub.
// Bayar QRIS: toko terhubung MiraHub -> invoice merchant tenant
// toko (deteksi lunas otomatis/manual); belum terhubung/merchant
// belum diatur -> QRIS manual berlabel. Token status acak diberikan
// sekali ke pembeli; server hanya menyimpan hash-nya.
export async function POST(req: NextRequest) {
    const { db } = getFirebaseAdmin();
    try {
        const payload: OrderPayload = await req.json().catch(() => null);
        if (!payload || typeof payload !== 'object') {
            return NextResponse.json({ error: 'Data pesanan tidak sah.' }, { status: 400 });
        }
        const { storeId, customer, cart, paymentMethod } = payload;

        if (!storeId || !customer?.name || !Array.isArray(cart) || cart.length === 0) {
            return NextResponse.json({ error: 'Data pesanan tidak lengkap.' }, { status: 400 });
        }
        if (paymentMethod !== 'CASHIER' && paymentMethod !== 'QRIS') {
            return NextResponse.json({ error: 'Metode pembayaran tidak sah.' }, { status: 400 });
        }

        const storeRef = db.collection('stores').doc(storeId);
        const storeSnap = await storeRef.get();
        if (!storeSnap.exists) {
            return NextResponse.json({ error: 'Toko tidak ditemukan.' }, { status: 404 });
        }
        const store = storeSnap.data() ?? {};

        const merged = new Map<string, { quantity: number; notes: string }>();
        for (const raw of cart) {
            const productId = typeof raw?.productId === 'string' ? raw.productId.trim() : '';
            const quantity = Number(raw?.quantity);
            if (!productId || !Number.isInteger(quantity) || quantity < 1 || quantity > 1000) {
                return NextResponse.json({ error: 'Item pesanan tidak sah.' }, { status: 400 });
            }
            const existing = merged.get(productId);
            merged.set(productId, {
                quantity: (existing?.quantity || 0) + quantity,
                notes: existing?.notes || (typeof raw.notes === 'string' ? raw.notes.slice(0, 500) : ''),
            });
        }
        const items: { productId: string; productName: string; quantity: number; price: number; notes: string }[] = [];
        let subtotal = 0;
        for (const [productId, line] of merged) {
            const productSnap = await storeRef.collection('products').doc(productId).get();
            if (!productSnap.exists) {
                return NextResponse.json({ error: 'Ada produk yang tidak ditemukan di toko ini.' }, { status: 400 });
            }
            const product = productSnap.data() ?? {};
            const price = Number(product.price);
            if (!Number.isFinite(price) || price < 0) {
                return NextResponse.json({ error: 'Harga produk tidak sah. Hubungi toko.' }, { status: 400 });
            }
            items.push({
                productId,
                productName: String(product.name || 'Produk'),
                quantity: line.quantity,
                price,
                notes: line.notes,
            });
            subtotal += price * line.quantity;
        }
        const taxRate = Number(store.financialSettings?.taxPercentage) || 0;
        const serviceRate = Number(store.financialSettings?.serviceFeePercentage) || 0;
        const taxAmount = Math.round(subtotal * (taxRate / 100));
        const serviceFeeAmount = Math.round(subtotal * (serviceRate / 100));
        const totalAmount = subtotal + taxAmount + serviceFeeAmount;

        const statusToken = randomBytes(24).toString('base64url');
        const statusTokenHash = createHash('sha256').update(statusToken).digest('hex');

        const newTable = await db.runTransaction(async (transaction) => {
            const storeDoc = await transaction.get(storeRef);
            if (!storeDoc.exists) {
                throw new Error('Toko tidak ditemukan.');
            }
            const currentCounter = storeDoc.data()?.virtualTableCounter || 0;
            const newTableNumber = currentCounter + 1;
            transaction.update(storeRef, { virtualTableCounter: newTableNumber });

            const newTableRef = storeRef.collection('tables').doc();
            const newTableData: Omit<Table, 'id'> = {
                name: `Virtual #${newTableNumber}`,
                capacity: customer.name.length,
                status: 'Terisi',
                isVirtual: true,
                currentOrder: {
                    items,
                    subtotal,
                    taxAmount,
                    serviceFeeAmount,
                    totalAmount,
                    orderTime: new Date().toISOString(),
                    customer: {
                        id: customer.id,
                        name: customer.name,
                        phone: customer.phone,
                        avatarUrl: customer.avatarUrl,
                    },
                    paymentMethod,
                    statusTokenHash,
                },
            };
            transaction.set(newTableRef, newTableData);
            return { id: newTableRef.id, ...newTableData };
        });

        const catalogQris = paymentMethod === 'QRIS'
            ? await createCatalogQrisForTable(db, {
                storeId,
                tableId: newTable.id,
                tableName: newTable.name,
                totalAmount,
            }).catch(() => null)
            : null;

        await pushToStore(db, storeId, {
            title: 'Pesanan katalog baru',
            body: `${customer.name} \u2022 Rp ${totalAmount.toLocaleString('id-ID')}`,
            url: '/dashboard',
            tag: `order-${newTable.id}`,
        });

        const { statusTokenHash: _hash, ...publicOrder } = newTable.currentOrder ?? {};
        return NextResponse.json({
            success: true,
            message: 'Pesanan berhasil dikirim ke kasir.',
            table: { ...newTable, currentOrder: { ...publicOrder, catalogQris: publicCatalogQris(catalogQris) } },
            catalogQris: publicCatalogQris(catalogQris),
            statusToken,
        });
    } catch (error) {
        console.error('Error creating virtual table order:', error);
        return NextResponse.json({ error: 'Gagal membuat pesanan. Coba lagi.' }, { status: 500 });
    }
}
