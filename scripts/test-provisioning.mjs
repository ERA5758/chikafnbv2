// Tes regresi provisioning MiraHub otomatis Chika POS F&B:
// node --experimental-strip-types scripts/test-provisioning.mjs
// Tanpa jaringan/Firestore sungguhan: dependensi dimock, tidak ada
// tenant sungguhan yang dibuat dan tidak ada checkout/pembayaran.
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  PROVISIONING_WEBHOOK_URL, buildProvisioningPayload,
  parseProvisioningResponse, provisioningDecision, provisioningTarget,
  quotaForPlan, reprovisionGuidance, validateManualConnectionInput,
} from '../src/lib/provisioning-core.ts';
import {
  decryptSecret, encryptSecret, ensureHubProvisioning,
  publicProvisioningConnection,
} from '../src/lib/server/provisioning.ts';

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}
async function checkAsync(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

const NOW = Date.UTC(2026, 11, 25, 3, 0, 0);
const DAY_MS = 24 * 60 * 60 * 1000;
const KEY_MATERIAL = 'material-uji-provisioning';

function provStore(overrides = {}) {
  return {
    storeId: 'store-uji', storeName: 'Kedai Uji',
    ownerEmail: 'owner@kedai.example',
    subscriptionPlan: 'growth', subscriptionBilling: 'trial',
    subscriptionExpiry: new Date(NOW + 14 * DAY_MS).toISOString(),
    status: 'active', ...overrides,
  };
}

function mockFetch(handler) {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, init });
    const result = handler(calls.length, url, init);
    return { status: result.status, json: async () => result.json };
  };
  fetchFn.calls = calls;
  return fetchFn;
}

function provDeps(overrides = {}) {
  const state = { connection: null, saved: [], pending: [], store: provStore() };
  const deps = {
    fetchFn: overrides.fetchFn || mockFetch(() => ({
      status: 201,
      json: {
        ok: true, created: true,
        tenant: {
          tenantId: 'hub-tenant-1', plan: 'trial',
          quota: { whatsapp: 1500, ai: 1000 },
          status: 'active', billing: 'included',
        },
        app: {
          appId: 'hub-app-1', appType: 'chika_pos_fnb',
          webhookUrl: PROVISIONING_WEBHOOK_URL,
        },
        credentials: {
          apiKey: 'api-key-provisioning-uji-1',
          webhookSecret: 'webhook-secret-provisioning-uji-1',
        },
        credentialsRotated: true,
      },
    })),
    secret: 'secret' in overrides ? overrides.secret : 'secret-bersama-uji',
    baseUrl: 'https://hub.era5758.biz.id',
    loadStore: async () => state.store,
    loadConnection: async () => state.connection,
    saveProvisioned: async (store, credentials, meta) => {
      // Meniru saveProvisionedHubConnection: terenkripsi, satu dokumen.
      state.saved.push({ credentials, meta });
      state.connection = {
        storeId: store.storeId, source: 'provisioning',
        apiKeyEnc: encryptSecret(credentials.apiKey, KEY_MATERIAL),
        webhookSecretEnc: encryptSecret(credentials.webhookSecret, KEY_MATERIAL),
        apiKeyLast4: credentials.apiKey.slice(-4),
        provisionedPlan: meta.plan,
        provisionedQuotaWhatsapp: meta.quotaWhatsapp,
        provisionedQuotaAi: meta.quotaAi,
        provisioningSyncPending: meta.syncPending,
        provisioningSyncError: meta.syncError,
        connectedAtMs: NOW, lastProvisionedAtMs: NOW,
        lastWebhookAtMs: 0, updatedAtMs: NOW,
      };
      return state.connection;
    },
    markSyncPending: async (storeId, pending, safeError) => {
      state.pending.push({ storeId, pending, safeError });
      if (state.connection?.source === 'provisioning') {
        state.connection = {
          ...state.connection, provisioningSyncPending: pending,
          provisioningSyncError: pending ? safeError : '',
          lastProvisioningAttemptAtMs: NOW,
        };
      }
    },
    now: () => NOW,
  };
  return { deps, state };
}

