# Budget Sherpa 🏔

An interactive CLI that guides you through importing financial transactions into [Actual Budget](https://actualbudget.org) with LLM-assisted rule building.

Instead of manually creating payee and category rules upfront, Budget Sherpa walks you through your transactions one payee at a time, proposes rules using an LLM, and learns your preferences over time. Once a rule is approved it is saved locally and reused silently on every future import — you only ever see a prompt for genuinely new payees.

## How it works

For each unique raw payee in your QFX files, Budget Sherpa runs three vetting stages:

**Stage 1 — Payee cleaning**
Strips variable trailing codes from the raw bank string (transaction IDs, store numbers, location suffixes) to produce a stable match pattern, then proposes a clean display name via the LLM.

```
Raw payee:     AMAZON MKTPL*0C2091XO3
Match pattern: AMAZON MKTPL          ← one rule covers all permutations
Proposed:      Amazon
```

You can accept, edit the name, edit the match pattern, or skip.

**Stage 2 — Category assignment**
Proposes a category from your Actual Budget category list. You can accept, choose from the full list, or skip.

**Stage 3 — Tag assignment**
Tags the payee for spending analysis using Actual Budget's native `#hashtag` notes system:

- `#fixed` — baseline expenses you can't avoid (mortgage, insurance)
- `#discretionary` — optional day-to-day spending
- `#subscription` — recurring services

Tags are stored in `vetted-rules.json` alongside the payee and category rules, and a dedicated Actual Budget rule is created (`append-notes #tag`) so future imports are tagged automatically.

**AI review**
After you finish vetting individual payees, Budget Sherpa sends all current decisions to Claude Sonnet for a batch review. The LLM may suggest:

- **Rename** — a cleaner or more specific display name
- **Split** — separate raw payees that landed in the same group into distinct entries
- **Category** — add or correct a category assignment
- **Flag** — surface anything that looks like a transfer or unusual pattern

Each suggestion is shown with the reason and you can accept or skip it. Accepted suggestions update the payee table immediately. Rules that are renamed or split also have their old match entries removed so you won't see the same suggestion again on the next run.

**End of session**
When you finish vetting (or press Ctrl+C to save progress and exit), Budget Sherpa prompts you to:

1. Review the new rules created this session
2. Create all vetted rules in Actual Budget (payee cleaning rules, category rules, tag rules)
3. Import all transactions — categories are applied directly on import; `imported_id` (FITID from the QFX file) prevents duplicates on re-import
4. Detect and link transfers between accounts

**Transfer detection**
After import, Budget Sherpa scans **all accounts in your Actual Budget** (not just those imported in the current session) for unlinked transaction pairs where amounts cancel out (e.g. a -$1,500 in checking and a +$1,500 in a credit card account within 5 days). This means transfers are detected even when the two accounts were imported in separate runs. Confirmed pairs are linked using Actual Budget's transfer payee system so they don't appear as income or expense.

**Persistence and restarts**
All approved rules are saved to `vetted-rules.json` immediately on approval. If you stop mid-session (Ctrl+C or crash), the next run resumes from where you left off — already-vetted payees are skipped silently.

## Requirements

- [Actual Budget](https://actualbudget.org) server (self-hosted)
- Node.js 20+
- An Anthropic API key (or adapt `src/llm/` for another provider)

## Setup

```bash
git clone https://github.com/chrisophus/budget-sherpa
cd budget-sherpa
npm install
cp .env.example .env
```

Edit `.env`:

```env
ACTUAL_SERVER_URL=https://your-actual-budget-server
ACTUAL_PASSWORD=yourpassword
ACTUAL_BUDGET_ID=your-sync-id        # Settings → Advanced → Sync ID
ACTUAL_CA_CERT=/path/to/ca.crt       # only needed for self-signed TLS certs

ANTHROPIC_API_KEY=sk-ant-...

VETTED_RULES_PATH=./vetted-rules.json  # optional, defaults to this
```

> **Finding your Sync ID:** In Actual Budget, go to Settings → Advanced → Sync ID.

## Usage

```bash
# Source your .env so NODE_EXTRA_CA_CERTS is set before Node starts
set -a && source .env && set +a

npm run dev -- --dir /path/to/qfx/files
```

Options:

| Flag | Default | Description |
|------|---------|-------------|
| `--dir <path>` | `.` (current directory) | Directory containing QFX/OFX files |
| `--skip-transfers` | off | Skip transfer detection after import |
| `--dry-run` | off | Preview all changes without writing to Actual Budget |

```bash
# Preview without making any changes
npm run dev -- --dir /path/to/qfx/files --dry-run
```

### Report: monthly spending per tag

```bash
npm run dev -- report --months 6
```

Reads transactions from every on-budget account and prints one row per month (the last `--months`, default 6, ending with the current month) with the amount spent per tag (`#fixed`, `#discretionary`, `#subscription`, any custom tag) plus an `untagged` column, then lists the untagged payees with the largest totals so you can vet them. The tag is the first of `#fixed`, `#discretionary`, `#subscription` found in a transaction's notes, otherwise the first `#word` starting with a letter (so `#4521` is not a tag). Transfers between on-budget accounts (transfer payees) and income (income-category transactions) are excluded; refunds (positive amounts in a non-income category) reduce spending. A transfer to an off-budget account (e.g. a mortgage payment) counts as spending in its category and tag. Positive transactions with no category (likely deposits) are left out and shown as a separate "uncategorized deposits" total. The command is read-only — it never writes to Actual, with or without `--dry-run`. It needs only the `ACTUAL_*` connection variables in `.env`; no LLM key is required.

Below the table, `report` prints a summary over the last `--months` **full** calendar months (the current, partial month is left out), each with its lowest and highest month:

- **Base budget** — monthly average of `#fixed` + `#subscription`
- **Discretionary** — monthly average of `#discretionary`
- **Untagged** — monthly average of untagged spending, so the gap stays visible
- **Other tags** — monthly average of spending under any custom tag (e.g. `#hobby`), so the summary adds up to the table
- **One-offs** — every `#oneoff` transaction listed on its own line with a total. A `#oneoff` transaction is in none of the averages, whatever its other tag. Only one-offs in those full months are listed.

A month with nothing in a tag counts as 0. If your data starts later than the window, only months from the first month with spending are averaged, and the output says so.

```
Monthly averages over 3 full month(s), 2026-09 to 2026-11:
  Base budget       1006.67   low 1000.00 (2026-09)   high 1020.00 (2026-10)
  Discretionary       40.00   low 0.00 (2026-10)   high 90.00 (2026-11)
  Untagged             2.00   low 0.00 (2026-09)   high 6.00 (2026-10)
  Other tags           0.00   low 0.00 (2026-09)   high 0.00 (2026-09)
  (#oneoff transactions are in none of these; base = #fixed + #subscription; other tags = any custom tag)

One-offs: 1400.00 total
  2026-10-02      900.00  Furniture Store
  2026-10-03      500.00  Cafe
```

### Report: subscriptions

```bash
npm run dev -- report --subscriptions
```

Finds subscriptions from the transactions alone (no LLM call): a payee whose charges come at a steady weekly, monthly, quarterly or yearly interval (a few days early or late; one missed charge is tolerated) with similar amounts, over at least three charges. Prints each subscription's payee, interval, latest amount, cost per month and per year, and last charge date, then three lists: recurring payees without `#subscription` (you can select some to tag; this records the tag in the vetted rules store like the normal tag step, and the report itself writes nothing to Actual), payees tagged `#subscription` with no charge for more than 1.5 intervals, and price changes (latest amount vs. the earlier steady amount, at one of the last two charges). Payees tagged `#fixed` (rent, insurance) are never listed or offered. Yearly subscriptions need about 36 months of history to reliably show three charges; without `--months` this view reads 36 months, and if you pass a shorter `--months` the report says yearly ones may not be detected. Tagging records the tag in the vetted rules store only; `tag-payees` (below) then adds it in Actual. Two charges a year apart are listed as "too little history" rather than guessed.

Budget Sherpa will:

1. Connect to your Actual Budget server (auto-recovers if the local cache is stale)
2. Map each QFX account to an Actual Budget account (or create new accounts)
3. Walk through unique payees: clean → categorize → tag
4. At session end: review rules → create in Actual Budget → import → link transfers

On subsequent runs, previously approved payees are skipped automatically.

## Tagging payees already in Actual

```bash
npm run dev -- tag-payees --dry-run   # choose tags and see the result, change nothing
npm run dev -- tag-payees
```

For transactions that did not come through a QFX import, such as Actual's own bank sync. It needs no QFX files and no LLM key.

It lists the payees that `report` counts as untagged, largest spending first, and asks for each tag in turn (`#fixed`, `#subscription`, `#discretionary`, then any of your own) which payees it fits. Tags recorded in the vetted rules file, for example by `report --subscriptions`, are already selected. Then it shows the full list and asks before changing anything.

Each chosen payee gets a rule in Actual that adds the tag to new transactions, and its untagged transactions from the last `--months` (default 6) get the tag at the end of their notes. Transactions that already have a tag, `#oneoff` included, are left alone. A payee that already has a tag rule keeps that tag, and only its untagged transactions are updated. If a run stops part way, run it again to finish.

## Marking one-off transactions (`#oneoff`)

Payee tags apply to every transaction at a payee. To keep a single large charge (say, one furniture order from a store you also use monthly) out of your regular budget numbers, tag just that transaction with `#oneoff`. The tag is written into the transaction's notes with `updateTransaction`; no rule is created. A transaction can carry both a payee tag (e.g. `#discretionary`) and `#oneoff`. Adding it twice leaves one copy, and removing it leaves the rest of the notes untouched.

```bash
npm run dev -- --oneoff [--payee <text>] [--month YYYY-MM] [--min-amount <dollars>] [--dry-run]
```

| Flag | Description |
|------|-------------|
| `--oneoff` | List recent transactions (newest first, up to 50) and toggle `#oneoff` on the ones you pick. Already-tagged ones show `[#oneoff]`; picking them clears the tag. Needs no QFX files or LLM key. |
| `--payee <text>` | Only payees containing this text (case-insensitive) |
| `--month <YYYY-MM>` | Only transactions in that month |
| `--min-amount <dollars>` | Only transactions of at least this size (debit or credit) |
| `--dry-run` | Show the notes that would be written; change nothing |

### Finding likely one-offs (`--find-oneoffs`)

```bash
npm run dev -- --find-oneoffs [--months 6] [--threshold 1000] [--multiplier 2] [--min-history 4] [--dry-run]
```

Scans transactions already in Actual (no LLM call, no QFX files) and offers likely one-offs one at a time, with the reason, the amount and what it was compared with. For each you choose **mark as `#oneoff`**, **not a one-off**, or **skip**. Two rules pick candidates:

- **Outlier**: more than `--multiplier` times (default 2) the largest other purchase at that payee, which needs at least `--min-history` others (default 4). A big shop at a store where you have made other big ones is not offered, however many small ones there are.
- **Single-use payee**: the payee has no other transaction in the period or the year before it. When its category has at least 10 other transactions, the amount must also be more than `--multiplier` times what 90% of them cost, so an ordinary meal at a new restaurant is not offered.

Neither rule offers anything under `--threshold` dollars (default 1000), because smaller amounts change a monthly average little. A payee with two to four transactions is not offered; use `--oneoff` for those.

The period is the last `--months` months (default 6); earlier transactions are used only for comparison. Transactions already tagged `#oneoff`, transfers, income and refunds are never offered. Payees tagged `#fixed` or `#subscription` are offered only by the outlier rule. "Not a one-off" answers are stored by transaction id in the vetted-rules file (`notOneOff`) so they are not asked again; skipped ones come back next run. With `--dry-run` nothing is written to Actual or to that file.

## Decision model (optional)

A decision model (TypeSafe System One, "Jev") takes a text and yes/no questions and returns a probability per question, with no generated text. It is separate from the text LLM, which still writes all payee names and categories. With no decision model configured nothing changes.

```env
SYSTEM_ONE_KEY=...             # the key alone turns it on
# SYSTEM_ONE_URL=https://api.typesafe.ai/v1/systemone
# SYSTEM_ONE_MODEL=jev-latest
# DECISION_CUTOFF=0.9          # above 0.5, up to 1; unset = never decide without a prompt
```

- **Tags:** for each new payee it is asked `is_fixed`, `is_subscription` and `is_discretionary`. The most likely tag is offered first in the tag prompt. With `DECISION_CUTOFF` set, a tag is applied without a prompt when exactly one answer reaches the cutoff (two confident tags are left to you). The end-of-session review lists those tags and lets you change any.
- **One-offs (`--find-oneoffs`):** each candidate is asked `unlikely_to_recur` from the payee, amount and history. Candidates are shown most likely first. With `DECISION_CUTOFF` set, ones the model is sure are routine (score at or below `1 - cutoff`) are not asked; they are listed at the end and you can review them.
- If the model cannot be reached (error or 10 s timeout) Budget Sherpa says so once and prompts as usual.

## Account mapping

Budget Sherpa detects whether each QFX file is a credit card or checking account (`<CCACCTFROM>` vs `<BANKACCTFROM>`) and prompts you to map each to an existing Actual Budget account or create a new one.

## Project structure

```
src/
  types.ts              — shared types
  parsers/qfx.ts        — QFX/OFX file parser and account metadata
  rules/
    engine.ts           — rule matching logic (contains, is, starts-with, …)
    normalize.ts        — match pattern extraction (strips trailing codes)
    vetted.ts           — approved rule + tag persistence
    notes-tags.ts       — pure helpers to read/add/remove a #tag in notes
  llm/
    anthropic.ts        — Anthropic adapter (Haiku for proposals, Sonnet for AI review)
    openai.ts           — OpenAI adapter (gpt-4o-mini for proposals, gpt-4o for AI review)
    prompts.ts          — shared LLM prompt builders
  decision/
    decider.ts          — Decider interface (text + yes/no questions → probabilities)
    system-one.ts       — System One adapter (env: SYSTEM_ONE_URL/KEY/MODEL)
    logic.ts            — pure cutoff, ranking and ordering functions
    assist.ts           — fallback-once wrapper and log of decisions made without a prompt
  actual/
    client.ts           — Actual Budget API wrapper
  cli/
    args.ts             — CLI argument parsing (report, tag-payees, --subscriptions, --dir, --skip-transfers, --dry-run, --months, --oneoff)
  core/
    payee-tags.ts       — pure search for payees with untagged spending, for `tag-payees`
    report.ts           — pure monthly-spend-per-tag and base/discretionary summary for `report`
    subscriptions.ts    — pure recurring-charge detector and lists for `report --subscriptions`
    oneoff-candidates.ts — pure selection of likely one-off transactions
  ui/
    constants.ts        — shared UI constants (TAG_CHOICES)
    browse.ts           — interactive payee table + AI review pass (batch LLM suggestions)
    session.ts          — end-of-session flow (rules, import, transfers)
    tag-payees.ts       — tag-payees flow: tag payees already in Actual
    oneoff.ts           — --oneoff flow: toggle #oneoff on single transactions
    oneoff-review.ts    — --find-oneoffs flow: confirm likely one-offs
    transfers.ts        — post-import transfer detection and linking
  index.ts              — entry point
```

## LLM providers

Budget Sherpa ships with two adapters:

**Anthropic** (default when `ANTHROPIC_API_KEY` is set):
- **Claude Haiku** — individual payee name and category proposals (fast, low cost, runs per payee)
- **Claude Sonnet** — AI review pass (higher quality batch analysis)

**OpenAI** (used when `OPENAI_API_KEY` is set, or `LLM_PROVIDER=openai`):
- **gpt-4o-mini** — proposals
- **gpt-4o** — AI review

Override models via environment variables (see `.env.example`):

```env
ANTHROPIC_FAST_MODEL=claude-haiku-4-5-20251001
ANTHROPIC_REVIEW_MODEL=claude-sonnet-4-6
OPENAI_MODEL=gpt-4o-mini
OPENAI_REVIEW_MODEL=gpt-4o
```

To add another provider, implement the `LLMAdapter` interface in `src/llm/` and swap it in `src/index.ts`.

## Supported file formats

- QFX / OFX (recommended — includes transaction IDs for deduplication)

CSV support is planned.

## Contributing

Early-stage open source project. Contributions welcome — especially:

- Additional LLM adapters (OpenAI, Ollama)
- CSV parser

The project has a Vitest test suite covering parsers, rule engine, vetted store, and the UI layer. Run it with `npm test`.
