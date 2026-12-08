'use strict';
// Pattern list (left panel): click = select, double click the name = rename, per-row × = delete,
// header buttons add / duplicate. The count shows how often a pattern is placed in the playlist.
class PatternList {
  // els = {list, add, clone}; onChange() runs after any change so the app can refresh the other views
  constructor(project, els, onChange) {
    this.project = project; this.list = els.list; this.onChange = onChange;
    els.add.onclick = () => { project.selPattern = project.addPattern().id; this._changed(); };
    els.clone.onclick = () => { project.selPattern = project.clonePattern(project.selPattern).id; this._changed(); };
  }

  _changed() { this.render(); this.onChange(); }

  render() {
    const { project: p } = this;
    this.list.replaceChildren(...p.patterns.map(pat => {
      const row = document.createElement('div');
      row.className = 'patrow' + (pat.id === p.selPattern ? ' sel' : '');
      row.style.setProperty('--c', hueOf(pat.id));
      const name = document.createElement('button');
      name.className = 'patname'; name.textContent = pat.name; name.title = '클릭 = 선택, 더블클릭 = 이름 변경';
      name.onclick = e => {
        if (e.detail >= 2) return this._rename(pat, name);
        if (p.selPattern !== pat.id) { p.selPattern = pat.id; this._changed(); }
      };
      const n = p.playlist.filter(c => c.pattern === pat.id).length;
      const cnt = document.createElement('span');
      cnt.className = 'patcnt'; cnt.textContent = n || ''; cnt.title = `플레이리스트에 ${n}회 배치됨`;
      const del = document.createElement('button');
      del.textContent = '×'; del.title = '패턴 삭제'; del.setAttribute('aria-label', `${pat.name} 삭제`);
      del.disabled = p.patterns.length <= 1;
      del.onclick = () => {
        if (confirm(`"${pat.name}" 패턴을 삭제할까요? (플레이리스트의 배치도 함께 삭제됩니다)`)) { p.removePattern(pat.id); this._changed(); }
      };
      row.append(name, cnt, del);
      return row;
    }));
  }

  _rename(pat, btn) {
    const inp = document.createElement('input');
    inp.type = 'text'; inp.maxLength = 40; inp.value = pat.name; inp.className = 'patedit'; inp.setAttribute('aria-label', '패턴 이름');
    const done = ok => {
      if (!inp.isConnected) return;
      if (ok) pat.name = inp.value.trim().slice(0, 40) || pat.name;
      this._changed();
    };
    inp.onkeydown = e => { if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false); };
    inp.onblur = () => done(true);
    btn.replaceWith(inp); inp.focus(); inp.select();
  }
}
