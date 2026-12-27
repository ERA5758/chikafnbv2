// Uji pola UI bersih Chika POS F&B (27 Des 2026): komponen
// bantuan bersama (HelpTip bottom sheet), konten bantuan terpusat,
// dock HP ikon saja, dan regresi teks padat yang dipindah ke
// pop-up. Audit statis + impor konten; tanpa jaringan/akun.
// Jalankan: npm run test:help-ui
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { HELP_CONTENT } from '../src/components/help/help-content.ts';

let passed = 0;
const check = (name, fn) => {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
};
const read = (p) => readFileSync(p, 'utf8');

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

check('konten bantuan: semua topik punya judul + poin', () => {
  const keys = Object.keys(HELP_CONTENT);
  assert.ok(keys.length >= 20, `topik hanya ${keys.length}`);
  for (const [key, topic] of Object.entries(HELP_CONTENT)) {
    assert.ok(topic.title.trim().length > 0, key);
    assert.ok(topic.points.length >= 1, key);
    for (const point of topic.points) assert.ok(point.trim().length > 0, key);
  }
});

check('konten bantuan: topik wajib ada', () => {
  for (const key of [
    'dashboard', 'kasir', 'dapur', 'meja', 'produk', 'transaksi',
    'paket', 'topUp', 'pengaturanUmum', 'followUp', 'mirahub',
    'keamanan', 'katalog', 'qrisToko', 'landingPaket',
  ]) assert.ok(key in HELP_CONTENT, key);
});

check('konten bantuan: tarif/kuota penting tetap bisa diakses', () => {
  const all = JSON.stringify(HELP_CONTENT);
  for (const needle of ['0,25', '0,1', '0,15', 'Rp20', 'Rp150', 'Rp25.000', 'kode unik', 'merchant QRIS toko']) {
    assert.ok(all.includes(needle), needle);
  }
});

check('nama internal tidak tampil di konten bantuan', () => {
  const all = JSON.stringify(HELP_CONTENT);
  assert.ok(!all.includes('MiraPay'));
  assert.ok(!all.includes('MiraWA'));
});

check('HelpTip: bottom sheet, Paham, Escape, latar, fokus, aria', () => {
  const src = read('src/components/help/help-tip.tsx');
  for (const needle of [
    'data-help-tip', 'data-help-sheet', 'role="dialog"', 'aria-modal="true"',
    'aria-label={`Bantuan:', 'title={`Bantuan:', 'Paham', "e.key === 'Escape'",
    'onClick={close}', 'pahamRef.current?.focus()', 'triggerRef.current?.focus()',
    'rounded-t-3xl', 'bg-zinc-950', 'amber', 'min-h-11', 'h-8 w-8',
  ]) assert.ok(src.includes(needle), needle);
});

check('dock HP: ikon saja, aria-label+title, indikator aktif', () => {
  const src = read('src/components/dashboard/mobile-dock.tsx');
  assert.ok(!src.includes('{group.shortLabel}'), 'label dock masih tampil');
  assert.ok(!src.split('\n').some((l) => l.trim() === '{item.label}'), 'label sheet masih tampil');
  for (const needle of [
    'aria-label={group.group}', 'title={group.group}',
    'aria-label={item.label}', 'title={item.label}',
    'aria-label="Pengaturan"', 'aria-label="Top-Up Token"',
    'aria-label="Keluar"', 'aria-current', 'bg-primary',
  ]) assert.ok(src.includes(needle), needle);
  // urutan/jumlah menu tidak berubah: sumber tetap MENU_GROUPS
  assert.ok(src.includes('MENU_GROUPS'));
});

