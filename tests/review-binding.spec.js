// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Browser tests of the binding fixes from the second review: keys that would reach a prototype, which element a
// property binds to (not one inside another array's rows or template), display elements and data-jarvis-unbound
// fields on a second bind, templates under paths the data does not reach (data-jarvis-template), repeated divs (drawn
// once, out of the form, incremental, rowIndex, callbacks, false), selects sharing an options array, number fields,
// per-row permissions after a sort, the speed of large arrays and matrices, and the smaller fixes (nested selects,
// array permissions, a select given to control(), select-input text, element data keys, key order, components,
// matrix v = undefined, frozen data, callback names, handleForm in two forms, the no-image picture, hand-written
// radio groups and release()).
import { test, expect } from '@playwright/test'

let errors
let warnings
test.beforeEach(async ({ page }) => {
    errors = []
    warnings = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => {
        if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text())
        if (m.type() === 'warning') warnings.push(m.text())
    })
    await page.goto('/tests/harness.html')
    await page.waitForFunction(() => window.harness !== undefined)
    await page.evaluate(() => {
        window.q = (s, root = document) => root.querySelector(`[data-jarvis="${s}"]`)
        window.change = (el, value) => {
            if (value !== undefined) {
                if (el.type === 'checkbox') el.checked = value
                else el.value = value
            }
            el.dispatchEvent(new Event('change', { bubbles: true }))
        }
        window.texts = (selector) => Array.from(document.querySelectorAll(selector)).map(el => el.value ?? el.textContent)
    })
})

test.afterEach(async () => {
    expect(errors).toEqual([])
})

test.describe('keys that would reach a prototype', () => {
    test('copyObject, control (one-way and two-way), permissions and data() with JSON.parse payloads', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            const payload = '{"__proto__": {"pA": 1}, "constructor": {"prototype": {"pB": 1}}, "prototype": {"pC": 1}, "name": "x"}'
            const target = { constructor: { prototype: {} } }
            jarvis.copyObject(JSON.parse(payload), target)
            jarvis.copyObject(JSON.parse(payload), {})
            document.getElementById('fixture').innerHTML = `<form data-jarvis="pp"><input data-jarvis="name">
                <input data-jarvis="__proto__.pD"></form><form data-jarvis="pq" data-jarvis-bd><input data-jarvis="name">
                <input data-jarvis="constructor.prototype.pE"></form><span data-jarvis-display="__proto__">s</span>`
            jarvis.control('pp', JSON.parse(payload))
            const two = jarvis.control('pq', JSON.parse(payload))
            window.change(window.q('constructor.prototype.pE', document.querySelector('[data-jarvis="pq"]')), 'typed')
            window.change(window.q('__proto__.pD'), 'typed')
            jarvis.handlePrivConfig(JSON.parse('{"__proto__": "hidden"}'))
            const el = document.querySelector('[data-jarvis="pp"] input')
            el.setAttribute('data-x', '1')
            const all = jarvis.data(el)
            const probe = {}
            return {
                polluted: ['pA', 'pB', 'pC', 'pD', 'pE'].filter(k => k in probe || k in Object.prototype),
                names: [window.q('name').value, two.name],
                internal: Object.keys(all).filter(k => k.startsWith('__')),
            }
        })
        expect(result).toEqual({ polluted: [], names: ['x', 'x'], internal: [] })
    })
})

