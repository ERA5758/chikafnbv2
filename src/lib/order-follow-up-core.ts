// Inti Follow Up Pesanan Cerdas Chika POS F&B — fungsi murni,
// aman diimpor klien + server, diuji di
// scripts/test-order-follow-up.mjs (26 Des 2026).
//
// Aturan pengirim WhatsApp follow-up: pesan ke pelanggan dikirim
// server-side lewat API MiraHub
// POST https://hub.era5758.biz.id/api/integrations/send-whatsapp
// memakai kredensial koneksi MiraHub toko itu sendiri, jadi
// pengirimnya nomor WhatsApp tenant toko yang terhubung
// (pairing) di MiraHub — BUKAN nomor pusat platform dan bukan
// device gateway bersama. Bila toko belum terhubung/belum
// pairing, tidak ada pengiriman cadangan dari nomor mana pun:
// statusnya jelas di modal + tautan dashboard MiraHub, dan
// operator hanya bisa membuka wa.me manual berlabel "dari nomor
// di perangkat ini". Kuota WhatsApp ditegakkan MiraHub mengikuti
// paket toko (kelebihan Rp20/pesan); tidak dipotong dobel lokal.
//
// Tarif (keputusan pengguna 26 Des 2026): teks AI dan Panggil
// Suara server memotong 0,1 Pradana Token per aksi yang
// benar-benar dibuat (1 token = Rp1.000, setara Rp100), hanya
// sesudah owner/admin menyetujui "Follow Up Cerdas" di
// Pengaturan toko. Default MATI untuk toko lama. Cache teks per
// transaksi, cache/putar ulang suara, dan fallback TTS lokal
// tidak memotong. Saldo tidak cukup = ditolak, tidak negatif,
// tanpa potongan sebagian.

export const MIRAHUB_URL = 'https://hub.era5758.biz.id';
export const MIRAHUB_SEND_WHATSAPP_URL = `${MIRAHUB_URL}/api/integrations/send-whatsapp`;

/** Potongan per aksi Follow Up Cerdas yang benar-benar dibuat. */
export const FOLLOW_UP_TOKEN_COST = 0.1;
/** 1 Pradana Token = Rp1.000, jadi 0,1 token setara Rp100. */
export const FOLLOW_UP_TOKEN_COST_RP = 100;

export const FOLLOW_UP_CONSENT_OFF_MESSAGE =
  'Follow Up Cerdas belum disetujui untuk toko ini. Owner/admin toko perlu menyalakannya dulu di Pengaturan (teks AI dan Panggil Suara memotong 0,1 Pradana Token per aksi). WhatsApp manual wa.me tetap bisa dipakai.';
export const FOLLOW_UP_INSUFFICIENT_MESSAGE =
  'Saldo Pradana Token tidak cukup untuk Follow Up Cerdas (perlu 0,1 token per aksi). Top-up token dulu, lalu coba lagi.';

/**
 * Normalisasi nomor WhatsApp pelanggan ke format internasional
 * 628xx (0 -> 62, 8 -> 628). Mengembalikan '' bila tidak
 * ada/tidak masuk akal, supaya pemanggil menampilkan status
 * "nomor tidak ada" — bukan menebak nomor.
 */
export function normalizeWhatsappPhone(raw: unknown): string {
  let cleaned = String(raw ?? '').replace(/\D/g, '');
  if (cleaned.startsWith('0')) cleaned = '62' + cleaned.slice(1);
  else if (cleaned.startsWith('8')) cleaned = '62' + cleaned;
  // Nomor Indonesia: 62 + 8xx, total 11–15 digit.
  if (!/^628\d{8,12}$/.test(cleaned)) return '';
  return cleaned;
}

/**
 * Kunci idempotensi kirim WhatsApp follow-up: unik per toko +
 * transaksi + jenis, stabil antar percobaan ulang, sehingga klik
 * dobel/retry tidak mengirim dua kali (dijaga juga catatan
 * server orderFollowUpSends dan idempotensi MiraHub).
 */
export function followUpIdempotencyKey(params: {
  storeId: string;
  transactionId: string;
}): string {
  return `chika-fnb:${params.storeId}:${params.transactionId}:order_follow_up`;
}

/**
 * Kunci potongan token satu aksi. requestId dibuat klien per
 * klik yang disengaja dan dipakai ulang pada retry klik yang
 * sama, jadi klik dobel/retry hanya memotong sekali; klik baru
 * (buat ulang teks/suara) memakai requestId baru dan memotong
 * lagi. Tanpa requestId jatuh ke kunci per transaksi+aksi yang
 * aman dari potongan dobel.
 */
