// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Browser tests of two-way binding below the top level: nested objects (a.b.c paths), replacing a bound array or a
// nested object, arrays inside nested objects, null / undefined / primitive items of a bound array, the matrix input
// rules for integer and number cells, and a repeated div redraw that keeps unrelated siblings.
import { test, expect } from '@playwright/test'

// Every page error and console error of a test, checked at its end
let errors
test.beforeEach(async ({ page }) => {
    errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
    await page.goto('/tests/harness.html')
    await page.waitForFunction(() => window.harness !== undefined)
})

test.afterEach(() => {
    expect(errors).toEqual([])
})

test.describe('nested objects', () => {
    test('fields two levels deep are two-way, and a nested change runs the field callback', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="nf" data-jarvis-bd>
                <input type="text" data-jarvis="org.name">
                <input type="text" data-jarvis="org.addr.city" data-jarvis-callback="cb">
                <label data-jarvis="org.addr.zip"></label></form>`
            const calls = []
            const data = { org: { name: 'a', addr: { city: 'Doha', zip: '1' } } }
            const model = jarvis.control('nf', data, { cb: (el) => calls.push(el.value) })
            const q = (s) => document.querySelector(`[data-jarvis="${s}"]`)
            const out = { first: [q('org.name').value, q('org.addr.city').value, q('org.addr.zip').textContent] }
            const callsAtBind = calls.length
            model.org.name = 'b'
            model.org.addr.city = 'Dubai'
            model.org.addr.zip = '2'
            out.afterSet = [q('org.name').value, q('org.addr.city').value, q('org.addr.zip').textContent]
            out.callbackOnSet = calls.slice(callsAtBind)
            // page to object, two levels deep
            const city = q('org.addr.city')
            city.value = 'Riyadh'
            city.dispatchEvent(new Event('change', { bubbles: true }))
            out.written = model.org.addr.city
            out.rawWritten = data.org.addr.city
            // one proxy per object; the same object through every path
            out.sameProxy = model.org === model.org && model.org.addr === model.org.addr
            out.json = JSON.stringify(model)
            return out
        })
        expect(result.first).toEqual(['a', 'Doha', '1'])
        expect(result.afterSet).toEqual(['b', 'Dubai', '2'])
        expect(result.callbackOnSet).toEqual(['Dubai'])
        expect(result.written).toBe('Riyadh')
        expect(result.rawWritten).toBe('Riyadh')
        expect(result.sameProxy).toBe(true)
        expect(JSON.parse(result.json)).toEqual({ org: { name: 'b', addr: { city: 'Riyadh', zip: '2' } } })
    })

    test('replacing a nested object binds its fields; the old object is no longer bound', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="nf" data-jarvis-bd>
                <input type="text" data-jarvis="org.name">
                <input type="text" data-jarvis="org.addr.city"></form>`
            const model = jarvis.control('nf', { org: { name: 'a', addr: { city: 'Doha' } } })
            const q = (s) => document.querySelector(`[data-jarvis="${s}"]`)
            const oldOrg = model.org
            const oldAddr = model.org.addr
            model.org = { name: 'n', addr: { city: 'Muscat' } }
            const out = { replaced: [q('org.name').value, q('org.addr.city').value] }
            model.org.addr.city = 'Sohar'
            model.org.name = 'm'
            out.afterSet = [q('org.name').value, q('org.addr.city').value]
            oldOrg.name = 'stale'
            oldAddr.city = 'stale'
            out.afterOld = [q('org.name').value, q('org.addr.city').value]
            model.org.addr = { city: 'Nizwa' }
            out.afterAddr = q('org.addr.city').value
            model.org.addr.city = 'Sur'
            out.afterAddrSet = q('org.addr.city').value
            const input = q('org.name')
            input.value = 'typed'
            input.dispatchEvent(new Event('change', { bubbles: true }))
            out.written = model.org.name
            return out
        })
        expect(result.replaced).toEqual(['n', 'Muscat'])
        expect(result.afterSet).toEqual(['m', 'Sohar'])
        expect(result.afterOld).toEqual(['m', 'Sohar'])
        expect(result.afterAddr).toBe('Nizwa')
        expect(result.afterAddrSet).toBe('Sur')
        expect(result.written).toBe('typed')
    })
})

