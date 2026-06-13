// ─── Recharts globals ────────────────────────────────────────────────────────
const {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
  CartesianGrid, Cell,
} = Recharts;

const { useState, useRef, useCallback } = React;

// ─── Constants ────────────────────────────────────────────────────────────────
const ETHERSCAN_API = 'https://api.etherscan.io/v2/api';
const CHAIN_ID      = 1;
const TOP_N         = 3;
const COLORS        = ['#4a9eff', '#22d3a0', '#f59e0b', '#e05c5c', '#a78bfa'];

// ─── Helpers ──────────────────────────────────────────────────────────────────
const shortAddr = (a) => a ? `${a.slice(0, 8)}…${a.slice(-6)}` : '—';
const fmtEth    = (n) => typeof n === 'number' ? n.toFixed(4) : '?';

// ─── Etherscan calls ──────────────────────────────────────────────────────────
async function fetchTxs(address, startBlock, endBlock, apiKey) {
  const params = new URLSearchParams({
    module: 'account', action: 'txlist',
    address, startblock: startBlock, endblock: endBlock,
    sort: 'asc', page: 1, offset: 200,
    chainid: CHAIN_ID, apikey: apiKey,
  });
  const res  = await fetch(`${ETHERSCAN_API}?${params}`);
  const data = await res.json();
  if (data.status === '0') return [];
  return Array.isArray(data.result) ? data.result : [];
}

async function getBalance(address, apiKey) {
  try {
    const params = new URLSearchParams({
      module: 'account', action: 'balance',
      address, tag: 'latest', chainid: CHAIN_ID, apikey: apiKey,
    });
    const res  = await fetch(`${ETHERSCAN_API}?${params}`);
    const data = await res.json();
    return parseFloat(BigInt(data.result || '0').toString()) / 1e18;
  } catch { return null; }
}

async function getTxCount(address, apiKey) {
  try {
    const params = new URLSearchParams({
      module: 'proxy', action: 'eth_getTransactionCount',
      address, tag: 'latest', chainid: CHAIN_ID, apikey: apiKey,
    });
    const res  = await fetch(`${ETHERSCAN_API}?${params}`);
    const data = await res.json();
    return data.result ? parseInt(data.result, 16) : null;
  } catch { return null; }
}

async function classifyAddress(address, apiKey) {
  try {
    const params = new URLSearchParams({
      module: 'proxy', action: 'eth_getCode',
      address, tag: 'latest', chainid: CHAIN_ID, apikey: apiKey,
    });
    const res  = await fetch(`${ETHERSCAN_API}?${params}`);
    const data = await res.json();
    return data.result && data.result !== '0x' ? 'contract' : 'wallet';
  } catch { return 'unknown'; }
}

async function analyseWallet(address, startBlock, endBlock, apiKey) {
  const txs  = await fetchTxs(address, startBlock, endBlock, apiKey);
  const addr = address.toLowerCase();
  const sent     = new Map();
  const received = new Map();

  for (const tx of txs) {
    if (tx.isError === '1') continue;
    const from  = (tx.from || '').toLowerCase();
    const to    = (tx.to   || '').toLowerCase();
    const value = parseFloat(tx.value || '0') / 1e18;

    if (from === addr && to) {
      if (!sent.has(to)) sent.set(to, { count: 0, total: 0, txs: [] });
      const s = sent.get(to); s.count++; s.total += value; s.txs.push({ hash: tx.hash, value });
    }
    if (to === addr && from) {
      if (!received.has(from)) received.set(from, { count: 0, total: 0, txs: [] });
      const r = received.get(from); r.count++; r.total += value; r.txs.push({ hash: tx.hash, value });
    }
  }
  return { sent, received, allTxs: txs };
}

function topNMap(map, n) {
  return [...map.entries()]
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, n);
}

