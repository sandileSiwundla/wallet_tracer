require("dotenv").config();
const { ethers } = require("ethers");
const fs = require("fs");
const axios = require("axios");

const network = (process.env.NETWORK || "hardhat").toLowerCase();
const RPC_URL = process.env.SCROLL_RPC_URL || "https://sepolia-rpc.scroll.io";
const BLOCKSCOUT_API_KEY = process.env.BLOCKSCOUT_API_KEY;
const BLOCKSCOUT_API_URL = "https://api.blockscout.com/v2";

const provider = new ethers.JsonRpcProvider(RPC_URL);

let wallets;
try {
  wallets = JSON.parse(fs.readFileSync("./wallets.json"));
} catch (e) {
  console.error("❌ wallets.json not found. Run createWallets.js first.");
  process.exit(1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function checkBlockscoutInteractions() {
  console.log("\n🔍 Checking Blockscout API for interactions...");
  console.log("=============================================");

  if (network !== "scroll") {
    console.log("ℹ️  This method only works for Scroll network.");
    return [];
  }

  if (!BLOCKSCOUT_API_KEY || BLOCKSCOUT_API_KEY === "proapi_") {
    console.log("❌ No BLOCKSCOUT_API_KEY set in .env");
    return [];
  }

  const walletAddresses = wallets.map((w) => w.address.toLowerCase());
  const interactions = [];
  const seenHashes = new Set();

  for (let i = 0; i < wallets.length; i++) {
    const address = wallets[i].address;
    console.log(`\n  Checking wallet ${i + 1}/${wallets.length}: ${address.substring(0, 12)}...`);

    try {
      // Blockscout API call
      const response = await axios.get(
        `${BLOCKSCOUT_API_URL}/addresses/${address}/transactions`,
        {
          params: {
            chain_id: 534351, // Scroll Sepolia chain ID
            apikey: BLOCKSCOUT_API_KEY,
          },
          timeout: 15000,
        }
      );

      if (response.data && Array.isArray(response.data.items)) {
        const txs = response.data.items;
        console.log(`    Found ${txs.length} total transactions`);

        for (const tx of txs) {
          if (seenHashes.has(tx.hash)) continue;

          const from = tx.from?.hash?.toLowerCase();
          const to = tx.to?.hash?.toLowerCase();

          // Check if both sender and receiver are in our wallet list
          if (
            from &&
            to &&
            walletAddresses.includes(from) &&
            walletAddresses.includes(to) &&
            from !== to
          ) {
            seenHashes.add(tx.hash);
            
            const valueEth = ethers.formatEther(tx.value || 0);
            
            interactions.push({
              type: "ETH_TRANSFER",
              from: from,
              to: to,
              value: valueEth,
              hash: tx.hash,
              blockNumber: tx.block,
              timestamp: tx.timestamp,
              method: "blockscout-api",
            });
            
            console.log(`    ✅ Found: ${from.substring(0,10)}... → ${to.substring(0,10)}... (${valueEth} ETH)`);
          }
        }
      }
    } catch (err) {
      console.log(`    ⚠️  Error: ${err.message}`);
    }
    
    await sleep(250); // Rate limiting
  }

  console.log(`\n📊 Total interactions found: ${interactions.length}`);
  return interactions;
}

async function main() {
  console.log("\n🚀 WALLET INTERACTION ANALYZER (Blockscout API)");
  console.log("===============================================");
  console.log(`Network: ${network.toUpperCase()}`);
  console.log(`RPC URL: ${RPC_URL}`);
  console.log(`Wallets: ${wallets.length}`);

  // Test connection
  try {
    const blockNumber = await provider.getBlockNumber();
    console.log(`Connected ✅ (block: ${blockNumber})`);
  } catch (err) {
    console.error(`❌ Cannot connect to node: ${err.message}`);
    process.exit(1);
  }

  // Get interactions
  const interactions = await checkBlockscoutInteractions();

  // Save results
  if (interactions.length > 0) {
    const outputFile = "./interactions.json";
    fs.writeFileSync(outputFile, JSON.stringify(interactions, null, 2));
    console.log(`\n💾 Interactions saved to ${outputFile}`);
    
    // Display summary
    console.log("\n📋 INTERACTION SUMMARY:");
    console.log("=====================");
    interactions.forEach((tx, idx) => {
      const fromWallet = wallets.find(w => w.address.toLowerCase() === tx.from);
      const toWallet = wallets.find(w => w.address.toLowerCase() === tx.to);
      console.log(`${idx + 1}. Wallet ${fromWallet?.id} → Wallet ${toWallet?.id}: ${tx.value} ETH`);
      console.log(`   Hash: ${tx.hash.substring(0, 20)}...`);
    });
  } else {
    console.log("\n✅ No interactions found between your wallets.");
    console.log("\n💡 Tip: If wallets are funded, send some ETH between them first.");
  }
}

main().catch(console.error);
