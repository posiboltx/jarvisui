// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
'use strict';

/*
 * <jarvis-number-input>: a number or money field for JarvisUI, formatted with Intl.NumberFormat.
 *
 *   import { registerNumberInput } from '@posiboltx/jarvisui/components/number-input.js'
 *   registerNumberInput()                      // once, before control() binds a form that uses it
 *
 *   <jarvis-number-input data-jarvis="price" data-currency="EUR" data-locale="de-DE" aria-label="Price">
 *   </jarvis-number-input>
 *
 * Without focus the field shows the formatted value (1.234,50 €); while it has focus it shows the plain
 * number in the locale's notation without grouping (1234,5) for editing. When the field loses focus or
 * Enter is pressed, the text is read in the same locale (group separators, the currency symbol and spaces
 * are ignored); a change of value sends one bubbling `change` event. Text that is not a number is refused
 * and the previous value comes back; Escape also puts the previous value back.
 *
 * value: a Number, or null for an empty field. render(value) accepts a number, a numeric string ('12.5')
 * or null/undefined/''.
 *
 * Attributes:
 *   data-currency  ISO 4217 code (USD, EUR, ZAR, ...): formatted as money in that currency
 *   data-locale    BCP 47 locale (en-US, de-DE, ...); default: the nearest lang attribute, else the browser's
 *   data-decimals  number of decimals: shown and rounded to; default: the currency's own, else up to 20
 *   aria-label, placeholder, disabled, readonly
 * Styling: CSS custom properties --jarvis-border, --jarvis-radius, --jarvis-focus, and ::part(input).
 */

import { registerCustomComponent } from '../src/jarvisui.js';

const styles = `
:host { display: inline-block; font: inherit; color: inherit; width: 10rem; }
:host([hidden]) { display: none; }
input { box-sizing: border-box; width: 100%; font: inherit; text-align: end; padding: .35rem .5rem;
    border: 1px solid var(--jarvis-border, #8c8c8c); border-radius: var(--jarvis-radius, .3rem);
    background: Field; color: FieldText; }
input:focus { outline: 2px solid var(--jarvis-focus, #2f6fdf); outline-offset: 1px; }
input:disabled { opacity: .6; }
input[readonly] { background: transparent; border-color: transparent; }
`;

// Bidirectional marks some locales put around signs and numbers; never part of the value
const invisibleMarks = /[؜‎‏‪-‮⁦-⁩]/g;

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Rounds plain decimal text (an optional '-', digits, an optional '.' and digits) to `decimals` places, half away from
// zero, on the digits themselves: no binary rounding error (1.005 gives 1.01, -1.005 gives -1.01, 2.675 gives 2.68),
// and very small or long numbers (0.0000001) are read as they are written. Returns a Number.
const round = (text, decimals) => {
    if (decimals === undefined) {
        return Number(text);
    }
    const negative = text.startsWith('-');
    const unsigned = negative ? text.slice(1) : text;
    const point = unsigned.indexOf('.');
    const whole = point < 0 ? unsigned : unsigned.slice(0, point);
    const fraction = point < 0 ? '' : unsigned.slice(point + 1);
    if (fraction.length <= decimals) {
        return Number(text);
    }
    // The digits kept, as one integer string, plus one in the last place when the first dropped digit is 5 or more
    let digits = (whole === '' ? '0' : whole) + fraction.slice(0, decimals);
    if (fraction[decimals] >= '5') {
        const chars = digits.split('');
        let k = chars.length - 1;
        while (k >= 0 && chars[k] === '9') {
            chars[k] = '0';
            k -= 1;
        }
        if (k < 0) {
            chars.unshift('1');
        } else {
            chars[k] = String(Number(chars[k]) + 1);
        }
        digits = chars.join('');
    }
    const cut = digits.length - decimals;
    const rounded = decimals === 0 ? digits : `${digits.slice(0, cut)}.${digits.slice(cut)}`;
    const number = Number(rounded);
    return negative && number !== 0 ? -number : number;
};

