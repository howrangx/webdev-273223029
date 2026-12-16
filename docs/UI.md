# UI checklist

<!-- Exercise 4 hands this in. Tick an item only when you have checked it, and replace
     the "how I checked" line with what you actually did. An unticked box is not a
     failure: it is a gap you then write into READINESS.md. A ticked box you cannot
     demonstrate at the defence is worse than an unticked one. -->

"Modern" is not a style. It is a short list of things a user notices when they are
missing: the screen tells you what is happening, you can get through it with a keyboard,
the text is readable, and nothing jumps around while it loads.

Every check below was done on the live site, https://webdev-273223029.onrender.com, on 12 December 2026, in Chrome, unless it says otherwise.

## Layout and typography

- [x] **One spacing scale and one type scale.** Sizes come from a small set of design tokens, not from numbers typed where they were needed.
  - how I checked: every colour, space, type size, radius and the 44 px tap size are custom properties in `public/css/tokens.css` (seven spaces, four type sizes). I searched `public/css/app.css` for raw sizes: the only ones are the 1 px of the visually hidden helper and the 768 px and 1280 px media-query breakpoints; everything else uses `var(--...)` (157 uses).
- [x] **Responsive at 380, 768 and 1280 pixels wide.** No horizontal scrollbar, no text running under another element.
  - how I checked: in the DevTools device toolbar I set each width on the sign-in page, the groups list, a group page and My sessions, and ran `document.documentElement.scrollWidth <= window.innerWidth` in the console. It printed `true` all twelve times, and I saw no overlapping text.
- [x] **Nothing jumps while the page loads.** Images and cards reserve their space before their content arrives.
  - how I checked: the app has no images. The skeleton cards are in the HTML itself and have the same minimum height (`--card-min-height`) as the real cards, so the list keeps its place when the data arrives; compare [sessions-loading.png](ui/sessions-loading.png) with [sessions-content.png](ui/sessions-content.png).

## The four states, on every screen

A screen that only handles "it worked" is a screen that lies to the user on the day it matters.

- [x] **Loading.** Something tells the user the app is working, within about 100 ms.
  - how I checked: with DevTools throttling set to 3G, My sessions showed grey skeleton cards before the data arrived ([sessions-loading.png](ui/sessions-loading.png)). They are part of the HTML, so they appear before any script runs; a hidden status line also says "Loading your sessions…" to screen readers. The groups list and the group page use the same pattern.
- [x] **Empty.** The screen says what this list is for and what to do next, instead of showing nothing.
  - how I checked: a new account (`empty@example.com`) on My sessions shows "No upcoming sessions", explains that sessions of your groups show up here, and offers a "Browse study groups" button ([sessions-empty.png](ui/sessions-empty.png)).
- [x] **Error.** A sentence a person can read. Never a raw JSON body, never a stack trace, never just "Error".
  - how I checked: I blocked the `/api/sessions/upcoming` request in DevTools and reloaded: My sessions showed "Your sessions could not be loaded. Could not reach the server. Check your connection and try again." with a Try again button ([sessions-error.png](ui/sessions-error.png)). The database-down test first showed raw JSON on a page reload ([db-down-before.png](ui/db-down-before.png)); after the fix the same test shows a readable page ([db-down-after.png](ui/db-down-after.png)).
- [x] **Success.** The user can see that what they did took effect, without reloading the page to find out.
  - how I checked: as the member, pressing Join on Matrix Mondays showed "You joined this group" at once; saving notes shows "Notes saved for Getting started with Python, with a summary suggested by the model." ([model-summary.png](ui/model-summary.png)).

## Keyboard and accessibility

- [x] **The main flow works with the keyboard alone.** Sign in, do the core action, sign out, without touching the mouse.
  - how I checked: with Tab, Shift+Tab and Enter only, I signed in, opened the groups list, joined a group and signed out. Every step worked and the focus was always visible.
- [x] **The focused element is visible.** A `:focus-visible` outline that is not switched off.
  - how I checked: `public/css/app.css` sets `:focus-visible { outline: var(--focus-width) solid var(--color-focus); }` (3 px) and nothing turns outlines off; the outline is visible around the notes field in [model-failed.png](ui/model-failed.png) and was visible at every step of the keyboard test.