test.describe('replacing a bound array', () => {
    test('table rows: the new array is drawn and watched; the old one no longer changes the page', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="rf" data-jarvis-bd>
                <table><thead><tr class="static"><td>first</td></tr></thead><tbody>
                  <tr data-jarvis="lines" data-jarvis-callback="cb"><td data-jarvis="name"></td></tr>
                </tbody><tfoot><tr class="static"><td>last</td></tr></tfoot></table></form>`
            const rowCalls = []
            const model = jarvis.control('rf', { lines: [{ name: 'a' }, { name: 'b' }] }, { cb: (tr) => rowCalls.push(tr) })
            const rows = () => Array.from(document.querySelectorAll('table tr'))
                .map(tr => tr.classList.contains('static') ? tr.textContent.trim() : tr.querySelector('[data-jarvis="name"]').textContent)
            const oldLines = model.lines
            const out = { first: rows() }
            const callsBefore = rowCalls.length
            model.lines = [{ name: 'x' }, { name: 'y' }, { name: 'z' }]
            out.replaced = rows()
            out.callbacks = rowCalls.length - callsBefore
            out.watched = model.lines.push !== Array.prototype.push
            out.push = model.lines.push({ name: 'w' })
            out.afterPush = rows()
            model.lines.splice(0, 1)
            model.lines[0].name = 'Y'
            out.afterSplice = rows()
            out.indexes = Array.from(document.querySelectorAll('tbody > tr:not(.static)')).map(tr => jarvis.rowIndex(tr))
            out.agrees = Array.from(document.querySelectorAll('tbody > tr:not(.static)'))
                .every((tr, i) => jarvis.rowData(tr) === model.lines[i])
            oldLines.push({ name: 'old' })
            oldLines[0].name = 'old0'
            out.afterOld = rows()
            model.lines = []
            out.empty = rows()
            model.lines = [{ name: 'again' }]
            out.again = rows()
            model.lines.length = 0
            out.cleared = rows()
            return out
        })
        expect(result.first).toEqual(['first', 'a', 'b', 'last'])
        expect(result.replaced).toEqual(['first', 'x', 'y', 'z', 'last'])
        expect(result.callbacks).toBe(3)
        expect(result.watched).toBe(true)
        expect(result.push).toBe(4)
        expect(result.afterPush).toEqual(['first', 'x', 'y', 'z', 'w', 'last'])
        expect(result.afterSplice).toEqual(['first', 'Y', 'z', 'w', 'last'])
        expect(result.indexes).toEqual([0, 1, 2])
        expect(result.agrees).toBe(true)
        expect(result.afterOld).toEqual(['first', 'Y', 'z', 'w', 'last'])
        expect(result.empty).toEqual(['first', 'last'])
        expect(result.again).toEqual(['first', 'again', 'last'])
        expect(result.cleared).toEqual(['first', 'last'])
    })

    test('repeated div: the new array is drawn and watched', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="rd" data-jarvis-bd>
                <div id="cards"><div data-jarvis="items"><div data-jarvis="label"></div></div></div></form>`
            const model = jarvis.control('rd', { items: [{ label: 'a' }] })
            const shown = () => Array.from(document.querySelectorAll('#cards > div'))
                .filter(el => el.style.display !== 'none').map(el => el.querySelector('[data-jarvis="label"]').textContent)
            const oldItems = model.items
            model.items = [{ label: 'x' }, { label: 'y' }]
            const out = { replaced: shown() }
            model.items.push({ label: 'z' })
            model.items.reverse()
            out.afterMethods = shown()
            model.items[0].label = 'Z'
            out.afterField = shown()
            oldItems.push({ label: 'old' })
            out.afterOld = shown()
            out.watched = model.items.splice !== Array.prototype.splice
            return out
        })
        expect(result.replaced).toEqual(['x', 'y'])
        expect(result.afterMethods).toEqual(['z', 'y', 'x'])
        expect(result.afterField).toEqual(['Z', 'y', 'x'])
        expect(result.afterOld).toEqual(['Z', 'y', 'x'])
        expect(result.watched).toBe(true)
    })

    test('control called again on the same two-way element draws the new array in place of the old rows', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="rc" data-jarvis-bd>
                <table><tbody><tr data-jarvis="lines"><td data-jarvis="name"></td></tr></tbody></table></form>`
            jarvis.control('rc', { lines: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] })
            const model = jarvis.control('rc', { lines: [{ name: 'x' }] })
            model.lines.push({ name: 'y' })
            return Array.from(document.querySelectorAll('tbody > tr')).map(tr => tr.textContent.trim())
        })
        expect(result).toEqual(['x', 'y'])
    })
})

test.describe('arrays inside nested objects', () => {
    test('order.lines on table rows and on a repeated div take the native methods and assignments', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="of" data-jarvis-bd>
                <table><tbody><tr data-jarvis="order.lines"><td data-jarvis="name"></td>
                  <td><input type="text" data-jarvis="qty"></td></tr></tbody></table>
                <div id="tags"><div data-jarvis="order.tags"><div data-jarvis="label"></div></div></div></form>`
            const model = jarvis.control('of', { order: { no: 1, lines: [{ name: 'a', qty: 1 }], tags: [{ label: 't1' }] } })
            const rows = () => Array.from(document.querySelectorAll('tbody > tr')).map(tr => tr.querySelector('td').textContent)
            const tags = () => Array.from(document.querySelectorAll('#tags > div'))
                .filter(el => el.style.display !== 'none').map(el => el.textContent.trim())
            const lines = model.order.lines
            const out = { watched: lines.push !== Array.prototype.push && model.order.tags.push !== Array.prototype.push }
            out.push = lines.push({ name: 'b', qty: 2 }, { name: 'c', qty: 3 })
            lines.splice(1, 1)
            lines.unshift({ name: 'z', qty: 0 })
            out.afterMethods = rows()
            lines[1] = { name: 'A', qty: 9 }
            lines[lines.length] = { name: 'end', qty: 4 }
            lines[0].name = 'Z'
            out.afterAssign = rows()
            out.indexes = Array.from(document.querySelectorAll('tbody > tr')).map(tr => jarvis.rowIndex(tr))
            const input = document.querySelectorAll('tbody input')[1]
            input.value = '11'
            input.dispatchEvent(new Event('change', { bubbles: true }))
            out.written = lines[1].qty
            lines.length = 1
            out.afterLength = rows()
            model.order.tags.push({ label: 't2' })
            model.order.tags.shift()
            out.tags = tags()
            // the nested object replaced as a whole: its arrays are drawn again and watched
            model.order = { no: 2, lines: [{ name: 'n1', qty: 1 }, { name: 'n2', qty: 2 }], tags: [] }
            out.afterReplace = { rows: rows(), tags: tags() }
            model.order.lines.pop()
            model.order.tags.push({ label: 'new' })
            out.afterReplaceMethods = { rows: rows(), tags: tags() }
            lines.push({ name: 'old', qty: 0 })
            out.afterOld = rows()
            return out
        })
        expect(result.watched).toBe(true)
        expect(result.push).toBe(3)
        expect(result.afterMethods).toEqual(['z', 'a', 'c'])
        expect(result.afterAssign).toEqual(['Z', 'A', 'c', 'end'])
        expect(result.indexes).toEqual([0, 1, 2, 3])
        expect(result.written).toBe('11')
        expect(result.afterLength).toEqual(['Z'])
        expect(result.tags).toEqual(['t2'])
        expect(result.afterReplace).toEqual({ rows: ['n1', 'n2'], tags: [] })
        expect(result.afterReplaceMethods).toEqual({ rows: ['n1'], tags: ['new'] })
        expect(result.afterOld).toEqual(['n1'])
    })
})

