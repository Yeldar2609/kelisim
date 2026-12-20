// The Offer seal: fingerprint, memo, ZIP-321 request, amount parsing.
// Pure functions, no I/O. Shared by the bot, the watcher and (fingerprint only) the browser.
import { createHash } from 'node:crypto';

export const ZAT = 100_000_000n;
export const MEMO_MAX = 512;

// Fingerprint = sha256 over fixed lines. The browser recomputes the same string (public/offer.js).
export function fingerprintPayload({ number, payee, zats, validUntil, parentFp, terms }) {
  return ['KELISIM/1', String(number), payee, String(zats), validUntil, parentFp || '-', terms.normalize('NFC')].join('\n');
}
export const fingerprint = (o) => createHash('sha256').update(fingerprintPayload(o), 'utf8').digest('hex');

// Integer zatoshis -> "0.3125" style decimal string (max 8 dp, no trailing zeros).
export function zatsToZec(zats) {
  zats = BigInt(zats);
  const whole = zats / ZAT, frac = (zats % ZAT).toString().padStart(8, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}
export function zecToZats(str) {
  const m = /^(\d+)(?:\.(\d{1,8}))?$/.exec(String(str).trim());
  if (!m) throw new Error(`bad ZEC amount: ${str}`);
  return BigInt(m[1]) * ZAT + BigInt((m[2] || '').padEnd(8, '0'));
}

// KZT amount from the freelancer's sentence, parsed in code (the AI never sets money).
// Accepts "50 000 ₸", "50000 тг", "50 000 тенге", "50000 KZT". Returns integer tenge or null.
export function parseKzt(text) {
  const m = /(\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)\s*(₸|тг|тенге|kzt|tenge)/i.exec(text);
  return m ? Number(m[1].replace(/[ \u00a0\u202f]/g, '')) : null;
}

// KZT -> zatoshis at a given ZEC price in KZT, rounded to a clean 4-decimal ZEC amount.
export function kztToZats(kzt, zecPriceKzt) {
  if (!(kzt > 0) || !(zecPriceKzt > 0)) throw new Error('kzt and price must be positive');
  const zats = BigInt(Math.round((kzt / zecPriceKzt) * 1e8));
  const step = 10_000n; // 0.0001 ZEC
  return ((zats + step / 2n) / step) * step || step;
}

// Plain-ASCII memo the client reads on their wallet's Send screen.
export function buildMemo({ number, terms, kzt, zats, rateDate, validLabel, parentFp, fp }) {
  const lines = [
    `KELISIM OFFER #${number}`,
    terms,
    `Price: ${kzt} KZT = ${zatsToZec(zats)} ZEC (rate frozen ${rateDate})`,
    `Valid until ${validLabel}.`,
    'Paying this exact amount accepts these terms.',
    ...(parentFp ? [`CHANGES FP ${parentFp}`] : []),
    `FP ${fp}`,
  ];
  const memo = lines.join('\n');
  if (/[^\x20-\x7e\n]/.test(memo)) throw new Error('memo must be printable ASCII');
  if (Buffer.byteLength(memo) > MEMO_MAX) throw new Error(`memo too long: ${Buffer.byteLength(memo)} bytes`);
  return memo;
}

export const memoFp = (memo) => /(?:^|\n)FP ([0-9a-f]{64})\s*$/.exec(memo || '')?.[1] ?? null;

// ZIP-321: zcash:<addr>?amount=<dec>&memo=<base64url, unpadded>&message=<pct>
export function zip321({ address, zats, memo, message }) {
  const q = [`amount=${zatsToZec(zats)}`];
  if (memo) q.push(`memo=${Buffer.from(memo, 'utf8').toString('base64url')}`);
  if (message) q.push(`message=${encodeURIComponent(message)}`);
  return `zcash:${address}?${q.join('&')}`;
}

export function parseZip321(uri) {
  const [, address, query = ''] = /^zcash:([^?]+)\??(.*)$/.exec(uri) || [];
  const p = new URLSearchParams(query);
  return {
    address,
    zats: p.has('amount') ? zecToZats(p.get('amount')) : null,
    memo: p.has('memo') ? Buffer.from(p.get('memo'), 'base64url').toString('utf8') : null,
    message: p.get('message'),
  };
}

// The rules: is this payment a sealed Deal?
export function judge(offer, payment, now = new Date()) {
  if (BigInt(payment.zats) !== BigInt(offer.zats)) return { sealed: false, reason: 'amount' };
  if (memoFp(payment.memo) !== offer.fp) return { sealed: false, reason: 'terms' };
  if (new Date(payment.time || now) > new Date(offer.validUntil)) return { sealed: false, reason: 'late' };
  return { sealed: true };
}
