'use strict';
// IndexedDB storage (structured-clone values, far beyond localStorage's ~5MB).
//   'projects': name -> project JSON (keys starting with '__' are app data: autosave, window layout)      'samples': id -> {name, data: ArrayBuffer} (uploaded audio files)
// Only persists things by key; what they contain is app.js's and Project's business.
class ProjectStore {
  static AUTOSAVE = '__autosave__';
  static LAYOUT = '__layout__';

  constructor(dbName = 'midiweb') {
    this.db = new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error('IndexedDB 미지원'));
      const req = indexedDB.open(dbName, 2);        // v1 had only 'projects'; v2 adds 'samples'
      req.onupgradeneeded = () => {
        for (const n of ['projects', 'samples']) if (!req.result.objectStoreNames.contains(n)) req.result.createObjectStore(n);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('다른 탭을 닫고 새로고침하세요'));
    });
  }

  _run(store, mode, fn) {
    return this.db.then(db => new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode), req = fn(tx.objectStore(store));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    }));
  }

  put(name, data) { return this._run('projects', 'readwrite', s => s.put(data, name)); }
  get(name) { return this._run('projects', 'readonly', s => s.get(name)); }
  delete(name) { return this._run('projects', 'readwrite', s => s.delete(name)); }
  async list() { return (await this._run('projects', 'readonly', s => s.getAllKeys())).filter(k => !k.startsWith('__')).sort(); }

  putSample(id, rec) { return this._run('samples', 'readwrite', s => s.put(rec, id)); }
  getSample(id) { return this._run('samples', 'readonly', s => s.get(id)); }
}
