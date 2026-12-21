// Interface to the ledger binary for executing commands
// Provides methods to validate files and generate balance reports

import { spawn } from "child_process";
import * as vscode from "vscode";
import * as path from "path";
import * as fs from "fs";
import { ledgerProcessGate } from "./coalesce";

export interface LedgerError {
  message: string;
  line?: number;
  column?: number;
  severity: "error" | "warning";
  /** Set when the problem is in an included file: where it really is. */
  related?: { file: string; line: number };
}

export interface LedgerCommandResult {
  success: boolean;
  stdout: string;
  stderr: string;
  /** The exit code, or -1 if the process was killed by a signal. */
  exitCode: number;
  /** The signal that killed the process, if one did. */
  signal?: string;
}

export class LedgerCommandError extends Error {
  constructor(
    message: string,
    public result: LedgerCommandResult,
  ) {
    super(message);
    this.name = "LedgerCommandError";
  }
}

/** Ledger's own words when it has any; otherwise whatever went wrong. */
export function failureText(error: unknown): string {
  if (error instanceof LedgerCommandError && error.result.stderr) {
    return error.result.stderr;
  }
  return error instanceof Error ? error.message : String(error);
}

export interface BalanceReportResult {
  report: string;
  command: string;
}

export interface BalanceReporter {
  getBalanceReport(filePath: string): Promise<BalanceReportResult>;
}

/** The configured path of the ledger binary. */
export function ledgerExecutable(): string {
  return vscode.workspace
    .getConfiguration("ledger")
    .get("executablePath", "ledger");
}

/**
 * Runs the ledger binary. Every run in the extension goes through here, so
 * the shared gate can limit how many are alive at once.
 */
export function runLedger(
  args: string[],
  options: { cwd?: string; stdin?: string; executable?: string } = {},
): Promise<LedgerCommandResult> {
  return ledgerProcessGate.run(
    () =>
      new Promise((resolve, reject) => {
        const ledger = spawn(options.executable ?? ledgerExecutable(), args, {
          cwd: options.cwd,
        });

        let stdout = "";
        let stderr = "";

        ledger.stdout.on("data", (data) => {
          stdout += data.toString();
        });

        ledger.stderr.on("data", (data) => {
          stderr += data.toString();
        });

        ledger.on("close", (code, signal) => {
          resolve({
            success: code === 0,
            stdout,
            stderr,
            exitCode: code ?? -1,
            ...(signal ? { signal } : {}),
          });
        });

        ledger.on("error", (error) => {
          reject(error);
        });

        // Ledger may exit without reading all of its input; that is not an
        // error worth reporting on its own.
        ledger.stdin.on("error", () => undefined);
        ledger.stdin.end(options.stdin ?? "");
      }),
  );
}

/** Runs ledger and throws a LedgerCommandError unless it succeeds. */
export async function runLedgerOrThrow(
  args: string[],
  options: { cwd?: string; stdin?: string; executable?: string } = {},
): Promise<string> {
  const result = await runLedger(args, options);
  if (!result.success) {
    throw new LedgerCommandError(describeFailure(result), result);
  }
  return result.stdout;
}

function describeFailure(result: LedgerCommandResult): string {
  const how = result.signal
    ? `was killed by ${result.signal}`
    : `failed (code ${result.exitCode})`;
  return `Ledger ${how}${result.stderr ? `: ${result.stderr}` : ""}`;
}

/**
 * The price database a ledger file asks for with a `; price-db: path`
 * comment in its first 20 lines, or `prices` next to the file by default.
 * Relative paths are relative to the ledger file.
 */
export function priceDbPathFor(filePath: string): string {
  let priceDb = "prices";
  try {
    const lines = fs.readFileSync(filePath, "utf8").split("\n");
    for (const line of lines.slice(0, 20)) {
      const match = line.match(/^\s*;\s*price-db:\s*(.+)$/);
      if (match) {
        priceDb = match[1].trim();
        break;
      }
    }
  } catch {
    // An unreadable file gets the default.
  }
  return path.resolve(path.dirname(filePath), priceDb);
}

export class LedgerCli {
  /** @param executable - overrides the configured ledger binary (for tests) */
  constructor(private executable?: string) {}

  /** Checks a ledger file as it is on disk. */
  async validateFile(filePath: string): Promise<LedgerError[]> {
    return this.validateText(fs.readFileSync(filePath, "utf8"), filePath);
  }

