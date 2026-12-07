# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and Oxlint's TypeScript related rules in your project.

## Checks

Run `npm test`, `npm run lint`, and `npm run build` to validate the application.
For browser regressions, install Chromium with `npx playwright install chromium`,
then run `npm run test:e2e`. These tests build and serve the app, upload a
representative dark OnePay checkout image through the real canvas/OCR worker,
and check the rendered form at desktop and mobile viewport sizes, plus manual
entry and saved-plan editing. The image intentionally has a sloping timeline
and no printed year or payment statuses. Chromium mobile emulation is not a
substitute for testing Photos/camera uploads on a physical iPhone in Safari.

## Backup diagnostic

JSON backups include payoff plans. Older backups without that key leave the
current payoff plan untouched when restored. Profile reset and deletion
behavior is unchanged; neither removes the payoff plan.

`node scripts/diagnose-backup.mjs <backup.json>` simulates importing a backup
(file → validated import → saved storage → app reload) and lists every changed,
missing, added, duplicated, sign-flipped, or reclassified record plus account
balance changes. Pass a second file, such as an export taken right after
importing, to compare two backups instead. Add `--target 1379.76` to look for
money-in transactions that add up to a specific amount. The tool runs locally,
only reads the files, and never writes to them or to app data.

## IndexedDB migration phase

`src/stagedFinancialStore.js` and `src/indexedFinancialSession.js` are not the
app's active storage. They copy supported backup keys byte-for-byte, keep a legacy
snapshot, validate saved financial data, and use IndexedDB transactions and
revision checks for staged changes. They never write or delete localStorage.
Tests use synthetic records only.
Session initialization validates every backup key before its first IndexedDB
write, then checks byte-for-byte equality with the source after copying. It
rejects broken account, transfer, debt-payment, and bill/income transaction
links without rewriting the legacy records.
The session requests persistent browser storage when supported and exposes the
result; denial or unavailability does not imply the data is persistent.
On initialization or runtime legacy-conflict failure, recovery can export the
current local data, the original staged snapshot, or the latest staged data
separately. A detected legacy write locks staged writes and surfaces those
separate recovery exports; it never merges or restores conflicting copies.

Isolated synthetic-data harnesses initialize a session before rendering the real
app and components. The test-only app reads dashboard data through the session;
budget edits and backup export/restore use it, as do the separately tested payoff
planner and Accounts account and transaction operations. Accounts uses
revision-checked transactions for edits, linked payments, paired transfers and
payee changes. Transfer creation, amount/date edits and deletion update both
sides together; inconsistent or financially linked pairs are refused for review.
Account deletion is refused when it would leave linked financial records.
Bills and income schedule operations, linked receipts and payments use the
session in the test-only app. Schedule edits preserve linked transactions and
recorded bill occurrences; conflicting links and stale edits are refused.
Debt forms, installment plans, debt-bill synchronization, deletion, assignee
management, and the payoff planner reached from Debt also use the test session.
Linked pending debt transactions are removed on deletion only when their links
and scheduled status can be verified; uncertain links require review. Cleared
transactions remain. In test mode, appearance size, Categories & Payees, and
profile reset/delete, and themes and custom themes use the session. Custom-theme
list and active-theme changes commit together. Reset and delete retain their existing
confirmation, backup, and deletion scope, including preserving payoff plans.
Do not enable the session for production users.

Production still uses localStorage; IndexedDB session startup is intentionally
not wired into `src/main.jsx`. A tab running an older, uncooperative build can
write localStorage at any time, including between a conflict check and an
IndexedDB commit. No client-only rollout, marker, lock, or notification can
prove that such a tab is closed. The session fails closed when it detects a
conflict and retains both versions, but that is recovery protection rather than
a safe production cutover guarantee. Enabling production migration requires a
cooperative deployment boundary (for example, a server-enforced maintenance
gate that prevents old app builds from remaining active) plus a verified
recovery path for users who were offline during rollout. This offline-capable,
static app currently has no such gate. Until then, keep localStorage as the
production authority and do not enable automatic migration. Persistent-storage
requests and recovery exports are available to the isolated session path, not
the production startup.
Financial screens refresh verified changes from other tabs when visible, using
notifications and foreground checks. Refresh is deferred while forms, dialogs,
account management, budget settings, or other Settings editors are open, so
their drafts and confirmations retain their original revision. A stale save is
rejected; after closing the editor the screen refreshes. The app has static icon
assets and no configurable app-icon setting.
Offline reopening of the app shell is not guaranteed because the app has no
service worker.

