#!/usr/bin/env node

require("dotenv").config();
const { ethers } = require("ethers");
const axios      = require("axios");
const fs         = require("fs");
const readline   = require("readline");

const rl       = readline.createInterface({ input: process.stdin, output: process.stdout });
const question = (q) => new Promise((res) => rl.question(q, res));

// ── Config ───────────────────────────────────────────────────────────────────
const RPC_URL       = process.env.ETH_RPC_URL      || "https://ethereum-rpc.publicnode.com";
const ETHERSCAN_KEY = process.env.ETHERSCAN_API_KEY || "";
const ETHERSCAN_API = "https://api.etherscan.io/v2/api";
const CHAIN_ID      = 1;
const MAX_HOPS      = 5;   // seed → hop1 → hop2 → hop3 → hop4 → hop5
const TOP_N         = 3;   // top N counterparties to follow at each hop

const provider = new ethers.JsonRpcProvider(RPC_URL);

// ── Terminal colours (no deps) ────────────────────────────────────────────────
const C = {
  reset:  "\x1b[0m",
  bold:   "\x1b[1m",
  dim:    "\x1b[2m",
  red:    "\x1b[31m",
  green:  "\x1b[32m",
  yellow: "\x1b[33m",
  blue:   "\x1b[34m",
  magenta:"\x1b[35m",
  cyan:   "\x1b[36m",
  white:  "\x1b[37m",
  bgBlue: "\x1b[44m",
};
const bold   = (s) => `${C.bold}${s}${C.reset}`;
const dim    = (s) => `${C.dim}${s}${C.reset}`;
const cyan   = (s) => `${C.cyan}${s}${C.reset}`;
const green  = (s) => `${C.green}${s}${C.reset}`;
const yellow = (s) => `${C.yellow}${s}${C.reset}`;
const red    = (s) => `${C.red}${s}${C.reset}`;
const magenta= (s) => `${C.magenta}${s}${C.reset}`;
const blue   = (s) => `${C.blue}${s}${C.reset}`;

// ── Etherscan helpers ─────────────────────────────────────────────────────────
async function fetchAllPages(params) {
  const results = [];
  let page = 1;
  while (true) {
    const { data } = await axios.get(ETHERSCAN_API, {
      params: { ...params, page, offset: 200, chainid: CHAIN_ID, apikey: ETHERSCAN_KEY },
      timeout: 20000,
    });
    if (data.status === "0") {
      const r = data.result || "";
      if (r === "No transactions found") break;
      if (typeof r === "string" && r.includes("Max rate limit")) {
        process.stdout.write(yellow(" [rate-limit, waiting 6s]"));
        await new Promise(x => setTimeout(x, 6000));
        continue;
      }
      break;
    }
    const txs = Array.isArray(data.result) ? data.result : [];
    results.push(...txs);
    if (txs.length < 200) break;
    page++;
    await new Promise(x => setTimeout(x, 300));
  }
  return results;
}

async function fetchTxs(address, startBlock, endBlock) {
  return fetchAllPages({
    module: "account", action: "txlist",
    address, startblock: startBlock, endblock: endBlock, sort: "asc",
  });
}

async function getBalance(address) {
  try {
    const bal = await provider.getBalance(address);
    return parseFloat(ethers.formatEther(bal));
  } catch { return null; }
}

async function getTxCount(address) {
  try { return await provider.getTransactionCount(address); }
  catch { return null; }
}

// Classify address type via tx count + code check
async function classifyAddress(address) {
  try {
    const code = await provider.getCode(address);
    if (code !== "0x") return "contract";
    const count = await provider.getTransactionCount(address);
    if (count === 0) return "fresh";
    if (count > 500) return "active";
    return "wallet";
  } catch { return "unknown"; }
}

