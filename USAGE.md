# Usage

One row per agent session. In Gemini CLI, type `/stats` before you quit and copy the input and output tokens. Copilot shows credits instead of tokens: write those in the credits column. The free tier charges nothing, so record what the session **would cost at the provider's published list price**, and note once below the table which price list you used. Leave the cost empty for rows that only show credits.

| Date | Tool | Input tokens | Output tokens | Credits (if no tokens) | List-price cost |
|---|---|---|---|---|---|
| 2026-10-20 | Gemini CLI (gemini-3-flash-preview) | 39 563 | 117 | | $0.020 |
| 2026-10-20 | Gemini CLI (gemini-3-flash-preview) | 25 116 | 46 | | $0.013 |
| 2026-11-22 | Claude Code (claude-opus-5-5, claude-haiku-5-5) | 2 280 800 | 29 524 | | $1.65 |
| 2026-11-29 | Claude Code (claude-opus-5-5, claude-haiku-5-5) | 4 922 300 | 59 140 | | $3.08 |
| 2026-12-05 | Claude Code (claude-opus-5-5, claude-haiku-5-5) | 8 584 800 | 96 737 | | $5.06 |
| 2026-12-05 | Claude Code (claude-opus-5-5, claude-haiku-5-5) | 7 359 700 | 60 438 | | $3.89 |
| 2026-12-10 | Claude Code (claude-opus-5-5, claude-haiku-5-5) | 3 818 700 | 29 438 | | $2.24 |
| 2026-12-10 | Claude Code (claude-opus-5-5, claude-haiku-5-5) | 7 564 500 | 65 038 | | $4.05 |
| 2026-12-12 | Claude Code (claude-opus-5-5, claude-haiku-5-5) | 2 886 400 | 24 240 | | $1.70 |



Prices: Google Gemini API standard list price for Gemini 3 Flash Preview, $0.50 per million input tokens and $3.00 per million output tokens (https://ai.google.dev/gemini-api/docs/pricing, checked 2026-10-20). Token counts are the totals from `/stats`, including the small gemini-3.5-flash-lite utility calls, all priced at the Gemini 3 Flash rate, and cached input is counted at the full input price, so the costs are a slight upper estimate.

Claude Code rows: the cost is Claude Code's own estimate at Anthropic's list price, which charges cache reads at the reduced cache rate; input tokens include cache reads and writes. Token counts are rounded, as Claude Code shows them.