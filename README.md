# herdr-dock

A configurable dock layout for [Herdr](https://herdr.app): a top bar, a left panel, and optional right and
bottom regions around your main pane. Its main mods (it also ships dock-header, dock-footer and the Dock layout
dialog, dock-config):

- **dock-core**: the left-panel toggle at the start of the tab bar. It cycles the left panel between expanded,
  icons and hidden, keeps the right panel in line with this PC's state, and rewrites the layout when
  `config/dock.json` changes.
- **dock-tabs**: the tab bar, a copy of Herdr's `tabs` with Herdr's Files/Changes buttons replaced by the
  right-panel button (right beside "+").
- **dock-rail**: the icon rail on the far right, one icon per right-region mod.
- **dock-spaces**: your spaces. Click one to select it. Each space's agents sit under it, by name: a Claude agent by its
  session name, an Antigravity (agy) agent by its conversation title (noted by herdr-dock's agy status line in
  `~/.gemini/antigravity-cli/herdr-dock-terminals/`, so after its first update; a renamed conversation shows at once),
  else a pane or tab you named, else the program. Hover an agent for **Copy**: a Claude agent's
  session name (what other sessions message it by), or for any other agent on this computer its address (`t7`, what
  `hc send` takes).
- **dock-agents**: your agents. Click one to focus it. Each local Claude agent shows its context as "NN% used"
  (dimmed when the reading is older than 2 minutes).
- **dock-quotas**: usage limits grouped by provider, each under its icon: Claude and Codex 5-hour and weekly windows
  as "% used", with reset time, age, and a stale mark. A provider with nothing recorded is left out.
- **dock-git**: Git projects, your repos and worktrees with git status and a CI pipeline badge (see
  [Git projects and Pipelines](#git-projects-and-pipelines)).
- **dock-pipelines**: Pipelines, the selected worktree's pipeline: stages, failed jobs, Retry.
- **dock-notifications**: Notifications, the history of every toast (see [Notifications](#notifications)).
- **dock-where, dock-attention, dock-warnings, dock-system**: the bottom bar (see [Bottom bar](#bottom-bar)).

Only `config/dock.json` is meant to be synced between machines. Per-PC edits live in
`~/.config/herdr-app/herdr-dock/local.json`, never in git. The generated `layouts/herdr-dock.json` is never committed.

## Install

**With an agent:** tell your agent "clone forkadam/herdr-dock and follow INSTALL.md". It checks the
prerequisites, clones, deploys, and asks before touching your status line or installing `gh`/`glab`.

**By hand:** requires Node 22 or newer and the `herdr-app` CLI on your PATH. Git projects also needs git 2.31 or newer (it uses
`git rev-parse --path-format=absolute`), and `glab`/`gh` for CI badges (see Git projects and Pipelines).

```
gh repo clone forkadam/herdr-dock <dir>
cd <dir>
npm ci
npm run deploy
```

`npm run deploy` builds the `dock-*` mods, installs them into the Herdr app home, writes
`layouts/herdr-dock.json`, adds a `layout:herdr-dock` keys section (Ctrl+Alt+B runs `dock-core.cycle`, Ctrl+Alt+N runs `dock-core.right`, Ctrl+Alt+, runs `dock-core.config`, Ctrl+Alt+P runs `dock-core.page`), and runs
`herdr-app check` on each mod. It exits non-zero if any check fails. Run `npm test` for the unit tests.

- **App home.** Deploy writes to `~/.config/herdr-app`, or to `$HERDR_APP_HOME` when that is set. Pass
  `--app-home <dir>` to pick another one: `node scripts/deploy.mjs --app-home <dir>`. Add `--dry-run` to list what
  it would do without writing anything.
- **A key binding is skipped** (deploy still succeeds and says why) when `ctrl-alt-b` or `ctrl-alt-,` in `layout:herdr-dock` is
  already bound to something else, or when `keys.json` doesn't exist yet. Herdr writes `keys.json` on its first
  start: start Herdr once, then re-run `npm run deploy`.
- **Editing keys.json.** On upgrade, Herdr refreshes a `keys.json` you have never touched with its current default
  shortcuts. Any edit, including the section deploy adds, makes the file yours: new default shortcuts from later
  Herdr releases then have to be added by hand.
- **source.json.** Deploy writes `mods/dock-core/source.json`, which points dock-core at this repo's
  `config/dock.json` (and records this computer's hostname as a fallback, and the commit it deployed). If you move or
  re-clone the repo, re-run `npm run deploy`.

### Install the Herdr way

Instead of cloning, Herdr's own sharing convention installs the built `app/` folder: the layout, the `dock-*`
mods and the keys, with no repo, `npm` or deploy step. Tell your agent:

```
Read ~/.config/herdr-app/AGENTS.md, then add this layout: https://github.com/forkadam/herdr-dock/tree/main/app
```

- **Needs `gh` logged in and set up for git** while the repo is private (`gh auth status`, then `gh auth setup-git`).
- **One install per machine.** If a `dock-*` mod or `layouts/herdr-dock.json` already exists, the agent stops and
  asks; a clone install updates with `npm run update`.
- **Diagram hints.** Set up for you: the install runs `mods/dock-render/herdr-hints-setup.mjs` (the two Claude Code
  hooks described under Render), and if it didn't, Render shows "Diagram hints for Claude aren't set up" with a
  **Set up** button; its **×** hides the row for good.
- **Status line.** Set up for you: the install runs `mods/dock-quotas/herdr-statusline-setup.mjs`, and if it
  didn't, Quotas says "Claude: status line not set up" with a **Set up** button. See "Where the quota and context
  numbers come from".
- **Updates.** The Updates strip in the Dock layout dialog compares the installed `VERSION.json` with the published
  one, read at the branch's live commit (`git ls-remote`), so a check right after a push sees it (never GitHub's
  5-minute cached copy of the branch). **Update** opens a tab running `mods/dock-core/update-app.mjs`: it clones the repo into a temp folder,
  checks every mod, swaps the mods in, rolls back if anything fails, and reports. Your layout, your `keys.json`
  bindings and `local.json` are untouched; missing keys are added.

## Updating

The top of the Dock layout dialog has an **Updates strip**:

- `herdr-dock <sha> · up to date · checked 2h ago` with **Check now**.
- `● Update available · 3 new commits (latest: "<subject>")` with **Update**.
- `● Not deployed yet · <deployed sha> → <repo sha>` with **Update**: the repo is ahead of what was last deployed
  (an update whose `npm ci` or deploy failed after the pull, or a pull by hand). Update installs and deploys it.
- `Updating… see the "Update herdr-dock" tab`, then `✓ Updated to <sha> · 3 commits`.
- `Can't update: <reason>`, where the reason is `local changes in the repo` (only when there is something to
  update), `on branch <name>`, `detached HEAD`, or `N local commits`.
- `Can't check: <git's first line>` when the fetch failed.
- `Update failed: <reason>` when `npm run update` failed (its reason names the step, for example
  `deploy failed after pulling 3 commits: …`), or `Update failed: no result…` when no result came within 10 minutes.

How it works:

- **Automatic check.** dock-core checks GitHub's `main` when it starts and every 6 hours. When there are new
  commits it posts one notification, "herdr-dock update available · 3 new commits", once per new upstream commit.
  Click it to open the Dock layout dialog. **Check now** runs the same check right away.
- **Update** opens an "Update herdr-dock" tab running `npm run update` in the repo. The script refuses with local
  changes or when the repo isn't on `main`, runs `git pull --ff-only`, runs `npm ci` only if
  `package.json` or `package-lock.json` changed since the last deploy (or `node_modules` is missing), deploys, and
  reports back: the strip and a notification show the result. Deploy records the commit it installed in
  `mods/dock-core/source.json`; when nothing new was pulled but that commit isn't the repo's, the script still
  installs and deploys, so a failed step is retried by the next run instead of reported as up to date. If the tab is closed mid-run, the strip shows "Update failed: no result…" after 10 minutes.
- **From any terminal.** `npm run update` works the same outside Herdr, for you or an agent.
- Git uses whatever credentials it already has on that PC (the `gh` credential helper, or Git Credential Manager).

## Switching layouts

```
herdr-app do layout.switch '{"name":"herdr-dock"}'
herdr-app do layout.switch '{"name":"main"}'
```

In Windows PowerShell 5.1 the inner quotes need escaping:

```powershell
herdr-app do layout.switch '{\"name\":\"herdr-dock\"}'
```

Or press Ctrl+Shift+L and pick the layout.

The keys section applies while the `herdr-dock` layout is active, so Ctrl+Alt+B works even when the left panel is
hidden.

## The right panel and rail

The right panel shows one right-region mod at a time. The rail on the far right has one icon per right mod, in
config order (it scrolls when there are many):

- Click an icon to show that mod in the panel. Click the icon of the mod that's showing to hide the panel.
- The button right beside "+" in the tab bar, or Ctrl+Alt+N (`dock-core.right`), shows or hides the panel.
- Pipelines, Files and Changes are ordinary right mods (the default right region has all three). Add or remove them, and any
  other mod, in the Dock layout dialog.
- Files and Changes are herdr-dock's own copies (`dock-files`, `dock-changes`) of Herdr's panels. They follow
  the last thing you did: selecting a repo or worktree in Git projects shows that worktree (even with no terminal
  open there, and on another machine); moving to a terminal in another folder shows that terminal's repo again.
  Herdr's own `files` and `changes` always follow the focused terminal.
- Changes says what it follows under its title: the repo folder and branch (`detached` off a branch). Two views:
  - **Uncommitted**: what isn't committed yet, as Herdr's panel shows. It empties when an agent commits as it goes.
  - **Branch**: everything on this branch that isn't on the default branch yet, committed or not, plus new files,
    each diffed against where the branch left the default branch. The line under the title adds `vs <default branch>`.
    The default branch is the one `origin/HEAD` names (without `origin/HEAD`, local `main`, then `master`). When
    both the local branch and `origin/<name>` exist, it compares with whichever this branch left last: so work
    merged into local `main` but not pushed isn't shown again, and a local `main` behind `origin/main` (fetched,
    not fast-forwarded) doesn't make teammates' work look like this branch's.
    On the default branch itself there's nothing to compare, and the panel says so.

  The view is remembered. The Commit box commits the uncommitted changes in either view.
- Icons: Files and Changes use Herdr's own, `dock-*` mods their manifest icon, other mods `mods/<id>/icon.svg`
  when it exists, else the first letter of their name. Hover for the name.
- Whether the panel is shown and which mod it shows are remembered per PC in Herdr's own state
  (`dock.right.shown`, `dock.right.active`). They are never written to `config/dock.json`, and a config save,
  a deploy or a restart keeps them. A mod you add to the right region while Herdr
  is running in this layout (for example from the Dock layout dialog) opens in the panel.
- The config's `right.hidden` (the dialog's right "shown" switch) is the default. Changing it applies once, the
  same way `left.mode` does.
- With no right mods there is no panel and no rail.

## Dock pages

For features bigger than a panel: a **page** fills the work area, in place of the terminal. One page shows at a
time, for the whole window (not per space or tab), so a page is never open twice.

- **The Pages bar** (`dock-pages`, a 52 px left-panel feature, after cockpit's app bar): one row of icons on a
  raised strip, the Terminal first, then each page in config order, each with a count badge in its corner (red when
  something needs you, amber for a warning). The one shown sits on a raised tile; hover for its name. Click a page to
  show it; click it again, or the Terminal, to go back. In the left panel's icon mode it is a column of icons.
- **Ctrl+Alt+P** (`dock-core.page`) cycles: the terminal, each page in turn, the terminal again.
  `herdr-app do dock-core.terminals` goes straight back.
- Clicking any tab, space, agent or worktree, or focus moving to another tab (a key, a new tab), brings the
  terminal back. While a page shows, the tab bar's tabs are dimmed.
- Pages are ordinary mods placed in the `pages` region. The layout keeps every page mounted while hidden, so
  switching is instant and a page keeps its scroll and state. The page shown is remembered per PC
  (`dock.page.active`), never in the config.
- **Overview** (`dock-overview`) is the first page: every agent in every space, grouped by status (needs you
  first), as cards; click one to go to it. Its Pages badge counts the agents that need you. Under the counts, the
  **Quota report**: Claude and Codex in a line each (their windows' %), and Antigravity's estimated Google Cloud
  spend for a month (‹ › steps between months; the last 13 are kept): the month's spend against your monthly limit
  with its bar and "on pace for" the month-end amount, a column per day stacked by model (hover for the day's $ per
  model and its tokens; a dot marks a day with tokens but no $; click one for that day), and a pie with a legend of each model's $ and % for the month or, with **Day**, the
  day. Under them, **Tokens**: the same month or day's Antigravity tokens on both plans, split in / cached / out,
  with a row per model and plan (Google Cloud or subscription). Click the limit (or "Set a monthly limit") to type it; it is saved as `monthlyBudgetUsd` in
  `<app home>/herdr-dock/antigravity.json`, which the Quotas month row uses too. A toast warns once a month at 80%
  and again at 100% of it (remembered in `herdr-dock/agy-budget-alerts.json`; a new limit starts them again).
- **Notes** (`dock-notes`) keeps quick notes and a to-do list as Markdown files in a folder you pick, for you and
  your agents. Its Pages badge is the number of open to-dos. See [Notes page](#notes-page).
- **Kubernetes** (`dock-k8s`) shows a cluster's pods, deployments, events, pod logs, ConfigMaps and Secrets through `kubectl`, restarts a pod or a deployment and changes one ConfigMap or Secret value when you confirm it, with a
  row's detail beside them. Its Pages badge counts the pods that need a look. See [Kubernetes page](#kubernetes-page).
- A page mod gets `props().dockRegion === "pages"`. It may show a badge in the Pages bar by setting the shared key
  `dock.page.badge.<its mod id>` (a number, a short string, or `{ "count": 3, "tone": "bad" | "warn" | "info" }`), and can call `showTerminal()` (`src/mods/_page.js`)
  to hand the work area back.
- Add or remove pages in the Dock layout dialog (Pages section). Placing the first page also adds the Pages bar to
  the left panel. With no pages the layout is exactly as before.

## Jira page

`dock-jira` is a dock page for a self-hosted Jira (Server / Data Center): your issues in tabs, each a list or a
board, a daily brief and your team's sprint board on **Today**, an issue's detail beside them, quick actions,
**Start work** and **Finish** (each with the message of the issue's flow).

- **Add it** on a PC in the Dock layout dialog (Pages section). It isn't in the shared config: it is company-specific.
- **Connect**: the page asks for Jira's address and a **personal access token** (Jira → Profile → Personal Access
  Tokens; Jira 8.14 or later). If you use the mcp-atlassian MCP, its `JIRA_URL` and `JIRA_PERSONAL_TOKEN` are the
  two values. Paste any Jira link as the address: the page keeps only the base (a context path like `/jira` stays).
- **Where things live** (per PC, never in git or the shared config):
  - `<app home>/herdr-dock/jira-work.json`: address, connection, CA file, Start-work message, extra filters, your
    own tabs (`views`), the Scrum board (`board`, its id), the brief's `highPriorities`, `briefBugs` and
    `checkTask` (below), the `actions` rules for Start work and Finish, and `projects`, the folder each Jira project's
    tickets open in (both below).
  - `<app home>/herdr-dock/secrets/jira-work.token` and `jira-work.curlrc`: the token. The folder is made private
    (700) before the token is written, the files 600 after every write; on Windows your profile folder is private.
    The curl copy is re-made from the token file whenever they differ. **Disconnect** empties both.
  - `jira-work.body`, in the same folder: with the curl connection, a request's body (a comment) while it runs,
    emptied afterwards, so its text is never on curl's command line.
- **Connection**: *Herdr (fetch)* by default, or *curl*. Herdr's fetch reports any failure to connect the same way,
  so if the page says it can't reach Jira but Jira opens in your browser, the certificate is the likely cause:
  **Switch to curl**, which uses this computer's certificates (and a company CA file if you give one). The token
  reaches curl only through the private `-K` file, never on its command line.
- **Settings tab**: the last tab in the row (the gear in the header opens the same view). Its sections, listed on the
  left, are **Connection** (address, token, Herdr fetch or curl, CA file, Disconnect), **General** (Start work
  message with a preview, Scrum board, high priorities, the brief's bugs search, check message, extra filters for
  All), **Tabs** (your own tabs and the built-in ones: name, JQL with a Test button that counts what it finds, group,
  coloured buttons, severity levels), **Start/Finish** (the action rules, in order: ▲ ▼ move one) and **Projects**
  (a project key and the folder its tickets open in).
  - **One Save and one Revert** cover every section. The tab reads `Settings •` while there are unsaved changes.
    Save is off while a field has a problem (it is shown under the field), and a save keeps the keys the form
    doesn't know. The token is saved only to its private file, never into `jira-work.json`.
  - **The file changed on disk** while you have unsaved changes: a bar says so, with **Load file** (drop your changes)
    and **Keep editing**. Saving over a changed file is refused until you load it.
  - **Edit as JSON**, on a tab, its severity block or a rule, opens that one block's JSON to edit as
    text; **Apply** puts it back in the form, **Cancel** closes it. Save waits while a block's box is open.
  - **A broken file** (not valid JSON) is shown with its error and its text in a box on the Settings tab: fix it
    there and Save. The other fields are read-only until it parses; the token can still be changed.
  - **Editing the file by hand still works**: the page reads `jira-work.json` again when it changes, and everything
    Settings shows can be written there too.
- **Tabs** under the header, each with its count: **Today** (the brief, and your sprint board when a Scrum board is
  set; its count is the brief's unread items), your own tabs (`views` in the settings file, in their order), then
  **Mine** (assigned to you, unresolved) and **All** (everything assigned to you, resolved too: the place to find an
  old ticket). Each tab keeps its own search text, rows and open issue while Herdr runs, so switching back finds it
  as you left it; the shown tab, and each tab's List / Board choice, are remembered per PC. The shown tab refreshes as
  below; the others' counts every 10 minutes (one count-only search each). A tab whose search Jira rejects shows `!`
  and says why, while the other tabs carry on.
- **The brief**, at the top of Today: what's new or changed for you since the current sprint started (the last 14
  days without a Scrum board). Each row is the issue's key, summary, why it's there and when; a click opens the issue
  beside the brief.
  - **Changed**: description edits by someone other than you on your unresolved issues and on the parents of your
    sub-tasks (a story whose spec moved under your FE/BE sub-tasks).
  - **New in sprint** (with a Scrum board): your issues in the current sprint that became yours in it after it
    started: added to the sprint (a carry-over from the sprint before doesn't count), created in it, or assigned to
    you.
  - **High-priority bugs**: every bug `briefBugs` finds at a priority in `highPriorities`, unread ones first and
    marked **new**. A bug that leaves the list (fixed, reprioritised, reassigned) is new again if it comes back.
  - **Read marks** are kept per PC. Opening an issue (from the brief, the board or any tab) reads its New-in-sprint
    and bug items. A Changed item is read only by **Mark read** (in its detail) or **Mark all read** (on the brief):
    opening it doesn't, so it doesn't vanish between reading the change and checking it against your work. Read
    Changed and New-in-sprint items drop off; a newer edit makes a Changed item unread again.
  - **What changed**: a Changed item's detail opens with the description's line diff (added and removed lines
    marked, long unchanged stretches folded: click to show all), from before the first unread edit to after the
    last, so 8 edits read as one change; who edited and when; **Mark read**, **Open in browser** and **Check against
    my work**. The diff stays as it was while the issue is open, whatever a refresh brings.
  - **Check against my work** opens a Claude tab named `<key> check`, as Start work does, with a first message from
    `checkTask`. Placeholders: `{key} {summary} {when}` (the span of the edits) and `{mine}` (your sub-tasks under
    that issue when it is their parent, else the issue itself). The message never carries the description's text:
    Claude reads the change itself with your Jira tools. The default:
    `The description of {key} ({summary}) changed {when}. Read the change with your Jira tools and check it against my work on {mine} in this repo.`
  - **Recent changes**, on any issue's detail: the description edits by others since the brief's start, each as a
    diff, read or not (asked when you open it).
  - **Settings**: `highPriorities` (Settings → High priorities, or the file: your Jira's names for urgent
    priorities; default `["Highest", "High"]`), `briefBugs` (the bugs JQL, narrowed with
    `AND priority in (<highPriorities>)`; default
    `issuetype = Bug AND assignee = currentUser() AND resolution = Unresolved`) and `checkTask`, in
    `jira-work.json`. For example:

    ```json
    "highPriorities": ["P0", "P1"],
    "briefBugs": "issuetype = Bug AND status in (Open, \"In Progress\") AND assignee = currentUser()",
    "checkTask": "/review-spec-change {key}: changed {when}; my work is {mine}"
    ```

  - **Requests**: each refresh of Today asks one search for your changed issues and one per 50 parents (these read
    only when each issue was last updated), and one for the bugs (the sprint's search, already made for the board,
    also brings what New in sprint reads). The history Changed reads is fetched apart, one search per 50 issues that
    are new to the window or were updated since their history was fetched, so most refreshes fetch none. Your
    sub-tasks' parents are read once an hour with the board's columns, or when you press refresh.
- **Today**'s board, under the brief, is your Scrum board's current sprint, laid out like the board in Jira
  Software: the board's own columns (each holding the statuses the board maps to it) sharing the width, and one lane
  per parent story (its key, status and summary; click it to fold the lane), then **Other issues**. It lists the
  sprint's issues assigned to you, done ones too, as Jira's board does (an issue in a status the board has no column
  for isn't shown, as there either). The current sprint is the board's active sprint holding most of your issues (a
  tie: the one that started first); its name, dates and days left head the board. Today has no search box and no
  List / Board switch.
  - **Scrum board** (Settings): type part of the board's name and pick it from Jira's scrum boards; the page keeps its
    id as `board` in `jira-work.json` (you can also write `"board": <id>` there). **No board** removes it: Today is
    then the brief alone.
  - **The sprint menu** (the sprint's name): its series, the sprints whose name differs only by its number
    (`Sprint 41`, `Sprint 42`, …), newest first: the next one, the active one and the last 5 closed. The closed ones
    load when the menu opens: until they have, it lists the others and says "Loading older sprints…" (or "Couldn't
    load older sprints"; opening it again tries again). A sprint named without a number lists the sprints holding your
    issues instead. Picking one shows it until Herdr restarts. With no active sprint Today says so, and the menu
    offers the series of the sprint that ended last.
  - **Drag a card** to another column: a column lights up when the issue's workflow reaches any status it holds. A
    drop there runs that move, asks which when several lead there (and for a Resolution when the step needs one), and
    on a dimmed column says, in that column, where the issue can go. A drop on the card's own column does nothing.
  - **Requests**: each refresh asks for the shown sprint's issues; the board's columns, statuses and its active and
    future sprints (and how many of yours each active sprint holds) once an hour, or when you press refresh. The
    closed sprints are read apart: when the sprint menu first opens after each of those reads, or right away when no
    sprint is active. Requests still go one at a time, so a refresh waits for a read of them that is running.
- **Your own tabs**: `views` in `jira-work.json`, each `{ "id", "name", "jql", "group"?, "buttons"?, "severity"? }`. The
  id is lower-case letters, digits and dashes, starting with a letter; `"group": "type"` lists the tab's issues by issue
  type first, then by To do / In progress / Done (`"group": "severity"`: by severity, below; `"group": "none"`: no sections at all, even when the tab has a
  `severity` block, so its chips and attention count stay). A view with the id `mine`
  or `all` replaces that tab's name and search.
  `"buttons": [{ "label", "task", "color"? }]` puts buttons in that tab's header, right of the search box (never on
  Today): several are allowed, the first two sit in the header and the rest under a "…" menu. `color` is red, orange,
  yellow, green, blue, purple, gray or `#rrggbb`; without one the button takes the theme's accent, and a colour that
  is none of these is skipped (Settings says so) while the button stays. Clicking a button opens a Claude tab named
  after the label whose first message is the `task` (a typed `\n` is a line break, as in the Start-work message), then
  shows the terminal. It makes no Jira request. Hover it to see the message it sends. A button without a label or a
  task is skipped (Settings says so) and the tab stays. The older `"button": { "label", "task" }` still works, as a
  list of one (`buttons` wins when a tab has both). For example:

  ```json
  "views": [
    { "id": "sec", "name": "Security", "group": "type",
      "jql": "project = SEC AND assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC",
      "buttons": [{ "label": "Triage all", "task": "/triage", "color": "red" }] },
    { "id": "bugs", "name": "Bugs",
      "jql": "issuetype = Bug AND assignee = currentUser() AND resolution = Unresolved ORDER BY priority DESC" }
  ]
  ```

  `"severity"` rates a tab's tickets by one of their Jira fields: `field` is the field's id (a custom field's
  `customfield_NNNNN`, or a built-in one such as `priority`), `levels` its values worst first, each
  `{ "values", "label", "color", "attention"? }`, and `unrated` names the rest (default "No severity"). A ticket's
  level is the first whose `values` holds the field's value (ignoring case, as Jira does). In that tab each row and
  board card shows its level's `label` as a small chip before the key, in the level's `color` (`red`, `orange`,
  `yellow`, `green`, `blue`, `purple`, `gray`, or `#rrggbb`); a ticket whose field is empty, or holds a value no level
  lists, has no chip. A view with `severity` and no `group` is grouped by severity (`"group": "severity"` says so):
  one section per level in the order given, titled `<label> · <values>`, then the unrated tickets, each split To do /
  In progress / Done; empty levels aren't shown. A level with `"attention": true` needs attention now: its open
  tickets (not in Jira's Done category) are listed first, in a box titled **Needs attention now** with a red border,
  split To do / In progress (its done ones stay in the level's section below). With none open, one quiet line says
  "Nothing needs attention now" when that is sure (nothing typed in the search box, and every row loaded or the count
  below at 0); with a search typed, "N need attention now (not in this search)". When the tab lists only its first
  rows and some of those tickets are past them (with nothing typed in the search box), the box ends with "N more not
  loaded" and Load more. While any are open, the tab's count is red, whatever is typed in its search box; hover it for
  how many. That number takes one more count-only search with each of the tab's counts, and a failed one leaves the
  count as it was; when Jira refuses that search (a value no option has, a wrong field id), the box's place says
  "Couldn't check what needs attention" with Jira's reason. `"group": "type"` keeps the type sections and adds the
  chips and the red count, without the box. A malformed block (no field, no levels, a level without values or a label,
  an unknown colour) is skipped with a line in Settings and the tab works without it. For example:

  ```json
  { "id": "triage", "name": "Triage",
    "jql": "project = SEC AND resolution = Unresolved ORDER BY updated DESC",
    "severity": {
      "field": "customfield_10001",
      "levels": [
        { "values": ["High"], "label": "S1", "color": "red", "attention": true },
        { "values": ["Medium"], "label": "S2", "color": "orange" },
        { "values": ["Low"], "label": "S3", "color": "gray" }
      ],
      "unrated": "Not rated yet"
    } }
  ```

  The page reads the file again when it changes (within 30 seconds, no restart), and Settings shows where it is and
  any entry it skipped, and why.
- **Filters** (on the All tab): All my issues (the default), Assigned to me, Reported by me, Recently viewed (Jira's
  `issueHistory()`), then your Jira favourite filters, then any listed under `filters` (`[{ "name", "jql" }]`) in the
  settings file. The search box narrows the tab's search (Enter). The choice is remembered per PC.
- **List** groups by To do / In progress / Done; **Board** has one column per status of the workflows of the projects
  on it (asked once per project, `GET /project/{key}/statuses`), empty ones too, in Jira's own order. The columns
  share the width; past 240px each, the board scrolls sideways.
- **Drag a card** on the board to move it. When the drag starts the page asks Jira which moves that issue has (its
  workflow, for you, right now): those columns light up, the rest dim, and a status you can reach that has no column
  yet appears as an empty one. Drop on a lit column to move it; when several moves lead there (say Resolve and
  Close into Done) a box in that column asks which, and a move whose step needs a value (a Resolution) asks for it
  there too, from Jira's allowed values. Dropping on a dimmed column says, in that column, where the issue can go.
  A moved card stays in its new column until you change the filter or search (a move to Done takes it out of an
  "unresolved" filter). A step that needs more than one picked value names what's missing and links to Jira.
  This is a board of the filter's statuses; your Jira sprint board is on Today.
- **Detail**: description (Jira markup shown as text), last 5 comments, links, Open in browser. **Actions**: the
  status pill lists the moves the workflow allows (a step that needs a Resolution asks for it; one that needs more
  names what's missing and links to Jira), Assign to me, and a one-line comment box (Enter or Send).
- **Start work** (detail button, or ▶ on a row) opens a tab named after the issue running Claude, with a first message
  from your template (or the message of the issue's flow: **Action rules**, below), in the ticket's folder (**Where
  Start work opens**, below), then shows the terminal.
  **The agent pill** beside Start work│▾ picks which agent that tab runs: Claude by default, or another agent Herdr
  finds installed. It counts for one launch (Start work, Start in…, Finish or a row's ▶), then it is Claude again.
  The first message is the same whichever agent runs it, so a message that names a Claude skill only works in Claude.
  Antigravity (`agy`) is started with `-i`, which it needs to take a first message.
  Placeholders: `{key} {summary} {url} {type} {status} {priority} {assignee} {description}`; type `\n` for a line
  break. For example `/init-ticket {key}` hands it to your own skill. Settings previews the message for the selected
  issue, and so does the ▶'s tooltip. **Mind `{description}`:** anyone who can edit the issue writes that text, and it becomes part of Claude's first message, so a hostile
  description could try to steer the agent. Use it only for issues from people you trust, or leave it out and let
  your skill fetch the issue.
- **Action rules** (`actions` in `jira-work.json`): a different Start work message, and a **Finish** button, for each
  flow of issues. `actions` is a list of rules, and **the first rule whose keys all match the issue wins**, so put
  the narrow rules first. A rule with no match keys matches every issue. The match keys, all optional:
  - `project`: the issue's project key (`SEC` for SEC-12);
  - `type`: the issue type's name (`Bug`);
  - `subtask`: `true` or `false`;
  - `parentType`: the issue type of the issue's parent (a sub-task's story or task), or a list of them: any one
    matches. An issue without a parent never matches a rule that has it.

  Names are Jira's own, matched exactly. A rule gives `start`, `finish` or both, with Start work's placeholders (and
  its `{description}` warning). **Start work** sends the matched rule's `start`; with no matching rule, or one
  without a `start`, it sends the Start-work message of Settings, as before. **Finish** is a button in the issue's
  detail, there only when the matched rule has a `finish`: it opens a tab named `<key> finish` running Claude, with
  that message, then shows the terminal (the command `finish`, below). The page changes nothing in Jira itself: the
  skill or prompt the message names does, and can ask you before each step. The matched rule is the first one even
  when it lacks a `finish`: a later rule is not looked at. For example:

  ```json
  "actions": [
    { "project": "SEC", "type": "Bug", "start": "/triage {key}", "finish": "/close-bug {key}" },
    { "project": "SEC", "start": "/triage {key}" },
    { "subtask": true, "parentType": ["Story", "Task"], "finish": "/write-report {key}" },
    { "type": "Bug", "finish": "/close-bug {key}" }
  ]
  ```

  Here a SEC bug starts with `/triage` and finishes with `/close-bug`; any other SEC issue starts with `/triage` and
  has no Finish; a sub-task of another project, under a story or task, keeps your Start-work message and finishes
  with `/write-report`; a bug of another project starts as usual and finishes with `/close-bug`. A rule that isn't
  an object, names a key with the wrong kind of value, or gives neither `start` nor `finish` is skipped, and
  Settings says which.
- **Where Start work opens**: in the ticket's repo. `projects` in `jira-work.json` maps a Jira project key to the
  folder its tickets' work starts in (`~` is your home folder), for a project whose tickets all live in one repo;
  leave out a project that spans several. For example `"projects": { "ABC": "~/code/app", "XYZ": "/srv/xyz" }`. An
  entry that isn't a folder path is skipped, and Settings says which. A ticket opens in, in this order:
  1. the folder **remembered** for that ticket (below);
  2. else its project's folder from `projects`;
  3. else the **picker**.

  A remembered or mapped folder that isn't a folder on this PC (any more) opens the picker instead: nothing is
  guessed. The tab opens in the space on this computer already working in that folder (the space's own folder is
  it, or one of its terminals is in it or below it; a space named after the folder first, then the shown space,
  else the first in the sidebar), and it
  is always started in the folder itself, so it lands in the repo even when the space's own folder is your home. With
  no such space, a new space is made on the folder, named after it. Then the terminal shows, as before. To learn your
  home folder and which folders exist, each Start, Finish or picker runs `node` once; if that fails, every folder
  counts as missing and the picker asks.
  - **The picker** (over the page, titled "Start ABC-12 in…") lists the folders your spaces on this computer are
    working in, one row each: the folder's last part, its path dimmed, and the spaces it's in (your home folder left
    out). The project's mapped folder, when it exists, comes first. Then **Here**, the focused terminal's folder (where
    Start work opened before), and **Other folder…**, the system's folder dialog (cancel it to come back to the
    picker). The ticket's remembered folder is preselected; for a sub-task with none, its parent's; else the mapped
    one; else Here. ↑ ↓ move, Enter or a click picks; Escape or a click outside closes it and starts nothing. When a
    plain Start had a folder it couldn't use, a dim line under the title says so ("~/code/app (ABC's folder) isn't on
    this PC", or "Couldn't check folders"). In a space on another machine, Here starts in that space, as before.
  - **Remember for this ticket** (a box in the picker, off by default): the folder picked becomes the ticket's, and its
    next Start work and Finish open there without asking. Remembered folders are per PC (`dock.jira.startIn`, the
    newest 300 tickets).
  - **Start in…**: the ▾ beside the detail's Start work (tooltip "Start in another folder…"; command `start-in`)
    always opens the picker, whatever is remembered or mapped. It is the way to start a mapped project's ticket in
    another repo, and to change a ticket's remembered folder: a pick with Remember ticked replaces it; without it the
    tab opens there once and the remembered folder stays.
  - **Finish** follows the same choice (remembered, else mapped, else the picker, titled "Finish ABC-12 in…"), with
    its tab named `<key> finish`. There is no Finish in…: Start in… with Remember sets where Finish opens too.
- **Refresh**: the shown tab every 2 minutes while the page shows, every 10 while hidden, and no sooner than 5
  minutes after a failure; Today's brief also every 10 minutes while another tab shows. A rejected token stops the
  polling (and clears the badge) until you press **Connect again** or **Try again**. The refresh button reconnects at
  once. A new address forgets the old site's issues.
- **The Pages badge** is the number of the brief's unread items (Today's count): warning-coloured while a
  high-priority bug is unread, and no badge when nothing is.
- **Keys**: `dock-jira.next|prev|close|list|board|refresh|settings|status|assign|comment|start|start-in|finish|agent` can be
  bound in `keys.json` (`close` closes the Start picker first, when it is open), and the tabs:
  `dock-jira.tab-next|tab-prev`, or `dock-jira.tab-<id>` for one tab (`tab-today`, `tab-mine`, `tab-all`,
  `tab-sec`). `list` and `board` set the shown tab's layout.
- **Developing without Jira**: `npm run mock:jira` starts a mock Jira at `http://127.0.0.1:8089` (token
  `mock-token`) with 40 issues, a workflow and favourite filters; changes are kept in memory. `--slow <ms>`,
  `--status 500` and `--token <other>` rehearse failures.

## Notes page

`dock-notes` is a dock page for things you want to pick up later: quick notes and a to-do list, kept as plain
Markdown files in a folder you choose, normally inside an Obsidian vault. You write them in the page; an agent writes
them when you say "put that in my notes" or "add a to-do: ...". Obsidian is optional: any folder works.

- **Add it** on a PC in the Dock layout dialog (Pages section), like Overview. It isn't in the shared config.
- **Three tabs**: **Notes**, **To-do** (each with a count) and **Settings**. With no folder chosen yet, Settings
  opens as "Set up Notes".
- **Settings** (one **Save** and one **Cancel**):
  - **Vault**: the vaults Obsidian knows on this PC (the one open in Obsidian is marked), or **Choose folder…**
    for any folder. With no Obsidian installed the list is simply absent.
  - **Notes folder** (default `Quick Notes`) and **To-do file** (default `Quick Notes/To-do.md`), both inside the
    vault; a missing notes folder is made on Save.
  - **New note name** (default `{date} {title}.md`): `{date}` is `YYYY-MM-DD`, `{title}` is what you typed, with
    characters a file name can't hold removed. A name that already exists gets ` 2`, ` 3`... It can't contain a
    folder (`/`, `\` or `..`).
  - **Agents**: whether the skill is installed, with **Set up** and **Remove** (see Agents below).
  - **Open notes.json** opens the settings file.
  - **Where it lives**: `<app home>/herdr-dock/notes.json`, per PC. It is never in `config/dock.json`. Keys the
    page doesn't know are kept on save, and editing the file by hand works: the page reads it again when it changes.
- **Notes tab**: the notes on the left, newest first, each with its title, when, and a tag (`me`, or
  `agent · <repo>`); the open note on the right.
  - **Capture**: type a title in the box at the top of the list and press Enter. The note is created and opens in
    the editor.
  - **Autosave**: about a second after you stop typing, and when you switch notes, tabs or pages, or close the page.
    There is no Save button; **Saving…** shows while it writes.
  - **Edit / Preview**: Edit is a Markdown editor; Preview renders it, with the header shown as one dim line.
  - **Changed in another app**: if the file changes on disk while you have unsaved typing, a bar keeps your text
    and offers **Use theirs** (load the file) or **Keep mine** (write yours over it). With no unsaved typing the
    note reloads silently. If the file was deleted or moved, the bar offers **Discard** or **Keep mine (save it
    again)**.
  - **Delete** asks once ("Move to the vault's .trash?"), then moves the note to `<vault>/.trash`, where Obsidian
    shows it in its own trash.
  - **Open in Obsidian** opens the note in Obsidian; it is hidden when no Obsidian vault list was found.
  - **1 MiB or more**: a note that big is read-only here ("Too large to edit here; Open in Obsidian") and is never
    written by the page.
  - **Read-only when the editor fails**: if the editor doesn't load a note's text, the note opens read-only ("This
    editor didn't load the note's text; opened read-only — Open in Obsidian") and is never written.
  - **Folder not found**: if the notes folder doesn't exist, the list says so and a **Settings** button goes to it.
  - What counts as a note: every `.md` file directly in the notes folder (not in subfolders), except the to-do file.
    A note with no header still shows, with no tag.
- **To-do tab**: one Markdown file of task lines.
  - **Add**: type in the box and press Enter. **Click a row** to tick or untick it.
  - Open items come first, in file order; done items follow, dimmed, until **Clear done** removes them from the
    file. Items an agent added show an **agent** tag (`#agent` at the end of the line, hidden from the text).
  - The page reads only the lines that look like `- [ ] ...` or `- [x] ...` and leaves every other line alone. If
    the file changed under a tick, add or Clear done, the page reads it again and applies the same change to the
    line with the same text.
  - The **Pages badge** is the number of open to-dos.
- **The note file**: `<notes folder>/2026-12-01 Short title.md`, with a header and then the body:

  ```markdown
  ---
  type: quick-note
  created: 2026-12-01T14:02
  source: agent
  repo: my-project
  branch: main
  tags: [quick-note]
  related_notes: []
  ---
  ```

  `source` is `me` or `agent`; `repo` and `branch` are only on agent notes, from the agent's working folder, and are
  left out outside a git repository. The title is the file name. `type` and `tags` let Obsidian search find every
  quick note; `related_notes` holds `[[wikilinks]]`.
- **Agents**: Settings → Agents → **Set up** writes a `dock-notes` skill for each of Claude Code, Codex and
  Antigravity found on the PC. It changes none of those tools' settings or allow rules. A `dock-notes` skill that
  isn't ours is left alone, and the Agents line says so. When Set up changes nothing (no tool found, or only
  skills that aren't ours), Settings shows what it printed. **Remove** deletes the skill only where it is ours. A deploy refreshes a skill that is already installed and never adds or removes one.
  The skill names a command, not the folder, so changing the folder in Settings needs no reinstall.
  - **The command**, `node "<app home>/mods/dock-notes/notes.mjs"`:
    - `add "<title>"` writes a new note, with the body on stdin, and prints its path. Always give it a body: a
      heredoc, a pipe, or `</dev/null` for none (in PowerShell, pipe a here-string, or `""` for none). Without one
      it waits for input.
    - `todo "<text>"` adds one `- [ ] <text> #agent` line at the end of the to-do file and never changes the other
      lines. The file is written only if it is still what was read (else it is read again first), so a box you
      just ticked is never undone, and it is replaced in one step (a new file renamed over it), so the page and
      Obsidian never see half of it.
    - `where` prints the notes folder and the to-do file.
  - **Exit codes**: `0` done, `1` wrong usage or another failure (the message says which), `2` Notes isn't set up
    (open the page, Settings), `3` the write was refused.
  - **A sandbox refusal** (the vault is outside the agent's working folder) exits `3`; the skill tells the agent to
    ask you to approve the command and run it again.
- **Live updates**: the page watches the notes folder, so a note or to-do written by an agent, or by Obsidian,
  appears without a refresh.

## Kubernetes page

`dock-k8s` is a dock page for looking at a Kubernetes cluster through `kubectl`: pods, deployments, events,
ConfigMaps and Secrets of one namespace, a pod's logs, a restart of a pod or a deployment when you confirm it, and an edit of one ConfigMap or Secret value that you review before it is written. It needs `kubectl` on the PC (or its path in the settings) and a kubeconfig that already works.

- **Add it** on a PC in the Dock layout dialog (Pages section), like Overview. It isn't in the shared config.
- **Tabs**: **Overview**, **Pods**, **Deployments**, **Events**, **ConfigMaps**, **Secrets** and **Settings**. With no cluster yet, Settings opens
  as "Set up Kubernetes".
  - **Overview**: pod counts by status (Running, Pending, Failed, Succeeded, Not ready, Crash looping; click one to
    open Pods filtered by it), one count of the deployments not at their desired replicas (click it to open Deployments), and the newest five Warning events of the last hour.
  - **Pods** (problems first), **Deployments** and **Events** (Warning first): a table each, with a search box
    (events search by their object). An empty list says why, also when the namespace isn't one the cluster lists.
    The Pods and Events tables show the columns that fit the page's width: on a narrow page (the browser open
    beside it) Pods drops NODE, OWNER, AGE, RESTARTS and READY in that order, and Events drops TYPE and COUNT.
    Events draws 300 rows at most and says how many there are; search narrows them.
  - **Pod detail**: a click on a pod opens a panel beside the table: its status and ready count (the table row's, so
    it follows every refresh), owner, node, IP, QoS, start time, conditions,
    each container (init and sidecar containers first, labelled so; image, state, reason, ready, restarts, the last
    termination's reason and exit code) and the pod's events. It loads on the click and on its ⟳, not on the refresh
    tick; a failed load shows in the panel, and so does a pod that has gone from the namespace since, with a button
    that opens the newest pod of the same owner (its replacement after a restart). Under the title the panel says
    "Loading…" while it loads and then how long ago it loaded. The panel is
    wider on a page where the whole pod table still fits beside it.
  - **Logs** (the pod panel's second tab): the last `logLines` lines of one container, newest at the bottom and in
    view, long lines wrapped. A button per container picks it (at first the first one that isn't ready, else the
    first main one); **Previous run** shows the run before the container's last restart. A container that hasn't
    started says so in one line with kubectl's reason (such as `ImagePullBackOff`); one with no previous run says so too. The text loads when the tab is first shown, on a container
    or Previous change and on the panel's ⟳, never on the refresh tick; it is cut to 256 KiB and 2000 characters a
    line, and stays in the page (never in a file or the shared state). **Follow in terminal** opens a Herdr terminal
    tab named `logs <pod>` running `kubectl logs -f` for that container.
  - **Shell** (on each running container in the pod's Detail): a terminal tab named `sh <pod>` running
    `kubectl exec -it` in that container, with bash when it has one, else sh (on Windows: sh).
  - **Restart pod** deletes the pod (`kubectl delete pod <name> --wait=false`) so its controller starts another; for
    a pod with no controller the button reads **Delete pod** and the confirm says it won't come back. **Restart
    deployment** (shown when the pod's ReplicaSet belongs to a Deployment, and on a deployment's own panel) runs
    `kubectl rollout restart`. Each opens a confirm in the panel that names the object, the namespace and the
    cluster; the call runs once, only from that confirm's button, and the panel then says how it went (no
    permission, already gone, or done; when the cluster didn't answer in time it says the restart may still have
    gone through). After one that went through, the panel loads again at once and for 20
    seconds the page refreshes every 2 seconds, panel included, so the old pod terminating and the new one starting
    show as they happen. Another pod, namespace, cluster or tab closes an open confirm, and so does a refresh that
    finds the object gone.
  - **Deployment detail**: a click on a deployment opens its panel: replicas, strategy, images, conditions, its pods
    (a click opens that pod on Pods), its events and **Restart deployment**. Beside it on a narrow page the table
    keeps NAME and READY.
  - **ConfigMaps** and **Secrets**: a table each (name, a Secret's type, the key names, age) with the search box.
    The lists ask `kubectl` for names and key names only (a go-template), so no value reaches the page; `kubectl`
    itself still receives the objects from the cluster. On a narrow page they drop AGE, TYPE and KEYS in that
    order; beside a panel on a narrow page they keep NAME.
  - **A very narrow page**: when the page's main area is under 520 px (a wide right panel open), a pod's,
    deployment's, ConfigMap's or Secret's panel takes the whole area and the list isn't drawn; **×** brings the
    list back, and `next` / `prev` still walk the rows.
  - **ConfigMap detail**: a click opens its panel: each key with its value as text. A long value shows
    its first 20 lines (within 2000 characters) until **Show all** (at most 2000 lines, a line cut at 2000
    characters); **Copy** always copies the whole value. A `binaryData` key shows its size.
  - **Secret detail**: a click opens its panel with the key names, every value hidden; opening it fetches no
    value. **Show** asks `kubectl` for that one key's value, decoded (`kubectl` receives the Secret; the page receives the
    one value), and draws it; **Hide** forgets it. **Copy** copies a shown value, or fetches a hidden one, copies it and keeps nothing.
    A shown value lives in the open panel only: it is never written to a file, the shared state or a message, and
    it is forgotten on Hide, ×, the panel's ⟳, another row, tab, namespace or cluster, when the secret goes from the list, and
    when the page is hidden. A value that isn't text says "binary value, not shown" and can't be copied. When a
    Secret call fails the panel says why in its own words, never `kubectl`'s output. No command (`herdr-app do`)
    shows or copies a value.
  - Both panels show **Created** and, under it, **Changed**: the newest write time the cluster records for the
    object (`metadata.managedFields`), so it moves on any write, a label or an annotation as much as a value. The
    line is left out when the cluster gives no write time. AGE in the tables stays the creation time.
  - **Editing one value**: each key of a ConfigMap or Secret has **Edit**, which opens an editor where the value
    was (a Secret's value and its version are fetched by one call, for that key). **Review** shows what would
    change: the key, the object, the namespace and the cluster, and the line diff. **Apply** writes it; **Back to
    editing** and **Cancel** don't. Nothing is written before Apply.
    - The write is `kubectl patch --type merge --patch-file <file>`: that one key, with the `resourceVersion` the
      value was read at. If the object changed on the cluster since then (any key of it), the cluster refuses the
      patch, nothing is written, and **Reload** reads the key again and keeps your typed text in the editor, so
      Review compares it with the new value. Reload is also offered after a write that failed or got no answer.
    - The patch goes to `kubectl` as a file, never on its command line:
      `<app home>/herdr-dock/secrets/k8s-apply-<time>-<n>.json`, in the private folder the Jira token uses (the
      folder `0700`, the file `0600`; on Windows the profile folder is private already). It exists while that one
      `kubectl` call runs and is deleted when it returns, whatever the answer; if the delete fails the page names
      the file. Files a crash left there are deleted when the page loads, once they are 10 minutes old (a younger one may belong to a write another window is running). If you close the panel or switch
      namespace while Apply is still running, how it went is shown under the header until you press **Dismiss**.
    - A Secret is written through `stringData`, so the page never encodes it. The typed text and the fetched value
      live in the open editor and in that file only: never in the shared state, a message or `kubectl`'s arguments.
      Review draws both in its diff. When a Secret write fails the panel says why in its own words.
    - An open edit stays while the page is hidden; Cancel, ×, another row, tab, namespace or cluster, and a saved
      change end it and empty the editor. **A Secret's editor left open is on screen when you come back.**
    - Not edited here: a key's name, adding or removing a key, `binaryData`, a value that isn't text, a value over
      256 KB, and a value whose line endings the editor would change on its own (the key says so when you press
      Edit).
- **One cluster at a time**, with one namespace shown. The header has a cluster menu and a namespace menu (the
  cluster's default namespace to start; the namespaces `kubectl` lists, or type one when the cluster forbids listing
  them; when listing fails otherwise, the default and the shown namespace, asked again on ⟳ and after the next
  refresh that goes through), the count of the list shown,
  **▲N**, how long ago the rows came, and ⟳ (refresh now). The last cluster, and the namespace last shown for each,
  are remembered per PC. Any cluster whose context or kubeconfig changes (Edit, or a hand edit), shown or not,
  starts again on its default namespace, and a removed cluster's namespace is forgotten once the removal is saved. A
  `k8s.json` that is missing or empty for a moment forgets nothing.
- **▲N** is the number of Warning events in the namespace whose last-seen time is within the last hour.
- **Refresh**: only while the page is shown, every `refreshSeconds`, one `kubectl` call after another, one refresh at
  a time (a tick during one does nothing). A reply for a cluster, namespace or tab no longer shown is dropped. When a
  refresh fails, the last rows stay, marked `stale · Ns ago`, with the error in one line under the header. When the
  tab's own list came and a later one failed (events on a cluster that forbids them), the rows aren't stale and the
  error names the list (`events: …`). After a signed-out error nothing is asked again, shown or hidden, until ⟳ or a
  cluster or namespace switch, so a kubeconfig's sign-in helper isn't started on every refresh.
- **The Pages badge**: the number of pods in the namespace that are not healthy, red if one has a failing status
  (CrashLoopBackOff, Error, Failed, OOMKilled, ImagePullBackOff, ErrImagePull or CreateContainerConfigError, also as
  `Init:…`), amber otherwise; none when there are none. While the page is hidden it is kept current by one pods-only
  call every 60 seconds (a check that fails clears it), unless `checkHidden` is off (then the badge is cleared when
  you leave the page).
- **Add cluster** (Settings → Clusters → **Add cluster…**), in three steps:
  1. **Pick a context**: from **your kubeconfig** (the contexts `kubectl` reads by default: `~/.kube/config`, or the
     files `$KUBECONFIG` names), or **Choose file…** for another kubeconfig, or type its path and **Use**. On macOS the
     file dialog hides `~/.kube` until Cmd+Shift+. is pressed. When `kubectl` can't list them (not found at the
     kubectl path, say), why shows in their place.
  2. In a chosen file, pick one of its contexts.
  3. Give the cluster a **name** (unique) and a **default namespace** (picked from the cluster's list, or typed when
     the context can't list namespaces), then **Add cluster**. **Save** writes it to `k8s.json`.
  - `kubeconfig: ""` means kubectl's default: the `KUBECONFIG` environment variable, else `~/.kube/config`. A path
    makes every call use `--kubeconfig <path>`.
- **The page never changes kubectl's state.** Every call to a cluster carries `--context` and `--request-timeout`, so
  another terminal's current context is untouched; listing contexts (`config get-contexts`) isn't tied to a context
  and uses a call timeout instead. It never runs `config use-context` or any `config set-*`, and never
  writes a kubeconfig. Its only writes to a cluster are the two restarts above, each behind its confirm, and the one-key patch behind its Review; everything
  else reads (`get`, `logs`, `config get-contexts` and the like). A terminal tab it opens carries the same
  `--kubeconfig` and `--context`.
- **Settings** (one **Save** and one **Revert**; **Open k8s.json** opens the file):
  - **Clusters**: each with its context, namespace and kubeconfig, **Edit** and **Remove**. **Edit** opens the Add
    box on that cluster's name and default namespace (**Change context…** goes back to picking a kubeconfig and
    context); **Done** puts it back in the same place with the same id, and **Save** writes it. A name already used
    by another cluster is refused.
  - **Refresh every (s)** (at least 3), **Log lines** (10 to 5000), **Check while hidden**, **kubectl timeout (s)** (1 to 120) and **kubectl
    path** (`kubectl` from PATH, or a full path). Save is refused
    with the problem shown while a field is wrong. A number outside those bounds written into `k8s.json` by hand is
    used as the nearest bound.
  - Unknown keys in the file are kept on a save. If the file changed on disk while you have unsaved changes, a bar
    offers **Load file** or **Keep editing**, and a save over the changed file is refused. A file that isn't valid
    JSON is shown with its error and never overwritten.
- **Commands** (`herdr-app do dock-k8s.<name>`, or a key in `keys.json`): `tab-overview`, `tab-pods`,
  `tab-deployments`, `tab-events`, `tab-configmaps`, `tab-secrets`, `tab-settings`; on Pods, Deployments, ConfigMaps and
  Secrets, `next` and `prev` open the next or previous row's panel and bring the row into view; `close` closes the panel; `refresh` is ⟳. With a pod's panel open:
  `detail` and `logs` (its tabs), `logs-container` (the next container), `logs-previous`. `restart` opens the panel's
  restart confirm and `cancel` closes it; no command answers a confirm yes. `value-all` opens or closes the first long
  value of a ConfigMap's panel (a Secret's only once shown); no command shows or copies a Secret value. `edit` opens the
  editor on a ConfigMap's first key, `review` shows its diff and `cancel` ends it; no command applies an edit or opens a
  Secret's editor.
- **Where it lives** (per PC, never in git or `config/dock.json`): `<app home>/herdr-dock/k8s.json`. The page reads it
  again when it changes, so editing it by hand works. Every key, with its default:

  ```json
  {
    "v": 1,
    "clusters": [
      { "id": "c1", "name": "My cluster", "kubeconfig": "", "context": "my-context", "namespace": "default" }
    ],
    "refreshSeconds": 10,
    "checkHidden": true,
    "logLines": 200,
    "timeoutSeconds": 15,
    "kubectl": "kubectl"
  }
  ```

  `clusters` is empty by default. `logLines` is stored for a later phase and unused for now. `kubectl` is the program
  to run (a full path if it isn't on `PATH`).
- **Errors** (shown under the header, or in the panel for a detail):

  | Text | When |
  |---|---|
  | `kubectl not found at <path> (Settings → kubectl path)` | the program can't start |
  | `cluster didn't answer in <n> s` | the call timed out (`timeoutSeconds`) |
  | `kubeconfig not found: <path>` | the cluster's kubeconfig file is gone |
  | `<kubectl's message> — run kubectl --context <ctx> get ns in a terminal to sign in` | Unauthorized, or a credentials plugin failed |
  | `no permission: <kubectl's message>` | Forbidden |
  | `<name> changed on the cluster since it was read` | an edit's Apply found the object changed since its value was read; nothing was written, **Reload** reads it again |
  | `<name> is immutable: its values can't be changed` | an edit's Apply on an immutable ConfigMap or Secret |
  | `<namespace> doesn't exist on this cluster; pick another` | the namespace isn't there |
  | kubectl's first stderr line, or `kubectl exit <code>` | anything else |

  The Secrets list says its failures in the page's own words instead (`no permission to list secrets in <namespace>`,
  `kubectl couldn't list the secrets`), as every other Secret call does. A row whose name isn't a valid Kubernetes
  object name (lowercase letters, digits, `-` and `.`) doesn't open, so no such name reaches `kubectl`'s arguments.

## Render

**Render** (`dock-render`, a right-panel mod: its rail icon is the last one) draws what your agent wrote, beside the
terminal, so you keep Claude Code's own terminal UI:

- **Conversation**: every exchange of the focused agent's session, newest first: the turn that started it and the
  reply, formatted (headings, lists, tables, code), with each ```` ```mermaid ```` block drawn as a diagram and each
  ```` ```figure ```` block as a picture. Who speaks is on a coloured rail: **you** blue, **Claude** magenta, **events**
  amber (a background task finishing, a compaction, anything else Claude Code starts a turn with). What arrives while
  Claude works (a message you type, a notification) shows inside the reply it interrupted. The newest three exchanges
  are open; older ones fold to a row (click to open, click a label to fold). A long turn shows 12 lines, then
  `show all`. Alerts (`> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`) are drawn as coloured boxes.
  It follows the agent you're looking at (the focused pane's, else the tab's first) and updates as the reply arrives.
- **Copy buttons**, as [prismantis](https://github.com/NahumLitvin/prismantis) has them: a table's **md** (as
  written), **art** (a boxed text table in a code fence, for Slack) and **html** (a formatted table plus
  tab-separated text, for Jira, Confluence and email); **copy** on code (without its fences), lists (as Markdown),
  quotes (without `>`) and alerts; **copy source** on a diagram or figure; **copy md** and **copy html** for a whole
  reply (and for a whole file in Files), and **copy** on each stretch of prose. html copies work on macOS; elsewhere
  those buttons are hidden.
- **In colour**, as prismantis draws replies, in your Herdr theme's colours: headings cyan, table headers yellow on
  a ruled grid, numbers and italics magenta, paths, inline code and bullets cyan, links blue (click to open), bold
  bright; code coloured by language (shell and unlabelled code as prismantis colours it, other languages by
  [Prism](https://prismjs.com) 1.30.0, MIT, bundled into the helper). The panel draws the text itself, so it can't be
  mouse-selected: use the copy buttons, or the terminal's own text. Number and path matching, the shell colouring and
  the code colour mapping are ported from prismantis (MIT).
- **Code, footnotes, side by side**, as prismantis does them (MIT): code blocks of 10 lines or more get dim line
  numbers, and one over 30 lines folds to its first 20 with **+N more lines** (**show less** folds it back; **copy**
  still copies all of it). Footnote references (`[^1]`) become superscript marks numbered by first use, with the notes
  at the end of the reply under a short rule. Tables, diagrams and figures that follow each other share a row when they
  all fit the panel (tables then fit their content), and stack otherwise.
- **A 64 KB budget**: the panel draws at most about 64 KB of Markdown at once (measured: more starts to lag). A longer
  file in Files, or a longer reply, comes in pages ("Page 2 of 5", **Prev** / **Next**); opening an exchange that would
  pass the budget folds older open ones. A long turn of yours shows its first 12 lines until **show all**.
- **Diagrams**: every Mermaid diagram and figure of the session, newest first.
- **Files**: the Markdown files under the agent's folder (plans, specs), newest first; one opens formatted, with its
  diagrams drawn and the same copy buttons.
- Click a diagram to open it large. A diagram that doesn't parse shows its error and source.
- **Colours**: each node, participant, class box and ER entity, and each series of a chart, takes its own colour
  from your terminal's colours (blue, cyan, green, magenta, yellow, then the accent; red is kept for errors). A node
  styled in the source (`classDef` / `class`, `style`, `:::`) keeps its own colours. A bar chart with one series shows
  each value over its bar, the tallest in the accent colour.
- **Figures**: a ```` ```figure ```` block is a text picture drawn as written, in
  [prismantis](https://github.com/NahumLitvin/prismantis)'s syntax: `{accent|warn|ok|note|dim|strong:text}` colours a
  run, at most 100 columns and 80 lines, one-column glyphs. A figure that can't be drawn shows why, then its source.
  The syntax and its checks are ported from prismantis (MIT).
- **Size**: a picture is shown at its own size when it fits, and never below 70% of it: a wider one scrolls sideways.
- **Claude Code** is read from its session transcript (`~/.claude/projects/…/<session>.jsonl`), **Codex** from its
  newest rollout started in the agent's folder. Remote agents aren't followed.
- Diagrams are drawn by `beautiful-mermaid` (MIT, pure JavaScript, no browser), bundled into the mod's helper
  (`mods/dock-render/herdr-render.mjs`): nothing to install, on Windows, macOS and Linux. Each is rendered once into
  `<app home>/herdr-dock/render/`, in your theme's colours. Making its SVG drawable by Herdr's renderer (no CSS
  variables, `color-mix()` or web fonts) is ported from [herdr-chat](https://github.com/ChmaraX/herdr-chat) (MIT).
  It is patched as it is bundled (each patched line checked, so an upgrade that moves one fails the build): arrows
  written without spaces (`A-->B`, the id rule [prismantis](https://github.com/NahumLitvin/prismantis) uses, MIT) and
  long links (`A---->B`, `A-..->B`, `A====>B`) are read; circle and cross heads (`--o`, `--x`, `o--o`) are drawn;
  invisible links (`~~~`) are laid out but not drawn; class names may hold hyphens (`classDef my-cls`). A long link is
  drawn longer, one layer per extra character, as in Mermaid.
- **Diagram hints**: Claude writes diagrams, figures and tables when it knows they'll be drawn. Deploy (or, for a
  Herdr-way install, the install or Render's **Set up**) adds two hooks to `~/.claude/settings.json` (copied to `settings.json.bak-herdr-dock` first; your own hooks are kept) that run
  `mods/dock-render/herdr-hint.mjs`: once per session (at start, after `/clear` and after compaction) a note on what
  the panel draws and how to write a ```` ```figure ````, and on each prompt a one-line reminder (about 40 tokens).
  They're quiet outside Herdr (none of `HC_TERMINAL_ID`, `HC_SCOPE`, `HERDR_PANE_ID`) and while
  [prismantis](https://github.com/NahumLitvin/prismantis)'s own diagram hints are on, so you never get two notes.
  Render checks that the hints arrive. The hook notes each prompt run in
  `<app home>/herdr-dock/hint-runs/<session id>/<prompt id>.json` (when, and whether it sent the hint or why not;
  notes untouched for 14 days are deleted). When the last two prompts of the Claude session Render shows reached Claude
  without a hint (Claude Code logs each hint in the session), Claude has answered the newest, and the hook ran for it,
  it says why: **Diagram hints aren't reaching Claude in this session** (the hook sent it) or
  **The diagram-hint hook doesn't see Herdr in this session** (Herdr's variables didn't reach Claude, e.g. through
  WSL, tmux or ssh), with **Why** (what to do, and details to copy for a report) and × to hide it for that session.
  When the hook didn't run at all (hooks switched off in any of Claude Code's settings, or a session started before
  set up) or is quiet by design (prismantis's hints on), nothing is shown. `npm run deploy -- --no-hints` leaves them
  out. Deleting the
  two `herdr-hint` entries from `hooks` in `~/.claude/settings.json` removes them only until the next deploy or update
  (`npm run update` and the Dock layout dialog's Update run deploy), which adds them back. The note's wording is
  adapted from prismantis (MIT).
- Replies are read with `marked` (MIT), bundled into the helper. The table art, its width and wrapping, and the macOS
  pasteboard script behind html copies are ported from [prismantis](https://github.com/NahumLitvin/prismantis) (MIT).
- **Keys**: `dock-render.conversation|diagrams|files|refresh|clear` (`answer` still works), and in Files
  `next|prev|open|back`.

### Where Render keeps its diagrams

- **Where**: `<app home>/herdr-dock/render/`, which is `~/.config/herdr-app/herdr-dock/render/` by default (or
  `$HERDR_APP_HOME/herdr-dock/render/`). One `.svg` per picture and theme, named `<hash of the picture>-<hash of the
  theme and the look version>.svg`, so each is drawn once, and switching themes (or an update that changes how
  pictures are drawn) draws fresh copies.
- **Kept while used**: each time a diagram is shown again, its file date is refreshed.
- **Tidied automatically**, after each read:
  - a diagram not shown for **14 days** is deleted;
  - past the **300** most recently used, the oldest are deleted;
  - a temp file left by an interrupted write is deleted after an hour;
  - any other file in the folder is left alone.
- **Cleared by hand**: `herdr-app do dock-render.clear` (or bind `dock-render.clear` to a key) deletes every diagram.
  Whatever is on screen is drawn again.
- Deleting the folder yourself is safe too: it is only a cache.

## Browser

**Browser** (`dock-browser`, a right-panel mod, off by default) gives each agent a real browser of its own and shows
it beside the terminal. The agent opens and drives a page with the `browse` command; you watch the same page live in
the panel and can take it over at any point. It is for debugging a UI flow end to end, checking a page for security
bugs, checking layout at phone, tablet and desktop sizes, and acting on your design notes.

### Turning it on

- **In the Dock layout dialog** (Config UI says how to open it): its **Browser** section, below Updates, says what
  turning it on downloads. Pick the Chrome to use (one found on this PC is preselected, or **Download Chrome for
  Testing**) and click **Turn on**. It sets `browser.enabled` (and `chrome`) in this PC's local file at once, outside
  the layout draft (unsaved layout edits stay unsaved), and opens a **Set up the browser** tab that runs the setup
  (`npm run deploy` in a clone, `herdr-browser-setup.mjs` in an app install). The section shows it running, then
  **On**, **Setup failed** with why (**Set up again**), or **Not available on this computer**. **Turn off** removes it
  the same way. While it's on, **Production hosts** (below) is edited there and saved with **Save**. A local file
  changed on disk since the dialog opened is never overwritten: you get the changed-on-disk message and nothing runs.
- **Or by hand:** set `"browser": { "enabled": true }` in your local file
  (`~/.config/herdr-app/herdr-dock/local.json`) or `config/dock.json`, then run `npm run deploy` (a clone) or let the
  app recipe do it (an app install: `node <app home>/mods/dock-browser/herdr-browser-setup.mjs`). Either way, setup
  downloads the pinned `agent-browser` (~20 MB, checked against a pinned checksum) into
  `<app home>/herdr-dock/browser/bin/` and, unless `chrome` points at a Chrome or Chromium, Chrome for Testing
  (~150 MB). It writes the `dock-browser` skill to `~/.claude/skills`, `~/.codex/skills` and, where it has a `skills`
  folder, `~/.gemini/config/skills`, so Claude Code, Codex and Antigravity know the commands. `deploy --no-skills`
  skips the skills. Enabling adds the Browser panel to the end of the right region.
- Turning it off (`enabled: false`) removes the Browser panel, the skills and the downloaded binary. The signed-in
  profile file stays.
- **Settings** (`browser`): `enabled` (default `false`), `chrome` (path to Chrome or Chromium; empty downloads one),
  `production` (host patterns, below) and `handoffMinutes` (how long a handoff waits, default 15).
- It works only in a Herdr terminal; outside one, `browse` says so and exits 2.

### The `browse` command

`browse open [--profile clean|signed-in] <url>`, `browse action -- <agent-browser command>`, `browse handoff
"<message>"`, `browse wait`, `browse status`, `browse close` and `browse login <url>`. One browser per terminal.
`action` passes agent-browser's own commands through (`snapshot -i`, `click @e3`, `fill`, `eval`, `console`, `errors`,
`network requests`, `screenshot`, `tab`, `set viewport`, `set device`); `close`, `connect`, `--cdp`, `--session` and
`--profile` are refused there.

- **Two profiles.** `clean` (the default) is a fresh browser that keeps nothing. `signed-in` starts from your saved
  logins, shared by every session. You sign in once with `browse login <url>` (a real window: sign in, keep it open,
  then press Enter in the terminal), and the cookies are saved to
  `<app home>/herdr-dock/browser/profiles/signed-in.json`. A window closed before Enter saves nothing and leaves your
  saved logins as they were. Security checks are meant to run on `clean` only.
- **Production.** List hosts in `browser.production` (`"example.com"`, or `"*.example.com"` for anything below it).
  When the agent's page is one of them, every `action` prints a `PRODUCTION (<host>)` banner: no probing,
  nothing that writes unless you asked for exactly that. This is guidance and a warning to the agent in its output
  and its skill, not enforcement: `browse` doesn't block anything.

### The panel

- A live view of the agent's page. It stays a view until you **Take over**: then clicks and keys go to the page, text
  can be pasted (up to 2000 characters, a trailing line break dropped), and the agent's next `action` stops with exit
  3 ("the person has control") until you **Hand back**, which also restores the agent's tab and size.
- **Handoff.** For a sign-in, a captcha or 2FA the agent runs `browse handoff "<message>"` then `browse wait`; the
  panel shows the message with **Done**, **Cancel** and **Open in a real window** (a visible browser window on the
  same page, for captchas and passkeys: finish there, keep it open, then press Done; a window closed first saves
  nothing, and Done says so). `wait` returns after at most 9 minutes per call and the handoff times out after
  `handoffMinutes` (a real window still open then is closed). The agent never types credentials or solves captchas
  itself.
- **Phone, Tablet, Desktop** open the page in a new tab at that size and take it over; Hand back restores the
  agent's tab and size. **Enlarge** shows the page in a big window; **Close** closes it. Bind `dock-browser.enlarge`,
  `dock-browser.pick` or `dock-browser.notes` in `keys.json` for keys.
- **Pick** and **Notes** (design feedback). Pick: click one element in the page; Notes: click up to 20, each with its
  own note, intent and priority. **Send** types a `## Design Feedback` prompt into the agent's terminal (`hc send`):
  per element a selector, its text, your note, and on a dev build the source file and line, plus a `Picture:` path to
  a screenshot of the whole viewport with that element outlined. Anything that looks like a secret is replaced by
  `[redacted]`. An element inside a frame (an iframe) can't be picked one by one: the pick is the whole frame.

### Where the Browser keeps things

All under `<app home>/herdr-dock/browser/` (`~/.config/herdr-app/herdr-dock/browser/` by default):
`bin/` (agent-browser), `profiles/signed-in.json`, `sessions/` (one small record per terminal, which the panel
reads), `frames/` (the live view's pictures, removed when the browser closes) and `picks/` (Pick pictures, deleted
after a day).

### Be careful with

- **The signed-in file holds live cookies**: anyone who can read it can act as you on those sites. It is yours alone
  and never committed (the folder is under your app home), but don't share it or back it up somewhere public.
- **agent-browser's debugging port** is reachable by any program running as you on this PC while a browser is open.
  Don't leave a signed-in browser open when you don't need it (`browse close`).
- Use `clean` for anything that probes a page, and keep real production hosts in `browser.production`.

### Credits

Browser automation is [agent-browser](https://github.com/vercel-labs/agent-browser) by Vercel (Apache-2.0), downloaded
at setup, not bundled. The panel's design, the skill and the pick logic are adapted from
[cockpit](https://github.com/quaresc/cockpit) (MIT); cockpit's pick/grab logic itself came from
[Orca](https://github.com/stablyai/orca) (MIT, Copyright (c) 2026 Lovecast Inc.).

## Panel modes

The left panel has three modes. Ctrl+Alt+B (or the top-bar toggle) cycles through them:

| Mode | What you see |
| --- | --- |
| `expanded` | Spaces, Agents and Quotas in full. |
| `icons` | A 48 px rail of feature icons. Click one to expand the panel with that feature tall and the others collapsed to headers. That focus lasts until the mode changes; Ctrl+Alt+B from a focused panel goes back to plain expanded. |
| `hidden` | No left panel. |

You can also run the commands directly: `herdr-app do dock-core.cycle`, `.expanded`, `.icons`, `.hidden`, and
`.reload` (re-read the config).

## Config

Edit `config/dock.json`. dock-core watches it and rewrites the layout live. An invalid config keeps the last good
layout and shows a red dot on the toggle, so a half-saved file never breaks your window.

```json
{
  "v": 1,
  "regions": {
    "top":    { "size": 42, "features": [ { "mod": "dock-core", "size": 44 }, { "mod": "dock-tabs" } ] },
    "left":   { "size": 268, "mode": "expanded",
                "features": [ { "mod": "dock-header", "size": 46, "drag": true },
                              { "mod": "dock-spaces" }, { "mod": "dock-agents" }, { "mod": "dock-git" },
                              { "mod": "dock-quotas", "size": 270 }, { "mod": "dock-footer", "size": 40 } ] },
    "right":  { "size": 360, "hidden": true,
                "features": [ { "mod": "dock-pipelines" }, { "mod": "files" }, { "mod": "changes" } ] },
    "bottom": { "size": 28,  "features": [ { "mod": "workspace-status" } ] }
  }
}
```

- Each region has a `size` in px, an optional `hidden`, and a list of `features`. The left region also has `mode`;
  `"hidden": true` on the left region means mode `hidden`. Changing `mode` in the config switches the panel to it.
- The top bar must contain `dock-core` and can't be hidden (the toggle, Ctrl+Alt+B and config errors live there).
  `dock-spaces`, `dock-agents`, `dock-git`, `dock-quotas` and `dock-pages` can only be placed in the left region.
- `pages` (optional) holds dock pages: `{ "features": [ { "mod": "dock-overview" } ] }`, features only (no size,
  never hidden). `dock-overview`, `dock-jira`, `dock-notes` and `dock-k8s` can only be placed there. See "Dock pages".
- A feature is `{ "mod": string, "props"?: object, "size"?: px, "drag"?: boolean }`. With no `size`, it gets
  weight 1 and shares the remaining space. With `"drag": true`, dragging the feature moves the window.
- The left panel starts with `dock-header` (46 px), like the header in Herdr's `main` layout: the Herdr
  brand and search, copied from Herdr's `workspace-chrome` without its collapse button. The left panel is
  toggled by the button at the start of the tab bar and by Ctrl+Alt+B. In icons mode the header shows the
  Herdr logo.
- The left panel ends with `dock-footer` (40 px): the Settings gear and the Dock layout button on the left and
  + Add machine on the right, on one line. A dot on the gear means an update is ready. In icons mode it shows the
  gear.
- **Per-PC overrides** live in `~/.config/herdr-app/herdr-dock/local.json` (or `$HERDR_APP_HOME/herdr-dock/local.json`),
  never in git, so they survive pulls and re-clones. The Dock layout dialog writes it. It deep-merges into the base
  config: objects merge key by key, arrays (`features`) replace whole, and scalars replace.
- **One-time move.** When this PC has no local file yet and `config/dock.json` has a `machines.<this hostname>`
  section, deploy or dock-core (whichever runs first) moves that section into the local file and removes it from
  `config/dock.json`. `machines.*` is legacy: other hosts' sections stay and are still read for them, for
  compatibility, but nothing writes `machines.*` any more.
- **The shared `config/dock.json` places only Herdr's and herdr-dock's own mods.** Third-party mods (for example
  mission-control-*) belong in a PC's local file, which the dialog edits.

### Add a third-party mod to a region

Use the Dock layout dialog (it saves to this PC's local file), or edit `~/.config/herdr-app/herdr-dock/local.json`
(or `$HERDR_APP_HOME/herdr-dock/local.json`) by hand: put the mod's id in a region's `features` and make sure the
region is not hidden. Not `config/dock.json`: it is shared and places only Herdr's and herdr-dock's own mods. For
example, to add Mission Control's GitHub panel to the right panel, next to Files and Changes:

```json
"right": { "size": 360, "features": [ { "mod": "mission-control-github" }, { "mod": "files" }, { "mod": "changes" } ] }
```

Save the local file. GitHub gets a rail icon and opens in the right panel.

## Config UI

The "Dock layout" dialog edits the config without hand-editing JSON. Open it any of these ways:

- the layout button in the left panel footer (next to the Settings gear),
- `herdr-app do dock-core.config`,
- Ctrl+Alt+, while the `herdr-dock` layout is active.

Run the command again to close it.

- **Saves go to this PC only.** The dialog writes `~/.config/herdr-app/herdr-dock/local.json`. The shared
  `config/dock.json` is never changed by it, so other machines keep their own layout.
- **Two views.** "By region" lists each region with its features; "By mod" lists each mod with where it is
  placed. Both edit the same draft, and nothing is written until you save.
- **Placement rules are enforced.** The same rules as in Config: the top bar keeps `dock-core`, and `dock-header`,
  `dock-footer`, `dock-spaces`, `dock-agents` and `dock-quotas` only go in the left region. An edit that would
  break them is refused, so the saved config always passes the same checks as a hand edit.
- **Reset this PC to shared** writes an empty override to the local file, so this PC follows the shared config again.
- **If the local file changed on disk since the dialog opened** (for example, you edited it by hand), the next Save or
  Reset writes nothing: it loads the file's new version, re-applies only the fields you changed on top (a region's
  size, its shown setting, the left mode, or a region's whole mod list), and shows "the dock config changed on disk;
  your edits were re-applied, check and save again". Check and save again. Everything you didn't change keeps the file's
  new values. If the new version isn't valid JSON or config, your edits are kept and the error is shown; fix the file
  and save again.
- **The first save may reformat the local file.** The writer uses a stable format: 2-space indent, each feature
  object on one line. Content and key order are unchanged, so later saves give small diffs.

## Git projects and Pipelines

**Git projects** (`dock-git`, left panel) lists git repos and their worktrees:

- A repo shows up when you add it with **+**, or when a terminal in Herdr (yours or an agent's, in any space, on
  any machine) works in it: that adds it automatically, so it stays, with its pipelines watched, after the terminal
  closes. An added repo always shows all its worktrees, new ones included. Nothing removes a repo except you.
- Right-click a repo, or hover it and click **✕**, to remove the repo with all its worktrees (also on the menu:
  Open in GitLab/GitHub, Copy path). Removing a repo while a terminal is still in it hides it until all its
  terminals have left; the next time a terminal works in it, it is added again.
- Right-click a worktree for just that worktree: **Hide from list** (only the list changes; it shows again when a
  terminal works in it after none was in it; hiding a repo's last worktree removes the repo) and **Delete
  worktree…** (not for the main checkout): after a warning dialog it runs `git worktree remove`, never with
  `--force`, so git refuses a worktree with uncommitted or untracked files and you get a notification saying why.
  The branch is kept.
- **⟳** re-checks every repo and pipeline now. The list (`dock.git.repos`, `dock.git.skipped`, `dock.git.hidden`)
  is per PC, never in git.
- Each worktree row shows its branch, ↑ahead ↓behind, a dim "no upstream", • for uncommitted changes, a green dot
  when it is open in a space, and the CI badge: ✓ passed, ✕ failed, ⟳ running or pending, – none or canceled,
  ⚠ unknown (hover for why). Click a row to select it (and its space). Click the badge to open Pipelines.
- While any pipeline has failed, the Git projects icon gets a red dot when the left panel is collapsed to icons.

**Pipelines** (`dock-pipelines`) shows the selected worktree's latest pipeline: `<repo> · <branch>` with
"↗ GitLab" (or GitHub) to open it in the browser, the pipeline number, status, age and short sha, the stages,
each failed job with its duration and "open job ↗", and **Retry** (GitLab retries the pipeline; GitHub re-runs the
failed jobs). "(older commit than local HEAD)" means the pipeline is for an older commit than the one checked out
(not pushed yet, or CI hasn't started). "via glab" (or "via gh") means requests for that host go through the CLI
(see below). It sits in the default right region. If this PC's right region doesn't have it, clicking a badge or
an alert opens it as a dialog instead; add it to the right region in the Dock layout dialog to keep it there.

### Install and log in

`git` must be on PATH. CI badges also need the provider's CLI, logged in:

- **GitLab** (any host other than github.com): `winget install GLab.GLab`, then
  `glab auth login --hostname <host>`, for example `glab auth login --hostname gitlab.example.com`.
- **GitHub**: `winget install GitHub.cli`, then `gh auth login`.
- **Restart Herdr after installing `gh` or `glab`.** Herdr reads PATH when it starts, so a CLI installed while it
  runs isn't found and the badge stays ⚠ with the login hint. After a login (no install), press ⟳ in Git projects.

The token is read from the CLI (`glab config get token`, or `gh auth token`) once per host per session and kept
in memory only. Nothing is stored in git: the repo list, the pipeline state and the alerts already sent are in
Herdr's own state on this PC (`dock.git.*` keys), never in `config/dock.json`.

### Which host is which

- `github.com` is GitHub. Any other host is treated as GitLab, so a host with no CI there (for example
  bitbucket.org) shows ⚠ with a glab hint until you turn it off.
- The shared key `dock.git.hosts` overrides this per host: `"gitlab"` or `"github"` forces the provider (a
  GitHub Enterprise host uses `https://<host>/api/v3/`), and `"none"` turns CI off for that host (no badge, no
  ⚠). It has no UI yet: quit Herdr, add it to `~/.config/herdr-app/shared.json`, and start Herdr again:

  ```json
  "dock.git.hosts": { "bitbucket.org": "none", "git.example.com": "github" }
  ```

### How often, and alerts

- A running or pending pipeline is checked every 30 s, every 15 s for 2 minutes after a push, and every 5 minutes
  otherwise. Git status is read every 15 s for worktrees open in a space and every minute for the rest. ⟳ checks
  everything now.
- At most 4 requests run at once, each with a 15 s timeout. A host that fails backs off (30 s up to 5 minutes)
  and shows ⚠ with the error on hover.
- At most 4 git commands run at once. One that doesn't answer within 30 s is given up and tried again on the
  next poll, so a lost git call can't freeze the list until Herdr restarts.
- When a pipeline turns failed (or a new failed pipeline appears that was created after Herdr started), you get a
  notification "<repo> · <branch>: Pipeline failed: <first failed job> (+N more)" with a sound. Clicking it opens
  Pipelines for that worktree. Each failure alerts once, also across restarts; a retried pipeline that fails again
  alerts again. Every listed worktree alerts, including added repos' worktrees with no terminal open.
- **"via glab" fallback.** Requests go straight to the host's API first. If that fails with a network or
  certificate error (for example a company GitLab with its own certificate), that host switches to
  `glab api` (or `gh api`) for the rest of the session. That route uses the OS certificate store and the CLI's
  own login, and Pipelines shows "via glab".

### Limits

- Checks run only while Herdr is open; there is no background service. A pipeline that failed while Herdr was
  closed shows ✕ when it starts but doesn't alert.
- No auto-fetch: ↑/↓ compare with the last `git fetch` you ran. Pipelines are read from the server, so they are
  current either way.
- Only the latest pipeline of the branch (or of the commit, when detached) is shown. GitHub runs of several
  workflows for the same commit are combined, with the worst status.

## Bottom bar

The bottom bar is a quiet glance. In order, left to right:

- **Where** (`dock-where`): this machine and the branch of the focused space, like `□ This computer  ⑂ main`. It
  takes the free width, so the branch is shown in full when there's room (the tooltip always has it).
- **Limits** (`dock-limits`): your usage limits in one strip, after
  [nozikov/herdr-usage-limits](https://github.com/nozikov/herdr-usage-limits): per provider its icon, then each
  window short, `5h ▬| 17%  wk ▬| 20%  Fable |─ 0%`, with the pace tick, and the time to reset from 70% up
  (`92% · 38m`). Rest the pointer on it for the full panel: the plan and one line per window, as in Quotas. It shares
  the free width with Where. It reads what Quotas collects (`dock.quotas.readings`), so it asks nothing itself;
  with Quotas taken out of the left panel it says "no limits yet".
- **Warnings** (`dock-warnings`): `⟳ 1` pipelines running now, `⚠ quota 92%` when any Claude or Codex window is at
  90% or more, `⚠ disk 7%` when this PC's system drive has under 10% free. With none applying it shows nothing.
- **System** (`dock-system`): a chip icon and a memory icon, each with its %, in the warning colour from 90%.
  Hover them for Herdr's own usage: `CPU 34% · Herdr 0.1%`, `Memory 61% · Herdr 210 MB`.
- **Notifications** (`dock-attention`), at the far right: just a bell, red when something needs you, the accent
  colour when there are only unread items, dim when there's nothing. Hover it for what's there (`⚠ 2 need you · 3
  unread`, or `No notifications`); click it to open the notification history.

Anything that is fine shows nothing. To reorder the items, or move one to another region, use the Dock layout
dialog's **Move up** / **Move down**. Herdr's own `workspace-status` is no longer in the default bottom region, but
you can place it back there in the same dialog.

- CPU and memory are for this PC only, sampled every 5 s.
- **Herdr's usage** counts every local `herdr*` process (herdr-app plus its herdr-core processes), sampled every
  10 s: Windows through one short PowerShell call, macOS and Linux through `ps`. Remote machines aren't counted.
- The quota warning needs **dock-quotas** placed somewhere (it publishes `dock.quotas.top`, refreshed at least
  every minute; a reading older than 2 minutes is ignored). Clicking `⟳ 1` with one pipeline running shows it.
- The shared keys `dock.notify.history`, `dock.system.sample`, `dock.system.herdr` and `dock.quotas.top` are per
  PC, in Herdr's own state, never in `config/dock.json` or git.

## Notifications

**Notifications** (`dock-notifications`, a bell tab in the right panel) is the history of every toast:

- Every notification is recorded, Herdr's own (agent needs you, agent finished, machine login, errors) and those
  from `dock-*` mods (pipeline failures, Delete worktree refusals). `dock-toast` records them and shows the toast
  as Herdr's own does; `dock-core` is the only writer of the history.
- Newest first, each with its level, title, body and time. Items stay until you clear them: **✕** on one, or
  **Clear all**. The history is capped at 200; once over, resolved items go first, then the oldest.
- Click an item to run its action (go to the agent, show the pipeline); in the dialog this also closes it.
  Opening the history marks everything read.
- "Needs you" items (an agent is blocked, a pipeline failed) get a **✓ resolved** mark once the cause is fixed.
  They stay until you clear them, but the red count in the bar counts unresolved ones only.
- If this PC's right region doesn't place it, it opens as a dialog; add it in the Dock layout dialog to keep it
  in the panel.

## Where the quota and context numbers come from

No Python is needed anywhere; everything runs on Node.

- **Claude's limits** (5-hour, weekly, per-model weekly like `weekly · Fable`, and your plan) come first from your own
  `claude` CLI: every 5 minutes Quotas runs `mods/dock-quotas/herdr-claude-usage.mjs`, which asks it for usage the way
  `/usage` does (its own sign-in, no token read, no model usage), in about a second. No setup. Each window is one line (label, bar, usage, time to reset; hover for the rest), and
  each bar has a **pace tick**: how much of the window's time has passed; a bar past its tick is being used up too fast. The idea comes from
  [nozikov/herdr-usage-limits](https://github.com/nozikov/herdr-usage-limits) (MIT); this is a Node version, so it runs
  on Windows too. Without `claude` (or signed out) Quotas falls back to the status line below.
- **Claude's status line** adds two things: fresher 5-hour and weekly numbers between those checks (it reports on every
  reply), and each agent's context %, which only the status line knows. Claude Code hands its 5-hour/weekly limits and each session's context % only to its status-line
  command, so herdr-dock's writer, `herdr-statusline-cache.mjs` (in `mods/dock-quotas/`), has to be in it. It
  writes `~/.claude/statusline-cache/claude-statusline.json`. You don't need a status line of your own: `npm run
  deploy`, the app install and the **Set up** button in Quotas run `herdr-statusline-setup.mjs`, which edits
  `~/.claude/settings.json` (backup first: `settings.json.bak-herdr-dock`):
  - **No status line:** adds `"statusLine": {"type": "command", "command": "node \"<app home>/mods/dock-quotas/herdr-statusline-cache.mjs\""}`.
    It prints nothing, so Claude Code looks the same.
  - **Your own status line, one command** (a script, say): puts the writer in front,
    `node "<writer>" --tee | <your command>`. `--tee` passes the input through unchanged, so yours prints the same.
  - **Already fed** (the command or its script mentions `herdr-statusline-cache`): left alone.
  - **More than one command** (`&&`, `;`, a pipe): left alone; add this line to your script yourself, before it
    prints:
    - Windows (`statusline.ps1`): `try { $raw | & node "$env:USERPROFILE\.config\herdr-app\mods\dock-quotas\herdr-statusline-cache.mjs" 2>$null | Out-Null } catch {}`
      (with `$raw = [Console]::In.ReadToEnd()` read first, and a UTF-8 `$OutputEncoding`). The `try` keeps the
      status line working on a PC without Node.
    - macOS / Linux: `printf '%s' "$input" | node ~/.config/herdr-app/mods/dock-quotas/herdr-statusline-cache.mjs >/dev/null 2>&1`
      (with `input=$(cat)` read first).

  Run it by hand with `node <app home>/mods/dock-quotas/herdr-statusline-setup.mjs` (`--check` only reports);
  `npm run deploy -- --no-statusline` skips it. Until it's in place, Quotas shows the self-check line instead of
  the Claude block, and agent rows show no context figure. The limits appear only on a Claude subscription, after
  a session's first reply. (Older installs used `~/.claude/herdr-statusline-cache.mjs`; deploy still keeps it
  current, so a line pointing there keeps working.)
- **Codex:** read from Codex's own session logs, `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`: the latest rate limits
  among the most recently written logs of the last 8 days (only their `rate_limits` lines are read, so big logs are
  fine; checked every 30 s, every 5 min while there's no `~/.codex/sessions`). A limit whose reset time has passed
  shows as "reset". Nothing to set up: use Codex once. A custom `CODEX_HOME` isn't followed (mods
  can't read environment variables).
- **Antigravity (the `agy` CLI):** its own status line hands its state to a command, like Claude Code's, and that
  includes its quota buckets and plan. herdr-dock's writer (`mods/dock-quotas/herdr-agy-statusline.mjs`) keeps only
  those in `~/.gemini/antigravity-cli/statusline-cache/agy-statusline.json` (no paths, prompts or account). Quotas
  shows an **Antigravity** group: the plan (Google AI Pro, …), Gemini **5-hour** and **weekly** always, and the other
  buckets (`3p-*`, the third-party models, and any other) only once they're in use. No login or token is used.
  - **Set up**: `npm run deploy` and the app install set `statusLine` in `~/.gemini/antigravity-cli/settings.json`
    (backup first: `settings.json.bak-herdr-dock`) when that folder exists, the same way as Claude's: a status line
    that prints nothing, or the writer in front of yours (`--tee`). By hand: `node <app home>/mods/dock-quotas/
    herdr-statusline-setup.mjs --agy`. Not set up, Quotas says "Antigravity: status line not set up" with **Set up**.
  - **When it updates**: while an `agy` session runs (that's when agy runs its status line). Between sessions Quotas
    keeps the last reading, faded as stale after 15 minutes.
  - **On a Google Cloud project** (agy's "Use a Google Cloud project" sign-in, billed per token through Vertex AI):
    the group's badge reads "Google Cloud · est." and the group shows the **estimated spend**: **today** and **month**
    in US dollars, each followed by one indented line per model used on Google Cloud in it (most expensive first; a
    model with no rate reads its tokens). A model line's tooltip shows its price: each kind of token's count × the rate
    ($ per 1M tokens) = dollars. The bottom strip keeps the two totals. Used both plans this month? The group shows
    both parts, each under a small section line: the
    subscription's quota (named by its plan, "Subscription" when the writer hasn't seen its name), until each window's
    reset while you're on Google Cloud, and the Google Cloud spend, which stays after you switch back until the month
    ends. The badge always names the plan in use now. How it works:
    - The writer notes each event's mode (`quota` when an event has a quota or a plan, `cloud` when it has neither and
      agy's `settings.json` has `gcp.project`, or `none`), keeps the subscription's plan name through cloud events,
      and per conversation (its id only) its cloud spans: from its first cloud event to its last, closed by a quota
      event, so switching back to the subscription keeps that conversation's earlier turns counted as Google Cloud.
    - Quotas runs `mods/dock-quotas/herdr-agy-usage.mjs` at most once a minute while agy is in the cloud mode and has
      reported since the last sum, else every 10 minutes (idle, or on the subscription after a conversation was billed
      to Google Cloud this month). It sums
      the tokens of this month's `~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript.jsonl` by local
      day and model family, keeping only numbers in `<app home>/herdr-dock/agy-usage-cache.json`. Turns of a
      conversation the writer never saw in the cloud mode (older ones, subagents) count as "not attributed": shown in
      the tooltip with their own estimate, not in the row.
    - Prices: Vertex AI's Standard list prices for the Global endpoint as of 2026-12-16 (Gemini 4 Neon, Hydrogen,
      Carbon, Argon), ×1.1 when `gcp.location` isn't `global`. A model with no rate shows tokens, never $0; a row with some unpriced tokens reads "$1.23+". Not priced:
      cache writes (charged from 2027-01-12; the transcript doesn't log them) and any long-context surcharge.
    - These are estimates from your own machine's transcripts, not billed amounts: other machines, the Antigravity app
      and anything else on the project aren't in them.
    - **Rates and a budget** (optional, per PC): `<app home>/herdr-dock/antigravity.json`. A family given there
      replaces the built-in rate (USD per 1M tokens; input and output above 0, cachedInput 0 or more); with `monthlyBudgetUsd` the month row gets a bar and feeds the
      bottom-bar warnings like any quota, and the Overview quota report measures against it and toasts at 80% and 100%
      (set it there by clicking the limit). A file Quotas can't use keeps the built-in rates and says why in the tooltip.

      ```json
      { "rates": { "gemini-4-neon": { "input": 3, "cachedInput": 0.15, "output": 15 } }, "monthlyBudgetUsd": 50 }
      ```

## Known limitations

- Used on Windows, macOS and Omarchy (Linux); other Linux setups are untested.
- Per-agent context is available only for local Claude agents. Other and remote agents show no number.
- Third-party mods placed in the left panel are hidden in icons mode.
- Drag-resizes and collapses are machine-local and are not synced. They survive restarts, config edits and mode
  changes; a config edit to a size wins for that size.
- Layout regeneration re-applies the panel mode after a 400 ms wait, so you may see a brief flicker.
- Render draws replies itself to colour them, so their text can't be mouse-selected: use the copy buttons, or the
  terminal's own text.
- Render's **html** copy buttons work on macOS only; elsewhere they're hidden (md, art and copy still work).
- Render draws at most about 64 KB of Markdown at once: a longer file or reply comes in pages, and opening an
  exchange past that folds older open ones.
