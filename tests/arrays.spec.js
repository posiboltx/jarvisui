// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Browser tests of bound arrays: the plain array methods (push, pop, shift, unshift, splice, sort, reverse, fill,
// copyWithin), length and index assignment, on table rows and on a repeated div; per-field two-way binding of
// inserted rows; callbacks and per-row field permissions on inserted rows; the jarvisPush / jarvisSplice aliases;
// arrays and objects bound to a custom component; matrix values.
import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
    await page.goto('/tests/harness.html')
    await page.waitForFunction(() => window.harness !== undefined)
    await page.evaluate(() => {
        const { jarvis } = window
        // A two-way form with a line grid: a text cell, an input with a field permission, a button
        window.grid = (lines, options = {}) => {
            document.getElementById('fixture').innerHTML = `
                <form data-jarvis="grid" data-jarvis-bd>
                  <table data-jarvis="tbl"><thead><tr><th>Name</th><th>Qty</th><th></th></tr></thead><tbody>
                    <tr data-jarvis="lines" data-jarvis-callback="cb">
                      <td data-jarvis="name"></td>
                      <td><input type="text" data-jarvis="qty" data-jarvis-display="qty"></td>
                      <td><button type="button" data-jarvis-display="del"><span class="inner">x</span></button></td>
                    </tr></tbody></table>
                </form>`
            window.rowCalls = []
            return jarvis.control('grid', { lines, other: [{ a: 1 }] }, { cb: (tr) => window.rowCalls.push(tr), ...options })
        }
        window.trs = () => Array.from(document.querySelectorAll('table[data-jarvis="tbl"] > tbody > tr'))
        window.names = () => window.trs().map(tr => tr.querySelector('[data-jarvis="name"]').textContent)
        window.indexes = () => window.trs().map(tr => [jarvis.rowIndex(tr), jarvis.rowIndex(tr.querySelector('.inner'))])
        // Each row's rowData is the item at its index
        window.rowDataAgrees = (arr) => window.trs().every((tr, i) => jarvis.rowData(tr) === arr[i]
            && jarvis.rowData(tr.querySelector('.inner')) === arr[i])
        window.items = (...names) => names.map(name => ({ name }))
    })
})

