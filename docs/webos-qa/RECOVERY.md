# Text Editor save and recovery

On a keyboard, launch Text Editor and start typing. On touchscreens, tap the page to open the keyboard. Save As lets you browse folders or enter a relative path. While the dialog is open, Cancel keeps your edit and leaves the original file alone, even if you pressed Ctrl+S or Command+S. If another session saved first, keep your version with Save As. The suggested name keeps the file extension.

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
