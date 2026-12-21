import { NextRequest, NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { requireSuperAdmin, writeAuditLog } from '@/lib/server/superadmin';

// Verifikasi top-up. Approve menambah saldo token toko tepat satu kali:
// status pending diperiksa di dalam transaksi, jadi klik ganda atau
// dua superadmin bersamaan tidak menggandakan saldo. Cloud Function
// onTopUpRequestUpdate mengirim notifikasi WhatsApp setelah status berubah.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireSuperAdmin(req);
  if ('error' in gate) return gate.error;
  const { db, uid } = gate;
  const { id } = await params;

  const body = await req.json().catch(() => ({}));
  if (body.action !== 'approve' && body.action !== 'reject') {
    return NextResponse.json({ error: 'Aksi tidak dikenal' }, { status: 400 });
  }
  const newStatus = body.action === 'approve' ? 'completed' : 'rejected';
  const processedAt = new Date().toISOString();

  try {
    const result = await db.runTransaction(async (tx) => {
      const requestRef = db.collection('topUpRequests').doc(id);
      const requestDoc = await tx.get(requestRef);
      if (!requestDoc.exists) {
        return { status: 404, error: 'Pengajuan tidak ditemukan' };
      }
      const request = requestDoc.data() as any;
      if (request.status !== 'pending') {
        return { status: 409, error: `Pengajuan sudah diproses (${request.status})` };
      }

      const storeRef = db.collection('stores').doc(request.storeId);
      const storeDoc = await tx.get(storeRef);
      if (!storeDoc.exists) {
        return { status: 404, error: 'Toko pengajuan tidak ditemukan' };
      }

      const update = { status: newStatus, processedAt, processedBy: uid };
      tx.update(requestRef, update);
      // Riwayat di subkoleksi toko ikut diperbarui.
      tx.set(storeRef.collection('topUpRequests').doc(id), { ...request, ...update }, { merge: true });

      if (newStatus === 'completed') {
        const tokens = Number(request.tokensToAdd) || 0;
        tx.update(storeRef, { pradanaTokenBalance: FieldValue.increment(tokens) });
      }
      return { status: 200, storeId: request.storeId, tokensToAdd: request.tokensToAdd };
    });

    if (result.status !== 200) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    await writeAuditLog(db, uid, `top-up-${body.action}`, {
      requestId: id,
      storeId: result.storeId,
      tokensToAdd: result.tokensToAdd,
    });
    return NextResponse.json({ success: true, status: newStatus });
  } catch (error) {
    console.error('Superadmin top-up action error:', error);
    return NextResponse.json({ error: 'Verifikasi top-up gagal' }, { status: 500 });
  }
}
