/** Real Text command boundary with a synthetic editor; no formatting-fidelity claim. */
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';

class Element extends EventTarget {
  children = [];
  dataset = {};
  append(...values) { this.children.push(...values); }
  setAttribute() {}
  remove() {}
  focus() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
  reportValidity() { return Boolean(this.value); }
  click() { this.dispatchEvent(new Event('click')); }
  setSelectionRange(start, end) { this.selection = [start, end]; }
}

async function fixture(policy, {resource = {path: 'first.txt', sha256: 'a'.repeat(64)}, read, write, version, waitReady = true, commands, recovery = null, temporary = false} = {}) {
  const authority = {}, writes = [];
  let changed;
  let text = '', snapshot = {toString: () => ''}, saved = snapshot;
  const setText = value => { text = value; snapshot = {toString: () => value}; };
  const editor = {setReadOnly() {}, setPath() {}, destroy() {}, undo() {}, redo() {},
    replaceDocument(value) {setText(value); saved = snapshot;}, getText: () => text, snapshot: () => snapshot,
    isClean: () => snapshot === saved, markSaved: value => { saved = value; },
    replace(from, to, value) { setText(text.slice(0, from) + value + text.slice(to)); changed?.(); }};
  const document = Object.assign(new EventTarget(), {createElement: () => new Element()});
  const context = vm.createContext({document, crypto: {randomUUID}, setTimeout, clearTimeout,
    AbortController, DOMException, structuredClone, Blob, Uint8Array, TextDecoder, TextEncoder});
  const module = new vm.SourceTextModule(await readFile(new URL('../webos/index.mjs', import.meta.url), 'utf8'), {context});
  await module.link(async name => {
    if (name === '@webos/codemirror') return new vm.SyntheticModule(['createEditor'], function () { this.setExport('createEditor', options => { changed = options.onChange; return editor; }); }, {context});
    if (name === './style.css') return new vm.SyntheticModule([], () => {}, {context});
    assert(['./text-format.mjs', '../lifecycle.mjs'].includes(name));
    const url = name === './text-format.mjs' ? '../webos/text-format.mjs' : '../lifecycle.mjs';
    return new vm.SourceTextModule(await readFile(new URL(url, import.meta.url), 'utf8'), {context});
  });
  await module.evaluate();
  const view = module.namespace.mount({instanceId: 'text-1', sessionId: 'session-1', authority,
    resource, commands, recovery, temporary,
    authorize: policy,
    files: {check() {}, version, async read(...args) {return read ? read(...args) : {data: new TextEncoder().encode('original'), sha256: 'a'.repeat(64)};},
      async write(...args) {writes.push(args); return write ? write(...args) : {sha256: 'b'.repeat(64)};}}});
  if (waitReady) await view.ready;
  const run = (operation, args = {}) => view.execute({instanceId: 'text-1', sessionId: 'session-1', documentId: view.inspect().documentId, operation, args}, authority);
  return {view, run, editor, writes};
}

test('a pending save cannot inherit a different file binding from Save As', async t => {
  let entered, approve;
  const waiting = new Promise(resolve => { entered = resolve; });
  const f = await fixture(async (_, request) => {
    if (request.operation === 'save' && request.destination === null) { entered(); return new Promise(resolve => { approve = resolve; }); }
    return true;
  });
  t.after(() => f.view.dispose());
  const pending = f.run('save'); await waiting;
  await f.run('save', {destination: 'second.txt'}); approve(true);
  await assert.rejects(pending, /changed while authorization/i);
  assert.equal(f.writes.length, 1); assert.equal(f.writes[0][0], 'second.txt');
});

test('a pending range edit cannot use positions from an older live document', async t => {
  let entered, approve;
  const waiting = new Promise(resolve => { entered = resolve; });
  const f = await fixture(async () => { entered(); return new Promise(resolve => { approve = resolve; }); });
  t.after(() => f.view.dispose());
  const pending = f.run('replace', {from: 0, to: 4, text: 'agent'}); await waiting;
  f.editor.replace(0, 0, 'human '); approve(true);
  await assert.rejects(pending, /changed while authorization/i);
  assert.equal(f.editor.getText(), 'human original'); assert.equal(f.writes.length, 0);
});

