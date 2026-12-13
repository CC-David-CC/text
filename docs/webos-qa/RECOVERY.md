# Text Editor save and recovery

On a keyboard, launch Text Editor and start typing. On touchscreens, tap the page to open the keyboard. An asterisk before the path marks unsaved edits. Hover over a shortened toolbar label to read the full path.

Use **Save** to update the current file. **Save As** suggests a separate name in the same folder and selects the name for editing. Typing a replacement keeps the folder and extension. Change either by editing the full path, or use **Choose folder**. After saving a copy, you continue editing the new file. If another session changed the original, use **Save As** to keep both versions.

The original stays untouched if you press Ctrl+S or Command+S during the dialog, cancel, or try to use its name in the same folder. Edits made while an earlier save finishes are marked unsaved. Save again to include them.

## Signed-in commands

Look up the Text window in `codiDesktopCommands.list()`. Pass its `windowId`, the command name and `args` to `codiDesktopCommands.execute`.

| Command | Input | Result |
| --- | --- | --- |
| `inspect-document` | `{}` | `path` (null for an untitled file), `dirty`, `needsCopy`, `editToken`. Document contents stay private. |
| `review-save-copy` | Only the current `editToken` | Opens the same Save As dialog. A person selects and confirms a new file. Cancel returns `{committed:false}`. Success returns `{committed:true,path,dirty}` and switches to the new file. |

Inspect again after editing or canceling. A used token, stale window, extra argument, replaced account, unavailable document or pending dialog prevents the request. The command cannot supply a destination or overwrite the original. File creation can fail on a conflict. The document retains the edits. Temporary guest windows expose neither command.

## Local WebOS tests on 2026-12-12

Chromium 141 passed on Intel UHD 620 at 390 and 1366 CSS pixels and on SwiftShader at 390, 820 and 1366. Narrow layouts used touch emulation. A dedicated GPU was unnecessary for these workflows.

* Saved a first file in under six seconds in automated runs. Opened the same file in two sessions, canceled a shortcut during Save As, and downloaded the unchanged original. A stale write was refused.
* Canceled and confirmed a command request, verified both copies byte for byte in Files, and checked another account could see neither.
* Reloaded an unsaved draft after another session edited the original. Deferred recovery, restored the draft, canceled close, saved a separate copy and reloaded without a stale draft.

Run `node --experimental-vm-modules --test tests/*.test.mjs` for the component regression tests. Browser tests used the WebOS adapter and disposable local storage. These results cover Chromium and emulated layouts. Physical keyboard overlays, screen readers and other browsers still need review. See [the earlier phone session](PHONE.md).

## WebOS desktop checks on December 13, 2026

Checks covered a first save, a cancelled dialog, the original name typed
without its extension and reopening the edited copy. The two downloads
matched the original and edited text separately. With an account, a stale
agent request was refused and a current request opened the same dialog.
The user could cancel without losing edits.

These workflows passed in Chromium 141 with Intel UHD 620 graphics and with
SwiftShader software rendering. Tests used 1366 px desktop and emulated
390 px touch layouts on both renderers, plus an 820 px software layout.
Physical phone testing and broader compatibility remain open.
