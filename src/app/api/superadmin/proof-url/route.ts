import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/server/superadmin';
import { getR2Config, presignR2Url } from '@/lib/server/r2';

// URL baca sementara (10 menit) untuk bukti top-up privat di R2.
export async function GET(req: NextRequest) {
  const gate = await requireSuperAdmin(req);
  if ('error' in gate) return gate.error;

  const cfg = getR2Config();
  if (!cfg) {
    return NextResponse.json({ error: 'Cloudflare R2 belum dikonfigurasi.' }, { status: 501 });
  }
  const key = req.nextUrl.searchParams.get('key') || '';
  if (!key.startsWith('top-up-proofs/') || key.includes('..')) {
    return NextResponse.json({ error: 'Kunci tidak valid' }, { status: 400 });
  }
  return NextResponse.json({ url: presignR2Url(cfg, 'GET', key, 600) });
}