check('provisioning: kuota per paket + trial Growth + habis 0/0', () => {
  assert.deepEqual(quotaForPlan('trial'), { whatsapp: 1500, ai: 1000 });
  assert.deepEqual(quotaForPlan('starter'), { whatsapp: 300, ai: 0 });
  assert.deepEqual(quotaForPlan('growth'), { whatsapp: 1500, ai: 1000 });
  assert.deepEqual(quotaForPlan('bisnis'), { whatsapp: 4500, ai: 3000 });

  const trial = provisioningTarget(provStore(), NOW);
  assert.equal(trial.plan, 'trial');
  assert.deepEqual(trial.quota, { whatsapp: 1500, ai: 1000 });
  assert.equal(trial.expired, false);

  for (const [planId, whatsapp, ai] of [
    ['starter', 300, 0], ['growth', 1500, 1000], ['bisnis', 4500, 3000],
  ]) {
    const target = provisioningTarget(provStore({
      subscriptionPlan: planId, subscriptionBilling: 'monthly',
      subscriptionExpiry: new Date(NOW + 30 * DAY_MS).toISOString(),
    }), NOW);
    assert.equal(target.plan, planId);
    assert.deepEqual(target.quota, { whatsapp, ai });
    assert.equal(target.expired, false);
  }

  // Trial habis -> label trial, kuota 0/0.
  const expiredTrial = provisioningTarget(provStore({
    subscriptionExpiry: new Date(NOW - 1).toISOString(),
  }), NOW);
  assert.equal(expiredTrial.plan, 'trial');
  assert.deepEqual(expiredTrial.quota, { whatsapp: 0, ai: 0 });
  assert.equal(expiredTrial.expired, true);

  // Paket habis + toko nonaktif + toko lama tanpa paket -> 0/0.
  assert.deepEqual(provisioningTarget(provStore({
    subscriptionPlan: 'bisnis', subscriptionBilling: 'monthly',
    subscriptionExpiry: new Date(NOW - DAY_MS).toISOString(),
  }), NOW).quota, { whatsapp: 0, ai: 0 });
  assert.deepEqual(provisioningTarget(provStore({
    status: 'inactive',
  }), NOW).quota, { whatsapp: 0, ai: 0 });
  const noPlan = provisioningTarget(provStore({
    subscriptionPlan: undefined, subscriptionBilling: undefined,
    subscriptionExpiry: undefined, catalogSubscriptionExpiry: undefined,
  }), NOW);
  assert.deepEqual(noPlan.quota, { whatsapp: 0, ai: 0 });
  assert.equal(noPlan.expired, true);
});

