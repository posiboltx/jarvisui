# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [0.2.0] - 2026-12-14

### Added

- `boundData(element)`: the object an element is bound to (the object that holds its property, the
  `{ name, value }` pair of a `select-input`, the array of a table or repeated `div` bound two-way),
  or `undefined` when the element is not bound or was released. Applications that read the
  library's internal `data(element, '__data')` key should use it instead: the `__` keys are not part
  of the API.

### Fixed

- `package-lock.json` gave the package's license as MIT; it is Apache-2.0, as in `package.json`.
- `release` also lets go of the object an option `select` without `data-jarvis-bd`, or a matrix
  table, was bound to as a field of a larger form.

## [0.1.0] - 2026-12-14

First public release, under the Apache License 2.0. JarvisUI runs in production in many commercial
products; this release publishes the same library as a standalone package, with these differences
from the internal version:

### Added

- `setResponseAdapter(adapter)` and `apiResponseAdapter`: the way server answers are read is now
  pluggable. An adapter maps an answer to one of `ok`, `confirm`, `accepted`, `unauthorized` or
  `error`, and says how a confirmed command is resent (`confirmUrl`, `confirmData`). The default,
  `apiResponseAdapter`, reads the same `{ httpHeaders, httpStatusCode, message, data,
  otherParams, errorCode }` envelope as before, with the same results.
- `registerErrorHandler` takes an optional fourth handler, `fieldErrorHandler(fieldErrors, code)`,
  called for a failed request that carries field errors when the command has no `onError`.
  Without it, the error handler receives the message.
- `setMessages(partial)`: every user-facing text the library produces on its own (timeouts,
  file too large, server error, download error, pending-activity timeout, the `All` option, the
  tooltip of an empty matrix cell) can be replaced, for example to translate them.
- Field permissions (`handlePrivConfig`, `data.privConfig`) also accept the lower-case values
  `'hidden'` and `'readonly'`, and `'editable'` / `'EDITABLE'` as an explicit editable value.
  `'HIDDEN'`, `'READONLY'` and every other value behave as before. The API reference describes the
  feature as "Field permissions", with the optional access-scope flag (`orgAccess`,
  `withinAccessScope`).
- `components/`: optional custom elements, opted in with a register function and published with the
  package (`@posiboltx/jarvisui/components/*`): `<jarvis-tag-input>` (tags as chips) and
  `<jarvis-number-input>` (numbers and money formatted with `Intl.NumberFormat`).
  `components/README.md` documents the component contract and how to contribute a component.
- `examples/` is a gallery of runnable pages with a faked server: the basic list and form (moved to
  `examples/basic/`), order entry, records with field permissions per role, and a stock matrix.
- Bound arrays (an array bound to table rows or a repeated `div` with `data-jarvis-bd`) take the plain
  array methods: `push`, `pop`, `shift`, `unshift`, `splice`, `sort`, `reverse`, `fill` and
  `copyWithin` change the array and the page, and return what the native methods return. In a table
  only the affected rows are added or removed; the other `<tr>` elements stay the same DOM nodes and
  are renumbered; `sort`, `reverse`, `fill` and `copyWithin` bind the changed rows again in place.
  `array.length = n` removes the rows after `n` (`0` clears the table) and `array[array.length] = item`
  adds a row. New rows get the row's `data-jarvis-callback` and the array's per-row field permissions.
  `jarvisPush` and `jarvisSplice` are kept, with the same results, as aliases; they are no longer
  enumerable properties of the array.
- `multipart(command, data, fileNames, confirmCallback, container)`: an optional fifth argument, an
  element or a CSS selector, in which the file inputs named in `fileNames` are looked up (see Fixed).
  Calls without it work as before.

- Request timeouts: a command's `timeout` (milliseconds) and `setRequestTimeout(ms)` for the rest,
  default `120000`; `0` waits for ever. A request past its timeout is aborted (`AbortController`; the
  transport gets a `signal`) and reported as `requestTimedOut` with code `-2`, as a `504` is; it gives
  back its place in the `showLoadIcon` queue and its pending activity. Applies to `fetch`, `multipart`
  and `downloadFile`.
- `data-jarvis-unbound` on an input, textarea, select or component inside a bound element: never bound,
  never cleared, its edits write nothing (search and filter boxes); `handle()` still finds it.
- `data-jarvis-template` on a `tr` or `div`: marks a template whose path the data may not reach yet
  (see Changed).
- `handle(name, events, handler, container?, options?)`: an optional last argument;
  `{ ignoreRepeatClicks: false }` lets every click of a quick series through. Also on `handleMultiple`
  and `handleForm`.
- `release(nameOrElement)`: detaches everything bound under an element (links, listeners, callbacks,
  delegated handlers) so that a model that lives on no longer changes it, or keeps it alive.
- `data-jarvis-noimage="url"` on an `img`: the picture for `null` / `undefined`.
- `setMessages`: the `unauthorized` message (`Not authorized`), for a `401` or `403` without a
  readable body.
- `data-jarvis-unbound` also on a named `tr` or `div`: a static row or block, never a template.
- `<select multiple>`: an array value selects every matching option (compared as strings), and a
  change writes the array of the selected options' values, typed through the options array as for a
  single select.
- `delete` on a two-way object or bound array is observed: a deleted property is shown as for a
  missing property bound again (form fields emptied, display elements a bind wrote into emptied, the
  fields stay bound), and a deleted index of a bound array leaves its row, empty, as for `undefined`.
- `release(name)` for a name bound to an array, and `release(row)`: the table or `div` template is
  released once (rows go, the template is put back, the array is unlinked), also when the array was
  emptied first.
- The package also ships `docs/` and `SECURITY.md` (so the README's links to them work in
  `node_modules`) and exports `./package.json`. The README links to files the package does not ship
  (`examples/`, `CONTRIBUTING.md`) on GitHub.

### Changed

- The internal version showed field errors through an application-specific helper; that
  dependency is gone (see `fieldErrorHandler` above). The package has no imports.
- A named `tr`, or a `div` marked with `data-jarvis-bd` or `data-jarvis-template`, whose path is
  missing from the data of an outer `control` (the key is not there; not `null`, not an array) is now
  left in place as written and untouched by that bind; it was taken out of the page as for a `null`
  list, which made an inner `control` on it fail when the outer one ran first. It becomes the
  template of an array assigned there later, and is still taken out when the key is `null`,
  `undefined` or an array. Rows a bind drew there before still go when its new data lacks the key.
  The rule is for templates outside every row and `div` repeat: inside a row or a repeat, a nested list
  missing from the row's item is still a `null` list (the nested template is kept out of that row,
  and an array assigned to the item later is drawn there).
