#!/usr/bin/env node

const { ethers } = require("ethers");
const provider = new ethers.JsonRpcProvider("https://sepolia-rpc.scroll.io");

const TOKEN_ADDRESS = "0x45Cfc4848D65e26eAD88214A4Ae35132819168f2";
const YOUR_WALLET = "0x47dCd1Fd17CF62526AF4F2c8678AAB3D43e36626"; // Change to your wallet

async function debugToken() {
    console.log("\n=== TOKEN DEBUGGING ===\n");
    
    // 1. Check if contract exists
    const code = await provider.getCode(TOKEN_ADDRESS);
    console.log(`Contract exists: ${code !== "0x"}`);
    
    // 2. Try to read token info with standard ERC20
    const standardABI = [
        "function name() view returns (string)",
        "function symbol() view returns (string)",
        "function decimals() view returns (uint8)",
        "function totalSupply() view returns (uint256)",
        "function balanceOf(address) view returns (uint256)"
    ];
    
    const token = new ethers.Contract(TOKEN_ADDRESS, standardABI, provider);
    
    try {
        const name = await token.name();
        console.log(`Token name: ${name}`);
    } catch(e) { console.log(`Name: Not available - ${e.message.substring(0,50)}`); }
    
    try {
        const symbol = await token.symbol();
        console.log(`Token symbol: ${symbol}`);
    } catch(e) { console.log(`Symbol: Not available`); }
    
    try {
        const decimals = await token.decimals();
        console.log(`Decimals: ${decimals}`);
    } catch(e) { console.log(`Decimals: Not available`); }
    
    try {
        const balance = await token.balanceOf(YOUR_WALLET);
        console.log(`Your balance: ${ethers.formatUnits(balance, 18)} TK70`);
    } catch(e) { console.log(`Balance: Cannot fetch - ${e.message.substring(0,50)}`); }
    
    // 3. Check recent transactions using provider
    console.log("\n=== Checking recent transactions ===\n");
    
    const currentBlock = await provider.getBlockNumber();
    console.log(`Current block: ${currentBlock}`);
    
    // Check last 100 blocks for any transaction to/from your wallet
    let foundAny = false;
    
    for (let i = 0; i < 100; i++) {
        const blockNum = currentBlock - i;
        try {
            const block = await provider.getBlockWithTransactions(blockNum);
            if (block && block.transactions) {
                for (const tx of block.transactions) {
                    if (tx.from?.toLowerCase() === YOUR_WALLET.toLowerCase() || 
                        tx.to?.toLowerCase() === YOUR_WALLET.toLowerCase()) {
                        console.log(`\nTransaction found in block ${blockNum}:`);
                        console.log(`  Hash: ${tx.hash}`);
                        console.log(`  From: ${tx.from}`);
                        console.log(`  To: ${tx.to}`);
                        console.log(`  Value: ${ethers.formatEther(tx.value || 0)} ETH`);
                        console.log(`  Data: ${tx.data.substring(0, 100)}...`);
                        foundAny = true;
                    }
                }
            }
        } catch(e) {
            // Skip errors
        }
    }
    
    if (!foundAny) {
        console.log("No ETH transactions found for your wallet in last 100 blocks");
    }
    
    // 4. Try to query Transfer events directly
    console.log("\n=== Querying Transfer Events ===\n");
    
    const transferABI = ["event Transfer(address indexed from, address indexed to, uint256 value)"];
    const transferToken = new ethers.Contract(TOKEN_ADDRESS, transferABI, provider);
    
    const fromBlock = currentBlock - 1000;
    const toBlock = currentBlock;
    
    console.log(`Checking blocks ${fromBlock} to ${toBlock} for Transfer events...`);
    
    try {
        const filter = transferToken.filters.Transfer();
        const events = await transferToken.queryFilter(filter, fromBlock, toBlock);
        console.log(`Found ${events.length} total Transfer events`);
        
        if (events.length > 0) {
            console.log("\nLast 5 transfers:");
            events.slice(-5).forEach(event => {
                console.log(`  ${event.args?.from?.substring(0,10)}... -> ${event.args?.to?.substring(0,10)}... Value: ${event.args?.value?.toString()}`);
            });
            
            // Check if your wallet is involved
            const yourTransfers = events.filter(e => 
                e.args?.from?.toLowerCase() === YOUR_WALLET.toLowerCase() ||
                e.args?.to?.toLowerCase() === YOUR_WALLET.toLowerCase()
            );
            console.log(`\nTransfers involving your wallet: ${yourTransfers.length}`);
        }
    } catch(e) {
        console.log(`Error querying Transfer events: ${e.message}`);
        console.log("This confirms the token is NOT using standard ERC20 Transfer events");
    }
    
    // 5. Get transaction history via API (if you have a block explorer)
    console.log("\n=== Alternative: Check via Blockscout API ===\n");
    console.log(`Visit: https://scroll-sepolia.blockscout.com/address/${YOUR_WALLET}#transactions`);
    console.log(`Token page: https://scroll-sepolia.blockscout.com/token/${TOKEN_ADDRESS}#transactions`);
}

debugToken().catch(console.error);