test.describe('a property binds to its own element, not to one in another array\'s rows or template', () => {
    for (const order of ['lines first', 'total first']) {
        test(`header total and line total (${order}); push and assignment`, async ({ page }) => {
            const result = await page.evaluate((order) => {
                const { jarvis } = window
                document.getElementById('fixture').innerHTML = `<form data-jarvis="o" data-jarvis-bd>
                    <table><tbody><tr data-jarvis="lines"><td data-jarvis="product"></td><td data-jarvis="total"></td></tr></tbody></table>
                    <label id="grand" data-jarvis="total"></label>
                    <div class="cards"><div data-jarvis="cards"><label data-jarvis="total"></label></div></div></form>`
                const lines = [{ product: 'P1', total: 10 }, { product: 'P2', total: 20 }]
                const cards = [{ total: 1 }]
                const data = order === 'lines first' ? { lines, cards, total: 30 } : { total: 30, lines, cards }
                const m = jarvis.control('o', data)
                const view = () => [window.texts('td[data-jarvis="total"]'), document.getElementById('grand').textContent,
                    window.texts('.cards label')]
                const out = [view()]
                m.total = 99
                m.lines.push({ product: 'P3', total: 5 })
                out.push(view())
                return out
            }, order)
            expect(result).toEqual([[['10', '20'], '30', ['1']], [['10', '20', '5'], '99', ['1']]])
        })
    }
})

test.describe('a second bind: display elements and data-jarvis-unbound', () => {
    test('div, label, span, img and td no bind wrote into keep their markup; unbound inputs never write or clear', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="w" data-jarvis-bd>
                <div data-jarvis="pick">Pick a customer</div><label data-jarvis="hint">Static help</label>
                <img data-jarvis="logo" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
                <input type="search" data-jarvis="search" data-jarvis-unbound value="abc">
                <input type="text" data-jarvis="name"><div data-jarvis="shown"></div></form>
                <table id="rows"><tbody><tr data-jarvis="rows" data-jarvis-bd><td data-jarvis="n"></td>
                  <td data-jarvis="actions"><a href="#">Delete</a></td></tr></tbody></table>`
            let found = 0
            jarvis.handle('search', 'input', () => { found += 1 })
            const m = jarvis.control('w', { name: 'A', shown: 'S' })
            const search = window.q('search')
            search.value = 'typed'
            search.dispatchEvent(new Event('input', { bubbles: true }))
            window.change(search)
            const view = () => [window.q('pick').textContent, window.q('hint').textContent,
                window.q('logo').getAttribute('src').slice(0, 14), search.value, window.q('shown').textContent]
            const first = view()
            jarvis.control('w', { name: 'B' })
            const second = view()
            const rows = jarvis.control('rows', [{ n: 2 }, { n: 1 }])
            rows.sort((a, b) => a.n - b.n)
            rows[0] = { n: 7 }
            const actions = Array.from(document.querySelectorAll('#rows td[data-jarvis="actions"]')).map(td => td.innerHTML)
            return { first, second, model: Object.keys(m), found, actions }
        })
        expect(result.first).toEqual(['Pick a customer', 'Static help', 'data:image/gif', 'typed', 'S'])
        // the div written by the first bind is emptied; the rest keep their markup; the unbound input is not cleared
        expect(result.second).toEqual(['Pick a customer', 'Static help', 'data:image/gif', 'typed', ''])
        expect(result.model).toEqual(['name', 'shown'])
        expect(result.found).toBe(1)
        expect(result.actions).toEqual(['<a href="#">Delete</a>', '<a href="#">Delete</a>'])
    })
})

test.describe('templates under a path the data does not reach', () => {
    for (const bd of [' data-jarvis-bd', '']) {
        test(`an unmarked div, a data-jarvis-unbound row, and a tr or marked div whose path is missing stay as written${bd ? ' (two-way)' : ' (one-way)'}; an array assigned later is drawn there`, async ({ page }) => {
            const result = await page.evaluate((bd) => {
                const { jarvis } = window
                document.getElementById('fixture').innerHTML = `<form data-jarvis="t"${bd}>
                    <div data-jarvis="extra.section"><input data-jarvis="note"></div>
                    <table><tbody><tr data-jarvis="extra.addLine" data-jarvis-unbound><td><button type="button">Add line</button></td></tr>
                      <tr data-jarvis="extra.lines" data-jarvis-template><td data-jarvis="name">template</td></tr></tbody></table>
                    <table id="totals"><tbody><tr data-jarvis="extra.totals"><td>totals</td></tr></tbody></table>
                    <div id="cards"><div data-jarvis="extra.cards" data-jarvis-template><label data-jarvis="name">t</label></div></div></form>`
                const m = jarvis.control('t', { note: 'n' })
                const view = () => [window.q('extra.section').style.display, window.q('extra.section').isConnected,
                    Array.from(document.querySelectorAll('tbody > tr')).filter(tr => tr.style.display !== 'none').map(tr => tr.textContent.trim()),
                    document.querySelectorAll('#totals tr').length,
                    Array.from(document.querySelectorAll('#cards > div')).map(d => d.textContent.trim())]
                const out = [view()]
                if (bd) {
                    m.extra = { lines: [{ name: 'a' }], cards: [{ name: 'c' }] }
                    out.push(view())
                }
                return out
            }, bd)
            // extra is missing (not null): its templates are left in the page untouched
            expect(result[0]).toEqual(['', true, ['Add line', 'template', 'totals'], 1, ['t']])
            if (bd) {
                // extra.totals is still missing from the assigned object: left as it is
                expect(result[1]).toEqual(['', true, ['Add line', 'a', 'totals'], 1, ['c']])
            }
        })
    }

    test('an unmarked row template is drawn when an array is assigned at its path later', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="t" data-jarvis-bd>
                <table><tbody><tr data-jarvis="order.lines"><td data-jarvis="name">template</td></tr></tbody></table></form>`
            const m = jarvis.control('t', {})
            const rows = () => Array.from(document.querySelectorAll('tbody > tr')).map(tr => tr.textContent.trim())
            const out = [rows()]
            m.order = { lines: [{ name: 'a' }, { name: 'b' }] }
            out.push(rows())
            return out
        })
        // a tr is a row template whatever its data: left in the page as written while order.lines is missing, the
        // template of the array assigned there later
        expect(result).toEqual([['template'], ['a', 'b']])
    })

    for (const bd of [' data-jarvis-bd', '']) {
        test(`a wrapper (div or tr) of a null object stays shown${bd ? ' (two-way)' : ' (one-way)'}`, async ({ page }) => {
            const result = await page.evaluate((bd) => {
                const { jarvis } = window
                document.getElementById('fixture').innerHTML = `<form data-jarvis="t"${bd}>
                    <div data-jarvis="address"><input data-jarvis="address.street"></div>
                    <table><tbody><tr data-jarvis="ship"><td><input data-jarvis="ship.street"></td></tr></tbody></table></form>`
                const m = jarvis.control('t', { address: null, ship: null })
                const out = [window.q('address').style.display, window.q('ship').style.display, window.q('ship').isConnected]
                if (bd) {
                    m.address = { street: '12 Main St' }
                    window.change(window.q('address.street'), '14 Main St')
                    out.push(m.address.street)
                }
                return out
            }, bd)
            expect(result).toEqual(bd ? ['', '', true, '14 Main St'] : ['', '', true])
        })
    }
})