check('HelpTip terpasang di bagian utama', () => {
  const files = [
    'src/app/page.tsx',
    'src/app/dashboard/views/admin-overview.tsx',
    'src/app/dashboard/views/pos.tsx',
    'src/app/dashboard/views/kitchen.tsx',
    'src/app/dashboard/views/tables.tsx',
    'src/app/dashboard/views/products.tsx',
    'src/app/dashboard/views/transactions.tsx',
    'src/app/dashboard/views/settings.tsx',
    'src/app/dashboard/views/catalog-settings.tsx',
    'src/components/dashboard/follow-up-cerdas-card.tsx',
    'src/components/dashboard/mirahub-connection-card.tsx',
    'src/components/dashboard/password-security-card.tsx',
    'src/components/dashboard/subscription-plans-card.tsx',
    'src/components/dashboard/top-up-dialog.tsx',
    'src/components/dashboard/order-ready-dialog.tsx',
  ];
  for (const f of files) assert.ok(read(f).includes('<HelpTip'), f);
});

check('teks padat lama tidak lagi memenuhi layar', () => {
  const gone = [
    ['src/components/dashboard/mirahub-connection-card.tsx', 'Trial 1.500 pesan WhatsApp + 1.000 AI, Starter'],
    ['src/components/dashboard/follow-up-cerdas-card.tsx', 'wa.me manual, teks standar, dan suara perangkat tetap gratis'],
    ['src/app/dashboard/views/catalog-settings.tsx', 'Keunggulan & Manfaat'],
    ['src/components/dashboard/subscription-plans-card.tsx', 'PAYMENT_HUB_API_KEY'],
    ['src/components/dashboard/top-up-dialog.tsx', 'QRIS MiraTrade'],
    ['src/components/dashboard/top-up-dialog.tsx', 'panel superadmin'],
  ];
  for (const [f, needle] of gone) assert.ok(!read(f).includes(needle), `${f}: ${needle}`);
});

check('peringatan uang/keamanan tetap singkat di layar', () => {
  assert.ok(read('src/app/dashboard/views/pos.tsx').includes('Bayar persis nominal'));
  assert.ok(read('src/components/dashboard/subscription-plans-card.tsx').includes('termasuk kode unik'));
  assert.ok(read('src/components/dashboard/top-up-dialog.tsx').includes('termasuk kode unik'));
  assert.ok(read('src/app/dashboard/views/catalog-settings.tsx').includes('merchant QRIS toko Anda'));
  assert.ok(read('src/components/dashboard/password-security-card.tsx').includes('Jangan bagikan password'));
  assert.ok(read('src/components/dashboard/mirahub-connection-card.tsx').includes('Jangan bagikan API key'));
});

check('dialog konfirmasi penting tidak dipindah', () => {
  const mirahub = read('src/components/dashboard/mirahub-connection-card.tsx');
  assert.ok(mirahub.includes('Putuskan koneksi MiraHub?'));
  assert.ok(mirahub.includes('Hubungkan ulang MiraHub?'));
  assert.ok(mirahub.includes('Hubungkan ulang MiraHub'));
  assert.ok(read('src/app/dashboard/views/pos.tsx').includes('Konfirmasi Transaksi'));
});

check('tidak ada nama internal di UI aktif', () => {
  const roots = ['src/app/dashboard', 'src/components/dashboard', 'src/components/help'];
  const excluded = ['src/components/dashboard/views', 'src/components/dashboard/pos.tsx',
    'src/components/dashboard/products.tsx', 'src/components/dashboard/promotions.tsx',
    'src/components/dashboard/receipt-settings.tsx', 'src/components/dashboard/settings.tsx',
    'src/components/dashboard/challenges.tsx', 'src/components/dashboard/main-sidebar.tsx',
    'src/components/dashboard/onboarding-tour.tsx',
    'src/components/dashboard/app-consultant-chat-dialog.tsx'];
  for (const root of roots) {
    for (const f of walk(root).filter((x) => x.endsWith('.tsx'))) {
      if (excluded.some((e) => f.startsWith(e))) continue;
      const src = read(f);
      assert.ok(!src.includes('MiraPay'), f);
      assert.ok(!src.includes('MiraWA'), f);
    }
  }
  assert.ok(!read('src/app/page.tsx').includes('MiraPay'));
});

console.log(`\n${passed} pemeriksaan lolos.`);
