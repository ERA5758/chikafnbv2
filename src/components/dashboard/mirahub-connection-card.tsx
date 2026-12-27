'use client';

// Pengaturan -> Koneksi MiraHub (admin toko): MiraQRIS + WhatsApp
// AI CS berjalan lewat MiraHub. Jalur utama otomatis: koneksi dibuat
// + kuota disinkronkan mengikuti paket Chika POS (satu langganan
// sudah termasuk MiraHub), owner tinggal pairing WhatsApp + mengatur
// QRIS di dashboard MiraHub dengan email owner. Cara manual (tempel
// API key + webhook secret) tetap ada sebagai cadangan; keduanya
// disimpan terenkripsi di server dan tidak pernah ditampilkan lagi.
// Membuka kartu ini memicu provisioning/sinkron di server; koneksi
// manual existing tidak pernah ditimpa tanpa tombol eksplisit
// berperingatan di bawah. Tombol "Hubungkan ulang MiraHub" selalu
// tampil di kartu ini (belum terhubung / otomatis / manual) dan
// memanggil provisioning ulang eksplisit yang sama: idempotent per
// toko, kredensial dirotasi + disimpan server-side, kuota mengikuti
// paket, tanpa tempel API key manual. Panduan status membedakan
// nomor WhatsApp logout (pairing ulang di hub.era5758.biz.id) dari
// koneksi MiraHub hilang/ditolak (provisioning ulang).

import * as React from 'react';
import { Button } from '@/components/ui/button';
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/contexts/auth-context';
import { useToast } from '@/hooks/use-toast';
import { auth } from '@/lib/firebase';
import { ExternalLink, Loader } from 'lucide-react';
import { HelpTip } from '@/components/help/help-tip';
import { reprovisionGuidance } from '@/lib/provisioning-core';

interface LastWhatsappNotification {
  kind: string;
  status: string;
  message: string;
  atMs: number;
}

const WHATSAPP_KIND_LABEL: Record<string, string> = {
  order_ready_notification: 'Pesanan siap',
  topup_submitted: 'Pengajuan top-up',
  topup_decided: 'Hasil top-up',
  daily_sales_summary: 'Ringkasan harian',
};

interface Connection {
  connected: boolean;
  apiKeyMasked: string;
  connectedAtMs: number;
  lastWebhookAtMs: number;
  webhookUrl: string;
  source: string;
  provisionedPlan: string;
  provisionedQuotaWhatsapp: number;
  provisionedQuotaAi: number;
  provisioningSyncPending: boolean;
  provisioningSyncError: string;
  lastProvisionedAtMs: number;
  provisioningAvailable: boolean;
  provisioningMessage: string;
  ownerEmail: string;
  hubDashboardUrl: string;
}

function when(ms: number): string {
  if (!ms) return 'belum pernah';
  return new Date(ms).toLocaleString('id-ID', {
    day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta',
  }) + ' WIB';
}

