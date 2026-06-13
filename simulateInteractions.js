// checkInteractions.js
require("dotenv").config();
const { ethers } = require("ethers");
const fs = require("fs");

// -----------------------------
// CONFIG
// -----------------------------
const RPC_URL = process.env.RPC_URL;
const PROVIDER = new ethers.JsonRpcProvider(RPC_URL);

// Load wallets
const wallets = JSON.parse(fs.readFileSync("./wallets.json"));

// Helper to sleep between API calls (rate limiting)
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// -----------------------------
// METHOD 1: Check on-chain transactions (requires archive node or block range)
// -----------------------------
async function checkOnChainInteractions(startBlock = 0, endBlock = "latest") {
    console.log("\n🔍 METHOD 1: Checking on-chain transactions...");
    console.log("================================================");
    
    const walletAddresses = wallets.map(w => w.address.toLowerCase());
    const interactions = [];
    
    if (endBlock === "latest") {
        endBlock = await PROVIDER.getBlockNumber();
    }
    
    console.log(`Checking blocks ${startBlock} to ${endBlock} (${endBlock - startBlock} blocks)`);
    console.log("⚠️ This may take a while. Consider using a smaller block range.\n");
    
    // For each wallet, check transactions
    for (let i = 0; i < walletAddresses.length; i++) {
        const address = walletAddresses[i];
        console.log(`Checking wallet ${i + 1}/${walletAddresses.length}: ${address.substring(0, 10)}...`);
        
        try {
            // Get transaction history (requires archive node for full history)
            // Note: This is simplified - for full history you'd need an archive node or block explorer API
            const history = await PROVIDER.getHistory(address, startBlock, endBlock);
            
            for (const tx of history) {
                // Check if transaction involves another wallet in our list
                const to = tx.to?.toLowerCase();
                const from = tx.from?.toLowerCase();
                
                if (walletAddresses.includes(to) && to !== address) {
                    interactions.push({
                        type: "SENT",
                        from: address,
                        to: to,
                        value: ethers.formatEther(tx.value || 0),
                        hash: tx.hash,
                        blockNumber: tx.blockNumber,
                        timestamp: tx.timestamp
                    });
                }
                
                if (walletAddresses.includes(from) && from !== address) {
                    interactions.push({
                        type: "RECEIVED",
                        from: from,
                        to: address,
                        value: ethers.formatEther(tx.value || 0),
                        hash: tx.hash,
                        blockNumber: tx.blockNumber,
                        timestamp: tx.timestamp
                    });
                }
            }
            
            await sleep(100); // Rate limiting
        } catch (error) {
            console.log(`  Error: ${error.message}`);
        }
    }
    
    return interactions;
}

