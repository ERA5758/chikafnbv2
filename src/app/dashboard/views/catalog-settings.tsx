

'use client';

import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/contexts/auth-context';
import { ExternalLink, QrCode as QrCodeIcon, Star, Calendar, AlertCircle, Sparkles as SparklesIcon, Upload, Loader, Save, Image as ImageIcon } from 'lucide-react';
import { useDashboard } from '@/contexts/dashboard-context';
import { Skeleton } from '@/components/ui/skeleton';
import { AIConfirmationDialog } from '@/components/dashboard/ai-confirmation-dialog';
import { SubscriptionPlansCard } from '@/components/dashboard/subscription-plans-card';
import { useToast } from '@/hooks/use-toast';
import { auth, db, storage } from '@/lib/firebase';
import { doc, updateDoc, setDoc } from 'firebase/firestore';
import { format } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { QrCodeDialog } from '@/components/dashboard/QrCodeDialog';
import { Input } from '@/components/ui/input';
import Image from 'next/image';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { uploadImageToR2, prepareImageForUpload } from '@/lib/upload-image';
import { decodeQrisImage } from '@/lib/qris-image';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { isValidQrisPayload, parseQrisInfo } from '@/lib/qris';
import { siteUrl } from '@/lib/site-url';
import { HelpTip } from '@/components/help/help-tip';
import { Badge } from '@/components/ui/badge';
import {
  catalogMerchantStateLabel,
  catalogQrisSourceFor,
} from '@/lib/catalog-qris-core';

