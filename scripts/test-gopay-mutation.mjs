#!/usr/bin/env node
// Uji normalisasi & pencocokan mutasi: node --experimental-strip-types scripts/test-gopay-mutation.mjs
import assert from 'node:assert';
import { normalizeGopayMerchantMutation, mutationMatchesTopUp } from '../src/lib/gopay-mutation.ts';

const m = normalizeGopayMerchantMutation({
  id: 'trx-1',
  transaction_status: 'SETTLEMENT',
  gross_amount: 5012300,
  transaction_time: '2026-12-22T00:30:00.000Z',
  payment_type: 'QRIS',
});
assert.equal(m.amountIdr, 50123);
assert.equal(m.id, 'trx-1');

assert.equal(normalizeGopayMerchantMutation({
  id: 'x', transaction_status: 'PENDING', gross_amount: 5012300,
  transaction_time: '2026-12-22T00:30:00.000Z',
}), null, 'status pending bukan uang masuk');
assert.equal(normalizeGopayMerchantMutation(null), null);
assert.equal(normalizeGopayMerchantMutation({ transaction_status: 'SETTLEMENT' }), null);

const requestedAtMs = Date.parse('2026-12-22T00:29:00.000Z');
assert.equal(mutationMatchesTopUp(m, { totalAmount: 50123, requestedAtMs }), true);
assert.equal(mutationMatchesTopUp(m, { totalAmount: 50124, requestedAtMs }), false, 'nominal beda');
assert.equal(mutationMatchesTopUp(m, {
  totalAmount: 50123,
  requestedAtMs: Date.parse('2026-12-22T01:00:00.000Z'),
}), false, 'mutasi sebelum pengajuan');
assert.equal(mutationMatchesTopUp(m, {
  totalAmount: 50123,
  requestedAtMs: Date.parse('2026-12-01T00:00:00.000Z'),
}), false, 'di luar jendela 7 hari');

console.log('Semua uji mutasi GoPay lolos.');
