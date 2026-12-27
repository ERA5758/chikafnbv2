// QRIS Katalog Publik F&B lewat MiraHub tenant toko (server saja).
//
// - Pesanan katalog bayar QRIS (meja virtual): invoice dibuat
//   dengan API key koneksi MiraHub toko itu sendiri, uang masuk
//   merchant QRIS tenant toko, kode unik 1-999 ditanggung pembeli.
//   Payload QR invoice ditampilkan apa adanya (tidak diubah).
// - Belum terhubung / merchant belum diatur / MiraHub menolak:
//   jatuh ke QRIS manual toko berlabel jelas, kasir konfirmasi
//   manual seperti sebelumnya.
// - Deteksi lunas: webhook payment.paid + polling status invoice
//   (halaman pembeli / daftar meja / tombol "Cek pembayaran").
//   Penerapan transaksional + idempotent per invoice: tanda lunas
//   di currentOrder tepat sekali, alur dapur/meja tidak diubah.
//
// fetch + koneksi bisa disuntik untuk tes mock.

import type { Firestore } from 'firebase-admin/firestore';
import {
  catalogQrisExternalId,
  classifyHubInvoiceError,
  paidApplyDecision,
  parseHubInvoice,
  type CatalogQrisDetectedVia,
  type CatalogQrisInfo,
  type CatalogQrisStatus,
} from '../catalog-qris-core.ts';
import {
  HUB_CONNECTIONS_COLLECTION,
  getHubConnection,
  hubCredentials,
  mirahubBaseUrl,
  type HubConnection,
} from './provisioning.ts';

export const CATALOG_QRIS_EXPIRES_MINUTES = 24 * 60;
export const CATALOG_QRIS_MIN_AMOUNT = 1000;
export const CATALOG_QRIS_AUTO_CHECK_MS = 15_000;
export const CATALOG_QRIS_MANUAL_CHECK_MS = 5_000;

export interface CatalogQrisDeps {
  fetchFn: typeof fetch;
  baseUrl: string;
  loadConnection: (storeId: string) => Promise<HubConnection | null>;
  credentials: (conn: HubConnection | null) => { apiKey: string } | null;
  now: () => number;
}

function defaultDeps(db: Firestore): CatalogQrisDeps {
  return {
    fetchFn: fetch,
    baseUrl: mirahubBaseUrl(),
    loadConnection: (storeId) => getHubConnection(db, storeId),
    credentials: (conn) => hubCredentials(conn),
    now: () => Date.now(),
  };
}

function tableRef(db: Firestore, storeId: string, tableId: string) {
  return db.collection('stores').doc(storeId).collection('tables').doc(tableId);
}

