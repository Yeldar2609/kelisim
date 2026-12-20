// Minimal zecd JSON-RPC client (bitcoind dialect). Docs: https://zecd.org/rpc/
export function zecd({ url, user, password }) {
  const auth = 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64');
  async function call(method, params = []) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: auth },
      body: JSON.stringify({ jsonrpc: '1.0', id: method, params, method }),
      signal: AbortSignal.timeout(60_000),
    });
    const body = await res.json().catch(() => ({ error: { message: `HTTP ${res.status}` } }));
    if (body.error) throw new Error(`zecd ${method}: ${body.error.message || JSON.stringify(body.error)}`);
    return body.result;
  }
  return {
    call,
    // A fresh shielded address per Offer; zecd picks a valid diversifier.
    newAddress: async () => {
      const r = await call('z_getaddressforaccount', [0]);
      return { address: r.address, diversifierIndex: String(r.diversifier_index) };
    },
    // Received outputs since a cursor. Includes unmined ones (confirmations 0).
    receivedSince: async (cursor) => {
      const r = await call('listsinceblock', cursor ? [cursor] : []);
      const received = r.transactions.filter((t) => t.category === 'receive').map((t) => ({
        key: `${t.txid}:${t.vout}`,
        txid: t.txid,
        address: t.address,
        diversifierIndex: t.diversifier_index == null ? null : String(t.diversifier_index),
        zats: BigInt(Math.round(Number(t.amount) * 1e8)),
        memo: t.memoStr ?? (t.memo ? Buffer.from(t.memo, 'hex').toString('utf8').replace(/\0+$/, '') : ''),
        confirmations: t.confirmations ?? 0,
        time: new Date((t.time ?? Date.now() / 1000) * 1000).toISOString(),
      }));
      return { received, cursor: r.lastblock };
    },
    // Shielded send with a text memo (hex-encoded per zecd's sendtoaddress extension).
    send: (address, zecAmount, memoText) => call('sendtoaddress', [
      address, zecAmount, '', '', false, false, null, '', false, null, false,
      memoText ? Buffer.from(memoText, 'utf8').toString('hex') : null,
    ]),
    // Shielded send that may spend notes with 1 confirmation (z_sendmany minconf), then waits for the txid.
    sendNow: async (address, zecAmount, memoText) => {
      const opid = await call('z_sendmany', ['ANY_ORCHARD', [{ address, amount: Number(zecAmount),
        ...(memoText ? { memo: Buffer.from(memoText, 'utf8').toString('hex') } : {}) }], 1]);
      const r = await call('z_waitforoperation', [opid, 300]);
      if (r.status !== 'success') throw new Error(`send ${r.status}: ${r.error?.message || JSON.stringify(r)}`);
      return r.result.txid;
    },
    balance: () => call('getbalance', []),
  };
}
