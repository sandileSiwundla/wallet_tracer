#!/usr/bin/env node

require("dotenv").config();
const { ethers } = require("ethers");
const axios = require("axios");
const fs = require("fs");
const readline = require("readline");

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const question = (q) => new Promise((res) => rl.question(q, res));

// ── Config ──────────────────────────────────────────────────────────────────
const RPC_URL       = process.env.ETH_RPC_URL     || "https://ethereum-rpc.publicnode.com";
const ETHERSCAN_KEY = process.env.ETHERSCAN_API_KEY || "";  // free key from etherscan.io
const ETHERSCAN_API = "https://api.etherscan.io/v2/api";
const CHAIN_ID      = 1; // 1=Ethereum, 137=Polygon, 56=BSC, 8453=Base, etc.

const provider = new ethers.JsonRpcProvider(RPC_URL);

const KNOWN_TOKENS = {
  ETH:  { address: null,                                         symbol: "ETH",  decimals: 18, isNative: true  },
  USDC: { address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", symbol: "USDC", decimals: 6,  isNative: false },
  USDT: { address: "0xdAC17F958D2ee523a2206206994597C13D831ec7", symbol: "USDT", decimals: 6,  isNative: false },
  DAI:  { address: "0x6B175474E89094C44Da98b954EedeAC495271d0F", symbol: "DAI",  decimals: 18, isNative: false },
  WETH: { address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", symbol: "WETH", decimals: 18, isNative: false },
};

// ── Etherscan helpers ────────────────────────────────────────────────────────

async function fetchAllPages(params) {
  const results = [];
  let page = 1;
  while (true) {
    const { data } = await axios.get(ETHERSCAN_API, {
      params: { ...params, page, offset: 200, chainid: CHAIN_ID, apikey: ETHERSCAN_KEY },
      timeout: 20000,
    });

    // Rate limit / error handling
    if (data.status === "0") {
      const msg = data.message || "";
      const result = data.result || "";
      // "No transactions found" is not an error
      if (result === "No transactions found" || msg === "No transactions found") break;
      // Hit rate limit without API key
      if (typeof result === "string" && result.includes("Max rate limit")) {
        console.log("\n  ⚠️  Etherscan rate limit hit. Waiting 6s...");
        await new Promise(r => setTimeout(r, 6000));
        continue; // retry same page
      }
      console.log(`  ⚠️  Etherscan: ${msg} — ${result}`);
      break;
    }

    const txs = Array.isArray(data.result) ? data.result : [];
    results.push(...txs);
    if (txs.length < 200) break; // last page
    page++;
    await new Promise(r => setTimeout(r, 250)); // gentle rate limiting
  }
  return results;
}

async function fetchNormalTxs(address, startBlock, endBlock) {
  return fetchAllPages({
    module: "account", action: "txlist",
    address, startblock: startBlock, endblock: endBlock, sort: "asc",
  });
}

async function fetchTokenTxs(address, contractAddress, startBlock, endBlock) {
  const params = {
    module: "account", action: "tokentx",
    address, startblock: startBlock, endblock: endBlock, sort: "asc",
  };
  if (contractAddress) params.contractaddress = contractAddress;
  return fetchAllPages(params);
}

// ── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  console.log("\n🚀 ETH WALLET INTERACTION ANALYZER (Ethereum Mainnet)");
  console.log("=======================================================");
  console.log(`RPC      : ${RPC_URL}`);
  console.log(`Explorer : Etherscan API v2  chainId=${CHAIN_ID}${ETHERSCAN_KEY ? " (authenticated)" : " (no API key — rate limited)"}\n`);

  if (!ETHERSCAN_KEY) {
    console.log("💡 Tip: Set ETHERSCAN_API_KEY in your .env for faster results.");
    console.log("   Free key at https://etherscan.io/myapikey\n");
  }

  // ── 1. Token ─────────────────────────────────────────────────────────────
  console.log("📊 Tokens:");
  const tokenList = Object.keys(KNOWN_TOKENS);
  tokenList.forEach((t, i) =>
    console.log(`  ${i + 1}. ${t}${KNOWN_TOKENS[t].isNative ? " (Native ETH)" : " (ERC-20)"}`)
  );
  console.log(`  ${tokenList.length + 1}. Custom token address\n`);

  const tokenChoice = await question(`Select token (1-${tokenList.length + 1}): `);
  let selectedToken;

  if (parseInt(tokenChoice) === tokenList.length + 1) {
    const addr = await question("Token contract address: ");
    const sym  = await question("Token symbol: ");
    const dec  = await question("Decimals: ");
    selectedToken = { address: addr.trim(), symbol: sym.trim(), decimals: parseInt(dec), isNative: false };
  } else {
    selectedToken = KNOWN_TOKENS[tokenList[parseInt(tokenChoice) - 1]];
  }
  console.log(`\n✅ Token: ${selectedToken.symbol}\n`);

  // ── 2. Wallets ────────────────────────────────────────────────────────────
  console.log("📝 Enter wallet addresses (empty line to finish):");
  const walletAddresses = [];
  let n = 1;
  while (true) {
    const raw = (await question(`Wallet ${n}: `)).trim();
    if (!raw) break;
    if (/^0x[a-fA-F0-9]{40}$/.test(raw)) {
      walletAddresses.push(raw.toLowerCase());
      n++;
    } else {
      console.log("   ⚠️  Invalid — must be 0x + 40 hex chars.");
    }
  }

  if (walletAddresses.length < 2) {
    console.log("\n❌ Need at least 2 addresses. Exiting.");
    rl.close();
    return;
  }
  console.log(`\n✅ ${walletAddresses.length} wallets loaded.\n`);

  // ── 3. Block range ────────────────────────────────────────────────────────
  const currentBlock = await provider.getBlockNumber();
  console.log(`📦 Current block: ${currentBlock.toLocaleString()}\n`);
  console.log("📅 Block range:");
  console.log("  1. Last 10 000 blocks   (~1.5 days)");
  console.log("  2. Last 100 000 blocks  (~2 weeks)");
  console.log("  3. Last 1 000 000 blocks (~4 months)");
  console.log("  4. Custom range");
  console.log("  5. All time (from genesis — slow without API key)\n");

  const rangeChoice = await question("Select (1-5): ");
  let startBlock, endBlock = currentBlock;

  switch (rangeChoice.trim()) {
    case "1": startBlock = currentBlock - 10_000;    break;
    case "2": startBlock = currentBlock - 100_000;   break;
    case "3": startBlock = currentBlock - 1_000_000; break;
    case "4":
      startBlock = parseInt(await question("Start block: "));
      endBlock   = parseInt(await question("End block  : "));
      break;
    default: startBlock = 0;
  }
  console.log(`\n🔎 Scanning blocks ${startBlock.toLocaleString()} → ${endBlock.toLocaleString()} (${(endBlock - startBlock).toLocaleString()} blocks)\n`);

  // ── 4. Balances ───────────────────────────────────────────────────────────
  console.log("💰 Current balances:");
  const tokenABI = ["function balanceOf(address) view returns (uint256)"];

  for (const addr of walletAddresses) {
    try {
      let display;
      if (selectedToken.isNative) {
        const bal = await provider.getBalance(addr);
        display = `${parseFloat(ethers.formatEther(bal)).toFixed(6)} ETH`;
      } else {
        const contract = new ethers.Contract(selectedToken.address, tokenABI, provider);
        const bal = await contract.balanceOf(addr);
        display = `${parseFloat(ethers.formatUnits(bal, selectedToken.decimals)).toFixed(4)} ${selectedToken.symbol}`;
      }
      console.log(`  ${addr.slice(0, 20)}…  ${display}`);
    } catch {
      console.log(`  ${addr.slice(0, 20)}…  (unavailable)`);
    }
  }

  // ── 5. Fetch & cross-reference ────────────────────────────────────────────
  console.log("\n🔍 Fetching transaction history from Etherscan…\n");
  const addressSet = new Set(walletAddresses);
  const interactions = [];
  const seen = new Set();

  // Collect all txs per wallet, then cross-reference
  const allTxsByWallet = {};
  for (const addr of walletAddresses) {
    process.stdout.write(`  ${addr.slice(0, 20)}… `);
    try {
      const txs = selectedToken.isNative
        ? await fetchNormalTxs(addr, startBlock, endBlock)
        : await fetchTokenTxs(addr, selectedToken.address, startBlock, endBlock);

      allTxsByWallet[addr] = txs;
      console.log(`${txs.length} transactions fetched`);
    } catch (err) {
      console.log(`ERROR: ${err.message.slice(0, 80)}`);
      allTxsByWallet[addr] = [];
    }
  }

  // Cross-reference: keep only txs where both from AND to are in our set
  console.log("\n🔗 Cross-referencing…");
  for (const [walletAddr, txs] of Object.entries(allTxsByWallet)) {
    for (const tx of txs) {
      const from = (tx.from || "").toLowerCase();
      const to   = (tx.to   || "").toLowerCase();

      if (!addressSet.has(from) || !addressSet.has(to) || from === to) continue;

      const key = tx.hash + from + to;
      if (seen.has(key)) continue;
      seen.add(key);

      const rawValue = tx.value || "0";
      const amount   = parseFloat(ethers.formatUnits(BigInt(rawValue), selectedToken.decimals));
      const ts       = tx.timeStamp
        ? new Date(parseInt(tx.timeStamp) * 1000).toISOString()
        : "unknown";
      const isError  = tx.isError === "1";

      interactions.push({ from, to, amount, symbol: selectedToken.symbol,
        hash: tx.hash, blockNumber: parseInt(tx.blockNumber),
        timestamp: ts, isError,
        type: selectedToken.isNative ? "ETH_TRANSFER" : "TOKEN_TRANSFER" });
    }
  }

  // ── 6. Display ────────────────────────────────────────────────────────────
  console.log("\n" + "=".repeat(65));
  console.log("📊 RESULTS");
  console.log("=".repeat(65));

  // Separate successful from failed
  const successful = interactions.filter(tx => !tx.isError);
  const failed     = interactions.filter(tx =>  tx.isError);

  if (interactions.length === 0) {
    console.log("\n✅ No interactions found between these wallets in the given range.\n");
    console.log("Suggestions:");
    console.log("  • Try a wider block range (option 3 or 5)");
    console.log("  • Verify the addresses are correct for Ethereum mainnet");
    console.log(`  • Check manually: https://etherscan.io/address/${walletAddresses[0]}`);
  } else {
    console.log(`\nFound ${interactions.length} interaction(s) — ${successful.length} successful, ${failed.length} failed/reverted\n`);

    // Group by pair
    const pairMap = new Map();
    for (const tx of successful) {
      const key = `${tx.from}→${tx.to}`;
      if (!pairMap.has(key)) pairMap.set(key, { from: tx.from, to: tx.to, total: 0, count: 0, txs: [] });
      const p = pairMap.get(key);
      p.total += tx.amount;
      p.count++;
      p.txs.push(tx);
    }

    for (const [, pair] of pairMap) {
      const wi = walletAddresses.indexOf(pair.from) + 1;
      const wj = walletAddresses.indexOf(pair.to)   + 1;
      console.log(`💰 Wallet ${wi} → Wallet ${wj}`);
      console.log(`   Total        : ${pair.total.toFixed(6)} ${selectedToken.symbol}`);
      console.log(`   Transactions : ${pair.count}`);
      console.log(`   First        : ${pair.txs[0].timestamp.slice(0, 10)}  block ${pair.txs[0].blockNumber}`);
      console.log(`   Latest       : ${pair.txs.at(-1).timestamp.slice(0, 10)}  block ${pair.txs.at(-1).blockNumber}`);
      console.log(`   Latest hash  : https://etherscan.io/tx/${pair.txs.at(-1).hash}`);
      console.log();
    }

    // Save
    const output = {
      timestamp: new Date().toISOString(),
      network: "ethereum-mainnet",
      token: selectedToken,
      wallets: walletAddresses.map((a, i) => ({ id: i + 1, address: a })),
      scannedBlocks: { start: startBlock, end: endBlock },
      interactions,
      summary: Object.fromEntries(pairMap),
    };
    fs.writeFileSync("./interactions_results.json", JSON.stringify(output, null, 2));
    console.log("💾 Saved → interactions_results.json");
  }

  // ── 7. Matrix ─────────────────────────────────────────────────────────────
  console.log("\n📈 INTERACTION MATRIX (successful txs only)");
  console.log("=".repeat(65));
  console.log("     " + walletAddresses.map((_, i) => `  W${i + 1}  `).join(""));

  for (let i = 0; i < walletAddresses.length; i++) {
    let row = `W${i + 1} → `;
    for (let j = 0; j < walletAddresses.length; j++) {
      if (i === j) { row += "  -   "; continue; }
      const hit = successful.some(tx =>
        tx.from === walletAddresses[i] && tx.to === walletAddresses[j]);
      row += hit ? "  ✓   " : "  ·   ";
    }
    console.log(row);
  }

  rl.close();
}

process.on("SIGINT", () => { console.log("\n👋 Bye!"); rl.close(); process.exit(0); });
main().catch(console.error);