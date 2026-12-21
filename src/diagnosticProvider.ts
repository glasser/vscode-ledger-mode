// Provides error diagnostics by running ledger CLI on the document
// Shows errors in VSCode's Problems panel

import * as vscode from "vscode";
import { LedgerCli, LedgerError } from "./ledgerCli";
import { CoalescingTask } from "./coalesce";

/** How long typing must pause before the document is checked. */
const TYPING_DEBOUNCE_MS = 1000;

export function registerDiagnosticProvider(context: vscode.ExtensionContext) {
  const collection = vscode.languages.createDiagnosticCollection("ledger");
  const diagnosticProvider = new LedgerDiagnosticProvider(
    new LedgerCli(),
    collection,
  );
  const check = (doc: vscode.TextDocument) => {
    if (doc.languageId === "ledger") {
      void diagnosticProvider.updateDiagnostics(doc);
    }
  };

  vscode.workspace.onDidOpenTextDocument(check, null, context.subscriptions);
  vscode.workspace.onDidSaveTextDocument(check, null, context.subscriptions);

  // While typing, check what is in the editor (saved or not) once the
  // typing pauses.
  let timeout: NodeJS.Timeout | undefined;
  vscode.workspace.onDidChangeTextDocument(
    (event) => {
      if (event.document.languageId === "ledger") {
        clearTimeout(timeout);
        timeout = setTimeout(() => check(event.document), TYPING_DEBOUNCE_MS);
      }
    },
    null,
    context.subscriptions,
  );

  // Clear diagnostics when document is closed
  vscode.workspace.onDidCloseTextDocument(
    (doc) => {
      collection.delete(doc.uri);
      diagnosticProvider.forget(doc);
    },
    null,
    context.subscriptions,
  );

  // Check all open ledger documents
  vscode.workspace.textDocuments.forEach(check);

  context.subscriptions.push(collection, {
    dispose: () => clearTimeout(timeout),
  });
}

/** Turns one problem ledger reported into a diagnostic on `document`. */
export function toDiagnostic(
  error: LedgerError,
  document: vscode.TextDocument,
): vscode.Diagnostic {
  // Ledger can name a line past the end (the file's last line without a
  // newline, for instance); stay inside the document.
  const line = Math.min(error.line ?? 0, document.lineCount - 1);
  const range =
    error.column !== undefined
      ? new vscode.Range(line, error.column, line, error.column + 1)
      : new vscode.Range(
          line,
          0,
          line,
          Math.max(1, document.lineAt(line).text.length),
        );

  const diagnostic = new vscode.Diagnostic(
    range,
    error.message,
    error.severity === "warning"
      ? vscode.DiagnosticSeverity.Warning
      : vscode.DiagnosticSeverity.Error,
  );
  diagnostic.source = "ledger";

  // A problem in an included file is shown on the include line, with a
  // link to where it really is.
  if (error.related) {
    diagnostic.relatedInformation = [
      new vscode.DiagnosticRelatedInformation(
        new vscode.Location(
          vscode.Uri.file(error.related.file),
          new vscode.Position(error.related.line, 0),
        ),
        error.message,
      ),
    ];
  }
  return diagnostic;
}

export class LedgerDiagnosticProvider {
  // One ledger run in flight per document; bursts of changes merge into one rerun.
  private readonly tasks = new Map<string, CoalescingTask>();
  private readonly latestDocument = new Map<string, vscode.TextDocument>();

  constructor(
    private ledgerCli: Pick<LedgerCli, "validateText">,
    private collection: vscode.DiagnosticCollection,
  ) {}

  updateDiagnostics(document: vscode.TextDocument): Promise<void> {
    const key = document.uri.toString();
    this.latestDocument.set(key, document);
    let task = this.tasks.get(key);
    if (!task) {
      task = new CoalescingTask(() =>
        this.validate(this.latestDocument.get(key)!),
      );
      this.tasks.set(key, task);
    }
    return task.request();
  }

  /** Drops what is remembered about a closed document. */
  forget(document: vscode.TextDocument): void {
    const key = document.uri.toString();
    this.tasks.delete(key);
    this.latestDocument.delete(key);
  }

  private async validate(document: vscode.TextDocument): Promise<void> {
    try {
      // The text in the editor, which may not be saved yet.
      const errors = await this.ledgerCli.validateText(
        document.getText(),
        document.fileName,
      );
      this.collection.set(
        document.uri,
        errors.map((error) => toDiagnostic(error, document)),
      );
    } catch (error) {
      // Ledger could not be run at all (not installed, most likely). That is
      // not a problem with the file.
      console.error("Failed to validate ledger file:", error);
      this.collection.set(document.uri, []);
    }
  }
}