- [x] **Text contrast is at least 4.5:1.** Name the tool you measured with.
  - how I checked: WebAIM Contrast Checker (webaim.org/resources/contrastchecker) with the token values: muted text `#555a64` on `#ffffff` 6.92:1, button text `#ffffff` on `#2b44b8` 8.01:1, dark-mode muted text `#a9afbb` on `#1e2128` 7.32:1. The weakest pair in either theme is 5.97:1 (muted text on a badge).
- [x] **Every input has a label** a screen reader reads, not just placeholder text.
  - how I checked: in the HTML of every page each `<input>`, `<select>` and `<textarea>` has a `<label for>` with its id (for example "E-mail", "Password", "Group name", "Show groups of"); the notes field gets the label "Notes for <session title>" ([model-summary.png](ui/model-summary.png)). No field relies on a placeholder.
- [x] **The page has a correct `<title>` and `lang`.**
  - how I checked: every page has `<html lang="en">` and its own title: "Sign in · Study Groups", "Study groups · Study Groups", "Group · Study Groups", "My sessions · Study Groups", and "Page not found · Study Groups", which I saw in `curl -i https://webdev-273223029.onrender.com/no-such-page`. The Exercise 4 self-check also passes "the page has a real title".
- [x] **Touch targets are at least 44 pixels.**
  - how I checked: buttons, inputs, selects and links styled as buttons get `min-height: var(--tap)`, 44 px in `tokens.css`. My review partner measured the group card title links at 24 px and the header brand link at 30 px (R14 in their review): I had wrongly counted them as inline links, but each one stands on its own. Since fix(R14) they get `min-height: var(--tap)` too, and on the live site at 380 px the Computed tab shows a height of 44px for a card title link and for the brand link.

## The model feature

- [x] **It shows that it is thinking.** A model call is slow and a free service may have been asleep; a frozen button is the worst possible answer.
  - how I checked: with 3G throttling, saving notes turned the button into a disabled "Summarising…" button until the answer came ([model-thinking.png](ui/model-thinking.png)).
- [x] **It shows when it failed,** and the rest of the screen still works.
  - how I checked: I removed `GEMINI_API_KEY` on Render and saved notes: the page said "Notes saved for Getting started with Python. Summary unavailable: the model did not answer, so only the notes are shown.", the notes stayed saved, and Edit and Delete still worked ([model-failed.png](ui/model-failed.png)). With the key back, the next save got a summary again.
- [x] **The user can tell the model's suggestion from a fact.** It is labelled as a suggestion, not presented as data the app knows.
  - how I checked: the summary sits in its own dashed box headed "Summary suggested by the model", and the field above it says "Only these notes are sent to Google Gemini to write a summary." ([model-summary.png](ui/model-summary.png)).

## Decisions

- [x] **Dark mode, or a written decision not to have one.**
  - what I decided and why: the app follows the system setting with `prefers-color-scheme`. Only the colour tokens change in `tokens.css`, so the layout is the same in both themes, and every text pair in the dark theme also reaches 4.5:1 (the lowest is 6.09:1). Checked with DevTools Rendering, "Emulate CSS prefers-color-scheme": [light-mode.png](ui/light-mode.png) and [dark-mode.png](ui/dark-mode.png).

## Change: the groups page in two sections (AC-18)

The groups page is split into "My groups" (from `GET /api/me/groups`) and "Other groups" (the groups from `GET /api/groups` that are not in My groups). The course filter applies only to Other groups.

Checked on the live site on 13 December 2026, in Chrome.

- [x] **A badge on every card in My groups.** Owner, Member or Pending; owner and member cards link to the group page and have no Join button.
  - how I checked: as the seeded owner, my own groups were in My groups with the Owner badge and no Join button. As the seeded member, joined groups showed Member and a requested private group showed Pending; owner and member cards opened the group page.
- [x] **Cancel request on a pending card.** It calls `DELETE /api/groups/:id/membership`, shows that it is working, and shows the server's sentence when it fails.
  - how I checked: as the member with Slow 4G throttling, Cancel request read "Cancelling…" while it ran, and the card went back to Other groups with Ask to join. For the failure, I opened /groups in two tabs, cancelled the same request in the first tab and then in the second; the second card showed "You are not a member of this group."