async function hubInvoiceFetch(
  deps: CatalogQrisDeps,
  apiKey: string,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<{ status: number; json: Record<string, unknown> }> {
  try {
    const res = await deps.fetchFn(`${deps.baseUrl.replace(/\/+$/, '')}${path}`, {
      method: init.method || 'GET',
      signal: AbortSignal.timeout(15_000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, json };
  } catch {
    return { status: 0, json: {} };
  }
}

async function markMerchantState(
  db: Firestore,
  storeId: string,
  state: 'ready' | 'not_configured',
  merchantName: string,
  nowMs: number,
): Promise<void> {
  await db.collection(HUB_CONNECTIONS_COLLECTION).doc(storeId).set(
    {
      catalogMerchantState: state,
      catalogMerchantName: merchantName,
      catalogMerchantCheckedAtMs: nowMs,
      updatedAtMs: nowMs,
    },
    { merge: true },
  ).catch(() => undefined);
}

function manualInfo(amount: number, fallbackReason: string): CatalogQrisInfo {
  return {
    source: 'manual',
    status: 'manual',
    amount,
    uniqueCode: 0,
    amountPayable: amount,
    fallbackReason,
  };
}

/** Simpan info QRIS ke currentOrder meja virtual (transaksi). */
async function saveInfoToTable(
  db: Firestore,
  storeId: string,
  tableId: string,
  info: CatalogQrisInfo,
): Promise<void> {
  const ref = tableRef(db, storeId, tableId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    const data = snap.data() as Record<string, unknown>;
    const currentOrder = (data.currentOrder as Record<string, unknown> | null) || null;
    if (!currentOrder) return;
    tx.update(ref, { currentOrder: { ...currentOrder, catalogQris: info } });
  });
}

/**
 * Buat QRIS untuk pesanan katalog (meja virtual) yang baru dibuat.
 * Tidak pernah melempar: kegagalan MiraHub jatuh ke manual berlabel.
 */
export async function createCatalogQrisForTable(
  db: Firestore,
  input: { storeId: string; tableId: string; tableName?: string; totalAmount: number },
  depsOverride?: Partial<CatalogQrisDeps>,
): Promise<CatalogQrisInfo> {
  const deps = { ...defaultDeps(db), ...depsOverride };
  const amount = Math.round(Number(input.totalAmount) || 0);
  let info: CatalogQrisInfo;

  if (amount < CATALOG_QRIS_MIN_AMOUNT) {
    info = manualInfo(amount, 'amount_too_small');
  } else {
    const conn = await deps.loadConnection(input.storeId).catch(() => null);
    const creds = conn ? deps.credentials(conn) : null;
    if (!conn || !creds?.apiKey) {
      info = manualInfo(amount, 'not_connected');
    } else {
      const externalId = catalogQrisExternalId(input.storeId, input.tableId);
      const { status, json } = await hubInvoiceFetch(deps, creds.apiKey, '/v1/invoices', {
        method: 'POST',
        body: {
          external_id: externalId,
          amount,
          description: `Pesanan katalog ${input.tableName || input.tableId}`.slice(0, 200),
          expires_in_minutes: CATALOG_QRIS_EXPIRES_MINUTES,
        },
      });
      const invoice = status === 200 || status === 201 ? parseHubInvoice(json) : null;
      if (invoice && invoice.qrisPayload && invoice.externalId === externalId) {
        info = {
          source: 'mirahub',
          status: invoice.status === 'paid' ? 'paid' : 'pending',
          invoiceId: invoice.id,
          externalId,
          amount: invoice.amount,
          uniqueCode: invoice.uniqueCode,
          amountPayable: invoice.amountPayable,
          qrisPayload: invoice.qrisPayload,
          merchantName: invoice.merchantName,
          expiresAt: invoice.expiresAt || undefined,
          ...(invoice.paidAt ? { paidAt: invoice.paidAt } : {}),
        };
        await markMerchantState(db, input.storeId, 'ready', invoice.merchantName, deps.now());
      } else {
        const reason = classifyHubInvoiceError(status, String(json.code || ''));
        if (reason === 'merchant_not_configured' || reason === 'merchant_invalid') {
          await markMerchantState(db, input.storeId, 'not_configured', '', deps.now());
        }
        info = manualInfo(amount, reason);
      }
    }
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await saveInfoToTable(db, input.storeId, input.tableId, info);
      break;
    } catch {
      // webhook tetap bisa menerapkan dari external_id
    }
  }
  return info;
}

export interface ApplyPaidResult {
  applied: boolean;
  already: boolean;
  mismatch: boolean;
  notFound: boolean;
  info: CatalogQrisInfo | null;
}

/** Terapkan lunas ke pesanan meja virtual: transaksional, idempotent. */
export async function applyCatalogQrisPaid(
  db: Firestore,
  input: {
    storeId: string;
    tableId: string;
    invoiceId: string;
    amount: number;
    uniqueCode: number;
    amountPayable: number;
    paidAtMs: number;
    detectedVia: CatalogQrisDetectedVia;
    knownInfo?: CatalogQrisInfo | null;
  },
): Promise<ApplyPaidResult> {
  const ref = tableRef(db, input.storeId, input.tableId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) {
      return { applied: false, already: false, mismatch: false, notFound: true, info: null };
    }
    const data = snap.data() as Record<string, unknown>;
    const currentOrder = (data.currentOrder as Record<string, unknown> | null) || null;
    if (!currentOrder) {
      return { applied: false, already: false, mismatch: true, notFound: false, info: null };
    }
    const stored = currentOrder.catalogQris as CatalogQrisInfo | undefined;
    const existing = stored?.source === 'mirahub' ? stored : (input.knownInfo || stored || null);
    const decision = paidApplyDecision(
      {
        storeId: input.storeId,
        totalAmount: Number(currentOrder.totalAmount),
        catalogQris: existing,
      },
      {
        storeId: input.storeId,
        invoiceId: input.invoiceId,
        amount: input.amount,
        amountPayable: input.amountPayable,
      },
    );
    if (decision === 'already') {
      return { applied: false, already: true, mismatch: false, notFound: false, info: existing };
    }
    if (decision !== 'apply' || !existing) {
      return { applied: false, already: false, mismatch: true, notFound: false, info: existing };
    }
    const paidAtIso = new Date(input.paidAtMs).toISOString();
    const info: CatalogQrisInfo = {
      ...existing,
      status: 'paid',
      paidAt: paidAtIso,
      detectedVia: input.detectedVia,
    };
    tx.update(ref, {
      currentOrder: { ...currentOrder, catalogQris: info, paidAt: paidAtIso },
    });
    return { applied: true, already: false, mismatch: false, notFound: false, info };
  });
}

export interface CheckPaymentResult {
  status: CatalogQrisStatus | 'none';
  applied: boolean;
  already: boolean;
  throttled: boolean;
  info: CatalogQrisInfo | null;
  message: string;
}

