import { useMemo, useCallback } from "react";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletAdapterNetwork } from "@solana/wallet-adapter-base";
import {
  PhantomWalletAdapter, SolflareWalletAdapter, TrustWalletAdapter, CoinbaseWalletAdapter,
  BitgetWalletAdapter, LedgerWalletAdapter, TrezorWalletAdapter, SafePalWalletAdapter,
  Coin98WalletAdapter, TokenPocketWalletAdapter, MathWalletAdapter,
} from "@solana/wallet-adapter-wallets";
import { PredictSolIdentityProvider } from "./PredictSolIdentity";
import { getConstants } from "../constants";

export default function SolanaWalletProviders({ children }) {
  const { DEFAULT_RPC_URL, NETWORK } = getConstants();
  const network = NETWORK === "mainnet" ? WalletAdapterNetwork.Mainnet : WalletAdapterNetwork.Devnet;
  const config = useMemo(() => ({ commitment: "confirmed" }), []);
  const wallets = useMemo(() => {
    // Wallet Standard also discovers installed wallets automatically. Explicit
    // adapters cover older extensions and hardware wallets.
    const adapters = [
      [PhantomWalletAdapter], [SolflareWalletAdapter, { network }],
      [TrustWalletAdapter], [CoinbaseWalletAdapter], [BitgetWalletAdapter],
      [LedgerWalletAdapter], [TrezorWalletAdapter], [SafePalWalletAdapter],
      [Coin98WalletAdapter], [TokenPocketWalletAdapter], [MathWalletAdapter]
    ];
    return adapters.flatMap(([Adapter, options]) => {
      try { return [new Adapter(options)]; }
      catch (error) {
        console.warn(`[PredictSol Wallet] Could not initialize ${Adapter.name}:`, error?.message);
        return [];
      }
    });
  }, [network]);

  const onError = useCallback((error, adapter) => {
    console.error("[PredictSol Wallet Error]", {
      wallet: adapter?.name,
      name: error?.name,
      message: error?.message,
    });
  }, []);

  return (
    <ConnectionProvider endpoint={DEFAULT_RPC_URL} config={config}>
      <WalletProvider wallets={wallets} autoConnect onError={onError}>
        <PredictSolIdentityProvider>{children}</PredictSolIdentityProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
