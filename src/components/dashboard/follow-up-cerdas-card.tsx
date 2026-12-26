'use client';

import * as React from 'react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { AlertCircle, Loader, Sparkles } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { auth } from '@/lib/firebase';
import { useAuth } from '@/contexts/auth-context';

// Persetujuan Follow Up Cerdas di Pengaturan toko (26 Des
// 2026). Hanya owner/admin toko yang melihat kartu ini dan bisa
// menyalakan/mematikan (ditegakkan server di
// /api/order-follow-up/settings). Default MATI: selama mati
// teks AI + Panggil Suara server tidak jalan dan tidak ada
// potongan; wa.me manual/teks standar/suara perangkat tetap
// gratis. Sesudah disetujui tarif gabungan 0,25 Pradana
// Token: teks AI 0,1 + Panggil Suara 0,15 per aksi yang
// benar-benar dibuat (cache/putar ulang gratis), Kirim
// WhatsApp terhitung kuota WhatsApp MiraHub. Persetujuan
// tarif lama tampil mati + pemberitahuan setuju ulang:
// menyalakan lagi di sini = menyetujui tarif baru.

type RecentCharge = {
  id: string;
  reason: string;
  amount: number;
  balanceAfter: number;
  createdAt: string;
};

export function FollowUpCerdasCard() {
  const { activeStore } = useAuth();
  const { toast } = useToast();
  const [enabled, setEnabled] = React.useState<boolean | null>(null);
  const [needsReconsent, setNeedsReconsent] = React.useState(false);
  const [balance, setBalance] = React.useState<number | null>(null);
  const [recentCharges, setRecentCharges] = React.useState<RecentCharge[]>([]);
  const [isSaving, setIsSaving] = React.useState(false);

  const load = React.useCallback(async () => {
    if (!activeStore) return;
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Sesi login tidak tersedia.');
      const response = await fetch(
        `/api/order-follow-up/settings?storeId=${encodeURIComponent(activeStore.id)}`,
        { headers: { Authorization: `Bearer ${idToken}` } },
      );
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Gagal membaca pengaturan.');
      setEnabled(body.enabled === true);
      setNeedsReconsent(body.needsReconsent === true);
      setBalance(typeof body.pradanaTokenBalance === 'number' ? body.pradanaTokenBalance : 0);
      setRecentCharges(Array.isArray(body.recentCharges) ? body.recentCharges : []);
    } catch (error) {
      console.error('Gagal membaca persetujuan Follow Up Cerdas:', error);
      setEnabled(false);
      setNeedsReconsent(false);
    }
  }, [activeStore]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const handleToggle = async (next: boolean) => {
    if (!activeStore || isSaving) return;
    setIsSaving(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Sesi login tidak tersedia.');
      const response = await fetch('/api/order-follow-up/settings', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ storeId: activeStore.id, enabled: next }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Gagal menyimpan persetujuan.');
      setEnabled(body.enabled === true);
      setNeedsReconsent(body.needsReconsent === true);
      toast({
        title: next ? 'Follow Up Cerdas Diaktifkan' : 'Follow Up Cerdas Dimatikan',
        description: next
          ? 'Tarif gabungan 0,25 Pradana Token disetujui: teks AI 0,1 + Panggil Suara 0,15 per aksi baru, cache/putar ulang gratis.'
          : 'Teks AI dan Panggil Suara server berhenti; tidak ada potongan lagi.',
      });
      void load();
    } catch (error) {
      toast({
        variant: 'destructive',
        title: 'Gagal Menyimpan',
        description: (error as Error).message,
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-headline tracking-wider flex items-center gap-2">
          <Sparkles className="h-5 w-5" /> Follow Up Cerdas
        </CardTitle>
        <CardDescription>
          Persetujuan owner/admin untuk teks AI pantun/fakta dan Panggil Suara
          pesanan siap.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-start justify-between gap-4 rounded-md border p-3">
          <div className="space-y-1">
            <Label htmlFor="follow-up-cerdas-switch" className="font-normal">
              Aktifkan Follow Up Cerdas untuk toko ini
            </Label>
            <p className="text-xs text-muted-foreground">
              Tarif gabungan <strong>0,25 Pradana Token</strong>: teks AI{' '}
              <strong>0,1</strong> + Panggil Suara <strong>0,15</strong> per aksi
              yang benar-benar dibuat (cache dan putar ulang gratis).
              Kirim WhatsApp terhitung kuota WhatsApp MiraHub.
              Selama mati, aksi berbayar tidak jalan dan tidak ada potongan;
              wa.me manual, teks standar, dan suara perangkat tetap gratis.
            </p>
            {needsReconsent && (
              <p className="flex items-start gap-1.5 text-xs font-medium text-destructive">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Tarif Follow Up Cerdas berubah jadi gabungan 0,25 token
                  (teks AI 0,1 + Panggil Suara 0,15). Persetujuan tarif lama
                  tidak berlaku lagi — nyalakan lagi untuk menyetujui tarif
                  baru. Selama belum disetujui ulang, teks AI dan Panggil
                  Suara server tidak jalan dan tidak ada potongan.
                </span>
              </p>
            )}
          </div>
          {enabled === null ? (
            <Skeleton className="h-6 w-11 shrink-0" />
          ) : (
            <div className="flex items-center gap-2 shrink-0">
              {isSaving && <Loader className="h-4 w-4 animate-spin" />}
              <Switch
                id="follow-up-cerdas-switch"
                checked={enabled}
                disabled={isSaving}
                onCheckedChange={handleToggle}
              />
            </div>
          )}
        </div>
        {balance !== null && (
          <p className="text-sm text-muted-foreground">
            Saldo Pradana Token toko:{' '}
            <span className="font-semibold text-foreground">
              {balance.toLocaleString('id-ID', { maximumFractionDigits: 2 })} token
            </span>
          </p>
        )}
        {recentCharges.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm font-semibold">Riwayat potongan terakhir</p>
            <ul className="space-y-1 text-xs text-muted-foreground">
              {recentCharges.map((charge) => (
                <li key={charge.id} className="flex justify-between gap-2">
                  <span>
                    {charge.reason}
                    {charge.createdAt
                      ? ` — ${new Date(charge.createdAt).toLocaleString('id-ID')}`
                      : ''}
                  </span>
                  <span className="shrink-0">
                    {charge.amount.toLocaleString('id-ID', { maximumFractionDigits: 2 })} token
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
