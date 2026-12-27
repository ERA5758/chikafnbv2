// Provisioning MiraHub otomatis untuk toko Chika POS F&B.
//
// Pemicu (semuanya best-effort, tidak pernah menggagalkan aksi utama):
// 1. Toko baru dibuat (POST /api/register, trial 14 hari kuota Growth).
// 2. Admin toko pertama membuka Pengaturan -> Koneksi MiraHub
//    (GET /api/store/mirahub-connection) bila belum terhubung.
// 3. Sinkron kuota: checkout langganan lunas, bayar paket dari saldo
//    token/trial, aksi superadmin status/masa langganan, dan lazy
//    check saat Pengaturan Koneksi MiraHub dibuka (menangkap
//    trial/paket habis -> kuota 0/0).
// 4. Tombol eksplisit admin toko (pindah dari manual / sinkron ulang).
//
// Keamanan rotasi: setiap panggilan provisioning yang sah merotasi
// kredensial di MiraHub. Karena itu panggilan hanya dilakukan bila
// keputusan provisioning-core bilang perlu, respons sukses selalu
// ditimpa utuh terenkripsi (satu dokumen, transaksi), kegagalan
// respons tidak menyentuh simpanan lama, dan panggilan bersamaan
// untuk toko yang sama diserialkan (lock per toko dalam proses).
// Koneksi manual existing tidak pernah ditimpa diam-diam.
//
// Kredensial tenant disimpan TERENKRIPSI (AES-256-GCM, kunci HKDF
// dari FIREBASE_PRIVATE_KEY) di koleksi mirahubConnections yang
// server-only (firestore.rules menolak klien) dan tidak pernah
// dikembalikan ke klien — hanya status + 4 karakter terakhir API key.
// Caveat: bila FIREBASE_PRIVATE_KEY dirotasi, secret tersimpan tidak
// bisa didekripsi lagi dan admin memasang ulang koneksi manual /
// menekan Hubungkan ulang MiraHub.
//
// Env server (diisi pemilik platform di Vercel, jangan lewat chat):
// - MIRAHUB_PROVISIONING_SECRET: secret bersama provisioning (nilai
//   sama dengan di server MiraHub). Nama lama
//   CHIKA_PROVISIONING_SECRET tetap dibaca sebagai fallback bila
//   nama baru kosong; jangan isi keduanya dengan nilai berbeda.
// - MIRAHUB_BASE_URL: base URL MiraHub (default hub.era5758.biz.id).
// Tanpa secret, provisioning otomatis nonaktif dan cara manual tetap
// jalan dengan pesan jujur; registrasi toko tidak pernah gagal
// karenanya.

import {
  createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync,
  randomBytes, timingSafeEqual,
} from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import {
  PROVISIONING_FAILED_MESSAGE, PROVISIONING_SYNC_PENDING_MESSAGE,
  PROVISIONING_UNAVAILABLE_MESSAGE, PROVISIONING_WEBHOOK_URL,
  buildProvisioningPayload, parseProvisioningResponse,
  provisioningDecision, provisioningTarget, targetMatchesConnection,
  type ProvisioningConnectionLike, type ProvisioningStoreLike,
} from '../provisioning-core.ts';

export const HUB_CONNECTIONS_COLLECTION = 'mirahubConnections';
export const DEFAULT_MIRAHUB_BASE_URL = 'https://hub.era5758.biz.id';

export function mirahubBaseUrl(): string {
  const raw = (process.env.MIRAHUB_BASE_URL || '').trim().replace(/\/+$/, '');
  if (!raw) return DEFAULT_MIRAHUB_BASE_URL;
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:'
      || (url.protocol === 'http:'
        && (url.hostname === 'localhost' || url.hostname === '127.0.0.1'))) {
      return raw;
    }
  } catch { /* jatuh ke default */ }
  return DEFAULT_MIRAHUB_BASE_URL;
}

