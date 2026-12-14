// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Browser tests of fixes in the binding core: a mapper cell with a null value; fields whose property a (new) object does
// not have; control() called again on a table; a select with its own options; values that are not plain objects at the
// first bind; matrix items with no row or column; radio groups with the same name in two forms; a select-input with no
// options; callbacks of read-only matrix cells; sanitizeCustomElements with missing data; and the same kinds of fault
// elsewhere (null options, missing structures, objects without a prototype).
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
        // [value, checked] of each radio under root
        window.radios = (root = document) => Array.from(root.querySelectorAll('input[type=radio]')).map(r => [r.value, r.checked])
        window.rowTexts = (root = document) => Array.from(root.querySelectorAll('tbody > tr'))
            .filter(tr => tr.style.display !== 'none').map(tr => tr.textContent.trim())
    })
})

test.afterEach(() => {
    expect(errors).toEqual([])
})

const kinds = [{ value: 'A', name: 'Alpha' }, { value: 'B', name: 'Beta' }, { value: 'C', name: 'Gamma' }]

test.describe('bug 1: a mapper cell with a null or undefined value', () => {
    test('shows empty (or the to of an entry whose from is null) at the first bind, on assignment and in rows', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q } = window
            const markup = (name) => `<form data-jarvis="${name}" data-jarvis-bd><table><tbody>
                <tr class="static"><td data-jarvis="state" data-jarvis-mapper="states">markup</td>
                  <td data-jarvis="other" data-jarvis-mapper="withNull">markup</td></tr>
                <tr data-jarvis="lines"><td data-jarvis="state" data-jarvis-mapper="states">markup</td></tr></tbody></table></form>`
            const options = {
                states: [null, { from: undefined, to: 'never' }, { from: null, to: 'None' }, { from: 'S', to: 'Started' },
                    { from: 2, to: 'Two' }],
                withNull: [{ from: 'null', to: 'string null' }, { from: null, to: 'Nothing' }, { from: 'X', to: 'Ex' }],
            }
            const cells = () => Array.from(document.querySelectorAll('td')).map(td => td.textContent)
            const out = {}
            document.getElementById('fixture').innerHTML = markup('m1')
            const model = jarvis.control('m1', { state: null, other: undefined, lines: [{ state: null }, { state: undefined },
                { state: 'S' }, { state: '2' }, {}] }, options)
            out.first = cells()
            model.state = 'S'
            model.other = 'X'
            out.mapped = [q('state').textContent, q('other').textContent]
            model.state = undefined
            model.other = null
            out.cleared = [q('state').textContent, q('other').textContent]
            model.lines[2].state = null
            model.lines.push({ state: undefined })
            out.rows = cells().slice(2)
            // values of other types: no throw, shown as strings unless mapped
            class Odd { toString() { throw new Error('no') } }
            const odd = [0, false, NaN, 2, Symbol('s'), new Odd(), new Date(Number.NaN)]
            out.odd = odd.map((v) => { model.state = v; return q('state').textContent })
            return out
        })
        // the mapper array's null entry is skipped; an entry whose from is undefined matches nothing; the row of an
        // item without the property keeps the template's text at its first bind
        expect(result.first).toEqual(['None', 'Nothing', 'None', 'None', 'Started', 'Two', 'markup'])
        expect(result.mapped).toEqual(['Started', 'Ex'])
        expect(result.cleared).toEqual(['None', 'Nothing'])
        expect(result.rows).toEqual(['None', 'None', 'None', 'Two', 'markup', 'None'])
        expect(result.odd).toEqual(['0', 'false', 'NaN', 'Two', 'Symbol(s)', '[object Object]', 'Invalid Date'])
    })

    test('one-way, and a mapper with no null entry, show empty', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="m2"><table><tbody>
                <tr data-jarvis="lines"><td data-jarvis="state" data-jarvis-mapper="states">markup</td></tr></tbody></table></form>`
            jarvis.control('m2', { lines: [{ state: null }, { state: undefined }, { state: 'S' }] },
                { states: [{ from: 'S', to: 'Started' }, { from: 'null', to: 'string' }] })
            return Array.from(document.querySelectorAll('td')).map(td => td.textContent)
        })
        expect(result).toEqual(['', '', 'Started'])
    })
})

test.describe('bug 2: fields whose property the bound object does not have', () => {
    const form = `<form data-jarvis="mf" data-jarvis-bd>
        <input type="text" data-jarvis="org.name"><input type="text" data-jarvis="org.city">
        <input type="checkbox" data-jarvis="org.active"><input type="number" data-jarvis="org.size">
        <select data-jarvis="org.status" data-jarvis-options="statuses"></select>
        <table><tbody><tr><td data-jarvis="org.note"></td></tr></tbody></table>
        <div data-jarvis="org.kindRepeat"><input type="radio" name="kind" data-jarvis="org.kind"
             data-jarvis-options="kinds" data-jarvis-repeat="org.kindRepeat"></div>
        <input type="text" data-jarvis="org.addr.city"></form>`
    const statuses = [{ value: 1, name: 'One' }, { value: 2, name: 'Two' }]

    test('a new nested object: missing fields are cleared, edits write into the new object, the old one is unchanged', async ({ page }) => {
        const result = await page.evaluate(({ form, kinds, statuses }) => {
            const { jarvis, q, change, radios } = window
            document.getElementById('fixture').innerHTML = form
            const calls = []
            const model = jarvis.control('mf', { org: { name: 'A', city: 'X', active: true, size: 3, status: 2, note: 'n',
                kind: 'B', addr: { city: 'Doha' } } }, { kinds, statuses })
            const view = () => [q('org.name').value, q('org.city').value, q('org.active').checked, q('org.size').value,
                q('org.status').selectedIndex, q('org.note').textContent, radios().map(r => r[1]), q('org.addr.city').value]
            const out = { first: view() }
            const old = model.org
            model.org = { name: 'B' }
            out.replaced = view()
            change(q('org.city'), 'typed')
            change(q('org.active'), true)
            change(q('org.size'), '7')
            q('org.status').selectedIndex = 0
            change(q('org.status'))
            document.querySelectorAll('input[type=radio]')[2].click()
            change(q('org.addr.city'), 'lost')
            out.newObject = JSON.parse(JSON.stringify(model.org))
            out.oldObject = JSON.parse(JSON.stringify(old))
            // two-way with the new object: an assignment to a field it lacked shows it
            model.org.city = 'assigned'
            model.org.kind = 'A'
            out.assigned = [q('org.city').value, radios().map(r => r[1])]
            // the old object no longer changes the page
            old.city = 'stale'
            old.kind = 'B'
            out.afterOld = [q('org.city').value, radios().map(r => r[1])]
            return out
        }, { form, kinds, statuses })
        expect(result.first).toEqual(['A', 'X', true, '3', 1, 'n', [false, true, false], 'Doha'])
        expect(result.replaced).toEqual(['B', '', false, '', -1, '', [false, false, false], ''])
        expect(result.newObject).toEqual({ name: 'B', city: 'typed', active: true, size: 7, status: 1, kind: 'C' })
        expect(result.oldObject).toEqual({ name: 'A', city: 'X', active: true, size: 3, status: 2, note: 'n', kind: 'B',
            addr: { city: 'Doha' } })
        expect(result.assigned).toEqual(['assigned', [true, false, false]])
        expect(result.afterOld).toEqual(['assigned', [true, false, false]])
    })

    test('control() again, one-way and two-way: missing fields cleared and written into the new data', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q, change } = window
            const out = {}
            for (const bd of ['', ' data-jarvis-bd']) {
                document.getElementById('fixture').innerHTML = `<form data-jarvis="ca"${bd}>
                    <input type="text" data-jarvis="name"><input type="text" data-jarvis="city">
                    <label data-jarvis="caption"></label><div data-jarvis="note"></div></form>`
                const first = { name: 'a', city: 'c', caption: 'cap', note: 'n' }
                jarvis.control('ca', first)
                const second = { name: 'b' }
                const model = jarvis.control('ca', second)
                const shown = [q('name').value, q('city').value, q('caption').textContent, q('note').textContent]
                change(q('city'), 'typed')
                out[bd === '' ? 'oneWay' : 'twoWay'] = [shown, { ...second }, { ...first }, model === second]
            }
            return out
        })
        expect(result.oneWay).toEqual([['b', '', '', ''], { name: 'b', city: 'typed' },
            { name: 'a', city: 'c', caption: 'cap', note: 'n' }, true])
        expect(result.twoWay).toEqual([['b', '', '', ''], { name: 'b', city: 'typed' },
            { name: 'a', city: 'c', caption: 'cap', note: 'n' }, false])
    })

    test('a fresh control(): fields of missing top-level properties keep the markup and write into the data', async ({ page }) => {
        const result = await page.evaluate((kinds) => {
            const { jarvis, q, change, radios } = window
            const out = {}
            for (const bd of ['', ' data-jarvis-bd']) {
                document.getElementById('fixture').innerHTML = `<form data-jarvis="fr"${bd}>
                    <input type="text" data-jarvis="name" value="markup"><input type="checkbox" data-jarvis="ok" checked>
                    <textarea data-jarvis="memo">markup</textarea>
                    <select data-jarvis="pick"><option value="x">X</option><option value="y" selected>Y</option></select>
                    <div data-jarvis="kindRepeat"><input type="radio" name="kind" data-jarvis="kind"
                         data-jarvis-options="kinds" data-jarvis-repeat="kindRepeat"></div>
                    <span data-jarvis="label">span text</span>
                    <table><tbody><tr data-jarvis="lines"><td data-jarvis="x">template</td></tr></tbody></table></form>`
                const data = {}
                const model = jarvis.control('fr', data, { kinds })
                const shown = [q('name').value, q('ok').checked, q('memo').value, q('pick').selectedIndex, radios(),
                    q('label').textContent, document.querySelectorAll('tbody > tr').length, Object.keys(data)]
                change(q('name'), 'n')
                change(q('ok'), true)
                change(q('memo'), 'm')
                q('pick').value = 'x'
                change(q('pick'))
                document.querySelectorAll('input[type=radio]')[1].click()
                const written = { ...data }
                let assigned = null
                if (bd !== '') {
                    model.name = 'assigned'
                    model.pick = 'y'
                    assigned = [q('name').value, q('pick').value]
                }
                out[bd === '' ? 'oneWay' : 'twoWay'] = [shown, written, assigned]
            }
            return out
        }, kinds)
        // the markup defaults stay and are not copied into the data; a radio group repeated from options has none; the
        // row template of the missing list is left in the page as written (only a null list takes it out)
        const shown = ['markup', true, 'markup', 1, [['A', false], ['B', false], ['C', false]], 'span text', 1, []]
        const written = { name: 'n', ok: true, memo: 'm', pick: 'x', kind: 'B' }
        expect(result.oneWay).toEqual([shown, written, null])
        expect(result.twoWay).toEqual([shown, written, ['assigned', 'y']])
    })

    test('file inputs and input buttons are not fields: their selection and caption stay', async ({ page }) => {
        await page.evaluate(() => {
            document.getElementById('fixture').innerHTML = `<form data-jarvis="ff" data-jarvis-bd>
                <input type="file" data-jarvis="files"><input type="submit" data-jarvis="save" value="Save">
                <input type="text" data-jarvis="name"></form>`
        })
        await page.setInputFiles('[data-jarvis="files"]', { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('x') })
        const result = await page.evaluate(() => {
            const { jarvis, q, change } = window
            const data = { name: 'n' }
            jarvis.control('ff', data)
            jarvis.control('ff', { name: 'm', files: { length: 0 } })
            const shown = [q('files').files.length, q('save').value, q('name').value]
            change(q('files'))
            return [shown, data]
        })
        expect(result).toEqual([[1, 'Save', 'm'], { name: 'n' }])
    })

    test('a row bound again to an item that lacks a field: cleared, the edit writes into the new item', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, change } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="rr" data-jarvis-bd><table><tbody>
                <tr data-jarvis="lines"><td data-jarvis="name"></td><td><input type="text" data-jarvis="qty"></td></tr>
                </tbody></table></form>`
            const model = jarvis.control('rr', { lines: [{ name: 'a', qty: '1' }, { name: 'b', qty: '2' }] })
            const qty = (i) => document.querySelectorAll('[data-jarvis="qty"]')[i]
            const old = model.lines[0]
            model.lines[0] = { name: 'c' }
            const shown = qty(0).value
            change(qty(0), '9')
            // a new row from push with a missing field
            model.lines.push({ name: 'd' })
            const pushed = qty(2).value
            change(qty(2), '5')
            return [shown, { ...model.lines[0] }, { ...old }, pushed, { ...model.lines[2] }]
        })
        expect(result).toEqual(['', { name: 'c', qty: '9' }, { name: 'a', qty: '1' }, '', { name: 'd', qty: '5' }])
    })

    test('under a missing or null object, fields are cleared and write nothing; templates and wrappers stay', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q, change } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="dm" data-jarvis-bd>
                <input type="text" data-jarvis="org.addr.city">
                <div data-jarvis="org.box"><input type="text" data-jarvis="org.title"></div>
                <table><tbody><tr data-jarvis="org.lines"><td data-jarvis="name">template</td></tr></tbody></table></form>`
            const model = jarvis.control('dm', { org: { title: 't', addr: { city: 'Doha' }, lines: [{ name: 'l' }] } })
            const view = () => [q('org.addr.city').value, q('org.title').value, q('org.box').style.display,
                window.rowTexts()]
            const out = { first: view() }
            model.org = { title: 'u', addr: null }
            out.nullAddr = view()
            change(q('org.addr.city'), 'x')
            out.written = JSON.parse(JSON.stringify(model.org))
            model.org = { title: 'v', addr: { city: 'Muscat' } }
            out.back = view()
            return out
        })
        expect(result.first).toEqual(['Doha', 't', '', ['l']])
        expect(result.nullAddr).toEqual(['', 'u', '', []])
        expect(result.written).toEqual({ title: 'u', addr: null })
        expect(result.back).toEqual(['Muscat', 'v', '', []])
    })
})

test.describe('bug 3: control() called again on a table', () => {
    test('one-way and two-way, nested in an object: one row per item, static rows kept', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            const out = {}
            for (const bd of ['', ' data-jarvis-bd']) {
                document.getElementById('fixture').innerHTML = `<form data-jarvis="ta"${bd}><table><tbody>
                    <tr class="s"><td>head</td></tr>
                    <tr data-jarvis="lines"><td data-jarvis="name">template</td></tr>
                    <tr class="s"><td>total</td></tr></tbody></table>
                    <div id="tags"><div data-jarvis="tags"><div data-jarvis="label"></div></div></div></form>`
                const tags = () => Array.from(document.querySelectorAll('#tags > div'))
                    .filter(d => d.style.display !== 'none').map(d => d.textContent.trim())
                const steps = []
                jarvis.control('ta', { lines: [{ name: 'a' }, { name: 'b' }, { name: 'c' }], tags: [{ label: 'x' }, { label: 'y' }] })
                steps.push([window.rowTexts(), tags()])
                jarvis.control('ta', { lines: [{ name: 'd' }], tags: [{ label: 'z' }] })
                steps.push([window.rowTexts(), tags()])
                jarvis.control('ta', { lines: [], tags: [] })
                steps.push([window.rowTexts(), tags()])
                jarvis.control('ta', { lines: [{ name: 'e' }, { name: 'f' }], tags: [{ label: 'w' }] })
                steps.push([window.rowTexts(), tags()])
                jarvis.control('ta', { lines: null, tags: null })
                steps.push([window.rowTexts(), tags()])
                jarvis.control('ta', { lines: [{ name: 'g' }], tags: [{ label: 'v' }] })
                steps.push([window.rowTexts(), tags()])
                out[bd === '' ? 'oneWay' : 'twoWay'] = steps
            }
            return out
        })
        const expected = [
            [['head', 'a', 'b', 'c', 'total'], ['x', 'y']],
            [['head', 'd', 'total'], ['z']],
            [['head', 'total'], []],
            [['head', 'e', 'f', 'total'], ['w']],
            [['head', 'total'], []],
            [['head', 'g', 'total'], ['v']],
        ]
        expect(result.oneWay).toEqual(expected)
        expect(result.twoWay).toEqual(expected)
    })

    test('an array given to control() itself, one-way and two-way, a table and a repeated div', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            const out = {}
            for (const bd of ['', ' data-jarvis-bd']) {
                document.getElementById('fixture').innerHTML = `<table><tbody><tr class="s"><td>head</td></tr>
                    <tr data-jarvis="rows"${bd}><td data-jarvis="name">template</td></tr></tbody></table>
                    <div id="reps"><div data-jarvis="reps"${bd}><div data-jarvis="name"></div></div></div>`
                const reps = () => Array.from(document.querySelectorAll('#reps > div'))
                    .filter(d => d.style.display !== 'none').map(d => d.textContent.trim())
                const steps = []
                for (const items of [[{ name: 'a' }, { name: 'b' }], [{ name: 'c' }], [], [{ name: 'd' }, { name: 'e' }]]) {
                    jarvis.control('rows', items.map(i => ({ ...i })))
                    jarvis.control('reps', items.map(i => ({ ...i })))
                    steps.push([window.rowTexts(), reps()])
                }
                out[bd === '' ? 'oneWay' : 'twoWay'] = steps
            }
            return out
        })
        const expected = [[['head', 'a', 'b'], ['a', 'b']], [['head', 'c'], ['c']], [['head'], []], [['head', 'd', 'e'], ['d', 'e']]]
        expect(result.oneWay).toEqual(expected)
        expect(result.twoWay).toEqual(expected)
    })
})

test.describe('bug 4: a select with its own options and no data-jarvis-options', () => {
    test('first bind selects the option, assignment changes it, an edit writes the string value; callbacks', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q, change } = window
            const markup = (name, bd) => `<form data-jarvis="${name}"${bd}>
                <select data-jarvis="size" data-jarvis-callback="cb"><option value="1">S</option><option value="2">M</option>
                  <option value="3">L</option></select>
                <select data-jarvis="unset"><option value="a">A</option><option value="b">B</option></select>
                <select data-jarvis="none"><option value="a">A</option><option value="">-</option></select>
                <table><tbody><tr data-jarvis="lines"><td><select data-jarvis="uom"><option value="kg">kg</option>
                  <option value="g">g</option></select></td></tr></tbody></table></form>`
            const out = {}
            for (const bd of ['', ' data-jarvis-bd']) {
                document.getElementById('fixture').innerHTML = markup('hs', bd)
                const calls = []
                const data = { size: 2, unset: undefined, none: null, lines: [{ uom: 'g' }] }
                const model = jarvis.control('hs', data, { cb: (el) => calls.push(el.tagName.toLowerCase()) })
                const first = [q('size').value, q('unset').value, q('none').value, document.querySelector('[data-jarvis="uom"]').value,
                    calls.splice(0)]
                change(q('size'), '3')
                change(document.querySelector('[data-jarvis="uom"]'), 'kg')
                const edited = [data.size, model.lines[0].uom, calls.splice(0)]
                let assigned = null
                if (bd !== '') {
                    model.size = 1
                    const one = [q('size').value, calls.splice(0)]
                    model.size = null
                    model.lines[0].uom = 'g'
                    assigned = [one, q('size').selectedIndex, document.querySelector('[data-jarvis="uom"]').value]
                }
                out[bd === '' ? 'oneWay' : 'twoWay'] = [first, edited, assigned]
            }
            return out
        })
        const first = ['2', 'a', '', 'g', ['select']]
        const edited = ['3', 'kg', ['select']]
        expect(result.oneWay).toEqual([first, edited, null])
        expect(result.twoWay).toEqual([first, edited, [['1', ['select']], -1, 'g']])
    })
})

test.describe('bug 5: values that are not plain objects at the first bind', () => {
    test('a Date shows in date, datetime-local, time and text inputs, td, div and label, at bind and on assignment', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q } = window
            const out = {}
            for (const bd of ['', ' data-jarvis-bd']) {
                document.getElementById('fixture').innerHTML = `<form data-jarvis="dt"${bd}>
                    <input type="date" data-jarvis="d"><input type="datetime-local" data-jarvis="dl">
                    <input type="time" data-jarvis="t"><input type="text" data-jarvis="x"><textarea data-jarvis="ta"></textarea>
                    <table><tbody><tr><td data-jarvis="cell"></td><td data-jarvis="mapped" data-jarvis-mapper="m"></td></tr></tbody></table>
                    <div data-jarvis="box"></div><label data-jarvis="lab"></label>
                    <input type="text" data-jarvis="inst">
                    <input type="text" data-jarvis="plain.name"></form>`
                class Thing { constructor() { this.name = 'thing' } toString() { return 'a thing' } }
                const when = new Date(2026, 0, 2, 3, 4)
                const secs = new Date(2026, 0, 2, 3, 4, 5)
                const model = jarvis.control('dt', { d: when, dl: when, t: secs, x: when, ta: when, cell: when,
                    mapped: when, box: when, lab: when, inst: new Thing(), plain: new Thing() },
                    { m: [{ from: String(when), to: 'mapped date' }] })
                const view = () => [q('d').value, q('dl').value, q('t').value, q('x').value === String(when),
                    q('ta').value === String(when), q('cell').textContent === String(when), q('mapped').textContent,
                    q('box').textContent === String(when), q('lab').textContent === String(when), q('inst').value,
                    q('plain.name').value]
                const first = view()
                let assigned = null
                if (bd !== '') {
                    model.d = new Date(2025, 11, 31)
                    model.dl = new Date(2025, 11, 31, 23, 59, 30)
                    model.t = new Date(Number.NaN)
                    assigned = [q('d').value, q('dl').value, q('t').value]
                }
                out[bd === '' ? 'oneWay' : 'twoWay'] = [first, assigned]
            }
            return out
        })
        // a class instance bound to no element of its own still has its fields bound by dotted path
        const first = ['2026-01-02', '2026-01-02T03:04', '03:04:05', true, true, true, 'mapped date', true, true, 'a thing', 'thing']
        expect(result.oneWay).toEqual([first, null])
        expect(result.twoWay).toEqual([first, ['2025-12-31', '2025-12-31T23:59:30', '']])
    })
})

test.describe('bug 6: matrix items with no row or column element', () => {
    test('unknown r or c, missing element lists and odd items: no throw, ignored for display, kept in data', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            const texts = (name) => Array.from(document.querySelectorAll(`[data-jarvis="${name}"] tr`))
                .map(tr => Array.from(tr.children).map(td => td.querySelector('input') ? td.querySelector('input').value : td.textContent))
            const make = () => ({ type: 'jarvisMatrix',
                rowElements: [{ value: 1, name: 'R1' }, null], colElements: [{ value: 'a', name: 'A', type: 'integer' }],
                data: [{ r: 1, c: 'a', v: 5 }, { r: 9, c: 'a', v: 6 }, { r: 1, c: 'zz', v: 7 }, null, 3] })
            document.getElementById('fixture').innerHTML = `
                <table data-jarvis="mx" data-jarvis-dynamic-array data-jarvis-bd data-jarvis-callback="cb"></table>
                <table data-jarvis="noRows" data-jarvis-dynamic-array></table>
                <table data-jarvis="noCols" data-jarvis-dynamic-array></table>
                <table data-jarvis="badData" data-jarvis-dynamic-array></table>`
            let calls = 0
            const model = jarvis.control('mx', make(), { cb: () => { calls += 1 } })
            const out = { first: texts('mx'), callsAtBind: calls, kept: model.data.length }
            calls = 0
            model.data[1].v = 60
            model.data[2].v = 70
            out.unknownAssigned = [texts('mx'), calls, model.data[1].v]
            model.data.push({ r: 8, c: 'a', v: 1 })
            model.data[0].v = 50
            out.pushed = texts('mx')
            model.rowElements = null
            out.noRowElements = texts('mx')
            model.rowElements = [{ value: 9, name: 'R9' }]
            out.r9 = texts('mx')
            model.colElements = undefined
            out.noColElements = texts('mx')
            const m1 = make(); delete m1.rowElements
            jarvis.control('noRows', m1)
            const m2 = make(); m2.colElements = 'x'
            jarvis.control('noCols', m2)
            const m3 = make(); m3.data = { r: 1 }
            jarvis.control('badData', m3)
            out.others = [texts('noRows'), texts('noCols'), texts('badData')]
            return out
        })
        expect(result.first).toEqual([['', 'A'], ['R1', '5']])
        expect(result.callsAtBind).toBe(2)
        expect(result.kept).toBe(5)
        expect(result.unknownAssigned).toEqual([[['', 'A'], ['R1', '5']], 0, 60])
        expect(result.pushed).toEqual([['', 'A'], ['R1', '50']])
        expect(result.noRowElements).toEqual([['']])
        expect(result.r9).toEqual([['', 'A'], ['R9', '60']])
        expect(result.noColElements).toEqual([['']])
        expect(result.others).toEqual([[['']], [['']], []])
    })
})

test.describe('bug 7: radio groups with the same name in two forms', () => {
    test('assignment, clearing and clicks stay in their own form, also with different properties', async ({ page }) => {
        const result = await page.evaluate((kinds) => {
            const { jarvis, radios } = window
            const group = (name, prop) => `<form data-jarvis="${name}" data-jarvis-bd>
                <div data-jarvis="org.kindRepeat"><input type="radio" name="kind" data-jarvis="org.${prop}"
                     data-jarvis-options="kinds" data-jarvis-repeat="org.kindRepeat"></div></form>`
            document.getElementById('fixture').innerHTML = group('fa', 'kind') + group('fb', 'type')
            const formA = document.querySelector('[data-jarvis="fa"]')
            const formB = document.querySelector('[data-jarvis="fb"]')
            const a = jarvis.control('fa', { org: { kind: 'A' } }, { kinds })
            const b = jarvis.control('fb', { org: { type: 'B' } }, { kinds })
            const view = () => [radios(formA).map(r => r[1]), radios(formB).map(r => r[1])]
            const out = { first: view() }
            a.org.kind = 'C'
            out.assignedA = view()
            b.org.type = 'A'
            out.assignedB = view()
            formA.querySelectorAll('input[type=radio]')[1].click()
            out.clickA = [view(), { ...a.org }, { ...b.org }]
            formB.querySelectorAll('input[type=radio]')[2].click()
            out.clickB = [view(), { ...a.org }, { ...b.org }]
            a.org = null
            out.clearedA = view()
            formB.querySelectorAll('input[type=radio]')[0].click()
            out.afterClear = [view(), { ...b.org }]
            return out
        }, kinds)
        expect(result.first).toEqual([[true, false, false], [false, true, false]])
        expect(result.assignedA).toEqual([[false, false, true], [false, true, false]])
        expect(result.assignedB).toEqual([[false, false, true], [true, false, false]])
        expect(result.clickA).toEqual([[[false, true, false], [true, false, false]], { kind: 'B' }, { type: 'A' }])
        expect(result.clickB).toEqual([[[false, true, false], [false, false, true]], { kind: 'B' }, { type: 'C' }])
        expect(result.clearedA).toEqual([[false, false, false], [false, false, true]])
        expect(result.afterClear).toEqual([[[false, false, false], [true, false, false]], { type: 'A' }])
    })
})

test.describe('bug 8: a select-input with no options', () => {
    test('outside a table row it shows the bound name, at bind and on assignment', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q } = window
            const out = {}
            for (const [label, options] of [['no options', undefined], ['key missing', {}], ['with options',
                { picks: [{ value: 'A', name: 'Alpha' }, { value: 'B', name: 'Beta' }] }]]) {
                document.getElementById('fixture').innerHTML = `<form data-jarvis="si" data-jarvis-bd>
                    <input is="select-input" type="text" data-jarvis="pick.name" data-jarvis-options="picks">
                    <input is="select-input" type="text" data-jarvis="plain.name"></form>`
                const model = jarvis.control('si', { pick: { name: 'Alpha', value: 'A' }, plain: { name: 'P', value: 1 } }, options)
                const first = [q('pick.name').value, q('plain.name').value]
                model.pick.name = 'Beta'
                out[label] = [first, q('pick.name').value]
            }
            return out
        })
        expect(result['no options']).toEqual([['Alpha', 'P'], 'Beta'])
        expect(result['key missing']).toEqual([['Alpha', 'P'], 'Beta'])
        expect(result['with options']).toEqual([['Alpha', 'P'], 'Beta'])
    })
})

test.describe('bug 9: callbacks of read-only matrix cells', () => {
    test('each read-only cell gets the callback with its td at bind, as each editable cell does', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            const matrix = () => ({ type: 'jarvisMatrix', rowElements: [{ value: 1, name: 'R1' }, { value: 2, name: 'R2' }],
                colElements: [{ value: 'a', name: 'A' }, { value: 'b', name: 'B' }],
                data: [{ r: 1, c: 'a', v: 1 }, { r: 1, c: 'b', v: 2 }, { r: 2, c: 'a', v: 3 }] })
            document.getElementById('fixture').innerHTML = `
                <table data-jarvis="ro" data-jarvis-dynamic-array data-jarvis-ro data-jarvis-callback="cb"></table>
                <table data-jarvis="ed" data-jarvis-dynamic-array data-jarvis-callback="cb"></table>`
            const out = {}
            for (const name of ['ro', 'ed']) {
                const calls = []
                jarvis.control(name, matrix(), { cb: (el) => calls.push(el.tagName.toLowerCase() + ':' + el.textContent) })
                out[name] = calls
            }
            return out
        })
        expect(result.ro).toEqual(['td:1', 'td:2', 'tr:R112', 'td:3', 'tr:R23'])
        expect(result.ed).toEqual(['td:', 'td:', 'tr:R1', 'td:', 'tr:R2'])
    })
})

test.describe('bug 10: sanitizeCustomElements with missing data', () => {
    test('a missing or null property, no ancestor, no data and odd options: nothing thrown, the rest sanitized', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form id="sf">
                <input is="select-input" type="text" data-jarvis="missing.name" data-jarvis-options="opts">
                <input is="select-input" type="text" data-jarvis="nothing.name" data-jarvis-options="opts">
                <input is="select-input" type="text" data-jarvis-options="opts">
                <input is="select-input" type="text" data-jarvis="odd.name" data-jarvis-options="notArray">
                <input is="select-input" type="text" data-jarvis="status.name" data-jarvis-options="opts"></form>`
            const data = { nothing: null, odd: { name: 'o', value: 1 }, status: { name: '', value: 2 } }
            const options = { opts: [null, 7, { value: 2, name: 'Two' }], notArray: { value: 1 } }
            jarvis.sanitizeCustomElements('#sf', data, options)
            jarvis.sanitizeCustomElements('#nowhere', data, options)
            jarvis.sanitizeCustomElements('#sf', null, options)
            jarvis.sanitizeCustomElements('#sf', undefined, undefined)
            return data
        })
        expect(result).toEqual({ nothing: null, odd: { name: 'o', value: 1 }, status: { name: 'Two', value: 2 } })
    })
})

