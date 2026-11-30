// ============================================================
// app.js — orchestrates the interactive toroidal propeller viewer:
//
//   example.scad + src/*.scad  →  OpenSCAD WebAssembly (worker)
//                              →  triangle soup
//                              →  three.js viewer / STL / OBJ / GLB
//
// Enhanced preview: the v4 loft builds each blade as an OPEN surface.
// OpenSCAD's CSG (any backend) drops open surfaces during boolean
// operations, so a direct render of example.scad yields the hub only
// (upstream issue #42). When that is detected AND the parameters can
// be read, a second pass renders ONE blade surface through the real
// project library; the viewer caps it and places the copies itself.
// Repository sources are never modified — the extra file only lives
// in the worker's in-memory filesystem.
// ============================================================

import { ScadEngine, ENGINE_VERSION } from './scad-engine.js';
import { Viewer } from './viewer.js';
import { Editor } from './editor.js';
import {
  parseBinarySTL, writeBinarySTL, writeOBJ,
  capBoundaryLoops, mergePositions, placeBlades, bbox,
} from './mesh-utils.js';
import {
  extractParams, extractFn, applyParam, applyFn,
  evalSimpleNumber, evalSimpleString, buildBladeWrapper,
} from './scad-params.js';

// ---------- project files ----------

const FILE_LIST = [
  'example.scad',
  'src/toroidal_propeller.scad',
  'src/helper_functions.scad',
  'src/path_functions.scad',
  'src/profile_functions.scad',
  'src/debug_functions.scad',
];
const ACTIVE_DOC = 'example.scad';
const VROOT = '/project';

const APP_BASE = new URL('./', import.meta.url);      // …/web/js/
const WEB_BASE = new URL('../', import.meta.url);     // …/web/
const REPO_BASE = new URL('../../', import.meta.url); // repository root

// Legacy versions: web/legacy/<id>/ holds verbatim snapshots of older
// releases (their example.scad + src/). versions.json lists them; see
// web/legacy/README.md.
const LEGACY_BASE = new URL('legacy/', WEB_BASE);             // …/web/legacy/
const LEGACY_MANIFEST_URL = new URL('versions.json', LEGACY_BASE);

// ---------- parameter panel definition ----------