Production cutover requires a coordinated application update that establishes
that every potential legacy writer is quiescent and cannot restart, before
copying and verifying the snapshot and allowing IndexedDB writes. Existing old
tabs do not honor such a protocol, and localStorage markers, notifications, or
locks cannot prove they are gone or prevent their writes. Until a verifiable
writer boundary and recovery procedure exist, remain in localStorage production
mode. If a legacy conflict is detected in the staged session, stop writes and
keep the original, current legacy, and staged copies available for separate
export; never automatically merge or discard them.

Run the isolated browser test with
`npx playwright test --config playwright.storage.config.js` after installing
Playwright Chromium.

## Home financial calculations

The daily spending calculation's Available Funds is the signed sum of opening balances plus cleared **and uncleared**
register transactions dated through today, respecting each account's opening date.
All active Checking, Savings, Cash and Other accounts (including negative balances)
are included. Investment accounts, credit limits, credit-card balances, archived accounts, and future
register entries are not available cash. Registers themselves still show their
full dated running balances, including future entries.

That calculation's forecast runs from today **through payday, inclusive**. Payday settings take
precedence; otherwise the next active cash-account income occurrence supplies the
cutoff. Settings supply dates, never an invented paycheck amount.

`Projected Remaining Funds = Available Funds + Upcoming Income - Upcoming Expenses`

Upcoming Income includes positive register entries after today through the cutoff,
plus scheduled income not represented by a linked transaction or recorded receipt.
A linked receipt uses its actual transaction date, not its original scheduled date.
Upcoming Expenses includes negative register entries after today through the cutoff
plus scheduled obligations not already reflected in those entries or Available
Funds. Explicit transaction links/history IDs, not matching names, reconcile
payments. A partial linked payment reserves only the unpaid difference. Future
register entries beyond payday are excluded. Obligations already due, including
overdue obligations before today, stay reserved until paid. Unassigned schedules
are included conservatively in the aggregate forecast; schedules assigned to
excluded accounts are not cash flows. Savings does not automatically transfer
money to cover an individual checking-account shortfall.

Debt schedules reuse their linked bill, or a read-only projection of the existing
debt schedule when no bill has been saved yet. They are never added as both a debt
expense and a bill expense. No dashboard calculation writes financial records.

Projected Before Next Payday and Bills Before Payday use the Main Account's
Transactions register through the day before the next paycheck. They use the
register's opening/reference date and actual transaction dates, including
overdue uncleared transactions after that reference date. Scheduled bills,
debts, and income not recorded as transactions are not included. The activity
shows current-period transactions and earlier uncleared transactions. The Main
Account must be designated in Accounts.

Account, bill/income, debt, and payday-setting save events update Home immediately.
Storage events update other tabs; foregrounding and the local date rollover update
the forecast day. Stored records and JSON backup formats are unchanged.

Recurring income amounts are defaults for new receipts. Editing an income schedule
does not update linked transactions; individual receipts retain their actual
amount, account, payee, date, and cleared status, including bonuses.

## Home quick actions

Home's floating **+** uses the Debt page's expandable menu styling. **Quick Add
Transaction** opens the existing transaction form with the Main Account selected
when designated, today's date, and Uncleared status. Choose or change the account
before saving; Cancel saves nothing. Entries use the normal transaction system
without creating bill, debt-payment, or recurring links.

**Main Account** opens that account's register directly, or Accounts if no active
Main Account is designated. Neither shortcut changes the Main Account.

## Accounts overview

Account cards use two compact lines: name and type on the left, balance and
available balance on the right. Names truncate visually when necessary, with the
full name available to assistive technology and on hover. Unusually large amounts
wrap instead of overlapping or hiding financial values. Cards retain account
colors and theme styling; tapping still opens the transaction register.

## Account transaction register

Rows retain bold names and right-aligned amounts, with smaller dates and running
balances underneath. Currency text fits its column without losing digits. Inline
dates show a compact date and calendar icon over a transparent, zoom-safe native
date input; tapping or focusing it still uses the native date picker. Register
line spacing stays compact independently of theme paragraph spacing.
Income/deposit amounts use a green shade with readable contrast against the
selected theme's card and uncleared shading, including custom themes. Expenses,
transfers, refunds, and running balances retain the theme's normal text color.
The Uncleared figure is the absolute value of the signed net of every uncleared
transaction in the selected account, including future dates; "Coming in" or
"Going out" indicates its sign. Scheduled bills without transactions are excluded.

