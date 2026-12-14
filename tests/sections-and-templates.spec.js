// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Browser tests of the binding fixes from the third review: sections, templates and wrappers (one rule, whatever the
// key order), release() then control(), makeSelectArray and permissions, per-item access scope on div repeats, the
// order of permission keys, static radio groups in rows, a select options array that keeps removed rows, a control
// inside another control, objects that are not plain, the same value assigned again, an index past the end of a table,
// and the time large arrays with shared or parent-linked items take.
import { test, expect } from '@playwright/test'

let errors
test.beforeEach(async ({ page }) => {
    errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => {
        if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text())
    })
    await page.goto('/tests/harness.html')
    await page.waitForFunction(() => window.harness !== undefined)
    await page.evaluate(() => {
        window.host = document.getElementById('fixture')
        window.type = (el, value) => {
            if (el.type === 'checkbox') el.checked = value
            else el.value = value
            el.dispatchEvent(new Event('change', { bubbles: true }))
        }
        window.rowTexts = () => Array.from(document.querySelectorAll('#fixture tr'))
            .map(tr => Array.from(tr.cells).map(c => c.textContent).join('/'))
    })
})

test.afterEach(async () => {
    expect(errors).toEqual([])
})

test.describe('sections: fields inside a named element that is not a path prefix', () => {
    for (const [kind, open, close] of [
        ['div', '<div data-jarvis="shippingTab">', '</div>'],
        ['section', '<section data-jarvis="shippingTab">', '</section>'],
        ['fieldset', '<fieldset data-jarvis="shippingTab">', '</fieldset>'],
        ['label', '<label data-jarvis="streetLabel">Street ', '</label>'],
    ]) {
        test(`${kind}: a blank record keeps the edits; a second record shows its own values and takes the edits`, async ({ page }) => {
            const result = await page.evaluate(({ open, close }) => {
                const { jarvis, host, type } = window
                host.innerHTML = `<form data-jarvis="cust" data-jarvis-bd><input data-jarvis="name">${open}<input data-jarvis="street">
                    <input type="checkbox" data-jarvis="express">${close}</form>`
                const [name, street, express] = host.querySelectorAll('input')
                const blank = jarvis.control('cust', {})
                type(name, 'N')
                type(street, 'S')
                type(express, true)
                const typed = JSON.parse(JSON.stringify(blank))
                const first = jarvis.control('cust', { name: 'A', street: 'Main', express: true })
                const shownA = [street.value, express.checked]
                const second = jarvis.control('cust', { name: 'B' })
                const shownB = [street.value, express.checked]
                type(street, 'for B')
                first.street = 'old object writes'
                second.street = 'assigned'
                return { typed, shownA, shownB, firstStreet: first.street, secondStreet: second.street, shown: street.value,
                    visible: host.querySelector('[data-jarvis="shippingTab"], [data-jarvis="streetLabel"]').style.display }
            }, { open, close })
            expect(result.typed).toEqual({ name: 'N', street: 'S', express: true })
            expect(result.shownA).toEqual(['Main', true])
            expect(result.shownB).toEqual(['', false])
            expect(result.firstStreet).toBe('old object writes')
            expect(result.secondStreet).toBe('assigned')
            expect(result.shown).toBe('assigned')
            expect(result.visible).toBe('')
        })
    }

    test('a section div is never hidden or removed for its own name being null or missing (one-way and two-way)', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            const out = []
            for (const bd of ['', ' data-jarvis-bd']) {
                for (const data of [{ street: 'Main', details: null }, { street: 'Main' }, { details: undefined, street: 'Main' }]) {
                    host.innerHTML = `<form data-jarvis="f"${bd}><div data-jarvis="details" class="card"><h3>Details</h3>
                        <input data-jarvis="street"><button type="button" data-jarvis="lookup">Look up</button></div></form>`
                    jarvis.control('f', data)
                    const card = host.querySelector('.card')
                    out.push([card !== null && card.isConnected, card?.style.display, host.querySelector('input').value])
                }
            }
            return out
        })
        expect(result).toEqual(Array(6).fill([true, '', 'Main']))
    })

    test('a wrapper (fields by full path) is neither a template nor a section', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host, type } = window
            host.innerHTML = `<form data-jarvis="f" data-jarvis-bd><div data-jarvis="address"><input data-jarvis="address.street"></div>
                <label data-jarvis="street" id="top"></label></form>`
            const m = jarvis.control('f', { street: 'top', address: null })
            m.address = { street: 'Main' }
            type(host.querySelector('input'), 'Side')
            return [host.querySelector('[data-jarvis="address"]').style.display, m.address.street, host.querySelector('#top').textContent]
        })
        expect(result).toEqual(['', 'Side', 'top'])
    })
})

