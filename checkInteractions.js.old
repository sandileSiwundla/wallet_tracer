// Replace your old checkScrollscanInteractions function with this:

const BLOCKSCOUT_API_KEY = process.env.SCROLLSCAN_API_KEY; // Keep same env var name
const BLOCKSCOUT_API_URL = "https://api.blockscout.com/v2";

async function checkScrollscanInteractions() {
  console.log("\n🔍 METHOD 2: Blockscout API...");
  console.log("================================");

  if (network !== "scroll") {
    console.log("ℹ️  Blockscout API only available for Scroll network. Skipping.");
    return [];
  }

  if (!BLOCKSCOUT_API_KEY || BLOCKSCOUT_API_KEY === "your_scrollscan_api_key_here") {
    console.log("❌ No API key set in .env. Skipping.");
    console.log("   Get a free key at: https://dev.blockscout.com");
    return [];
  }

  const walletAddresses = wallets.map((w) => w.address.toLowerCase());
  const interactions = [];
  const seenHashes = new Set();

  for (let i = 0; i < wallets.length; i++) {
    const address = wallets[i].address;
    console.log(
      `  Checking wallet ${i + 1}/${wallets.length}: ${address.substring(0, 12)}...`
    );

    try {
      // NEW BLOCKSCOUT API CALL
      const response = await axios.get(
        `${BLOCKSCOUT_API_URL}/addresses/${address}/transactions`,
        {
          params: {
            chain_id: 534351, // Scroll Sepolia chain ID
            apikey: BLOCKSCOUT_API_KEY,
            // Optional filters:
            // filter: "to_from" // Can be "to", "from", or "to_from"
          },
          timeout: 15000,
        }
      );

      if (response.data && Array.isArray(response.data.items)) {
        const txs = response.data.items;
        console.log(`    Got ${txs.length} total transactions`);

        for (const tx of txs) {
          if (seenHashes.has(tx.hash)) continue;

          const from = tx.from?.hash?.toLowerCase();
          const to = tx.to?.hash?.toLowerCase();

          if (
            from &&
            to &&
            walletAddresses.includes(from) &&
            walletAddresses.includes(to) &&
            from !== to
          ) {
            seenHashes.add(tx.hash);

            interactions.push({
              type: "ETH_TRANSFER",
              from: from,
              to: to,
              value: ethers.formatEther(tx.value || 0),
              hash: tx.hash,
              blockNumber: tx.block,
              timestamp: tx.timestamp,
              method: "blockscout-api",
            });
          }
        }
      }

      await sleep(250);
    } catch (err) {
      console.log(`    ⚠️  Error: ${err.message}`);
    }
  }

  console.log(`  Found ${interactions.length} wallet-to-wallet ETH transfers.`);
  return interactions;
}