export function provisioningSecret(): string {
  return (process.env.MIRAHUB_PROVISIONING_SECRET || '').trim()
    || (process.env.CHIKA_PROVISIONING_SECRET || '').trim();
}

export function provisioningConfigured(): boolean {
  return Boolean(provisioningSecret());
}

// --- Enkripsi secret tenant (AES-256-GCM) ---------------------------------
// Format tersimpan: v1.<iv b64url>.<tag b64url>.<cipher b64url>

export function deriveHubKey(keyMaterial: string, purpose: string): Buffer {
  return Buffer.from(hkdfSync(
    'sha256',
    Buffer.from(keyMaterial.replace(/\\n/g, '\n'), 'utf8'),
    Buffer.from('chika-fnb-hub', 'utf8'),
    Buffer.from(purpose, 'utf8'),
    32,
  ));
}

export function encryptSecret(plaintext: string, keyMaterial: string): string {
  const key = deriveHubKey(keyMaterial, 'hub-secret-encryption-v1');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), enc.toString('base64url')].join('.');
}

export function decryptSecret(stored: string, keyMaterial: string): string | null {
  try {
    const [version, ivB64, tagB64, encB64] = String(stored || '').split('.');
    if (version !== 'v1' || !ivB64 || !tagB64 || !encB64) return null;
    const key = deriveHubKey(keyMaterial, 'hub-secret-encryption-v1');
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(encB64, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
}

/** sha256 hex webhook secret: menemukan toko pemilik secret pada
 * panggilan tool AI CS tanpa membuka secret toko lain. */
export function secretFingerprint(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

export function verifyMiraHubSignature(
  secret: string, rawBody: string, signature: string | null,
): boolean {
  if (!secret || !signature) return false;
  const expected = Buffer.from(
    'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex'),
  );
  const given = Buffer.from(String(signature).trim());
  return expected.length === given.length && timingSafeEqual(expected, given);
}

function hubKeyMaterial(): string {
  const material = process.env.FIREBASE_PRIVATE_KEY || '';
  if (!material) throw new Error('FIREBASE_NOT_CONFIGURED');
  return material;
}

// --- Dokumen koneksi -------------------------------------------------------

export interface HubConnection extends ProvisioningConnectionLike {
  storeId: string;
  apiKeyEnc: string;
  webhookSecretEnc: string;
  apiKeyLast4: string;
  webhookSecretFingerprint?: string;
  /** 'provisioning' (otomatis mengikuti paket) atau 'manual'
   * (ditempel admin toko; data lama tanpa field = manual dan tidak
   * pernah ditimpa provisioning diam-diam). */
  source?: 'provisioning' | 'manual';
  provisionedHubTenantId?: string;
  provisionedHubAppId?: string;
  provisionedOwnerEmail?: string;
  provisioningSyncError?: string;
  lastProvisionedAtMs?: number;
  connectedAtMs: number;
  updatedAtMs: number;
  lastWebhookAtMs: number;
  /** Keadaan merchant QRIS MiraHub terakhir diketahui dari pembuatan
   * invoice katalog: 'ready' | 'not_configured' | kosong=belum
   * terkonfirmasi. Untuk status jujur QRIS Katalog. */
  catalogMerchantState?: string;
  catalogMerchantName?: string;
  catalogMerchantCheckedAtMs?: number;
}

export async function getHubConnection(
  db: Firestore, storeId: string,
): Promise<HubConnection | null> {
  const snap = await db.collection(HUB_CONNECTIONS_COLLECTION).doc(storeId).get();
  if (!snap.exists) return null;
  const data = snap.data() as HubConnection;
  if (data.storeId !== storeId) return null;
  return data;
}

/** Simpan koneksi manual (cadangan): mengganti koneksi apa pun yang
 * ada, metadata provisioning dibersihkan agar sinkron otomatis tidak
 * menimpa koneksi ini. */
export async function saveManualHubConnection(
  db: Firestore, storeId: string, apiKey: string, webhookSecret: string,
): Promise<HubConnection> {
  const material = hubKeyMaterial();
  const existing = await getHubConnection(db, storeId);
  const now = Date.now();
  const doc: HubConnection = {
    storeId,
    apiKeyEnc: encryptSecret(apiKey, material),
    webhookSecretEnc: encryptSecret(webhookSecret, material),
    apiKeyLast4: apiKey.slice(-4),
    webhookSecretFingerprint: secretFingerprint(webhookSecret),
    source: 'manual',
    provisionedPlan: '',
    provisionedQuotaWhatsapp: 0,
    provisionedQuotaAi: 0,
    provisionedHubTenantId: '',
    provisionedHubAppId: '',
    provisionedOwnerEmail: '',
    provisioningSyncPending: false,
    provisioningSyncError: '',
    lastProvisionedAtMs: 0,
    lastProvisioningAttemptAtMs: existing?.lastProvisioningAttemptAtMs || 0,
    connectedAtMs: existing?.connectedAtMs || now,
    updatedAtMs: now,
    lastWebhookAtMs: existing?.lastWebhookAtMs || 0,
    catalogMerchantState: '',
    catalogMerchantName: '',
    catalogMerchantCheckedAtMs: 0,
  };
  await db.collection(HUB_CONNECTIONS_COLLECTION).doc(storeId).set(doc);
  return doc;
}

export interface ProvisionedHubMeta {
  plan: string;
  quotaWhatsapp: number;
  quotaAi: number;
  hubTenantId: string;
  hubAppId: string;
  ownerEmail: string;
  syncPending?: boolean;
  syncError?: string;
}

/**
 * Simpan kredensial hasil provisioning: SATU dokumen ditimpa utuh
 * dalam transaksi (atomik) — tidak ada keadaan setengah tersimpan
 * (apiKey baru + webhook secret lama). Setiap respons provisioning
 * sukses merotasi kredensial di MiraHub, jadi fungsi ini wajib
 * dipanggil untuk setiap respons sukses sebelum koneksi dipakai.
 */
export async function saveProvisionedHubConnection(
  db: Firestore, storeId: string, apiKey: string, webhookSecret: string,
  meta: ProvisionedHubMeta,
): Promise<HubConnection> {
  const material = hubKeyMaterial();
  const ref = db.collection(HUB_CONNECTIONS_COLLECTION).doc(storeId);
  const now = Date.now();
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const existing = snap.exists ? snap.data() as HubConnection : null;
    const next: HubConnection = {
      storeId,
      apiKeyEnc: encryptSecret(apiKey, material),
      webhookSecretEnc: encryptSecret(webhookSecret, material),
      apiKeyLast4: apiKey.slice(-4),
      webhookSecretFingerprint: secretFingerprint(webhookSecret),
      source: 'provisioning',
      provisionedPlan: meta.plan,
      provisionedQuotaWhatsapp: meta.quotaWhatsapp,
      provisionedQuotaAi: meta.quotaAi,
      provisionedHubTenantId: meta.hubTenantId,
      provisionedHubAppId: meta.hubAppId,
      provisionedOwnerEmail: meta.ownerEmail,
      provisioningSyncPending: Boolean(meta.syncPending),
      provisioningSyncError: meta.syncError || '',
      lastProvisionedAtMs: now,
      lastProvisioningAttemptAtMs: now,
      connectedAtMs: existing?.connectedAtMs || now,
      updatedAtMs: now,
      lastWebhookAtMs: existing?.lastWebhookAtMs || 0,
      catalogMerchantState: existing?.catalogMerchantState || '',
      catalogMerchantName: existing?.catalogMerchantName || '',
      catalogMerchantCheckedAtMs: existing?.catalogMerchantCheckedAtMs || 0,
    };
    tx.set(ref, next);
    return next;
  });
}

