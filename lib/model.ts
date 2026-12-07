// Ghost Token Radar — valuation model for launches that haven't happened.
//
// Everything below is derived from the sealed snapshot alone: no network, no
// hardcoded protocol names, no outside data. The question the model answers is
// narrow: "if this protocol issued a token today and its record stayed as it
// is, what market value would comparable already-tokenized protocols imply?"
// It never predicts whether or when a token is issued.
//
// Implied value = TVL x peer multiple x saturation x growth x maturity x breadth
//
//  * Peer multiple: median mcap/TVL of tokenized protocols in the same
//    DefiLlama category, log-shrunk toward the global median with weight
//    n/(n+6) so a category with one loud peer cannot dominate, then clamped
//    to [0.02, 2.50]. Categories with no tokenized peer use the global median.
//  * Saturation: (TVL / $100M)^-0.06 — each extra dollar of TVL is worth a
//    little less than the last, so mega-TVL curators do not swallow the board.
//  * Growth: exp(0.012 x change_7d), change clamped to [-30%, +30%]; a
//    missing change_7d is neutral (factor 1), never treated as zero growth
//    evidence against the protocol.
//  * Maturity: 0.82 + 0.18 x (1 - exp(-age_years/1.5)) from listed_at to the
//    snapshot date; unknown listing date scores the midpoint 0.91. A protocol
//    that has run for years with no token recorded has a proven record to
//    price; a week-old one is mostly promise.
//  * Breadth: 1 + 0.03 x log2(chain count), capped at 1.12 — distribution
//    across chains is worth something, with diminishing returns.
//
// Eligibility mirrors the house watchlist rule without its $50M floor: the
// protocol records no token (gecko_id and symbol both null), is not a wrapped,
// staked or bridged product, not a CEX, not a versioned re-listing, and does
// not begin with an exchange's name. Tokenized protocols are never ranked;
// they only supply the peer multiples, and the dashboard counts them apart.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface Row {
  rank: number;
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  implied_value_usd: number;
  band_low_usd: number;
  band_high_usd: number;
  peer_multiple: number;
  peer_count: number;
  peer_median_raw: number | null;
  factors: { saturation: number; growth: number; maturity: number; breadth: number };
  score: number;
  signals: string[];
  risks: string[];
  farm_steps: string[];
}

const EXCLUDED_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking',
  'Liquid Restaking', 'Restaked BTC', 'Decentralized BTC', 'Anchor BTC', 'CEX',
]);
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const round = (x: number, places: number): number => {
  const f = 10 ** places;
  return Math.round(x * f) / f;
};

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Parse and lightly validate the snapshot; throws with a plain message. */
export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist) || typeof raw.as_of !== 'string') {
    throw new Error('snapshot is missing protocols, watchlist or as_of');
  }
  return raw;
}

/** True when the protocol records a token in the snapshot. */
export const recordsToken = (p: Protocol): boolean => p.gecko_id !== null || p.symbol !== null;

/**
 * True when a pre-token protocol belongs on the radar: the watchlist rule
 * (no token recorded, not a wrapped/staked/bridged product of one that
 * trades, not a CEX, not a versioned re-listing) with no TVL floor, so the
 * early protocols below $50M are found too.
 */
export function isEligible(p: Protocol): boolean {
  if (recordsToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (WRAPPED_WORD.test(p.name) || VERSION_SUFFIX.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return p.tvl_usd > 0;
}

interface PeerStats {
  globalMedian: number;
  globalCount: number;
  byCategory: Map<string, { count: number; median: number; multiple: number }>;
}

/** Category mcap/TVL medians from tokenized peers, log-shrunk to the global. */
function peerStats(protocols: Protocol[]): PeerStats {
  const ratiosByCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of protocols) {
    if (!recordsToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio) || ratio <= 0) continue;
    all.push(ratio);
    const key = p.category ?? 'Uncategorized';
    const list = ratiosByCategory.get(key) ?? [];
    list.push(ratio);
    ratiosByCategory.set(key, list);
  }
  const globalMedian = all.length > 0 ? median(all) : 0.2;
  const byCategory = new Map<string, { count: number; median: number; multiple: number }>();
  for (const [category, ratios] of ratiosByCategory) {
    const med = median(ratios);
    const n = ratios.length;
    // Shrink in log space: a thin category borrows strength from the whole
    // tokenized universe instead of trusting one or two loud peers.
    const shrunk = Math.exp((n * Math.log(med) + 6 * Math.log(globalMedian)) / (n + 6));
    byCategory.set(category, { count: n, median: med, multiple: clamp(shrunk, 0.02, 2.5) });
  }
  return { globalMedian, globalCount: all.length, byCategory };
}