check('provisioning: payload + parse respons sesuai kontrak, pesan aman', () => {
  const store = provStore();
  const payload = buildProvisioningPayload(store, provisioningTarget(store, NOW));
  assert.deepEqual(payload, {
    product: 'chika-fnb', externalTenantId: 'store-uji',
    tenantName: 'Kedai Uji', ownerEmail: 'owner@kedai.example',
    plan: 'trial', quota: { whatsapp: 1500, ai: 1000 },
    webhookUrl: 'https://fnb.era5758.biz.id/api/webhooks/mirahub',
  });
  const ok = parseProvisioningResponse(200, {
    ok: true, created: false,
    tenant: { tenantId: 't1', plan: 'growth', quota: { whatsapp: 1500, ai: 1000 } },
    app: { appId: 'a1' },
    credentials: { apiKey: 'k'.repeat(32), webhookSecret: 'w'.repeat(32) },
    credentialsRotated: true,
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.credentials.apiKey, 'k'.repeat(32));
  for (const [status, code] of [[503, 'disabled'], [401, 'unauthorized'], [500, 'rejected']]) {
    const failed = parseProvisioningResponse(status, { ok: false, error: 'detail mentah rahasia' });
    assert.equal(failed.ok, false);
    assert.equal(failed.code, code);
    assert.ok(!failed.message.includes('detail mentah'), 'error mentah tidak diteruskan');
    assert.ok(failed.message.includes('manual'), 'pesan fallback manual jujur');
  }
  const noCreds = parseProvisioningResponse(201, { ok: true, credentials: {} });
  assert.equal(noCreds.ok, false, 'respons tanpa kredensial tidak menimpa simpanan');
  assert.equal(validateManualConnectionInput({
    apiKey: 'k'.repeat(32), webhookSecret: 'w'.repeat(32),
  }).ok, true);
  assert.equal(validateManualConnectionInput({
    apiKey: 'pendek', webhookSecret: 'w'.repeat(32),
  }).ok, false);
});

await checkAsync('provisioning sukses: tersimpan terenkripsi, kredensial tak ke klien, idempotent', async () => {
  const { deps, state } = provDeps();
  const result = await ensureHubProvisioning('store-uji', { deps });
  assert.equal(result.status, 'provisioned');
  assert.equal(deps.fetchFn.calls.length, 1);
  const call = deps.fetchFn.calls[0];
  assert.equal(call.url, 'https://hub.era5758.biz.id/api/provisioning/tenants');
  assert.equal(call.init.headers['X-MiraHub-Provisioning-Secret'], 'secret-bersama-uji');
  const sent = JSON.parse(call.init.body);
  assert.equal(sent.product, 'chika-fnb');
  assert.equal(sent.externalTenantId, 'store-uji');
  // Tersimpan terenkripsi, bisa didekripsi kembali, tidak plaintext.
  assert.ok(!state.connection.apiKeyEnc.includes('api-key-provisioning'));
  assert.ok(!state.connection.webhookSecretEnc.includes('webhook-secret-provisioning'));
  assert.equal(decryptSecret(state.connection.apiKeyEnc, KEY_MATERIAL),
    'api-key-provisioning-uji-1');
  assert.equal(decryptSecret(state.connection.webhookSecretEnc, KEY_MATERIAL),
    'webhook-secret-provisioning-uji-1');
  const pub = publicProvisioningConnection(state.connection, {
    ownerEmail: 'owner@kedai.example',
  });
  assert.equal(pub.connected, true);
  assert.equal(pub.source, 'provisioning');
  assert.equal(pub.provisionedQuotaWhatsapp, 1500);
  assert.equal(pub.provisionedQuotaAi, 1000);
  assert.equal(pub.ownerEmail, 'owner@kedai.example');
  assert.ok(!JSON.stringify(pub).includes('api-key-provisioning'),
    'apiKey tidak pernah ke klien');
  assert.ok(!JSON.stringify(pub).includes('webhook-secret-provisioning'),
    'webhookSecret tidak pernah ke klien');
  assert.ok(!JSON.stringify(pub).includes('apiKeyEnc'));
  // Sudah tersinkron: panggilan berikutnya tidak merotasi lagi.
  const again = await ensureHubProvisioning('store-uji', { deps });
  assert.equal(again.status, 'already');
  assert.equal(deps.fetchFn.calls.length, 1, 'tidak ada rotasi sia-sia');
});

await checkAsync('provisioning env kosong/503/401/jaringan putus: fallback manual jujur', async () => {
  const noEnv = provDeps({ secret: '' });
  const r1 = await ensureHubProvisioning('store-uji', { deps: noEnv.deps });
  assert.equal(r1.status, 'unavailable');
  assert.equal(noEnv.deps.fetchFn.calls.length, 0, 'env kosong tidak memanggil API');
  assert.ok(r1.message.includes('belum aktif'));
  assert.ok(r1.message.includes('manual'));
  assert.equal(r1.connection, null);

  for (const status of [503, 401]) {
    const { deps, state } = provDeps({
      fetchFn: mockFetch(() => ({ status, json: { ok: false, error: 'mentah' } })),
    });
    const result = await ensureHubProvisioning('store-uji', { deps });
    assert.equal(result.status, status === 503 ? 'unavailable' : 'failed');
    assert.ok(result.message.includes('manual'));
    assert.ok(!result.message.includes('mentah'));
    assert.equal(state.saved.length, 0, 'kegagalan tidak menyimpan apa pun');
    assert.equal(state.connection, null);
  }
  // Jaringan putus (fetch melempar): registrasi toko tidak gagal.
  const down = provDeps({
    fetchFn: async () => { throw new Error('jaringan putus'); },
  });
  const rDown = await ensureHubProvisioning('store-uji', { deps: down.deps });
  assert.equal(rDown.status, 'failed');
  assert.equal(rDown.connection, null);
});

await checkAsync('provisioning: koneksi manual existing tidak ditimpa diam-diam', async () => {
  const { deps, state } = provDeps();
  state.connection = {
    storeId: 'store-uji', source: 'manual', apiKeyLast4: '9999',
    connectedAtMs: NOW - DAY_MS, updatedAtMs: NOW - DAY_MS, lastWebhookAtMs: 0,
  };
  const result = await ensureHubProvisioning('store-uji', { deps });
  assert.equal(result.status, 'manual');
  assert.equal(deps.fetchFn.calls.length, 0, 'manual tidak di-provisioning diam-diam');
  assert.equal(state.connection.apiKeyLast4, '9999');
  // Data lama tanpa field source juga dianggap manual.
  state.connection = { storeId: 'store-uji', apiKeyLast4: '8888' };
  assert.equal(
    (await ensureHubProvisioning('store-uji', { deps })).status, 'manual');
  assert.equal(deps.fetchFn.calls.length, 0);
  // Eksplisit (tombol pindah berperingatan) baru boleh menimpa.
  const moved = await ensureHubProvisioning('store-uji', { deps, explicit: true });
  assert.equal(moved.status, 'provisioned');
  assert.equal(state.connection.source, 'provisioning');
});

await checkAsync('provisioning: sinkron kuota paket berubah/habis + rotasi + gagal jujur', async () => {
  let generation = 0;
  const plans = [
    { plan: 'trial', quota: { whatsapp: 1500, ai: 1000 } },
    { plan: 'starter', quota: { whatsapp: 300, ai: 0 } },
    null, // generasi 3 gagal
    { plan: 'starter', quota: { whatsapp: 0, ai: 0 } },
  ];
  const fetchFn = mockFetch(() => {
    generation += 1;
    const step = plans[generation - 1];
    if (!step) return { status: 500, json: { ok: false } };
    return {
      status: 200,
      json: {
        ok: true, created: generation === 1,
        tenant: { tenantId: 'hub-tenant-1', plan: step.plan, quota: step.quota },
        app: { appId: 'hub-app-1' },
        credentials: {
          apiKey: `api-key-generasi-${generation}-panjang`,
          webhookSecret: `webhook-secret-generasi-${generation}-panjang`,
        },
        credentialsRotated: true,
      },
    };
  });
  const { deps, state } = provDeps({ fetchFn });
  await ensureHubProvisioning('store-uji', { deps });
  assert.equal(decryptSecret(state.connection.apiKeyEnc, KEY_MATERIAL),
    'api-key-generasi-1-panjang');
  // Trial selesai pindah Starter: sinkron ulang, kredensial gen 2 menimpa.
  state.store = provStore({
    subscriptionPlan: 'starter', subscriptionBilling: 'monthly',
    subscriptionExpiry: new Date(NOW + 30 * DAY_MS).toISOString(),
  });
  const downgraded = await ensureHubProvisioning('store-uji', { deps });
  assert.equal(downgraded.status, 'provisioned');
  assert.equal(decryptSecret(state.connection.apiKeyEnc, KEY_MATERIAL),
    'api-key-generasi-2-panjang');
  assert.equal(state.connection.provisionedQuotaWhatsapp, 300);
  assert.equal(state.connection.provisionedQuotaAi, 0);
  // Paket habis tetapi sinkron gagal: koneksi lama tetap dipakai,
  // status tertunda ditampilkan, tidak ada timpaan kredensial.
  state.store = provStore({
    subscriptionPlan: 'starter', subscriptionBilling: 'monthly',
    subscriptionExpiry: new Date(NOW - 1).toISOString(),
  });
  const failedSync = await ensureHubProvisioning('store-uji', { deps });
  assert.equal(failedSync.status, 'failed');
  assert.equal(failedSync.syncPending, true);
  assert.ok(failedSync.message.includes('tertunda'));
  assert.equal(decryptSecret(state.connection.apiKeyEnc, KEY_MATERIAL),
    'api-key-generasi-2-panjang', 'kredensial lama utuh sesudah sinkron gagal');
  assert.equal(state.connection.provisioningSyncPending, true);
  // Jeda retry otomatis: panggilan langsung berikutnya tidak memukul API.
  const callsBefore = fetchFn.calls.length;
  const retryLater = await ensureHubProvisioning('store-uji', { deps });
  assert.equal(retryLater.status, 'failed');
  assert.equal(retryLater.syncPending, true);
  assert.equal(fetchFn.calls.length, callsBefore);
  // Eksplisit melewati jeda: kuota turun 0/0 karena paket habis.
  const expired = await ensureHubProvisioning('store-uji', { deps, explicit: true });
  assert.equal(expired.status, 'provisioned');
  assert.equal(state.connection.provisionedQuotaWhatsapp, 0);
  assert.equal(state.connection.provisionedQuotaAi, 0);
  assert.equal(decryptSecret(state.connection.apiKeyEnc, KEY_MATERIAL),
    'api-key-generasi-4-panjang');
});

await checkAsync('provisioning: panggilan bersamaan diserialkan satu rotasi', async () => {
  const { deps } = provDeps();
  const [a, b] = await Promise.all([
    ensureHubProvisioning('store-uji', { deps }),
    ensureHubProvisioning('store-uji', { deps }),
  ]);
  assert.equal(deps.fetchFn.calls.length, 1);
  assert.ok([a.status, b.status].includes('provisioned'));
});

check('provisioning: keputusan + permukaan publik bersih + pemicu terpasang', () => {
  const store = provStore();
  const target = provisioningTarget(store, NOW);
  assert.equal(provisioningDecision({
    store, target, connection: null, explicit: false,
  }), 'provision');
  assert.equal(provisioningDecision({
    store: provStore({ ownerEmail: '' }), target,
    connection: null, explicit: false,
  }), 'no-owner-email');
  for (const file of [
    'src/lib/provisioning-core.ts', 'src/lib/server/provisioning.ts',
    'src/components/dashboard/mirahub-connection-card.tsx',
    'src/app/api/store/mirahub-connection/route.ts',
    'src/app/api/store/mirahub-connection/provision/route.ts',
    'src/app/api/webhooks/mirahub/route.ts',
  ]) {
    const text = readFileSync(join(process.cwd(), file), 'utf8');
    for (const word of ['Mira' + 'Pay', 'Mira' + 'WA', 'My' + 'Republic']) {
      assert.ok(!text.includes(word), `${file} mengandung nama internal`);
    }
  }
  // Env hanya nama, tanpa nilai, di .env.example.
  const envExample = readFileSync(join(process.cwd(), '.env.example'), 'utf8');
  assert.ok(/^CHIKA_PROVISIONING_SECRET=$/m.test(envExample));
  assert.ok(/^MIRAHUB_BASE_URL=$/m.test(envExample));
  // Koleksi koneksi server-only di rules.
  const rules = readFileSync(join(process.cwd(), 'firestore.rules'), 'utf8');
  assert.ok(rules.includes('match /mirahubConnections/{storeId}'));
  // Pemicu: registrasi, checkout lunas, saldo token, superadmin,
  // halaman koneksi (GET lazy) + kartu Pengaturan.
  const triggers = [
    'src/app/api/register/route.ts',
    'src/lib/server/subscription-checkout.ts',
    'src/app/api/store/subscribe-catalog/route.ts',
    'src/app/api/superadmin/stores/[id]/actions/route.ts',
    'src/app/api/store/mirahub-connection/route.ts',
  ];
  for (const file of triggers) {
    const text = readFileSync(join(process.cwd(), file), 'utf8');
    assert.ok(text.includes('ensureHubProvisioning'), `${file} tanpa pemicu provisioning`);
  }
  const settings = readFileSync(
    join(process.cwd(), 'src/app/dashboard/views/settings.tsx'), 'utf8');
  assert.ok(settings.includes('MirahubConnectionCard'));
});

check('hubungkan ulang: panduan membedakan pairing WA vs koneksi hilang', () => {
  const missing = reprovisionGuidance({ connected: false });
  assert.equal(missing.kind, 'connection_missing');
  assert.equal(missing.action, 'provision');
  assert.ok(missing.message.includes('Hubungkan ulang MiraHub'));
  const pairing = reprovisionGuidance({
    connected: true, lastWhatsappStatus: 'not_paired',
  });
  assert.equal(pairing.kind, 'whatsapp_pairing');
  assert.equal(pairing.action, 'pairing');
  assert.ok(pairing.message.includes('hub.era5758.biz.id'));
  assert.ok(pairing.message.includes('tidak memperbaiki pairing'));
  const rejected = reprovisionGuidance({
    connected: true, lastWhatsappStatus: 'unauthorized',
  });
  assert.equal(rejected.kind, 'credentials_rejected');
  assert.equal(rejected.action, 'provision');
  const pending = reprovisionGuidance({
    connected: true, provisioningSyncPending: true,
    lastWhatsappStatus: 'not_paired',
  });
  assert.equal(pending.kind, 'sync_pending');
  assert.equal(pending.action, 'provision');
  assert.equal(reprovisionGuidance({
    connected: true, lastWhatsappStatus: 'sent',
  }).kind, 'none');
  assert.equal(reprovisionGuidance({ connected: true }).kind, 'none');
});

check('hubungkan ulang: tombol di kartu koneksi + status jujur', () => {
  const card = readFileSync(
    join(process.cwd(), 'src/components/dashboard/mirahub-connection-card.tsx'),
    'utf8');
  // Tombol tampil di ketiga keadaan: belum terhubung, otomatis, manual.
  assert.ok(card.includes('Hubungkan ulang MiraHub'));
  assert.ok(card.includes('!conn.connected'));
  assert.ok(card.includes('auto && confirmAction'));
  assert.ok(card.includes('manual && confirmAction'));
  // Memanggil provisioning ulang eksplisit yang sudah ada, tanpa
  // tempel API key manual dan tanpa secret di klien.
  assert.ok(card.includes("'/api/store/mirahub-connection/provision'"));
  assert.ok(card.includes('{ storeId, confirm: true }'));
  assert.ok(!card.includes('CHIKA_PROVISIONING_SECRET'));
  // Loading + anti klik dobel + sukses/gagal jelas.
  assert.ok(card.includes('Menghubungkan ulang…'));
  assert.ok(card.includes('if (provisioning) return;'));
  assert.ok(card.includes('aria-live="polite"'));
  assert.ok(card.includes('role="alert"'));
  // Konfirmasi rotasi + tenant tidak dobel + pairing tidak berubah.
  assert.ok(card.includes('tidak dobel'));
  assert.ok(card.includes('Pairing WhatsApp'));
  // Panduan pairing vs provisioning ulang dari status nyata.
  assert.ok(card.includes('reprovisionGuidance'));
  assert.ok(card.includes('Pairing ulang di MiraHub'));
  const route = readFileSync(
    join(process.cwd(),
      'src/app/api/store/mirahub-connection/provision/route.ts'),
    'utf8');
  assert.ok(route.includes('requireStoreAdmin'));
  assert.ok(route.includes('explicit: true'));
  assert.ok(route.includes('body.confirm !== true'));
});

console.log(`\n${passed} tes lolos.`);
