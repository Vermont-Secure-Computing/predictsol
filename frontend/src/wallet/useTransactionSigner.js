import { useState, useRef, useEffect } from "react";
import { Transaction } from "@solana/web3.js";
import { Buffer } from "buffer";
import {
  assertConnectionNetwork, deserializeLegacy, encodeUnsigned,
  simulateUnsigned, verifySignedTransaction,
} from "./transactionValidation";
import { getConstants } from "../constants";

export function useTransactionSigner(identity) {
  const [request, setRequest] = useState(null);
  const currentIdentity = useRef(identity);
  currentIdentity.current = identity;
  const pending = useRef(null);
  const busy = useRef(false);
  const accepting = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current?.reject(new Error("Signing cancelled because the wallet changed."));
      pending.current = null;
    };
  }, []);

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
          connection, resolve, reject,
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
    if (!p) return;
    pending.current = null;
    setRequest(null);
    p.reject(new Error("Signing cancelled."));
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
      let signed;
      if (mode === "wallet") {
        const sign = currentIdentity.current.signTransaction;
        if (!sign) throw new Error("This wallet cannot sign directly. Use manual signing.");
        signed = await sign(deserializeLegacy(p.unsigned));
      } else {
        signed = deserializeLegacy(encoded);
      }
      const raw = verifySignedTransaction(original, signed, mode);
      await assertCurrent(p);
      console.info(`[PredictSol:${p.action}] signature verified`, {
        mode, programIds: signed.instructions.map(ix => ix.programId.toBase58()),
      });
      pending.current = null;
      setRequest(null);
      // Confirmation must use the exact blockhash selected for the signed message.
      p.resolve({ raw: Buffer.from(raw), blockhash: p.blockhash,
        lastValidBlockHeight: p.lastValidBlockHeight });
    } finally {
      accepting.current = false;
    }
  }

  return { request, prepare, cancel, refresh, accept };
}
