// The board's settings (#710): the one file an owner edits. Everything else in js/ is the same for every board.
// The board is served on the same address as Vikunja (its API at /api/v1), so both addresses default to this page's.
export const BOARD_URL = location.origin;                 // the board's own address: a "#123" typed in a comment links there
export const VIKUNJA = location.origin;                   // Vikunja's own pages ("Open in Vikunja") and its attachment links
export const CLAUDE_ID = 0, CLAUDE_LOGIN = 'claude';      // the AI's Vikunja user (login); the id is looked up at start
export const AI_LOGINS = [CLAUDE_LOGIN];                  // whose comments carry done notes, "▶ Suggest" and "Your step"
export const ALL_HIDE = [];                               // project ids left out of the All tab and the search
export const DOC_DIRS = {};                               // project id -> its folder for the /docs route (optional server part)
export const HOME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;   // the zone the Advisor's "plan it for" times are in
export const ZONE_PICKS = [['Europe/London', 'London'], ['Europe/Berlin', 'Berlin'], ['Europe/Warsaw', 'Warsaw'], ['America/New_York', 'New York'], ['Asia/Ho_Chi_Minh', 'Hanoi']];
export const MAKE_COLUMNS = true;                         // a project with none of the Claude columns (Claude_Plan, Claude_Do, Claude_Done) gets them at start
// Red hours on the time bar, e.g. a market's trading hours (minutes of the day, days 1-5 = Monday-Friday):
// [{ name: 'NYSE', zone: 'America/New_York', from: 570, to: 960, days: [1, 2, 3, 4, 5] }]
export const RED = [];
