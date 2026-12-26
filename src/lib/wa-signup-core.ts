// Logika murni pendaftaran toko Chika POS F&B via chat WhatsApp
// (POST /api/wa-signup, server-to-server dari AI CS Mira Hub).
// Tanpa Firebase/jaringan agar bisa diuji dengan mock:
// scripts/test-wa-signup.mjs. Orkestrasi ada di
// src/lib/server/wa-signup.ts, dependensi Firestore/Auth asli di
// src/lib/server/wa-signup-firestore.ts.

export const WA_SIGNUP_APP = 'chika-fnb';
export const WA_SIGNUP_TRIAL_DAYS = 14;
/** Batas pembuatan akun baru per hari (semua nomor) — rem darurat
 * bila secret bocor; pemakaian sah AI CS jauh di bawah ini. */
export const WA_SIGNUP_DAILY_CREATE_LIMIT = 100;
/** Batas link set-password per nomor WA per hari (created +
 * already_created + reset_link), anti spam link. */
export const WA_SIGNUP_DAILY_LINK_LIMIT = 10;

export interface WaSignupInput {
  businessName: string;
  email: string;
  waNumber: string;
  idempotencyKey: string;
}

export type WaSignupValidation =
  | { ok: true; value: WaSignupInput }
  | { ok: false; error: 'invalid_email' | 'invalid_name' | 'invalid_wa' | 'invalid_idempotency_key' };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Nomor WA Indonesia format internasional digit saja: 628 + 7-12 digit.
const WA_RE = /^628\d{7,12}$/;

export function normalizeEmail(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

/** Normalisasi nomor WA tersimpan (08xx / +628xx / 628xx) ke digit
 * 628xx; mengembalikan '' bila tidak berbentuk nomor Indonesia. */
export function normalizeWaNumber(value: unknown): string {
  let digits = String(value ?? '').replace(/\D/g, '');
  if (digits.startsWith('0')) digits = `62${digits.slice(1)}`;
  else if (digits.startsWith('8')) digits = `62${digits}`;
  return WA_RE.test(digits) ? digits : '';
}

export function validateWaSignupInput(body: unknown): WaSignupValidation {
  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;

  const businessName = String(raw.businessName ?? '').trim().replace(/\s+/g, ' ');
  if (
    businessName.length < 2
    || businessName.length > 80
    // eslint-disable-next-line no-control-regex
    || /[\u0000-\u001f\u007f]/.test(businessName)
  ) {
    return { ok: false, error: 'invalid_name' };
  }

  const email = normalizeEmail(raw.email);
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    return { ok: false, error: 'invalid_email' };
  }

  // Kontrak: waNumber digit 628xx. Bentuk 08xx/+62 diterima lalu
  // dinormalisasi agar ikatan nomor konsisten satu format.
  const waNumber = normalizeWaNumber(raw.waNumber);
  if (!waNumber) return { ok: false, error: 'invalid_wa' };

  const idempotencyKey = String(raw.idempotencyKey ?? '').trim();
  if (idempotencyKey.length < 8 || idempotencyKey.length > 200) {
    return { ok: false, error: 'invalid_idempotency_key' };
  }

  return { ok: true, value: { businessName, email, waNumber, idempotencyKey } };
}

/** Slug katalog sama seperti halaman register: nama toko +
 * sufiks acak pendek agar unik. */
export function catalogSlugFor(businessName: string, randomSuffix: string): string {
  const base = businessName
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\w-]+/g, '')
    .replace(/--+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '');
  return `${base || 'toko'}-${randomSuffix}`;
}

export function trialEndsAtIso(nowMs: number): string {
  return new Date(nowMs + WA_SIGNUP_TRIAL_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

/** Kunci harian UTC untuk rate limit. */
export function rateLimitDay(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}
