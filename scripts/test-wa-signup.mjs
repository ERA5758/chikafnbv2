// Tes POST /api/wa-signup (pendaftaran Chika POS F&B via chat WA):
// node --experimental-strip-types scripts/test-wa-signup.mjs
// Tanpa jaringan/Firestore sungguhan: dependensi dimock, tidak ada
// akun/toko sungguhan yang dibuat dan tidak ada WA yang dikirim.
import assert from 'node:assert';
import {
  checkWaSignupSecret,
  handleWaSignup,
  idempotencyKeyHash,
} from '../src/lib/server/wa-signup.ts';
import {
  normalizeWaNumber,
  validateWaSignupInput,
} from '../src/lib/wa-signup-core.ts';

let passed = 0;
async function check(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

const NOW = Date.UTC(2026, 11, 26, 4, 0, 0);
const LOGIN_URL = 'https://fnb.era5758.biz.id/login';
const INPUT = {
  businessName: 'Kedai Kopi Uji',
  email: 'Owner@Kedai.example',
  waNumber: '6281234567890',
  idempotencyKey: 'wa-signup-uji-0001',
};

function mockDeps(overrides = {}) {
  const state = {
    signups: new Map(),
    waBindings: new Map(),
    authUsers: new Map(),
    userDocs: new Map(),
    stores: new Map(),
    rates: new Map(),
    createdAuth: [],
    bundles: [],
    provisioning: [],
    links: [],
    claims: [],
    failBundleOnce: false,
  };
  let uidCounter = 0;
  const deps = {
    now: () => NOW,
    loginUrl: LOGIN_URL,
    randomPassword: () => 'password-acak-uji-tidak-dikirim',
    randomSuffix: () => 'abc12',
    getSignupByKey: async (keyHash) => state.signups.get(keyHash) || null,
    saveSignup: async (keyHash, record) => {
      state.signups.set(keyHash, { ...state.signups.get(keyHash), ...record });
    },
    findWaTrialBinding: async (wa) => state.waBindings.get(wa) || null,
    getAuthUserByEmail: async (email) => state.authUsers.get(email) || null,
    getUserDoc: async (uid) => state.userDocs.get(uid) || null,
    getStore: async (uid) => state.stores.get(uid) || null,
    createAuthUser: async ({ email, password, displayName }) => {
      if (state.authUsers.has(email)) {
        const err = new Error('exists');
        err.code = 'auth/email-already-exists';
        throw err;
      }
      uidCounter += 1;
      const uid = `uid-uji-${uidCounter}`;
      state.authUsers.set(email, { uid, email });
      state.createdAuth.push({ uid, email, password, displayName });
      return { uid };
    },
    setAdminClaims: async (uid) => { state.claims.push(uid); },
    getBonusTokens: async () => 50,
    createStoreBundle: async (input) => {
      if (state.failBundleOnce) {
        state.failBundleOnce = false;
        throw new Error('firestore down');
      }
      state.bundles.push(input);
      state.stores.set(input.uid, {
        name: input.businessName,
        storeType: 'fnb',
        hasUsedTrial14: true,
        subscriptionPlan: 'growth',
        subscriptionBilling: 'trial',
        subscriptionExpiry: input.trialEndsAt,
        waNumber: input.waNumber,
        catalogSlug: input.catalogSlug,
      });
      state.userDocs.set(input.uid, {
        name: input.businessName,
        email: input.email,
        whatsapp: input.waNumber,
        waNumber: input.waNumber,
        role: 'admin',
        storeId: input.uid,
      });
      state.signups.set(input.keyHash, {
        ...state.signups.get(input.keyHash),
        status: 'created',
        uid: input.uid,
        storeId: input.uid,
        trialEndsAt: input.trialEndsAt,
      });
      state.waBindings.set(input.waNumber, {
        email: input.email, uid: input.uid, storeId: input.uid,
      });
    },
    ensureProvisioning: async (storeId, email) => {
      state.provisioning.push({ storeId, email });
    },
    generateSetPasswordLink: async (email) => {
      const link = `https://example.test/set-password?n=${state.links.length + 1}&e=${email}`;
      state.links.push(link);
      return link;
    },
    consumeRateLimit: async (scope, limit) => {
      const count = state.rates.get(scope) || 0;
      if (count >= limit) return false;
      state.rates.set(scope, count + 1);
      return true;
    },
    ...overrides.deps,
  };
  return { deps, state };
}

await check('secret: env kosong 503, salah/kosong 401, benar ok', async () => {
  assert.equal(checkWaSignupSecret('apa pun', ''), 'not_configured');
  assert.equal(checkWaSignupSecret('apa pun', undefined), 'not_configured');
  assert.equal(checkWaSignupSecret('', 'rahasia-uji'), 'unauthorized');
  assert.equal(checkWaSignupSecret(null, 'rahasia-uji'), 'unauthorized');
  assert.equal(checkWaSignupSecret('salah', 'rahasia-uji'), 'unauthorized');
  assert.equal(checkWaSignupSecret('rahasia-uji', 'rahasia-uji'), 'ok');
});

await check('validasi email/nama/wa/kunci', async () => {
  assert.equal(validateWaSignupInput({ ...INPUT, email: 'bukan-email' }).error, 'invalid_email');
  assert.equal(validateWaSignupInput({ ...INPUT, businessName: ' ' }).error, 'invalid_name');
  assert.equal(validateWaSignupInput({ ...INPUT, businessName: 'x' }).error, 'invalid_name');
  assert.equal(validateWaSignupInput({ ...INPUT, waNumber: '12345' }).error, 'invalid_wa');
  assert.equal(validateWaSignupInput({ ...INPUT, waNumber: '0812' }).error, 'invalid_wa');
  assert.equal(validateWaSignupInput({ ...INPUT, idempotencyKey: '' }).error, 'invalid_idempotency_key');
  const ok = validateWaSignupInput({ ...INPUT, waNumber: '0812-3456-7890' });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.waNumber, '6281234567890');
  assert.equal(ok.value.email, 'owner@kedai.example');
  assert.equal(normalizeWaNumber('+62 812 3456 7890'), '6281234567890');
  const { deps } = mockDeps();
  const bad = await handleWaSignup({ ...INPUT, email: 'jelek' }, deps);
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, 'invalid_email');
});