/** Tandai/batalkan status sinkron provisioning tertunda tanpa
 * menyentuh kredensial tersimpan. Hanya koneksi sumber provisioning. */
export async function markProvisioningSyncPending(
  db: Firestore, storeId: string, pending: boolean, safeError: string,
): Promise<void> {
  const existing = await getHubConnection(db, storeId);
  if (!existing || existing.source !== 'provisioning') return;
  const now = Date.now();
  await db.collection(HUB_CONNECTIONS_COLLECTION).doc(storeId).set({
    provisioningSyncPending: pending,
    provisioningSyncError: pending ? safeError.slice(0, 300) : '',
    lastProvisioningAttemptAtMs: now,
    updatedAtMs: now,
  }, { merge: true });
}

export async function deleteHubConnection(
  db: Firestore, storeId: string,
): Promise<boolean> {
  const existing = await getHubConnection(db, storeId);
  if (!existing) return false;
  await db.collection(HUB_CONNECTIONS_COLLECTION).doc(storeId).delete();
  return true;
}

/** Dekripsi kredensial toko; null bila belum terhubung/gagal dekripsi. */
export function hubCredentials(conn: HubConnection | null):
  { apiKey: string; webhookSecret: string } | null {
  if (!conn) return null;
  const material = hubKeyMaterial();
  const apiKey = decryptSecret(conn.apiKeyEnc, material);
  const webhookSecret = decryptSecret(conn.webhookSecretEnc, material);
  if (!apiKey || !webhookSecret) return null;
  return { apiKey, webhookSecret };
}

