'use strict';
// IndexedDB key-value store for projects (structured-clone values, no size cap like localStorage's ~5MB).
// Only knows how to persist objects by name; what a project contains is app.js's business.
class ProjectStore {
  static AUTOSAVE = '__autosave__';

  constructor(dbName = 'midiweb') {
    this.db = new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error('IndexedDB 미지원'));
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => req.result.createObjectStore('projects');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  _run(mode, fn) {
    return this.db.then(db => new Promise((resolve, reject) => {
      const tx = db.transaction('projects', mode), req = fn(tx.objectStore('projects'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    }));
  }

  put(name, data) { return this._run('readwrite', s => s.put(data, name)); }
  get(name) { return this._run('readonly', s => s.get(name)); }
  delete(name) { return this._run('readwrite', s => s.delete(name)); }
  async list() { return (await this._run('readonly', s => s.getAllKeys())).filter(k => k !== ProjectStore.AUTOSAVE).sort(); }
}
