// Kelisim: the payment is the contract.
// One process: Telegram bot (freelancer) + payment watcher + Offer/Deal web page (client).
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import * as seal from './lib/seal.mjs';
import { zecd } from './lib/zec.mjs';
import { overpay, termsPrompt, parseTerms } from './lib/overpay.mjs';

const envFile = fileURLToPath(new URL('.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);
const env = (k, d) => process.env[k] || d; // empty values in .env count as unset
const need = (k) => env(k) || (console.error(`Missing ${k} in .env (see .env.example)`), process.exit(1));

const cfg = {
  tg: need('TELEGRAM_TOKEN'),
  port: Number(env('PORT', 8787)),
  publicUrl: env('PUBLIC_URL', `http://localhost:${env('PORT', 8787)}`).replace(/\/$/, ''),
  freelancer: env('FREELANCER_NAME', 'Freelancer'),
  validHours: Number(env('VALID_HOURS', 48)),
  feeZats: BigInt(env('FEE_ZATS', 50_000)), // ponytail: flat demo fee, configurable
  network: env('ZEC_NETWORK', 'testnet'),
  allowed: env('ALLOWED_CHAT_IDS', '').split(',').map((s) => s.trim()).filter(Boolean),
};
const wallet = zecd({ url: env('ZECD_URL', 'http://127.0.0.1:18232/'), user: env('ZECD_USER', 'kz'), password: need('ZECD_PASSWORD') });
const ai = overpay({ token: need('OVERPAY_TOKEN'), model: env('OVERPAY_MODEL', 'anthropic/claude-haiku-4.5') });

// ---------- storage ----------
const db = new DatabaseSync(env('DB_PATH', 'kelisim.db'));
db.exec(`
CREATE TABLE IF NOT EXISTS offers (
  id INTEGER PRIMARY KEY, token TEXT UNIQUE, chat_id TEXT, client TEXT, terms TEXT, kzt INTEGER,
  zats TEXT, rate_kzt REAL, rate_date TEXT, address TEXT, div_index TEXT, valid_until TEXT,
  parent_id INTEGER, parent_fp TEXT, fp TEXT, memo TEXT, uri TEXT, status TEXT, reason TEXT,
  tx TEXT, paid_zats TEXT, sealed_at TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS payments (key TEXT PRIMARY KEY, offer_id INTEGER, txid TEXT, zats TEXT, memo TEXT,
  time TEXT, stage TEXT);
CREATE TABLE IF NOT EXISTS ledger (id INTEGER PRIMARY KEY, kind TEXT, cents REAL, zats TEXT, note TEXT, time TEXT);
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);`);
const one = (sql, ...a) => db.prepare(sql).get(...a);
const run = (sql, ...a) => db.prepare(sql).run(...a);
const kv = { get: (k) => one('SELECT v FROM kv WHERE k=?', k)?.v, set: (k, v) => run('INSERT OR REPLACE INTO kv VALUES (?,?)', k, String(v)) };
const now = () => new Date().toISOString();

// ---------- price (cached 10 min) ----------
let price = { at: 0 };
async function zecPrice() {
  if (Date.now() - price.at < 600_000) return price;
  try {
    const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=zcash&vs_currencies=kzt,usd', { signal: AbortSignal.timeout(8000) });
    const j = await r.json();
    price = { kzt: j.zcash.kzt, usd: j.zcash.usd, at: Date.now() };
  } catch (e) {
    if (!price.kzt) price = { kzt: Number(env('ZEC_KZT', 160000)), usd: Number(env('ZEC_USD', 320)), at: Date.now() - 540_000 };
    console.warn('price fallback:', e.message);
  }
  return price;
}

// ---------- telegram ----------
const TG = `https://api.telegram.org/bot${cfg.tg}`;
async function tg(method, body) {
  const isForm = body instanceof FormData;
  const r = await fetch(`${TG}/${method}`, { method: 'POST', body: isForm ? body : JSON.stringify(body),
    headers: isForm ? {} : { 'content-type': 'application/json' }, signal: AbortSignal.timeout(65_000) });
  const j = await r.json();
  if (!j.ok) throw new Error(`telegram ${method}: ${j.description}`);
  return j.result;
}
const say = (chat_id, text, extra = {}) => tg('sendMessage', { chat_id, text, disable_web_page_preview: true, ...extra });
const kzt = (n) => `${Number(n).toLocaleString('ru-RU').replace(/\u00a0/g, ' ')} ₸`;
const short = (h) => (h ? `${h.slice(0, 4)}…${h.slice(-4)}` : '');
const dateLabel = (iso) => new Date(new Date(iso).getTime() + 5 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') + ' UTC+5';

function owner(chatId) {
  if (cfg.allowed.length) return cfg.allowed.includes(String(chatId));
  const o = kv.get('owner'); // ponytail: first /start claims the bot; set ALLOWED_CHAT_IDS for anything real
  if (!o) { kv.set('owner', chatId); return true; }
  return o === String(chatId);
}

async function draftOffer(chatId, sentence, parent = null) {
  const amount = seal.parseKzt(sentence);
  if (!amount) return say(chatId, 'Add the price in tenge, for example: "логотип для кафе Даны, 3 концепта, до 27 декабря, 50 000 ₸"');
  await tg('sendChatAction', { chat_id: chatId, action: 'typing' });
  const p = await zecPrice();
  let client, terms;
  try {
    const answer = await ai.ask(termsPrompt(sentence));
    run('INSERT INTO ledger (kind, cents, note, time) VALUES (?,?,?,?)', 'ai', answer.cents, `terms ${answer.orderId}`, now());
    ({ client, terms } = parseTerms(answer.text));
  } catch (e) {
    // ponytail: AI down -> accept English terms as typed; the price is still parsed in code
    console.warn('AI unavailable:', e.message);
    const plain = sentence.replace(/,?\s*\d[\d\s\u00a0]*\s*(₸|тг|тенге|kzt|tenge)\.?/i, '').trim();
    if (/[^\x20-\x7e]/.test(plain) || !plain) return say(chatId, `The AI drafter is unavailable right now (${e.message.slice(0, 80)}). Send the terms in English and I'll seal them as written, e.g. "Logo for Dana's Cafe: 3 concepts, 2 revisions, by 2026-12-27, 50 000 ₸"`);
    const m = /\bfor\s+([^:,.]{2,40})/i.exec(plain);
    client = m ? m[1].trim() : 'Client';
    terms = plain.slice(0, 240);
  }
  const zats = seal.kztToZats(amount, p.kzt);
  const r = run(`INSERT INTO offers (token, chat_id, client, terms, kzt, zats, rate_kzt, rate_date, parent_id, parent_fp, status, created)
    VALUES (?,?,?,?,?,?,?,?,?,?, 'draft', ?)`, randomBytes(16).toString('base64url'), String(chatId), client, terms, amount,
    String(zats), p.kzt, now().slice(0, 10), parent?.id ?? null, parent?.fp ?? null, now());
  const id = Number(r.lastInsertRowid);
  await say(chatId, [
    `📜 Offer №${id} · draft${parent ? ` · changes Deal №${parent.id}` : ''}`,
    `To: ${client}`, terms, '',
    `${kzt(amount)} → ${seal.zatsToZec(zats)} ZEC (rate frozen now)`,
    `Valid ${cfg.validHours} hours`,
  ].join('\n'), { reply_markup: { inline_keyboard: [[{ text: '✅ Send offer', callback_data: `send:${id}` }, { text: '✖ Cancel', callback_data: `cancel:${id}` }]] } });
}

async function publishOffer(chatId, id) {
  const o = one('SELECT * FROM offers WHERE id=? AND chat_id=?', id, String(chatId));
  if (!o || o.status !== 'draft') return;
  const { address, diversifierIndex } = await wallet.newAddress();
  const validUntil = new Date(Date.now() + cfg.validHours * 3600e3).toISOString();
  const zats = BigInt(o.zats);
  const fp = seal.fingerprint({ number: o.id, payee: address, zats, validUntil, parentFp: o.parent_fp, terms: o.terms });
  const memo = seal.buildMemo({ number: o.id, terms: o.terms, kzt: o.kzt, zats, rateDate: o.rate_date,
    validLabel: dateLabel(validUntil), parentFp: o.parent_fp, fp });
  const uri = seal.zip321({ address, zats, memo, message: `Kelisim offer ${o.id}` });
  run(`UPDATE offers SET address=?, div_index=?, valid_until=?, fp=?, memo=?, uri=?, status='live' WHERE id=?`,
    address, diversifierIndex, validUntil, fp, memo, uri, o.id);
  const link = `${cfg.publicUrl}/o/${o.token}`;
  const form = new FormData();
  form.set('chat_id', String(chatId));
  form.set('caption', `Offer №${o.id} is live. Send this link to ${o.client}:\n${link}\n\nPaying it = accepting it.`);
  form.set('photo', new Blob([await QRCode.toBuffer(uri, { errorCorrectionLevel: 'L', margin: 2, width: 720 })], { type: 'image/png' }), 'offer.png');
  await tg('sendPhoto', form);
}

async function proof(chatId, id) {
  const o = one('SELECT * FROM offers WHERE id=? AND chat_id=?', id, String(chatId));
  if (!o || !o.fp) return say(chatId, `No offer №${id}.`);
  const state = { sealed: '✅ Deal sealed', notdeal: '⚠️ NOT a deal', live: '⏳ Waiting for payment', seen: '⏳ Payment seen, confirming' }[o.status] || o.status;
  await say(chatId, [`${state} · №${o.id}`, '', o.memo, '', `Payee ${short(o.address)}`, o.tx ? `tx ${o.tx}` : '', `${cfg.publicUrl}/o/${o.token}`].filter(Boolean).join('\n'));
}

async function stats(chatId) {
  const p = await zecPrice();
  const aiCents = one(`SELECT COALESCE(SUM(cents),0) c, COUNT(*) n FROM ledger WHERE kind='ai'`);
  const fees = one(`SELECT COUNT(*) n FROM ledger WHERE kind='fee'`).n;
  const feeZats = cfg.feeZats * BigInt(fees);
  const feeUsd = (Number(feeZats) / 1e8) * p.usd;
  const net = feeUsd - aiCents.c / 100;
  await say(chatId, [
    '📊 Kelisim pays for its own brain',
    `AI calls: ${aiCents.n} · cost $${(aiCents.c / 100).toFixed(4)} (Overpay credits)`,
    `Fees from sealed deals: ${fees} × ${seal.zatsToZec(cfg.feeZats)} ZEC = ${seal.zatsToZec(feeZats)} ZEC ≈ $${feeUsd.toFixed(2)}`,
    `Net: ${net >= 0 ? '+' : ''}$${net.toFixed(2)}`,
    cfg.network === 'testnet'
      ? `Top-up: would send ${seal.zatsToZec(feeZats)} ZEC to Overpay credits (test coins can't buy credits; on mainnet this is one shielded payment).`
      : 'Top-up: send the earned fees to your Overpay allowance address (manual for now; Overpay needs at least $1).',
  ].join('\n'));
}

async function onMessage(m) {
  const chatId = m.chat.id, text = (m.text || '').trim();
  if (!owner(chatId)) return say(chatId, 'This Kelisim belongs to someone else. Run your own: it is open source.');
  if (/^\/start|^\/help/.test(text)) return say(chatId, [
    `Kelisim · the payment is the contract.`, '',
    'Describe a deal in one message, with the price in tenge:',
    '"логотип для кафе Даны, 3 концепта, 2 правки, до 27 декабря, 50 000 ₸"', '',
    '/proof 7 · show a deal and its fingerprint', '/change 7 add 2 logos, 20 000 ₸ · a change order linked to Deal 7', '/stats · what the AI cost vs what fees earned',
  ].join('\n'));
  let mm;
  if ((mm = /^\/proof\s+(\d+)/.exec(text))) return proof(chatId, Number(mm[1]));
  if (/^\/stats/.test(text)) return stats(chatId);
  if ((mm = /^\/change\s+(\d+)\s+([\s\S]+)/.exec(text))) {
    const parent = one(`SELECT * FROM offers WHERE id=? AND chat_id=? AND status='sealed'`, Number(mm[1]), String(chatId));
    if (!parent) return say(chatId, `Deal №${mm[1]} isn't sealed yet, so there is nothing to change.`);
    return draftOffer(chatId, mm[2], parent);
  }
  if (text.startsWith('/')) return say(chatId, 'Unknown command. Try /help');
  return draftOffer(chatId, text);
}

async function onCallback(q) {
  const chatId = q.message.chat.id;
  await tg('answerCallbackQuery', { callback_query_id: q.id }).catch(() => {});
  if (!owner(chatId)) return;
  const [action, id] = q.data.split(':');
  await tg('editMessageReplyMarkup', { chat_id: chatId, message_id: q.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
  if (action === 'send') return publishOffer(chatId, Number(id));
  if (action === 'cancel') { run(`UPDATE offers SET status='cancelled' WHERE id=? AND status='draft'`, Number(id)); return say(chatId, `Offer №${id} cancelled.`); }
}

async function pollTelegram() {
  let offset = Number(kv.get('tg_offset') || 0);
  for (;;) {
    try {
      const updates = await tg('getUpdates', { offset, timeout: 30, allowed_updates: ['message', 'callback_query'] });
      for (const u of updates) {
        offset = u.update_id + 1; kv.set('tg_offset', offset);
        const chatId = u.message?.chat.id ?? u.callback_query?.message.chat.id;
        try { u.message ? await onMessage(u.message) : u.callback_query && await onCallback(u.callback_query); }
        catch (e) { console.error(e); if (chatId) await say(chatId, `Something went wrong: ${e.message}`).catch(() => {}); }
      }
    } catch (e) { console.error('poll:', e.message); await new Promise((r) => setTimeout(r, 3000)); }
  }
}

// ---------- watcher: applies the rules ----------
async function watch() {
  for (;;) {
    try {
      const { received } = await wallet.receivedSince(); // ponytail: full list each time; add a cursor if the wallet gets large
      for (const p of received) {
        const o = one(`SELECT * FROM offers WHERE address=? OR (div_index IS NOT NULL AND div_index=?)`, p.address, p.diversifierIndex);
        if (!o) continue;
        const prev = one('SELECT stage FROM payments WHERE key=?', p.key);
        if (prev?.stage === 'final') continue;
        if (p.confirmations < 1) {
          if (!prev) {
            run('INSERT INTO payments VALUES (?,?,?,?,?,?,?)', p.key, o.id, p.txid, String(p.zats), p.memo, p.time, 'seen');
            if (o.status === 'live') run(`UPDATE offers SET status='seen', tx=? WHERE id=?`, p.txid, o.id);
            await say(o.chat_id, `⏳ Payment seen for Offer №${o.id}, waiting for the first confirmation…`);
          }
          continue;
        }
        run('INSERT OR REPLACE INTO payments VALUES (?,?,?,?,?,?,?)', p.key, o.id, p.txid, String(p.zats), p.memo, p.time, 'final');
        if (o.status === 'sealed') continue; // a second payment to a sealed offer changes nothing
        const v = seal.judge({ zats: BigInt(o.zats), fp: o.fp, validUntil: o.valid_until }, p);
        if (v.sealed) {
          run(`UPDATE offers SET status='sealed', tx=?, paid_zats=?, sealed_at=?, reason=NULL WHERE id=?`, p.txid, String(p.zats), now(), o.id);
          run('INSERT INTO ledger (kind, zats, note, time) VALUES (?,?,?,?)', 'fee', String(cfg.feeZats), `deal ${o.id}`, now());
          await say(o.chat_id, `✅ Deal sealed · №${o.id}\n${o.client} paid exactly ${seal.zatsToZec(p.zats)} ZEC with the terms intact.\ntx ${short(p.txid)} · /proof ${o.id}`);
        } else {
          const why = { amount: `Expected ${seal.zatsToZec(BigInt(o.zats))} ZEC, received ${seal.zatsToZec(p.zats)} ZEC.`,
            terms: 'The terms in the payment were missing or changed.', late: 'The offer had expired.' }[v.reason];
          run(`UPDATE offers SET status='notdeal', tx=?, paid_zats=?, reason=? WHERE id=?`, p.txid, String(p.zats), v.reason, o.id);
          await say(o.chat_id, `⚠️ Money received, NOT a deal · №${o.id}\n${why}`);
        }
      }
    } catch (e) { console.error('watch:', e.message); }
    await new Promise((r) => setTimeout(r, 10_000));
  }
}

// ---------- web: Offer / Deal page ----------
const page = readFileSync(new URL('public/offer.html', import.meta.url), 'utf8');
const assets = { '/offer.js': 'text/javascript', '/offer.css': 'text/css' };
function publicOffer(o) {
  const parent = o.parent_id ? one('SELECT id, token FROM offers WHERE id=?', o.parent_id) : null;
  return {
    number: o.id, freelancer: cfg.freelancer, client: o.client, terms: o.terms, kzt: o.kzt, zec: seal.zatsToZec(BigInt(o.zats)),
    zats: o.zats, rateDate: o.rate_date, validUntil: o.valid_until, validLabel: o.valid_until && dateLabel(o.valid_until),
    payee: o.address, parentFp: o.parent_fp, parent: parent && { number: parent.id, url: `/o/${parent.token}` },
    fp: o.fp, uri: o.uri, status: o.status === 'live' && new Date(o.valid_until) < new Date() ? 'expired' : o.status,
    reason: o.reason, tx: o.tx, paidZec: o.paid_zats && seal.zatsToZec(BigInt(o.paid_zats)), sealedAt: o.sealed_at, network: cfg.network,
  };
}
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    let m;
    if ((m = /^\/o\/([\w-]{10,})$/.exec(url.pathname))) {
      if (!one(`SELECT 1 FROM offers WHERE token=? AND status!='draft'`, m[1])) { res.writeHead(404); return res.end('Offer not found'); }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(page);
    }
    if ((m = /^\/api\/o\/([\w-]{10,})$/.exec(url.pathname))) {
      const o = one(`SELECT * FROM offers WHERE token=? AND status!='draft'`, m[1]);
      if (!o) { res.writeHead(404); return res.end('{}'); }
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); return res.end(JSON.stringify(publicOffer(o)));
    }
    if ((m = /^\/qr\/([\w-]{10,})\.svg$/.exec(url.pathname))) {
      const o = one(`SELECT uri FROM offers WHERE token=? AND status!='draft'`, m[1]);
      if (!o) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': 'image/svg+xml' });
      return res.end(await QRCode.toString(o.uri, { type: 'svg', errorCorrectionLevel: 'L', margin: 0, color: { dark: '#1F1B16', light: '#FFFDF8' } }));
    }
    if (assets[url.pathname]) {
      res.writeHead(200, { 'content-type': assets[url.pathname] });
      return res.end(readFileSync(new URL('public' + url.pathname, import.meta.url)));
    }
    res.writeHead(404); res.end('Not found');
  } catch (e) { console.error(e); res.writeHead(500); res.end('error'); }
}).listen(cfg.port, () => console.log(`Kelisim page on ${cfg.publicUrl} · network ${cfg.network}`));

pollTelegram();
watch();
