// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
'use strict';

/*
 * <jarvis-tag-input>: a list of short text tags shown as chips, for JarvisUI.
 *
 *   import { registerTagInput } from '@posiboltx/jarvisui/components/tag-input.js'
 *   registerTagInput()                         // once, before control() binds a form that uses it
 *
 *   <jarvis-tag-input data-jarvis="tags" aria-label="Order tags" placeholder="Add a tag"></jarvis-tag-input>
 *
 * Typing Enter or a comma adds the text as a tag; Backspace in the empty field removes the last tag; each chip
 * has a remove button. Tags are trimmed, empty ones are ignored, and a tag that is already there (in any case)
 * is not added twice. Each change by the user sends one bubbling `change` event.
 *
 * The value keeps the shape it was given: render(['a', 'b']) gives an array of strings back from `value`;
 * render('a,b') gives the comma-separated string 'a,b' back. With JarvisUI's control(), bind the tags as an
 * array of strings; a comma-separated string works too, and then a string is written back (components/README.md).
 *
 * Attributes: aria-label (passed to the text field; default "Add tag"), placeholder, disabled, readonly.
 * Styling: CSS custom properties --jarvis-border, --jarvis-radius, --jarvis-focus, --jarvis-chip-bg,
 * --jarvis-chip-fg, and the parts ::part(box), ::part(chip), ::part(input).
 */

import { registerCustomComponent } from '../src/jarvisui.js';

const styles = `
:host { display: block; font: inherit; color: inherit; }
:host([hidden]) { display: none; }
.box { display: flex; flex-wrap: wrap; align-items: center; gap: .25rem; min-height: 2.25rem; box-sizing: border-box;
    padding: .2rem .35rem; border: 1px solid var(--jarvis-border, #8c8c8c); border-radius: var(--jarvis-radius, .3rem);
    background: Field; color: FieldText; cursor: text; }
.box:focus-within { outline: 2px solid var(--jarvis-focus, #2f6fdf); outline-offset: 1px; }
ul { display: contents; list-style: none; margin: 0; padding: 0; }
li { display: inline-flex; align-items: center; gap: .15rem; padding: .05rem .15rem .05rem .5rem; border-radius: 1rem;
    background: var(--jarvis-chip-bg, #e4eaf5); color: var(--jarvis-chip-fg, #1b2a44); font-size: .9em; line-height: 1.6; }
li button { font: inherit; line-height: 1; border: 0; background: transparent; color: inherit; cursor: pointer;
    width: 1.4em; height: 1.4em; border-radius: 50%; padding: 0; }
li button:hover, li button:focus-visible { background: rgba(0, 0, 0, .12); }
li button:focus-visible { outline: 2px solid var(--jarvis-focus, #2f6fdf); }
input { flex: 1 0 6rem; min-width: 6rem; border: 0; outline: 0; background: transparent; color: inherit; font: inherit;
    padding: .2rem; }
:host([disabled]) .box { opacity: .6; cursor: default; }
:host([disabled]) li button, :host([readonly]) li button { display: none; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
`;

// Splits a value given to render into clean tags: trimmed, no empty ones, no repeats (case-insensitive)
const toTags = (value) => {
    let list = [];
    if (Array.isArray(value)) {
        list = value;
    } else if (typeof value === 'string') {
        list = value.split(',');
    }
    const tags = [];
    for (const item of list) {
        if (item === null || item === undefined) {
            continue;
        }
        const tag = String(item).trim();
        if (tag !== '' && !tags.some(t => t.toLowerCase() === tag.toLowerCase())) {
            tags.push(tag);
        }
    }
    return tags;
};

class TagInput extends HTMLElement {
    static observedAttributes = ['aria-label', 'placeholder', 'disabled', 'readonly'];

    #tags = [];
    #format = 'array';
    #list;
    #input;
    #status;