test.describe('row and div templates whose list is null or missing at the first bind', () => {
    const tr = `<form data-jarvis="order" data-jarvis-bd><input data-jarvis="no">
        <table><tbody><tr data-jarvis="lines"><td data-jarvis="product"></td><td data-jarvis="total"></td></tr></tbody></table>
        <p>Order total: <label data-jarvis="total" id="grand"></label></p></form>`
    const div = `<form data-jarvis="order" data-jarvis-bd><input data-jarvis="no">
        <div id="lines"><div data-jarvis="lines" class="line"><label data-jarvis="product"></label>/<label data-jarvis="total"></label></div></div>
        <p>Order total: <label data-jarvis="total" id="grand"></label></p></form>`
    const cases = {
        totalThenNull: { no: 1, total: 100, lines: null },
        nullThenTotal: { no: 1, lines: null, total: 100 },
        missing: { no: 1, total: 100 },
        undefinedLines: { no: 1, lines: undefined, total: 100 },
    }
    test('tr: the header total binds to the header label, never into the row template; the list is drawn later', async ({ page }) => {
        const result = await page.evaluate(({ tr, cases }) => {
            const { jarvis, host, rowTexts } = window
            const out = {}
            for (const [name, data] of Object.entries(cases)) {
                host.innerHTML = tr
                const m = jarvis.control('order', { ...data })
                const first = [host.querySelector('#grand').textContent, rowTexts()]
                m.lines = [{ product: 'P1', total: 10 }, { product: 'P2' }]
                m.total = 250
                out[name] = [first, host.querySelector('#grand').textContent, rowTexts()]
            }
            return out
        }, { tr, cases })
        for (const name of Object.keys(cases)) {
            // lines missing (not null or undefined): the row template is left in the page as written (empty cells),
            // never bound to the header total, and is the template of the list assigned later
            const first = name === 'missing' ? ['100', ['/']] : ['100', []]
            expect(result[name], name).toEqual([first, '250', ['P1/10', 'P2/']])
        }
    })

    test('div: a section while the list is null or missing (the header total binds outside it); the template once a list is assigned', async ({ page }) => {
        const result = await page.evaluate(({ div, cases }) => {
            const { jarvis, host } = window
            const lines = () => Array.from(host.querySelectorAll('#lines > div')).map(d => d.textContent)
            const out = {}
            for (const [name, data] of Object.entries(cases)) {
                host.innerHTML = div
                const m = jarvis.control('order', { ...data })
                const first = [host.querySelector('#grand').textContent, lines()]
                m.lines = [{ product: 'P1', total: 10 }, { product: 'P2' }]
                m.total = 250
                m.product = 'header product'
                out[name] = [first, host.querySelector('#grand').textContent, lines()]
            }
            return out
        }, { div, cases })
        for (const name of Object.keys(cases)) {
            // shown as written (a section) at first, then one repeat per item; the header no longer reaches the repeats
            expect(result[name], name).toEqual([['100', ['/']], '250', ['P1/10', 'P2/']])
        }
    })

    test('div: control() again with a list where the first object had none turns the section into the template', async ({ page }) => {
        const result = await page.evaluate(({ div }) => {
            const { jarvis, host } = window
            host.innerHTML = div
            const first = jarvis.control('order', { no: 1, lines: null, total: 5, product: 'header' })
            const before = Array.from(host.querySelectorAll('#lines > div')).map(d => d.textContent)
            jarvis.control('order', { no: 2, total: 7, lines: [{ product: 'A' }, { product: 'B', total: 2 }] })
            first.product = 'stale'
            return [before, Array.from(host.querySelectorAll('#lines > div')).map(d => d.textContent),
                host.querySelector('#grand').textContent]
        }, { div })
        expect(result).toEqual([['header/'], ['A/', 'B/2'], '7'])
    })
})

