// Offer / Deal page. Polls the server, and recomputes the fingerprint in the browser
// with the same lines as lib/seal.mjs fingerprintPayload().
const token = location.pathname.split('/').pop();
const $ = (id) => document.getElementById(id);
let o, lastStatus;

const kzt = (n) => `${Number(n).toLocaleString('ru-RU')} ₸`;
const short = (h) => (h ? `${h.slice(0, 8)}…${h.slice(-6)}` : '');
// Kazakhstan is UTC+5 year-round; format in that zone without relying on tz data.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const kzDate = (iso, time = true) => {
  const d = new Date(new Date(iso).getTime() + 5 * 3600e3);
  const day = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  return time ? `${day}, ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} (UTC+5)` : day;
};
const icon = (ok) => ok
  ? '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  : '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7m0-7l-7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const payload = (terms) => ['KELISIM/1', String(o.number), o.payee, String(o.zats), o.validUntil, o.parentFp || '-', terms.normalize('NFC')].join('\n');

async function check() {
  const r = $('checkResult');
  const fp = await sha256(payload($('checkText').value));
  const ok = fp === o.fp;
  r.className = 'result ' + (ok ? 'ok' : 'bad');
  r.innerHTML = icon(ok) + `<span>${ok ? 'Matches the sealed terms' : `Does not match: fingerprint ${fp.slice(0, 8)}…`}</span>`;
}

function render() {
  const sealed = o.status === 'sealed', notdeal = o.status === 'notdeal';
  document.title = `Kelisim · ${sealed ? 'Deal' : 'Offer'} №${o.number}`;
  $('title').firstChild.textContent = sealed ? 'Deal ' : 'Offer ';
  $('title').querySelector('.alt').textContent = sealed ? '· Келісім' : '· Оферта';
  $('no').textContent = `№${o.number}`;
  const pill = { live: ['waiting', 'Waiting for payment'], seen: ['waiting', 'Payment seen, confirming'], sealed: ['sealed', 'Deal sealed'],
    notdeal: ['notdeal', 'Not a deal'], expired: ['', 'Expired'], cancelled: ['', 'Cancelled'] }[o.status] || ['', o.status];
  $('pill').className = 'pill ' + pill[0]; $('pillText').textContent = pill[1];
  $('from').textContent = o.freelancer; $('to').textContent = o.client;
  $('terms').textContent = o.terms;
  $('kzt').textContent = kzt(o.kzt);
  $('zec').textContent = `${o.zec} ZEC · rate frozen ${kzDate(o.rateDate, false)}${o.network === 'testnet' ? ' · Zcash testnet' : ''}`;
  $('valid').textContent = `Valid until ${kzDate(o.validUntil)}`;
  if (o.parent) { $('chain').hidden = false; $('chain').innerHTML = `Changes <a href="${o.parent.url}">Deal №${o.parent.number}</a> → this is №${o.number}`; }
  $('payBlock').hidden = sealed || notdeal || o.status === 'expired';
  $('pay').href = o.uri; $('qrLink').href = o.uri;
  if (!$('qr').src) $('qr').src = `/qr/${token}.svg`;
  $('sealBlock').hidden = !sealed;
  if (sealed) {
    $('sealedAt').textContent = kzDate(o.sealedAt);
    $('tx').textContent = short(o.tx); $('tx').title = o.tx;
    if (lastStatus && lastStatus !== 'sealed') $('seal').classList.add('stamp');
  }
  $('notDeal').hidden = !notdeal;
  $('expired').hidden = o.status !== 'expired';
  if (notdeal) {
    const why = { amount: `expected ${o.zec} ZEC, received ${o.paidZec} ZEC.`, terms: 'the terms in the payment were missing or changed.', late: 'the offer had expired.' }[o.reason];
    $('notDeal').textContent = `Money received, but this is NOT a deal: ${why}`;
  }
  $('fp').textContent = short(o.fp);
  if (!$('checkText').value) { $('checkText').value = o.terms; check(); }
  $('foot').textContent = `Private: only you and ${o.freelancer} can read these terms on-chain.`;
  lastStatus = o.status;
}

async function load() {
  const r = await fetch(`/api/o/${token}`, { cache: 'no-store' });
  if (!r.ok) { $('terms').textContent = 'This offer does not exist. Check the link with the freelancer.'; $('payBlock').hidden = true; $('pillText').textContent = 'Not found'; return; }
  o = await r.json(); render();
}

$('checkText').addEventListener('input', check);
$('fp').addEventListener('click', () => { navigator.clipboard?.writeText(o.fp); $('fp').textContent = 'Copied'; setTimeout(() => ($('fp').textContent = short(o.fp)), 1200); });
await load();
setInterval(() => { if (!['sealed', 'notdeal', 'cancelled'].includes(lastStatus)) load(); }, 4000);
