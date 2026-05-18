#!/usr/bin/env node
import { parseArgs } from "node:util";
import { promptYesNo, readMnemonic } from "./prompt.js";
import {
  describeError,
  listClawbackable,
  monitor,
  recover,
  type Network,
} from "./recover.js";

const USAGE = `Usage: flashnet-recover <command> [options]

Commands:
  list                            Show clawbackable transfers for the wallet.
  recover                         Dry-run a recovery (no --execute). Add --execute to sign.
  monitor                         Background-poll the clawback queue.
  help                            Show this message.

Options:
  --network <mainnet|regtest|testnet|signet|local>
                                  Default: mainnet
  --transfer-id <id>              Narrow recover to a single transfer.
  --execute                       Required to actually submit clawback intents.
  --limit <n>                     Max transfers to list (default 100).
  --interval <seconds>            Monitor poll interval (default 60, min 10).
  -h, --help                      Show this message.

Mnemonic:
  Set the RECOVERY_MNEMONIC env var, or you will be prompted interactively.
  The prompt is visible so you can verify spelling — run somewhere private
  and clear the terminal afterwards. Never written to disk by this tool.
`;

function parseNetwork(value: string | undefined): Network {
  const v = (value ?? "mainnet").toLowerCase();
  switch (v) {
    case "mainnet": return "MAINNET";
    case "regtest": return "REGTEST";
    case "testnet": return "TESTNET";
    case "signet":  return "SIGNET";
    case "local":   return "LOCAL";
    default:
      throw new Error(
        `Unsupported network: ${value}. Use mainnet|regtest|testnet|signet|local.`
      );
  }
}

function parsePositiveInt(value: string | undefined, name: string, min = 1): number {
  if (value === undefined) throw new Error(`Missing --${name}`);
  const n = Number(value);
  if (!Number.isInteger(n) || n < min) {
    throw new Error(`--${name} must be an integer >= ${min} (got ${JSON.stringify(value)})`);
  }
  return n;
}

function printTable(rows: Array<Record<string, unknown>>): void {
  if (rows.length === 0) {
    console.log("(no rows)");
    return;
  }
  console.table(rows);
}

async function cmdList(network: Network, limit: number): Promise<void> {
  const mnemonic = await readMnemonic();
  const transfers = await listClawbackable(mnemonic, network, limit);
  console.log(`Found ${transfers.length} clawbackable transfer(s) on ${network}.`);
  printTable(
    transfers.map((t) => ({
      id: t.id,
      pool: t.lpIdentityPublicKey,
      createdAt: t.createdAt ?? "",
    }))
  );
  if (transfers.length === 0) {
    console.log(
      "\nNo transfers eligible. Either they were already settled by Flashnet " +
        "or they are past the 10-day clawback window."
    );
  } else {
    console.log(
      "\nNote: the API does not return per-transfer amounts. Look up " +
        "https://sparkscan.io/tx/<id> for the amount before claiming back."
    );
  }
}

async function cmdRecover(
  network: Network,
  execute: boolean,
  targetTransferId: string | undefined
): Promise<void> {
  const mnemonic = await readMnemonic();

  if (execute) {
    const confirmed = await promptYesNo(
      `About to sign clawback intent(s) on ${network}. Type YES to confirm:`
    );
    if (!confirmed) {
      console.log("Aborted.");
      return;
    }
  }

  const result = await recover({ mnemonic, network, execute, targetTransferId });

  console.log(`Candidates (${result.candidates.length}):`);
  printTable(
    result.candidates.map((t) => ({
      id: t.id,
      pool: t.lpIdentityPublicKey,
      createdAt: t.createdAt ?? "",
    }))
  );

  if (result.dryRun) {
    console.log("\nDry run. Re-run with --execute to perform the clawback.");
    return;
  }

  console.log(`\nResults (${result.results.length}):`);
  printTable(
    result.results.map((r) => ({
      transferId: r.transferId,
      success: r.success,
      sparkStatusTrackingId: r.sparkStatusTrackingId ?? "",
      error: r.error ?? "",
    }))
  );

  const failed = result.results.filter((r) => !r.success);
  if (failed.length > 0) {
    process.exitCode = 1;
  } else {
    console.log(
      "\nFlashnet has accepted the clawback intent(s). The funds will return as " +
        "Spark transfers to your identity; open your wallet and wait for the next sync."
    );
  }
}

async function cmdMonitor(network: Network, intervalSec: number): Promise<void> {
  const mnemonic = await readMnemonic();
  await monitor({ mnemonic, network, intervalMs: intervalSec * 1000 });
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      network: { type: "string" },
      "transfer-id": { type: "string" },
      execute: { type: "boolean", default: false },
      limit: { type: "string", default: "100" },
      interval: { type: "string", default: "60" },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  const command = positionals[0];

  if (values.help || !command || command === "help") {
    console.log(USAGE);
    return;
  }

  const network = parseNetwork(values.network);

  switch (command) {
    case "list":
      await cmdList(network, parsePositiveInt(values.limit, "limit"));
      return;
    case "recover":
      await cmdRecover(network, !!values.execute, values["transfer-id"]);
      return;
    case "monitor":
      await cmdMonitor(network, parsePositiveInt(values.interval, "interval", 10));
      return;
    default:
      console.error(`Unknown command: ${command}\n`);
      console.error(USAGE);
      process.exit(2);
  }
}

main().catch((err) => {
  console.error(`error: ${describeError(err)}`);
  process.exit(1);
});