// -----------------------------
// METHOD 2: Using Etherscan API (if available)
// -----------------------------
// 
async function checkEtherscanInteractions(apiKey) {
    console.log("\n🔍 METHOD 2: Checking via Etherscan API...");
    console.log("============================================");
    
    if (!apiKey) {
        console.log("❌ No Etherscan API key provided. Skipping this method.");
        console.log("Get a free API key from https://etherscan.io/myapikey");
        return [];
    }
    
    const axios = require('axios');
    const walletAddresses = wallets.map(w => w.address);
    const interactions = [];
    
    for (let i = 0; i < walletAddresses.length; i++) {
        const address = walletAddresses[i];
        console.log(`Checking wallet ${i + 1}/${walletAddresses.length}: ${address.substring(0, 10)}...`);
        
        try {
            // Get normal transactions
            const url = 'https://api.etherscan.io/api?module=account&action=txlist&address=${address}&startblock=0&endblock=99999999&sort=asc&apikey=${apiKey}';
            const response = await axios.get(url);
            
            if (response.data.status === "1" && response.data.result) {
                for (const tx of response.data.result) {
                    const to = tx.to?.toLowerCase();
                    const from = tx.from?.toLowerCase();
                    
                    // Check if transaction involves any other wallet in our list
                    for (const otherAddress of walletAddresses) {
                        const otherAddrLower = otherAddress.toLowerCase();
                        
                        if (to === otherAddrLower && from === address.toLowerCase()) {
                            interactions.push({
                                type: "SENT",
                                from: address,
                                to: otherAddress,
                                value: ethers.formatEther(tx.value),
                                hash: tx.hash,
                                blockNumber: parseInt(tx.blockNumber),
                                timestamp: new Date(parseInt(tx.timeStamp) * 1000),
                                gasUsed: tx.gasUsed,
                                gasPrice: tx.gasPrice
                            });
                        }
                        
                        if (from === otherAddrLower && to === address.toLowerCase()) {
                            interactions.push({
                                type: "RECEIVED",
                                from: otherAddress,
                                to: address,
                                value: ethers.formatEther(tx.value),
                                hash: tx.hash,
                                blockNumber: parseInt(tx.blockNumber),
                                timestamp: new Date(parseInt(tx.timeStamp) * 1000),
                                gasUsed: tx.gasUsed,
                                gasPrice: tx.gasPrice
                            });
                        }
                    }
                }
            }
            
            await sleep(200); // Rate limiting (5 requests/sec max with free API key)
        } catch (error) {
            console.log(`  Error: ${error.message}`);
        }
    }
    
    return interactions;
}
// -----------------------------
// METHOD 3: Check token transfers (ERC20)
// -----------------------------
async function checkTokenTransfers(tokenAddress, startBlock = 0, endBlock = "latest") {
    console.log("\n🔍 METHOD 3: Checking ERC20 token transfers...");
    console.log("==============================================");
    
    if (!tokenAddress) {
        console.log("❌ No token address provided. Skipping this method.");
        return [];
    }
    
    const tokenABI = [
        "event Transfer(address indexed from, address indexed to, uint256 value)",
        "function decimals() view returns (uint8)",
        "function symbol() view returns (string)"
    ];
    
    const token = new ethers.Contract(tokenAddress, tokenABI, PROVIDER);
    const walletAddresses = wallets.map(w => w.address.toLowerCase());
    const interactions = [];
    
    try {
        const symbol = await token.symbol();
        const decimals = await token.decimals();
        console.log(`Token: ${symbol} (${decimals} decimals)`);
        
        if (endBlock === "latest") {
            endBlock = await PROVIDER.getBlockNumber();
        }
        
        console.log(`Checking blocks ${startBlock} to ${endBlock}\n`);
        
        // For each wallet, query Transfer events
        for (const address of walletAddresses) {
            console.log(`Checking transfers for ${address.substring(0, 10)}...`);
            
            // Get transfers where this address is sender
            const sentFilter = token.filters.Transfer(address, null);
            const sentEvents = await token.queryFilter(sentFilter, startBlock, endBlock);
            
            // Get transfers where this address is receiver
            const receivedFilter = token.filters.Transfer(null, address);
            const receivedEvents = await token.queryFilter(receivedFilter, startBlock, endBlock);
            
            // Process sent events
            for (const event of sentEvents) {
                const to = event.args?.to?.toLowerCase();
                if (walletAddresses.includes(to) && to !== address) {
                    interactions.push({
                        type: "TOKEN_SENT",
                        from: address,
                        to: to,
                        amount: ethers.formatUnits(event.args?.value || 0, decimals),
                        symbol: symbol,
                        hash: event.transactionHash,
                        blockNumber: event.blockNumber
                    });
                }
            }
            
            // Process received events
            for (const event of receivedEvents) {
                const from = event.args?.from?.toLowerCase();
                if (walletAddresses.includes(from) && from !== address) {
                    interactions.push({
                        type: "TOKEN_RECEIVED",
                        from: from,
                        to: address,
                        amount: ethers.formatUnits(event.args?.value || 0, decimals),
                        symbol: symbol,
                        hash: event.transactionHash,
                        blockNumber: event.blockNumber
                    });
                }
            }
            
            await sleep(100);
        }
    } catch (error) {
        console.log(`Error querying token transfers: ${error.message}`);
    }
    
    return interactions;
}
 // -----------------------------
