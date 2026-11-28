// Uploads with progress (#626): an attachment goes up as soon as it is picked, the row shows its bar, a failed one can be retried.
// fetch() cannot report upload progress, so this uses XMLHttpRequest. Holds: putFile, shrinkImage, fmtSize.
import { API, S } from './state.js';
import { expiry, fresh, refreshToken } from './api.js';

export const BIG_IMAGE = 2 * 1024 * 1024, MAX_SIDE = 2560;
export const fmtSize = n => n >= 1048576 ? `${(n / 1048576).toFixed(n >= 10485760 ? 0 : 1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

// One file to a task. onProgress(0..1); f.xhr is kept so the row's × can abort it. Gives Vikunja's attachment, throws a sentence.
export async function putFile(taskId, f, onProgress, retry = true, again = 1) {
  // the key is renewed first, like call() does: a stale key or a connection the phone let go of failed the first try (#626)
  if (S.token && expiry(S.token) && !fresh(S.token)) await refreshToken();
  return new Promise((resolve, reject) => {
    const data = new FormData();
    data.append('files', f.blob, f.name);
    const x = new XMLHttpRequest();
    f.xhr = x;
    x.open('PUT', `${API}/tasks/${taskId}/attachments`);
    x.setRequestHeader('Authorization', `Bearer ${S.token}`);
    x.upload.onprogress = e => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    x.onload = async () => {
      f.xhr = null;
      if (x.status === 401 && retry && await refreshToken()) return putFile(taskId, f, onProgress, false, again).then(resolve, reject);
      let d = null;
      try { d = JSON.parse(x.responseText); } catch { /* not JSON */ }
      if (x.status === 413) return reject(new Error(`too big for the server (${fmtSize(f.blob.size)})`));
      if (x.status < 200 || x.status >= 300) return reject(new Error(d?.message || `Vikunja answered ${x.status}`));
      const att = d?.success?.[0];
      if (!att) return reject(new Error(d?.errors?.[0]?.message || 'the file was refused'));
      resolve(att);
    };
    x.onerror = () => {   // a dropped connection: one quiet second try before the row shows Retry
      f.xhr = null;
      if (again > 0) setTimeout(() => f.removed ? reject(Object.assign(new Error('cancelled'), { aborted: true })) : putFile(taskId, f, onProgress, retry, again - 1).then(resolve, reject), 1200);
      else reject(new Error('no connection'));
    };
    x.onabort = () => { f.xhr = null; reject(Object.assign(new Error('cancelled'), { aborted: true })); };
    x.send(data);
  });
}

// A big picture is scaled down in the browser (screenshots shrink 5-10 times). Gives a new blob, or null to keep the original.
export async function shrinkImage(blob) {
  if (!/^image\/(png|jpeg|webp)$/.test(blob.type) || blob.size < BIG_IMAGE) return null;
  try {
    const bmp = await createImageBitmap(blob), k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const out = await new Promise(r => c.toBlob(r, 'image/webp', 0.85));
    return out && out.type === 'image/webp' && out.size < blob.size * 0.9 ? out : null;
  } catch { return null; }
}
