// Redraws: morph() changes only what differs, render() draws everything, toast() and its Undo.
import { $, ACTIONS, esc, S } from './state.js';
import { framed } from './desc.js';
import { hydrateImages } from './files.js';
import { renderBoard, renderTop } from './board.js';
import { renderOverlay } from './windows.js';

let toastTimer;

// Redraws change only what differs (#92): the open task, its pictures, the scroll position and the
// text being typed stay as they are, and the task panel's slide-in doesn't play again.
const nodeKey = n => n.nodeType === 1 ? `${n.nodeName}|${n.id}|${n.dataset.card ?? ''}|${n.dataset.col ?? ''}|${n.dataset.att ?? ''}|${n.nodeName === 'BUTTON' ? n.dataset.act + n.dataset.id : ''}` : n.nodeName;

export function morph(el, html) {
  const next = document.createElement(el.tagName);
  next.innerHTML = html;
  morphChildren(el, next);
}

function morphChildren(a, b) {
  const old = [...a.childNodes], fresh = [...b.childNodes];
  fresh.forEach((y, i) => {
    const x = old[i];
    if (!x) a.appendChild(y);
    else if (nodeKey(x) !== nodeKey(y)) a.replaceChild(y, x);
    else if (x.nodeType === 1 && y.dataset.h && x.dataset.h === y.dataset.h) return;   // same card HTML as before (#449)
    else morphNode(x, y);
  });
  old.slice(fresh.length).forEach(x => x.remove());
}

function morphNode(x, y) {
  if (x.nodeType !== 1) { if (x.nodeValue !== y.nodeValue) x.nodeValue = y.nodeValue; return; }
  for (const { name } of [...x.attributes]) {
    if (!y.hasAttribute(name) && !(x.tagName === 'IMG' && (name === 'src' || name === 'alt'))) x.removeAttribute(name);
  }
  for (const { name, value } of [...y.attributes]) if (x.getAttribute(name) !== value) x.setAttribute(name, value);
  if (x.tagName === 'TEXTAREA' || x.tagName === 'INPUT' || x.tagName === 'NIU-BOX') return;
  morphChildren(x, y);
}

export function render() {
  framed(() => {
    document.documentElement.dataset.look = S.look;
    renderTop();
    renderBoard();
    renderOverlay();
    hydrateImages();
  });
}

export function toast(msg, undo) {
  clearTimeout(toastTimer);
  $('toast').innerHTML = `<div class="toast" role="status"><span>${esc(msg)}</span>${undo ? '<button data-act="undo">Undo</button>' : ''}</div>`;
  S.lastUndo = undo || null;
  toastTimer = setTimeout(() => { $('toast').innerHTML = ''; S.lastUndo = null; }, 4000);
}

Object.assign(ACTIONS, {
  undo() { const u = S.lastUndo; $('toast').innerHTML = ''; S.lastUndo = null; if (u) u(); },
});