export function followUpChargeKey(params: {
  storeId: string;
  transactionId: string;
  action: 'text' | 'tts';
  requestId?: string;
}): string {
  const requestId = String(params.requestId || '').trim().slice(0, 80);
  return requestId
    ? `chika-fnb:${params.storeId}:${params.action}:${requestId}`
    : `chika-fnb:${params.storeId}:${params.transactionId}:${params.action}`;
}

/** Saldo dalam satuan persepuluh token agar 0,1 tepat, bebas galat float. */
export function balanceTenths(balance: unknown): number {
  const value = typeof balance === 'number' ? balance : Number(balance);
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10);
}

export type FollowUpChargeDecision =
  | { ok: true; chargeToken: number; balanceAfter: number }
  | { ok: false; code: 'consent_off' | 'insufficient_balance'; message: string };

/**
 * Keputusan potongan 0,1 token: persetujuan mati menolak tanpa
 * potong, saldo < 0,1 menolak tanpa potong sebagian/negatif.
 */
export function decideFollowUpCharge(params: {
  enabled: unknown;
  balance: unknown;
}): FollowUpChargeDecision {
  if (params.enabled !== true) {
    return { ok: false, code: 'consent_off', message: FOLLOW_UP_CONSENT_OFF_MESSAGE };
  }
  const balance = typeof params.balance === 'number'
    ? params.balance
    : Number(params.balance);
  if (!Number.isFinite(balance) || balance < FOLLOW_UP_TOKEN_COST - 1e-9) {
    return {
      ok: false,
      code: 'insufficient_balance',
      message: FOLLOW_UP_INSUFFICIENT_MESSAGE,
    };
  }
  return {
    ok: true,
    chargeToken: FOLLOW_UP_TOKEN_COST,
    // Perseratus agar saldo lama berpecahan 0,01 tetap tepat.
    balanceAfter: Math.round((balance - FOLLOW_UP_TOKEN_COST) * 100) / 100,
  };
}

/** Status hasil kirim follow-up yang ditampilkan ke operator. */
export type FollowUpSendStatus =
  | 'sent'
  | 'already_sent'
  | 'not_connected'
  | 'not_paired'
  | 'quota_exceeded'
  | 'invalid_number'
  | 'no_phone'
  | 'unauthorized'
  | 'error';

export function followUpStatusMessage(status: FollowUpSendStatus): string {
  switch (status) {
    case 'sent':
      return 'WhatsApp terkirim dari nomor WhatsApp toko yang terhubung di MiraHub.';
    case 'already_sent':
      return 'Follow up WhatsApp untuk pesanan ini sudah pernah terkirim; tidak dikirim ulang.';
    case 'not_connected':
      return 'WhatsApp toko belum terhubung ke MiraHub, jadi pesan otomatis tidak dikirim. Hubungkan nomor WhatsApp toko di MiraHub, atau kirim manual lewat tombol wa.me di bawah.';
    case 'not_paired':
      return 'Nomor WhatsApp toko belum terhubung (pairing) di MiraHub. Buka MiraHub untuk menghubungkan nomor toko, lalu coba lagi.';
    case 'quota_exceeded':
      return 'Kuota WhatsApp paket bulan ini sudah habis. Top-up token atau upgrade paket, lalu coba lagi.';
    case 'invalid_number':
      return 'Nomor WhatsApp pelanggan tidak valid, pesan tidak dikirim.';
    case 'no_phone':
      return 'Nomor WhatsApp pelanggan tidak ada pada pesanan ini. Gunakan Panggil Suara, atau wa.me manual bila nomor diketahui.';
    case 'unauthorized':
      return 'Kredensial koneksi MiraHub toko ditolak. Hubungkan ulang di MiraHub, lalu coba lagi.';
    default:
      return 'Pengiriman WhatsApp gagal. Coba lagi, atau kirim manual lewat tombol wa.me di bawah.';
  }
}

/** Petakan status respons API MiraHub ke status follow-up lokal. */
export function mapMiraHubSendStatus(raw: unknown): FollowUpSendStatus {
  switch (raw) {
    case 'sent':
      return 'sent';
    case 'not_paired':
      return 'not_paired';
    case 'quota_exceeded':
      return 'quota_exceeded';
    case 'invalid_number':
      return 'invalid_number';
    case 'unauthorized':
      return 'unauthorized';
    default:
      return 'error';
  }
}
