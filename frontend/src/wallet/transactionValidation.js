import { Transaction, VersionedTransaction } from "@solana/web3.js";
import { Buffer } from "buffer";
import { validateWalletTransaction } from "./validateWalletTransaction.js";

export const CLUSTER_GENESIS = Object.freeze({
  mainnet: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
  devnet: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
});

export async function assertConnectionNetwork(connection, network) {
  const genesis = await connection.getGenesisHash();
  if (!CLUSTER_GENESIS[network] || genesis !== CLUSTER_GENESIS[network]) {
    throw new Error(`RPC network mismatch. Choose a valid ${network} RPC in Network Settings.`);
  }
}

export function deserializeLegacy(encoded) {
  const input = encoded?.trim();
  if (!input || input.length > 1644 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input)) {
    throw new Error("Enter a valid Base64 Solana legacy transaction.");
  }
  const raw = Buffer.from(input, "base64");
  try {
    const tx = Transaction.from(raw);
    const canonical = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
    if (!Buffer.from(canonical).equals(raw)) throw new Error("Noncanonical transaction");
    return tx;
  } catch {
    throw new Error("Invalid or unsupported legacy transaction. Paste the complete signed transaction, not its signature.");
  }
}

export function encodeUnsigned(tx) {
  return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
}

export function verifySignedTransaction(original, signed, mode) {
  if (!(signed instanceof Transaction)) {
    throw new Error("Expected a signed legacy Solana transaction.");
  }
  // Round-trip the signed wire transaction to compare canonical message
  // accounts and global permissions, not wallet-specific object flags.
  const canonical = Transaction.from(signed.serialize({
    requireAllSignatures: false, verifySignatures: false,
  }));
  const originalMessage = Buffer.from(original.serializeMessage());
  const signedMessage = Buffer.from(canonical.serializeMessage());

  if (!originalMessage.equals(signedMessage)) {
    if (mode !== "wallet") {
      throw new Error("Signed transaction does not match the original transaction.");
    }
    validateWalletTransaction(original, canonical);
  }
  if (!canonical.verifySignatures(true)) {
    throw new Error("Missing or invalid required signatures.");
  }
  return canonical.serialize({ requireAllSignatures: true, verifySignatures: true });
}

export async function simulateUnsigned(connection, tx, action) {
  // Use the versioned wrapper with a legacy message so web3.js accepts the
  // config object and does not silently replace the selected blockhash.
  const simulationTx = new VersionedTransaction(tx.compileMessage());
  const simulation = await connection.simulateTransaction(simulationTx, {
    commitment: "confirmed",
    sigVerify: false,
    replaceRecentBlockhash: false,
  });
  if (simulation.value.err) {
    console.warn(`[${action}] simulation failed`, simulation.value.err, simulation.value.logs);
    throw new Error(`Simulation failed: ${JSON.stringify(simulation.value.err)}`);
  }
}