test.describe('release() then control()', () => {
    test('table rows, div repeats and radio repeats are drawn again from their templates', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = `<form data-jarvis="f" data-jarvis-bd><input data-jarvis="name"><table><tbody>
                <tr class="static"><td>head</td></tr><tr data-jarvis="lines"><td data-jarvis="p"></td></tr></tbody></table>
                <div id="tags"><div data-jarvis="tags" data-jarvis-bd><label data-jarvis="t"></label></div></div>
                <span data-jarvis="kindRepeat"><input type="radio" name="kind" data-jarvis="kind" data-jarvis-options="kinds"
                    data-jarvis-repeat="kindRepeat"></span></form>`
            const kinds = [{ value: 1, name: 'one' }, { value: 2, name: 'two' }, { value: 3, name: 'three' }]
            const view = () => [Array.from(host.querySelectorAll('tbody tr')).map(tr => tr.textContent.trim()),
                Array.from(host.querySelectorAll('#tags > div')).map(d => d.textContent),
                host.querySelectorAll('input[type=radio]').length, host.querySelectorAll('label[for]').length,
                Array.from(host.querySelectorAll('input[type=radio]')).map(r => r.checked ? 'X' : '-').join('')]
            const old = jarvis.control('f', { name: 'A', kind: 2, lines: [{ p: 'x' }, { p: 'y' }, { p: 'z' }], tags: [{ t: 'a' }, { t: 'b' }] }, { kinds })
            const before = view()
            jarvis.release('f')
            const released = view()
            const m = jarvis.control('f', { name: 'B', kind: 1, lines: [{ p: '1' }, { p: '2' }], tags: [{ t: 'q' }] }, { kinds })
            const again = view()
            m.lines.push({ p: '3' })
            m.tags.push({ t: 'r' })
            old.lines[0].p = 'OLD'
            return { before, released, again, after: view() }
        })
        expect(result.before).toEqual([['head', 'x', 'y', 'z'], ['a', 'b'], 3, 3, '-X-'])
        expect(result.released).toEqual([['head', ''], [''], 1, 0, '-'])
        expect(result.again).toEqual([['head', '1', '2'], ['q'], 3, 3, 'X--'])
        expect(result.after).toEqual([['head', '1', '2', '3'], ['q', 'r'], 3, 3, 'X--'])
    })
})

test.describe('field permissions', () => {
    test('makeSelectArray leaves a select hidden by a row permission or by the application hidden', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = `<table data-jarvis="t"><tbody><tr data-jarvis="rows" data-jarvis-bd>
                <td><select data-jarvis="status" data-jarvis-options="statuses" data-jarvis-bd data-jarvis-display="row.status"></select></td></tr></tbody></table>
                <form data-jarvis="f" data-jarvis-bd><select data-jarvis="kind" data-jarvis-options="kinds" data-jarvis-bd></select></form>`
            const statuses = [{ value: 'A', name: 'Active' }]
            const rows = [{ status: 'A' }, { status: 'A' }]
            rows.privConfig = { 'row.status': 'hidden' }
            jarvis.control('t', { rows }, { statuses })
            const kinds = [{ value: 1, name: 'one' }]
            jarvis.control('f', { kind: 1 }, { kinds })
            host.querySelector('[data-jarvis="kind"]').style.display = 'none'
            jarvis.makeSelectArray(statuses, [{ value: 'A', name: 'Active' }, { value: 'B', name: 'B' }])
            jarvis.makeSelectArray(kinds, [{ value: 1, name: 'one' }, { value: 2, name: 'two' }])
            return Array.from(host.querySelectorAll('select')).map(s => [s.style.display, s.options.length])
        })
        expect(result).toEqual([['none', 2], ['none', 2], ['none', 2]])
    })

    test('div repeats: the per-item access scope applies at the first bind, on insert and on redraw, as for rows', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = `<form data-jarvis="f" data-jarvis-bd><div id="cards"><div data-jarvis="cards" data-jarvis-bd>
                <label data-jarvis="name"></label><button type="button" data-jarvis="edit" data-jarvis-display="card.edit">e</button></div></div>
                <table><tbody><tr data-jarvis="rows"><td data-jarvis="name"></td><td><button type="button" data-jarvis-display="card.edit">e</button></td></tr></tbody></table></form>`
            const list = (inScope) => {
                const items = inScope.map((s, i) => ({ name: 'n' + i, withinAccessScope: s }))
                items.privConfig = { 'card.edit': 'editable' }
                return items
            }
            const m = jarvis.control('f', { cards: list([true, false]), rows: list([true, false]) })
            const state = () => [Array.from(host.querySelectorAll('#cards > div button')).map(b => b.style.display === 'none' ? 'hidden' : 'shown'),
                Array.from(host.querySelectorAll('tbody button')).map(b => b.style.display === 'none' ? 'hidden' : 'shown')]
            const first = state()
            m.cards.push({ name: 'x', withinAccessScope: false })
            m.rows.push({ name: 'x', withinAccessScope: false })
            const pushed = state()
            m.cards.reverse()
            m.rows.reverse()
            const reversed = state()
            m.cards = list([false, true])
            m.rows = list([false, true])
            return { first, pushed, reversed, redrawn: state() }
        })
        expect(result.first).toEqual([['shown', 'hidden'], ['shown', 'hidden']])
        expect(result.pushed).toEqual([['shown', 'hidden', 'hidden'], ['shown', 'hidden', 'hidden']])
        expect(result.reversed).toEqual([['hidden', 'hidden', 'shown'], ['hidden', 'hidden', 'shown']])
        expect(result.redrawn).toEqual([['hidden', 'shown'], ['hidden', 'shown']])
    })

    test('editable on a section never undoes the readonly or hidden key of an element inside it, whatever the key order', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            const markup = `<div data-jarvis-display="section"><input id="a" data-jarvis-display="limit"><input id="b">
                <input id="c" data-jarvis-display="secret" disabled></div>`
            const out = []
            for (const config of [{ limit: 'readonly', secret: 'hidden', section: 'editable' },
                { section: 'editable', limit: 'readonly', secret: 'hidden' }]) {
                host.innerHTML = markup
                jarvis.handlePrivConfig(config)
                out.push([host.querySelector('#a').disabled, host.querySelector('#b').disabled,
                    host.querySelector('#c').style.display])
            }
            return out
        })
        expect(result).toEqual([[true, false, 'none'], [true, false, 'none']])
    })
})

