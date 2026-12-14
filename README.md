# JarvisUI

Two-way data binding between plain JavaScript objects and HTML, driven by `data-jarvis`
attributes, plus delegated event handling and a small client for JSON commands. One ES module,
no runtime dependencies, no build step, no virtual DOM: your HTML stays the template.

- `control(name, data, options)` binds an object to a form, or an array to repeated table rows or
  divs. With `data-jarvis-bd`, assigning to the object updates the page; editing a field always
  updates the object.
- `handle(name, event, handler)` attaches a delegated listener to `data-jarvis="name"` elements,
  including ones added later.
- `fetch(command, data)` posts to your server and reads the answer through a pluggable response
  adapter: success data, informational messages, field errors, "are you sure?" confirmations,
  logout on an expired session.

## Why JarvisUI?

There is no shortage of front-end frameworks, so it is fair to ask why another one. JarvisUI was
built from the work of shipping real, data-driven applications, and it solves the problems those
applications run into again and again, in one small file with no dependencies.

### Your HTML stays the template

Screens are plain HTML with `data-jarvis` attributes. There is no template language, no virtual
DOM, no compiler and no build step: a single ES module. Anyone who can write HTML
and CSS can build or change a screen, and the page in the browser is the page in the file. It
works with any CSS framework, or none.

### Data binding that covers real screens

- **Two-way binding of forms and nested objects.** Assigning to the object, or to an object nested
  in it at any depth, updates the page; editing a field updates the object: text, numbers,
  checkboxes, radios, selects, `a.b.c` paths.
- **Lists and line grids.** An array bound to a table row or a `div` repeats it. The plain array
  methods (`push`, `splice`, `sort`, ...) add, insert, remove and reorder rows; rows and repeats that
  do not change are left in place and renumbered, so an editable grid needs no rendering code, and
  thousands of rows stay fast.
- **Matrix tables.** A rows × columns grid of typed cells from one data structure.
- **Option lists and value mapping.** Selects, radio groups and type-ahead inputs fed from arrays;
  codes shown as readable labels in table cells.
- **Field permissions, if you want them.** One configuration object hides fields or makes them
  read-only, per screen or per row, so access rules sent by your server apply without
  per-screen code.

### The conversation with the server is part of the framework

Making an HTTP call is easy; handling everything around it on every screen is not. JarvisUI does
it in one place:

- success data and informational messages;
- validation errors delivered to the right fields;
- "Are you sure?" confirmations from the server, after which the request is sent again
  automatically;
- logout when the session has expired;
- a busy indicator, and `awaitPendingActivity()` so a Save click waits for changes still on their
  way to the server;
- request timeouts (two minutes by default, per command or page-wide), so a server that never answers
  does not block the screen.

A request is a plain object, and a screen can take its own errors or messages (`onError`,
`onMessage`) without changing the global behaviour. Your server's response format is not imposed:
a small response adapter tells JarvisUI how to read it.

### Components without a framework

Any standard custom element with `render(value)` and `value` becomes a bindable field with one
call, `registerCustomComponent`. The `components/` folder shows how, and contributions to it are
welcome.

### Safe by default

Text bound into the page is HTML-escaped, and every value placed in a selector is escaped with
`CSS.escape`. Showing user-entered data needs no extra care.

### Testable without a server

`setTransport` replaces the HTTP call with a function, so screens can be built, demonstrated and
tested against fake data with no backend. Every bundled example works this way.

### Proven in production

JarvisUI runs in production in many commercial products. This release is the dependency-free
edition of the same library.

### Where JarvisUI fits best

- Admin panels, back offices and internal tools
- Data entry: forms, editable grids, documents with header and lines
- Dashboards and portals over a JSON API
- Settings and account screens in web applications
- Adding interactivity to pages rendered by any server, one screen at a time, without rewriting
  the whole front end
- Teams that want screens anyone who knows HTML can read and change

## Install

```sh
npm install @posiboltx/jarvisui
```

```js
import { control, handle, fetch } from '@posiboltx/jarvisui'
```

Without a bundler, import `node_modules/@posiboltx/jarvisui/src/jarvisui.js` directly with
`<script type="module">` or an import map.

There are no TypeScript type definitions yet: in a TypeScript project, declare the module yourself
(`declare module '@posiboltx/jarvisui'`) or import it from JavaScript.

## Example

```html
<table data-jarvis="customerTable">
  <tbody>
    <tr data-jarvis="customers" data-jarvis-bd>
      <td data-jarvis="name"></td>
      <td data-jarvis="city"></td>
      <td><button type="button" data-jarvis="edit">Edit</button></td>
    </tr>
  </tbody>
</table>

<form data-jarvis="customerForm" data-jarvis-bd>
  <input data-jarvis="name"> <input data-jarvis="city">
  <select data-jarvis="status" data-jarvis-options="statuses"></select>
  <button type="button" data-jarvis="save">Save</button>
</form>

<script type="module">
  import * as jarvis from '@posiboltx/jarvisui'

  const statuses = [{ value: 'A', name: 'Active' }, { value: 'H', name: 'On hold' }]
  const customers = await jarvis.fetch({ url: '/api/customers/list', inputJson: true }, {})
  const model = jarvis.control('customerTable', { customers })   // one row per customer

  let form, index = -1
  jarvis.handle('edit', 'click', (e) => {
    index = jarvis.rowIndex(e.currentTarget)
    form = jarvis.control('customerForm', jarvis.deepcopy(jarvis.rowData(e.currentTarget)), { statuses })
  })

  jarvis.handle('save', 'click', async () => {
    const saved = await jarvis.fetch({ url: '/api/customers/save', inputJson: true }, form)
    if (saved && index >= 0) model.customers[index] = saved       // the row re-renders
  })
</script>
```

