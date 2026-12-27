// Inti provisioning MiraHub otomatis untuk Chika POS F&B — fungsi
// murni tanpa Firestore/jaringan agar bisa dites langsung.
//
// Kontrak API MiraHub (sisi MiraHub sudah live):
// - POST {base}/api/provisioning/tenants
//   Header X-MiraHub-Provisioning-Secret: <secret bersama env server>
//   Body { product:'chika-fnb', externalTenantId, tenantName,
//          ownerEmail, plan:'trial|starter|growth|bisnis',
//          quota:{ whatsapp, ai }, webhookUrl }
// - Respons 201/200 { ok, created,
//     tenant:{ tenantId, plan, quota, status, billing:'included' },
//     app:{ appId, appType:'chika_pos_fnb', webhookUrl },
//     credentials:{ apiKey, webhookSecret }, credentialsRotated:true }
// - PENTING: setiap panggilan sah MEROTASI kredensial; kredensial lama
//   langsung tidak berlaku. Karena itu pemanggil wajib menimpa simpanan
//   terenkripsi dari setiap respons sukses dan tidak boleh memanggil
//   provisioning berulang tanpa kebutuhan (kuota/paket berubah, koneksi
//   belum ada, atau permintaan eksplisit admin toko).
// - Env secret kosong di MiraHub -> 503; secret salah -> 401.
// Harga paket Chika POS sudah termasuk MiraHub: tenant provisioning
// tidak melihat harga paket MiraHub, hanya kuota + top-up. Owner login
// dashboard MiraHub dengan email terverifikasi = ownerEmail toko untuk
// pairing WhatsApp + mengatur QRIS.

import { planById, TRIAL_PLAN_ID } from './subscription-plans.ts';

export type ProvisioningPlanId = 'trial' | 'starter' | 'growth' | 'bisnis';

export interface ProvisioningQuota { whatsapp: number; ai: number }
export interface ProvisioningTarget {
  plan: ProvisioningPlanId;
  quota: ProvisioningQuota;
  /** Paket/trial habis, toko nonaktif, atau belum ada paket: kuota 0/0. */
  expired: boolean;
}

/** Bentuk paket toko yang relevan (dokumen stores). */
export interface StorePlanLike {
  subscriptionPlan?: unknown;
  subscriptionBilling?: unknown;
  subscriptionExpiry?: unknown;
  catalogSubscriptionExpiry?: unknown;
  status?: unknown;
}

/** Kuota MiraHub per paket Chika POS F&B (sumber: subscription-plans.ts,
 * terkunci 24 Des 2026): Trial kuota Growth 1.500/1.000, Starter
 * 300/0 (tanpa AI), Growth 1.500/1.000, Bisnis 4.500/3.000. */
export function quotaForPlan(plan: ProvisioningPlanId): ProvisioningQuota {
  const source = planById(plan === 'trial' ? TRIAL_PLAN_ID : plan);
  return {
    whatsapp: source?.whatsappQuotaMonthly ?? 0,
    ai: source?.aiQuotaMonthly ?? 0,
  };
}

