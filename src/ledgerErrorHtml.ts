// Turns ledger's error output into an HTML page for a webview
// Shared by the balance report and the reconcile view

import * as path from "path";
import { ERROR_FORMATTING_CSS } from "./errorFormattingCss";

export function escapeHtml(text: string): string {
  const map: { [key: string]: string } = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  };
  return text.replace(/[&<>"']/g, (m) => map[m]);
}

// A place in a file the user can click to open. The path travels in data
// attributes and is read by the page's click listener (see errorPageHtml);
// it is never pasted into JavaScript.
function fileLink(filePath: string, line: string, label: string): string {
  const file = escapeHtml(filePath);
  return `<span class="file-link" data-file="${file}" data-line="${line}" title="Click to open ${file} at line ${line}">${label}</span>`;
}

function label(text: string): string {
  return `<span class="context-label">${text}</span>`;
}

function formatLine(line: string): string {
  const parsing = line.match(/^While parsing file "(.+)", line (\d+):$/);
  if (parsing) {
    const [, file, lineNumber] = parsing;
    const name = escapeHtml(path.basename(file));
    return `${label("While parsing file")} ${fileLink(file, lineNumber, `&quot;${name}&quot;, line ${lineNumber}`)}:`;
  }

  const included = line.match(/^In file included from "(.+)", line (\d+):$/);
  if (included) {
    const [, file, lineNumber] = included;
    const name = escapeHtml(path.basename(file));
    return `${label("In file included from")} ${fileLink(file, lineNumber, `&quot;${name}&quot;, line ${lineNumber}`)}:`;
  }

  const balancing = line.match(
    /^While balancing transaction from "(.+)", lines (\d+)-(\d+):$/,
  );
  if (balancing) {
    const [, file, start, end] = balancing;
    const name = escapeHtml(path.basename(file));
    return `${label("While balancing transaction")} from &quot;${name}&quot;, lines ${fileLink(file, start, start)}-${fileLink(file, end, end)}:`;
  }

  return escapeHtml(line)
    .replace(/Error: (.+)/g, '<span class="error-message">Error: $1</span>')
    .replace(
      /^(While parsing file|While balancing transaction|While parsing transaction)/,
      label("$1"),
    );
}

/**
 * Formats ledger's error output: file locations become links, the quoted
 * transaction is set apart, and the error message stands out.
 */
export function formatLedgerError(error: string): string {
  const lines = error.trim().split("\n");
  let html = "";
  let inQuote = false;

  lines.forEach((line, index) => {
    const isLast = index === lines.length - 1;
    // Ledger quotes the offending transaction with "> ". Consecutive quoted
    // lines form one block.
    const quoted = /^> ./.test(line) && !isLast;
    if (quoted && !inQuote) {
      html += '<span class="quoted-block">';
    }
    if (!quoted && inQuote) {
      html += "</span>";
    }
    inQuote = quoted;
    html += formatLine(line) + (isLast ? "" : "\n");
  });

  return `<div class="error-details">${html}</div>`;
}

/**
 * A whole error page. Clicking a file location posts
 * `{command: "openFile", filePath, lineNumber}` to the extension.
 */
export function errorPageHtml(title: string, error: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${escapeHtml(title)}</title>
    <style>
        body {
            font-family: var(--vscode-font-family);
            font-size: var(--vscode-font-size);
            color: var(--vscode-errorForeground);
            background-color: var(--vscode-editor-background);
            margin: 0;
            padding: 15px;
        }
        .error {
            padding: 15px;
            background-color: var(--vscode-inputValidation-errorBackground);
            border: 1px solid var(--vscode-inputValidation-errorBorder);
            border-radius: 3px;
            line-height: 1.5;
        }
${ERROR_FORMATTING_CSS}
        .error-details {
            margin-top: 10px;
            padding: 8px;
            background-color: var(--vscode-editor-background);
            border-radius: 3px;
            font-family: var(--vscode-editor-font-family);
            white-space: pre-wrap;
        }
        .error-type {
            font-weight: bold;
            color: var(--vscode-errorForeground);
            margin-bottom: 8px;
        }
    </style>
</head>
<body>
    <div class="error">
        <div class="error-type">⚠️ ${escapeHtml(title)}</div>
        ${formatLedgerError(error)}
    </div>
    <script>
        const vscode = acquireVsCodeApi();
        document.addEventListener('click', (event) => {
            const link = event.target.closest('.file-link');
            if (link) {
                vscode.postMessage({
                    command: 'openFile',
                    filePath: link.dataset.file,
                    lineNumber: link.dataset.line
                });
            }
        });
    </script>
</body>
</html>`;
}
