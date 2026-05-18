import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

export async function promptYesNo(question: string): Promise<boolean> {
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    const answer = await rl.question(`${question} `);
    return answer.trim().toLowerCase() === "yes";
  } finally {
    rl.close();
  }
}

export async function readMnemonic(): Promise<string> {
  const env = process.env.RECOVERY_MNEMONIC;
  if (env && env.trim().split(/\s+/).length >= 12) {
    return env.trim();
  }

  if (!stdin.isTTY) {
    throw new Error(
      "No mnemonic provided. Set RECOVERY_MNEMONIC env var or run in an interactive terminal."
    );
  }

  const rl = createInterface({ input: stdin, output: stdout });
  try {
    const phrase = (
      await rl.question("Recovery phrase: ")
    ).trim();
    if (phrase.split(/\s+/).length < 12) {
      throw new Error("Mnemonic must be at least 12 words.");
    }
    return phrase;
  } finally {
    rl.close();
  }
}