// ─── UI Components ────────────────────────────────────────────────────────────
function Badge({ children, color = '#4a9eff' }) {
  return (
    <span style={{
      background: color + '1a', color,
      border: `1px solid ${color}33`,
      fontSize: 10, padding: '1px 6px', borderRadius: 3,
      fontFamily: 'Courier New, monospace',
      letterSpacing: '0.05em', whiteSpace: 'nowrap',
    }}>
      {children}
    </span>
  );
}

function NodeCard({ node, index, isActive, onClick }) {
  const typeColors = {
    contract: '#f59e0b', fresh: '#22d3a0',
    active: '#4a9eff', wallet: '#a78bfa', unknown: '#666',
  };
  const typeColor = typeColors[node.type] || '#666';
  const hopLabel  = index === 0 ? 'SEED' : `HOP ${index}`;

  return (
    <div onClick={onClick} style={{
      background: isActive ? '#1a1f2e' : '#111113',
      border: `1px solid ${isActive ? '#4a9eff44' : '#1e1e22'}`,
      borderRadius: 6, padding: '12px 14px',
      cursor: 'pointer', transition: 'all 0.15s', minWidth: 0,
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
        <span style={{ fontSize: 10, color: '#666', letterSpacing: '0.1em' }}>{hopLabel}</span>
        <Badge color={typeColor}>{node.type}</Badge>
      </div>
      <div style={{ fontSize: 12, color: '#4a9eff', marginBottom: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {shortAddr(node.address)}
      </div>
      <div style={{ display: 'flex', gap: 12, marginTop: 6 }}>
        <span style={{ fontSize: 11, color: '#22d3a0' }}>{fmtEth(node.balance)} ETH</span>
        <span style={{ fontSize: 11, color: '#555' }}>nonce: {node.txCount ?? '?'}</span>
      </div>
    </div>
  );
}

function FlowArrow({ link }) {
  if (!link) return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '4px 0', gap: 2 }}>
      <div style={{ width: 1, height: 12, background: '#222' }} />
      <span style={{ fontSize: 10, color: '#333' }}>—</span>
      <div style={{ width: 1, height: 12, background: '#222' }} />
    </div>
  );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '2px 0', gap: 2 }}>
      <div style={{ width: 1, height: 8, background: '#4a9eff44' }} />
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <span style={{ fontSize: 10, color: '#4a9eff' }}>{link.count}tx</span>
        <span style={{ fontSize: 11, color: '#22d3a0', fontWeight: 600 }}>{link.totalETH.toFixed(4)} ETH</span>
      </div>
      <div style={{ width: 1, height: 8, background: '#4a9eff44' }} />
      <div style={{ fontSize: 9, color: '#555' }}>▼</div>
    </div>
  );
}