test('an unchanged authorized save still confirms the exact account file', async t => {
  const f = await fixture(() => true); t.after(() => f.view.dispose());
  const result = await f.run('save');
  assert.equal(result.status, 'saved'); assert.equal(result.path, 'first.txt');
  assert.equal(f.writes[0][2], 'a'.repeat(64));
});

test('file binding publishes confirmed Save As and ordinary Save revisions without document bytes', async t => {
  let count = 0;
  const f = await fixture(() => true, {write: () => ({sha256: (++count === 1 ? 'b' : 'c').repeat(64)})}); t.after(() => f.view.dispose());
  const updates = [], off = f.view.fileBinding.subscribe(value => updates.push(value)); t.after(off);
  assert(Object.isFrozen(f.view.fileBinding.snapshot()));
  await f.run('save', {destination:'second.txt'}); await f.run('save');
  assert.deepEqual(updates.map(x => [x.path,x.revision]), [['second.txt','b'.repeat(64)],['second.txt','c'.repeat(64)]]);
  assert(updates.every(x => Object.keys(x).sort().join(',') === 'documentId,loaded,path,revision'));
});

test('rejected Save As retains the previous binding and unsaved text', async t => {
  const f = await fixture(() => true, {write: () => {throw Error('Destination exists');}}); t.after(() => f.view.dispose());
  const before = f.view.fileBinding.snapshot(), updates=[]; f.view.fileBinding.subscribe(v=>updates.push(v));
  f.editor.replace(0,0,'unsaved '); await assert.rejects(f.run('save',{destination:'collision.txt'}),/exists/);
  assert.equal(f.view.fileBinding.snapshot().path,before.path); assert.equal(f.view.fileBinding.snapshot().revision,before.revision);
  assert.equal(updates.length,0); assert.equal(f.editor.getText(),'unsaved original'); assert(f.view.inspect().dirty);
});

test('a delayed save publishes its confirmed file identity while newer edits remain dirty', async t => {
  let approve, entered;const waiting=new Promise(resolve=>{entered=resolve;});
  const f = await fixture(() => true,{write:()=>{entered();return new Promise(resolve=>{approve=resolve;});}});t.after(()=>f.view.dispose());
  const pending=f.run('save',{destination:'copy.txt'});await waiting;f.editor.replace(0,0,'newer ');approve({sha256:'b'.repeat(64)});await pending;
  assert.equal(new TextDecoder().decode(f.writes[0][1]),'original');assert(f.view.inspect().dirty);
  assert.equal(f.view.fileBinding.snapshot().path,'copy.txt');assert.equal(f.view.fileBinding.snapshot().revision,'b'.repeat(64));
});

test('layout restoration reads current bytes while an explicit selected revision stays exact', async t => {
  const read=()=>({data:new TextEncoder().encode('current server text'),sha256:'c'.repeat(64)});
  const restored=await fixture(()=>true,{resource:{path:'first.txt',sha256:'a'.repeat(64),restore:true},read});t.after(()=>restored.view.dispose());
  assert.equal(restored.view.inspect().revision,'c'.repeat(64));assert.equal(restored.editor.getText(),'current server text');
  const exact=await fixture(()=>true,{read,waitReady:false});t.after(()=>exact.view.dispose());
  await assert.rejects(exact.view.ready,/changed before opening/);assert.equal(exact.view.inspect().loaded,false);
});

test('missing file retains its identity and retries in the same document when it returns', async t => {
  let available=false;const f=await fixture(()=>true,{resource:{path:'missing.txt',restore:true},waitReady:false,
    read:()=>{if(!available)throw Error('File not found');return {data:new TextEncoder().encode('restored'),sha256:'c'.repeat(64)};}});t.after(()=>f.view.dispose());
  await assert.rejects(f.view.ready,/not found/);const before=f.view.inspect();assert.equal(before.path,'missing.txt');assert.equal(before.loaded,false);assert.match(before.loadError,/not found/);
  available=true;await f.run('retry');const after=f.view.inspect();assert.equal(after.documentId,before.documentId);assert.equal(after.loaded,true);assert.equal(after.loadError,'');assert.equal(after.revision,'c'.repeat(64));
});