test.describe('the same kinds of fault elsewhere', () => {
    test('null radio options, null select-input options, copyObject without the target structure', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q, change } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="sc" data-jarvis-bd>
                <div data-jarvis="kindRepeat"><input type="radio" name="kind" data-jarvis="kind"
                     data-jarvis-options="kinds" data-jarvis-repeat="kindRepeat"></div>
                <input is="select-input" type="text" data-jarvis="pick.name" data-jarvis-options="picks"></form>`
            const model = jarvis.control('sc', { kind: 'A', pick: { name: 'Alpha', value: 'A' } },
                { kinds: [null, { value: 'A', name: 'Alpha' }], picks: [null, { value: 'B', name: 'Beta' }] })
            const radios = window.radios()
            change(q('pick.name'), 'Beta')
            const target = { a: 1 }
            jarvis.copyObject({ a: 2, nested: { b: 3 } }, target)
            jarvis.copyObject(null, target)
            jarvis.copyObject({ a: 4 }, null)
            return [radios, { ...model.pick }, target]
        })
        expect(result).toEqual([[['', false], ['A', true]], { name: 'Beta', value: 'B' }, { a: 2 }])
    })

    test('a select whose property is missing selects none, also with data that has no prototype', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="np">
                <select data-jarvis="org.status" data-jarvis-options="statuses"></select></form>
                <select data-jarvis="direct" data-jarvis-options="statuses"></select>`
            const statuses = [{ value: 1, name: 'One' }, { value: 2, name: 'Two' }]
            const org = Object.create(null)
            org.name = 'n'
            jarvis.control('np', { org }, { statuses })
            // a select given to control() itself, with data that has no property of its name
            const direct = Object.create(null)
            direct.other = 1
            jarvis.control('direct', direct, { statuses })
            return [q('org.status').options.length, q('org.status').selectedIndex, q('direct').selectedIndex]
        })
        expect(result).toEqual([2, -1, -1])
    })

    test('an array\'s field permissions apply to its own rows and repeats, not to the rest of the page', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="pa">
                <table><tbody><tr data-jarvis="lines"><td><button type="button" data-jarvis-display="row.delete">x</button></td></tr>
                  </tbody></table>
                <div id="tags"><div data-jarvis="tags"><button type="button" data-jarvis-display="tag.remove">x</button></div></div>
                </form>
                <button type="button" id="outRow" data-jarvis-display="row.delete">elsewhere</button>
                <button type="button" id="outTag" data-jarvis-display="tag.remove">elsewhere</button>`
            const lines = [{}, {}]
            lines.privConfig = { 'row.delete': 'hidden' }
            const tags = [{}]
            tags.privConfig = { 'tag.remove': 'readonly' }
            jarvis.control('pa', { lines, tags })
            const shown = (sel) => Array.from(document.querySelectorAll(sel)).map(b => [b.style.display, b.disabled])
            return [shown('tbody button'), shown('#tags > div:not([style*="none"]) button'), shown('#outRow'), shown('#outTag')]
        })
        expect(result).toEqual([[['none', false], ['none', false]], [['', true]], [['', false]], [['', false]]])
    })

    test('the default adapter reads an envelope made without a prototype', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            jarvis.setTransport(async () => {
                const body = Object.create(null)
                Object.assign(body, { httpHeaders: null, httpStatusCode: 200, message: null, data: { ok: 1 }, otherParams: null })
                return body
            })
            try {
                return await jarvis.fetch({ url: '/stub/np', inputJson: true }, {})
            } finally {
                jarvis.setTransport(undefined)
            }
        })
        expect(result).toEqual({ ok: 1 })
    })
})
