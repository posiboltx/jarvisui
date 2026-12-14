// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Browser tests of the fixes made after the fourth review: row indexes read by callbacks while rows are drawn or
// inserted (a fuzz of every array change), which elements control(name) leaves to another control and which it binds
// as its own roots (with one warning per call), select options changed in place, release() of two forms, of a name
// bound to an array inside a form and of a tbody, outer controls bound after an inner array control, null assigned
// where a template was left in place, matrix push, Infinity timeouts and two forms bound again after one is removed.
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
        window.$ = (id) => document.getElementById(id)
        window.change = (el, value) => {
            if (value !== undefined) el.value = value
            el.dispatchEvent(new Event('change', { bubbles: true }))
        }
    })
})

test.afterEach(() => {
    expect(errors).toEqual([])
})

test.describe('row indexes read by callbacks', () => {
    // Four places an array is drawn: a table and a div template, each given to control itself (replaced by control
    // again) or bound in a form (replaced by an assignment). A row callback reads its row's index while it is bound.
    // After every change, every row's rowIndex is its position and its rowData the item there; every index a callback
    // read during that change is the row's position once the change is over.
    const kinds = [
        ['table, control(lines, array)', false, true],
        ['table in a form, model.lines = array', true, true],
        ['div repeat, control(lines, array)', false, false],
        ['div repeat in a form, model.lines = array', true, false],
    ]
    for (const [title, inForm, table] of kinds) {
        test(`fuzz: ${title}`, async ({ page }) => {
            const result = await page.evaluate(({ inForm, table }) => {
                const { jarvis, host } = window
                const template = table
                    ? '<table><tbody><tr class="s"><td>head</td></tr><tr class="r" data-jarvis="lines" data-jarvis-bd data-jarvis-callback="cb"><td data-jarvis="p"></td></tr><tr class="s"><td>foot</td></tr></tbody></table>'
                    : '<div><span class="s">head</span><div class="r" data-jarvis="lines" data-jarvis-bd data-jarvis-callback="cb"><label data-jarvis="p"></label></div><span class="s">foot</span></div>'
                host.innerHTML = inForm ? `<form data-jarvis="f" data-jarvis-bd>${template}</form>` : template
                // mulberry32, fixed seed
                let seed = 20261214
                const rnd = (n) => {
                    seed = (seed + 0x6D2B79F5) | 0
                    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
                    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
                    return (((t ^ (t >>> 14)) >>> 0) / 4294967296 * n) | 0
                }
                let made = 0
                const mk = () => ({ p: 'i' + (made++) })
                let step = 0
                const seen = []
                const cb = (row) => { seen.push([row, jarvis.rowIndex(row), jarvis.rowData(row)]) }
                let model
                let arr
                const replace = (items) => {
                    if (inForm) {
                        if (model === undefined) {
                            model = jarvis.control('f', { lines: items }, { cb })
                        } else {
                            model.lines = items
                        }
                        arr = model.lines
                    } else {
                        arr = jarvis.control('lines', items, { cb })
                    }
                }
                replace(Array.from({ length: 4 }, mk))
                const rows = () => Array.from(host.querySelectorAll('.r'))
                const bad = []
                let shifts = 0
                const steps = 1500
                let name
                // Every index a callback read during the last change is its row's position now
                const checkSeen = () => {
                    const now = rows()
                    for (const [row, index, item] of seen) {
                        if (row.isConnected && (now.indexOf(row) !== index || item !== arr[index])) {
                            bad.push({ step, name, callbackRead: index, position: now.indexOf(row) })
                            break
                        }
                    }
                    seen.length = 0
                }
                for (step = 0; step < steps && bad.length === 0; step++) {
                    seen.length = 0
                    const len = arr.length
                    let op = rnd(14)
                    if (len > 30 && op < 4) op = 1
                    if (op === 0) { name = 'push'; arr.push(mk(), ...(rnd(3) === 0 ? [mk()] : [])) }
                    else if (op === 1) { name = 'pop'; arr.pop() }
                    else if (op === 2) { name = 'shift'; arr.shift(); shifts++ }
                    else if (op === 3) { name = 'unshift'; arr.unshift(mk(), ...(rnd(3) === 0 ? [mk()] : [])); shifts++ }
                    else if (op === 4) {
                        name = 'splice'
                        arr.splice(rnd(len + 1), rnd(3), ...Array.from({ length: rnd(3) }, mk))
                        shifts++
                    }
                    else if (op === 5) { name = 'sort'; arr.sort((a, b) => (a.p < b.p ? 1 : -1) * (rnd(2) ? 1 : -1)) }
                    else if (op === 6) { name = 'reverse'; arr.reverse() }
                    else if (op === 7 && len > 0) { name = 'index'; arr[rnd(len)] = mk() }
                    else if (op === 8 && rnd(6) === 0) { name = 'replace'; replace(Array.from({ length: rnd(8) }, mk)) }
                    else if (op === 9) {
                        // A run of more than 64 shifts: unshift and pop, so the length stays the same
                        name = 'burst'
                        const n = 65 + rnd(40)
                        for (let k = 0; k < n && bad.length === 0; k++) { arr.unshift(mk()); checkSeen(); arr.pop() }
                        shifts += n
                    }
                    else if (op === 10 && len > 1) { name = 'middle'; arr.splice(1 + rnd(len - 1), 0, mk()); shifts++ }
                    else if (op === 11) { name = 'length'; arr.length = Math.max(0, len - rnd(3)) }
                    else { name = 'noop' }
                    const now = rows()
                    const got = now.map(r => jarvis.rowIndex(r))
                    const items = now.map(r => jarvis.rowData(r))
                    if (now.length !== arr.length || got.some((g, k) => g !== k) || items.some((it, k) => it !== arr[k])) {
                        bad.push({ step, name, got: got.join(','), length: arr.length })
                        break
                    }
                    checkSeen()
                }
                return { bad, steps: step, shifts, statics: host.querySelectorAll('.s').length }
            }, { inForm, table })
            expect(result.bad).toEqual([])
            expect(result.steps).toBe(1500)
            expect(result.shifts).toBeGreaterThan(1000)
            expect(result.statics).toBe(2)
        })
    }

    test('a callback reading its index while a replaced array is drawn (after pending shifts)', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = '<table><tbody><tr data-jarvis="lines" data-jarvis-bd data-jarvis-callback="cb"><td data-jarvis="p"></td></tr></tbody></table>'
            const seen = []
            const cb = (row) => { seen.push(jarvis.rowIndex(row)) }
            const arr = jarvis.control('lines', [{ p: 'a' }], { cb })
            arr.push({ p: 'b' })
            seen.length = 0
            jarvis.control('lines', [{ p: 'x' }, { p: 'y' }, { p: 'z' }], { cb })
            return seen
        })
        expect(result).toEqual([0, 1, 2])
    })

    test('a callback reading its index when the 65th shift is an insert', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = '<table><tbody><tr data-jarvis="lines" data-jarvis-bd data-jarvis-callback="cb"><td data-jarvis="p"></td></tr></tbody></table>'
            const cb = (row) => { row.dataset.no = jarvis.rowIndex(row) }
            const arr = jarvis.control('lines', [{ p: 'a' }, { p: 'b' }, { p: 'c' }], { cb })
            for (let i = 0; i < 32; i++) { arr.push({ p: 'x' }); arr.pop() }
            arr.unshift({ p: 'new' })
            return Array.from(host.querySelectorAll('tbody tr')).map(r => jarvis.rowIndex(r))
        })
        expect(result).toEqual([0, 1, 2, 3])
    })
})