const tick = () => new Promise(resolve => setImmediate(resolve));
function commandScope() {
  const operations = new Map(), schemas = new Map();
  return {operations, schemas, register({id, parameters}, callback) {
    schemas.set(id, structuredClone(parameters));
    operations.set(id, callback);
    return () => operations.delete(id);
  }};
}

test('Save shortcuts in the Save As dialog never write the original before Cancel', async t => {
  const f = await fixture(() => true);
  t.after(() => f.view.dispose());
  f.editor.replace(0, 8, 'private draft');
  const root = f.view.element;
  assert.equal(root.children[2].textContent, 'Unsaved changes.');
  root.children[0].children[1].click();
  await tick();
  const dialog = root.children.at(-1);
  assert.equal(dialog.open, true);
  for (const key of [{ctrlKey:true}, {metaKey:true}, {ctrlKey:true, shiftKey:true}]) {
    const event = Object.assign(new Event('keydown', {cancelable:true}), {key:'s', ...key});
    root.dispatchEvent(event);
    assert(event.defaultPrevented);
    await tick();
    assert.equal(f.writes.length, 0);
  }
  await assert.rejects(f.run('save'), /dialog/);
  dialog.children[0].children.at(-1).click();
  await tick();
  assert.equal(dialog.open, false);
  assert.equal(f.editor.getText(), 'private draft');
  assert.equal(f.view.inspect().dirty, true);
  assert.equal(f.writes.length, 0);
});

test('After a conflicting save, a separate copy is proposed and uses create-only semantics', async t => {
  const f = await fixture(() => true, {write(path) {
    if (path === 'first.txt') throw Object.assign(Error('Conflict'), {status:409});
    return {sha256:'b'.repeat(64)};
  }});
  t.after(() => f.view.dispose());
  f.editor.replace(0, 0, 'changed ');
  await assert.rejects(f.run('save'), /Conflict/);
  assert.equal(f.view.inspect().needsCopy, true);
  await assert.rejects(f.run('save'), /Save As/);
  assert.equal(f.writes.length, 1);
  const root = f.view.element;
  root.children[0].children[1].click();
  await tick();
  const form = root.children.at(-1).children[0];
  assert.equal(form.children[2].children[0].value, 'first - copy.txt');
  form.children.at(-2).click();
  await tick();
  assert.equal(f.writes.length, 2);
  assert.equal(f.writes[1][0], 'first - copy.txt');
  assert.equal(f.writes[1][2], null);
  assert.equal(f.view.inspect().needsCopy, false);
});

test('a file copy retires the old command document even when returning to the same name', async t => {
  const commands = commandScope();
  let read,unbound = false;
  commands.bindDocument = callback => { read = callback; return () => { unbound = true; }; };
  const f = await fixture(() => true, {commands});
  t.after(() => f.view.dispose());
  const initial = read();
  assert(initial && !initial.aborted);
  f.editor.replace(0,0,'note ');
  assert.equal(read(),initial);
  await f.run('save',{destination:'second.txt'});
  assert(initial.aborted);
  const other = read();
  assert(!other.aborted);
  await f.run('save',{destination:'first.txt'});
  assert(other.aborted);
  const fresh = read();
  assert.notEqual(fresh,initial);
  assert(!fresh.aborted);
  f.view.dispose();
  assert(fresh.aborted && unbound);
});

test('Text advertises strict object parameters without exposing the edit token', async t => {
  const commands = commandScope();
  const f = await fixture(() => true, {commands});
  t.after(() => f.view.dispose());
  assert.deepEqual(commands.schemas.get('inspect-document'), {
    type:'object', properties:{}, additionalProperties:false
  });
  assert.deepEqual(commands.schemas.get('review-save-copy'), {
    type:'object', properties:{editToken:{type:'string', description:'Use the token from inspect-document for this window.'}},
    required:['editToken'], additionalProperties:false
  });
  const inspect = commands.operations.get('inspect-document');
  const review = commands.operations.get('review-save-copy');
  const {editToken} = inspect({});
  assert(!JSON.stringify([...commands.schemas]).includes(editToken));
  for (const args of [null, [], 'token', {editToken:1}, {editToken}]) {
    assert.throws(() => inspect(args), /No arguments/);
  }
  for (const args of [null, {}, [], {editToken:1}, Object.assign([], {editToken}),
      Object.assign(Object.create({editToken}), {destination:'elsewhere.txt'})]) {
    await assert.rejects(review(args), /Supply only/);
  }
  assert.equal(inspect({}).editToken, editToken);
  assert.equal(f.writes.length, 0);
});

