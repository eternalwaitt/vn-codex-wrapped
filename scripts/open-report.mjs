import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export function openReport(reportPath, { platform = process.platform, spawnProcess = spawn, timeoutMs = 15000 } = {}) {
  const options = { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true };
  let command, args;
  if (platform === 'win32') {
    const literal = value => "'" + value.replaceAll("'", "''") + "'";
    // Prefer the registered web browser even if .html files open in an editor.
    // Encode the script so spaces, Unicode, and shell characters stay literal.
    const script = `$ErrorActionPreference = 'Stop'
$browserId = (Get-ItemProperty -LiteralPath 'Registry::HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice' -ErrorAction SilentlyContinue).ProgId
if ($browserId) {
  $registered = (Get-ItemProperty -LiteralPath ("Registry::HKEY_CLASSES_ROOT\\" + $browserId + "\\shell\\open\\command") -ErrorAction SilentlyContinue).'(default)'
  if ($registered -match '^"([^"\\r\\n]+)"') {
    Start-Process -FilePath $Matches[1] -ArgumentList ('"' + ${literal(pathToFileURL(reportPath).href)} + '"') -ErrorAction Stop
    exit 0
  }
}
Invoke-Item -LiteralPath ${literal(reportPath)} -ErrorAction Stop`;
    command = 'powershell.exe';
    args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
  } else {
    command = platform === 'darwin' ? 'open' : 'xdg-open';
    args = [reportPath];
  }
  return new Promise((resolve, reject) => {
    const child = spawnProcess(command, args, options);
    let stderr = '', settled = false;
    const finish = error => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      error ? reject(error) : resolve();
    };
    const timer = setTimeout(() => {
      finish(new Error('The browser-opening command did not finish in time.'));
      child.kill();
    }, timeoutMs);
    child.stderr?.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-2000); });
    child.once('error', finish);
    child.once('close', (code, signal) => finish(code === 0 ? null : new Error(stderr.trim() || `Browser opener exited with ${signal || code}.`)));
  });
}
