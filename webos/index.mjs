import {createEditor} from '@webos/codemirror';
import {createTextLifecycle} from '../lifecycle.mjs';
import './style.css';
import {decodeText, encodeText} from './text-format.mjs';

/** One live CodeMirror document; local recovery never claims an account save. */
export function mount({instanceId, sessionId, resource = null, files, authority, authorize, signal, recovery = null, temporary = false, pickFolder, commands}) {
  if (!instanceId || !sessionId || !files || typeof authorize !== 'function') throw TypeError('Explicit Text instance, session, Storage and authorization required.');
  const documentId = crypto.randomUUID(), element = document.createElement('div'); element.className = 'webos-text';
  const toolbar = document.createElement('nav'), title = document.createElement('span'), status = document.createElement('div'), recoveryStatus = document.createElement('div'), surface = document.createElement('div');
  toolbar.setAttribute('aria-label', 'Text commands'); status.className = 'webos-text-status'; status.setAttribute('role', 'status'); recoveryStatus.className = 'webos-text-recovery'; surface.className = 'webos-text-editor';
  const events = new AbortController();
  // A successful Save As changes the target without replacing the window.
  // Keep this identity out of the app's public command arguments and results.
  let commandDocument = null;
  function invalidateDocument() {
    const prior = commandDocument;
    commandDocument = null;
    prior?.abort();
  }
  let editToken = crypto.randomUUID(), retryPath = null, saveConfirmed = false;
  function copyName(value) {
    const dot = value.lastIndexOf('.');
    const end = dot > value.lastIndexOf('/') + 1 ? dot : value.length;
    const base = value.slice(0, end);
    const match = / - copy(?: ([0-9]{1,5}))?$/.exec(base);
    const next = match ? base.slice(0, match.index) + ' - copy ' + (Number(match[1] || 1) + 1) : base + ' - copy';
    return next + value.slice(end);
  }
  let disposed = false, loaded = false, busy = false, loading = false, loadError = '', paused = false, path = resource?.path ?? null, revision = null, acceptedRevision, dialog = null,
    format = {bom:false, lineEnding:'\n', mixed:false}, lifecycle, timer, checkpointSequence = 0, recoveryState = recovery ? 'ready' : 'unavailable', closeIntent = null, needsCopy = false, recoveryDeferred = false;
  const editor = createEditor({parent: surface, path: path || 'Untitled.txt', followColorScheme: true, onChange: () => {
    if (disposed) return; editToken = crypto.randomUUID(); closeIntent = null; lifecycle?.changed();
    if (loaded) {
      if (saveConfirmed) showSaveResult();
      else if (!busy) status.textContent = needsCopy ? 'Use Save As to keep your edits in a separate file.' :
        editor.isClean() ? 'No unsaved changes.' : 'Unsaved changes.';
      render();
      clearTimeout(timer);
      timer = setTimeout(() => { void checkpoint().catch(() => {}); }, 250);
    }
  }}); editor.setReadOnly(true);
  function check() { if (disposed || signal?.aborted) throw new DOMException('Text view closed.', 'AbortError'); files.check(); }
  const inspect = () => Object.freeze({instanceId, sessionId, documentId, path, revision, dirty: loaded && !editor.isClean(), loaded, busy, loading, loadError, disposed, recovery: recoveryState, needsCopy});
  function render() {
    // On a narrow toolbar the end of a path may be hidden by the ellipsis.
    title.title = path || 'Untitled.txt';
    title.textContent = (editor.isClean() ? '' : '* ') + title.title;
    save.disabled = saveAs.disabled = busy || loading || !loaded; save.disabled ||= needsCopy;
    recover.hidden = !recoveryDeferred; recover.disabled = loading;
    retry.hidden = !loadError || loaded; retry.disabled = loading;
  }
  lifecycle = createTextLifecycle({readState: () => ({dirty: loaded && !editor.isClean(), pending: busy}),
    pause() { paused = true; editor.setReadOnly(true); }, resume() { paused = false; editor.setReadOnly(!loaded); }});
  function recoveryNotice(state, message) { if (disposed) return; recoveryState = state; recoveryStatus.textContent = message; }
  function checkpoint() {
    clearTimeout(timer); if (!loaded || !recovery || disposed) return Promise.resolve();
    const sequence = ++checkpointSequence, dirty = !editor.isClean();
    recoveryNotice('writing', 'Updating local recovery…');
    const work = dirty ? recovery.write({text: editor.getText(), path, revision, format, ...(acceptedRevision ? {acceptedRevision} : {})}) : recovery.clear();
    return work.then(() => {
      if (sequence === checkpointSequence) recoveryNotice(dirty ? 'stored' : 'ready', dirty ? 'Local recovery draft updated on this browser. Not saved to your account.' : '');
    }, error => {
      if (sequence === checkpointSequence) recoveryNotice('failed', 'Local recovery unavailable: ' + error.message + ' Keep this window open and save your work.');
      throw error;
    });
  }
  function selectName(input) {
    const start = input.value.lastIndexOf('/') + 1, dot = input.value.lastIndexOf('.');
    input.focus();
    input.setSelectionRange(start, dot > start ? dot : input.value.length);
  }
  function ask({kind, initial = '', requested = false, commandSignal}) {
    commandSignal?.throwIfAborted();
    check(); if (dialog) throw Error('Finish the current Text dialog first.');
    const node = document.createElement('dialog'), form = document.createElement('form'), heading = document.createElement('h2'); node.className = 'webos-text-dialog'; node.dataset.kind = kind;
    heading.textContent = kind === 'endings' ? 'Choose line endings' : kind === 'path' ? 'Save As' : kind === 'recovery' ? 'Recover unsaved Text?' : 'Unsaved changes';
    heading.id = 'text-dialog-' + crypto.randomUUID(); node.setAttribute('aria-labelledby', heading.id); form.append(heading);
    let input;
    const pending = new AbortController();
    if (kind === 'path') {
      const label = document.createElement('label');
      label.textContent = temporary ? 'Temporary file path' : 'Account file path';
      input = document.createElement('input');
      input.value = initial; input.required = true; input.autocomplete = 'off';
      label.append(input);
      if (requested || needsCopy) {
        const hint = document.createElement('p');
        hint.textContent = requested ? 'An app command requested a copy. Check the name and folder before saving.' :
          'The original changed or is unavailable. Choose a different file to keep both versions.';
        form.append(hint);
      }
      form.append(label);
      if (pickFolder) {
        const browse = document.createElement('button'), location = document.createElement('p');
        browse.type = 'button'; browse.textContent = 'Choose folder…';
        location.setAttribute('role', 'status');
        function showFolder() {
          location.textContent = ['My files', ...input.value.split('/').slice(0,-1)].join(' → ');
        }
        input.addEventListener('input', showFolder);
        showFolder();
        browse.addEventListener('click', async () => {
          const before = input.value;
          browse.disabled = true;
          try {
            const folder = await pickFolder(pending.signal);
            if (pending.signal.aborted || folder === null) return;
            check();
            if (before !== input.value) throw Error('The name changed. Choose a folder again.');
            const name = before.split('/').at(-1);
            input.value = folder === '/' ? name : folder.slice(1) + '/' + name;
            showFolder(); selectName(input);
          } catch (error) {
            if (!pending.signal.aborted) location.textContent = error.message;
          } finally { browse.disabled = false; }
        });
        form.append(browse, location);
      }
    }
    else if (kind === 'endings') {
      const hint = document.createElement('p');
      hint.id = heading.id + '-hint';
      hint.textContent = 'This document uses different types of line breaks. Choose one style for every line break in ' + initial +
        '. ' + (initial === path ? 'This will update the original file.' : 'The original file will stay unchanged.');
      node.setAttribute('aria-describedby', hint.id);
      form.append(hint);
    }
    else { const message = document.createElement('p'); message.textContent = kind === 'recovery' ? 'A local recovery draft for ' + (initial || 'an untitled document') + ' is available in this browser. It is not a confirmed account save.' : 'Save changes before closing this document?'; form.append(message); }
    node.append(form); element.append(node);
    return new Promise(resolve => {
      const finish = value => { if (dialog !== cancel) return; dialog = null; pending.abort(); signal?.removeEventListener('abort', cancel); commandSignal?.removeEventListener('abort', cancel); node.close(); node.remove(); resolve(value); };
      const cancel = () => finish(null); dialog = cancel;
      // Focus Cancel first so a repeated Enter cannot silently change the file.
      const choices = kind === 'endings' ? [
        ['cancel', 'Cancel'], ['lf', 'Save with LF (Unix and macOS)'],
        ['crlf', 'Save with CRLF (Windows)'], ['cr', 'Save with CR (legacy)']
      ] : kind === 'path' ? [['save', 'Save'], ['cancel', 'Cancel']] : kind === 'recovery' ? [['recover', 'Recover draft'], ['discard', 'Discard draft'], ['cancel', 'Later']] : [['save', needsCopy ? 'Save As' : 'Save'], ['discard', 'Discard'], ['cancel', 'Cancel']];
      for (const [value, text] of choices) {
        const button = document.createElement('button'); button.type = 'button'; button.textContent = text;
        button.addEventListener('click', event => {
          if (commandSignal && value !== 'cancel' && (!event.isTrusted || commandSignal.aborted)) return;
          if (value === 'save' && input && !input.reportValidity()) return; finish(value === 'cancel' ? null : input ? input.value : value); }); form.append(button);
      }
      form.addEventListener('submit', event => { event.preventDefault(); if (!commandSignal && input?.reportValidity()) finish(input.value); });
      node.addEventListener('cancel', event => {event.preventDefault(); cancel();}); signal?.addEventListener('abort', cancel, {once:true}); commandSignal?.addEventListener('abort', cancel, {once:true}); node.showModal(); if (input) selectName(input);
    });
  }
  function showSaveResult() {
    const message = editor.isClean()
      ? (temporary ? 'Saved to temporary Files. Download a copy before reloading.' : 'Saved to your account.')
      : 'Saved revision. Newer edits remain unsaved.';
    if (status.textContent !== message) status.textContent = message;
  }
  const operations = {
    retry: () => initialize(),
    inspect: () => ({...inspect(), text: editor.getText()}),
    replace({from, to, text}) { if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > editor.getText().length || typeof text !== 'string') throw TypeError('Valid text range required.'); editor.replace(from, to, text); return {status:'edited'}; },
    undo() {editor.undo(); return {status:'undone'};},
    redo() {editor.redo(); return {status:'redone'};},
    async save({destination = null} = {}, chosenEnding, commandSignal) {
      if (busy) throw Error('A save is already running.');
      if (destination !== null && (typeof destination !== 'string' || !destination || destination.startsWith('/') || destination.split('/').some(part => !part || part === '.' || part === '..' || part.startsWith('.') || /[\0\\]/.test(part)))) throw TypeError('Relative file path required.');
      const target = destination || path; if (!target) throw Error('Choose Save As for a new document.');
      if (needsCopy && target === path) throw Error('The saved file changed or could not be verified. Use Save As to keep your edits.');
      const previous = destination && destination !== path ? null : revision;
      // Keep the draft's original format until Storage acknowledges the write.
      const outputFormat = format.mixed && chosenEnding
        ? {...format, mixed: false, lineEnding: chosenEnding}
        : format;
      const snapshot = editor.snapshot(), text = snapshot.toString(); busy = true; closeIntent = null; lifecycle.changed(); render(); status.textContent = temporary ? 'Saving to temporary Files…' : 'Saving to your account…';
      try {
        const writeSignal = commandSignal && signal ? AbortSignal.any([signal, commandSignal]) : commandSignal ?? signal;
        writeSignal?.throwIfAborted();
        const result = await files.write(target, encodeText(text, outputFormat), previous, {
          signal:writeSignal, ...(previous && acceptedRevision ? {previousRevision:acceptedRevision} : {})
        });
        check();
        if (!/^[0-9a-f]{64}$/.test(result.sha256 || '')) throw Error('Invalid save confirmation.');
        format = outputFormat;
        path = target; revision = result.sha256; acceptedRevision = result.acceptedRevision; needsCopy = false; retryPath = null; editToken = crypto.randomUUID(); editor.setPath(path); editor.markSaved(snapshot);
        invalidateDocument();
        lifecycle.changed();
        // The editor stays writable while the local recovery journal drains.
        // A keystroke during this wait must immediately replace the success message.
        saveConfirmed = true;
        showSaveResult();
        await checkpoint().catch(() => {});
        if (!disposed) showSaveResult();
        return {status:'saved', path, revision, dirty: !editor.isClean()};
      } catch (error) {
        notifySave(error, target);
        throw error;
      }
      finally {
        saveConfirmed = false;
        busy = false;
        if (!disposed) { lifecycle.changed(); render(); }
      }
    }
  };
  // Programmatic callers cannot supply the human's line ending choice.
  function execute(request, candidate) { return dispatch(request, candidate); }
  async function dispatch(request, candidate, chosenEnding, commandSignal) {
    commandSignal?.throwIfAborted();
    check(); if (!loaded && request?.operation !== 'retry') throw Error('Document is not ready.');
    if (request?.instanceId !== instanceId || request.sessionId !== sessionId || request.documentId !== documentId || !Object.hasOwn(operations, request.operation)) throw Error('Explicit current Text instance, session and document required.');
    const args = structuredClone(request.args || {}), operation = request.operation;
    const capturedPath = path, capturedRevision = revision, capturedAccepted = acceptedRevision, capturedDocument = editor.snapshot();
    if (await authorize(candidate, {instanceId, sessionId, documentId, operation, path: capturedPath, destination: args.destination ?? null}) !== true) throw Error('Text operation denied.');
    check();
    commandSignal?.throwIfAborted();
    if (dialog && operation !== 'inspect') throw Error('Finish the current Text dialog first.');
    if (paused && operation !== 'inspect') throw Error('Text is paused while the desktop closes this view.');
    if (path !== capturedPath || revision !== capturedRevision || acceptedRevision !== capturedAccepted || editor.snapshot() !== capturedDocument) throw Error('Text document changed while authorization was pending.');
    return operations[operation](args, chosenEnding, commandSignal);
  }
  const run = (operation, args = {}, chosenEnding, commandSignal) => dispatch({instanceId, sessionId, documentId, operation, args}, authority, chosenEnding, commandSignal);
  function notify(error) { if (!disposed && error.name !== 'AbortError' && !loadError) status.textContent = error.message; }
  function notifySave(error, target = path) {
    if (disposed || error.name === 'AbortError' || loadError) return;
    if (error.outcome === 'unknown') {
      status.textContent = 'Save outcome unknown. Check Files before retrying.';
    } else if (error.status === 401) {
      status.textContent = 'Not saved. Your session ended. Copy any unsaved edits, then reload WebOS and sign in again.';
    } else if (error.status === 409) {
      if (target === path) { needsCopy = true; invalidateDocument(); }
      retryPath = copyName(target);
      render();
      status.textContent = target === path
        ? 'Not saved. The saved file changed. Use Save As to keep your edits in a separate file.'
        : 'Not saved. That path already exists. Choose a different name or folder in Save As.';
    } else {
      status.textContent = 'Not saved: ' + error.message;
    }
  }
  async function saveDocument(asCopy = false, requested = false, commandSignal) {
    if (dialog || !loaded || loading || paused || busy) return false;
    const token = editToken;
    let destination;
    try {
      const initial = retryPath || (path && (asCopy || needsCopy) ? copyName(path) : path || 'Untitled.txt');
      destination = asCopy || !path || needsCopy ? await ask({kind:'path', initial, requested, commandSignal}) : undefined;
      if (destination === null) return false;
      if (destination && destination !== path) {
        const name = destination.split('/').at(-1);
        const currentName = path?.split('/').at(-1) ?? '';
        const suffix = currentName.lastIndexOf('.');
        if (name && !name.includes('.')) destination += suffix > 0 ? currentName.slice(suffix) : '.txt';
      }
      if (token !== editToken) throw Error('Document changed while choosing a file. Review it and try again.');
      // Compare after adding the extension so both "notes" and "notes.txt"
      // are protected when the open file is notes.txt. Ordinary Save has no destination.
      if (destination !== undefined && destination === path) throw Error('Choose a different name or folder to save a copy.');
      let chosenEnding;
      if (format.mixed) {
        const choice = await ask({kind:'endings', initial: destination || path, commandSignal});
        if (choice === null) return false;
        if (token !== editToken) throw Error('Document changed while choosing line endings. Review it and try again.');
        chosenEnding = {lf:'\n', crlf:'\r\n', cr:'\r'}[choice];
      }
      const result = await run('save', destination === undefined ? {} : {destination}, chosenEnding, commandSignal);
      return requested ? result : editor.isClean();
    } catch (error) {
      notifySave(error, destination);
      if (requested) throw error;
      return false;
    }
  }
  function button(text, callback) { const node = document.createElement('button'); node.type = 'button'; node.textContent = text; node.addEventListener('click', () => Promise.resolve().then(callback).catch(notify), {signal: events.signal}); toolbar.append(node); return node; }
  const save = button('Save', () => saveDocument()), saveAs = button('Save As', () => saveDocument(true)); button('Undo', () => run('undo')); button('Redo', () => run('redo'));
  const recover = button('Recover draft', () => run('retry')), retry = button('Retry', () => run('retry')); recover.hidden = retry.hidden = true; toolbar.append(title); element.append(toolbar, surface, status, recoveryStatus);
  element.addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); if (!dialog) saveDocument(event.shiftKey).catch(notify); } }, {signal: events.signal});
  const removeCommands = [];
  if (commands && !temporary && !signal?.aborted) {
    if (commands.bindDocument) {
      const unbind = commands.bindDocument(() => {
        check();
        if (!loaded || loading || paused || loadError) return null;
        commandDocument ??= new AbortController();
        return commandDocument.signal;
      });
      removeCommands.push(() => { unbind(); invalidateDocument(); });
    }
    const available = () => {
      check();
      if (!loaded || loading || paused || busy || dialog) throw Error('Wait for Text to finish the current operation.');
    };
    removeCommands.push(commands.register({
      id:'inspect-document', description:'Inspect the active Text file name, draft state and edit token. Does not return document contents.',
      parameters:{type:'object', properties:{}, additionalProperties:false}
    }, (args, context) => {
      context?.signal?.throwIfAborted();
      available();
      if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length) throw TypeError('No arguments expected.');
      return {path, dirty:!editor.isClean(), needsCopy, editToken};
    }));
    removeCommands.push(commands.register({
      id:'review-save-copy', description:'Ask the user to name and confirm a separate Text file. Saving switches the editor to that file.',
      parameters:{type:'object', properties:{
        editToken:{type:'string', description:'Use the token from inspect-document for this window.'}
      }, required:['editToken'], additionalProperties:false}
    }, async (args, context) => {
      context?.signal?.throwIfAborted();
      available();
      if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length !== 1 ||
          !Object.hasOwn(args, 'editToken') || typeof args.editToken !== 'string') {
        throw TypeError('Supply only the current Text edit token.');
      }
      if (args.editToken !== editToken) throw Error('The document changed. Inspect it again.');
      editToken = crypto.randomUUID();
      const result = await saveDocument(true, true, context?.signal);
      if (!result) context?.signal?.throwIfAborted();
      return result ? {committed:true,path:result.path,dirty:result.dirty} : {committed:false};
    }));
  }
  // Only the account adapter can present a second approved version. This is
  // deliberately absent from both the public command list and document data.
  async function reviewVersion(file, candidate) {
    check();
    if (!authority || candidate !== authority || temporary || !path || file.path !== path ||
        !/^[a-f0-9]{64}$/.test(file.sha256) || busy || loading || dialog || paused || recoveryDeferred) {
      throw Error('Finish the current Text operation first.');
    }
    if (!loaded) {
      if (!loadError || !editor.isClean()) throw Error('Text is not ready to retry.');
      // Reuse this empty editor. The original launch revision is obsolete,
      // but the new read must still match both freshly approved identifiers.
      resource = {path, sha256:file.sha256, acceptedRevision:file.acceptedRevision};
      await initialize();
      check();
      if (!loaded || loadError || file.path !== path || revision !== file.sha256 ||
          (file.acceptedRevision && acceptedRevision !== file.acceptedRevision)) {
        throw Error('Review the document in Text.');
      }
      return 'opened';
    }
    if (needsCopy || revision !== file.sha256 ||
        (file.acceptedRevision != null && file.acceptedRevision !== acceptedRevision)) {
      needsCopy = true;
      editToken = crypto.randomUUID();
      invalidateDocument();
      status.textContent = 'The saved file changed. This window still shows the earlier version. ' +
        'Use Save As to keep a copy, or close and reopen the file to see the latest version.';
      render();
      return 'stale';
    }
    return 'activated';
  }
  async function initialize() {
    check(); if (loaded) throw Error('The document is already open.'); if (loading) throw Error('The document is still loading.');
    loading = true; invalidateDocument(); loadError = ''; render();
    try {
      let draft;
      if (recovery) { try { draft = await recovery.load(); check(); } catch (error) { check(); recoveryNotice('failed', 'Local recovery unavailable: ' + error.message); } }
      if (draft) {
        const choice = await ask({kind:'recovery', initial: draft.path}); check();
        if (!choice) { recoveryDeferred = true; status.textContent = 'Local draft retained. Choose Recover draft to review it.'; render(); return; }
        recoveryDeferred = false;
        if (choice === 'recover') {
          path = draft.path; revision = draft.revision; acceptedRevision = draft.acceptedRevision; format = draft.format;
          if (path) {
            try {
              const current = await files.version(path);
              needsCopy = current.sha256 !== revision || current.acceptedRevision !== acceptedRevision;
            } catch { needsCopy = true; }
            check();
          }
          editor.replaceDocument(draft.text, path || 'Untitled.txt'); editor.markSaved(null);
          loaded = true; editor.setReadOnly(false); lifecycle.changed();
          status.textContent = needsCopy ? 'Recovered local draft. The server file changed or is unavailable; use Save As to keep this copy.' : 'Recovered local draft. Changes are not saved to your account.';
          await checkpoint().catch(() => {}); render(); return;
        }
        await recovery.clear(); check();
      }
      if (path) {
        const result = await files.read(path); check();
        if (!resource.restore && ((resource.sha256 && result.sha256 !== resource.sha256) ||
            (resource.acceptedRevision != null && result.acceptedRevision !== resource.acceptedRevision))) throw Error('File changed before opening. Close this view, refresh Files and open the current file.');
        const bytes = result.data instanceof Blob ? new Uint8Array(await result.data.arrayBuffer()) : result.data; check(); format = decodeText(bytes); editor.replaceDocument(format.text, path); revision = result.sha256; acceptedRevision = result.acceptedRevision;
      }
      check(); loaded = true; editor.setReadOnly(false);
      status.textContent = temporary
        ? 'Temporary Files. Download a copy before reloading.'
        : path ? 'Account document ready.' : 'New document. Save it to your account.';
      lifecycle.changed(); render();
    } catch(error) {
      if (!disposed && error.name !== 'AbortError') { loadError = error.message; status.textContent = 'Could not open ' + (path || 'this document') + ': ' + error.message + ' Retry when it is available.'; }
      throw error;
    } finally { loading = false; if (!disposed) render(); }
  }
  const ready = initialize(); ready.catch(() => {});
  const persist = () => { if (!disposed && loaded) void checkpoint().catch(() => {}); };
  const visibility = () => { if (document.hidden) persist(); };
  document.addEventListener('visibilitychange', visibility); globalThis.addEventListener?.('pagehide', persist);
  function dispose() { if (disposed) return; disposed = true; clearTimeout(timer); for (const off of removeCommands) off(); dialog?.(); events.abort(); recovery?.close(); lifecycle.close(); document.removeEventListener('visibilitychange', visibility); globalThis.removeEventListener?.('pagehide', persist); signal?.removeEventListener('abort', dispose); editor.destroy(); element.remove(); }
  signal?.addEventListener('abort', dispose, {once:true}); if (signal?.aborted) dispose(); render();
  const publicLifecycle = Object.freeze({...lifecycle, async commitClose() {
    if (disposed) return true;
    if (busy) throw Error('Wait for the current save before closing.');
    if (loaded && !editor.isClean() && closeIntent !== editor.snapshot()) throw Error('Text changed after close confirmation.');
    const wasPaused = paused; paused = true; editor.setReadOnly(true); clearTimeout(timer);
    try { if (loaded) await recovery?.clear(); recovery?.close(); return true; }
    catch (error) { paused = wasPaused; editor.setReadOnly(paused || !loaded); notify(error); throw error; }
  }});
  const bindingSnapshot = () => Object.freeze({documentId, path, revision, loaded, ...(acceptedRevision ? {acceptedRevision} : {})});
  const fileBinding = Object.freeze({snapshot: bindingSnapshot, subscribe(listener) {
    if (typeof listener !== 'function') throw TypeError('File binding listener required.');
    let previous = bindingSnapshot();
    return lifecycle.subscribe(() => { const next = bindingSnapshot();
      if (next.path === previous.path && next.revision === previous.revision && next.acceptedRevision === previous.acceptedRevision && next.loaded === previous.loaded) return;
      previous = next; listener(next);
    });
  }});
  return Object.freeze({element, ready, inspect, execute, fileBinding, reviewVersion, retry: () => run('retry'), focus() {check(); if (!loaded || dialog) return false; editor.focus(); return true;}, lifecycle: publicLifecycle, dispose, async requestClose() {
    check(); closeIntent = null;
    if (busy) {status.textContent = 'Wait for the current save before closing.'; return false;}
    if (!loaded || editor.isClean()) return true;
    await checkpoint().catch(() => {});
    const snapshot = editor.snapshot(), choice = await ask({kind:'close'});
    if (choice === 'discard') { if (editor.snapshot() !== snapshot) { status.textContent = 'Document changed during confirmation. Review the newer edits.'; return false; } closeIntent = snapshot; return true; }
    if (choice === 'save') {try {return await saveDocument();}catch(error) {notify(error);}}
    return false;
  }});
}
