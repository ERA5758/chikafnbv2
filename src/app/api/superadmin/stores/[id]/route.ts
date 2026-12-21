import { NextRequest, NextResponse } from 'next/server';
import { AggregateField } from 'firebase-admin/firestore';
import { requireSuperAdmin } from '@/lib/server/superadmin';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireSuperAdmin(req);
  if ('error' in gate) return gate.error;
  const { db } = gate;
  const { id } = await params;

  try {
    const storeRef = db.collection('stores').doc(id);
    const [storeDoc, employeesSnap, topUpsSnap, txAggregate, adjustmentsSnap] = await Promise.all([
      storeRef.get(),
      db.collection('users').where('storeId', '==', id).get(),
      storeRef.collection('topUpRequests').get(),
      storeRef.collection('transactions')
        .aggregate({ count: AggregateField.count(), revenue: AggregateField.sum('totalAmount') })
        .get(),
      storeRef.collection('tokenAdjustments').get(),
    ]);

    if (!storeDoc.exists) {
      return NextResponse.json({ error: 'Toko tidak ditemukan' }, { status: 404 });
    }

    const byDateDesc = (field: string) => (a: any, b: any) =>
      String(b[field] || '').localeCompare(String(a[field] || ''));

    return NextResponse.json({
      store: { id: storeDoc.id, ...storeDoc.data() },
      employees: employeesSnap.docs.map((doc) => ({ id: doc.id, ...doc.data() })),
      topUps: topUpsSnap.docs
        .map((doc) => ({ id: doc.id, ...doc.data() }))
        .sort(byDateDesc('requestedAt'))
        .slice(0, 20),
      tokenAdjustments: adjustmentsSnap.docs
        .map((doc) => ({ id: doc.id, ...doc.data() }))
        .sort(byDateDesc('createdAt'))
        .slice(0, 20),
      totalTransactions: txAggregate.data().count,
      totalRevenue: txAggregate.data().revenue ?? 0,
    });
  } catch (error) {
    console.error('Superadmin store detail error:', error);
    return NextResponse.json({ error: 'Gagal memuat detail toko' }, { status: 500 });
  }
}
