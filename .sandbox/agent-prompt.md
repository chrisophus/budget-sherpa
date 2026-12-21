This project is Budget Sherpa, an interactive CLI that imports QFX/OFX bank files into Actual Budget
and uses an LLM (Anthropic or OpenAI) to propose payee-cleaning, category and tag rules that a person
vets. The code and its tests are in `src/` (each `*.test.ts` beside the file it tests, run by vitest).

- When a ticket leaves product or design choices open, even ones it says are for a person, pick the
  simplest reasonable option, build it, and list the choices you made at the top of the pull request
  so they can be changed in review. Stop and ask only when the change would delete data, cannot be
  undone, or would expose a secret.
- Read `CLAUDE.md` and `README.md` before changing behaviour; keep them true when the code changes.
- Every change needs a test next to the ones already there.
- Tests must never call a real Actual Budget server or a real LLM API, and must not need `.env` or
  any key: use fakes for the Actual client and the LLM adapter, and mock the Anthropic and OpenAI
  SDKs and `@inquirer/prompts`, the way the existing tests do. Do not run the CLI itself (`npm run dev`, `npm start`); it needs a server.
- Dependencies are installed. Run `npm run typecheck` and `npm test` (or `npm run check` for both)
  and say in your reply what you ran and what it said. Do not add dependencies unless the issue asks
  for it.
- When adding a CLI command or subcommand: if it makes no LLM call, read only the config it needs and
  dispatch it before `loadConfig()` in `src/index.ts` (see CLAUDE.md). Before finishing, confirm it does
  not demand unrelated settings: since you must not run the CLI itself, do this with an index-level test
  (`src/index.test.ts`) that runs `main()` with only the command's own env vars set and a mocked
  `ActualClient`.
- Never edit `dist/`; it is build output.