test('Text command requests require a current edit token and human confirmation', async t => {
  const commands = commandScope();
  const f = await fixture(() => true, {commands});
  t.after(() => f.view.dispose());
  const inspect = commands.operations.get('inspect-document');
  const review = commands.operations.get('review-save-copy');
  const first = inspect({});
  assert.deepEqual(Object.keys(first).sort(), ['dirty', 'editToken', 'needsCopy', 'path']);
  assert.throws(() => inspect({text:true}), /No arguments/);
  f.editor.replace(0, 0, 'update ');
  await assert.rejects(review({editToken:first.editToken}), /changed/);
  const {editToken} = inspect({});
  await assert.rejects(review({editToken, destination:'other.txt'}), /Supply only/);
  const cancelled = review({editToken});
  f.view.element.children.at(-1).children[0].children.at(-1).click();
  assert.equal((await cancelled).committed, false);
  await assert.rejects(review({editToken}), /changed/);
  const copy = review({editToken:inspect({}).editToken});
  assert.equal(f.writes.length, 0);
  f.view.element.children.at(-1).children[0].children.at(-2).click();
  const result = await copy;
  assert.equal(result.path,'first - copy.txt');
  assert.equal(result.committed,true);
  assert.equal(f.writes.length,1);
  f.view.dispose();
  assert.equal(commands.operations.size,0);
});

test('Temporary files never expose registered Text commands', async t => {
  const commands = commandScope();
  const f = await fixture(() => true, {commands, temporary:true});
  t.after(() => f.view.dispose());
  assert.equal(commands.operations.size, 0);
});

test('ordinary Save As suggests a separate file in the same folder and only creates that copy', async t => {
  const path = 'Drafts/Project.py';
  const f = await fixture(() => true, {resource:{path, sha256:'a'.repeat(64)}});
  t.after(() => f.view.dispose());
  f.editor.replace(0, 0, 'changed ');
  const root = f.view.element;
  root.children[0].children[1].click();
  await tick();
  const form = root.children.at(-1).children[0];
  const field = form.children[1].children[0];
  assert.equal(field.value, 'Drafts/Project - copy.py');
  form.children.at(-2).click();
  await tick();
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0][0], 'Drafts/Project - copy.py');
  assert.equal(f.writes[0][2], null);
  assert.equal(f.view.fileBinding.snapshot().path, 'Drafts/Project - copy.py');
  assert.equal(f.view.inspect().dirty, false);
  assert.equal(root.children[0].children.at(-1).textContent, 'Drafts/Project - copy.py');
});

test('Save As cannot target the original even after automatic extension completion', async t => {
  for (const name of ['first.txt', 'first']) {
    const f = await fixture(() => true);
    t.after(() => f.view.dispose());
    f.editor.replace(0, 0, 'edited ');
    const root = f.view.element;
    root.children[0].children[1].click();
    await tick();
    const form = root.children.at(-1).children[0];
    form.children[1].children[0].value = name;
    form.children.at(-2).click();
    await tick();
    assert.equal(f.writes.length, 0);
    assert.equal(f.view.inspect().dirty, true);
    assert.match(root.children[2].textContent, /different name or folder/);
    assert.equal(f.view.inspect().path, 'first.txt');
    await f.run('save');
    assert.equal(f.writes.length, 1);
    assert.equal(f.writes[0][2], 'a'.repeat(64));
  }
});

