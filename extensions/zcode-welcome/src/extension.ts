import * as vscode from 'vscode';

let panel: vscode.WebviewPanel | undefined;

function isHttpGitUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return (url.protocol === 'http:' || url.protocol === 'https:') && !!url.hostname;
  } catch {
    return false;
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character] ?? character;
  });
}

function welcomeHtml(webview: vscode.Webview): string {
  const nonce = `${Date.now()}${Math.random().toString(36).slice(2)}`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
  <style>
    :root { color-scheme: light dark; }
    body { max-width: 680px; margin: 0 auto; padding: 12vh 32px; color: var(--vscode-foreground); font-family: var(--vscode-font-family); }
    h1 { font-size: 30px; font-weight: 600; margin: 0 0 8px; }
    p { color: var(--vscode-descriptionForeground); margin: 0 0 28px; }
    label { display: block; font-weight: 600; margin-bottom: 8px; }
    .row { display: flex; gap: 8px; }
    input { flex: 1; min-width: 0; padding: 9px 10px; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, transparent); border-radius: 3px; font: inherit; }
    button { padding: 9px 16px; color: var(--vscode-button-foreground); background: var(--vscode-button-background); border: 0; border-radius: 3px; font: inherit; cursor: pointer; }
    button:hover { background: var(--vscode-button-hoverBackground); }
    #error { min-height: 20px; margin-top: 10px; color: var(--vscode-errorForeground); }
  </style>
</head>
<body>
  <h1>Welcome to ZCode</h1>
  <p>Paste an HTTP or HTTPS Git repository URL to start working in your browser.</p>
  <form id="form">
    <label for="url">Git repository URL</label>
    <div class="row">
      <input id="url" type="url" autocomplete="url" placeholder="https://github.com/org/repo.git" autofocus>
      <button type="submit">Open Repository</button>
    </div>
    <div id="error" role="alert"></div>
  </form>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const form = document.getElementById('form');
    const input = document.getElementById('url');
    const error = document.getElementById('error');
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const value = input.value.trim();
      try {
        const url = new URL(value);
        if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) throw new Error();
        error.textContent = '';
        vscode.postMessage({ type: 'openRepository', url: value });
      } catch {
        error.textContent = 'Enter a valid HTTP(S) Git repository URL.';
        input.focus();
      }
    });
  </script>
</body>
</html>`;
}

function openWelcome(context: vscode.ExtensionContext): void {
  if (panel) {
    panel.reveal(vscode.ViewColumn.One);
    return;
  }

  panel = vscode.window.createWebviewPanel(
    'zcode.welcome',
    'Welcome to ZCode',
    vscode.ViewColumn.One,
    { enableScripts: true, retainContextWhenHidden: true },
  );
  panel.webview.html = welcomeHtml(panel.webview);
  panel.onDidDispose(
    () => {
      panel = undefined;
    },
    null,
    context.subscriptions,
  );
  panel.webview.onDidReceiveMessage(
    async (message: { type?: string; url?: string }) => {
      if (message.type !== 'openRepository' || typeof message.url !== 'string') return;
      const url = message.url.trim();
      if (!isHttpGitUrl(url)) {
        void vscode.window.showErrorMessage('Enter a valid HTTP(S) Git repository URL.');
        return;
      }
      await vscode.commands.executeCommand('zcode.git.openRepository', url);
    },
    null,
    context.subscriptions,
  );
}

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('zcode.welcome.open', () => openWelcome(context)),
  );
  openWelcome(context);
}

export function deactivate(): void {
  panel = undefined;
}
