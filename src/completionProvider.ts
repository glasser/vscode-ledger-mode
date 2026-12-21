// Provides autocompletion for merchant names and account names
// Uses error-tolerant parsing that works even when files have syntax errors

import * as vscode from "vscode";
import { completionCache, UsageScores } from "./completionCache";
import { parseHeader } from "./ledgerSyntax";

/**
 * The names containing `typed`, best first: optionally those starting with
 * it before the rest, then the most used, then alphabetically. A name equal
 * to what is typed is left out; there is nothing to complete.
 */
export function rankCompletions(
  scores: UsageScores,
  typed: string,
  options: { prefixFirst?: boolean } = {},
): string[] {
  const needle = typed.toLowerCase();
  const startsWith = (name: string) =>
    options.prefixFirst === true && name.toLowerCase().startsWith(needle);

  return Array.from(scores.entries())
    .filter(([name]) => name !== typed && name.toLowerCase().includes(needle))
    .sort(([a, aScore], [b, bScore]) => {
      if (startsWith(a) !== startsWith(b)) {
        return startsWith(a) ? -1 : 1;
      }
      if (aScore !== bScore) {
        return bScore - aScore;
      }
      return a.localeCompare(b);
    })
    .map(([name]) => name);
}

// VSCode orders suggestions that match equally well by sortText, and
// alphabetically by label when there is none. Numbering them keeps ours in
// the order they were ranked.
function rankSortText(index: number): string {
  return String(index).padStart(6, "0");
}

export function registerCompletionProviders(context: vscode.ExtensionContext) {
  // Register merchant/payee completion provider with more trigger characters
  const payeeProvider = vscode.languages.registerCompletionItemProvider(
    "ledger",
    new PayeeCompletionProvider(),
    " ", // Trigger on space after date
    "a",
    "b",
    "c",
    "d",
    "e",
    "f",
    "g",
    "h",
    "i",
    "j",
    "k",
    "l",
    "m",
    "n",
    "o",
    "p",
    "q",
    "r",
    "s",
    "t",
    "u",
    "v",
    "w",
    "x",
    "y",
    "z",
  );

  // Register account completion provider with specific trigger characters
  const accountProvider = vscode.languages.registerCompletionItemProvider(
    "ledger",
    new AccountCompletionProvider(),
    ":", // Trigger on colon for account hierarchies
    " ", // Also trigger on space for account names
    "A",
    "E",
    "I",
    "L",
    "C", // Common account prefixes (Assets, Expenses, Income, Liabilities, CC)
  );

  context.subscriptions.push(payeeProvider, accountProvider);
}

class PayeeCompletionProvider implements vscode.CompletionItemProvider {
  async provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
  ): Promise<vscode.CompletionItem[]> {
    const lineText = document.lineAt(position).text;

    // Only on a transaction header, with the cursor in the payee
    const header = parseHeader(lineText);
    if (!header) {
      return [];
    }
    const prefixLength = header.payeeStart;
    if (position.character < prefixLength) {
      return [];
    }

    const currentText = lineText
      .substring(prefixLength, position.character)
      .trim();

    return rankCompletions(
      completionCache.getPayees(document),
      currentText,
    ).map((payee, index) => {
      const item = new vscode.CompletionItem(
        payee,
        vscode.CompletionItemKind.Value,
      );
      item.detail = "Payee";
      item.insertText = payee;
      item.sortText = rankSortText(index);

      // If there's already some text after the date/status part, replace it
      if (currentText.length > 0) {
        item.range = new vscode.Range(
          position.line,
          prefixLength, // Start from after date/status/code
          position.line,
          position.character,
        );
      }

      return item;
    });
  }
}

class AccountCompletionProvider implements vscode.CompletionItemProvider {
  async provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
  ): Promise<vscode.CompletionItem[]> {
    const lineText = document.lineAt(position).text;

    // Only on an indented (posting) line; the account is everything after
    // the indentation
    const accountMatch = lineText
      .substring(0, position.character)
      .match(/^\s+(.*)$/);
    if (!accountMatch) {
      return [];
    }
    const currentAccount = accountMatch[1];

    // Don't provide completions if we've hit multiple spaces (amount area) or semicolon (comment)
    if (/\s{2,}|;/.test(currentAccount)) {
      return [];
    }

    return rankCompletions(
      completionCache.getAccounts(document),
      currentAccount,
      { prefixFirst: true },
    ).map((account, index) => {
      const item = new vscode.CompletionItem(
        account,
        vscode.CompletionItemKind.Module,
      );
      item.detail = "Account";
      item.insertText = account + "  ";
      item.sortText = rankSortText(index);

      // If there's already some text, replace it
      if (currentAccount.length > 0) {
        item.range = new vscode.Range(
          position.line,
          position.character - currentAccount.length,
          position.line,
          position.character,
        );
      }

      return item;
    });
  }
}