test('Ctrl+Shift+S keeps guest scope and selects the suggested base name', async t => {
  const f = await fixture(() => true, {temporary:true, resource:{path:'Notes/Task - copy.txt', sha256:'a'.repeat(64)}});
  t.after(() => f.view.dispose());
  const root = f.view.element;
  root.dispatchEvent(Object.assign(new Event('keydown', {cancelable:true}), {key:'s', ctrlKey:true, shiftKey:true}));
  await tick();
  const form = root.children.at(-1).children[0];
  const field = form.children[1].children[0];
  assert.equal(field.value, 'Notes/Task - copy 2.txt');
  assert.equal(field.value.slice(...field.selection), 'Task - copy 2');
  form.children.at(-2).click();
  await tick();
  assert.equal(f.writes[0][0], 'Notes/Task - copy 2.txt');
  assert.equal(f.writes[0][2], null);
  assert.match(root.children[2].textContent, /temporary Files/);
});

test('while browser recovery finishes, a later edit replaces stale account confirmation immediately', async t => {
  let begin, finish;
  const started = new Promise(resolve => { begin = resolve; });
  const recovery = {
    async load() {}, close() {}, async write() {},
    clear() { begin(); return new Promise(resolve => { finish = resolve; }); }
  };
  const f = await fixture(() => true, {recovery});
  t.after(() => f.view.dispose());
  const root = f.view.element;
  f.editor.replace(0, 0, 'first ');
  const saving = f.run('save');
  await started;
  assert.equal(root.children[2].textContent, 'Saved to your account.');
  f.editor.replace(0, 0, 'newest ');
  assert.match(root.children[2].textContent, /Newer edits remain unsaved/);
  finish();
  const result = await saving;
  assert.equal(result.dirty, true);
  assert.equal(f.editor.getText(), 'newest first original');
  assert.equal(new TextDecoder().decode(f.writes[0][1]), 'first original');
  assert.equal(f.writes.length, 1);
  assert.match(root.children[2].textContent, /Newer edits remain unsaved/);
});

test('a long path cannot hide the unsaved marker and the complete path is available on hover', async t => {
  const path = 'Documents/Orchard/Project notes/Agenda for Tuesday.txt';
  const f = await fixture(() => true, {resource:{path, sha256:'a'.repeat(64)}});
  t.after(() => f.view.dispose());
  const title = f.view.element.children[0].children.at(-1);
  f.editor.replace(0, 0, 'edited ');
  assert.equal(title.textContent, '* ' + path);
  assert.equal(title.title, path);
  await f.run('save');
  assert.equal(title.textContent, path);
});

test('a collision advances the copy suggestion without authorizing a replacement', async t => {
  const f = await fixture(() => true, {write(name) {
    if (name === 'first - copy.txt') throw Object.assign(Error('Already exists'), {status:409});
    return {sha256:'d'.repeat(64)};
  }});
  t.after(() => f.view.dispose());
  f.editor.replace(0, 0, 'changed ');
  const root = f.view.element;
  for (const expected of ['first - copy.txt', 'first - copy 2.txt']) {
    root.children[0].children[1].click();
    await tick();
    const form = root.children.at(-1).children[0];
    assert.equal(form.children[1].children[0].value, expected);
    form.children.at(-2).click();
    await tick();
    if (f.writes.length === 1) {
      assert.equal(f.view.inspect().path, 'first.txt');
      assert.equal(f.view.inspect().dirty, true);
      assert.match(root.children[2].textContent, /already exists/);
    }
  }
  assert.equal(f.view.inspect().path, 'first - copy 2.txt');
  assert.equal(f.writes.length, 2);
  assert(f.writes.every(([name,, expected]) => name !== 'first.txt' && expected === null));
});

test('review-save-copy refuses the current file after the user edits the suggested path', async t => {
  const commands = commandScope();
  const f = await fixture(() => true, {commands});
  t.after(() => f.view.dispose());
  const {editToken} = commands.operations.get('inspect-document')({});
  const pending = commands.operations.get('review-save-copy')({editToken});
  const form = f.view.element.children.at(-1).children[0];
  form.children[2].children[0].value = 'first';
  form.children.at(-2).click();
  await assert.rejects(pending, /different name or folder/);
  assert.equal(f.writes.length, 0);
});

