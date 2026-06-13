// =============================================================
// checkBalances.js
//
// PURPOSE:
//   Reads wallets.json and checks the ETH (and optionally ERC20 token)
//   balance of each wallet on whichever network is configured.
//
//   Works for BOTH:
//     - Hardhat local node (http://127.0.0.1:8545)
//     - Scroll Sepolia testnet (https://sepolia-rpc.scroll.io)
//
// HOW TO RUN:
//   node checkBalances.js
// =============================================================

require("dotenv").config();
const { ethers } = require("ethers");
const fs = require("fs");

// -------------------------------------------------------
// NETWORK SELECTION
// The RPC URL is the "gateway" to the blockchain.
// JSON-RPC is the protocol Ethereum nodes speak over HTTP.
// ethers.JsonRpcProvider connects us to a node via this URL.
// -------------------------------------------------------
const network = (process.env.NETWORK || "hardhat").toLowerCase();
const RPC_URL =
  network === "scroll"
    ? process.env.SCROLL_RPC_URL || "https://sepolia-rpc.scroll.io"
    : process.env.HARDHAT_RPC_URL || "http://127.0.0.1:8545";

// JsonRpcProvider = a read-only connection to an Ethereum node.
// "Read-only" means we can query balances, blocks, etc.,
// but to SEND transactions we need a Wallet (which has the private key).
const provider = new ethers.JsonRpcProvider(RPC_URL);

// -------------------------------------------------------
// MINIMAL ERC20 ABI
// ABI = Application Binary Interface: the "menu" of a smart contract.
// It tells ethers.js which functions exist and their parameter types.
// We only need 3 functions from the ERC20 standard:
//   balanceOf(address) → returns token balance as a big integer
//   symbol()           → returns the ticker symbol e.g. "USDC"
//   decimals()         → returns how many decimal places (usually 18)
// -------------------------------------------------------
const ERC20_ABI = [
  "function balanceOf(address owner) view returns (uint256)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
];

// -------------------------------------------------------
// LOAD WALLETS
// wallets.json was created by createWallets.js
// -------------------------------------------------------
let wallets;
try {
  wallets = JSON.parse(fs.readFileSync("./wallets.json"));
} catch (e) {
  console.error("❌ wallets.json not found. Run createWallets.js first.");
  process.exit(1);
}

// -------------------------------------------------------
// MAIN FUNCTION
// -------------------------------------------------------
async function main() {
  console.log("\n💰 BALANCE CHECKER");
  console.log("==================");
  console.log(`Network:  ${network.toUpperCase()}`);
  console.log(`RPC URL:  ${RPC_URL}`);

  // Verify we can actually connect to the node
  try {
    const blockNumber = await provider.getBlockNumber();
    console.log(`Connected: ✅  (latest block #${blockNumber})`);
  } catch (err) {
    console.error(
      `\n❌ Cannot connect to ${RPC_URL}`
    );
    if (network === "hardhat") {
      console.error("   Is Hardhat running? Try: npx hardhat node");
    } else {
      console.error("   Check your internet connection and SCROLL_RPC_URL");
    }
    process.exit(1);
  }

  // -------------------------------------------------------
  // OPTIONAL: ERC20 TOKEN SETUP
  // If TOKEN_ADDRESS is set in .env, we create a Contract instance.
  // ethers.Contract takes an address, ABI, and provider/signer.
  // With just a provider (no private key), it's read-only.
  // -------------------------------------------------------
  const tokenAddress = process.env.TOKEN_ADDRESS;
  let tokenContract = null;
  let tokenSymbol = "";
  let tokenDecimals = 18; // Default; ERC20 standard uses 18

  if (tokenAddress && tokenAddress.trim() !== "") {
    try {
      tokenContract = new ethers.Contract(tokenAddress, ERC20_ABI, provider);
      // These are "view" functions - they read blockchain state without sending a tx
      tokenSymbol = await tokenContract.symbol();
      tokenDecimals = await tokenContract.decimals();
      console.log(`\nToken:    ${tokenSymbol} (${tokenDecimals} decimals) @ ${tokenAddress}`);
    } catch (err) {
      console.warn(`\n⚠️  Could not load token at ${tokenAddress}: ${err.message}`);
      tokenContract = null;
    }
  }

  // -------------------------------------------------------
  // CHECK EACH WALLET'S BALANCE
  // -------------------------------------------------------
  console.log("\n========================");
  console.log("WALLET BALANCES");
  console.log("========================\n");

  let totalEth = 0n; // BigInt - Ethereum uses 256-bit integers internally

  for (const w of wallets) {
    if (!w.address) continue;

    // provider.getBalance() calls the eth_getBalance JSON-RPC method.
    // Returns a BigInt in "wei" (the smallest ETH unit).
    // 1 ETH = 1,000,000,000,000,000,000 wei  (10^18 wei)
    const balanceWei = await provider.getBalance(w.address);

    // formatEther() divides by 10^18 to convert wei → ETH string
    const balanceEth = ethers.formatEther(balanceWei);

    totalEth += balanceWei;

    let line = `Wallet ${w.id} | ${w.address} | ${balanceEth} ETH`;

    // If token contract exists, also fetch token balance
    if (tokenContract) {
      const tokenBal = await tokenContract.balanceOf(w.address);
      // formatUnits() is like formatEther() but for any decimal count
      const tokenFormatted = ethers.formatUnits(tokenBal, tokenDecimals);
      line += ` | ${tokenFormatted} ${tokenSymbol}`;
    }

    console.log(line);
  }

  // -------------------------------------------------------
  // OPTIONAL: CONTRACT BALANCE
  // -------------------------------------------------------
  const contractAddress = process.env.CONTRACT_ADDRESS;
  if (contractAddress && contractAddress.trim() !== "") {
    console.log("\n========================");
    console.log("CONTRACT BALANCE");
    console.log("========================\n");

    const contractBal = await provider.getBalance(contractAddress);
    console.log(`Contract | ${contractAddress} | ${ethers.formatEther(contractBal)} ETH`);

    if (tokenContract) {
      const contractTokenBal = await tokenContract.balanceOf(contractAddress);
      console.log(
        `Contract token balance: ${ethers.formatUnits(contractTokenBal, tokenDecimals)} ${tokenSymbol}`
      );
    }

    totalEth += contractBal;
  }

  // -------------------------------------------------------
  // SUMMARY
  // -------------------------------------------------------
  console.log("\n========================");
  console.log("TOTAL ETH IN SYSTEM");
  console.log("========================\n");
  console.log(`TOTAL: ${ethers.formatEther(totalEth)} ETH`);
  console.log("\nDone ✅");
}

main().catch((err) => {
  console.error("❌ Error:", err.message);
  process.exit(1);
});