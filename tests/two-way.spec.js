// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Browser tests of two-way binding details: a select follows assignments; a data-jarvis-callback runs once per user
// edit and once per assignment; static rows of a bound table keep their place; a bound object or array set to null;
// an array that is null at the first bind; data made with Object.create(null).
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
    })
})

test.afterEach(() => {
    expect(errors).toEqual([])
})

test.describe('select', () => {
    test('assignment changes the selection: top level, nested, data-jarvis-value, no matching value', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q, change } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="sf" data-jarvis-bd>
                <select data-jarvis="status" data-jarvis-options="statuses"></select>
                <select data-jarvis="org.kind" data-jarvis-options="kinds" data-jarvis-value="code" data-jarvis-name="label"></select>
                <select data-jarvis="org.addr.zone" data-jarvis-options="statuses"></select>
                <input is="select-input" type="text" data-jarvis="pick.name" data-jarvis-options="statuses"></form>`
            const options = {
                statuses: [{ value: 'A', name: 'Active' }, { value: 'B', name: 'Blocked' }],
                kinds: [{ code: 1, label: 'One' }, { code: 2, label: 'Two' }],
            }
            const data = { status: 'A', org: { kind: 1, addr: { zone: 'B' } }, pick: { name: 'Active', value: 'A' } }
            const model = jarvis.control('sf', data, options)
            const sel = () => [q('status').selectedIndex, q('org.kind').selectedIndex, q('org.addr.zone').selectedIndex]
            const out = { first: sel(), kindTexts: Array.from(q('org.kind').options).map(o => [o.value, o.text]) }
            model.status = 'B'
            model.org.kind = 2
            model.org.addr.zone = 'A'
            out.assigned = sel()
            out.values = [q('status').value, q('org.kind').value, q('org.addr.zone').value]
            model.status = 'Z'
            model.org.kind = 99
            model.org.addr.zone = null
            out.noMatch = sel()
            model.status = 'A'
            model.org.kind = '1'
            model.org.addr.zone = 'A'
            out.back = sel()
            model.status = undefined
            out.undefinedValue = q('status').selectedIndex
            // page to object, still one way after the assignments
            change(q('status'), 'B')
            change(q('org.kind'), '2')
            out.written = [model.status, model.org.kind, data.status]
            // a new nested object is bound with its selection
            model.org = { kind: 1, addr: { zone: 'B' } }
            out.rebound = sel()
            model.org.addr.zone = 'A'
            out.reboundAssigned = q('org.addr.zone').selectedIndex
            // select-input: the bound name is shown on assignment
            model.pick.name = 'Blocked'
            out.pick = q('pick.name').value
            return out
        })
        expect(result.first).toEqual([0, 0, 1])
        expect(result.kindTexts).toEqual([['1', 'One'], ['2', 'Two']])
        expect(result.assigned).toEqual([1, 1, 0])
        expect(result.values).toEqual(['B', '2', 'A'])
        expect(result.noMatch).toEqual([-1, -1, -1])
        expect(result.back).toEqual([0, 0, 0])
        expect(result.undefinedValue).toBe(-1)
        // org.kind options have numeric codes: the option's value is written back as a number
        expect(result.written).toEqual(['B', 2, 'B'])
        expect(result.rebound).toEqual([1, 0, 1])
        expect(result.reboundAssigned).toBe(0)
        expect(result.pick).toBe('Blocked')
    })

    test('first bind: a value no option has selects none; undefined keeps the default first option', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="sf" data-jarvis-bd>
                <select data-jarvis="a" data-jarvis-options="o"></select>
                <select data-jarvis="b" data-jarvis-options="o"></select>
                <select data-jarvis="c" data-jarvis-options="o"></select></form>`
            const model = jarvis.control('sf', { a: 'Z', b: undefined, c: null }, { o: [{ value: 'A', name: 'A' }, { value: 'B', name: 'B' }] })
            const out = { first: [q('a').selectedIndex, q('b').selectedIndex, q('c').selectedIndex] }
            model.a = 'B'
            model.b = 'B'
            model.c = 'A'
            out.assigned = [q('a').selectedIndex, q('b').selectedIndex, q('c').selectedIndex]
            return out
        })
        expect(result.first).toEqual([-1, 0, -1])
        expect(result.assigned).toEqual([1, 1, 0])
    })

    test('a select in a table row follows assignments to its row item', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="sr" data-jarvis-bd><table><tbody>
                <tr data-jarvis="lines"><td><select data-jarvis="uom" data-jarvis-options="uoms"></select></td></tr>
                </tbody></table></form>`
            const model = jarvis.control('sr', { lines: [{ uom: 'kg' }, { uom: 'pc' }] }, { uoms: [{ value: 'kg', name: 'Kg' }, { value: 'pc', name: 'Piece' }] })
            const selects = () => Array.from(document.querySelectorAll('select')).map(s => s.selectedIndex)
            const out = { first: selects() }
            model.lines[0].uom = 'pc'
            model.lines.push({ uom: 'kg' })
            model.lines[2].uom = 'pc'
            out.after = selects()
            return out
        })
        expect(result.first).toEqual([0, 1])
        expect(result.after).toEqual([1, 1, 1])
    })
})

test.describe('callbacks', () => {
    test('two-way: once per user edit and once per assignment, for every element type', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q, change } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="cf" data-jarvis-bd>
                <input type="text" data-jarvis="name" data-jarvis-callback="cb">
                <input type="number" data-jarvis="qty" data-jarvis-callback="cb">
                <textarea data-jarvis="note" data-jarvis-callback="cb"></textarea>
                <input type="checkbox" data-jarvis="active" data-jarvis-callback="cb">
                <select data-jarvis="status" data-jarvis-options="statuses" data-jarvis-callback="cb"></select>
                <input is="select-input" type="text" data-jarvis="pick.name" data-jarvis-options="statuses" data-jarvis-callback="cb">
                <div data-jarvis="choiceRepeat"><input type="radio" name="choice" data-jarvis="choice"
                     data-jarvis-options="statuses" data-jarvis-repeat="choiceRepeat" data-jarvis-callback="cb"></div>
                <test-picker data-jarvis="range" data-jarvis-callback="cb"></test-picker>
                <input type="text" data-jarvis="org.addr.city" data-jarvis-callback="cb">
                <table><tbody><tr data-jarvis="lines"><td><input type="text" data-jarvis="qty" data-jarvis-callback="cb"></td>
                  <td><input type="checkbox" data-jarvis="done" data-jarvis-callback="cb"></td></tr></tbody></table></form>`
            const calls = []
            const statuses = [{ value: 'A', name: 'Active' }, { value: 'B', name: 'Blocked' }]
            const model = jarvis.control('cf', {
                name: 'n', qty: 1, note: '', active: false, status: 'A', pick: { name: 'Active', value: 'A' }, choice: 'A',
                range: 'r', org: { addr: { city: 'Doha' } }, lines: [{ qty: '1', done: false }],
            }, { statuses, cb: (el) => calls.push(el) })
            const count = (fn) => { calls.length = 0; fn(); return calls.length }
            const radios = () => Array.from(document.querySelectorAll('input[type=radio]'))
            const rowQty = () => document.querySelector('tbody [data-jarvis="qty"]')
            const rowDone = () => document.querySelector('tbody [data-jarvis="done"]')
            const edits = {
                text: count(() => change(q('name'), 'x')),
                number: count(() => change(q('qty'), '5')),
                textarea: count(() => change(q('note'), 't')),
                checkbox: count(() => change(q('active'), true)),
                select: count(() => change(q('status'), 'B')),
                selectInput: count(() => change(q('pick.name'), 'Blocked')),
                selectInputUnknown: count(() => change(q('pick.name'), 'nothing like it')),
                radio: count(() => radios()[1].click()),
                component: count(() => q('range').commit('s')),
                nested: count(() => change(q('org.addr.city'), 'Dubai')),
                rowField: count(() => change(rowQty(), '7')),
                rowCheckbox: count(() => change(rowDone(), true)),
            }
            const written = [model.name, model.qty, model.note, model.active, model.status, model.pick.value, model.choice,
                model.range, model.org.addr.city, model.lines[0].qty, model.lines[0].done]
            const assignments = {
                text: count(() => { model.name = 'y' }),
                number: count(() => { model.qty = 6 }),
                textarea: count(() => { model.note = 'u' }),
                checkbox: count(() => { model.active = false }),
                select: count(() => { model.status = 'A' }),
                selectInput: count(() => { model.pick.name = 'Active' }),
                radio: count(() => { model.choice = 'A' }),
                component: count(() => { model.range = 't' }),
                nested: count(() => { model.org.addr.city = 'Muscat' }),
                rowField: count(() => { model.lines[0].qty = '8' }),
                rowCheckbox: count(() => { model.lines[0].done = false }),
            }
            // The element each callback got
            calls.length = 0
            change(q('status'), 'B')
            radios()[0].click()
            model.choice = 'B'
            const elements = calls.map(el => [el.tagName.toLowerCase(), el.value])
            return { edits, written, assignments, elements, radioChecked: radios().map(r => r.checked) }
        })
        expect(result.edits).toEqual({
            // text no option has is refused: nothing written, no callback
            text: 1, number: 1, textarea: 1, checkbox: 1, select: 1, selectInput: 1, selectInputUnknown: 0, radio: 1,
            component: 1, nested: 1, rowField: 1, rowCheckbox: 1,
        })
        expect(result.written).toEqual(['x', 5, 't', true, 'B', 'B', 'B', 's', 'Dubai', '7', true])
        expect(result.assignments).toEqual({
            text: 1, number: 1, textarea: 1, checkbox: 1, select: 1, selectInput: 1, radio: 1, component: 1, nested: 1,
            rowField: 1, rowCheckbox: 1,
        })
        expect(result.elements).toEqual([['select', 'B'], ['input', 'A'], ['input', 'B']])
        expect(result.radioChecked).toEqual([false, true])
    })

    test('one-way (no data-jarvis-bd): once per user edit', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q, change } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="cf">
                <input type="text" data-jarvis="name" data-jarvis-callback="cb">
                <input type="checkbox" data-jarvis="active" data-jarvis-callback="cb">
                <select data-jarvis="status" data-jarvis-options="statuses" data-jarvis-callback="cb"></select>
                <div data-jarvis="choiceRepeat"><input type="radio" name="choice" data-jarvis="choice"
                     data-jarvis-options="statuses" data-jarvis-repeat="choiceRepeat" data-jarvis-callback="cb"></div>
                <test-picker data-jarvis="range" data-jarvis-callback="cb"></test-picker>
                <input type="text" data-jarvis="org.name" data-jarvis-callback="cb"></form>`
            const calls = []
            const statuses = [{ value: 'A', name: 'Active' }, { value: 'B', name: 'Blocked' }]
            const data = { name: 'n', active: false, status: 'A', choice: 'A', range: 'r', org: { name: 'o' } }
            jarvis.control('cf', data, { statuses, cb: (el) => calls.push(el) })
            const count = (fn) => { calls.length = 0; fn(); return calls.length }
            const edits = [
                count(() => change(q('name'), 'x')),
                count(() => change(q('active'), true)),
                count(() => change(q('status'), 'B')),
                count(() => document.querySelectorAll('input[type=radio]')[1].click()),
                count(() => q('range').commit('s')),
                count(() => change(q('org.name'), 'p')),
            ]
            return { edits, data: JSON.parse(JSON.stringify(data)) }
        })
        expect(result.edits).toEqual([1, 1, 1, 1, 1, 1])
        expect(result.data).toEqual({ name: 'x', active: true, status: 'B', choice: 'B', range: 's', org: { name: 'p' } })
    })

    test('matrix cells: once per accepted edit, with the cell; none for a refused value', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML =
                '<table data-jarvis="matrix" data-jarvis-dynamic-array data-jarvis-callback="cb"></table>'
            const calls = []
            const matrix = {
                type: 'jarvisMatrix',
                rowElements: [{ value: 'r', name: 'R' }],
                colElements: [{ value: 'c', name: 'C', type: 'integer' }, { value: 'd', name: 'D' }],
                data: [{ r: 'r', c: 'c', v: 1 }, { r: 'r', c: 'd', v: 'x' }],
            }
            jarvis.control('matrix', matrix, { cb: (el) => calls.push(el) })
            const atBind = calls.map(el => el.tagName.toLowerCase())
            calls.length = 0
            const [intInput, textInput] = document.querySelectorAll('[data-jarvis="matrix"] tbody input')
            intInput.type = 'text'
            const edit = (input, value) => { input.value = value; input.dispatchEvent(new Event('change')) }
            edit(intInput, '5')
            const afterAccepted = calls.length
            edit(intInput, 'abc')
            const afterRefused = calls.length
            edit(textInput, 'y')
            return {
                atBind, afterAccepted, afterRefused, total: calls.length,
                cellArgs: calls.every(el => el.tagName.toLowerCase() === 'td'), values: matrix.data.map(d => d.v),
            }
        })
        expect(result.atBind).toEqual(['td', 'td', 'tr'])
        expect(result.afterAccepted).toBe(1)
        expect(result.afterRefused).toBe(1)
        expect(result.total).toBe(2)
        expect(result.cellArgs).toBe(true)
        expect(result.values).toEqual([5, 'y'])
    })
})

test.describe('static rows in a bound table', () => {
    const layouts = {
        before: ['<tr class="static"><td>top</td></tr>', ''],
        after: ['', '<tr class="static"><td>bottom</td></tr>'],
        both: ['<tr class="static"><td>top</td></tr><tr class="static"><td>top2</td></tr>',
            '<tr class="static"><td>bottom</td></tr>'],
    }
    for (const [layout, [beforeRows, afterRows]] of Object.entries(layouts)) {
        test(`static rows ${layout} the template keep their place through every operation`, async ({ page }) => {
            const result = await page.evaluate(({ beforeRows, afterRows }) => {
                const { jarvis } = window
                document.getElementById('fixture').innerHTML = `<form data-jarvis="st" data-jarvis-bd><table><tbody>
                    ${beforeRows}<tr data-jarvis="lines"><td data-jarvis="name"></td></tr>${afterRows}</tbody></table></form>`
                const model = jarvis.control('st', { lines: [{ name: 'a' }, { name: 'b' }] })
                const statics = Array.from(document.querySelectorAll('tr.static'))
                const all = () => Array.from(document.querySelectorAll('tbody > tr'))
                const bound = () => all().filter(tr => !tr.classList.contains('static'))
                const snap = () => {
                    const view = all().map(tr => tr.classList.contains('static') ? tr.textContent.trim()
                        : tr.querySelector('[data-jarvis="name"]').textContent)
                    const indexes = bound().map(tr => jarvis.rowIndex(tr))
                    const inner = bound().map(tr => jarvis.rowIndex(tr.querySelector('td')))
                    const agrees = bound().length === model.lines.length
                        && bound().every((tr, i) => jarvis.rowData(tr) === model.lines[i])
                    const indexesOk = indexes.every((v, i) => v === i) && inner.every((v, i) => v === i)
                    const staticsKept = statics.every(s => s.isConnected)
                    return { view, ok: agrees && indexesOk && staticsKept }
                }
                const it = (name) => ({ name })
                const steps = {}
                steps.first = snap()
                const [trA] = bound()
                steps.push = [model.lines.push(it('c')), snap(), bound()[0] === trA]
                steps.unshift = [model.lines.unshift(it('z')), snap(), bound()[1] === trA]
                steps.splice = [model.lines.splice(1, 2, it('x')).map(i => i.name), snap()]
                steps.pop = [model.lines.pop().name, snap()]
                steps.shift = [model.lines.shift().name, snap()]
                model.lines.push(it('m'), it('d'))
                steps.sort = [model.lines.sort((p, r) => p.name.localeCompare(r.name)) === model.lines, snap()]
                model.lines.reverse()
                steps.reverse = snap()
                model.lines.copyWithin(0, 2)
                steps.copyWithin = snap()
                model.lines.fill(it('f'), 1)
                steps.fill = snap()
                model.lines[0] = it('i')
                steps.index = snap()
                model.lines[model.lines.length] = it('n')
                steps.append = snap()
                model.lines.length = 2
                steps.length = snap()
                model.lines.jarvisSplice(0, 1)
                model.lines.jarvisPush(it('j'))
                steps.jarvis = snap()
                model.lines.length = 0
                steps.empty = snap()
                model.lines.push(it('p'))
                steps.pushEmpty = snap()
                model.lines.splice(0, 1)
                model.lines.unshift(it('u'))
                steps.unshiftEmpty = snap()
                model.lines = [it('r1'), it('r2')]
                steps.replace = snap()
                model.lines.splice(1, 0, it('s'))
                steps.afterReplace = snap()
                model.lines = []
                steps.replaceEmpty = snap()
                model.lines = [it('q')]
                steps.replaceAgain = snap()
                return steps
            }, { beforeRows, afterRows })
            const top = beforeRows.match(/top2?/g) ?? []
            const bottom = afterRows.match(/bottom/g) ?? []
            const view = (...names) => [...top, ...names, ...bottom]
            const expectStep = (step, names) => {
                expect(step.view).toEqual(view(...names))
                expect(step.ok).toBe(true)
            }
            expectStep(result.first, ['a', 'b'])
            expect(result.push[0]).toBe(3)
            expectStep(result.push[1], ['a', 'b', 'c'])
            expect(result.push[2]).toBe(true)
            expect(result.unshift[0]).toBe(4)
            expectStep(result.unshift[1], ['z', 'a', 'b', 'c'])
            expect(result.unshift[2]).toBe(true)
            expect(result.splice[0]).toEqual(['a', 'b'])
            expectStep(result.splice[1], ['z', 'x', 'c'])
            expect(result.pop[0]).toBe('c')
            expectStep(result.pop[1], ['z', 'x'])
            expect(result.shift[0]).toBe('z')
            expectStep(result.shift[1], ['x'])
            expect(result.sort[0]).toBe(true)
            expectStep(result.sort[1], ['d', 'm', 'x'])
            expectStep(result.reverse, ['x', 'm', 'd'])
            expectStep(result.copyWithin, ['d', 'm', 'd'])
            expectStep(result.fill, ['d', 'f', 'f'])
            expectStep(result.index, ['i', 'f', 'f'])
            expectStep(result.append, ['i', 'f', 'f', 'n'])
            expectStep(result.length, ['i', 'f'])
            expectStep(result.jarvis, ['f', 'j'])
            expectStep(result.empty, [])
            expectStep(result.pushEmpty, ['p'])
            expectStep(result.unshiftEmpty, ['u'])
            expectStep(result.replace, ['r1', 'r2'])
            expectStep(result.afterReplace, ['r1', 's', 'r2'])
            expectStep(result.replaceEmpty, [])
            expectStep(result.replaceAgain, ['q'])
        })
    }

    test('an array given to control() itself, between static rows', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<table><tbody><tr class="static"><td>top</td></tr>
                <tr data-jarvis="rows" data-jarvis-bd><td data-jarvis="name"></td></tr>
                <tr class="static"><td>bottom</td></tr></tbody></table>`
            const lines = jarvis.control('rows', [{ name: 'a' }])
            lines.push({ name: 'b' })
            lines.unshift({ name: 'z' })
            lines.splice(1, 1)
            return Array.from(document.querySelectorAll('tbody > tr')).map(tr => [tr.textContent.trim(), jarvis.rowIndex(tr) ?? null])
        })
        expect(result).toEqual([['top', null], ['z', 0], ['b', 1], ['bottom', null]])
    })
})

