import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletReadyState } from "@solana/wallet-adapter-base";
import { FaWallet, FaCopy, FaSignOutAlt, FaExternalLinkAlt, FaTimes } from "react-icons/fa";
import { PublicKey } from "@solana/web3.js";
import { usePredictSolIdentity } from "./PredictSolIdentity";

const detected = item => item.readyState === WalletReadyState.Installed;
const loadable = item => detected(item) || item.readyState === WalletReadyState.Loadable;

export default function WalletButton() {
  const browser = useWallet();
  const identity = usePredictSolIdentity();
  const { publicKey, manualOnly } = identity;
  const [showModal, setShowModal] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [manualAddress, setManualAddress] = useState("");
  const [switching, setSwitching] = useState(false);
  const [pendingWallet, setPendingWallet] = useState(null);
  const [error, setError] = useState("");
  const selecting = useRef(false);
  const observedSelection = useRef(false);
  const root = useRef(null);
  const address = publicKey?.toBase58();
  const short = address ? `${address.slice(0, 4)}…${address.slice(-4)}` : "";
  const busy = switching || browser.connecting || !!pendingWallet;

  useEffect(() => {
    if (!showModal && !showMenu) return;
    const escape = e => {
      if (e.key === "Escape" && !busy) { setShowMenu(false); setShowModal(false); }
    };
    const outside = e => {
      if (root.current && !root.current.contains(e.target)) setShowMenu(false);
    };
    document.addEventListener("keydown", escape);
    document.addEventListener("mousedown", outside);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("mousedown", outside);
    };
  }, [showModal, showMenu, busy]);

  useEffect(() => {
    if (!pendingWallet || selecting.current) return;
    if (browser.wallet?.adapter.name !== pendingWallet) {
      if (observedSelection.current && !browser.connecting) {
        setPendingWallet(null);
        setError("Wallet connection was cancelled or failed. Try again or use manual signing.");
      }
      return;
    }
    observedSelection.current = true;
    if (browser.connecting) return;
    selecting.current = true;
    (async () => {
      try {
        if (!browser.connected) await browser.connect();
        if (!browser.wallet?.adapter.connected) {
          throw new Error("Wallet is not connected. Try again or use manual signing.");
        }
        if (manualOnly) identity.disconnectPublicAddress();
        setShowModal(false);
      } catch (e) {
        setError(e?.message || "Unable to connect wallet.");
      } finally {
        setPendingWallet(null);
        selecting.current = false;
      }
    })();
  }, [pendingWallet, browser.wallet, browser.connected, browser.connecting, browser.connect, manualOnly, identity]);

  function openModal() { setError(""); setShowMenu(false); setShowModal(true); }

  async function selectWallet(item) {
    setError("");
    if (!loadable(item)) {
      if (item.adapter.url) window.open(item.adapter.url, "_blank", "noopener,noreferrer");
      return;
    }
    observedSelection.current = false;
    setPendingWallet(item.adapter.name);
    try { browser.select(item.adapter.name); }
    catch (e) {
      setPendingWallet(null);
      setError(e?.message || "Unable to select wallet.");
    }
  }

  async function usePublicAddress() {
    setError("");
    setSwitching(true);
    try {
      // Validate before disconnecting so invalid input does not lose the current session.
      const key = new PublicKey(manualAddress.trim());
      if (!PublicKey.isOnCurve(key.toBytes())) throw new Error("Enter a signable Solana wallet address, not a PDA.");
      // Set manual mode before disconnecting: account changes remount the app.
      // The browser session is then cleared to avoid accidental use.
      identity.connectPublicAddress(key.toBase58());
      if (browser.connected) await browser.disconnect();
      browser.select(null);
      setShowModal(false);
    } catch (e) {
      setError(e?.message || "Invalid Solana address.");
    } finally { setSwitching(false); }
  }

  async function disconnect() {
    setError("");
    try {
      if (browser.connected) await browser.disconnect();
      browser.select(null);
      if (manualOnly) identity.disconnectPublicAddress();
      setShowMenu(false);
    } catch (e) { setError(e?.message || "Could not disconnect."); }
  }

  async function copyAddress() {
    try { await navigator.clipboard.writeText(address); setShowMenu(false); }
    catch { setError("Could not copy. Select the public address in Change Wallet."); }
  }

  const menuClass = "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm !text-gray-900 bg-white hover:bg-gray-100 dark:!text-white dark:bg-gray-900 dark:hover:bg-gray-800";
  function renderWallet(item) {
    const adapter = item.adapter;
    return (
      <button key={adapter.name} type="button" disabled={busy} onClick={() => selectWallet(item)}
        className="flex w-full items-center gap-3 rounded-lg border border-gray-200 bg-white px-3 py-2 !text-gray-900 hover:bg-gray-100 disabled:opacity-50">
        <img src={adapter.icon} alt="" className="h-8 w-8 rounded object-contain" />
        <span className="flex-1 text-left text-sm font-semibold">{adapter.name}</span>
        {detected(item) ? <span className="text-xs font-medium text-emerald-700">Detected</span>
          : loadable(item) ? <span className="text-xs text-gray-600">Connect</span>
          : <FaExternalLinkAlt className="text-gray-500" size={12} />}
      </button>
    );
  }

  return (
    <div ref={root} className="relative">
      <button type="button" disabled={busy}
        className="flex h-11 items-center justify-center gap-1 sm:gap-2 rounded-lg bg-indigo-600 !text-white hover:bg-indigo-700 px-2 sm:px-4 text-xs sm:text-sm font-semibold disabled:opacity-50 whitespace-nowrap"
        onClick={() => { setError(""); if (address) setShowMenu(v => !v); else openModal(); }}
        aria-label={address ? "Wallet menu" : "Connect wallet"}
        aria-expanded={showMenu || showModal}>
        {!manualOnly && address && browser.wallet ? <img src={browser.wallet.adapter.icon} alt="" className="h-5 w-5 rounded" /> : <FaWallet />}
        {busy ? "Connecting…" : manualOnly ? `Manual: ${short}` : address ? short : "Connect Wallet"}
      </button>
      {showMenu && address && (
        <div className="absolute right-0 top-full mt-2 z-50 w-60 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 p-2 shadow-xl">
          <p className="px-3 py-2 break-all font-mono text-xs text-gray-500 dark:text-gray-400">{address}</p>
          <button className={menuClass} type="button" onClick={copyAddress}><FaCopy /> Copy Address</button>
          <button className={menuClass} type="button" onClick={openModal}><FaWallet /> Change Wallet</button>
          <button className={menuClass} type="button" onClick={disconnect}><FaSignOutAlt /> Disconnect</button>
          {error && <p className="px-2 py-1 text-xs text-red-600">{error}</p>}
        </div>
      )}
      {showModal && createPortal(
        <div className="fixed inset-0 z-[20001] flex items-center justify-center bg-black/60 p-3 sm:p-4"
          onClick={e => { if (e.target === e.currentTarget && !busy) setShowModal(false); }}>
          <div role="dialog" aria-modal="true" aria-label="Connect Wallet"
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 text-gray-900 shadow-xl">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-xl font-bold">Connect Wallet</h2>
              <button type="button" disabled={busy} className="rounded bg-gray-100 !text-gray-800 p-2" onClick={() => setShowModal(false)} aria-label="Close"><FaTimes /></button>
            </div>
            {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
            <div className="mb-5 space-y-2 rounded-xl border border-gray-200 p-3">
              <h3 className="font-semibold">Connect Using Public Address</h3>
              <p className="text-xs text-gray-600">Manual signing only. This does not verify ownership. Never enter your private key or recovery phrase.</p>
              <input value={manualAddress} onChange={e => setManualAddress(e.target.value)} disabled={busy}
                autoComplete="off" spellCheck={false} aria-label="Solana public address" placeholder="Solana public address"
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm !text-gray-900" />
              <button type="button" disabled={busy || !manualAddress.trim()} onClick={usePublicAddress}
                className="w-full rounded-lg bg-indigo-600 px-3 py-2 font-semibold !text-white hover:bg-indigo-700 disabled:opacity-50">Use Public Address</button>
            </div>
            <h3 className="mb-2 font-semibold text-sm">Detected Wallets</h3>
            <div className="space-y-2 mb-4">
              {browser.wallets.filter(detected).map(renderWallet)}
              {!browser.wallets.some(detected) && <p className="text-sm text-gray-500">No wallets detected in this browser.</p>}
            </div>
            <h3 className="mb-2 font-semibold text-sm">Other Wallets</h3>
            <div className="space-y-2">{browser.wallets.filter(item => !detected(item)).map(renderWallet)}</div>
          </div>
        </div>, document.body)}
    </div>
  );
}
