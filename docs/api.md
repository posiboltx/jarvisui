# JarvisUI API reference

Everything is a named export of `@posibolt/jarvisui` (`src/jarvisui.js`). The module has no
side effects on import; it touches the DOM only when you call it.

```js
import { control, handle, fetch, registerErrorHandler } from '@posibolt/jarvisui'
// or: import * as jarvis from '@posibolt/jarvisui'
```

Contents

- [Markup: the data-jarvis attributes](#markup-the-data-jarvis-attributes)
- [Binding](#binding): `control`, bound arrays, `makeSelectArray`, `refreshOptions`, `sanitizeCustomElements`, `registerCustomComponent`
- [Events](#events): `handle`, `handleMultiple`, `handleForm`, `setRecordEventHandler`, `clearAllEventHandlers`
- [Element data](#element-data): `data`, `rowData`, `rowIndex`
- [Privileges](#privileges): `handlePrivConfig`, `handlePrivConfigRow`
- [Server commands](#server-commands): `fetch`, `multipart`, `downloadFile`, `awaitPendingActivity`, `setServerAndContext`, `getServerWithContext`, `getServerOnly`
- [Handlers](#handlers): `registerErrorHandler`, `registerInProgressAndCompleted`
- [Response adapter](#response-adapter): `setResponseAdapter`, `apiResponseAdapter`
- [Transport](#transport): `setTransport`, `setDownloadHandler`
- [Messages](#messages): `setMessages`
- [Utilities](#utilities): `deepcopy`, `copyObject`, `sleep`, `startDebug`, `stopDebug`

---

## Markup: the data-jarvis attributes

| Attribute | On | Meaning |
|---|---|---|
| `data-jarvis="name"` | any element | Names the element. `control(name, …)` and `handle(name, …)` find elements by it. Inside a bound element, a property path (`name`, `org.name`) binds that property of the data object to the first element carrying it. |
| `data-jarvis-bd` | the element given to `control`, a repeated `tr`/`div`, a `select`, a `select-input` | Two-way binding: the data object (or array, or options array) is wrapped in a Proxy, so assigning to it updates the page. Without it, binding is page-to-object only (change events still write back). |
| `data-jarvis-callback="key"` | bound element, repeated row, `select`, radio, matrix table | `options[key]` (the third argument of `control`) is called with the element after it is bound: each row of an array, each `option` of a select, each radio, each matrix cell and row, and a bound field again after each change. |
| `data-jarvis-options="key"` | `select`, radio, `button`, `input is="select-input"` | The options array: `options[key]` from `control`, or, inside a table row, `rowData[key]`. Each option is `{ value, name }`. On a `button` it is stored as the element's `options` data. |
| `data-jarvis-value="field"`, `data-jarvis-name="field"` | `select` | Field of each option used for the option's value and text, in place of `value` and `name`. |
| `data-jarvis-repeat="name"` | radio `input` | Names the ancestor element (by its `data-jarvis`) that is repeated once per option. A `label` with the option's `name` is added after each radio. |
| `data-jarvis-mapper="key"` | `td` | `options[key]` is an array of `{ from, to }`; the cell shows `to` for the first `from` equal to the value. Mapped text is not given line breaks. |
| `data-jarvis-dynamic-array` | `table` | The bound data is a matrix (see below), not an object. |
| `data-jarvis-ro` | matrix `table` | Read-only matrix: cells show text, not inputs. |
| `data-jarvis-display="key"` | any element | Target of the privilege configuration (`handlePrivConfig`). |
| `is="select-input"` | `input` | A text input that picks from an options list. Its value is the option's `name`; on change the bound `{ name, value }` pair is set from the option with that name (or cleared when the input is emptied). The library only reads the attribute; it does not define the element. |
| `data-all="false"` | `input is="select-input"` | For `sanitizeCustomElements`: an unmatched value gets an empty name instead of the `allOption` message. |

### How values are shown

| Element | Shown as | Written back on `change` |
|---|---|---|
| `input`, `textarea` | `value` (`null`/`undefined` become `''`) | the string value; a `type="number"` input writes `Number(value)` |
| `input type="checkbox"` | checked when the value is `true` or `> 0` | `true` / `false` |
| `input type="radio"` | the radio whose value equals the property is checked | the clicked radio's value |
| `select` | options from `data-jarvis-options`, selected value from the property | the selected value |
| `td` | HTML-escaped text, line breaks become `<br>`, optional mapper; `false` shows `false` | - |
| `div` | HTML-escaped text, line breaks become `<br>`; a DOM `Node` is inserted as is; `undefined` leaves it unchanged | - |
| `label` | `textContent` | - |
| `img` | `src="data:image/jpeg;base64, <value>"`; `null`/`undefined` give `./images/noImage.png` | - |
| custom component (see `registerCustomComponent`) | `element.render(value)` | `element.value` |

Other elements (for example `span`) are found but not written to. A nested object is bound with
dotted paths (`data-jarvis="org.name"`). An array is bound to a `tr` or a `div` (repeated once per
item). A property for which no element exists is skipped.

### Matrix tables

`control(name, matrix)` on a `table` with `data-jarvis-dynamic-array` and

```js
{ type: 'jarvisMatrix',
  rowElements: [{ value, name }], colElements: [{ value, name, type }],   // type: 'integer' | 'number' | 'date' | other
  data: [{ r: rowValue, c: colValue, v: value }] }
```

builds a header row of column names and one row per row element. Each cell is an input (or text
with `data-jarvis-ro`). On change, an `integer` cell refuses non-integers and a `number` cell
refuses non-numbers (the previous value is restored); the value is written to the cell's `v`.
A combination with no data gets a placeholder `div.inactive-variant-cell` with the
`matrixCellUnavailable` message as its title, and a Bootstrap tooltip when `window.bootstrap`
is present.

---

## Binding

### `control(name, data, options?) → data | undefined`

Binds `data` to every element with `data-jarvis="name"` and to the elements inside them.

- `data` must be an object or an array; otherwise an error is logged and `undefined` is returned.
- `options` is an object of lookups: option arrays (`data-jarvis-options`), mapper arrays
  (`data-jarvis-mapper`) and callbacks (`data-jarvis-callback`).
- If the first matching element has `data-jarvis-bd`, `data` is wrapped in a Proxy and that Proxy
  is returned; keep using the returned value, assignments to it update the page.
- If `data` is an array, the matching element itself (`tr` or `div`) is repeated.
- `data.privConfig`, when present, is applied with `handlePrivConfig` after binding.

Calling `control` again on the same element rebinds it (change listeners are replaced, not added).

### Bound arrays

An array bound to a `tr` or `div` that has `data-jarvis-bd` (or inside a two-way `control`) becomes a
Proxy with two extra methods:

- `array.jarvisPush(item)` adds the item and a row at the end (table rows).
- `array.jarvisSplice(index, count = 1)` removes `count` items and their rows; the following rows
  get their `rowIndex` renumbered. `array.jarvisSplice(index, count, item)` inserts `item` at `index`.
- Assigning `array[i] = item` re-renders row `i` of a table. For a repeated `div`, any assignment
  re-renders all the repeats.

Setting `array.length = 0` does not clear a table; use `jarvisSplice(0, array.length)`.

### `makeSelectArray(arr, values)`

`arr` is an options array bound to a `select` with `data-jarvis-bd`. Replaces its content with
`values` and re-renders the select. Does nothing for an array that is not bound to a select.

### `refreshOptions(observableOptions, newOptions)`

Replaces the content of an options array in place (`splice` then `push`), so every element that
reads the same array (for example a `select-input`'s stored options) sees the new options.

### `sanitizeCustomElements(ancestorSelector, data, options)`

For each `input[is="select-input"]` under `document.querySelector(ancestorSelector)`: the first
segment of its `data-jarvis` names a `{ name, value }` pair in `data`; its `name` is set to the
name of the option in `options[data-jarvis-options]` whose `value` matches. When none matches, the
name becomes the `allOption` message (`'All'`), or `''` with `data-all="false"`.

### `registerCustomComponent(tag, componentClass, defineOptions?)`

Calls `customElements.define(tag, componentClass, defineOptions)` and marks `tag` as a custom
component: when bound, the element's `render(value)` is called, and on a `change` event the
element's `value` is written back. Define each tag once.

---

## Events

### `handle(name, events, handler, container?)` / `handle(name, events, container, handler)`

Delegated listener for elements with `data-jarvis="name"`, present now or added later.

- `events`: one or more space-separated event names. `focus` and `blur` are listened to as
  `focusin` and `focusout`. `mouseenter`/`mouseleave` match only the event target itself.
- `container`: an `Element`, `document`, `window`, a CSS selector string (every match), a
  `NodeList`/array; default `document`. The handler is not called for the container itself.
- `handler(event)` receives the browser event with `currentTarget` = the matched element,
  `originalEvent` = the browser event, `delegateTarget` = the container.
- Clicks on disabled elements, with a non-primary mouse button, and the second and later clicks
  of a double click (`detail > 1`) are ignored.
- When the matched element is a `button`, `preventDefault()` and `stopPropagation()` are called
  after the handler.
- Calling `handle` again with the same name, event and container replaces the previous handler.

### `handleMultiple(names, events, handler, container?)`

`handle` for each name of the `names` array.

### `handleForm(name, events, formName, handler)`

Like `handle`, but first runs `checkValidity()` on the form with `data-jarvis="formName"`. The form
gets the class `was-validated`; the handler runs only when the form is valid.

### `setRecordEventHandler(on)` / `clearAllEventHandlers()`

While recording is on, every `handle` call is remembered; `clearAllEventHandlers()` removes every
remembered handler (useful before tearing down a view).

---

## Element data

Element data is kept in a `WeakMap`, never in the DOM.

### `data(element, key?, value?)`

- `data(el, key)` returns the stored value; when none is stored, the element's `data-<key>`
  attribute converted (`'true'`, `'false'`, `'null'`, numbers, JSON objects/arrays), else
  `undefined`. Keys are camel-cased (`'original-id'` and `'originalId'` are the same key).
- `data(el, key, value)` stores `value` and returns `el`.
- `data(el)` returns all `data-*` attributes (converted) plus all stored values, except internal
  keys starting with `__`.

### `rowData(element)` / `rowIndex(element)`

The array item and index of the repeated row (`tr` or `div`) that contains `element`; every
element inside a bound row carries them. For a file input, store the files with
`data(input, 'dataJarvis', input.files)` before calling `multipart`.

---

## Privileges

### `handlePrivConfig(privConfig, orgAccess?, scope?, index = -1)`

`privConfig` maps keys to `'HIDDEN'`, `'READONLY'` or anything else (editable). For each key, the
elements with `data-jarvis-display="key"` inside `scope` (an `Element`, an element id with or
without `#`, or `document` by default) are hidden (`display: none`), disabled together with all
their descendants, or enabled together with their descendants. With `orgAccess === false`,
editable elements are hidden instead. With `index >= 0` only the `index`-th match of each key
is changed. `control` calls it with `data.privConfig`.

### `handlePrivConfigRow(privConfig, index)`

`handlePrivConfig(privConfig, undefined, undefined, index)`.

---

## Server commands

A **command** is a plain object:

| Field | Meaning |
|---|---|
| `url` | Address. See "Addresses" below. |
| `inputJson` | `true`: the body is JSON (`application/json`). Otherwise form-encoded (flat objects only). |
| `dataType` | `'json'` (default): the answer is parsed as JSON. Any other value: the text is returned. |
| `showLoadIcon` | `true`: waits for other requests with the flag to finish, and calls the in-progress handlers. |
| `onError(message, code, fieldErrors)` | Takes every failure of this command except `confirm`, `accepted` and `unauthorized` answers (and the `unauthorized` answer of a failed request when a logout handler is registered); the registered handlers are then not called. |
| `onMessage(message, code)` | Takes the informational message of a successful answer. |
| `jsonName` | `multipart` with `inputJson`: the form part name of the JSON body. |
| `absolute`, `context` | See "Addresses". |

**Addresses.** If the command has no `absolute` field (or any value other than `null`), `url` is
used as written. With `absolute: null` and `context: null`, the address is the server context
from `setServerAndContext` followed by `url`. With `absolute: null` and any other `context`
(including a missing one), the address is `server + '/' + context` and `url` is not used.

Requests are sent with `credentials: 'include'`.

### `fetch(command, data, confirmCallback?, headers?) → Promise<data | null>`

Sends `data` with `POST`. Resolves with:

- the `data` of an `ok` answer, or the whole body when the response adapter does not recognise an
  envelope; `null` for an empty 2xx body;
- the whole envelope (`raw`) of an `accepted` answer;
- `null` after a failure (the failure has already been given to `onError` or the handlers).

When the answer is `confirm` and `confirmCallback` is truthy, the registered confirm handler is
asked; on `true` the command is sent again, marked as confirmed by the response adapter:
`confirmData(data)` for an object body (default: a copy with `confirm: true`),
`confirmUrl(url)` for an array body (default: `?confirm=true`, or `&confirm=true` when the url
already has a query). On `false`, resolves with `null`. Without `confirmCallback`, a `confirm`
answer goes to the error handler.

Note: a plain (non-envelope) answer that is a string or a number resolves with `undefined`, and a
plain `true` answer is treated as a confirmation and the command is sent again.

`headers` are added to the request (and passed to the transport).

### `multipart(command, data, fileNames, confirmCallback?) → Promise<data | null>`

Sends a `multipart/form-data` `POST`. With `command.inputJson`, `data` goes as a JSON part named
`command.jsonName`; otherwise each property of `data` is a form field. For each name in
`fileNames`, the files stored on the element `data-jarvis="name"` (`data(el, 'dataJarvis')`)
are added under that name. Always shows the in-progress handlers. On a confirmed `confirm` answer
the command is sent again to `confirmUrl(url)`. The confirmed retry is a deep copy of the command;
`onError` is kept on it but `onMessage` is not.

### `downloadFile(command, params, filename)`

Sends `params` (form-encoded, or JSON with `inputJson`) with `XMLHttpRequest` `POST` and saves the
answer. A `Content-Disposition` file name replaces `filename`. With `Content-Disposition: inline`
the answer is printed as a PDF through a hidden iframe; otherwise it is downloaded. On failure: a
`504` gives the `requestTimedOut` message, a JSON error body is read with the response adapter
and its message and code go to the error handler, anything else gives `downloadError`; without an
error handler, `alert(downloadErrorAlert)`. If a download handler is set (`setDownloadHandler`) and
returns a truthy value, nothing is sent.

### `awaitPendingActivity(timeoutMs = 30000) → Promise<boolean>`

Waits for the requests already in flight when it is called (not the ones started later). Resolves
`true` when all of them succeeded, `false` when one failed (it has already reported its error) or
the wait timed out (the error handler then gets the `pendingActivityTimeout` message with code
`-3`). Use it before an action that depends on earlier saves, such as a field's change handler
still on its way when a Save button is clicked.

### `setServerAndContext(server, context?)`, `getServerWithContext()`, `getServerOnly()`

Set and read the server (`'https://host'`) and the server context (`server + '/' + context`, or
`server` without a context) used by commands with `absolute: null`.

---

## Handlers

### `registerErrorHandler(errorHandler, confirmHandler, logoutHandler, fieldErrorHandler?)`

- `errorHandler(message, code)`: failures, and informational messages of successful answers when
  the command has no `onMessage`. Client-side failures use negative codes: `-1` file too large
  (HTTP 413), `-2` timed out (HTTP 504), `-3` `awaitPendingActivity` timed out.
- `confirmHandler(message, title) → Promise<boolean>`: asks the user to confirm. `title` is the
  answer's `title`, or its `code` when there is none.
- `logoutHandler(message)`: an `unauthorized` answer.
- `fieldErrorHandler(fieldErrors, code)` (optional): a failed request whose body carries
  non-empty field errors, when the command has no `onError`. Without it, `errorHandler(message,
  code)` is called.

Without an error handler, messages are shown with `alert()`. A `413` or `504` failure with neither
an `onError` nor an error handler throws.

### `registerInProgressAndCompleted(inProgress, completed)`

`inProgress()` is called 250 ms after the first concurrent request with `showLoadIcon` (or a
`multipart`) starts, `completed()` when the last one ends.

---

## Response adapter

### `setResponseAdapter(adapter)`

Sets how answers are read. `adapter.read` is required (a `TypeError` is thrown otherwise);
`confirmUrl` and `confirmData` are optional and default to those of `apiResponseAdapter`.
`setResponseAdapter(null)` restores the default.

```ts
interface ResponseAdapter {
  // null: not an envelope (a 2xx body is then returned as plain data; a failed request's body
  // then counts as having no readable error)
  read(body: unknown, context: { ok: true } | { ok: false, status: number }): null | {
    kind: 'ok' | 'confirm' | 'accepted' | 'unauthorized' | 'error',
    message?: string | null,  // ok: shown as information when not null; others: the error text
    code?: unknown,           // passed to the handlers with the message
    data?: unknown,           // ok: what fetch resolves with
    fieldErrors?: object,     // error: given to onError and fieldErrorHandler
    title?: string,           // confirm: the confirm dialog title
    raw: unknown,             // accepted: what fetch resolves with
  }
  confirmUrl?(url: string): string   // the address to resend to after a confirm (array body, multipart)
  confirmData?(data: object): object // the body to resend after a confirm (object body)
}
```

`context.ok` is `true` for a 2xx body and `false` for the JSON body of a failed request
(`status` is the HTTP status). For a failed request only `unauthorized` (with a logout handler
registered) is treated differently; every other kind is an error.

What each kind does:

| kind | 2xx answer | Body of a failed request |
|---|---|---|
| `ok` | resolves with `data`; a non-null `message` goes to `onMessage`, else the error handler, else `alert` | error |
| `confirm` | confirm handler (with `confirmCallback` and a confirm handler), then resend; otherwise error handler | error |
| `accepted` | resolves with `raw` | error |
| `unauthorized` | logout handler, else error handler | logout handler, else as error |
| `error` | `onError`, else error handler, else `alert` | `onError`, else `fieldErrorHandler` (with field errors), else error handler, else `alert` |

For a 2xx answer, `confirm`, `accepted` and `unauthorized` are handled as above only when an error
handler is registered; without one, every answer other than `ok` (and `error` with `onError`) is
shown with `alert(message)` and `fetch` resolves with `null`.

### `apiResponseAdapter`

The default adapter (frozen). It reads the envelope

```js
{ httpHeaders, httpStatusCode, message, data, otherParams, errorCode, title? }
```

by `httpStatusCode`: `200` ok, `201` confirm, `202` accepted, `403` unauthorized, anything else
error; `errorCode` is the code and `otherParams` the field errors. A 2xx body is an envelope only
when it has the first five fields. The body of a failed request is read whenever it is present:
`httpStatusCode` `403` is unauthorized, everything else is an error (so a plain
`{ message: '…' }` error body still shows its message). `confirmUrl` appends `?confirm=true`
(`&confirm=true` after an existing query), `confirmData` returns a deep copy with
`confirm: true`.

---

## Transport

### `setTransport(fn | undefined)`

Replaces the HTTP call for `fetch` and `multipart`, for tests, demos or offline hosts.

```js
setTransport(async ({ command, url, data, inputJson, dataType, headers, formData }) => {
  return body            // what the server would answer (an envelope or plain data)
  // or: throw { status: 400, responseJSON: errorBody }   // what a failed request would give
})
```

`formData` is given for `multipart` only. Everything after the call (adapter, handlers, confirm
flow) is the same as for a real request. `setTransport(undefined)` restores HTTP.

### `setDownloadHandler(fn | undefined)`

`fn({ command, params, filename, inputJson })` is offered every `downloadFile` first; when it
returns (or resolves with) a truthy value the download is considered handled.

---

## Messages

### `setMessages(partial | null)`

Replaces some of the user-facing texts (string values only; other keys are kept);
`setMessages(null)` restores all defaults.

| Key | Default | Used for |
|---|---|---|
| `fileTooLarge` | `The file is too large` | HTTP 413 (code `-1`) |
| `requestTimedOut` | `Request timed out` | HTTP 504 (code `-2`), also for `downloadFile` |
| `internalServerError` | `Internal Server Error` | a failed request with no readable error body |
| `downloadError` | `Download Error` | `downloadFile` failure with no readable body |
| `downloadErrorAlert` | `Error in download` | `downloadFile` failure without an error handler |
| `pendingActivityTimeout` | `An earlier operation on this screen has not finished yet. Please complete it and try again.` | `awaitPendingActivity` timeout (code `-3`) |
| `allOption` | `All` | `sanitizeCustomElements` when no option matches |
| `matrixCellUnavailable` | `Not available` | title of a matrix cell without data |

---

## Utilities

- `deepcopy(obj)`: `JSON.parse(JSON.stringify(obj))` (`null` stays `null`).
- `copyObject(source, target)`: copies the leaf values of `source` into the existing structure of
  `target`, recursively.
- `sleep(ms) → Promise<void>`.
- `startDebug()` / `stopDebug()`: log some binding steps with `console.log`.