function ageDays(p: Protocol, asOf: string): number | null {
  if (p.listed_at === null) return null;
  const ms = Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${p.listed_at}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.max(0, Math.round(ms / 86_400_000)) : null;
}

const money = (usd: number): string => {
  if (usd >= 1e9) return `$${(usd / 1e9).toFixed(2)}B`;
  if (usd >= 1e6) return `$${(usd / 1e6).toFixed(1)}M`;
  if (usd >= 1e3) return `$${Math.round(usd / 1e3)}K`;
  return `$${Math.round(usd)}`;
};

// ---------------------------------------------------------------- farm plans
// One concrete plan per category family. Every step names an action, a size
// or a cost, and a cadence, because "use the protocol" farms nothing. Sizes
// scale with the protocol's TVL tier: dust in a $2B vault is invisible, and
// a whale ticket in a $6M pool is the exit liquidity.

interface PlanContext {
  name: string;
  chain: string;
  secondChain: string | null;
  ticket: string;
  gas: string;
  weeks: number;
}

function planContext(p: Protocol): PlanContext {
  const ticket =
    p.tvl_usd >= 500_000_000 ? '$2,500-$10,000' :
    p.tvl_usd >= 100_000_000 ? '$1,000-$5,000' :
    p.tvl_usd >= 25_000_000 ? '$500-$2,500' : '$250-$1,000';
  const chain = p.chains[0] ?? 'its home chain';
  const gas = chain === 'Ethereum' ? '$60-$150 of gas' :
    chain === 'Bitcoin' ? '$40-$100 of network fees' : '$5-$25 of gas';
  return {
    name: p.name,
    chain,
    secondChain: p.chains.length > 1 ? p.chains[1]! : null,
    ticket,
    gas,
    weeks: p.tvl_usd >= 100_000_000 ? 12 : 8,
  };
}