function expiryMs(store: StorePlanLike): number {
  const raw = store.subscriptionExpiry || store.catalogSubscriptionExpiry;
  const ms = typeof raw === 'string' ? Date.parse(raw) : NaN;
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Target provisioning toko saat ini mengikuti paketnya.
 * - Trial aktif: label 'trial', kuota Growth.
 * - Paket aktif: label + kuota paket itu.
 * - Paket/trial habis atau toko dinonaktifkan superadmin: label paket
 *   terakhir, kuota 0/0 agar WhatsApp/AI berhenti.
 * - Toko lama belum punya paket: label 'starter' kuota 0/0 (tenant
 *   tetap dibuat agar upgrade berikutnya tinggal sinkron kuota).
 */
export function provisioningTarget(
  store: StorePlanLike, nowMs = Date.now(),
): ProvisioningTarget {
  const plan = planById(store.subscriptionPlan);
  const isTrial = store.subscriptionBilling === 'trial';
  const label: ProvisioningPlanId = isTrial
    ? 'trial'
    : plan ? plan.id : 'starter';
  const expiresAtMs = expiryMs(store);
  const expired = store.status === 'inactive'
    || !plan
    || expiresAtMs <= nowMs;
  return {
    plan: label,
    quota: expired ? { whatsapp: 0, ai: 0 } : quotaForPlan(label),
    expired,
  };
}

/** Webhook yang didaftarkan ke MiraHub saat provisioning (kontrak).
 * Domain vercel.app lama tetap diterima route webhook yang sama. */
export const PROVISIONING_WEBHOOK_URL =
  'https://fnb.era5758.biz.id/api/webhooks/mirahub';

export interface ProvisioningStoreLike extends StorePlanLike {
  storeId: string;
  storeName: string;
  ownerEmail: string;
}

export function buildProvisioningPayload(
  store: ProvisioningStoreLike, target: ProvisioningTarget,
): Record<string, unknown> {
  return {
    product: 'chika-fnb',
    externalTenantId: store.storeId,
    tenantName: (store.storeName || 'Toko saya').slice(0, 120),
    ownerEmail: store.ownerEmail,
    plan: target.plan,
    quota: { whatsapp: target.quota.whatsapp, ai: target.quota.ai },
    webhookUrl: PROVISIONING_WEBHOOK_URL,
  };
}

export interface ProvisioningCredentials {
  apiKey: string;
  webhookSecret: string;
}

export interface ProvisioningSuccess {
  ok: true;
  created: boolean;
  hubTenantId: string;
  hubAppId: string;
  plan: string;
  quota: ProvisioningQuota | null;
  credentials: ProvisioningCredentials;
}

export type ProvisioningFailureCode =
  | 'disabled' | 'unauthorized' | 'rejected' | 'invalid_response';

export interface ProvisioningFailure {
  ok: false;
  code: ProvisioningFailureCode;
  /** Pesan jujur aman untuk tenant: tanpa secret/error mentah. */
  message: string;
}

export const PROVISIONING_UNAVAILABLE_MESSAGE =
  'Provisioning otomatis belum aktif. Pakai cara manual di bawah: '
  + 'tempel API key + webhook secret dari dashboard MiraHub.';
export const PROVISIONING_FAILED_MESSAGE =
  'Hubungkan ulang MiraHub gagal. Koneksi yang sudah ada tidak '
  + 'diubah; coba lagi beberapa saat, atau pakai cara manual di bawah.';
export const PROVISIONING_SYNC_PENDING_MESSAGE =
  'Sinkron kuota MiraHub tertunda. Koneksi lama tetap dipakai; '
  + 'tekan Hubungkan ulang MiraHub untuk mencoba lagi sekarang, '
  + 'atau tunggu sinkron otomatis berikutnya.';

/**
 * Panduan tindakan dari status nyata koneksi + notifikasi WhatsApp
 * terakhir, agar dua masalah yang sering tertukar dibedakan jelas:
 * - Nomor WhatsApp keluar/logout (belum pairing): perbaikannya
 *   pairing ulang di hub.era5758.biz.id; provisioning ulang TIDAK
 *   memperbaiki pairing.
 * - Koneksi MiraHub hilang/belum ada, kredensial ditolak, atau
 *   sinkron tertunda: perbaikannya tombol Hubungkan ulang MiraHub
 *   (provisioning ulang idempotent per toko, kuota mengikuti paket,
 *   tanpa tempel API key manual).
 */
export type ReprovisionGuidanceKind =
  | 'connection_missing'
  | 'credentials_rejected'
  | 'sync_pending'
  | 'whatsapp_pairing'
  | 'none';

export interface ReprovisionGuidance {
  kind: ReprovisionGuidanceKind;
  action: 'provision' | 'pairing' | 'none';
  message: string;
}

export function reprovisionGuidance(args: {
  connected: boolean;
  provisioningSyncPending?: boolean;
  lastWhatsappStatus?: string | null;
}): ReprovisionGuidance {
  if (!args.connected) {
    return {
      kind: 'connection_missing',
      action: 'provision',
      message: 'Koneksi MiraHub toko belum ada atau hilang. '
        + 'Tekan Hubungkan ulang MiraHub untuk menyambung lagi '
        + 'mengikuti paket toko, tanpa tempel API key manual.',
    };
  }
  if (args.provisioningSyncPending) {
    return {
      kind: 'sync_pending',
      action: 'provision',
      message: PROVISIONING_SYNC_PENDING_MESSAGE,
    };
  }
  if (args.lastWhatsappStatus === 'unauthorized') {
    return {
      kind: 'credentials_rejected',
      action: 'provision',
      message: 'Kredensial koneksi MiraHub toko ditolak. '
        + 'Tekan Hubungkan ulang MiraHub untuk membuat kredensial '
        + 'baru yang tersimpan aman di server.',
    };
  }
  if (args.lastWhatsappStatus === 'not_paired') {
    return {
      kind: 'whatsapp_pairing',
      action: 'pairing',
      message: 'Nomor WhatsApp toko belum pairing atau keluar '
        + '(logout). Pairing ulang di hub.era5758.biz.id; '
        + 'Hubungkan ulang MiraHub tidak memperbaiki pairing.',
    };
  }
  return { kind: 'none', action: 'none', message: '' };
}

function validCredential(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 16
    && value.length <= 500 && !/\s/.test(value);
}

/** Parse respons provisioning. Kredensial hanya diterima utuh dari
 * respons 200/201 ok; status lain dipetakan ke pesan aman. */
export function parseProvisioningResponse(
  status: number, json: Record<string, unknown>,
): ProvisioningSuccess | ProvisioningFailure {
  if (status === 503) {
    return { ok: false, code: 'disabled', message: PROVISIONING_UNAVAILABLE_MESSAGE };
  }
  if (status === 401 || status === 403) {
    return { ok: false, code: 'unauthorized', message: PROVISIONING_FAILED_MESSAGE };
  }
  if ((status !== 200 && status !== 201) || json.ok !== true) {
    return { ok: false, code: 'rejected', message: PROVISIONING_FAILED_MESSAGE };
  }
  const credentials = (json.credentials || {}) as Record<string, unknown>;
  if (!validCredential(credentials.apiKey)
    || !validCredential(credentials.webhookSecret)) {
    // Respons sukses tanpa kredensial utuh tidak boleh menimpa
    // simpanan lama.
    return { ok: false, code: 'invalid_response', message: PROVISIONING_FAILED_MESSAGE };
  }
  const tenant = (json.tenant || {}) as Record<string, unknown>;
  const app = (json.app || {}) as Record<string, unknown>;
  const quotaRaw = (tenant.quota || {}) as Record<string, unknown>;
  const whatsapp = Number(quotaRaw.whatsapp);
  const ai = Number(quotaRaw.ai);
  return {
    ok: true,
    created: json.created === true,
    hubTenantId: typeof tenant.tenantId === 'string' ? tenant.tenantId : '',
    hubAppId: typeof app.appId === 'string' ? app.appId : '',
    plan: typeof tenant.plan === 'string' ? tenant.plan : '',
    quota: Number.isFinite(whatsapp) && Number.isFinite(ai)
      ? { whatsapp, ai } : null,
    credentials: {
      apiKey: credentials.apiKey,
      webhookSecret: credentials.webhookSecret,
    },
  };
}

/** Bentuk koneksi tersimpan yang relevan untuk keputusan provisioning. */
export interface ProvisioningConnectionLike {
  source?: string;
  provisionedPlan?: string;
  provisionedQuotaWhatsapp?: number;
  provisionedQuotaAi?: number;
  provisioningSyncPending?: boolean;
  lastProvisioningAttemptAtMs?: number;
}

export function targetMatchesConnection(
  target: ProvisioningTarget, conn: ProvisioningConnectionLike | null,
): boolean {
  return Boolean(conn)
    && conn?.source === 'provisioning'
    && conn.provisionedPlan === target.plan
    && Number(conn.provisionedQuotaWhatsapp ?? -1) === target.quota.whatsapp
    && Number(conn.provisionedQuotaAi ?? -1) === target.quota.ai;
}

export type ProvisioningDecision =
  | 'provision'        // panggil API provisioning sekarang
  | 'already'          // sudah tersinkron, jangan rotasi kredensial
  | 'retry-later'      // sinkron tertunda, jeda percobaan ulang belum lewat
  | 'manual'           // koneksi manual existing, jangan timpa diam-diam
  | 'no-owner-email';  // ownerEmail kosong/tidak valid

/** Jeda minimal percobaan ulang otomatis sesudah gagal, agar membuka
 * halaman berulang tidak memanggil provisioning terus-menerus.
 * Permintaan eksplisit admin toko melewati jeda ini. */
export const PROVISIONING_RETRY_MIN_INTERVAL_MS = 5 * 60_000;

export function provisioningDecision(args: {
  store: ProvisioningStoreLike;
  target: ProvisioningTarget;
  connection: ProvisioningConnectionLike | null;
  explicit: boolean;
  nowMs?: number;
}): ProvisioningDecision {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(args.store.ownerEmail || '')) {
    return 'no-owner-email';
  }
  const conn = args.connection;
  if (conn && conn.source !== 'provisioning' && !args.explicit) {
    // Koneksi manual (termasuk data lama tanpa field source) tidak
    // pernah ditimpa diam-diam: kredensial manualnya akan mati.
    return 'manual';
  }
  if (!args.explicit && targetMatchesConnection(args.target, conn)) {
    // Sudah tersinkron (termasuk paket kembali ke keadaan tersimpan
    // sesudah sinkron tertunda): jangan rotasi kredensial.
    return 'already';
  }
  if (!args.explicit && conn?.provisioningSyncPending) {
    const last = Number(conn.lastProvisioningAttemptAtMs || 0);
    const now = args.nowMs ?? Date.now();
    if (last > 0 && now - last < PROVISIONING_RETRY_MIN_INTERVAL_MS) {
      // Sinkron tertunda baru saja gagal: tunggu jeda sebelum coba
      // lagi otomatis (status tertunda tetap ditampilkan jujur).
      return 'retry-later';
    }
  }
  return 'provision';
}

/** Validasi input koneksi manual (cadangan). */
export function validateManualConnectionInput(input: Record<string, unknown>):
  | { ok: true; value: ProvisioningCredentials }
  | { ok: false; error: string } {
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
  const webhookSecret = typeof input.webhookSecret === 'string'
    ? input.webhookSecret.trim() : '';
  if (apiKey.length < 16 || apiKey.length > 500 || /\s/.test(apiKey)) {
    return { ok: false, error: 'API key MiraHub tidak valid. Salin API key aplikasi Chika POS F&B dari dashboard MiraHub.' };
  }
  if (webhookSecret.length < 16 || webhookSecret.length > 500 || /\s/.test(webhookSecret)) {
    return { ok: false, error: 'Webhook secret tidak valid. Salin webhook secret aplikasi yang sama dari dashboard MiraHub.' };
  }
  return { ok: true, value: { apiKey, webhookSecret } };
}
