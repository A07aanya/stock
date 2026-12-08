# Research: where Indian trading apps fall short (Dec 2026)

Starting point: a prior survey of 15 structural flaws across trading apps (execution transparency, downtime, fragmented portfolios, cost transparency, research vs promotion, behavioural design, tax reconciliation, support). This note checks the claims that matter for choosing what to build first and records the facts the app depends on.

## What the latest data says

| Finding | Source |
| --- | --- |
| 87.7% of individual equity-derivatives traders lost money in FY26; aggregate net loss ₹91,685 crore (₹1,11,788 crore in FY25) | SEBI, *Profitability of Individual Traders in the Equity Derivatives Segment (FY25–FY26)*, Aug 2026 |
| Transaction costs raised the loss-making share from 82.1% to 87.7% | Same study, as reported by Finnovate, Sep 2026 |
| Options were 92% of aggregate retail losses; traders under 30 were 43% of traders and ~89% of them lost | Same study (Business Today, 21 Aug 2026) |
| Longer trading experience was not associated with better outcomes | SEBI trading-behaviour study, FY25–FY26 |
| Traders whose cash turnover was under 10% of F&O turnover: ~90% loss-makers, avg loss ~₹2.07 lakh | Same (Outlook Business) |
| STT raised from 1 Apr 2026: futures 0.02% → 0.05%, options premium 0.10% → 0.15%, exercised options 0.125% → 0.15% | Finance Act 2026; NSE circular 31 Mar 2026 |
| Capital gains rates unchanged for FY 2026-27 under the Income-tax Act 2025: STCG 20%, LTCG 12.5% above ₹1.25 lakh | Budget 2026-27 coverage; ClearTax, TaxGuru |
| UK FCA experiment (9,000+ people): engagement features increase trading frequency and risk-taking | FCA research note |

## Choosing what to build

The earlier ranking put a broker-independent "Portfolio Intelligence OS" first. That is right on direction but too broad for a first product. The narrowest slice that is (a) painful today, (b) computable to the paisa without licensed market data, and (c) legal without SEBI RA/IA registration is:

**Cost truth + tax lots + habit mirror from the user's own tradebook.**

- **Need of the hour:** STT just rose 50–150% on F&O; ITR season for FY 2026-27 opens in a few months; SEBI's own data shows costs flip winners into losers.
- **High accuracy:** every number is deterministic arithmetic on the user's fills and published rates — no predictions, no prices, no LLM in the maths. Tested against hand-worked cases.
- **People will use it:** every active trader already has a tradebook CSV; the output (net P&L, tax figures, CSV for the CA) has an immediate use.
- **Low regulatory risk:** it describes the user's past trades and published charges; it does not recommend securities, execute orders or store data (runs in the browser, DPDP-friendly).

## What comes next (not built yet)

1. Contract-note PDF import to reconcile estimated vs billed charges per trade.
2. More broker presets (Groww, Upstox, Angel One, Dhan brokerage plans and CSV layouts).
3. Corporate actions (split/bonus) and 31 Jan 2018 grandfathering prices.
4. Pre-trade "cost of this habit" nudges via a browser extension on broker order windows.
