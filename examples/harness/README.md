# Testing & eval examples

Run them with the CLI:

```bash
npx testbud test            # *.harness.ts: unit and integration (no API key)
npx testbud eval --trials=6 # *.eval.ts: evals on a real model
```

Everything here is documented in the **[harness-testing guide](../../docs/harness-testing.md)**
(the three levels, the per-file walkthrough, and the canonical examples). The
`oh-my-claudecode-*` files walk one real plugin across every level.