test.describe('control(name) and the elements of another control', () => {
    const matrix = () => ({ type: 'jarvisMatrix', rowElements: [{ value: 1, name: 'R1' }], colElements: [{ value: 1, name: 'C1' }],
        data: [{ r: 1, c: 1, v: 5 }] })

    test('a matrix table inside a form bound first is bound by its own control', async ({ page }) => {
        const result = await page.evaluate((matrix) => {
            const { jarvis, host } = window
            host.innerHTML = '<form data-jarvis="page" data-jarvis-bd><input data-jarvis="name"><table data-jarvis="stock" data-jarvis-dynamic-array data-jarvis-bd></table></form>'
            jarvis.control('page', { name: 'N' })
            const mm = jarvis.control('stock', matrix)
            return { returned: mm !== undefined, cells: Array.from(host.querySelectorAll('table input')).map(i => i.value) }
        }, matrix())
        expect(result).toEqual({ returned: true, cells: ['5'] })
        expect(warnings).toEqual([])
    })

    test('an unmarked div of a form bound first, given an array, is repeated', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = '<form data-jarvis="page" data-jarvis-bd><input data-jarvis="name"><div class="chip" data-jarvis="chips" data-jarvis-callback="draw"></div></form>'
            const m = jarvis.control('page', { name: 'N' })
            const chips = jarvis.control('chips', [{ t: 'a' }, { t: 'b' }], { draw: (el) => { el.textContent = jarvis.rowData(el)?.t } })
            m.chips = 'outer'
            return { returned: Array.isArray(chips), shown: Array.from(host.querySelectorAll('.chip')).map(e => e.textContent) }
        })
        expect(result).toEqual({ returned: true, shown: ['a', 'b'] })
        expect(warnings).toEqual([])
    })

    test('a select whose options this call gives is bound by its own control, the outer form bound first', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = '<form data-jarvis="page" data-jarvis-bd><input data-jarvis="name"><select data-jarvis="country" data-jarvis-options="opts"></select></form>'
            const opts = [{ value: 1, name: 'One' }, { value: 2, name: 'Two' }]
            // The page object lacks `country` (see review5-fixes for a page that has it)
            jarvis.control('page', { name: 'N' }, { opts })
            const c = jarvis.control('country', { country: 2 }, { opts })
            return { returned: c !== undefined, value: host.querySelector('select').value }
        })
        expect(result).toEqual({ returned: true, value: '2' })
        expect(warnings).toEqual([])
    })

    test('a custom component of a form bound first is bound by its own control and left by the form', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = '<form data-jarvis="page" data-jarvis-bd><input data-jarvis="name"><test-picker data-jarvis="pick"></test-picker></form>'
            // The page object lacks `pick` until the assignment below (see review5-fixes for one that has it)
            const m = jarvis.control('page', { name: 'N' })
            const c = jarvis.control('pick', { other: 1 })
            m.pick = 'changed'
            return { returned: c !== undefined, shown: host.querySelector('test-picker').value ?? '' }
        })
        expect(result.returned).toBe(true)
        expect(result.shown).not.toBe('changed')
        expect(warnings).toEqual([])
    })

    test('a field whose form object has the property is still skipped, with one warning', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host, $, change } = window
            host.innerHTML = `<form data-jarvis="order" data-jarvis-bd><input id="oc" data-jarvis="customer"><input id="no" data-jarvis="no"></form>
                <form data-jarvis="customer" data-jarvis-bd><input id="cn" data-jarvis="name"></form>`
            const o = jarvis.control('order', { customer: 'ACME', no: 7 })
            jarvis.control('customer', { name: 'N' })
            o.customer = 'B'
            const shown = [$('oc').value, $('cn').value]
            change($('oc'), 'typed')
            return { shown, model: o.customer }
        })
        expect(result).toEqual({ shown: ['B', 'N'], model: 'typed' })
        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toContain(`control('customer') skips <input id="oc" data-jarvis="customer">: `)
    })

    test('a field whose form object lacks the property is bound as a root of the later control', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host, $ } = window
            host.innerHTML = `<form data-jarvis="order" data-jarvis-bd><input id="oc" data-jarvis="customer"><input id="no" data-jarvis="no"></form>`
            const o = jarvis.control('order', { no: 7 })
            const c = jarvis.control('customer', { customer: 'C' })
            o.customer = 'from order'
            return { returned: c !== undefined, shown: $('oc').value }
        })
        // The input, a root of control('customer'), shows that control's customer (not the order's)
        expect(result).toEqual({ returned: true, shown: 'C' })
        expect(warnings).toEqual([])
    })

    test('1,000 skipped row cells give one warning', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = '<table><tbody><tr data-jarvis="rows"><td data-jarvis="customer"></td></tr></tbody></table><form data-jarvis="customer" data-jarvis-bd><input id="n" data-jarvis="name"></form>'
            jarvis.control('rows', Array.from({ length: 1000 }, (_, i) => ({ customer: 'c' + i })))
            jarvis.control('customer', { name: 'N' })
            return document.getElementById('n').value
        })
        expect(result).toBe('N')
        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toContain('(and 999 more)')
    })

    test('the order form bound after control(customer) on its field: the field stays with that control, one warning', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host, $ } = window
            host.innerHTML = `<form data-jarvis="order" data-jarvis-bd><input id="oc" data-jarvis="customer"><input id="no" data-jarvis="no"></form>
                <form data-jarvis="customer" data-jarvis-bd><input id="cn" data-jarvis="name"></form>`
            jarvis.control('customer', { name: 'N' })
            const o = jarvis.control('order', { customer: 'ACME', no: 7 })
            o.customer = 'B'
            return [$('oc').value, $('no').value, $('cn').value]
        })
        expect(result).toEqual(['', '7', 'N'])
        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toContain(`control('order') does not bind <input id="oc" data-jarvis="customer">`)
    })

    test('an outer form bound after an inner array control leaves its rows linked to that array', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host, change } = window
            host.innerHTML = '<form data-jarvis="page" data-jarvis-bd><input data-jarvis="name"><table><tbody><tr data-jarvis="lines" data-jarvis-bd><td data-jarvis="p"></td><td><input data-jarvis="q"></td></tr></tbody></table></form>'
            const arr = jarvis.control('lines', [{ p: 'a', q: 1 }])
            jarvis.control('page', { name: 'N' })
            arr[0].p = 'changed'
            arr[0].q = 9
            const shown = [host.querySelector('tbody td').textContent, host.querySelector('tbody input').value]
            change(host.querySelector('tbody input'), '7')
            arr.push({ p: 'b', q: 2 })
            return { shown, model: arr[0].q, rows: host.querySelectorAll('tbody tr').length }
        })
        expect(result).toEqual({ shown: ['changed', '9'], model: '7', rows: 2 })
    })
})

