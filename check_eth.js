// save as check_eth.js
const { ethers } = require("ethers");
const provider = new ethers.JsonRpcProvider("https://ethereum-rpc.publicnode.com");

const wallet1 = "0xbC3A36f1320c83d2C6EB444d9Ef513c681a801C6";
const wallet2 = "0x1b46B191fB8D291D50a926c644Ee2E611c14132E";

async function checkInteractions() {
    console.log("Checking for ETH transfers between wallets...\n");
    
    const currentBlock = await provider.getBlockNumber();
    console.log(`Current block: ${currentBlock}`);
    
    // Scan last 10000 blocks
    const startBlock = currentBlock - 10000;
    console.log(`Scanning blocks ${startBlock} to ${currentBlock}\n`);
    
    let found = false;
    
    for (let i = 0; i < 1000; i++) { // Check last 1000 blocks only for speed
        const blockNum = currentBlock - i;
        try {
            const block = await provider.getBlockWithTransactions(blockNum);
            if (!block || !block.transactions) continue;
            
            for (const tx of block.transactions) {
                const from = tx.from?.toLowerCase();
                const to = tx.to?.toLowerCase();
                const value = parseFloat(ethers.formatEther(tx.value || 0));
                
                if (value === 0) continue;
                
                if ((from === wallet1.toLowerCase() && to === wallet2.toLowerCase()) ||
                    (from === wallet2.toLowerCase() && to === wallet1.toLowerCase())) {
                    console.log(`FOUND TRANSACTION at block ${blockNum}:`);
                    console.log(`  From: ${tx.from}`);
                    console.log(`  To: ${tx.to}`);
                    console.log(`  Value: ${ethers.formatEther(tx.value)} ETH`);
                    console.log(`  Hash: ${tx.hash}`);
                    console.log(`  Time: ${new Date(block.timestamp * 1000).toISOString()}\n`);
                    found = true;
                }
            }
        } catch (err) {
            // Skip errors
        }
    }
    
    if (!found) {
        console.log("No ETH transfers found between these wallets in the last 1000 blocks.");
        console.log("\nTry expanding the range or checking if they've ever transacted.");
        console.log(`\nView on block explorer:`);
        console.log(`https://etherscan.io/address/${wallet1}`);
        console.log(`https://etherscan.io/address/${wallet2}`);
    }
}

checkInteractions().catch(console.error);