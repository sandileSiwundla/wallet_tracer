// =============================================================
// createWallets.js
//
// PURPOSE:
//   Creates 5 Ethereum wallet keypairs and saves them to wallets.json.
//   For Hardhat: we ALSO pull the pre-funded accounts Hardhat gives us,
//   so you don't have to manually fund anything.
//   For Scroll Testnet: we generate fresh wallets; you must fund them
//   from the Scroll faucet before sending transactions.
//
// HOW TO RUN:
//   node createWallets.js
// =============================================================

require("dotenv").config();
const { ethers } = require("ethers");
const fs = require("fs");

// -------------------------------------------------------
// HARDHAT'S DEFAULT FUNDED ACCOUNTS
// When you run `npx hardhat node`, it creates 20 accounts
// from a fixed mnemonic. These are ALWAYS the same accounts
// and each starts with 10,000 ETH on the local network.
// We use the first 5 here as a convenient shortcut.
// -------------------------------------------------------
const HARDHAT_MNEMONIC =
  "test test test test test test test test test test test junk";

// How many wallets to create/load
const NUM_WALLETS = 5;

// -------------------------------------------------------
// MAIN FUNCTION
// Decides which mode we are in based on NETWORK env var,
// then creates or loads wallets accordingly.
// -------------------------------------------------------
async function main() {
  const network = (process.env.NETWORK || "hardhat").toLowerCase();
  console.log(`\n🔧 Network mode: ${network.toUpperCase()}\n`);

  let wallets = [];

  if (network === "hardhat") {
    // -------------------------------------------------------
    // HARDHAT MODE
    // Derive the first NUM_WALLETS accounts from the standard
    // Hardhat mnemonic. These are HD (Hierarchical Deterministic)
    // wallets - one seed phrase generates many addresses.
    //
    // Path: m/44'/60'/0'/0/N  (Ethereum BIP-44 derivation path)
    //   44'  = purpose (BIP-44)
    //   60'  = coin type (Ethereum)
    //   0'   = account index
    //   0    = change (external chain)
    //   N    = address index (0,1,2,3,4...)
    // -------------------------------------------------------
    console.log("Loading Hardhat pre-funded accounts from default mnemonic...");
    console.log(
      "These accounts automatically have 10,000 ETH on the local node.\n"
    );

    for (let i = 0; i < NUM_WALLETS; i++) {
      // ethers.HDNodeWallet.fromMnemonic derives a child key at a given path
      const path = `m/44'/60'/0'/0/${i}`;
      const wallet = ethers.HDNodeWallet.fromMnemonic(
        ethers.Mnemonic.fromPhrase(HARDHAT_MNEMONIC),
        path
      );

      wallets.push({
        id: i + 1,
        network: "hardhat",
        address: wallet.address,         // The public Ethereum address (0x...)
        privateKey: wallet.privateKey,   // 32-byte hex string - signs transactions
        mnemonic: HARDHAT_MNEMONIC,      // The seed phrase (same for all Hardhat accounts)
        derivationPath: path,            // How this specific key was derived
        funded: true,                    // Hardhat auto-funds these with 10,000 ETH
      });

      console.log(`Wallet ${i + 1}:`);
      console.log(`  Address:    ${wallet.address}`);
      console.log(`  Private Key: ${wallet.privateKey}`);
      console.log(`  Path:        ${path}`);
      console.log("---");
    }
  } else if (network === "scroll") {
    // -------------------------------------------------------
    // SCROLL TESTNET MODE
    // Generate completely random wallets. Each call to
    // createRandom() uses cryptographically secure randomness
    // (from your OS entropy pool), so these are unique every run.
    //
    // IMPORTANT: You must manually fund these wallets from:
    //   https://sepolia.scrollscan.com/faucet
    // before they can send any transactions.
    // -------------------------------------------------------
    console.log("Generating fresh random wallets for Scroll Sepolia testnet...");
    console.log(
      "⚠️  You must fund these wallets from the Scroll faucet before use!\n"
    );
    console.log(
      "Faucet URL: https://sepolia.scrollscan.com/faucet\n"
    );

    for (let i = 0; i < NUM_WALLETS; i++) {
      // createRandom() generates: private key → public key → address
      // The mnemonic is a human-readable encoding of the private key
      const wallet = ethers.Wallet.createRandom();

      wallets.push({
        id: i + 1,
        network: "scroll-sepolia",
        address: wallet.address,
        privateKey: wallet.privateKey,
        mnemonic: wallet.mnemonic?.phrase || "N/A",
        funded: false, // Must be funded manually from faucet
      });

      console.log(`Wallet ${i + 1}:`);
      console.log(`  Address:    ${wallet.address}`);
      console.log(`  Private Key: ${wallet.privateKey}`);
      console.log(`  Mnemonic:   ${wallet.mnemonic?.phrase || "N/A"}`);
      console.log("---");
    }
  } else {
    console.error(`❌ Unknown network: "${network}". Use "hardhat" or "scroll".`);
    process.exit(1);
  }

  // -------------------------------------------------------
  // SAVE TO wallets.json
  // This file is read by checkBalances.js and checkInteractions.js.
  // ⚠️  SECURITY WARNING: This file contains private keys!
  //     NEVER commit it to git. Add wallets.json to .gitignore.
  //     For production, use a hardware wallet or key management system.
  // -------------------------------------------------------
  fs.writeFileSync("./wallets.json", JSON.stringify(wallets, null, 2));

  console.log(`\n✅ Created ${NUM_WALLETS} wallets → saved to wallets.json`);
  console.log("\n⚠️  SECURITY: Never share your private keys or commit wallets.json to git!");

  if (network === "scroll") {
    console.log("\n📋 NEXT STEPS for Scroll Testnet:");
    console.log("  1. Copy each wallet address above");
    console.log("  2. Visit https://sepolia.scrollscan.com/faucet");
    console.log("  3. Request test ETH for each address");
    console.log("  4. Wait for confirmations (~30 seconds each)");
    console.log("  5. Run: node checkBalances.js  to verify funding");
  } else {
    console.log("\n📋 NEXT STEPS for Hardhat:");
    console.log("  1. In a separate terminal: npx hardhat node");
    console.log("  2. Run: node checkBalances.js");
    console.log("  3. Run: node checkInteractions.js");
  }
}

main().catch((err) => {
  console.error("❌ Error:", err.message);
  process.exit(1);
});