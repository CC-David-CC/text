# Application module and invariants

Current viewer entry: `webos/index.mjs` (the public `@webos/text` export).
The earlier sections below describe the retained legacy root `index.mjs`.
The Fresh WebOS and Local recovery sections describe the active integration.

## Integration contract

`index.mjs` exports synchronous `mount(host)` and immediately returns
`{ element, dispose }`. It retains the supplied host contract:

- `host.w`, including `launchContext`, `editor`, `title`, `ownerSub`;
- `host.ui.make(tag, className)`;
- `host.storage.mirrorFileContext()`, `signedInSubject()`, `pickFile(options)`;
- `host.tools.loadCodeMirror()` and the shared per-view editor API;
- `host.signal` for lifecycle cancellation/identity checks.

The mirrored file context is still `{ valid(), path(), files }`, with
`files.read`, `write`, `sync`, `subscribe`. The shared CodeMirror tool exposes
a small documented per-view editor API. There is no new server endpoint or
filesystem.

## Document/file invariants

A new document asks for a path in My files on its first Save. Choose folder
opens the shared account folder picker; an existing file is not overwritten. Content is read from the authorized file
service, not trusted launch-context contents. Ordinary Save uses the loaded version. Save As creates a different
path with a null expected version; the actual service must reject an existing
destination. A failed open or rejected save preserves the open text and file
identity. External changes are reported, not silently loaded over a draft.
Reload confirms before discarding edits. Edits made while a picker is open
require a second confirmation before replacement. If an edit arrives while
either discard confirmation is open, the editor keeps the current text and
asks the user to start the open or reload action again. Only one such action
can be in progress per editor window.

A temporary failure to check a file reports it as unavailable. If a later
check finds the same saved version without a conflict, that temporary warning
clears. A confirmed change or conflict remains flagged until the user reloads
or saves a copy; a metadata check cannot prove the server has synchronized.

Typing may continue during an ordinary save. The saved snapshot and the live
buffer are compared on completion; newer edits remain dirty. A successful local
write first reports that it is syncing. The message changes to “Saved and synced”
only when the account mirror reports that exact version synced, and only if no
newer edit, conflict, or other warning has replaced the pending-save message.
Local desktop and emulated-phone registered-account tests delayed a metadata
check, edited while it was pending, then saved again, checked actual server
bytes and reopened the file in a fresh browser session. Physical touch is not
verified by those tests. Sync confirmation reflects the mirror's latest known
state; another device may change the file afterward.

Text accepts files up to the shared 128 MiB storage limit, with a NUL check in the
first 1,024 bytes and strict UTF-8 decoding. Acceptance is not a guarantee that
a device can open or edit a file of that size; browser memory and responsiveness
vary with the device and the file. This is a heuristic binary check,
not a proof that every accepted file is text. Very large files need substantial
browser memory and may be slow, especially on phones or with long lines. Word
counts are omitted above 2,097,152 UTF-16 code units to avoid rescanning on every edit.

`dispose()` is idempotent, destroys the CodeMirror view, unsubscribes, disconnects its ResizeObserver, removes
the document listener, cancels its status timer, makes its detached UI inert and
invalidates late UI updates. A write already accepted by storage is not canceled
or claimed to have been rolled back.

## Current behavior and boundaries

A per-window CodeMirror 6 view is the editing surface and owns document state,
selection and undo history. The shared tool is loaded lazily. `w.editor.text`
is a host snapshot at file and disposal boundaries; there is no second editable
surface. Undo/redo, literal replace and selection indentation use CodeMirror
transactions. Clipboard and IME use the browser and editor normally.

Word wrapping is initially enabled; the View menu can disable it for a wide
line or log. It changes display only. Line numbers are shown; Python, JavaScript/TypeScript, C/C++, Arduino `.ino`, HTML, CSS, JSON, SQL and Markdown files use syntax highlighting. The Open chooser shows all account files, including extensionless files and formats such as HTML, CSS and SQL; the editor checks the selected file for supported UTF-8 text before replacing the document. Other file types remain plain text unless a supported extension is selected. Text-size controls affect the text area,
not browser zoom or saved content. Settings live in this window's editor state;
there is no new global preference persistence mechanism.

