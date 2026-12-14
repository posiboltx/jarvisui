# JarvisUI components

Optional custom elements that plug into JarvisUI's binding. The core library (`src/jarvisui.js`) never
imports this folder: you opt in by importing a component and calling its register function.

| Component | Element | Value |
|---|---|---|
| [`tag-input.js`](tag-input.js) | `<jarvis-tag-input>` | the tags: an array of strings, or a comma-separated string (see below) |
| [`number-input.js`](number-input.js) | `<jarvis-number-input>` | a `Number`, or `null` when empty |

```js
import { control } from '@posiboltx/jarvisui'
import { registerTagInput } from '@posiboltx/jarvisui/components/tag-input.js'
import { registerNumberInput } from '@posiboltx/jarvisui/components/number-input.js'

registerTagInput()        // defines <jarvis-tag-input> and marks it as a JarvisUI component
registerNumberInput()     // defines <jarvis-number-input>

const order = control('orderForm', { tags: ['urgent', 'gift'], total: 49.8 })
```

```html
<form data-jarvis="orderForm" data-jarvis-bd>
  <jarvis-tag-input data-jarvis="tags" aria-label="Order tags" placeholder="Add a tag"></jarvis-tag-input>
  <jarvis-number-input data-jarvis="total" data-currency="EUR" data-locale="de-DE" aria-label="Total">
  </jarvis-number-input>
</form>
```

Each component imports `registerCustomComponent` from `../src/jarvisui.js`. Load the components and your
own code from the same copy of the library (the same package, or the same URL without a bundler):
JarvisUI keeps the list of registered components inside the module, and a second copy would not know
them. Register before the first `control()` call that binds markup using the element.

