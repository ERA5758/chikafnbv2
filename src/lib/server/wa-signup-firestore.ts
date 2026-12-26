// Dependensi asli POST /api/wa-signup: Firebase Admin yang sudah
// ada, pembuatan toko yang sama seperti /api/register, provisioning
// MiraHub otomatis yang sudah live. Orkestrasi + kontrak respons
// ada di wa-signup.ts (diuji mock), file ini hanya adaptornya.

import { createHash, randomBytes } from 'node:crypto';
import { getFirebaseAdmin } from './firebase-admin';
import { getTransactionFeeSettings } from './app-settings';
import { ensureHubProvisioning } from './provisioning';
import { siteUrl } from '../site-url';
import { normalizeWaNumber } from '../wa-signup-core';
import {
  defaultRandomPassword,
  type WaSignupDeps,
  type WaSignupRecord,
  type WaTrialBinding,
} from './wa-signup';

export const WA_SIGNUPS_COLLECTION = 'wa_signups';
export const WA_SIGNUP_WA_COLLECTION = 'wa_signup_wa';
export const WA_SIGNUP_RATE_COLLECTION = 'wa_signup_rate';

export function waSignupLoginUrl(): string {
  return `${siteUrl()}/login`;
}

export function createWaSignupDeps(): WaSignupDeps {
  const { auth, db } = getFirebaseAdmin();
  const loginUrl = waSignupLoginUrl();

  return {
    now: () => Date.now(),
    loginUrl,
    randomPassword: defaultRandomPassword,
    randomSuffix: () => randomBytes(6)
      .toString('base64url')
      .replace(/[^a-z0-9]/gi, '')
      .toLowerCase()
      .slice(0, 5)
      .padEnd(5, '0'),

    async getSignupByKey(keyHash) {
      const snap = await db.collection(WA_SIGNUPS_COLLECTION).doc(keyHash).get();
      if (!snap.exists) return null;
      return snap.data() as WaSignupRecord;
    },

    async saveSignup(keyHash, record) {
      await db.collection(WA_SIGNUPS_COLLECTION).doc(keyHash).set(
        { ...record, app: 'chika-fnb', updatedAtMs: Date.now() },
        { merge: true },
      );
    },

    async findWaTrialBinding(waNumber): Promise<WaTrialBinding | null> {
      const bound = await db.collection(WA_SIGNUP_WA_COLLECTION).doc(waNumber).get();
      if (bound.exists) {
        const data = bound.data() || {};
        if (data.email && data.uid) {
          return {
            email: String(data.email),
            uid: String(data.uid),
            storeId: String(data.storeId || data.uid),
          };
        }
      }
      // Registrasi normal sebelum fitur ini: user ber-whatsapp sama
      // dengan toko F&B yang sudah memakai trial. Firestore dipakai
      // bersama retail — toko retail tidak menghabiskan trial F&B.
      const variants = [waNumber, `0${waNumber.slice(2)}`, `+${waNumber}`];
      const candidates = new Map<string, Record<string, unknown>>();
      const byWhatsapp = await db.collection('users')
        .where('whatsapp', 'in', variants)
        .limit(10)
        .get();
      byWhatsapp.forEach((doc) => candidates.set(doc.id, doc.data()));
      const byWaNumber = await db.collection('users')
        .where('waNumber', '==', waNumber)
        .limit(10)
        .get();
      byWaNumber.forEach((doc) => candidates.set(doc.id, doc.data()));

      for (const [uid, user] of candidates) {
        if (normalizeWaNumber(user.whatsapp) !== waNumber
          && normalizeWaNumber(user.waNumber) !== waNumber) continue;
        const storeId = String(user.storeId || uid);
        const storeSnap = await db.collection('stores').doc(storeId).get();
        if (!storeSnap.exists) continue;
        const store = storeSnap.data() || {};
        if (store.storeType === 'retail') continue;
        if (!store.hasUsedTrial14) continue;
        if (!user.email) continue;
        return { email: String(user.email), uid, storeId };
      }
      return null;
    },

    async getAuthUserByEmail(email) {
      try {
        const user = await auth.getUserByEmail(email);
        return { uid: user.uid, email: user.email || email };
      } catch (error) {
        if ((error as { code?: string })?.code === 'auth/user-not-found') return null;
        throw error;
      }
    },

    async getUserDoc(uid) {
      const snap = await db.collection('users').doc(uid).get();
      return snap.exists ? (snap.data() as Record<string, unknown>) : null;
    },

    async getStore(storeId) {
      const snap = await db.collection('stores').doc(storeId).get();
      return snap.exists ? (snap.data() as Record<string, unknown>) : null;
    },

    async createAuthUser({ email, password, displayName }) {
      const user = await auth.createUser({ email, password, displayName });
      return { uid: user.uid };
    },

    async setAdminClaims(uid) {
      await auth.setCustomUserClaims(uid, { role: 'admin' });
    },

    async getBonusTokens() {
      const settings = await getTransactionFeeSettings();
      return settings.newStoreBonusTokens || 0;
    },

    async createStoreBundle(input) {
      const batch = db.batch();
      const storeRef = db.collection('stores').doc(input.uid);
      // Field toko sama persis jalur /api/register (trial 14 hari
      // Growth, storeType fnb/alur dapur), ditambah ikatan WA.
      batch.set(storeRef, {
        name: input.businessName,
        location: '',
        pradanaTokenBalance: input.bonusTokens,
        subscriptionPlan: 'growth',
        subscriptionBilling: 'trial',
        subscriptionOutlets: 1,
        subscriptionExpiry: input.trialEndsAt,
        catalogSubscriptionExpiry: input.trialEndsAt,
        isCatalogPublished: true,
        hasUsedTrial14: true,
        usagePeriod: input.nowIso.slice(0, 7),
        whatsappUsedThisPeriod: 0,
        aiUsedThisPeriod: 0,
        adminUids: [input.uid],
        createdAt: input.nowIso,
        transactionCounter: 0,
        firstTransactionDate: null,
        referralCode: '',
        catalogSlug: input.catalogSlug,
        storeType: 'fnb',
        waNumber: input.waNumber,
        ownerWhatsapp: input.waNumber,
        signupSource: 'wa',
      });
      batch.set(db.collection('users').doc(input.uid), {
        name: input.businessName,
        email: input.email,
        whatsapp: input.waNumber,
        waNumber: input.waNumber,
        role: 'admin',
        status: 'active',
        storeId: input.uid,
      });
      batch.set(
        db.collection(WA_SIGNUPS_COLLECTION).doc(input.keyHash),
        {
          app: 'chika-fnb',
          email: input.email,
          waNumber: input.waNumber,
          businessName: input.businessName,
          status: 'created',
          uid: input.uid,
          storeId: input.uid,
          trialEndsAt: input.trialEndsAt,
          updatedAtMs: Date.now(),
        },
        { merge: true },
      );
      batch.set(
        db.collection(WA_SIGNUP_WA_COLLECTION).doc(input.waNumber),
        {
          app: 'chika-fnb',
          email: input.email,
          uid: input.uid,
          storeId: input.uid,
          trialUsed: true,
          updatedAtMs: Date.now(),
        },
        { merge: true },
      );
      await batch.commit();
    },

    async ensureProvisioning(storeId, ownerEmail) {
      // Fungsi server provisioning yang sama dengan /api/register:
      // idempotent, kuota mengikuti paket Chika (trial = Growth),
      // best-effort — kegagalan tidak menggagalkan pendaftaran.
      await ensureHubProvisioning(storeId, { ownerEmail });
    },

    async generateSetPasswordLink(email) {
      // Link tidak pernah disimpan/dilog; hanya dikembalikan ke
      // pemanggil server-to-server untuk diteruskan ke pelanggan.
      return auth.generatePasswordResetLink(email, { url: loginUrl });
    },

    async consumeRateLimit(scope, limit) {
      const docId = createHash('sha256').update(scope).digest('hex');
      const ref = db.collection(WA_SIGNUP_RATE_COLLECTION).doc(docId);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const count = Number(snap.data()?.count || 0);
        if (count >= limit) return false;
        tx.set(ref, { scope, count: count + 1, updatedAtMs: Date.now() }, { merge: true });
        return true;
      });
    },
  };
}