test.describe('select options changed in place', () => {
    test('options replaced in place with the same length: a row bound again in place shows the new options', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = '<table><tbody><tr data-jarvis="lines" data-jarvis-bd><td><select data-jarvis="kind" data-jarvis-options="opts"></select></td></tr></tbody></table>'
            const opts = [{ value: 1, name: 'One' }, { value: 2, name: 'Two' }]
            const arr = jarvis.control('lines', [{ kind: 1 }, { kind: 2 }], { opts })
            jarvis.refreshOptions(opts, [{ value: 3, name: 'Three' }, { value: 4, name: 'Four' }])
            arr[0] = { kind: 3 }
            arr.reverse()
            const sels = Array.from(host.querySelectorAll('select'))
            const shown = sels.map(s => [Array.from(s.options).map(o => o.text).join('/'), s.value])
            sels[1].selectedIndex = 0
            sels[1].dispatchEvent(new Event('change', { bubbles: true }))
            return { shown, written: arr[1].kind }
        })
        expect(result).toEqual({ shown: [['Three/Four', ''], ['Three/Four', '3']], written: 3 })
    })

    test('an option entry renamed in place, then sort', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = '<table><tbody><tr data-jarvis="lines" data-jarvis-bd><td><select data-jarvis="kind" data-jarvis-options="opts"></select></td><td data-jarvis="n"></td></tr></tbody></table>'
            const opts = [{ value: 1, name: 'One' }, { value: 2, name: 'Two' }]
            const arr = jarvis.control('lines', [{ kind: 1, n: 'b' }, { kind: 2, n: 'a' }], { opts })
            opts[0].name = 'Uno'
            opts[1].value = '2'
            arr.sort((x, y) => x.n < y.n ? -1 : 1)
            const sels = Array.from(host.querySelectorAll('select'))
            sels[0].dispatchEvent(new Event('change', { bubbles: true }))
            return { texts: sels.map(s => Array.from(s.options).map(o => o.text).join('/')), written: typeof arr[0].kind }
        })
        expect(result).toEqual({ texts: ['Uno/Two', 'Uno/Two'], written: 'string' })
    })
})

