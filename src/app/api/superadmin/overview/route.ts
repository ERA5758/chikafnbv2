import { NextRequest, NextResponse } from 'next/server';
import { AggregateField } from 'firebase-admin/firestore';
import { requireSuperAdmin } from '@/lib/server/superadmin';

export async function GET(req: NextRequest) {
  const gate = await requireSuperAdmin(req);
  if ('error' in gate) return gate.error;
  const { db } = gate;

  try {
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 5);
    sixMonthsAgo.setDate(1);
    const sinceIso = sixMonthsAgo.toISOString();

    const [storesSnap, usersCount, txAggregate, recentTxSnap, pendingTopUpsSnap] =
      await Promise.all([
        db.collection('stores').get(),
        db.collection('users').count().get(),
        db.collectionGroup('transactions')
          .aggregate({ count: AggregateField.count(), revenue: AggregateField.sum('totalAmount') })
          .get(),
        db.collectionGroup('transactions')
          .where('createdAt', '>=', sinceIso)
          .select('totalAmount', 'createdAt')
          .limit(10000)
          .get(),
        db.collection('topUpRequests').where('status', '==', 'pending').get(),
      ]);

    const stores = storesSnap.docs.map((doc) => ({ id: doc.id, ...doc.data() })) as any[];
    const totalTokenBalance = stores.reduce(
      (sum, s) => sum + (typeof s.pradanaTokenBalance === 'number' ? s.pradanaTokenBalance : 0),
      0,
    );

    // Pendapatan per bulan, 6 bulan terakhir (termasuk bulan ini).
    const monthlyRevenue: { month: string; revenue: number; transactions: number }[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date();
      d.setMonth(d.getMonth() - i);
      monthlyRevenue.push({
        month: d.toLocaleDateString('id-ID', { month: 'short', year: 'numeric' }),
        revenue: 0,
        transactions: 0,
      });
    }
    for (const doc of recentTxSnap.docs) {
      const data = doc.data();
      const created = new Date(data.createdAt);
      if (Number.isNaN(created.getTime())) continue;
      const index = 5 - ((new Date().getFullYear() - created.getFullYear()) * 12 +
        (new Date().getMonth() - created.getMonth()));
      if (index >= 0 && index < 6) {
        monthlyRevenue[index].revenue += typeof data.totalAmount === 'number' ? data.totalAmount : 0;
        monthlyRevenue[index].transactions += 1;
      }
    }

    const pendingTopUps = pendingTopUpsSnap.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }) as any)
      .sort((a, b) => String(b.requestedAt).localeCompare(String(a.requestedAt)))
      .slice(0, 5);

    const recentStores = [...stores]
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .slice(0, 5)
      .map((s) => ({
        id: s.id,
        name: s.name,
        location: s.location,
        pradanaTokenBalance: s.pradanaTokenBalance ?? 0,
        catalogSlug: s.catalogSlug ?? null,
        catalogSubscriptionExpiry: s.catalogSubscriptionExpiry ?? null,
        status: s.status ?? 'active',
        createdAt: s.createdAt ?? null,
      }));

    return NextResponse.json({
      totalStores: stores.length,
      activeStores: stores.filter((s) => (s.status ?? 'active') === 'active').length,
      totalUsers: usersCount.data().count,
      totalTokenBalance,
      totalTransactions: txAggregate.data().count,
      totalRevenue: txAggregate.data().revenue ?? 0,
      monthlyRevenue,
      pendingTopUpCount: pendingTopUpsSnap.size,
      pendingTopUps,
      recentStores,
    });
  } catch (error) {
    console.error('Superadmin overview error:', error);
    return NextResponse.json({ error: 'Gagal memuat ringkasan platform' }, { status: 500 });
  }
}
