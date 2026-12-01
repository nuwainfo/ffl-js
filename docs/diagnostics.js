// SPDX-License-Identifier: Apache-2.0

// Classic script: install before the application module so import errors and
// unsupported runtimes can be diagnosed even if application startup fails.
class PlaygroundDiagnostics {
  constructor() {
    this._details = document.getElementById('errorDetails');
    this._report = document.getElementById('errorReport');
    this._copy = document.getElementById('copyError');
    this._stage = 'Page initialization';
    this._history = [];
    this._copy.addEventListener('click', () => this.copy());

    window.addEventListener('error', (event) => {
      if (event.message || event.target?.tagName === 'SCRIPT') {
        this.show(event.error || new Error(event.message || 'Application script failed to load'));
      }
    }, true);
    window.addEventListener('unhandledrejection', (event) => this.show(event.reason));
  }

  stage(name) {
    this._stage = name;
    this._history.push(`${new Date().toISOString()} ${name}`);
    this._history = this._history.slice(-20);
  }

  clear() {
    this._details.hidden = true;
    this._details.open = false;
    this._report.value = '';
  }

  static _redact(value) {
    return String(value).replace(/\b(?:https?|wss?):\/\/[^\s<>"']+/gi, (url) => {
      try {
        return new URL(url).origin + '/[redacted]';
      } catch {
        return '[URL redacted]';
      }
    }).replace(/(?:Bearer\s+|(?:token|password|secret|credential|authorization)\s*[=:]\s*)[^\s,;]+/gi, '[credential redacted]').slice(0, 4000);
  }

  show(error) {
    const description = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    this._report.value = [
      'FastFileLink Playground diagnostic',
      `Time: ${new Date().toISOString()}`,
      `Browser: ${navigator.userAgent}`,
      `Secure context: ${globalThis.isSecureContext === true}`,
      `Cross-origin isolation: ${globalThis.crossOriginIsolated === true}`,
      `WebAssembly JSPI: ${typeof WebAssembly !== 'undefined' && typeof WebAssembly.Suspending === 'function'}`,
      `Memory hint (GiB): ${navigator.deviceMemory ?? 'unavailable'}`,
      `Stage: ${this._stage}`,
      `Error: ${PlaygroundDiagnostics._redact(description)}`,
      '',
      ...this._history,
    ].join('\n');
    this._details.hidden = false;
    this._details.open = true;
  }

  async copy() {
    try {
      await navigator.clipboard.writeText(this._report.value);
      this._copy.textContent = 'Copied';
    } catch {
      this._report.focus();
      this._report.select();
      this._copy.textContent = 'Select and copy the report';
    }
  }
}

window.playgroundDiagnostics = new PlaygroundDiagnostics();