const PARAM_DEFS = [
  { group: 'Global', items: [
    { key: '$fn', label: 'Tessellation', pkey: '$fn', type: 'range', min: 20, max: 200, step: 5, fmt: int },
  ]},
  { group: 'Blades', items: [
    { key: 'blades', label: 'Blade count', pkey: 'blades', type: 'range', min: 2, max: 9, step: 1, fmt: int },
    { key: 'rotation', label: 'Rotation', pkey: 'rotation', type: 'select', options: ['CCW', 'CW'] },
  ]},
  { group: 'Hub', items: [
    { key: 'hub_height', label: 'Hub height', pkey: 'hub_height', type: 'range', min: 1, max: 30, step: 0.5 },
    { key: 'hub_d', label: 'Hub diameter', pkey: 'hub_d', type: 'range', min: 6, max: 40, step: 0.5 },
    { key: 'hub_screw_d', label: 'Screw hole ⌀', pkey: 'hub_screw_d', type: 'range', min: 0, max: 20, step: 0.1 },
    { key: 'hub_notch_height', label: 'Notch height', pkey: 'hub_notch_height', type: 'range', min: 0, max: 20, step: 0.5 },
    { key: 'hub_notch_d', label: 'Notch ⌀', pkey: 'hub_notch_d', type: 'range', min: 0, max: 30, step: 0.5 },
  ]},
  { group: 'Blade path', items: [
    { key: 'blade_length', label: 'Blade length', pkey: 'blade_length', type: 'range', min: 10, max: 120, step: 1 },
    { key: 'blade_offset', label: 'Blade Z offset', pkey: 'blade_offset', type: 'range', min: -10, max: 20, step: 0.5 },
    { key: 'leading_blade_width', label: 'Leading width %', pkey: 'leading_blade_width', type: 'range', min: 0, max: 100, step: 1 },
    { key: 'trailing_blade_width', label: 'Trailing width %', pkey: 'trailing_blade_width', type: 'range', min: 0, max: 100, step: 1 },
    { key: 'leading_blade_xoffset', label: 'Leading X %', pkey: 'leading_blade_xoffset', type: 'range', min: 0, max: 120, step: 1 },
    { key: 'trailing_blade_xoffset', label: 'Trailing X %', pkey: 'trailing_blade_xoffset', type: 'range', min: 0, max: 120, step: 1 },
  ]},
  { group: 'Airfoil keyframes', items: [
    { key: 'profiles', label: 'profiles', pkey: 'profiles', type: 'text', wide: true },
    { key: 'profile_pcts', label: 'profile_pcts', pkey: 'profile_pcts', type: 'text', wide: true },
    { key: 'chords', label: 'chords', pkey: 'chords', type: 'text', wide: true },
    { key: 'chord_pivot_pcts', label: 'chord_pivot_pcts', pkey: 'chord_pivot_pcts', type: 'text', wide: true },
    { key: 'attack_angles', label: 'attack_angles', pkey: 'attack_angles', type: 'text', wide: true },
  ]},
  { group: 'Path & resolution', items: [
    { key: 'path_portion', label: 'Path portion', pkey: 'path_portion', type: 'range', min: 0.05, max: 1, step: 0.05 },
    { key: 'loft_profile_points', label: 'Profile points (N)', pkey: 'loft_profile_points', type: 'range', min: 16, max: 200, step: 2, fmt: int },
    { key: 'loft_steps_per_span', label: 'Steps per span', pkey: 'loft_steps_per_span', type: 'range', min: 2, max: 64, step: 1, fmt: int },
  ]},
];

function int(v) { return String(Math.round(v)); }
function num(v) {
  return String(Math.round(v * 1000) / 1000);
}

// ---------- state ----------

const engine = new ScadEngine();
let viewer = null;
let editor = null;
let renderSeq = 0;
let lastResult = null;      // { positions, mode, extraction, elapsed, tris }
let lastBBoxDiag = 0;
let firstRenderDone = false;
let rawModeOverride = null; // 'raw' when the user asks for the direct result
let renderTimer = 0;
let paramTimer = 0;
let versionManifest = [];   // legacy versions from web/legacy/versions.json
let activeVersion = 'current';
const controls = new Map(); // param key -> { input, val, def }

// ---------- DOM helpers ----------

const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

function setStatus(state, text, extra = '') {
  const status = $('#status');
  status.dataset.state = state;
  $('#status-text').textContent = text;
  $('#status-extra').textContent = extra;
}

function pushLog(stream, text, tag) {
  const logEl = $('#log');
  if (/Could not initialize localization/.test(text)) return;
  const line = el('span', 'line');
  let cls = '';
  if (/^\s*ERROR/i.test(text)) cls = 'error';
  else if (/^\s*WARNING/i.test(text)) cls = 'warn';
  else if (stream === 'stdout') cls = 'info';
  else if (stream === 'stderr') cls = 'stderr';
  line.className = 'line ' + cls;
  line.textContent = (tag ? `[${tag}] ` : '') + text;
  logEl.appendChild(line);
  while (logEl.childElementCount > 700) logEl.firstChild.remove();
  logEl.scrollTop = logEl.scrollHeight;
}

function splashProgress(text) {
  $('#splash-text').textContent = text;
}

function splashFail(errText) {
  $('#splash-text').textContent = 'Could not start the viewer.';
  const e = $('#splash-error');
  e.textContent = String(errText);
  e.classList.remove('hidden');
  setStatus('error', 'Start-up failed');
}

// ---------- sources ----------

