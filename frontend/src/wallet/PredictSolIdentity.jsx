import { createContext, useContext, useMemo, useState, useCallback, Fragment } from "react";
import { PublicKey } from "@solana/web3.js";
import { useWallet } from "@solana/wallet-adapter-react";

const IdentityContext = createContext(null);

export function PredictSolIdentityProvider({ children }) {
  const browser = useWallet();
  const [manualKey, setManualKey] = useState(null);
  const manualOnly = !!manualKey;
  const publicKey = manualKey || (browser.connected ? browser.publicKey : null);

  const connectPublicAddress = useCallback((address) => {
    const key = new PublicKey(address.trim());
    if (!PublicKey.isOnCurve(key.toBytes())) {
      throw new Error("Enter a signable Solana wallet address, not a PDA.");
    }
    setManualKey(key);
  }, []);
  const disconnectPublicAddress = useCallback(() => setManualKey(null), []);

  const identity = useMemo(() => ({
    publicKey,
    connected: !!publicKey,
    manualOnly,
    wallet: manualOnly ? null : browser.wallet,
    sendTransaction: manualOnly ? undefined : browser.sendTransaction,
    signTransaction: manualOnly ? undefined : browser.signTransaction,
    signAllTransactions: manualOnly ? undefined : browser.signAllTransactions,
    connectPublicAddress,
    disconnectPublicAddress,
  }), [
    publicKey, manualOnly, browser.wallet, browser.sendTransaction, browser.signTransaction,
    browser.signAllTransactions, connectPublicAddress, disconnectPublicAddress
  ]);

  // Changing account or signing mode clears account-specific data and pending requests.
  const identityKey = `${manualOnly ? "manual" : "wallet"}:${publicKey?.toBase58() || "none"}`;
  return (
    <IdentityContext.Provider value={identity}>
      <Fragment key={identityKey}>{children}</Fragment>
    </IdentityContext.Provider>
  );
}

export function usePredictSolIdentity() {
  const identity = useContext(IdentityContext);
  if (!identity) throw new Error("Missing PredictSolIdentityProvider");
  return identity;
}