export function MirahubConnectionCard() {
  const { activeStore } = useAuth();
  const { toast } = useToast();
  const [conn, setConn] = React.useState<Connection | null>(null);
  const [lastWa, setLastWa] =
    React.useState<LastWhatsappNotification | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [provisioning, setProvisioning] = React.useState(false);
  const [error, setError] = React.useState('');
  const [notice, setNotice] = React.useState('');
  const [form, setForm] = React.useState({ apiKey: '', webhookSecret: '' });
  const [confirmAction, setConfirmAction] = React.useState<
    'provision' | 'disconnect' | null
  >(null);
  const storeId = activeStore?.id || '';

  const headers = React.useCallback(async () => {
    const idToken = await auth.currentUser?.getIdToken(true);
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken || ''}`,
    };
  }, []);

  const load = React.useCallback(async (silent = false) => {
    if (!storeId) return;
    if (!silent) setLoading(true);
    setError('');
    try {
      const res = await fetch(
        `/api/store/mirahub-connection?storeId=${encodeURIComponent(storeId)}`,
        { headers: await headers() },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Gagal memuat koneksi MiraHub.');
      }
      setConn(json.connection as Connection);
      setLastWa(
        (json.lastWhatsappNotification as LastWhatsappNotification | null)
        ?? null,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat koneksi MiraHub.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [headers, storeId]);

  React.useEffect(() => { void load(); }, [load]);

  async function act(path: string, method: string, body?: unknown) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch(path, {
        method,
        headers: await headers(),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (json.connection) setConn(json.connection as Connection);
      if (!res.ok || json.success === false) {
        throw new Error(json.message || json.error || 'Permintaan gagal.');
      }
      return json as Record<string, unknown>;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Permintaan gagal.');
      return null;
    } finally {
      setBusy(false);
      setConfirmAction(null);
    }
  }

  async function provision() {
    if (provisioning) return;
    setProvisioning(true);
    try {
      const json = await act(
        '/api/store/mirahub-connection/provision', 'POST',
        { storeId, confirm: true },
      );
      if (json) {
        const message = String(
          json.message
          || 'Koneksi MiraHub terhubung ulang mengikuti paket Chika POS.',
        );
        setNotice(message);
        toast({ title: 'Hubungkan ulang MiraHub', description: message });
        // Muat ulang status nyata (termasuk notifikasi WhatsApp
        // terakhir) tanpa mengosongkan kartu.
        void load(true);
      }
    } finally {
      setProvisioning(false);
    }
  }

  async function saveManual(e: React.FormEvent) {
    e.preventDefault();
    const json = await act('/api/store/mirahub-connection', 'PUT', {
      storeId, ...form,
    });
    if (json) {
      setForm({ apiKey: '', webhookSecret: '' });
      toast({
        title: 'Koneksi manual tersimpan',
        description: 'API key + webhook secret disimpan terenkripsi di server.',
      });
      void load();
    }
  }

  async function disconnect() {
    const json = await act(
      `/api/store/mirahub-connection?storeId=${encodeURIComponent(storeId)}`,
      'DELETE',
    );
    if (json) {
      toast({ title: 'Koneksi MiraHub diputus' });
      void load();
    }
  }

  const auto = Boolean(conn?.connected && conn.source === 'provisioning');
  const manual = Boolean(conn?.connected && conn.source !== 'provisioning');
  const guidance = conn
    ? reprovisionGuidance({
      connected: conn.connected,
      provisioningSyncPending: conn.provisioningSyncPending,
      lastWhatsappStatus: lastWa?.status ?? null,
    })
    : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-1 font-headline tracking-wider">
          Koneksi MiraHub <HelpTip topic="mirahub" />
        </CardTitle>
        <CardDescription>MiraQRIS + WhatsApp AI CS, termasuk paket.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <p role="alert" className="text-sm text-destructive">{error}</p>
        )}
        {notice && (
          <p aria-live="polite" className="text-sm text-emerald-600 dark:text-emerald-400">
            {notice}
          </p>
        )}
        {loading && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader className="h-4 w-4 animate-spin" /> Memuat koneksi…
          </p>
        )}

        {conn && !loading && (
          <>
            <p className="text-sm">
              Status:{' '}
              <strong>
                {conn.connected
                  ? `Terhubung${auto ? ' (otomatis)' : ' (manual)'}`
                  : 'Belum terhubung'}
              </strong>
            </p>

            {guidance && guidance.kind !== 'none' && (
              <div className="space-y-2">
                <p className="text-sm text-destructive">{guidance.message}</p>
                {guidance.action === 'pairing' && (
                  <Button asChild variant="outline">
                    <a href={conn.hubDashboardUrl} target="_blank" rel="noreferrer">
                      Pairing ulang di MiraHub
                      <ExternalLink className="ml-2 h-4 w-4" />
                    </a>
                  </Button>
                )}
              </div>
            )}
            {!conn.provisioningAvailable && (
              <p className="text-sm text-destructive">
                {conn.provisioningMessage
                  || 'Provisioning otomatis belum aktif. Pakai cara manual di bawah.'}
              </p>
            )}
            {!conn.connected && conn.provisioningAvailable
              && conn.provisioningMessage && (
              <p className="text-sm text-destructive">{conn.provisioningMessage}</p>
            )}

            {lastWa && (
              <p
                className={
                  lastWa.status === 'sent' || lastWa.status === 'already_sent'
                    ? 'text-sm text-muted-foreground'
                    : 'text-sm text-destructive'
                }
              >
                Notifikasi WhatsApp otomatis terakhir
                {WHATSAPP_KIND_LABEL[lastWa.kind]
                  ? ` (${WHATSAPP_KIND_LABEL[lastWa.kind]})`
                  : ''}
                : {lastWa.message} ({when(lastWa.atMs)})
              </p>
            )}

            {conn.connected && (
              <div className="space-y-1 text-sm text-muted-foreground">
                <p>
                  API key: <strong>{conn.apiKeyMasked}</strong> (tersimpan
                  terenkripsi, tidak ditampilkan lagi)
                </p>
                <p>Terhubung sejak: {when(conn.connectedAtMs)}</p>
                {auto && (
                  <p>
                    Kuota tersinkron paket {conn.provisionedPlan}:{' '}
                    {conn.provisionedQuotaWhatsapp.toLocaleString('id-ID')} pesan
                    WhatsApp + {conn.provisionedQuotaAi.toLocaleString('id-ID')}{' '}
                    balasan AI (sinkron terakhir {when(conn.lastProvisionedAtMs)})
                  </p>
                )}
                <p>
                  Webhook pembayaran terakhir diterima: {when(conn.lastWebhookAtMs)}
                </p>
              </div>
            )}

            {auto && (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">
                  Langkah berikutnya: <strong>pairing WhatsApp</strong> +{' '}
                  <strong>atur QRIS</strong> di MiraHub, masuk sebagai{' '}
                  <strong>{conn.ownerEmail}</strong>.
                </p>
                <Button asChild variant="outline">
                  <a href={conn.hubDashboardUrl} target="_blank" rel="noreferrer">
                    Buka dashboard MiraHub
                    <ExternalLink className="ml-2 h-4 w-4" />
                  </a>
                </Button>
              </div>
            )}

            {!conn.connected && (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">
                  Otomatis mengikuti paket. Email owner:{' '}
                  <strong>{conn.ownerEmail}</strong>.
                </p>
                <Button
                  disabled={busy || !conn.provisioningAvailable}
                  onClick={() => void provision()}
                >
                  {provisioning && (
                    <Loader className="mr-2 h-4 w-4 animate-spin" />
                  )}
                  {provisioning ? 'Menghubungkan ulang…' : 'Hubungkan ulang MiraHub'}
                </Button>
              </div>
            )}

            {manual && confirmAction !== 'provision' && (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">
                  Masih manual. Hubungkan ulang agar otomatis mengikuti paket?
                </p>
                <Button
                  variant="outline"
                  disabled={busy || !conn.provisioningAvailable}
                  onClick={() => setConfirmAction('provision')}
                >
                  Hubungkan ulang MiraHub
                </Button>
              </div>
            )}

            {manual && confirmAction === 'provision' && (
              <div className="space-y-2 rounded-md border border-destructive/50 p-3">
                <p className="text-sm">
                  <strong>Hubungkan ulang MiraHub?</strong> Kredensial
                  manual yang sekarang dipakai akan berhenti berlaku dan
                  diganti koneksi otomatis mengikuti paket Chika POS.
                  Tenant MiraHub toko yang sama dipakai lagi (tidak dobel).
                  Merchant QRIS + device WhatsApp perlu diatur ulang di
                  dashboard MiraHub dengan email owner {conn.ownerEmail}.
                  Riwayat transaksi toko tidak hilang.
                </p>
                <div className="flex gap-2">
                  <Button disabled={busy} onClick={() => void provision()}>
                    {provisioning && (
                      <Loader className="mr-2 h-4 w-4 animate-spin" />
                    )}
                    {provisioning ? 'Menghubungkan ulang…' : 'Ya, hubungkan ulang'}
                  </Button>
                  <Button
                    variant="ghost" disabled={busy}
                    onClick={() => setConfirmAction(null)}
                  >
                    Batal
                  </Button>
                </div>
              </div>
            )}

            {auto && confirmAction !== 'provision' && (
              <Button
                variant="outline"
                disabled={busy || !conn.provisioningAvailable}
                onClick={() => setConfirmAction('provision')}
              >
                Hubungkan ulang MiraHub
              </Button>
            )}
            {auto && confirmAction === 'provision' && (
              <div className="space-y-2 rounded-md border p-3">
                <p className="text-sm">
                  <strong>Hubungkan ulang MiraHub?</strong> Tenant
                  MiraHub toko yang sama dipakai lagi (tidak dobel) dan
                  kuota disinkronkan mengikuti paket. Kredensial baru
                  dibuat dan langsung tersimpan terenkripsi di server;
                  kredensial lama berhenti berlaku. Pairing WhatsApp +
                  QRIS di MiraHub tidak berubah.
                </p>
                <div className="flex gap-2">
                  <Button disabled={busy} onClick={() => void provision()}>
                    {provisioning && (
                      <Loader className="mr-2 h-4 w-4 animate-spin" />
                    )}
                    {provisioning ? 'Menghubungkan ulang…' : 'Ya, hubungkan ulang'}
                  </Button>
                  <Button
                    variant="ghost" disabled={busy}
                    onClick={() => setConfirmAction(null)}
                  >
                    Batal
                  </Button>
                </div>
              </div>
            )}

            {manual && confirmAction !== 'disconnect' && (
              <Button
                variant="destructive" disabled={busy}
                onClick={() => setConfirmAction('disconnect')}
              >
                Putuskan koneksi
              </Button>
            )}
            {manual && confirmAction === 'disconnect' && (
              <div className="space-y-2 rounded-md border border-destructive/50 p-3">
                <p className="text-sm">
                  <strong>Putuskan koneksi MiraHub?</strong> MiraQRIS dan
                  WhatsApp AI CS berhenti bekerja sampai koneksi dipasang
                  lagi. Riwayat transaksi toko tidak hilang.
                </p>
                <div className="flex gap-2">
                  <Button
                    variant="destructive" disabled={busy}
                    onClick={() => void disconnect()}
                  >
                    {busy ? 'Memutus…' : 'Ya, putuskan'}
                  </Button>
                  <Button
                    variant="ghost" disabled={busy}
                    onClick={() => setConfirmAction(null)}
                  >
                    Batal
                  </Button>
                </div>
              </div>
            )}
            {auto && (
              <p className="text-xs text-muted-foreground">
                Otomatis mengikuti paket toko.
              </p>
            )}

            <div className="space-y-2 border-t pt-4">
              <p className="flex items-center gap-1 text-sm font-semibold">
                Cara manual (cadangan) <HelpTip topic="mirahubManual" />
              </p>
              <p className="text-sm text-muted-foreground">
                Webhook URL: <code className="break-all">{conn.webhookUrl}</code>
              </p>
              <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
                Jangan bagikan API key/webhook secret ke siapa pun.
                {auto && ' Menyimpan manual mengganti koneksi otomatis.'}
              </p>
              <form onSubmit={saveManual} className="space-y-3">
                <div className="space-y-1">
                  <Label htmlFor="mirahub-api-key">API key aplikasi Chika POS F&amp;B</Label>
                  <Input
                    id="mirahub-api-key" required type="password"
                    autoComplete="off" value={form.apiKey}
                    onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
                    placeholder="Tempel API key dari MiraHub"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="mirahub-webhook-secret">Webhook secret aplikasi yang sama</Label>
                  <Input
                    id="mirahub-webhook-secret" required type="password"
                    autoComplete="off" value={form.webhookSecret}
                    onChange={(e) => setForm({ ...form, webhookSecret: e.target.value })}
                    placeholder="Tempel webhook secret dari MiraHub"
                  />
                </div>
                <Button type="submit" variant="outline" disabled={busy}>
                  {busy
                    ? 'Menyimpan…'
                    : conn.connected
                      ? 'Ganti API key + webhook secret (manual)'
                      : 'Simpan koneksi manual'}
                </Button>
              </form>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