function ChainMap({ chain, links }) {
  const [activeIdx, setActiveIdx] = useState(0);
  const active  = chain[activeIdx];
  const linkMap = new Map(links.map(l => [l.pair, l]));

  const topSentData = (active?.topSent || []).map(s => ({
    address: shortAddr(s.address),
    ETH: parseFloat(s.total.toFixed(6)),
  }));
  const topRecvData = (active?.topReceived || []).map(r => ({
    address: shortAddr(r.address),
    ETH: parseFloat(r.total.toFixed(6)),
  }));

  return (
    <div>
      {/* Scrollable chain of nodes */}
      <div style={{ overflowX: 'auto', paddingBottom: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', minWidth: chain.length * 190 }}>
          {chain.map((node, i) => {
            const key  = i < chain.length - 1
              ? `${node.address.toLowerCase()}→${chain[i + 1].address.toLowerCase()}`
              : null;
            const link = key ? linkMap.get(key) : null;
            return (
              <div key={node.address} style={{ display: 'flex', alignItems: 'center', flex: '1 0 auto' }}>
                <div style={{ flex: 1, minWidth: 165 }}>
                  <NodeCard node={node} index={i} isActive={activeIdx === i} onClick={() => setActiveIdx(i)} />
                </div>
                {i < chain.length - 1 && (
                  <div style={{ width: 80, flexShrink: 0 }}>
                    <FlowArrow link={link} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Charts for active node */}
      {active && (topSentData.length > 0 || topRecvData.length > 0) && (
        <div style={{
          marginTop: 20,
          display: 'grid',
          gridTemplateColumns: topSentData.length && topRecvData.length ? '1fr 1fr' : '1fr',
          gap: 16,
        }}>
          {topSentData.length > 0 && (
            <div style={{ background: '#111113', border: '1px solid #1e1e22', borderRadius: 6, padding: '14px 16px' }}>
              <div style={{ fontSize: 11, color: '#666', marginBottom: 12, letterSpacing: '0.08em' }}>TOP SENT</div>
              <ResponsiveContainer width="100%" height={180}>
                <BarChart data={topSentData} layout="vertical" margin={{ left: 0, right: 16, top: 0, bottom: 0 }}>
                  <XAxis type="number" tick={{ fontSize: 10, fill: '#555' }} axisLine={false} tickLine={false} />
                  <YAxis type="category" dataKey="address" tick={{ fontSize: 10, fill: '#4a9eff', fontFamily: 'Courier New' }} width={90} axisLine={false} tickLine={false} />
                  <Tooltip formatter={(v) => [`${v} ETH`, 'sent']} contentStyle={{ background: '#1a1a1e', border: '1px solid #333', borderRadius: 4, fontSize: 11 }} labelStyle={{ color: '#4a9eff' }} />
                  <Bar dataKey="ETH" radius={[0, 2, 2, 0]}>
                    {topSentData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          {topRecvData.length > 0 && (
            <div style={{ background: '#111113', border: '1px solid #1e1e22', borderRadius: 6, padding: '14px 16px' }}>
              <div style={{ fontSize: 11, color: '#666', marginBottom: 12, letterSpacing: '0.08em' }}>TOP RECEIVED FROM</div>
              <ResponsiveContainer width="100%" height={180}>
                <BarChart data={topRecvData} layout="vertical" margin={{ left: 0, right: 16, top: 0, bottom: 0 }}>
                  <XAxis type="number" tick={{ fontSize: 10, fill: '#555' }} axisLine={false} tickLine={false} />
                  <YAxis type="category" dataKey="address" tick={{ fontSize: 10, fill: '#22d3a0', fontFamily: 'Courier New' }} width={90} axisLine={false} tickLine={false} />
                  <Tooltip formatter={(v) => [`${v} ETH`, 'received']} contentStyle={{ background: '#1a1a1e', border: '1px solid #333', borderRadius: 4, fontSize: 11 }} labelStyle={{ color: '#22d3a0' }} />
                  <Bar dataKey="ETH" radius={[0, 2, 2, 0]}>
                    {topRecvData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      )}

      {/* Address detail panel */}
      {active && (
        <div style={{ marginTop: 16, background: '#111113', border: '1px solid #1e1e22', borderRadius: 6, padding: '14px 16px' }}>
          <div style={{ fontSize: 11, color: '#666', marginBottom: 10, letterSpacing: '0.08em' }}>ADDRESS DETAIL</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px 24px', fontSize: 12 }}>
            <div style={{ color: '#555' }}>full address</div>
            <div>
              <a href={`https://etherscan.io/address/${active.address}`} target="_blank" rel="noopener noreferrer"
                style={{ color: '#4a9eff', fontSize: 11, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {active.address} ↗
              </a>
            </div>
            <div style={{ color: '#555' }}>balance</div>
            <div style={{ color: '#22d3a0' }}>{fmtEth(active.balance)} ETH</div>
            <div style={{ color: '#555' }}>tx nonce</div>
            <div>{active.txCount ?? '?'}</div>
            <div style={{ color: '#555' }}>type</div>
            <div>{active.type}</div>
          </div>
        </div>
      )}
    </div>
  );
}

function SummaryTable({ chain }) {
  const totalFlowETH = chain.reduce((sum, n) =>
    sum + (n.topSent || []).reduce((s, tx) => s + tx.total, 0), 0);

  const balData = chain.map((n, i) => ({
    name: i === 0 ? 'SEED' : `HOP ${i}`,
    balance: parseFloat((n.balance || 0).toFixed(4)),
    sentETH: parseFloat((n.topSent || []).reduce((s, tx) => s + tx.total, 0).toFixed(4)),
  }));

  return (
    <div style={{ marginTop: 20 }}>
      {/* Metric cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 20 }}>
        {[
          { label: 'hops traced',    value: chain.length,             color: '#4a9eff' },
          { label: 'total ETH flow', value: totalFlowETH.toFixed(4) + ' ETH', color: '#22d3a0' },
          { label: 'addresses',      value: chain.length,             color: '#a78bfa' },
        ].map(m => (
          <div key={m.label} style={{
            background: '#111113', border: '1px solid #1e1e22',
            borderRadius: 6, padding: '14px 16px', textAlign: 'center',
          }}>
            <div style={{ fontSize: 22, fontWeight: 600, color: m.color, letterSpacing: '-0.02em' }}>{m.value}</div>
            <div style={{ fontSize: 10, color: '#555', marginTop: 4, letterSpacing: '0.08em' }}>{m.label}</div>
          </div>
        ))}
      </div>

      {/* Balance vs sent chart */}
      <div style={{ background: '#111113', border: '1px solid #1e1e22', borderRadius: 6, padding: '14px 16px' }}>
        <div style={{ fontSize: 11, color: '#666', marginBottom: 12, letterSpacing: '0.08em' }}>BALANCE vs ETH SENT PER HOP</div>
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={balData} margin={{ left: -10, right: 10, top: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="2 4" stroke="#1e1e22" vertical={false} />
            <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#666', fontFamily: 'Courier New' }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fontSize: 10, fill: '#555' }} axisLine={false} tickLine={false} />
            <Tooltip
              contentStyle={{ background: '#1a1a1e', border: '1px solid #333', borderRadius: 4, fontSize: 11 }}
              labelStyle={{ color: '#ccc' }}
              formatter={(v, n) => [`${v} ETH`, n]}
            />
            <Bar dataKey="balance" fill="#4a9eff" radius={[2, 2, 0, 0]} name="balance" />
            <Bar dataKey="sentETH" fill="#22d3a0" radius={[2, 2, 0, 0]} name="sent ETH" />
          </BarChart>
        </ResponsiveContainer>
        <div style={{ display: 'flex', gap: 16, marginTop: 8, fontSize: 11 }}>
          {[['#4a9eff', 'Balance'], ['#22d3a0', 'Sent ETH']].map(([c, l]) => (
            <span key={l} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 10, height: 10, background: c, borderRadius: 2, display: 'inline-block' }} />
              <span style={{ color: '#666' }}>{l}</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function LogLine({ text, type = 'info' }) {
  const colors = { info: '#555', success: '#22d3a0', warn: '#f59e0b', error: '#e05c5c', hop: '#4a9eff' };
  return (
    <div style={{ fontSize: 11, color: colors[type] || '#555', lineHeight: 1.6, fontFamily: 'Courier New, monospace' }}>
      {text}
    </div>
  );
}

// ─── Main App ─────────────────────────────────────────────────────────────────
function App() {
  const [seedAddr,   setSeedAddr]   = useState('');
  const [hops,       setHops]       = useState('3');
  const [blockRange, setBlockRange] = useState('1');
  const [apiKey,     setApiKey]     = useState('');
  const [status,     setStatus]     = useState('idle');   // idle | running | done
  const [logs,       setLogs]       = useState([]);
  const [result,     setResult]     = useState(null);
  const [activeTab,  setActiveTab]  = useState('chain');
  const logsRef = useRef(null);

  const addLog = useCallback((text, type = 'info') => {
    setLogs(l => [...l, { text, type, id: Date.now() + Math.random() }]);
    setTimeout(() => { if (logsRef.current) logsRef.current.scrollTop = logsRef.current.scrollHeight; }, 50);
  }, []);

  const validate = () => {
    if (!/^0x[a-fA-F0-9]{40}$/.test(seedAddr.trim())) return 'Invalid Ethereum address';
    if (!apiKey.trim()) return 'Etherscan API key required';
    return null;
  };

  const runTrace = async () => {
    const err = validate();
    if (err) { addLog('✗ ' + err, 'error'); return; }

    setStatus('running');
    setLogs([]);
    setResult(null);

    const addr = seedAddr.trim().toLowerCase();
    addLog(`Starting chain trace from ${shortAddr(addr)}`, 'info');
    addLog(`Max hops: ${hops} | Block range: ${['', 'last 100k blocks', 'last 1M blocks', 'all time'][blockRange]}`, 'info');

    // Block range boundaries (approximate current mainnet block)
    const approxCurrentBlock = 22_500_000;
    let startBlock = 0, endBlock = 99_999_999;
    if (blockRange === '1') startBlock = Math.max(0, approxCurrentBlock - 100_000);
    if (blockRange === '2') startBlock = Math.max(0, approxCurrentBlock - 1_000_000);

    const chain   = [];
    const links   = [];
    const visited = new Set();
    let currentAddr = addr;
    visited.add(currentAddr);
    const maxHops = Math.min(Math.max(parseInt(hops) || 3, 1), 5);

    try {
      for (let hop = 0; hop <= maxHops; hop++) {
        addLog(`[hop ${hop}] analysing ${shortAddr(currentAddr)} …`, 'hop');

        const [balance, txCount, type, analysis] = await Promise.all([
          getBalance(currentAddr, apiKey),
          getTxCount(currentAddr, apiKey),
          classifyAddress(currentAddr, apiKey),
          analyseWallet(currentAddr, startBlock, endBlock, apiKey),
        ]);

        addLog(`  → ${analysis.allTxs.length} txs | balance: ${fmtEth(balance)} ETH | type: ${type}`, 'success');

        const tSent     = topNMap(analysis.sent,     TOP_N);
        const tReceived = topNMap(analysis.received, TOP_N);

        chain.push({
          address:     currentAddr,
          balance,
          txCount,
          type,
          topSent:     tSent.map(([a, s])     => ({ address: a, ...s })),
          topReceived: tReceived.map(([a, r]) => ({ address: a, ...r })),
        });

        if (hop === maxHops) break;

        // Pick next hop
        let nextAddr = null;
        for (const [a] of tSent) {
          if (!visited.has(a.toLowerCase())) { nextAddr = a.toLowerCase(); break; }
        }
        if (!nextAddr) { addLog('  no unvisited outbound counterparty. chain ends.', 'warn'); break; }

        const linkData = analysis.sent.get(nextAddr);
        if (linkData) {
          links.push({ pair: `${currentAddr}→${nextAddr}`, count: linkData.count, totalETH: linkData.total });
          addLog(`  → following ${shortAddr(nextAddr)} (${linkData.total.toFixed(4)} ETH, ${linkData.count} txs)`, 'info');
        }

        visited.add(nextAddr);
        currentAddr = nextAddr;
        await new Promise(r => setTimeout(r, 350)); // Etherscan rate-limit buffer
      }

      addLog(`Trace complete. ${chain.length} node(s) mapped.`, 'success');
      setResult({ chain, links });
      setActiveTab('chain');
    } catch (e) {
      addLog('Error: ' + e.message, 'error');
    }

    setStatus('done');
  };

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div style={{ minHeight: '100vh', background: '#0d0d0f', padding: '24px 20px', maxWidth: 860, margin: '0 auto' }}>

      {/* Header */}
      <div style={{ marginBottom: 28 }}>
        <div style={{ fontSize: 11, color: '#333', letterSpacing: '0.15em', marginBottom: 6 }}>ETHEREUM MAINNET</div>
        <h1 style={{ fontSize: 22, fontWeight: 600, color: '#e2e2e2', letterSpacing: '-0.01em' }}>chain tracer</h1>
      </div>

      {/* Config panel */}
      <div style={{ background: '#111113', border: '1px solid #1e1e22', borderRadius: 6, padding: '18px 20px', marginBottom: 20 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginBottom: 14 }}>

          <div style={{ gridColumn: '1 / -1' }}>
            <label style={{ fontSize: 10, color: '#555', letterSpacing: '0.08em', display: 'block', marginBottom: 5 }}>SEED ADDRESS</label>
            <input value={seedAddr} onChange={e => setSeedAddr(e.target.value)} placeholder="0x..." disabled={status === 'running'} style={{ letterSpacing: '0.02em' }} />
          </div>

          <div>
            <label style={{ fontSize: 10, color: '#555', letterSpacing: '0.08em', display: 'block', marginBottom: 5 }}>ETHERSCAN API KEY</label>
            <input type="password" value={apiKey} onChange={e => setApiKey(e.target.value)} placeholder="your key" disabled={status === 'running'} />
          </div>

          <div>
            <label style={{ fontSize: 10, color: '#555', letterSpacing: '0.08em', display: 'block', marginBottom: 5 }}>BLOCK RANGE</label>
            <select value={blockRange} onChange={e => setBlockRange(e.target.value)} disabled={status === 'running'}>
              <option value="1">last 100k blocks (~2 weeks)</option>
              <option value="2">last 1M blocks (~4 months)</option>
              <option value="3">all time</option>
            </select>
          </div>

          <div>
            <label style={{ fontSize: 10, color: '#555', letterSpacing: '0.08em', display: 'block', marginBottom: 5 }}>MAX HOPS (1–5)</label>
            <input type="number" min={1} max={5} value={hops} onChange={e => setHops(e.target.value)} disabled={status === 'running'} />
          </div>
        </div>

        <button
          onClick={runTrace}
          disabled={status === 'running'}
          style={{
            background: status === 'running' ? '#1a1a1e' : '#4a9eff1a',
            border: `1px solid ${status === 'running' ? '#222' : '#4a9eff44'}`,
            color: status === 'running' ? '#444' : '#4a9eff',
            fontSize: 12, padding: '9px 20px', borderRadius: 4,
            letterSpacing: '0.08em', width: '100%',
          }}
        >
          {status === 'running' ? '⏳ tracing…' : '▶  run trace'}
        </button>
      </div>

      {/* Log output */}
      {logs.length > 0 && (
        <div ref={logsRef} style={{
          background: '#0a0a0c', border: '1px solid #1a1a1e', borderRadius: 6,
          padding: '12px 16px', marginBottom: 20, maxHeight: 180, overflowY: 'auto',
        }}>
          {logs.map(l => <LogLine key={l.id} text={l.text} type={l.type} />)}
          {status === 'running' && <LogLine text="▌" type="hop" />}
        </div>
      )}

      {/* Results */}
      {result && (
        <div>
          {/* Tab bar */}
          <div style={{ display: 'flex', borderBottom: '1px solid #1e1e22', marginBottom: 16 }}>
            {[{ id: 'chain', label: 'chain map' }, { id: 'summary', label: 'summary' }].map(t => (
              <button key={t.id} onClick={() => setActiveTab(t.id)} style={{
                background: 'none', border: 'none',
                borderBottom: `2px solid ${activeTab === t.id ? '#4a9eff' : 'transparent'}`,
                color: activeTab === t.id ? '#4a9eff' : '#555',
                fontSize: 12, padding: '8px 16px', letterSpacing: '0.08em',
                marginBottom: -1, transition: 'all 0.1s',
              }}>
                {t.label}
              </button>
            ))}
          </div>

          {activeTab === 'chain'   && <ChainMap      chain={result.chain} links={result.links} />}
          {activeTab === 'summary' && <SummaryTable  chain={result.chain} />}
        </div>
      )}

      {/* Empty state */}
      {!result && status === 'idle' && (
        <div style={{ textAlign: 'center', padding: '48px 0', color: '#2a2a2e', fontSize: 13 }}>
          enter a seed address and run the trace to begin
        </div>
      )}
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(<App />);