test.describe('radio groups written in a row template', () => {
    test('each row is its own native group; a click writes its value to its own item', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = `<form data-jarvis="f" data-jarvis-bd><table><tbody><tr data-jarvis="lines"><td data-jarvis="p"></td>
                <td><label><input type="radio" name="ok" value="Y" data-jarvis="ok">Yes</label>
                <label><input type="radio" name="ok" value="N" data-jarvis="ok">No</label></td></tr></tbody></table></form>`
            const m = jarvis.control('f', { lines: [{ p: 1, ok: 'Y' }, { p: 2, ok: 'N' }, { p: 3, ok: 'Y' }] })
            const state = () => Array.from(host.querySelectorAll('tbody tr')).map(r =>
                Array.from(r.querySelectorAll('input')).map(i => i.checked ? i.value : '-').join(''))
            const first = state()
            host.querySelectorAll('tbody tr')[0].querySelectorAll('input')[1].click()
            host.querySelectorAll('tbody tr')[2].querySelectorAll('input')[1].click()
            const names = Array.from(host.querySelectorAll('tbody tr')).map(r => new Set(Array.from(r.querySelectorAll('input')).map(i => i.name)).size)
            const unique = new Set(Array.from(host.querySelectorAll('input')).map(i => i.name)).size
            return { first, clicked: state(), data: m.lines.map(l => l.ok), names, unique }
        })
        expect(result.first).toEqual(['Y-', '-N', 'Y-'])
        expect(result.clicked).toEqual(['-N', '-N', '-N'])
        expect(result.data).toEqual(['N', 'N', 'N'])
        expect(result.names).toEqual([1, 1, 1])
        expect(result.unique).toBe(3)
    })
})

test.describe('memory', () => {
    test('rows with a select bound to a long-lived options array can be collected once removed', async ({ page, browserName }) => {
        await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = `<form data-jarvis="f" data-jarvis-bd><table><tbody><tr data-jarvis="lines"><td data-jarvis="p"></td>
                <td><select data-jarvis="s" data-jarvis-options="opts" data-jarvis-bd></select></td></tr></tbody></table></form>`
            window.opts = [{ value: 1, name: 'one' }, { value: 2, name: 'two' }]
            const mk = () => Array.from({ length: 20 }, (_, i) => ({ p: 'p' + i, s: 1 }))
            window.model = jarvis.control('f', { lines: mk() }, { opts: window.opts })
            window.refs = []
            for (let round = 0; round < 10; round++) {
                for (const tr of host.querySelectorAll('tbody tr')) window.refs.push(new WeakRef(tr))
                window.model.lines = mk()
            }
        })
        let alive = Infinity
        for (let i = 0; i < 10 && alive > 0; i++) {
            await page.requestGC()
            alive = await page.evaluate(() => window.refs.filter(r => r.deref() !== undefined).length)
        }
        expect(alive).toBe(0)
        // the selects still in the page are refreshed
        const options = await page.evaluate(() => {
            window.jarvis.makeSelectArray(window.opts, [{ value: 1, name: 'one' }, { value: 3, name: 'three' }])
            return Array.from(document.querySelectorAll('#fixture select')).map(s => s.options.length)
        })
        expect(options).toEqual(Array(20).fill(2))
    })
})

