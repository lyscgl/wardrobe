/* IndexedDB 封装：clothes（衣物） / outfits（套装） */
const DB = {
  _p: null,
  open() {
    if (this._p) return this._p;
    this._p = new Promise((resolve, reject) => {
      const req = indexedDB.open('wardrobe-db', 1);
      req.onupgradeneeded = e => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('clothes')) db.createObjectStore('clothes', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('outfits')) db.createObjectStore('outfits', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this._p;
  },
  run(store, mode, fn) {
    return this.open().then(db => new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => resolve(req ? req.result : undefined);
      t.onerror = () => reject(t.error);
    }));
  },
  getAll: s => DB.run(s, 'readonly', o => o.getAll()),
  put: (s, v) => DB.run(s, 'readwrite', o => o.put(v)),
  del: (s, k) => DB.run(s, 'readwrite', o => o.delete(k))
};