A complete, runnable version (with add, delete with confirmation and field errors) is in
[`examples/basic/`](https://github.com/posiboltx/jarvisui/tree/main/examples/basic): run `node scripts/serve.js` and open
<http://127.0.0.1:4173/examples/basic/>. It fakes the server with `setTransport`, so no backend is needed.

## Examples

[`examples/`](https://github.com/posiboltx/jarvisui/tree/main/examples) has runnable pages: the basic list and form, an order entry screen with a line
grid and totals, a record list with field permissions per role, and a size × colour stock matrix. Run
`node scripts/serve.js` and open <http://127.0.0.1:4173/examples/>; every server is faked in the page.

## Components

Optional custom elements live in [`components/`](components/): `<jarvis-tag-input>` and
`<jarvis-number-input>`. Import one and call its register function to use it (for example
`@posiboltx/jarvisui/components/number-input.js`). [`components/README.md`](components/README.md) explains
the component contract and how to contribute one.

## The server contract

By default (`apiResponseAdapter`) the server answers with an envelope:

```json
{ "httpHeaders": null, "httpStatusCode": 200, "message": null, "data": { "id": 7 },
  "otherParams": null, "errorCode": null }
```

| `httpStatusCode` | Meaning |
|---|---|
| 200 | Success: `fetch` resolves with `data` as it is (`true`, `0`, `''` and strings included); a `message` that is not `null` or `''` is shown as information. |
| 201 | Ask the user to confirm `message` (when `fetch` is called with `confirmCallback` true); on yes the command is sent again with `confirm: true` in the body (or `?confirm=true` on the URL for a list body or a multipart upload). |
| 202 | Accepted: `fetch` resolves with the whole envelope. |
| 403 | The session ended: the logout handler is called. |
| other | Error: `message` and `errorCode` go to the command's `onError` or to the error handler; `otherParams` holds field errors. |

A 2xx body that is not an envelope is returned as plain data. The JSON body of a failed request
(4xx/5xx) is read as an envelope too: `httpStatusCode` 403 calls the logout handler, anything else
is an error. A 401 or 403 with an empty or HTML body (a login page) calls the logout handler too.

Register the handlers once:

```js
jarvis.registerErrorHandler(
  (message, code) => showToast(message),                 // errors and information
  async (message, title) => confirm(message),            // 201: resolve true to resend
  async (message) => location.assign('/login'),          // 403
  (fieldErrors, code) => markInvalidFields(fieldErrors), // optional: field errors of a failure
)
```

### Your own envelope

Plug in an adapter that maps your server's answers to the five kinds JarvisUI understands:

```js
jarvis.setResponseAdapter({
  read(body, { ok, status }) {
    if (!body || typeof body !== 'object' || !('status' in body)) return null   // plain data
    const kind = { done: 'ok', ask: 'confirm', queued: 'accepted', denied: 'unauthorized' }[body.status] ?? 'error'
    return { kind, message: body.error?.text ?? body.note ?? null, code: body.error?.code,
             data: body.payload, fieldErrors: body.error?.fields, title: body.title, raw: body }
  },
  confirmUrl: (url) => url + (url.includes('?') ? '&' : '?') + 'approved=yes',   // optional
  confirmData: (data) => ({ ...data, approved: true }),                          // optional
})
```

See [docs/api.md](docs/api.md#response-adapter) for the full contract, and for every export and
`data-jarvis` attribute.

## Security notes

Values bound to a `div` or `td` are HTML-escaped before line breaks become `<br>`; values placed
into CSS selectors go through `CSS.escape`. See [SECURITY.md](SECURITY.md).

## Browser support

The library and the components are plain ES2022: they use `??=`, `WeakRef`, `Array.prototype.at()`
and class fields (`#private`, `static`), together with `Proxy`, `WeakMap`, `CSS.escape`, `fetch` and
`customElements`. Any browser that runs ES2022 modules should work. The test suite runs in the
Chromium and Firefox builds of Playwright 1.66 (Chromium 160, Firefox 162); Safari and older
versions are not tested. The `is="select-input"` attribute is only read, never registered, so the
library itself does not need customized built-in elements.

## Development

```sh
npm install
npx playwright install chromium firefox
npm test                 # Playwright, Chromium + Firefox, against tests/harness.html
node scripts/serve.js    # static server for the examples and the test harness
```

## Contributing

JarvisUI is free to use and to build on. If you improve it, please send the improvement back:
fixes, new components and examples are all welcome, so everyone benefits from them. Commits are
signed off (`git commit -s`) to confirm you have the right to contribute the code. See
[CONTRIBUTING.md](https://github.com/posiboltx/jarvisui/blob/main/CONTRIBUTING.md).

## License

Licensed under the [Apache License, Version 2.0](LICENSE). See [NOTICE](NOTICE): you may build on
JarvisUI freely, but a modified or derived version must keep the notices and must not be presented
as JarvisUI itself.