await check('created: toko trial + ikatan WA + provisioning + link, password tidak bocor', async () => {
  const { deps, state } = mockDeps();
  const res = await handleWaSignup(INPUT, deps);
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'created');
  assert.equal(res.body.app, 'chika-fnb');
  assert.equal(res.body.loginUrl, LOGIN_URL);
  assert.ok(res.body.setPasswordLink.includes('set-password'));
  assert.equal(res.body.trialEndsAt, new Date(NOW + 14 * 86400000).toISOString());
  assert.equal(state.createdAuth.length, 1);
  assert.equal(state.bundles.length, 1);
  assert.equal(state.bundles[0].waNumber, '6281234567890');
  assert.equal(state.bundles[0].catalogSlug, 'kedai-kopi-uji-abc12');
  assert.equal(state.bundles[0].bonusTokens, 50);
  assert.deepEqual(state.claims, ['uid-uji-1']);
  assert.deepEqual(state.provisioning, [{ storeId: 'uid-uji-1', email: 'owner@kedai.example' }]);
  assert.ok(!JSON.stringify(res.body).includes('password-acak'));
  const record = state.signups.get(idempotencyKeyHash(INPUT.idempotencyKey));
  assert.equal(record.status, 'created');
  assert.ok(!JSON.stringify(record).includes('password-acak'));
  assert.ok(!JSON.stringify(record).includes('set-password'));
});

await check('idempotencyKey sama diulang: already_created + link baru, tanpa dobel', async () => {
  const { deps, state } = mockDeps();
  const first = await handleWaSignup(INPUT, deps);
  const second = await handleWaSignup(INPUT, deps);
  assert.equal(second.status, 200);
  assert.equal(second.body.status, 'already_created');
  assert.notEqual(second.body.setPasswordLink, first.body.setPasswordLink);
  assert.equal(second.body.trialEndsAt, first.body.trialEndsAt);
  assert.equal(state.createdAuth.length, 1);
  assert.equal(state.bundles.length, 1);
});