test.describe('null in place of a bound object or array', () => {
    test('a nested object set to null clears its fields and is detached; a new object binds again', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q, change } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="nf" data-jarvis-bd>
                <input type="text" data-jarvis="org.name">
                <input type="checkbox" data-jarvis="org.active">
                <select data-jarvis="org.kind" data-jarvis-options="kinds"></select>
                <div data-jarvis="org.note"></div>
                <label data-jarvis="org.title"></label>
                <test-picker data-jarvis="org.range"></test-picker>
                <input type="text" data-jarvis="org.addr.city">
                <div data-jarvis="org.choiceRepeat"><input type="radio" name="kindRadio" data-jarvis="org.choice"
                     data-jarvis-options="kinds" data-jarvis-repeat="org.choiceRepeat"></div>
                <div id="tags"><div data-jarvis="org.tags"><div data-jarvis="label"></div></div></div>
                <table id="ol"><tbody><tr data-jarvis="org.lines"><td data-jarvis="name"></td>
                  <td data-jarvis="product.name"></td></tr></tbody></table></form>`
            const kinds = [{ value: 'A', name: 'A' }, { value: 'B', name: 'B' }]
            const org = () => ({
                name: 'o', active: true, kind: 'B', note: 'n', title: 't', range: 'r', addr: { city: 'Doha' },
                choice: 'B', tags: [{ label: 'x' }, { label: 'y' }], lines: [{ name: 'l1', product: { name: 'p1' } }],
            })
            const model = jarvis.control('nf', { org: org() }, { kinds })
            const tags = () => Array.from(document.querySelectorAll('#tags > div')).filter(d => d.style.display !== 'none')
                .map(d => d.textContent.trim())
            const lines = () => Array.from(document.querySelectorAll('#ol tbody > tr')).map(tr => tr.textContent.trim().replace(/\s+/g, ' '))
            const view = () => ({
                name: q('org.name').value, active: q('org.active').checked, kind: q('org.kind').selectedIndex,
                note: q('org.note').textContent, title: q('org.title').textContent, range: q('org.range').value, city: q('org.addr.city').value,
                radios: Array.from(document.querySelectorAll('input[type=radio]')).map(r => r.checked),
                tags: tags(), lines: lines(),
            })
            const out = { first: view() }
            // a row's nested object set to null empties its td
            model.org.lines[0].product = null
            out.rowProduct = lines()
            const oldOrg = model.org
            const oldAddr = model.org.addr
            const oldTags = model.org.tags
            const oldLines = model.org.lines
            model.org = null
            out.cleared = view()
            oldOrg.name = 'stale'
            oldAddr.city = 'stale'
            oldOrg.kind = 'A'
            oldTags.push({ label: 'stale' })
            oldLines.push({ name: 'stale' })
            out.afterOld = view()
            // the page writes nothing back to the old object
            change(q('org.name'), 'typed')
            change(q('org.active'), true)
            change(q('org.kind'), 'B')
            document.querySelectorAll('input[type=radio]')[0].click()
            out.oldUntouched = [oldOrg.name, oldOrg.active, oldOrg.kind, oldOrg.choice, model.org]
            model.org = org()
            out.again = view()
            model.org.name = 'p'
            model.org.addr.city = 'Muscat'
            model.org.tags.push({ label: 'z' })
            model.org.lines.push({ name: 'l2', product: { name: 'p2' } })
            out.twoWay = [q('org.name').value, q('org.addr.city').value, tags(), lines()]
            model.org = undefined
            out.undefinedCleared = [q('org.name').value, tags(), lines()]
            return out
        })
        expect(result.first).toEqual({
            name: 'o', active: true, kind: 1, note: 'n', title: 't', range: 'r',
            city: 'Doha', radios: [false, true], tags: ['x', 'y'], lines: ['l1 p1'],
        })
        expect(result.rowProduct).toEqual(['l1'])
        expect(result.cleared).toEqual({
            name: '', active: false, kind: -1, note: '', title: '', range: '', city: '',
            radios: [false, false], tags: [], lines: [],
        })
        expect(result.afterOld).toEqual(result.cleared)
        expect(result.oldUntouched).toEqual(['stale', true, 'A', 'B', null])
        expect(result.again).toEqual(result.first)
        expect(result.twoWay).toEqual(['p', 'Muscat', ['x', 'y', 'z'], ['l1 p1', 'l2 p2']])
        expect(result.undefinedCleared).toEqual(['', [], []])
    })

    test('an array set to null removes its rows and repeats; static rows stay; a new array draws in place', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="na" data-jarvis-bd>
                <table id="t"><tbody><tr class="static"><td>top</td></tr><tr data-jarvis="lines"><td data-jarvis="name"></td></tr>
                  <tr class="static"><td>bottom</td></tr></tbody></table>
                <div id="cards"><span class="static">s</span><div data-jarvis="items"><div data-jarvis="label"></div></div></div>
                <table id="o"><tbody><tr data-jarvis="order.lines"><td data-jarvis="name"></td></tr></tbody></table></form>`
            const model = jarvis.control('na', {
                lines: [{ name: 'a' }, { name: 'b' }], items: [{ label: 'x' }], order: { lines: [{ name: 'o1' }] },
            })
            const rows = (id) => Array.from(document.querySelectorAll(`#${id} tbody > tr`)).map(tr => tr.textContent.trim())
            const cards = () => Array.from(document.querySelectorAll('#cards > *')).filter(d => d.style.display !== 'none')
                .map(d => d.textContent.trim())
            const view = () => [rows('t'), cards(), rows('o')]
            const out = { first: view() }
            const old = [model.lines, model.items, model.order.lines]
            model.lines = null
            model.items = undefined
            model.order.lines = null
            out.cleared = view()
            out.values = [model.lines, model.items, model.order.lines]
            old[0].push({ name: 'stale' })
            old[1].push({ label: 'stale' })
            old[2].push({ name: 'stale' })
            old[0][0].name = 'stale'
            out.afterOld = view()
            model.lines = [{ name: 'c' }]
            model.items = [{ label: 'y' }, { label: 'z' }]
            model.order.lines = [{ name: 'o2' }]
            out.again = view()
            model.lines.push({ name: 'd' })
            model.lines.unshift({ name: 'b' })
            model.items.pop()
            model.order.lines[0].name = 'O2'
            out.methods = view()
            out.indexes = Array.from(document.querySelectorAll('#t tbody > tr:not(.static)')).map(tr => jarvis.rowIndex(tr))
            // null at a nested level: order set to null, then a new order
            model.order = null
            out.orderNull = rows('o')
            model.order = { lines: [{ name: 'o3' }] }
            out.orderAgain = rows('o')
            return out
        })
        expect(result.first).toEqual([['top', 'a', 'b', 'bottom'], ['s', 'x'], ['o1']])
        expect(result.cleared).toEqual([['top', 'bottom'], ['s'], []])
        expect(result.values).toEqual([null, undefined, null])
        expect(result.afterOld).toEqual(result.cleared)
        expect(result.again).toEqual([['top', 'c', 'bottom'], ['s', 'y', 'z'], ['o2']])
        expect(result.methods).toEqual([['top', 'b', 'c', 'd', 'bottom'], ['s', 'y'], ['O2']])
        expect(result.indexes).toEqual([0, 1, 2])
        expect(result.orderNull).toEqual([])
        expect(result.orderAgain).toEqual(['o3'])
    })
})

