import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/server/superadmin';

export async function GET(req: NextRequest) {
  const gate = await requireSuperAdmin(req);
  if ('error' in gate) return gate.error;
  const { db } = gate;

  const status = req.nextUrl.searchParams.get('status');
  try {
    let query: FirebaseFirestore.Query = db.collection('topUpRequests');
    if (status && ['pending', 'completed', 'rejected'].includes(status)) {
      query = query.where('status', '==', status);
    }
    const snap = await query.get();
    const topUps = snap.docs
      .map((doc) => ({ id: doc.id, ...doc.data() }) as any)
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