test.describe('repeated divs', () => {
    test('control() again with the same model: drawn once, callbacks once per repeat', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="d" data-jarvis-bd><div id="list">
                <div data-jarvis="cards" class="card" data-jarvis-callback="cb"><label data-jarvis="n"></label></div></div></form>`
            let calls = 0
            const options = { cb: () => { calls += 1 } }
            const m = jarvis.control('d', { cards: [{ n: 1 }, { n: 2 }] }, options)
            jarvis.control('d', m, options)
            calls = 0
            m.cards.push({ n: 3 })
            const afterPush = [window.texts('.card label'), calls]
            calls = 0
            m.cards.pop()
            return [afterPush, [window.texts('.card label'), calls]]
        })
        expect(result).toEqual([[['1', '2', '3'], 1], [['1', '2'], 0]])
    })

    test('the template is out of the form: required fields in it do not block it; rowIndex, callback after bind, false', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="d" data-jarvis-bd><div id="list">
                <div data-jarvis="items" class="item" data-jarvis-callback="cb"><input required data-jarvis="code">
                <div data-jarvis="flag"></div></div></div></form>`
            const seen = []
            jarvis.control('d', { items: [{ code: 'A', flag: false }, { code: 'B', flag: true }] },
                { cb: (el) => { seen.push(el.querySelector('input').value) } })
            const inputs = document.querySelectorAll('form input')
            return {
                valid: document.querySelector('form').checkValidity(),
                inputs: inputs.length,
                index: jarvis.rowIndex(inputs[1]),
                item: jarvis.rowData(inputs[1]).code,
                seen,
                flags: window.texts('.item div'),
            }
        })
        expect(result).toEqual({ valid: true, inputs: 2, index: 1, item: 'B', seen: ['A', 'B'], flags: ['false', 'true'] })
    })

    test('push, shift, splice keep the other repeats; sort draws again', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<div id="list"><div data-jarvis="cards" data-jarvis-bd class="c">
                <label data-jarvis="n"></label></div></div>`
            const cards = jarvis.control('cards', [{ n: 1 }, { n: 2 }, { n: 3 }])
            const second = document.querySelectorAll('.c')[1]
            cards.shift()
            cards.splice(1, 0, { n: 9 })
            cards.push({ n: 4 })
            const kept = document.querySelectorAll('.c')[0] === second
            const indexes = Array.from(document.querySelectorAll('.c label')).map(s => jarvis.rowIndex(s))
            const texts = window.texts('.c label')
            cards.sort((a, b) => b.n - a.n)
            return { kept, indexes, texts, sorted: window.texts('.c label') }
        })
        expect(result).toEqual({ kept: true, indexes: [0, 1, 2, 3], texts: ['2', '9', '3', '4'], sorted: ['9', '4', '3', '2'] })
    })
})

test.describe('selects sharing an options array', () => {
    test('makeSelectArray keeps other selects and refreshes every select bound to the array, keeping the selection', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="s" data-jarvis-bd><div id="wrap">
                <select data-jarvis="bill" data-jarvis-options="countries" data-jarvis-bd></select>
                <select data-jarvis="cur" data-jarvis-options="currencies"></select>
                <select data-jarvis="ship" data-jarvis-options="countries" data-jarvis-bd></select></div>
                <table><tbody><tr data-jarvis="lines"><td><select data-jarvis="origin" data-jarvis-options="countries" data-jarvis-bd></select></td></tr></tbody></table></form>`
            const countries = [{ value: 'ZA', name: 'South Africa' }]
            jarvis.control('s', { bill: 'ZA', ship: 'IN', cur: 'ZAR', lines: [{ origin: 'IN' }, { origin: 'AE' }] },
                { countries, currencies: [{ value: 'ZAR', name: 'Rand' }] })
            jarvis.makeSelectArray(countries, [{ value: 'IN', name: 'India' }, { value: 'ZA', name: 'South Africa' }])
            const sel = (s) => Array.from(document.querySelectorAll(s)).map(e => [e.options.length, e.value])
            return [sel('#wrap select'), sel('tbody select')]
        })
        expect(result).toEqual([[[2, 'ZA'], [1, 'ZAR'], [2, 'IN']], [[2, 'IN'], [2, '']]])
    })
})