/** Bentuk koneksi yang aman dikembalikan ke klien: tanpa secret. */
export function publicProvisioningConnection(
  conn: HubConnection | null,
  extra: { ownerEmail: string; provisioningMessage?: string },
) {
  const base = {
    provisioningAvailable: provisioningConfigured(),
    provisioningMessage: extra.provisioningMessage || '',
    ownerEmail: extra.ownerEmail,
    hubDashboardUrl: mirahubBaseUrl(),
    webhookUrl: PROVISIONING_WEBHOOK_URL,
  };
  if (!conn) {
    return {
      ...base,
      connected: false, apiKeyMasked: '', connectedAtMs: 0,
      lastWebhookAtMs: 0, source: '' as string, provisionedPlan: '',
      provisionedQuotaWhatsapp: 0, provisionedQuotaAi: 0,
      provisioningSyncPending: false, provisioningSyncError: '',
      lastProvisionedAtMs: 0,
      catalogMerchantState: 'unknown', catalogMerchantName: '',
      catalogMerchantCheckedAtMs: 0,
      credentialsUsable: null as boolean | null,
    };
  }
  return {
    ...base,
    connected: true,
    apiKeyMasked: conn.apiKeyLast4 ? `••••${conn.apiKeyLast4}` : '••••',
    connectedAtMs: conn.connectedAtMs || 0,
    lastWebhookAtMs: conn.lastWebhookAtMs || 0,
    source: conn.source === 'provisioning' ? 'provisioning' : 'manual',
    provisionedPlan: conn.provisionedPlan || '',
    provisionedQuotaWhatsapp: Number(conn.provisionedQuotaWhatsapp || 0),
    provisionedQuotaAi: Number(conn.provisionedQuotaAi || 0),
    provisioningSyncPending: Boolean(conn.provisioningSyncPending),
    provisioningSyncError: conn.provisioningSyncError || '',
    lastProvisionedAtMs: conn.lastProvisionedAtMs || 0,
    catalogMerchantState:
      conn.catalogMerchantState === 'ready' || conn.catalogMerchantState === 'not_configured'
        ? conn.catalogMerchantState
        : 'unknown',
    catalogMerchantName: conn.catalogMerchantName || '',
    catalogMerchantCheckedAtMs: conn.catalogMerchantCheckedAtMs || 0,
    credentialsUsable: (() => {
      const material = process.env.FIREBASE_PRIVATE_KEY || '';
      if (!material || !conn.apiKeyEnc || !conn.webhookSecretEnc) return null;
      return Boolean(
        decryptSecret(conn.apiKeyEnc, material)
        && decryptSecret(conn.webhookSecretEnc, material),
      );
    })() as boolean | null,
  };
}