Edit Transaction's Duplicate action opens an unsaved copy in the Add Transaction
form. Review or change its payee, amount, type, category, account, notes, and date
(today by default), then choose Add Transaction or Cancel. Saving creates a new,
uncleared transaction in the destination account's register; the original stays
unchanged. Payment history, bill/debt links, attachments, and recurring references
are not copied.

The payee field suggests Saved Payees as you type. Select a suggestion without
changing the other fields, or explicitly save a new payee from the dropdown.
Unsaved descriptions remain valid, and saved payees use the existing Settings and
backup storage.

## Bills list urgency

Money Out's List groups occurrences into Past Due, Due Within 30 Days (today
through day 30 inclusive), and Due Beyond 30 Days. Each compact section totals its
visible rows in cents and sorts by due date. Show Completed restores paid/skipped
rows in their date sections and includes them in those totals. Grouping refreshes
at local midnight and when returning to the app.

The existing schedule horizon remains the current month plus 11 months, together
with older scheduled history. Recurring and moved occurrences are generated by the
existing occurrence engine, not regenerated by grouping. Inset row spacing,
Pay/Paid actions, Calendar, and Money In's month-based list remain unchanged.

In a bill editor, Delete This Occurrence removes only the selected date. Delete
Entire Bill removes the schedule from Bills, while End Recurring Bill stops its
schedule and retains past paid occurrences. Both retain payment history and leave
all account transactions and linked debts unchanged. The retained schedule
record prevents debt synchronization from recreating a deleted or ended bill.

## Debt identification and credit cards

Debts optionally store a separate four-digit account suffix (as text, preserving
leading zeros) and a managed assignee. Cards and details show these discreetly;
debt names are never parsed or rewritten.

The Assigned To dropdown defaults to Unassigned. A small Manage Assignees control
directly beneath the dropdown in add/edit forms adds, renames, and deletes options, including
the initial E, R, and Joint names. Names are trimmed and duplicates are rejected
case-insensitively. Renaming updates assigned debts, including archived debts.
Deletion requires confirmation showing the affected debt count and clears only
those assignments. No debts, balances, or payment histories are removed.

Assignee management saves immediately, independently of an unsaved debt form,
and returns to that form with its draft intact and dropdown options refreshed.
The Debt overview has no assignee management control.
The list and assignments persist together in the existing debt storage record,
so a rename or deletion is a single write. Deleted defaults stay deleted, even
when the list is empty. Existing Other/custom assignments are presented as regular
named options without rewriting legacy records on load; there is no separate
Other/Custom Assignee entry workflow.

Credit cards have an optional Credit Limit instead of the form's Starting Balance.
Available credit is limit minus outstanding current balance, including a negative
result when over limit; an unknown limit is not treated as zero. Existing historical
starting balances and payoff calculations are preserved. For a newly entered card,
the current outstanding balance initializes the separate payoff starting balance,
never the credit limit. Loans retain their Starting Balance field.

These are additive optional fields, including the assignee list, in the existing
version-1 debt JSON. No data
migration rewrites old records or guesses limits, account suffixes, or assignees.
Backups round-trip the assignee list, assignments, new fields, and payment histories;
older backups without a list recover the initial options plus existing custom names.
Invalid metadata, duplicate options, and dangling assignments in a managed list
are rejected before restore.

## Private statement autofill for debts

### Payment plans and purchase categories

Choose **Add Payment Plan** from the Debt **+** menu, then enter it manually or
scan a statement. Enter a plan/provider name, optional total interest, APR and purchase
category, **Balance Owing**, number of payments, first payment date, and frequency. The
editable installment list is calculated automatically: amounts differ by at
most one cent and sum to the balance, and monthly dates keep their original day
where possible. Frequencies include weekly, every two weeks, twice monthly,
monthly, quarterly, every six months, and yearly.