// DISPLAY RESULTS
// -----------------------------
function displayResults(interactions) {
    console.log("\n\n📊 INTERACTION RESULTS");
    console.log("=====================");
    
    if (interactions.length === 0) {
        console.log("✅ No interactions found between your wallets.");
        return;
    }
    
    console.log(`Found ${interactions.length} interactions:\n`);
    
    // Group by interaction type
    const byType = {};
    interactions.forEach(i => {
        if (!byType[i.type]) byType[i.type] = [];
        byType[i.type].push(i);
    });
    
    // Display each type
    for (const [type, txs] of Object.entries(byType)) {
        console.log(`\n${type} (${txs.length} transactions):`);
        console.log("-".repeat(50));
        
        txs.forEach((tx, idx) => {
            console.log(`${idx + 1}. From: ${tx.from.substring(0, 10)}... → To: ${tx.to.substring(0, 10)}...`);
            if (tx.value) console.log(`   Value: ${tx.value} ETH`);
            if (tx.amount) console.log(`   Amount: ${tx.amount} ${tx.symbol || ''}`);
            console.log(`   Hash: ${tx.hash}`);
            if (tx.timestamp) console.log(`   Time: ${tx.timestamp}`);
            console.log("");
        });
    }
    
    // Create summary
    console.log("\n📈 SUMMARY");
    console.log("=========");
    const walletSummary = {};
    
    interactions.forEach(tx => {
        if (!walletSummary[tx.from]) walletSummary[tx.from] = { sent: 0, received: 0 };
        if (!walletSummary[tx.to]) walletSummary[tx.to] = { sent: 0, received: 0 };
        
        walletSummary[tx.from].sent++;
        walletSummary[tx.to].received++;
    });
    
    for (const [address, stats] of Object.entries(walletSummary)) {
        console.log(`${address.substring(0, 15)}...: ${stats.sent} sent, ${stats.received} received`);
    }
}
// simulateInteractions.js
require("dotenv").config();
const { ethers } = require("ethers");
const fs = require("fs");
const axios = require("axios");

const RPC_URL = process.env.RPC_URL;
const provider = new ethers.JsonRpcProvider(RPC_URL);
const wallets = JSON.parse(fs.readFileSync("./wallets.json"));

// Make sure we have at least 5 wallets
if (wallets.length < 5) {
    console.error("❌ Need at least 5 wallets. Run createWallets.js first.");
    process.exit(1);
}

// Function to simulate sending ETH between wallets
async function sendETH(fromWallet, toAddress, amountETH) {
    try {
        const wallet = new ethers.Wallet(fromWallet.privateKey, provider);
        const amount = ethers.parseEther(amountETH.toString());
        
        const tx = await wallet.sendTransaction({
            to: toAddress,
            value: amount
        });
        
        console.log(`  Transaction sent: ${tx.hash}`);
        await tx.wait();
        console.log(`  ✓ Confirmed!`);
        
        return tx.hash;
    } catch (error) {
        console.log(`  ✗ Failed: ${error.message}`);
        return null;
    }
}

// Function to check real interactions using Etherscan
async function checkInteractionsWithEtherscan() {
    const ETHERSCAN_API_KEY = process.env.ETHERSCAN_API_KEY;
    if (!ETHERSCAN_API_KEY) {
        console.log("⚠️  No Etherscan API key found. Please add ETHERSCAN_API_KEY to .env file");
        return [];
    }
    
    const walletAddresses = wallets.map(w => w.address);
    const interactions = [];
    
    console.log("\n🔍 Checking real interactions on Etherscan...");
    
    for (let i = 0; i < walletAddresses.length; i++) {
        const address = walletAddresses[i];
        
        try {
            const url = 'https://api.etherscan.io/api?module=account&action=txlist&address=${address}&sort=asc&apikey=${ETHERSCAN_API_KEY}';
            const response = await axios.get(url);
            
            if (response.data.status === "1") {
                const txs = response.data.result;
                
                for (const tx of txs) {
                    const from = tx.from.toLowerCase();
                    const to = tx.to?.toLowerCase();
                    
                    // Check if transaction is between our wallets
                    if (walletAddresses.includes(to) && walletAddresses.includes(from) && from !== to) {
                        interactions.push({
                            from: from,
                            to: to,
                            value: ethers.formatEther(tx.value),
                            hash: tx.hash,
                            blockNumber: parseInt(tx.blockNumber),
                            timestamp: new Date(parseInt(tx.timeStamp) * 1000)
                        });
                    }
                }
            }
            
            await new Promise(resolve => setTimeout(resolve, 200));
        } catch (error) {
            console.log(`  Error checking ${address}: ${error.message}`);
        }
    }
    
    return interactions;
}