/** Periksa ulang invoice MiraHub pesanan katalog (manual/otomatis). */
export async function checkCatalogQrisPayment(
  db: Firestore,
  input: {
    storeId: string;
    tableId: string;
    detectedVia: 'auto-check' | 'manual-check';
  },
  depsOverride?: Partial<CatalogQrisDeps>,
): Promise<CheckPaymentResult> {
  const deps = { ...defaultDeps(db), ...depsOverride };
  const ref = tableRef(db, input.storeId, input.tableId);
  const snap = await ref.get();
  if (!snap.exists) {
    return { status: 'none', applied: false, already: false, throttled: false, info: null, message: 'Pesanan tidak ditemukan.' };
  }
  const currentOrder = ((snap.data() as Record<string, unknown>).currentOrder as Record<string, unknown> | null) || null;
  const info = (currentOrder?.catalogQris as CatalogQrisInfo | undefined) || null;
  if (!info || info.source !== 'mirahub' || !info.invoiceId) {
    return {
      status: info?.status || 'none',
      applied: false, already: false, throttled: false, info,
      message: 'QRIS pesanan ini manual; konfirmasi pembayaran di kasir.',
    };
  }
  if (info.status === 'paid') {
    return { status: 'paid', applied: false, already: true, throttled: false, info, message: 'Sudah lunas.' };
  }

  const now = deps.now();
  const minGap = input.detectedVia === 'manual-check'
    ? CATALOG_QRIS_MANUAL_CHECK_MS
    : CATALOG_QRIS_AUTO_CHECK_MS;
  const claimed = await db.runTransaction(async (tx) => {
    const fresh = await tx.get(ref);
    if (!fresh.exists) return false;
    const freshOrder = ((fresh.data() as Record<string, unknown>).currentOrder as Record<string, unknown> | null) || null;
    const freshInfo = (freshOrder?.catalogQris as CatalogQrisInfo | undefined) || null;
    if (!freshOrder || !freshInfo || freshInfo.status === 'paid') return false;
    if (now - Number(freshInfo.lastCheckedAtMs || 0) < minGap) return false;
    tx.update(ref, {
      currentOrder: { ...freshOrder, catalogQris: { ...freshInfo, lastCheckedAtMs: now } },
    });
    return true;
  }).catch(() => false);
  if (!claimed) {
    return {
      status: info.status, applied: false, already: false, throttled: true, info,
      message: 'Baru saja diperiksa; tunggu sebentar lalu coba lagi.',
    };
  }

  const conn = await deps.loadConnection(input.storeId).catch(() => null);
  const creds = conn ? deps.credentials(conn) : null;
  if (!creds?.apiKey) {
    return {
      status: info.status, applied: false, already: false, throttled: false, info,
      message: 'MiraHub belum terhubung; hubungkan ulang di Pengaturan.',
    };
  }

  const { status, json } = await hubInvoiceFetch(
    deps, creds.apiKey, `/v1/invoices/${encodeURIComponent(info.invoiceId)}`,
  );
  const invoice = status === 200 ? parseHubInvoice(json) : null;
  if (!invoice) {
    return {
      status: info.status, applied: false, already: false, throttled: false, info,
      message: status === 404
        ? 'Invoice tidak ditemukan di MiraHub toko ini.'
        : 'MiraHub belum bisa dihubungi; coba lagi sebentar.',
    };
  }

  if (invoice.status === 'paid') {
    const applied = await applyCatalogQrisPaid(db, {
      storeId: input.storeId,
      tableId: input.tableId,
      invoiceId: invoice.id,
      amount: invoice.amount,
      uniqueCode: invoice.uniqueCode,
      amountPayable: invoice.amountPayable,
      paidAtMs: invoice.paidAt ? Date.parse(invoice.paidAt) || now : now,
      detectedVia: input.detectedVia,
      knownInfo: info,
    });
    return {
      status: applied.mismatch ? info.status : 'paid',
      applied: applied.applied,
      already: applied.already,
      throttled: false,
      info: applied.info || info,
      message: applied.mismatch
        ? 'Nominal invoice tidak cocok dengan pesanan; tidak ditandai lunas.'
        : 'Pembayaran terdeteksi lunas.',
    };
  }

  if (invoice.status === 'expired' && info.status !== 'expired') {
    const expiredInfo: CatalogQrisInfo = { ...info, status: 'expired', lastCheckedAtMs: now };
    await saveInfoToTable(db, input.storeId, input.tableId, expiredInfo).catch(() => undefined);
    return {
      status: 'expired', applied: false, already: false, throttled: false,
      info: expiredInfo,
      message: 'QRIS kedaluwarsa; minta pembeli membuat pesanan baru atau bayar di kasir.',
    };
  }

  return {
    status: 'pending', applied: false, already: false, throttled: false, info,
    message: 'Belum ada pembayaran terdeteksi.',
  };
}
