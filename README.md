# Kelisim

**No contract to sign. The payment is the contract.** Paying is agreeing.

Kelisim (Kazakh for "agreement") puts the terms of a freelance deal inside a shielded Zcash payment request. When the client pays the exact amount, they accept the terms. Both sides end up holding the same sealed Deal, and no one else can read it.

Zcash Build Weekend 2026 (Kazakhstan).

## 1. Team

Solo project.

| Name | Role |
|---|---|
| Yeldar Ali | Everything: product, design, build, testing, voiceover and launch video |

- Primary challenge: Category III, Records & Verification, plus the Overpay "Open for Business" challenge
- Demo video: a 2:19 launch + demo film (real testnet footage of the bot and the offer page), posted in the Zcash Build Weekend Telegram submission topic
- License: MIT
- Network: Zcash testnet
- Built before the event: nothing; planning started Dec 19, code written Dec 20
- Reused components: zecd (zecrocks, Apache-2.0/MIT), qrcode npm package (MIT), Overpay inference API
- AI assistance: code drafted with Claude Code (and parts of the launch film with Codex); I designed the product, directed the build, reviewed and tested it

## 2. Project Description

### The problem

- Stripe does not support Kazakhstan. PayPal blocks receiving money here. Freelancers struggle to get paid by foreign clients.
- When they do get paid, the deal lives in a chat. "That's not what I asked for" turns into a dispute with nothing to point at.

### The idea

**Offer -> Pay = Accept -> Deal.**

A freelancer types one sentence to a Telegram bot. Kelisim turns it into an Offer: short terms, a price, an expiry and a fingerprint, all packed into one ZIP-321 payment request. The terms travel in the encrypted memo. The client reads them on the page or in their wallet and pays. That payment is the acceptance. There is no PDF, no contract link and no signature step.

### The rules

| Payment to the Offer's address | Result |
|---|---|
| Exact amount + before expiry + intact fingerprint | **Deal sealed** |
| Anything else (wrong amount, missing or edited terms, late) | Money received, **NOT a deal** |
| The same output seen twice | Counted once |
| A new Offer that names an old Deal's fingerprint, then paid | Change order sealed, linked to the old Deal |

Code sets the money. The AI only writes the words. The bot parses the tenge amount from the sentence, converts it to ZEC and asks the freelancer to confirm before anything is sent.

### Legal anchor

Kazakh civil law treats paying the amount of an offer as accepting it, through conduct ("конклюдентные действия"; see Art. 396(3) of the RK Civil Code). Every "публичная оферта" in Kazakhstan relies on this. Kelisim makes it private and per deal. This is not legal advice.

### User flow

The freelancer types:

```
логотип для кафе Даны, 3 концепта, 2 правки, до 27 декабря, 50 000 ₸
```

The bot replies with a draft and two buttons, `✅ Send offer` and `✖ Cancel`. After Send, it posts a QR with the caption:

```
Offer №7 is live. Send this link to Dana's Cafe:
https://…/o/k3J9…

Paying it = accepting it.
```

The client opens the link, reads the terms, and pays. The freelancer then gets one of:

```
✅ Deal sealed · №7
Dana's Cafe paid exactly 0.3125 ZEC with the terms intact.
tx 3fa1…c9e0 · /proof 7
```

```
⚠️ Money received, NOT a deal · №7
Expected 0.3125 ZEC, received 0.2 ZEC.
```

The Offer page at the same link turns into the Deal page: a gold seal, the transaction and the fingerprint.

## 3. Zcash Integration

### Architecture

```
 Freelancer                                         Client
 Telegram  <--->  app.mjs (one Node process)  <--->  browser: /o/<token>
                  |- Telegram bot (long polling)     (polls /api/o/<token> every 4 s,
                  |- watcher (every 10 s)             re-checks fingerprint with WebCrypto)
                  |- HTTP: Offer/Deal page, QR
                  |- SQLite (node:sqlite)
                  |
        +---------+-----------+
        |                     |
   zecd JSON-RPC          Overpay API
   (freelancer wallet,    POST /api/v1/orders
    testnet, :18232)      (terms drafted by AI,
        |                  paid from merchant credits)
   Zcash testnet
        ^
        |  shielded payment with ZIP-321 memo
   client wallet (demo: second zecd on :18242 via scripts/pay.mjs)
```

### What Zcash does here