// ── Core: analyse one wallet's tx history ─────────────────────────────────────
// Returns { sent: Map<addr,{count,total,txs}>, received: Map<...>, allTxs }
async function analyseWallet(address, startBlock, endBlock) {
  const txs  = await fetchTxs(address, startBlock, endBlock);
  const addr = address.toLowerCase();

  const sent     = new Map();
  const received = new Map();

  for (const tx of txs) {
    if (tx.isError === "1") continue;
    const from  = (tx.from || "").toLowerCase();
    const to    = (tx.to   || "").toLowerCase();
    const value = parseFloat(ethers.formatEther(tx.value || "0"));
    const ts    = tx.timeStamp ? new Date(parseInt(tx.timeStamp) * 1000) : null;
    const entry = { hash: tx.hash, value, ts, block: parseInt(tx.blockNumber),
                    gasUsed: parseInt(tx.gasUsed || 0),
                    gasPrice: parseFloat(ethers.formatUnits(tx.gasPrice || "0", "gwei")) };

    if (from === addr && to) {
      if (!sent.has(to)) sent.set(to, { count: 0, total: 0, txs: [] });
      const s = sent.get(to);
      s.count++; s.total += value; s.txs.push(entry);
    }
    if (to === addr && from) {
      if (!received.has(from)) received.set(from, { count: 0, total: 0, txs: [] });
      const r = received.get(from);
      r.count++; r.total += value; r.txs.push(entry);
    }
  }
  return { sent, received, allTxs: txs };
}

// Sort a counterparty map by total ETH, return top N entries
function topN(map, n) {
  return [...map.entries()]
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, n);
}

// ── Terminal map renderer ─────────────────────────────────────────────────────
function shortAddr(addr) {
  return addr.slice(0, 8) + "…" + addr.slice(-6);
}

function label(addr, labelMap) {
  return labelMap.get(addr.toLowerCase()) || shortAddr(addr);
}

function typeIcon(type) {
  return { contract: "📄", fresh: "🆕", active: "⚡", wallet: "👛", unknown: "❓" }[type] || "❓";
}

function printHeader(text) {
  const line = "═".repeat(text.length + 4);
  console.log("\n" + cyan(`╔${line}╗`));
  console.log(cyan("║  ") + bold(text) + cyan("  ║"));
  console.log(cyan(`╚${line}╝`));
}

function printSection(text) {
  console.log("\n" + blue("┌─ ") + bold(text));
}

// Draw the chain as a terminal flow diagram
function drawChainMap(chain, labelMap, pairStats) {
  printHeader("TRANSACTION CHAIN MAP");

  for (let i = 0; i < chain.length; i++) {
    const node = chain[i];
    const lbl  = label(node.address, labelMap);
    const icon = typeIcon(node.type);
    const bal  = node.balance != null ? `${node.balance.toFixed(4)} ETH` : "? ETH";
    const txCt = node.txCount != null ? `${node.txCount} nonce` : "";

    // Node box
    const hopLabel = i === 0 ? bold(yellow("◉ SEED")) : bold(cyan(`◉ HOP ${i}`));
    console.log(`\n  ${hopLabel}`);
    console.log(`  ┌${"─".repeat(54)}┐`);
    console.log(`  │  ${icon} ${bold(lbl.padEnd(42))}      │`);
    console.log(`  │     ${dim(node.address)}  │`);
    console.log(`  │     Balance: ${green(bal.padEnd(18))}  Txs out: ${yellow(String(txCt).padEnd(10))}│`);
    console.log(`  └${"─".repeat(54)}┘`);

    // Arrow to next hop
    if (i < chain.length - 1) {
      const next  = chain[i + 1];
      const key   = `${node.address.toLowerCase()}→${next.address.toLowerCase()}`;
      const stats = pairStats.get(key);
      if (stats) {
        const ethStr  = stats.total.toFixed(6);
        const first   = stats.txs[0]?.ts?.toISOString().slice(0, 10) || "?";
        const last    = stats.txs.at(-1)?.ts?.toISOString().slice(0, 10) || "?";
        console.log(`         │`);
        console.log(`         │  ${green("▸ " + stats.count + " tx(s)")}  ${yellow(ethStr + " ETH")}`);
        console.log(`         │  ${dim("first: " + first + "  last: " + last)}`);
        console.log(`         ▼`);
      } else {
        console.log(`         │`);
        console.log(`         │  ${dim("(indirect / inferred link)")}`);
        console.log(`         ▼`);
      }
    }
  }
  console.log();
}

