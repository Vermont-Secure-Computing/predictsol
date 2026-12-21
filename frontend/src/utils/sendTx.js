import { Transaction } from "@solana/web3.js";
import { Buffer } from "buffer";

// Encode the verified fee-payer signature so even an ambiguous RPC submission
// can be looked up, without requiring another signing prompt.
function base58(bytes) {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let number = BigInt("0x" + Buffer.from(bytes).toString("hex"));
  let encoded = "";
  while (number > 0n) {
    encoded = alphabet[Number(number % 58n)] + encoded;
    number /= 58n;
  }
  for (const byte of bytes) {
    if (byte !== 0) break;
    encoded = "1" + encoded;
  }
  return encoded;
}

export async function sendAndConfirmSafe({ conn, signed, label }) {
  const { raw, blockhash, lastValidBlockHeight } = signed;
  const tx = Transaction.from(raw);
  if (tx.recentBlockhash !== blockhash || !tx.verifySignatures(true)) {
    throw new Error("Signed transaction or blockhash is invalid.");
  }
  const signature = base58(tx.signature);
  console.info(`[PredictSol:${label}] broadcasting`, signature);

  // Never generate or broadcast a new transaction on a timeout: the previous
  // transaction may already have reached the cluster.
  try {
    const returned = await conn.sendRawTransaction(raw, {
      skipPreflight: false,
      preflightCommitment: "confirmed",
      maxRetries: 3,
    });
    if (returned !== signature) throw new Error("RPC returned an unexpected signature.");
  } catch (error) {
    console.warn(`[PredictSol:${label}] broadcast response uncertain`, error?.message);
    // If the response was lost, status is authoritative. Avoid a second send.
    return checkSignatureStatus(conn, signature, error);
  }

  let confirmation;
  try {
    confirmation = await conn.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
  } catch (error) {
    console.warn(`[PredictSol:${label}] confirmation response uncertain`, error?.message);
    return checkSignatureStatus(conn, signature, error);
  }
  if (confirmation.value.err) {
    throw new Error(`Transaction failed: ${JSON.stringify(confirmation.value.err)}. Signature: ${signature}`);
  }
  console.info(`[PredictSol:${label}] confirmed`, signature);
  return signature;
}

async function checkSignatureStatus(conn, signature, cause) {
  let status;
  try {
    status = (await conn.getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0];
  } catch {
    // Report uncertainty instead of presenting success or silently retrying.
  }
  if (status?.err) {
    throw new Error(`Transaction failed: ${JSON.stringify(status.err)}. Signature: ${signature}`);
  }
  if (status && (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized" || status.confirmations === null)) {
    return signature;
  }
  throw new Error(`Transaction not confirmed: ${cause?.message || "RPC response unavailable"}. Check this signature before trying again: ${signature}`);
}