// The value given to render as a Number, or null
const toNumber = (value) => {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : null;
    }
    if (typeof value === 'string' && value.trim() !== '') {
        const number = Number(value);
        return Number.isFinite(number) ? number : null;
    }
    return null;
};

class NumberInput extends HTMLElement {
    static observedAttributes = ['data-currency', 'data-locale', 'data-decimals', 'aria-label', 'placeholder',
        'disabled', 'readonly'];

    #value = null;
    #input;
    #editing = false;
    #dirty = false;
    #formats = null;

    constructor() {
        super();
        const root = this.attachShadow({ mode: 'open', delegatesFocus: true });
        root.innerHTML = `<style>${styles}</style><input type="text" part="input" inputmode="decimal" autocomplete="off">`;
        this.#input = root.querySelector('input');
        this.#input.addEventListener('focus', () => {
            if (this.#input.readOnly) {
                return;
            }
            this.#editing = true;
            this.#dirty = false;
            this.#show();
            this.#input.select();
        });
        this.#input.addEventListener('input', () => {
            this.#dirty = true;
        });
        this.#input.addEventListener('blur', () => {
            if (this.#editing) {
                this.#commit();
                this.#editing = false;
                this.#show();
            }
        });
        this.#input.addEventListener('keydown', (e) => {
            if (!this.#editing) {
                return;
            }
            if (e.key === 'Enter') {
                e.preventDefault();
                this.#commit();
                this.#show();
                this.#input.select();
            } else if (e.key === 'Escape') {
                this.#dirty = false;
                this.#show();
                this.#input.select();
            }
        });
    }

    connectedCallback() {
        this.#syncAttributes();
        this.#show();
    }

    attributeChangedCallback(name) {
        if (name.startsWith('data-')) {
            this.#formats = null;
        }
        this.#syncAttributes();
        this.#show();
    }

    // JarvisUI calls render(value) to show a bound value. It never sends a change event.
    render(value) {
        this.#value = toNumber(value);
        // A value set while the user is typing keeps the typed text; it is shown when the user has not typed
        if (!(this.#editing && this.#dirty)) {
            this.#show();
        }
    }

    // JarvisUI reads value on a change event: a Number, or null
    get value() {
        return this.#value;
    }

    set value(value) {
        this.render(value);
    }

    get disabled() {
        return this.hasAttribute('disabled');
    }

    set disabled(on) {
        this.toggleAttribute('disabled', !!on);
    }

    // The formatted text, as shown without focus ('' for null)
    get formatted() {
        return this.#value === null ? '' : this.#format().display.format(this.#value);
    }

    // Reads text in the element's locale: '1.234,5' in de-DE gives 1234.5. Returns null for '', NaN for non-numbers.
    parse(text) {
        const { symbols } = this.#format();
        let t = String(text ?? '').replace(invisibleMarks, '').replace(/[\s  ]/g, '');
        if (t === '') {
            return null;
        }
        for (const currency of symbols.currency) {
            t = t.split(currency).join('');
        }
        t = t.replace(new RegExp(escapeRegExp(symbols.group), 'g'), '');
        t = t.replace(new RegExp(escapeRegExp(symbols.decimal), 'g'), '.');
        t = t.replace(new RegExp(`[${escapeRegExp(symbols.minus)}−-]`, 'g'), '-');
        t = t.replace(/./g, (c) => symbols.digits.get(c) ?? c);
        if (!/^-?(\d+\.?\d*|\.\d+)$/.test(t)) {
            return NaN;
        }
        return round(t, this.#decimals());
    }

    #locale() {
        const own = this.getAttribute('data-locale');
        if (own) {
            return own;
        }
        const lang = this.closest('[lang]');
        return (lang && lang.getAttribute('lang')) || navigator.language || 'en-US';
    }

    #decimals() {
        const decimals = this.getAttribute('data-decimals');
        if (decimals === null || decimals === '' || !Number.isInteger(Number(decimals))) {
            const currency = this.getAttribute('data-currency');
            return currency ? this.#format().display.resolvedOptions().maximumFractionDigits : undefined;
        }
        return Math.min(Math.max(Number(decimals), 0), 20);
    }

    // Formatters and the locale's symbols, built once per attribute change
    #format() {
        if (this.#formats !== null) {
            return this.#formats;
        }
        const locale = this.#locale();
        const currency = this.getAttribute('data-currency');
        const decimalsAttr = this.getAttribute('data-decimals');
        const decimals = (decimalsAttr !== null && decimalsAttr !== '' && Number.isInteger(Number(decimalsAttr)))
            ? Math.min(Math.max(Number(decimalsAttr), 0), 20) : undefined;
        const digits = decimals !== undefined
            ? { minimumFractionDigits: decimals, maximumFractionDigits: decimals }
            : (currency ? {} : { maximumFractionDigits: 20 });
        let display;
        try {
            display = new Intl.NumberFormat(locale, currency ? { style: 'currency', currency, ...digits } : digits);
        } catch {
            // An unknown locale or currency code: plain numbers in the default locale
            display = new Intl.NumberFormat(undefined, digits);
        }
        const resolved = display.resolvedOptions();
        const edit = new Intl.NumberFormat(resolved.locale, {
            useGrouping: false, minimumFractionDigits: 0, maximumFractionDigits: resolved.maximumFractionDigits,
        });
        const parts = new Intl.NumberFormat(resolved.locale).formatToParts(-12345.6);
        const symbol = (type, fallback) => (parts.find(p => p.type === type) || {}).value || fallback;
        const currencySymbols = currency
            ? display.formatToParts(1).filter(p => p.type === 'currency').map(p => p.value)
            : [];
        if (currency) {
            currencySymbols.push(currency);
        }
        const digitMap = new Map();
        for (let d = 0; d <= 9; d++) {
            digitMap.set(edit.format(d), String(d));
        }
        this.#formats = {
            display,
            edit,
            symbols: {
                group: symbol('group', ',').replace(/[  ]/g, ' '),
                decimal: symbol('decimal', '.'),
                minus: symbol('minusSign', '-').replace(invisibleMarks, '') || '-',
                currency: currencySymbols,
                digits: digitMap,
            },
        };
        return this.#formats;
    }

    #syncAttributes() {
        const label = this.getAttribute('aria-label');
        if (label) {
            this.#input.setAttribute('aria-label', label);
        } else {
            this.#input.removeAttribute('aria-label');
        }
        this.#input.placeholder = this.getAttribute('placeholder') || '';
        this.#input.disabled = this.hasAttribute('disabled');
        this.#input.readOnly = this.hasAttribute('readonly');
    }

    #show() {
        if (this.#editing) {
            this.#input.value = this.#value === null ? '' : this.#format().edit.format(this.#value);
        } else {
            this.#input.value = this.formatted;
        }
    }

    #commit() {
        if (!this.#dirty) {
            return;
        }
        this.#dirty = false;
        this.#input.removeAttribute('aria-invalid');
        const parsed = this.parse(this.#input.value);
        if (Number.isNaN(parsed)) {
            // Refused: the previous value comes back
            this.#input.setAttribute('aria-invalid', 'true');
            return;
        }
        if (parsed !== this.#value) {
            this.#value = parsed;
            // The one event JarvisUI listens to: it then writes `value` to the bound property
            this.dispatchEvent(new Event('change', { bubbles: true }));
        }
    }
}

/**
 * Defines the element (default <jarvis-number-input>) and marks it as a JarvisUI custom component.
 * Call once, before control() binds markup that uses it; calling again for a defined tag does nothing.
 */
const registerNumberInput = (tag = 'jarvis-number-input') => {
    if (!customElements.get(tag)) {
        registerCustomComponent(tag, class extends NumberInput {});
    }
};

export { NumberInput, registerNumberInput };
