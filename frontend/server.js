#!/usr/bin/env node

require("dotenv").config();
const { ethers } = require("ethers");
const express = require("express");
const cors = require("cors");
const fs = require("fs");

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(__dirname));

const NETWORK = process.env.NETWORK || "scroll";
const RPC_URL = process.env.SCROLL_RPC_URL || "https://sepolia-rpc.scroll.io";
const provider = new ethers.JsonRpcProvider(RPC_URL);

// Helper function to sleep
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// Function to query events with retries
async function queryEventsWithRetry(tokenContract, filter, startBlock, endBlock, maxRetries = 3) {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            console.log(`  Attempt ${attempt}: Querying events from blocks ${startBlock} to ${endBlock}...`);
            const events = await tokenContract.queryFilter(filter, startBlock, endBlock);
            console.log(`  Found ${events.length} events`);
            
            if (events.length > 0 || attempt === maxRetries) {
                return events;
            }
            
            // Wait before retry (increasing delay)
            const delay = attempt * 2000;
            console.log(`  No events found, waiting ${delay/1000} seconds before retry...`);
            await sleep(delay);
            
        } catch (err) {
            console.log(`  Attempt ${attempt} failed: ${err.message}`);
            if (attempt === maxRetries) throw err;
            await sleep(2000);
        }
    }
    return [];
}

app.get("/api/status", async (req, res) => {
    try {
        const currentBlock = await provider.getBlockNumber();
        res.json({
            network: NETWORK,
            rpc: RPC_URL,
            currentBlock: currentBlock,
            connected: true
        });
    } catch (err) {
        res.json({ connected: false, error: err.message });
    }
});

app.post("/api/analyze", async (req, res) => {
    const { wallets, token, startBlock, endBlock } = req.body;
    
    console.log("\n[ANALYSIS REQUEST]");
    console.log(`Wallets: ${wallets.length}`);
    console.log(`Token: ${token.symbol}`);
    console.log(`Blocks: ${startBlock} to ${endBlock}`);
    console.log(`Wallet list:`, wallets);
    
    try {
        // Normalize all wallet addresses to lowercase
        const normalizedWallets = wallets.map(w => w.toLowerCase());
        const addressSet = new Set(normalizedWallets);
        
        // Get current block to ensure range is valid
        const currentBlock = await provider.getBlockNumber();
        const effectiveEndBlock = Math.min(endBlock, currentBlock);
        
        console.log(`Current block: ${currentBlock}`);
        console.log(`Effective end block: ${effectiveEndBlock}`);
        
        // Check balances
        const balances = [];
        console.log("\n[Fetching balances]");
        for (const addr of normalizedWallets) {
            try {
                let balance;
                if (token.isNative) {
                    const weiBalance = await provider.getBalance(addr);
                    balance = ethers.formatEther(weiBalance);
                } else {
                    const tokenABI = ["function balanceOf(address) view returns (uint256)"];
                    const tokenContract = new ethers.Contract(token.address, tokenABI, provider);
                    const tokenBalance = await tokenContract.balanceOf(addr);
                    balance = ethers.formatUnits(tokenBalance, token.decimals);
                }
                balances.push({ address: addr, balance });
                console.log(`  ${addr.substring(0,10)}...: ${balance} ${token.symbol}`);
            } catch (err) {
                balances.push({ address: addr, balance: "Error" });
                console.log(`  Error for ${addr}: ${err.message}`);
            }
        }
        
        // Find interactions with multiple methods
        const interactions = [];
        
        if (!token.isNative) {
            console.log("\n[Method 1: Direct Transfer events]");
            
            const tokenABI = ["event Transfer(address indexed from, address indexed to, uint256 value)"];
            const tokenContract = new ethers.Contract(token.address, tokenABI, provider);
            const filter = tokenContract.filters.Transfer();
            
            // Try with retries
            const events = await queryEventsWithRetry(tokenContract, filter, startBlock, effectiveEndBlock, 3);
            
            console.log(`\n[Processing ${events.length} events]`);
            
            for (const event of events) {
                const from = event.args?.from?.toLowerCase();
                const to = event.args?.to?.toLowerCase();
                const value = event.args?.value || 0;
                
                console.log(`  Event: ${from?.substring(0,10)}... -> ${to?.substring(0,10)}... Value: ${ethers.formatUnits(value, token.decimals)}`);
                
                if (addressSet.has(from) && addressSet.has(to) && from !== to) {
                    console.log(`    >> MATCH! Adding to interactions`);
                    interactions.push({
                        from,
                        to,
                        amount: ethers.formatUnits(value, token.decimals),
                        symbol: token.symbol,
                        hash: event.transactionHash,
                        blockNumber: event.blockNumber,
                        timestamp: new Date().toISOString()
                    });
                }
            }
            
            // Method 2: If still no interactions, try checking recent blocks only
            if (interactions.length === 0 && (effectiveEndBlock - startBlock) > 1000) {
                console.log("\n[Method 2: Checking only last 1000 blocks for recent transfers]");
                const recentStartBlock = effectiveEndBlock - 1000;
                const recentEvents = await tokenContract.queryFilter(filter, recentStartBlock, effectiveEndBlock);
                console.log(`Found ${recentEvents.length} events in recent blocks`);
                
                for (const event of recentEvents) {
                    const from = event.args?.from?.toLowerCase();
                    const to = event.args?.to?.toLowerCase();
                    const value = event.args?.value || 0;
                    
                    if (addressSet.has(from) && addressSet.has(to) && from !== to) {
                        interactions.push({
                            from,
                            to,
                            amount: ethers.formatUnits(value, token.decimals),
                            symbol: token.symbol,
                            hash: event.transactionHash,
                            blockNumber: event.blockNumber,
                            timestamp: new Date().toISOString()
                        });
                    }
                }
            }
        }
        
        console.log(`\n[FINAL RESULT] Found ${interactions.length} interactions`);
        
        // Group by pair for summary
        const pairMap = new Map();
        for (const tx of interactions) {
            const key = `${tx.from}->${tx.to}`;
            if (!pairMap.has(key)) {
                pairMap.set(key, { from: tx.from, to: tx.to, total: 0, count: 0 });
            }
            const pair = pairMap.get(key);
            pair.total += parseFloat(tx.amount);
            pair.count++;
        }
        
        const result = {
            timestamp: new Date().toISOString(),
            network: NETWORK,
            token: token,
            wallets: normalizedWallets.map((addr, i) => ({ id: i+1, address: addr })),
            balances: balances,
            interactions: interactions,
            summary: Object.fromEntries(pairMap),
            stats: {
                totalWallets: normalizedWallets.length,
                totalInteractions: interactions.length,
                uniquePairs: pairMap.size,
                blockRange: { startBlock, endBlock: effectiveEndBlock },
                currentBlock: currentBlock
            }
        };
        
        // Save results
        fs.writeFileSync("./interactions_results.json", JSON.stringify(result, null, 2));
        
        console.log(`[SUCCESS] Saved to interactions_results.json`);
        res.json(result);
        
    } catch (err) {
        console.error("[ERROR]", err);
        res.status(500).json({ error: err.message, stack: err.stack });
    }
});

app.listen(PORT, () => {
    console.log(`\n[Server running]`);
    console.log(`URL: http://localhost:${PORT}`);
    console.log(`Network: ${NETWORK}`);
    console.log(`RPC: ${RPC_URL}\n`);
});