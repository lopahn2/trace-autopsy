# Agent Autopsy Log

Test a rule-reading agent with **twin applicants** who differ in exactly one fact, then lay their two traces side by side.

One twin qualifies and the other does not. If the agent gives both the same answer, one answer is wrong. If the answers split, the aligned traces show what each run read before it decided, and plain code (no judge model) names what happened.

Built for the [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02) with the Claude Agent SDK and Sentry Agent Tracing.

A two-minute walk-through: https://youtu.be/rWWhG9vrKBk

![Two traces aligned row by row](docs/log-traces-before.png)

## Why

In Korea you apply for public housing (the process is called *cheongyak*), and every offering comes with a notice of rules, 30 to 57 pages in the four used here. Your own conditions stay the same, but every notice reads them differently: a different income yardstick, a different asset limit, a different birth-date window. People miss by a hair, and for a couple twice as many facts go into the calculation.

An agent that checks one person against a notice is the obvious tool. But a wrong "yes, you can apply" looks exactly like a right one. So this project tests the agent with near-misses: pairs that sit on either side of one rule.

## Quick start

Requires Node 22 or later.

```sh
npm install
npm run demo     # builds the example runs and their autopsy. No key, no login, no model call
npm run dev      # the autopsy log at http://localhost:4175
npm test
```

The UI opens with the recorded real runs. "Example runs" switches to a made-up notice with canned agent responses, where every cause the autopsy can name appears at least once. English is the default; a button switches the UI to Korean.

## How it works

```
sets/real.json  ──►  record  ──►  records/*.json  ──►  autopsy  ──►  app/public/data/*.json  ──►  UI
 twin pairs,          agent runs,        │                code decides the cause
 answer key           one per twin       └──►  Sentry  ──►  pull  ──►  the same autopsy on what Sentry holds
```

- **The notice agent** (`agent/src/driver-claude.ts`) runs on the Claude Agent SDK. It has two tools, `search_notice` and `read_pages` (five pages at a time), and answers in JSON: eligible or not, the sentence it relied on, and the page.
- **Tracing** (`agent/src/sentry.ts`). The SDK has no automatic Sentry integration, so each run is sent as manual spans: one `gen_ai.invoke_agent`, a `gen_ai.chat` per model call with token usage, and a `gen_ai.execute_tool` per tool run. The two twins share a `gen_ai.conversation.id`, so Sentry Conversations shows each pair as one conversation with two traces.

  ![One twin pair as a single conversation with two traces in Sentry](docs/sentry-conversation.png)

- **The autopsy** (`agent/src/autopsy.ts`) aligns the twins' tool calls with a longest-common-subsequence diff and classifies the pair:

  | Cause | Meaning |
  | --- | --- |
  | split correctly | answers differ as the key says, and the denied twin cites the rule page |
  | rule page never opened | a twin is wrong and never read the page that states the rule |
  | opened, then misapplied | a twin is wrong although it read the rule page |
  | right answer, wrong evidence | answers are right, but the denial cites some other page |
  | no answer | the answer could not be parsed |

- **The log** (`app/`) is a static page. It shows the twins, the two answers, the aligned traces, the verdict, and a before/after table.

## Results

Four real notices from LH (Korea Land and Housing Corporation), 20 twin pairs, three runs per pair, before and after one prompt change: 240 runs with Claude Opus 5.6 at `xhigh` effort, recorded on 2026-12-26.

| | Before | After ("read only the pages you searched for") |
| --- | --- | --- |
| Pairs split correctly (all three runs) | 20 / 20 | 20 / 20 |
| Tokens per run (median) | 49,657 | 24,621 |
| Pages opened (median) | 17 | 4 |
| Time per run (median) | 10.4 s | 11.3 s |
| Estimated cost, 120 runs | $30.20 | $15.51 |

![The before/after table in the autopsy log](docs/log-summary.png)

- No pair failed, so the interesting findings are about cost. The rule that decides a case is usually one line, and the agent read a median of 17 pages to use it.
- The twin that was told "eligible" read more than the twin that was told "not eligible" in 46 of 60 autopsies (20 pages against 12.5). A "no" ends at the first broken rule; a "yes" has to check all of them.
- On the one notice held out from tuning, the same fix cut tokens by only 22% and made runs 46% slower: more, smaller search-and-read round trips.

Costs are estimates at public list prices; the runs used a subscription and nothing was billed per call.

**Limits.** These are 20 pairs I wrote myself against four notices, so "no pair failed" says little about the agent's accuracy in general. The answer key and its page numbers were written from the notices and re-checked line by line against the source pages. All applicants are fictional.

## Running it for real

Real runs use the Claude Code login on your machine (a subscription), not an API key. Settings go in `~/.config/trace-autopsy/.env` or `.env`; the names are in `.env.example`.

```sh
npm run ingest -- --set real                                              # download the notices and split them into pages (needs pdftotext)
npm run record -- --set real --phase before --driver claude --repeats 3   # before the fix
npm run record -- --set real --phase after  --driver claude --repeats 3   # after the one change
npm run autopsy -- --set real                                             # write the log
npm run pull -- --set real && npm run autopsy -- --set real --source sentry   # the same autopsy on traces pulled back from Sentry
npm run resend -- --set real                                              # list runs that never reached Sentry (add --send to send them)
```

- A batch can be interrupted and resumed: existing records are skipped unless the prescription or the model changed.
- A batch stops by itself near the subscription limit (`USAGE_STOP_5H`, `USAGE_STOP_7D`), and at once if overage starts.
- With `SENTRY_DSN` set, each pair is sent to Sentry when both twins have run.

To use your own rules, write a set like `sets/real.json`: for each pair, the shared facts, the one fact that differs, the answer key, and the pages that state the rule. `phases.after.rx` names the prescription to try.

Useful searches in Sentry (Explore → Traces):

```
span.op:gen_ai.invoke_agent autopsy.set:real tags[autopsy.twin_answer_equal,boolean]:true    runs where the twins got the same answer
span.op:gen_ai.invoke_agent autopsy.pair:youth-car                                           every run of one pair
gen_ai.conversation.id:real.youth-car.before.*                                               one twin comparison
```

## Two things learned the hard way

- **Isolation.** With default options the Agent SDK loads the tool descriptions of every plugin and MCP server on the machine. The first test call was 377,000 tokens. Restricted to two tools and its own system prompt, the first model call of a run is about 2,000 (`settingSources: []`, `strictMcpConfig`, `tools: []`).
- **Pagination.** Listing spans page by page without a stable order dropped rows, and 75 runs that were already in Sentry were sent again. Spans cannot be deleted, so listings are now fetched pair by pair (`agent/src/sentry-api.ts`) and `resend` sends nothing without `--send`.

## What is in the repository

```
agent/src/     tools, prompt, drivers (mock, claude), Sentry sender and reader, the autopsy
agent/cli/     commands: ingest, record, pull, resend, autopsy
agent/test/    tests
app/           the autopsy log (Vite + React, static)
mock/          a made-up notice, five twin pairs, canned responses
sets/          the real set: links to the notices, 20 twin pairs, answer key and page numbers
records/       the recorded runs
docs/          screenshots
```

The notices themselves are not in the repository; `sets/real.json` links to them. The recorded runs keep the agent's searches, the pages it opened and its answers, but not the text the tools returned. The prompt, the tool descriptions and the agent's answers are in Korean because the notices are.

## Credits

Written with the help of [Claude Code](https://claude.com/claude-code). The experiment design, the pairs and the conclusions are mine to answer for.

## License

MIT
