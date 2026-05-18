import { FlashnetClient, FlashnetError, isFlashnetError } from "@flashnet/sdk";
import type { ClawbackAttemptResult } from "@flashnet/sdk";
import type { ClawbackResponse, ClawbackTransfer } from "@flashnet/sdk/types";
import { SparkWallet } from "@buildonspark/spark-sdk";

export type Network = "MAINNET" | "REGTEST" | "TESTNET" | "SIGNET" | "LOCAL";

export interface RecoverOptions {
  mnemonic: string;
  network: Network;
  execute: boolean;
  targetTransferId?: string;
}

export interface ClawbackOutcome {
  transferId: string;
  poolId: string;
  success: boolean;
  sparkStatusTrackingId?: string;
  requestId?: string;
  errorCode?: string;
  error?: string;
  actionHint?: string;
}

async function makeClient(mnemonic: string, network: Network): Promise<FlashnetClient> {
  const { wallet } = await SparkWallet.initialize({
    mnemonicOrSeed: mnemonic,
    options: { network },
  });
  const client = new FlashnetClient(wallet);
  await client.initialize();
  return client;
}

export async function listClawbackable(
  mnemonic: string,
  network: Network,
  limit = 100
): Promise<ClawbackTransfer[]> {
  const client = await makeClient(mnemonic, network);
  const res = await client.listClawbackableTransfers({ limit });
  return res.transfers ?? [];
}

function attemptToOutcome(r: ClawbackAttemptResult, poolId: string): ClawbackOutcome {
  if (r.success) {
    const resp: ClawbackResponse | undefined = r.response;
    return {
      transferId: r.transferId,
      poolId,
      success: true,
      sparkStatusTrackingId: resp?.sparkStatusTrackingId,
      requestId: resp?.requestId,
    };
  }
  return {
    transferId: r.transferId,
    poolId,
    success: false,
    error: r.error ?? "unknown error",
  };
}

export async function recover(opts: RecoverOptions): Promise<{
  dryRun: boolean;
  candidates: ClawbackTransfer[];
  results: ClawbackOutcome[];
}> {
  const client = await makeClient(opts.mnemonic, opts.network);

  const list = await client.listClawbackableTransfers({ limit: 100 });
  let candidates = list.transfers ?? [];

  if (opts.targetTransferId) {
    candidates = candidates.filter((t) => t.id === opts.targetTransferId);
    if (candidates.length === 0) {
      throw new Error(
        `Transfer ${opts.targetTransferId} is not in the clawbackable list. ` +
          "It may already have been settled, be past the 10-day window, or belong to a different identity."
      );
    }
  }

  if (!opts.execute) {
    return { dryRun: true, candidates, results: [] };
  }

  // clawbackMultiple takes one lpIdentityPublicKey per call, so group by pool.
  const groups = new Map<string, string[]>();
  for (const t of candidates) {
    const existing = groups.get(t.lpIdentityPublicKey);
    if (existing) {
      existing.push(t.id);
    } else {
      groups.set(t.lpIdentityPublicKey, [t.id]);
    }
  }

  const results: ClawbackOutcome[] = [];
  for (const [poolId, ids] of groups) {
    const batch = await client.clawbackMultiple(ids, poolId);
    for (const r of batch) {
      results.push(attemptToOutcome(r, poolId));
    }
  }

  return { dryRun: false, candidates, results };
}

export interface MonitorOptions {
  mnemonic: string;
  network: Network;
  intervalMs: number;
}

export async function monitor(opts: MonitorOptions): Promise<void> {
  const client = await makeClient(opts.mnemonic, opts.network);

  const handle = client.startClawbackMonitor({
    intervalMs: opts.intervalMs,
    onClawbackSuccess: (r) => {
      const tracking = r.response?.sparkStatusTrackingId;
      console.log(
        `[monitor] recovered ${r.transferId}` + (tracking ? ` (tracking ${tracking})` : "")
      );
    },
    onClawbackError: (id, err) => {
      console.error(`[monitor] failed ${id}: ${describeError(err)}`);
    },
    onPollComplete: (r) => {
      if (r.transfersFound > 0) {
        console.log(
          `[monitor] poll: ${r.clawbacksSucceeded}/${r.clawbacksAttempted} succeeded ` +
            `(${r.transfersFound} found)`
        );
      }
    },
    onPollError: (e) => {
      console.error(`[monitor] poll error: ${describeError(e)}`);
    },
  });

  // pollNow() so the user sees activity immediately instead of waiting one interval.
  void handle.pollNow();

  console.log(`Monitoring every ${opts.intervalMs}ms. Press Ctrl+C to stop.`);
  await new Promise<void>((resolve) => {
    process.once("SIGINT", () => {
      handle.stop();
      resolve();
    });
  });
}

/**
 * Render an unknown error with FlashnetError detail when available — the SDK
 * attaches errorCode, actionHint and remediation that are far more useful than
 * the bare message.
 */
export function describeError(err: unknown): string {
  if (isFlashnetError(err)) {
    return formatFlashnetError(err);
  }
  if (err instanceof Error) return err.message;
  return String(err);
}

function formatFlashnetError(err: FlashnetError): string {
  const parts = [`[${err.errorCode}] ${err.message}`];
  if (err.actionHint) parts.push(`hint: ${err.actionHint}`);
  if (err.remediation) parts.push(`remediation: ${err.remediation}`);
  if (err.requestId) parts.push(`requestId: ${err.requestId}`);
  return parts.join(" | ");
}
