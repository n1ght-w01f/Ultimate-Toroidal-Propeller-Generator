// ============================================================
// scad-params.js — lightweight OpenSCAD source handling for the
// parameter panel and the enhanced preview.
//
// Everything here works on raw text spans of the user's code, so
// values (including expressions and nested lists) are preserved
// verbatim. No OpenSCAD is ever "evaluated" in JS beyond simple
// numeric literals for display.
// ============================================================

/** Parameter names understood by the panel, in module-signature order. */
export const MODULE_PARAMS = [
  'blades', 'rotation',
  'hub_height', 'hub_d', 'hub_screw_d', 'hub_notch_height', 'hub_notch_d',
  'blade_offset', 'blade_length',
  'leading_blade_width', 'trailing_blade_width',
  'leading_blade_xoffset', 'trailing_blade_xoffset',
  'profiles', 'profile_pcts', 'chords', 'chord_pivot_pcts', 'attack_angles',
  'path_portion',
  'loft_profile_points', 'loft_steps_per_span',
];

/** Keys required to generate the enhanced-preview blade wrapper. */
const WRAPPER_REQUIRED = [
  'profiles', 'profile_pcts', 'chords', 'chord_pivot_pcts', 'attack_angles',
  'hub_d', 'hub_height', 'blade_length', 'blade_offset',
  'leading_blade_width', 'trailing_blade_width',
  'leading_blade_xoffset', 'trailing_blade_xoffset',
  'path_portion',
];

/**
 * Replace comment contents (and string contents) with spaces while keeping
 * every index and newline intact, so spans found on the masked copy map
 * 1:1 onto the original source.
 */
export function maskComments(code) {
  const out = code.split('');
  const n = code.length;
  let i = 0;
  while (i < n) {
    const c = code[i];
    if (c === '"') {
      i++;
      while (i < n && code[i] !== '"') {
        if (code[i] === '\\' && i + 1 < n) { out[i + 1] = ' '; i += 2; continue; }
        if (code[i] !== '\n') out[i] = ' ';
        i++;
      }
      i++;
      continue;
    }
    if (c === '/' && code[i + 1] === '/') {
      while (i < n && code[i] !== '\n') { out[i] = ' '; i++; }
      continue;
    }
    if (c === '/' && code[i + 1] === '*') {
      out[i] = ' '; out[i + 1] = ' '; i += 2;
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) {
        if (code[i] !== '\n') out[i] = ' ';
        i++;
      }
      if (i < n) { out[i] = ' '; out[i + 1] = ' '; i += 2; }
      continue;
    }
    i++;
  }
  return out.join('');
}

/**
 * Find the first top-level `name(...)` call (or `module name(...)` signature).
 * Returns { openIdx, closeIdx } in masked-code coordinates, or null.
 */
export function findCall(masked, callee, { definition = false } = {}) {
  const re = definition
    ? new RegExp('\\bmodule\\s+' + callee + '\\s*\\(')
    : new RegExp('\\b' + callee + '\\s*\\(');
  const m = re.exec(masked);
  if (!m) return null;
  const openIdx = definition
    ? masked.indexOf('(', m.index + m[0].length - 1)
    : m.index + m[0].length - 1;
  if (openIdx < 0) return null;
  let depth = 0;
  for (let i = openIdx; i < masked.length; i++) {
    const c = masked[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      depth--;
      if (depth === 0) return { openIdx, closeIdx: i };
    }
  }
  return null;
}

/**
 * Split the inside of a call into top-level argument spans and parse
 * `name = value` pairs (positional arguments keep their order).
 * Returns [{ name: string|null, raw: string, span: [start, end) }].
 */
