// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Browser tests of the fixes made after the fifth review: which elements control(name) binds, by a rule over every
// element with that name (fields of other controls are skipped when anything else has the name; when nothing else
// does, a field whose control's object has the property is skipped and the others are taken over), arrays drawn only
// in row and div templates, the rows of an array control kept through sort, reverse, fill and copyWithin and through
// a form bound again, row callbacks that change their own array while rows are drawn or inserted (fuzz), rows
// numbered by their place after the application removes one, and the cost of null assignments where no template was
// left in place.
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

const ORDER = '<form data-jarvis="order" data-jarvis-bd><input id="oc" data-jarvis="customer"><input id="no" data-jarvis="no"></form>'
    + '<div data-jarvis="customer" data-jarvis-bd><input id="pn" data-jarvis="name"></div>'

test.describe('control(name): the set of elements with that name', () => {
    test('another element has the name: a field of an order without the property stays with the order', async ({ page }) => {
        const result = await page.evaluate((markup) => {
            const { jarvis, host, $, change } = window
            host.innerHTML = markup
            const order = jarvis.control('order', {})
            jarvis.control('customer', { name: 'N' })
            const out = { panel: $('pn').value }
            change($('oc'), 'typed')
            out.typed = order.customer
            order.customer = 'ASSIGNED'
            out.shown = $('oc').value
            return out
        }, ORDER)
        expect(result).toEqual({ panel: 'N', typed: 'typed', shown: 'ASSIGNED' })
        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toContain(`control('customer') skips <input id="oc" data-jarvis="customer">`)
    })

    test('an order loaded later by Object.assign shows its customer in its own field', async ({ page }) => {
        const result = await page.evaluate((markup) => {
            const { jarvis, host, $ } = window
            host.innerHTML = markup
            const order = jarvis.control('order', { no: null })
            jarvis.control('customer', { name: 'N' })
            Object.assign(order, { no: 7, customer: 'ACME' })
            return [$('oc').value, $('no').value, $('pn').value]
        }, ORDER)
        expect(result).toEqual(['ACME', '7', 'N'])
        expect(warnings).toHaveLength(1)
    })

    test('sparse rows: cells of items without the property stay with their rows', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = '<table><tbody><tr data-jarvis="lines" data-jarvis-bd><td data-jarvis="name"></td><td><input data-jarvis="customer"></td></tr></tbody></table>'
                + '<div data-jarvis="customer" data-jarvis-bd><input id="pn" data-jarvis="name"></div>'
            const arr = jarvis.control('lines', [{ name: 'b', customer: 'C1' }, { name: 'a' }, { name: 'c', customer: null }])
            jarvis.control('customer', { name: 'PANEL' })
            arr[1].customer = 'C2'
            arr.reverse()
            const cells = () => Array.from(host.querySelectorAll('tbody tr')).map(r => r.querySelector('td').textContent + ':' + r.querySelector('input').value).join(' ')
            return { cells: cells(), panel: document.getElementById('pn').value }
        })
        expect(result).toEqual({ cells: 'c: a:C2 b:C1', panel: 'PANEL' })
        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toContain('(and 2 more)')
    })

    test('a select sharing the options object of a panel control stays with the order', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host, $, change } = window
            host.innerHTML = '<form data-jarvis="order" data-jarvis-bd><select id="sel" data-jarvis="country" data-jarvis-options="countries"></select></form>'
                + '<div data-jarvis="country" data-jarvis-bd><input id="cn" data-jarvis="name"></div>'
            const options = { countries: [{ value: 1, name: 'One' }, { value: 2, name: 'Two' }] }
            const order = jarvis.control('order', { country: 2 }, options)
            jarvis.control('country', { name: 'Detail' }, options)
            const out = { sel: $('sel').value, panel: $('cn').value }
            order.country = 1
            out.afterAssign = $('sel').value
            change($('sel'), '2')
            out.picked = order.country
            return out
        })
        expect(result).toEqual({ sel: '2', panel: 'Detail', afterAssign: '1', picked: 2 })
        expect(warnings).toHaveLength(1)
    })

    test('a custom component of the order stays with the order', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host, $ } = window
            host.innerHTML = '<form data-jarvis="order" data-jarvis-bd><test-picker id="tp" data-jarvis="customer"></test-picker></form>'
                + '<div data-jarvis="customer" data-jarvis-bd><input id="pn" data-jarvis="name"></div>'
            const order = jarvis.control('order', { customer: 'ACME' })
            jarvis.control('customer', { name: 'N' })
            order.customer = 'ASSIGNED'
            const shown = $('tp').textContent
            $('tp').commit('picked')
            return { shown, panel: $('pn').value, picked: order.customer }
        })
        expect(result).toEqual({ shown: 'ASSIGNED', panel: 'N', picked: 'picked' })
        expect(warnings).toHaveLength(1)
    })

    test('only fields have the name: a select whose form has the property is skipped, with no error', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = '<form data-jarvis="page" data-jarvis-bd><select data-jarvis="country" data-jarvis-options="opts"></select></form>'
            const opts = [{ value: 1, name: 'One' }, { value: 2, name: 'Two' }]
            const m = jarvis.control('page', { country: 1 }, { opts })
            const c = jarvis.control('country', { country: 2 }, { opts })
            m.country = 2
            return { returned: c !== undefined, value: host.querySelector('select').value }
        })
        expect(result).toEqual({ returned: false, value: '2' })
        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toContain(`control('country') skips <select data-jarvis="country">`)
    })

    test('only fields have the name: a matrix whose form has the property is skipped', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = '<form data-jarvis="page" data-jarvis-bd><table data-jarvis="stock" data-jarvis-dynamic-array data-jarvis-bd></table></form>'
            const mx = (v) => ({ type: 'jarvisMatrix', rowElements: [{ value: 1, name: 'R1' }], colElements: [{ value: 1, name: 'C1' }], data: [{ r: 1, c: 1, v }] })
            const m = jarvis.control('page', { stock: mx(5) })
            const inner = jarvis.control('stock', mx(7))
            m.stock.data[0].v = 6
            return { returned: inner !== undefined, cell: host.querySelector('table input').value }
        })
        expect(result).toEqual({ returned: false, cell: '6' })
        expect(warnings).toHaveLength(1)
    })

    test('only fields have the name: a field whose form lacks the property is taken over cleanly', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host, $, change } = window
            host.innerHTML = '<form data-jarvis="order" data-jarvis-bd><input id="oc" data-jarvis="customer"><input id="no" data-jarvis="no"></form>'
            const order = jarvis.control('order', { no: 7 })
            const c = jarvis.control('customer', { customer: 'C' })
            const out = { returned: c !== undefined, first: $('oc').value }
            // The order's change listener is gone: typing writes into the new control's object only
            change($('oc'), 'typed')
            out.inOrder = 'customer' in order
            out.mine = c.customer
            // Nor does the order show anything there
            order.customer = 'from order'
            out.shown = $('oc').value
            order.no = 8
            out.no = $('no').value
            return out
        })
        expect(result).toEqual({ returned: true, first: 'C', inOrder: false, mine: 'typed', shown: 'typed', no: '8' })
        expect(warnings).toEqual([])
    })

    test('an array is drawn only in a row or div template: a field of that name is skipped', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host, $, change } = window
            host.innerHTML = '<form data-jarvis="order" data-jarvis-bd><input id="oc" data-jarvis="customer"></form>'
                + '<div id="list"><div class="r" data-jarvis="customer" data-jarvis-bd><label data-jarvis="name"></label></div></div>'
            const order = jarvis.control('order', { customer: 'ACME' })
            const arr = jarvis.control('customer', [{ name: 'A' }, { name: 'B' }])
            const out = { list: Array.from(host.querySelectorAll('#list .r')).map(e => e.textContent).join(','), oc: $('oc').value }
            order.customer = 'B2'
            out.ocAfter = $('oc').value
            change($('oc'), 'typed')
            out.typed = order.customer
            out.returned = Array.isArray(arr)
            return out
        })
        expect(result).toEqual({ list: 'A,B', oc: 'ACME', ocAfter: 'B2', typed: 'typed', returned: true })
        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toContain('an array is drawn in a tr or div template')
    })

    test('an array given where only a label of another form has the name: skipped, no error', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = '<form data-jarvis="order" data-jarvis-bd><label id="cnt" data-jarvis="lines"></label></form>'
            const order = jarvis.control('order', { lines: 3 })
            const arr = jarvis.control('lines', [{ p: 'A' }])
            order.lines = 9
            return { returned: arr, cnt: document.getElementById('cnt').textContent }
        })
        expect(result).toEqual({ cnt: '9' })
        expect(warnings).toHaveLength(1)
    })
})

