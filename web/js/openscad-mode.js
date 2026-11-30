// ============================================================
// openscad-mode.js — minimal OpenSCAD syntax mode for CodeMirror 5,
// derived from the bundled C-like mode.
// ============================================================

const KEYWORDS = [
  'module', 'function', 'include', 'use', 'if', 'else', 'for', 'let', 'each',
  'intersection_for', 'true', 'false', 'undef', 'echo', 'assert',
];

const BUILTINS = [
  'cube', 'sphere', 'cylinder', 'polyhedron', 'square', 'circle', 'polygon',
  'text', 'union', 'difference', 'intersection', 'translate', 'rotate',
  'scale', 'mirror', 'multmatrix', 'color', 'hull', 'minkowski', 'render',
  'linear_extrude', 'rotate_extrude', 'projection', 'surface', 'offset',
  'children', 'resize', 'import', 'norm', 'cross', 'ord', 'chr', 'len',
  'concat', 'lookup', 'str', 'sign', 'log', 'ln', 'exp', 'sin', 'cos', 'tan',
  'asin', 'acos', 'atan', 'atan2', 'abs', 'ceil', 'floor', 'round', 'min',
  'max', 'pow', 'sqrt', 'rands', 'search', 'version', 'version_num',
  'is_undef', 'is_list', 'is_num', 'is_bool', 'is_string', 'is_function',
];

export function setOpenScadMode(CodeMirror) {
  if (!CodeMirror || CodeMirror.modes['text/x-openscad']) return;

  const word = (list) => {
    const o = {};
    for (const w of list) o[w] = true;
    return o;
  };

  CodeMirror.defineMIME('text/x-openscad', {
    name: 'clike',
    keywords: word(KEYWORDS),
    builtin: word(BUILTINS),
    atoms: word(['true', 'false', 'undef', 'PI']),
    variables: word(['$fn', '$fa', '$fs', '$t', '$preview', '$vpr', '$vpt', '$vpd', '$children']),
    hooks: {
      '<': function (stream) {
        // highlight include/use paths
        stream.eatWhile(/[^\s>]/);
        return 'string';
      },
    },
    modeProps: { fold: ['brace'] },
  });

  CodeMirror.registerHelper('hintWords', 'text/x-openscad', KEYWORDS.concat(BUILTINS));
}