async function mixedDocument(t, options = {}) {
  const commands = commandScope();
  const f = await fixture(options.policy || (() => true), {
    commands, write: options.write, temporary: options.temporary,
    read: () => ({data: new TextEncoder().encode('\ufeffone\r\ntwo\n'), sha256:'a'.repeat(64)})
  });
  t.after(() => f.view.dispose());
  f.editor.replace(0,0,'edited ');
  const root = f.view.element;
  function choose(kind, label) {
    const modal = root.children.at(-1);
    assert.equal(modal.dataset.kind, kind);
    assert.equal(modal.open,true);
    const button = modal.children[0].children.find(child => child.textContent === label);
    assert(button, label);
    button.click();
  }
  return {...f, choose, save: () => root.children[0].children[0].click(),
    copy: () => commands.operations.get('review-save-copy')({editToken:commands.operations.get('inspect-document')({}).editToken})};
}

test('mixed endings require a human choice even with raw save arguments', async t => {
  const f = await mixedDocument(t);
  await assert.rejects(f.run('save', {lineEnding:'\n', chosenEnding:'\n'}), /Mixed line endings/);
  f.save(); await tick(); f.choose('endings','Cancel'); await tick();
  assert.equal(f.writes.length,0);
  assert.equal(f.view.inspect().dirty,true);
  const request = f.copy(); f.choose('path','Save'); await tick();
  f.choose('endings','Cancel');
  assert.equal((await request).committed,false);
  assert.equal(f.writes.length,0);
  assert.equal(f.view.inspect().path,'first.txt');
  assert.equal(f.view.inspect().dirty,true);
});

for (const [label, ending] of [['Save with LF (Unix and macOS)','\n'],['Save with CRLF (Windows)','\r\n'],['Save with CR (legacy)','\r']]) {
  test('mixed document preserves BOM and remembers confirmed ' + label, async t => {
    const f = await mixedDocument(t);
    f.save(); await tick(); f.choose('endings',label); await tick();
    assert.equal(f.writes.length,1);
    assert.equal(f.writes[0][2],'a'.repeat(64));
    assert.deepEqual(f.writes[0][1],new TextEncoder().encode('\ufeffedited one'+ending+'two'+ending));
    assert.equal(f.view.inspect().dirty,false);
    f.editor.replace(0,0,'again ');
    f.save(); await tick();
    assert.equal(f.writes.length,2);
    assert.equal(f.writes[1][2],'b'.repeat(64));
    assert.deepEqual(f.writes[1][1],new TextEncoder().encode('\ufeffagain edited one'+ending+'two'+ending));
  });
}

test('failed mixed save preserves format and asks again for an agent-reviewed copy', async t => {
  let attempt=0;
  const f = await mixedDocument(t,{write:()=>{if (++attempt===1) throw Error('Disconnected');return {sha256:'c'.repeat(64)};}});
  f.save(); await tick(); f.choose('endings','Save with LF (Unix and macOS)'); await tick();
  assert.equal(f.view.inspect().dirty,true);
  const request=f.copy(); f.choose('path','Save'); await tick();
  f.choose('endings','Save with CRLF (Windows)');
  const result=await request;
  assert.equal(result.committed,true);
  assert.equal(result.path,'first - copy.txt');
  assert.equal(f.writes.length,2);
  assert.equal(f.writes[1][2],null);
  assert.deepEqual(f.writes[1][1],new TextEncoder().encode('\ufeffedited one\r\ntwo\r\n'));
});

test('mixed save rejects a changed draft or a revoked permission during confirmation', async t => {
  let allowed=true;
  const f = await mixedDocument(t,{policy:(_,request)=>request.operation!=='save'||allowed});
  const request=f.copy(); f.choose('path','Save'); await tick();
  f.editor.replace(0,0,'different ');
  f.choose('endings','Save with CR (legacy)');
  await assert.rejects(request,/Document changed/);
  f.save(); await tick(); allowed=false; f.choose('endings','Save with LF (Unix and macOS)'); await tick();
  assert.equal(f.view.inspect().dirty,true);
  assert.equal(f.writes.length,0);
});