async function fetchText(path, base = null) {
  const candidates = base
    ? [new URL(path, base)]
    : [new URL(path, REPO_BASE), new URL(path, WEB_BASE)];
  let lastErr = null;
  for (const url of candidates) {
    try {
      const resp = await fetch(url);
      if (resp.ok) return await resp.text();
      lastErr = new Error(`${url} → HTTP ${resp.status}`);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Not found: ' + path);
}

// ---------- versions (current + legacy) ----------

/** File list mounted for a version; legacy entries may declare their own. */
function activeFileList(versionId = activeVersion) {
  if (versionId === 'current') return FILE_LIST;
  const v = versionManifest.find(v => v.id === versionId);
  return (v && Array.isArray(v.files) && v.files.length) ? v.files : FILE_LIST;
}

function versionBase(versionId) {
  return versionId === 'current' ? null : new URL(versionId + '/', LEGACY_BASE);
}

function versionLabel(versionId) {
  if (versionId === 'current') return 'current version';
  const v = versionManifest.find(v => v.id === versionId);
  return (v && v.label) ? v.label : 'v' + versionId;
}

/** Read web/legacy/versions.json (missing file or bad JSON → no legacy versions). */
async function loadVersionManifest() {
  const resp = await fetch(LEGACY_MANIFEST_URL);
  if (!resp.ok) throw new Error(`versions.json → HTTP ${resp.status}`);
  const data = await resp.json();
  const list = Array.isArray(data) ? data : data.versions;
  if (!Array.isArray(list)) throw new Error('versions.json: expected a list of versions');
  return list
    .filter(v => v && typeof v.id === 'string' && v.id.trim())
    .map(v => ({
      id: v.id.trim(),
      label: typeof v.label === 'string' ? v.label : null,
      files: Array.isArray(v.files) && v.files.length ? v.files : null,
    }));
}

async function loadSources(versionId, onProgress = () => {}) {
  const base = versionBase(versionId);
  const sources = new Map();
  for (const path of activeFileList(versionId)) {
    onProgress('Fetching ' + path + '…');
    sources.set(path, await fetchText(path, base));
  }
  return sources;
}

// ---------- parameter panel ----------

function buildParamPanel() {
  const host = $('#param-groups');
  host.textContent = '';
  for (const groupDef of PARAM_DEFS) {
    const group = el('div', 'param-group');
    group.appendChild(el('h3', null, groupDef.group));
    for (const def of groupDef.items) {
      const row = el('div', 'param' + (def.wide ? ' wide' : ''));
      const label = el('label', null, def.label);
      const keySpan = el('span', 'p-key', def.pkey || def.key);
      label.appendChild(keySpan);
      row.appendChild(label);

      let input;
      if (def.type === 'range') {
        input = el('input');
        input.type = 'range';
        input.min = def.min; input.max = def.max; input.step = def.step;
        const val = el('input', 'val');
        val.type = 'text'; val.readOnly = true;
        input.addEventListener('input', () => {
          val.value = (def.fmt || num)(parseFloat(input.value));
          onParamChanged(def);
        });
        row.appendChild(val);
        row.appendChild(input);
        controls.set(def.key, { input, val, def });
      } else if (def.type === 'select') {
        input = el('select');
        for (const opt of def.options) {
          const o = el('option', null, opt);
          o.value = opt;
          input.appendChild(o);
        }
        input.addEventListener('change', () => onParamChanged(def));
        row.appendChild(input);
        controls.set(def.key, { input, val: input, def });
      } else {
        input = el('input', 'val');
        input.type = 'text';
        input.spellcheck = false;
        let debounce = 0;
        input.addEventListener('input', () => {
          clearTimeout(debounce);
          debounce = setTimeout(() => onParamChanged(def), 500);
        });
        row.appendChild(input);
        controls.set(def.key, { input, val: input, def });
      }
      group.appendChild(row);
    }
    host.appendChild(group);
  }
}

/** Current raw value of a parameter as written in the code, for the panel. */
function syncParamPanel(extraction, fnRaw) {
  const params = extraction ? extraction.params : {};
  for (const [key, c] of controls) {
    const raw = key === '$fn' ? fnRaw : params[key];
    const row = c.input.closest('.param');
    if (raw == null) {
      // Known parameter set (extraction worked) but absent from this
      // version's code → hide the slider; otherwise keep everything shown.
      if (row) row.classList.toggle('hidden', !!extraction);
      continue;
    }
    if (row) row.classList.remove('hidden');
    if (c.def.type === 'range') {
      const v = evalSimpleNumber(raw);
      if (v != null) {
        c.input.value = Math.min(c.def.max, Math.max(c.def.min, v));
        c.val.value = raw.trim();
      }
    } else if (c.def.type === 'select') {
      const s = evalSimpleString(raw);
      if (s && c.def.options.includes(s)) c.input.value = s;
    } else {
      c.input.value = raw.trim();
    }
  }
  // Collapse groups left without any visible parameter.
  for (const group of document.querySelectorAll('#param-groups .param-group')) {
    const any = [...group.querySelectorAll('.param')].some(r => !r.classList.contains('hidden'));
    group.classList.toggle('hidden', !any);
  }
}

/** Write a parameter change into example.scad and schedule a render. */
function onParamChanged(def) {
  if (!editor || editor.active !== ACTIVE_DOC) editor && editor.show(ACTIVE_DOC);
  const c = controls.get(def.key);
  if (!c) return;
  let raw;
  if (def.type === 'range') raw = (def.fmt || num)(parseFloat(c.input.value));
  else if (def.type === 'select') raw = '"' + c.input.value + '"';
  else {
    raw = c.input.value.trim();
    if (!raw) return; // don't write empty values
  }
  const code = editor.getValue(ACTIVE_DOC);
  const next = def.key === '$fn' ? applyFn(code, raw) : applyParam(code, def.key, raw);
  if (next !== code) editor.setDoc(ACTIVE_DOC, next);
  scheduleParamRender();
}

// ---------- render pipeline ----------

function buildFSFiles() {
  const files = [];
  for (const path of activeFileList()) {
    const content = editor.getValue(path);
    if (content != null) files.push({ path: VROOT + '/' + path, content });
  }
  return files;
}

function currentExtraction() {
  const example = editor.getValue(ACTIVE_DOC);
  const libPath = activeFileList().find(p => p !== ACTIVE_DOC && p.startsWith('src/')) || null;
  const lib = libPath ? editor.getValue(libPath) : null;
  return {
    extraction: extractParams(example, lib),
    fnRaw: extractFn(example),
  };
}

async function renderNow({ fit = false } = {}) {
  if (!engine.ready || !editor) return;
  clearTimeout(renderTimer);

  const runId = ++renderSeq;
  engine.cancelAll();

  const files = buildFSFiles();
  if (!files.length) return;
  const { extraction } = currentExtraction();

  setStatus('busy', 'Rendering…');
  $('#btn-render').classList.add('rendering');
  const t0 = performance.now();

  const mainRun = engine.run({
    files,
    cwd: VROOT,
    args: ['example.scad', '-o', 'out.stl', '--export-format=binstl', '--backend=manifold'],
    outPaths: [VROOT + '/out.stl'],
    onLog: (s, t) => pushLog(s, t, 'main'),
  }).catch((err) => ({ error: String(err.message || err) }));

  let bladeRun = Promise.resolve(null);
  // The enhanced preview understands the current (v4) module only; legacy
  // versions render their direct OpenSCAD result.
  const isCurrent = activeVersion === 'current';
  const wrapper = (isCurrent && !rawModeOverride && extraction) ? buildBladeWrapper(extraction.params) : null;
  if (wrapper) {
    const bladeFiles = files.filter(f => f.path.startsWith(VROOT + '/src/'))
      .concat([{ path: VROOT + '/.webpreview/blades.scad', content: wrapper }]);
    bladeRun = engine.run({
      files: bladeFiles,
      cwd: VROOT,
      args: ['.webpreview/blades.scad', '-o', 'blade.stl', '--export-format=binstl', '--backend=manifold'],
      outPaths: [VROOT + '/blade.stl'],
      onLog: (s, t) => pushLog(s, t, 'blade'),
    }).catch(() => null);
  }

  const [r1, r2] = await Promise.all([mainRun, bladeRun]);
  if (runId !== renderSeq) return; // superseded by a newer render
  $('#btn-render').classList.remove('rendering');
  const elapsed = (performance.now() - t0) / 1000;

  const stl1 = r1 && r1.outputs && r1.outputs[VROOT + '/out.stl'];
  if (!stl1) {
    const detail = (r1 && r1.error) ? r1.error : 'no output produced — check the Log tab';
    setStatus('error', 'Render failed', '');
    pushLog('stderr', 'RENDER FAILED: ' + detail, 'viewer');
    return;
  }

  const direct = parseBinarySTL(stl1);
  if (!direct) {
    setStatus('error', 'Render failed', 'unparsable STL');
    return;
  }

  const openDropped = (r1.logs || []).some(l =>
    /conversion failed: NotManifold|mesh is not closed/i.test(l.text));

  let positions = direct;
  let mode = 'direct';
  const bladeStl = r2 && r2.outputs && r2.outputs[VROOT + '/blade.stl'];
  if (openDropped && bladeStl && extraction) {
    try {
      const blade = parseBinarySTL(bladeStl);
      if (blade) {
        const capped = capBoundaryLoops(blade);
        const blades = Math.max(1, Math.round(evalSimpleNumber(extraction.params.blades) ?? 2));
        const rotation = evalSimpleString(extraction.params.rotation) || 'CCW';
        const placed = placeBlades(capped, blades, rotation === 'CW');
        positions = mergePositions([direct, placed]);
        mode = 'enhanced';
      }
    } catch (e) {
      pushLog('stderr', 'Enhanced preview failed, showing direct result: ' + e, 'viewer');
    }
  }

  lastResult = { positions, mode, extraction, elapsed, tris: (positions.length / 9) | 0 };

  const b = bbox(positions);
  const diag = Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]);
  const shouldFit = fit || !firstRenderDone || Math.abs(diag - lastBBoxDiag) > 0.3 * Math.max(lastBBoxDiag, 1);
  viewer.setGeometry(positions, { fit: shouldFit });
  lastBBoxDiag = diag;
  firstRenderDone = true;

  setExportsEnabled(true);
  updateBanner(mode, openDropped, isCurrent);
  syncParamPanel(extraction, currentExtraction().fnRaw);

  const bboxText = `${(b[3] - b[0]).toFixed(1)}×${(b[4] - b[1]).toFixed(1)}×${(b[5] - b[2]).toFixed(1)} mm`;
  $('#geom-info').textContent = `${lastResult.tris.toLocaleString()} triangles · ${bboxText}`;
  setStatus('ok',
    mode === 'enhanced' ? 'Done · enhanced preview' : 'Done',
    `${elapsed.toFixed(2)} s`);
}