test.describe('number fields', () => {
    test('emptied: null; text the browser cannot read: refused (value kept, no callback); matrix cells too', async ({ page }) => {
        await page.evaluate(() => {
            document.getElementById('fixture').innerHTML = `<form data-jarvis="n" data-jarvis-bd>
                <input type="number" id="qty" data-jarvis="qty" data-jarvis-callback="cb"></form>
                <table id="mx" data-jarvis="mx" data-jarvis-dynamic-array data-jarvis-bd></table>`
            window.calls = 0
            window.m = window.jarvis.control('n', { qty: 5 }, { cb: () => { window.calls += 1 } })
            window.mx = window.jarvis.control('mx', { type: 'jarvisMatrix', rowElements: [{ value: 'r', name: 'R' }],
                colElements: [{ value: 'c', name: 'C', type: 'number' }], data: [{ r: 'r', c: 'c', v: 7 }] })
            document.querySelector('#mx input').type = 'number'
            // the callbacks of the bind itself are not counted
            window.calls = 0
        })
        const out = []
        for (const text of ['1-2', '1e']) {
            await page.locator('#qty').fill('')
            await page.locator('#qty').pressSequentially(text)
            await page.locator('#qty').blur()
            out.push(await page.evaluate(() => [window.m.qty, document.getElementById('qty').value, window.calls]))
            await page.locator('#mx input').fill('')
            await page.locator('#mx input').pressSequentially(text)
            await page.locator('#mx input').blur()
            out.push(await page.evaluate(() => [window.mx.data[0].v, document.querySelector('#mx input').value]))
        }
        await page.locator('#qty').fill('')
        await page.locator('#qty').blur()
        out.push(await page.evaluate(() => [window.m.qty, window.calls]))
        expect(out).toEqual([[5, '5', 0], [7, '7'], [5, '5', 0], [7, '7'], [null, 1]])
    })
})