- `control(name, data)` decides which elements with that name it binds over the set of all of them:
  when any of them is not a field another control bound, it binds only those and skips every field of
  another control (an `<input data-jarvis="customer">` of an order form stays with the order, whether
  or not the order has `customer`); when all of them are such fields, it skips each one whose control's
  object has the property and takes the others over (their old change listener and links go). An
  array is drawn only in a `tr`, `div` or `table`. No element type is exempt (select, matrix table,
  custom component). It bound such fields too, which broke the other form's link. A `control` that
  finds, at one of its paths, a field-like root of another control (or rows another control drew)
  leaves it to that control. Each kind of skip gives one `console.warn` per call, naming the first
  element and the count; a call whose every element is skipped returns `undefined` without an error.
- A value or display element given to `control` itself (an `input` other than a radio, file input or
  button, a `textarea`, an `img`, a `label` with no fields inside) binds the property its
  `data-jarvis` names, as a `select` given to `control` does; it bound nothing.
- A row callback may change its own array during a draw, an insert or an in-place rebind: every new
  row is made and listed before the first callback runs, so rows and items stay one to one and
  `rowIndex` is each row's place. A callback that throws no longer leaves the rest of an insert
  unbound: the other rows are bound and the first error is thrown afterwards.
- A `select multiple` keeps its bound array as a plain value: assign a new array to change the
  selection (an in-place `push` does not change the page).
- `setRequestTimeout(Infinity)` and `command.timeout: Infinity` mean no timeout (they threw, or were
  ignored).
- `release(element)` on part of a bound form also unlinks the objects of a control around it (fields,
  labels, option selects, radio groups, arrays drawn in tables or repeated `div`s there): the outer
  model no longer changes the released part, an array or object assigned to it later is not drawn
  there, and the part can be collected once removed. A later `control` binds it again.
- `data(el, key)` reads a `data-*` attribute each time; it kept the first value read.
- An `ok` answer whose message is `''` reports nothing (it called the error handler, or `alert`,
  with `''`).
- A command with `absolute: null` and no `context` is sent to the server context followed by `url`
  (to `url` as written when no server is set); it was sent to `server + '/undefined'`.
- A timeout above `2147483647` ms (`setRequestTimeout`, `command.timeout`, `downloadFile`) is no
  timeout; it fired at once.
- `push` and `pop` on the data of a two-way matrix change only the cells of their items (the table is
  drawn again only when a row or column comes or goes): only those cells' callbacks run.
- A row bound again in place (`sort`, `reverse`, `fill`, `copyWithin`, `array[i] = item`) keeps the
  options of a select bound to the same options array and only changes its selection.
- The default message for HTTP 413 is now `The file is too large` (it named a fixed size limit).
- When a command whose URL already has a query string is resent after a confirmation (array body
  or `multipart`), `confirm=true` is now appended with `&` instead of a second `?`. A `multipart`
  command used to always append `?confirm=true`.
- Plain `push`, `splice` and the other mutating methods on a bound array now change the page. Code
  that called them and then redrew the table or the repeated `div` itself would now see the change
  twice: remove the redraw.
- Matrix tables: the value of an `integer` or `number` cell is now stored in `v` as a `Number` (`null`
  when the cell is emptied); it was the input's string. Other column types still store the string.
- An object gets one proxy: binding the same object again (a second two-way `control` with it, or
  pushing an item that is already observable) reuses its proxy instead of making a new one.
- Two-way binding (`data-jarvis-bd`) now reaches nested objects: each plain object nested in the bound
  object is replaced, in the object you passed to `control`, by its proxy (as bound arrays already
  were), so `data.org` and `model.org` return that proxy. Dates, class instances and values bound to
  a custom component are left as they are. As with bound arrays, `structuredClone` (and
  `postMessage`) of such an object then fails on the proxies: copy it with `deepcopy`.
- Assigning a plain object or an array to a property of a two-way bound object binds it where the
  property is bound: a nested object's fields are set again (their callbacks run), and an array bound
  to table rows or a repeated `div` is drawn again and watched. The object or array it replaced is
  no longer bound there.
- Calling `control` again on a two-way element draws an array bound to rows or a repeated `div` in
  place of the rows or repeats of the previous call.
- An item of a bound array that is `null`, `undefined` or not an object gets a row (or repeat) with
  empty fields, its callback and the array's field permissions (see Fixed below).
- Matrix tables: an `integer` cell accepts only an optional sign and digits, and a `number` cell
  only an optional sign, digits and one decimal point, after trimming. Values such as `1e3`, `0x10`
  and `Infinity` were accepted and are now refused.
- `data-jarvis-callback` now runs once per user edit and once per assignment for every bound element
  type. New calls: a `select` calls it with the select element after each change of selection and
  each assignment (at bind time it is still called with each `option`); a radio group calls it with
  the clicked radio on each click and with the newly checked radio on each assignment; a matrix
  table calls it with the cell's `td` after each accepted edit. Without `data-jarvis-bd` a `select`
  and a radio also call it on each user edit.
- A bound table keeps a comment node (`<!--jarvis rows-->`) in its `tbody` where the row template
  was. Rows added to an empty array, or drawn for a new array that replaced an empty one, go there
  (they were appended at the end of the `tbody`, after any static rows).
- A property that is `null` or `undefined` at the first bind and is bound to a row template (`tr`)
  or a repeated `div` template (a `div` with `data-jarvis-bd` or with `data-jarvis` elements inside)
  now hides the template, as an empty array does; the template's `data-jarvis-callback` is not called.
  Such a `div` was emptied (its content replaced by nothing); if the property later receives a
  plain object, the `div` is shown again and its fields are bound.
- Setting a two-way bound object (`model.org = null`) or array (`model.lines = null`) to `null`,
  `undefined` or another non-object value clears what was bound under it (see Fixed) and removes
  the change listeners of the fields under it: editing them writes nothing until an object is
  assigned again. No callback runs for the cleared fields.
- Objects made with `Object.create(null)` are treated as plain objects: they are bound, made
  observable and two-way like object literals.
