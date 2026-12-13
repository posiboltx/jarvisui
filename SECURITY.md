# Security policy

## Supported versions

Security fixes are made on the latest released version.

## Reporting a vulnerability

Please do not open a public issue for a security problem. Report it privately to:

[opensource@posibolt.com](mailto:opensource@posibolt.com)

Include a description, the affected version and, if possible, a minimal page that reproduces it.
You will receive an acknowledgement, and a fix or mitigation will be coordinated with you before
any public disclosure.

## How JarvisUI handles untrusted values

JarvisUI writes data into the page. These are the rules it follows, so you can reason about what
reaches the DOM.

**Bound text is escaped.** A value bound to a `div` or a `td` is converted to text and
HTML-escaped (`&`, `<`, `>`, `"`, `'`) before line breaks are turned into `<br>`; only then is it
assigned with `innerHTML`. A value bound to a `label` is set with `textContent`; to an `input`,
`textarea` or `select` through the `value` property. Matrix headers, row names and cells use
`textContent`, `createTextNode` or the `value` property, never markup. Option labels of a `select`
and radio labels are set with `textContent`.

The one exception is deliberate: if the bound value is a DOM `Node`, it is inserted as is. Only
bind nodes you built yourself.

**Selector values are escaped.** Every value placed into a CSS selector (the `data-jarvis` name
given to `control` and `handle`, privilege keys, radio group names and values, a scope element id
given to `handlePrivConfig` without a leading `#`) goes through `CSS.escape`, so a value containing quotes or brackets cannot change the selector.

**Things to keep in mind**

- A scope given to `handlePrivConfig` that starts with `#` is used as a selector as written.
- An `img` bound to a value gets `src="data:image/jpeg;base64, <value>"`; the value is not
  validated.
- Requests are sent with `credentials: 'include'`, so cookies go with cross-origin requests to
  servers that allow it. Protect state-changing endpoints against CSRF on the server.
- Messages from the server are passed to your error, confirm and logout handlers as strings.
  Display them as text. The built-in fallback uses `alert()`.
- `setTransport` and `setDownloadHandler` replace the network layer entirely; treat whatever they
  return as you would a server answer.
