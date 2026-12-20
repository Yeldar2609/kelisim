// Plays the client: pays a Kelisim offer from a second zecd wallet, exactly as a
// ZIP-321-aware wallet would (address, amount and memo taken from the zcash: URI).
//   node scripts/pay.mjs "<zcash:… uri or offer page URL>"            pay = accept
//   node scripts/pay.mjs "<…>" --amount 0.2                           wrong amount  -> NOT a deal
//   node scripts/pay.mjs "<…>" --tamper                               edited terms  -> NOT a deal
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseZip321, zatsToZec } from '../lib/seal.mjs';
import { zecd } from '../lib/zec.mjs';

const envFile = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const [target, ...flags] = process.argv.slice(2);
if (!target) { console.error('usage: node scripts/pay.mjs "<zcash: uri | offer URL>" [--amount 0.2] [--tamper]'); process.exit(1); }
let uri = target;
if (/^https?:/.test(target)) {
  const token = new URL(target).pathname.split('/').pop();
  uri = (await (await fetch(new URL(`/api/o/${token}`, target))).json()).uri;
}
const req = parseZip321(uri);
const amountFlag = flags.indexOf('--amount');
const amount = amountFlag >= 0 ? flags[amountFlag + 1] : zatsToZec(req.zats);
let memo = req.memo;
if (flags.includes('--tamper')) { // change the terms line, keep the old fingerprint
  const lines = memo.split('\n');
  lines[1] = /\d/.test(lines[1]) ? lines[1].replace(/\d/, (d) => String((Number(d) + 2) % 10)) : lines[1] + ' (edited)';
  memo = lines.join('\n');
}

const client = zecd({ url: process.env.CLIENT_ZECD_URL || 'http://127.0.0.1:18242/', user: process.env.ZECD_USER || 'kz', password: process.env.CLIENT_ZECD_PASSWORD });
console.log(`Paying ${amount} ZEC to ${req.address.slice(0, 16)}…\n--- memo the client accepts ---\n${memo}\n-------------------------------`);
const txid = await client.sendNow(req.address, amount, memo);
console.log(`sent: ${txid}`);
