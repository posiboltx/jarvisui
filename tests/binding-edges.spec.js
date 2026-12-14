// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Browser tests of binding edge cases: a radio group bound again; a radio given a value no option has; two-way matrix
// tables; templates under an object that is null or missing at the first bind; a bound object replaced by a Date or a
// class instance; typed values written back by selects and radios; control() without its options argument.
import { test, expect } from '@playwright/test'

// Every page error and console error of a test, checked at its end
let errors
test.beforeEach(async ({ page }) => {
    errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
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
        // Each radio of the page: [value, name, checked, label text]
        window.radios = (root = document) => Array.from(root.querySelectorAll('input[type=radio]'))
            .map(r => [r.value, r.name, r.checked, r.nextElementSibling ? r.nextElementSibling.textContent : null])
    })
})

test.afterEach(() => {
    expect(errors).toEqual([])
})

const kinds = [{ value: 'A', name: 'Alpha' }, { value: 'B', name: 'Beta' }, { value: 'C', name: 'Gamma' }]

test.describe('radio group bound again', () => {
    test('a replaced nested object: one radio per option, same order and name, callbacks once', async ({ page }) => {
        const result = await page.evaluate((kinds) => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="rf" data-jarvis-bd>
                <span id="before"></span>
                <div data-jarvis="org.kindRepeat"><input type="radio" name="kind" data-jarvis="org.kind"
                     data-jarvis-options="kinds" data-jarvis-repeat="org.kindRepeat" data-jarvis-callback="cb"></div>
                <span id="after"></span></form>`
            const calls = []
            const model = jarvis.control('rf', { org: { kind: 'B' } }, { kinds, cb: (el) => calls.push(el.value) })
            const out = { first: window.radios(), callsAtBind: calls.splice(0) }
            model.org = { kind: 'C' }
            out.replaced = window.radios()
            out.callsAtReplace = calls.splice(0)
            model.org = { kind: 'A' }
            out.again = [window.radios(), calls.splice(0)]
            // The radios stay between the static elements
            const form = document.querySelector('[data-jarvis="rf"]')
            out.order = Array.from(form.children).map(el => el.id || el.getAttribute('data-jarvis'))
            // Still two-way: a click writes back once, an assignment checks
            document.querySelectorAll('input[type=radio]')[1].click()
            out.clicked = [model.org.kind, calls.splice(0)]
            model.org.kind = 'C'
            out.assigned = [window.radios().map(r => r[2]), calls.splice(0)]
            return out
        }, kinds)
        const group = (checked) => kinds.map((k, i) => [k.value, 'kind0', i === checked, k.name])
        expect(result.first).toEqual(group(1))
        expect(result.callsAtBind).toEqual(['A', 'B', 'C'])
        expect(result.replaced).toEqual(group(2))
        expect(result.callsAtReplace).toEqual(['A', 'B', 'C'])
        expect(result.again).toEqual([group(0), ['A', 'B', 'C']])
        expect(result.order).toEqual(['before', 'org.kindRepeat', 'org.kindRepeat', 'org.kindRepeat', 'after'])
        expect(result.clicked).toEqual(['B', ['B']])
        expect(result.assigned).toEqual([[false, false, true], ['C']])
    })

    test('control() called again on the same element, and a row of a bound table bound again', async ({ page }) => {
        const result = await page.evaluate((kinds) => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="rc" data-jarvis-bd>
                <div data-jarvis="kindRepeat"><input type="radio" name="kind" data-jarvis="kind"
                     data-jarvis-options="kinds" data-jarvis-repeat="kindRepeat" data-jarvis-callback="cb"></div>
                <table><tbody><tr data-jarvis="lines"><td><div data-jarvis="pickRepeat"><input type="radio" name="pick"
                     data-jarvis="pick" data-jarvis-options="kinds" data-jarvis-repeat="pickRepeat"></div></td></tr></tbody></table></form>`
            const calls = []
            const options = { kinds, cb: (el) => calls.push(el.value) }
            jarvis.control('rc', { kind: 'A', lines: [] }, options)
            calls.length = 0
            const model = jarvis.control('rc', { kind: 'C', lines: [{ pick: 'A' }, { pick: 'B' }] }, options)
            const top = () => window.radios(document.querySelector('form')).filter(r => r[1].startsWith('kind'))
            const rows = () => Array.from(document.querySelectorAll('tbody > tr')).map(tr => window.radios(tr))
            const out = { top: top(), callsAgain: calls.splice(0), rows: rows() }
            model.lines[1] = { pick: 'C' }
            out.rowRebound = rows()
            // a third control() with fewer options, then with none, then with all again
            jarvis.control('rc', { kind: 'B', lines: [] }, { kinds: kinds.slice(0, 2), cb: options.cb })
            out.fewer = top()
            jarvis.control('rc', { kind: 'B', lines: [] }, { kinds: [], cb: options.cb })
            out.none = top()
            jarvis.control('rc', { kind: 'B', lines: [] }, options)
            out.all = top()
            return out
        }, kinds)
        const group = (name, checked, list = kinds) => list.map((k, i) => [k.value, name, i === checked, k.name])
        expect(result.top).toEqual(group('kind0', 2))
        expect(result.callsAgain).toEqual(['A', 'B', 'C'])
        expect(result.rows).toEqual([group('pick0', 0), group('pick1', 1)])
        expect(result.rowRebound).toEqual([group('pick0', 0), group('pick1', 2)])
        expect(result.fewer).toEqual(group('kind0', 1, kinds.slice(0, 2)))
        expect(result.none).toEqual([])
        expect(result.all).toEqual(group('kind0', 1))
    })
})

