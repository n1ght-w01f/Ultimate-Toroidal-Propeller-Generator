// ============================================================
// editor.js — CodeMirror 5 setup with a small OpenSCAD mode.
// One CodeMirror.Doc per project file; tabs swap documents.
// ============================================================

import { setOpenScadMode } from './openscad-mode.js';

export class Editor {
  constructor(textarea, { onChange } = {}) {
    setOpenScadMode(window.CodeMirror);
    this.cm = window.CodeMirror.fromTextArea(textarea, {
      mode: 'text/x-openscad',
      theme: 'material-darker',
      lineNumbers: true,
      matchBrackets: true,
      autoCloseBrackets: true,
      styleActiveLine: true,
      indentUnit: 4,
      tabSize: 4,
      indentWithTabs: false,
      lineWrapping: false,
    });
    this.docs = new Map(); // path -> CodeMirror.Doc
    this.active = null;
    this.suppress = false;
    this.cm.on('change', () => {
      if (!this.suppress && onChange) onChange(this.active);
    });
  }

  /** Register (or refresh) a file's document. Returns the doc. */
  setDoc(path, text) {
    let doc = this.docs.get(path);
    if (doc) {
      if (doc.getValue() !== text) {
        const view = this.active === path;
        if (view) this.suppress = true;
        doc.setValue(text);
        if (view) this.suppress = false;
      }
    } else {
      doc = window.CodeMirror.Doc(text, 'text/x-openscad');
      this.docs.set(path, doc);
    }
    return doc;
  }

  /** Show a file's document. */
  show(path) {
    const doc = this.docs.get(path);
    if (!doc) return false;
    this.suppress = true;
    this.cm.swapDoc(doc);
    this.suppress = false;
    this.active = path;
    this.cm.refresh();
    this.cm.focus();
    return true;
  }

  getValue(path) {
    const doc = path ? this.docs.get(path) : (this.active ? this.docs.get(this.active) : null);
    return doc ? doc.getValue() : null;
  }

  /** Remove a document from the set (used when switching model versions). */
  forget(path) {
    if (!this.docs.has(path)) return;
    if (this.active === path) this.active = null;
    this.docs.delete(path);
  }

  isDirty(path) {
    const doc = this.docs.get(path);
    if (!doc) return false;
    return doc.isClean === undefined ? true : !doc.isClean();
  }

  markClean(path) {
    const doc = this.docs.get(path);
    if (doc && doc.markClean) doc.markClean();
  }

  onKey(keyHandler) {
    this.cm.setOption('extraKeys', {
      'Ctrl-Enter': () => keyHandler(),
      'Cmd-Enter': () => keyHandler(),
    });
  }
}