// --- Provisioning otomatis -------------------------------------------------

export interface ProvisioningDeps {
  fetchFn: typeof fetch;
  secret: string;
  baseUrl: string;
  loadStore: (storeId: string) => Promise<ProvisioningStoreLike | null>;
  loadConnection: (storeId: string) => Promise<HubConnection | null>;
  saveProvisioned: (
    store: ProvisioningStoreLike,
    credentials: { apiKey: string; webhookSecret: string },
    meta: ProvisionedHubMeta,
  ) => Promise<HubConnection>;
  markSyncPending: (
    storeId: string, pending: boolean, safeError: string,
  ) => Promise<void>;
  now: () => number;
}

async function defaultDeps(ownerEmailHint?: string): Promise<ProvisioningDeps> {
  // Impor dinamis: modul ini juga diimpor jalur registrasi/langganan
  // dan dites dengan dependensi mock tanpa Firestore.
  const { getFirebaseAdmin } = await import('./firebase-admin');
  const { db } = getFirebaseAdmin();
  return {
    fetchFn: fetch,
    secret: provisioningSecret(),
    baseUrl: mirahubBaseUrl(),
    loadStore: async (storeId) => {
      const snap = await db.collection('stores').doc(storeId).get();
      if (!snap.exists) return null;
      const store = snap.data() ?? {};
      if (store.storeType && store.storeType !== 'fnb') return null;
      // Email owner = admin pertama toko (klaim dashboard MiraHub
      // memakai email terverifikasi yang sama).
      let ownerEmail = ownerEmailHint || '';
      const adminUids = Array.isArray(store.adminUids) ? store.adminUids : [];
      if (!ownerEmail && adminUids[0]) {
        const userSnap = await db.collection('users').doc(String(adminUids[0])).get();
        ownerEmail = String(userSnap.data()?.email || '');
      }
      return {
        storeId,
        storeName: String(store.name || ''),
        ownerEmail,
        subscriptionPlan: store.subscriptionPlan,
        subscriptionBilling: store.subscriptionBilling,
        subscriptionExpiry: store.subscriptionExpiry,
        catalogSubscriptionExpiry: store.catalogSubscriptionExpiry,
        status: store.status,
      };
    },
    loadConnection: (storeId) => getHubConnection(db, storeId),
    saveProvisioned: (store, credentials, meta) =>
      saveProvisionedHubConnection(
        db, store.storeId, credentials.apiKey, credentials.webhookSecret, meta,
      ),
    markSyncPending: (storeId, pending, safeError) =>
      markProvisioningSyncPending(db, storeId, pending, safeError),
    now: () => Date.now(),
  };
}

export type ProvisioningStatus =
  | 'provisioned'   // baru saja provisioning/sinkron sukses tersimpan
  | 'already'       // sudah tersinkron, tidak ada panggilan/rotasi
  | 'manual'        // koneksi manual existing dibiarkan
  | 'unavailable'   // env kosong / MiraHub provisioning nonaktif
  | 'failed'        // panggilan gagal; koneksi lama tetap dipakai
  | 'skipped';      // toko tidak ada/bukan F&B / ownerEmail tidak valid

export interface ProvisioningResult {
  status: ProvisioningStatus;
  connection: HubConnection | null;
  ownerEmail: string;
  /** Pesan jujur aman untuk tenant ('' bila tidak perlu ditampilkan). */
  message: string;
  syncPending: boolean;
}