The private scanner also reads clearly labeled provider, merchant, original
purchase amount, remaining balance, explicit categories, and visible dated
installments, including separate date/amount/status lines and dated table rows.
For payment-plan screenshots with separate date and amount columns, OCR coordinates
pair confident amounts on the same horizontal row, even when OCR reads each column
separately. Original purchase and repayment totals remain compatible with saved plans
and backups but are not competing amount inputs in Add/Edit Payment Plan.
**Balance Owing** is calculated from unpaid installments once the complete schedule
has valid dates and amounts. Recorded payments are excluded only once. An entered,
scanned provider balance or existing saved balance is preserved even if it differs;
you can edit it or explicitly choose **Use unpaid installment balance**.
Incomplete scans never replace a verified balance with a partial sum;
ambiguous or unreadable installment amounts stay blank rather than being divided
from either total.
Horizontal dates and amounts are paired by their image positions, including when
OCR splits them into separate blocks, reads amounts first, or separates currency
symbols from numbers. A checkout offer never establishes paid status: its installments
start outstanding, and their sum supplies Balance Owing after date confirmation.
Sloping photographed timelines are matched within each date/amount column rather
than by non-overlapping bounds for the entire date and amount rows. If the scan
does not explicitly identify every payment status, or shows a checkout offer,
confirm that the plan is active and that you reviewed the statuses before saving.
This confirmation is draft-only; it does not create payments or change the backup format.
Recognized rows automatically populate the editable list, including partially
read rows. Review every suggestion; ambiguous installment dates and unreadable
amounts are left blank, never guessed. A yearless date such as "Dec 15" in a
chronological timeline takes its year from explicitly dated rows beside
it (for example, the next row "Jan 15, 2027"). A continuous monthly timeline can
also use an explicitly dated next payment that uniquely matches a visible month
and day. When no explicit year is printed, payment plans then try statement or
purchase dates; if still unresolved, they can use the current local date only
when the visible timeline is clearly prospective and chronological. This resolves
December-to-January rollover automatically for active schedules (for example,
Dec 2026 through May 2027) while preserving exact scanned amounts. Historical
or ambiguous timelines stay unresolved for review, rather than inventing years.
File modification time and unrelated document years are never used as payment-year
proof. Matches
with neither a usable date nor an amount are not added as rows. Correct these
fields or add missing rows.

Installments automatically stay in due-date order, including after adding a
missing payment or editing a date. Display numbers follow that order; payment
identities and linked Bills/history stay attached to their original installments.
Rows with missing or invalid dates stay at the bottom until corrected.

Debt details show statement-paid installments alongside Money Honey payments in
oldest-first Payment History. Statement entries say **Paid on statement** and show
the scheduled date, not an assumed actual payment date. Linked payments appear
only once. This history is display-only: statement-paid rows do not create bank
transactions or reduce the outstanding balance again. Installment counts and
financial payoff progress are shown separately.

Debt Details includes a collapsed **Future Payments** list below Payoff Progress
for saved installment schedules. It shows today's and future unpaid installments
in due-date order, excluding paid and pending entries, and updates when the saved
schedule or recorded payments change.

All visible Activity rows are imported, including **Paid**, **Pending**, and
**Due** installments. Pending rows appear separately from completed Payment History
and never count as completed or create payable Bills. Once the provider confirms a
pending payment, change its status to **Paid on statement** in **Edit Debt**.
This only updates tracking; it does not create another transaction or deduct the
payment again. The imported remaining balance stays exactly as shown by the provider
unless you edit it, even when it differs from the sum of scheduled payments.

Dark-mode screenshots are inverted and small screenshots are enlarged on your
device before reading, so light-on-dark timeline text is read reliably.
Timeline circles and connector lines beside rows are ignored.

**Scan Payment Plan** also reads activity timelines without provider or installment
labels. It prefers the item or merchant name over generic headings such as
"In progress" and fills the next payment from the earliest visible unpaid row.
Consistent visible dates prefill the number of payments, first payment date, and
frequency. Exact amounts are retained, including a final payment with adjusted
cents; only clearly paid/completed rows are marked paid. Uncertain purchase
categories remain blank. The form shows "Schedule found from statement. Review
before saving." rather than parser details.

Scanned installments take precedence over generated schedules. Complete or correct
missing dates and amounts in the list before saving; changing the plan inputs
does not silently replace scanned rows. A partial timeline contains only its
visible rows, even if the statement mentions a larger total; missing future
payments are not invented. Activity-timeline inference is specific to Add Payment
Plan and does not add installment controls to ordinary Add Debt or Add Bill.

