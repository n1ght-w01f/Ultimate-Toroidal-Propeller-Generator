// ============================================================
// scad-engine.js — main-thread manager for OpenSCAD WebAssembly.
//
// - Fetches and compiles the OpenSCAD .wasm once, then spawns a
//   fresh module worker per render pass (an Emscripten module can
//   only run callMain once), handing it the compiled module so it
//   only pays instantiation.
// - One render at a time; starting a new run cancels the current
//   one by terminating its worker(s).
// ============================================================

const WASM_URL = new URL('../vendor/openscad/openscad.wasm', import.meta.url);
const WORKER_URL = new URL('./scad-worker.js', import.meta.url);

// Build of OpenSCAD WebAssembly vendored in web/vendor/openscad/
// (official build published for the OpenSCAD playground, see vendor README).
export const ENGINE_VERSION = 'OpenSCAD 2025.03.25 (wasm24456) · WebAssembly';

export class ScadEngine {
  constructor() {
    this.wasmModule = null; // compiled WebAssembly.Module
    this.readyPromise = null;
    this.active = new Map(); // id -> Worker
    this.seq = 0;
  }

  get ready() { return this.wasmModule !== null; }

  /** Compile the engine once. Safe to call repeatedly. */
  init(onStatus = () => {}) {
    if (this.readyPromise) return this.readyPromise;
    this.readyPromise = (async () => {
      onStatus('Fetching OpenSCAD WebAssembly (~9 MB, cached afterwards)…');
      let bytes;
      if ('compileStreaming' in WebAssembly && window.fetch) {
        const resp = await fetch(WASM_URL);
        if (!resp.ok) throw new Error(`Failed to download OpenSCAD WebAssembly (${resp.status})`);
        try {
          onStatus('Compiling OpenSCAD WebAssembly…');
          this.wasmModule = await WebAssembly.compileStreaming(resp);
          return;
        } catch (e) {
          // Some servers send a wrong MIME type; fall back to buffering.
          bytes = await resp.arrayBuffer();
        }
      } else {
        const resp = await fetch(WASM_URL);
        if (!resp.ok) throw new Error(`Failed to download OpenSCAD WebAssembly (${resp.status})`);
        bytes = await resp.arrayBuffer();
      }
      onStatus('Compiling OpenSCAD WebAssembly…');
      this.wasmModule = await WebAssembly.compile(bytes);
    })();
    return this.readyPromise;
  }

  /**
   * Run one OpenSCAD invocation in a fresh worker.
   * @param {object} opts
   * @param {Array<{path:string, content:string|Uint8Array}>} opts.files  virtual FS files
   * @param {string} opts.cwd          working directory (e.g. '/project')
   * @param {string[]} opts.args       CLI arguments (first is the input .scad)
   * @param {string[]} opts.outPaths   absolute FS paths to read back
   * @param {(stream: 'stdout'|'stderr', text: string) => void} [opts.onLog]
   * @returns {Promise<{exitCode:number|null, thrown:string|null, outputs:Object, logs:Array}>}
   */
  run({ files, cwd, args, outPaths, onLog }) {
    if (!this.ready) return Promise.reject(new Error('Engine not initialised'));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      let worker;
      try {
        worker = new Worker(WORKER_URL, { type: 'module' });
      } catch (e) {
        reject(new Error('This browser cannot start the module worker required by OpenSCAD WebAssembly.'));
        return;
      }
      this.active.set(id, worker);
      const finish = (fn, value) => {
        this.active.delete(id);
        worker.terminate();
        fn(value);
      };
      worker.onmessage = (e) => {
        const msg = e.data;
        if (msg.id !== id) return;
        if (msg.type === 'log') {
          if (onLog) onLog(msg.stream, msg.text);
        } else if (msg.type === 'done') {
          if (msg.error) finish(reject, new Error(msg.error));
          else finish(resolve, { exitCode: msg.exitCode, thrown: msg.thrown, outputs: msg.outputs, logs: msg.logs });
        }
      };
      worker.onerror = (e) => {
        finish(reject, new Error('Worker error: ' + (e.message || 'unknown')));
      };
      worker.postMessage({
        type: 'run',
        id,
        wasmModule: this.wasmModule,
        files,
        cwd,
        args,
        outPaths,
      });
    });
  }

  /** Terminate any running invocations (used when a newer render supersedes). */
  cancelAll() {
    for (const [, worker] of this.active) worker.terminate();
    this.active.clear();
  }
}
