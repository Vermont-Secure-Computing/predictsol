import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair, SystemProgram, Transaction } from "@solana/web3.js";
import { assertConnectionNetwork, CLUSTER_GENESIS, deserializeLegacy, encodeUnsigned,
  isTransactionSignature, verifySignedTransaction } from "../src/wallet/transactionValidation.js";
import { sendAndConfirmSafe } from "../src/utils/sendTx.js";

const signature = "1".repeat(64);
const payer = Keypair.generate();
const recipient = Keypair.generate().publicKey;
function originalTransaction() {
  return new Transaction({
    feePayer: payer.publicKey,
    recentBlockhash: Keypair.generate().publicKey.toBase58(),
  }).add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: recipient, lamports: 1 }));
}
function signedManual(original = originalTransaction()) {
  const signed = deserializeLegacy(encodeUnsigned(original));
  signed.sign(payer);
  return { mode: "manual", raw: verifySignedTransaction(original, signed),
    blockhash: original.recentBlockhash, lastValidBlockHeight: 123 };
}
function walletConnection({ confirm, status } = {}) {
  let confirmations = 0;
  const conn = {
    sendRawTransaction: async () => assert.fail("Wallet already submitted: do not send again"),
    confirmTransaction: async (id, commitment) => {
      confirmations++;
      assert.equal(id, signature);
      assert.equal(commitment, "confirmed");
      return confirm ? confirm() : { value: { err: null } };
    },
    getSignatureStatuses: async (ids) => {
      assert.deepEqual(ids, [signature]);
      return { value: [status ?? null] };
    },
  };
  return { conn, get confirmations() { return confirmations; } };
}

test("wallet confirmation uses returned signature only, never broadcasts", async () => {
  const h = walletConnection();
  assert.equal(await sendAndConfirmSafe({ conn: h.conn, submission: {
    mode: "wallet", signature, blockhash: "wrong-on-purpose",
  }, label: "test" }), signature);
  assert.equal(h.confirmations, 1);
});
test("wallet confirmation timeout falls back to signature status without rebroadcast", async () => {
  const h = walletConnection({
    confirm: () => { throw new Error("timeout"); },
    status: { err: null, confirmationStatus: "confirmed" },
  });
  assert.equal(await sendAndConfirmSafe({ conn: h.conn, submission: { mode: "wallet", signature }, label: "test" }), signature);
});
test("unknown wallet status is not success", async () => {
  const h = walletConnection({ confirm: () => { throw new Error("timeout"); } });
  await assert.rejects(sendAndConfirmSafe({ conn: h.conn, submission: { mode: "wallet", signature }, label: "test" }),
    /Check this signature before trying again/);
});
test("on-chain error is not success", async () => {
  const h = walletConnection({ confirm: () => ({ value: { err: { InstructionError: [0, "Custom"] } } }) });
  await assert.rejects(sendAndConfirmSafe({ conn: h.conn, submission: { mode: "wallet", signature }, label: "test" }), /Transaction failed/);
});
test("malformed wallet confirmation is not success", async () => {
  const h = walletConnection({ confirm: () => ({ value: {} }) });
  await assert.rejects(sendAndConfirmSafe({ conn: h.conn, submission: { mode: "wallet", signature }, label: "test" }), /Transaction not confirmed/);
});
test("invalid wallet signature is rejected", async () => {
  assert.equal(isTransactionSignature(signature), true);
  assert.equal(isTransactionSignature("1".repeat(65)), false);
  assert.equal(isTransactionSignature("0".repeat(64)), false);
  assert.equal(isTransactionSignature("a"), false);
  const h = walletConnection();
  await assert.rejects(sendAndConfirmSafe({ conn: h.conn, submission: { mode: "wallet", signature: "invalid" }, label: "test" }), /Invalid wallet transaction signature/);
  assert.equal(h.confirmations, 0);
});
test("manual mode broadcasts verified raw bytes once and confirms exact blockhash", async () => {
  const submission = signedManual();
  let rawCalls = 0;
  let confirmation;
  // Unknown broadcast result still carries a locally derived signature.
  const conn = {
    sendRawTransaction: async (raw, options) => {
      rawCalls++;
      assert.ok(Transaction.from(raw).verifySignatures(true));
      assert.equal(options.skipPreflight, false);
      assert.equal(options.maxRetries, 3);
      const e = new Error("simulate uncertain RPC response");
      throw e;
    },
    getSignatureStatuses: async ([sig]) => {
      assert.ok(isTransactionSignature(sig));
      confirmation = sig;
      return { value: [{ err: null, confirmationStatus: "confirmed" }] };
    },
  };
  const sig = await sendAndConfirmSafe({ conn, submission, label: "test" });
  assert.equal(sig, confirmation);
  assert.equal(rawCalls, 1);
});
test("manual success uses original blockhash/last-valid-height confirmation", async () => {
  const submission = signedManual();
  let derivedSignature;
  // Derive signature via an initial simulated uncertain response for test only.
  const fake = {
    sendRawTransaction: async () => { throw new Error("timeout"); },
    getSignatureStatuses: async ([sig]) => {
      derivedSignature = sig;
      return { value: [{ err: null, confirmationStatus: "confirmed" }] };
    },
  };
  await sendAndConfirmSafe({ conn: fake, submission, label: "test" });
  let sends = 0;
  const conn = {
    sendRawTransaction: async () => { sends++; return derivedSignature; },
    confirmTransaction: async (strategy, level) => {
      assert.deepEqual(strategy, { signature: derivedSignature, blockhash: submission.blockhash,
        lastValidBlockHeight: submission.lastValidBlockHeight });
      assert.equal(level, "confirmed");
      return { value: { err: null } };
    },
  };
  assert.equal(await sendAndConfirmSafe({ conn, submission, label: "test" }), derivedSignature);
  assert.equal(sends, 1);
});
test("manual signer cannot change instructions, blockhash, or permissions", () => {
  const original = originalTransaction();
  for (const modify of [
    tx => { tx.instructions[0].data[4] ^= 1; },
    tx => { tx.recentBlockhash = Keypair.generate().publicKey.toBase58(); },
    tx => { tx.instructions[0].keys[1].isWritable = false; },
  ]) {
    const signed = deserializeLegacy(encodeUnsigned(original));
    modify(signed);
    signed.sign(payer);
    assert.throws(() => verifySignedTransaction(original, signed), /does not match/);
  }
});
test("manual signer must provide valid signatures", () => {
  const original = originalTransaction();
  const signed = deserializeLegacy(encodeUnsigned(original));
  assert.throws(() => verifySignedTransaction(original, signed), /Missing or invalid/);
  signed.sign(payer);
  signed.signatures[0].signature[0] ^= 1;
  assert.throws(() => verifySignedTransaction(original, signed), /Missing or invalid/);
});
test("wrong cluster is refused", async () => {
  const conn = { getGenesisHash: async () => CLUSTER_GENESIS.devnet };
  await assertConnectionNetwork(conn, "devnet");
  await assert.rejects(assertConnectionNetwork(conn, "mainnet"), /network mismatch/);
});
