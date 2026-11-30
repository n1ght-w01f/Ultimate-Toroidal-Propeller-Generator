// ============================================================
// scad-worker.js — runs one OpenSCAD (WebAssembly) invocation.
//
// A fresh worker is spawned per render pass because an Emscripten
// module cannot execute callMain twice. The compiled WebAssembly
// module is created once by the main thread (scad-engine.js) and
// transferred here, so each new worker only pays instantiation.
//
// Message in:  { type:'run', id, wasmModule, files, cwd, args, outPaths }
//   files: [{ path: '/project/example.scad', content: string|Uint8Array }]
// Message out: { id, type:'log', stream, text }*
//              { id, type:'done', exitCode, thrown, outputs, logs }
// ============================================================

import OpenSCAD from '../vendor/openscad/openscad.js';

const VROOT = '/project';

async function run(msg) {
  const { id, wasmModule, files, cwd, args, outPaths } = msg;
  const logs = [];
  const log = (stream, text) => {
    logs.push({ stream, text });
    self.postMessage({ id, type: 'log', stream, text });
  };

  const options = {
    noInitialRun: true,
    print: (text) => log('stdout', text),
    printErr: (text) => log('stderr', text),
  };
  if (wasmModule) {
    // Compiled module from the main thread: skip fetching/compiling the wasm.
    options.instantiateWasm = (imports, receiveInstance) => {
      WebAssembly.instantiate(wasmModule, imports)
        .then((instance) => receiveInstance(instance, wasmModule))
        .catch((err) => log('stderr', 'WebAssembly instantiation failed: ' + err));
      return {};
    };
  }

  const instance = await OpenSCAD(options);
  const FS = instance.FS;

  try { FS.mkdir('/locale'); } catch (e) { /* already there */ }

  // Mount the project into the virtual filesystem, creating parents as needed.
  for (const f of files) {
    const parts = f.path.split('/').filter(Boolean).slice(0, -1);
    let dir = '';
    for (const p of parts) {
      dir += '/' + p;
      try { FS.mkdir(dir); } catch (e) { /* already exists */ }
    }
    FS.writeFile(f.path, f.content);
  }

  FS.chdir(cwd || VROOT);

  let exitCode = null;
  let thrown = null;
  try {
    exitCode = instance.callMain(args);
  } catch (err) {
    // OpenSCAD exits the runtime after exporting; treat the throw as exit info.
    thrown = String((err && err.message) || err);
  }

  const outputs = {};
  const transfer = [];
  for (const p of outPaths) {
    try {
      const data = FS.readFile(p);
      outputs[p] = data;
      transfer.push(data.buffer);
    } catch (e) {
      outputs[p] = null;
    }
  }
  self.postMessage({ id, type: 'done', exitCode, thrown, outputs, logs }, transfer);
}

self.onmessage = async (e) => {
  const msg = e.data;
  if (!msg || msg.type !== 'run') return;
  try {
    await run(msg);
  } catch (err) {
    self.postMessage({
      id: msg.id,
      type: 'done',
      error: String((err && err.message) || err),
    });
  } finally {
    self.close();
  }
};