Find is literal, uses JavaScript Unicode case-insensitive matching unless Match
case is selected, and reports non-overlapping matches. Search stores at most 50,000 matches; if
there are more, Find next, Find previous and Replace still navigate the full
document. Replace all is disabled until the search is narrowed so it cannot
silently replace only part of the document. It is not locale-aware
collation, full-document highlight decoration or a regular-expression UI.
Selection/caret offsets and character counts use JavaScript UTF-16 code units;
word counts are whitespace-delimited, not linguistic analysis.

Menus are accessible menu buttons, not a falsely labeled composite menubar.
Popup arrow keys, Home/End, Enter/Space and Escape are handled. Ordinary Tab
moves among triggers and exits the editor. Native IME events are not repurposed
as application shortcuts. No claim of full accessibility certification is made.

The small Save As dialog retains the existing create-copy semantics. Errors
are visible inside the dialog; focus is bounded while it is open. A broader
save/discard/cancel workflow and standardized system dialogs should be designed
with the shell, not independently invented inside every app.

The outer title bar, mobile app switching, browser/OS keyboard viewport,
window-close confirmation and application-wide file workflows remain owned by
the shell. The current shell prompts before closing a window with unsaved text.
This app does not add a window-level beforeunload handler for unrelated apps.

## Source scope

The supplied original module implements the mirrored-file API. Its original
README also mentioned other storage modes, but those implementations were not
in the source. This module does not invent replacements for unseen variants.

When a locally saved revision still has a server conflict, Text reports that it needs resolution in Files instead of claiming it is syncing. A conflict that arrives while a save is finishing is checked again after the operation.

Text loads the shared CodeMirror tool through the desktop host. Install its
pinned packages with `npm ci --prefix apps/system/codemirror --ignore-scripts`.
The standard app builder automatically includes the `codemirror` bundle when
Text is selected, including `--apps text` builds. Custom source/entry overlays
must include their own required host-loaded tools. JupyterLite supplies its own
independent CodeMirror integration.

Files with consistently LF, CRLF, or CR line endings retain that style when
saved, including when saved as a copy. A UTF-8 byte-order mark is preserved. Files with mixed line endings show a
warning, and saving or saving a copy asks before normalizing them to LF.
Cancel to keep the open text and original file unchanged.

If a file opened directly cannot be decoded as supported text, Text keeps the
error visible and starts a new editable note. Its first save asks for a new
path; the original file and its contents are left untouched.

The window asks before closing while a save is in progress, including a clean
note being saved as a copy. A failed or cancelled save restores the previous
clean state unless the text changed. A write already sent to storage can still
finish after the window closes.

After an open or reload finishes, Text rechecks the loaded file metadata so
changes detected during the read are reported without replacing the open text.

File-status checks are ordered: an older delayed result cannot overwrite a
newer check or report a false unavailability after a successful save. Local
desktop and emulated-phone account tests cover a delayed metadata failure,
continued editing and server sync. Existing checks also cover a changed source,
saving a copy and reopening. Physical touch remains unverified.

The Save dialog keeps a folder choice tied to the dialog that requested it.
Save waits for that choice to finish. Closing and reopening the dialog ignores
late choices, and editing the path while choosing a folder preserves the edited
path instead of silently changing it.

If a restored file is temporarily unavailable, Text retains its file reference
and keeps the editor read-only. Use Reload to retry or Open to choose another
file. A confirmed missing or invalid text file instead opens a blank note; the
original file is not changed. When a browser copy is missing, Text first
checks server synchronization; if it cannot check the server it keeps the
original reference and offers Reload. Desktop and emulated-phone tests use
simulated cache misses and sync failures, and separately open, edit and sync a
roughly 3 MiB file. They do not establish performance at the 128 MiB limit or
on a physical phone.