// Function to build and display interaction chains
function buildInteractionChains(interactions) {
    const graph = {};
    
    // Build graph of interactions
    interactions.forEach(interaction => {
        if (!graph[interaction.from]) graph[interaction.from] = [];
        graph[interaction.from].push({
            to: interaction.to,
            value: interaction.value,
            hash: interaction.hash
        });
    });
    
    return graph;
}
// Function to find paths between wallets (up to level 5)
function findAllPaths(graph, start, end, maxDepth = 5) {
    const paths = [];
    
    function dfs(current, target, path, depth, visited) {
        if (depth > maxDepth) return;
        if (current === target && path.length > 0) {
            paths.push([...path]);
            return;
        }
        
        const neighbors = graph[current] || [];
        for (const neighbor of neighbors) {
            if (!visited.has(neighbor.to)) {
                visited.add(neighbor.to);
                path.push({
                    from: current,
                    to: neighbor.to,
                    value: neighbor.value,
                    hash: neighbor.hash
                });
                dfs(neighbor.to, target, path, depth + 1, visited);
                path.pop();
                visited.delete(neighbor.to);
            }
        }
    }
    
    const visited = new Set();
    visited.add(start);
    dfs(start, end, [], 0, visited);
    
    return paths;
}
// Main function to create and display interaction chains
async function main() {
    console.log("🚀 INTERACTION CHAIN ANALYZER");
    console.log("=============================\n");
    
    const wallet1 = wallets[0];
    const wallet2 = wallets[1];
    const wallet3 = wallets[2];
    const wallet4 = wallets[3];
    const wallet5 = wallets[4];
    
    console.log("📋 Wallet Addresses:");
    console.log(`Wallet 1 (Source): ${wallet1.address}`);
    console.log(`Wallet 2: ${wallet2.address}`);
    console.log(`Wallet 3: ${wallet3.address}`);
    console.log(`Wallet 4: ${wallet4.address}`);
    console.log(`Wallet 5: ${wallet5.address}\n`);
    
    // Check for existing interactions
    console.log("🔍 Checking for existing on-chain interactions...");
    let existingInteractions = await checkInteractionsWithEtherscan();
    
    let graph = buildInteractionChains(existingInteractions);
    
    // If no interactions found or we want to create demo interactions
    if (existingInteractions.length === 0) {
        console.log("\n⚠️  No existing interactions found.");
        console.log("💡 To demonstrate interaction chains, you have two options:\n");
        console.log("OPTION 1: Send test transactions (requires ETH in wallets)");
        console.log("OPTION 2: View simulated interaction paths (offline)\n");
        
        console.log("📊 SIMULATED INTERACTION PATHS (Level 1-5):");
        console.log("===========================================\n");
        
        // Create simulated interactions for demonstration
        const simulatedInteractions = [
            // Level 1: Direct interactions
            { from: wallet1.address, to: wallet2.address, value: "0.01", level: 1 },
            { from: wallet2.address, to: wallet3.address, value: "0.005", level: 1 },
            { from: wallet3.address, to: wallet4.address, value: "0.002", level: 1 },
            
            // Level 2: 2-step paths
            { from: wallet1.address, to: wallet2.address, value: "0.01", level: 2 },
            { from: wallet2.address, to: wallet4.address, value: "0.003", level: 2 },
            
            // Level 3: 3-step paths
            { from: wallet1.address, to: wallet3.address, value: "0.007", level: 3 },
            { from: wallet1.address, to: wallet2.address, value: "0.01", level: 3 },
            { from: wallet2.address, to: wallet4.address, value: "0.003", level: 3 },
            
            // Level 4: 4-step paths (Wallet 1 -> 2 -> 3 -> 4)
            { from: wallet1.address, to: wallet2.address, value: "0.015", level: 4 },
            { from: wallet2.address, to: wallet3.address, value: "0.01", level: 4 },
            { from: wallet3.address, to: wallet4.address, value: "0.005", level: 4 },
            
            // Level 5: Complex paths (Wallet 1 -> 3 -> 5 -> 2 -> 4)
            { from: wallet1.address, to: wallet3.address, value: "0.02", level: 5 },
            { from: wallet3.address, to: wallet5.address, value: "0.015", level: 5 },
            { from: wallet5.address, to: wallet2.address, value: "0.01", level: 5 },
            { from: wallet2.address, to: wallet4.address, value: "0.005", level: 5 }
        ];
        
        // Build graph from simulated interactions
        const simGraph = {};
        simulatedInteractions.forEach(inter => {
            if (!simGraph[inter.from]) simGraph[inter.from] = [];
            simGraph[inter.from].push({
                to: inter.to,
                value: inter.value,
                level: inter.level
            });
        });
        
        // Display all paths from Wallet 1 to others
        console.log("\n📈 INTERACTION PATHS FROM WALLET 1:");
        console.log("==================================\n");
        
        const targets = [wallet2.address, wallet3.address, wallet4.address, wallet5.address];
        
        for (const target of targets) {
            const paths = findAllPaths(simGraph, wallet1.address, target, 5);
            
            if (paths.length > 0) {
        console.log(`\n🔗 Paths from Wallet 1 → ${target.substring(0, 10)}...:`);
                paths.forEach((path, idx) => {
                    if (idx < 5) { // Show first 5 paths
                        console.log(`\n  Path ${idx + 1} (${path.length} steps):`);
                        let arrow = "";
                        path.forEach((step, stepIdx) => {
                            console.log(`    ${stepIdx + 1}. ${step.from.substring(0, 10)}... → ${step.to.substring(0, 10)}... (${step.value} ETH)`);
                            if (stepIdx < path.length - 1) console.log(`       ↓`);
                        });
                        console.log(`    ✅ Reached target: ${target.substring(0, 10)}...`);
                    }
                });
            }
        }
        
        // Show specific chain: 1 -> 2 -> 4 -> 3
        console.log("\n\n🎯 SPECIFIC INTERACTION CHAIN: 1 → 2 → 4 → 3");
        console.log("===========================================\n");
        
        const chainPath = [
            { from: wallet1.address, to: wallet2.address, value: "0.01" },
            { from: wallet2.address, to: wallet4.address, value: "0.005" },
            { from: wallet4.address, to: wallet3.address, value: "0.002" }
        ];
        
        console.log("Complete Transaction Chain:\n");
        
        let currentWallet = "Wallet 1";
        let totalETH = 0;
        
        chainPath.forEach((step, idx) => {
            const fromWallet = idx === 0 ? "Wallet 1" : idx === 1 ? "Wallet 2" : "Wallet 4";
            const toWallet = idx === 0 ? "Wallet 2" : idx === 1 ? "Wallet 4" : "Wallet 3";
            
            console.log(`${idx + 1}. ${fromWallet} (${step.from.substring(0, 10)}...) sends ${step.value} ETH → ${toWallet} (${step.to.substring(0, 10)}...)`);
            totalETH += parseFloat(step.value);
            if (idx < chainPath.length - 1) console.log(`   ↓`);
        });
        
        console.log(`\n📊 Summary:`);
        console.log(`   • Total ETH transferred: ${totalETH} ETH`);
        console.log(`   • Number of transactions: ${chainPath.length}`);
        console.log(`   • Chain length: ${chainPath.length} steps`);
        console.log(`   • Wallet 1 successfully interacted with Wallet 2, Wallet 4, and Wallet 3`);
        console.log(`   • Wallet 1 → Wallet 2 (direct)`);
        console.log(`   • Wallet 1 → Wallet 4 (via Wallet 2)`);
        console.log(`   • Wallet 1 → Wallet 3 (via Wallet 2 → Wallet 4)`);
        
    } else {
        // Display real interactions found
        console.log(`\n✅ Found ${existingInteractions.length} real interactions!\n`);
        
        console.log("📊 INTERACTION MATRIX:");
        console.log("=====================\n");
        
        // Create adjacency matrix
        const matrix = {};
        wallets.forEach(w => {
            matrix[w.address] = {};
            wallets.forEach(w2 => {
                matrix[w.address][w2.address] = false;
            });
        });
        
        existingInteractions.forEach(inter => {
            matrix[inter.from][inter.to] = true;
        });
        
        // Display matrix
        console.log("From → To:");
        console.log("-".repeat(60));
        wallets.forEach(w1 => {
            const short1 = w1.address.substring(0, 10);
            process.stdout.write(`${short1}...: `);
            wallets.forEach(w2 => {
                if (matrix[w1.address][w2.address]) {
                    process.stdout.write(" ✓ ");
                } else {
                    process.stdout.write(" - ");
                }
            });
            console.log();
        });
        
        // Find and display all paths
        const realGraph = buildInteractionChains(existingInteractions);
        
        console.log("\n\n🔗 DISCOVERED INTERACTION PATHS:");
        console.log("===============================\n");
        
        for (let i = 0; i < wallets.length; i++) {
            for (let j = 0; j < wallets.length; j++) {
                if (i !== j) {
                    const paths = findAllPaths(realGraph, wallets[i].address, wallets[j].address, 5);
                    if (paths.length > 0) {
                        console.log(`\nFrom Wallet ${i+1} → Wallet ${j+1}:`);
                        paths.forEach((path, idx) => {
                            if (idx < 3) { // Show first 3 paths
                                console.log(`  Path ${idx + 1} (${path.length} steps):`);
                                path.forEach((step, stepIdx) => {
                                    const stepFrom = wallets.findIndex(w => w.address === step.from) + 1;
                                    const stepTo = wallets.findIndex(w => w.address === step.to) + 1;
                                    console.log(`    ${stepIdx + 1}. Wallet ${stepFrom} → Wallet ${stepTo} (${step.value} ETH)`);
                                });
                            }
                        });
                    }
                }
            }
        }
    }
    
    console.log("\n✨ Analysis complete!");
}