Saving creates one debt and one linked finite bill schedule containing only
due installments, not an indefinite recurrence. Rows recorded as paid on the
statement count toward progress but never create historical bank transactions.
Recorded payments retain their links and cannot be removed through the row editor;
correct or undo those payments in Accounts/Bills.
Saving a new or changed plan asks for confirmation if its installments match
another debt's schedule or differ from the stated repayment total. Identical
or partial schedules can be legitimate; confirmed values are saved unchanged.
An edit is stopped if the same debt changed after the form was opened.

Settings offers a read-only **Debt Integrity Audit** for possible discrepancies in
finite schedules, balances, payment status, installment counts, and linked
transactions. It uses saved statement totals when available; recurring or partial
schedules cannot always be compared to a full repayment total. Interest, fees,
early payments and extra payments can explain differences. A difference between
the balance and gross remaining installments is labeled as needing review, not
as a confirmed error; recorded principal, interest and fees exceeding a payment
amount are flagged separately. Review the details
and make any corrections manually in Debt or Accounts/Bills. Future uncleared
debt transactions remain scheduled without reducing the outstanding balance or
completed installment count; clearing and unclearing applies or reverses their
principal. Older payments already applied to the balance are flagged for review,
and their principal is restored only if you explicitly confirm marking them
scheduled. The audit otherwise does not change financial data. Debt records
rejected by storage validation are shown for review without being changed or
discarded; financial operations are paused
and a backup can be exported. Existing safety checks may prevent editing
conflicting links until they are reviewed.
Account, transaction, bill and income records with invalid or duplicate IDs are
rejected rather than overwritten. Invalid saved income data is retained for review;
it is not replaced with an empty schedule list.
Financial amounts and dates are checked when the corresponding records load and
save, and backups are checked again before restoration. Linked debt, transaction
and bill edits are staged before writing; if a write fails, Money Honey attempts
to restore the previous values and reports if restoration cannot be verified.
Editing a stale transaction, debt, or bill schedule requires reopening it before
saving. Browser storage does not provide an atomic transaction across separate
keys, so an interruption or a storage failure that also prevents rollback can
still require restoring a backup.

**Accounting rule (unchanged):** spending, budgets, and reports count recorded
purchase transactions, not debt records or scheduled bills. Purchase Category is
descriptive metadata; selecting it or scanning a plan does not create an expense.
Record the original purchase once in Accounts under its expense category if it
is not already recorded. Linked installment repayments are debt payments,
excluded from purchase spending and shown separately in debt-payment reporting,
regardless of their transaction category. This avoids counting both the original
purchase and its repayments. No past transactions or reporting calculations are
rewritten.

Add/Edit ordinary Bill offers the same private Scan / Upload Statement mechanism
for bill name, amount due, due date, and an explicitly identifiable category.
Scanning only changes the draft and leaves the existing schedule/account controls
unchanged.

The Debt **+** button expands labeled floating actions for adding a debt manually,
scanning a debt statement, or adding a payment plan. Tap the main **X** again, tap outside, or
press Escape to dismiss; choosing an action or leaving Debt also closes the menu.
The Add button stays above the bottom navigation and iPhone safe area.
Primary Add buttons and form Add/Save actions use the selected theme's solid accent
with contrasting black or white text, larger touch targets, and a subtle shadow.
Expanded Add options, including the payment-plan submenu, use matching rounded
buttons with the same theme-accent fill and contrasting text/icons as primary
buttons, plus borders and soft shadows. The menu scrolls on short screens and
stays above the navigation.
Manual entry opens the compact form without a scanner. The compact **Scan Statement**
sheet has full-width **Take Photo**, **Choose Image** (Photos or a file), and
**Choose PDF** rows, plus **Enter Manually** and **Cancel**. It stays above the
bottom navigation, follows theme styling, and supports Tab and Escape.
Scanning then opens the same normal,
unsaved Add Debt form with suggested values filled in. Review the extracted
creditor, explicit debt type, account suffix, credit limit, current balance, APR,
minimum payment, and next due date. Every suggestion is editable and can be
corrected. Partial results are welcome: even one reliable field fills its matching
control, with a short "We filled in N fields. Review and complete the rest."
message instead of a list of missing fields. Missing or conflicting values stay
blank (including an unknown debt type on a new scan), not guessed.
Edit Debt retains an optional scanner with editable, individually selectable
suggestions; **Apply Suggestions to Form** asks before replacing existing values.
Both paths only update the draft: saving still requires the normal save button.
Failed scans keep entered values intact. Manual entry remains available while
reading, and errors distinguish unreadable text from text with no matching fields.
Historical starting balances, assignments, payment histories, and transactions
are not changed by scanning. Original loan starting balances must be entered manually.

