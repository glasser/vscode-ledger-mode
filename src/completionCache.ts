// Remembers what a document's transactions say, for completion
// Parsing a large ledger on every keystroke would be too slow

import * as vscode from "vscode";
import { ParsedTransaction, TransactionParser } from "./transactionCompletion";
import { parseLeadingDate } from "./ledgerSyntax";

/**
 * How much a payee or account is "in use": every use counts, but a use
 * counts for half as much for every two years of age. Something used
 * weekly years ago ends up below something used monthly now, while a
 * yearly bill stays well above one-off payees.
 */
export type UsageScores = Map<string, number>;

const HALF_LIFE_YEARS = 2;
const MS_PER_YEAR = 365.25 * 24 * 60 * 60 * 1000;

/** What one use on `date` is worth at time `now`. */
export function usageWeight(date: Date | null, now: Date): number {
  if (!date) {
    return 0;
  }
  // A date in the future (a scheduled transaction) counts as today.
  const ageYears = Math.max(0, now.getTime() - date.getTime()) / MS_PER_YEAR;
  return Math.pow(0.5, ageYears / HALF_LIFE_YEARS);
}

interface CacheEntry {
  version: number;
  transactions: ParsedTransaction[];
  payees: UsageScores;
  accounts: UsageScores;
}

export class CompletionCache {
  // Keyed on the document object and checked against its version, so an
  // entry is used exactly as long as the text hasn't changed, and goes away
  // with the document.
  private cache = new WeakMap<vscode.TextDocument, CacheEntry>();

  private entry(document: vscode.TextDocument, now: Date): CacheEntry {
    const cached = this.cache.get(document);
    if (cached && cached.version === document.version) {
      return cached;
    }

    const transactions = TransactionParser.getAllTransactions(document);
    const payees: UsageScores = new Map();
    const accounts: UsageScores = new Map();
    const add = (scores: UsageScores, name: string, weight: number) => {
      scores.set(name, (scores.get(name) ?? 0) + weight);
    };

    for (const transaction of transactions) {
      const weight = usageWeight(parseLeadingDate(transaction.date), now);
      if (transaction.payee) {
        add(payees, transaction.payee, weight);
      }
      for (const posting of transaction.postings) {
        add(accounts, posting.account, weight);
      }
    }

    const entry = {
      version: document.version,
      transactions,
      payees,
      accounts,
    };
    this.cache.set(document, entry);
    return entry;
  }

  getTransactions(document: vscode.TextDocument): ParsedTransaction[] {
    return this.entry(document, new Date()).transactions;
  }

  /** Every payee in the document, with how much it is in use. */
  getPayees(document: vscode.TextDocument, now = new Date()): UsageScores {
    return this.entry(document, now).payees;
  }

  /** Every account in the document, with how much it is in use. */
  getAccounts(document: vscode.TextDocument, now = new Date()): UsageScores {
    return this.entry(document, now).accounts;
  }
}

// Singleton instance for production use
export const completionCache = new CompletionCache();