test.describe('per-row permissions', () => {
    test('sort, reverse and index assignment apply the permissions of the item the row now shows', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<table><tbody><tr data-jarvis="rows" data-jarvis-bd>
                <td data-jarvis="name"></td><td><input data-jarvis="edit" data-jarvis-display="edit"></td></tr></tbody></table>`
            const rows = [{ name: 'b', withinAccessScope: true }, { name: 'a', withinAccessScope: false }]
            rows.privConfig = { edit: 'editable' }
            const arr = jarvis.control('rows', rows)
            const view = () => Array.from(document.querySelectorAll('tbody tr')).map(tr =>
                tr.textContent.trim() + ':' + (tr.querySelector('input').style.display === 'none' ? 'hidden' : 'shown'))
            const out = [view()]
            arr.sort((x, y) => x.name.localeCompare(y.name))
            out.push(view())
            arr[0] = { name: 'c', withinAccessScope: true }
            out.push(view())
            return out
        })
        expect(result).toEqual([['b:shown', 'a:hidden'], ['a:hidden', 'b:shown'], ['c:shown', 'b:shown']])
    })
})

test.describe('large arrays and matrices', () => {
    test('push one at a time, sort, repeated div push and a 100x100 two-way matrix stay fast', async ({ page }) => {
        const ms = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<table><tbody><tr data-jarvis="rows" data-jarvis-bd>
                <td data-jarvis="id"></td><td><input data-jarvis="qty"></td></tr></tbody></table>
                <div><div data-jarvis="cards" data-jarvis-bd><input data-jarvis="qty"></div></div>
                <table data-jarvis="mx" data-jarvis-dynamic-array data-jarvis-bd></table>`
            const time = (fn) => { const t = performance.now(); fn(); return performance.now() - t }
            let arr = jarvis.control('rows', [])
            const push = time(() => { for (let i = 0; i < 4000; i++) arr.push({ id: i, qty: i }) })
            arr = jarvis.control('rows', Array.from({ length: 8000 }, (_, i) => ({ id: i, qty: i })))
            const sort = time(() => arr.sort((a, b) => b.id - a.id))
            const order = document.querySelector('tbody td').textContent
            const cards = jarvis.control('cards', [])
            const div = time(() => { for (let i = 0; i < 800; i++) cards.push({ qty: i }) })
            const values = Array.from({ length: 100 }, (_, i) => i)
            const matrix = time(() => jarvis.control('mx', { type: 'jarvisMatrix',
                rowElements: values.map(v => ({ value: 'r' + v, name: 'R' + v })),
                colElements: values.map(v => ({ value: 'c' + v, name: 'C' + v, type: 'integer' })),
                data: values.flatMap(r => values.map(c => ({ r: 'r' + r, c: 'c' + c, v: r * c }))) }))
            return { push, sort, div, matrix, order, cards: document.querySelectorAll('div > div[data-jarvis="cards"]').length,
                cells: document.querySelectorAll('table[data-jarvis="mx"] input').length }
        })
        expect([ms.order, ms.cards, ms.cells]).toEqual(['7999', 800, 10000])
        // Generous bounds (the review measured 847 ms, 5.5 s, 1.7 s and 3.1 s before the fix in Chromium)
        expect(ms.push).toBeLessThan(600)
        expect(ms.sort).toBeLessThan(2000)
        expect(ms.div).toBeLessThan(600)
        expect(ms.matrix).toBeLessThan(1500)
    })
})

