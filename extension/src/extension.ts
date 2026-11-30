import * as vscode from 'vscode';
import { LiftViewProvider } from './LiftViewProvider.js';

export function activate(context: vscode.ExtensionContext): void {
  const provider = new LiftViewProvider(context.extensionUri);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(LiftViewProvider.viewType, provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('antigravityLift.openPanel', async () => {
      await vscode.commands.executeCommand('antigravityLift.panel.focus');
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('antigravityLift.rescanProjects', () => {
      provider.notifyProjectsUpdated();
    }),
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      provider.notifyProjectsUpdated();
    }),
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('lift.scanRoots')) {
        provider.notifyProjectsUpdated();
      }
      if (e.affectsConfiguration('lift.language')) {
        provider.notifyLocaleUpdated();
      }
    }),
  );
}

export function deactivate(): void {
  // No-op
}
