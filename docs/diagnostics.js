// SPDX-License-Identifier: Apache-2.0

// Classic script: install before the application module so import errors and
// unsupported runtimes can be diagnosed even if application startup fails.
class PlaygroundDiagnostics {
  constructor() {
    this._details = document.getElementById('errorDetails');
    this._report = document.getElementById('errorReport');
    this._copy = document.getElementById('copyError');
    this._runtimeDetails = document.getElementById('runtimeDetails');
    this._runtimeReport = document.getElementById('runtimeReport');
    this._runtimeCopy = document.getElementById('copyRuntime');
    this._stage = 'Page initialization';
    this._history = [];
    this._runtime = [];
    this._runtimeTimer = null;
    this._error = null;
    this._runtimeDetails.addEventListener('toggle', () => this._refresh());
    this._runtimeCopy.addEventListener('click', () => {
      this._refresh(true);
      return this._copyReport(this._runtimeReport, this._runtimeCopy);
    });
    this._copy.addEventListener('click', () => this.copy());

    window.addEventListener('error', (event) => {
      if (event.message || event.target?.tagName === 'SCRIPT') {
        this.show(event.error || new Error(event.message || 'Application script failed to load'));
      }
    }, true);
    window.addEventListener('unhandledrejection', (event) => this.show(event.reason));
    document.addEventListener('visibilitychange', () => this.log('Page visibility: ' + document.visibilityState));
    document.addEventListener('freeze', () => this.log('Page frozen by browser'));
    document.addEventListener('resume', () => this.log('Page resumed'));
    window.addEventListener('offline', () => this.log('Browser offline'));
    window.addEventListener('online', () => this.log('Browser online'));
    window.addEventListener('pagehide', (event) => this.log('Page hidden: persisted=' + event.persisted));
    window.addEventListener('pageshow', (event) => this.log('Page shown: persisted=' + event.persisted));
  }

  stage(name) {
    this._stage = name;
    this._history.push(`${new Date().toISOString()} ${name}`);
    this._history = this._history.slice(-20);
    this.log('Stage: ' + name);
  }

  clear() {
    this._details.hidden = true;
    this._details.open = false;
    this._report.value = '';
    this._error = null;
  }

  beginShare() {
    this.clear();
    this._runtime = [];
    this._history = [];
    this._runtimeReport.value = '';
    this._runtimeCopy.textContent = 'Copy runtime log';
    this._runtimeDetails.hidden = false;
    this.log('Share requested; page visibility: ' + document.visibilityState);
  }

  log(message) {
    const line = new Date().toISOString() + ' ' + PlaygroundDiagnostics._redact(message);
    this._runtime.push(line.slice(0, 4000));
    if (this._runtime.length > 250) {
      this._runtime.shift();
    }

    if (this._runtimeTimer === null) {
      this._runtimeTimer = setTimeout(() => {
        this._runtimeTimer = null;
        this._refresh();
      }, 250);
    }
  }

  _refresh(force = false) {
    if ((force || this._runtimeDetails.open) && (force || document.activeElement !== this._runtimeReport)) {
      this._runtimeReport.value = this._runtime.join('\n');
    }

    if (this._error !== null && (force || document.activeElement !== this._report)) {
      this._report.value = this._formatReport();
    }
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

  _formatReport() {
    return [
      'FastFileLink Playground diagnostic',
      `Time: ${new Date().toISOString()}`,
      `Browser: ${navigator.userAgent}`,
      `Secure context: ${globalThis.isSecureContext === true}`,
      `Cross-origin isolation: ${globalThis.crossOriginIsolated === true}`,
      `WebAssembly JSPI: ${typeof WebAssembly !== 'undefined' && typeof WebAssembly.Suspending === 'function'}`,
      `Page visibility: ${document.visibilityState}`,
      `Memory hint (GiB): ${navigator.deviceMemory ?? 'unavailable'}`,
      `Stage: ${this._stage}`,
      `Error: ${this._error}`,
      '',
      ...this._history,
      '',
      'FFL runtime log (recent):',
      ...this._runtime,
    ].join('\n');
  }

  show(error) {
    const description = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    this._error = PlaygroundDiagnostics._redact(description);
    this.log('Error: ' + this._error);
    this._report.value = this._formatReport();
    this._details.hidden = false;
    this._details.open = true;
  }

  async _copyReport(report, button) {
    try {
      await navigator.clipboard.writeText(report.value);
      button.textContent = 'Copied';
    } catch {
      report.focus();
      report.select();
      button.textContent = 'Select and copy the report';
    }
  }

  copy() {
    this._refresh(true);
    return this._copyReport(this._report, this._copy);
  }
}

window.playgroundDiagnostics = new PlaygroundDiagnostics();
