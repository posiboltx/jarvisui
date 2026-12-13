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

## Install

```sh
npm install @posibolt/jarvisui
```

```js
import { control, handle, fetch } from '@posibolt/jarvisui'
```

Without a bundler, import `node_modules/@posibolt/jarvisui/src/jarvisui.js` directly with
`<script type="module">` or an import map.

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
  import * as jarvis from '@posibolt/jarvisui'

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
[`examples/`](examples/): run `node scripts/serve.js` and open
<http://127.0.0.1:4173/examples/>. It fakes the server with `setTransport`, so no backend is needed.

## The server contract

By default (`apiResponseAdapter`) the server answers with an envelope:

```json
{ "httpHeaders": null, "httpStatusCode": 200, "message": null, "data": { "id": 7 },
  "otherParams": null, "errorCode": null }
```

| `httpStatusCode` | Meaning |
|---|---|
| 200 | Success: `fetch` resolves with `data`; a non-null `message` is shown as information. |
| 201 | Ask the user to confirm `message` (when `fetch` is called with `confirmCallback` true); on yes the command is sent again with `confirm: true` in the body (or `?confirm=true` on the URL for a list body or a multipart upload). |
| 202 | Accepted: `fetch` resolves with the whole envelope. |
| 403 | The session ended: the logout handler is called. |
| other | Error: `message` and `errorCode` go to the command's `onError` or to the error handler; `otherParams` holds field errors. |

A 2xx body that is not an envelope is returned as plain data. The JSON body of a failed request
(4xx/5xx) is read as an envelope too: `httpStatusCode` 403 calls the logout handler, anything else
is an error.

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

Current Chromium-based browsers and Firefox; the test suite runs in both. The library uses ES2020,
`Proxy`, `WeakMap`, `CSS.escape`, `fetch` and `customElements`. Safari is not tested. The
`is="select-input"` attribute is only read, never registered, so the library itself does not need
customized built-in elements.

## Development

```sh
npm install
npx playwright install chromium firefox
npm test                 # Playwright, Chromium + Firefox, against tests/harness.html
node scripts/serve.js    # static server for the examples and the test harness
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © 2026 Posibolt