export function parseArgs(masked, openIdx, closeIdx) {
  const spans = [];
  let depth = 0, start = openIdx + 1;
  for (let i = openIdx + 1; i < closeIdx; i++) {
    const c = masked[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) {
      spans.push([start, i]);
      start = i + 1;
    }
  }
  spans.push([start, closeIdx]);
  const args = [];
  for (const [a, b] of spans) {
    const text = masked.slice(a, b);
    if (!text.trim()) continue;
    const eq = matchAssignment(text);
    if (eq) {
      const nameStart = a + eq.nameStart;
      const rawStart = a + eq.rawStart;
      const rawEnd = a + eq.rawEnd;
      args.push({ name: eq.name, raw: masked.slice(rawStart, rawEnd).trim(), span: [rawStart, rawEnd] });
    } else {
      args.push({ name: null, raw: text.trim(), span: [a, b] });
    }
  }
  return args;
}

/** Match `name = value` inside a single-argument span. */
function matchAssignment(text) {
  const m = /^([A-Za-z_$][\w$]*)\s*=\s*([\s\S]*)$/.exec(text.trim());
  if (!m) return null;
  const lead = text.length - text.trimStart().length;
  const nameStart = lead;
  const eqIdx = text.indexOf('=', nameStart + m[1].length) - 1; // index just before '=' pad
  const afterEq = text.indexOf('=', nameStart + m[1].length) + 1;
  const rawStart = afterEq + (text.slice(afterEq).length - text.slice(afterEq).trimStart().length);
  const rawEnd = text.trimEnd().length;
  return { name: m[1], nameStart, rawStart, rawEnd };
}

/**
 * Extract the toroidal_propeller parameters from example-style code and
 * merge them over the module signature defaults found in the library file.
 * Returns { params: {name: rawText}, call: {openIdx, closeIdx} } or null.
 */
export function extractParams(exampleCode, libraryCode) {
  const maskedExample = maskComments(exampleCode);
  const call = findCall(maskedExample, 'toroidal_propeller');
  if (!call) return null;
  const args = parseArgs(maskedExample, call.openIdx, call.closeIdx);

  const params = {};
  if (libraryCode) {
    const maskedLib = maskComments(libraryCode);
    const sig = findCall(maskedLib, 'toroidal_propeller', { definition: true });
    if (sig) {
      for (const arg of parseArgs(maskedLib, sig.openIdx, sig.closeIdx)) {
        if (arg.name) params[arg.name] = arg.raw;
      }
    }
  }
  // Positional arguments follow the module signature order.
  let pos = 0;
  for (const arg of args) {
    if (arg.name) {
      params[arg.name] = arg.raw;
    } else if (pos < MODULE_PARAMS.length) {
      params[MODULE_PARAMS[pos]] = arg.raw;
      pos++;
    }
  }
  for (const arg of args) {
    if (arg.name) params[arg.name] = arg.raw;
  }
  return { params, call };
}

/** Extract the top-level `$fn = ...;` value (raw text) from code. */
export function extractFn(code) {
  const masked = maskComments(code);
  const m = /\$fn\s*=\s*([^;]+);/.exec(masked);
  return m ? m[1].trim() : null;
}