Open and Reload serialize file commands while their confirmation or file picker
is pending. The editor remains available for typing; changes made during a
picker still require confirmation before opening the selected file. Local
registered-account desktop and emulated-phone tests cover blocked concurrent
file actions, draft preservation, server sync and reopen. Physical touch has
not been verified by these tests.

An isolated registered-account test used Files to upload an approximately 8 MiB
LF text file, edited and saved it, compared server content and reopened it in a
fresh browser session at desktop and emulated-phone sizes. Saving LF files now
skips an unnecessary whole-document newline replacement; CRLF and CR preservation
and mixed-line-ending confirmations passed separately. These checks do not test
128 MiB files, physical phones, peak memory or a guaranteed size on any device.

The in-page browser command API also provides `save` after `inspect` or
`replace-range`. Supply the current revision; for an untitled document also
supply a new My files path. Existing files retain their current path and version
checks, and a new path cannot overwrite an existing file. The result reports a
local pending or conflict status rather than claiming server synchronization.
If the editor has mixed line endings, save through the visible interface so the
conversion can be confirmed. These commands do not expose a remote agent API.

## Fresh WebOS entrypoint

The public `@webos/text` entrypoint at `webos/index.mjs` mounts synchronously and
uses the independently owned `@webos/codemirror` editor. Each window owns one
live document. UI editing, undo and authorized document operations use that
same editor state. The legacy view above remains preserved source; it is not
loaded through a hidden compatibility host.

Files supplies a selected path/revision; Text reads through the same Storage
service. Saves use that exact revision, and Save As creates a separate account
resource. Only confirmed server responses mark the captured editor snapshot
saved; edits made during a save remain dirty. Closing Files does not own Text's
storage service. Unsaved-close offers Save, Discard and Cancel; failed or pending
saves keep the document open.

UTF-8 BOM and uniform LF/CRLF/CR endings are preserved. Invalid UTF-8 is refused.
Mixed-line-ending files cannot be saved until an explicit normalization workflow
is implemented, preventing silent conversion. Legacy find/replace, file menus,
phone layout and other retained features still require deliberate qualification
in this new view. This first integration qualifies the requested two-document
editing round trip, not every legacy feature or a hosted deployment.

The command entrypoint captures the file binding, confirmed revision and live
editor snapshot beside its copied command arguments before awaiting permission.
If Save As rebinds the document, another save advances its confirmed revision,
or typing changes the document while authorization waits, that pending command
is refused. A permission decision for an earlier file or text range cannot be
reused for the newer state. The focused boundary tests use a synthetic editor;
the parent's browser acceptance tests exercise the real CodeMirror editor and
account storage.

## Local recovery and desktop lifecycle

The active view now publishes the existing synchronous lifecycle contract:
`snapshot()` reports dirty/pending state, `subscribe()` reports changes, and
`quiesce()` pauses editing reversibly during session shutdown. The composition
adapter forwards it, so Desktop's browser unload warning reads the real
CodeMirror state. Clean Text does not warn; unsaved edits and pending saves do.
Ordinary window close retains Save, Discard and Cancel.

`@webos/text/recovery` owns a browser-local IndexedDB store and serialized draft
journal. Records are scoped by issuer/account subject and a stable draft ID,
not by a short-lived login session. Every mounted writer gets its own new ID,
so another live view cannot overwrite its recovery record. Snapshots contain
text, format, account path and last confirmed server revision; never account
tokens, passwords or signing keys. These are same-origin browser records, not
an isolation boundary against trusted applications running on that origin.

Edits schedule a checkpoint after250ms. Status reports a local recovery draft
only after the IndexedDB transaction completes, explicitly distinct from an
account save. Visibility/pagehide also request a checkpoint, but unload is not
relied upon for durability. Storage failures remain visible; the unsaved-work
warning and actual account Save continue to work. Browser storage can be cleared
or evicted, and a crash can lose edits newer than the last committed checkpoint.
This is browser-local recovery, not account synchronization or a crash-proof backup.