[Tesseract.js](https://github.com/naptha/tesseract.js) reads images on the device;
[PDF.js](https://mozilla.github.io/pdf.js/) extracts PDF text and renders scanned
pages for local OCR when no financial fields are found in the text layer.
There are no document uploads, third-party AI calls, paid APIs, subscriptions,
or secret keys. Documents and raw OCR text stay in memory, are not saved to
localStorage or backups, and are released after reading. Only reviewed field
values can be saved, with account numbers reduced to their last four digits.
Original purchase, total financed/repayment, total interest, already-paid totals,
and next payment amount are separate statement references, never credit
limits or payment-history entries. Saved reference values are retained in storage
and backups without adding fields to the debt form. A labeled remaining balance
alone populates Current Balance. Scanning does not select or replace a payment
schedule from installment counts; choose Monthly or Pay in 4 explicitly.
Screenshot-style labels and values on separate lines are supported, including
"Current remaining balance", "Next payment date", and installment progress.
Purchase dates and next-payment amounts never substitute for due dates or balances,
and scheduled installment amounts do not become credit-card minimum payments.
Inconsistent totals are flagged rather than recomputed. For example, the supplied
Home Depot purchase plus interest does not equal its stated total repayment;
the stated $296.74 balance remains $296.74 and no five historical payments are created.

Use sharp, well-lit English statement summary pages with clear labels. The reader
is deliberately conservative: low-confidence OCR, multiple different candidates,
ambiguous dates such as `02/03/2026`, dates without a year, credit/negative balances,
and unfamiliar layouts may require manual entry. Multi-column layouts and mixed
image/text PDFs may leave fields undetermined. This is not a general-purpose AI
document reader; review every proposed value.

Loading shows engine, language-download, initialization, and recognition progress.
Startup is bounded to 35 seconds; the complete reading is bounded to two minutes.
Errors offer **Retry Reading**, another file, or **Enter Manually**. Cancellation
terminates owned workers and releases image resources. A failed file is retained
in memory only for retry, until canceled, replaced, or the scanner is closed.
PDF cleanup is also bounded so it cannot leave the loading screen stuck.

Limits are 15 MB and five PDF pages. Image processing
and PDF rendering are bounded to roughly four million pixels per page, but large
original photos can still require substantial decoding memory. Password-protected
PDFs must first be unlocked outside Money Honey. JPEG and PNG are recommended;
HEIC and other image formats depend on browser decoding support.

The worker scripts, WASM engines, English model, PDF resources, and library licenses
are self-hosted by Vite. Deploy the **entire** generated `dist` directory, including
`statement-assets` and lazy-loaded chunks; no backend configuration is required.
OCR downloads its worker, one core variant (about 4 MB), and English model (about
3 MB) when needed. PDF support is also lazy-loaded. Serve these static files without
redirecting missing assets to HTML. There is no service worker/offline guarantee;
a connection may be needed to load these same-origin assets.

The camera and file controls use native browser pickers, including the iPhone Home
Screen app. Verify camera permission, Photos, PDF selection, HEIC behavior, memory,
and cancellation on a physical iPhone in Safari and Home Screen mode before release.
Desktop tests verify actual image OCR, text PDFs, and scanned PDFs, but cannot
certify iOS picker behavior or keyboard focus zoom. Bill scanning is not included.

## Debt payment schedules

The compact Add/Edit Debt form offers **Monthly** (default) and **Pay in 4**.
For a new Pay in 4 plan, enter only the current balance and first payment due date
in addition to the core debt details. Four payments are calculated automatically,
14 days apart, with any cent remainder assigned to the last payment. For example,
$100.03 becomes $25.00, $25.00, $25.00, and $25.03. The form and debt card show the
next scheduled payment; no installment counts, frequency controls, statement totals,
or advanced date editors are shown. A separate starting balance is not required for
Pay in 4; new payoff tracking starts with the current balance.

Editing a saved plan does not divide its remaining balance into four new payments.
Its original allocation, completed installments, adjustments, and payment identities
remain intact. Before any payments or skips, changing the balance of an automatic
Pay in 4 plan recalculates its four amounts. Earlier custom and biweekly schedules continue working without
migration; the form identifies a saved nonstandard schedule rather than displaying
it as Monthly. Hidden historical/reference values remain in storage and backups.
Saved installment schedules with payment or skip history cannot be replaced from
the selector; debt details and the next unpaid due date can still be edited.
Monthly dates continue to clamp in short months without drifting the following month.

Schedules reuse the existing debt-linked Bills and Accounts/Transactions flow.
Finite plans generate only their remaining installments, not unlimited recurring
bills. Actual payments advance the displayed next unpaid occurrence; recording the
same reference again does not count twice. Existing principal/manual-allocation
rules remain unchanged, including balance review when interest allocation is unknown.
Money Honey records payments only; it never sends money to a provider.

As selected for this workflow, **Skip Payment leaves an installment skipped**:
it does not reduce balance, increase completed installments, or extend the plan.
Use Show Completed in Bills to undo the skip and manually edit that occurrence's
due date. Skips and historical payments retain their identities across schedule edits.

Schedules, installment identities, reference amounts, and assignments round-trip
in the existing version-1 JSON backups. Legacy debts without schedule metadata keep
their existing monthly behavior and are not rewritten on load.

## Categories & Payees

Expense categories, income categories, and saved payees are alphabetized
case-insensitively in management and entry choices. Adds and renames reject blank
or duplicate names with visible errors. Category names are unique within each
type; Income and Expense may share a name without confusing new income with refunds.
There is no application-imposed record-count limit; device storage failures are
reported and entry drafts remain available to retry.

Preset and custom categories can both be deleted after confirmation. Deletion
removes future choices, not transactions, bills, budgets, or historical assignments.
Deleted categories remain available to historical reporting, including refunds
and existing budget lines. Preset deletion markers, historical category names,
and same-name category classification metadata are included in version-1 JSON
backups. Older backups remain supported; loading saved data never restores
intentionally deleted presets.

## iPhone form behavior

Mobile form controls use at least 16px text, including compensation for Small
appearance, to prevent Safari focus zoom. Compact spacing, theme styling, and
user-controlled pinch-to-zoom remain available; the viewport does not restrict zoom.
Financial amounts and percentages use text inputs with decimal keypads and no
browser increment/decrement spinners. Shared validation preserves cents and large
amounts, accepts properly grouped commas, and rejects invalid text or extra decimal
places instead of silently rounding. Account management preserves a balance draft
while typing, saves valid values as before, and validates/finalizes on blur.
Account suffixes request numeric keypads and use text inputs rather
than number inputs. Signed opening balances have a compact +/- control because
iPhone decimal keypads may omit the minus key. Transactions retain their existing
Expense/Income selector, decimal precision, and support for pasted negative values.

On an iPhone in Safari and the installed web app, check Accounts (add/manage),
Transactions (add/edit and inline dates), Bills (including income notes), Debts,
Budgets, and Settings (categories/payees and theme controls). In each appearance
size, focus a field, enter information, and dismiss the keyboard: the page should
keep its normal scale without horizontal overflow. Also check landscape and
confirm that pinch-to-zoom still works. Desktop browser checks cannot reproduce
the iOS keyboard's automatic focus zoom.

## Responsive headings and account summaries

Page titles retain theme fonts and wrap between words. Text fitting measures the
rendered font and adjusts on resizing, theme changes, and font loading, so an
individual word is never split or truncated. Shared headers place back/action
controls above the centered title instead of reserving fixed side gutters.
Accounts likewise places its controls above a full-width centered title.
Bills places both segmented controls side by side below its full-width centered
title, with fitted labels and compact touch targets. Only the Home
dashboard title includes the honey pot emoji.

On the Funky Pop Accounts overview, the compact app wrapper is transparent so
the root's full-height gradient remains continuous behind the bottom navigation.
Other page and theme backgrounds are unchanged.

Account summaries use three columns when the card has room and two rows on
narrow screens. Currency values fit their cells without truncation or changes to
balance calculations. Check large balances and long account names in every
appearance size, including wide decorative fonts.