    constructor() {
        super();
        const root = this.attachShadow({ mode: 'open', delegatesFocus: true });
        root.innerHTML = `<style>${styles}</style>`
            + '<div class="box" part="box"><ul role="list"></ul><input type="text" part="input" autocomplete="off"></div>'
            + '<span class="sr" aria-live="polite"></span>';
        this.#list = root.querySelector('ul');
        this.#input = root.querySelector('input');
        this.#status = root.querySelector('.sr');

        root.querySelector('.box').addEventListener('click', (e) => {
            if (e.target === e.currentTarget) {
                this.#input.focus();
            }
        });
        this.#input.addEventListener('keydown', (e) => this.#onKeyDown(e));
        // Text pasted or typed with a comma on keyboards that send no key event for it
        this.#input.addEventListener('input', () => {
            if (this.#input.value.includes(',')) {
                this.#addFromText(this.#input.value);
            }
        });
        // Text left in the field becomes a tag when the field loses focus
        this.#input.addEventListener('blur', () => {
            if (this.#input.value.trim() !== '') {
                this.#addFromText(this.#input.value);
            }
        });
        this.#list.addEventListener('click', (e) => {
            const button = e.target.closest('button');
            if (button && this.#editable()) {
                this.#remove(Number(button.dataset.index), true);
            }
        });
    }

    connectedCallback() {
        this.#syncAttributes();
        this.#draw();
    }

    attributeChangedCallback() {
        this.#syncAttributes();
    }

    // JarvisUI calls render(value) to show a bound value. It never sends a change event.
    render(value) {
        if (Array.isArray(value)) {
            this.#format = 'array';
        } else if (typeof value === 'string') {
            this.#format = 'string';
        }
        this.#tags = toTags(value);
        this.#draw();
    }

    // JarvisUI reads value on a change event: an array of strings, or a comma-separated string (see render)
    get value() {
        return this.#format === 'string' ? this.#tags.join(',') : [...this.#tags];
    }

    set value(value) {
        this.render(value);
    }

    get tags() {
        return [...this.#tags];
    }

    get disabled() {
        return this.hasAttribute('disabled');
    }

    set disabled(on) {
        this.toggleAttribute('disabled', !!on);
    }

    #editable() {
        return !this.hasAttribute('disabled') && !this.hasAttribute('readonly');
    }

    #syncAttributes() {
        this.#input.setAttribute('aria-label', this.getAttribute('aria-label') || 'Add tag');
        this.#input.placeholder = this.getAttribute('placeholder') || '';
        this.#input.disabled = this.hasAttribute('disabled');
        this.#input.readOnly = this.hasAttribute('readonly');
        this.#list.setAttribute('aria-label', 'Added tags');
    }

    #draw() {
        const items = this.#tags.map((tag, index) => {
            const li = document.createElement('li');
            li.setAttribute('part', 'chip');
            const text = document.createElement('span');
            text.textContent = tag;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.dataset.index = String(index);
            remove.setAttribute('aria-label', `Remove ${tag}`);
            remove.textContent = '×';
            li.append(text, remove);
            return li;
        });
        this.#list.replaceChildren(...items);
    }

    #onKeyDown(e) {
        if (!this.#editable()) {
            return;
        }
        if (e.key === 'Enter' || e.key === ',') {
            // Enter must not submit a surrounding form
            e.preventDefault();
            this.#addFromText(this.#input.value);
        } else if (e.key === 'Backspace' && this.#input.value === '' && this.#tags.length > 0) {
            e.preventDefault();
            this.#remove(this.#tags.length - 1, false);
        }
    }

    #addFromText(text) {
        this.#input.value = '';
        const added = [];
        for (const tag of toTags(text)) {
            if (this.#tags.some(t => t.toLowerCase() === tag.toLowerCase())) {
                this.#status.textContent = `${tag} is already added`;
                continue;
            }
            this.#tags.push(tag);
            added.push(tag);
        }
        if (added.length > 0) {
            this.#draw();
            this.#status.textContent = `Added ${added.join(', ')}`;
            this.#changed();
        }
    }

    #remove(index, fromButton) {
        const [tag] = this.#tags.splice(index, 1);
        if (tag === undefined) {
            return;
        }
        this.#draw();
        this.#status.textContent = `Removed ${tag}`;
        // The change event first: a two-way binding writes the value back and draws the chips again (render), so the
        // focus is put on the chips drawn last
        this.#changed();
        // Keep keyboard focus nearby: the next chip's button, else the text field
        const buttons = this.#list.querySelectorAll('button');
        if (fromButton && buttons.length > 0) {
            buttons[Math.min(index, buttons.length - 1)].focus();
        } else {
            this.#input.focus();
        }
    }

    // The one event JarvisUI listens to: it then writes `value` to the bound property
    #changed() {
        this.dispatchEvent(new Event('change', { bubbles: true }));
    }
}

/**
 * Defines the element (default <jarvis-tag-input>) and marks it as a JarvisUI custom component.
 * Call once, before control() binds markup that uses it; calling again for a defined tag does nothing.
 */
const registerTagInput = (tag = 'jarvis-tag-input') => {
    if (!customElements.get(tag)) {
        registerCustomComponent(tag, class extends TagInput {});
    }
};

export { TagInput, registerTagInput };
