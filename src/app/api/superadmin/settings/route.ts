import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin, writeAuditLog } from '@/lib/server/superadmin';
import { getTransactionFeeSettings } from '@/lib/server/app-settings';
import { defaultBankAccountSettings } from '@/lib/bank-account-shared';
import { isValidQrisPayload, parseQrisInfo } from '@/lib/qris';

// Pengaturan global platform di koleksi appSettings:
//   transactionFees  biaya platform & langganan katalog
//   bankAccount      rekening tujuan transfer top-up
//   whatsappConfig   device & grup admin notifikasi WhatsApp
//   loginPromo       teks promo di halaman login
//   qrisConfig       payload QRIS statis platform untuk top-up token
const SETTING_DOCS = ['transactionFees', 'bankAccount', 'whatsappConfig', 'loginPromo', 'qrisConfig'] as const;

export async function GET(req: NextRequest) {
  const gate = await requireSuperAdmin(req);
  if ('error' in gate) return gate.error;
  const { db } = gate;

  try {
    const [fees, bankDoc, whatsappDoc, promoDoc, qrisDoc] = await Promise.all([
      getTransactionFeeSettings(),
      db.collection('appSettings').doc('bankAccount').get(),
      db.collection('appSettings').doc('whatsappConfig').get(),
      db.collection('appSettings').doc('loginPromo').get(),
      db.collection('appSettings').doc('qrisConfig').get(),
    ]);

    return NextResponse.json({
      transactionFees: fees,
      bankAccount: { ...defaultBankAccountSettings, ...(bankDoc.data() || {}) },
      whatsappConfig: {
        deviceId: whatsappDoc.data()?.deviceId || '',
        adminGroup: whatsappDoc.data()?.adminGroup || '',
        // Env var menang atas Firestore; beri tahu UI bila itu terjadi.
        deviceIdFromEnv: Boolean(process.env.WHATSAPP_DEVICE_ID),
        adminGroupFromEnv: Boolean(process.env.WHATSAPP_ADMIN_GROUP),
      },
      loginPromo: {
        title: promoDoc.data()?.title || '',
        text: promoDoc.data()?.text || '',
      },
      qrisConfig: {
        payload: qrisDoc.data()?.payload || '',
        merchantName: qrisDoc.data()?.merchantName || '',
        merchantId: qrisDoc.data()?.merchantId || '',
      },
    });
  } catch (error) {
    console.error('Superadmin settings GET error:', error);
    return NextResponse.json({ error: 'Gagal memuat pengaturan' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const gate = await requireSuperAdmin(req);
  if ('error' in gate) return gate.error;
  const { db, uid } = gate;

  const body = await req.json().catch(() => ({}));
  const docId = body.docId as string;
  const values = body.values;
  if (!SETTING_DOCS.includes(docId as any) || !values || typeof values !== 'object') {
    return NextResponse.json({ error: 'Pengaturan tidak valid' }, { status: 400 });
  }

  // Hanya field yang dikenal yang disimpan, angka dipastikan angka.
  const sanitized: Record<string, unknown> = {};
  if (docId === 'transactionFees') {
    const numericFields = [
      'tokenValueRp', 'feePercentage', 'minFeeRp', 'maxFeeRp', 'aiUsageFee',
      'newStoreBonusTokens', 'aiBusinessPlanFee', 'aiSessionFee',
      'aiSessionDurationMinutes', 'catalogTrialFee', 'catalogTrialDurationMonths',
      'catalogMonthlyFee', 'catalogSixMonthFee', 'catalogYearlyFee',
      'taxPercentage', 'serviceFeePercentage',
    ];
    for (const field of numericFields) {
      if (values[field] !== undefined) {
        const num = Number(values[field]);
        if (!Number.isFinite(num) || num < 0) {
          return NextResponse.json({ error: `Nilai ${field} tidak valid` }, { status: 400 });
        }
        sanitized[field] = num;
      }
    }
  } else if (docId === 'bankAccount') {
    for (const field of ['bankName', 'accountNumber', 'accountHolder']) {
      if (values[field] !== undefined) sanitized[field] = String(values[field]).trim();
    }
  } else if (docId === 'whatsappConfig') {
    for (const field of ['deviceId', 'adminGroup']) {
      if (values[field] !== undefined) sanitized[field] = String(values[field]).trim();
    }
  } else if (docId === 'qrisConfig') {
    const payload = String(values.payload || '').trim();
    if (payload && !isValidQrisPayload(payload)) {
      return NextResponse.json({ error: 'Payload QRIS tidak valid' }, { status: 400 });
    }
    sanitized.payload = payload;
    sanitized.merchantName = payload ? parseQrisInfo(payload)?.merchantName || '' : '';
    if (values.merchantId !== undefined) {
      sanitized.merchantId = String(values.merchantId).trim();
    }
  } else if (docId === 'loginPromo') {
    for (const field of ['title', 'text']) {
      if (values[field] !== undefined) sanitized[field] = String(values[field]).trim();
    }
  }

  try {
    await db.collection('appSettings').doc(docId).set(sanitized, { merge: true });
    await writeAuditLog(db, uid, 'update-settings', { docId, fields: Object.keys(sanitized) });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Superadmin settings PUT error:', error);
    return NextResponse.json({ error: 'Gagal menyimpan pengaturan' }, { status: 500 });
  }
}