const CORE_ACTION: Record<string, (c: PlanContext) => string> = {
  Dexs: (c) => `Provide liquidity in ${c.name}'s deepest stable or blue-chip pair on ${c.chain} with ${c.ticket}, split across two pools so one pool's incentives ending does not strand you.`,
  Lending: (c) => `Supply ${c.ticket} of a major stablecoin or ETH to ${c.name} on ${c.chain}, then borrow about 30% against it and re-supply once; a two-sided position reads as a real user, not a parked deposit.`,
  'Risk Curators': (c) => `Deposit ${c.ticket} into one of ${c.name}'s curated vaults on ${c.chain} and leave it through at least one full rebalancing cycle; curators reward sticky, not hot, capital.`,
  'Onchain Capital Allocator': (c) => `Allocate ${c.ticket} through ${c.name} on ${c.chain} into its flagship strategy and keep the position open across a full quarter-end, when allocator snapshots are usually taken.`,
  RWA: (c) => `Buy or deposit ${c.ticket} into ${c.name}'s tokenized real-world-asset product on ${c.chain} after checking the issuer, redemption terms and any KYC gate; RWA positions are sticky by design, so size once, correctly.`,
  Yield: (c) => `Deposit ${c.ticket} into ${c.name}'s main yield vault on ${c.chain} and auto-compound; claim any points or boosts weekly so the account shows a heartbeat, not a single deposit.`,
  'Yield Aggregator': (c) => `Route ${c.ticket} through ${c.name}'s highest-TVL strategy on ${c.chain} rather than its highest-APY one; durability beats a teaser rate that empties the vault.`,
  Derivatives: (c) => `Open small, hedged positions on ${c.name} on ${c.chain} — ${c.ticket} of margin, delta-neutral where possible — and trade at least twice a week; volume and open interest are what derivatives protocols can measure.`,
  CDP: (c) => `Mint ${c.name}'s stablecoin against ${c.ticket} of collateral on ${c.chain}, keeping the health factor above 1.6, and hold the minted stablecoin in-protocol instead of selling it immediately.`,
  Restaking: (c) => `Restake ${c.ticket} of ETH or LSTs through ${c.name} on ${c.chain}, delegate to an operator with a clean record, and accept the unbonding period in writing before you deposit.`,
  'Basis Trading': (c) => `Deposit ${c.ticket} into ${c.name}'s basis or delta-neutral vault on ${c.chain} and stay through one full funding-rate cycle; exiting on the first negative week marks the wallet as mercenary.`,
  Chain: (c) => `Bridge ${c.ticket} onto ${c.name}'s network, then use two or three native apps there weekly; a chain rewards wallets that live on it, not wallets that visited once.`,
  Payments: (c) => `Route real payments through ${c.name} weekly — even $25-$100 at a time — and keep a working balance of ${c.ticket} in it; payment protocols can only reward flow they can see.`,
  Insurance: (c) => `Buy a small cover policy through ${c.name} on ${c.chain} (${c.ticket} of cover is plenty) and, if the pool allows it, underwrite a second small position; both sides of the book count.`,
  'Staking Pool': (c) => `Stake ${c.ticket} with ${c.name} on ${c.chain} for at least one full reward epoch and claim or restake the rewards instead of letting them sit unclaimed.`,
  'Governance Incentives': (c) => `Deposit ${c.ticket} through ${c.name} on ${c.chain}, vote in every governance round that opens, and keep a one-line note of each vote; participation history is the asset here.`,
  Launchpad: (c) => `Keep ${c.ticket} staked or deposited in ${c.name} on ${c.chain} to hold tier status, and join at least one launch with a small ticket rather than only holding for a snapshot.`,
  Privacy: (c) => `Use ${c.name} on ${c.chain} for a few genuine, lawful transfers of $100-$500 and keep the compliance keys or viewing keys the protocol issues; privacy tools reward real usage, not wash volume.`,
  Indexes: (c) => `Buy and hold ${c.ticket} of ${c.name}'s index product on ${c.chain}, rebalancing only when the index itself does; index holders are measured by holding period.`,
  Farm: (c) => `Farm ${c.name}'s main pool on ${c.chain} with ${c.ticket}, harvest weekly, and compound half of each harvest back in so the position grows instead of being strip-mined.`,
  'Liquidity Manager': (c) => `Deposit ${c.ticket} into ${c.name}'s managed liquidity vault on ${c.chain} and leave the range management to it for at least a month; churn defeats the product you are farming.`,
  'CeDeFi': (c) => `Deposit ${c.ticket} into ${c.name} on ${c.chain} only after reading who custodies the assets and how withdrawals work; CeDeFi yield is a counterparty claim, so cap the ticket and test a withdrawal early.`,
  'Stablecoin Wrapper': (c) => `Wrap ${c.ticket} of stablecoins through ${c.name} on ${c.chain} and use the wrapped asset in one partner protocol, so the balance shows up in two places at once.`,
  'Collateral Markets': (c) => `Post ${c.ticket} of collateral in ${c.name} on ${c.chain} and secure or back one active service with it; idle collateral that secures nothing earns nothing.`,
  Synthetics: (c) => `Mint or trade ${c.ticket} of synthetic exposure on ${c.name} on ${c.chain}, keeping collateral ratios conservative, and settle or roll the position on schedule.`,
};