test.describe('smaller binding fixes', () => {
    test('a select on a nested path reads its own property; a select given to control() binds the property it names', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="a"><select data-jarvis="address.country"
                data-jarvis-options="countries"></select></form><select data-jarvis="country" data-jarvis-options="countries"></select>`
            const countries = [{ value: 'IN', name: 'India' }, { value: 'ZA', name: 'South Africa' }]
            jarvis.control('a', { address: { address: '12 Main St', country: 'ZA' } }, { countries })
            const direct = { region: 'EU', country: 'ZA' }
            jarvis.control('country', direct, { countries })
            const shown = window.q('country').value
            window.change(window.q('country'), 'IN')
            return [window.q('address.country').value, shown, direct]
        })
        expect(result).toEqual(['ZA', 'ZA', { region: 'EU', country: 'IN' }])
    })

    test('an array\'s permissions given to control() reach its rows only', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<span id="out" data-jarvis-display="price">outside</span>
                <table><tbody><tr data-jarvis="rows"><td data-jarvis="price" data-jarvis-display="price"></td></tr></tbody></table>`
            const rows = [{ price: 1 }]
            rows.privConfig = { price: 'hidden' }
            jarvis.control('rows', rows)
            return [document.getElementById('out').style.display, document.querySelector('td').style.display]
        })
        expect(result).toEqual(['', 'none'])
    })

    test('select-input: only is="select-input"; text no option has is refused (no write, no callback)', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="f" data-jarvis-bd>
                <input id="si" is="select-input" data-jarvis="cust.name" data-jarvis-options="custs" data-jarvis-callback="cb">
                <input id="other" is="fancy-input" data-jarvis="code"></form>`
            let calls = 0
            const m = jarvis.control('f', { cust: { name: 'Acme', value: 1 }, code: 'A' },
                { custs: [{ name: 'Acme', value: 1 }, { name: 'Bolt', value: 2 }], cb: () => { calls += 1 } })
            const si = document.getElementById('si')
            calls = 0
            window.change(si, 'Unknown Co')
            const refused = [si.value, JSON.stringify(m.cust), calls]
            window.change(si, 'Bolt')
            window.change(document.getElementById('other'), 'B')
            return [refused, [JSON.stringify(m.cust), calls], m.code]
        })
        expect(result).toEqual([['Acme', '{"name":"Acme","value":1}', 0], ['{"name":"Bolt","value":2}', 1], 'B'])
    })

    test('data() keys of the application do not collide with the library\'s', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<table id="t"><tbody><tr data-jarvis="lines" data-jarvis-bd>
                <td data-jarvis="p"></td></tr></tbody></table>`
            const old = jarvis.control('lines', [{ p: 1 }])
            jarvis.data(document.getElementById('t'), 'data', { my: 'own value' })
            jarvis.data(document.getElementById('t'), 'masterData', 'mine')
            jarvis.control('lines', [{ p: 2 }])
            old.push({ p: 99 })
            const td = document.querySelector('td')
            return [window.texts('td'), jarvis.data(document.getElementById('t'), 'data'), jarvis.rowData(td).p,
                jarvis.data(td, 'dataJarvis').p, jarvis.rowIndex(td), jarvis.data(td, 'dataJarvisIndex')]
        })
        expect(result).toEqual([['2'], { my: 'own value' }, 2, 2, 0, 0])
    })

    test('a one-way form with a two-way row template: nested objects stay one-way whatever the key order', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="f"><input id="a" data-jarvis="a.name">
                <table><tbody><tr data-jarvis="lines" data-jarvis-bd><td data-jarvis="x"></td></tr></tbody></table>
                <input id="b" data-jarvis="b.name"></form>`
            const m = jarvis.control('f', { a: { name: 'A' }, lines: [{ x: 1 }], b: { name: 'B' } })
            m.a.name = 'A2'
            m.b.name = 'B2'
            m.lines[0].x = 5
            return [document.getElementById('a').value, document.getElementById('b').value, window.texts('td')]
        })
        expect(result).toEqual(['A', 'B', ['5']])
    })

    test('matrix: v = undefined leaves the cell blank, as drawing the matrix again does', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<table data-jarvis="mx" data-jarvis-dynamic-array data-jarvis-bd></table>`
            const m = jarvis.control('mx', { type: 'jarvisMatrix', rowElements: [{ value: 'r1', name: 'R1' }, { value: 'r2', name: 'R2' }],
                colElements: [{ value: 'c1', name: 'C1', type: 'integer' }, { value: 'c2', name: 'C2', type: 'integer' }],
                data: [{ r: 'r1', c: 'c1', v: 1 }, { r: 'r1', c: 'c2', v: 2 }, { r: 'r2', c: 'c1', v: 3 }] })
            const cells = () => Array.from(document.querySelectorAll('tbody tr')).map(tr =>
                Array.from(tr.cells).slice(1).map(td => td.querySelector('input')?.value ?? '-'))
            m.data[1].v = undefined
            const assigned = cells()
            m.data = m.data.slice()
            return [assigned, cells()]
        })
        expect(result).toEqual([[['1'], ['3']], [['1'], ['3']]])
    })

    test('frozen data binds one-way; a warning only when debugging', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<table><tbody><tr data-jarvis="lines" data-jarvis-bd>
                <td data-jarvis="p"></td></tr></tbody></table>`
            let warned = 0
            const originalWarn = console.warn
            console.warn = (...args) => { warned += 1; originalWarn(...args) }
            try {
                jarvis.control('lines', Object.freeze([Object.freeze({ p: 1 })]))
                const first = [window.texts('td'), warned]
                jarvis.startDebug()
                jarvis.control('lines', Object.freeze([{ p: 2 }]))
                jarvis.stopDebug()
                return [first, window.texts('td'), warned > 0]
            } finally {
                console.warn = originalWarn
            }
        })
        expect(result).toEqual([[['1'], 0], ['2'], true])
        expect(warnings.every(w => w.includes('frozen'))).toBe(true)
    })

    test('a callback key naming an inherited function is no callback', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="f"><input data-jarvis="name" data-jarvis-callback="toString">
                <input data-jarvis="code" data-jarvis-callback="constructor">
                <input data-jarvis="ref" data-jarvis-callback="__defineGetter__"></form>`
            jarvis.control('f', { name: 'A', code: 'B', ref: 'C' }, {})
            window.change(window.q('name'), 'x')
            return window.q('name').value
        })
        expect(result).toBe('x')
    })

    test('handleForm for the same button name in two forms runs the handler of the button\'s form', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="one"><button type="button" data-jarvis="save">1</button></form>
                <form data-jarvis="two"><button type="button" data-jarvis="save">2</button></form>`
            const ran = []
            jarvis.handleForm('save', 'click', 'one', () => ran.push('one'))
            jarvis.handleForm('save', 'click', 'two', () => ran.push('two'))
            for (const button of document.querySelectorAll('button')) {
                button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
            }
            return ran
        })
        expect(result).toEqual(['one', 'two'])
    })

    test('an img with no value shows an inline picture, or the one named by data-jarvis-noimage', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="f"><img data-jarvis="a" alt="">
                <img data-jarvis="b" alt="" data-jarvis-noimage="/img/none.svg"></form>`
            jarvis.control('f', { a: null, b: null })
            return [window.q('a').getAttribute('src').slice(0, 19), window.q('b').getAttribute('src')]
        })
        expect(result).toEqual(['data:image/svg+xml,', '/img/none.svg'])
    })

    test('hand-written radio groups are bound: checked by value, a click writes the value', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="f" data-jarvis-bd>
                <input type="radio" name="lvl" value="low" data-jarvis="level"><input type="radio" name="lvl" value="high" data-jarvis="level"></form>`
            const m = jarvis.control('f', { level: 'high' })
            const checked = () => Array.from(document.querySelectorAll('input')).map(r => r.checked)
            const out = [checked()]
            document.querySelector('input[value="low"]').click()
            out.push(m.level)
            m.level = 'high'
            out.push(checked())
            return out
        })
        expect(result).toEqual([[false, true], 'low', [false, true]])
    })
})

test.describe('components', () => {
    test('tag-input keeps focus on the next chip after a removal in a two-way form', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { registerTagInput } = await import('/components/tag-input.js')
            registerTagInput()
            document.getElementById('fixture').innerHTML = `<form data-jarvis="f" data-jarvis-bd><jarvis-tag-input data-jarvis="tags"></jarvis-tag-input></form>`
            const m = window.jarvis.control('f', { tags: ['a', 'b', 'c'] })
            const el = document.querySelector('jarvis-tag-input')
            el.shadowRoot.querySelector('button').click()
            const active = el.shadowRoot.activeElement
            return [m.tags, active ? active.getAttribute('aria-label') : 'none']
        })
        expect(result).toEqual([['b', 'c'], 'Remove b'])
    })

    test('number-input rounds half away from zero without float error, and reads very small numbers', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { registerNumberInput } = await import('/components/number-input.js')
            registerNumberInput()
            document.getElementById('fixture').innerHTML = `<jarvis-number-input data-decimals="2" data-locale="en-US"></jarvis-number-input>
                <jarvis-number-input data-locale="en-US"></jarvis-number-input>`
            const [two, free] = document.querySelectorAll('jarvis-number-input')
            return [...['1.005', '-1.005', '2.675', '-2.675', '0.0000001', '-0.001', '9.995'].map(t => two.parse(t)), free.parse('0.0000001')]
        })
        expect(result).toEqual([1.01, -1.01, 2.68, -2.68, 0, 0, 10, 0.0000001])
    })
})

test.describe('release()', () => {
    test('detaches a bound form: assignments, edits, callbacks and handlers stop; the element can be collected', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="r" data-jarvis-bd><input data-jarvis="name" data-jarvis-callback="cb">
                <table><tbody><tr data-jarvis="lines"><td data-jarvis="x"></td></tr></tbody></table>
                <button type="button" data-jarvis="go">go</button></form>`
            let calls = 0
            let clicks = 0
            const m = jarvis.control('r', { name: 'A', lines: [{ x: 1 }] }, { cb: () => { calls += 1 } })
            jarvis.handle('go', 'click', () => { clicks += 1 }, document.querySelector('form'))
            calls = 0
            const released = jarvis.release('r')
            m.name = 'B'
            m.lines.push({ x: 2 })
            m.lines[0].x = 9
            window.change(window.q('name'), 'typed')
            window.q('go').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
            const out = [released, window.q('name').value, m.name, window.texts('td'), calls, clicks]
            window.kept = m
            window.ref = new WeakRef(document.querySelector('form'))
            document.getElementById('fixture').replaceChildren()
            return out
        })
        // the rows the library made go and the row template is back as written (an empty td)
        expect(result).toEqual([1, 'typed', 'B', [''], 0, 0])
        // Best effort: the model is still alive, the released form is not held by it
        let collected = false
        for (let i = 0; i < 10 && !collected; i++) {
            await page.requestGC()
            collected = await page.evaluate(() => window.ref.deref() === undefined)
        }
        expect(collected).toBe(true)
    })
})
