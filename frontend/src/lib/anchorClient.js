import { AnchorProvider, Program } from "@coral-xyz/anchor";
import { Connection } from "@solana/web3.js";
import { getConstants } from "../constants";
import { getIdls, assertIdlMatchesProgramId } from "../idls";

// Anchor is used to build instructions and fetch accounts. All signing and
// broadcasting goes through SigningProvider, including public-address mode.
function buildInstructionWallet(identity) {
  if (!identity?.publicKey) throw new Error("Wallet address required.");
  const refuse = async () => { throw new Error("Use PredictSol transaction confirmation to sign."); };
  return { publicKey: identity.publicKey, signTransaction: refuse, signAllTransactions: refuse };
}

export function getConnection() {
  const c = getConstants();
  return new Connection(c.DEFAULT_RPC_URL, {
    commitment: "confirmed",
    confirmTransactionInitialTimeout: 60_000,
  });
}

export function getPredictProgram(wallet) {
  const c = getConstants();
  const { predictsolIDL } = getIdls(c.NETWORK);

  assertIdlMatchesProgramId(predictsolIDL, c.PREDICTSOL_PROGRAM_ID, "PredictSol");

  const conn = getConnection();
  const provider = new AnchorProvider(conn, buildInstructionWallet(wallet), { preflightCommitment: "confirmed" });
  return new Program(predictsolIDL, provider);
}

export function getTruthProgram(wallet) {
  const c = getConstants();
  const { truthNetworkIDL } = getIdls(c.NETWORK);
  assertIdlMatchesProgramId(truthNetworkIDL, c.TRUTH_NETWORK_PROGRAM_ID, "Truth Network");

  const conn = getConnection();
  const provider = new AnchorProvider(conn, buildInstructionWallet(wallet), { preflightCommitment: "confirmed" });

  return new Program(truthNetworkIDL, provider);
}
