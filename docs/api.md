# JarvisUI API reference

Everything is a named export of `@posiboltx/jarvisui` (`src/jarvisui.js`). The module has no
side effects on import; it touches the DOM only when you call it.

```js
import { control, handle, fetch, registerErrorHandler } from '@posiboltx/jarvisui'
// or: import * as jarvis from '@posiboltx/jarvisui'
```

Contents

- [Markup: the data-jarvis attributes](#markup-the-data-jarvis-attributes)
- [Binding](#binding): `control`, `release`, bound arrays, `makeSelectArray`, `refreshOptions`, `sanitizeCustomElements`, `registerCustomComponent`
- [Events](#events): `handle`, `handleMultiple`, `handleForm`, `setRecordEventHandler`, `clearAllEventHandlers`
- [Element data](#element-data): `data`, `rowData`, `rowIndex`, `boundData`
- [Field permissions](#field-permissions): `handlePrivConfig`, `handlePrivConfigRow`
- [Server commands](#server-commands): `fetch`, `multipart`, `downloadFile`, `awaitPendingActivity`, `setRequestTimeout`, `setServerAndContext`, `getServerWithContext`, `getServerOnly`
- [Handlers](#handlers): `registerErrorHandler`, `registerInProgressAndCompleted`
- [Response adapter](#response-adapter): `setResponseAdapter`, `apiResponseAdapter`
- [Transport](#transport): `setTransport`, `setDownloadHandler`
- [Messages](#messages): `setMessages`
- [Utilities](#utilities): `deepcopy`, `copyObject`, `sleep`, `startDebug`, `stopDebug`
- [Things to know](#things-to-know): behaviours that surprise people, in one place

---

## Markup: the data-jarvis attributes

| Attribute | On | Meaning |
|---|---|---|
| `data-jarvis="name"` | any element | Names the element. `control(name, …)` and `handle(name, …)` find elements by it. Inside a bound element, a property path (`name`, `org.name`) binds that property of the data object to the first element carrying it that is not inside a row or repeat, a row or `div` template of an array (a `tr`, a `div` marked with `data-jarvis-bd` or `data-jarvis-template`, or a `div` whose path holds an array in the data), a radio repeat or another `control`'s element: a header `total` is never bound to a line's `total` cell, whatever the key order. A field directly under the bound element comes before one inside a section. See [Sections, templates and wrappers](#sections-templates-and-wrappers). |
| `data-jarvis-unbound` | an `input`, `textarea`, `select` or custom component inside a bound element; a named `tr` or `div` | Not a field of the bound object: it is never bound, never cleared by a later bind, and its edits write nothing (a search or filter box inside a bound form). On a named `tr` or `div` (an "add line" row with a button, a static block): never a template, and a section (its fields are fields of the enclosing object). `handle()` still finds it by its `data-jarvis`. |
| `data-jarvis-template` | a `tr` or `div` with a dotted `data-jarvis` | Marks a row or repeated `div` template whose path the data may not reach yet (`order.lines` with no `order`): it is kept out of sight until an array is assigned there (see [Nested objects](#nested-objects)). `data-jarvis-bd` marks a template too (and makes it two-way). A named `tr` is a row template without either; an unmarked `div` is a section until an array is at its path (see [Sections, templates and wrappers](#sections-templates-and-wrappers)). |
| `data-jarvis-noimage="url"` | `img` | What the image shows for `null` or `undefined`, in place of the default (an inline grey picture). |
| `data-jarvis-bd` | the element given to `control`, a repeated `tr`/`div`, a `select`, a `select-input` | Two-way binding: the data object (or array, or options array) is wrapped in a Proxy, so assigning to it updates the page; so are the plain objects and bound arrays nested in it, at any depth (see [Nested objects](#nested-objects)). Without it, binding is page-to-object only (change events still write back). |
| `data-jarvis-callback="key"` | bound element, repeated row, `select`, radio, matrix table | `options[key]` (the third argument of `control`) is called with the element after it is bound (each row of an array, each `option` of a select, each radio, each matrix cell and row), and then once per user edit and once per assignment (see [Callbacks](#callbacks)). |
| `data-jarvis-options="key"` | `select`, radio, `button`, `input is="select-input"` | The options array: `options[key]` from `control`, or, inside a table row, `rowData[key]`. Each option is `{ value, name }`. On a `button` it is stored as the element's `options` data. A key that names no array (or no `options` argument at all): the select is not filled (and, as it is not bound, writes nothing back) and the radio group is not repeated. |
| `data-jarvis-value="field"`, `data-jarvis-name="field"` | `select` | Field of each option used for the option's value and text, in place of `value` and `name`. |
| `data-jarvis-repeat="name"` | radio `input` | Names the ancestor element (by its `data-jarvis`) that is repeated once per option. A `label` with the option's `name` is added after each radio. The element itself is taken out of the page (a comment, `<!--jarvis radios-->`, keeps its place) and kept: binding the group again (a new object, `control` again, a row bound again) removes the repeats made before and repeats it again, so there is always one radio per option. Each radio gets the `name` attribute followed by the bind's index (`kind0` at the top level, `pick1` in row 1) and the id `<repeat name><option index><bind's index>` (`kindRepeat20`), which its label's `for` names; when another group the library repeated in the page already has that name, or an element of the page has one of those ids (two forms with the same markup, two groups of one form with the same `name`), `_2`, `_3`, ... is added to the name and to every id of the group (`kind0_2`, `kindRepeat20_2`), so each group is its own native radio group and each label checks its own radio. |
| `data-jarvis-mapper="key"` | `td` | `options[key]` is an array of `{ from, to }`; the cell shows `to` for the first `from` equal to the value, compared as strings. A `null` or `undefined` value matches only an entry whose `from` is `null`, and shows empty when there is none; an entry whose `from` is `null` or `undefined` matches no other value; entries that are not objects are skipped. An unmapped value shows as usual. Mapped text is not given line breaks. |
| `data-jarvis-dynamic-array` | `table` | The bound data is a matrix (see below), not an object: the object given to `control` for the table itself, or the property the table is bound to inside a bound element (`data-jarvis="stock"` holding a matrix). |
| `data-jarvis-ro` | matrix `table` | Read-only matrix: cells show text, not inputs. |
| `data-jarvis-display="key"` | any element | Target of the field-permission configuration (see [Field permissions](#field-permissions)). |
| `is="select-input"` | `input` | A text input that picks from an options list. Its value is the option's `name` (the bound name is shown also when there are no options); on change the bound `{ name, value }` pair is set from the option with that name (or cleared when the input is emptied). Text that no option has is refused: the input shows the bound name again, nothing is written and no callback runs. Only `is="select-input"` counts: an input with another `is` value is an ordinary input. The library only reads the attribute; it does not define the element. |
| `data-all="false"` | `input is="select-input"` | For `sanitizeCustomElements`: an unmatched value gets an empty name instead of the `allOption` message. |

### How values are shown

| Element | Shown as | Written back on `change` |
|---|---|---|
| `input type="file"` | never set by binding: `null`, `undefined` and `''` clear the selection (the only change a script may make), any other value is ignored | the input's `value` string (the browser's `C:\fakepath\...`); `multipart` reads the files themselves |
| `input`, `textarea` | `value` (`null`/`undefined` become `''`). A `Date` in an `input type="date"`, `"datetime-local"` or `"time"` shows the form that input accepts, from its local date and time (`2026-01-02`, `2026-01-02T03:04`, `03:04:05`; an invalid `Date` shows `''`); in any other input, `String(value)` | the string value; a `type="number"` input writes `Number(value)`, `null` when emptied; text the browser cannot read as a number (`1-2`, `1e`, `validity.badInput`) is refused: the input shows the bound value again, nothing is written and no callback runs |
| `input type="checkbox"` | checked when the value is `true` or `> 0` | `true` / `false` |
| `input type="radio"` | the radio whose option value equals the property, compared as strings (`'2'` checks the option `2`), is checked and the others are unchecked. A value no option has, `null` and `undefined` leave none checked (at the first bind and when assigned). Only the radios the library repeated for that group change: another group with the same `name` elsewhere in the page (another form) is left alone. A group written in the markup (radios with the same `data-jarvis` path and no `data-jarvis-repeat`) is bound too: the radio whose `value` attribute equals the property is checked | the clicked radio's option value as given in the options array, with its type (`2` stays a number); for a group written in the markup, the radio's `value` attribute (a string) |
| `select multiple` | as a `select`; an array value selects every option whose value equals one of its items (as a string); a value that is not an array counts as an array of one; `null` and `undefined` select none. The array stays a plain array (it is a value, not made observable): two-way, assign a new array to change the selection (`model.tags = [...model.tags, 3]`); changing it in place (`push`, `splice`, `model.tags[0] = 2`) does not change the page until the property is assigned or bound again | the array of the selected options' values, in option order, each with its type as in the options array (`[]` for none) |
| `select` | options from `data-jarvis-options`, or the select's own `<option>`s when it has no `data-jarvis-options`; the option whose value equals the property (as a string) is selected. A value no option has, and `null`, select none (`selectedIndex` -1) unless an option has the value `''`. At the first bind `undefined` leaves the browser's default (the first option); an assigned `undefined` selects none, like `null` | the selected option's value as given in the options array (the `data-jarvis-value` field, else `value`), with its type: `2` stays a number, `true` a boolean, `null` stays `null`. An option the library did not make (added by your code, or the select's own options) writes the select's value string, and no selection writes `''` |
| `td` | HTML-escaped text of `String(value)`, line breaks become `<br>`, optional mapper; `false` shows `false`, `null` and `undefined` show nothing | - |
| `div` | HTML-escaped text of `String(value)`, line breaks become `<br>`; `false` shows `false`, as in a `td`; a DOM `Node` is inserted as is; `undefined` leaves it unchanged. A `div` that holds `data-jarvis` elements (a wrapper or a template) shows no value: it is left as written | - |
| `label` | `textContent`: `String(value)`, `''` for `null`/`undefined` | - |
| `img` | `src="data:image/jpeg;base64, <value>"`; `null`/`undefined` give the `data-jarvis-noimage` URL, else an inline grey picture (an SVG data URI: no file to ship) | - |
| custom component (see `registerCustomComponent`) | `element.render(value)` | `element.value` |

Other elements (for example `span`) are found but not written to. A nested object is bound with
dotted paths (`data-jarvis="org.name"`, `data-jarvis="org.addr.city"`). An array is bound to a `tr`
or a `div` (repeated once per item). A property for which no element exists is skipped. A value that
String() cannot convert (an `Object.create(null)` object) shows as `[object Object]`.

An object that is not plain (a `Date`, a class instance, a `Map`), bound to an element that shows
values (`input` other than a file input or an input button, `textarea`, `select`, `td`, `label`, `img`,
a `div` with no `data-jarvis` elements in it), is shown there as a value by the rules above, at the first bind as when it is assigned: it is not
walked into. Bound to no such element, its own fields are bound by their dotted paths
(`data-jarvis="when.year"`), as before (it is not made observable). Only plain objects (an object
literal, a `JSON.parse` result, an `Object.create(null)` object) are ever wrapped in a Proxy: an
array item that is not plain (a `Date`, a class instance, one with `#private` fields) gets its row or
repeat, its fields are bound one-way, and it stays in the array as itself (its methods and private
fields work); a class instance given to `control` itself is bound one-way and returned as it is.

#### Missing properties

A field whose property the bound object does not have (an `input` other than a file input or an input
button, a `textarea`, `select`, radio group, `td`, `div`, `label`, `img`, custom component or matrix
table bound by its path inside the bound element) is bound to the object: an edit creates the
property in it, and with `data-jarvis-bd` an assignment to the property shows it. No callback runs for
such a field. What it shows depends on whether the field has been bound before:

- A display element (`div`, `td`, `label`, `img`, and any element that is not a form field) is emptied
  only when a bind wrote a value into it before: one no bind wrote into (static text, a hint, a logo, a
  `td` holding action links) keeps its markup on every bind, first or later. The rules below are for
  form fields (`input`, `textarea`, `select`, radio group, custom component) and matrix tables.
- An element with `data-jarvis-unbound` is not a field at all: never bound, never emptied, and its
  edits write nothing.
- The first time the field is bound it keeps the HTML as written: an `<input value="1">` still shows
  `1`, a checkbox written `checked` stays checked, a select keeps its `selected` option, a `div`, `td`
  or `label` keeps its text, an `img` its `src`, a custom component is not rendered and a matrix table
  keeps its content. This is the case for a fresh `control` on markup never bound before, and for every
  row or repeat made from a template (at the first bind, for an array assigned later, by `push`,
  `splice`, ..., and the repeats a repeated `div` draws again). Nothing is copied into the object: it
  gets the property only when the user edits the field (or the application assigns it). A select
  filled from an options array and a radio group have no selection written in the markup: they
  select none.
- Bound again (`control` again on the same element, with the same or other data, a new object
  assigned to a nested property, a table row bound to a new item by `array[i] = item`, `sort`,
  `reverse`, `fill` or `copyWithin`), the field is emptied, as when its object is set to `null` (see
  [Nested objects](#nested-objects)): what it showed belonged to the old object.

A field further down, under a property that is missing or is not an object (`order.addr.city` with no
`addr`, or `addr: null`), writes nothing, as under an object set to `null`; it keeps the HTML as
written the first time it is bound and is emptied after that (assign an object, `model.addr = {}`, to
make it editable). Row and `div` templates, wrappers (a `div` or `tr` holding fields by their full
path; never hidden, also when the object is `null`) and other elements (`span`, `button`,
`input type="file"`, `input type="submit"`) are not fields and are left as they are. The fields inside
a section (a named `div`, `section`, `fieldset`, `label`, ... that is neither a template nor a wrapper)
are fields of the enclosing object, missing ones included.

### Matrix tables

`control(name, matrix)` on a `table` with `data-jarvis-dynamic-array` and

```js
{ type: 'jarvisMatrix',
  rowElements: [{ value, name }], colElements: [{ value, name, type }],   // type: 'integer' | 'number' | 'date' | other
  data: [{ r: rowValue, c: colValue, v: value }] }
```

builds a header row of column names and one row per row element. Rows and columns appear in the
order in which their values first appear in `data`; a row or column element with no entry in `data`
is left out. An item whose `r` or `c` names no row or column element, an item that is not an object,
and every item when `rowElements` or `colElements` is missing or not an array (taken as empty), are
not shown; they stay in `data`. A `data` that is not an array draws nothing. Each cell is an input (or
text with `data-jarvis-ro`). On change, the value is checked after leading and trailing spaces are
removed:

| Column type | Accepted | Examples refused |
|---|---|---|
| `integer` | an optional `+` or `-`, then digits: `7`, `-3`, `+4`, `007` | `2.5`, `1e3`, `0x10`, `Infinity`, `NaN`, `1,000` |
| `number` | an optional `+` or `-`, then digits with at most one decimal point: `2.25`, `-0.5`, `.5`, `1.` | `1e-3`, `0x10`, `Infinity`, `NaN`, `1.2.3`, `1,5` |

A refused value is taken back: the previous value is shown again and the cell's `v` keeps its
previous value. An accepted value is written to the cell's `v`: as a `Number` for `integer` and
`number` columns (an emptied cell gives `null`), as the input's string for the other types.

With `data-jarvis-bd` on the table, or on the element given to `control` when the matrix is a
property of the bound object, the matrix is two-way. The matrix, its `data` array and each item
of `data` are made observable and their proxies take their places (in the object you passed too,
as for [nested objects](#nested-objects)):

```js
const stock = control('stockMatrix', matrix, options)   // <table data-jarvis="stockMatrix" data-jarvis-dynamic-array data-jarvis-bd>
stock.data[0].v = 12                                     // that cell shows 12; the table's callback runs with its td
stock.data[1] = { r: 'S', c: 'red', v: 4 }               // the matrix is drawn again
stock.colElements = [{ value: 'red', name: 'Red', type: 'integer' }]   // drawn again
```

- Assigning to an item's `v` shows the value in its cell (the input, or the text of a read-only
  cell) and runs the table's `data-jarvis-callback` once with the cell's `td`. An assignment is
  trusted: it is not checked against the column type and is shown and stored as given (a
  `type="number"` input shows nothing for a value that is not a number). A refused edit after it
  shows the assigned value again. An item that had no cell (its `v` was `undefined`) draws the
  matrix again, unless its `r` or `c` names no row or column element (it has no place in the table;
  nothing is drawn and no callback runs).
- Replacing an item (`data[i] = item`), `data`, `rowElements` or `colElements`, changing `data`
  with an array method (`splice`, `shift`, `sort`, ...) or its `length`, or assigning a new matrix to
  the property that holds it (`model.stock = {...}`) draws the table again, as the first bind does:
  the callbacks of every cell and row run.
- `data.push(...items)` and `data.pop()` change only the cells of their items: a pushed item that is
  the first at its row and column shows in its cell (that cell's callback runs), and a popped item's
  cell becomes blank; another item at the same place, or one with no place, changes nothing on the
  page. The table is drawn again (every callback runs) only when a pushed item brings in a row or
  column element not shown yet, or a popped item was the last one of its row or column. The old matrix and the items no longer in `data` no
  longer change the page. Changing `r`, `c` or an element of `rowElements` / `colElements` in place
  draws nothing: replace the item or the array.
- Setting the property that holds a matrix to `null`, or to any value that is not a plain object,
  empties the table.
- A user edit writes `v` through the item's proxy; the callback still runs once per accepted edit.
- Without `data-jarvis-bd` the matrix is one-way: edits write `v`, assignments change nothing.
A combination with no data gets a placeholder `div.inactive-variant-cell` with the
`matrixCellUnavailable` message as its title, and a Bootstrap tooltip when `window.bootstrap`
is present.

---

## Binding

### `control(name, data, options?) → data | undefined`

Binds `data` to every element with `data-jarvis="name"` and to the elements inside them.

- `data` must be an object or an array; otherwise an error is logged and `undefined` is returned.
  An object that is not plain (a class instance) is bound one-way and returned as it is.
- `options` is an object of lookups: option arrays (`data-jarvis-options`), mapper arrays
  (`data-jarvis-mapper`) and callbacks (`data-jarvis-callback`). It is optional: without it (or
  with `null`) every lookup behaves as if its key were absent: a radio group is not repeated, a
  select is not filled from an array, a mapper `td` shows the value unmapped and no callback runs. A mapper `td`
  outside table rows uses these options; inside a row, the options of the row's `control`.
- If the first matching element has `data-jarvis-bd`, `data` is wrapped in a Proxy and that Proxy
  is returned; keep using the returned value, assignments to it update the page. The plain objects
  nested in it and the arrays bound to rows are replaced, in `data` itself, by their proxies (see
  [Nested objects](#nested-objects)).
- If `data` is an array, the matching element itself (`tr` or `div`) is repeated.
- `data.privConfig`, a field-permission configuration, is applied with `handlePrivConfig` after
  binding when present (see [Field permissions](#field-permissions)): an object's to the page, an
  array's (an array given to `control`, or bound inside the data) only to its table or the parent of
  its repeated `div`.
- A `select` given to `control` itself is bound to one property: the one its `data-jarvis` names
  (`control('country', { country: 'ZA', region: 'EU' })` binds `country`). When the data does not
  have it, no option is selected and a choice creates it.
- So is a value or display element given to `control` itself: an `input` (text, checkbox, number,
  `is="select-input"`, ...; not a radio, file input or button), a `textarea`, an `img`, or a `label`
  with no `data-jarvis` element inside (`control('note', { note: 'x' })` on
  `<textarea data-jarvis="note">` shows `x`). It is shown, written back, kept up to date two-way and
  gets its callback exactly as the same element does as a field of a form; a property the data does
  not have is bound as a missing field (an edit creates it). A `label` with fields inside is a
  wrapper: its fields are bound, as before. Other roots with the same name (a form) are bound as
  usual in the same call.
- Frozen data (`Object.freeze`, at any depth) is bound one-way: it is shown, never wrapped in a Proxy,
  and nothing throws. With `startDebug()` a `console.warn` names it.
- Every element with `data-jarvis="name"` is bound, as one scope: two forms with the same name bound by
  one `control` call share the object, and a property binds to the first element with its path in
  either. Give each form its own name to bind them apart.
- An element bound by another `control` call (a form inside a bound page) is a boundary: the outer
  `control` neither binds, clears nor writes anything inside it, whichever is bound first. The inner
  one keeps its own object. So do the rows (or repeats) of an array given to `control` itself
  (`control('lines', [...])`): a `control` of a form around them leaves them linked to that array and
  does not draw its own `lines` there, nor does an assignment to that form's `lines`. This holds
  whether the form was bound before or after, when the form is bound again (`control('page', m)`,
  `control('lines', arr)`, `control('page', m)`), and after `sort`, `reverse`, `fill` or `copyWithin`
  of the array; `release('lines')` ends it.
- A control root name must not be used as a field name inside another bound form. `control(name,
  data)` decides over the set of all elements with `data-jarvis="name"`. Call the fields among them
  that another `control` bound (a value field: an input, `select`, `textarea`, `label`, `td`, `img`,
  custom component, matrix table, or a `div` that shows a value) the other control's fields.
  - When `data` is an array, only a `tr`, a `div` or a `table` can draw it; another element with the
    name is skipped.
  - When at least one element with the name is not another control's field, only those elements are
    bound, and every field of another control is skipped (an `<input data-jarvis="customer">` of an
    order form, when a customer panel is also named `customer`, stays with the order form whether or
    not the order has `customer` yet).
  - When every element with the name is another control's field, a field linked to a property its
    control's object has (`order.customer` is there) is skipped; each other one becomes a root of
    this `control`: its old change listener and its links to the other object go, and it is a
    boundary for the other form from then on.
  - There is no exemption by element type: a `select` (with or without this call's options), a matrix
    table and a custom component follow the same rule.
- The other way round: when a `control` finds, at one of its own paths whose property its data has, an
  element that another `control` bound first as its own root (an `<input data-jarvis="customer">`
  given to `control('customer', …)` before the order form is bound), or rows another `control` drew,
  the element stays with that `control` and is not bound.
- Each kind of skip gives one `console.warn` per `control` call (always, not only with
  `startDebug()`), naming the first such element and how many more there are. When every element with
  the name is skipped, `control` returns `undefined` with that warning and no error. Give one of them
  another name to bind both.

Calling `control` again on the same element rebinds it (change listeners are replaced, not added),
and a radio group is repeated again in place of the radios of the previous call. An array bound to
rows or a repeated `div` (one-way or two-way) is drawn again from the original template in place of
the rows or repeats of the previous call: one row per item, static rows kept; `null`, or new data
without that property, removes them.
The same holds for an array given to `control` itself (`control('lines', [...])` on a row template),
even when the previous array was empty. Fields whose property the new data does not have are emptied
and bound to the new data (see [Missing properties](#missing-properties)). With `data-jarvis-bd`, the
object bound there before, and the objects, arrays and array items it holds, no longer change these
elements: assigning to them changes nothing on the page (calling `control` again with the same object
keeps it bound). If the application
puts the template markup back itself (for example by resetting the `tbody`), the template in the page
is used.

`control` goes into an object held by the data (to bind its fields, and two-way to make it
observable) only when an element under the bound element has a `data-jarvis` path that continues
through it (`org.name` for `org`), or a row template or radio group bound there earlier and taken out
of the page does. So data that holds a cycle (`d.self = d`, an item holding its parent) binds, one-way
and two-way: the cycle is followed as deep as the markup asks (`data-jarvis="self.self.name"` binds
two levels down) and no further. An object no path goes through is neither walked nor made observable;
two-way, one that is already observable (the bound object itself, in a cycle) is put in place as its
proxy, so that `model.self.name = 'x'` updates `name`.

The same object can be bound in several places: two rows of a table (`[item, item]`), two paths of a
form (`{ a: o, b: o }` with `a.name` and `b.name`), or a cycle bound at several depths. With
`data-jarvis-bd`, an assignment to one of its properties updates every element bound to it (each
element's callback runs once), and an edit in one place shows in the others. A row or repeat that is
removed, or a place where another object is assigned, no longer changes; the other places stay bound.
Two elements with the same `data-jarvis` under one bound element are not two places: only the first is
bound, as at the first bind.

### Sections, templates and wrappers

A named `tr` or `div` (one with `data-jarvis`) under a bound element is one of three things, by one
rule that does not depend on the order of the keys in the data:

1. **A wrapper**: its fields are named by full path inside it. It is never a template and never
   hidden, also when its object is `null`.

   ```html
   <div data-jarvis="address"><input data-jarvis="address.street"></div>
   ```

2. **A repeat template**: it carries `data-jarvis-template` or `data-jarvis-bd`, or the data at its
   path is an array, or it is a `tr`. A header property is never bound into it. A named `tr` whose list
   is `null` or `undefined` is still a row template: it is kept out of the page until an array is
   assigned there. A table holds one row template; a second named `tr` in the same table is kept out
   of the page (put a static row in its own table, or mark it `data-jarvis-unbound`).

   A `tr`, or a `div` marked with `data-jarvis-bd` or `data-jarvis-template`, that is **not inside a
   row or a `div` repeat** and whose path is **missing** from the bound data (the key is not there; not
   `null`, not an array) is left in place as written and untouched by that bind: it may be the root of
   another `control` (an inner form or a totals row bound by its own name, before or after the outer
   one), or a template for later. It is taken out of the page only when an array is assigned at its
   path (it is then the template of that array), when `null` or `undefined` is assigned there
   (`model.lines = null`: it is kept out of the page as for `[]` then `null`), or when a bind finds
   that key `null`, `undefined` or an array. Rows or repeats a bind drew there before go when that bind's new data lacks the key, as for
   `null`.

   Inside a row or a `div` repeat, a list missing from the row's item is a `null` list: the nested
   template is kept out of the page in that row, and an array assigned to the item later
   (`model.lines[1].taxes = [...]`) is drawn there. A row bound again (`sort`, `array[i] = item`)
   shows the nested list of its new item, or none when that item lacks it.

   ```html
   <tr data-jarvis="lines"><td data-jarvis="total"></td></tr>            <!-- lines: null at first -->
   <div data-jarvis="tags" data-jarvis-bd><span data-jarvis="t"></span></div>
   ```

3. **A section**: anything else, such as a `div`, `section`, `fieldset` or `label` whose data is not
   an array and that is not marked. A section is transparent: the fields inside it are fields of the
   enclosing object, for binding, missing fields, clearing and two-way writes. It is never hidden or
   removed because its own name is `null` or missing in the data.

   ```html
   <form data-jarvis="customer" data-jarvis-bd>
     <div data-jarvis="shippingTab"><input data-jarvis="street"></div>   <!-- binds customer.street -->
   </form>
   ```

An unmarked `div` whose list is `null` or missing at the first bind is a section until a list is
assigned at its path: a header `total` binds to the header element outside it (a field directly under
the bound element comes before one inside a section), and when an array is later assigned there
(`model.lines = [...]`, or `control` again with a list) the `div` becomes the template, drawn from its
markup as written. Mark it with `data-jarvis-bd` or `data-jarvis-template` to have it handled as a
template from the start.

### Nested objects

With `data-jarvis-bd`, a plain object nested in the bound object (an object literal, a
`JSON.parse` result or an `Object.create(null)` object, not a `Date` or a class instance) is two-way
like the bound object itself, at any depth:

```js
const model = control('customerForm', { name: 'A', org: { name: 'B', addr: { city: 'Doha' } } })
model.org.addr.city = 'Dubai'        // the field with data-jarvis="org.addr.city" changes, its callback runs
model.org = { name: 'C', addr: { city: 'Muscat' } }   // org.name and org.addr.city show the new object
```

- When `control` binds, each nested plain object that an element's path goes through (`org` for
  `data-jarvis="org.name"`, at any depth) is made observable and its proxy takes its place in the
  parent object, so `model.org`, the original object's `org` and every later read return the same
  proxy (one proxy per object). Editing a nested field writes to that proxy. A nested object that no
  path goes through is left as it is (see [Binding](#binding) for circular data).
- Assigning a plain object to a property binds its fields again, as the first bind did (callbacks
  included). The object it replaced is no longer bound there: assigning to it does not change the
  page. A `null` or `undefined` property that is assigned an object is bound the same way. A field
  whose property the new object lacks (`model.org = { name: 'C' }` with an `org.city` field) is
  emptied, and an edit there writes `city` into the new object, never into the old one.
- Assigning an array to a property whose array is bound to table rows or a repeated `div` draws the
  new array there, as the first bind does, and watches it (see [Bound arrays](#bound-arrays)).
- Setting a nested object to `null`, `undefined` or another non-object value (`model.org = null`),
  or replacing it by an object that is not plain (a `Date`, a class instance, a `Map`, ...),
  clears what was bound under it, at any depth: inputs and textareas show `''`, checkboxes and radios
  are unchecked, selects have no option selected, `td`, `div` and `label` that a bind wrote into are
  emptied, an `img` shows its no-image picture, a custom component gets `render(undefined)`, and the rows and repeats of the
  arrays under it are removed. No callback runs for the cleared fields. The old object is detached
  both ways: assigning to it no longer changes the page, and editing those fields writes nothing
  until an object is assigned to the property again, which binds it as the first bind does.
  Two exceptions for a value that is not a plain object: a property bound to a custom component
  passes it to `render`, and a property bound to one element that shows values (an `input`,
  `select`, `td`, `div`, `label`, ...) shows it there, as any value (a `Date` in an input shows
  its string).
- Templates under an object that the bound object does not reach: a `tr` or `div` marked as a
  template, with `data-jarvis-template` or `data-jarvis-bd`, whose dotted path (`order.lines`,
  `order.tags`) goes through an object that is `null`, `undefined` or not an object, or whose last
  property is `null` or `undefined`, is handled as a `null` array at the first bind (see
  [Bound arrays](#bound-arrays)): it is not shown, its callback is not called, and an array assigned
  later (`model.order = { lines: [...] }`, `model.order.lines = [...]`) is drawn there. A path that is
  missing from the data (no `order` key, or `{ order: { no: 1 } }` with no `lines`) leaves the
  template in place as written and untouched, except inside a row or a `div` repeat, where it is a
  `null` list (see [Sections, templates and wrappers](#sections-templates-and-wrappers)); an array
  assigned there later is drawn the same way. Rows or repeats drawn there before go when a new object without that
  property is assigned (`model.order = { no: 2 }`), as for `null`. A `tr` with neither attribute is
  handled the same way (a named `tr` is always a row template); a `div` with neither attribute is a
  section, shown and transparent; when an array is assigned at its path later, it is found then and
  drawn as a template. A `tr` or `div` that holds fields of the bound object by their full path (`<div
  data-jarvis="order.box"><span data-jarvis="order.title">`) is a wrapper, never a template (also when
  its object is `null`), and a radio group's repeated element is not a template either: both stay as
  they are.
- `delete model.prop` (at any depth, `delete model.org.city`) on a two-way object is shown as
  `undefined` assigned, by the rules of a missing property bound again (see
  [Missing properties](#missing-properties)): a form field is emptied (inputs `''`, checkboxes and
  radios unchecked, selects with no option selected), a `td`, `div`, `label` or `img` that a bind
  wrote into is emptied (one that shows its markup keeps it), a nested object's fields are cleared and
  its rows go as for `null`. The fields stay bound: an edit creates the property again and an
  assignment shows it. No callback runs. A symbol key (`model[Symbol('tag')] = x`) is set (and
  deleted) as on any object and never shown.
- An object or array bound to a custom component is not made observable: it is passed to `render` as
  it is (see `registerCustomComponent`).
- Objects made with `Object.create(null)` are treated as plain objects everywhere: as the bound
  object, nested, as array items and as option rows.

### Bound arrays

An array bound to a `tr` or a `div` that has `data-jarvis-bd` (or inside a two-way `control`) is
watched: change it with the plain array methods and the page follows.

```js
const order = control('orderForm', { lines: [{ product: 'P1', qty: 1 }] })
order.lines.push({ product: 'P2', qty: 3 })     // one row is added
order.lines[1].qty = 4                          // that row's quantity cell changes
order.lines.splice(0, 1)                        // the first row goes; the other is renumbered
```

| On the array | Table rows | Repeated `div` |
|---|---|---|
| `push(...items)`, `unshift(...items)` | new rows are added at the end / at the start | new repeats are added at the end / at the start |
| `pop()`, `shift()` | the last / first row is removed | the last / first repeat is removed |
| `splice(start, count, ...items)` | `count` rows removed and the new rows inserted at `start` | the same, with repeats |
| `sort()`, `reverse()`, `fill()`, `copyWithin()` | the rows stay; each row whose item changed is bound again in place | all repeats redrawn |
| `array.length = n` (smaller) | the rows after `n` are removed (`n = 0` clears the table) | the repeats after `n` are removed |
| `array[array.length] = item` | a row is added at the end | a repeat is added at the end |
| `array[i] = item` (existing `i`) | row `i` is bound again to `item` | repeat `i` is bound again to `item` |

- A row bound again to another item (`array[i] = item`, and the rows `sort`, `reverse`, `fill` and
  `copyWithin` bind again) is no longer changed by the item it showed before, nor by the objects in
  that item: assigning to the old item changes nothing there. Its field permissions are reset (what
  the previous item's configuration hid or disabled is shown and enabled again) and the array's
  `privConfig` is applied again with the new item's `withinAccessScope`. An item that moved to another row (by
  `sort` or `reverse`) changes that row only. A field whose property the new item lacks is emptied
  (see [Missing properties](#missing-properties)).
- A row or repeat the library removes (`pop`, `shift`, `splice`, a smaller `length`, a new array or
  `null` in place of the array, the repeats of a `div` drawn again) is detached from its item, and
  from the objects and arrays in it: assigning to an item that is no longer in the array changes
  nothing and runs no callback. An item in two rows (`[item, item]`) shows in both; removing one row
  leaves the other bound.

- Every method returns what the native method returns (`push` the new length, `splice` the removed
  items, `sort` the array, ...).
- Only the rows (or repeats) that change are touched: the other `<tr>` elements and repeated `div`s
  stay the same DOM nodes, keep their state (focus, scroll, anything you set on them) and get their
  `rowIndex` renumbered (read on demand, so adding or removing one row costs no walk over the others).
  Large arrays stay linear: 4,000 single `push` calls, a `sort` of 8,000 rows or a 100 x 100 two-way
  matrix each take well under half a second.
- A plain object item that goes into the array (by any of the above) is made observable first (an
  item that is not plain, a `Date` or a class instance, stays as it is and its row is one-way): the array
  item, the row's `rowData` and the bound object are the same object, so `array[i].field = value`
  updates that row's element, and a change on the row's fields writes to `array[i]`. Keep using the
  item read from the array (`array[i]`), not the object you passed in.
- A new row or repeat is bound like the rows of the first bind: its `data-jarvis-callback` is called
  with the row, and the array's per-row field permissions (`array.privConfig` with the item's
  `withinAccessScope`, see [Field permissions](#field-permissions)) are applied to it; the same for
  each repeat of a repeated `div`.
- A row callback may change its own array (push a blank trailing line, remove its own row, `release`
  the list). Every row (or repeat) of a draw, an insert or an in-place rebind is made, given its item
  and put in the page before the first callback runs, so the change goes through the same path as any
  other and the rows stay one per item, each `rowIndex` its place. A row the change took out is not
  bound. A callback that throws leaves the other rows bound; the first error is thrown afterwards.
- `rowIndex` is the row's position in the bound array as it was after the last change of the array.
  Remove rows through the array (`splice`, `pop`, `shift`, `length`, a new array): a row the
  application takes out of the page itself is not seen until the array changes next, and the rows
  after it read their old indexes until then (that change numbers the rows by their places).
- Growing `length`, or assigning an index beyond `array.length` (`rows[4] = x` on two rows), adds
  empty rows (or repeats) for the holes, as for `null` items, so that rows and items stay one to one.
- One array may be drawn in several places: at two paths (`control('f', { a: lines, b: lines })` with a
  row template for `a` and one for `b`), in a table and a repeated `div`, or by two `control`s. Every
  method and every index or `length` assignment above updates each of them. A new array (or `null`) at
  one path redraws (or clears) that path's table or `div` only: the old array still updates the others.
  When the array is bound into a table or `div` in the page while a place it was drawn in earlier has
  left the page (markup the application replaced), that old place is dropped and no longer updated.
- An array in a nested object (`data-jarvis="order.lines"`, `model.order.lines`) is watched like one at
  the top level. Arrays that are not bound to a `tr` or `div` (for example the options of a `select`)
  keep the native methods and do not change the page.
- Assigning a new array (`model.lines = [...]`, `model.order.lines = [...]`, or a new `model.order`
  holding `lines`) draws it in place of the old one, as the first bind does (row callbacks and field
  permissions included), and watches it: `model.lines` then returns the new array's proxy, and the old
  array no longer changes the page.
- Static rows: a `tbody` may hold rows of its own before and after the row template (a heading row,
  a totals row). Every operation above, and a new array, works only on the rows the binding made, in
  their place: static rows are never removed, moved or rebound, and `rowIndex` of a bound row is its
  array index (a static row has none). The table keeps a comment node (`<!--jarvis rows-->`) where
  the template was; rows added to an empty array go there.
- Setting the property to `null`, `undefined` or another non-object value (`model.lines = null`)
  removes the rows or repeats of the old array (static rows stay) and the old array no longer changes
  the page; a later `model.lines = [...]` draws the new array in the same place.
- A repeated `div` template is taken out of the page when it is bound (a comment,
  `<!--jarvis repeats-->`, keeps its place; the repeats go before it), as a row template is: its fields
  (a `required` one included) are not in the form, `querySelectorAll` and a native submit do not see
  them. A repeat's callback runs after the repeat is bound, as a row's does, and `rowIndex` /
  `rowData` work inside a repeat.
- A property that is `null` or `undefined` at the first bind and is bound to a row template (a named
  `tr`) or a marked `div` template (`data-jarvis-bd` or `data-jarvis-template`): the template is not
  shown and its callback is not called; it is kept, so that an array assigned later (at the top level
  or on a nested path) is drawn there. A property missing from the data leaves the template in place,
  as written, until an array is assigned there; in a row or a `div` repeat (a nested list missing from
  the row's item) it counts as `null`. An unmarked `div` there is a section until an array is
  assigned (see [Sections, templates and wrappers](#sections-templates-and-wrappers)); a wrapper
  holding fields by their full path is never a template.
- An item that is `null`, `undefined` or not an object (a number, a string) still gets its row or
  repeat, so the rows stay one per item and `rowIndex` matches the array index. That row is the row
  template with nothing bound into it (empty fields); its `rowData` is the item itself. The row's
  `data-jarvis-callback` and the array's field permissions apply to it as to any row. Assigning such
  an item to an existing index of a table replaces that row with a new empty one.
- Redrawing a repeated `div` removes only the repeats the library made for it: other elements next
  to the template, including another repeated `div`, stay.
- A table or repeated `div` draws one array. When the application puts the row template markup back
  itself (resetting the `tbody`) and another array is then drawn there (`control` again,
  `model.lines = [...]`, or a `control` of the form around it), every array drawn there before, at
  any path or by any control, is no longer watched there: pushing to it changes nothing on the page.
- `delete array[i]` on a bound array is `array[i] = undefined`: the row (or repeat) stays, empty, so
  rows and items stay one to one (the array keeps its length and gets a hole).
- A row bound again in place (`sort`, `reverse`, `fill`, `copyWithin`, `array[i] = item`) whose
  `select` already shows the same options array, as it is now (one `<option>` per entry, each with
  its entry's value and name), keeps its `<option>` elements and only changes the selection (the
  select's callback is not called for the options again). When the array or an entry was changed in
  place since (`refreshOptions`, `opts[0].name = 'x'`, an entry replaced), that row's select is filled
  again from the array, and its callback runs for each option. Changing the array alone redraws
  nothing: the selects show the new options when they are bound again (a row bound again in place, a
  new array or object assigned where the select is, `control` again). Assigning the select's own
  field (`model.country = 2`) changes only the selection, never the options. To fill every select bound to the array at once, use
  `makeSelectArray` (selects with `data-jarvis-bd`).
- `array.jarvisPush(item)` and `array.jarvisSplice(index, count = 1)` /
  `array.jarvisSplice(index, count, item)` are kept for compatibility: `jarvisPush(item)` is
  `push(item)` and returns nothing; `jarvisSplice(index, count)` removes `count` items (nothing when
  `index` is missing or past the end); `jarvisSplice(index, count, item)` inserts `item` at `index`
  (the end when `index` is `undefined`) and removes nothing, whatever `count` is. Neither is
  enumerable, so `for...in`, `Object.keys` and `JSON.stringify` see the items only.

### Callbacks

`data-jarvis-callback="key"` names a function in the options given to `control`. It is called with
an element, never with the value. A key that names no function (missing, `null`, a string) calls
nothing:

| When | Called with |
|---|---|
| A field is bound (first bind, a new object or array assigned, a new row) | the field; each row (`tr` or repeated `div`) of an array, once it is bound; each `option` of a `select` filled from an options array (a `select` with its own options: the select); each radio; each matrix cell (`td`, editable or read-only) that holds an item, and each matrix row (`tr`). Not for a field whose property the object does not have |
| The user edits a field: a `change` of an input, textarea, checkbox, `select`, `select-input` or custom component, a click on a radio, an accepted matrix cell | that element (the clicked radio; the cell's `td`), once per edit, two-way or not. A refused edit (a matrix value, number input text the browser cannot read, `select-input` text no option has) runs nothing |
| A value is assigned to a bound property of a two-way object (`model.qty = 3`, `model.org.city = 'x'`, `model.lines[0].qty = 3`), or to `v` of an item of a two-way matrix | each element bound to it (an object bound in several places has several), once per assignment; for a radio group the radio now checked (the group's first radio when no radio has the value); for a matrix item the cell's `td` |

- The edit writes the value to the object first; with `data-jarvis-bd` that write is the assignment
  above, and its callback is the one call for the edit.
- Assigning the value a property already has does nothing: the same primitive (by `Object.is`, so
  `NaN` is the same as `NaN`) or the same object or array (the same identity, proxy or not) redraws
  nothing and runs no callback. A callback that normalises the value it is called for
  (`model.qty = Math.round(model.qty)`) therefore ends.
- Assigning an object or an array binds it again, so the callbacks of its fields and rows run as at
  the first bind. Clearing a property with `null` runs no callback. Mutating a bound array runs the
  row callback of each new or rebound row only.
- A callback key is looked up among the options' own properties only: `toString`, `constructor` or
  another inherited name calls nothing.
- A matrix cell of a two-way matrix runs the callback once per assignment to `v`; assigning `v =
  undefined` draws the matrix again, and the cell is blank (as an item whose `v` is `undefined` is
  drawn); drawing the matrix
  again (an item, `data`, `rowElements`, `colElements` or the matrix replaced) runs the callbacks of
  every cell and row, as the first bind. In a one-way matrix assigning to `v` neither changes the
  page nor runs the callback.

### `makeSelectArray(arr, values)`

`arr` is an options array bound to `select`s with `data-jarvis-bd`. Replaces its content with
`values` and fills every select bound to it again (two selects of a form, one per table row): each
keeps its bound value selected when the new options still have it. Other selects next to them are
never touched, and only the options change: a select a field permission or the application hid stays
hidden, and no field permission is applied again. Does nothing for an array that is not bound to a
select.

### `refreshOptions(observableOptions, newOptions)`

Replaces the content of an options array in place (`splice` then `push`), so every element that
reads the same array (for example a `select-input`'s stored options) sees the new options.

### `sanitizeCustomElements(ancestorSelector, data, options)`

For each `input[is="select-input"]` under `document.querySelector(ancestorSelector)`: the first
segment of its `data-jarvis` names a `{ name, value }` pair in `data`; its `name` is set to the
name of the option in `options[data-jarvis-options]` whose `value` is the same (`===`: `'1'` does not
match `1`). A pair whose `value` is `undefined` is left as it is. When none matches, the
name becomes the `allOption` message (`'All'`), or `''` with `data-all="false"`. Without `options`
(or without the named array in it), the names are left as they are. An input whose property `data`
does not have, or holds `null` or a value that is not an object, is skipped; so is everything when
no element matches `ancestorSelector` or `data` is not an object. Options that are not objects are
skipped.

### `registerCustomComponent(tag, componentClass, defineOptions?)`

Calls `customElements.define(tag, componentClass, defineOptions)` and marks `tag` as a custom
component: when bound, the element's `render(value)` is called, and on a `change` event the
element's `value` is written back. Define each tag once.

`render` receives the property's value as it is: `null`, a string, number or boolean, and also an
array or an object (bound to any other element, an object is bound through its own properties and an
array is repeated as rows; bound to a component, either is passed to `render`). Assign a new array or
object to the property to call `render` again; changes made inside it are not watched. Register the
tag before `control` binds markup that uses it. Ready-made
components and the full contract are in [`components/`](../components/README.md).

### `release(nameOrElement) → number`

Detaches everything the library bound under an element, or under every element
`data-jarvis="name"`: the objects and arrays bound there no longer change it (assignments, array
methods, matrix items), its fields no longer write to them (their change and click listeners go), no
callback runs for it, and the delegated listeners `handle()` put on it or on elements inside it go. The
rows, repeats and radio repeats the library made there are removed and their templates put back in
their places, so that a later `control` draws them again from the markup as written; the other
elements are left as they show. Data the application stored with `data()` stays. Use it before
removing a view whose model lives on, so the model does not keep the removed elements; `control`
binds it again. Returns the number of elements released.

- **A name bound to an array** (`control('lines', [...])` on a row or `div` template), or a row or
  repeat given itself: the table or `div` template it belongs to is released, once (it counts as one):
  its rows or repeats go, the template is put back in its place as written, and the array no longer
  changes the page (`push`, index assignments, items). Also when the array was emptied first (the
  template is then found by its name, as `control` finds it). `control('lines', [...])` then draws
  from the template. Only the template is released: the rest of the table (a footer bound to the
  form around it) stays bound and follows assignments.
- **Part of a bound form** (`release(element)` inside an element given to `control`): the links of
  every bound object to the elements under it go, the control's own objects and those of a control
  around it alike: fields, labels and other display elements, option selects, radio groups, and the
  tables and repeated `div`s there, or whose rows, repeats or template place are there (a released
  `tbody`) (their arrays are unlinked, and an array or object assigned to the
  outer model later, `model.lines = [...]`, is not drawn there). Edits there write nothing. The rest of
  the form stays bound. Once removed from the page, the released part can be garbage-collected while
  the model lives. A later `control` of the form (or of the part) binds it again.
- **One of several elements a `control` matched** (`control('f', data)` binding two forms named `f`):
  only that element is released; the others stay bound both ways to the same object. When the first
  of them is released while others stay bound, the model keeps it (not its fields) as the key of their
  binds; once the others are released too (in any order, or all at once with `release(name)`), the
  model lets go of it as well, so every one of them can be collected while the model lives.

---

## Events

### `handle(name, events, handler, container?, options?)` / `handle(name, events, container, handler, options?)`

Delegated listener for elements with `data-jarvis="name"`, present now or added later.

- `events`: one or more space-separated event names. `focus` and `blur` are listened to as
  `focusin` and `focusout`. `mouseenter`/`mouseleave` match only the event target itself.
- `container`: an `Element`, `document`, `window`, a CSS selector string (every match), a
  `NodeList`/array; default `document`. The handler is not called for the container itself.
- `handler(event)` receives the browser event with `currentTarget` = the matched element,
  `originalEvent` = the browser event, `delegateTarget` = the container.
- Clicks (and double clicks) on disabled elements are ignored: a form control that is disabled, an
  element with the `disabled` attribute (a link made read-only by a field permission), or an element
  inside one that a `readonly` field permission disabled. So are clicks with a non-primary mouse button.
- The second and later `click` events of a quick series (`detail > 1`) are ignored, so a double or
  triple click runs a click handler once. An ignored click keeps its default action (a checkbox
  double-clicked toggles twice), except on a `button`, whose clicks are always default-prevented (see
  below). Only `click` is guarded: `dblclick`, and any other event
  with a `detail` (a `CustomEvent`), reach their handler. `options`, an optional plain object as the
  last argument, turns the guard off for that registration: `handle('plus', 'click', add, undefined,
  { ignoreRepeatClicks: false })` runs `add` on every click. The same `options` are taken by
  `handleMultiple` and `handleForm`.
- A handler may set `e.cancelBubble` and `e.returnValue`; they are passed on to the browser event.
- When the matched element is a `button`, `preventDefault()` and `stopPropagation()` are called
  after the handler (and for an ignored repeat click).
- Calling `handle` again with the same name, event and container replaces the previous handler.
- Without a handler function (neither the third nor the fourth argument is a function) nothing is
  registered; the same for `handleForm` and `handleMultiple`.

### `handleMultiple(names, events, handler, container?, options?)`

`handle` for each name of the `names` array.

### `handleForm(name, events, formName, handler, options?)`

Like `handle`, but first runs `checkValidity()` on the form with `data-jarvis="formName"`, or, when
that element is not a `form`, on the closest `form` around it. The form gets the class
`was-validated`; the handler runs only when the form is valid. With no form (no element with that
name, or none around it), nothing is validated and the handler runs. Registrations are kept
per form and name: the same button name in two forms (`handleForm('save', 'click', 'customer', …)` and
`handleForm('save', 'click', 'supplier', …)`) runs the handler of the form the clicked button is in. A
later `handle` for the same name and event replaces them.

### `setRecordEventHandler(on)` / `clearAllEventHandlers()`

While recording is on, every `handle` call is remembered (a `handleForm` or `handleMultiple` call
too); `clearAllEventHandlers()` removes every remembered handler, and the `handleForm` registrations
made through them (useful before tearing down a view), and forgets them, so a later call does not
remove a handler registered again since.

---

## Element data

Element data is kept in a `WeakMap`, never in the DOM.

### `data(element, key?, value?)`

- `data(el, key)` returns the stored value; when none is stored, the element's `data-<key>`
  attribute converted (`'true'`, `'false'`, `'null'`, numbers, JSON objects/arrays), read from the
  attribute each time (a change to the attribute is seen; a JSON value is a new object at each read),
  else `undefined`. Keys are camel-cased (`'original-id'` and `'originalId'` are the same key).
- `data(el, key, value)` stores `value` and returns `el`.
- `data(el)` returns all `data-*` attributes (converted) plus all stored values, except internal
  keys starting with `__`. The library keeps its own element data under `__` keys, so an
  application key (`data(table, 'data', …)`, `'masterData'`) never collides with it. One exception:
  the options array of a `button`, `select` or `select-input` with `data-jarvis-options` is stored
  under `options` (and is returned by `data(el)`), as documented for those elements.
- The `__` keys are not part of the API and may change in any release: read the object an element
  is bound to with [`boundData(element)`](#bounddataelement).

### `rowData(element)` / `rowIndex(element)`

The array item and index of the repeated row (`tr` or repeated `div`) that contains `element`, or of
the matrix cell input. They are kept on the row and read from there (`data(el, 'dataJarvis')` and
`data(el, 'dataJarvisIndex')` give the same for any element in a row); a value the application stored
on the element itself with `data(el, 'dataJarvis', …)` comes first. For a file input, store the files
with `data(input, 'dataJarvis', input.files)` before calling `multipart`.

`rowIndex` is the row's position in the bound array as it was after the last change of the array.
Rows must be removed through the array (`splice`, `pop`, `shift`, `length`, a new array): when the
application removes a row from the page itself, the other rows keep their indexes until the array
changes next.

### `boundData(element)`

The object `element` is bound to: the object that holds the property the element shows or edits,
as bound (the proxy when the binding is two-way, so an assignment through it shows in the page).

- A field, display element, radio, `select` or custom component: the object that holds its property;
  for `data-jarvis="address.city"`, the nested `address` object. In a repeated row, the row's item
  (the same object as `rowData(element)`).
- An `input is="select-input"`: the `{ name, value }` pair it sets.
- A table or repeated `div` bound two-way: the array.
- `undefined` for an element no `control` bound (a wrapper, an element with no `data-jarvis`, a
  table or repeated `div` bound one-way), an element inside a released part (`release`) until
  `control` binds it again, and for `null` or `undefined`.

Read only: change the binding through the object (or by `control`), not by replacing it.

```js
handle('statusMenu', 'inputSelected', (e) => {
    const selected = boundData(e.currentTarget)   // { name, value }
    filter.status = selected.value
})
```

---

## Field permissions

A field-permission configuration is a plain object that maps `data-jarvis-display` keys to
`'hidden'`, `'readonly'` or `'editable'`:

```js
{ 'customer.creditLimit': 'readonly', 'customer.cost': 'hidden', 'action.delete': 'editable' }
```

Typically the server computes it for the current user and record and sends it with the data, as
`data.privConfig`; `control` applies it after binding. Using it is optional: elements without
`data-jarvis-display`, or keys that are not in the configuration, are left as they are.

Hiding or disabling fields in the page is a convenience for the user, not security: anyone can
change the page or call your server directly. The server must check every request against the
user's permissions on its own.

### `handlePrivConfig(privConfig, orgAccess?, scope?, index = -1)`

For each key of `privConfig`, the elements with `data-jarvis-display="key"` inside `scope` (an
`Element`, an element id with or without `#`, or `document` by default) are changed:

| Value | Effect |
|---|---|
| `'hidden'` or `'HIDDEN'` | hidden (`display: none`) |
| `'readonly'` or `'READONLY'` | disabled, together with all their descendants |
| `'editable'` or `'EDITABLE'`, and any other value | enabled, together with their descendants, also when the markup disables them (a screen may start disabled and let the configuration enable what the user may edit); hidden instead when `orgAccess` is `false` |

`orgAccess` is an optional **access-scope flag**: pass `false` when the record is outside the
user's scope (for example it belongs to another branch, team or tenant) and the user may see it but
not edit it; its editable elements are then hidden. `undefined` or `true` leaves editable elements
enabled. With `index >= 0` only the `index`-th match of each key is changed.

The keys are applied in a fixed order, whatever their order in the object: the `editable` keys first,
then the `readonly` keys, then the `hidden` keys. So an `editable` section never undoes the
`readonly` or `hidden` key of an element inside it, and a `readonly` section disables an element
inside it even when that element's own key is `editable`.

A configuration only changes the elements it names, in one direction: `'editable'` enables an
element but does not show one that an earlier configuration hid. To switch to another
configuration (another user or role on the same page), show the elements again first, for example
by re-rendering the markup or clearing their `style.display`.

Per row: when the array bound to table rows has a `privConfig` property (set it in code, for
example `rows.privConfig = config`), `control` applies it to each row as it is first built, with
the row's `withinAccessScope` property as the access-scope flag, so an editable element is hidden
only in the rows outside the user's scope. The array's configuration then applies to its table (for
a repeated `div`, to the template's parent element) only, never to the rest of the page; `data.privConfig`
applies to the whole page. Rows added later (`push`, `unshift`, `splice`, index
append) are given it in the same way, and so is each repeat of a repeated `div`. Rows bound again in
place (`sort`, `reverse`, `fill`, `copyWithin`, `array[i] = item`) have their permissions reset (what
the previous item's configuration hid or disabled is shown and enabled again) and the array's
configuration applied again with the new item's `withinAccessScope`; repeats drawn again get it as new
repeats.

### `handlePrivConfigRow(privConfig, index)`

`handlePrivConfig(privConfig, undefined, undefined, index)`.

---

## Server commands

A **command** is a plain object:

| Field | Meaning |
|---|---|
| `url` | Address. See "Addresses" below. |
| `inputJson` | `true`: the body is JSON (`application/json`). Otherwise form-encoded (flat objects only): each own property is a field, `undefined` is left out and `null` is sent as an empty value (`note=`); a list body takes `[name, value]` pairs or `{ name, value }` objects (as a form's `serializeArray()` gives them), any other list is refused with a `TypeError`; `multipart` form fields and `downloadFile` parameters follow the same rule. |
| `timeout` | Milliseconds before the request is given up (`fetch`, `multipart`, `downloadFile`); `0`, `Infinity`, and any value above `2147483647` (the longest delay a browser timer takes, about 24.8 days), wait for ever. Default: `setRequestTimeout`, `120000`. A request that times out is aborted and goes where a `504` goes: the `requestTimedOut` message with code `-2`; it gives back its place in the `showLoadIcon` queue and its pending activity counts as failed. |
| `dataType` | `fetch`: `'json'` (default): the answer is parsed as JSON. Any other value: the text is returned. `multipart` always parses the answer as JSON. |
| `showLoadIcon` | `true` (`fetch`, `downloadFile`): the request is queued with the other requests with the flag and every `multipart`, which are sent one at a time in the order they were started, and takes part in the in-progress handlers (see [`registerInProgressAndCompleted`](#registerinprogressandcompletedinprogress-completed)). |
| `onError(message, code, fieldErrors)` | Takes every failure of this command except `confirm`, `accepted` and `unauthorized` answers (and the `unauthorized` answer of a failed request when a logout handler is registered); the registered handlers are then not called. |
| `onMessage(message, code)` | Takes the informational message of a successful answer (a message that is `null`, missing or `''` is none: nothing is called). |
| `jsonName` | `multipart` with `inputJson`: the form part name of the JSON body; `'data'` when it is not given. |
| `absolute`, `context` | See "Addresses". |

**Addresses.** If the command has no `absolute` field (or any value other than `null`), `url` is
used as written. With `absolute: null` and `context` `null`, `undefined` or missing, the address is
the server context from `setServerAndContext` followed by `url` (`url` as written when no server has
been set). With `absolute: null` and any other `context`, the address is `server + '/' + context` and
`url` is not used.

Requests are sent with `credentials: 'include'`.

### `fetch(command, data, confirmCallback?, headers?) → Promise<data | null>`

Sends `data` with `POST`. Resolves with:

- the `data` of an `ok` answer, as it is (`true`, `false`, `0`, `''`, a number, a string, `null`, an
  object, an array), or the whole body when the response adapter does not recognise an envelope (with
  `dataType: 'text'`, the text); `null` for an empty 2xx body;
- the whole envelope (`raw`) of an `accepted` answer;
- `null` after a failure (the failure has already been given to `onError` or the handlers).

When the answer is `confirm` and `confirmCallback` is truthy, the registered confirm handler is
asked; on `true` the command is sent again (a `confirm` answer to the resend is asked again), marked as confirmed by the response adapter:
`confirmData(data)` for an object body (default: a copy with `confirm: true`),
`confirmUrl(url)` for an array body, no body (`null`, `undefined`) or a plain value (default:
`?confirm=true`, or `&confirm=true` when the url already has a query). On `false`, resolves with `null`. Without `confirmCallback`, a `confirm`
answer goes to the error handler.

Confirm questions are asked one at a time, page-wide: a confirm handler call waits until the one
before has settled, so two commands answered `confirm` at once get two questions in turn, and each
answer goes to its own command. The resend goes to the command's own address (whatever rule made it,
`context` included), marked by `confirmUrl` there.

`headers` are added to the request (and passed to the transport).

A failed request never rejects: it resolves with `null` after its failure has been reported. The
promise rejects only when:

- the body cannot be built (`JSON.stringify` throws, for example on a cycle): the request is not
  sent, and the promise rejects with that error;
- an application function called while the answer is handled throws: `onMessage`, `onError`, the
  error, confirm or logout handler, the completed handler, or the response adapter's `read`. The
  promise rejects with that same error; it is not turned into a server error (`internalServerError`,
  code `0`). A failure of the request itself (a network failure, an HTTP error status, a body that
  cannot be read, a transport that throws) still goes to the handlers as described under
  [`registerErrorHandler`](#registererrorhandlererrorhandler-confirmhandler-logouthandler-fielderrorhandler).
  `onError` and the handlers called for a failed request (`413`, `504`, an error body) are not
  wrapped either: when they throw, the promise rejects with their error.

In both cases the request has already given back its in-progress share (the next queued
`showLoadIcon` request goes ahead) and ended its pending activity, which counts as failed for
`awaitPendingActivity`. This also holds for the confirmed resend.

### `multipart(command, data, fileNames, confirmCallback?, container?) → Promise<data | null>`

Sends a `multipart/form-data` `POST`. With `command.inputJson`, `data` goes as a JSON part named
`command.jsonName` (`'data'` when it has none); otherwise each property of `data` is a form field. For each name in
`fileNames` (an array; leave it out, or pass anything else, to send no files), the files stored on the file input `data-jarvis="name"` (`data(el, 'dataJarvis')`)
are added under that name. The input is looked up:

1. within `container` when it is given (an element, or a CSS selector of one; the container itself
   counts): the first such input in it. When the container holds none (or the selector matches no
   element), no file is sent for that name: the page is not searched;
2. else, when `data` is an object bound two-way (`data-jarvis-bd`; the bound object, its proxy, or a
   nested object or row item bound two-way), within the elements it is bound to (the `control`'s
   elements, the row), each place in the order it was bound;
3. else (data bound one-way or not bound, or no such input where it is bound) the first in the page,
   as before.

So with two forms that both have `data-jarvis="files"`, send the object bound to the form, or pass
the form: `multipart(command, data, ['files'], undefined, event.target.closest('form'))`.

Always takes part in the in-progress handlers. On a confirmed `confirm` answer the command is sent
again to `confirmUrl(address)` (the command's own address, `context` included), with the same file
inputs and the same command (`onError` and `onMessage` included); a `confirm` answer to that resend
goes to the error handler and resolves with `null`. Failures go where `fetch` sends them, and
the promise rejects in the same cases as for `fetch` (a body or form that cannot be built, such as
a `data` with a cycle sent with `inputJson`; an exception of
an application handler).

### `downloadFile(command, params, filename)`

Sends `params` (form-encoded, or JSON with `inputJson`) with `XMLHttpRequest` `POST` and saves the
answer. The request sends the page's cookies (`withCredentials = true`), as `fetch` does with
`credentials: 'include'`; a cross-origin server must allow credentials (CORS). A `Content-Disposition`
file name replaces `filename`. With `Content-Disposition: inline` the answer is printed as a PDF
through an iframe that is rendered but out of sight (no size, `visibility: hidden`, `aria-hidden`, not
focusable by Tab); a browser that does not let the page print the frame (Firefox shows a PDF in its own viewer)
gets the file as a download instead. Otherwise it is downloaded.

A `2xx` answer (`200`, `201`, `206`, ...) is saved, with two exceptions:

- no body (`204`, `205`, an empty `200`): nothing is saved and nothing is reported;
- a JSON answer (`Content-Type` `application/json`, `text/json` or any `+json` type) that the
  response adapter (context `{ ok: true, status }`) reads as anything but `ok` (`error`,
  `unauthorized`, `confirm`, `accepted`) is not a file: it goes where a failed download's error
  envelope goes (below), with its message and code. A JSON answer the adapter reads as `ok`, or does
  not read as an envelope (a JSON file), is saved as it came, as before.

The file name is the `Content-Disposition` `filename*` (RFC 5987, `UTF-8''r%C3%A9sum%C3%A9.pdf`) when
there is one, else its `filename` (quoted, or up to the next `;`), else `filename`. The answer is
printed only when the disposition type is `inline` (`attachment; filename="inline.pdf"` is
downloaded). The object URL made for the file is revoked once the link has been clicked (the print
iframe's when it is removed).

A JSON error body is read with the response adapter: an `unauthorized` answer goes to the logout
handler when one is registered (as for `fetch`, before the command's `onError`). Every other failure
goes to the command's `onError(message, code)`, else the error handler `(message, code)`, else
`alert(downloadErrorAlert)`: a `504` gives the `requestTimedOut` message with code `-2`; a JSON
error body gives its message and code; a JSON error body without a message (`null`, missing or `''`)
gives `downloadError` with its code, else the HTTP status; an empty or non-JSON body (an HTML error
page) gives `downloadError` with the HTTP status as code, except `401` and `403`, which go to the
logout handler with the `unauthorized` message when one is registered (else as above, with the
`unauthorized` message); a network failure gives `downloadError` with code `0`; a request past its `timeout` gives `requestTimedOut` with code `-2`.
Reading an answer never throws: a body the adapter throws on counts as one it does not read. With
`command.showLoadIcon`, the download is queued with the other such requests (see
[`registerInProgressAndCompleted`](#registerinprogressandcompletedinprogress-completed)) and takes
part in the in-progress handlers until its answer (or failure) is in. If a
download handler is set (`setDownloadHandler`) and returns a truthy value, nothing is sent (and no
in-progress handler is called). The promise resolves once the answer has been saved or reported. When
an application handler called for it throws (`onError`, the error or logout handler, the completed
handler), the promise rejects with that error, as for `fetch`; nothing is reported to the page as an
unhandled error when the caller awaits it.

### `awaitPendingActivity(timeoutMs = 30000) → Promise<boolean>`

Waits for the `fetch`, `multipart` and `downloadFile` requests already in flight when it is called (not
the ones started later; a confirmed resend is part of its request and is waited for). Resolves `true`
when all of them succeeded, `false` when one of those failed (a failure of a request it was not
waiting for does not count) (it has already reported its error, or its promise rejected: a body that cannot be
built, an application handler that threw) or the wait timed out (the error handler then gets the
`pendingActivityTimeout` message with code `-3`). Use it before an action that depends on earlier saves, such as a field's change handler
still on its way when a Save button is clicked.

### `setRequestTimeout(ms)`

The timeout of every request without its own `timeout` (see the command fields above), in
milliseconds: `0` for none (`Infinity`, and any value above `2147483647`, count as none too); `null` or `undefined` restores the default, `120000` (two minutes). Any
other value (negative, `NaN`, not a number) throws a `TypeError`.

### `setServerAndContext(server, context?)`, `getServerWithContext()`, `getServerOnly()`

Set and read the server (`'https://host'`) and the server context (`server + '/' + context`, or
`server` without a context) used by commands with `absolute: null`.

---

## Handlers

The handlers, the response adapter, the transport, the download handler, the messages, the request
timeout and the server context are page-wide settings of the module: one value for every `control`,
`fetch` and view of the page. A second registration replaces the first.

### `registerErrorHandler(errorHandler, confirmHandler, logoutHandler, fieldErrorHandler?)`

- `errorHandler(message, code)`: failures, and informational messages of successful answers when
  the command has no `onMessage` (an empty message `''` is none: nothing is reported, no `alert`). Client-side failures use negative codes: `-1` file too large
  (HTTP 413), `-2` timed out (HTTP 504), `-3` `awaitPendingActivity` timed out. A `fetch` or
  `multipart` failure with no readable body (a network failure, an HTML error page, an empty body, a
  JSON body the response adapter does not read, a transport that throws something else) gives the
  `internalServerError` message with the HTTP status as code (`0` when there is none, as for a
  network failure or a transport that throws); the command's `onError` takes it first. So does a
  JSON error body without a message (`null`, missing or `''`): the `internalServerError` message, with
  its code, else the HTTP status. A `401` or `403` with no readable body (empty, an HTML login page)
  is unauthorized: the logout handler gets the `unauthorized` message; without one, `onError` or the
  error handler gets that message with the HTTP status.
- `confirmHandler(message, title) → Promise<boolean>`: asks the user to confirm. `title` is the
  answer's `title`, or its `code` when there is none. It is called for one question at a time: a call
  waits until the promise of the one before has settled.
- `logoutHandler(message)`: an `unauthorized` answer.
- `fieldErrorHandler(fieldErrors, code)` (optional): a failed request, or a 2xx `error` answer, whose
  body carries non-empty field errors, when the command has no `onError`. Without it,
  `errorHandler(message, code)` is called.

A handler that throws is not a failure of the request: the `fetch` or `multipart` promise rejects
with its error (see [`fetch`](#fetchcommand-data-confirmcallback-headers--promisedata--null)).

Without an error handler, messages are shown with `alert()`; a `413` or `504` failure with neither an
`onError` nor an error handler too (`alert(fileTooLarge)`, `alert(requestTimedOut)`), and a failure
with no readable body (`alert(internalServerError)`). A handler given
as `null`, `undefined` or any value that is not a function counts as not registered: an
`unauthorized` answer with no logout handler goes to the error handler, a `confirm` answer with no
confirm handler too. Each handler is used whenever it is a function, whether or not the others are
registered: a logout handler registered without an error handler gets every `unauthorized` answer,
a confirm handler without an error handler every `confirm` answer, and an `accepted` answer is
returned to the caller with or without one.

### `registerInProgressAndCompleted(inProgress, completed)`

The requests that take part in these handlers, `fetch` and `downloadFile` with `showLoadIcon` and
every `multipart`, are sent strictly one at a time, in the order they were called: each takes its
place in a queue when it is called and is sent when every such request called before it has ended
(a queued `fetch` reads `data` when it is sent; a `multipart` reads its data and files when it is
called). Requests without `showLoadIcon` do not queue and are sent at once. The queue is a promise
chain: nothing polls while a request waits.

The requests queued one after another make one chain: `inProgress()` is called 250 ms after the
first request of the chain is sent, unless the chain has ended by then, and `completed()` when the
last one ends with no other such request waiting: at most one `inProgress()` and exactly one
`completed()` per chain, with no flicker between the requests of a queue. A request started after
the chain has ended starts a new chain. A request ends once however it ends, and ends before any handler is called for its answer, so the next
request in the queue may be sent while the handlers of the one before run: a successful or
informational answer, a `confirm` (before the confirm handler is asked; the confirmed resend is a
new request), an `accepted` or `unauthorized` answer, a failure (`413`, `504`, an error body, a body
that cannot be read), a network failure, a transport that throws, a body that cannot be built
(`fetch` rejects) or a handler that throws. `completed()` is called also when `inProgress()` was not
(a chain shorter than 250 ms). A `completed()` that throws still lets the next request go; the
request's promise rejects with its error. A value that is not a function is not called.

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
  confirmUrl?(url: string): string   // the address to resend to after a confirm (array body, no body or a plain value, multipart)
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
| `error` | `onError`, else `fieldErrorHandler` (with field errors), else error handler, else `alert` | `onError`, else `fieldErrorHandler` (with field errors), else error handler, else `alert` |

Each handler is used whenever it is a function, with or without an error handler: an `accepted`
answer is returned to the caller, a `confirm` answer goes to the confirm handler (with
`confirmCallback`) and an `unauthorized` answer to the logout handler. Only what is left (an `error`
without `onError`, a `confirm` or `unauthorized` answer whose handler is not registered) goes to the
error handler, else `alert(message)`; `fetch` then resolves with `null`.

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
setTransport(async ({ command, url, data, inputJson, dataType, headers, formData, signal }) => {
  return body            // what the server would answer (an envelope or plain data)
  // or: throw { status: 400, responseJSON: errorBody }   // what a failed request would give
})
```

`formData` is given for `multipart` only. `signal` is an `AbortSignal` that aborts when the request
times out (see `timeout`); the request counts as timed out whether or not the transport stops. Everything after the call (adapter, handlers, confirm
flow) is the same as for a real request. `setTransport(undefined)` restores HTTP; a value that is not
a function is not called (HTTP is used).

### `setDownloadHandler(fn | undefined)`

`fn({ command, params, filename, inputJson })` is offered every `downloadFile` first; when it
returns (or resolves with) a truthy value the download is considered handled. A value that is not a
function is not called.

---

## Messages

### `setMessages(partial | null)`

Replaces some of the user-facing texts (string values only; other keys are kept);
`setMessages(null)` restores all defaults.

| Key | Default | Used for |
|---|---|---|
| `fileTooLarge` | `The file is too large` | HTTP 413 (code `-1`) |
| `requestTimedOut` | `Request timed out` | HTTP 504 (code `-2`), also for `downloadFile` |
| `internalServerError` | `Internal Server Error` | a failed `fetch` / `multipart` with no readable error body (code: the HTTP status, `0` for a network failure) |
| `unauthorized` | `Not authorized` | a `401` or `403` with no readable body (an empty body, an HTML login page), given to the logout handler, else to `onError` / the error handler with the HTTP status |
| `downloadError` | `Download Error` | `downloadFile` failure with no readable body (code: the HTTP status, `0` for a network failure) |
| `downloadErrorAlert` | `Error in download` | `downloadFile` failure without an error handler |
| `pendingActivityTimeout` | `An earlier operation on this screen has not finished yet. Please complete it and try again.` | `awaitPendingActivity` timeout (code `-3`) |
| `allOption` | `All` | `sanitizeCustomElements` when no option matches |
| `matrixCellUnavailable` | `Not available` | title of a matrix cell without data |

---

## Things to know

Documented behaviours that are easy to miss, each described in full in its own section:

- **Repeat clicks are ignored.** A `handle()` click handler runs once for a double or triple click: the
  second and later `click` events of a quick series (`detail > 1`) are ignored. Pass
  `{ ignoreRepeatClicks: false }` as the last argument of `handle`, `handleMultiple` or `handleForm`
  to get every click (see [`handle`](#handlename-events-handler-container-options--handlename-events-container-handler-options)).
- **Some elements are never written to.** A bound property is shown in an `input`, `textarea`,
  `select`, `td`, `label`, `img`, a `div` with no `data-jarvis` elements in it, a matrix table or a
  custom component. Other elements with a matching `data-jarvis` (`span`, `p`, `h1`...`h6`, `li`,
  `th`, `output`, `a`, `button`, ...) are found (by `handle`, by field permissions) but nothing is
  written into them (see [How values are shown](#how-values-are-shown)).
- **Unknown field-permission values mean editable.** A configuration value other than
  `'hidden'`/`'HIDDEN'` and `'readonly'`/`'READONLY'` (a typo, `'write'`, `null`) counts as
  `'editable'`, which enables the element, also one disabled in the markup (see
  [Field permissions](#field-permissions)).
- **A two-way model holds proxies.** `structuredClone(model)`, `postMessage(model)` and anything else
  that uses the structured clone algorithm throw a `DataCloneError` on it (and on its nested objects,
  bound arrays and their items). Copy it first with `deepcopy(model)` or
  `JSON.parse(JSON.stringify(model))`.
- **Remove rows through the array.** `rowIndex` is the row's position in the bound array after the
  last array change; a row the application removes from the page itself leaves the other indexes
  stale until the array changes next (see [`rowIndex`](#rowdataelement--rowindexelement)).
- **An input given to `control` shows one property.** `control('note', data)` on an `input`,
  `textarea`, `img` or a `label` without fields binds `data.note` to it, as a `select` root does (see
  [`control`](#controlname-data-options--data--undefined)).
- **A control name is not a field name elsewhere.** `control(name)` skips an element with that name
  that is a field of another bound form, with a `console.warn` (see [`control`](#controlname-data-options--data--undefined)).

---

## Utilities

- `deepcopy(obj)`: `JSON.parse(JSON.stringify(obj))`; `null` gives `null` and `undefined` gives
  `undefined`.
- `copyObject(source, target)`: copies the leaf values of `source` into the existing structure of
  `target`, recursively. A nested object of `source` whose place in `target` is missing, inherited or
  not an object is skipped; a `source` or `target` that is not an object copies nothing. A `source`
  object met again on the way down (a cycle) is not copied again. The keys `__proto__`, `constructor`
  and `prototype` are never copied or gone into, so data from `JSON.parse` cannot change a prototype
  (the same holds for every key the library reads from data: bound objects, form fields, headers,
  permissions, messages).
- `sleep(ms) → Promise<void>`.
- `startDebug()` / `stopDebug()`: log some binding steps (and the waits of `showLoadIcon` requests) with
  `console.log`. Nothing is logged, and no bound data is turned into text, while debugging is off; with it on,
  data that `JSON.stringify` refuses (circular, a `BigInt`) is logged with `String()` instead of throwing.
