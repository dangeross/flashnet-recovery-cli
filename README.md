# flashnet-recovery-cli

A small Node CLI that recovers Spark funds stuck at a Flashnet AMM pool after a failed BTC ↔ token conversion.

It wraps Flashnet's official [TypeScript SDK](https://github.com/flashnetxyz/ts-sdk) clawback primitives:

- `client.listClawbackableTransfers()` — what can be recovered (10-day window).
- `client.clawbackMultiple()` — bulk recovery, grouped by pool.
- `client.startClawbackMonitor()` — background polling loop.

## Security disclosure (read before running)

This CLI needs your **12/24-word recovery phrase** to sign the clawback intent on your behalf. The signature is what proves to Flashnet that you were the original sender of the stuck transfer.

- The mnemonic is **never written to disk** by this tool.
- The mnemonic is **never sent over the network**. Only the derived signature and your public key are.
- The Spark/Flashnet calls happen directly from your machine.

If you do not trust this tool, read [src/recover.ts](src/recover.ts) and [src/prompt.ts](src/prompt.ts) before running. There is no postinstall script and no third-party telemetry.

## Install

```bash
cd flashnet-recovery-cli
npm install
```

Node 22+ required.

## Usage

```bash
# 1. List what is recoverable (safe, read-only)
npm run cli -- list --network mainnet

# 2. Dry-run a recovery (does not sign anything)
npm run cli -- recover --network mainnet

# 3. Execute (prompts to type YES)
npm run cli -- recover --network mainnet --execute

# Single transfer (still uses the 10-day listing endpoint internally)
npm run cli -- recover --network mainnet \
  --transfer-id 019e2bfe-ff83-7803-929f-2e3aea8ece85 --execute

# Background monitor (polls every 60s by default)
npm run cli -- monitor --network mainnet --interval 60
```

Mnemonic input:

- **Env var** (scripted use): `RECOVERY_MNEMONIC="word1 word2 …" npm run cli -- recover`
- **Interactive** (default): you'll be prompted, input hidden.

## What success looks like

After a successful `recover --execute`:

```
Results (1):
┌─────────┬───────────────────────────────────────┬─────────┬────────────────────────┬───────┐
│ (index) │ transferId                            │ success │ sparkStatusTrackingId  │ error │
├─────────┼───────────────────────────────────────┼─────────┼────────────────────────┼───────┤
│ 0       │ 019e2bfe-ff83-7803-929f-2e3aea8ece85  │ true    │ 019e2c…                │       │
└─────────┴───────────────────────────────────────┴─────────┴────────────────────────┴───────┘
```

The `sparkStatusTrackingId` is the id of the return transfer Flashnet has queued back to your identity. You can look it up on SparkScan to watch it confirm.

Open your Spark wallet — the funds reappear after the next sync as the leaves move from `TRANSFER_LOCKED` → `RETURNED` → `Available`.

> The `list` and `recover` outputs intentionally omit per-transfer amounts: Flashnet's `listClawbackableTransfers` API does not return them. Cross-reference each transfer id at `https://sparkscan.io/tx/<id>` to see the amount before signing the clawback.

## When it can't help

- `list` shows zero transfers and your missing funds *aren't* in your token balance → the 10-day window probably elapsed. Contact Flashnet support with your transfer id and identity public key.
- `clawback` returns `accepted: false` with a specific error → that error string is the only diagnostic Flashnet returns; pass it on when escalating.
