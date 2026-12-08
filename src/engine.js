/* Hisaab engine: deterministic, dependency-free trade accounting for Indian markets.
   Everything runs in the browser. No network calls. */
const Hisaab = (() => {
  // ---------- rate tables (dated) ----------
  // STT. Sources: Finance Act 2023, Finance (No.2) Act 2024 (1 Oct 2024), Finance Act 2026 (1 Apr 2026).
  function sttRate(kind, side, date) {
    if (kind === 'EQD') return 0.001;                       // 0.1% buy & sell
    if (kind === 'EQI') return side === 'S' ? 0.00025 : 0;  // 0.025% sell
    if (side !== 'S') return 0;
    if (kind === 'FUT') return date < '2023-04-01' ? 0.0001 : date < '2024-10-01' ? 0.000125 : date < '2026-04-01' ? 0.0002 : 0.0005;
    if (kind === 'OPT') return date < '2023-04-01' ? 0.0005 : date < '2024-10-01' ? 0.000625 : date < '2026-04-01' ? 0.001 : 0.0015; // on premium
    return 0;
  }
  // Exchange transaction charges (incl. NSE IPFT where the broker shows it bundled).
  function txnRate(kind, exch, date) {
    const eq = kind === 'EQD' || kind === 'EQI';
    if (exch === 'BSE') {
      if (eq) return 0.0000375;
      if (kind === 'FUT') return 0;
      return date < '2024-10-01' ? 0.000495 : 0.000325;
    }
    const t = date < '2023-04-01' ? [0.0000345, 0.00002, 0.00053]
      : date < '2024-04-01' ? [0.0000325, 0.000019, 0.0005]
      : date < '2024-10-01' ? [0.0000322, 0.0000188, 0.000495]
      : [0.0000307, 0.0000183, 0.0003553];
    return eq ? t[0] : kind === 'FUT' ? t[1] : t[2];
  }
  const STAMP = { EQD: 0.00015, EQI: 0.00003, FUT: 0.00002, OPT: 0.00003 }; // buy side only
  const SEBI = 0.000001; // ₹10 per crore
  const GST = 0.18;

  const PLANS = {
    zerodha: { label: 'Zerodha', EQD: { pct: 0, cap: 0 }, EQI: { pct: 0.0003, cap: 20 }, FUT: { pct: 0.0003, cap: 20 }, OPT: { flat: 20 }, dp: 15.34 },
    flat20: { label: 'Flat ₹20 on every order', EQD: { flat: 20 }, EQI: { flat: 20 }, FUT: { flat: 20 }, OPT: { flat: 20 }, dp: 15.34 },
    zero: { label: 'Statutory only (no brokerage)', EQD: { pct: 0, cap: 0 }, EQI: { pct: 0, cap: 0 }, FUT: { pct: 0, cap: 0 }, OPT: { flat: 0 }, dp: 0 },
  };
  function brokerage(plan, kind, value) {
    const r = plan[kind];
    if (!r) return 0;
    if (r.flat != null) return r.flat;
    let b = value * (r.pct || 0);
    if (r.cap > 0) b = Math.min(b, r.cap);
    if (r.min > 0) b = Math.max(b, r.min);
    return b;
  }

  // ---------- dates ----------
  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const pad = n => String(n).padStart(2, '0');
  function parseDateTime(s) {
    if (s == null) return null;
    s = String(s).trim();
    if (!s) return null;
    let m, y, mo, d, rest = '';
    if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(.*)$/))) { y = +m[1]; mo = +m[2]; d = +m[3]; rest = m[4]; }
    else if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(.*)$/))) { d = +m[1]; mo = +m[2]; y = +m[3]; rest = m[4]; }
    else if ((m = s.match(/^(\d{1,2})[-\s/]([A-Za-z]{3})[A-Za-z]*[-\s/,]+(\d{2,4})(.*)$/))) { d = +m[1]; mo = MONTHS[m[2].toLowerCase()]; y = +m[3]; rest = m[4]; }
    else if ((m = s.match(/^([A-Za-z]{3})[A-Za-z]*\s+(\d{1,2}),?\s+(\d{4})(.*)$/))) { mo = MONTHS[m[1].toLowerCase()]; d = +m[2]; y = +m[3]; rest = m[4]; }
    else return null;
    if (y < 100) y += 2000;
    if (!mo || mo > 12 || d < 1 || d > 31) return null;
    return { date: `${y}-${pad(mo)}-${pad(d)}`, time: parseTime(rest) };
  }
  function parseTime(s) {
    const m = String(s || '').match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?/);
    if (!m) return null;
    let h = +m[1];
    if (m[4]) { const pm = /p/i.test(m[4]); if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
    return `${pad(h)}:${m[2]}:${m[3] || '00'}`;
  }
  function fyOf(date) {
    const y = +date.slice(0, 4), mo = +date.slice(5, 7);
    const s = mo >= 4 ? y : y - 1;
    return `FY ${s}-${String(s + 1).slice(2)}`;
  }
  function fyStart(fy) { return +fy.slice(3, 7); }
  function plusOneYear(date) {
    let y = +date.slice(0, 4) + 1, md = date.slice(5);
    if (md === '02-29') md = '02-28';
    return `${y}-${md}`;
  }
  const isLongTerm = (buy, sell) => sell > plusOneYear(buy); // held for MORE than 12 months
  const tsOf = (date, time) => Date.parse(`${date}T${time || '09:15:00'}Z`);

  // ---------- CSV ----------
  function parseCSV(text) {
    const rows = []; let row = [], f = '', q = false;
    text = String(text).replace(/^\uFEFF/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
        else f += c;
      } else if (c === '"') q = true;
      else if (c === ',' || c === '\t' || c === ';') { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(f); f = '';
        if (row.some(x => x.trim() !== '')) rows.push(row);
        row = [];
      } else f += c;
    }
    row.push(f);
    if (row.some(x => x.trim() !== '')) rows.push(row);
    return rows;
  }
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const ALIASES = {
    symbol: ['symbol', 'tradingsymbol', 'scripname', 'scrip', 'stockname', 'securityname', 'instrument', 'contract', 'name', 'stock'],
    date: ['tradedate', 'date', 'tradedatetime', 'datetime', 'orderexecutiontime', 'executiontime', 'tradetime', 'time'],
    time: ['orderexecutiontime', 'tradetime', 'executiontime', 'ordertime', 'time'],
    side: ['tradetype', 'buysell', 'side', 'transactiontype', 'action', 'buyorsell', 'txntype', 'type'],
    qty: ['quantity', 'qty', 'tradedqty', 'filledqty', 'tradedquantity', 'units'],
    price: ['price', 'tradeprice', 'tradedprice', 'executionprice', 'rate', 'averageprice', 'avgprice'],
    exch: ['exchange', 'exch'],
    segment: ['segment', 'instrumenttype', 'series'],
    orderId: ['orderid', 'orderno', 'ordernumber', 'exchangeorderid'],
    tradeId: ['tradeid', 'tradeno', 'tradenumber'],
  };
  function detectColumns(header) {
    const h = header.map(norm), used = new Set(), map = {};
    for (const key of Object.keys(ALIASES)) {
      for (const a of ALIASES[key]) {
        const i = h.findIndex((x, j) => x === a && !(used.has(j) && key !== 'time'));
        if (i >= 0) { map[key] = i; if (key !== 'date') used.add(i); break; }
      }
    }
    if (map.time === map.date) delete map.time;
    return map;
  }
  function classify(symbol, segment, exchange) {
    const s = symbol.toUpperCase().replace(/\s+/g, '');
    const seg = String(segment || '').toUpperCase();
    const ex = String(exchange || '').toUpperCase();
    const exch = /BSE|BFO/.test(ex) || /BFO/.test(seg) ? 'BSE' : 'NSE';
    const fno = /FO|DERIV|FUT|OPT/.test(seg) || /FO/.test(ex);
    const cash = !fno && /EQ|CASH|^BE$|^BZ$/.test(seg);
    if (!cash && /\d(CE|PE)$/.test(s)) return { kind: 'OPT', exch, sym: s };
    if (!cash && /\d[A-Z]{3}FUT$|FUT$/.test(s) && (fno || /\d/.test(s))) return { kind: 'FUT', exch, sym: s };
    if (fno) return { kind: /(CE|PE)$/.test(s) ? 'OPT' : 'FUT', exch, sym: s };
    return { kind: 'EQ', exch, sym: s.replace(/-(EQ|BE|BZ|SM|ST)$/, '') };
  }
  const num = v => { const n = Number(String(v ?? '').replace(/[,₹\s]/g, '')); return isFinite(n) ? n : NaN; };

  function parseTradebook(text) {
    const rows = parseCSV(text);
    let hi = -1, map = null;
    for (let i = 0; i < Math.min(rows.length, 40); i++) {
      const m = detectColumns(rows[i]);
      if (m.symbol != null && m.qty != null && m.price != null && m.side != null && m.date != null) { hi = i; map = m; break; }
    }
    if (hi < 0) return { trades: [], errors: ['Could not find the columns we need (symbol, date, buy/sell, quantity, price). Download the tradebook CSV from your broker\'s back office (Zerodha Console → Reports → Tradebook) or use the template.'], skipped: 0 };
    const trades = [], errors = []; let skipped = 0;
    for (let i = hi + 1; i < rows.length; i++) {
      const r = rows[i];
      const get = k => (map[k] != null ? r[map[k]] : '');
      const sym = String(get('symbol')).trim();
      const sideRaw = String(get('side')).trim();
      const qty = Math.abs(num(get('qty'))), price = num(get('price'));
      const dt = parseDateTime(get('date'));
      if (!sym || !dt || !(qty > 0) || !(price >= 0) || !/^(b|s)/i.test(sideRaw)) { skipped++; continue; }
      const time = (map.time != null && parseTime(get('time'))) || dt.time || null;
      const c = classify(sym, get('segment'), get('exch'));
      trades.push({
        idx: trades.length, sym: c.sym, kind: c.kind, exch: c.exch,
        side: /^b/i.test(sideRaw) ? 'B' : 'S', qty, price, date: dt.date, time,
        ts: tsOf(dt.date, time), orderId: String(get('orderId') || '').trim(), tradeId: String(get('tradeId') || '').trim(),
      });
    }
    // Drop exact duplicate fills (same trade id) — common when two exports overlap.
    const seen = new Set(), out = [];
    for (const t of trades) {
      const k = t.tradeId ? `${t.exch}|${t.tradeId}|${t.sym}` : null;
      if (k && seen.has(k)) { skipped++; continue; }
      if (k) seen.add(k);
      out.push(t);
    }
    out.forEach((t, i) => (t.idx = i));
    return { trades: out, errors, skipped, columns: map, headerRow: hi };
  }

  // ---------- charges ----------
  function statutory(p) {
    const v = p.qty * p.price;
    return {
      stt: v * sttRate(p.kind, p.side, p.date),
      txn: v * txnRate(p.kind, p.exch, p.date),
      sebi: v * SEBI,
      stamp: p.side === 'B' ? v * STAMP[p.kind] : 0,
    };
  }

  // ---------- core analysis ----------
  function analyze(rawTrades, opts = {}) {
    const plan = opts.plan || PLANS.zerodha;
    const settlements = opts.settlements || {};
    const trades = [...rawTrades].sort((a, b) => a.ts - b.ts || a.idx - b.idx);

    // 1. Split equity into intraday (same-day square-off) and delivery portions.
    const portions = [];
    const eqDay = new Map();
    for (const t of trades) if (t.kind === 'EQ') {
      const k = `${t.sym}|${t.date}`;
      if (!eqDay.has(k)) eqDay.set(k, { B: 0, S: 0 });
      eqDay.get(k)[t.side] += t.qty;
    }
    const intraLeft = new Map();
    for (const [k, v] of eqDay) { const iq = Math.min(v.B, v.S); intraLeft.set(k, { B: iq, S: iq }); }
    for (const t of trades) {
      const base = { tradeIdx: t.idx, sym: t.sym, exch: t.exch, side: t.side, price: t.price, date: t.date, time: t.time, ts: t.ts, orderId: t.orderId || `t${t.idx}` };
      if (t.kind === 'EQ') {
        const left = intraLeft.get(`${t.sym}|${t.date}`);
        const iq = Math.min(left[t.side], t.qty);
        left[t.side] -= iq;
        if (iq > 0) portions.push({ ...base, kind: 'EQI', qty: iq });
        if (t.qty - iq > 0) portions.push({ ...base, kind: 'EQD', qty: t.qty - iq });
      } else portions.push({ ...base, kind: t.kind, qty: t.qty });
    }
    portions.forEach((p, i) => { p.id = i; p.value = p.qty * p.price; Object.assign(p, statutory(p)); p.brokerage = 0; p.dp = 0; });

    // 2. Brokerage per executed order (per order × product), split across fills by value.
    const orders = new Map();
    for (const p of portions) { const k = `${p.orderId}|${p.kind}|${p.side}|${p.sym}`; if (!orders.has(k)) orders.set(k, []); orders.get(k).push(p); }
    for (const ps of orders.values()) {
      const v = ps.reduce((s, p) => s + p.value, 0);
      const b = brokerage(plan, ps[0].kind, v);
      for (const p of ps) p.brokerage = v > 0 ? b * (p.value / v) : b / ps.length;
    }
    // 3. DP charge once per scrip per day of delivery sell.
    const dpGroups = new Map();
    for (const p of portions) if (p.kind === 'EQD' && p.side === 'S') { const k = `${p.sym}|${p.date}`; if (!dpGroups.has(k)) dpGroups.set(k, []); dpGroups.get(k).push(p); }
    for (const ps of dpGroups.values()) { const q = ps.reduce((s, p) => s + p.qty, 0); for (const p of ps) p.dp = (plan.dp || 0) * (p.qty / q); }
    for (const p of portions) {
      p.gst = GST * (p.brokerage + p.txn + p.sebi);
      p.charges = p.brokerage + p.stt + p.txn + p.sebi + p.stamp + p.gst + p.dp;
      p.chargesExStt = p.charges - p.stt;
    }

    // 4. FIFO matching.
    const books = new Map(), closed = [], unmatched = [];
    const bookKey = p => p.kind === 'EQI' ? `EQI|${p.sym}|${p.date}` : `${p.kind}|${p.exch}|${p.sym}`;
    function process(p, synthetic) {
      const key = bookKey(p);
      if (!books.has(key)) books.set(key, []);
      const book = books.get(key);
      let q = p.qty;
      const cpu = synthetic ? 0 : p.charges / p.qty, cpuX = synthetic ? 0 : p.chargesExStt / p.qty;
      while (q > 1e-9 && book.length && book[0].side !== p.side) {
        const lot = book[0], m = Math.min(q, lot.qty);
        const long = lot.side === 'B';
        closed.push({
          kind: p.kind, sym: p.sym, exch: p.exch, qty: m, dir: long ? 'L' : 'S',
          entryPrice: lot.price, exitPrice: p.price, entryDate: lot.date, exitDate: p.date, entryTs: lot.ts, exitTs: p.ts,
          entryPortion: lot.pid, exitPortion: p.id ?? `settle|${key}`, settled: !!synthetic,
          gross: (long ? p.price - lot.price : lot.price - p.price) * m,
          charges: (lot.cpu + cpu) * m, chargesExStt: (lot.cpuX + cpuX) * m,
          entryValue: lot.price * m,
        });
        lot.qty -= m; q -= m;
        if (lot.qty <= 1e-9) book.shift();
      }
      if (q > 1e-9) {
        if (p.kind === 'EQD' && p.side === 'S') unmatched.push({ sym: p.sym, qty: q, price: p.price, date: p.date });
        else book.push({ qty: q, price: p.price, date: p.date, ts: p.ts, side: p.side, cpu, cpuX, pid: p.id });
      }
    }
    for (const p of portions) process(p, false);

    // 5. Expiry / manual settlements for open F&O positions.
    const settleDate = opts.settleDate;
    for (const [key, book] of books) {
      if (!book.length || !(key.startsWith('FUT|') || key.startsWith('OPT|'))) continue;
      const s = settlements[key];
      if (s && isFinite(s.price)) {
        const [kind, exch, sym] = key.split('|');
        const net = book.reduce((a, l) => a + (l.side === 'B' ? l.qty : -l.qty), 0);
        const date = s.date || settleDate || book[book.length - 1].date;
        process({ kind, exch, sym, side: net > 0 ? 'S' : 'B', qty: Math.abs(net), price: +s.price, date, ts: tsOf(date, '15:30:00'), id: `settle|${key}` }, true);
      }
    }
    const open = [];
    for (const [key, book] of books) if (book.length) {
      const [kind, exch, sym] = key.split('|');
      const qty = book.reduce((a, l) => a + (l.side === 'B' ? l.qty : -l.qty), 0);
      const cost = book.reduce((a, l) => a + l.qty * l.price, 0);
      open.push({ key, kind, exch, sym, qty, avg: cost / book.reduce((a, l) => a + l.qty, 0), since: book[0].date, lots: book.map(l => ({ ...l })) });
    }

    // 6. Round trips (one per exit fill).
    const rtMap = new Map();
    for (const c of closed) {
      const k = c.exitPortion;
      if (!rtMap.has(k)) rtMap.set(k, { kind: c.kind, sym: c.sym, dir: c.dir, qty: 0, gross: 0, charges: 0, entryValue: 0, entryTs: c.entryTs, exitTs: c.exitTs, exitDate: c.exitDate, entryDate: c.entryDate, settled: c.settled });
      const r = rtMap.get(k);
      r.qty += c.qty; r.gross += c.gross; r.charges += c.charges; r.entryValue += c.entryValue;
      r.entryTs = Math.min(r.entryTs, c.entryTs);
      if (c.entryDate < r.entryDate) r.entryDate = c.entryDate;
    }
    const roundTrips = [...rtMap.values()].map(r => ({ ...r, net: r.gross - r.charges })).sort((a, b) => a.exitTs - b.exitTs);

    const fys = [...new Set([...portions.map(p => fyOf(p.date)), ...closed.map(c => fyOf(c.exitDate))])].sort();
    return { portions, closed, roundTrips, open, unmatched, fys, plan, tradeCount: trades.length };
  }

  // ---------- per-FY statement ----------
  const KINDS = ['EQD', 'EQI', 'FUT', 'OPT'];
  const KIND_LABEL = { EQD: 'Delivery', EQI: 'Intraday', FUT: 'Futures', OPT: 'Options' };
  function statement(res, fy) {
    const out = {};
    const blank = () => ({ gross: 0, brokerage: 0, stt: 0, txn: 0, gst: 0, sebi: 0, stamp: 0, dp: 0, charges: 0, turnover: 0, trades: 0 });
    for (const k of KINDS) out[k] = blank();
    out.total = blank();
    for (const p of res.portions) if (fyOf(p.date) === fy) {
      for (const o of [out[p.kind], out.total]) {
        for (const f of ['brokerage', 'stt', 'txn', 'gst', 'sebi', 'stamp', 'dp', 'charges']) o[f] += p[f];
        o.turnover += p.value; o.trades += 1;
      }
    }
    for (const c of res.closed) if (fyOf(c.exitDate) === fy) { out[c.kind].gross += c.gross; out.total.gross += c.gross; }
    for (const k of [...KINDS, 'total']) out[k].net = out[k].gross - out[k].charges;
    return out;
  }

  // ---------- tax ----------
  function taxReport(res, fy) {
    const lots = res.closed.filter(c => c.kind === 'EQD' && fyOf(c.exitDate) === fy).map(c => {
      const lt = isLongTerm(c.entryDate, c.exitDate);
      const newRegime = c.exitDate >= '2024-07-23';
      return {
        ...c, term: lt ? 'LTCG' : 'STCG',
        buyValue: c.entryPrice * c.qty, sellValue: c.exitPrice * c.qty,
        expenses: c.chargesExStt, // STT is not deductible against capital gains
        gain: c.gross - c.chargesExStt,
        rate: lt ? (newRegime ? 0.125 : 0.10) : (newRegime ? 0.20 : 0.15),
        grandfather: lt && c.entryDate < '2018-02-01',
        days: Math.round((Date.parse(c.exitDate) - Date.parse(c.entryDate)) / 864e5),
      };
    }).sort((a, b) => a.exitDate.localeCompare(b.exitDate) || a.sym.localeCompare(b.sym));

    // Buckets by rate; set-off per Income-tax rules: ST loss → ST then LT gains; LT loss → LT gains only.
    const b = { ST20: 0, ST15: 0, LT125: 0, LT10: 0 };
    for (const l of lots) b[(l.term === 'STCG' ? 'ST' : 'LT') + (l.rate === 0.2 ? '20' : l.rate === 0.15 ? '15' : l.rate === 0.125 ? '125' : '10')] += l.gain;
    const rawST = b.ST20 + b.ST15, rawLT = b.LT125 + b.LT10;
    const take = (keys, loss) => { for (const k of keys) { if (loss <= 0) break; if (b[k] > 0) { const u = Math.min(b[k], loss); b[k] -= u; loss -= u; } } return loss; };
    // net within ST, within LT
    let stLoss = 0, ltLoss = 0;
    for (const k of ['ST20', 'ST15']) if (b[k] < 0) { stLoss -= b[k]; b[k] = 0; }
    for (const k of ['LT125', 'LT10']) if (b[k] < 0) { ltLoss -= b[k]; b[k] = 0; }
    stLoss = take(['ST20', 'ST15'], stLoss);
    stLoss = take(['LT125', 'LT10'], stLoss);
    ltLoss = take(['LT125', 'LT10'], ltLoss);
    const exemption = fyStart(fy) >= 2024 ? 125000 : 100000;
    let ex = exemption; const exUsed0 = ex;
    for (const k of ['LT125', 'LT10']) { const u = Math.min(b[k], ex); b[k] -= u; ex -= u; }
    const tax = b.ST20 * 0.2 + b.ST15 * 0.15 + b.LT125 * 0.125 + b.LT10 * 0.10;

    const st = statement(res, fy);
    const intraday = st.EQI.net, fno = st.FUT.net + st.OPT.net;
    const fnoRT = res.roundTrips.filter(r => (r.kind === 'FUT' || r.kind === 'OPT') && fyOf(r.exitDate) === fy);
    const fnoTurnover = fnoRT.reduce((s, r) => s + Math.abs(r.gross), 0);
    return {
      lots, rawST, rawLT, taxable: { ...b }, exemption, exemptionUsed: exUsed0 - ex, tax,
      carryForward: { st: stLoss, lt: ltLoss },
      intraday, fno, fnoTurnover, fnoTrades: fnoRT.length,
      grandfatherCount: lots.filter(l => l.grandfather).length,
    };
  }

  // ---------- behaviour ----------
  function behaviour(res, fy, kinds = ['EQI', 'FUT', 'OPT']) {
    const rts = res.roundTrips.filter(r => kinds.includes(r.kind) && fyOf(r.exitDate) === fy);
    if (!rts.length) return null;
    const wins = rts.filter(r => r.net > 0), losses = rts.filter(r => r.net <= 0);
    const sum = (a, f) => a.reduce((s, r) => s + f(r), 0);
    const avgWin = wins.length ? sum(wins, r => r.net) / wins.length : 0;
    const avgLoss = losses.length ? sum(losses, r => r.net) / losses.length : 0;
    const grossTotal = sum(rts, r => r.gross), chargesTotal = sum(rts, r => r.charges);

    // Revenge entries: a new position opened within 15 min of closing a losing trade.
    const byEntry = [...rts].sort((a, b) => a.entryTs - b.entryTs);
    const byExit = [...rts].sort((a, b) => a.exitTs - b.exitTs);
    const WINDOW = 15 * 60 * 1000;
    let revenge = [], sizeUp = 0, afterLoss = 0;
    for (const r of byEntry) {
      let prev = null;
      for (const x of byExit) { if (x === r) continue; if (x.exitTs <= r.entryTs) prev = x; else break; }
      if (!prev || prev.net >= 0) continue;
      afterLoss++;
      if (r.entryTs - prev.exitTs <= WINDOW && r.entryTs - prev.exitTs >= 0 && sameDay(prev.exitTs, r.entryTs)) revenge.push(r);
      if (r.entryValue > 1.5 * prev.entryValue) sizeUp++;
    }
    const others = rts.filter(r => !revenge.includes(r));

    const costFlips = rts.filter(r => r.gross > 0 && r.net <= 0);

    // Holding-time buckets
    const buckets = [['Under 5 min', 0, 5], ['5–30 min', 5, 30], ['30 min–2 hr', 30, 120], ['Over 2 hr, same day', 120, Infinity, true], ['Overnight or longer', 0, Infinity, false, true]];
    const hold = buckets.map(([label, lo, hi, sameDayOnly, multi]) => {
      const a = rts.filter(r => {
        const mins = (r.exitTs - r.entryTs) / 60000, sd = sameDay(r.entryTs, r.exitTs);
        if (multi) return !sd;
        return sd && mins >= lo && mins < hi;
      });
      return { label, n: a.length, net: sum(a, r => r.net), winRate: a.length ? a.filter(r => r.net > 0).length / a.length : 0 };
    });

    // Entry hour
    const hours = new Map();
    for (const r of rts) { const h = new Date(r.entryTs).getUTCHours(); if (!hours.has(h)) hours.set(h, { hour: h, n: 0, net: 0 }); const o = hours.get(h); o.n++; o.net += r.net; }
    const byHour = [...hours.values()].sort((a, b) => a.hour - b.hour);

    // Daily equity curve & drawdown
    const days = new Map();
    for (const r of byExit) { if (!days.has(r.exitDate)) days.set(r.exitDate, { date: r.exitDate, net: 0, n: 0 }); const d = days.get(r.exitDate); d.net += r.net; d.n++; }
    const daily = [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
    let cum = 0, peak = 0, maxDD = 0;
    for (const d of daily) { cum += d.net; d.cum = cum; peak = Math.max(peak, cum); maxDD = Math.max(maxDD, peak - cum); }
    const counts = daily.map(d => d.n).sort((a, b) => a - b);
    const busyCut = counts[Math.floor(counts.length * 0.8)] ?? Infinity;
    const busy = daily.filter(d => d.n >= busyCut && d.n > 2), calm = daily.filter(d => !(d.n >= busyCut && d.n > 2));
    let streak = 0, maxStreak = 0;
    for (const r of byExit) { if (r.net <= 0) { streak++; maxStreak = Math.max(maxStreak, streak); } else streak = 0; }

    return {
      n: rts.length, wins: wins.length, losses: losses.length, winRate: wins.length / rts.length,
      avgWin, avgLoss, payoff: avgLoss ? avgWin / Math.abs(avgLoss) : null,
      breakevenWinRate: (avgWin - avgLoss) ? Math.abs(avgLoss) / (avgWin + Math.abs(avgLoss)) : null,
      expectancy: sum(rts, r => r.net) / rts.length,
      profitFactor: losses.length && sum(losses, r => r.net) ? sum(wins, r => r.net) / Math.abs(sum(losses, r => r.net)) : null,
      grossTotal, chargesTotal, netTotal: grossTotal - chargesTotal,
      largestLoss: Math.min(0, ...rts.map(r => r.net)), largestWin: Math.max(0, ...rts.map(r => r.net)),
      revenge: { n: revenge.length, net: sum(revenge, r => r.net), winRate: revenge.length ? revenge.filter(r => r.net > 0).length / revenge.length : 0, afterLoss },
      othersWinRate: others.length ? others.filter(r => r.net > 0).length / others.length : 0,
      othersAvg: others.length ? sum(others, r => r.net) / others.length : 0,
      revengeAvg: revenge.length ? sum(revenge, r => r.net) / revenge.length : 0,
      sizeUp, costFlips: { n: costFlips.length, gross: sum(costFlips, r => r.gross), charges: sum(costFlips, r => r.charges) },
      hold, byHour, daily, maxDD, maxStreak,
      busy: { days: busy.length, avg: busy.length ? sum(busy, d => d.net) / busy.length : 0, cut: busyCut },
      calm: { days: calm.length, avg: calm.length ? sum(calm, d => d.net) / calm.length : 0 },
    };
  }
  function sameDay(a, b) { return new Date(a).toISOString().slice(0, 10) === new Date(b).toISOString().slice(0, 10); }

  // ---------- single-trade calculator ----------
  function quote({ kind, exch = 'NSE', qty, buy, sell, date, plan = PLANS.zerodha }) {
    const mk = (side, price) => {
      const p = { kind, exch, side, qty, price, date, value: qty * price };
      Object.assign(p, statutory(p));
      p.brokerage = brokerage(plan, kind, p.value);
      p.dp = kind === 'EQD' && side === 'S' ? (plan.dp || 0) : 0;
      p.gst = GST * (p.brokerage + p.txn + p.sebi);
      p.charges = p.brokerage + p.stt + p.txn + p.sebi + p.stamp + p.gst + p.dp;
      return p;
    };
    const run = s => { const B = mk('B', buy), S = mk('S', s); return { B, S, gross: (s - buy) * qty, charges: B.charges + S.charges, net: (s - buy) * qty - B.charges - S.charges }; };
    const r = run(sell);
    let lo = buy, hi = buy * 2 + 10;
    for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (run(mid).net < 0) lo = mid; else hi = mid; }
    const parts = {};
    for (const f of ['brokerage', 'stt', 'txn', 'gst', 'sebi', 'stamp', 'dp']) parts[f] = r.B[f] + r.S[f];
    return { ...r, parts, breakeven: hi, breakevenMove: hi - buy };
  }

  // ---------- sample tradebook (fictional, deterministic) ----------
  function sampleCSV() {
    let seed = 20261208;
    const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const gauss = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    const rows = [['symbol', 'isin', 'trade_date', 'exchange', 'segment', 'series', 'trade_type', 'auction', 'quantity', 'price', 'trade_id', 'order_id', 'order_execution_time']];
    let tid = 41000000, oid = 1000000000000000;
    const r2 = x => Math.round(x * 20) / 20;
    const add = (sym, date, time, side, qty, price, seg = 'EQ', exch = 'NSE') => {
      oid += 1 + Math.floor(rnd() * 900);
      rows.push([sym, '', date, exch, seg, seg === 'EQ' ? 'EQ' : '', side, 'false', String(qty), r2(price).toFixed(2), String(tid++), String(oid), `${date}T${time}`]);
    };
    const t = (h, m, s = 0) => `${pad(h)}:${pad(m)}:${pad(s)}`;
    // Delivery investing
    const longs = [
      ['INFY', '2025-02-11', 1820, 20, '2026-05-14', 1612], ['HDFCBANK', '2025-03-03', 1695, 30, '2026-06-19', 1988],
      ['ITC', '2025-06-09', 418, 120, '2026-07-21', 446], ['BEL', '2025-08-25', 382, 150, '2026-04-28', 409],
      ['TATAMOTORS', '2025-10-06', 702, 40, '2026-09-08', 641], ['IRFC', '2026-05-12', 138, 400, '2026-08-18', 151],
      ['LT', '2025-01-20', 3410, 8, '2026-10-27', 3895],
    ];
    for (const [s, bd, bp, q, sd, sp] of longs) { add(s, bd, t(10, 12, 5), 'buy', q, bp); if (sd) add(s, sd, t(13, 41, 22), 'sell', q, sp); }
    add('ASIANPAINT', '2026-03-17', t(11, 4), 'buy', 15, 2318);
    // Intraday
    const intra = [['SBIN', 812], ['TATASTEEL', 158], ['RELIANCE', 1405]];
    const mStart = Date.parse('2026-04-06T00:00:00Z');
    for (let d = 0; d < 40; d++) {
      const day = new Date(mStart + d * 4 * 864e5); if (day.getUTCDay() === 0 || day.getUTCDay() === 6) continue;
      const date = day.toISOString().slice(0, 10), [s, p0] = intra[d % 3], q = s === 'TATASTEEL' ? 300 : s === 'SBIN' ? 60 : 35;
      const entry = p0 * (1 + gauss() * 0.01), exit = entry * (1 + 0.0006 + gauss() * 0.006);
      add(s, date, t(9, 25 + Math.floor(rnd() * 30)), 'buy', q, entry); add(s, date, t(13, Math.floor(rnd() * 59)), 'sell', q, exit);
    }
    // Options buying with revenge clusters
    const months = ['APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV'];
    const oStart = Date.parse('2026-04-01T00:00:00Z');
    for (let d = 0; d < 230; d++) {
      const day = new Date(oStart + d * 864e5), wd = day.getUTCDay(); if (wd === 0 || wd === 6) continue;
      if (rnd() < 0.45) continue;
      const date = day.toISOString().slice(0, 10), mon = months[day.getUTCMonth() - 3] || 'NOV';
      let minute = 9 * 60 + 20 + Math.floor(rnd() * 120), lots = 1, lastLoss = false;
      const n = 1 + Math.floor(rnd() * 5);
      for (let k = 0; k < n && minute < 15 * 60 + 10; k++) {
        const strike = 24000 + Math.floor(rnd() * 16) * 100, cp = rnd() < 0.5 ? 'CE' : 'PE';
        const sym = `NIFTY26${mon}${strike}${cp}`, q = 65 * lots, prem = 60 + rnd() * 140;
        const hold = lastLoss ? 2 + Math.floor(rnd() * 8) : 4 + Math.floor(rnd() * 50);
        const edge = lastLoss ? -0.05 : 0.03;
        const exitP = Math.max(0.5, prem * (1 + edge + gauss() * 0.16));
        add(sym, date, t(Math.floor(minute / 60), minute % 60, Math.floor(rnd() * 59)), 'buy', q, prem, 'FO');
        minute += hold;
        add(sym, date, t(Math.floor(minute / 60), minute % 60, Math.floor(rnd() * 59)), 'sell', q, exitP, 'FO');
        lastLoss = exitP < prem;
        lots = lastLoss && rnd() < 0.55 ? Math.min(lots + 1, 4) : 1;
        minute += lastLoss ? 1 + Math.floor(rnd() * 6) : 20 + Math.floor(rnd() * 60);
      }
    }
    // A few futures trades
    const fut = [['2026-07-14', 56120, 56480], ['2026-08-05', 57010, 56650], ['2026-09-22', 55890, 56310]];
    for (const [d, a, b] of fut) { const mon = { '07': 'JUL', '08': 'AUG', '09': 'SEP' }[d.slice(5, 7)]; add(`BANKNIFTY26${mon}FUT`, d, t(10, 5), 'buy', 30, a, 'FO'); add(`BANKNIFTY26${mon}FUT`, d, t(14, 48), 'sell', 30, b, 'FO'); }
    // One option left open (expired without a closing trade)
    add('NIFTY26NOV25500CE', '2026-11-24', t(14, 52), 'buy', 130, 42.5, 'FO');
    const head = rows.shift();
    rows.sort((a, b) => a[12].localeCompare(b[12]));
    return [head, ...rows].map(r => r.join(',')).join('\n');
  }

  const TEMPLATE = 'symbol,trade_date,exchange,segment,trade_type,quantity,price,order_id,order_execution_time\nINFY,2025-02-11,NSE,EQ,buy,20,1820.00,1001,2025-02-11T10:12:05\nINFY,2026-05-14,NSE,EQ,sell,20,1612.00,1002,2026-05-14T13:41:22\nNIFTY26JUN24500CE,2026-06-02,NSE,FO,buy,65,112.40,1003,2026-06-02T09:41:10\nNIFTY26JUN24500CE,2026-06-02,NSE,FO,sell,65,121.05,1004,2026-06-02T10:02:47\n';

  return { parseCSV, parseTradebook, parseDateTime, classify, analyze, statement, taxReport, behaviour, quote, sampleCSV, TEMPLATE, PLANS, KINDS, KIND_LABEL, fyOf, isLongTerm, sttRate, txnRate, STAMP, brokerage };
})();
if (typeof module !== 'undefined') module.exports = Hisaab;