test.describe('a control inside another control', () => {
    test('the outer control binds nothing inside the inner root, whichever is bound first', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host, type } = window
            const markup = `<div data-jarvis="page" data-jarvis-bd><form data-jarvis="customerForm" data-jarvis-bd>
                <input data-jarvis="name"><input data-jarvis="city"></form><h2><label data-jarvis="title"></label></h2></div>`
            const out = []
            for (const outerFirst of [true, false]) {
                host.innerHTML = markup
                let pg
                let f
                if (outerFirst) {
                    pg = jarvis.control('page', { title: 'T', name: 'PAGE-NAME' })
                    f = jarvis.control('customerForm', { name: 'cust', city: 'c' })
                } else {
                    f = jarvis.control('customerForm', { name: 'cust', city: 'c' })
                    pg = jarvis.control('page', { title: 'T', name: 'PAGE-NAME', city: 'page city' })
                }
                const input = host.querySelector('[data-jarvis="name"]')
                const shown = [input.value, host.querySelector('[data-jarvis="city"]').value]
                pg.name = 'page changed'
                const afterPage = input.value
                type(input, 'typed')
                out.push([shown, afterPage, pg.name, f.name, host.querySelector('label').textContent])
            }
            return out
        })
        expect(result).toEqual([
            [['cust', 'c'], 'cust', 'page changed', 'typed', 'T'],
            [['cust', 'c'], 'cust', 'page changed', 'typed', 'T'],
        ])
    })
})

test.describe('objects that are not plain', () => {
    test('Date and class-instance items, and a class-instance root, are bound one-way as they are', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = `<form data-jarvis="f" data-jarvis-bd><table><tbody><tr data-jarvis="dates"><td data-jarvis="x"></td></tr></tbody></table>
                <div id="items"><div data-jarvis="items"><label data-jarvis="name"></label></div></div>
                <input type="date" data-jarvis="when"><label data-jarvis="at"></label></form>`
            class Line {
                #secret = 5
                constructor(name) { this.name = name }
                get total() { return this.#secret * 2 }
            }
            const when = new Date(2026, 0, 2)
            const m = jarvis.control('f', { dates: [new Date(0)], items: [new Line('a'), new Line('b')], when, at: when })
            const out = {
                time: m.dates[0].getTime(),
                iso: m.dates.map(d => d.toISOString()),
                total: m.items[0].total,
                json: JSON.stringify(m.items),
                names: Array.from(host.querySelectorAll('#items > div')).map(d => d.textContent),
                dateInput: host.querySelector('input').value,
                sameDate: m.when === when,
                atShown: host.querySelectorAll('label[data-jarvis="at"]')[0].textContent === String(when),
                rows: host.querySelectorAll('tbody tr').length,
            }
            m.items.push(new Line('c'))
            out.pushedTotal = m.items[2].total
            host.innerHTML = '<form data-jarvis="g" data-jarvis-bd><input data-jarvis="name"></form>'
            const root = jarvis.control('g', new Line('root'))
            out.rootTotal = root.total
            out.rootShown = host.querySelector('input').value
            out.rootIsInstance = root instanceof Line
            return out
        })
        expect(result).toEqual({
            time: 0, iso: ['1970-01-01T00:00:00.000Z'], total: 10, json: '[{"name":"a"},{"name":"b"}]', names: ['a', 'b'],
            dateInput: '2026-01-02', sameDate: true, atShown: true, rows: 1, pushedTotal: 10, rootTotal: 10,
            rootShown: 'root', rootIsInstance: true,
        })
    })
})