Both components draw inside an open shadow root, so their styles do not leak and page styles (including
Bootstrap's, if you use it) do not reach inside. Restyle them with the CSS custom properties
`--jarvis-border`, `--jarvis-radius`, `--jarvis-focus` (and `--jarvis-chip-bg`, `--jarvis-chip-fg` for
tags) or with `::part(...)`; see the comment at the top of each file.

## `<jarvis-tag-input>`

Typing Enter or a comma adds the typed text as a tag; Backspace in the empty field removes the last
tag; every chip has a remove button named "Remove *tag*". Tags are trimmed, empty ones are dropped, and a
tag already there (in any case) is not added twice. Text left in the field is added when it loses focus.
Additions and removals are announced through a polite live region.

Attributes: `aria-label` (the field's name, default "Add tag"), `placeholder`, `disabled`, `readonly`.

**Value shape.** `value` returns what `render` was given: an array of strings after `render(['a', 'b'])`,
the comma-separated string `'a,b'` after `render('a,b')` (an array before any render). With
`control()`, bind the tags as an **array of strings**: `render` receives the array, assigning a new array
to the property (`order.tags = ['vip']`) draws it again, and a change by the user writes a new array
back. A comma-separated string works the same way, for data that already keeps tags that way: the
property then gets a string back. Changing the bound array in place (`order.tags.push('x')`) does not
redraw the chips; assign a new array.

## `<jarvis-number-input>`

Without focus it shows the value formatted with `Intl.NumberFormat` (`$1,234.50`, `1.234,50 €`); with
focus it shows the plain number in the locale's notation without grouping (`1234.5`, `1234,5`) for
editing. On blur or Enter the text is read in the same locale: group separators, spaces and the currency
symbol are ignored, the decimal separator is the locale's (`.` in `de-DE` is a group separator), and the
value is rounded to the decimals. Text that is not a number is refused (the previous value comes back
and the field gets `aria-invalid`); Escape puts the previous value back. A value that changes sends one
`change` event. While the user is typing, a value set by the program is kept but does not overwrite the
typed text.

Attributes: `data-currency` (ISO 4217 code: formats as money), `data-locale` (BCP 47; default: the
nearest `lang` attribute, then the browser's language), `data-decimals` (default: the currency's own,
else up to 20), `aria-label`, `placeholder`, `disabled`, `readonly`. `element.parse(text)` and
`element.formatted` are available for tests and display.

## The component contract

What JarvisUI does with an element whose tag was registered with
`registerCustomComponent(tag, componentClass)` (`src/jarvisui.js`, `registerCustomComponent`):

1. **Registration.** `registerCustomComponent` calls `customElements.define(tag, componentClass)` and
   remembers the tag. The library recognises the element by its lower-case tag name only (an
   `is="..."` customized built-in is not a component).
2. **Showing a value (object to element).** When `control()` binds a property to the element
   (`data-jarvis="prop"`), it calls `element.render(value)`. With `data-jarvis-bd`, every later
   assignment to that property (`model.prop = x`) calls `render(x)` again, and a row of a bound array
   that is re-rendered calls it for each of its components. `render` receives the value as it is:
   `null`, a string, number or boolean, and also an array or an object when the property bound to the
   component holds one (an array or object bound to any other element is repeated as rows or bound
   through its own properties instead).
3. **Reading a value (element to object).** `control()` adds one `change` listener on the element
   itself. When the element dispatches `change`, the library writes `element.value` to the bound
   property, then runs the element's `data-jarvis-callback`, if any. Rebinding replaces the listener.
4. **Field permissions.** A `'readonly'` field permission sets the `disabled` attribute on the element
   with `data-jarvis-display` and on all its descendants; `'editable'` removes it; `'hidden'` sets
   `style.display = 'none'`. A component should follow `disabled` (and `readonly` if it has one).
5. **Delegated events.** `handle(name, 'click', ...)` ignores clicks on an element whose `disabled`
   property is `true`, so expose a `disabled` property that mirrors the attribute.

So a component must:

- implement `render(value)` that shows the value **without** sending a `change` event;
- expose a `value` property that returns the current value;
- dispatch `new Event('change', { bubbles: true })` on itself once for each change the user makes;
- keep internal `change` events from reaching its own element (use a shadow root, where native `change`
  events stay inside, or stop them), or the library will read `value` at the wrong time;
- follow the `disabled` attribute (and `readonly` if it supports it) and expose a `disabled` property;
- be registered before `control()` binds markup that contains it. Elements created later by the library
  (rows added with `push` or `splice` on a bound array) are upgraded as soon as they are inserted, before
  `render` is called.

## Writing a component, step by step

The walkthrough follows [`tag-input.js`](tag-input.js).

1. **Name and file.** One file per component in `components/`, named after the element without the
   prefix: `components/tag-input.js` defines `<jarvis-tag-input>`. Element names start with `jarvis-`.
   Add the license header used by the other files.
2. **Import only the core.** `import { registerCustomComponent } from '../src/jarvisui.js'`. No other
   imports, no dependencies, no build step.
3. **The class.** `class TagInput extends HTMLElement`. In the constructor attach an open shadow root
   (`delegatesFocus: true` so that focusing the element focuses its field), put a `<style>` and the
   markup in it, and add the internal listeners. Keep state in private fields (`#tags`).
4. **`render(value)`.** Normalise what the library may pass: `null`, `undefined`, or the bound value
   (for tags, an array or a comma-separated string), store it and redraw. Never dispatch `change` here.
5. **`value`.** A getter that returns the current value in the shape the bound property uses. A setter
   that calls `render` is convenient for code and tests.
6. **User changes.** When the user changes the value (a tag added or removed), update the state, redraw,
   and dispatch exactly one `new Event('change', { bubbles: true })` on the element. Native events of the
   inner field stay inside the shadow root.
7. **Attributes.** List them in `static observedAttributes` and apply them in
   `attributeChangedCallback`: `disabled` and `readonly` stop editing; `aria-label` and `placeholder`
   go to the inner field. Add a `disabled` property.
8. **Accessibility.** Every control must be reachable and usable with the keyboard, have an accessible
   name (`aria-label` on the inner field, "Remove *tag*" on each remove button), show focus, and announce
   changes that are not otherwise visible (a polite live region).
9. **Styling.** Minimal styles inside the shadow root that look right with or without a CSS framework:
   inherit `font` and `color`, use system colours (`Field`, `FieldText`), and offer CSS custom properties
   and `part` names for restyling.
10. **The register function.** Export the class and a function that defines the element once:

    ```js
    const registerTagInput = (tag = 'jarvis-tag-input') => {
        if (!customElements.get(tag)) {
            registerCustomComponent(tag, class extends TagInput {})
        }
    }
    export { TagInput, registerTagInput }
    ```

    The subclass lets the same class be registered under another tag name if a page needs it.

## Tests a component needs

Add `tests/<component>.spec.js` (or a `describe` block in `tests/components.spec.js`), run by `npm test`
in Chromium and Firefox. Import the component inside the test page (see `tests/components.spec.js`) and
cover at least:

- **object to element**: `control()` on a form with `data-jarvis-bd` shows the bound value, and an
  assignment to the bound property shows the new one;
- **element to object**: a user change (through the keyboard or mouse, with Playwright) writes the new
  value to the bound object and sends one `change` event; `render` sends none;
- the component's own behaviour: keyboard use, parsing and formatting, edge values (`null`, empty);
- `disabled` / `readonly`, for example from a field-permission configuration.

## Limitations

- A property bound to a component gets its value through `render` as it is, an array or an object
  included. The library does not watch inside that value: assign a new array or object to the property
  to redraw the component.
- `control()` passes the property's value as it is; convert dates and other types in your own code.

## Contributing a component

Open a pull request with:

- the component in `components/<name>.js`, following the contract and the steps above;
- its section in this README (what it does, its attributes, its value);
- an example usage, in one of the examples in `examples/` or a new one linked from `examples/index.html`;
- Playwright tests as described above, passing in Chromium and Firefox.

Components are accepted under the project's license.
