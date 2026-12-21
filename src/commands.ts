// Registers all commands for the extension
// Including balance report viewing and transaction completion

import * as vscode from "vscode";
import { BalanceReportViewProvider } from "./balanceReportView";
import { TransactionCompleter } from "./transactionCompletion";
import { LedgerOrganizer } from "./ledgerOrganizer";
import { NowMarkerProvider } from "./nowMarker";
import { ReconciliationToggler } from "./reconciliationToggler";
import { RecurringTransactionProcessor } from "./recurringTransactions";
import { ReconcileViewProvider } from "./reconcileView";
import {
  describeDate,
  parseDateString,
  planDateInsertion,
} from "./ledgerDates";

/**
 * Registers a command that works on the active ledger file. Anything it
 * throws is shown to the user as "`failure`: reason".
 */
function registerLedgerCommand(
  command: string,
  failure: string,
  run: (editor: vscode.TextEditor) => Promise<unknown> | unknown,
): vscode.Disposable {
  return vscode.commands.registerCommand(command, async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== "ledger") {
      vscode.window.showErrorMessage("No active Ledger file");
      return;
    }

    try {
      await run(editor);
    } catch (error) {
      vscode.window.showErrorMessage(`${failure}: ${error}`);
    }
  });
}

/**
 * Asks for a date, showing what the input means as it is typed. Empty
 * input means `whenEmpty()`. Returns undefined if the prompt is cancelled.
 */
async function promptForDate(options: {
  prompt: string;
  placeHolder: string;
  /** Starts the preview: "Will insert", "Will generate up to". */
  preview: string;
  /** What to suggest when the input can't be understood. */
  examples: string;
  whenEmpty: () => Date;
}): Promise<Date | undefined> {
  const resolve = (value: string) =>
    value.trim() === "" ? options.whenEmpty() : parseDateString(value);

  const input = await vscode.window.showInputBox({
    prompt: options.prompt,
    placeHolder: options.placeHolder,
    validateInput: (value: string) => {
      const date = resolve(value);
      return date
        ? {
            severity: vscode.InputBoxValidationSeverity.Info,
            message: `${options.preview}: ${describeDate(date)}`,
          }
        : {
            severity: vscode.InputBoxValidationSeverity.Error,
            message: `Invalid date format. Try ${options.examples}`,
          };
    },
  });
  if (input === undefined) {
    return undefined;
  }

  const date = resolve(input);
  if (!date) {
    throw new Error("Invalid date format");
  }
  return date;
}

/** Replaces the document's text. False if it is already `content`. */
async function replaceDocument(
  editor: vscode.TextEditor,
  content: string,
): Promise<boolean> {
  const original = editor.document.getText();
  if (content === original) {
    return false;
  }
  const fullRange = new vscode.Range(
    editor.document.positionAt(0),
    editor.document.positionAt(original.length),
  );
  await editor.edit((editBuilder) => editBuilder.replace(fullRange, content));
  return true;
}

export function registerCommands(
  context: vscode.ExtensionContext,
  nowMarkerProvider: NowMarkerProvider,
) {
  const balanceReportProvider = new BalanceReportViewProvider(context);
  const reconcileViewProvider = new ReconcileViewProvider(context);

  // Load each ledger file's account list in the background, so the
  // reconcile view can offer it at once
  const warmAccounts = (document: vscode.TextDocument) => {
    if (document.languageId === "ledger" && document.uri.scheme === "file") {
      void reconcileViewProvider.warmCache(document.fileName);
    }
  };
  vscode.workspace.textDocuments.forEach(warmAccounts);

  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(warmAccounts),

    registerLedgerCommand(
      "ledger.showBalanceReport",
      "Failed to generate balance report",
      (editor) => balanceReportProvider.show(editor.document.fileName),
    ),

    registerLedgerCommand(
      "ledger.completeTransaction",
      "Failed to complete transaction",
      async (editor) => {
        const success = await TransactionCompleter.completeTransaction(
          editor.document,
          editor.selection.active,
        );
        if (success) {
          vscode.window.showInformationMessage("Transaction completed");
        }
      },
    ),

    // Starts a new transaction at the right place for its date
    registerLedgerCommand(
      "ledger.insertDate",
      "Failed to insert date",
      async (editor) => {
        const targetDate = await promptForDate({
          prompt:
            "Enter date (natural language supported: 'last wednesday', '3 days ago', '2024-01-15', or just '15' for most recent 15th) or press Enter for today",
          placeHolder: "today",
          preview: "Will insert",
          examples:
            "natural language like 'last monday', 'yesterday', or specific dates like '2024-01-15'",
          whenEmpty: () => new Date(),
        });
        if (!targetDate) {
          return;
        }

        const insertion = planDateInsertion(
          editor.document.getText(),
          targetDate,
        );
        await editor.edit((editBuilder) => {
          editBuilder.insert(
            new vscode.Position(insertion.line, insertion.character),
            insertion.text,
          );
        });

        // Put the cursor after the date, ready for the payee
        const cursor = new vscode.Position(
          insertion.cursorLine,
          insertion.cursorCharacter,
        );
        editor.selection = new vscode.Selection(cursor, cursor);
        editor.revealRange(
          new vscode.Range(cursor, cursor),
          vscode.TextEditorRevealType.InCenter,
        );
        await vscode.commands.executeCommand("editor.action.triggerSuggest");
      },
    ),

    registerLedgerCommand(
      "ledger.sortFile",
      "Failed to sort ledger file",
      async (editor) => {
        const changed = await replaceDocument(
          editor,
          LedgerOrganizer.sortLedgerContent(editor.document.getText()),
        );
        vscode.window.showInformationMessage(
          changed
            ? "Ledger file sorted and formatted"
            : "Ledger file is already sorted",
        );
      },
    ),

    registerLedgerCommand(
      "ledger.jumpToNow",
      "Failed to jump to now",
      (editor) => nowMarkerProvider.jumpToNow(editor),
    ),

    registerLedgerCommand(
      "ledger.toggleReconciliation",
      "Failed to toggle reconciliation",
      (editor) => ReconciliationToggler.toggleAtCursor(editor),
    ),

    registerLedgerCommand(
      "ledger.reconcile",
      "Failed to open reconcile view",
      (editor) => reconcileViewProvider.show(editor.document.fileName),
    ),

    registerLedgerCommand(
      "ledger.generateRecurringTransactions",
      "Failed to generate recurring transactions",
      async (editor) => {
        const targetDate = await promptForDate({
          prompt:
            "Generate recurring transactions up to date (natural language supported: 'next month', '2024-12-31') or press Enter for two months from today",
          placeHolder: "two months from today",
          preview: "Will generate up to",
          examples:
            "natural language like 'next month', 'end of year', or specific dates like '2024-12-31'",
          whenEmpty: () => {
            const twoMonthsFromToday = new Date();
            twoMonthsFromToday.setMonth(twoMonthsFromToday.getMonth() + 2);
            return twoMonthsFromToday;
          },
        });
        if (!targetDate) {
          return;
        }

        const changed = await replaceDocument(
          editor,
          await new RecurringTransactionProcessor().processRecurringTransactions(
            editor.document.getText(),
            targetDate,
          ),
        );
        vscode.window.showInformationMessage(
          changed
            ? "Recurring transactions generated successfully"
            : "No recurring transactions found or all are already up to date",
        );
      },
    ),
  );
}