// Serialisasi per toko dalam satu proses: dua pemicu bersamaan
// (mis. registrasi + halaman koneksi) tidak boleh sama-sama merotasi
// lalu menyimpan kredensial yang sudah mati.
const storeLocks = new Map<string, Promise<unknown>>();
function withStoreLock<T>(storeId: string, fn: () => Promise<T>): Promise<T> {
  const previous = storeLocks.get(storeId) || Promise.resolve();
  const run = previous.catch(() => undefined).then(fn);
  storeLocks.set(storeId, run.catch(() => undefined));
  return run;
}

export interface EnsureProvisioningOptions {
  /** true = tombol eksplisit admin toko (boleh menimpa manual,
   * melewati jeda retry, dan memaksa rotasi/sinkron ulang). */
  explicit?: boolean;
  /** Email owner bila pemanggil sudah tahu (mis. registrasi). */
  ownerEmail?: string;
  deps?: ProvisioningDeps;
}

/**
 * Pastikan toko terhubung MiraHub otomatis + kuota tersinkron
 * mengikuti paket. Tidak pernah melempar: semua kegagalan menjadi
 * status + pesan jujur, koneksi lama tidak diubah, aksi utama
 * pemanggil (registrasi/checkout) tidak pernah gagal karenanya.
 */
export async function ensureHubProvisioning(
  storeId: string,
  options: EnsureProvisioningOptions = {},
): Promise<ProvisioningResult> {
  const deps = options.deps
    || await defaultDeps(options.ownerEmail).catch(() => null);
  if (!deps) {
    return {
      status: 'failed', connection: null, ownerEmail: options.ownerEmail || '',
      message: PROVISIONING_FAILED_MESSAGE, syncPending: false,
    };
  }
  return withStoreLock(storeId, async () => {
    const now = deps.now();
    const store = await deps.loadStore(storeId).catch(() => null);
    if (!store) {
      return {
        status: 'skipped' as const, connection: null,
        ownerEmail: options.ownerEmail || '', message: '', syncPending: false,
      };
    }
    const target = provisioningTarget(store, now);
    // Baca ulang di dalam lock: pemicu bersamaan yang antre tidak
    // boleh memakai potret lama lalu merotasi kredensial sia-sia.
    let connection = await deps.loadConnection(storeId).catch(() => null);
    const decision = provisioningDecision({
      store, target, connection,
      explicit: Boolean(options.explicit), nowMs: now,
    });
    const base = { connection, ownerEmail: store.ownerEmail };

    if (decision === 'no-owner-email') {
      return {
        ...base, status: 'skipped' as const,
        message: connection ? '' : PROVISIONING_UNAVAILABLE_MESSAGE,
        syncPending: false,
      };
    }
    if (decision === 'manual') {
      return { ...base, status: 'manual' as const, message: '', syncPending: false };
    }
    if (decision === 'already') {
      // Paket kembali ke keadaan tersimpan sesudah sinkron tertunda:
      // bersihkan tanda tertunda tanpa merotasi kredensial.
      if (connection?.provisioningSyncPending
        && targetMatchesConnection(target, connection)) {
        await deps.markSyncPending(storeId, false, '').catch(() => undefined);
        connection = {
          ...connection, provisioningSyncPending: false,
          provisioningSyncError: '',
        };
      }
      return {
        connection, ownerEmail: store.ownerEmail,
        status: 'already' as const, message: '', syncPending: false,
      };
    }
    if (decision === 'retry-later') {
      return {
        ...base, status: 'failed' as const,
        message: PROVISIONING_SYNC_PENDING_MESSAGE, syncPending: true,
      };
    }

    // decision === 'provision'
    if (!deps.secret) {
      if (connection?.source === 'provisioning') {
        await deps.markSyncPending(
          storeId, true, PROVISIONING_SYNC_PENDING_MESSAGE,
        ).catch(() => undefined);
        return {
          connection: { ...connection, provisioningSyncPending: true },
          ownerEmail: store.ownerEmail,
          status: 'unavailable' as const,
          message: PROVISIONING_SYNC_PENDING_MESSAGE, syncPending: true,
        };
      }
      return {
        ...base, status: 'unavailable' as const,
        message: PROVISIONING_UNAVAILABLE_MESSAGE, syncPending: false,
      };
    }

    let status = 0;
    let json: Record<string, unknown> = {};
    try {
      const res = await deps.fetchFn(
        `${deps.baseUrl.replace(/\/+$/, '')}/api/provisioning/tenants`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(10_000),
          headers: {
            'Content-Type': 'application/json',
            'X-MiraHub-Provisioning-Secret': deps.secret,
          },
          body: JSON.stringify(buildProvisioningPayload(store, target)),
        },
      );
      status = res.status;
      json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    } catch {
      status = 0;
    }

    const parsed = status === 0
      ? {
        ok: false as const, code: 'rejected' as const,
        message: PROVISIONING_FAILED_MESSAGE,
      }
      : parseProvisioningResponse(status, json);

    if (!parsed.ok) {
      // Respons gagal: simpanan lama TIDAK disentuh. Untuk koneksi
      // provisioning tandai sinkron tertunda agar tampil jujur dan
      // dicoba lagi sesudah jeda / tombol eksplisit.
      if (connection?.source === 'provisioning') {
        await deps.markSyncPending(
          storeId, true, PROVISIONING_SYNC_PENDING_MESSAGE,
        ).catch(() => undefined);
        return {
          connection: {
            ...connection, provisioningSyncPending: true,
            provisioningSyncError: PROVISIONING_SYNC_PENDING_MESSAGE,
            lastProvisioningAttemptAtMs: now,
          },
          ownerEmail: store.ownerEmail,
          status: parsed.code === 'disabled'
            ? 'unavailable' as const : 'failed' as const,
          message: PROVISIONING_SYNC_PENDING_MESSAGE, syncPending: true,
        };
      }
      return {
        ...base,
        status: parsed.code === 'disabled'
          ? 'unavailable' as const : 'failed' as const,
        message: parsed.message, syncPending: false,
      };
    }

    // Sukses = kredensial sudah terotasi di MiraHub. Simpan utuh
    // sekarang; bila simpan gagal, tandai tertunda dan minta coba
    // lagi (percobaan berikutnya merotasi + menyimpan yang baru).
    const quotaMismatch = parsed.quota !== null
      && (parsed.quota.whatsapp !== target.quota.whatsapp
        || parsed.quota.ai !== target.quota.ai
        || (parsed.plan !== '' && parsed.plan !== target.plan));
    try {
      const saved = await deps.saveProvisioned(store, parsed.credentials, {
        plan: target.plan,
        quotaWhatsapp: target.quota.whatsapp,
        quotaAi: target.quota.ai,
        hubTenantId: parsed.hubTenantId,
        hubAppId: parsed.hubAppId,
        ownerEmail: store.ownerEmail,
        syncPending: quotaMismatch,
        syncError: quotaMismatch ? PROVISIONING_SYNC_PENDING_MESSAGE : '',
      });
      return {
        status: 'provisioned' as const, connection: saved,
        ownerEmail: store.ownerEmail,
        message: quotaMismatch ? PROVISIONING_SYNC_PENDING_MESSAGE : '',
        syncPending: quotaMismatch,
      };
    } catch {
      await deps.markSyncPending(
        storeId, true, PROVISIONING_SYNC_PENDING_MESSAGE,
      ).catch(() => undefined);
      return {
        status: 'failed' as const,
        connection: connection
          ? { ...connection, provisioningSyncPending: true }
          : connection,
        ownerEmail: store.ownerEmail,
        message: 'Koneksi otomatis dibuat tetapi gagal disimpan. '
          + 'Tekan Hubungkan ulang MiraHub untuk mencoba lagi, '
          + 'atau pakai cara manual.',
        syncPending: true,
      };
    }
  });
}