test.describe('release()', () => {
    const twoForms = `
      <form id="f1" data-jarvis="f" data-jarvis-bd><input id="a" data-jarvis="a"><input id="n" data-jarvis="org.name">
        <table><tbody id="t1"><tr data-jarvis="lines"><td data-jarvis="p"></td></tr></tbody></table></form>
      <form id="f2" data-jarvis="f" data-jarvis-bd><input id="b" data-jarvis="b"><input id="c" data-jarvis="org.city">
        <table><tbody id="t2"><tr data-jarvis="items"><td data-jarvis="p"></td></tr></tbody></table></form>`
    for (const order of [['f1', 'f2'], ['f2', 'f1'], ['f']]) {
        test(`two forms of one control, release(${order.join(') then release(')}): both collected while the model lives`, async ({ page, browserName }) => {
            test.skip(browserName !== 'chromium', 'page.requestGC is Chromium-only')
            await page.evaluate(({ twoForms, order }) => {
                const { jarvis, host, $ } = window
                host.innerHTML = twoForms
                window.m = jarvis.control('f', { a: 1, b: 2, org: { name: 'N', city: 'C' }, lines: [{ p: 'l1' }], items: [{ p: 'i1' }] })
                const f1 = $('f1')
                const f2 = $('f2')
                window.refs = [new WeakRef(f1), new WeakRef(f2)]
                window.counts = order.map(name => jarvis.release(name === 'f' ? 'f' : $(name)))
                f1.remove()
                f2.remove()
            }, { twoForms, order })
            let alive = Infinity
            for (let i = 0; i < 12 && alive > 0; i++) {
                await page.requestGC()
                alive = await page.evaluate(() => window.refs.filter(r => r.deref() !== undefined).length)
            }
            expect(alive).toBe(0)
            expect(await page.evaluate(() => [window.m.a, window.m.lines.length])).toEqual([1, 1])
        })
    }

    test('release(lines) inside a form: a footer of the same table still follows the form', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host, $ } = window
            host.innerHTML = `<form data-jarvis="f" data-jarvis-bd><input id="a" data-jarvis="a">
               <table><tbody><tr data-jarvis="lines"><td data-jarvis="p"></td></tr></tbody>
               <tfoot><tr data-jarvis-unbound><td id="net" data-jarvis="totals.net"></td><td id="cnt" data-jarvis="count"></td></tr></tfoot></table></form>`
            const m = jarvis.control('f', { a: 1, count: 1, totals: { net: 5 }, lines: [{ p: 'x' }] })
            const released = jarvis.release('lines')
            m.count = 2
            m.totals = { net: 7 }
            m.lines = [{ p: 'y' }]
            return { released, footer: [$('cnt').textContent, $('net').textContent],
                rows: Array.from(host.querySelectorAll('tbody tr')).map(tr => tr.textContent) }
        })
        expect(result).toEqual({ released: 1, footer: ['2', '7'], rows: [''] })
    })

    test('release(lines) then control(lines) again: an assignment to the form reaches the footer', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host, $ } = window
            host.innerHTML = `<form data-jarvis="f" data-jarvis-bd><input id="a" data-jarvis="a">
               <table><tbody><tr data-jarvis="lines" data-jarvis-bd><td data-jarvis="p"></td></tr></tbody>
               <tfoot><tr data-jarvis-unbound><td id="net" data-jarvis="totals.net"></td></tr></tfoot></table></form>`
            const m = jarvis.control('f', { a: 1, totals: { net: 5 } })
            jarvis.control('lines', [{ p: 'x' }])
            jarvis.release('lines')
            const arr = jarvis.control('lines', [{ p: 'y' }])
            m.totals = { net: 7 }
            arr.push({ p: 'z' })
            return { net: $('net').textContent, rows: Array.from(host.querySelectorAll('tbody tr')).map(tr => tr.textContent) }
        })
        expect(result).toEqual({ net: '7', rows: ['y', 'z'] })
    })

    test('release(tbody) of a table drawn by a form: the array no longer changes the page', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host, $ } = window
            host.innerHTML = '<form data-jarvis="f" data-jarvis-bd><input id="a" data-jarvis="a"><table><tbody id="tb"><tr data-jarvis="lines"><td data-jarvis="p"></td></tr></tbody></table></form>'
            const m = jarvis.control('f', { a: 1, lines: [{ p: 'x' }] })
            const released = jarvis.release($('tb'))
            const rows = () => Array.from($('tb').children).map(r => r.textContent)
            const afterRelease = rows()
            m.lines[0].p = 'x2'
            m.lines.push({ p: 'pushed' })
            const afterPush = rows()
            m.lines = [{ p: 'new' }]
            m.a = 2
            return { released, afterRelease, afterPush, afterAssign: rows(), a: $('a').value }
        })
        expect(result).toEqual({ released: 1, afterRelease: [''], afterPush: [''], afterAssign: [''], a: '2' })
    })

    test('release(tbody) of control(lines, array): push changes nothing, also after the tbody is reset', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host, $ } = window
            const tpl = '<tr data-jarvis="lines" data-jarvis-bd><td data-jarvis="p"></td></tr>'
            host.innerHTML = `<table><tbody id="tb">${tpl}</tbody></table>`
            const arr = jarvis.control('lines', [{ p: 'x' }])
            jarvis.release($('tb'))
            const rows = () => Array.from($('tb').children).map(r => r.textContent)
            arr.push({ p: 'pushed' })
            const afterPush = rows()
            $('tb').innerHTML = tpl
            arr.push({ p: 'pushed2' })
            return { afterPush, afterReset: rows() }
        })
        expect(result).toEqual({ afterPush: [''], afterReset: [''] })
    })
})

