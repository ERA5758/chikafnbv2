// Inti QRIS Katalog Publik Chika POS F&B — fungsi murni, aman
// diimpor klien + server + tes (tanpa node:crypto/Firestore).
//
// Aturan sumber QRIS katalog:
// - Toko terhubung MiraHub -> invoice QRIS dibuat lewat MiraHub
//   dengan API key aplikasi toko itu sendiri, jadi uang masuk
//   merchant QRIS tenant toko (bukan merchant pusat) dan
//   pembayaran terdeteksi otomatis (webhook payment.paid +
//   polling status invoice). Kode unik 1-999 ditanggung pembeli
//   (amount_payable = total + kode unik).
// - Belum terhubung / merchant QRIS di MiraHub belum diatur /
//   MiraHub menolak -> cadangan manual (payload/gambar QRIS toko
//   yang disimpan di Pengaturan Katalog), berlabel jelas, kasir
//   konfirmasi manual seperti sebelumnya.

export type CatalogQrisSource = 'mirahub' | 'manual';
export type CatalogQrisStatus = 'pending' | 'paid' | 'expired' | 'manual';
export type CatalogMerchantState = 'ready' | 'not_configured' | 'unknown';
export type CatalogQrisDetectedVia = 'webhook' | 'auto-check' | 'manual-check';

export interface CatalogQrisInfo {
  source: CatalogQrisSource;
  status: CatalogQrisStatus;
  /** Invoice MiraHub (hanya source mirahub). */
  invoiceId?: string;
  externalId?: string;
  /** Total pesanan (tanpa kode unik). */
  amount: number;
  uniqueCode: number;
  /** Yang dibayar pembeli persis: amount + uniqueCode. */
  amountPayable: number;
  /** Payload QR dinamis siap tampil apa adanya (source mirahub). */
  qrisPayload?: string;
  merchantName?: string;
  expiresAt?: string;
  paidAt?: string;
  detectedVia?: CatalogQrisDetectedVia;
  lastCheckedAtMs?: number;
  /** Alasan jatuh ke manual (kode, bukan pesan mentah server). */
  fallbackReason?: string;
}

/** external_id invoice katalog: chikafnb-<storeId>-kat-<tableId>.
 * Webhook memakai awalan ini untuk menemukan toko pemilik secret;
 * isi body tidak dipercaya sebelum tanda tangan HMAC valid. */
export function catalogQrisExternalId(storeId: string, orderId: string): string {
  return `chikafnb-${storeId}-kat-${orderId}`;
}

export function parseCatalogQrisExternalId(
  externalId: string,
): { storeId: string; orderId: string } | null {
  const match = /^chikafnb-([A-Za-z0-9]+)-kat-([A-Za-z0-9_-]+)$/.exec(
    String(externalId || '').trim(),
  );
  if (!match) return null;
  return { storeId: match[1], orderId: match[2] };
}

/** Sumber QRIS katalog yang dipakai/ditampilkan untuk keadaan toko. */
export function catalogQrisSourceFor(input: {
  connected: boolean;
  credentialsUsable?: boolean | null;
  merchantState?: CatalogMerchantState | string;
  hasManualQris: boolean;
}): { source: CatalogQrisSource | 'none'; label: string } {
  const connected = input.connected && input.credentialsUsable !== false;
  if (connected && input.merchantState === 'ready') {
    return { source: 'mirahub', label: 'MiraHub (otomatis)' };
  }
  if (connected && input.merchantState === 'not_configured') {
    return input.hasManualQris
      ? { source: 'manual', label: 'Manual (cadangan) — merchant MiraHub belum diatur' }
      : { source: 'none', label: 'Belum ada — merchant MiraHub belum diatur' };
  }
  if (connected) {
    // Terhubung tetapi merchant belum pernah terkonfirmasi: invoice
    // pesanan berikutnya dicoba lewat MiraHub dulu; berhasil =
    // merchant siap, ditolak merchant = jatuh ke manual berlabel.
    return { source: 'mirahub', label: 'MiraHub (otomatis)' };
  }
  return input.hasManualQris
    ? { source: 'manual', label: 'Manual (cadangan) — MiraHub belum terhubung' }
    : { source: 'none', label: 'Belum diatur' };
}

export function catalogMerchantStateLabel(state: string | undefined): string {
  if (state === 'ready') return 'Merchant QRIS siap';
  if (state === 'not_configured') return 'Merchant QRIS belum diatur di MiraHub';
  return 'Merchant QRIS belum terkonfirmasi';
}