test.describe('the rows of an array control and a form around them', () => {
    for (const table of [true, false]) {
        const kind = table ? 'table' : 'div repeat'
        for (const method of ['sort', 'reverse', 'fill', 'copyWithin']) {
            test(`${kind}: ${method}, then an outer control leaves the rows to the array`, async ({ page }) => {
                const result = await page.evaluate(({ table, method }) => {
                    const { jarvis, host } = window
                    const list = table
                        ? '<table><tbody><tr class="r" data-jarvis="lines" data-jarvis-bd><td data-jarvis="p"></td></tr></tbody></table>'
                        : '<div><div class="r" data-jarvis="lines" data-jarvis-bd><label data-jarvis="p"></label></div></div>'
                    host.innerHTML = `<form data-jarvis="page" data-jarvis-bd><input data-jarvis="name">${list}</form>`
                    const rows = () => Array.from(host.querySelectorAll('.r')).map(e => e.textContent).join(',')
                    const arr = jarvis.control('lines', [{ p: 'a' }, { p: 'b' }])
                    if (method === 'sort') arr.sort((x, y) => (x.p < y.p ? 1 : -1))
                    else if (method === 'reverse') arr.reverse()
                    else if (method === 'fill') arr.fill({ p: 'f' }, 1)
                    else arr.copyWithin(0, 1)
                    const before = rows()
                    const m = jarvis.control('page', { name: 'N', lines: [{ p: 'outer' }] })
                    const out = { before, afterOuter: rows() }
                    arr.push({ p: 'c' })
                    out.innerPush = rows()
                    m.lines = [{ p: 'x' }]
                    out.outerAssign = rows()
                    return out
                }, { table, method })
                expect(result.afterOuter).toBe(result.before)
                expect(result.innerPush).toBe(`${result.before},c`)
                expect(result.outerAssign).toBe(result.innerPush)
            })
        }
    }

    test('control(page), control(lines, array), control(page) again: the rows stay with the array', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = '<form data-jarvis="page" data-jarvis-bd><input data-jarvis="name"><table><tbody><tr class="r" data-jarvis="lines" data-jarvis-bd><td data-jarvis="p"></td></tr></tbody></table></form>'
            const rows = () => Array.from(host.querySelectorAll('.r')).map(e => e.textContent).join(',')
            const m = jarvis.control('page', { name: 'N', lines: [{ p: 'x' }] })
            const arr = jarvis.control('lines', [{ p: 'a' }, { p: 'b' }])
            jarvis.control('page', m)
            const out = { again: rows() }
            arr.push({ p: 'c' })
            m.lines.push({ p: 'y' })
            out.pushes = rows()
            return out
        })
        expect(result).toEqual({ again: 'a,b', pushes: 'a,b,c' })
        expect(warnings).toHaveLength(1)
    })

    test('an empty array control keeps its div template from a form bound again with lines', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = '<form data-jarvis="f" data-jarvis-bd><div class="r" data-jarvis="lines" data-jarvis-bd><label data-jarvis="p"></label></div></form>'
            const rows = () => Array.from(host.querySelectorAll('.r')).map(e => e.textContent).join(',')
            jarvis.control('f', { lines: [{ p: 'o1' }] })
            const arr = jarvis.control('lines', [])
            jarvis.control('f', { lines: [{ p: 'o2' }] })
            const out = { outerAgain: rows() }
            arr.push({ p: 'i' })
            out.innerPush = rows()
            return out
        })
        expect(result).toEqual({ outerAgain: '', innerPush: 'i' })
    })
})

