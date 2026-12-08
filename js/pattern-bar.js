'use strict';
// Pattern picker: select, rename, new, duplicate, delete.
class PatternBar {
  // els = {sel, name, add, clone, del}; onChange() runs after any change so the app can refresh views
  constructor(project, els, onChange) {
    this.project = project; this.els = els;
    els.sel.onchange = () => { project.selPattern = +els.sel.value; this.render(); onChange(); };
    els.name.onchange = () => { const p = project.pattern(project.selPattern); p.name = els.name.value.trim().slice(0, 40) || p.name; this.render(); onChange(); };
    els.add.onclick = () => { project.selPattern = project.addPattern().id; this.render(); onChange(); };
    els.clone.onclick = () => { project.selPattern = project.clonePattern(project.selPattern).id; this.render(); onChange(); };
    els.del.onclick = () => {
      const p = project.pattern(project.selPattern);
      if (project.patterns.length > 1 && confirm(`"${p.name}" 패턴을 삭제할까요? (플레이리스트의 배치도 함께 삭제됩니다)`)) {
        project.removePattern(p.id); this.render(); onChange();
      }
    };
  }

  render() {
    const { project: p, els } = this;
    els.sel.replaceChildren(...p.patterns.map(x => new Option(x.name, x.id)));
    els.sel.value = p.selPattern;
    els.name.value = p.pattern(p.selPattern).name;
    els.del.disabled = p.patterns.length <= 1;
  }
}
