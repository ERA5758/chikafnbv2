'use client';

import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Loader, Send, Volume2, AlertCircle, RefreshCw, Sparkles, ExternalLink } from 'lucide-react';
import type { Customer, Store, Transaction } from '@/lib/types';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { useToast } from '@/hooks/use-toast';
import { auth, db } from '@/lib/firebase';
import { doc, updateDoc } from 'firebase/firestore';
import type { TextToSpeechOutput } from '@/ai/flows/text-to-speech';
import type { OrderReadyFollowUpOutput } from '@/ai/flows/order-ready-follow-up';
import {
  MIRAHUB_URL,
  normalizeWhatsappPhone,
} from '@/lib/order-follow-up-core';
import {
  TTS_LINE_PAUSE_MS,
  TTS_PITCH,
  TTS_RATE,
  buildOrderReadySpeechLines,
  hasIndonesianVoice,
  pickIndonesianVoice,
} from '@/lib/tts-voice';

type OrderReadyDialogProps = {
  transaction: Transaction;
  customer?: Customer;
  store: Store;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
};

type WhatsappStatus = {
  connected: boolean;
  alreadySent: boolean;
  hasCustomerPhone: boolean;
  followUpCerdasEnabled: boolean;
  pradanaTokenBalance: number;
  message: string;
};

// Follow Up Pesanan Cerdas Chika POS F&B (26 Des 2026):
// - Follow Up AI: teks fakta/pantun gpt-4o dari server, di-cache
//   di dokumen transaksi toko; memotong 0,1 Pradana Token per
//   teks yang benar-benar dibuat (cache tidak memotong lagi).
// - Panggil Suara: suara AI konsisten dari server
//   (gpt-4o-mini-tts voice coral speed 0,95, satu suara
//   perempuan semua toko); memotong 0,15 token per suara yang
//   benar-benar dibuat (gabungan teks+suara 0,25), cache/putar
//   ulang tidak memotong. TTS
//   lokal perangkat voice Bahasa Indonesia perempuan terbaik
//   hanya fallback bila server gagal, dengan pemberitahuan dan
//   tanpa potongan.
// - Persetujuan: teks AI + suara server hanya jalan sesudah
//   owner/admin menyalakan Follow Up Cerdas tarif gabungan
//   0,25 di Pengaturan (default mati; persetujuan tarif lama
//   wajib setuju ulang). Selama belum, modal mengarahkan ke
//   Pengaturan; wa.me manual/teks standar/suara perangkat
//   tetap gratis. Rincian kuota/harga internal WhatsApp tidak
//   ditampilkan; cukup terhitung kuota WhatsApp MiraHub.
// - Lebar modal: tidak melebihi layar HP (~360px), teks dan
//   tombol panjang membungkus, tanpa scroll horizontal, isi
//   scroll vertikal, judul + tombol tutup tetap terlihat.
// - Kirim WhatsApp: server-side lewat MiraHub dari nomor
//   WhatsApp toko yang terhubung (pairing); belum terhubung =
//   status jelas + tautan MiraHub, tidak dikirim dari nomor
//   pusat. wa.me hanya manual dari perangkat operator.