function updateBanner(mode, openDropped, isCurrent) {
  const banner = $('#mode-banner');
  const text = $('#mode-banner-text');
  const rawBtn = $('#btn-raw-mode');
  if (mode === 'enhanced') {
    banner.classList.remove('hidden');
    rawBtn.classList.remove('hidden');
    text.textContent = 'OpenSCAD drops the open blade surfaces during CSG (upstream issue #42), so the hub was rendered directly and the blades were rendered, capped and placed by the viewer. Exports use this stitched model.';
    rawBtn.textContent = 'raw result';
  } else if (openDropped) {
    banner.classList.remove('hidden');
    rawBtn.classList.toggle('hidden', !isCurrent);
    text.textContent = isCurrent
      ? 'Raw result: OpenSCAD dropped the open blade surfaces (issue #42), so only the hub is shown.'
      : 'OpenSCAD dropped the open blade surfaces (issue #42), so only the hub is shown. The enhanced preview is only available for the current version.';
    rawBtn.textContent = 'restore enhanced';
  } else {
    banner.classList.add('hidden');
  }
}

function setExportsEnabled(on) {
  for (const id of ['btn-export-stl', 'btn-export-obj', 'btn-export-glb']) {
    document.getElementById(id).disabled = !on;
  }
}

// ---------- exports ----------

