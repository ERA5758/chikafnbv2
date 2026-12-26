// Orkestrasi POST /api/wa-signup: membuat akun pelanggan Chika POS
// F&B dari chat WhatsApp (AI CS Mira Hub memanggil server-to-server
// dengan header x-wa-signup-secret), pelanggan memasang password
// sendiri lewat link set-password yang dikirim AI CS ke chat.
//
// Jalur pembuatan toko SAMA seperti registrasi normal
// (POST /api/register): Firebase Auth user + klaim admin, dokumen
// stores/{uid} trial 14 hari paket Growth (storeType 'fnb', alur
// dapur), users/{uid}, bonus token toko baru, lalu provisioning
// MiraHub otomatis best-effort (ensureHubProvisioning, kuota
// mengikuti paket/trial Growth). Bedanya hanya: password acak kuat
// yang tidak pernah dikirim/disimpan terbaca, lokasi katalog slug
// dibuat server, dan nomor WA diikat ke user/toko.
//
// Anti-abuse + idempotensi di Firestore server-only (rules menolak
// klien): wa_signups/{hash idempotencyKey}, wa_signup_wa/{waNumber}
// (trial F&B per nomor), wa_signup_rate/{scope}. Password dan
// setPasswordLink tidak pernah disimpan/dilog.
//
// File ini hanya bergantung pada wa-signup-core + node:crypto agar
// bisa diuji mock (scripts/test-wa-signup.mjs); dependensi asli
// (Firebase Admin, provisioning) di wa-signup-firestore.ts.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  WA_SIGNUP_APP,
  WA_SIGNUP_DAILY_CREATE_LIMIT,
  WA_SIGNUP_DAILY_LINK_LIMIT,
  catalogSlugFor,
  normalizeEmail,
  normalizeWaNumber,
  rateLimitDay,
  trialEndsAtIso,
  validateWaSignupInput,
  type WaSignupInput,
} from '../wa-signup-core.ts';

export type WaSignupSecretCheck = 'ok' | 'not_configured' | 'unauthorized';

/** Cek header x-wa-signup-secret terhadap env WA_SIGNUP_SECRET,
 * timing-safe (hash kedua sisi agar panjang tidak bocor). */
export function checkWaSignupSecret(
  provided: string | null | undefined,
  configured: string | undefined,
): WaSignupSecretCheck {
  const expected = String(configured ?? '').trim();
  if (!expected) return 'not_configured';
  const given = String(provided ?? '');
  if (!given) return 'unauthorized';
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b) ? 'ok' : 'unauthorized';
}

export interface WaSignupRecord {
  email: string;
  waNumber: string;
  businessName: string;
  status: 'pending' | 'created';
  uid?: string;
  storeId?: string;
  trialEndsAt?: string;
}

/** Ikatan nomor WA ke trial F&B yang sudah pernah dipakai. */
export interface WaTrialBinding {
  email: string;
  uid: string;
  storeId: string;
}

export interface WaSignupDeps {
  now: () => number;
  loginUrl: string;
  randomPassword: () => string;
  randomSuffix: () => string;
  getSignupByKey: (keyHash: string) => Promise<WaSignupRecord | null>;
  saveSignup: (keyHash: string, record: WaSignupRecord) => Promise<void>;
  /** Trial F&B yang terikat nomor ini (wa_signup_wa, atau user
   * registrasi normal ber-whatsapp sama dengan toko F&B trial).
   * Ikatan toko retail di Firestore bersama tidak dihitung. */
  findWaTrialBinding: (waNumber: string) => Promise<WaTrialBinding | null>;
  getAuthUserByEmail: (email: string) => Promise<{ uid: string; email: string } | null>;
  getUserDoc: (uid: string) => Promise<Record<string, unknown> | null>;
  getStore: (storeId: string) => Promise<Record<string, unknown> | null>;
  createAuthUser: (input: {
    email: string; password: string; displayName: string;
  }) => Promise<{ uid: string }>;
  setAdminClaims: (uid: string) => Promise<void>;
  getBonusTokens: () => Promise<number>;
  /** Batch atomik stores+users+wa_signups+wa_signup_wa, field toko
   * sama seperti /api/register. */
  createStoreBundle: (input: {
    uid: string;
    email: string;
    businessName: string;
    waNumber: string;
    catalogSlug: string;
    bonusTokens: number;
    trialEndsAt: string;
    nowIso: string;
    keyHash: string;
  }) => Promise<void>;
  /** Provisioning MiraHub otomatis (best-effort, idempotent). */
  ensureProvisioning: (storeId: string, ownerEmail: string) => Promise<void>;
  generateSetPasswordLink: (email: string) => Promise<string>;
  /** true bila kuota scope hari ini masih ada (sekalian dihitung). */
  consumeRateLimit: (scope: string, limit: number) => Promise<boolean>;
}

