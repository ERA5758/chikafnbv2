import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/server/superadmin';

// Koleksi topUpRequests bersama F&B + retail. Status F&B memakai
// 'completed'/'rejected', retail 'disetujui'/'ditolak'; filter
// menerima keduanya agar panel dari aplikasi mana pun melihat semua.
const STATUS_GROUPS: Record<string, string[]> = {
  pending: ['pending'],
  completed: ['completed', 'disetujui'],
  disetujui: ['completed', 'disetujui'],
  rejected: ['rejected', 'ditolak'],
  ditolak: ['rejected', 'ditolak'],
};

export async function GET(req: NextRequest) {
  const gate = await requireSuperAdmin(req);
  if ('error' in gate) return gate.error;
  const { db } = gate;

  const status = req.nextUrl.searchParams.get('status');
  try {
    const [snap, storesSnap] = await Promise.all([
      db.collection('topUpRequests').get(),
      db.collection('stores').select('storeType').get(),
    ]);
    const storeTypeById = new Map(
      storesSnap.docs.map((doc) => {
        const t = doc.data().storeType;
        return [doc.id, t === 'fnb' || t === 'retail' ? t : null] as const;
      }),
    );
    const wanted = status ? STATUS_GROUPS[status] : undefined;
    const topUps = snap.docs
      .map((doc) => ({
        id: doc.id,
        ...doc.data(),
        storeType: storeTypeById.get(doc.data().storeId) ?? null,
      }) as any)
      .filter((t) => !wanted || wanted.includes(t.status))
      .sort((a, b) => {
        // Pending paling atas, lalu terbaru.
        if ((a.status === 'pending') !== (b.status === 'pending')) {
          return a.status === 'pending' ? -1 : 1;
        }
        return String(b.requestedAt || '').localeCompare(String(a.requestedAt || ''));
      });
    return NextResponse.json({ topUps });
  } catch (error) {
    console.error('Superadmin top-ups error:', error);
    return NextResponse.json({ error: 'Gagal memuat pengajuan top-up' }, { status: 500 });
  }
}