function download(name, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800);
}

async function exportSTL() {
  if (!lastResult) return;
  const stl = writeBinarySTL(lastResult.positions);
  download('toroidal_propeller.stl', new Blob([stl], { type: 'model/stl' }));
  pushLog('stdout', `Exported toroidal_propeller.stl (${(stl.length / 1024).toFixed(0)} KB)`, 'viewer');
}

async function exportOBJ() {
  if (!lastResult) return;
  const text = writeOBJ(lastResult.positions);
  download('toroidal_propeller.obj', new Blob([text], { type: 'text/plain' }));
  pushLog('stdout', `Exported toroidal_propeller.obj (${(text.length / 1024).toFixed(0)} KB)`, 'viewer');
}

async function exportGLB() {
  if (!lastResult) return;
  try {
    const buf = await viewer.exportGLB();
    download('toroidal_propeller.glb', new Blob([buf], { type: 'model/gltf-binary' }));
    pushLog('stdout', `Exported toroidal_propeller.glb (${(buf.byteLength / 1024).toFixed(0)} KB)`, 'viewer');
  } catch (e) {
    pushLog('stderr', 'GLB export failed: ' + e, 'viewer');
  }
}

// ---------- scheduling ----------

function scheduleRender(delay = 900) {
  clearTimeout(renderTimer);
  if (!$('#auto-render').checked) {
    setStatus('busy', 'Changes pending — press Render');
    return;
  }
  renderTimer = setTimeout(() => renderNow(), delay);
}