test.describe('row callbacks that change their own array', () => {
    const LISTS = {
        table: '<table><tbody><tr class="s"><td>head</td></tr><tr class="r" data-jarvis="lines" data-jarvis-bd data-jarvis-callback="cb"><td data-jarvis="p"></td></tr></tbody></table>',
        div: '<div><span class="s">head</span><div class="r" data-jarvis="lines" data-jarvis-bd data-jarvis-callback="cb"><label data-jarvis="p"></label></div></div>',
    }
    const state = () => {
        const { jarvis, host } = window
        const rows = Array.from(host.querySelectorAll('.r'))
        return {
            dom: rows.map(r => r.textContent).join(','),
            idx: rows.map(r => jarvis.rowIndex(r)).join(','),
        }
    }

    for (const kind of ['table', 'div']) {
        test(`${kind}: push(A, B) whose A callback unshifts X`, async ({ page }) => {
            const result = await page.evaluate(({ markup, state }) => {
                const { jarvis, host } = window
                host.innerHTML = markup
                let arr
                let once = true
                const cb = (row) => {
                    if (jarvis.rowData(row).p === 'A' && once) { once = false; arr.unshift({ p: 'X' }) }
                }
                arr = jarvis.control('lines', [{ p: 'a' }, { p: 'b' }], { cb })
                arr.push({ p: 'A' }, { p: 'B' })
                return { ...(new Function(`return (${state})()`))(), arr: arr.map(i => i.p).join(',') }
            }, { markup: LISTS[kind], state: state.toString() })
            expect(result).toEqual({ dom: 'X,a,b,A,B', idx: '0,1,2,3,4', arr: 'X,a,b,A,B' })
        })

        test(`${kind}: push(A) whose callback pops it again, then a push`, async ({ page }) => {
            const result = await page.evaluate(({ markup, state }) => {
                const { jarvis, host } = window
                host.innerHTML = markup
                let arr
                const cb = (row) => { if (jarvis.rowData(row).p === 'A') arr.pop() }
                arr = jarvis.control('lines', [{ p: 'a' }, { p: 'b' }], { cb })
                arr.push({ p: 'A' })
                const first = (new Function(`return (${state})()`))()
                arr.push({ p: 'Z' })
                return { first, then: (new Function(`return (${state})()`))() }
            }, { markup: LISTS[kind], state: state.toString() })
            expect(result).toEqual({ first: { dom: 'a,b', idx: '0,1' }, then: { dom: 'a,b,Z', idx: '0,1,2' } })
        })

        test(`${kind}: a callback that throws during a two-row insert leaves both rows listed and bound`, async ({ page }) => {
            const result = await page.evaluate(({ markup, state }) => {
                const { jarvis, host } = window
                host.innerHTML = markup
                const cb = (row) => { if (jarvis.rowData(row).p === 'A') throw new Error('cb') }
                const arr = jarvis.control('lines', [{ p: 'a' }, { p: 'b' }], { cb })
                let thrown = ''
                try { arr.splice(1, 0, { p: 'A' }, { p: 'B' }) } catch (e) { thrown = e.message }
                arr.push({ p: 'Z' })
                return { thrown, ...(new Function(`return (${state})()`))() }
            }, { markup: LISTS[kind], state: state.toString() })
            expect(result).toEqual({ thrown: 'cb', dom: 'a,A,B,b,Z', idx: '0,1,2,3,4' })
        })

        test(`${kind}: a callback releases the list during an insert; control again does not throw`, async ({ page }) => {
            const result = await page.evaluate(({ markup, state }) => {
                const { jarvis, host } = window
                host.innerHTML = markup
                let released = false
                const cb = (row) => {
                    if (jarvis.rowData(row).p === 'A' && !released) { released = true; jarvis.release('lines') }
                }
                const arr = jarvis.control('lines', [{ p: 'a' }], { cb })
                arr.push({ p: 'A' })
                const after = host.querySelectorAll('.r').length
                const arr2 = jarvis.control('lines', [{ p: 'k' }, { p: 'l' }, { p: 'm' }], { cb })
                arr2.push({ p: 'n' })
                return { after, ...(new Function(`return (${state})()`))() }
            }, { markup: LISTS[kind], state: state.toString() })
            expect(result).toEqual({ after: 1, dom: 'k,l,m,n', idx: '0,1,2,3' })
        })

        test(`${kind}: the application removes a row, then a push: indexes follow the places`, async ({ page }) => {
            const result = await page.evaluate(({ markup, state }) => {
                const { jarvis, host } = window
                host.innerHTML = markup
                const arr = jarvis.control('lines', [{ p: 'k' }, { p: 'l' }, { p: 'm' }, { p: 'n' }], { cb: () => {} })
                host.querySelector('.r').remove()
                arr.push({ p: 'o' })
                return (new Function(`return (${state})()`))()
            }, { markup: LISTS[kind], state: state.toString() })
            expect(result).toEqual({ dom: 'l,m,n,o', idx: '0,1,2,3' })
        })

        test(`${kind}: a draw whose callback pushes onto the array being drawn`, async ({ page }) => {
            const result = await page.evaluate(({ markup, state }) => {
                const { jarvis, host } = window
                host.innerHTML = `<form data-jarvis="f" data-jarvis-bd>${markup}</form>`
                let m
                let pushed = false
                const cb = (row) => {
                    if (m !== undefined && !pushed && jarvis.rowData(row).p === 'y') { pushed = true; m.lines.push({ p: 'P' }) }
                }
                m = jarvis.control('f', { lines: [] }, { cb })
                m.lines = [{ p: 'x' }, { p: 'y' }, { p: 'z' }]
                const first = (new Function(`return (${state})()`))()
                m.lines.splice(2, 1)
                return { first, arr: m.lines.map(i => i.p).join(','), then: (new Function(`return (${state})()`))() }
            }, { markup: LISTS[kind], state: state.toString() })
            expect(result).toEqual({ first: { dom: 'x,y,z,P', idx: '0,1,2,3' }, arr: 'x,y,P', then: { dom: 'x,y,P', idx: '0,1,2' } })
        })
    }

    // Callbacks that push, unshift, splice, pop or shift their own array while rows are drawn or inserted (a bounded
    // number per top-level change). After every top-level change, the rows are the items one to one, each showing its
    // item, and every rowIndex is the row's place.
    const kinds = [
        ['table, control(lines, array)', false, 'table'],
        ['table in a form, model.lines = array', true, 'table'],
        ['div repeat, control(lines, array)', false, 'div'],
        ['div repeat in a form, model.lines = array', true, 'div'],
    ]
    for (const [title, inForm, kind] of kinds) {
        test(`fuzz: ${title}`, async ({ page }) => {
            const result = await page.evaluate(({ inForm, markup }) => {
                const { jarvis, host } = window
                host.innerHTML = inForm ? `<form data-jarvis="f" data-jarvis-bd>${markup}</form>` : markup
                // mulberry32, fixed seed
                let seed = 20261215
                const rnd = (n) => {
                    seed = (seed + 0x6D2B79F5) | 0
                    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
                    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
                    return (((t ^ (t >>> 14)) >>> 0) / 4294967296 * n) | 0
                }
                let made = 0
                const mk = () => ({ p: 'i' + (made++) })
                let arr
                let model
                let budget = 0
                let nested = 0
                const cb = (row) => {
                    // The row's own index is its place while it is bound
                    const rows = Array.from(host.querySelectorAll('.r'))
                    if (rows.indexOf(row) !== jarvis.rowIndex(row)) {
                        throw new Error(`callback read ${jarvis.rowIndex(row)} at place ${rows.indexOf(row)}`)
                    }
                    if (budget <= 0 || rnd(3) !== 0 || arr === undefined) return
                    budget -= 1
                    nested += 1
                    const len = arr.length
                    const op = rnd(5)
                    if (op === 0) arr.push(mk())
                    else if (op === 1) arr.unshift(mk(), ...(rnd(2) ? [mk()] : []))
                    else if (op === 2) arr.splice(rnd(len + 1), rnd(2), ...Array.from({ length: rnd(3) }, mk))
                    else if (op === 3) arr.pop()
                    else arr.shift()
                }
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
                const bad = []
                const steps = 1500
                let step
                for (step = 0; step < steps && bad.length === 0; step++) {
                    budget = rnd(4)
                    const len = arr.length
                    let op = rnd(10)
                    if (len > 30 && op < 3) op = 1
                    let name
                    try {
                        if (op === 0) { name = 'push'; arr.push(mk(), ...(rnd(3) === 0 ? [mk()] : [])) }
                        else if (op === 1) { name = 'pop'; arr.pop() }
                        else if (op === 2) { name = 'unshift'; arr.unshift(mk(), ...(rnd(3) === 0 ? [mk()] : [])) }
                        else if (op === 3) { name = 'shift'; arr.shift() }
                        else if (op === 4) { name = 'splice'; arr.splice(rnd(len + 1), rnd(3), ...Array.from({ length: rnd(4) }, mk)) }
                        else if (op === 5) { name = 'sort'; arr.sort((a, b) => (a.p < b.p ? 1 : -1) * (rnd(2) ? 1 : -1)) }
                        else if (op === 6) { name = 'reverse'; arr.reverse() }
                        else if (op === 7 && len > 0) { name = 'index'; arr[rnd(len)] = mk() }
                        else if (op === 8) { name = 'replace'; replace(Array.from({ length: rnd(6) }, mk)) }
                        else { name = 'noop' }
                    } catch (e) {
                        bad.push({ step, name, thrown: String(e) })
                        break
                    }
                    const rows = Array.from(host.querySelectorAll('.r'))
                    const wrong = rows.length !== arr.length || rows.some((r, k) => jarvis.rowIndex(r) !== k
                        || jarvis.rowData(r) !== arr[k] || r.textContent !== arr[k].p)
                    if (wrong) {
                        bad.push({ step, name, dom: rows.map(r => r.textContent).join(','), idx: rows.map(r => jarvis.rowIndex(r)).join(','), arr: arr.map(i => i.p).join(',') })
                    }
                }
                return { bad, steps: step, nested, statics: host.querySelectorAll('.s').length }
            }, { inForm, markup: LISTS[kind] })
            expect(result.bad).toEqual([])
            expect(result.steps).toBe(1500)
            expect(result.nested).toBeGreaterThan(300)
            expect(result.statics).toBe(1)
        })
    }
})

test.describe('null assigned where no template was left in place', () => {
    test('no page search per assignment', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = '<form data-jarvis="f" data-jarvis-bd><input data-jarvis="name"><table><tbody><tr data-jarvis="lines"><td data-jarvis="p"></td></tr></tbody></table></form>'
            const m = jarvis.control('f', { name: 'N', lines: Array.from({ length: 300 }, (_, i) => ({ p: 'p' + i })) })
            const native = Element.prototype.querySelectorAll
            let calls = 0
            Element.prototype.querySelectorAll = function (...args) { calls += 1; return native.apply(this, args) }
            try {
                for (let i = 0; i < 300; i++) {
                    m['x' + i] = null
                    m['y' + i] = undefined
                }
            } finally {
                Element.prototype.querySelectorAll = native
            }
            return calls
        })
        expect(result).toBe(0)
    })
})
