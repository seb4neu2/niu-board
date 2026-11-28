// The phone's keyboard, pull to refresh, and the mouse wheel where there is no scroll bar.
import { $, S } from './state.js';
import { isBox } from './comments.js';
import { refresh } from './windows.js';

let pull = null;

// The phone keyboard doesn't shrink the page by itself: fit it to what stays visible

const visible = window.visualViewport;

function keepFieldInView() {
  const field = document.activeElement;
  if (isBox(field)) (field.closest('.compose') || field).scrollIntoView({ block: 'nearest' });
  if (window.scrollY) window.scrollTo(0, 0);
}

function fitScreen() {
  const root = document.documentElement.style;
  if (visible.scale > 1.01) { root.removeProperty('--vh'); root.removeProperty('--vtop'); return; }
  root.setProperty('--vh', `${visible.height}px`);
  root.setProperty('--vtop', `${visible.offsetTop}px`);
  keepFieldInView();
}

if (visible) {
  visible.addEventListener('resize', fitScreen);
  visible.addEventListener('scroll', fitScreen);
  fitScreen();
}

document.addEventListener('focusin', e => {
  if (!isBox(e.target)) return;
  document.documentElement.classList.add('typing');
  const comments = e.target.closest('.panel-c')?.closest('.panel')?.querySelector('.p-body');
  if (comments) comments.scrollTop = comments.scrollHeight;
  requestAnimationFrame(keepFieldInView);
});
document.addEventListener('focusout', () => setTimeout(() => {
  if (!isBox(document.activeElement)) document.documentElement.classList.remove('typing');
}, 150));
// A press on anything tappable while typing (#516, #625) must not take focus from the field: the keyboard would hide,
// the page jump and the target move away before the finger lifts, so the click missed and a second press was needed.
// Buttons, links, Attach file, checkboxes, pictures; not another text field (focus moves there), not a <select> (it
// opens only with focus), not a label of a text field, not an empty spot (a tap there still closes the keyboard).
const TYPED = new Set(['', 'text', 'search', 'url', 'email', 'tel', 'number', 'password', 'date', 'time', 'datetime-local']);
export const isTyping = el => isBox(el) || el?.isContentEditable || (el?.tagName === 'INPUT' && TYPED.has(el.getAttribute('type') || ''));
const TAPPABLE = 'button, [role="button"], [data-act], a[href], label, input[type="checkbox"], input[type="radio"], img[data-att]';
export const keepsFocus = (target, active) => {
  const hit = target?.closest?.(TAPPABLE);
  return !!hit && isTyping(active) && !active.contains(hit) && !isTyping(hit) && !hit.closest('select') && !(hit.control && isTyping(hit.control));
};
for (const ev of ['pointerdown', 'mousedown']) document.addEventListener(ev, e => {
  if (keepsFocus(e.target, document.activeElement)) e.preventDefault();
}, true);
// Pull a list past its top or its end with the finger. It has to start at that end, so that a normal
// scroll which merely reaches the end doesn't refresh. An open task refreshes by pulling down on its
// upper part, since it opens at the end of its comments.
const PULL_PX = 90;

function showPull(text) {
  $('pull').hidden = !text;
  $('pull').textContent = text || '';
}

document.addEventListener('touchstart', e => {
  const head = e.target.closest('.p-head, .p-sub, .p-acts'), list = e.target.closest('.p-body, .stack');
  pull = null;
  if (!(head || list) || e.touches.length > 1 || e.target.closest('textarea, input, niu-box') || S.menuOpen || S.listKey || S.picker !== null) return;
  const top = head || list.scrollTop <= 0, end = list?.matches('.stack') && list.scrollTop + list.clientHeight >= list.scrollHeight - 1;
  if (top || end) pull = { x: e.touches[0].clientX, y: e.touches[0].clientY, top, end, ready: false };
}, { passive: true });

document.addEventListener('touchmove', e => {
  if (!pull) return;
  const dy = e.touches[0].clientY - pull.y, dx = e.touches[0].clientX - pull.x;
  if (Math.abs(dx) > Math.abs(dy) || !(dy > 0 ? pull.top : pull.end)) { pull = null; showPull(); return; }
  pull.ready = Math.abs(dy) >= PULL_PX;
  if (Math.abs(dy) > 24) showPull(pull.ready ? 'Release to refresh' : 'Pull to refresh');
}, { passive: true });

document.addEventListener('touchend', () => {
  if (pull?.ready) refresh();
  pull = null;
  showPull();
});

// A narrow board scrolls sideways with the mouse wheel where a column can't scroll further
$('board').addEventListener('wheel', e => {
  const b = $('board');
  if (!document.body.classList.contains('boxed') || b.scrollWidth <= b.clientWidth || e.deltaX || e.ctrlKey) return;
  const st = e.target.closest('.stack');
  if (st && st.scrollHeight > st.clientHeight && !(e.deltaY > 0 ? st.scrollTop + st.clientHeight >= st.scrollHeight - 1 : st.scrollTop <= 0)) return;
  e.preventDefault();
  b.scrollLeft += e.deltaY;
}, { passive: false });

// Code blocks have no scroll bar (#166): the mouse wheel scrolls them sideways, then the page goes on
document.addEventListener('wheel', e => {
  const pre = e.target.closest?.('.code pre');
  if (!pre || pre.scrollWidth <= pre.clientWidth || e.deltaX || e.ctrlKey) return;
  const max = pre.scrollWidth - pre.clientWidth;
  if ((e.deltaY > 0 && pre.scrollLeft >= max - 1) || (e.deltaY < 0 && pre.scrollLeft <= 0)) return;
  e.preventDefault();
  pre.scrollLeft += e.deltaY;
}, { passive: false });