function scheduleParamRender() {
  clearTimeout(renderTimer);
  if (!$('#auto-render').checked) {
    setStatus('busy', 'Changes pending — press Render');
    return;
  }
  renderTimer = setTimeout(() => renderNow(), 350);
}

// ---------- UI wiring ----------

function wireUI() {
  // Desktop tabs
  for (const tab of document.querySelectorAll('#tabs .tab')) {
    tab.addEventListener('click', () => {
      document.querySelectorAll('#tabs .tab').forEach(t => t.classList.toggle('active', t === tab));
      document.querySelectorAll('.panel').forEach(p =>
        p.classList.toggle('active', p.dataset.panel === tab.dataset.tab));
    });
  }
  // Mobile tabs
  for (const mtab of document.querySelectorAll('#mobile-tabs .mtab')) {
    mtab.addEventListener('click', () => {
      document.body.dataset.view = mtab.dataset.view;
      document.querySelectorAll('#mobile-tabs .mtab').forEach(t => t.classList.toggle('active', t === mtab));
      if (mtab.dataset.view === 'code' && editor) setTimeout(() => editor.cm.refresh(), 60);
    });
  }

  $('#btn-render').addEventListener('click', () => renderNow());
  $('#btn-export-stl').addEventListener('click', exportSTL);
  $('#btn-export-obj').addEventListener('click', exportOBJ);
  $('#btn-export-glb').addEventListener('click', exportGLB);
  $('#btn-download-scad').addEventListener('click', () => {
    const path = editor.active || ACTIVE_DOC;
    const content = editor.getValue(path);
    download(path.split('/').pop(), new Blob([content], { type: 'text/plain' }));
  });
  $('#btn-clear-log').addEventListener('click', () => { $('#log').textContent = ''; });
  $('#btn-fit').addEventListener('click', () => viewer.fit());
  $('#btn-spin').addEventListener('click', () => {
    const on = !viewer.spinning;
    viewer.setSpinning(on);
    $('#btn-spin').classList.toggle('active', on);
  });
  $('#btn-raw-mode').addEventListener('click', () => {
    rawModeOverride = rawModeOverride ? null : 'raw';
    renderNow();
  });
  $('#auto-render').addEventListener('change', () => {
    if ($('#auto-render').checked) renderNow();
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); renderNow(); }
  });
}

