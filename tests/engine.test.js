const assert = require('node:assert/strict');
const H = require('../src/engine.js');
const close = (a, b, eps = 1e-6, msg) => assert.ok(Math.abs(a - b) < eps, `${msg || ''} expected ${b}, got ${a}`);
let n = 0; const test = (name, fn) => { fn(); n++; console.log('ok', name); };

test('delivery round trip charges (hand-computed)', () => {
  const q = H.quote({ kind: 'EQD', qty: 100, buy: 1000, sell: 1100, date: '2026-06-01' });
  close(q.parts.stt, 210); close(q.parts.txn, 6.447); close(q.parts.sebi, 0.21); close(q.parts.stamp, 15);
  close(q.parts.gst, 0.18 * (6.447 + 0.21)); close(q.parts.dp, 15.34); close(q.charges, 248.19526, 1e-5);
  close(q.net, 10000 - 248.19526, 1e-5);
});
test('options round trip after 1 Apr 2026 STT hike', () => {
  const q = H.quote({ kind: 'OPT', qty: 65, buy: 112.40, sell: 121.05, date: '2026-06-02' });
  close(q.parts.brokerage, 40); close(q.parts.stt, 11.802375); close(q.parts.txn, 5.3914110, 1e-6);
  close(q.parts.stamp, 0.21918); close(q.charges, 65.601324, 1e-5);
  assert.ok(q.breakeven > 112.40 && q.breakeven < 113.5);
  // breakeven is exact: net at breakeven ≈ 0
  close(H.quote({ kind: 'OPT', qty: 65, buy: 112.40, sell: q.breakeven, date: '2026-06-02' }).net, 0, 1e-3);
});
test('STT regimes by date', () => {
  close(H.sttRate('OPT', 'S', '2024-09-30'), 0.000625); close(H.sttRate('OPT', 'S', '2024-10-01'), 0.001);
  close(H.sttRate('OPT', 'S', '2026-03-31'), 0.001); close(H.sttRate('OPT', 'S', '2026-04-01'), 0.0015);
  close(H.sttRate('FUT', 'S', '2026-04-01'), 0.0005); close(H.sttRate('FUT', 'B', '2026-04-01'), 0);
  close(H.sttRate('EQI', 'B', '2026-04-01'), 0);
});
test('intraday brokerage capped at ₹20', () => {
  close(H.brokerage(H.PLANS.zerodha, 'EQI', 500000), 20); close(H.brokerage(H.PLANS.zerodha, 'EQI', 10000), 3);
});
test('long-term means MORE than 12 months', () => {
  assert.equal(H.isLongTerm('2024-01-10', '2025-01-10'), false);
  assert.equal(H.isLongTerm('2024-01-10', '2025-01-11'), true);
  assert.equal(H.isLongTerm('2024-02-29', '2025-03-01'), true);
});
const T = (rows) => H.parseTradebook('symbol,trade_date,exchange,segment,trade_type,quantity,price,order_id,order_execution_time\n' + rows.join('\n')).trades;
test('FIFO across lots', () => {
  const tr = T(['ABC,2025-01-01,NSE,EQ,buy,10,100,1,2025-01-01T10:00:00', 'ABC,2025-01-02,NSE,EQ,buy,10,120,2,2025-01-02T10:00:00', 'ABC,2025-06-03,NSE,EQ,sell,15,130,3,2025-06-03T10:00:00']);
  const r = H.analyze(tr, { plan: H.PLANS.zero });
  close(r.closed.reduce((s, c) => s + c.gross, 0), 350);
  assert.equal(r.open[0].qty, 5); close(r.open[0].avg, 120);
});
test('same-day buy+sell is intraday; remainder is delivery', () => {
  const tr = T(['XYZ,2025-05-05,NSE,EQ,buy,100,10,1,2025-05-05T09:30:00', 'XYZ,2025-05-05,NSE,EQ,sell,60,11,2,2025-05-05T14:00:00']);
  const r = H.analyze(tr, { plan: H.PLANS.zero });
  const st = H.statement(r, 'FY 2025-26');
  close(st.EQI.gross, 60); assert.equal(r.open.find(o => o.kind === 'EQD').qty, 40);
});
test('short option P&L', () => {
  const tr = T(['NIFTY26JUN24000PE,2026-06-01,NSE,FO,sell,75,100,1,2026-06-01T09:30:00', 'NIFTY26JUN24000PE,2026-06-01,NSE,FO,buy,75,80,2,2026-06-01T11:00:00']);
  const r = H.analyze(tr, { plan: H.PLANS.zero });
  close(r.roundTrips[0].gross, 1500); assert.equal(r.roundTrips[0].dir, 'S');
});
test('expiry settlement closes open option', () => {
  const tr = T(['NIFTY26NOV25500CE,2026-11-24,NSE,FO,buy,130,42.5,1,2026-11-24T14:52:00']);
  let r = H.analyze(tr); assert.equal(r.open.length, 1);
  r = H.analyze(tr, { settlements: { [r.open[0].key]: { price: 0, date: '2026-11-25' } } });
  assert.equal(r.open.length, 0); close(r.roundTrips[0].gross, -5525);
});
test('capital gains set-off and exemption (FY 2025-26)', () => {
  const tr = T(['AAA,2024-04-01,NSE,EQ,buy,100,1000,1,2024-04-01T10:00:00', 'AAA,2025-06-01,NSE,EQ,sell,100,3000,2,2025-06-01T10:00:00',
    'BBB,2025-05-01,NSE,EQ,buy,100,1000,3,2025-05-01T10:00:00', 'BBB,2025-07-01,NSE,EQ,sell,100,500,4,2025-07-01T10:00:00']);
  const tx = H.taxReport(H.analyze(tr, { plan: H.PLANS.zero }), 'FY 2025-26');
  close(tx.rawLT, 200000, 100); close(tx.rawST, -50000, 100);
  // LT 2,00,000 − ST loss 50,000 = 1,50,000; minus 1,25,000 exemption = 25,000 @12.5% (but stamp/txn etc. are tiny with zero plan)
  const expenses = tx.lots.reduce((s, l) => s + l.expenses, 0);
  assert.ok(expenses > 0 && expenses < 200);
  close(tx.tax, (tx.rawLT + tx.rawST - 125000) * 0.125, 1e-6);
  close(tx.rawLT + tx.rawST, 150000 - expenses, 1e-6);
});
test('parser: formats and classification', () => {
  const csv = 'Some broker preamble\nClient: X\nScrip Name,Date,Buy/Sell,Qty,Rate,Exchange\nRELIANCE,05-12-2025,B,10,"1,405.50",NSE\nNIFTY26JUN24500CE,05/12/2025,S,65,112,NFO\nBANKNIFTY26JULFUT,05-Dec-2025,Buy,30,56120,NFO\n';
  const p = H.parseTradebook(csv);
  assert.equal(p.trades.length, 3);
  assert.equal(p.trades[0].kind, 'EQ'); close(p.trades[0].price, 1405.5); assert.equal(p.trades[0].date, '2025-12-05');
  assert.equal(p.trades[1].kind, 'OPT'); assert.equal(p.trades[2].kind, 'FUT'); assert.equal(p.trades[2].date, '2025-12-05');
});
test('sample tradebook runs end to end', () => {
  const p = H.parseTradebook(H.sampleCSV());
  const r = H.analyze(p.trades);
  const fy = 'FY 2026-27', st = H.statement(r, fy), b = H.behaviour(r, fy), tx = H.taxReport(r, fy);
  console.log('  trades', p.trades.length, 'skipped', p.skipped, 'fys', r.fys.join(','));
  console.log('  gross', st.total.gross.toFixed(0), 'charges', st.total.charges.toFixed(0), 'net', st.total.net.toFixed(0));
  console.log('  OPT gross', st.OPT.gross.toFixed(0), 'charges', st.OPT.charges.toFixed(0), 'rts', b.n, 'win', (b.winRate*100).toFixed(1), 'revenge', b.revenge.n, b.revenge.net.toFixed(0), 'flips', b.costFlips.n);
  console.log('  tax', tx.tax.toFixed(0), 'ST', tx.rawST.toFixed(0), 'LT', tx.rawLT.toFixed(0), 'open', r.open.map(o => o.sym + ':' + o.qty).join(' '), 'unmatched', r.unmatched.length);
  assert.equal(p.skipped, 0); assert.ok(b.n > 100);
});
console.log(`\n${n} tests passed`);