export interface WaSignupResult {
  status: number;
  body: Record<string, unknown>;
}

function fail(status: number, error: string): WaSignupResult {
  return { status, body: { ok: false, error } };
}

export function idempotencyKeyHash(idempotencyKey: string): string {
  return createHash('sha256').update(idempotencyKey).digest('hex');
}

export function defaultRandomPassword(): string {
  // 32 byte acak; tidak pernah dikirim ke siapa pun — pelanggan
  // memasang password sendiri lewat link set-password.
  return `${randomBytes(32).toString('base64url')}Aa1!`;
}

export async function handleWaSignup(
  body: unknown,
  deps: WaSignupDeps,
): Promise<WaSignupResult> {
  const validation = validateWaSignupInput(body);
  if (!validation.ok) return fail(400, validation.error);
  const input: WaSignupInput = validation.value;
  const { businessName, email, waNumber } = input;
  const keyHash = idempotencyKeyHash(input.idempotencyKey);
  const day = rateLimitDay(deps.now());

  try {
    const existing = await deps.getSignupByKey(keyHash);
    if (existing && (normalizeEmail(existing.email) !== email || existing.waNumber !== waNumber)) {
      // Kunci sama dipakai ulang untuk identitas lain: jangan
      // bocorkan link/akun pemilik kunci pertama.
      return fail(409, 'idempotency_conflict');
    }

    const waBinding = await deps.findWaTrialBinding(waNumber);
    const boundToThisEmail = Boolean(
      waBinding && normalizeEmail(waBinding.email) === email,
    );
    if (waBinding && !boundToThisEmail) {
      // Nomor ini sudah pernah trial Chika F&B dengan email lain.
      return fail(429, 'wa_trial_exists');
    }

    const authUser = await deps.getAuthUserByEmail(email);

    if (!authUser && waBinding) {
      // Trial nomor+email ini sudah pernah dibuat tetapi user Auth
      // sudah tidak ada: trial tidak diberikan dua kali.
      return fail(429, 'wa_trial_exists');
    }

    if (authUser) {
      const uid = authUser.uid;
      const [store, userDoc] = await Promise.all([
        deps.getStore(uid),
        deps.getUserDoc(uid),
      ]);
      const waBoundToAccount = boundToThisEmail
        || normalizeWaNumber(userDoc?.whatsapp) === waNumber
        || normalizeWaNumber(userDoc?.waNumber) === waNumber
        || normalizeWaNumber(store?.waNumber) === waNumber
        // Percobaan kita sendiri yang putus di tengah (pending
        // tersimpan sebelum user Auth dibuat).
        || Boolean(existing && existing.status === 'pending');

      if (!waBoundToAccount) {
        // Email terdaftar dan nomor WA tidak terikat akun itu:
        // tanpa link, agar link reset tidak bocor ke nomor lain.
        return fail(409, 'email_registered');
      }

      if (store) {
        const linkAllowed = await deps.consumeRateLimit(
          `link:${waNumber}:${day}`, WA_SIGNUP_DAILY_LINK_LIMIT,
        );
        if (!linkAllowed) return fail(429, 'rate_limited');
        const setPasswordLink = await deps.generateSetPasswordLink(email);
        const alreadyCreated = existing?.status === 'created';
        if (alreadyCreated) {
          // Provisioning mungkin gagal di percobaan pertama;
          // ensure idempotent dan tidak merotasi bila sudah sinkron.
          await deps.ensureProvisioning(uid, email).catch(() => undefined);
        }
        return {
          status: 200,
          body: {
            ok: true,
            status: alreadyCreated ? 'already_created' : 'reset_link',
            app: WA_SIGNUP_APP,
            loginUrl: deps.loginUrl,
            setPasswordLink,
            ...(typeof store.subscriptionExpiry === 'string'
              ? { trialEndsAt: store.subscriptionExpiry }
              : {}),
          },
        };
      }

      // User Auth jadi, toko belum (putus di tengah): lanjutkan
      // pembuatan toko untuk uid yang sama, jangan buat user dobel.
      return await createStoreForUser(uid, input, keyHash, day, deps, false);
    }

    // Akun benar-benar baru.
    const linkAllowed = await deps.consumeRateLimit(
      `link:${waNumber}:${day}`, WA_SIGNUP_DAILY_LINK_LIMIT,
    );
    if (!linkAllowed) return fail(429, 'rate_limited');
    const createAllowed = await deps.consumeRateLimit(
      `create:${day}`, WA_SIGNUP_DAILY_CREATE_LIMIT,
    );
    if (!createAllowed) return fail(429, 'rate_limited');

    // Catat pending SEBELUM user Auth dibuat, supaya retry sesudah
    // kegagalan tengah jalan dikenali sebagai percobaan yang sama
    // (bukan email_registered) dan bisa dilanjutkan.
    await deps.saveSignup(keyHash, {
      email, waNumber, businessName, status: 'pending',
    });

    let uid: string;
    try {
      const created = await deps.createAuthUser({
        email,
        password: deps.randomPassword(),
        displayName: businessName,
      });
      uid = created.uid;
    } catch (error) {
      const code = (error as { code?: string })?.code;
      if (code !== 'auth/email-already-exists') throw error;
      // Balapan dua percobaan bersamaan: user sudah dibuat
      // percobaan lain — lanjutkan dari uid itu, jangan dobel.
      const raced = await deps.getAuthUserByEmail(email);
      if (!raced) throw error;
      uid = raced.uid;
      const store = await deps.getStore(uid);
      if (store) {
        const setPasswordLink = await deps.generateSetPasswordLink(email);
        return {
          status: 200,
          body: {
            ok: true,
            status: 'already_created',
            app: WA_SIGNUP_APP,
            loginUrl: deps.loginUrl,
            setPasswordLink,
            ...(typeof store.subscriptionExpiry === 'string'
              ? { trialEndsAt: store.subscriptionExpiry }
              : {}),
          },
        };
      }
    }

    await deps.saveSignup(keyHash, {
      email, waNumber, businessName, status: 'pending', uid, storeId: uid,
    });
    return await createStoreForUser(uid, input, keyHash, day, deps, true);
  } catch (error) {
    // Jangan log body/link/password; cukup kode error server.
    console.error(
      'wa-signup failed:',
      (error as { code?: string })?.code || 'internal_error',
    );
    return fail(500, 'internal_error');
  }
}

