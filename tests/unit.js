// The pure parts of web/js, run inside the test page (run.js puts the modules' exports there as globals; the browser's own DOMParser and Intl).
// Each check: [name, actual, expected]; the fake API's tasks (tests/fake.js) are loaded, the device zone is Hanoi.
module.exports = () => {
  const out = [];
  const eq = (name, actual, expected) => out.push([name, JSON.stringify(actual), JSON.stringify(expected)]);
  const iso = d => d.toISOString().replace('.000', '');

  // --- time zones and the clock change
  eq('device zone is Hanoi (the test sets it; Chromium says Asia/Saigon)', zoneName(DEVICE_ZONE), 'Hanoi');
  eq('atZone: 09:00 Warsaw the day before spring forward', iso(atZone(2026, 3, 28, 9, 0, 'Europe/Warsaw')), '2026-03-28T08:00:00Z');
  eq('atZone: 09:00 Warsaw on spring forward', iso(atZone(2026, 3, 29, 9, 0, 'Europe/Warsaw')), '2026-03-29T07:00:00Z');
  eq('atZone: 09:00 New York after fall back', iso(atZone(2026, 11, 1, 9, 0, 'America/New_York')), '2026-11-01T14:00:00Z');
  eq('atZone: a day past the month end rolls over', iso(atZone(2026, 1, 32, 10, 0, 'UTC')), '2026-02-01T10:00:00Z');
  eq('offsetMin: Warsaw winter / summer', [offsetMin(new Date('2026-01-10T12:00Z'), 'Europe/Warsaw'), offsetMin(new Date('2026-07-10T12:00Z'), 'Europe/Warsaw')], [60, 120]);
  eq('partsIn: wall clock and weekday', partsIn(new Date('2026-11-12T23:30:00Z'), 'Asia/Ho_Chi_Minh'), { y: 2026, mo: 11, d: 13, h: 6, mi: 30, wd: 5 });
  eq('utcText', [utcText(60), utcText(-240), utcText(330)], ['UTC+1', 'UTC−4', 'UTC+5:30']);
  eq('zoneName: picks, aliases, others', [zoneName('Asia/Saigon'), zoneName('Europe/Warsaw'), zoneName('America/Los_Angeles')], ['Hanoi', 'Warsaw', 'Los Angeles']);
  eq('readTime', [readTime('9:05'), readTime('21.30'), readTime('0930'), readTime('24:00'), readTime('9:5')], ['09:05', '21:30', '09:30', null, null]);
  eq('stampZ names a zone that is not the device\'s', stampZ('2026-03-29T07:00:00Z', 'Europe/Warsaw'), 'Sun 29 Mar, 09:00 Warsaw');
  // red hours from js/config.js RED: ours (NotBrokeLab), none in the public copy (#710)
  if (RED.length) {
    eq('red hours: lab open Monday 10:00 New York', !!redAt(new Date('2026-11-09T15:00:00Z')), true);
    eq('red hours: closed at 16:00 and on Saturday', [!!redAt(new Date('2026-11-09T21:00:00Z')), !!redAt(new Date('2026-11-14T15:00:00Z'))], [false, false]);
    eq('red hours in Warsaw: normal week', redText(redParts({ y: 2026, mo: 11, d: 9 }, 'Europe/Warsaw')), '15:30–22:00');
    eq('red hours in Warsaw: US already on summer time', redText(redParts({ y: 2026, mo: 3, d: 10 }, 'Europe/Warsaw')), '14:30–21:00');
    eq('red hours in Hanoi wrap past midnight', redText(redParts({ y: 2026, mo: 11, d: 10 }, 'Asia/Ho_Chi_Minh')), '21:30–04:00');
  } else eq('red hours: none set, nothing red', [!!redAt(new Date('2026-11-09T15:00:00Z')), redText(redParts({ y: 2026, mo: 11, d: 9 }, 'Europe/Warsaw'))], [false, '']);
  // #710: the missing columns of a fresh Vikunja project, each between its neighbours; a project set up by hand is left alone
  const fresh3 = [{ id: 1, title: 'To-Do', position: 100 }, { id: 2, title: 'Doing', position: 200 }, { id: 3, title: 'Done', position: 300 }];
  eq('missingCols: fresh Vikunja gets the 3 Claude columns in order', missingCols(fresh3, 3), [{ title: 'Claude_Plan', position: 133.33333333333334 }, { title: 'Claude_Do', position: 166.66666666666669 }, { title: 'Claude_Done', position: 250 }]);
  eq('missingCols: a done column with another name counts as Done', missingCols([{ id: 1, title: 'To-Do', position: 1 }, { id: 9, title: 'Finished', position: 2 }], 9).map(c => c.title), ['Claude_Plan', 'Claude_Do', 'Doing', 'Claude_Done']);
  eq('missingCols: any Claude column = set up by hand, nothing made', missingCols([...fresh3, { id: 4, title: 'Claude_Do', position: 150 }], 3), []);
  const daily = { every: 86400, mode: 0, due: '2026-03-28T08:00:00Z', id: 104 };
  eq('repeatParts in the task zone', repeatParts(daily, 'Europe/Warsaw'), { time: '09:00', weekday: 6, day: 28, fromDone: false, unit: 'days', x: 1 });
  eq('repeatText', [repeatText({ every: 86400 * 14, mode: 0, due: null }), repeatText({ every: 3600, mode: 2, due: null }), repeatText({ every: 0, mode: 1, due: '2026-03-31T08:00:00Z' })],
    ['Every 2 weeks', 'Every hour after done', 'Every month on day 28']);

  // #631: a repeating card on a used, past date: the next date after now, same wall time in its zone
  const ny = Date.parse('2026-11-03T12:00:00Z');
  eq('nextDue: daily 18:00 New York over the clock change', iso(nextDue({ every: 86400, mode: 0, due: '2026-10-31T22:00:00Z' }, ny, 'America/New_York')), '2026-11-03T23:00:00Z');
  eq('nextDue: monthly keeps the day and time', iso(nextDue({ every: 0, mode: 1, due: '2026-09-15T02:00:00Z' }, ny, 'Asia/Ho_Chi_Minh')), '2026-11-15T02:00:00Z');
  eq('nextDue: every 6 hours counts on from the date', iso(nextDue({ every: 21600, mode: 0, due: '2026-11-02T01:00:00Z' }, ny, 'UTC')), '2026-11-03T13:00:00Z');
  eq('nextDue: a date still ahead, or no repeat, stays', [nextDue({ every: 86400, mode: 0, due: '2026-11-04T00:00:00Z' }, ny), nextDue({ every: 0, mode: 0, due: '2026-11-01T00:00:00Z' }, ny)], [null, null]);
  const rec = { ...byId(104), due: '2026-03-28T08:00:00Z', desc: '<p>Every day</p><p>⏭ Then: Claude_Do</p>' };
  eq('stalled: past date + Then line in Recurrent/Planned; not without the line or in To-Do', [stalled(rec), stalled({ ...rec, desc: '<p>Every day</p>' }), stalled({ ...rec, bucket: 60 })], [true, false, false]);

  // --- description lines ⏭ ⏳ 📦 ▶
  const D = '<p>Text</p><p>▶ Suggest: Plan</p><p>⏳ After: #12, #13, Done only</p><p>⏭ Then: Claude_Do</p><p>📦 Archive: a.pdf [12] · Kept: c.pdf [14]</p>';
  eq('thenOf', [thenOf(D), thenOf('<p>nothing</p>'), thenOf('')], ['Claude_Do', '', '']);
  eq('afterOf: ids and Done only', afterOf(D), { ids: [12, 13], doneOnly: true });
  eq('afterOf: none', afterOf('<p>Text</p>'), null);
  eq('suggestLine / withoutSuggest', [suggestLine(D), withoutSuggest('<p>a</p><p>▶ Suggest: Do</p>')], ['▶ Suggest: Plan', '<p>a</p>']);
  eq('setThen replaces and stays above the archive line', setThen(D, 'To-Do').replace(/.*⏳[^<]*<\/p>/, ''), '<p>⏭ Then: To-Do</p><p>📦 Archive: a.pdf [12] · Kept: c.pdf [14]</p>');
  eq('setThen with no column removes the line', thenOf(setThen(D, '')), '');
  eq('setAfter goes above the Then line', setAfter('<p>x</p><p>⏭ Then: To-Do</p>', [7, 8], false), '<p>x</p><p>⏳ After: #7, #8</p><p>⏭ Then: To-Do</p>');
  eq('setAfter with no ids removes the line', afterOf(setAfter(D, [], false)), null);
  const W = '<p>⏳ After: #607 (vk wait)</p><p>⏭ Then: Claude_Do (vk wait)</p><p>Text</p>';   // #599: vk wait's lines (Server #607)
  eq('vk wait lines: read as usual', [thenOf(W), afterOf(W)], ['Claude_Do', { ids: [607], doneOnly: false }]);
  eq('vk wait lines: setThen/setAfter keep the tag', [setThen(W, 'Claude_Plan').includes('⏭ Then: Claude_Plan (vk wait)'), setAfter(W, [7], false).includes('⏳ After: #7 (vk wait)')], [true, true]);
  const H = '<p>Text</p><p>⏭ Then: Claude_Do · by hand</p>';   // #676: Start automatically Off
  eq('by hand: read, column kept, not stalled', [handOf(H), handOf(D), thenOf(H), stalled({ ...rec, desc: H })], [true, false, 'Claude_Do', false]);
  eq('by hand: setThen keeps it unless told, sets and drops it', [setThen(H, 'To-Do').includes('⏭ Then: To-Do · by hand'), handOf(setThen(H, 'To-Do', false)), handOf(setThen(D, 'To-Do', true))], [true, false, true]);
  eq('by hand: with the vk wait tag', setThen('<p>⏭ Then: Claude_Do (vk wait)</p>', 'Claude_Do', true), '<p>⏭ Then: Claude_Do · by hand (vk wait)</p>');
  eq('waitTagged: only a tagged line', [waitTagged(W, THEN_LINE), waitTagged(D, THEN_LINE), waitTagged(D, AFTER_LINE)], [true, false, false]);
  eq('withoutThen / withoutAfter', withoutAfter(withoutThen('<p>x</p><p>⏳ After: #1</p><p>⏭ Then: To-Do</p>')), '<p>x</p>');
  const a = archiveOf(D);
  eq('archiveOf: ids, kept and the rest', [[...a.ids], [...a.kept], a.rest.endsWith('<p>⏭ Then: Claude_Do</p>')], [[12], [14], true]);
  eq('archiveOf: Polish name', [...archiveOf('<p>📦 Archiwum: x [3] · Zostaw: y [4]</p>').kept], [4]);

  // --- file versions
  eq('stem: versions of one file', ['Report (1).pdf', 'report-v2.PDF', 'report_final copy.pdf', 'Report.pdf'].map(stem), ['report.pdf', 'report.pdf', 'report.pdf', 'report.pdf']);
  eq('stem: a name that is only a version word', stem('final.pdf'), 'final.pdf');
  eq('stem: different files stay apart', [stem('plan.pdf'), stem('plan2.pdf')], ['plan.pdf', 'plan2.pdf']);
  const t101 = byId(101), f = id => t101.files.find(x => x.id === id);
  eq('isOlder: older version of a file', [isOlder(t101, f(11)), isOlder(t101, f(12))], [true, false]);
  eq('isOlder: pictures never', isOlder(t101, f(13)), false);
  const sf = sortFiles(t101);
  eq('sortFiles: now and archive', [sf.now.map(x => x.id), sf.arch.map(x => x.id)], [[12, 13, 14], [11, 15]]);
  eq('archiveHtml', archiveHtml(t101, new Set([11, 99]), new Set([15])), '<p>📦 Archive: report.pdf [11] · Kept: notes.txt [15]</p>');
  eq('fileSize', [fileSize(500), fileSize(2500), fileSize(3.4e6)], ['1 kB', '3 kB', '3.4 MB']);

  // --- done notes
  eq('noteOf: lines in <p> and <br>', noteOf({ id: 1, updated: 'x', comment: '<p>✅ Changed: a<br>👀 Check: b</p><p>↩️ Undo: c</p><p>➡️ Next: d</p>' }), { Changed: 'a', Check: 'b', Undo: 'c', Next: 'd' });
  eq('noteOf: the first of each kind wins', noteOf({ id: 2, updated: 'x', comment: '<p>✅ Changed: one</p><p>✅ Changed: two</p>' }), { Changed: 'one' });
  eq('doneNote: newest note, Next from a later comment', doneNote(byId(103)), { Changed: 'the button works', Check: 'press it', Next: 'ship it' });
  eq('doneNote: only in Claude_Done', doneNote(byId(102)), null);

  // --- the comment cleaner and safeHtml
  const c = clean(`<p>See <a href="${BOARD_URL}/#33">#33</a> and <a href="${VIKUNJA}/tasks/34">t</a> and <a href="https://example.com">ex</a></p>`
    + `<script>bad()</script><p onclick="x()">Your step: press it</p><img src="https://evil.example/a.png"><img src="${VIKUNJA}/api/v1/tasks/101/attachments/13">`
    + '<table><tr><th>A</th></tr><tr><td>1</td></tr></table><pre>code</pre>'
    + `<p>📎 <a href="${VIKUNJA}/api/v1/tasks/101/attachments/12">report (1).pdf</a></p>`, t101);
  const doc = new DOMParser().parseFromString(c, 'text/html').body;
  eq('clean: task links become board links', [...doc.querySelectorAll('a[href^="#"]')].map(x => x.getAttribute('href')), ['#33', '#34']);
  eq('clean: other links open in a new tab', doc.querySelector('a[href="https://example.com"]')?.target, '_blank');
  eq('clean: no script, no handler', [!!doc.querySelector('script'), !!doc.querySelector('[onclick]')], [false, false]);
  eq('clean: Your step stands out', doc.querySelector('p.step')?.textContent, 'Your step: press it');
  eq('clean: foreign picture dropped, attachment kept', [...doc.querySelectorAll('img')].map(x => x.dataset.att), ['/api/v1/tasks/101/attachments/13']);
  eq('clean: table wrapped and labelled', [!!doc.querySelector('.tablewrap table'), doc.querySelector('td')?.dataset.label], [true, 'A']);
  eq('clean: code gets a Copy button', !!doc.querySelector('.code > pre') && !!doc.querySelector('.code > button[data-act="copy"]'), true);
  eq('clean: a file link is a file button', [...doc.querySelectorAll('.filechip[data-act="file"]')].map(x => +x.dataset.to), [12]);
  eq('safeHtml: drops scripts, handlers, styles and bad addresses',
    safeHtml('<p onclick="x()" style="a">t<script>1</script><img src="javascript:1" onerror="x"><a href="javascript:alert(1)">l</a><a href="https://ok.example/">k</a></p>'),
    '<p>t<a>l</a><a href="https://ok.example/">k</a></p>');
  eq('safeHtml: keeps formatting, unwraps unknown tags', safeHtml('<section><h2>T</h2><font>x</font><ul><li><b>b</b></li></ul></section>'), '<h2>T</h2>x<ul><li><b>b</b></li></ul>');
  eq('esc', esc('<a href="x">&</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');

  // --- smaller pure parts the board leans on
  eq('fromOf / bareTitle (F#N)', [fromOf({ id: 5, title: 'F#214 Sub job' }), bareTitle({ id: 5, title: 'F#214 Sub job' }), fromOf({ id: 214, title: 'F#214 self' })], [214, 'Sub job', 0]);
  eq('PRIO_NAMES one scale', [LATER, 0, 1, 2, 3, 4, 5].map(v => PRIO_NAMES[v]), ['Later', 'Not set', 'Low', 'Medium', 'High', 'Urgent', 'Do now']);
  eq('COL_KIND of old and new names', ['To-Do', 'Needs_Y', 'C_Done', 'In Progress', 'Recurrent/Planned'].map(COL_KIND), ['you', 'you', 'done', 'cl', 'plan']);
  eq('PALETTE has no orange, green or red', PALETTE.some(h => { const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); return (r > 200 && g < 170 && b < 100) || (g > 150 && r < 120 && b < 120) || (r > 200 && g < 90 && b < 90); }), false);
  // button presses (#451)
  localStorage.removeItem(PRESS_KEY); countPress('edit'); countPress('edit'); countPress('shorten');
  eq('countPress counts per button', pressData().n, { edit: 2, shorten: 1 });
  eq('pressesHtml lists the most used first', pressesHtml().indexOf('edit') < pressesHtml().indexOf('shorten'), true);
  localStorage.removeItem(PRESS_KEY);
  // run-together lists (#513): plain lines inside one <p> become a lead, a list and paragraphs
  const ur = h => { const d = new DOMParser().parseFromString(h, 'text/html'); unrunLists(d); return d.body.innerHTML; };
  eq('unrunLists: lead line + numbered list + text after', ur('<p>Cheaper\n1. Effort <b>low</b>\n2. Batches\nThe end.</p>'), '<p><b>Cheaper</b></p><ol><li>Effort <b>low</b></li><li>Batches</li></ol><p>The end.</p>');
  eq('unrunLists: a list going on from 5 keeps its number, dashes a bullet list', ur('<p>Smarter\n5. Explore\n6. Hooks</p><p>Where:\n- a\n- b</p>'), '<p><b>Smarter</b></p><ol start="5"><li>Explore</li><li>Hooks</li></ol><p>Where:</p><ul><li>a</li><li>b</li></ul>');
  eq('unrunLists: a normal paragraph and a real list stay as they are', ur('<p>One line\nand two, - not a list</p><ul><li>x</li></ul>'), '<p>One line\nand two, - not a list</p><ul><li>x</li></ul>');
  eq('clean keeps the start of a run-together list', /<ol start="5">/.test(clean('<p>x\n5. a\n6. b</p>')), true);
  // links in typed comments (#448)
  eq('linkify: address, #123, trailing punctuation, newline', linkify('see #12, and https://a.com/x?y=1.\nok'), `see <a href="${BOARD_URL}/#12">#12</a>, and <a href="https://a.com/x?y=1">https://a.com/x?y=1</a>.<br>ok`);
  eq('linkify: a#1 and &#2 stay text, tags escaped, bracket kept in an address', linkify('a#1 b&#2 <b> (https://e.com/p_(x))'), 'a#1 b&amp;#2 &lt;b&gt; (<a href="https://e.com/p_(x)">https://e.com/p_(x)</a>)');
  // Markdown file window (#579): marked's output cut to safe tags
  eq('mdSafe: script, handler, outside picture, checkbox, link', mdSafe('<h2 onclick="x()">T</h2><script>alert(1)</script><p><img src="https://e.com/a.png" alt="pic"> <input type="checkbox" checked disabled> <a href="javascript:x()">bad</a> <a href="https://e.com/">ok</a></p>'),
    '<h2>T</h2><p>🖼 pic ☑  <a>bad</a> <a href="https://e.com/" target="_blank" rel="noopener noreferrer">ok</a></p>');
  eq('mdSafe with a base (the manual, #710): own relative picture kept, outside, ../ and // ones not', mdSafe('<p><img src="img/a.png" alt="A" onerror="x()"> <img src="https://e.com/b.png" alt="B"> <img src="../c.png" alt="C"> <img src="//e.com/d.png" alt="D"></p>', 'manual/'),
    '<p><img src="manual/img/a.png" alt="A" loading="lazy"> 🖼 B 🖼 C 🖼 D</p>');
  // GitHub's extras (#587)
  eq('mdSafe: details, summary, ins kept', mdSafe('<details open><summary>S</summary><p><ins>u</ins></p></details>'), '<details><summary>S</summary><p><ins>u</ins></p></details>');
  eq('footSplit: definitions out (not in a code fence), indented lines go on', footSplit('a[^1]\n\n[^1]: one\n  two\n```\n[^2]: code\n```\nend'),
    { body: 'a[^1]\n\n```\n[^2]: code\n```\nend', notes: [['1', 'one\ntwo']] });
  eq('slugOf: GitHub anchors, a second one numbered', (m => [slugOf('Hello, World!', m), slugOf('Hello World', m), slugOf('Zażółć 2.0', m)])(new Map()), ['hello-world', 'hello-world-1', 'zażółć-20']);
  eq('mdDecor: alert box', mdDecor('<blockquote>\n<p>[!WARNING]\nCareful <b>now</b></p>\n</blockquote>'),
    '<blockquote class="mdalert mdalert-warning"><p class="mdalert-t">Warning</p>\n<p>Careful <b>now</b></p>\n</blockquote>');
  eq('mdDecor: a task list loses its bullets', mdDecor('<ul><li>☑ a</li></ul><ul><li>b</li></ul>'), '<ul class="mdtasks"><li>☑ a</li></ul><ul><li>b</li></ul>');
  eq('mdDecor: a plain quote stays', mdDecor('<blockquote><p>[!NOPE] x</p></blockquote>'), '<blockquote><p>[!NOPE] x</p></blockquote>');
  eq('mdDecor: heading anchor, emoji, task link; code and links untouched', mdDecor('<h2>Plan A</h2><p>:tada: see #12 and a#3 :nope: <code>:tada: #4</code> <a href="https://e.com">#5</a></p>'),
    '<h2 data-slug="plan-a">Plan A</h2><p>🎉 see <a class="mdtask" href="#12">#12</a> and a#3 :nope: <code>:tada: #4</code> <a href="https://e.com">#5</a></p>');
  eq('mdDecor: colour swatch only for a colour in a line of code', mdDecor('<p><code>#f08c1c</code> <code>#zzz</code></p><pre><code>#fff</code></pre>'),
    '<p><code><span class="mdswatch" style="background: rgb(240, 140, 28);"></span>#f08c1c</code> <code>#zzz</code></p><pre><code>#fff</code></pre>');
  eq('mdDecor: footnotes numbered in use order, an unknown one stays text', mdDecor('<p>a[^x] b[^1] c[^9]</p>', [['1', '<p>One</p>'], ['x', '<p>Ex</p>']]),
    '<p>a<sup class="mdfnref" data-slug="fnref-x"><a href="#fn-x">1</a></sup> b<sup class="mdfnref" data-slug="fnref-1"><a href="#fn-1">2</a></sup> c[^9]</p>' +
    '<section class="mdfn"><hr><ol><li data-slug="fn-x"><p>Ex <a class="mdfnback" href="#fnref-x" aria-label="Back to the text">↩</a></p></li><li data-slug="fn-1"><p>One <a class="mdfnback" href="#fnref-1" aria-label="Back to the text">↩</a></p></li></ol></section>');
  eq('isMd', [isMd('a.md'), isMd('B.MARKDOWN'), isMd('notes.txt'), isMd('md')], [true, true, false, false]);
  eq('silenceLeft: the Boss rule', [silenceLeft(((2 * 24 + 5) * 60 + 7) * 60e3), silenceLeft((5 * 60 + 20) * 60e3 + 5e3), silenceLeft(40 * 60e3), silenceLeft(-5)], ['2 d 5 h', '5 h 20 min', '40 min', '0 min']);
  // --- #610: why a card is red, and the per-device seen mark
  { const app = { ...byId(108), labels: [...byId(108).labels, labelId('App')] }, old = { ...byId(101), bucket: 63, updated: '2020-01-01T00:00:00Z', created: '2020-01-01T00:00:00Z', comments: [] };
    try { localStorage.removeItem('niu_alarm_seen'); } catch {}
    eq('alarmOf: label App = an ask, blocked on him', [alarmOf(app)?.kind, blocked(app)], ['ask', true]);
    eq('alarmOf: Doing with no change for 3 h = stuck, not blocked', [alarmOf(old)?.kind, blocked(old)], ['stuck', false]);
    eq('alarmOf: a plain card has none', alarmOf(byId(108)), null);
    eq('seen: a red card unseen, then seen once marked; a stuck one never pulses', [alarmSeen(app), seeAlarm(app), alarmSeen(app), seeAlarm(app), alarmSeen(old)], [false, true, true, false, true]);
    try { localStorage.removeItem('niu_alarm_snooze'); } catch {}
    eq('snooze: a red card skipped is quiet; a stuck one is never red', [redNow(app), snoozeAlarm(app), redNow(app), blocked(app), redNow(old)], [true, true, false, true, false]);
    const asks2 = { ...app, labels: byId(108).labels };   // the cause changes (App gone): no longer red at all
    eq('snooze: a card with no red cause is not red', redNow(asks2), false);
    try { localStorage.removeItem('niu_alarm_seen'); localStorage.removeItem('niu_alarm_snooze'); } catch {} }
  return out;
};