/** Klasifikasi galat buat invoice MiraHub -> alasan fallback manual. */
export function classifyHubInvoiceError(
  httpStatus: number,
  code: string,
): string {
  const c = String(code || '').toUpperCase();
  if (c === 'MERCHANT_NOT_CONFIGURED') return 'merchant_not_configured';
  if (c === 'QRIS_INVALID') return 'merchant_invalid';
  if (httpStatus === 401 || httpStatus === 403 || c === 'UNAUTHORIZED' || c === 'TENANT_BLOCKED') {
    return 'hub_blocked';
  }
  if (c === 'VALIDATION') return 'validation';
  if (httpStatus === 0) return 'hub_unreachable';
  return 'hub_error';
}

export interface HubInvoiceLike {
  id: string;
  externalId: string;
  amount: number;
  uniqueCode: number;
  amountPayable: number;
  qrisPayload: string;
  merchantName: string;
  status: string;
  expiresAt: string;
  paidAt: string | null;
}

/** Normalisasi respons invoice MiraHub { ok, invoice: {...} }. */
export function parseHubInvoice(json: unknown): HubInvoiceLike | null {
  const root = (json ?? {}) as Record<string, unknown>;
  const inv = (root.invoice ?? root) as Record<string, unknown>;
  if (!inv || typeof inv !== 'object') return null;
  const id = String(inv.id || inv.invoice_id || '');
  const amount = Number(inv.amount);
  const amountPayable = Number(inv.amount_payable);
  if (!id || !Number.isFinite(amount) || amount <= 0) return null;
  if (!Number.isFinite(amountPayable) || amountPayable < amount) return null;
  return {
    id,
    externalId: String(inv.external_id || ''),
    amount,
    uniqueCode: Math.max(0, Number(inv.unique_code) || 0),
    amountPayable,
    qrisPayload: String(inv.qris_payload || ''),
    merchantName: String(inv.merchant_name || ''),
    status: String(inv.status || 'pending'),
    expiresAt: String(inv.expires_at || ''),
    paidAt: inv.paid_at ? String(inv.paid_at) : null,
  };
}

export type PaidApplyDecision = 'apply' | 'already' | 'mismatch' | 'not_mirahub';

/**
 * Keputusan menerapkan pembayaran lunas ke pesanan katalog.
 * Idempotent: invoice yang sama lunas dua kali (webhook berulang /
 * cek manual sesudah webhook) = 'already', tidak dobel catat.
 * Toko lain / invoice lain / nominal beda = 'mismatch'.
 */
export function paidApplyDecision(
  order: {
    storeId?: string;
    totalAmount?: number;
    catalogQris?: CatalogQrisInfo | null;
  },
  event: {
    storeId: string;
    invoiceId: string;
    amount: number;
    amountPayable: number;
  },
): PaidApplyDecision {
  const info = order.catalogQris;
  if (!info || info.source !== 'mirahub') return 'not_mirahub';
  if (!order.storeId || order.storeId !== event.storeId) return 'mismatch';
  if (!info.invoiceId || info.invoiceId !== event.invoiceId) return 'mismatch';
  if (info.status === 'paid') return 'already';
  if (Number(event.amount) !== Number(info.amount)) return 'mismatch';
  if (Number(event.amountPayable) !== Number(info.amountPayable)) return 'mismatch';
  if (Number(order.totalAmount) !== Number(info.amount)) return 'mismatch';
  return 'apply';
}

/** Label status pembayaran katalog untuk badge/teks UI. */
export function catalogQrisStatusLabel(
  info: CatalogQrisInfo | null | undefined,
): string | null {
  if (!info) return null;
  if (info.source === 'manual') return 'QRIS manual — konfirmasi kasir';
  if (info.status === 'paid') {
    return info.detectedVia === 'manual-check'
      ? 'Lunas — terdeteksi cek manual'
      : 'Lunas — terdeteksi otomatis';
  }
  if (info.status === 'expired') return 'QRIS MiraHub kedaluwarsa';
  return 'Menunggu pembayaran QRIS MiraHub';
}

/** Bentuk aman untuk klien/publik: payload QR memang tercetak di QR. */
export function publicCatalogQris(
  info: CatalogQrisInfo | null | undefined,
): CatalogQrisInfo | null {
  if (!info) return null;
  const { lastCheckedAtMs: _ignored, ...rest } = info;
  return rest;
}