// Function to actually send transactions (requires ETH)
async function createRealInteractions() {
    console.log("💰 Creating real transactions between wallets...");
    console.log("⚠️  This requires ETH in your wallets!\n");
    
    const wallets = JSON.parse(fs.readFileSync("./wallets.json"));
    
    if (wallets.length < 4) {
        console.log("Need at least 4 wallets");
        return;
    }
    
    // Check balances first
    const balances = [];
    for (const wallet of wallets) {
        const balance = await provider.getBalance(wallet.address);
        balances.push(ethers.formatEther(balance));
        console.log(`Wallet ${wallet.address.substring(0, 10)}...: ${ethers.formatEther(balance)} ETH`);
    }
    
    // Create chain: Wallet 1 -> 2 -> 4 -> 3
    console.log("\n📝 Creating transaction chain: 1 → 2 → 4 → 3\n");
    
    // Step 1: Wallet 1 to Wallet 2
    console.log("Step 1: Sending 0.001 ETH from Wallet 1 → Wallet 2");
    await sendETH(wallets[0], wallets[1].address, 0.001);
    
    // Step 2: Wallet 2 to Wallet 4
    console.log("\nStep 2: Sending 0.0005 ETH from Wallet 2 → Wallet 4");
    await sendETH(wallets[1], wallets[3].address, 0.0005);
    
    // Step 3: Wallet 4 to Wallet 3
    console.log("\nStep 3: Sending 0.0002 ETH from Wallet 4 → Wallet 3");
    await sendETH(wallets[3], wallets[2].address, 0.0002);
    
    console.log("\n✅ Transaction chain created!");
    console.log("Now run the interaction checker to see the results.");
}

// Uncomment to run on a testnet with actual transactions
// createRealInteractions();

// Run the main analysis
main().catch(console.error);