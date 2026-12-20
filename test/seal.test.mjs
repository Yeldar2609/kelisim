import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as s from '../lib/seal.mjs';

const base = {
  number: 7, payee: 'utest1example', zats: 31_250_000n, validUntil: '2026-12-22T18:59:00.000Z', parentFp: null,
  terms: "Logo for Dana's Cafe: 3 concepts, 2 revisions,\nsource files. Delivery by 2026-12-27.",
};

test('fingerprint is stable and breaks on any change', () => {
  const fp = s.fingerprint(base);
  assert.match(fp, /^[0-9a-f]{64}$/);
  assert.equal(s.fingerprint({ ...base }), fp);
  for (const change of [{ terms: base.terms.replace('3', '5') }, { zats: 31_250_001n }, { payee: 'utest1other' },
    { validUntil: '2026-12-23T18:59:00.000Z' }, { parentFp: 'a'.repeat(64) }, { number: 8 }])
    assert.notEqual(s.fingerprint({ ...base, ...change }), fp, JSON.stringify(Object.keys(change)));
  // Unicode normalisation: composed and decomposed forms hash the same.
  assert.equal(s.fingerprint({ ...base, terms: 'Caf\u00e9' }), s.fingerprint({ ...base, terms: 'Cafe\u0301' }));
});

test('amounts: zats <-> ZEC, KZT parsing and conversion', () => {
  assert.equal(s.zatsToZec(31_250_000n), '0.3125');
  assert.equal(s.zatsToZec(100_000_000n), '1');
  assert.equal(s.zatsToZec(1n), '0.00000001');
  assert.equal(s.zecToZats('0.3125'), 31_250_000n);
  assert.throws(() => s.zecToZats('0.123456789'));
  assert.equal(s.parseKzt('логотип для кафе Даны, 50 000 ₸'), 50000);
  assert.equal(s.parseKzt('сайт 120000 тг до пятницы'), 120000);
  assert.equal(s.parseKzt('1 250 000 тенге'), 1250000);
  assert.equal(s.parseKzt('logo, 20000 KZT'), 20000);
  assert.equal(s.parseKzt('3 концепта, 2 правки'), null); // numbers without currency are not money
  assert.equal(s.kztToZats(50000, 160000), 31_250_000n);
  assert.equal(s.kztToZats(1, 160000), 10_000n); // never zero
});

test('memo is ASCII, fits 512 bytes, and carries the fingerprint', () => {
  const fp = s.fingerprint(base);
  const memo = s.buildMemo({ number: 7, terms: base.terms, kzt: 50000, zats: base.zats, rateDate: '2026-12-20',
    validLabel: '2026-12-22 23:59 UTC+5', fp });
  assert.ok(Buffer.byteLength(memo) <= 512);
  assert.equal(s.memoFp(memo), fp);
  const changed = s.buildMemo({ number: 8, terms: 'Add 2 more logos.', kzt: 20000, zats: 12_500_000n, rateDate: '2026-12-20',
    validLabel: 'x', parentFp: 'b'.repeat(64), fp });
  assert.match(changed, /CHANGES FP b{64}/);
  assert.throws(() => s.buildMemo({ number: 1, terms: 'Логотип', kzt: 1, zats: 1n, rateDate: 'x', validLabel: 'x', fp }), /ASCII/);
  assert.throws(() => s.buildMemo({ number: 1, terms: 'x'.repeat(600), kzt: 1, zats: 1n, rateDate: 'x', validLabel: 'x', fp }), /too long/);
});

test('ZIP-321 round trip with unpadded base64url memo', () => {
  const memo = 'KELISIM OFFER #7\nPaying this exact amount accepts these terms.\nFP ' + 'c'.repeat(64);
  const uri = s.zip321({ address: 'utest1abc', zats: 31_250_000n, memo, message: "Dana's offer" });
  assert.match(uri, /^zcash:utest1abc\?amount=0\.3125&memo=[A-Za-z0-9_-]+&message=/);
  assert.ok(!uri.includes('='.repeat(2)) && !/memo=[^&]*=/.test(uri), 'memo must be unpadded');
  const back = s.parseZip321(uri);
  assert.deepEqual([back.address, back.zats, back.memo, back.message], ['utest1abc', 31_250_000n, memo, "Dana's offer"]);
});

test('the rules: only the exact, on-time, intact payment seals the deal', () => {
  const fp = s.fingerprint(base);
  const offer = { ...base, fp };
  const memo = `...\nFP ${fp}`;
  const t = '2026-12-21T10:00:00Z';
  assert.deepEqual(s.judge(offer, { zats: 31_250_000n, memo, time: t }), { sealed: true });
  assert.equal(s.judge(offer, { zats: 20_000_000n, memo, time: t }).reason, 'amount');
  assert.equal(s.judge(offer, { zats: 31_250_000n, memo: memo.replace(fp, 'd'.repeat(64)), time: t }).reason, 'terms');
  assert.equal(s.judge(offer, { zats: 31_250_000n, memo: '', time: t }).reason, 'terms');
  assert.equal(s.judge(offer, { zats: 31_250_000n, memo, time: '2026-12-23T00:00:00Z' }).reason, 'late');
});