/** Replace (or insert) a named argument inside the toroidal_propeller call. */
export function applyParam(code, name, newRaw) {
  const masked = maskComments(code);
  const call = findCall(masked, 'toroidal_propeller');
  if (!call) return code;
  const args = parseArgs(masked, call.openIdx, call.closeIdx);
  const existing = args.find(a => a.name === name);
  if (existing) {
    const [s, e] = existing.span;
    return code.slice(0, s) + newRaw + code.slice(e);
  }
  // Insert before the closing paren, keeping the style tidy.
  const insertAt = call.closeIdx;
  const before = code.slice(0, insertAt);
  const trimmed = before.replace(/\s+$/, '');
  const indent = guessIndent(code, call.openIdx);
  const sep = /[(,]\s*$/.test(trimmed) ? '' : ',';
  return trimmed + sep + '\n' + indent + name + ' = ' + newRaw + ',\n' + guessCloseIndent(code, call.closeIdx) + code.slice(insertAt);
}

/** Replace the top-level `$fn = ...;` assignment. */
export function applyFn(code, newRaw) {
  const masked = maskComments(code);
  const m = /\$fn\s*=\s*([^;]+);/.exec(masked);
  if (m) {
    const s = m.index + m[0].indexOf('=') + 1;
    const e = m.index + m[0].length - 1;
    return code.slice(0, s) + ' ' + newRaw + ' ' + code.slice(e);
  }
  return '$fn = ' + newRaw + ';\n' + code;
}

function guessIndent(code, openIdx) {
  const lineStart = code.lastIndexOf('\n', openIdx) + 1;
  const m = /^([ \t]*)/.exec(code.slice(lineStart));
  return (m ? m[1] : '') + '    ';
}

function guessCloseIndent(code, closeIdx) {
  const lineStart = code.lastIndexOf('\n', closeIdx) + 1;
  const m = /^([ \t]*)/.exec(code.slice(lineStart));
  return m ? m[1] : '';
}

/**
 * Best-effort numeric evaluation of a raw parameter value for display.
 * Supports numbers and simple arithmetic (+ - * / % parentheses, unary minus).
 * Returns a number, or null when the expression is not simple.
 */
export function evalSimpleNumber(raw) {
  if (raw == null) return null;
  const t = String(raw).trim().replace(/^["']|["']$/g, '');
  if (!/^[-+*/%().\d\s]+$/.test(t) || !/[\d]/.test(t)) return null;
  try {
    // The regex above whitelists the character set, so this is safe.
    const v = Function('"use strict"; return (' + t + ')')();
    return (typeof v === 'number' && Number.isFinite(v)) ? v : null;
  } catch (e) {
    return null;
  }
}

/** Evaluate a raw string value like `"CCW"` -> CCW (or null). */
export function evalSimpleString(raw) {
  if (raw == null) return null;
  const m = /^"([^"]*)"$/.exec(String(raw).trim());
  return m ? m[1] : null;
}

/**
 * Build the enhanced-preview wrapper: a generated .scad that includes the
 * project's real library files and renders ONE unrotated blade surface.
 * A single open PolySet passes through OpenSCAD's exporter untouched, while
 * any CSG union would drop it (upstream issue #42) — the viewer caps and
 * places the blades client-side instead.
 */
export function buildBladeWrapper(params) {
  for (const key of WRAPPER_REQUIRED) {
    if (!params[key]) return null;
  }
  const v = (k) => params[k];
  let N = '';
  if (params.loft_profile_points) N = `, N = ${params.loft_profile_points}`;
  if (params.loft_steps_per_span) N += `, steps_per_span = ${params.loft_steps_per_span}`;
  return [
    '// -------------------------------------------------------------',
    '// .webpreview/blades.scad — auto-generated by the web viewer.',
    '// Renders ONE unrotated blade surface with the project library,',
    '// for the enhanced preview of open-surface lofts (issue #42).',
    '// This file only exists in the in-memory virtual filesystem.',
    '// -------------------------------------------------------------',
    'include </project/src/helper_functions.scad>',
    'include </project/src/path_functions.scad>',
    'include </project/src/profile_functions.scad>',
    'include </project/src/debug_functions.scad>',
    '',
    'loft_profiles_on_path_poly_follow(',
    `    profiles = ${v('profiles')},`,
    `    profile_pcts = ${v('profile_pcts')},`,
    `    chords = ${v('chords')},`,
    `    chord_pivot_pcts = ${v('chord_pivot_pcts')},`,
    `    attack_angles = ${v('attack_angles')},`,
    `    hub_d = ${v('hub_d')}, hub_height = ${v('hub_height')},`,
    `    blade_length = ${v('blade_length')}, blade_offset = ${v('blade_offset')},`,
    `    leadW_pct = ${v('leading_blade_width')}, trailW_pct = ${v('trailing_blade_width')},`,
    `    leadX_pct = ${v('leading_blade_xoffset')}, trailX_pct = ${v('trailing_blade_xoffset')},`,
    `    path_portion = ${v('path_portion')}`,
    N,
    ');',
    '',
  ].filter(l => l !== '').join('\n');
}