| Piece | How it is built |
|---|---|
| Payment request | ZIP-321 URI: `zcash:<addr>?amount=<ZEC>&memo=<base64url, unpadded>&message=<text>` (`zip321` in `lib/seal.mjs`) |
| Address | A fresh shielded unified address per Offer, from zecd `z_getaddressforaccount` (zecd picks the diversifier; on our testnet wallet it returns an Orchard-only address) |
| Contract text | The shielded memo: plain printable ASCII, at most 512 bytes, enforced in code |
| Watcher | zecd `listsinceblock`, reads `memoStr`, keyed by `txid:vout` so each output counts once, waits for 1 confirmation before judging |
| Change orders | A new Offer whose memo and fingerprint name the parent Deal's fingerprint |

### The memo

Built by `buildMemo` in `lib/seal.mjs`:

```
KELISIM OFFER #7
Logo for Dana's Cafe: 3 concepts, 2 revisions, source files. Delivery by 2026-12-27.
Price: 50000 KZT = 0.3125 ZEC (rate frozen 2026-12-20)
Valid until 2026-12-22 23:59 UTC+5.
Paying this exact amount accepts these terms.
FP 9f2c…(64 hex)
```

A change order adds `CHANGES FP <parent fingerprint>` just before the `FP` line.

### The fingerprint

`sha256` over these lines joined by `\n` (`fingerprintPayload` in `lib/seal.mjs`):

```
KELISIM/1
<offer number>
<payee address>
<amount in zatoshis>
<valid-until, ISO 8601>
<parent fingerprint, or ->
<terms text, Unicode NFC>
```

So the payment cannot be moved to another address, repriced, extended, or reworded without breaking the fingerprint. The watcher reads the `FP` line from the received memo and compares it with the stored one. The Offer page has a "Check these terms" box: the browser recomputes the same fingerprint with WebCrypto SHA-256 and shows whether it matches. Change one letter and it fails.

### Overpay

- Each new Offer drafts its terms through Overpay inference: `POST /api/v1/orders` on the inference listing, paid with `merchant_credits`, then polled until delivered. The default model is `anthropic/claude-haiku-4.5`.
- The prompt asks for short ASCII terms only, with no price, and treats the freelancer's text as data. The reply is cleaned to ASCII and capped in length.
- Every call's cost is written to a ledger table. Every sealed Deal adds a flat fee entry (`FEE_ZATS`, default 0.0005 ZEC).
- `/stats` shows AI cost vs fees from sealed deals and the net.
- On testnet, the top-up to Overpay's allowance address is shown as "would send", because test coins can't buy Overpay credits. No top-up payment is sent.

## 4. Installation

Requirements: Node.js >= 22.5 (uses `node:sqlite`), a Telegram account, an Overpay account, and Linux or WSL for zecd.

```bash
npm install
```

**zecd.** Download the zecd **0.11.0-rc1** (or newer) Linux binary (0.10.0 does not support the network upgrade testnet activated in December 2026; its sends are rejected by consensus) from https://github.com/zecrocks/zecd/releases (on Windows, run it inside WSL). Check it against `SHA256SUMS` from the same release:

```bash
sha256sum -c SHA256SUMS --ignore-missing
```

Create the freelancer wallet. Write the seed phrase on paper. Never commit it.

```bash
zecd --datadir ~/kz/freelancer --testnet --server zecrocks init --wallet default
zecd --datadir ~/kz/freelancer --testnet --server zecrocks \
  --rpcuser kz --rpcpassword <pw> --rpcbind 127.0.0.1 --rpcport 18232
```

For the demo client, create a second wallet the same way in its own datadir (for example `~/kz/client`) and start it on `--rpcport 18242`. Fund the client wallet from a testnet faucet: https://fauzec.com or https://faucet.testnet.valargroup.dev.

**Configuration.** Copy `.env.example` to `.env` and fill in the values:

| Variable | Value |
|---|---|
| `TELEGRAM_TOKEN` | Bot token from @BotFather |
| `OVERPAY_TOKEN` | Overpay developer key. Set a daily spend limit on it. |
| `ZECD_URL`, `ZECD_USER`, `ZECD_PASSWORD` | Freelancer wallet RPC (port 18232) |
| `CLIENT_ZECD_URL`, `CLIENT_ZECD_PASSWORD` | Demo client wallet RPC (port 18242) |
| `FREELANCER_NAME` | Name shown on the Offer page instead of a legal name |
| `ALLOWED_CHAT_IDS` | Telegram chat ids allowed to use the bot |
| `PUBLIC_URL` | Optional public base URL for Offer links |

`.env` is in `.gitignore`.

## 5. Running the Project

```bash
npm start
```

1. In Telegram, send `/start` to your bot.
2. Send one sentence with a price in tenge, for example: `логотип для кафе Даны, 3 концепта, 2 правки, до 27 декабря, 50 000 ₸`
3. Tap **✅ Send offer**. The bot replies with a QR and the Offer link.
4. Open the link to see the Offer page.
5. Pay as the client from the second wallet:

```bash
npm run pay -- "<offer URL>"                 # exact amount, terms intact -> Deal sealed
npm run pay -- "<offer URL>" --amount 0.2    # wrong amount -> NOT a deal
npm run pay -- "<offer URL>" --tamper        # edits the terms, keeps the old fingerprint -> NOT a deal
```

`scripts/pay.mjs` reads the address, amount and memo from the ZIP-321 URI, the way a ZIP-321 wallet would. It also accepts a `zcash:` URI directly. Use a fresh Offer for each case. Once an Offer is sealed, later payments to it change nothing. An Offer marked NOT a deal can still be sealed by a later exact, on-time payment with intact terms; the earlier payment stays recorded as money received.

6. After one confirmation the bot reports the result and the page updates.

Other commands:

| Command | What it does |
|---|---|
| `/proof 7` | Status, full memo (terms and fingerprint), payee, tx and link for Offer 7 |
| `/change 7 add 2 more logos, 20 000 ₸` | Drafts Offer 8, linked to sealed Deal 7 |
| `/stats` | AI cost vs fees earned and the net |

By default Offer links point to `http://localhost:8787`. To open the page on a phone, run a tunnel (for example `cloudflared tunnel --url http://localhost:8787`) and set `PUBLIC_URL` to the tunnel address.

## 6. Testing

**Verified live on Zcash testnet (20 Dec 2026), recorded in the demo video:**
- Telegram bot @kelisim_deal_bot: a Russian sentence → terms drafted by Overpay inference → Offer with a fresh shielded address, ZIP-321 QR and link.
- The Offer page served by the bot; its in-browser fingerprint check rejects a one-letter change ("Does not match").
- zecd wallets syncing via testnet.zec.rocks; the client wallet received faucet funds (tx `d4c9f40b3ea0f935b58e657f441242ea66a16ad85751dafe70cb35988632ddfc`) and built a payment carrying the full terms memo for Offer #2.
- Not yet verified end to end: that payment was rejected by testnet consensus because zecd 0.10.0 lacked the new network upgrade; after upgrading to 0.11.0-rc1 the funds were still locked by the expired attempt at the deadline. The sealing rules themselves are covered by the unit tests below.


```bash
npm test
```

This runs `node --test` on `test/seal.test.mjs`, which covers the pure functions in `lib/seal.mjs`:

| Test | Covers |
|---|---|
| Fingerprint | Stable output; changes when terms, amount, payee, expiry, parent or offer number change; composed and decomposed Unicode hash the same |
| Amounts | zatoshi <-> ZEC conversion, rejecting more than 8 decimals, tenge parsing (`₸`, `тг`, `тенге`, `KZT`, spaced thousands), numbers without currency are not money, KZT to zatoshi conversion never rounds to zero |
| Memo | ASCII only, at most 512 bytes, carries the fingerprint, change orders add `CHANGES FP`, Cyrillic and oversize memos are rejected |
| ZIP-321 | Round trip of address, amount, memo and message; memo is unpadded base64url |
| The rules | Exact, on-time, intact payment seals; wrong amount, edited fingerprint, missing memo and late payment do not |

The bot, watcher, zecd and Overpay calls have no automated tests.

## 7. Project Limitations

- The memo is visible only to the payer, the payee and anyone holding a viewing key. Proving the Deal to a third party means revealing that one transaction.
- It proves which terms were paid against, not who paid.
- A client can strip or edit the memo. The money still arrives, but it is NOT a deal.
- Wallets must keep the ZIP-321 memo. Tested so far: zecd (via `scripts/pay.mjs`, which builds the payment exactly from the ZIP-321 URI). Phone wallets (Zodl/Zashi, Zingo) are not tested yet; until they are, the bot's "Paid, NOT sealed" state covers a wallet that drops the memo.
- Offer links point at the freelancer's own server (`localhost` by default). For a client on another device, set `PUBLIC_URL` to a tunnel such as cloudflared.
- No automatic refunds. Shielded senders are private, so the freelancer settles wrong payments with the client directly.
- Testnet only.
- The self-funding top-up is simulated on testnet. The fee is a ledger entry, and no sweep to Overpay is implemented yet.
- Without `ALLOWED_CHAT_IDS`, the first `/start` claims the bot.
- The KZT rate comes from CoinGecko (cached 10 minutes, with a fixed fallback if it is unreachable) and is frozen into the terms when the Offer is drafted.
- The freelancer's sentence goes to an outside AI model through Overpay.
- Expired Offers are marked expired. Re-issuing at a new rate is manual.
- Hackathon code. Not audited.