test.describe('radio given a value no option has', () => {
    test('an unknown value, null and undefined uncheck the group and write nothing back; clearing unchecks', async ({ page }) => {
        const result = await page.evaluate((kinds) => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="ru" data-jarvis-bd>
                <div data-jarvis="kindRepeat"><input type="radio" name="kind" data-jarvis="kind"
                     data-jarvis-options="kinds" data-jarvis-repeat="kindRepeat" data-jarvis-callback="cb"></div>
                <div data-jarvis="org.levelRepeat"><input type="radio" name="level" data-jarvis="org.level"
                     data-jarvis-options="kinds" data-jarvis-repeat="org.levelRepeat"></div></form>`
            const calls = []
            const data = { kind: 'Z', org: { level: 'B' } }
            const model = jarvis.control('ru', data, { kinds, cb: (el) => calls.push(el.value) })
            const checked = (name) => Array.from(document.querySelectorAll(`input[name^=${name}]`)).map(r => r.checked)
            const out = { atBind: checked('kind') }
            model.kind = 'B'
            out.known = checked('kind')
            calls.length = 0
            model.kind = 'Z'
            out.unknown = [checked('kind'), model.kind, calls.splice(0)]
            model.kind = 'C'
            model.kind = null
            out.nullValue = [checked('kind'), model.kind]
            model.kind = 'A'
            model.kind = undefined
            out.undefinedValue = [checked('kind'), model.kind, data.kind]
            // clearing the object that holds a group unchecks it
            out.levelBefore = checked('level')
            model.org = null
            out.levelCleared = checked('level')
            return out
        }, kinds)
        expect(result.atBind).toEqual([false, false, false])
        expect(result.known).toEqual([false, true, false])
        expect(result.unknown).toEqual([[false, false, false], 'Z', ['A']])
        expect(result.nullValue).toEqual([[false, false, false], null])
        expect(result.undefinedValue).toEqual([[false, false, false], undefined, undefined])
        expect(result.levelBefore).toEqual([false, true, false])
        expect(result.levelCleared).toEqual([false, false, false])
    })
})

test.describe('two-way matrix', () => {
    const matrix = () => ({
        type: 'jarvisMatrix',
        rowElements: [{ value: 'r1', name: 'Row 1' }, { value: 'r2', name: 'Row 2' }],
        colElements: [{ value: 'c1', name: 'Qty', type: 'integer' }, { value: 'c2', name: 'Note' }],
        data: [{ r: 'r1', c: 'c1', v: 1 }, { r: 'r1', c: 'c2', v: 'a' }, { r: 'r2', c: 'c1', v: 2 }, { r: 'r2', c: 'c2', v: 'b' }],
    })

    test('v assignment, item, data, rowElements and colElements replaced, array methods, callbacks', async ({ page }) => {
        const result = await page.evaluate((source) => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML =
                '<table data-jarvis="mx" data-jarvis-dynamic-array data-jarvis-bd data-jarvis-callback="cb"></table>'
            const calls = []
            const raw = source
            const m = jarvis.control('mx', raw, { cb: (el) => calls.push(el.tagName.toLowerCase()) })
            const table = document.querySelector('[data-jarvis="mx"]')
            const cells = () => Array.from(table.querySelectorAll('tbody tr')).map(tr => Array.from(tr.children)
                .map(td => td.querySelector('input') ? td.querySelector('input').value : td.textContent))
            const heads = () => Array.from(table.querySelectorAll('thead th')).map(th => th.textContent)
            const out = { first: cells(), callsAtBind: calls.splice(0) }
            const firstInput = table.querySelector('tbody input')
            m.data[0].v = 7
            m.data[1].v = 'x'
            m.data[2].v = 'not a number'
            out.assigned = [cells(), calls.splice(0), m.data.map(d => d.v), table.querySelector('tbody input') === firstInput]
            // the raw object's data and items are the observable ones
            raw.data[3].v = 'raw'
            out.raw = [cells()[1][2], calls.splice(0)]
            // a user edit runs the callback once and is not redrawn
            firstInput.value = ' 9 '
            firstInput.dispatchEvent(new Event('change'))
            out.edited = [firstInput.value, m.data[0].v, calls.splice(0)]
            // a refused edit restores the assigned value
            m.data[0].v = 5
            firstInput.value = '1e3'
            firstInput.dispatchEvent(new Event('change'))
            out.refused = [firstInput.value, m.data[0].v]
            calls.length = 0
            const oldItem = m.data[0]
            m.data[0] = { r: 'r1', c: 'c1', v: 11 }
            out.itemReplaced = [cells(), calls.splice(0)]
            oldItem.v = 99
            out.oldItem = [cells()[0][1], calls.length]
            m.data[0].v = 12
            out.newItem = [cells()[0][1], calls.splice(0)]
            m.data = [{ r: 'r2', c: 'c2', v: 'only' }]
            out.dataReplaced = [heads(), cells(), calls.splice(0)]
            m.data.push({ r: 'r1', c: 'c2', v: 'pushed' })
            out.pushed = cells()
            m.rowElements = [{ value: 'r1', name: 'First' }, { value: 'r2', name: 'Second' }]
            m.colElements = [{ value: 'c2', name: 'Remark' }]
            out.elementsReplaced = [heads(), cells()]
            m.data.length = 0
            out.emptied = cells()
            return out
        }, matrix())
        expect(result.first).toEqual([['Row 1', '1', 'a'], ['Row 2', '2', 'b']])
        expect(result.callsAtBind).toEqual(['td', 'td', 'tr', 'td', 'td', 'tr'])
        expect(result.assigned).toEqual([[['Row 1', '7', 'x'], ['Row 2', 'not a number', 'b']], ['td', 'td', 'td'],
            [7, 'x', 'not a number', 'b'], true])
        expect(result.raw).toEqual(['raw', ['td']])
        expect(result.edited).toEqual([' 9 ', 9, ['td']])
        expect(result.refused).toEqual(['5', 5])
        expect(result.itemReplaced).toEqual([[['Row 1', '11', 'x'], ['Row 2', 'not a number', 'raw']],
            ['td', 'td', 'tr', 'td', 'td', 'tr']])
        expect(result.oldItem).toEqual(['11', 0])
        expect(result.newItem).toEqual(['12', ['td']])
        expect(result.dataReplaced).toEqual([['', 'Note'], [['Row 2', 'only']], ['td', 'tr']])
        expect(result.pushed).toEqual([['Row 2', 'only'], ['Row 1', 'pushed']])
        expect(result.elementsReplaced).toEqual([['', 'Remark'], [['Second', 'only'], ['First', 'pushed']]])
        expect(result.emptied).toEqual([])
    })

    test('read-only matrix; a matrix inside a two-way control, replaced and set to null; one-way unchanged', async ({ page }) => {
        const result = await page.evaluate((source) => {
            const { jarvis } = window
            const copy = () => JSON.parse(JSON.stringify(source))
            document.getElementById('fixture').innerHTML = `
                <table data-jarvis="ro" data-jarvis-dynamic-array data-jarvis-ro data-jarvis-bd data-jarvis-callback="cb"></table>
                <form data-jarvis="mf" data-jarvis-bd><input type="text" data-jarvis="name">
                  <table data-jarvis="stock" data-jarvis-dynamic-array></table></form>
                <table data-jarvis="ow" data-jarvis-dynamic-array></table>`
            const calls = []
            const texts = (name) => Array.from(document.querySelectorAll(`[data-jarvis="${name}"] tbody tr`))
                .map(tr => Array.from(tr.children).map(td => td.querySelector('input') ? td.querySelector('input').value : td.textContent))
            const ro = jarvis.control('ro', copy(), { cb: (el) => calls.push(el.tagName.toLowerCase()) })
            calls.length = 0
            ro.data[1].v = 'z'
            ro.data[2].v = null
            const out = { ro: [texts('ro'), calls.splice(0)] }
            const model = jarvis.control('mf', { name: 'n', stock: copy() })
            out.nestedFirst = texts('stock')
            model.stock.data[0].v = 5
            out.nestedAssigned = texts('stock')
            const old = model.stock
            const next = copy()
            next.data[0].v = 100
            model.stock = next
            out.nestedReplaced = texts('stock')
            old.data[0].v = 'stale'
            out.oldMatrix = texts('stock')[0][1]
            model.stock.data[3].v = 'new'
            out.newMatrix = texts('stock')[1][2]
            model.stock = null
            out.nestedNull = [texts('stock'), document.querySelector('[data-jarvis="stock"]').children.length]
            model.stock = copy()
            out.nestedAgain = texts('stock')
            // one-way: an assignment does not change the table (as before)
            const plain = copy()
            jarvis.control('ow', plain)
            plain.data[0].v = 42
            out.oneWay = texts('ow')[0][1]
            return out
        }, matrix())
        expect(result.ro).toEqual([[['Row 1', '1', 'z'], ['Row 2', '', 'b']], ['td', 'td']])
        expect(result.nestedFirst).toEqual([['Row 1', '1', 'a'], ['Row 2', '2', 'b']])
        expect(result.nestedAssigned).toEqual([['Row 1', '5', 'a'], ['Row 2', '2', 'b']])
        expect(result.nestedReplaced).toEqual([['Row 1', '100', 'a'], ['Row 2', '2', 'b']])
        expect(result.oldMatrix).toBe('100')
        expect(result.newMatrix).toBe('new')
        expect(result.nestedNull).toEqual([[], 0])
        expect(result.nestedAgain).toEqual([['Row 1', '1', 'a'], ['Row 2', '2', 'b']])
        expect(result.oneWay).toBe('1')
    })
})

test.describe('templates under an object null or missing at the first bind', () => {
    const markup = `<form data-jarvis="tn" data-jarvis-bd>
        <input type="text" data-jarvis="order.no">
        <table id="lines"><tbody><tr data-jarvis="order.lines" data-jarvis-template data-jarvis-callback="cb"><td data-jarvis="name">template</td></tr>
          <tr class="static"><td>total</td></tr></tbody></table>
        <div id="tags"><div data-jarvis="order.tags" data-jarvis-template data-jarvis-callback="cb"><div data-jarvis="label">template</div></div></div>
        <div data-jarvis="order.box"><span data-jarvis="order.title">wrapper</span></div>
        <table id="head"><tbody><tr data-jarvis="order.head"><td data-jarvis="order.ref">head</td></tr></tbody></table>
        <div data-jarvis="order.levelRepeat"><input type="radio" name="level" data-jarvis="order.level"
             data-jarvis-options="levels" data-jarvis-repeat="order.levelRepeat"></div></form>`

    for (const label of ['null', 'undefined', 'missing']) {
        test(`order ${label}: tr and div templates hidden, drawn when an order is assigned`, async ({ page }) => {
            const result = await page.evaluate(({ markup, label }) => {
                const { jarvis } = window
                document.getElementById('fixture').innerHTML = markup
                const data = { null: { order: null }, undefined: { order: undefined }, missing: {} }[label]
                let calls = 0
                const model = jarvis.control('tn', data, { cb: () => { calls += 1 }, levels: [{ value: 1, name: 'One' }] })
                const rows = () => Array.from(document.querySelectorAll('#lines tbody > tr'))
                    .filter(tr => tr.style.display !== 'none').map(tr => tr.textContent.trim())
                const tags = () => Array.from(document.querySelectorAll('#tags > div'))
                    .filter(d => d.style.display !== 'none').map(d => d.textContent.trim())
                const wrapper = () => [document.querySelector('[data-jarvis="order.box"]').style.display,
                    Array.from(document.querySelectorAll('#head tr')).map(tr => tr.style.display + tr.textContent)]
                const out = { first: [rows(), tags(), wrapper(), document.querySelectorAll('input[type=radio]').length, calls] }
                model.order = { no: '1', lines: [{ name: 'a' }, { name: 'b' }], tags: [{ label: 't' }] }
                out.assigned = [rows(), tags(), calls]
                model.order.lines.push({ name: 'c' })
                model.order.tags[0].label = 'T'
                out.watched = [rows(), tags()]
                return out
            }, { markup, label })
            // the wrapper div (fields by full path) and the radio group's repeated element are not templates; the
            // wrapper row stays shown, and its field under the missing order (order.ref) keeps its markup text at the
            // first bind
            // order missing (not null or undefined): the templates under it are left in the page as written, untouched,
            // until an array is assigned there
            expect(result.first).toEqual(label === 'missing'
                ? [['template', 'total'], ['template'], ['', ['head']], 1, 0]
                : [['total'], [], ['', ['head']], 1, 0])
            expect(result.assigned).toEqual([['a', 'b', 'total'], ['t'], 3])
            expect(result.watched).toEqual([['a', 'b', 'c', 'total'], ['T']])
        })
    }

    test('a missing array under an existing object; an order replaced by one without lines', async ({ page }) => {
        const result = await page.evaluate((markup) => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = markup + `<table id="top"><tbody>
                <tr data-jarvis="items"><td data-jarvis="name">top template</td></tr></tbody></table>`
            const model = jarvis.control('tn', { order: { no: '1' } }, { cb: () => {} })
            const rows = () => Array.from(document.querySelectorAll('#lines tbody > tr'))
                .filter(tr => tr.style.display !== 'none').map(tr => tr.textContent.trim())
            const tags = () => Array.from(document.querySelectorAll('#tags > div'))
                .filter(d => d.style.display !== 'none').map(d => d.textContent.trim())
            const out = { first: [rows(), tags()] }
            model.order.lines = [{ name: 'a' }]
            model.order.tags = [{ label: 'x' }]
            out.assigned = [rows(), tags()]
            const oldLines = model.order.lines
            model.order = { no: '2' }
            out.replaced = [rows(), tags()]
            oldLines.push({ name: 'stale' })
            out.oldLines = rows()
            model.order.lines = [{ name: 'b' }]
            out.again = rows()
            // a top-level property missing from the object is not visited: its template stays as in the markup
            out.topLevel = document.querySelector('#top tbody > tr').textContent.trim()
            return out
        }, markup)
        // lines and tags missing from the order: their templates stay in the page as written until an array is
        // assigned; once drawn, an order without them clears their rows, as null does
        expect(result.first).toEqual([['template', 'total'], ['template']])
        expect(result.assigned).toEqual([['a', 'total'], ['x']])
        expect(result.replaced).toEqual([['total'], []])
        expect(result.oldLines).toEqual(['total'])
        expect(result.again).toEqual(['b', 'total'])
        expect(result.topLevel).toBe('top template')
    })

    test('a row item with its nested object null: the template under it is drawn when the object is assigned', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="tr" data-jarvis-bd><table id="outer"><tbody>
                <tr data-jarvis="lines"><td data-jarvis="name"></td><td><table class="inner"><tbody>
                  <tr data-jarvis="product.variants" data-jarvis-template><td data-jarvis="code">template</td></tr></tbody></table></td></tr>
                </tbody></table></form>`
            const model = jarvis.control('tr', { lines: [{ name: 'a', product: null }, { name: 'b', product: { variants: [{ code: 'v1' }] } }] })
            const inner = () => Array.from(document.querySelectorAll('#outer > tbody > tr')).map(tr =>
                Array.from(tr.querySelectorAll('.inner tbody > tr')).filter(r => r.style.display !== 'none').map(r => r.textContent.trim()))
            const out = { first: inner() }
            model.lines[0].product = { variants: [{ code: 'v2' }, { code: 'v3' }] }
            out.assigned = inner()
            return out
        })
        expect(result.first).toEqual([[], ['v1']])
        expect(result.assigned).toEqual([['v2', 'v3'], ['v1']])
    })
})