test.describe('two forms bound again after one is removed', () => {
    for (const released of [true, false]) {
        test(`the rows of the other form are drawn once${released ? ' (first form released)' : ''}`, async ({ page }) => {
            const result = await page.evaluate((released) => {
                const { jarvis, host, $ } = window
                host.innerHTML = `
                  <form id="f1" data-jarvis="f" data-jarvis-bd><input id="a" data-jarvis="a"></form>
                  <form id="f2" data-jarvis="f" data-jarvis-bd><input id="b" data-jarvis="b">
                    <table><tbody id="t2"><tr data-jarvis="items"><td data-jarvis="p"></td></tr></tbody></table></form>`
                const m = jarvis.control('f', { a: 1, b: 2, items: [{ p: 'i1' }, { p: 'i2' }] })
                if (released) jarvis.release($('f1'))
                $('f1').remove()
                jarvis.control('f', m)
                const rows = () => Array.from($('t2').children).map(tr => tr.textContent)
                const out = { rows: rows() }
                m.items.push({ p: 'i3' })
                out.pushed = rows()
                m.items = null
                out.nulled = rows()
                return out
            }, released)
            expect(result).toEqual({ rows: ['i1', 'i2'], pushed: ['i1', 'i2', 'i3'], nulled: [] })
        })
    }
})

