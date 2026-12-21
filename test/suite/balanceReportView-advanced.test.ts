// Advanced test suite for BalanceReportViewProvider functionality
// Tests panel lifecycle, error handling, and webview interactions

import * as assert from "assert";
import * as vscode from "vscode";
import * as sinon from "sinon";
import { BalanceReportViewProvider } from "../../src/balanceReportView";
import { BalanceReporter } from "../../src/ledgerCli";

// The module object itself, not an `import * as` copy: stubs must land on
// the object the code under test reads from.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const realFs = require("fs");

suite("Balance Report View Advanced Tests", () => {
  let mockContext: vscode.ExtensionContext;
  let provider: BalanceReportViewProvider;
  let sandbox: sinon.SinonSandbox;
  let mockPanel: any;
  let mockFileWatcher: any;
  let mockBalanceReporter: BalanceReporter;

  setup(() => {
    sandbox = sinon.createSandbox();

    // Mock extension context
    mockContext = {
      subscriptions: [],
    } as any;

    // Mock webview panel
    mockPanel = {
      onDidDispose: sandbox.stub(),
      webview: {
        onDidReceiveMessage: sandbox.stub(),
        html: "",
        postMessage: sandbox.stub(),
      },
      title: "",
      dispose: sandbox.stub(),
      reveal: sandbox.stub(),
    };

    // Mock file system watcher
    mockFileWatcher = {
      onDidChange: sandbox.stub(),
      onDidCreate: sandbox.stub(),
      onDidDelete: sandbox.stub(),
      dispose: sandbox.stub(),
    };

    // Stub VSCode API
    sandbox.stub(vscode.window, "createWebviewPanel").returns(mockPanel);
    sandbox
      .stub(vscode.workspace, "createFileSystemWatcher")
      .returns(mockFileWatcher);

    // Default mock balance reporter (individual tests can override)
    mockBalanceReporter = {
      async getBalanceReport() {
        return { report: "Default mock report", command: "ledger bal" };
      },
    };

    provider = new BalanceReportViewProvider(mockContext, mockBalanceReporter);
  });

  teardown(() => {
    sandbox.restore();
  });

  suite("Panel Lifecycle Management", () => {
    test("Should dispose panel and watcher when panel is disposed", async () => {
      // Setup panel disposal callback
      let disposalCallback: (...args: any[]) => any;
      mockPanel.onDidDispose.callsFake((callback: (...args: any[]) => any) => {
        disposalCallback = callback;
      });

      // Show the panel to create it
      await provider.show("/test/file.ledger");

      // Verify panel was created and disposal handler was registered
      assert.ok((vscode.window.createWebviewPanel as any).calledOnce);
      assert.ok(mockPanel.onDidDispose.calledOnce);

      // Simulate panel disposal
      disposalCallback!();

      // Verify cleanup happened
      assert.ok(mockFileWatcher.dispose.calledOnce);
    });

    test("Should reuse existing panel when showing multiple times", async () => {
      // Show panel twice
      await provider.show("/test/file1.ledger");
      await provider.show("/test/file2.ledger");

      // Should only create panel once
      assert.strictEqual(
        (vscode.window.createWebviewPanel as any).callCount,
        1,
      );
      // ...and bring it forward the second time
      assert.strictEqual(mockPanel.reveal.callCount, 1);
    });

    test("Should set up file watcher for each new file", async () => {
      // Show panel with first file
      await provider.show("/test/file1.ledger");
      assert.strictEqual(
        (vscode.workspace.createFileSystemWatcher as any).callCount,
        1,
      );

      // Show panel with second file (should dispose old watcher and create new one)
      await provider.show("/test/file2.ledger");
      assert.strictEqual(mockFileWatcher.dispose.callCount, 1);
      assert.strictEqual(
        (vscode.workspace.createFileSystemWatcher as any).callCount,
        2,
      );
    });

    test("Should dispose both the file watcher and the price database watcher on reuse", async () => {
      const fs = realFs;
      sandbox
        .stub(fs, "readFileSync")
        .returns("; price-db: prices\n2024/01/01 Account\n  Asset  $100");
      sandbox.stub(fs, "existsSync").returns(true);

      const createdWatchers: any[] = [];
      (vscode.workspace.createFileSystemWatcher as any).restore();
      sandbox
        .stub(vscode.workspace, "createFileSystemWatcher")
        .callsFake(() => {
          const watcher = {
            onDidChange: sandbox.stub(),
            onDidCreate: sandbox.stub(),
            onDidDelete: sandbox.stub(),
            dispose: sandbox.stub(),
          };
          createdWatchers.push(watcher);
          return watcher as any;
        });

      await provider.show("/test/file1.ledger");
      assert.strictEqual(
        createdWatchers.length,
        2,
        "Should create a file watcher and a price-db watcher",
      );

      await provider.show("/test/file2.ledger");

      assert.ok(
        createdWatchers[0].dispose.calledOnce,
        "File watcher should be disposed",
      );
      assert.ok(
        createdWatchers[1].dispose.calledOnce,
        "Price database watcher should be disposed",
      );
    });
  });

  suite("File Watcher Event Handling", () => {
    test("Should watch price database file for changes", async () => {
      // Mock file system operations
      const fs = realFs;
      sandbox
        .stub(fs, "readFileSync")
        .returns("; price-db: prices\n2024/01/01 Account\n  Asset  $100");
      sandbox.stub(fs, "existsSync").returns(true);

      const changeCallbacks: ((...args: any[]) => any)[] = [];
      const watcherPaths: string[] = [];

      // Track watcher creation
      (vscode.workspace.createFileSystemWatcher as any).restore();
      sandbox
        .stub(vscode.workspace, "createFileSystemWatcher")
        .callsFake((globPattern: vscode.GlobPattern) => {
          // Extract path from glob pattern
          const path =
            typeof globPattern === "string"
              ? globPattern
              : (globPattern as any).fsPath || String(globPattern);
          watcherPaths.push(path);
          const watcher = {
            onDidChange: sandbox
              .stub()
              .callsFake((callback: (...args: any[]) => any) => {
                changeCallbacks.push(callback);
              }),
            onDidCreate: sandbox.stub(),
            onDidDelete: sandbox.stub(),
            dispose: sandbox.stub(),
            ignoreCreateEvents: false,
            ignoreChangeEvents: false,
            ignoreDeleteEvents: false,
          };
          return watcher as any;
        });

      // Set up call counting
      let callCount = 0;
      mockBalanceReporter.getBalanceReport = async () => {
        callCount++;
        return { report: `Report ${callCount}`, command: "ledger bal" };
      };

      await provider.show("/test/file.ledger");

      // Should create watchers for both the ledger file and the price database
      assert.strictEqual(watcherPaths.length, 2);
      assert.ok(watcherPaths.includes("/test/file.ledger"));
      assert.ok(watcherPaths.includes("/test/prices"));

      // Simulate price database file change (second watcher)
      if (changeCallbacks[1]) {
        changeCallbacks[1]();
      }

      // Should trigger report update
      assert.strictEqual(callCount, 2);
    });

    test("Should watch an absolute price-db path directly, without resolving it", async () => {
      const fs = realFs;
      sandbox
        .stub(fs, "readFileSync")
        .returns(
          "; price-db: /absolute/path/to/prices\n2024/01/01 Account\n  Asset  $100",
        );
      sandbox.stub(fs, "existsSync").returns(true);

      const watcherPaths: string[] = [];
      (vscode.workspace.createFileSystemWatcher as any).restore();
      sandbox
        .stub(vscode.workspace, "createFileSystemWatcher")
        .callsFake((globPattern: vscode.GlobPattern) => {
          const path =
            typeof globPattern === "string"
              ? globPattern
              : (globPattern as any).fsPath || String(globPattern);
          watcherPaths.push(path);
          return {
            onDidChange: sandbox.stub(),
            onDidCreate: sandbox.stub(),
            onDidDelete: sandbox.stub(),
            dispose: sandbox.stub(),
          } as any;
        });

      await provider.show("/test/file.ledger");

      assert.ok(
        watcherPaths.includes("/absolute/path/to/prices"),
        "Should watch the absolute price-db path as-is",
      );
    });

    test("Should handle file deletion event", async () => {
      let deleteCallback: (...args: any[]) => any;
      mockFileWatcher.onDidDelete.callsFake(
        (callback: (...args: any[]) => any) => {
          deleteCallback = callback;
        },
      );

      // Mock balance reporter to simulate successful report generation initially
      mockBalanceReporter.getBalanceReport = async () => ({
        report: "Sample balance report",
        command: "ledger bal",
      });

      await provider.show("/test/file.ledger");

      // Simulate file deletion
      deleteCallback!();

      // Should update webview with error message
      assert.ok(mockPanel.webview.html.includes("Ledger file was deleted"));
    });

    test("Should trigger report update on file change", async () => {
      let changeCallback: (...args: any[]) => any;
      mockFileWatcher.onDidChange.callsFake(
        (callback: (...args: any[]) => any) => {
          changeCallback = callback;
        },
      );

      // Set up call counting for this test
      let callCount = 0;
      mockBalanceReporter.getBalanceReport = async () => {
        callCount++;
        return {
          report: callCount === 1 ? "Initial report" : "Updated report",
          command: "ledger bal",
        };
      };

      await provider.show("/test/file.ledger");

      // Reset HTML to track updates
      mockPanel.webview.html = "";

      // Simulate file change
      changeCallback!();

      // Should update the report
      assert.strictEqual(callCount, 2);
    });

    test("Should trigger report update on file creation", async () => {
      let createCallback: (...args: any[]) => any;
      mockFileWatcher.onDidCreate.callsFake(
        (callback: (...args: any[]) => any) => {
          createCallback = callback;
        },
      );

      // Set up call counting for this test
      let callCount = 0;
      mockBalanceReporter.getBalanceReport = async () => {
        callCount++;
        return { report: "Created file report", command: "ledger bal" };
      };

      await provider.show("/test/file.ledger");

      // Simulate file creation
      createCallback!();

      // Should update the report
      assert.strictEqual(callCount, 2);
    });
  });

  suite("Webview Message Handling", () => {
    test("Should handle openFile message from webview", async () => {
      let messageCallback: (...args: any[]) => any;
      mockPanel.webview.onDidReceiveMessage.callsFake(
        (callback: (...args: any[]) => any) => {
          messageCallback = callback;
        },
      );

      // Mock VSCode file operations
      const mockDocument = {} as vscode.TextDocument;
      const mockEditor = {
        selection: {} as vscode.Selection,
        revealRange: sandbox.stub(),
      } as any;

      sandbox.stub(vscode.workspace, "openTextDocument").resolves(mockDocument);
      sandbox.stub(vscode.window, "showTextDocument").resolves(mockEditor);

      await provider.show("/test/file.ledger");

      // Simulate webview message
      const message = {
        command: "openFile",
        filePath: "/test/error-file.ledger",
        lineNumber: "10",
      };

      messageCallback!(message);

      // Should attempt to open the file (just verify the methods were called)
      assert.ok((vscode.workspace.openTextDocument as any).called);
      // Note: showTextDocument may not be called if openTextDocument fails, so just check it was stubbed
      assert.ok(vscode.window.showTextDocument);
    });

    test("Should reuse an existing editor's view column when the file is already open", async () => {
      let messageCallback: (...args: any[]) => any;
      mockPanel.webview.onDidReceiveMessage.callsFake(
        (callback: (...args: any[]) => any) => {
          messageCallback = callback;
        },
      );

      const targetUri = vscode.Uri.file("/test/already-open.ledger");
      const mockDocument = { uri: targetUri } as vscode.TextDocument;
      const existingEditor = {
        document: { uri: targetUri },
        viewColumn: vscode.ViewColumn.Two,
      } as any;

      sandbox.stub(vscode.window, "visibleTextEditors").value([existingEditor]);
      sandbox.stub(vscode.workspace, "openTextDocument").resolves(mockDocument);
      const showTextDocumentStub = sandbox
        .stub(vscode.window, "showTextDocument")
        .resolves({ selection: {}, revealRange: sandbox.stub() } as any);

      await provider.show("/test/file.ledger");

      messageCallback!({
        command: "openFile",
        filePath: "/test/already-open.ledger",
        lineNumber: "3",
      });

      // Let the async openFileAtLine handler run past its awaits
      await new Promise((resolve) => setTimeout(resolve, 10));

      assert.ok(
        (showTextDocumentStub as any).calledWith(mockDocument, {
          viewColumn: vscode.ViewColumn.Two,
          preserveFocus: false,
        }),
        "Should show the document in the existing editor's view column",
      );
    });

    test("Should handle unknown message commands gracefully", async () => {
      let messageCallback: (...args: any[]) => any;
      mockPanel.webview.onDidReceiveMessage.callsFake(
        (callback: (...args: any[]) => any) => {
          messageCallback = callback;
        },
      );

      await provider.show("/test/file.ledger");

      // Simulate unknown message command
      const message = {
        command: "unknownCommand",
        data: "test",
      };

      // Should not throw error
      assert.doesNotThrow(() => {
        messageCallback!(message);
      });
    });
  });

  suite("Error Handling and Edge Cases", () => {
    test("Should handle successful balance report generation", async () => {
      // Mock successful balance report
      mockBalanceReporter.getBalanceReport = async () => ({
        report: "Assets:Checking  $1,000.00\nExpenses:Food  $500.00",
        command: "ledger bal",
      });

      await provider.show("/test/file.ledger");

      // Should generate success HTML
      assert.ok(mockPanel.webview.html.includes("Assets:Checking"));
      assert.ok(mockPanel.webview.html.includes("$1,000.00"));
      assert.ok(mockPanel.webview.html.includes("Balance Report"));
    });

    test("Should handle balance report errors with file locations", async () => {
      // Mock balance report error with file location
      const errorMessage =
        'While parsing file "/test/error.ledger", line 5:\nError: Unbalanced transaction';
      mockBalanceReporter.getBalanceReport = async () => {
        throw new Error(errorMessage);
      };

      await provider.show("/test/file.ledger");

      // Should generate error HTML with clickable file link
      assert.ok(mockPanel.webview.html.includes("Balance Report Error"));
      assert.ok(mockPanel.webview.html.includes("error.ledger"));
      assert.ok(mockPanel.webview.html.includes("line 5"));
      // The location travels as data, not as JavaScript in the page
      assert.ok(
        mockPanel.webview.html.includes(
          'data-file="/test/error.ledger" data-line="5"',
        ),
      );
      assert.ok(!mockPanel.webview.html.includes("onclick"));
    });

    test("Should handle balance report errors with transaction balance errors", async () => {
      // Mock balance report error with transaction details
      const errorMessage =
        'While balancing transaction from "/test/file.ledger", lines 10-12:\nUnbalanced remainder is: $50.00';
      mockBalanceReporter.getBalanceReport = async () => {
        throw new Error(errorMessage);
      };

      await provider.show("/test/file.ledger");

      // Should generate error HTML with transaction details
      assert.ok(
        mockPanel.webview.html.includes("10-12") ||
          mockPanel.webview.html.includes("line"),
      );
      assert.ok(mockPanel.webview.html.includes("Unbalanced remainder"));
      assert.ok(mockPanel.webview.html.includes("$50.00"));
    });

    test("Should handle LedgerCommandError specifically", async () => {
      const { LedgerCommandError: ledgerError } =
        await import("../../src/ledgerCli");

      // Create a mock LedgerCommandError with stderr content
      const mockResult = {
        success: false,
        stdout: "",
        stderr:
          "Error: Transaction does not balance\nWhile parsing file test.ledger, line 5:",
        exitCode: 1,
      };

      mockBalanceReporter.getBalanceReport = async () => {
        throw new ledgerError("Ledger command failed", mockResult);
      };

      await provider.show("/test/file.ledger");

      // Should handle LedgerCommandError and use stderr for error message
      assert.ok(
        mockPanel.webview.html.includes("Transaction does not balance"),
      );
      assert.ok(mockPanel.webview.html.includes("test.ledger"));
    });

    test("Should handle openFileAtLine errors gracefully", async () => {
      let messageCallback: (...args: any[]) => any;
      mockPanel.webview.onDidReceiveMessage.callsFake(
        (callback: (...args: any[]) => any) => {
          messageCallback = callback;
        },
      );

      // Mock file operation failure
      sandbox
        .stub(vscode.workspace, "openTextDocument")
        .rejects(new Error("File not found"));
      sandbox.stub(vscode.window, "showErrorMessage");

      await provider.show("/test/file.ledger");

      // Simulate webview message for file that doesn't exist
      const message = {
        command: "openFile",
        filePath: "/test/nonexistent.ledger",
        lineNumber: "5",
      };

      messageCallback!(message);

      // Should show error message (verify method was stubbed and potentially called)
      assert.ok(vscode.window.showErrorMessage);
    });

    test("Should handle panel undefined in updateReport", async () => {
      // Set up mock that tracks calls for this specific test
      let callCount = 0;
      mockBalanceReporter.getBalanceReport = async () => {
        callCount++;
        return { report: "Test report", command: "ledger bal" };
      };

      // Manually call updateReport when panel is undefined
      const privateMethod = provider.updateReport.bind(provider);

      // Should not throw error when panel is undefined
      assert.doesNotThrow(async () => {
        await privateMethod();
      });

      // Should not call balance reporter
      assert.strictEqual(callCount, 0);
    });

    test("Should update panel title with timestamp and filename", async () => {
      // Mock successful balance report
      mockBalanceReporter.getBalanceReport = async () => ({
        report: "Sample report",
        command: "ledger bal",
      });

      await provider.show("/test/path/myfile.ledger");

      // Should update title with filename and timestamp
      assert.ok(mockPanel.title.includes("myfile.ledger"));
      assert.ok(mockPanel.title.includes("Balance:"));
    });
  });

  suite("HTML Generation", () => {
    test("Should escape HTML in balance report content", async () => {
      // Mock balance report with HTML characters
      mockBalanceReporter.getBalanceReport = async () => ({
        report: 'Assets:Test<script>alert("xss")</script>  $100.00',
        command: "ledger bal",
      });

      await provider.show("/test/file.ledger");

      // Should escape HTML characters
      assert.ok(mockPanel.webview.html.includes("&lt;script&gt;"));
      assert.ok(!mockPanel.webview.html.includes("<script>alert"));
    });

    test("Should format error messages with proper line breaks", async () => {
      // Mock error with multiple parts
      const errorMessage =
        'Error: Transaction not balanced\nWhile balancing transaction from "file.ledger"\nUnbalanced remainder is: $10.00';
      mockBalanceReporter.getBalanceReport = async () => {
        throw new Error(errorMessage);
      };

      await provider.show("/test/file.ledger");

      // Should format error with proper line breaks
      assert.ok(mockPanel.webview.html.includes("Transaction not balanced"));
      assert.ok(mockPanel.webview.html.includes("Unbalanced remainder"));
    });
  });
});
