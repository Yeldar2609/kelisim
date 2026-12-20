# Kelisim: pixel spec v5

**No contract to sign. The payment *is* the contract.** · Paying is agreeing.

Three surfaces only. Each has one job.

| Surface | Who | Job |
|---|---|---|
| Telegram bot | Freelancer | Turn one sentence into an Offer; hear when it's sealed |
| Offer page `/o/<token>` | Client | Read the terms, pay = accept |
| Deal page (same URL after payment) | Both | The sealed Deal, its proof and its chain |

---

## 1. Visual system

Feels like a document on good paper, not a crypto app.

| Token | Value | Use |
|---|---|---|
| paper | `#FAF6EE` | page background |
| sheet | `#FFFDF8` | the document card |
| ink | `#1F1B16` | text |
| muted | `#6B6358` | labels, meta |
| rule | `#E7DFD1` | hairlines |
| gold | `#F4B728` | Zcash seal, QR frame, primary button |
| gold-deep | `#B9820F` | button text on hover, seal ring |
| sealed | `#1E7A4C` | "Deal sealed" |
| warn | `#B3261E` | "NOT a deal" |

- Type: **Fraunces** (headings, terms, prices), **Inter** (UI, labels), **JetBrains Mono** (fingerprint, tx). System fallbacks: Georgia, system-ui, ui-monospace.
- Sheet: 440 px wide column, 28 px padding, 1 px rule border, radius 14, soft shadow `0 1px 2px rgba(31,27,22,.06), 0 12px 32px rgba(31,27,22,.08)`.
- Ornament: a thin repeating ram's-horn (қошқар мүйіз) band, 10 px high, gold at 55% opacity, top and bottom of the sheet. Inline SVG.
- Motion: one moment only. On sealing, a gold wax-seal stamp scales 1.4→1.0 with a slight rotate (-8°→0°), 450 ms, ease-out. Respect `prefers-reduced-motion`.
- Mobile: sheet becomes full width with 20 px padding; nothing else changes.

## 2. Offer page (client), top to bottom

```
┌──────────────── ornament band ────────────────┐
  OFFER · ОФЕРТА  №7                [● Waiting for payment]
  From  Aigerim K.            To  Dana's Cafe
  ────────────────────────────────────────────
  Logo for Dana's Cafe: 3 concepts,
  2 revisions, source files.
  Delivery by 27 Dec 2026.                  (Fraunces 22/30)
  ────────────────────────────────────────────
  50 000 ₸                                  (Fraunces 40)
  0.31250000 ZEC · rate frozen 20 Dec
  Valid until 22 Dec, 23:59 (UTC+5)
  ┌─────────── gold frame ───────────┐
  │              [ QR ]              │    240 px
  └──────────────────────────────────┘
  [        Pay = Accept        ]           gold button, zcash: link
  Paying this exact amount accepts these terms.
  ▸ Check these terms                       (collapsible)
  Fingerprint  9f2c4e1a…7c6d5e  ⧉
└──────────────── ornament band ────────────────┘
  Private: only you and Aigerim can read these terms on-chain.
```

- Status pill states: `Waiting for payment` (muted dot, pulsing), `Deal sealed` (green), `Not a deal` (red), `Expired` (muted).
- "Check these terms": a textarea prefilled with the terms. The browser recomputes the fingerprint (WebCrypto SHA-256) and shows `✓ Matches the sealed terms` or `✗ Does not match`. This is the tamper scene in the video.
- The page polls `/api/o/<token>` every 4 s.

## 3. Deal page (same URL, after a valid payment)

- Pill turns green: `Deal sealed`. Title becomes `DEAL · КЕЛІСІМ №7`.
- The QR and button are replaced by the gold wax seal ("KELISIM · SEALED") with the stamp animation.
- Meta rows: `Accepted by payment` + time, `Transaction` (mono, truncated, copy), `Fingerprint`.
- If this Deal changes an earlier one: a small chain row, `Changes Deal №7 → this is №8`, linking back.
- Not a deal: pill red, a plain box: "Money received, but this is NOT a deal: expected 0.3125 ZEC, received 0.2 ZEC." No seal.

## 4. Telegram bot (freelancer): exact copy

Freelancer types: `логотип для кафе Даны, 3 концепта, 2 правки, до 27 декабря, 50 000 ₸`

Draft:
```
📜 Offer №7 · draft
Logo for Dana's Cafe: 3 concepts, 2 revisions, source files.
Delivery by 27 Dec 2026.
50 000 ₸ → 0.3125 ZEC (rate frozen now)
Valid 48 hours
[✅ Send offer]  [✖ Cancel]
```
After Send: a photo (the QR) with caption:
```
Offer №7 is live. Send this link to Dana:
https://…/o/k3J9…
Paying it = accepting it.
```
Sealed:
```
✅ Deal sealed · №7
Dana paid exactly 0.3125 ZEC with the terms intact.
tx 3fa1…c9e0 · /proof 7
```
Not a deal:
```
⚠️ Money received, NOT a deal · №7
Expected 0.3125 ZEC, received 0.2000 ZEC.
```
Commands: `/proof 7` (terms, fingerprint, tx, link) · `/change 7 add 2 more logos, 20 000 ₸` (Offer №8 that names Deal №7) · `/stats` (AI spent, fees earned, net) · `/start`.

## 5. The rules (enforced by the watcher)

| Payment | Result |
|---|---|
| To the Offer's address, exact amount, before expiry, memo fingerprint matches | Deal sealed |
| Anything else that reaches the Offer's address | Money received, NOT a deal |
| Seen twice | Counted once |

## 6. Fingerprint

`sha256` of these lines joined by `\n`:
`KELISIM/1`, offer number, payee address, amount in zatoshis, valid-until (ISO), parent fingerprint or `-`, terms text.
The memo carries the terms and `FP <64 hex>`. Code sets the amount; the AI only writes the terms.