function farmSteps(p: Protocol): string[] {
  const c = planContext(p);
  const category = p.category ?? 'Uncategorized';
  const core = (CORE_ACTION[category] ?? ((x: PlanContext) =>
    `Deposit or transact ${x.ticket} through ${x.name}'s core product on ${x.chain} — the action its TVL is counted from — rather than a side quest or a referral loop.`))(c);
  const steps = [
    `Verify ${c.name} from its official site and docs before touching funds: confirm the ${c.chain} contract addresses, check whether a points program is actually running, and budget ${c.gas} for the whole campaign.`,
    core,
    c.secondChain !== null
      ? `Repeat a smaller version on ${c.secondChain} (about a third of the ticket): ${c.name} runs on ${p.chains.length} chains, and multi-chain wallets are harder to dismiss as one-off farmers.`
      : `Add a second, different action inside ${c.name} on ${c.chain} — a swap, a vote, a claim — so the wallet's history is not a single deposit with a date on it.`,
    `Stay ${c.weeks} weeks minimum: touch the position once a week (claim, compound, top up or vote), keep screenshots or tx hashes of each action, and never split across sybil wallets — one honest wallet beats ten flagged ones.`,
    `Re-check monthly: if ${c.name}'s TVL falls more than 25% from ${money(p.tvl_usd)} or withdrawals pause, exit in stages; if a token or points conversion is announced, claim promptly and re-read the vesting terms before selling anything.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 597)}...` : s));
}

// ------------------------------------------------------------------- scoring

function signalsAndRisks(p: Protocol, age: number | null, watchlist: boolean): { signals: string[]; risks: string[] } {
  const signals: string[] = [];
  const risks: string[] = [];
  if (watchlist) signals.push('On the house watchlist: $50M+ TVL, no token recorded');
  else if (p.tvl_usd >= 50_000_000) signals.push('Above the $50M floor but left off the watchlist by the house rule');
  else signals.push('Early: below the $50M watchlist floor, found by the radar');
  if (p.change_7d !== null && p.change_7d >= 5) signals.push(`TVL growing fast: +${p.change_7d.toFixed(1)}% in 7 days`);
  if (age !== null && age >= 730) signals.push(`Running ${Math.floor(age / 365)}+ years with no token recorded`);
  if (p.chains.length >= 5) signals.push(`Distributed across ${p.chains.length} chains`);
  if (p.change_7d !== null && p.change_7d <= -10) risks.push(`TVL fell ${Math.abs(p.change_7d).toFixed(1)}% in 7 days — check why before depositing`);
  if (age !== null && age < 90) risks.push(`Only ${age} days since DefiLlama began tracking it — thin track record`);
  if (age === null) risks.push('No listing date in the snapshot — age unverified');
  if (p.chains.length === 1) risks.push(`Single-chain (${p.chains[0]}): chain risk is protocol risk`);
  if (p.tvl_usd >= 1_000_000_000) risks.push('Mega-TVL: crowded farm, any future allocation is split widely');
  if (risks.length === 0) risks.push('No snapshot red flags; smart-contract and custody risk still apply');
  return { signals, risks };
}

export interface Radar {
  as_of: string;
  source: string;
  floor_usd: number;
  universe: { protocols: number; tokenized: number; eligible: number; watchlist: number; peer_count: number };
  global_multiple: number;
  category_multiples: { category: string; peers: number; median: number; multiple: number }[];
  rows: Row[];
}

