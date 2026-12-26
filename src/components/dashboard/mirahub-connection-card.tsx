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
// berperingatan di bawah.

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
  const [error, setError] = React.useState('');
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

  const load = React.useCallback(async () => {
    if (!storeId) return;
    setLoading(true);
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
      setLoading(false);
    }
  }, [headers, storeId]);

  React.useEffect(() => { void load(); }, [load]);

  async function act(path: string, method: string, body?: unknown) {
    setBusy(true);
    setError('');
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
    const json = await act(
      '/api/store/mirahub-connection/provision', 'POST',
      { storeId, confirm: true },
    );
    if (json) {
      toast({
        title: 'Koneksi MiraHub',
        description: String(
          json.message || 'Koneksi MiraHub otomatis terhubung mengikuti paket Chika POS.',
        ),
      });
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

  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-headline tracking-wider">
          Koneksi MiraHub
        </CardTitle>
        <CardDescription>
          MiraQRIS + WhatsApp AI CS berjalan lewat MiraHub. Satu
          langganan Chika POS sudah termasuk MiraHub beserta kuotanya
          (Trial 1.500 pesan WhatsApp + 1.000 AI, Starter 300/bln tanpa
          AI, Growth 1.500 + AI 1.000/bln, Bisnis 4.500 + AI 3.000/bln)
          — koneksi dibuat dan kuotanya disinkronkan otomatis mengikuti
          paket toko, tanpa langganan MiraHub terpisah.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && <p className="text-sm text-destructive">{error}</p>}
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

            {conn.provisioningSyncPending && (
              <p className="text-sm text-destructive">
                {conn.provisioningSyncError
                  || 'Sinkron kuota MiraHub tertunda. Koneksi lama tetap dipakai.'}{' '}
                Tekan <strong>Sinkronkan sekarang</strong> untuk mencoba lagi.
              </p>
            )}
            {!conn.connected && conn.provisioningMessage && (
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
                  Tinggal dua langkah di dashboard MiraHub:{' '}
                  <strong>pairing WhatsApp</strong> dan{' '}
                  <strong>atur QRIS</strong> toko. Masuk dengan email owner{' '}
                  <strong>{conn.ownerEmail}</strong> (email terverifikasi
                  yang sama dengan akun Chika POS ini). Di MiraHub hanya
                  terlihat kuota + top-up, tanpa harga paket MiraHub terpisah.
                </p>
                <Button asChild variant="outline">
                  <a href={conn.hubDashboardUrl} target="_blank" rel="noreferrer">
                    Buka dashboard MiraHub
                    <ExternalLink className="ml-2 h-4 w-4" />
                  </a>
                </Button>
              </div>
            )}

            {!conn.connected && conn.provisioningAvailable && (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">
                  Hubungkan otomatis mengikuti paket Chika POS, lalu
                  pairing WhatsApp + atur QRIS di dashboard MiraHub dengan
                  email owner <strong>{conn.ownerEmail}</strong>.
                </p>
                <Button disabled={busy} onClick={() => void provision()}>
                  {busy ? 'Menghubungkan…' : 'Hubungkan otomatis'}
                </Button>
              </div>
            )}

            {manual && conn.provisioningAvailable && confirmAction !== 'provision' && (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">
                  Koneksi ini masih manual. Pindah ke otomatis agar kuota
                  mengikuti paket Chika POS tanpa tempel API key lagi.
                </p>
                <Button
                  variant="outline" disabled={busy}
                  onClick={() => setConfirmAction('provision')}
                >
                  Pindah ke koneksi otomatis
                </Button>
              </div>
            )}

            {confirmAction === 'provision' && (
              <div className="space-y-2 rounded-md border border-destructive/50 p-3">
                <p className="text-sm">
                  <strong>Pindah ke koneksi otomatis?</strong> Kredensial
                  manual yang sekarang dipakai akan berhenti berlaku dan
                  diganti koneksi otomatis mengikuti paket Chika POS.
                  Merchant QRIS + device WhatsApp perlu diatur ulang di
                  dashboard MiraHub dengan email owner {conn.ownerEmail}.
                  Riwayat transaksi toko tidak hilang.
                </p>
                <div className="flex gap-2">
                  <Button disabled={busy} onClick={() => void provision()}>
                    {busy ? 'Memindahkan…' : 'Ya, pindah ke otomatis'}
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
                variant="outline" disabled={busy}
                onClick={() => setConfirmAction('provision')}
              >
                Sinkronkan sekarang
              </Button>
            )}
            {auto && confirmAction === 'provision' && (
              <div className="space-y-2 rounded-md border p-3">
                <p className="text-sm">
                  <strong>Sinkronkan kuota sekarang?</strong> Sinkron
                  membuat kredensial MiraHub baru yang langsung tersimpan
                  terenkripsi; kredensial lama berhenti berlaku. Pairing
                  WhatsApp + QRIS di MiraHub tidak berubah.
                </p>
                <div className="flex gap-2">
                  <Button disabled={busy} onClick={() => void provision()}>
                    {busy ? 'Menyinkronkan…' : 'Ya, sinkronkan'}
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
                Koneksi otomatis dikelola mengikuti paket Chika POS
                (termasuk kuota 0 saat masa paket habis), jadi tidak ada
                tombol putuskan di sini.
              </p>
            )}

            <div className="space-y-2 border-t pt-4">
              <p className="text-sm font-semibold">Cara manual (cadangan)</p>
              <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
                <li>Buka dashboard MiraHub, masuk/daftar dengan akun toko.</li>
                <li>Hubungkan aplikasi baru tipe <strong>Chika POS F&amp;B</strong>.</li>
                <li>
                  Di aplikasi itu, pasang <strong>Webhook URL</strong>:{' '}
                  <code>{conn.webhookUrl}</code>
                </li>
                <li>Salin <strong>API key</strong> + <strong>webhook secret</strong> aplikasi tersebut.</li>
                <li>Tempel keduanya di form bawah ini lalu simpan.</li>
                <li>
                  Pastikan merchant QRIS + device WhatsApp di MiraHub sudah
                  terhubung agar QRIS bisa dibayar dan pesan terkirim.
                </li>
              </ol>
              <p className="text-xs text-muted-foreground">
                API key + webhook secret disimpan terenkripsi dan tidak
                pernah ditampilkan lagi. Jangan kirim keduanya lewat chat
                ke siapa pun.
                {auto && ' Menyimpan cara manual akan mengganti koneksi otomatis ini.'}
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