- A `select` bound to an options array, and a radio group, write back the option's value as given
  in the options array, with its type: a numeric option value is written as a number (it was the
  string of the element's value), `true` / `false` as booleans and `null` as `null`. Code that
  compared the written value with a string (`model.qty === '2'`) must compare with the option's
  value. A select option added by your own code, and no selection, still write the string.
- A radio group compares the property with the option values as strings at the first bind too
  (`'2'` now checks the option `2`; it used `===`), as a select and an assignment already did. A
  value no option has, `null` and `undefined` uncheck every radio of the group, at the first bind
  and when assigned (see Fixed).
- A radio group's repeated element is replaced in the page by a comment (`<!--jarvis radios-->`)
  where it was, and kept, so that the group can be bound again (see Fixed).
- A matrix table (`data-jarvis-dynamic-array`) inside a bound element is now drawn from the
  property it is bound to (`data-jarvis="stock"` holding a `jarvisMatrix` object); it was ignored.
  With `data-jarvis-bd` (on the table or on the control) the matrix is two-way: the matrix, its
  `data` array and its items are replaced in place by their proxies, assigning to an item's `v`
  shows it in the cell (as given, without the column type check) and runs the table's callback
  once, and replacing an item, `data`, `rowElements`, `colElements` or the matrix, or changing
  `data` with an array method, draws the table again with the callbacks of the first bind. A
  matrix property set to `null` or a non-plain value empties the table.
- With `data-jarvis-bd`, a row or repeated `div` template whose dotted path (`order.lines`) goes
  through an object that is `null`, `undefined` or missing at the first bind, or whose last property
  is missing from its object, is hidden and kept for an array assigned later, as a `null` array is.
  The rows or repeats drawn at such a path are removed when a new object without that property is
  assigned (`model.order = { no: 2 }`) or `control` is called again with data without it; they
  used to stay, bound to the old array. Top-level properties missing from the data are not
  affected.
- A two-way bound object replaced by an object that is not plain (a `Date`, a class instance, a
  `Map`) is cleared and detached as `null` does, unless the property is bound to a custom
  component (`render` gets the value) or to one element that shows values (it shows it, as
  before).
- `control` without its `options` argument (or with `null`) behaves as if every key were absent;
  a mapper `td` outside table rows maps with the options of `control`.
- A field whose property the bound object does not have is now bound to that object, at every bind:
  an edit there creates the property in the object; with `data-jarvis-bd` an assignment shows it.
  The first time a field is bound (a fresh `control` on markup never bound before, and every row or
  repeat made from a template) it keeps the HTML as written (a `value="..."` default, a `checked`
  checkbox, a `selected` option, the text of a `div`, `td` or `label`) and nothing is copied into the
  object. Bound again (`control` again on the same element, a new object assigned to a nested
  property such as `model.org = { name: 'C' }`, a table row bound to a new item) it is emptied, as
  the old value is stale. Such a field used to keep the old object's value, and its edits went to
  the old object, or nowhere. A field under a missing or non-object property further up
  (`order.addr.city` with no `addr`) writes nothing; it keeps its markup at the first bind and is
  emptied after that. No callback runs for these fields. Templates, wrappers and elements that show
  nothing (`span`, `button`) are unchanged.
- Radio groups: when another group the library repeated in the page already has a group's name (the
  `name` attribute and the bind's index, `kind0`), or an element of the page has one of its ids, the
  group's name and ids get `_2`, `_3`, ... added (`kind0_2`, `kindRepeat20_2`). The first group, and
  any group whose name is free, keeps the names and ids it had (see Fixed).
- `control` called again on a two-way element with another object detaches the object bound there
  before, with the objects, arrays and items it holds: assigning to them no longer changes the page.
  Calling it again with the same object keeps it bound.
- The line logged when a `showLoadIcon` request waits for another (now `showLoadIcon request waits
  for the n started before it`, once per request instead of every 100 ms) and
  the `element length is 0` line (now `getCallbackFunction: no element`) are logged with `console.log`
  only while debugging (`startDebug`); they were always logged.
- A registered handler (error, confirm, logout, in-progress, completed) that is `null`, `undefined`
  or any value that is not a function counts as not registered: the next handler in line takes the
  message (an `unauthorized` answer with a `null` logout handler goes to the error handler), else
  `alert`.
- An object that is not plain (a `Date`, a class instance) bound to an element that shows values is
  now shown there at the first bind, as it already was when assigned; it used to be walked into (a
  `Date` showed nothing). A `Date` in an `input type="date"`, `"datetime-local"` or `"time"` now
  shows the form the input accepts (from its local date and time), at the first bind and when
  assigned; it showed nothing (the input refuses `String(date)`).
- `control` called again draws an array bound to rows or a repeated `div` from the original template
  also without `data-jarvis-bd` (it was two-way only), and `null` there removes the rows; an array
  given to `control` itself is drawn again from its template too, also after an empty array.
- A `select` with its own `<option>`s and no `data-jarvis-options` is now bound like other fields: it
  is set at the first bind, written back on change (the option's value string) and, two-way, set by
  assignment; its `data-jarvis-callback` runs with the select at bind time and on each edit or
  assignment. It used to be left alone at bind and to write nothing back.
- Matrix tables: `data-jarvis-callback` now also runs for each read-only cell (`data-jarvis-ro`) at
  bind time, with its `td`, as for editable cells.
- A radio group's clicks are handled by a listener on each radio the library repeats instead of one
  listener on `document`. The value is now written before handlers on `document` (such as `handle`
  on the radio) run, and a handler on an ancestor that stops propagation no longer stops it.
- An array's `privConfig` (field permissions per row) is applied, after the rows, to its table (for a
  repeated `div`, to the template's parent) instead of the whole page. `data.privConfig` still applies
  to the whole page.
- `control` goes into an object held by the data (binds its fields and, with `data-jarvis-bd`, makes it
  observable and puts its proxy in the parent) only when an element under the bound element has a
  `data-jarvis` path that continues through it (`org.name` for `org`), or a template or radio group
  bound there earlier does. A nested plain object that no path goes through is now left as it is (it
  was made observable and replaced by its proxy); two-way, an object that is already observable (the
  bound object itself, in a cycle) is still put in place as its proxy. Circular data binds as deep as
  the markup asks (see Fixed).
- With `data-jarvis-bd`, an object bound in several places (the same item in two rows, one object at two
  paths of a form, a cycle bound at several depths) updates every element bound to a property on
  assignment, and the `data-jarvis-callback` runs once per element; it updated, and called back, the
  last element bound only. Assigning an object or array to one of its properties binds it at each
  place, and `null` clears each place. Two elements with the same `data-jarvis` under one bound
  element are unchanged: only the first is bound.
- Each registered handler is used whenever it is a function, independently of the error handler: an
  `unauthorized` answer in a 2xx envelope goes to the logout handler, and a `confirm` answer to the
  confirm handler, also when no error handler is registered (both used to fall back to `alert`), and
  an `accepted` answer is returned to the caller without an error handler too (it was shown with
  `alert` and `null` returned).
- `downloadFile` failures: a command's `onError(message, code)` now takes them, before the error
  handler. A `504` gives code `-2` (as for `fetch`), and a failure with no readable body (empty,
  non-JSON) gives `downloadError` with the HTTP status as the code; the handler used to receive code
  `undefined` and the status (or `'504'`) as a fifth argument. A network failure is now reported
  (`downloadError`, code `0`); it was silent.
- `handle`, `handleForm` and `handleMultiple` without a handler function register nothing; the listener
  they registered threw on each event.
- A `data-jarvis-callback` key that names something other than a function (`null`, a string) calls
  nothing; a value set with `setTransport` or `setDownloadHandler` that is not a function is not
  called (HTTP is used). Each threw.
- A `fetch` or `multipart` failure with no readable body (a network failure, an HTML error page, an
  empty body, a transport that throws something else) now goes to the registered error handler,
  `errorHandler(internalServerError, code)`, with the HTTP status as code (`0` when there is none);
  it showed `alert(internalServerError)` even when an error handler was registered. The command's
  `onError` still takes it first, and now also receives that code (it received `undefined`); `alert`
  is used only when there is neither.
- `downloadFile` honours `command.showLoadIcon` as `fetch` does: it waits for the other such requests
  and takes part in the in-progress handlers until its answer is in. It ignored the flag.
- `downloadFile`: an error body the response adapter reads as `unauthorized` (a `403` envelope) now
  goes to the logout handler, as for `fetch`, when one is registered (see Fixed).
- Requests that take part in the in-progress handlers (`fetch` and `downloadFile` with
  `showLoadIcon`, every `multipart`) are now sent strictly one at a time, in the order they were
  called, through a promise queue; a waiting request no longer polls every 100 ms. The
  in-progress and completed handlers are still called once per request (see Fixed).
- An exception thrown by an application function while `fetch` or `multipart` handles an answer
  (`onMessage`, `onError`, the error, confirm or logout handler, the completed handler, the response
  adapter's `read`) now rejects the caller's promise with that same error, after the request has
  given back its in-progress share and ended its pending activity (which counts as failed). It was
  reported as a server failure, `internalServerError` with code `0`, and the promise resolved with
  `null`. A network failure, an HTTP error status and a transport that throws still go to the error
  handlers (see Fixed).
- `downloadFile` saves any `2xx` answer with a body; `201`, `206` and the other `2xx` statuses were
  reported as a failed download (`downloadError` with the status as code). A `2xx` with no body
  (`204`, `205`, an empty `200`) now saves nothing and reports nothing; a `204` was reported as a
  failure and an empty `200` saved an empty file. A `2xx` JSON answer the response adapter reads as
  anything but `ok` goes to the logout handler, `onError` or the error handler as a failed
  download's error envelope does; it was saved as the file. A JSON answer read as `ok`, or not read
  as an envelope, is still saved as it came (see Fixed).

- Templates under a path the data does not reach (`order.lines` with no `order`): only a `tr` or `div`
  marked with `data-jarvis-bd` or `data-jarvis-template` is kept out of sight for a later array
  (two-way and one-way). Any other element with such a dotted name (a section `div`, an "add line"
  row) is left as written, shown and untouched; an array assigned at its path later still finds it and
  draws it. Before, every `tr` and every `div` holding fields was hidden or removed. A wrapper holding
  fields by their full path is never hidden, also when its object is `null`. Add
  `data-jarvis-template` to a template that relied on the old guess.
- Display elements (`div`, `td`, `label`, `img`, any non-form element) are emptied by a later bind only
  when a bind wrote a value into them; static text, hints, logos and action-link cells keep their
  markup on every bind. Form fields keep the old rule (kept at the first bind, emptied when bound
  again).
- Bound arrays drawn as repeated `div`s: `push`, `pop`, `shift`, `unshift`, `splice`, index and
  `length` assignments add, remove or rebind only the repeats that change (they were all drawn again);
  `sort`, `reverse`, `fill` and `copyWithin` still draw them again. The repeated `div` template is now
  taken out of the page (a `<!--jarvis repeats-->` comment keeps its place), as a row template is,
  instead of staying hidden in the form. A repeat's callback runs after it is bound.
- A `div` shows `false` as `false` (it showed nothing), as a `td` does.
- Number inputs: an emptied field writes `null` (it wrote `0`); text the browser cannot read as a
  number (`1-2`, `1e`) is refused: the bound value is shown again, nothing is written, no callback.
  Matrix number cells refuse such text too (they stored `null`).
- `is="select-input"`: text that no option has is refused (the bound name is shown again, no write,
  no callback); it left the text in the input and ran the callback. Only `is="select-input"` counts:
  another `is` value is an ordinary input.
- A `select` given to `control` itself is bound to the property its `data-jarvis` names (it was bound
  to every property, and edits wrote to the last).
- `handle()` guards repeat clicks for `click` only: `dblclick` and events with a `detail` (a
  `CustomEvent`) were dropped when `detail > 1`. Clicks on elements with the `disabled` attribute, or
  inside one a `readonly` permission disabled, are not delegated.
- `handleForm` keeps one registration per form and name; the same button name in two forms replaced
  the first form's handler.
- `fetch` and `multipart` return the `ok` answer's `data` as it is: `true`, `false`, `0`, `''`,
  numbers and strings were mangled (a string or number resolved `undefined`, `false` `null`), and
  `data: true` was taken as a confirmation and the command was sent again. A plain (non-envelope)
  answer is returned as it is; `dataType: 'text'` resolves with the text.
- `downloadFile` resolves once the answer is saved or reported (it resolved when the request was
  sent), rejects when an application handler throws (as `fetch`), takes part in
  `awaitPendingActivity`, and revokes its object URLs. The file name prefers `filename*` (RFC 5987)
  and stops at the next parameter; `inline` is read from the disposition type only.
- `awaitPendingActivity` also waits for `downloadFile` and for a confirmed resend (as part of its
  request), and only the failures of the requests it waits for count.
- Form-encoded bodies (`fetch` without `inputJson`, `multipart` fields, `downloadFile` parameters)
  leave `undefined` out and send `null` as an empty value; they sent the texts `undefined` and `null`.
- A failed request whose JSON body has no message gives the `internalServerError` message (downloads:
  `downloadError`) with the body's code, else the HTTP status; the handlers got `undefined` twice.
- An array's `privConfig` given to `control` applies to its table or repeated `div` only (it applied
  to the whole page). Per-row permissions follow the item after `sort`, `reverse` and `array[i] =`.
- `data(el)` no longer shows library internals, and the library's own element data uses `__` keys
  only: `data(el, 'data' | 'masterData' | 'prop' …)` belong to the application. The row item and index
  are kept on the row (`rowData`, `rowIndex`, `data(el, 'dataJarvis')` read them from there), not
  copied onto every element of the row.
- An `img` with no value shows an inline grey picture (or `data-jarvis-noimage`); it pointed at
  `./images/noImage.png`, which is not shipped.
- Hand-written radio groups (same `data-jarvis`, no `data-jarvis-repeat`) are bound: the radio whose
  `value` equals the property is checked and a click writes its value (they were silently not bound).
- Frozen data is bound one-way (with a `console.warn` when debugging); `control` threw.
- Sections, templates and wrappers follow one rule, whatever the key order (API reference, "Sections,
  templates and wrappers"): a named `tr` is always a row template (with a `null`, `undefined` or
  missing list it is kept out of the page, and no header property is bound into it); a named `div`
  is a template when it is marked (`data-jarvis-bd`, `data-jarvis-template`) or its data is an array,
  a wrapper when it holds fields by full path, and otherwise a transparent section whose fields belong
  to the enclosing object (binding, missing fields, clearing, two-way writes). A section is never
  hidden for its own name being `null` or missing. An unmarked `div` whose list is `null` at the first
  bind is a section until a list is assigned there. A second named `tr` in a table that already has a
  row template is kept out of the page; `data-jarvis-unbound` on a named `tr` or `div` keeps it as a
  static section.
- Fields directly under the bound element come before fields inside a section with the same path.
- `control` again with data that lacks a list property removes the rows drawn for the old list (they
  stayed).
- `release()` removes the rows, repeats and radio repeats the library made and puts the templates
  back, so a later `control()` draws the view cleanly (it left the old rows in the page).
- An element bound by another `control()` call is a boundary: an outer `control` no longer binds,
  clears or writes into it.
- Only plain objects are made observable: a non-plain array item (a `Date`, a class instance with
  `#private` fields) or a non-plain object given to `control` is bound one-way and kept as itself
  (it was wrapped in a Proxy, which broke private fields and `Date` methods).
- Assigning the value a property already has (`Object.is`, or the same object) does nothing: no
  redraw, no callback.
- Growing a bound array's `length` or assigning past its end adds empty rows (or repeats) for the
  holes, so rows and items stay one to one (a table got no rows for the holes and went out of step).
- Field permissions are applied in a fixed order, `editable`, then `readonly`, then `hidden`: an
  `editable` section no longer undoes the `readonly` or `hidden` key of an element inside it
  (depending on the key order).
- `makeSelectArray` changes only the options: it no longer shows a select a field permission or the
  application hid, nor applies permissions again.
- A static radio group written in a row template gets a name per row (as repeated radios), so each
  row is its own native group; the value is still written back by `value`.
- Confirm questions are asked one at a time: a confirm handler call waits for the previous one to
  settle.
- The busy indicator follows a chain of queued `showLoadIcon` requests: one `inProgress()` at its
  start and one `completed()` when the queue is empty (it was once per request, flickering between
  queued requests).
- A repeat click ignored by `handle()` (`detail > 1`) is no longer default-prevented, except on a
  `button`: a checkbox double-clicked toggles twice, the handler still runs once.
- `handleForm` on an element that is not a form validates the closest form around it; with no form,
  nothing is validated and the handler runs (it threw on every click).
- A `401` or `403` with an empty or HTML body is unauthorized: the logout handler gets the new
  `unauthorized` message (`Not authorized`); without one, `onError` or the error handler gets it with
  the status.
- Field errors of a 2xx `error` answer go to `fieldErrorHandler` when the command has no `onError`, as
  for a failed request. An error body whose message is `''` is treated as having no message.
- `multipart` with `inputJson` and no `jsonName` sends the JSON in a part named `data` (it was named
  `undefined`). Its confirmed resend uses the same command (with `onMessage`).
- `downloadFile` sends the page's cookies (`withCredentials`), as `fetch` does; the print iframe of an
  inline PDF is rendered out of sight (it showed as a 300 x 150 frame).
- `deepcopy(undefined)` returns `undefined` (it threw).

### Fixed

- A row callback that inserted into its own array while rows were inserted left rows out of the list
  (duplicate or missing rows, wrong `rowIndex`); one that called `release` left a row behind, and the
  next `control` threw a `TypeError`.
- After the application removed a row itself, a later push numbered the new row by its array index,
  not its place.
- `release('lines')` for a name bound to an array (`control('lines', [...])`) left the rows, did not
  put the template back and left the array linked: a push still drew rows, and a later `control` used
  a drawn row as its template.
- An array replaced in a table or repeated `div` whose row template the application had put back kept
  drawing there (`a1.push` after `control('lines', a2)`, `model.lines = [...]` or a second `control`).
- `release(form)` of the first of several elements one `control` call matched (two forms named `f`)
  unlinked the others too: assignments no longer showed there.
- An outer `control` bound after an inner one unlinked the inner control's fields (assignments to the
  inner model no longer showed).
- A symbol key assigned on a two-way object (`model[Symbol()] = {...}`) threw in the set trap.
- Reading `rowIndex` after each of many inserts at the front renumbered every row each time (1,000
  `unshift` calls each followed by a `rowIndex` read of the last row: about 520 ms → about 30 ms, Chromium); sorting
  1,000 rows that each hold a 200-option select filled every select again (484 ms → 74 ms); 20 `push`
  calls on a 100 x 100 two-way matrix drew it 20 times (418 ms → under 1 ms).
- A row callback that read `rowIndex` while a replaced array was drawn, or while rows were inserted after
  many earlier inserts and removals, got a wrong index.
- An inner matrix table, select, custom component or array control bound after its outer form was
  refused (`invalid element passed into control function`).
- A row bound again in place kept a select's options when the options array had been changed in place
  with the same length (`refreshOptions`, a renamed entry).
- `release()` of two forms of one control in any order (or `release(name)`) left the first one held by
  the model; `release('lines')` inside a form stopped a footer in the same table from following the
  form; `release(tbody)` left the array linked.
- An outer `control` bound after an inner array control unlinked that control's rows.
- `model.lines = null` where a row template had been left in place showed the template.
- `matrix.data.push(a, b)` with `b` bringing a new row called `a`'s cell callback twice.
- `control('f', model)` again after the first of two forms `f` was removed used a drawn row as its
  template and showed a row twice.
- examples/order-entry: Remove activated twice before the confirmation could remove the wrong line;
  the default order date was the UTC date.

- `downloadFile` with `Content-Disposition: inline` threw an uncaught `SecurityError` in Firefox,
  which does not let the page print a PDF shown in its own viewer; the file is downloaded instead.
- `multipart` without `fileNames` rejected (`fileSelectors is not iterable`); it now sends the data
  with no files.
- A form-encoded list body that was not a list of pairs rejected with an unclear `URLSearchParams`
  error, and `null` in a pair was sent as `null`. Pairs and `{ name, value }` objects (as
  `serializeArray()` gives them) are sent, `null` as an empty value; other lists are refused with a
  clear `TypeError`.
- Fields inside a named element that is not a path prefix (`<div data-jarvis="shippingTab">`,
  `section`, `fieldset`, `label`) were not bound as missing fields: edits on a blank record were lost,
  and a second record showed the first record's values and wrote into the first object.
- A header property was bound into an unmarked row or `div` template when the list was `null` or
  missing at the first bind (depending on key order).
- The confirmed resend of a command addressed by `context` (`absolute: null`) lost the confirm mark
  (fetch with a list body, and `multipart`).
- Per-item access scope (`withinAccessScope` with the array's `privConfig`) was not applied to the
  repeats of a repeated `div` at the first bind, on insert or on redraw.
- A select bound with `data-jarvis-bd` in a row kept the removed row alive through its options array
  (every removed row stayed in memory while the options array lived).
- `sort`, `splice` and clearing an array whose items hold their parent walked the whole array for each
  row (4,000 rows: sort 4.9 s → about 35 ms, `splice(0, 2000)` 1.2 s → under 5 ms), and 10,000 rows
  sharing one nested object took over a second to bind and to clear (now about 90 ms and 20 ms,
  Chromium).
- `clearAllEventHandlers` left the `handleForm` registrations (and their closures).
- A `select-input` emptied when its value was `0` kept `0`.
- Examples: in `basic`, Save after deleting a row above the one being edited appended a duplicate;
  `dialogConfirm` (`examples/shared.js`) put a second question over the first (it now queues them);
  the row templates of `basic`, `records` and `order-entry` were shown and clickable before the first
  answer arrived (a click threw). The tables are bound to an empty list first and every handler
  waits for the data.
- A confirmed command with no body (`null`, `undefined`) or a plain value threw when it was sent
  again (`confirmData` copied the body); it is now resent with `confirm=true` on the URL.
- A row added to a bound table after the first bind (with `jarvisPush`, `jarvisSplice` or an index
  assignment) was bound to the plain object while the array held its proxy, so `array[i].field = x`
  did not update the row. The array item, the row's `rowData` and the bound object are now one
  observable object.
- A property holding an array or an object never reached a custom component's `render`: arrays were
  treated as repeated rows and objects as nested fields. A property bound to a component registered
  with `registerCustomComponent` now passes its value as it is, both ways, so `<jarvis-tag-input>` can
  be bound to an array of tags (the comma-separated string still works).
- Matrix tables: a value refused by an `integer` or `number` cell was taken back on the page but
  still written to `v`; `v` now keeps its previous value.
- An assignment to an index of an array bound to a repeated `div` redrew the repeats only the first
  time; it now redraws them every time.
- `jarvisSplice(0, 0, item)` on a table that already had rows added the new `<tr>` at the end, so the
  rows no longer matched the array; it is now inserted first. The rows after an inserted row are now
  renumbered.
- With `data-jarvis-bd`, nested objects were not two-way: `model.org.name = 'b'` did not update the
  element bound by `data-jarvis="org.name"` (the proxy tested the type of each key instead of its
  value, so no nested object was made observable). A nested field, at any depth, is now updated and
  its callback runs, as for a top-level property.
- Assigning a new array to a property bound to table rows or a repeated `div` (`model.lines = [...]`)
  left the page showing the old array, and the new array was not watched; a new nested object
  (`model.org = {...}`) did not update its fields.
- An array inside a nested object (`model.order.lines`, bound with `data-jarvis="order.lines"`) was not
  watched: its native methods and index or `length` assignments did not change the page.
- A `null` item in a two-way bound array threw (table rows or repeated `div`), and so did an
  `undefined` item in a table; other non-object items logged an error and their rows were left
  unbound. Every item now gets its row, so the rows stay one per item.
- Matrix tables: the cell check was `isNaN`, so an `integer` cell accepted `1e-3` (a non-integer
  written with an exponent) and `0x10`, and a `number` cell accepted `Infinity`, hexadecimal and
  exponent notation.
- Redrawing a repeated `div` removed every `div` next to its template, unrelated ones and the repeats
  of another array included; it now removes only the repeats it made.
- With `data-jarvis-bd`, assigning to a property bound to a `select` (`model.status = 'B'`, at any
  depth, in table rows too) did not change the selection. It now selects the option whose value
  (`data-jarvis-value` field, else `value`) equals the assigned value as a string; `null`,
  `undefined` or a value that no option has select no option (`selectedIndex` -1, unless an option
  has the value `''`), as at the first bind.
- Editing a two-way field ran its `data-jarvis-callback` twice (once from the assignment the edit
  makes, once from the change handler): text, number, checkbox, `select-input`, custom component,
  nested and table-row fields. It now runs once.
- A bound table whose `tbody` also holds static rows (before or after the row template) placed,
  removed and renumbered rows by their position in the `tbody`, so static rows were removed or
  rebound, new rows went to the wrong place and `rowIndex` was off. Every array operation and a
  new array now work on the rows the binding made, in their place, and `rowIndex` is the array index.
- Setting a two-way bound nested object to `null` or `undefined` left its fields showing the old
  values, and the old object stayed bound; setting a bound array to `null` left its rows. The fields
  are now emptied (inputs `''`, checkboxes and radios unchecked, selects with no selection,
  `td` / `div` / `label` empty, a custom component `render(undefined)`), the rows and repeats of the
  arrays under it are removed, and the old object or array is detached. Assigning a new object or
  array later binds it in place.
- An array that was `null` or `undefined` at the first bind left its row template visible (with
  empty fields, and its row callback called); a two-way template is now kept for an array assigned
  later, at the top level or on a nested path.
- Binding an object made with `Object.create(null)` threw (`hasOwnProperty` is not a function) or
  logged `entered bind without an object`; such objects, and option rows made that way, now bind.
- Binding a radio group again (a new nested object assigned, `control` called again on the same
  element, a table row bound again) cloned one of the radios made by the previous bind, so the
  radios piled up (and their names and ids grew). The previous radios are now removed and the
  group is repeated from its original element: one radio per option, in the same place, order and
  group name, with each radio's callback called once.
- Assigning a value no option has, `null` or `undefined` to a property bound to a radio group left
  the previously checked radio checked; every radio of the group is now unchecked.
- A `select` bound to options with numeric (or boolean, or `null`) values wrote the value back as
  a string; so did a radio group. The option's own value is now written.
- With `data-jarvis-bd` on a matrix table, assigning to an item's `v` (or replacing an item, the
  data array, the row or column elements or the matrix) did not change the page.
- With `data-jarvis-bd`, a row or `div` template under a nested object that was `null` or missing at
  the first bind (`order.lines` with `order: null`) stayed visible as an empty template, with its
  callback called; it is now kept out of sight and drawn when an array is assigned.
- Replacing a two-way bound nested object (or array) by a `Date`, a class instance or another
  object that is not plain left the old fields showing and the old object bound.
- `control` without its `options` argument threw `TypeError` for a radio group and for a `button`
  with `data-jarvis-options`, and a mapper `td` threw whenever it was outside table rows (with or
  without options). `sanitizeCustomElements` without `options` threw. None of them throws now.
- A mapper `td` whose value is `null` or `undefined` threw (`toString` of null), at the first bind
  and on assignment, and so did a mapper array with a `null` entry or an entry without `from`. Such a
  value now shows empty, or the `to` of an entry whose `from` is `null`.
- A new object without a field left the old value on screen, and an edit of that field wrote into the
  old object (see Changed).
- Binding a `select` called `JSON.stringify` on the bound data for a debug message, also with debugging
  off: data that `JSON.stringify` refuses (a cycle through an array, a `BigInt`) threw, and every
  select bind paid for the conversion. Logging now happens only while debugging, and a value
  `JSON.stringify` refuses is logged with `String()`.
- After a table row was bound to another item (`array[i] = item`, or `sort`, `reverse`, `fill`,
  `copyWithin`), assigning to the item it showed before (or to an object in it) still changed the
  row. The old item is now detached from that row; an item that moved to another row changes that
  row only.
- After `control` was called again on a two-way element with another object, assigning to the old
  object (or to its nested objects, arrays and items) still changed the page (see Changed).
- Radios of two forms with the same markup got the same ids, so a label in one form checked a radio
  in the other; two groups with the same `name` in one form (or rows whose indexes had shifted) made
  one native group, so checking one unchecked the other. Names and ids are now unique per group (see
  Changed), and each label's `for` names its own radio.
- A `413` or `504` failure with no error handler and no `onError` threw
  `errorHandlerFunction is not a function`; it now shows `alert(message)`, as the other failures
  without a handler do. A logout handler registered as `null` threw on an `unauthorized` answer; an
  error or confirm handler, or an in-progress or completed function, that was not a function threw
  (an in-progress string was run as code by `setTimeout`).
- A file input whose bound property held a non-empty string threw `InvalidStateError` at bind (and on
  assignment, and after the user picked a file in a two-way form, as the change writes the path
  string). Binding never sets a file input's value now: `null`, `undefined` and `''` clear the
  selection, other values are ignored.
- `control` called again on a one-way table took a row of the previous call as its template and left
  the old rows: the rows piled up. It now draws one row per item from the original template; static
  rows stay. The same for a repeated `div`, and for an array given to `control` itself.
- A `select` with its own options and no `data-jarvis-options` was neither set from the data nor
  written back (see Changed).
- A `Date` (or another object that is not plain) bound to an `input`, `td`, `div` or `label` was not
  shown at the first bind (see Changed).
- Matrix tables: an item whose `r` or `c` names no row or column element, a `null` item or row/column
  element, or a matrix without `rowElements` or `colElements`, threw; so did a `data` that is not an
  array. Such items are now not shown and stay in `data`; missing element lists count as empty. With
  `data-jarvis-bd`, assigning `v` to such an item draws nothing.
- Radio groups were looked up by name in the whole page: an assignment to, or the clearing of, one
  form's group changed the radios of another form with the same group name, and with the same name
  and repeat element the last group bound took the clicks of the others (writing into its own
  property). Each group now changes only its own radios.
- An `input is="select-input"` outside a table row with no options showed nothing; it now shows the
  bound name.
- Read-only matrix cells did not get the `data-jarvis-callback` at bind time, though the reference
  said every cell does (see Changed).
- `sanitizeCustomElements` threw when `data` lacked the property an input names (or held `null`
  there), when no element matched the ancestor selector, when `data` was not an object, and for an
  options key naming something other than an array or holding `null` entries. Missing data now means
  nothing to sanitize.
- The same kinds of fault elsewhere: a `null` (or non-object) entry in a radio group's options array
  threw at bind; a `null` entry in a `select-input`'s options threw on change, and so did options
  that are not an array; a `select` bound to a property its object lacks, with data made by
  `Object.create(null)`, threw (the object itself was shown); `copyObject` threw when `target`
  lacked a nested object of `source` (or either was not an object); the default response adapter
  threw on an envelope made by `Object.create(null)`; a value `String()` cannot convert threw in a
  `td`, `div` or `label`.
- Circular data (`d.self = d`, an object and a nested one holding each other, an array item holding
  itself or its parent) overflowed the stack in `control`, one-way and two-way, as binding walked the
  cycle whatever the markup. It now binds (see Changed); a cycle on a bound path
  (`data-jarvis="self.self.name"`) binds to that depth, and assignments, edits, a new object or `null`
  there update each depth.
- With `data-jarvis-bd`, the same object in two rows (`control('s', { lines: [it, it] })`) or at two
  paths of a form: `model.lines[0].name = 'b'` changed the last row bound only (see Changed).
- Rows and repeats the library removed (`pop`, `shift`, `splice`, a smaller `length`, a new array or
  `null` in its place, the repeats of a `div` drawn again, a row replaced for a `null` item) stayed
  linked to their items: assigning to a removed item changed the removed row and ran its callback,
  and the removed elements were kept in memory. They are now detached as a row bound to another item
  is; the same item still in another row stays bound there.
- The radio group name registry kept one entry, holding the group's place in the page, for every
  name ever used (in table rows one per row number, growing with inserted rows), also for groups that
  had left the page. Entries are now removed when the library removes the row or repeat that holds
  the group or binds the group again under another name, a free entry is removed when its name is
  looked up, and the registry is swept of groups that have left the page when it doubles; it holds
  the places weakly.
- An `unauthorized` answer with a logout handler but no error handler showed `alert` instead of
  calling the logout handler (`registerErrorHandler(undefined, undefined, logout)`); a confirm handler
  without an error handler was not asked either (see Changed).
- `downloadFile` with an error body that is not JSON (an HTML error page) threw inside the request's
  `load` handler, an unhandled rejection, and the user saw nothing; a download handler that was not a
  function threw.
- `copyObject` overflowed the stack when `source` and `target` held the same cycle.
- The delegated-event registry of `handle` held every container element given to it for the life of
  the page, also after the application removed it; containers are now held weakly.
- `clearAllEventHandlers` kept the handlers it had removed: every later call removed them again, so a
  handler registered again for the same name and container (without recording) was removed by the
  next call, and the containers were kept for the life of the page. It now forgets them.
- `makeSelectArray` given a two-way bound object instead of an options array threw; it does nothing.
- A transport (`setTransport`) that threw `null` or another value that is not an object made `fetch`
  reject; it is now a failure with no readable body, as a network failure is.
- The in-progress count went below zero after a `confirm` or an `unauthorized` answer to a
  `showLoadIcon` `fetch` or a `multipart` (the request was counted out twice), so the in-progress and
  completed handlers were no longer called for later requests. A request is now counted out exactly
  once, however it ends (an answer of any kind, a confirm and its resend, a failure, a network
  failure, a transport that throws, a `fetch` body that cannot be built, which also left the count
  above zero, so that every later `showLoadIcon` request waited for ever).
- `downloadFile` sent a `403` error envelope to the error handler instead of the logout handler (see
  Changed).
- An array bound in several places (`control('f', { a: lines, b: lines })` with a row template at
  each path, a table and a repeated `div`, two `control`s) updated only the place bound last on a
  method call or an index or `length` assignment. Every place now follows the array; a new array or
  `null` at one path redraws or clears that path only, and the old array keeps updating the others. A
  place that has left the page is dropped when the array is bound into the page again.
- `multipart` took the first file input with the given `data-jarvis` name in the whole page, so with
  two forms using the same name it sent the first form's files. It now looks within the container
  given as the fifth argument; else, for data bound two-way, within the elements the data is bound to;
  else in the page, as before.
- A `fetch` or `multipart` whose body could not be built (`JSON.stringify` of a cycle, a `multipart`
  `fileNames` that is not iterable), including the confirmed resend, rejected but left its pending
  activity for ever, so every later `awaitPendingActivity` timed out (`-3`). Every request now ends
  its activity on every path, and one whose body could not be built counts as failed.
- Two `showLoadIcon` requests started in the same tick were both sent at once: each polled the
  in-progress count, saw zero and went ahead. They are now queued (see Changed).
- `downloadFile` reported a `201` or `206` answer as a failure, and saved a `200` JSON error envelope
  as the file (see Changed).
- An `onMessage`, `onError`, error, confirm or logout handler, or a completed handler, that threw
  while `fetch` or `multipart` handled an answer was reported as `internalServerError` with code `0`,
  as if the request had failed in transport, and the application's error was lost (see Changed).
- `copyObject` could change `Object.prototype` from a `JSON.parse` payload (`__proto__`,
  `constructor.prototype`). Every walk over data (copyObject, bind, form fields, headers, permissions,
  messages, `data()`) now reads own keys only and never assigns `__proto__`, `constructor` or
  `prototype`.
- A property bound to the first element with its name anywhere under the root, including a line's cell
  in another array's rows or template (a header `total` and a line `total`). Elements inside a row,
  a repeat, a row or `div` template of an array or a radio repeat are now skipped, whatever the key
  order.
- `control` again with the same model drew a repeated `div` twice (and its callbacks twice).
- A repeated `div` template stayed hidden in the form: its `required` fields blocked validation and
  were seen by `querySelectorAll` and a native submit.
- `makeSelectArray` removed sibling `select`s and refreshed one select per options array; every
  select bound to the array (one per row included) now gets the new options and keeps its selection.
- Per-row permissions stayed with the `<tr>` after `sort`, `reverse` or `array[i] = item`.
- Quadratic paths on large arrays: `push` one at a time, `sort`, `shift`, repeated `div` `push` and
  two-way matrices (4,000 pushes 847 ms → about 80 ms, `sort` of 8,000 rows 5.5 s → about 100 ms,
  800 `div` pushes 1.7 s → under 10 ms, 100 x 100 matrix 3.1 s → about 25 ms, Chromium).
- A `showLoadIcon` request that never answered blocked every later one (now: request timeouts).
- A matrix item set to `v = undefined` left an empty input that drawing the matrix again dropped; both
  now leave the cell blank.
- A select on a nested path read the path again from the nested object (`address.country` showed
  `address.address`'s country).
- A one-way form with a `data-jarvis-bd` row template made the objects bound after it two-way,
  depending on key order.
- `e.cancelBubble = …` / `e.returnValue = …` in a `handle()` handler threw.
- A `callback` key naming an inherited function (`toString`, `__defineGetter__`) was called, and could
  throw.
- `<jarvis-tag-input>` lost focus after a chip was removed in a two-way form; `<jarvis-number-input>`
  rounded negative halves towards zero (`-1.005` gave `-1`, `-2.675` `-2.67`; now half away from zero, on the digits) and read
  `0.0000001` as `NaN`.
