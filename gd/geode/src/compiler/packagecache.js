function database() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("geode-compiler", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("packages");
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => reject(new Error("browser storage is unavailable."));
  });
}

export async function cache(hash, bytes) {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction("packages", bytes ? "readwrite" : "readonly");
      const store = transaction.objectStore("packages");
      const request = bytes ? store.put(bytes, hash) : store.get(hash);
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}
