# Hisaab — your trades, honestly counted

**Live:** https://hisaab-gilt-mu.vercel.app

Upload your broker tradebook CSV and see what you actually kept:

- **Statement** — realised P&L before costs, then every charge (STT, exchange, brokerage, GST, stamp, SEBI, DP), per segment.
- **Tax** — FIFO lot matching; STCG / LTCG with set-off and the ₹1.25 lakh exemption; intraday (speculative) and F&O (non-speculative) business income; F&O turnover for audit checks; lots export as CSV for your CA.
- **Habits** — win rate against your breakeven win rate, trades opened within 15 minutes of a loss, size-ups after a loss, winners that costs turned into losers, results by holding time and entry hour, drawdown.
- **Open positions** — enter settlement prices for expired F&O contracts that have no closing trade.
- **Cost calculator** — every charge on one trade and the exact breakeven price, before you place it.

Everything runs in the browser. Files are never uploaded.

## Why

See [RESEARCH.md](RESEARCH.md). In short: SEBI found 87.7% of individual F&O traders lost money in FY26, and transaction costs alone moved the loss-making share from 82.1% to 87.7%. STT on F&O rose again on 1 April 2026. Brokers show price P&L first and costs later; tax is assembled by hand; no app shows people their own habits.

## Accuracy

- Dated rate tables: STT regimes (Apr 2023, Oct 2024, Apr 2026), NSE/BSE transaction charges (Apr 2023, Apr 2024, Oct 2024), stamp duty, SEBI fee, GST 18%.
- Capital gains: 15%/10% for sales before 23 Jul 2024, 20%/12.5% from that date; "long term" means held for more than 12 months; STT is not deducted from capital gains, other charges are.
- `npm test` runs hand-computed cases (charges to the paisa, FIFO, intraday split, short options, expiry settlement, set-off and exemption, parser formats).

Known limits: grandfathered pre-2018 cost, corporate actions (splits/bonus), STT on exercised options, surcharge. Contract notes are the final word. Not investment or tax advice.

## Supported files

Zerodha Console tradebook out of the box. Other brokers: any CSV with date, symbol, buy/sell, quantity and price columns (header row is detected even below a preamble). A template is linked in the app.

## Develop

```bash
npm test          # engine tests
npm run build     # inline src/engine.js into src/app.html -> index.html
node serve.mjs    # http://localhost:3000
```

`index.html` is the whole app (single file, Tailwind CDN). Vercel serves it as a static site.