await check('email terdaftar, WA tidak terikat: 409 email_registered tanpa link', async () => {
  const { deps, state } = mockDeps();
  state.authUsers.set('owner@kedai.example', { uid: 'uid-lama', email: 'owner@kedai.example' });
  state.stores.set('uid-lama', { storeType: 'fnb', waNumber: '6289999999999' });
  state.userDocs.set('uid-lama', { email: 'owner@kedai.example', whatsapp: '6289999999999' });
  const res = await handleWaSignup(INPUT, deps);
  assert.equal(res.status, 409);
  assert.equal(res.body.error, 'email_registered');
  assert.equal(res.body.setPasswordLink, undefined);
  assert.equal(state.links.length, 0);
  assert.equal(state.bundles.length, 0);
});

await check('WA terikat akun email itu: 200 reset_link', async () => {
  const { deps, state } = mockDeps();
  state.authUsers.set('owner@kedai.example', { uid: 'uid-lama', email: 'owner@kedai.example' });
  state.stores.set('uid-lama', {
    storeType: 'fnb', waNumber: INPUT.waNumber,
    subscriptionExpiry: '2027-01-09T04:00:00.000Z',
  });
  state.userDocs.set('uid-lama', { email: 'owner@kedai.example', whatsapp: '081234567890' });
  const res = await handleWaSignup({ ...INPUT, idempotencyKey: 'kunci-baru-0002' }, deps);
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'reset_link');
  assert.ok(res.body.setPasswordLink);
  assert.equal(state.bundles.length, 0);
  assert.equal(state.createdAuth.length, 0);
});

await check('WA sudah trial F&B email beda: 429 wa_trial_exists tanpa link', async () => {
  const { deps, state } = mockDeps();
  state.waBindings.set(INPUT.waNumber, {
    email: 'orang@lain.example', uid: 'uid-lain', storeId: 'uid-lain',
  });
  const res = await handleWaSignup(INPUT, deps);
  assert.equal(res.status, 429);
  assert.equal(res.body.error, 'wa_trial_exists');
  assert.equal(state.links.length, 0);
  assert.equal(state.createdAuth.length, 0);
});

await check('rate limit link per WA per hari: 429 rate_limited', async () => {
  const { deps, state } = mockDeps();
  state.authUsers.set('owner@kedai.example', { uid: 'uid-lama', email: 'owner@kedai.example' });
  state.stores.set('uid-lama', { storeType: 'fnb', waNumber: INPUT.waNumber });
  state.userDocs.set('uid-lama', { email: 'owner@kedai.example', whatsapp: INPUT.waNumber });
  let last;
  for (let i = 0; i < 11; i += 1) {
    last = await handleWaSignup({ ...INPUT, idempotencyKey: `kunci-rate-${i}` }, deps);
  }
  assert.equal(last.status, 429);
  assert.equal(last.body.error, 'rate_limited');
  assert.equal(state.links.length, 10);
});

await check('rate limit pembuatan harian: 429 rate_limited, akun tidak dibuat', async () => {
  const { deps, state } = mockDeps({
    deps: { consumeRateLimit: async (scope) => !scope.startsWith('create:') },
  });
  const res = await handleWaSignup(INPUT, deps);
  assert.equal(res.status, 429);
  assert.equal(res.body.error, 'rate_limited');
  assert.equal(state.createdAuth.length, 0);
});

await check('putus tengah jalan (user jadi, toko belum): retry melanjutkan, tidak dobel', async () => {
  const { deps, state } = mockDeps();
  state.failBundleOnce = true;
  const first = await handleWaSignup(INPUT, deps);
  assert.equal(first.status, 500);
  assert.equal(first.body.setPasswordLink, undefined);
  assert.equal(state.createdAuth.length, 1);
  assert.equal(state.bundles.length, 0);
  const second = await handleWaSignup(INPUT, deps);
  assert.equal(second.status, 200);
  assert.equal(second.body.status, 'created');
  assert.ok(second.body.setPasswordLink);
  assert.equal(state.createdAuth.length, 1);
  assert.equal(state.bundles.length, 1);
});

await check('kunci idempotensi dipakai identitas lain: 409 tanpa link', async () => {
  const { deps, state } = mockDeps();
  await handleWaSignup(INPUT, deps);
  const res = await handleWaSignup(
    { ...INPUT, email: 'lain@kedai.example', waNumber: '6287777777777' },
    deps,
  );
  assert.equal(res.status, 409);
  assert.equal(res.body.error, 'idempotency_conflict');
  assert.equal(res.body.setPasswordLink, undefined);
  assert.equal(state.createdAuth.length, 1);
});

console.log(`\n${passed} tes wa-signup lolos`);