test.describe('bound arrays on table rows', () => {
    test('push, unshift, splice: rows, order, rowIndex, return values, existing rows kept', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { grid, trs, names, indexes, items, rowDataAgrees } = window
            const model = grid(items('a', 'b', 'c'))
            const lines = model.lines
            const [trA, trB, trC] = trs()
            const out = {}
            out.push = lines.push(...items('d', 'e'))
            out.afterPush = { names: names(), indexes: indexes(), kept: trs()[0] === trA && trs()[1] === trB && trs()[2] === trC }
            out.unshift = lines.unshift(...items('z'))
            out.afterUnshift = { names: names(), indexes: indexes(), kept: trs()[1] === trA && trs()[3] === trC }
            const removed = lines.splice(2, 2, ...items('x', 'y', 'w'))
            out.splice = removed.map(r => r.name)
            out.afterSplice = { names: names(), indexes: indexes(), kept: trs()[1] === trA && !trs().includes(trB) }
            out.spliceNoArgs = lines.splice().length
            out.spliceToEnd = lines.splice(-2).map(r => r.name)
            out.afterToEnd = { names: names(), indexes: indexes() }
            out.length = lines.length
            out.agrees = rowDataAgrees(lines)
            return out
        })
        expect(result.push).toBe(5)
        expect(result.afterPush).toEqual({ names: ['a', 'b', 'c', 'd', 'e'], indexes: [[0, 0], [1, 1], [2, 2], [3, 3], [4, 4]], kept: true })
        expect(result.unshift).toBe(6)
        expect(result.afterUnshift.names).toEqual(['z', 'a', 'b', 'c', 'd', 'e'])
        expect(result.afterUnshift.indexes).toEqual([[0, 0], [1, 1], [2, 2], [3, 3], [4, 4], [5, 5]])
        expect(result.afterUnshift.kept).toBe(true)
        expect(result.splice).toEqual(['b', 'c'])
        expect(result.afterSplice.names).toEqual(['z', 'a', 'x', 'y', 'w', 'd', 'e'])
        expect(result.afterSplice.indexes).toEqual([[0, 0], [1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6]])
        expect(result.afterSplice.kept).toBe(true)
        expect(result.spliceNoArgs).toBe(0)
        expect(result.spliceToEnd).toEqual(['d', 'e'])
        expect(result.afterToEnd).toEqual({ names: ['z', 'a', 'x', 'y', 'w'], indexes: [[0, 0], [1, 1], [2, 2], [3, 3], [4, 4]] })
        expect(result.length).toBe(5)
        expect(result.agrees).toBe(true)
    })

    test('pop and shift remove one row and return the item; empty array gives undefined', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { grid, trs, names, indexes, items } = window
            const model = grid(items('a', 'b', 'c'))
            const lines = model.lines
            const second = trs()[1]
            const popped = lines.pop()
            const shifted = lines.shift()
            const after = { names: names(), indexes: indexes(), kept: trs()[0] === second }
            lines.pop()
            const empty = { pop: lines.pop(), shift: lines.shift(), rows: trs().length, length: lines.length }
            return { popped: popped.name, shifted: shifted.name, after, empty }
        })
        expect(result.popped).toBe('c')
        expect(result.shifted).toBe('a')
        expect(result.after).toEqual({ names: ['b'], indexes: [[0, 0]], kept: true })
        expect(result.empty).toEqual({ pop: undefined, shift: undefined, rows: 0, length: 0 })
    })

    test('sort, reverse, fill, copyWithin rebind the rows in place and return the array', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { grid, trs, names, indexes, items, rowDataAgrees } = window
            const model = grid(items('c', 'a', 'd', 'b'))
            const lines = model.lines
            const nodes = trs()
            const same = () => trs().length === nodes.length && trs().every((tr, i) => tr === nodes[i])
            const out = {}
            out.sortReturnsArray = lines.sort((x, y) => x.name.localeCompare(y.name)) === lines
            out.sorted = { names: names(), indexes: indexes(), same: same(), agrees: rowDataAgrees(lines) }
            out.reverseReturnsArray = lines.reverse() === lines
            out.reversed = { names: names(), same: same(), agrees: rowDataAgrees(lines) }
            out.fillReturnsArray = lines.fill({ name: 'f' }, 1, 3) === lines
            out.filled = { names: names(), same: same(), agrees: rowDataAgrees(lines) }
            out.copyReturnsArray = lines.copyWithin(0, 3) === lines
            out.copied = { names: names(), indexes: indexes(), same: same(), agrees: rowDataAgrees(lines) }
            return out
        })
        expect(result.sortReturnsArray).toBe(true)
        expect(result.sorted).toEqual({ names: ['a', 'b', 'c', 'd'], indexes: [[0, 0], [1, 1], [2, 2], [3, 3]], same: true, agrees: true })
        expect(result.reverseReturnsArray).toBe(true)
        expect(result.reversed).toEqual({ names: ['d', 'c', 'b', 'a'], same: true, agrees: true })
        expect(result.fillReturnsArray).toBe(true)
        expect(result.filled).toEqual({ names: ['d', 'f', 'f', 'a'], same: true, agrees: true })
        expect(result.copyReturnsArray).toBe(true)
        expect(result.copied).toEqual({ names: ['a', 'f', 'f', 'a'], indexes: [[0, 0], [1, 1], [2, 2], [3, 3]], same: true, agrees: true })
    })

    test('length shrinks the rows, to n and to 0; an index past the end appends; an index rebinds its row', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { grid, trs, names, indexes, items } = window
            const model = grid(items('a', 'b', 'c', 'd'))
            const lines = model.lines
            const first = trs()[0]
            lines.length = 2
            const toTwo = { names: names(), kept: trs()[0] === first }
            lines.length = 5                     // growing adds holes: one empty row each (rows and items stay 1:1)
            const grown = trs().length
            lines.length = 2
            lines[lines.length] = { name: 'e' }
            const appended = { names: names(), indexes: indexes() }
            lines[0] = { name: 'A' }
            const assigned = { names: names(), kept: trs()[0] === first }
            lines[0].name = 'A2'                 // the assigned item is observable
            const assignedField = names()[0]
            lines.length = 0
            return { toTwo, grown, appended, assigned, assignedField, empty: trs().length, length: lines.length }
        })
        expect(result.toTwo).toEqual({ names: ['a', 'b'], kept: true })
        expect(result.grown).toBe(5)
        expect(result.appended).toEqual({ names: ['a', 'b', 'e'], indexes: [[0, 0], [1, 1], [2, 2]] })
        expect(result.assigned).toEqual({ names: ['A', 'b', 'e'], kept: true })
        expect(result.assignedField).toBe('A2')
        expect(result.empty).toBe(0)
        expect(result.length).toBe(0)
    })

    test('rows added later are two-way per field, like the rows of the first bind', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, grid, trs, names } = window
            const model = grid([{ name: 'a', qty: 1 }])
            const lines = model.lines
            lines.push({ name: 'pushed', qty: 2 })
            lines.unshift({ name: 'unshifted', qty: 3 })
            lines.splice(1, 0, { name: 'spliced', qty: 4 })
            lines.jarvisPush({ name: 'aliased', qty: 5 })
            lines.jarvisSplice(0, 0, { name: 'aliasInserted', qty: 6 })
            lines[lines.length] = { name: 'appended', qty: 7 }
            // object to page
            lines.forEach((line, i) => { line.name = `n${i}`; line.qty = i * 10 })
            const shown = { names: names(), qtys: trs().map(tr => tr.querySelector('input').value) }
            // page to object
            const inputs = trs().map(tr => tr.querySelector('input'))
            inputs.forEach((input, i) => {
                input.value = `v${i}`
                input.dispatchEvent(new Event('change', { bubbles: true }))
            })
            const written = lines.map(l => l.qty)
            const sameObject = trs().every((tr, i) => jarvis.rowData(tr) === lines[i])
            return { shown, written, sameObject, count: lines.length }
        })
        expect(result.count).toBe(7)
        expect(result.shown.names).toEqual(['n0', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6'])
        expect(result.shown.qtys).toEqual(['0', '10', '20', '30', '40', '50', '60'])
        expect(result.written).toEqual(['v0', 'v1', 'v2', 'v3', 'v4', 'v5', 'v6'])
        expect(result.sameObject).toBe(true)
    })

    test('inserted rows get the row callback and the per-row field permissions', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { grid, trs } = window
            const lines = [{ name: 'a', withinAccessScope: true }]
            lines.privConfig = { qty: 'readonly', del: 'editable' }
            const model = grid(lines)
            const before = window.rowCalls.length
            model.lines.push({ name: 'in', withinAccessScope: true }, { name: 'out', withinAccessScope: false })
            model.lines.splice(0, 0, { name: 'first', withinAccessScope: false })
            const calledWith = window.rowCalls.slice(before).map(tr => tr.querySelector('[data-jarvis="name"]').textContent)
            const state = trs().map(tr => ({
                qtyDisabled: tr.querySelector('input').hasAttribute('disabled'),
                delHidden: tr.querySelector('button').style.display === 'none',
            }))
            return { firstBind: before, calledWith, state }
        })
        expect(result.firstBind).toBe(1)
        expect(result.calledWith).toEqual(['in', 'out', 'first'])
        expect(result.state).toEqual([
            { qtyDisabled: true, delHidden: true },     // first: outside the access scope
            { qtyDisabled: true, delHidden: false },    // a (first bind)
            { qtyDisabled: true, delHidden: false },    // in
            { qtyDisabled: true, delHidden: true },     // out
        ])
    })

    test('the methods are the same function each time; unbound arrays keep the native ones; JSON is unchanged', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { grid } = window
            const data = [{ name: 'a', qty: 1 }, { name: 'b', qty: 2 }]
            const json = JSON.stringify(data)
            const model = grid(data)
            const lines = model.lines
            const names = ['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin']
            const unbound = [1, 2]
            unbound.push(3)
            return {
                stable: names.every(n => lines[n] === lines[n]),
                wrapped: names.every(n => lines[n] !== Array.prototype[n]),
                functionName: lines.push.name,
                otherNative: names.every(n => model.other[n] === Array.prototype[n]),
                unbound,
                json: JSON.stringify(lines) === json,
                keys: Object.keys(lines),
                forIn: (() => { const k = []; for (const key in lines) k.push(key); return k })(),
                aliases: typeof lines.jarvisPush === 'function' && typeof lines.jarvisSplice === 'function',
                isArray: Array.isArray(lines),
            }
        })
        expect(result.stable).toBe(true)
        expect(result.wrapped).toBe(true)
        expect(result.functionName).toBe('push')
        expect(result.otherNative).toBe(true)
        expect(result.unbound).toEqual([1, 2, 3])
        expect(result.json).toBe(true)
        expect(result.keys).toEqual(['0', '1'])
        expect(result.forIn).toEqual(['0', '1'])
        expect(result.aliases).toBe(true)
        expect(result.isArray).toBe(true)
    })

    test('jarvisPush and jarvisSplice keep their semantics', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { grid, names, indexes, items } = window
            const model = grid(items('a', 'b', 'c', 'd', 'e'))
            const lines = model.lines
            const out = {}
            out.pushReturns = lines.jarvisPush({ name: 'f' })
            out.afterPush = names()
            out.removeOneReturns = lines.jarvisSplice(1)                 // count defaults to 1
            out.afterRemoveOne = names()
            lines.jarvisSplice(1, 2)
            out.afterRemoveTwo = names()
            lines.jarvisSplice(1, 5, { name: 'x' })                     // with a value: inserts, removes nothing
            out.afterInsert = names()
            lines.jarvisSplice(0, 0, { name: 'first' })
            out.afterInsertFirst = names()
            lines.jarvisSplice(undefined, 0, { name: 'last' })          // no index: at the end
            out.afterInsertLast = names()
            lines.jarvisSplice(undefined)                                // no index, no value: nothing
            lines.jarvisSplice(lines.length)                             // past the end: nothing
            out.unchanged = names()
            out.indexes = indexes()
            out.data = lines.map(l => l.name)
            return out
        })
        expect(result.pushReturns).toBeUndefined()
        expect(result.afterPush).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
        expect(result.removeOneReturns).toBeUndefined()
        expect(result.afterRemoveOne).toEqual(['a', 'c', 'd', 'e', 'f'])
        expect(result.afterRemoveTwo).toEqual(['a', 'e', 'f'])
        expect(result.afterInsert).toEqual(['a', 'x', 'e', 'f'])
        expect(result.afterInsertFirst).toEqual(['first', 'a', 'x', 'e', 'f'])
        expect(result.afterInsertLast).toEqual(['first', 'a', 'x', 'e', 'f', 'last'])
        expect(result.unchanged).toEqual(['first', 'a', 'x', 'e', 'f', 'last'])
        expect(result.indexes).toEqual([[0, 0], [1, 1], [2, 2], [3, 3], [4, 4], [5, 5]])
        expect(result.data).toEqual(result.unchanged)
    })

    test('an array given to control() itself, on a table row with data-jarvis-bd', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<table><tbody>
                <tr data-jarvis="rootRows" data-jarvis-bd><td data-jarvis="name"></td></tr></tbody></table>`
            const rows = jarvis.control('rootRows', [{ name: 'a' }])
            rows.push({ name: 'b' })
            rows[1].name = 'b2'
            rows.unshift({ name: 'z' })
            return Array.from(document.querySelectorAll('tbody > tr')).map(tr => tr.textContent.trim())
        })
        expect(result).toEqual(['z', 'a', 'b2'])
    })
})

test.describe('bound arrays on a repeated div', () => {
    test('each method and assignment redraws the repeats', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            harness.mount('fx-div')
            const model = jarvis.control('cards', { items: [{ label: 'b' }, { label: 'a' }] }, {})
            const items = model.items
            const shown = () => Array.from(document.querySelectorAll('[data-jarvis="items"]'))
                .filter(el => el.style.display !== 'none').map(el => el.querySelector('[data-jarvis="label"]').textContent)
            const out = {}
            out.push = items.push({ label: 'c' }); out.afterPush = shown()
            out.unshift = items.unshift({ label: 'z' }); out.afterUnshift = shown()
            out.splice = items.splice(1, 1).map(i => i.label); out.afterSplice = shown()
            out.pop = items.pop().label; out.afterPop = shown()
            out.shift = items.shift().label; out.afterShift = shown()
            items.push({ label: 'd' }, { label: 'c' })
            out.sort = items.sort((x, y) => x.label.localeCompare(y.label)) === items; out.afterSort = shown()
            out.reverse = items.reverse() === items; out.afterReverse = shown()
            items.fill({ label: 'f' }, 2); out.afterFill = shown()
            items.copyWithin(0, 2); out.afterCopy = shown()
            items[items.length] = { label: 'g' }; out.afterAppend = shown()
            items[items.length] = { label: 'h' }; out.afterAppendAgain = shown()
            items[3].label = 'G'; out.afterField = shown()   // a repeat is two-way per field
            items.length = 1; out.afterLength = shown()
            items.length = 0; out.afterEmpty = shown()
            return out
        })
        expect(result.push).toBe(3)
        expect(result.afterPush).toEqual(['b', 'a', 'c'])
        expect(result.unshift).toBe(4)
        expect(result.afterUnshift).toEqual(['z', 'b', 'a', 'c'])
        expect(result.splice).toEqual(['b'])
        expect(result.afterSplice).toEqual(['z', 'a', 'c'])
        expect(result.pop).toBe('c')
        expect(result.afterPop).toEqual(['z', 'a'])
        expect(result.shift).toBe('z')
        expect(result.afterShift).toEqual(['a'])
        expect(result.sort).toBe(true)
        expect(result.afterSort).toEqual(['a', 'c', 'd'])
        expect(result.reverse).toBe(true)
        expect(result.afterReverse).toEqual(['d', 'c', 'a'])
        expect(result.afterFill).toEqual(['d', 'c', 'f'])
        expect(result.afterCopy).toEqual(['f', 'c', 'f'])
        expect(result.afterAppend).toEqual(['f', 'c', 'f', 'g'])
        expect(result.afterAppendAgain).toEqual(['f', 'c', 'f', 'g', 'h'])
        expect(result.afterField).toEqual(['f', 'c', 'f', 'G', 'h'])
        expect(result.afterLength).toEqual(['f'])
        expect(result.afterEmpty).toEqual([])
    })
})

test.describe('custom components', () => {
    test('an array and an object reach render, both ways', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            const renders = []
            class Spy extends HTMLElement {
                render(value) { renders.push(value); this.current = value }
                get value() { return this.current }
                commit(value) { this.current = value; this.dispatchEvent(new Event('change', { bubbles: true })) }
            }
            jarvis.registerCustomComponent('test-spy', Spy)
            document.getElementById('fixture').innerHTML = `<form data-jarvis="spyForm" data-jarvis-bd>
                <test-spy data-jarvis="tags"></test-spy><test-spy data-jarvis="range"></test-spy>
                <input type="text" data-jarvis="org.name"></form>`
            const model = jarvis.control('spyForm', { tags: ['x'], range: { from: 1, to: 2 }, org: { name: 'O' } })
            const first = JSON.stringify(renders)
            model.tags = ['y']
            model.range = { from: 3, to: 4 }
            const assigned = JSON.stringify(renders.slice(2))
            const [tags, range] = document.querySelectorAll('test-spy')
            tags.commit(['y', 'z'])
            range.commit({ from: 5, to: 6 })
            return { first, assigned, tags: model.tags, range: model.range,
                org: document.querySelector('[data-jarvis="org.name"]').value }
        })
        expect(JSON.parse(result.first)).toEqual([['x'], { from: 1, to: 2 }])
        expect(JSON.parse(result.assigned)).toEqual([['y'], { from: 3, to: 4 }])
        expect(result.tags).toEqual(['y', 'z'])
        expect(result.range).toEqual({ from: 5, to: 6 })
        expect(result.org).toBe('O')                 // an object without a component is still bound by its properties
    })
})

test.describe('matrix values', () => {
    test('a refused value keeps the old v; integer and number cells store Numbers, others strings', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            harness.mount('fx-matrix')
            const matrix = {
                type: 'jarvisMatrix',
                rowElements: [{ value: 'r1', name: 'R1' }],
                colElements: [{ value: 'i', name: 'Int', type: 'integer' }, { value: 'n', name: 'Num', type: 'number' },
                    { value: 't', name: 'Text', type: 'text' }],
                data: [{ r: 'r1', c: 'i', v: 5 }, { r: 'r1', c: 'n', v: 1.5 }, { r: 'r1', c: 't', v: 'x' }],
            }
            jarvis.control('matrix', matrix, {})
            const [int, num, text] = document.querySelectorAll('[data-jarvis="matrix"] tbody input')
            const change = (input, value) => { input.value = value; input.dispatchEvent(new Event('change')) }
            const out = {}
            change(int, '2.5')
            out.intRefused = { shown: int.value, v: matrix.data[0].v }
            change(int, 'abc')
            out.intRefusedAgain = { shown: int.value, v: matrix.data[0].v }
            change(int, '7')
            out.intAccepted = matrix.data[0].v
            change(int, '')
            out.intEmpty = matrix.data[0].v
            change(num, '2.25')
            out.numAccepted = matrix.data[1].v
            change(text, '12')
            out.text = matrix.data[2].v
            return out
        })
        expect(result.intRefused).toEqual({ shown: '5', v: 5 })
        expect(result.intRefusedAgain).toEqual({ shown: '5', v: 5 })
        expect(result.intAccepted).toBe(7)
        expect(result.intEmpty).toBeNull()
        expect(result.numAccepted).toBe(2.25)
        expect(result.text).toBe('12')
    })
})
