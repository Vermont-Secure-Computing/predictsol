import { useState, useRef, useEffect, useLayoutEffect } from "react";
import { Transaction } from "@solana/web3.js";
import { Buffer } from "buffer";
import {
  assertConnectionNetwork, deserializeLegacy, encodeUnsigned,
  simulateUnsigned, verifySignedTransaction, isTransactionSignature,
} from "./transactionValidation.js";
import { getConstants } from "../constants/index.js";

export function useTransactionSigner(identity) {
  const [request, setRequest] = useState(null);
  const currentIdentity = useRef(identity);
  useLayoutEffect(() => { currentIdentity.current = identity; }, [identity]);
  const pending = useRef(null);
  const busy = useRef(false);
  const accepting = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const p = pending.current;
      // A wallet send may already be on-chain. Do not report cancellation
      // after submission begins, even if the identity provider remounts.
      if (p && !p.submissionStarted) {
        pending.current = null;
        p.reject(new Error("Signing cancelled because the wallet changed."));
      }
    };
  }, []);

  function finish(p, error, result) {
    if (pending.current === p) {
      pending.current = null;
      if (mounted.current) setRequest(null);
    }
    if (error) p.reject(error);
    else p.resolve(result);
  }

  function assertIdentity(address) {
    if (!mounted.current || currentIdentity.current.publicKey?.toBase58() !== address) {
      throw new Error("Signing cancelled because the wallet changed.");
    }
  }

  async function prepare(tx, action, connection) {
    if (pending.current || busy.current) throw new Error("Signing already in progress.");
    const { publicKey } = currentIdentity.current;
    if (!connection || !publicKey) throw new Error("Connect your wallet first.");
    if (!(tx instanceof Transaction)) throw new Error("Expected a legacy Solana transaction.");
    if (tx.nonceInfo || tx.signatures.some(item => item.signature)) {
      throw new Error("Durable nonce or partially signed transactions are not supported here.");
    }
    const address = publicKey.toBase58();
    const network = getConstants().NETWORK;
    busy.current = true;
    try {
      await assertConnectionNetwork(connection, network);
      const latest = await connection.getLatestBlockhash("confirmed");
      assertIdentity(address);
      tx.feePayer = publicKey;
      tx.recentBlockhash = latest.blockhash;
      tx.lastValidBlockHeight = latest.lastValidBlockHeight;
      const message = tx.compileMessage();
      // All current PredictSol actions only require the user's signature.
      if (message.header.numRequiredSignatures !== 1 || !message.accountKeys[0].equals(publicKey)) {
        throw new Error("Unexpected required transaction signers.");
      }

      const unsigned = encodeUnsigned(tx);
      const programIds = [...new Set(tx.instructions.map(ix => ix.programId.toBase58()))];
      console.info(`[PredictSol:${action}] prepared`, {
        network, signer: address, programIds,
        lastValidBlockHeight: latest.lastValidBlockHeight,
      });
      await simulateUnsigned(connection, tx, action);
      assertIdentity(address);

      return await new Promise((resolve, reject) => {
        const data = {
          action, address, network, programIds, unsigned,
          blockhash: latest.blockhash, lastValidBlockHeight: latest.lastValidBlockHeight,
          connection, submissionStarted: false, resolve, reject,
        };
        pending.current = data;
        setRequest(data);
      });
    } finally {
      busy.current = false;
    }
  }

  async function assertCurrent(p) {
    if (pending.current !== p) throw new Error("Signing request changed.");
    assertIdentity(p.address);
    const blockHeight = await p.connection.getBlockHeight("confirmed");
    if (pending.current !== p) throw new Error("Signing request changed.");
    assertIdentity(p.address);
    if (blockHeight > p.lastValidBlockHeight) {
      throw new Error("Transaction expired. Open manual signing and generate a fresh transaction.");
    }
  }

  function cancel() {
    if (accepting.current) return;
    const p = pending.current;
    if (!p || p.submissionStarted) return;
    finish(p, new Error("Signing cancelled."));
  }

  async function refresh() {
    if (accepting.current) throw new Error("Signing already in progress.");
    const p = pending.current;
    if (!p) throw new Error("No pending transaction.");
    accepting.current = true;
    try {
      const tx = deserializeLegacy(p.unsigned);
      assertIdentity(p.address);
      const latest = await p.connection.getLatestBlockhash("confirmed");
      tx.recentBlockhash = latest.blockhash;
      tx.lastValidBlockHeight = latest.lastValidBlockHeight;
      tx.signatures = [];
      const unsigned = encodeUnsigned(tx);
      await simulateUnsigned(p.connection, tx, p.action);
      assertIdentity(p.address);
      if (pending.current !== p) throw new Error("Signing request changed.");
      const next = {
        ...p, unsigned, blockhash: latest.blockhash,
        lastValidBlockHeight: latest.lastValidBlockHeight,
      };
      pending.current = next;
      setRequest(next);
      console.info(`[PredictSol:${p.action}] refreshed`, { lastValidBlockHeight: next.lastValidBlockHeight });
    } finally {
      accepting.current = false;
    }
  }

  async function accept(mode, encoded) {
    const p = pending.current;
    if (!p) throw new Error("No pending transaction.");
    if (accepting.current) throw new Error("Signing already in progress.");
    if (mode !== "wallet" && mode !== "manual") throw new Error("Invalid signing mode.");
    accepting.current = true;
    try {
      await assertCurrent(p);
      const original = deserializeLegacy(p.unsigned);
      if (mode === "wallet") {
        const current = currentIdentity.current;
        const adapter = current.wallet?.adapter;
        if (
          current.manualOnly ||
          typeof current.sendTransaction !== "function" ||
          !adapter?.connected ||
          adapter.publicKey?.toBase58() !== p.address
        ) {
          throw new Error("Connect the original signer wallet or select manual signing.");
        }

        // Use the selected Wallet Adapter's send method. Its native
        // sign-and-send path handles wallet security assertions and fees.
        // The app does not strip assertions, suppress security warnings,
        // or broadcast the wallet-managed transaction a second time.
        p.submissionStarted = true;
        try {
          const signature = await current.sendTransaction(original, p.connection, {
            skipPreflight: false,
            preflightCommitment: "confirmed",
            maxRetries: 3,
          });
          if (!isTransactionSignature(signature)) {
            throw new Error("No valid transaction signature was returned.");
          }
          console.info(`[PredictSol:${p.action}] wallet submitted`, signature);
          // A wallet may modify the blockhash, so confirmation must use the
          // returned signature instead of our original blockhash strategy.
          finish(p, null, { mode: "wallet", signature });
        } catch (error) {
          // No automatic retries or manual fallback after a wallet may have
          // submitted. The caller will display the uncertainty to the user.
          const signatureHint = isTransactionSignature(error?.signature)
            ? ` Signature: ${error.signature}.` : "";
          finish(p, new Error(
            "Wallet submission did not return a valid result. Check wallet activity and the explorer before trying again. " +
            (error?.message || "Unknown wallet error.") + signatureHint
          ));
        }
        return;
      }

      const signed = deserializeLegacy(encoded);
      const raw = verifySignedTransaction(original, signed);
      await assertCurrent(p);
      console.info(`[PredictSol:${p.action}] manual signature verified`, {
        programIds: signed.instructions.map(ix => ix.programId.toBase58()),
      });
      // Manual signing retains exact-message and signature verification.
      // SigningProvider sends these verified bytes exactly once.
      finish(p, null, {
        mode: "manual", raw: Buffer.from(raw), blockhash: p.blockhash,
        lastValidBlockHeight: p.lastValidBlockHeight,
      });
    } finally {
      accepting.current = false;
    }
  }

  return { request, prepare, cancel, refresh, accept };
}