test.describe('a bound object replaced by a value that is not a plain object', () => {
    test('a Date, a class instance or a primitive clears and detaches the old fields; a plain object binds again', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q, change } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="dp" data-jarvis-bd>
                <input type="text" data-jarvis="org.name">
                <table><tbody><tr data-jarvis="org.lines"><td data-jarvis="name"></td></tr></tbody></table>
                <input type="text" data-jarvis="when">
                <test-picker data-jarvis="range"></test-picker></form>`
            class Org { constructor() { this.name = 'instance' } }
            const model = jarvis.control('dp', { org: { name: 'o', lines: [{ name: 'l1' }] }, when: 'w', range: { a: 1 } })
            const rows = () => Array.from(document.querySelectorAll('tbody > tr')).map(tr => tr.textContent.trim())
            const view = () => [q('org.name').value, rows()]
            const out = { first: view() }
            const cases = [['date', () => new Date(2026, 0, 2)], ['instance', () => new Org()], ['map', () => new Map()],
                ['number', () => 5], ['string', () => 'text']]
            out.cases = {}
            for (const [name, make] of cases) {
                model.org = { name: 'o', lines: [{ name: 'l1' }] }
                const old = model.org
                model.org = make()
                const cleared = view()
                old.name = 'stale'
                old.lines.push({ name: 'stale' })
                change(q('org.name'), 'typed')
                out.cases[name] = [cleared, view(), old.name]
            }
            model.org = { name: 'back', lines: [{ name: 'l2' }] }
            out.back = view()
            // a property bound to a single element shows the value, as before
            const date = new Date(2026, 0, 2)
            model.when = date
            out.when = q('when').value === String(date)
            // a custom component takes it through render
            model.range = date
            out.range = q('range').value === date
            return out
        })
        expect(result.first).toEqual(['o', ['l1']])
        for (const name of ['date', 'instance', 'map', 'number', 'string']) {
            expect(result.cases[name], name).toEqual([['', []], ['typed', []], 'stale'])
        }
        expect(result.back).toEqual(['back', ['l2']])
        expect(result.when).toBe(true)
        expect(result.range).toBe(true)
    })
})

test.describe('typed values written back', () => {
    test('a select writes the option value with its type; string options and hand-added options give strings', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q, change } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="ts" data-jarvis-bd>
                <select data-jarvis="qty" data-jarvis-options="numbers"></select>
                <select data-jarvis="code" data-jarvis-options="codes" data-jarvis-value="id" data-jarvis-name="label"></select>
                <select data-jarvis="flag" data-jarvis-options="flags"></select>
                <select data-jarvis="status" data-jarvis-options="statuses"></select>
                <table><tbody><tr data-jarvis="lines"><td><select data-jarvis="uom" data-jarvis-options="uoms"></select></td></tr></tbody></table>
                </form>
                <form data-jarvis="one"><select data-jarvis="qty" data-jarvis-options="numbers"></select></form>`
            const options = {
                numbers: [{ value: 1, name: 'one' }, { value: 2, name: 'two' }],
                codes: [{ id: 10, label: 'ten' }, { id: 20, label: 'twenty' }],
                flags: [{ value: true, name: 'yes' }, { value: false, name: 'no' }, { value: null, name: 'none' }],
                statuses: [{ value: 'A', name: 'Active' }, { value: '2', name: 'Two as text' }],
            }
            const model = jarvis.control('ts', {
                qty: 1, code: 10, flag: true, status: 'A', lines: [{ uom: 3, uoms: [{ value: 3, name: 'kg' }, { value: 4, name: 'g' }] }],
            }, options)
            change(q('qty'), '2')
            change(q('code'), '20')
            change(q('flag'), 'false')
            change(q('status'), '2')
            const rowSelect = document.querySelector('tbody [data-jarvis="uom"]')
            change(rowSelect, '4')
            const out = { written: [model.qty, model.code, model.flag, model.status, model.lines[0].uom] }
            q('flag').selectedIndex = 2
            change(q('flag'))
            out.nullOption = model.flag
            // an option added to the select by hand has no option value: its string is written
            const extra = document.createElement('option')
            extra.value = '7'
            q('qty').append(extra)
            change(q('qty'), '7')
            out.handAdded = model.qty
            // no option selected
            q('qty').selectedIndex = -1
            change(q('qty'))
            out.none = model.qty
            // one-way select
            const plain = { qty: 1 }
            jarvis.control('one', plain, options)
            change(q('qty', document.querySelector('[data-jarvis="one"]')), '2')
            out.oneWay = plain.qty
            return out
        })
        expect(result.written).toEqual([2, 20, false, '2', 4])
        expect(result.nullOption).toBe(null)
        expect(result.handAdded).toBe('7')
        expect(result.none).toBe('')
        expect(result.oneWay).toBe(2)
    })

    test('a radio writes the option value with its type; string options give strings; a string value checks a number option', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="tr" data-jarvis-bd>
                <div data-jarvis="nRepeat"><input type="radio" name="n" data-jarvis="n" data-jarvis-options="numbers" data-jarvis-repeat="nRepeat"></div>
                <div data-jarvis="sRepeat"><input type="radio" name="s" data-jarvis="s" data-jarvis-options="strings" data-jarvis-repeat="sRepeat"></div>
                </form>
                <form data-jarvis="ow"><div data-jarvis="oRepeat"><input type="radio" name="o" data-jarvis="o"
                     data-jarvis-options="numbers" data-jarvis-repeat="oRepeat"></div></form>`
            const options = { numbers: [{ value: 1, name: 'one' }, { value: 2, name: 'two' }], strings: [{ value: '1', name: 'one' }, { value: '2', name: 'two' }] }
            const model = jarvis.control('tr', { n: '1', s: '1' }, options)
            const group = (name) => Array.from(document.querySelectorAll(`input[name^=${name}]`))
            const out = { stringChecksNumber: group('n').map(r => r.checked) }
            group('n')[1].click()
            group('s')[1].click()
            out.written = [model.n, model.s]
            model.n = '1'
            out.assignedString = group('n').map(r => r.checked)
            const plain = { o: 1 }
            jarvis.control('ow', plain, options)
            group('o')[1].click()
            out.oneWay = plain.o
            return out
        })
        expect(result.stringChecksNumber).toEqual([true, false])
        expect(result.written).toEqual([2, '2'])
        expect(result.assignedString).toEqual([true, false])
        expect(result.oneWay).toBe(2)
    })
})

test.describe('control() without options', () => {
    test('radios, selects, mappers, callbacks, select-input, buttons, matrix: nothing throws', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q } = window
            const markup = `<form data-jarvis="no" data-jarvis-bd>
                <div data-jarvis="kindRepeat"><input type="radio" name="kind" data-jarvis="kind"
                     data-jarvis-options="kinds" data-jarvis-repeat="kindRepeat" data-jarvis-callback="cb"></div>
                <select data-jarvis="status" data-jarvis-options="statuses" data-jarvis-callback="cb"></select>
                <input type="text" data-jarvis="name" data-jarvis-callback="cb">
                <input is="select-input" type="text" data-jarvis="pick.name" data-jarvis-options="statuses">
                <button type="button" data-jarvis="go" data-jarvis-options="actions">Go</button>
                <table><tbody><tr><td data-jarvis="state" data-jarvis-mapper="states"></td></tr></tbody></table>
                <table><tbody><tr data-jarvis="lines" data-jarvis-callback="cb"><td data-jarvis="state" data-jarvis-mapper="states"></td>
                  <td><select data-jarvis="uom" data-jarvis-options="uoms"></select></td></tr></tbody></table>
                <table data-jarvis="matrix" data-jarvis-dynamic-array data-jarvis-callback="cb"></table></form>`
            const data = () => ({
                kind: 'A', status: 'A', name: 'n', pick: { name: 'x', value: 'A' }, go: 'g', state: 'S',
                lines: [{ state: 'T', uom: 1, uoms: [{ value: 1, name: 'kg' }] }],
                matrix: { type: 'jarvisMatrix', rowElements: [{ value: 'r', name: 'R' }], colElements: [{ value: 'c', name: 'C' }],
                    data: [{ r: 'r', c: 'c', v: 1 }] },
            })
            const out = {}
            for (const [label, options] of [['undefined', undefined], ['null', null], ['empty', {}]]) {
                document.getElementById('fixture').innerHTML = markup
                const model = jarvis.control('no', data(), options)
                model.name = 'm'
                model.lines.push({ state: 'U', uom: 1, uoms: [] })
                model.lines[0].state = 'V'
                model.matrix.data[0].v = 2
                model.kind = 'B'
                jarvis.sanitizeCustomElements('[data-jarvis="no"]', model, options)
                out[label] = [
                    document.querySelectorAll('input[type=radio]').length,
                    q('status').options.length,
                    Array.from(document.querySelectorAll('td[data-jarvis="state"]')).map(td => td.textContent),
                    document.querySelector('tbody [data-jarvis="uom"]').options.length,
                    document.querySelector('[data-jarvis="matrix"] tbody input').value,
                    q('name').value,
                ]
            }
            // a mapper outside table rows maps with the control's options
            document.getElementById('fixture').innerHTML = `<form data-jarvis="mp"><table><tbody><tr><td data-jarvis="state"
                data-jarvis-mapper="states"></td></tr></tbody></table></form>`
            jarvis.control('mp', { state: 'S' }, { states: [{ from: 'S', to: 'Started' }] })
            out.topMapper = q('state').textContent
            return out
        })
        // As if the keys were absent: the radio template stays as it is, the selects have no options, nothing maps
        const expected = [1, 0, ['S', 'V', 'U'], 1, '2', 'm']
        expect(result.undefined).toEqual(expected)
        expect(result.null).toEqual(expected)
        expect(result.empty).toEqual(expected)
        expect(result.topMapper).toBe('Started')
    })
})
