# Ledger Mode

A comprehensive Visual Studio Code extension for working with [Ledger](https://ledger-cli.org/) accounting files. Inspired by [Emacs ledger-mode](https://github.com/ledger/ledger-mode), this extension brings essential ledger editing features to VSCode with native integration.

This extension is entirely designed for my own use: I've taken all the features I loved about Emacs ledger-mode and made all the tweaks that I've wanted to make for years. I do not plan to publish this to the VSCode marketplace or to treat this as a collaborative open source project to serve everybody's needs. But if this works for you (either for direct use or as something to fork and tweak), that's great.

## Features (partial list)

### Syntax Highlighting

- Emacs-inspired styling where a transaction's state decides how it looks
- Cleared (`*`) transactions are dimmed (a fixed grey), uncleared ones use your theme's normal text colour with the payee in bold, and pending (`!`) ones are highlighted
- Everything else (dates, amounts, comments, directives) is coloured by your VSCode theme
- Support for all Ledger file format elements: transactions, accounts, amounts, comments, and directives

### Error-Tolerant Autocompletion

- Merchant/payee completion: type on transaction lines and get suggestions from existing payees
- Account completion with hierarchical support
- Works even when your file has syntax errors or unbalanced transactions
- Context-aware completion that knows whether you're on a transaction line or posting line
- Sorted by use, weighted towards recent use: each use counts half as much for every two years of age

### Error Diagnostics

- Real-time validation using the `ledger` CLI
- Errors and warnings appear in VSCode's Problems panel
- Checks what is in the editor, saved or not, one second after you stop typing
- An error inside an `include`d file is shown on the `include` line, with a link to where it really is
- Automatic clearing of diagnostics when files are closed

### Balance Reports

- Command: "Ledger: Show Balance Report" to generate and view balance reports
- Reports open in a non-editable webview panel with ANSI color support
- Auto-updates whenever the ledger file is saved
- Colorblind-friendly highlighting with negative balances shown with red background
- Clickable error locations: click file references in errors to jump to the line
- Uses custom format: `ledger --price-db prices -X $ -s --real bal not ^Income and not ^Expense`
- Supports custom price database via `; price-db: path` comment directive

### File Organization & Formatting

- Format on Save: automatically organize ledger files when you save (configurable)
- Transaction sorting: sort transactions chronologically. Comments travel with the transaction below them, and everything above the first transaction (includes, directives, a file header) stays at the top
- Amount alignment: align posting amounts to consistent columns for readability
- Data preservation: the result is checked against the original and discarded if any transaction would mean something different
- A blank line ends a transaction, as in ledger; gaps between transactions are normalised to one blank line
- Indentation detection: respects existing indentation style (1-space, 4-space, etc.)
- Comment preservation: maintains all comments and associates them with correct transactions

### Smart Transaction Completion (Ctrl+C Tab)

- After typing a payee name, press `Ctrl+C Tab` to autocomplete the entire transaction
- Analyzes existing transactions with the same payee
- Suggests the most common posting pattern (breaking ties with recency)
- Multiple patterns available via VSCode's QuickPick interface
- Automatically removes transaction state markers (`*`, `!`) while preserving your date

### Date Insertion (Ctrl+C Ctrl+T)

- Smart date insertion with interactive prompts
- Supports natural language dates: "today", "yesterday", "last monday", etc.
- Smart positioning: automatically finds the correct chronological position
- Multiple formats: YYYY-MM-DD, MM/DD/YYYY, MM-DD-YYYY, and relative dates
- Shares positioning logic with the "Jump to Now" marker

### Reconciliation Management (Ctrl+C Ctrl+C)

- Toggle reconciliation status of transactions and postings
- Click any line in a transaction and toggle its reconciliation state
- Smart state management: automatically consolidates all postings to transaction level when possible
- Individual posting control: break apart consolidated transactions to control individual postings
- Supports all reconciliation markers: uncleared, cleared (`*`), and pending (`!`)

### Reconcile View

- Command: "Ledger: Reconcile" lists an account's uncleared postings next to the cleared-plus-pending balance and, optionally, a target balance to reconcile against
- Space toggles a posting between uncleared and pending; Clear All turns pending into cleared
- Changes are written to the file. If the file has unsaved edits the view refuses and offers to save first
- If ledger can't read the file, the view shows ledger's error instead of a list

### Recurring Transactions

- A transaction whose header ends with a note like `; RECUR:1m` (also `y`, `w`, `d`) is a template
- Command: "Ledger: Generate Recurring Transactions" copies each template forward up to a date you choose; the note moves to the newest copy

### Navigation Features

- Jump to Now marker: command to quickly navigate to today's position in chronologically-sorted files
- Current date highlighting: visual marker showing where today's transactions would be inserted

## Requirements

- VSCode: Version 1.74.0 or higher
- Ledger CLI: The extension uses the `ledger` binary for validation and data extraction
  - Install from: https://ledger-cli.org/download.html
  - Or via package managers: `brew install ledger`, `apt install ledger`, etc.

Note: Syntax highlighting, autocompletion, formatting and the editing commands work without the Ledger CLI. Diagnostics, balance reports and the reconcile view require it.

## Installation

`npm i && npm run install-in-vscode`

## Usage

1. Open a Ledger file: Files with the `.ledger` extension are automatically recognized
2. Start typing: Get Emacs-style syntax highlighting immediately
3. Autocompletion:
   - On transaction lines: Type a space after the date to get payee suggestions
   - On posting lines: Type account names to get account suggestions
4. Error checking: Validation errors appear in the Problems panel shortly after you stop typing
5. Balance reports: Use Command Palette → "Ledger: Show Balance Report"
6. Transaction completion: Type a payee name and press `Ctrl+C Tab`
7. Format on save: Enable in VSCode settings or manually format with `Shift+Alt+F`
8. Insert date: Press `Ctrl+C Ctrl+T` for smart date insertion with prompts
9. Toggle reconciliation: Press `Ctrl+C Ctrl+C` to toggle transaction reconciliation status

## Configuration

### VSCode Settings

The extension supports standard VSCode formatting settings:

```json
{
  "ledger.executablePath": "ledger",
  "[ledger]": {
    "editor.formatOnSave": true
  }
}
```

- `ledger.executablePath`: Path to the ledger binary (default: "ledger")
- `editor.formatOnSave`: Enable automatic formatting when saving ledger files (recommended)

### Ledger File Configuration

You can configure balance reports by adding a comment directive at the top of your ledger file:

```ledger
; price-db: prices
; or
; price-db: /path/to/your/price-database

2024-01-01 Example Transaction
    Assets:Bank     $100.00
    Expenses:Food  -$100.00
```

- `; price-db: path`: Specifies the price database file for balance reports (default: "prices")

## Development

### Prerequisites

- Node.js 24 and npm (or use mise - see setup below)
- VSCode

### Setup

```bash
# Clone the repository
git clone <repository-url>
cd vscode-ledger-mode

# Install Node.js (using mise - recommended)
mise install

# Install dependencies
npm install

# Compile TypeScript
npm run compile
```

> **Note**: This project uses [mise](https://mise.jdx.dev/) to pin the Node.js version. The `mise.toml` file specifies the exact Node version to use for consistent development environments.

### Development Workflow

```bash
# Watch mode for automatic compilation
npm run watch

# Run tests
npm run test

# Lint code
npm run lint

# Compile tests
npm run compile-tests
```

### Testing

The extension includes comprehensive tests using `@vscode/test-cli`:

- **Unit tests**: Core functionality, transaction parsing, formatting logic
- **Data-driven tests**: File-based organize/format test cases with YAML configurations
- **VSCode integration tests**: Extension activation, language registration, formatter integration
- **CLI tests**: Ledger binary integration (these fail if `ledger` is not installed, on purpose)
- **TextMate grammar tests**: Syntax highlighting validation
- **Error-tolerant parsing tests**: Validates functionality with malformed files
- **Comprehensive test coverage** of all major functionality with **100% code coverage**

```bash
# Run all tests
npm run test

# Or use VSCode's built-in test runner
# Press F5 and select "Extension Tests"
```

### Building for Distribution

```bash
# Package the extension
npm run package

# This creates a .vsix file you can install or distribute
```

### Project Structure

```
vscode-ledger-mode/
├── src/
│   ├── extension.ts                # Entry point: registers everything below
│   ├── commands.ts                 # The commands in the Command Palette
│   │
│   ├── ledgerSyntax.ts             # Reads header and posting lines; finds transactions
│   ├── transactionStatus.ts        # Rules for cleared/pending markers
│   ├── ledgerDates.ts              # Parsing typed dates; where a date belongs in a file
│   │
│   ├── ledgerOrganizer.ts          # Sorting and formatting
│   ├── documentFormatter.ts        # Hooks the organizer into VSCode formatting
│   ├── reconciliationToggler.ts    # C-c C-c
│   ├── transactionCompletion.ts    # C-c TAB
│   ├── completionProvider.ts       # Payee and account suggestions
│   ├── completionCache.ts          # Per-document usage scores for suggestions
│   ├── recurringTransactions.ts    # RECUR templates
│   ├── balanceQuickFix.ts          # Quick fix for small imbalances
│   ├── nowMarker.ts                # "Now" marker and Jump to Now
│   │
│   ├── ledgerCli.ts                # Running ledger; reading its errors
│   ├── coalesce.ts                 # Keeps the number of ledger processes down
│   ├── diagnosticProvider.ts       # Problems panel
│   ├── balanceReportView.ts        # Balance report webview
│   ├── reconcileView.ts            # Reconcile webview: behaviour
│   ├── reconcileViewHtml.ts        # Reconcile webview: page
│   ├── reconcileLedgerInterface.ts # Queries ledger for the reconcile view
│   ├── reconcileFileEditor.ts      # Writes status changes to the file
│   ├── reconcileBalanceParser.ts   # Parses a typed target balance
│   ├── sexpParser.ts               # Reads ledger's `emacs` output
│   ├── ledgerErrorHtml.ts          # Error page shared by the webviews
│   ├── editorNavigation.ts         # Opening a file at a line
│   └── errorFormattingCss.ts, ansiColorsCss.ts  # Shared styles
├── syntaxes/
│   └── ledger.tmLanguage.json      # Syntax highlighting rules
├── test/
│   ├── suite/                      # Tests written as code
│   ├── data/                       # Data-driven tests: cases are files on disk
│   ├── testUtils.ts                # Shared test utilities
│   └── generators/                 # HTML preview generators
├── package.json                    # Extension manifest
├── CLAUDE.md                       # Development guide for Claude Code
└── README.md                       # This file
```

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes with tests
4. Ensure all tests pass: `npm run test`
5. Ensure linting passes: `npm run lint`
6. Submit a pull request

## License

This project is licensed under the GNU General Public License v3.0. See the [LICENSE](LICENSE) file for details.

This extension is inspired by and builds upon concepts from [Emacs ledger-mode](https://github.com/ledger/ledger-mode), which is also licensed under the GPL.

## Acknowledgments

- Inspired by [Emacs ledger-mode](https://github.com/ledger/ledger-mode)
- Built for the [Ledger](https://ledger-cli.org/) accounting system

## Limitations

- **Single file per window**: The Balance Report and Reconcile views work with one ledger file at a time per VSCode window. If you have multiple ledger files open, these features operate on the currently active file when invoked.

## Troubleshooting

### Ledger CLI Not Found

If you see errors about the ledger command not being found:

1. Install Ledger CLI from https://ledger-cli.org/
2. Ensure it's in your PATH
3. Or configure `ledger.executablePath` in VSCode settings

### Syntax Highlighting Not Working

1. Ensure the file has a `.ledger` extension
2. Try manually setting the language: Command Palette → "Change Language Mode" → "Ledger"

### Autocompletion Not Working

1. Check the file's language mode is "Ledger"
2. Suggestions come from the payees and accounts already in the file, so a new file has none to offer
3. Payees are suggested on a transaction's header line after the date; accounts on indented posting lines

### Tests Failing

The tests require the Ledger CLI to be installed, and fail without it. They also open a real VSCode window; using the computer while they run can make a test fail spuriously.

## Development Notes

The bulk of this extension was written by [Claude Code](https://claude.ai/code) guided by David Glasser, partially as an educational experience in learning what Claude Code can do.