test.describe('null, undefined and primitive items', () => {
    test('table rows stay one per item; such a row has empty fields; nothing throws', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="pf" data-jarvis-bd>
                <table><tbody><tr data-jarvis="lines" data-jarvis-callback="cb"><td data-jarvis="name"></td>
                  <td><input type="text" data-jarvis="qty"></td></tr></tbody></table></form>`
            let callbacks = 0
            const model = jarvis.control('pf', { lines: [{ name: 'a', qty: 1 }, null, undefined, 5, 'text'] },
                { cb: () => { callbacks += 1 } })
            const trs = () => Array.from(document.querySelectorAll('tbody > tr'))
            const view = () => trs().map(tr => [tr.querySelector('td').textContent, tr.querySelector('input').value])
            const out = { first: view(), callbacks }
            out.rowData = trs().map(tr => jarvis.rowData(tr))
            out.rowIndex = trs().map(tr => jarvis.rowIndex(tr))
            const lines = model.lines
            lines.push(null, { name: 'b', qty: 2 })
            lines.splice(1, 1)
            lines[0] = null
            lines[1] = { name: 'c', qty: 3 }
            out.afterChanges = view()
            out.count = [trs().length, lines.length]
            out.agrees = trs().every((tr, i) => jarvis.rowData(tr) === lines[i])
            lines.reverse()
            out.afterReverse = view()
            out.indexes = trs().map(tr => jarvis.rowIndex(tr))
            return out
        })
        expect(result.first).toEqual([['a', '1'], ['', ''], ['', ''], ['', ''], ['', '']])
        expect(result.callbacks).toBe(5)
        expect(result.rowData).toEqual([{ name: 'a', qty: 1 }, null, undefined, 5, 'text'])
        expect(result.rowIndex).toEqual([0, 1, 2, 3, 4])
        expect(result.afterChanges).toEqual([['', ''], ['c', '3'], ['', ''], ['', ''], ['', ''], ['b', '2']])
        expect(result.count).toEqual([6, 6])
        expect(result.agrees).toBe(true)
        expect(result.afterReverse).toEqual([['b', '2'], ['', ''], ['', ''], ['', ''], ['c', '3'], ['', '']])
        expect(result.indexes).toEqual([0, 1, 2, 3, 4, 5])
    })

    test('a repeated div shows one repeat per item, empty for such items', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="pd" data-jarvis-bd>
                <div id="cards"><div data-jarvis="items"><div data-jarvis="label"></div></div></div></form>`
            const model = jarvis.control('pd', { items: [null, { label: 'a' }, 0, undefined] })
            const shown = () => Array.from(document.querySelectorAll('#cards > div'))
                .filter(el => el.style.display !== 'none').map(el => el.querySelector('[data-jarvis="label"]').textContent)
            const out = { first: shown() }
            model.items.push(null)
            model.items[0] = { label: 'b' }
            out.after = shown()
            return out
        })
        expect(result.first).toEqual(['', 'a', '', ''])
        expect(result.after).toEqual(['b', 'a', '', '', ''])
    })
})