// ---------- version selector ----------

function buildVersionSelect() {
  const host = $('#version-select');
  host.textContent = '';
  const current = el('option', null, 'Current version');
  current.value = 'current';
  host.appendChild(current);
  for (const v of versionManifest) {
    const o = el('option', null, v.label || ('v' + v.id + ' · legacy'));
    o.value = v.id;
    host.appendChild(o);
  }
  if (versionManifest.length) host.value = activeVersion;
  else $('#version-group').classList.add('hidden');
  host.addEventListener('change', () => switchVersion(host.value));
}

/** Swap the loaded sources for another version and render it. */
async function switchVersion(id) {
  const prev = activeVersion;
  if (!editor || id === prev) return;
  clearTimeout(renderTimer);
  clearTimeout(paramTimer);
  renderSeq++;
  engine.cancelAll();
  $('#btn-render').classList.remove('rendering');
  $('#mode-banner').classList.add('hidden');

  let sources;
  try {
    sources = await loadSources(id, (msg) => setStatus('busy', msg));
  } catch (e) {
    $('#version-select').value = prev;
    setStatus('error', 'Could not load ' + versionLabel(id), e.message);
    pushLog('stderr', 'Version switch failed: ' + e, 'viewer');
    return;
  }

  activeVersion = id;
  rawModeOverride = null;
  firstRenderDone = false;
  lastBBoxDiag = 0;

  const keep = new Set(sources.keys());
  for (const path of [...editor.docs.keys()]) {
    if (!keep.has(path)) editor.forget(path);
  }
  for (const [path, content] of sources) editor.setDoc(path, content);
  editor.show(ACTIVE_DOC);
  buildFileTabs();
  const { extraction, fnRaw } = currentExtraction();
  syncParamPanel(extraction, fnRaw);
  pushLog('stdout', 'Switched to the ' + versionLabel(id) + ' sources.', 'viewer');
  renderNow();
}

function buildFileTabs() {
  const host = $('#file-tabs');
  host.textContent = '';
  for (const path of activeFileList()) {
    const tab = el('button', 'file-tab' + (path === editor.active ? ' active' : ''), path);
    tab.addEventListener('click', () => {
      editor.show(path);
      document.querySelectorAll('.file-tab').forEach(t => t.classList.toggle('active', t === tab));
    });
    host.appendChild(tab);
  }
}

// ---------- boot ----------

async function boot() {
  wireUI();
  viewer = new Viewer($('#gl-host'));

  try {
    versionManifest = await loadVersionManifest();
  } catch (e) {
    versionManifest = [];
    pushLog('stderr', 'No legacy version manifest loaded: ' + e.message, 'viewer');
  }
  buildVersionSelect();

  let sources;
  try {
    sources = await loadSources('current', splashProgress);
  } catch (e) {
    splashFail(
      'The model sources could not be fetched (' + e.message + ').\n' +
      'Serve the repository root over HTTP and open /web/ — for example:\n' +
      '    python -m http.server 8000    (inside the repository folder)\n' +
      '    then visit http://localhost:8000/web/'
    );
    return;
  }

  editor = new Editor($('#editor'), { onChange: () => scheduleRender(900) });
  for (const [path, content] of sources) editor.setDoc(path, content);
  editor.show(ACTIVE_DOC);
  buildFileTabs();
  editor.onKey(() => renderNow());
  buildParamPanel();
  setStatus('busy', 'Preparing OpenSCAD WebAssembly…');

  try {
    await engine.init((s) => { splashProgress(s); setStatus('busy', s); });
  } catch (e) {
    splashFail('OpenSCAD WebAssembly failed to load: ' + e.message);
    return;
  }
  $('#engine-info').textContent = ENGINE_VERSION;
  splashProgress('Rendering the first model…');
  await renderNow();
  $('#splash').classList.add('hidden');
}

boot();