async function createStoreForUser(
  uid: string,
  input: WaSignupInput,
  keyHash: string,
  day: string,
  deps: WaSignupDeps,
  linkAlreadyCounted: boolean,
): Promise<WaSignupResult> {
  if (!linkAlreadyCounted) {
    const linkAllowed = await deps.consumeRateLimit(
      `link:${input.waNumber}:${day}`, WA_SIGNUP_DAILY_LINK_LIMIT,
    );
    if (!linkAllowed) return fail(429, 'rate_limited');
  }

  await deps.setAdminClaims(uid);
  const nowMs = deps.now();
  const trialEndsAt = trialEndsAtIso(nowMs);
  const bonusTokens = await deps.getBonusTokens().catch(() => 0);
  await deps.createStoreBundle({
    uid,
    email: input.email,
    businessName: input.businessName,
    waNumber: input.waNumber,
    catalogSlug: catalogSlugFor(input.businessName, deps.randomSuffix()),
    bonusTokens,
    trialEndsAt,
    nowIso: new Date(nowMs).toISOString(),
    keyHash,
  });

  // Provisioning MiraHub otomatis mengikuti trial (kuota Growth),
  // best-effort sama seperti /api/register: gagal tidak
  // menggagalkan pendaftaran, owner bisa menghubungkan dari
  // Pengaturan -> Koneksi MiraHub sesudah login pertama.
  await deps.ensureProvisioning(uid, input.email).catch(() => undefined);

  const setPasswordLink = await deps.generateSetPasswordLink(input.email);
  return {
    status: 200,
    body: {
      ok: true,
      status: 'created',
      app: WA_SIGNUP_APP,
      loginUrl: deps.loginUrl,
      setPasswordLink,
      trialEndsAt,
    },
  };
}
