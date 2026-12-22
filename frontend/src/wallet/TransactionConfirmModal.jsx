import { useState, useRef } from "react";
import { createPortal } from "react-dom";

const outline = "rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold !text-gray-900 hover:bg-gray-100 disabled:opacity-50";
const primary = "w-full rounded-lg bg-indigo-600 px-4 py-3 font-semibold !text-white hover:bg-indigo-700 disabled:opacity-50";
const field = "w-full resize-y rounded-lg border border-gray-300 bg-white p-2 font-mono text-xs !text-gray-900";

const actionLabels = {
  createEvent: "Create event and Truth Network question",
  buyPositionsWithFee: "Mint TRUE and FALSE tokens",
  redeemPairWhileActive: "Redeem TRUE + FALSE pair",
  redeemWinnerAfterFinal: "Redeem winning tokens",
  redeemNoWinnerAfterFinal: "Redeem tokens (no winner)",
  fetchAndStoreWinner: "Finalize event result",
  claimCreatorCommission: "Claim creator commission",
  sweepUnclaimedToHouse: "Sweep unclaimed SOL",
  deleteEvent: "Delete event",
};

export default function TransactionConfirmModal({
  request, manualRequired, walletName, onAccept, onRefresh, onCancel,
}) {
  const [manual, setManual] = useState(manualRequired);
  const [signed, setSigned] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const showManual = manualRequired || manual;

  async function run(fn, message = "Please wait…") {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setStatus(message);
    setError("");
    try { await fn(); }
    catch (e) {
      setError(e?.message || "Signing failed.");
    } finally {
      lock.current = false;
      setBusy(false);
      setStatus("");
    }
  }

  function downloadUnsigned() {
    const url = URL.createObjectURL(new Blob([request.unsigned], { type: "text/plain" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `predictsol-${request.action}-unsigned.txt`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return createPortal(
    <div className="fixed inset-0 z-[20000] flex items-center justify-center bg-black/60 p-3 sm:p-4">
      <div role="dialog" aria-modal="true" aria-label="Confirm transaction"
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 text-gray-900 shadow-2xl space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xl font-bold">Confirm Transaction</h2>
          <span className="rounded-full bg-gray-100 px-3 py-1 text-xs font-semibold uppercase">{request.network}</span>
        </div>
        <div className="rounded-xl bg-gray-50 p-3 space-y-2">
          <p className="font-semibold">{actionLabels[request.action] || request.action}</p>
          <p className="text-xs text-gray-600">Signer</p>
          <p className="break-all font-mono text-xs">{request.address}</p>
          <p className="text-xs text-gray-600">Last valid block height: {request.lastValidBlockHeight}</p>
          <details className="text-xs">
            <summary className="cursor-pointer font-medium text-indigo-700">Transaction programs</summary>
            {request.programIds.map(id => <p key={id} className="mt-1 break-all font-mono">{id}</p>)}
          </details>
        </div>

        {error && <p role="alert" className="break-words rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {status && <p role="status" className="text-sm text-indigo-700">{status}</p>}

        {!manualRequired && (
          <>
            <p className="text-xs text-gray-600">
              Review the transaction, fees and security warnings in your wallet. Do not approve if the site or transaction is flagged.
            </p>
            <button type="button" disabled={busy} className={primary}
              onClick={() => run(() => onAccept("wallet"), "Waiting for wallet review and submission…")}>
              Sign &amp; Send with {walletName || "Connected Wallet"}
            </button>
            <button type="button" disabled={busy} className={`w-full ${outline}`}
              onClick={() => { setManual(v => !v); setError(""); }}>
              {manual ? "Hide Manual Signing" : "Sign Manually"}
            </button>
          </>
        )}

        {showManual && (
          <div className="space-y-3 border-t border-gray-200 pt-4">
            <p className="text-sm text-gray-600">Copy the unsigned transaction to a trusted signer that supports Solana legacy transaction signing. Review the transaction, sign it, then paste the complete signed Base64 transaction below. Never enter a recovery phrase or private key here.</p>
            <label htmlFor="predictsol-unsigned" className="block text-sm font-semibold">Unsigned Transaction (Base64)</label>
            <textarea id="predictsol-unsigned" readOnly value={request.unsigned} rows={4} className={field}
              onFocus={e => e.target.select()} />
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy} className={outline}
                onClick={async () => {
                  try { await navigator.clipboard.writeText(request.unsigned); setStatus("Unsigned transaction copied."); }
                  catch { setError("Clipboard unavailable. Select the transaction and copy it manually."); }
                }}>Copy</button>
              <button type="button" disabled={busy} className={outline} onClick={downloadUnsigned}>Download</button>
            </div>
            <button type="button" disabled={busy} className={`w-full ${outline}`}
              onClick={() => run(async () => { await onRefresh(); setSigned(""); }, "Generating fresh transaction…")}>
              Generate Fresh Transaction
            </button>
            <p className="text-xs text-gray-600">Transactions expire. If refreshed, sign the newly generated transaction; previous signatures cannot be reused.</p>
            <label htmlFor="predictsol-signed" className="block text-sm font-semibold">Signed Transaction (Base64)</label>
            <textarea id="predictsol-signed" value={signed} disabled={busy} rows={4} className={field}
              spellCheck={false} autoComplete="off" onChange={e => setSigned(e.target.value)} placeholder="Paste signed transaction" />
            <button type="button" disabled={busy || !signed.trim()} className="w-full rounded-lg bg-emerald-700 px-4 py-3 font-semibold !text-white hover:bg-emerald-800 disabled:opacity-50"
              onClick={() => run(() => onAccept("manual", signed), "Verifying signature…")}>Verify &amp; Broadcast</button>
          </div>
        )}

        <button type="button" disabled={busy} className={`w-full ${outline}`} onClick={onCancel}>Cancel</button>
      </div>
    </div>,
    document.body,
  );
}