test.describe('array null at the first bind', () => {
    test('two-way: the row template is not shown; an array assigned later is drawn (top level and nested)', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="nb" data-jarvis-bd>
                <table id="t1"><tbody><tr class="static"><td>top</td></tr>
                  <tr data-jarvis="lines" data-jarvis-callback="cb"><td data-jarvis="name"></td></tr></tbody></table>
                <table id="t2"><tbody><tr data-jarvis="order.lines"><td data-jarvis="name"></td></tr>
                  <tr class="static"><td>bottom</td></tr></tbody></table>
                <div id="cards"><div data-jarvis="items"><div data-jarvis="label"></div></div></div>
                <div id="tags"><div data-jarvis="order.tags"><div data-jarvis="label"></div></div></div></form>`
            let rowCalls = 0
            const model = jarvis.control('nb', { lines: null, items: undefined, order: { lines: undefined, tags: null } },
                { cb: () => { rowCalls += 1 } })
            const rows = (id) => Array.from(document.querySelectorAll(`#${id} tbody > tr`))
                .filter(tr => tr.style.display !== 'none').map(tr => tr.textContent.trim())
            const divs = (id) => Array.from(document.querySelectorAll(`#${id} > div`)).filter(d => d.style.display !== 'none')
                .map(d => d.textContent.trim())
            const view = () => [rows('t1'), rows('t2'), divs('cards'), divs('tags')]
            const out = { first: view(), callsAtBind: rowCalls }
            model.lines = [{ name: 'a' }, { name: 'b' }]
            model.order.lines = [{ name: 'c' }]
            model.items = [{ label: 'x' }]
            model.order.tags = [{ label: 't' }]
            out.assigned = view()
            out.rowCalls = rowCalls
            model.lines.push({ name: 'd' })
            model.order.lines.unshift({ name: 'b' })
            model.items.push({ label: 'y' })
            model.order.tags[0].label = 'T'
            out.methods = view()
            out.indexes = Array.from(document.querySelectorAll('#t1 tbody > tr:not(.static)')).map(tr => jarvis.rowIndex(tr))
            model.lines = null
            model.lines = [{ name: 'e' }]
            out.again = rows('t1')
            return out
        })
        // the unmarked divs are sections while their lists are null: shown as written (their label empty) until a
        // list is assigned, when they become the templates
        expect(result.first).toEqual([['top'], ['bottom'], [''], ['']])
        expect(result.callsAtBind).toBe(0)
        expect(result.assigned).toEqual([['top', 'a', 'b'], ['c', 'bottom'], ['x'], ['t']])
        expect(result.rowCalls).toBe(2)
        expect(result.methods).toEqual([['top', 'a', 'b', 'd'], ['b', 'c', 'bottom'], ['x', 'y'], ['T']])
        expect(result.indexes).toEqual([0, 1, 2])
        expect(result.again).toEqual(['top', 'e'])
    })

    test('a nested object null at the first bind, given later with its array', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="nb" data-jarvis-bd>
                <input type="text" data-jarvis="order.no">
                <table><tbody><tr data-jarvis="order.lines"><td data-jarvis="name"></td></tr></tbody></table></form>`
            const model = jarvis.control('nb', { order: { no: '1', lines: null } })
            const rows = () => Array.from(document.querySelectorAll('tbody > tr'))
                .filter(tr => tr.style.display !== 'none').map(tr => tr.textContent.trim())
            const out = { first: rows() }
            model.order = { no: '2', lines: [{ name: 'a' }] }
            out.replaced = [document.querySelector('[data-jarvis="order.no"]').value, rows()]
            model.order = { no: '3', lines: null }
            out.nullAgain = rows()
            model.order.lines = [{ name: 'b' }, { name: 'c' }]
            out.assigned = rows()
            return out
        })
        expect(result.first).toEqual([])
        expect(result.replaced).toEqual(['2', ['a']])
        expect(result.nullAgain).toEqual([])
        expect(result.assigned).toEqual(['b', 'c'])
    })

    test('one-way: the row template is not shown; an unmarked div with a null list stays', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="nb">
                <table><tbody><tr data-jarvis="lines"><td data-jarvis="name">template</td></tr></tbody></table>
                <div id="cards"><div data-jarvis="items"><div data-jarvis="label">template</div></div></div>
                <div data-jarvis="text">kept</div></form>`
            jarvis.control('nb', { lines: null, items: null, text: 'shown' })
            return {
                rows: Array.from(document.querySelectorAll('tbody > tr')).filter(tr => tr.style.display !== 'none').length,
                cards: Array.from(document.querySelectorAll('#cards > div')).filter(d => d.style.display !== 'none').length,
                text: document.querySelector('[data-jarvis="text"]').textContent,
            }
        })
        // the unmarked div whose list is null is a section: left as written
        expect(result).toEqual({ rows: 0, cards: 1, text: 'shown' })
    })
})

