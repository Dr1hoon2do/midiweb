'use strict';
// Undo/redo by whole-project snapshots (JSON). Editors don't know about it: the app calls touch() after any
// edit event and the snapshot is taken once things settle, so a drag or a slider sweep is one undo step.
// Selection (current channel/pattern) and play mode are not part of history; they are kept across undo.
// shortcut: full snapshots cost memory on huge projects (100 steps cap), switch to diffs if that hurts.
class UndoStack {
  static MAX = 100;

  // onChange(stack) runs after every undo/redo/commit so the app can refresh buttons and views
  constructor(project, onChange) {
    this.project = project; this.onChange = onChange; this.timer = 0;
    this.reset();
  }

  _snap() { return JSON.stringify(this.project.toJSON(true)); }

  // Start over from the current state (after opening a project).
  reset() { clearTimeout(this.timer); this.stack = [this._snap()]; this.i = 0; this.onChange(this); }

  touch() { clearTimeout(this.timer); this.timer = setTimeout(() => this.commit(), 300); }

  commit() {
    clearTimeout(this.timer);
    const s = this._snap();
    if (s === this.stack[this.i]) return;           // nothing changed (selection clicks, undo itself...)
    this.stack.length = this.i + 1;                 // a new edit drops the redo branch
    this.stack.push(s);
    if (this.stack.length > UndoStack.MAX) this.stack.shift();
    this.i = this.stack.length - 1;
    this.onChange(this);
  }

  get canUndo() { return this.i > 0; }
  get canRedo() { return this.i < this.stack.length - 1; }

  undo() { this.commit(); return this.canUndo && this._go(this.i - 1); }   // commit first: an edit may still be pending
  redo() { this.commit(); return this.canRedo && this._go(this.i + 1); }

  _go(i) {
    const p = this.project, { selChannel, selPattern, mode } = p;
    p.load(JSON.parse(this.stack[i]));
    if (p.channel(selChannel)) p.selChannel = selChannel;
    if (p.pattern(selPattern)) p.selPattern = selPattern;
    p.mode = mode; this.i = i;
    this.onChange(this);
    return true;
  }
}
