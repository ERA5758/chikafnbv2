// POST /api/wa-signup — server-to-server dari AI CS Mira Hub:
// pelanggan mendaftar Chika POS F&B lewat chat WhatsApp, akun +
// toko trial 14 hari dibuat di sini, pelanggan memasang password
// sendiri lewat setPasswordLink yang diteruskan AI CS ke chat.
//
// Auth: header x-wa-signup-secret vs env WA_SIGNUP_SECRET
// (timing-safe). Env belum dipasang -> 503 not_configured;
// secret salah/kosong -> 401 unauthorized.
// Body: { businessName, email, waNumber, idempotencyKey }.
// Kontrak respons lengkap ada di src/lib/server/wa-signup.ts.

import { NextRequest, NextResponse } from 'next/server';
import { checkWaSignupSecret, handleWaSignup } from '@/lib/server/wa-signup';
import { createWaSignupDeps } from '@/lib/server/wa-signup-firestore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const secretCheck = checkWaSignupSecret(
    req.headers.get('x-wa-signup-secret'),
    process.env.WA_SIGNUP_SECRET,
  );
  if (secretCheck === 'not_configured') {
    return NextResponse.json(
      { ok: false, error: 'not_configured' },
      { status: 503 },
    );
  }
  if (secretCheck !== 'ok') {
    return NextResponse.json(
      { ok: false, error: 'unauthorized' },
      { status: 401 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'invalid_body' },
      { status: 400 },
    );
  }

  const result = await handleWaSignup(body, createWaSignupDeps());
  return NextResponse.json(result.body, { status: result.status });
}