test.describe('assignments', () => {
    test('the same value assigned again does nothing: no callback, no redraw; a normalising callback ends', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = `<form data-jarvis="f" data-jarvis-bd><input type="number" data-jarvis="qty" data-jarvis-callback="norm">
                <table><tbody><tr data-jarvis="lines" data-jarvis-callback="row"><td data-jarvis="p"></td></tr></tbody></table></form>`
            let calls = 0
            let rows = 0
            let m
            m = jarvis.control('f', { qty: 1.4, lines: [{ p: 'a' }] }, {
                norm: () => { calls += 1; if (m) m.qty = Math.round(m.qty) },
                row: () => { rows += 1 },
            })
            calls = 0
            rows = 0
            m.qty = 2.6
            const afterRound = [calls, m.qty]
            calls = 0
            m.qty = 3
            const same = calls
            const lines = m.lines
            const firstRow = host.querySelector('tbody tr')
            m.lines = lines
            m.lines[0] = m.lines[0]
            return { afterRound, same, rows, rowKept: host.querySelector('tbody tr') === firstRow }
        })
        expect(result).toEqual({ afterRound: [2, 3], same: 0, rows: 0, rowKept: true })
    })

    test('an index past the end of a table fills the holes with empty rows: rows and items stay in step', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host, rowTexts } = window
            host.innerHTML = `<table data-jarvis="t" data-jarvis-bd><tbody><tr data-jarvis="rows"><td data-jarvis="p"></td></tr></tbody></table>`
            const m = jarvis.control('t', { rows: [{ p: 'a' }, { p: 'b' }] })
            m.rows[4] = { p: 'e' }
            const r1 = rowTexts()
            m.rows.push({ p: 'f' })
            const idx = Array.from(host.querySelectorAll('tr')).map(r => jarvis.rowIndex(r))
            m.rows.splice(5, 1)
            m.rows[2] = { p: 'c' }
            return { r1, idx, r2: rowTexts(), length: m.rows.length }
        })
        expect(result).toEqual({ r1: ['a', 'b', '', '', 'e'], idx: [0, 1, 2, 3, 4, 5], r2: ['a', 'b', 'c', '', 'e'], length: 5 })
    })
})

test.describe('large arrays', () => {
    test('items holding their parent: sort, splice and pop do not walk the whole array for each row', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = `<form data-jarvis="f" data-jarvis-bd><table><tbody><tr data-jarvis="lines"><td data-jarvis="p"></td>
                <td><input data-jarvis="qty" type="number"></td></tr></tbody></table></form>`
            const model = { lines: [] }
            for (let i = 0; i < 4000; i++) model.lines.push({ p: 'P' + i, qty: i, parent: model })
            const m = jarvis.control('f', model)
            const time = (fn) => { const t = performance.now(); fn(); return performance.now() - t }
            const pop = time(() => { for (let i = 0; i < 200; i++) m.lines.pop() })
            const sort = time(() => m.lines.sort((a, b) => b.qty - a.qty))
            const splice = time(() => m.lines.splice(0, 1900))
            return { pop, sort, splice, rows: host.querySelectorAll('tbody tr').length }
        })
        expect(result.rows).toBe(1900)
        expect(result.sort).toBeLessThan(300)
        expect(result.splice).toBeLessThan(200)
        expect(result.pop).toBeLessThan(100)
    })

    test('10,000 rows sharing one nested object bind and clear quickly', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = `<form data-jarvis="f" data-jarvis-bd><table><tbody><tr data-jarvis="lines"><td data-jarvis="p"></td>
                <td data-jarvis="tax.name"></td></tr></tbody></table></form>`
            const tax = { name: 'VAT 15' }
            const time = (fn) => { const t = performance.now(); fn(); return performance.now() - t }
            let m
            const bind = time(() => { m = jarvis.control('f', { lines: Array.from({ length: 10000 }, (_, i) => ({ p: i, tax })) }) })
            m.lines[0].tax.name = 'VAT 5'
            const shown = new Set(Array.from(host.querySelectorAll('td[data-jarvis="tax.name"]')).map(td => td.textContent))
            const clear = time(() => { m.lines = [] })
            tax.name = 'raw'
            m.lines = [{ p: 1, tax }]
            m.lines[0].tax.name = 'again'
            return { bind, clear, shown: Array.from(shown), after: host.querySelector('td[data-jarvis="tax.name"]').textContent }
        })
        expect(result.shown).toEqual(['VAT 5'])
        expect(result.after).toBe('again')
        expect(result.bind).toBeLessThan(300)
        expect(result.clear).toBeLessThan(300)
    })
})