test.describe('null where a template was left in place', () => {
    test('model.lines = null takes out a row template and a marked div template, as [] then null does', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            const html = () => host.querySelector('tbody').innerHTML.replace(/\s+/g, ' ')
            host.innerHTML = `<form data-jarvis="f" data-jarvis-bd><input data-jarvis="a"><table><tbody><tr data-jarvis="lines"><td><input required data-jarvis="p"></td></tr></tbody></table>
                <div class="r" data-jarvis="tags" data-jarvis-bd><input data-jarvis="t"></div></form>`
            const m = jarvis.control('f', { a: 1 })
            const first = [html().startsWith('<tr'), document.querySelectorAll('.r').length]
            m.lines = null
            m.tags = undefined
            const nulled = [html(), document.querySelectorAll('.r').length, host.querySelectorAll('[required]').length]
            m.lines = [{ p: 'x' }]
            m.tags = [{ t: 'y' }]
            return { first, nulled, drawn: [host.querySelectorAll('tbody tr').length, document.querySelectorAll('.r').length] }
        })
        expect(result).toEqual({ first: [true, 1], nulled: ['<!--jarvis rows-->', 0, 0], drawn: [1, 1] })
    })
})

test.describe('smaller items', () => {
    test('matrix push(a, b), b bringing a new row: one callback per cell', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = '<table data-jarvis="mx" data-jarvis-dynamic-array data-jarvis-bd data-jarvis-callback="cb"></table>'
            const calls = []
            const cb = (el) => { if (el.tagName === 'TD') calls.push(el) }
            const m = jarvis.control('mx', { type: 'jarvisMatrix', rowElements: [1, 2, 3].map(v => ({ value: v, name: 'R' + v })),
                colElements: [{ value: 1, name: 'C1' }, { value: 2, name: 'C2' }], data: [{ r: 1, c: 1, v: 1 }, { r: 2, c: 2, v: 2 }] }, { cb })
            calls.length = 0
            m.data.push({ r: 1, c: 2, v: 7 }, { r: 3, c: 1, v: 8 })
            const values = calls.map(td => td.querySelector('input')?.value)
            return { unique: new Set(calls).size === calls.length, values: values.sort() }
        })
        expect(result).toEqual({ unique: true, values: ['1', '2', '7', '8'] })
    })

    test('Infinity: setRequestTimeout(Infinity) and command.timeout Infinity mean no timeout', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            window.harness.register()
            const accepted = (() => { try { jarvis.setRequestTimeout(Infinity); return true } catch (e) { return e.name } })()
            jarvis.setTransport(() => new Promise(resolve => setTimeout(() => resolve('late'), 120)))
            const byDefault = await jarvis.fetch({ url: '/slow', inputJson: true }, {})
            jarvis.setRequestTimeout(30)
            const byCommand = await jarvis.fetch({ url: '/slow', inputJson: true, timeout: Infinity }, {})
            const nan = (() => { try { jarvis.setRequestTimeout(NaN); return 'accepted' } catch (e) { return e.name } })()
            jarvis.setRequestTimeout(null)
            return [accepted, byDefault, byCommand, nan, window.harness.calls.error.length]
        })
        expect(result).toEqual([true, 'late', 'late', 'TypeError', 0])
    })
})
