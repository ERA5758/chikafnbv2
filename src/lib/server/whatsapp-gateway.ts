// Pemilihan base URL + pengiriman gateway WhatsApp (server saja).
//
// Gateway internal platform: default https://mirawa.up.railway.app.
// WHATSAPP_GATEWAY_URL boleh diisi untuk override (mis. domain
// berubah); bila kosong, default MiraWA yang dipakai.
//
// Hanya https yang diterima supaya device_id (rahasia) tidak pernah
// terkirim ke alamat sembarangan / teks polos. Env tidak valid =
// gagal dengan pesan jelas, pesan TIDAK dikirim.

export const WHATSAPP_GATEWAY_DEFAULT = 'https://mirawa.up.railway.app';

export function resolveWhatsappGatewayBaseUrl(
    raw: string | undefined = process.env.WHATSAPP_GATEWAY_URL,
): string {
    const value = (raw ?? '').trim();
    if (!value) return WHATSAPP_GATEWAY_DEFAULT;

    let url: URL;
    try {
        url = new URL(value);
    } catch {
        throw new Error('WHATSAPP_GATEWAY_URL tidak valid; pesan WhatsApp tidak dikirim.');
    }
    if (url.protocol !== 'https:') {
        throw new Error('WHATSAPP_GATEWAY_URL harus https; pesan WhatsApp tidak dikirim.');
    }
    // Normalisasi trailing slash; pertahankan path prefix bila ada.
    const path = url.pathname.replace(/\/+$/, '');
    return `${url.origin}${path}`;
}

/**
 * Gateway nomor pusat platform — HANYA untuk dua pengecualian
 * yang penerimanya bukan tenant/pelanggan toko: (1) selamat
 * datang owner yang baru mendaftar (belum punya nomor toko
 * terhubung) dan (2) grup admin platform. Notifikasi berkaitan
 * toko/pelanggan wajib lewat sendStoreWhatsapp (nomor toko via
 * MiraHub).
 *
 * Kirim satu pesan WhatsApp lewat gateway internal.
 * Melempar Error dengan reason gateway bila gagal; pemanggil
 * menentukan apakah galat diteruskan atau hanya dicatat.
 */
export async function sendWhatsappViaGateway(
    deviceId: string,
    target: string,
    message: string,
    isGroup: boolean = false,
): Promise<unknown> {
    const formData = new FormData();
    formData.append('device_id', deviceId);
    formData.append(isGroup ? 'group' : 'number', target);
    formData.append('message', message);
    const endpoint = isGroup ? 'sendGroup' : 'send';
    const webhookUrl = `${resolveWhatsappGatewayBaseUrl()}/api/${endpoint}`;

    const response = await fetch(webhookUrl, {
        method: 'POST',
        body: formData,
    });

    // Body bisa bukan JSON (mis. halaman galat proxy); jangan crash.
    const responseJson: unknown = await response.json().catch(() => null);
    const reason =
        typeof responseJson === 'object' && responseJson && 'reason' in responseJson
            ? String((responseJson as { reason?: unknown }).reason || '')
            : '';
    const isErrorStatus =
        typeof responseJson === 'object' &&
        responseJson !== null &&
        'status' in responseJson &&
        (responseJson as { status?: unknown }).status === 'error';

    if (!response.ok || isErrorStatus) {
        console.error('WhatsApp gateway API Error:', {
            status: response.status,
            reason: reason || 'Unknown error from WhatsApp gateway',
        });
        throw new Error(
            reason ||
                (response.ok
                    ? 'An error occurred with the WhatsApp service.'
                    : `WhatsApp gateway responded with status ${response.status}`),
        );
    }
    return responseJson;
}
