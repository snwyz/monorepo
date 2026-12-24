// 只在扩展自身的 IndexedDB 中保存目录句柄。批次进度始终以磁盘文件为准。
function accessHandle(handle) {
  return new Promise((resolve,reject)=>{
    const request = indexedDB.open('growthx-list',1);
    request.onupgradeneeded = () => request.result.createObjectStore('settings');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction('settings',handle ? 'readwrite' : 'readonly');
        const store = tx.objectStore('settings');
        const op = handle ? store.put(handle,'root') : store.get('root');
        tx.oncomplete = () => resolve(op.result);
        tx.onabort = () => reject(tx.error);
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}

export async function rememberedDirectory() {
  const handle = await accessHandle();
  if (handle?.kind === 'directory' && handle.name === 'growthX-data') return handle;
}

export function rememberDirectory(handle) {
  if (handle.kind !== 'directory' || handle.name !== 'growthX-data') {
    throw Error('请在仓库下新建或选择 growthX-data，不要选择仓库根目录');
  }
  return accessHandle(handle);
}