export function OrderReadyDialog({
  transaction,
  customer,
  store,
  open,
  onOpenChange,
  onSuccess
}: OrderReadyDialogProps) {
  const [isGeneratingText, setIsGeneratingText] = React.useState(false);
  const [generatedText, setGeneratedText] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = React.useState(false);
  const [audioDataUri, setAudioDataUri] = React.useState('');
  const [waStatus, setWaStatus] = React.useState<WhatsappStatus | null>(null);
  const [waStatusError, setWaStatusError] = React.useState<string | null>(null);
  const [isSendingWhatsapp, setIsSendingWhatsapp] = React.useState(false);
  const [sendResult, setSendResult] = React.useState<string | null>(null);
  const [billingError, setBillingError] = React.useState<string | null>(null);

  const audioRef = React.useRef<HTMLAudioElement>(null);
  // Kunci idempotensi potongan per klik yang disengaja: retry
  // klik yang sama memakai kunci sama (potong sekali), klik
  // baru sesudah sukses membuat kunci baru.
  const textRequestIdRef = React.useRef('');
  const ttsRequestIdRef = React.useRef('');
  const speakingRef = React.useRef(false);
  const { toast } = useToast();

  const customerName = customer?.name || transaction.customerName;
  const manualPhone = normalizeWhatsappPhone(customer?.phone);

  const generateAndCacheText = React.useCallback(async (forceRegenerate: boolean = false) => {
    setIsGeneratingText(true);
    setError(null);
    setBillingError(null);
    setAudioDataUri('');

    if (transaction.generatedFollowUpText && !forceRegenerate) {
        setGeneratedText(transaction.generatedFollowUpText);
        setIsGeneratingText(false);
        return;
    }

    try {
      const idToken = await auth.currentUser?.getIdToken(true);
      if (!idToken) throw new Error("Authentication token not available.");
      if (!textRequestIdRef.current) {
        textRequestIdRef.current =
          typeof crypto !== 'undefined' && 'randomUUID' in crypto
            ? crypto.randomUUID()
            : `text-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      }

      const response = await fetch('/api/ai/order-ready-follow-up', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({
          storeId: transaction.storeId,
          transactionId: transaction.id,
          forceRegenerate,
          requestId: textRequestIdRef.current,
        })
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        if (err.code === 'consent_off' || err.code === 'insufficient_balance') {
          setBillingError(err.error);
          return;
        }
        throw new Error(err.error || 'Failed to generate creative text.');
      }
      textRequestIdRef.current = '';
      ttsRequestIdRef.current = '';

      const result: OrderReadyFollowUpOutput & { chargedToken?: number } = await response.json();
      const newText = result.followUpMessage;
      setGeneratedText(newText);
      textRequestIdRef.current = '';

      // Cache di dokumen transaksi toko pemiliknya.
      try {
        const transactionRef = doc(db, 'stores', transaction.storeId, 'transactions', transaction.id);
        await updateDoc(transactionRef, {
          generatedFollowUpText: newText
        });
        toast({
            title: 'Teks Berhasil Dibuat!',
            description: 'Teks notifikasi baru telah disimpan.',
        });
      } catch (firestoreError) {
        console.error("Failed to cache text to Firestore:", firestoreError);
        // Non-critical error
      }

    } catch (e) {
      console.error("Error generating creative text:", e);
      setError((e as Error).message);
    } finally {
      setIsGeneratingText(false);
    }
  }, [customerName, transaction, store, toast]);

  const loadWhatsappStatus = React.useCallback(async () => {
    setWaStatusError(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Sesi login tidak tersedia.');
      const params = new URLSearchParams({
        storeId: transaction.storeId,
        transactionId: transaction.id,
      });
      const response = await fetch(`/api/order-follow-up/whatsapp?${params}`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Gagal membaca status WhatsApp.');
      setWaStatus(body as WhatsappStatus);
    } catch (e) {
      setWaStatus(null);
      setWaStatusError((e as Error).message);
    }
  }, [transaction.id, transaction.storeId]);

  React.useEffect(() => {
    if (open) {
      if (transaction.generatedFollowUpText) {
        setGeneratedText(transaction.generatedFollowUpText);
      } else {
        setGeneratedText('');
      }
      setError(null);
      setBillingError(null);
      textRequestIdRef.current = '';
      ttsRequestIdRef.current = '';
      setAudioDataUri('');
      setSendResult(null);
      setIsGeneratingText(false);
      setIsSpeaking(false);
      void loadWhatsappStatus();
    } else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      speakingRef.current = false;
    }
  }, [open, transaction, loadWhatsappStatus]);

  // --- Panggil Suara: TTS lokal perangkat ---
  const speakLocally = React.useCallback(async (lines: string[]): Promise<boolean> => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
    const synth = window.speechSynthesis;
    // getVoices() sering kosong pada panggilan pertama; tunggu
    // voiceschanged (maks 1,5 detik) sebelum memilih voice.
    let voices = synth.getVoices();
    if (voices.length === 0) {
      voices = await new Promise<SpeechSynthesisVoice[]>((resolve) => {
        const timer = window.setTimeout(() => resolve(synth.getVoices()), 1500);
        const onChanged = () => {
          window.clearTimeout(timer);
          synth.removeEventListener('voiceschanged', onChanged);
          resolve(synth.getVoices());
        };
        synth.addEventListener('voiceschanged', onChanged);
      });
    }
    const gender = 'female' as const;
    const voice = pickIndonesianVoice(voices, gender);
    if (!hasIndonesianVoice(voices)) {
      toast({
        title: 'Voice Bahasa Indonesia Tidak Ada',
        description: 'Perangkat ini tidak punya voice Bahasa Indonesia; memakai voice bawaan perangkat. Pasang voice Bahasa Indonesia di pengaturan perangkat agar panggilan lebih jelas.',
      });
    }
    synth.cancel();
    speakingRef.current = true;
    try {
      for (const line of lines) {
        if (!speakingRef.current) break;
        await new Promise<void>((resolve, reject) => {
          const utterance = new SpeechSynthesisUtterance(line);
          if (voice) utterance.voice = voice;
          utterance.lang = voice?.lang || 'id-ID';
          utterance.rate = TTS_RATE;
          utterance.pitch = TTS_PITCH;
          utterance.onend = () => resolve();
          utterance.onerror = (event) => {
            // 'canceled'/'interrupted' = operator menutup dialog.
            if (event.error === 'canceled' || event.error === 'interrupted') resolve();
            else reject(new Error(event.error || 'speechSynthesis gagal'));
          };
          synth.speak(utterance);
        });
        // Jeda pendek antarbaris agar pantun/fakta tidak terburu-buru.
        await new Promise((resolve) => window.setTimeout(resolve, TTS_LINE_PAUSE_MS));
      }
      return true;
    } finally {
      speakingRef.current = false;
    }
  }, [toast]);

  const handleTextToSpeech = async () => {
    if (!generatedText) {
        toast({ variant: 'destructive', title: 'Teks Kosong', description: 'Buat teks notifikasi terlebih dahulu dengan tombol "Follow Up AI".' });
        return;
    }
    // Putar ulang audio yang sudah dibuat, tanpa buat ulang.
    if (audioDataUri && audioRef.current) {
      audioRef.current.currentTime = 0;
      await audioRef.current.play().catch(() => undefined);
      return;
    }
    setIsSpeaking(true);
    try {
      // Jalur utama: suara AI konsisten dari server.
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Sesi login tidak tersedia.');
      if (!ttsRequestIdRef.current) {
        ttsRequestIdRef.current =
          typeof crypto !== 'undefined' && 'randomUUID' in crypto
            ? crypto.randomUUID()
            : `tts-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      }
      const response = await fetch('/api/ai/text-to-speech', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${idToken}` },
          body: JSON.stringify({
            storeId: transaction.storeId,
            transactionId: transaction.id,
            message: generatedText,
            requestId: ttsRequestIdRef.current,
          }),
      });
      if (!response.ok) {
          const err = await response.json().catch(() => ({}));
          if (err.code === 'consent_off' || err.code === 'insufficient_balance') {
            // Persetujuan mati / saldo kurang: arahkan ke
            // Pengaturan/top-up, jangan fallback diam-diam.
            setBillingError(err.error);
            return;
          }
          throw new Error(err.error || 'Suara server tidak tersedia.');
      }
      const result: TextToSpeechOutput = await response.json();
      ttsRequestIdRef.current = '';
      setAudioDataUri(result.audioDataUri);
    } catch (serverError) {
      // Fallback jujur + halus: TTS lokal perangkat.
      console.error('TTS server gagal, fallback TTS lokal:', serverError);
      toast({
        title: 'Memakai Suara Cadangan Perangkat',
        description: 'Suara server sedang tidak tersedia, panggilan memakai suara perangkat ini.',
      });
      const lines = buildOrderReadySpeechLines({
        customerName,
        receiptNumber: transaction.receiptNumber,
        message: generatedText,
      });
      const spokenLocally = await speakLocally(lines).catch(() => false);
      if (!spokenLocally) {
        toast({ variant: 'destructive', title: 'Gagal Membuat Suara', description: 'Suara server dan suara perangkat sama-sama tidak tersedia.' });
      }
    } finally {
      setIsSpeaking(false);
    }
  };

  React.useEffect(() => {
    if (audioDataUri && audioRef.current) {
      audioRef.current.play().catch(e => console.error("Audio playback failed:", e));
    }
  }, [audioDataUri]);

  // --- Kirim WhatsApp lewat MiraHub (nomor toko) ---
  const handleSendWhatsApp = async () => {
    if (!generatedText) {
      toast({ variant: 'destructive', title: 'Teks Kosong', description: 'Buat teks notifikasi terlebih dahulu dengan tombol "Follow Up AI".' });
      return;
    }
    setIsSendingWhatsapp(true);
    setSendResult(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Sesi login tidak tersedia.');
      const response = await fetch('/api/order-follow-up/whatsapp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          storeId: transaction.storeId,
          transactionId: transaction.id,
          message: generatedText,
        }),
      });
      const body = await response.json().catch(() => ({}));
      const message = body.message || body.error || 'Pengiriman WhatsApp gagal.';
      setSendResult(message);
      if (body.ok) {
        toast({ title: 'WhatsApp Terkirim', description: message });
        onSuccess?.();
      } else {
        toast({ variant: 'destructive', title: 'WhatsApp Belum Terkirim', description: message });
      }
      void loadWhatsappStatus();
    } catch (e) {
      const message = (e as Error).message;
      setSendResult(message);
      toast({ variant: 'destructive', title: 'WhatsApp Belum Terkirim', description: message });
    } finally {
      setIsSendingWhatsapp(false);
    }
  };

  const handleManualWhatsApp = () => {
     if (!generatedText) {
        toast({ variant: 'destructive', title: 'Teks Kosong', description: 'Buat teks notifikasi terlebih dahulu dengan tombol "Follow Up AI".' });
        return;
    }
    if (!manualPhone) {
      toast({ variant: 'destructive', title: 'Nomor WhatsApp Tidak Ditemukan' });
      return;
    }
    const whatsappUrl = `https://wa.me/${manualPhone}?text=${encodeURIComponent(generatedText)}`;
    window.open(whatsappUrl, '_blank');
    toast({ title: "Membuka WhatsApp Manual...", description: 'Pesan dikirim dari nomor WhatsApp di perangkat ini.' });
  };

  // Gratis tanpa server kita: teks standar lokal untuk wa.me
  // manual, dan suara perangkat. Tetap boleh walau Follow Up
  // Cerdas belum disetujui / saldo kurang.
  const handleStandardText = () => {
    setBillingError(null);
    setGeneratedText(
      `Halo Kak ${customerName}, pesanan Anda di ${store.name} sudah siap diambil. Terima kasih.`,
    );
  };

  const handleLocalSpeech = async () => {
    if (!generatedText) {
      toast({ variant: 'destructive', title: 'Teks Kosong', description: 'Buat teks notifikasi terlebih dahulu.' });
      return;
    }
    setIsSpeaking(true);
    try {
      const lines = buildOrderReadySpeechLines({
        customerName,
        receiptNumber: transaction.receiptNumber,
        message: generatedText,
      });
      const spoken = await speakLocally(lines).catch(() => false);
      if (!spoken) {
        toast({ variant: 'destructive', title: 'Gagal Membuat Suara', description: 'Suara perangkat tidak tersedia.' });
      }
    } finally {
      setIsSpeaking(false);
    }
  };

  const waBlockedReason = waStatus?.alreadySent
    ? 'Sudah terkirim'
    : waStatus && !waStatus.hasCustomerPhone
      ? 'Nomor pelanggan tidak ada'
      : waStatus && !waStatus.connected
        ? 'Belum terhubung ke MiraHub'
        : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] overflow-x-hidden p-4 sm:max-w-lg sm:p-6">
        <DialogHeader className="min-w-0">
          <DialogTitle>Follow Up Pesanan Cerdas</DialogTitle>
          <DialogDescription>
            Panggil pelanggan atau kirim notifikasi WhatsApp dengan bantuan AI.
          </DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-4 py-4 [overflow-wrap:anywhere]">

          {error && (
             <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertTitle>Gagal Membuat Teks</AlertTitle>
              <AlertDescription>
                {error}
                <Button variant="ghost" size="sm" className="mt-2" onClick={() => generateAndCacheText(true)}>
                  <RefreshCw className="mr-2 h-4 w-4" /> Coba Lagi
                </Button>
              </AlertDescription>
            </Alert>
          )}

          {(billingError || (waStatus && waStatus.followUpCerdasEnabled === false)) && (
             <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertTitle>Follow Up Cerdas Belum Aktif / Saldo Kurang</AlertTitle>
              <AlertDescription className="break-words">
                {billingError ||
                  'Teks AI dan Panggil Suara server belum jalan karena owner/admin toko belum menyetujui tarif gabungan 0,25 Pradana Token (teks AI 0,1 + Panggil Suara 0,15) di menu Pengaturan (kartu Follow Up Cerdas), atau persetujuan tarif lama perlu disetujui ulang. Tidak ada token yang dipotong. wa.me manual, teks standar, dan suara perangkat tetap bisa dipakai gratis di bawah.'}
              </AlertDescription>
            </Alert>
          )}

          <p className="break-words text-xs text-muted-foreground">
            Tarif gabungan 0,25 Pradana Token: teks AI 0,1 + Panggil Suara 0,15
            per aksi baru (cache/putar ulang gratis). Kirim WhatsApp terhitung
            kuota WhatsApp MiraHub.
          </p>

          {generatedText ? (
            <Alert variant="default">
              <AlertTitle className="font-semibold">Teks Notifikasi</AlertTitle>
              <AlertDescription className="prose prose-sm dark:prose-invert mt-2 max-w-none whitespace-pre-wrap break-words">
                {generatedText}
              </AlertDescription>
            </Alert>
          ) : (
             <Alert variant="default">
              <AlertTitle>Teks Notifikasi Belum Dibuat</AlertTitle>
              <AlertDescription>
                Klik tombol &quot;Follow Up AI&quot; untuk membuat teks notifikasi yang unik untuk pelanggan ini.
              </AlertDescription>
            </Alert>
          )}

          <Alert variant={waStatus && !waStatus.connected && !waStatus.alreadySent ? 'destructive' : 'default'}>
            <AlertTitle className="font-semibold">WhatsApp Follow Up</AlertTitle>
            <AlertDescription className="mt-1 min-w-0 space-y-2 break-words">
              <p>
                {sendResult ||
                  waStatus?.message ||
                  waStatusError ||
                  'Memeriksa koneksi WhatsApp pengirim…'}
              </p>
              {waStatus && !waStatus.connected && !waStatus.alreadySent && (
                <Button variant="outline" size="sm" asChild className="h-auto min-h-9 max-w-full whitespace-normal py-1.5">
                  <a href={MIRAHUB_URL} target="_blank" rel="noreferrer">
                    Buka MiraHub <ExternalLink className="ml-2 h-3 w-3" />
                  </a>
                </Button>
              )}
            </AlertDescription>
          </Alert>

          <div className="mt-4 grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-3">
            <Button onClick={() => generateAndCacheText(Boolean(generatedText))} disabled={isGeneratingText} className="h-auto min-h-10 w-full min-w-0 whitespace-normal py-2 text-center leading-snug">
                {isGeneratingText ? <Loader className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
                {generatedText ? 'Buat Ulang Teks AI (0,1 token)' : 'Follow Up AI (0,1 token)'}
            </Button>
            <Button onClick={handleTextToSpeech} disabled={isSpeaking || !generatedText} className="h-auto min-h-10 w-full min-w-0 whitespace-normal py-2 text-center leading-snug">
              {isSpeaking ? <Loader className="mr-2 h-4 w-4 animate-spin" /> : <Volume2 className="mr-2 h-4 w-4" />}
              {isSpeaking ? 'Membuat Suara…' : audioDataUri ? 'Putar Ulang Suara' : 'Panggil Suara (0,15 token)'}
            </Button>
            <Button
              onClick={handleSendWhatsApp}
              disabled={isSendingWhatsapp || !generatedText || Boolean(waBlockedReason)}
              className="h-auto min-h-10 w-full min-w-0 whitespace-normal py-2 text-center leading-snug"
            >
              {isSendingWhatsapp ? <Loader className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
              Kirim WhatsApp{waBlockedReason ? ` (${waBlockedReason})` : ''}
            </Button>
          </div>

          <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
            <Button variant="outline" onClick={handleStandardText} className="h-auto min-h-10 w-full min-w-0 whitespace-normal py-2 text-center leading-snug">
              Pakai Teks Standar (gratis)
            </Button>
            <Button
              variant="outline"
              onClick={handleLocalSpeech}
              disabled={isSpeaking || !generatedText}
              className="h-auto min-h-10 w-full min-w-0 whitespace-normal py-2 text-center leading-snug"
            >
              <Volume2 className="mr-2 h-4 w-4" />
              Suara Perangkat (gratis)
            </Button>
          </div>

          <Button
            variant="outline"
            onClick={handleManualWhatsApp}
            disabled={!manualPhone || !generatedText}
            className="h-auto min-h-10 w-full min-w-0 whitespace-normal py-2 text-center leading-snug"
          >
            <Send className="mr-2 h-4 w-4" />
            Buka WhatsApp Manual (wa.me) — dari nomor di perangkat ini
          </Button>

          {!manualPhone && (
            <p className="break-words text-xs text-muted-foreground">
              Nomor WhatsApp pelanggan tidak ada/tidak valid pada pesanan ini, jadi tombol
              WhatsApp mati. Gunakan Panggil Suara atau lengkapi nomor pelanggan dulu.
            </p>
          )}

          {audioDataUri && (
              <audio ref={audioRef} src={audioDataUri} className="mt-4 w-full min-w-0" controls autoPlay/>
          )}

        </div>
      </DialogContent>
    </Dialog>
  );
}