test('a cancelled mixed-ending close stays open without writing', async t => {
  const f=await mixedDocument(t,{temporary:true});
  const closing=f.view.requestClose(); await tick();
  f.choose('close','Save'); await tick();
  f.choose('endings','Cancel');
  assert.equal(await closing,false);
  assert.equal(f.view.inspect().dirty,true);
  assert.equal(f.writes.length,0);
});

test('an unchanged hash cannot replace the accepted revision on final open', async t => {
  const stamp='11111111-1111-1111-1111-111111111111.';
  const resource={path:'first.txt',sha256:'a'.repeat(64),acceptedRevision:stamp+'1'};
  for(const acceptedRevision of [undefined,stamp+'2']){
    const f=await fixture(()=>true,{resource,waitReady:false,read:()=>({
      data:new TextEncoder().encode('hidden'),sha256:resource.sha256,acceptedRevision})});
    t.after(()=>f.view.dispose());
    await assert.rejects(f.view.ready,/changed before opening/);
    assert.equal(f.editor.getText(),'');
    assert.equal(f.view.inspect().loaded,false);
  }
});

test('ordinary save uses the accepted revision, copy remains create-only',async t=>{
  const stamp='11111111-1111-1111-1111-111111111111.';
  const f=await fixture(()=>true,{read:()=>({data:new Uint8Array(),sha256:'a'.repeat(64),acceptedRevision:stamp+'1'}),
    write:()=>({sha256:'b'.repeat(64),acceptedRevision:stamp+'2'})});
  t.after(()=>f.view.dispose());
  f.editor.replace(0,0,'edit');
  await f.run('save');
  assert.equal(f.writes[0][3].previousRevision,stamp+'1');
  assert.equal(f.view.fileBinding.snapshot().acceptedRevision,stamp+'2');
  await f.run('save',{destination:'different.txt'});
  assert.equal(f.writes[1][2],null);
  assert.equal(f.writes[1][3].previousRevision,undefined);
});

test('revoking a pending chat copy dismisses the dialog and rejects late approval',async t=>{
  const commands=commandScope(),controller=new AbortController();
  const f=await fixture(()=>true,{commands});
  t.after(()=>f.view.dispose());
  f.editor.replace(0,0,'draft ');
  const inspect=commands.operations.get('inspect-document'),{editToken}=inspect({});
  const pending=commands.operations.get('review-save-copy')({editToken},{signal:controller.signal});
  const dialog=f.view.element.children.at(-1), save=dialog.children[0].children.at(-2);
  save.click();
  assert.equal(dialog.open,true);
  controller.abort();
  assert.equal(dialog.open,false);
  save.click();
  await assert.rejects(pending,{name:'AbortError'});
  assert.equal(f.writes.length,0);
  assert.equal(f.editor.getText(),'draft original');
  assert.notEqual(inspect({}).editToken,editToken);
});


test('a recovered guest draft without the current identity can only be saved separately', async t => {
  const stamp = '11111111-1111-4111-8111-111111111111.';
  const revision = 'a'.repeat(64);
  for (const acceptedRevision of [undefined, stamp+'1']) {
    const draft = {text:'unfinished edits', path:'first.txt', revision, acceptedRevision,
      format:{bom:false, mixed:false, lineEnding:'\n'}};
    const recovery = {async load(){return draft;}, async write(){}, async clear(){}, close(){}};
    const f = await fixture(() => true, {temporary:true, recovery, waitReady:false,
      version:async () => ({sha256:revision, acceptedRevision:stamp+'2'})});
    t.after(() => f.view.dispose());
    await tick();
    const form = f.view.element.children.at(-1).children[0];
    form.children.find(button => button.textContent === 'Recover draft').click();
    await f.view.ready;
    assert.equal(f.view.inspect().needsCopy, true);
    assert.equal(f.view.inspect().dirty, true);
    assert.equal(f.editor.getText(),draft.text);
    await assert.rejects(f.run('save'), /Save As/);
    assert.equal(f.writes.length, 0);
    await f.run('save', {destination:'revision.txt'});
    assert.equal(f.writes[0][2], null);
    assert.equal(f.writes[0][3].previousRevision, undefined);
    assert.equal(new TextDecoder().decode(f.writes[0][1]), draft.text);
  }
});
