import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { Keypair, SystemProgram, Transaction } from "@solana/web3.js";
import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import { CLUSTER_GENESIS, deserializeLegacy } from "../src/wallet/transactionValidation.js";
import { sendAndConfirmSafe } from "../src/utils/sendTx.js";

// Fake only React's hook lifecycle and the configured network. Use real
// transaction objects, signature verification, and pinned adapter code.
let request, cleanup;
mock.module("react", { namedExports: {
  useState: initial => { request = initial; return [initial, value => { request = value; }]; },
  useRef: current => ({ current }),
  useEffect: effect => { cleanup = effect(); },
  useLayoutEffect: effect => effect(),
} });
mock.module("../src/constants/index.js", { namedExports: {
  getConstants: () => ({ NETWORK: "mainnet" }),
} });
const { useTransactionSigner } = await import("../src/wallet/useTransactionSigner.js");

const payer = Keypair.generate();
const recipient = Keypair.generate().publicKey;
const signature = "1".repeat(64);
const newHash = () => Keypair.generate().publicKey.toBase58();

function setup({ walletAdapter, send, manualOnly = false, genesis = CLUSTER_GENESIS.mainnet } = {}) {
  let height = 10, walletCalls = 0, rawCalls = 0;
  const adapter = walletAdapter || { connected: true, publicKey: payer.publicKey };
  const conn = {
    commitment: "confirmed",
    getGenesisHash: async () => genesis,
    getLatestBlockhash: async () => ({ blockhash: newHash(), lastValidBlockHeight: height + 100 }),
    getBlockHeight: async () => height,
    simulateTransaction: async () => ({ value: { err: null } }),
    sendRawTransaction: async () => { rawCalls++; assert.fail("Unexpected raw submission"); },
    confirmTransaction: async (sig) => { assert.equal(sig, signature); return { value: { err: null } }; },
  };
  const identity = {
    publicKey: payer.publicKey,
    manualOnly,
    wallet: manualOnly ? null : { adapter },
    sendTransaction: manualOnly ? undefined : async (tx, connection, options) => {
      walletCalls++;
      assert.equal(connection, conn);
      assert.equal(options.skipPreflight, false);
      return send ? send(tx, connection, options) : signature;
    },
  };
  const hook = useTransactionSigner(identity);
  const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: recipient, lamports: 1 }));
  async function prepare() {
    const result = hook.prepare(tx, "test", conn);
    result.catch(() => {});
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(request);
    return { result, unsigned: request.unsigned };
  }
  function sign(unsigned, edit) {
    const tx = deserializeLegacy(unsigned);
    edit?.(tx);
    tx.sign(payer);
    return tx.serialize().toString("base64");
  }
  return { hook, conn, identity, adapter, prepare, sign, tx,
    counts: () => ({ walletCalls, rawCalls }), expire: () => { height = 1000; } };
}

for (const [name, Adapter, nativeResult] of [
  ["Phantom", PhantomWalletAdapter, { signature }],
  ["Solflare", SolflareWalletAdapter, signature],
]) {
  test(name + ": native sign and send once; confirm without rebroadcast", async () => {
    const adapter = new Adapter();
    adapter._publicKey = payer.publicKey;
    let nativeCalls = 0;
    adapter._wallet = {
      connected: true,
      signAndSendTransaction: async tx => {
        nativeCalls++;
        assert.ok(tx.feePayer.equals(payer.publicKey));
        return nativeResult;
      },
      signTransaction: async () => assert.fail("Unexpected sign-only call"),
    };
    const h = setup({ walletAdapter: adapter, send: (...args) => adapter.sendTransaction(...args) });
    const { result } = await h.prepare();
    await h.hook.accept("wallet");
    const submission = await result;
    assert.deepEqual(submission, { mode: "wallet", signature });
    assert.equal(await sendAndConfirmSafe({ conn: h.conn, submission, label: "test" }), signature);
    assert.equal(nativeCalls, 1);
    assert.deepEqual(h.counts(), { walletCalls: 1, rawCalls: 0 });
  });
}

test("manual public address mode never calls wallet; preserves verified raw bytes", async () => {
  const h = setup({ manualOnly: true });
  const { result, unsigned } = await h.prepare();
  await assert.rejects(h.hook.accept("wallet"), /original signer wallet/);
  await assert.rejects(h.hook.accept("manual", unsigned), /Missing or invalid/);
  await assert.rejects(h.hook.accept("manual", h.sign(unsigned, tx => {
    tx.instructions[0].data[4] ^= 1;
  })), /does not match/);
  await h.hook.accept("manual", h.sign(unsigned));
  const submission = await result;
  assert.equal(submission.mode, "manual");
  assert.ok(Transaction.from(submission.raw).verifySignatures(true));
  assert.deepEqual(h.counts(), { walletCalls: 0, rawCalls: 0 });
});

test("expired manual request refreshes and rejects old signatures", async () => {
  const h = setup();
  const { result, unsigned } = await h.prepare();
  h.expire();
  await assert.rejects(h.hook.accept("wallet"), /expired/);
  await assert.rejects(h.hook.accept("manual", h.sign(unsigned)), /expired/);
  await h.hook.refresh();
  await assert.rejects(h.hook.accept("manual", h.sign(unsigned)), /does not match/);
  await h.hook.accept("manual", h.sign(request.unsigned));
  assert.equal((await result).mode, "manual");
});

test("wallet timeout closes request without automatic fallback", async () => {
  const h = setup({ send: () => { throw new Error("timeout"); } });
  const { result } = await h.prepare();
  await h.hook.accept("wallet");
  await assert.rejects(result, /Check wallet activity/);
  assert.equal(request, null);
  await assert.rejects(h.hook.accept("manual", "anything"), /No pending/);
  assert.deepEqual(h.counts(), { walletCalls: 1, rawCalls: 0 });
});

test("wallet account switch blocks submission", async () => {
  const h = setup();
  const { result } = await h.prepare();
  h.adapter.publicKey = recipient;
  await assert.rejects(h.hook.accept("wallet"), /original signer wallet/);
  h.hook.cancel();
  await assert.rejects(result, /cancelled/);
  assert.deepEqual(h.counts(), { walletCalls: 0, rawCalls: 0 });
});

test("wallet pending submission cannot be duplicated or cancelled by modal", async () => {
  let release;
  const sending = new Promise(resolve => { release = resolve; });
  const h = setup({ send: () => sending });
  const { result } = await h.prepare();
  const accept = h.hook.accept("wallet");
  await assert.rejects(h.hook.accept("wallet"), /already in progress/);
  h.hook.cancel();
  assert.ok(request);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.counts().walletCalls, 1);
  cleanup(); // identity switch while wallet is still submitting
  release(signature);
  await accept;
  assert.equal((await result).signature, signature);
  assert.deepEqual(h.counts(), { walletCalls: 1, rawCalls: 0 });
});

test("network check rejects mismatched RPC before opening modal", async () => {
  const h = setup({ genesis: CLUSTER_GENESIS.devnet });
  await assert.rejects(h.hook.prepare(h.tx, "test", h.conn), /network mismatch/);
  assert.equal(request, null);
  assert.deepEqual(h.counts(), { walletCalls: 0, rawCalls: 0 });
});
