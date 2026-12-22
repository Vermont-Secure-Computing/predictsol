import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import "./index.css";
import SolanaWalletProviders from "./wallet/SolanaWalletProviders";
import { SigningProvider } from "./wallet/SigningProvider";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <SolanaWalletProviders>
      <SigningProvider>
        <App />
      </SigningProvider>
    </SolanaWalletProviders>
  </React.StrictMode>
);