test.describe('matrix input rules', () => {
    // Each string is typed into a text input of the column's type; accepted values go to v, refused ones leave it
    const integerCases = {
        accepted: [['7', 7], ['-3', -3], ['+4', 4], [' 12 ', 12], ['007', 7], ['', null], ['  ', null]],
        refused: ['1e-3', '1e3', '2.5', '1.', '.5', '0x10', '0b1', 'Infinity', '-Infinity', 'NaN', '1,000', 'abc',
            '-', '+', '--1', '1 2', '١٢'],
    }
    const numberCases = {
        accepted: [['2.25', 2.25], ['-0.5', -0.5], ['+3', 3], ['.5', 0.5], ['1.', 1], ['10', 10], [' 4.5 ', 4.5],
            ['007.50', 7.5], ['', null]],
        refused: ['1e-3', '1E5', '2.5e1', '0x10', '0o7', 'Infinity', '-Infinity', 'NaN', '1.2.3', '.', '-', '+.',
            'abc', '1,5', '1 000', '−1'],
    }

    for (const [type, cases] of [['integer', integerCases], ['number', numberCases]]) {
        test(`${type} cells accept and refuse`, async ({ page }) => {
            const result = await page.evaluate(({ type, cases }) => {
                const { jarvis, harness } = window
                harness.mount('fx-matrix')
                const matrix = {
                    type: 'jarvisMatrix',
                    rowElements: [{ value: 'r', name: 'R' }],
                    colElements: [{ value: 'c', name: 'C', type }],
                    data: [{ r: 'r', c: 'c', v: 1 }],
                }
                jarvis.control('matrix', matrix, {})
                const input = document.querySelector('[data-jarvis="matrix"] tbody input')
                // A text input, so that the browser keeps every string as typed (a type="number" input would
                // clear some of them before the library sees them)
                input.type = 'text'
                const change = (value) => { input.value = value; input.dispatchEvent(new Event('change')) }
                const accepted = cases.accepted.map(([text]) => {
                    change('1')
                    change(text)
                    return matrix.data[0].v
                })
                const refused = cases.refused.map((text) => {
                    change('1')
                    change(text)
                    return [matrix.data[0].v, input.value]
                })
                return { accepted, refused }
            }, { type, cases })
            expect(result.accepted).toEqual(cases.accepted.map(([, v]) => v))
            expect(result.refused).toEqual(cases.refused.map(() => [1, '1']))
        })
    }

    test('a number cell (type="number" input) refuses exponent notation', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            harness.mount('fx-matrix')
            const matrix = {
                type: 'jarvisMatrix', rowElements: [{ value: 'r', name: 'R' }],
                colElements: [{ value: 'c', name: 'C', type: 'number' }], data: [{ r: 'r', c: 'c', v: 2 }],
            }
            jarvis.control('matrix', matrix, {})
            const input = document.querySelector('[data-jarvis="matrix"] tbody input')
            input.value = '1e-3'
            input.dispatchEvent(new Event('change'))
            return { type: input.type, v: matrix.data[0].v, shown: input.value }
        })
        expect(result).toEqual({ type: 'number', v: 2, shown: '2' })
    })
})

