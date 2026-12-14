// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Browser tests of a value or display element given to control() itself (an input, a textarea, a checkbox, a
// select-input, an img, a label): it shows data[name] as the same element does as a field of a form, writes edits back,
// shows two-way assignments and runs its callback the same number of times. A label with fields inside stays a
// wrapper. release() and control() again detach it; the rule over the elements with a name still applies.
import { test, expect } from '@playwright/test'

let errors
let warnings
test.beforeEach(async ({ page }) => {
    errors = []
    warnings = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text())
        if (m.type() === 'warning') warnings.push(m.text())
    })
    await page.goto('/tests/harness.html')
    await page.waitForFunction(() => window.harness !== undefined)
    await page.evaluate(() => {
        window.host = document.getElementById('fixture')
        window.change = (el, value) => {
            if (value !== undefined) el.value = value
            el.dispatchEvent(new Event('change', { bubbles: true }))
        }
    })
})

test.afterEach(() => {
    expect(errors).toEqual([])
    expect(warnings).toEqual([])
})

// Each kind: the element's markup (data-jarvis="x"), the first value, a value assigned later, how an edit is made
// (none for display elements) and how what the element shows is read
const KINDS = {
    'text input': {
        markup: '<input id="el" data-jarvis="x" data-jarvis-callback="cb">',
        first: 'A', next: 'B', edit: 'typed', read: 'value',
    },
    textarea: {
        markup: '<textarea id="el" data-jarvis="x" data-jarvis-callback="cb"></textarea>',
        first: 'line 1', next: 'line 2', edit: 'typed', read: 'value',
    },
    checkbox: {
        markup: '<input id="el" type="checkbox" data-jarvis="x" data-jarvis-callback="cb">',
        first: true, next: false, edit: 'toggle', read: 'checked',
    },
    'select-input': {
        markup: '<input id="el" is="select-input" type="text" data-jarvis="x" data-jarvis-callback="cb">',
        // An edit chooses an option: typed text matching none writes nothing, as for a field
        first: 'Alpha', next: 'Beta', edit: 'typed', read: 'value', editWrites: false,
    },
    img: {
        markup: '<img id="el" data-jarvis="x" data-jarvis-callback="cb">',
        // An img shows a string as base64 image data (as a field does)
        first: 'AAAA', next: 'BBBB', read: 'src', prefix: 'data:image/jpeg;base64, ',
    },
    label: {
        markup: '<label id="el" data-jarvis="x" data-jarvis-callback="cb"></label>',
        first: 'L1', next: 'L2', read: 'textContent',
    },
}

// Runs the same steps on the element as a root of control('x', data) and as a field of control('f', data); returns
// both traces
const scenario = async (page, kind, twoWay, withProperty) => page.evaluate(({ kind, twoWay, withProperty }) => {
    const { jarvis, host, change } = window
    const run = (asRoot) => {
        const bd = twoWay ? ' data-jarvis-bd' : ''
        const markup = kind.markup.replace('data-jarvis="x"', `data-jarvis="x"${asRoot ? bd : ''}`)
        host.innerHTML = asRoot ? markup : `<form data-jarvis="f"${bd}>${markup}</form>`
        const el = document.getElementById('el')
        const read = () => (kind.read === 'src' ? el.getAttribute('src') : el[kind.read])
        let calls = 0
        const data = withProperty ? { x: kind.first, other: 1 } : { other: 1 }
        const m = jarvis.control(asRoot ? 'x' : 'f', data, { cb: () => { calls += 1 } })
        const trace = { returned: m !== undefined, shown: read(), calls }
        if (kind.edit !== undefined) {
            if (kind.edit === 'toggle') {
                el.click()
            } else {
                change(el, kind.edit)
            }
            trace.edited = m.x
            trace.callsAfterEdit = calls
        }
        m.x = kind.next
        trace.afterAssign = read()
        trace.callsAfterAssign = calls
        return trace
    }
    return { root: run(true), field: run(false) }
}, { kind: { ...kind }, twoWay, withProperty })

test.describe('a value or display element given to control() itself', () => {
    for (const [name, kind] of Object.entries(KINDS)) {
        for (const twoWay of [true, false]) {
            test(`${name}, ${twoWay ? 'two-way' : 'one-way'}: behaves as the same element in a form`, async ({ page }) => {
                const { root, field } = await scenario(page, kind, twoWay, true)
                expect(root).toEqual(field)
                expect(root.returned).toBe(true)
                expect(root.calls).toBe(1)
                const shows = (v) => (kind.prefix === undefined ? v : kind.prefix + v)
                expect(root.shown).toBe(shows(kind.first))
                if (twoWay) {
                    expect(root.afterAssign).toBe(shows(kind.next))
                }
                if (kind.edit === 'toggle') {
                    expect(root.edited).toBe(false)
                } else if (kind.edit !== undefined) {
                    expect(root.edited).toBe(kind.editWrites === false ? kind.first : kind.edit)
                }
            })
        }
        test(`${name}: a property the data does not have is bound as a missing field`, async ({ page }) => {
            const { root, field } = await scenario(page, kind, true, false)
            expect(root).toEqual(field)
            expect(root.calls).toBe(0)
        })
    }

    test('a label with fields inside stays a wrapper: its fields are bound', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = '<label data-jarvis="x" data-jarvis-bd>Name <input id="n" data-jarvis="name"></label>'
            const m = jarvis.control('x', { name: 'N', x: 'ignored' })
            m.name = 'M'
            return [document.getElementById('n').value, host.querySelector('label').textContent.trim()]
        })
        expect(result).toEqual(['M', 'Name'])
    })

    test('release() detaches the root; control() again with another object leaves the old one', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host, change } = window
            host.innerHTML = '<input id="el" data-jarvis="x" data-jarvis-bd>'
            const el = document.getElementById('el')
            const m1 = jarvis.control('x', { x: 'one' })
            const m2 = jarvis.control('x', { x: 'two' })
            const out = { shown: el.value }
            m1.x = 'old'
            out.afterOld = el.value
            change(el, 'typed')
            out.models = [m1.x, m2.x]
            jarvis.release(el)
            m2.x = 'after release'
            out.afterRelease = el.value
            change(el, 'typed again')
            out.m2 = m2.x
            return out
        })
        expect(result).toEqual({ shown: 'two', afterOld: 'two', models: ['old', 'typed'], afterRelease: 'typed', m2: 'after release' })
    })

    test('an input root and a form with the same name: both bound in one call', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = '<input id="top" data-jarvis="cust" data-jarvis-bd><form data-jarvis="cust"><input id="n" data-jarvis="name"></form>'
            const m = jarvis.control('cust', { cust: 'C', name: 'N' })
            m.name = 'M'
            m.cust = 'D'
            return [document.getElementById('top').value, document.getElementById('n').value]
        })
        expect(result).toEqual(['D', 'M'])
    })

    test('a form bound later does not take the input root at one of its paths', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = '<form data-jarvis="order" data-jarvis-bd><input id="oc" data-jarvis="customer"><input id="no" data-jarvis="no"></form>'
            const c = jarvis.control('customer', { customer: 'MINE' })
            const order = jarvis.control('order', { customer: 'ORDER', no: 7 })
            order.customer = 'B'
            return [document.getElementById('oc').value, document.getElementById('no').value, c.customer]
        })
        expect(result).toEqual(['MINE', '7', 'MINE'])
        // One warning from control('order'): it does not bind the input
        expect(warnings).toHaveLength(1)
        warnings.length = 0
    })
})
