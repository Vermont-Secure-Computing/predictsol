import { createContext, useContext, useRef } from "react";
import { usePredictSolIdentity } from "./PredictSolIdentity";
import { useTransactionSigner } from "./useTransactionSigner";
import { sendAndConfirmSafe } from "../utils/sendTx";
import TransactionConfirmModal from "./TransactionConfirmModal";

const SigningContext = createContext(null);

export function SigningProvider({ children }) {
  const identity = usePredictSolIdentity();
  const signer = useTransactionSigner(identity);
  const lock = useRef(false);
  async function send(tx, action, connection) {
    if (lock.current) throw new Error("Another transaction is already in progress.");
    lock.current = true;
    try {
      const submission = await signer.prepare(tx, action, connection);
      return await sendAndConfirmSafe({ conn: connection, submission, label: action });
    } finally {
      lock.current = false;
    }
  }
  return (
    <SigningContext.Provider value={send}>
      {children}
      {signer.request && <TransactionConfirmModal request={signer.request}
        manualRequired={identity.manualOnly || !identity.sendTransaction}
        walletName={identity.wallet?.adapter?.name}
        onAccept={signer.accept} onRefresh={signer.refresh} onCancel={signer.cancel} />}
    </SigningContext.Provider>
  );
}

export function usePrepareTransaction() {
  const send = useContext(SigningContext);
  if (!send) throw new Error("Missing SigningProvider");
  return send;
}