test.describe('repeated div redraw', () => {
    test('only the repeats the library made are removed; static siblings and another group stay', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="sd" data-jarvis-bd>
                <div id="box">
                  <div class="static" id="head">head</div>
                  <div data-jarvis="a"><div data-jarvis="label"></div></div>
                  <div class="static" id="middle">middle</div>
                  <div data-jarvis="b"><div data-jarvis="label"></div></div>
                  <p class="static">para</p>
                  <div class="static" id="tail">tail</div>
                </div></form>`
            const model = jarvis.control('sd', { a: [{ label: 'a1' }, { label: 'a2' }], b: [{ label: 'b1' }] })
            const shown = () => Array.from(document.querySelectorAll('#box > *'))
                .filter(el => el.style.display !== 'none').map(el => el.textContent.trim())
            const head = document.getElementById('head')
            const out = { first: shown() }
            model.a.push({ label: 'a3' })
            model.a.shift()
            out.afterA = shown()
            model.b.length = 0
            model.b[0] = { label: 'B' }
            out.afterB = shown()
            model.a = [{ label: 'x' }]
            out.afterReplace = shown()
            out.sameStatic = document.getElementById('head') === head
            return out
        })
        expect(result.first).toEqual(['head', 'a1', 'a2', 'middle', 'b1', 'para', 'tail'])
        expect(result.afterA).toEqual(['head', 'a2', 'a3', 'middle', 'b1', 'para', 'tail'])
        expect(result.afterB).toEqual(['head', 'a2', 'a3', 'middle', 'B', 'para', 'tail'])
        expect(result.afterReplace).toEqual(['head', 'x', 'middle', 'B', 'para', 'tail'])
        expect(result.sameStatic).toBe(true)
    })
})
