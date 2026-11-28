// Niu Board: our own kanban screen on top of Vikunja (NiuSystemsOU #26). Vikunja keeps all the data; this page
// only talks to its API on the same address, with the Boss's own login.
// Browser modules, no build step (#445): this file loads them all, then starts. Which module holds what: each
// file's first lines. Our own facts (addresses, Claude's user, time zones, red hours): config.js.
import './config.js';
import './api.js';
import './data.js';
import './desc.js';
import './time.js';
import './files.js';
import './render.js';
import './card.js';
import './history.js';
import './comments.js';
import './rewrite.js';
import './board.js';
import './timepop.js';
import './sessions.js';
import './queue.js';
import './task.js';
import './summary.js';
import './windows.js';
import './nav.js';
import './find.js';
import './account.js';
import './touch.js';
import './advisor.js';
import './queuectl.js';
import './share.js';
import './docs.js';
import './events.js';
import './offline.js';
import { REWRITE } from './state.js';
import { silenceTick, streamRun } from './live.js';
import { boot } from './login.js';

if (REWRITE) streamRun();
setInterval(silenceTick, 60e3);   // #702: the silence countdown on Claude_Done cards

boot();