  /**
   * Checks ledger text that may not be saved yet. `filePath` is where the
   * text lives (or will), so that relative `include`s resolve.
   */
  async validateText(text: string, filePath: string): Promise<LedgerError[]> {
    const directory = path.dirname(filePath);
    const cwd =
      path.isAbsolute(filePath) && fs.existsSync(directory)
        ? directory
        : undefined;

    const result = await runLedger(["-f", "-", "--no-color", "balance"], {
      cwd,
      stdin: text,
      executable: this.executable,
    });
    if (result.success) {
      return [];
    }

    const errors = this.parseErrors(result.stderr);
    if (errors.length === 0) {
      // Ledger failed without saying anything we recognise (killed, or an
      // unexpected message). Never report that as a clean file.
      return [{ message: describeFailure(result), severity: "error" }];
    }
    return errors;
  }

  async getBalanceReport(filePath: string): Promise<BalanceReportResult> {
    const args: string[] = [];

    const priceDbPath = priceDbPathFor(filePath);
    if (fs.existsSync(priceDbPath)) {
      args.push("--price-db", priceDbPath);
    }

    args.push(
      "-X",
      "$",
      "-s",
      "--real",
      "bal",
      "not",
      "^Income",
      "and",
      "not",
      "^Expense",
    );

    // The command as the user could run it themselves
    const displayArgs = ["-f", filePath, ...args];
    const command = `${ledgerExecutable()} ${displayArgs.map((a) => (a.includes(" ") || a.startsWith("^") ? `'${a}'` : a)).join(" ")}`;

    const report = await runLedgerOrThrow(
      ["-f", filePath, "--force-color", ...args],
      { executable: this.executable },
    );
    return { report, command };
  }

  /**
   * Turns ledger's error output into a list of problems.
   *
   * Ledger describes each problem as a block:
   *
   *   In file included from "main.ledger", line 7:      (zero or more)
   *   While parsing file "inc.ledger", line 3:
   *   ...context...
   *   Error: Transaction does not balance
   *
   * When the problem is in an included file, it is reported on the include
   * line of the file being checked, with the real location attached.
   */
  parseErrors(errorOutput: string): LedgerError[] {
    const errors: LedgerError[] = [];
    const lines = errorOutput.split("\n");

    let includedFrom: number[] = [];
    let location: { file: string; line: number } | null = null;
    let remainder = "";

    const finish = (message: string) => {
      const here = location!;
      if (includedFrom.length > 0) {
        errors.push({
          message: `${path.basename(here.file)} line ${here.line}: ${message}`,
          line: includedFrom[0] - 1, // VSCode uses 0-based line numbers
          severity: "error",
          related: { file: here.file, line: here.line - 1 },
        });
      } else {
        errors.push({ message, line: here.line - 1, severity: "error" });
      }
      includedFrom = [];
      location = null;
      remainder = "";
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      const includeMatch = line.match(
        /^In file included from "[^"]*", line (\d+):/,
      );
      const parsingMatch = line.match(
        /^While parsing file "([^"]*)", line (\d+):/,
      );
      if (includeMatch || parsingMatch) {
        // A block that never reached its "Error:" line is still a problem.
        if (location) {
          finish("Transaction error");
        }
        if (includeMatch) {
          includedFrom.push(parseInt(includeMatch[1], 10));
        } else {
          location = {
            file: parsingMatch![1],
            line: parseInt(parsingMatch![2], 10),
          };
        }
        continue;
      }

      if (location) {
        if (line.startsWith("Unbalanced remainder is:")) {
          remainder = (lines[i + 1] ?? "").trim();
        } else if (line.startsWith("Error:")) {
          const message = line.substring(6).trim();
          finish(
            message === "Transaction does not balance" && remainder
              ? `${message} (off by ${remainder})`
              : message,
          );
        }
        continue;
      }

      // Outside a block: "filename:line:column: Error: message",
      // "filename:line: Error: message", or anything mentioning an error.
      const match =
        line.match(/^([^:]+):(\d+):(\d+):\s*(Error|Warning):\s*(.+)$/) ||
        line.match(/^([^:]+):(\d+):()\s*(Error|Warning):\s*(.+)$/);
      if (match) {
        errors.push({
          message: match[5],
          line: parseInt(match[2], 10) - 1,
          ...(match[3] ? { column: parseInt(match[3], 10) - 1 } : {}),
          severity: match[4] === "Error" ? "error" : "warning",
        });
      } else if (line.includes("Error:") || line.includes("Warning:")) {
        errors.push({
          message: line,
          severity: line.includes("Warning:") ? "warning" : "error",
        });
      }
    }

    if (location) {
      finish("Transaction error");
    }

    return errors;
  }

  async isLedgerAvailable(): Promise<boolean> {
    try {
      const result = await runLedger(["--version"], {
        executable: this.executable,
      });
      return result.success;
    } catch {
      return false;
    }
  }
}