export default function CatalogSettings() {
  const { activeStore, refreshActiveStore, updateActiveStore } = useAuth();
  const { dashboardData, isLoading } = useDashboard();
  const { feeSettings } = dashboardData;
  const { toast } = useToast();

  const [qrisImageFile, setQrisImageFile] = React.useState<File | null>(null);
  const [qrisImagePreview, setQrisImagePreview] = React.useState<string | null>(activeStore?.qrisImageUrl || null);
  const [isSavingQris, setIsSavingQris] = React.useState(false);
  const [qrisPayloadInput, setQrisPayloadInput] = React.useState(activeStore?.qrisPayload || '');
  const [isSavingPayload, setIsSavingPayload] = React.useState(false);
  const payloadInfo = qrisPayloadInput.trim() ? parseQrisInfo(qrisPayloadInput.trim()) : null;
  const qrisFileInputRef = React.useRef<HTMLInputElement>(null);
  const [hubStatus, setHubStatus] = React.useState<{
    connected: boolean;
    credentialsUsable: boolean | null;
    catalogMerchantState: string;
    catalogMerchantName: string;
    hubDashboardUrl: string;
  } | null>(null);
  const [hubStatusLoading, setHubStatusLoading] = React.useState(true);
  const [hubStatusError, setHubStatusError] = React.useState('');

  React.useEffect(() => {
    const storeId = activeStore?.id;
    if (!storeId) return;
    let cancelled = false;
    setHubStatusLoading(true);
    (async () => {
      try {
        const idToken = await auth.currentUser?.getIdToken(true);
        if (!idToken) throw new Error('Sesi tidak valid, silakan login lagi.');
        const res = await fetch(`/api/store/mirahub-connection?storeId=${encodeURIComponent(storeId)}`, {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Status MiraHub gagal dimuat.');
        if (!cancelled) {
          setHubStatus(data.connection);
          setHubStatusError('');
        }
      } catch (e) {
        if (!cancelled) {
          setHubStatusError(e instanceof Error ? e.message : 'Status MiraHub gagal dimuat.');
        }
      } finally {
        if (!cancelled) setHubStatusLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [activeStore?.id]);

  React.useEffect(() => {
    if (activeStore && !activeStore.catalogSlug) {
      console.log("Toko lama terdeteksi, membuat catalogSlug...");
      const generateAndSaveSlug = async () => {
        try {
          const newSlug = activeStore.name
            .toLowerCase()
            .replace(/\s+/g, '-')
            .replace(/[^\w\-]+/g, '')
            .replace(/\-\-+/g, '-')
            .replace(/^-+/, '')
            .replace(/-+$/, '') + '-' + Math.random().toString(36).substring(2, 7);

          const storeRef = doc(db, 'stores', activeStore.id);
          const slugRef = doc(db, 'catalogSlugs', newSlug);

          await Promise.all([
            updateDoc(storeRef, { catalogSlug: newSlug }),
            setDoc(slugRef, { storeId: activeStore.id })
          ]);
          
          toast({
            title: "Pembaruan Toko",
            description: "URL katalog unik telah dibuat untuk toko Anda.",
          });
          
          refreshActiveStore();

        } catch (error) {
            console.error("Gagal membuat dan menyimpan catalogSlug:", error);
            toast({
                variant: 'destructive',
                title: 'Gagal Memperbarui Toko',
                description: 'Tidak dapat membuat URL katalog unik saat ini.',
            });
        }
      };
      generateAndSaveSlug();
    }
    if (activeStore?.qrisImageUrl) {
        setQrisImagePreview(activeStore.qrisImageUrl);
    }
  }, [activeStore, refreshActiveStore, toast]);


  const handleOpenCatalog = () => {
    if (activeStore?.catalogSlug) {
      window.open(`/katalog/${activeStore.catalogSlug}`, '_blank');
    }
  };
  
  const handleQrisFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setQrisImageFile(file);
      setQrisImagePreview(URL.createObjectURL(file));
      const decoded = await decodeQrisImage(file);
      if (decoded && isValidQrisPayload(decoded)) {
        setQrisPayloadInput(decoded);
        toast({ title: 'Payload QRIS terbaca', description: `Merchant: ${parseQrisInfo(decoded)?.merchantName || '-'} . Klik Simpan QRIS Dinamis untuk mengaktifkan nominal otomatis.` });
      }
    }
  };

  const handleSaveQrisPayload = async () => {
    if (!activeStore) return;
    const payload = qrisPayloadInput.trim();
    if (payload && !isValidQrisPayload(payload)) {
      toast({ variant: 'destructive', title: 'Payload QRIS tidak valid', description: 'Periksa lagi teks payload-nya, atau unggah gambar QRIS agar dibaca otomatis.' });
      return;
    }
    setIsSavingPayload(true);
    try {
      const merchantName = payload ? parseQrisInfo(payload)?.merchantName || null : null;
      await updateDoc(doc(db, 'stores', activeStore.id), {
        qrisPayload: payload || null,
        qrisMerchantName: merchantName,
      });
      updateActiveStore({ qrisPayload: payload || undefined, qrisMerchantName: merchantName || undefined });
      toast({
        title: payload ? 'QRIS Dinamis Aktif!' : 'QRIS Dinamis Dimatikan',
        description: payload
          ? `Nominal transaksi akan terisi otomatis untuk merchant ${merchantName || 'toko Anda'} di kasir dan katalog.`
          : 'Pembayaran kembali memakai gambar QRIS statis.',
      });
    } catch (error) {
      toast({ variant: 'destructive', title: 'Gagal Menyimpan', description: (error as Error).message });
    } finally {
      setIsSavingPayload(false);
    }
  };

  const handleDecodeExistingQris = async () => {
    if (!activeStore?.qrisImageUrl) return;
    const decoded = await decodeQrisImage(activeStore.qrisImageUrl);
    if (decoded && isValidQrisPayload(decoded)) {
      setQrisPayloadInput(decoded);
      toast({ title: 'Payload QRIS terbaca', description: `Merchant: ${parseQrisInfo(decoded)?.merchantName || '-'}. Klik Simpan QRIS Dinamis untuk mengaktifkan.` });
    } else {
      toast({ variant: 'destructive', title: 'Tidak terbaca', description: 'Gambar QRIS yang tersimpan tidak bisa dibaca otomatis. Unggah ulang gambarnya atau tempel payload teksnya.' });
    }
  };

  const handleSaveQris = async () => {
    if (!qrisImageFile || !activeStore) {
        toast({ variant: "destructive", title: "Pilih Gambar", description: "Silakan pilih file gambar QRIS untuk diunggah." });
        return;
    }
    setIsSavingQris(true);
    try {
        let downloadURL: string;
        try {
            downloadURL = await uploadImageToR2(qrisImageFile, 'qris-images');
        } catch (e) {
            console.warn('Upload R2 gagal, memakai Firebase Storage:', e);
            const prepared = await prepareImageForUpload(qrisImageFile, 'qris-images');
            const fallbackName = prepared.contentType === 'image/webp' ? `${Date.now()}-qris.webp` : `${Date.now()}-${qrisImageFile.name}`;
            const imageRef = ref(storage, `qris_images/${activeStore.id}/${fallbackName}`);
            await uploadBytes(imageRef, prepared.blob, { contentType: prepared.contentType });
            downloadURL = await getDownloadURL(imageRef);
        }

        const storeRef = doc(db, 'stores', activeStore.id);
        await updateDoc(storeRef, { qrisImageUrl: downloadURL });

        updateActiveStore({ qrisImageUrl: downloadURL });

        toast({ title: "QRIS Berhasil Disimpan!", description: "Gambar QRIS Anda telah diperbarui." });
    } catch (error) {
        toast({ variant: "destructive", title: "Gagal Menyimpan", description: (error as Error).message });
    } finally {
        setIsSavingQris(false);
    }
  };


  const handleSubscription = async (planId: number | 'trial') => {
    try {
        const idToken = await auth.currentUser?.getIdToken(true);
        if (!idToken || !activeStore) {
            throw new Error("Sesi tidak valid atau toko tidak aktif.");
        }
        
        const response = await fetch('/api/store/subscribe-catalog', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${idToken}`,
            },
            body: JSON.stringify({ storeId: activeStore.id, planId }),
        });

        if (!response.ok) {
            const errorData = await response.json();
            throw new Error(errorData.error || `Gagal memproses langganan.`);
        }
        
        const result = await response.json();

        toast({
            title: 'Langganan Berhasil!',
            description: `Katalog Digital Premium Anda telah diperpanjang.`,
        });

        if (result.newExpiryDate) {
            updateActiveStore({ 
                catalogSubscriptionExpiry: result.newExpiryDate,
                pradanaTokenBalance: result.newBalance,
                hasUsedCatalogTrial: planId === 'trial' ? true : activeStore.hasUsedCatalogTrial,
            });
        } else {
            refreshActiveStore(); 
        }
        return result;
    } catch (error) {
        console.error(`Subscription error:`, error);
        throw error; // Re-throw for AIConfirmationDialog
    }
  };


  if (isLoading || !feeSettings || !activeStore) {
      return (
          <div className="grid gap-6">
              <Skeleton className="h-64 w-full" />
              <div className="grid md:grid-cols-3 gap-6">
                  <Skeleton className="h-64 w-full" />
                  <Skeleton className="h-64 w-full" />
                  <Skeleton className="h-64 w-full" />
              </div>
          </div>
      )
  }
  
  const originalMonthly = feeSettings.catalogMonthlyFee * 6;
  const sixMonthSaving = originalMonthly > 0 ? originalMonthly - feeSettings.catalogSixMonthFee : 0;

  const originalYearly = feeSettings.catalogMonthlyFee * 12;
  const yearlySaving = originalYearly > 0 ? originalYearly - feeSettings.catalogYearlyFee : 0;

  const expiryDate = activeStore?.catalogSubscriptionExpiry ? new Date(activeStore.catalogSubscriptionExpiry) : null;
  const isSubscriptionActive = expiryDate ? expiryDate > new Date() : false;
  // Tautan katalog yang dibagikan selalu subdomain resmi, walau
  // dashboard dibuka dari domain vercel.app cadangan.
  const catalogUrl = activeStore.catalogSlug
    ? `${siteUrl()}/katalog/${activeStore.catalogSlug}`
    : '';
    
  const isTrialAvailable = !activeStore?.hasUsedCatalogTrial && feeSettings?.catalogTrialFee > 0;


  return (
    <div className="grid gap-6">
        {isSubscriptionActive && expiryDate && (
            <Alert className="border-green-500 bg-green-500/10 text-green-700">
                <Calendar className="h-4 w-4" />
                <AlertTitle className="font-semibold">Langganan Katalog Premium Aktif</AlertTitle>
                <AlertDescription>
                    Fitur katalog digital Anda aktif hingga {format(expiryDate, "d MMMM yyyy, HH:mm", { locale: idLocale })}.
                </AlertDescription>
            </Alert>
        )}
        
        
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-1 font-headline tracking-wider">
                    Katalog Digital Publik <HelpTip topic="katalog" />
                </CardTitle>
                <CardDescription>Menu digital + Chika AI untuk pelanggan.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-6">
                <div className="flex flex-col items-stretch w-full gap-2">
                    <QrCodeDialog catalogUrl={catalogUrl} storeName={activeStore.name}>
                        <Button disabled={!isSubscriptionActive} className="w-full">
                            <QrCodeIcon className="mr-2 h-4 w-4" />
                            Tampilkan QR Code Meja
                        </Button>
                    </QrCodeDialog>
                    <Button variant="outline" onClick={handleOpenCatalog} disabled={!isSubscriptionActive} className="w-full">
                        <ExternalLink className="mr-2 h-4 w-4" />
                        Pratinjau Katalog Digital
                    </Button>
                        {!isSubscriptionActive && (
                        <p className="text-xs text-muted-foreground mt-2 text-center">Aktifkan langganan untuk memakai fitur ini.</p>
                    )}
                </div>
            </CardContent>
        </Card>
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-1 font-headline tracking-wider">
                    QRIS Katalog <HelpTip topic="qrisToko" />
                </CardTitle>
                <CardDescription>QRIS toko untuk katalog &amp; kasir.</CardDescription>
                <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
                    Pembayaran masuk ke merchant QRIS toko Anda.
                </p>
            </CardHeader>
            <CardContent className="space-y-4">
                {hubStatusLoading ? (
                  <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader className="h-4 w-4 animate-spin" /> Memeriksa koneksi MiraHub…
                  </p>
                ) : hubStatusError ? (
                  <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertTitle>Status MiraHub tidak diketahui</AlertTitle>
                    <AlertDescription>{hubStatusError} Muat ulang halaman untuk mencoba lagi.</AlertDescription>
                  </Alert>
                ) : hubStatus ? (() => {
                  const source = catalogQrisSourceFor({
                    connected: hubStatus.connected,
                    credentialsUsable: hubStatus.credentialsUsable,
                    merchantState: hubStatus.catalogMerchantState,
                    hasManualQris: Boolean(activeStore.qrisPayload || activeStore.qrisImageUrl),
                  });
                  const connected = hubStatus.connected && hubStatus.credentialsUsable !== false;
                  return (
                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-1.5">
                        <Badge variant="outline" className={connected ? 'border-emerald-500/40 text-emerald-700' : ''}>
                          {connected ? 'MiraHub terhubung' : 'MiraHub belum terhubung'}
                        </Badge>
                        {connected && (
                          <Badge variant="outline" className={hubStatus.catalogMerchantState === 'ready' ? 'border-emerald-500/40 text-emerald-700' : ''}>
                            {catalogMerchantStateLabel(hubStatus.catalogMerchantState)}
                            {hubStatus.catalogMerchantName ? `: ${hubStatus.catalogMerchantName}` : ''}
                          </Badge>
                        )}
                        <Badge variant="secondary">Sumber QRIS katalog: {source.label}</Badge>
                      </div>
                      {connected && hubStatus.catalogMerchantState !== 'ready' && (
                        <p className="text-sm text-muted-foreground">
                          Atur merchant QRIS toko di dashboard MiraHub agar pembayaran katalog terdeteksi otomatis.
                          {hubStatus.hubDashboardUrl && (
                            <> <a className="font-medium text-primary underline" href={hubStatus.hubDashboardUrl} target="_blank" rel="noreferrer">Buka dashboard MiraHub</a></>
                          )}
                        </p>
                      )}
                      {!connected && (
                        <p className="text-sm text-muted-foreground">
                          Hubungkan MiraHub di Pengaturan agar QRIS katalog otomatis dari merchant toko Anda.
                        </p>
                      )}
                    </div>
                  );
                })() : null}
                <p className="text-sm font-medium">Cadangan manual — hanya dipakai bila MiraHub belum terhubung / merchant belum diatur.</p>
                    <div 
                    className="flex justify-center items-center w-full h-48 rounded-md border-2 border-dashed border-input cursor-pointer bg-secondary/50 hover:bg-secondary/70"
                    onClick={() => qrisFileInputRef.current?.click()}
                >
                    {qrisImagePreview ? (
                        <Image src={qrisImagePreview} alt="Pratinjau QRIS" width={192} height={192} className="h-full w-full object-contain rounded-md" unoptimized/>
                    ) : (
                        <div className="text-center text-muted-foreground p-4">
                            <ImageIcon className="mx-auto h-10 w-10" />
                            <p>Klik untuk memilih gambar QRIS</p>
                        </div>
                    )}
                </div>
                <Input 
                    ref={qrisFileInputRef}
                    type="file" 
                    className="hidden" 
                    onChange={handleQrisFileChange}
                    accept="image/png, image/jpeg, image/webp"
                />
                    <Button onClick={handleSaveQris} disabled={isSavingQris || !qrisImageFile} className="w-full">
                    {isSavingQris ? <Loader className="mr-2 h-4 w-4 animate-spin"/> : <Save className="mr-2 h-4 w-4" />}
                    Simpan Gambar QRIS (Cadangan Manual)
                </Button>

                <div className="space-y-3 border-t pt-4">
                    <div>
                        <h3 className="font-semibold">QRIS Dinamis (Nominal Otomatis)</h3>
                        <p className="text-sm text-muted-foreground">
                            Nominal terisi otomatis, pelanggan tinggal scan.
                        </p>
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="qris-payload">Payload QRIS statis</Label>
                        <Textarea
                            id="qris-payload"
                            value={qrisPayloadInput}
                            onChange={(e) => setQrisPayloadInput(e.target.value)}
                            placeholder="00020101021126..."
                            rows={3}
                            className="font-mono text-xs"
                        />
                        {qrisPayloadInput.trim() && (
                            payloadInfo ? (
                                <p className="text-sm text-green-600">
                                    Payload valid · Merchant: {payloadInfo.merchantName || '-'}
                                    {payloadInfo.merchantCity ? ` (${payloadInfo.merchantCity})` : ''}
                                </p>
                            ) : (
                                <p className="text-sm text-destructive">Payload tidak valid. Periksa lagi teksnya.</p>
                            )
                        )}
                        {activeStore?.qrisPayload && (
                            <p className="text-sm text-muted-foreground">
                                Status: QRIS dinamis aktif untuk {activeStore.qrisMerchantName || 'toko ini'}.
                            </p>
                        )}
                    </div>
                    <div className="flex gap-2">
                        <Button onClick={handleSaveQrisPayload} disabled={isSavingPayload} className="flex-1">
                            {isSavingPayload ? <Loader className="mr-2 h-4 w-4 animate-spin"/> : <Save className="mr-2 h-4 w-4" />}
                            Simpan QRIS Dinamis (Cadangan Manual)
                        </Button>
                        {activeStore?.qrisImageUrl && !qrisPayloadInput.trim() && (
                            <Button variant="outline" onClick={handleDecodeExistingQris}>
                                Baca dari Gambar Tersimpan
                            </Button>
                        )}
                    </div>
                </div>
            </CardContent>
        </Card>

        <SubscriptionPlansCard />

    </div>
  );
}
