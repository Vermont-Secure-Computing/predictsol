import { Transaction, VersionedTransaction } from "@solana/web3.js";
import { Buffer } from "buffer";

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

export function verifySignedTransaction(original, signed) {
  if (!(signed instanceof Transaction)) {
    throw new Error("Expected a signed legacy Solana transaction.");
  }
  // Manual signing: round-trip the wire transaction to compare the exact
  // canonical message and verify every required signature.
  const canonical = Transaction.from(signed.serialize({
    requireAllSignatures: false, verifySignatures: false,
  }));
  const originalMessage = Buffer.from(original.serializeMessage());
  const signedMessage = Buffer.from(canonical.serializeMessage());

  if (!originalMessage.equals(signedMessage)) {
    throw new Error("Signed transaction does not match the original transaction.");
  }
  if (!canonical.verifySignatures(true)) {
    throw new Error("Missing or invalid required signatures.");
  }
  return canonical.serialize({ requireAllSignatures: true, verifySignatures: true });
}

// Solana transaction IDs are Base58-encoded 64-byte signatures. Check the
// syntax and decoded length without adding another package dependency.
export function isTransactionSignature(signature) {
  if (typeof signature !== "string" ||
      !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)) return false;
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let value = 0n;
  for (const char of signature) value = value * 58n + BigInt(alphabet.indexOf(char));
  const leadingZeroes = signature.match(/^1*/)[0].length;
  const valueLength = value === 0n ? 0 : Math.ceil(value.toString(16).length / 2);
  return leadingZeroes + valueLength === 64;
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