// Draw per-node detail panels
function drawNodeDetail(node, hopIndex, labelMap) {
  const lbl = label(node.address, labelMap);
  printSection(`HOP ${hopIndex}: ${lbl}  [${node.type}]`);

  console.log(blue("│"));
  console.log(blue("│  ") + `Full address : ${cyan(node.address)}`);
  console.log(blue("│  ") + `Balance      : ${green((node.balance ?? "?") + " ETH")}`);
  console.log(blue("│  ") + `Tx nonce     : ${node.txCount ?? "?"}`);
  console.log(blue("│  ") + `Type         : ${typeIcon(node.type)} ${node.type}`);
  console.log(blue("│  ") + `Etherscan    : https://etherscan.io/address/${node.address}`);

  if (node.topSent && node.topSent.length > 0) {
    console.log(blue("│"));
    console.log(blue("│  ") + bold("Top recipients (ETH sent):"));
    for (const [addr, s] of node.topSent) {
      const rLbl = label(addr, labelMap);
      console.log(blue("│    ") + `→ ${cyan(rLbl.padEnd(22))} ${yellow(s.total.toFixed(6) + " ETH")} over ${s.count} tx(s)  ${dim(addr)}`);
    }
  }

  if (node.topReceived && node.topReceived.length > 0) {
    console.log(blue("│"));
    console.log(blue("│  ") + bold("Top senders (ETH received):"));
    for (const [addr, r] of node.topReceived) {
      const sLbl = label(addr, labelMap);
      console.log(blue("│    ") + `← ${magenta(sLbl.padEnd(22))} ${yellow(r.total.toFixed(6) + " ETH")} over ${r.count} tx(s)  ${dim(addr)}`);
    }
  }
  console.log(blue("└" + "─".repeat(60)));
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  console.clear();
  printHeader("ETH CHAIN TRACER  —  Ethereum Mainnet");
  console.log(`  RPC      : ${dim(RPC_URL)}`);
  console.log(`  Explorer : Etherscan API v2  chainId=${CHAIN_ID}  ${ETHERSCAN_KEY ? green("(authenticated)") : red("(no key — rate limited)")}`);
  if (!ETHERSCAN_KEY)
    console.log(`  ${yellow("💡 Set ETHERSCAN_API_KEY in .env — free at https://etherscan.io/myapikey")}`);

  // ── Input ────────────────────────────────────────────────────────────────
  console.log();
  let seedAddr = (await question(bold("  Enter seed wallet address: "))).trim();
  while (!/^0x[a-fA-F0-9]{40}$/.test(seedAddr)) {
    console.log(red("  Invalid address. Try again."));
    seedAddr = (await question(bold("  Enter seed wallet address: "))).trim();
  }
  seedAddr = seedAddr.toLowerCase();

  const hopsInput = (await question(`  Max hops to trace (1-${MAX_HOPS}, default 3): `)).trim();
  const maxHops   = Math.min(Math.max(parseInt(hopsInput) || 3, 1), MAX_HOPS);

  console.log("\n  Block range:");
  console.log("    1. Last 100 000 blocks  (~2 weeks)");
  console.log("    2. Last 1 000 000 blocks (~4 months)");
  console.log("    3. All time");
  console.log("    4. Custom\n");
  const rangeChoice  = (await question("  Select (1-4): ")).trim();
  const currentBlock = await provider.getBlockNumber();
  let startBlock, endBlock = currentBlock;

  switch (rangeChoice) {
    case "1": startBlock = currentBlock - 100_000;   break;
    case "2": startBlock = currentBlock - 1_000_000; break;
    case "4":
      startBlock = parseInt(await question("  Start block: "));
      endBlock   = parseInt(await question("  End block  : "));
      break;
    default:  startBlock = 0;
  }

  console.log(`\n  ${dim(`Scanning blocks ${startBlock.toLocaleString()} → ${endBlock.toLocaleString()}`)}`);

  // ── BFS chain tracing ────────────────────────────────────────────────────
  const chain     = [];          // ordered list of hop nodes
  const pairStats = new Map();   // "from→to" → { count, total, txs }
  const visited   = new Set();   // don't revisit
  const labelMap  = new Map();   // addr → friendly label

  let currentAddr = seedAddr;
  visited.add(currentAddr);

  for (let hop = 0; hop <= maxHops; hop++) {
    const isLast = hop === maxHops;

    process.stdout.write(`\n  ${cyan(`[Hop ${hop}]`)} Analysing ${cyan(shortAddr(currentAddr))} … `);

    // Parallel fetch of metadata + txs
    const [balance, txCount, type, analysis] = await Promise.all([
      getBalance(currentAddr),
      getTxCount(currentAddr),
      classifyAddress(currentAddr),
      analyseWallet(currentAddr, startBlock, endBlock),
    ]);

    console.log(green(`done  (${analysis.allTxs.length} txs)`));

    const tSent     = topN(analysis.sent,     TOP_N);
    const tReceived = topN(analysis.received, TOP_N);

    const node = {
      address:     currentAddr,
      balance,
      txCount,
      type,
      topSent:     tSent,
      topReceived: tReceived,
    };
    chain.push(node);

    labelMap.set(currentAddr, hop === 0 ? "SEED" : `HOP-${hop}`);

    if (isLast) break;

    // Pick next hop: the top ETH recipient that hasn't been visited
    let nextAddr = null;
    for (const [addr] of tSent) {
      if (!visited.has(addr.toLowerCase())) {
        nextAddr = addr.toLowerCase();
        break;
      }
    }

    if (!nextAddr) {
      console.log(yellow(`  No unvisited outbound counterparty found at hop ${hop}. Chain ends here.`));
      break;
    }

    // Record the link stats
    const linkKey = `${currentAddr}→${nextAddr}`;
    const linkData = analysis.sent.get(nextAddr);
    if (linkData) pairStats.set(linkKey, linkData);

    visited.add(nextAddr);
    currentAddr = nextAddr;
  }

  // ── Render output ────────────────────────────────────────────────────────
  drawChainMap(chain, labelMap, pairStats);

  for (let i = 0; i < chain.length; i++) {
    drawNodeDetail(chain[i], i, labelMap);
  }

  // ── Summary table ─────────────────────────────────────────────────────────
  printHeader("CHAIN SUMMARY TABLE");
  const colW = [6, 14, 12, 10, 10, 10];
  const hdr  = ["Hop", "Address", "Balance", "Nonce", "Type", "Sent ETH"];
  console.log(
    "  " +
    hdr.map((h, i) => bold(h.padEnd(colW[i]))).join("  ")
  );
  console.log("  " + "─".repeat(colW.reduce((a, b) => a + b, 0) + hdr.length * 2));

  for (let i = 0; i < chain.length; i++) {
    const n   = chain[i];
    const bal = n.balance != null ? n.balance.toFixed(4) : "?";
    const nc  = n.txCount != null ? String(n.txCount)    : "?";
    const totalSent = [...(n.topSent || [])].reduce((s, [, v]) => s + v.total, 0);
    const row = [
      String(i),
      shortAddr(n.address),
      bal + " ETH",
      nc,
      n.type,
      totalSent.toFixed(4),
    ];
    const colored = row.map((v, i) => {
      if (i === 0) return cyan(v.padEnd(colW[i]));
      if (i === 2) return green(v.padEnd(colW[i]));
      if (i === 5) return yellow(v.padEnd(colW[i]));
      return v.padEnd(colW[i]);
    });
    console.log("  " + colored.join("  "));
  }

  // ── Save JSON ─────────────────────────────────────────────────────────────
  const output = {
    timestamp:    new Date().toISOString(),
    seedAddress:  seedAddr,
    maxHops,
    scannedBlocks:{ start: startBlock, end: endBlock },
    chain: chain.map((n, i) => ({
      hop:     i,
      address: n.address,
      balance: n.balance,
      txCount: n.txCount,
      type:    n.type,
      topSent:     (n.topSent     || []).map(([a, s]) => ({ address: a, ...s })),
      topReceived: (n.topReceived || []).map(([a, r]) => ({ address: a, ...r })),
    })),
    links: [...pairStats.entries()].map(([key, s]) => ({
      pair: key, count: s.count, totalETH: s.total,
      firstTx: s.txs[0]?.ts, lastTx: s.txs.at(-1)?.ts,
    })),
  };
  fs.writeFileSync("./chain_trace.json", JSON.stringify(output, null, 2));
  console.log(`\n  ${green("💾")} Full data saved → ${bold("chain_trace.json")}\n`);

  rl.close();
}

process.on("SIGINT", () => { console.log("\n👋 Bye!"); rl.close(); process.exit(0); });
main().catch(console.error);