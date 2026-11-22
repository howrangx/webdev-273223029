# Agent log

One entry per agent session, newest at the bottom. Be honest: what went wrong is the useful part.

<!-- Copy this block for each session:

## YYYY-MM-DD · <short title>
- Goal:
- Delegated:
- Checkpoints:
- Went wrong:
- Changed by hand:

-->

## 2026-10-20 · Connect the MCP server to Gemini CLI
- Goal: connect my MCP server to Gemini CLI and check that the model picks one of my tools without being told which.
- Delegated: asked Gemini (gemini-3-flash-preview) "Which lecture talks about security?" without naming a tool. It called `find_lecture(number: 8)` on my server and answered from the tool result.
- Checkpoints: `node mcp-server/check.mjs -- node mcp-server/server.js` at 12/12 before connecting; `/mcp` showing `my-project` as Ready with 2 tools; I approved each tool call before it ran.
- Went wrong: `/mcp` first showed `my-project` as Disconnected, because Gemini does not start project MCP servers in an untrusted folder; fixed with `/permissions trust`. "Auto" model selection hung for about 2 minutes (7 requests to gemini-3.8-flash with 0 tokens), so I switched to gemini-3-flash-preview.
- Changed by hand: nothing in the code.

## 2026-10-20 · Description experiment
- Goal: see whether the tool description changes which tool the model chooses.
- Delegated: asked Gemini the same question in a new session, with the same model, after changing the `find_lecture` description to "Lecture helper.".
- Checkpoints: same model as the first session; checked which tool was called; `check.mjs` back at 12/12 after restoring the description.
- Went wrong: nothing. The model ignored `find_lecture` and called `search_lectures(keyword: security)` once.
- Changed by hand: the `find_lecture` description, then restored the original.

## 2026-11-03 · Switch to Claude Code and harden the MCP server
- Goal: start the course project (Study groups) with Claude Code as the agent, check that Exercise 1 is complete, and keep my Anthropic account out of the repository.
- Delegated: asked Claude (Claude Opus 5.5, claude.ai chat) to compare my repository with the Exercise 1 page and the project page. It found that `server.js` crashed on a `tools/call` request with no `params` and supplied the fix: `-32602` for a call without `params.name`, a fallback `protocolVersion` in `initialize`, and a `try/catch` that answers `-32603 Internal error` and keeps the details on stderr. I typed the changes in myself.
- Checkpoints: `git check-ignore -v` confirmed the new `.gitignore` lines; `git status` before each commit; reproduced the crash with `echo '{"jsonrpc":"2.0","id":7,"method":"tools/call"}' | node mcp-server/server.js`, and the same request answered with `-32602` after the fix; `node mcp-server/check.mjs -- npm run --silent mcp` at 12/12 after the fix.
- Went wrong: the server crashed with a `TypeError` on a request without `params`, because `msg.params.name` read a property of `undefined` and nothing caught it, so one bad message would stop the server for every later one. `claude mcp list` showed about twenty servers from my claude.ai account and installed plugins that the agent could use in this codespace, and `desktop-commander` timed out after 30 s on every start.
- Changed by hand: added `.claude/settings.local.json` and `CLAUDE.local.md` to `.gitignore`, so Claude Code's local settings are never committed; typed the three hardening edits into `mcp-server/server.js`.

## 2026-11-12 · Register the MCP server with Claude Code
- Goal: make my MCP server appear in Claude Code, and give it a name that fits the whole project.
- Delegated: asked Claude (Claude Opus 5.5, claude.ai chat) why `/mcp` did not list my server and how to register it.
- Checkpoints: `python3 -m json.tool` on each config file; `node mcp-server/check.mjs -- npm run --silent mcp` at 12/12 before connecting; `claude mcp list`; `/mcp` in Claude Code showing the server connected with 2 tools, first as `my-project`, then as `fip-project`.
- Went wrong: `/mcp` did not show my server because `.mcp.json` did not exist. Claude Code does not read `.gemini/settings.json` or `.vscode/mcp.json`, so it needs its own file. At the approval prompt I chose "Use this MCP server" instead of the default "Use this and all future MCP servers in this project", so a server added to `.mcp.json` later is not trusted without asking me.
- Changed by hand: created `.mcp.json` with an empty default for `MCP_TOKEN`; renamed the server from `my-project` to `fip-project` in `.mcp.json`, `.gemini/settings.json` and `.vscode/mcp.json`. The name is not required anywhere in the course; `my-project` was only the template default.