- [x] **A card moves to the right section without a reload.** Join moves it to My groups, Cancel request moves it back to Other groups, and keyboard focus moves with it.
  - how I checked: with only Tab and Enter, I joined an open group as the member: the card moved to My groups as Member, the member count went up by one, and focus landed on the moved card. Cancel request on a private group moved the card back and focus went to its Ask to join button. The page did not reload.
- [x] **Each section has its own empty state.** My groups explains how to join or create a group; Other groups says when the chosen course has no other groups.
  - how I checked: a new account showed the My groups empty text. As the member, choosing a course where I was in every group showed the Other groups empty text.
- [x] **The course filter changes only Other groups.** My groups always lists all of the student's groups.
  - how I checked: as the member, switching the course filter changed the Other groups list, while My groups kept all of my groups.
- [x] **Responsive at 380, 768 and 1280 pixels wide, and card titles keep their size.** No horizontal scrollbar; the group card titles, now `h3` under the section headings, have the same computed font size as before.
  - how I checked: in the DevTools device toolbar at 380, 768 and 1280 px there was no horizontal scrollbar. In Elements, the Computed tab showed `font-size: 20px` (1.25rem) for a card title `h3`, the same as the old `h2`.

## Change: members on the group page (AC-19, AC-20)

The group page has a Members panel after Join requests. It lists every approved member by e-mail, the owner first with an Owner badge, and a Remove button on everyone else.

Checked on the live site on 13 December 2026, in Chrome.

- [x] **Only the owner sees the panel.** As a member, a requester and a stranger the panel is hidden, and `GET /api/groups/:id` in the Network tab shows `members: null` and no e-mail but the owner's.
  - how I checked: as the owner, the Members panel listed me first with the Owner badge and a Remove button on every other member. As the member (`howrangx+member@gmail.com`) on Matrix Mondays the panel was hidden, and the Network tab's response for `/api/groups/3` showed `"members": null`, `"requests": null` and no e-mail but the owner's ([members-null.png](ui/members-null.png)). The requester and stranger cases are covered by the AC-19 tests, which scan the whole answer for e-mail addresses.
- [x] **Remove asks for a confirmation.** Cancelling changes nothing; confirming removes the member, the list and the member count update without a reload, and the panel says "<e-mail> was removed."
  - how I checked: as the owner, Cancel in the dialog changed nothing. Confirming removed the member: the list and the member count updated without a reload, and the panel said "<e-mail> was removed." In the member's window, the group's sessions were gone from My sessions.
- [x] **Remove shows that it is working and shows the server's sentence when it fails.** The button reads "Removing…" while it runs; a refused call shows the API's sentence in the panel.
  - how I checked: with Slow 4G throttling the button read "Removing…" while it ran. For the failure, I opened the group page in two owner tabs and removed the same member in both; the second tab showed "This student is not a member of this group." in the panel.
- [x] **Long e-mails wrap at 380 pixels wide.** No horizontal scrollbar, and the Remove button stays next to the address.
  - how I checked: I signed up as `averyveryverylongname.testaccount@example-university.edu` and joined the owner's group. At 380 px the address wrapped onto three lines with Remove next to it ([members-380.png](ui/members-380.png)). The first check found that the green "is now a member." message in Join requests did not wrap and ran past its box; after the fix (`overflow-wrap: anywhere` on `.message`) it wraps, and `document.documentElement.scrollWidth <= window.innerWidth` printed `true`.

## Evidence

<!-- Screenshots of at least the four states of one screen, and of the model feature
     thinking and failing. A link to them is enough; they do not have to be in the repo. -->

Four states of My sessions:

![Loading: skeleton cards](ui/sessions-loading.png)
![Content: two upcoming sessions](ui/sessions-content.png)
![Empty: no upcoming sessions, with a way forward](ui/sessions-empty.png)
![Error: the sessions could not be loaded, with Try again](ui/sessions-error.png)

The model feature:

![Thinking: the Summarising button](ui/model-thinking.png)
![A summary labelled as suggested by the model](ui/model-summary.png)
![Failed: notes saved, summary unavailable](ui/model-failed.png)

Database down, before and after the fix:

![Before: raw JSON on a page reload](ui/db-down-before.png)
![After: a readable error page](ui/db-down-after.png)

Themes:

![Light mode](ui/light-mode.png)
![Dark mode](ui/dark-mode.png)
