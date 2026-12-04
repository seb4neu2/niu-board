# Niu Board manual

Every function of the Niu Board, chapter by chapter. The board is a Kanban board for [Vikunja](https://vikunja.io)
made to work with an AI teammate (Claude): **the column says whose turn it is**. Inside the board this manual opens
from **⋯ → Manual**.

The pictures come from the board's own tests, on made-up cards.

**Contents**

1. [Start: login, app, offline](#1-start-login-app-offline)
2. [Columns: whose turn it is](#2-columns-whose-turn-it-is)
3. [Cards](#3-cards)
4. [The task window](#4-the-task-window)
5. [Your turn](#5-your-turn)
6. [Timers: Do at, Repeat, After](#6-timers-do-at-repeat-after)
7. [Windows, search, Recent, History](#7-windows-search-recent-history)
8. [On the phone](#8-on-the-phone)
9. [Settings](#9-settings)
10. [With Claude](#10-with-claude)
11. [Keys](#11-keys)

![The board on a laptop](web/manual/img/board.png)

---

## 1. Start: login, app, offline

- **Login:** your Vikunja user name and password. The board keeps you logged in and renews the login by itself, also
  across several open tabs.
- **Fingerprint:** ⋯ → *Use fingerprint to log in* stores the login behind your device's fingerprint or face (a
  passkey). The next login is one touch. It needs HTTPS.
- **Install as an app:** the browser's *Install* or *Add to Home screen*. The board then opens in its own window
  and appears in the phone's Share menu (see [On the phone](#8-on-the-phone)).
- **Offline:** without a network the board shows its last copy (marked offline) and refuses changes until the
  network is back.
- **New version:** when the board's files change, a bar offers *Reload*. Nothing is lost: drafts are kept.
- **Notifications:** ⋯ → *Notifications on this device* (needs the Claude bridge, see [With Claude](#10-with-claude)).

## 2. Columns: whose turn it is

The board reads columns by name. Each name says who acts next:

| Column | Whose turn | What it means |
|---|---|---|
| **To-Do** | yours | your cards, and cards that wait for your answer |
| **Claude_Plan** | Claude's | Claude writes a plan in a comment, no changes |
| **Claude_Do** | Claude's | Claude does it |
| **Doing** | Claude's | Claude is working on it now |
| **Claude_Done** | yours | finished: you check, then move it to Done |
| **Done** | nobody's | closed |
| **Recurrent/Planned** | the clock's | dated and repeating cards; each starts by itself when due |

- **A new project** (Vikunja makes To-Do, Doing, Done) gets the missing Claude_Plan, Claude_Do and Claude_Done
  the first time the board opens it. A project that already has any of them is left as it is.
- Other column names show as ordinary columns.
- **Projects** are the buttons in the top bar. **All** shows every project at once. *New project* and *New column*
  are at the end of the bar and of the columns.
- **Drag** a card to another column (only within its project), or use its buttons.
- **Fold** a column with its › button; **Done** stays folded at the right, with a count.
- **Column width:** drag the line between two columns (or focus it and press ← →).

## 3. Cards

![A card's buttons](web/manual/img/board.png)

Each card shows, from the top:

- **#number and title.** A tap on the title opens the [task window](#4-the-task-window).
- **T** sets a [timer](#6-timers-do-at-repeat-after). **^ / ⌄** folds the card to its title.
- **Labels.** Two have a meaning: **Needs you** (Claude waits for your answer) and **Mine** (your own errand).
  Every other label is a topic.
- **Lines:** tasks inside (☑ 1/2), comments (the newest marked *new*), the time of the last comment, priority,
  ⏳ *after #N* (a chain), ↻ repeat and *Do at*.
- **Buttons:** **→ Plan**, **→ Do** (send it to Claude), **Done**. A green button is the one Claude suggests.
- **A Claude_Done card** shows Claude's done note: ✅ what changed, 👀 what to check, ↩ how to undo, and ➡ the
  next step it recommends.

**Colors carry meaning**

- **Orange** = yours or highlighted. **Green** = the suggested step or a good result. **Red** = blocked on you:
  Claude asks something, or a card waits for a task that is gone.
- **Orange edge, no blink** = stuck: in Doing for 3 hours with no news.
- **Priority:** Later, Not set, Low, Medium, High, Urgent, Do now (the same scale as Vikunja).

**Repeating cards:** *Done* on one asks first. **This time** = done now, the card waits for its next date in
Recurrent/Planned. **For good** = repeat off, then Done.

![Done on a repeating card asks](web/manual/img/repeat-ask.png)

## 4. The task window

![A task window](web/manual/img/task.png)

**The top**

- Title (tap to edit), **project** and **column** pickers, *☑ inside* (tasks inside this task), the number and
  who made it when.
- **→ Plan / → Do / Done**, **T** (timers), **⌕** (find in the task), **↻** (read it again), **🕘** (History),
  **⋯** (more), minimize, half/full screen, close.

**The body**

- **Description:** tap to edit. It is rich text; the timer lines (▶ ⏳ ⏭ 📦) are kept apart and put back on save.
- **Tasks inside a task:** *+ Task* makes a child task (its title starts with `F#` and the parent's number). The
  parent lists every child, in any project.
- **Chain:** the tasks this one waits for, each with its column (see [After](#after-a-chain)).
- **Files:** each attachment is a chip. Tap to open: pictures in a viewer (← → for the next), Markdown files in
  their own window. 📦 moves a file to the archive line, × deletes it.
- **Status:** a comment that starts with `Status:` is pinned at the top, gray with an orange edge (Hide/Show).
- **Summary:** *Summarize* asks the AI for a summary of the thread; you edit it and *Post*. Older comments then fold
  into one line.
- **Comments:** newest at the bottom. *Edit* and *Delete* on your own. **↓ N new** jumps to the comments that came in
  since you last looked; the window opens where you stopped reading.

**The comment box**

- Type and press **Send**. Links and `#123` turn into links by themselves.
- **Attach file** uploads at once, with a progress bar; *Send* only posts the comment. A picture over 2 MB is made
  smaller first (*Original* undoes that).
- **Screenshot** pastes the picture on your clipboard (desktop).
- **📎 File** links an existing attachment by name: `📎 name` in a comment opens the newest file of that name.
- **Polish** (and *Shorten*) asks the AI to tidy your text; you see it before it is sent.
- An unsent text is kept as a draft, also after a reload.

**Markdown files**

- A `.md` attachment opens formatted. **Edit** opens an editor beside it (on the phone ⇄ switches), **Aa?** is a
  cheat sheet: tap a line to insert it. **Save** uploads a new version; the older one goes to the archive.

## 5. Your turn

![Your turn](web/manual/img/queue.png)

The **Your turn** button (top right) counts the cards waiting for you, and shows them **one at a time** with an
answer box:

1. **Needs you**: Claude asked something.
2. **Review**: Claude finished; check it.
3. **New**: news on a card of yours.
4. **Mine**: your own errands (not counted).

- **Buttons:** *Done*, *Back to Claude* (or → Plan / → Do), *Send* (posts your answer, the card stays), *Skip*
  (until tomorrow, on this device). ← → steps through, **List** shows them all.
- **Filters:** project, priority, and a sort (Needs first, Priority, Newest, Oldest). On the phone they fold under
  one *Filter* button.
- **Red first:** a card blocked on you is always first and makes the button pulse until you have seen it. *Skip* on
  it = quiet for 12 hours, unless Claude asks something new.

## 6. Timers: Do at, Repeat, After

**T** on a card or in the task window opens three tabs. Every tab ends with **Then**: where the card goes when it is
due: **Me** (To-Do), **Claude plans**, **Claude does**.

![The T popup](web/manual/img/timer.png)

**Do at**

- A day and an hour, in the task's time zone. The card waits in Recurrent/Planned and moves to *Then* at that time.

**Repeat**

- Every N days, weeks or months, from a date, at an hour. *From when it's done* counts from the last Done instead.
- **Start automatically:** *On* = it moves to *Then* by itself when due; *Off* = you start it by hand (`· by hand`).
- A repeating card that is overdue and did not move shows **⚠ won't start**, with a button to move on.

### After: a chain

![After: this card waits for other cards](web/manual/img/after.png)

- **After** lists the tasks this one waits for (number or title). When **all** are finished, the card moves to
  *Then*. *Done only* waits for Done, not just Claude_Done.
- Below: the tasks that wait for this one, each with its own *Then*.
- The card shows ⏳ *after #N* and the task window draws the chain.

## 7. Windows, search, Recent, History

- **Windows:** a task opens full screen on top. Several can be open: the bar at the bottom has a tab per window
  (📌 pins one). ⛶ and dragging the edge change a window's size; nothing else ever moves your windows.
- **Minimize** keeps the window and its size in the bottom bar. A project button minimizes all task windows.
- **Back:** the browser's or phone's Back closes the last window, step by step.
- **Search:** ⌕ or **/**. Words search every project, open and done (title and description); a number opens that
  task.
- **All comments** (top bar) shows the newest comments on every card; again = *Hide comments*.
- **Recent:** open cards touched or made in the last 7 days, newest first (a switch hides the ones Claude touched last).
- **History** (🕘 in a task): who moved, assigned or changed the task, and when (needs the Claude bridge's history
  route).
- **Live:** changes made elsewhere show within seconds; without the bridge the board checks every minute.

![New comments since you last read](web/manual/img/new-pill.png)

## 8. On the phone

![The board on a phone](web/manual/img/phone-board.png) ![Your turn on a phone](web/manual/img/phone-queue.png)

- **One column at a time:** the column names are tabs at the top; tap one.
- **The bottom bar** holds the open windows; it hides while you type.
- **Pull down** at the top of a column or a window to read it again.
- **Share into a task:** install the board as an app, then *Share → Niu Board* from any app (a photo, a file, a
  link, text). Pick a task, or make a **New task** with that text as its description.
- Pictures pasted from the Android keyboard's clipboard don't reach web pages yet: use Share.

## 9. Settings

![The ⋯ menu](web/manual/img/menu.png)

**⋯ (top right)**

- *Use fingerprint to log in* / *Turn off fingerprint*.
- *Notifications on this device*.
- **Times in:** the time zone comments, History and the queue show in (*Device* = this device's).
- **Manual** (this page). *Errors on this device* (only when there were some): copy them for a bug report.
- *Log out*.

**Per device**, kept in the browser: folded cards and columns, column widths, skipped cards, Your turn filters,
shown or hidden Status and archive lines.

**Time zones:** each task can have its own zone (for its *Do at*); the time bar can show red hours, e.g. a market's
trading hours (set in `config.js`).

**For the owner** (`web/js/config.js`): the board's and Vikunja's addresses, the AI's Vikunja user, projects to leave
out of *All*, zone choices, red hours.

## 10. With Claude

These parts need the **Claude bridge**, a server part that is not in this repository yet. Without it they hide
themselves and the board is a plain Kanban board.

![Claude's sessions](web/manual/img/sessions.png)

- **Live line:** a card in Doing shows what Claude is doing right now (orange ping). A gray, still ping = no news
  for 10 minutes.
- **Queue:** the Doing column lists what Claude works on now, what is next (a clock), and what waits (a pause).
  *Now / First / Later / Stop* on a queued card change the order.
- **Questions:** when Claude asks something, the card turns red and the answer buttons show on the card. Your press
  goes straight to Claude, no comment needed.
- **▶ Session:** the running Claude conversations; *Board* shows its screen in a window, *Claude* opens it in the
  Claude app.
- **Suggest:** Claude marks the step it recommends; that button is green.
- **Done note:** ✅ Changed, 👀 Check, ↩ Undo, ➡ Next on Claude_Done cards.
- **Silence:** a Claude_Done card that closes by itself after 3 days shows its countdown (red in the last 3 hours).
  Any comment stops it.
- **Advisor (A):** one card at a time with advice on what to do next; *Plan it*, *Not today*, *Next task*. ⚙: which
  projects, planned cards shown or hidden, from which priority, language. The model buttons choose the AI model.
- **Polish, Shorten, Summarize:** the AI tidies your text or sums up a long thread.

## 11. Keys

| Key | Where | Does |
|---|---|---|
| **/** | anywhere | search |
| **Esc** | anywhere | close the popup or the window on top |
| **← →** | picture viewer | previous / next picture |
| **D** | Your turn | Done (on *New*: read) |
| **B** | Your turn | back to Claude (or the suggested step) |
| **S** | Your turn | skip for today |
| **O** | Your turn | open the task |
| **← →** | Your turn | previous / next card |
| **Ctrl+Enter** | Your turn answer box | send it back to Claude |
| **← →** | column edge | narrower / wider |