test.describe('Object.create(null) data', () => {
    test('null-prototype objects bind two-way like plain objects', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q, change } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="np" data-jarvis-bd>
                <input type="text" data-jarvis="name">
                <input type="text" data-jarvis="org.name">
                <select data-jarvis="kind" data-jarvis-options="kinds"></select>
                <table><tbody><tr data-jarvis="lines"><td data-jarvis="name"></td>
                  <td><input type="text" data-jarvis="qty"></td></tr></tbody></table></form>`
            const bare = (fields) => Object.assign(Object.create(null), fields)
            const data = bare({
                name: 'a', org: bare({ name: 'o' }), kind: 'B', lines: [bare({ name: 'l1', qty: '1' })],
            })
            const kinds = [bare({ value: 'A', name: 'A' }), bare({ value: 'B', name: 'B' })]
            const model = jarvis.control('np', data, { kinds })
            const rowNames = () => Array.from(document.querySelectorAll('tbody > tr')).map(tr => tr.querySelector('td').textContent)
            const out = { first: [q('name').value, q('org.name').value, q('kind').selectedIndex, rowNames()] }
            model.name = 'b'
            model.org.name = 'p'
            model.kind = 'A'
            model.lines[0].name = 'L1'
            model.lines.push(bare({ name: 'l2', qty: '2' }))
            out.assigned = [q('name').value, q('org.name').value, q('kind').selectedIndex, rowNames()]
            change(q('name'), 'c')
            change(q('org.name'), 'q')
            change(document.querySelectorAll('tbody input')[1], '9')
            out.written = [data.name, data.org.name, model.lines[1].qty]
            const newOrg = bare({ name: 'r' })
            model.org = newOrg
            out.replaced = q('org.name').value
            model.org.name = 's'
            out.replacedTwoWay = q('org.name').value
            out.isProxy = model.org !== newOrg && Object.getPrototypeOf(model.org) === null && newOrg.name === 's'
            return out
        })
        expect(result.first).toEqual(['a', 'o', 1, ['l1']])
        expect(result.assigned).toEqual(['b', 'p', 0, ['L1', 'l2']])
        expect(result.written).toEqual(['c', 'q', '9'])
        expect(result.replaced).toBe('r')
        expect(result.replacedTwoWay).toBe('s')
        expect(result.isProxy).toBe(true)
    })

    test('one-way binding of null-prototype data does not throw', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="np">
                <input type="text" data-jarvis="name"><input type="text" data-jarvis="org.name"></form>`
            const data = Object.assign(Object.create(null), { name: 'a', org: Object.assign(Object.create(null), { name: 'o' }) })
            jarvis.control('np', data)
            return [q('name').value, q('org.name').value]
        })
        expect(result).toEqual(['a', 'o'])
    })
})
