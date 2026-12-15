# Saving a document with mixed line endings

A file copied from another editor can use different kinds of line breaks in the same document. Text asks how to save it only when those breaks differ.

1. Choose **Save As** to keep the original unchanged, or **Save** to update the open document.
2. Choose **LF** for Unix and macOS, **CRLF** for Windows or **CR** for an older application that requires it. Each button saves the document with that format for every line break.
3. Choose **Cancel** or press Escape to return to the draft. The existing file stays unchanged.

The next save uses the confirmed format. If saving fails, the next attempt asks again. Text preserves the UTF-8 byte order mark if one was present. Files with uniform line endings continue to save without this additional question.

## Commands

Call `inspect-document` with an empty object. Supply the returned `editToken` to `review-save-copy`. The user chooses the name and, if necessary, the line endings. Cancelling either dialog resolves with `{committed:false}`. A successful copy returns `{committed:true,path,dirty}` and switches the current document to that copy. Request a fresh token after cancellation. The command accepts no destination or line ending argument.

## Local checks

Chromium 141 ran the Files and Text application views with synthetic, isolated file stores on Intel UHD Graphics 620 and SwiftShader. The test exercised a shared UTF-8 document, duplicate-name handling, opening in Text, saving a separate copy and reopening the edited file at 390, 820 and 1366 CSS pixels. The smaller layouts used touch emulation. This test does not cover a real external recipient, account services or physical touch devices.