After the same account signs in, restored Text windows offer Recover draft,
Discard draft or Later. The parent also discovers orphan drafts when layout
metadata is missing. Later retains the record and offers a Recover draft
command in that view. Recovery populates the one real editor and marks it
unsaved. If the server revision changed or cannot be verified, ordinary Save
is refused and Save As creates a separate file; no recovery action silently
overwrites a server file. The original BOM and uniform line-ending format stay
with the draft. Mixed endings retain their existing save refusal.

A successful Save clears only the acknowledged snapshot. Typing during Save
keeps newer edits dirty and checkpoints their new base revision. Writes and
deletions are ordered, and source deletion uses its captured generation so a
concurrently updated draft is retained. Discard is staged by `requestClose()`;
the optional lifecycle `commitClose()` removes drafts only when Desktop really
closes the view. Cancelling another window's session-close prompt keeps earlier
drafts intact. Teardown after an approved server logout can clear its captured
local records without borrowing another account's authority.

Use the parent `tests/text_recovery_browser.mjs` for actual CodeMirror,
IndexedDB, browser-warning and signed-account acceptance. Unit tests cover
immutable journal captures, ordering, discard races and stale-source deletion.
Login persistence remains a separate fix.

## Confirmed file binding and restoration

The active view publishes a read-only `fileBinding` interface. `snapshot()`
returns document identity, path, confirmed revision and loaded state; `subscribe`
reports changes to that metadata, without text or credentials. A successful
Save/Save As updates the binding from the acknowledged server result. A rejected
or cancelled save keeps the previous binding; edits during a save remain dirty.
The composition forwards this signal to Desktop's owned window-binding method,
which updates caption, accessibility label and saved layout without remounting
the editor or inventing a parallel `w.editor` document model.

A layout entry is historical navigation information. Desktop marks a restored
Text launch explicitly; Text reads the file's current server bytes and records
their actual revision rather than treating the old layout SHA as a permanent
open precondition. Files-selected launches keep their exact selected SHA check.
Unsaved recovery drafts still retain their captured base revision and cannot
silently overwrite a changed server file.

Missing/unavailable or invalid text files keep their path and read-only error
view. Retry runs the same authorized read operation in the same document/window;
it never substitutes a blank editable note. `ready` reports the initial attempt
(including rejection); current `inspect()` state and the explicit Retry promise
report later attempts. The active editor is retained after a failed read so
retry is not trapped behind a permanently rejected initial promise.

The parent's `tests/text_binding_browser.mjs` verifies first Save, ordinary Save,
Save As, two-document reload/sign-in, fresh-context server bytes, newer external
revisions, missing files, injected read-service failure, failed/cancelled Save As,
and edits during a delayed Save As followed by recovery and clean restoration.
The existing recovery suite now leaves the saved copy open across refresh;
its earlier clean-SaveAs workaround is removed.

## Existing document activation

The optional synchronous `focus()` returns true after focusing the existing
CodeMirror editor. It returns false while loading or displaying an app dialog,
so activation cannot replace the document or bypass recovery/close decisions.
Selection and undo history remain owned by that editor. Desktop uses the
confirmed file binding to find an existing Text window by account/full path,
restores it and selects its workspace. Reopening does not read or repin its
server revision, even when another browser changed or removed that file. Normal
Save revision checks still protect against overwriting changed server content.

Save As moves this window's activation identity to its acknowledged new path;
the original path can open separately. Different folders with the same basename
and untitled documents remain independent. Closing removes the window naturally;
reopening creates a new editor. The parent activation browser suite exercises
actual selection, undo/redo, minimized/rolled windows, workspaces, Save As,
concurrent Files opens, foreign-account refusal and server changes.

## WebOS compatibility

See [saving, recovery and commands on Intel graphics and software rendering](docs/webos-qa/RECOVERY.md).

[Saving files with mixed line endings](WEBOS-LINE-ENDINGS.md)
