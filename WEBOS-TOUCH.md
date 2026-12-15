# Saving on touch screens

Open Text Editor in Office. Type a note and choose Save. Cancel keeps the text in the editor. Save As creates a named copy. To check that a document is available in the account, sign out and sign back in, choose System Tools → Files, select the document and choose Open.

## Tested on December 15, 2026

Chromium 141 ran the editor with Intel UHD 620 graphics and SwiftShader software rendering. Desktop, tablet and phone checks used 1366×768, 820×1180 and 390×844 viewports. A fresh browser session downloaded each saved document and reopened it with identical text. The touch toolbar uses buttons at least 44 CSS pixels tall.

An agent can call `inspect-document` in a signed-in editor, then request `review-save-copy` using the returned `editToken`. The user names and confirms the copy. Cancellation consumes the token. Inspect again before retrying. These commands do not expose document contents or allow silent overwrites.

These checks cover plain text, undo, redo, cancellation and saving across sessions. They do not establish screen reader support or performance on physical phones.
