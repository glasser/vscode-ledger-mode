# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Development Commands

```bash
# Install dependencies and setup
npm install

# Development workflow
npm run compile       # Compile TypeScript
npm run watch        # Watch mode for automatic compilation
npm test             # Run all tests (includes syntax tests, linting, formatting)
npm run test:coverage # Run tests with coverage report
npm run lint         # ESLint checking
npm run format       # Format code with Prettier

# Testing specific parts
npm run test:syntax  # Run TextMate grammar tests only
npm run compile-tests # Compile test files only

# Distribution
npm run package      # Create .vsix file for distribution
```

**Requirements**: Ledger CLI should be installed for full testing and development. Tests fail if ledger isn't available (by design - this ensures the assumption that ledger is installed is validated).

## Architecture Overview

This is a comprehensive VSCode extension for [Ledger](https://ledger-cli.org/) accounting files. The architecture follows VSCode extension patterns with clear separation of concerns:

### Core Components

**Main Entry (`src/extension.ts`)**: Orchestrates registration of all providers and commands. Extension activates for `.ledger` and `.rec` files.

**Ledger CLI Integration (`src/ledgerCli.ts`)**: Central interface to the external `ledger` binary. Handles subprocess execution, error parsing, and data extraction (accounts, payees, validation, balance reports).

**One reading of ledger syntax (`src/ledgerSyntax.ts`)**: Every feature that reads or edits transactions uses this module to parse header and posting lines and to decide where a transaction starts and ends. It follows what the ledger CLI does, checked against the real binary:

- A transaction is a header line plus the indented lines below it. A blank line or a non-indented line ends it. There is no feature-specific variation on this.
- Dates use `-` or `/`. A header may have an effective date (`date=date`); the status marker goes after both.
- A `;` starts a header note only after two spaces or a tab. After a single space it is part of the payee.
- An indented line starting with `;` is a comment, never a posting: it is never given a status and never moved.
- The account ends at two spaces or a tab.
- `parseHeader` returns `null` for a header it can't fully read. Callers must then leave the transaction alone rather than guess.

`src/transactionStatus.ts` holds the rules for status markers (one marker on the header when every posting agrees, markers on postings otherwise), shared by `Ctrl+C Ctrl+C` and the reconcile view.

`src/ledgerDates.ts` holds date handling: parsing what a person types, and where a date belongs in a file.

### Key Features

**Syntax Highlighting**: TextMate grammar in `syntaxes/ledger.tmLanguage.json` with Emacs-inspired state-based coloring. Cleared transactions are dimmed, uncleared are bold, pending are highlighted.

**Transaction Completion (`src/transactionCompletion.ts`)**: `Ctrl+C Tab` analyzes existing transactions for the same payee and suggests common posting patterns via QuickPick.

**File Organization (`src/ledgerOrganizer.ts`)**: Sorts transactions chronologically and aligns amounts to consistent columns. Comments travel with the transaction below them; everything above the first transaction stays at the top. The result is checked against the original and refused if any transaction would mean something different.

**Autocompletion (`src/completionProvider.ts`)**: Context-aware completion for payees (on transaction lines) and accounts (on posting lines). Results are cached per document until its text changes. Suggestions are ranked by use, with each use counting half as much for every two years of age.

**Real-time Diagnostics (`src/diagnosticProvider.ts`)**: Pipes the editor's text (saved or not) to the ledger CLI one second after typing stops, and shows errors/warnings in the VSCode Problems panel. An error inside an included file is shown on the `include` line.

**Balance Reports (`src/balanceReportView.ts`)**: Webview-based reports that auto-update on file changes. Supports custom price databases via `; price-db: path` comment directive.

**Reconciliation (`src/reconciliationToggler.ts`)**: `Ctrl+C Ctrl+C` toggles transaction/posting reconciliation states with marker normalization.

### Testing Strategy

- **Data-driven tests**: Test cases in `test/data/<feature>/`, one directory per case, with input/expected pairs
- **TextMate grammar tests**: `test/data/syntax/` using `vscode-tmgrammar-test` library
- **VSCode integration tests**: Extension activation, language registration, formatter integration
- **CLI integration tests**: Run the real ledger binary, and fail if it isn't installed
- **100% code coverage requirement**: Use `npm run test:coverage` to verify

### File Organization Patterns

Tests are organized by feature area with descriptive names. Format/organize tests use directory-based test data with `input.ledger` and `expected.ledger` files. The extension follows VSCode extension conventions with `package.json` contributions for languages, grammars, commands, and keybindings.

### Development Notes

- Uses `mise.toml` for Node.js version pinning
- ESLint + Prettier for code quality
- TypeScript strict mode enabled
- Extension works without ledger CLI for basic features, requires it for advanced functionality

### Development Workflow and Patterns

**Committing**: Don't commit without asking first. David reviews diffs in VSCode before approving commits.

**Test-Driven Development**: Always write tests first, ensure 100% coverage is maintained. Use `npm run test:coverage` and check the bottom output for coverage verification.

**Code Comments**: When encountering seemingly incorrect behavior (like blank line handling), investigate thoroughly. Sometimes apparent bugs are actually intentional design decisions for specific use cases. Add clear explanatory comments rather than "fixing" working code.

**Ledger Syntax Questions**: When unsure how ledger treats some syntax, run the real `ledger` on a small example rather than reasoning about it, then record the answer as a case in `test/data/ledger-syntax/`.

**TextMate Grammar Testing**: Use the `vscode-tmgrammar-test` library for syntax highlighting tests. Test files use ledger comment syntax (`;`) and caret positioning to verify specific token scopes.

**Data-Driven Testing**: Prefer test case definitions defined by files in directories on disk over hardcoded test logic. Create reusable test data files when testing complex scenarios with multiple input/output pairs. This is especially important and useful when creating tests for functions that process text: so easy to represent in files!

**Integration Testing**: Test actual VSCode integration, not just unit logic. Use real ledger CLI validation when possible rather than mocking.

**Flaky Tests**: The vscode-test suite opens a real VSCode window on David's laptop. Tests can appear flaky if human activity interferes with the window. If a test just passed, trust that result.