/** Build the ranked board plus the dashboard payload from one snapshot. */
export function buildRadar(snapshot: Snapshot): Radar {
  const peers = peerStats(snapshot.protocols);
  const watchlist = new Set(snapshot.watchlist);
  const eligible = snapshot.protocols.filter(isEligible);

  const scored = eligible.map((p) => {
    const category = p.category ?? 'Uncategorized';
    const peer = peers.byCategory.get(category);
    const multiple = peer?.multiple ?? clamp(peers.globalMedian, 0.02, 2.5);
    const age = ageDays(p, snapshot.as_of);
    const saturation = (p.tvl_usd / 100_000_000) ** -0.06;
    const growth = p.change_7d === null ? 1 : Math.exp(0.012 * clamp(p.change_7d, -30, 30));
    const maturity = age === null ? 0.91 : 0.82 + 0.18 * (1 - Math.exp(-(age / 365) / 1.5));
    const breadth = Math.min(1.12, 1 + 0.03 * Math.log2(Math.max(1, p.chains.length)));
    const implied = Math.max(1, Math.round(p.tvl_usd * multiple * saturation * growth * maturity * breadth));
    // Band width follows evidence: thin peer sets and missing fields widen it.
    const width = clamp(0.55 - 0.04 * Math.min(8, peer?.count ?? 0)
      + (p.change_7d === null ? 0.08 : 0) + (age === null ? 0.08 : 0), 0.22, 0.75);
    const { signals, risks } = signalsAndRisks(p, age, watchlist.has(p.slug));
    return {
      p, category, age, multiple, peer, implied, width, signals, risks,
      factors: {
        saturation: round(saturation, 4), growth: round(growth, 4),
        maturity: round(maturity, 4), breadth: round(breadth, 4),
      },
    };
  });

  // Rank by implied value; slug breaks ties so two runs write identical bytes.
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));

  const logMin = Math.log(Math.max(1, scored[scored.length - 1]?.implied ?? 1));
  const logMax = Math.log(Math.max(2, scored[0]?.implied ?? 2));
  const rows: Row[] = scored.map((s, i) => {
    const valuePart = logMax > logMin ? (Math.log(s.implied) - logMin) / (logMax - logMin) : 0.5;
    const growthPart = s.p.change_7d === null ? 0.5 : clamp((s.p.change_7d + 15) / 30, 0, 1);
    const maturityPart = s.age === null ? 0.5 : clamp(s.age / 1095, 0, 1);
    const breadthPart = clamp(Math.log2(Math.max(1, s.p.chains.length)) / 4, 0, 1);
    const score = Math.round(100 * (0.55 * valuePart + 0.2 * growthPart + 0.15 * maturityPart + 0.1 * breadthPart));
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      listed_at: s.p.listed_at,
      age_days: s.age,
      watchlist: watchlist.has(s.p.slug),
      implied_value_usd: s.implied,
      band_low_usd: Math.max(1, Math.round(s.implied * (1 - s.width))),
      band_high_usd: Math.round(s.implied * (1 + s.width)),
      peer_multiple: round(s.multiple, 4),
      peer_count: s.peer?.count ?? 0,
      peer_median_raw: s.peer ? round(s.peer.median, 4) : null,
      factors: s.factors,
      score,
      signals: s.signals,
      risks: s.risks,
      farm_steps: farmSteps(s.p),
    };
  });

  return {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    universe: {
      protocols: snapshot.protocols.length,
      tokenized: snapshot.protocols.filter(recordsToken).length,
      eligible: eligible.length,
      watchlist: snapshot.watchlist.length,
      peer_count: peers.globalCount,
    },
    global_multiple: round(peers.globalMedian, 4),
    category_multiples: [...peers.byCategory.entries()]
      .map(([category, v]) => ({ category, peers: v.count, median: round(v.median, 4), multiple: round(v.multiple, 4) }))
      .sort((a, b) => b.peers - a.peers || (a.category < b.category ? -1 : 1)),
    rows,
  };
}

/** The gate's board rules, checked locally so a bad board fails before writing. */
export function boardIssue(rows: Row[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `${rows.length} rows, want 100-4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let previous = Number.POSITIVE_INFINITY;
  for (const [i, row] of rows.entries()) {
    if (!slugs.has(row.slug)) return `row ${i + 1}: slug ${row.slug} is not in the snapshot`;
    if (seen.has(row.slug)) return `slug ${row.slug} appears twice`;
    seen.add(row.slug);
    if (row.rank !== i + 1) return `row ${i + 1}: rank ${row.rank}`;
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) return `${row.slug}: bad implied value`;
    if (row.implied_value_usd > previous) return `${row.slug}: implied value rises with rank`;
    previous = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `${row.slug}: farm_steps count`;
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `${row.slug}: farm step of ${len} characters`;
    }
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist slug ${slug} is missing from the board`;
  }
  return null;
}
