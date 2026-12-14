// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Browser tests of release() of part of a bound form followed by control() of the form again: with the same model, then
// with a new model, then changes to both models and edits in the page. One test per structure release() puts back:
// div repeats (nested ones included), table rows, repeated radios, a matrix, selects filled from options (single and
// multiple) and a custom component.
import { test, expect } from '@playwright/test'

let errors
test.beforeEach(async ({ page }) => {
    errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()) })
    await page.goto('/tests/harness.html')
    await page.waitForFunction(() => window.harness !== undefined)
    await page.evaluate(() => {
        window.host = document.getElementById('fixture')
        window.$ = (id) => document.getElementById(id)
        window.texts = (selector) => Array.from(document.querySelectorAll(selector)).map(e => e.textContent)
        window.edit = (el, value) => {
            if (value !== undefined) el.value = value
            el.dispatchEvent(new Event('change', { bubbles: true }))
        }
        // release(#sub) → control(f, same model) → control(f, new model): what `read` shows after each step and after
        // `mutate` on the model then bound (the old model's mutations must change nothing)
        window.cycle = (markup, first, second, options, read, mutate) => {
            const { jarvis, host, $ } = window
            host.innerHTML = `<form data-jarvis="f" data-jarvis-bd><input id="a" data-jarvis="a"><div id="sub">${markup}</div></form>`
            const m1 = jarvis.control('f', first(), options)
            const out = { bound: read(m1) }
            out.released = jarvis.release($('sub'))
            mutate(m1, 'released')
            out.afterRelease = read(m1)
            const again = jarvis.control('f', m1, options)
            out.same = again === m1
            out.rebound = read(m1)
            mutate(m1, 'm1')
            out.m1Mutated = read(m1)
            const m2 = jarvis.control('f', second(), options)
            out.second = read(m2)
            mutate(m1, 'stale')
            out.afterStale = read(m2)
            mutate(m2, 'm2')
            out.m2Mutated = read(m2)
            window.lastModels = [m1, m2]
            return out
        }
    })
})

test.afterEach(() => {
    expect(errors).toEqual([])
})

test.describe('release(part) then control(form) again, same model then a new one', () => {
    test('a div repeat (the label shows the item) with a nested div repeat in each repeat', async ({ page }) => {
        const result = await page.evaluate(() => {
            const markup = `<div class="rep" data-jarvis="reps" data-jarvis-bd><label class="t" data-jarvis="t"></label>
                <div class="kid" data-jarvis="kids" data-jarvis-bd><label data-jarvis="k"></label></div></div>`
            const read = () => Array.from(document.querySelectorAll('#sub > .rep')).map(rep => [rep.querySelector('.t').textContent,
                Array.from(rep.querySelectorAll('.kid')).map(k => k.textContent)])
            const mutate = (m, tag) => {
                m.reps.push({ t: tag, kids: [{ k: tag + 'k' }] })
                if (m.reps.length > 0) m.reps[0].kids.push({ k: tag + '+' })
            }
            return window.cycle(markup, () => ({ a: 1, reps: [{ t: 'r1', kids: [{ k: 'k1' }] }] }),
                () => ({ a: 2, reps: [{ t: 'n1', kids: [] }] }), undefined, read, mutate)
        })
        expect(result).toEqual({
            bound: [['r1', ['k1']]],
            released: 1,
            // the template as written, with its nested template
            afterRelease: [['', ['']]],
            same: true,
            rebound: [['r1', ['k1', 'released+']], ['released', ['releasedk']]],
            m1Mutated: [['r1', ['k1', 'released+', 'm1+']], ['released', ['releasedk']], ['m1', ['m1k']]],
            second: [['n1', []]],
            afterStale: [['n1', []]],
            m2Mutated: [['n1', ['m2+']], ['m2', ['m2k']]],
        })
    })

    test('a div repeat whose items hold a span (not written to): the repeats are drawn', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host, $ } = window
            host.innerHTML = '<form data-jarvis="f" data-jarvis-bd><div id="sub"><div class="rep" data-jarvis="reps" data-jarvis-bd><span data-jarvis="t"></span></div></div></form>'
            const m = jarvis.control('f', { reps: [{ t: 'r1' }] })
            const items = () => Array.from(document.querySelectorAll('.rep')).map(r => jarvis.rowData(r)?.t ?? 'template')
            jarvis.release($('sub'))
            const released = items()
            jarvis.control('f', m)
            const rebound = items()
            m.reps.push({ t: 'r2' })
            return { released, rebound, pushed: items(), anchors: $('sub').innerHTML.split('jarvis repeats').length - 1 }
        })
        expect(result).toEqual({ released: ['template'], rebound: ['r1'], pushed: ['r1', 'r2'], anchors: 1 })
    })

    test('table rows (guard)', async ({ page }) => {
        const result = await page.evaluate(() => {
            const markup = '<table><tbody id="tb"><tr data-jarvis="lines"><td data-jarvis="p"></td><td><input data-jarvis="q"></td></tr></tbody></table>'
            const read = () => Array.from(document.querySelectorAll('#tb tr')).map(tr => tr.textContent + '/' + (tr.querySelector('input').value))
            const mutate = (m, tag) => {
                m.lines.push({ p: tag, q: 1 })
                m.lines[0].q = tag
            }
            const out = window.cycle(markup, () => ({ a: 1, lines: [{ p: 'x', q: 0 }] }), () => ({ a: 2, lines: [{ p: 'y', q: 5 }] }),
                undefined, read, mutate)
            window.edit(document.querySelector('#tb input'), 'typed')
            out.edited = [window.lastModels[0].lines[0].q, window.lastModels[1].lines[0].q]
            return out
        })
        expect(result).toEqual({
            bound: ['x/0'],
            released: 1,
            afterRelease: ['/'],
            same: true,
            rebound: ['x/released', 'released/1'],
            m1Mutated: ['x/m1', 'released/1', 'm1/1'],
            second: ['y/5'],
            afterStale: ['y/5'],
            m2Mutated: ['y/m2', 'm2/1'],
            edited: ['stale', 'typed'],
        })
    })

    test('radios repeated from options', async ({ page }) => {
        const kinds = [{ value: 'A', name: 'Alpha' }, { value: 'B', name: 'Beta' }, { value: 'C', name: 'Gamma' }]
        const result = await page.evaluate((kinds) => {
            const markup = `<div data-jarvis="kindRepeat"><input type="radio" name="kind" data-jarvis="kind"
                data-jarvis-options="kinds" data-jarvis-repeat="kindRepeat"></div>`
            const read = () => Array.from(document.querySelectorAll('#sub input[type=radio]')).map(r => r.value + (r.checked ? '*' : ''))
            const mutate = (m, tag) => { m.kind = tag === 'm2' ? 'A' : 'C' }
            const out = window.cycle(markup, () => ({ a: 1, kind: 'B' }), () => ({ a: 2, kind: 'B' }), { kinds }, read, mutate)
            document.querySelectorAll('#sub input[type=radio]')[2].click()
            out.clicked = [window.lastModels[0].kind, window.lastModels[1].kind]
            out.groups = new Set(Array.from(document.querySelectorAll('#sub input[type=radio]')).map(r => r.name)).size
            return out
        }, kinds)
        expect(result).toEqual({
            bound: ['A', 'B*', 'C'],
            released: 1,
            // the radio template as written (no value attribute)
            afterRelease: ['on'],
            same: true,
            rebound: ['A', 'B', 'C*'],
            m1Mutated: ['A', 'B', 'C*'],
            second: ['A', 'B*', 'C'],
            afterStale: ['A', 'B*', 'C'],
            m2Mutated: ['A*', 'B', 'C'],
            clicked: ['C', 'C'],
            groups: 1,
        })
    })

    test('a two-way matrix', async ({ page }) => {
        const result = await page.evaluate(() => {
            const markup = '<table id="mx" data-jarvis="stock" data-jarvis-dynamic-array data-jarvis-bd></table>'
            const matrix = (v) => ({ type: 'jarvisMatrix', rowElements: [{ value: 1, name: 'R1' }, { value: 2, name: 'R2' }],
                colElements: [{ value: 1, name: 'C1' }], data: [{ r: 1, c: 1, v }] })
            const read = () => Array.from(document.querySelectorAll('#mx input')).map(i => i.value)
            const mutate = (m, tag) => {
                m.stock.data[0].v = tag.length
                m.stock.data.push({ r: 2, c: 1, v: tag.length * 10 })
            }
            const out = window.cycle(markup, () => ({ a: 1, stock: matrix(5) }), () => ({ a: 2, stock: matrix(7) }), undefined, read, mutate)
            window.edit(document.querySelector('#mx input'), '9')
            out.edited = [window.lastModels[0].stock.data[0].v, window.lastModels[1].stock.data[0].v]
            return out
        })
        expect(result).toEqual({
            bound: ['5'],
            released: 1,
            afterRelease: ['5'],
            same: true,
            rebound: ['8', '80'],
            m1Mutated: ['2', '80'],
            second: ['7'],
            afterStale: ['7'],
            m2Mutated: ['2', '20'],
            // a cell of a column with no type writes the text
            edited: [5, '9'],
        })
    })

    test('selects filled from options, single and multiple', async ({ page }) => {
        const opts = [{ value: 1, name: 'One' }, { value: 2, name: 'Two' }, { value: 3, name: 'Three' }]
        const result = await page.evaluate((opts) => {
            const markup = `<select id="s" data-jarvis="s" data-jarvis-options="opts"></select>
                <select id="ms" multiple data-jarvis="ms" data-jarvis-options="opts"></select>`
            const sel = (s) => Array.from(s.selectedOptions).map(o => o.value).join(',')
            const read = () => [window.$('s').options.length, sel(window.$('s')), window.$('ms').options.length, sel(window.$('ms'))]
            const mutate = (m, tag) => {
                m.s = tag === 'm2' ? 1 : 3
                m.ms = tag === 'm2' ? [1] : [2, 3]
            }
            const out = window.cycle(markup, () => ({ a: 1, s: 2, ms: [1, 2] }), () => ({ a: 2, s: 2, ms: [3] }), { opts }, read, mutate)
            window.edit(window.$('s'), '3')
            out.edited = [window.lastModels[0].s, window.lastModels[1].s]
            return out
        }, opts)
        expect(result).toEqual({
            bound: [3, '2', 3, '1,2'],
            released: 1,
            afterRelease: [3, '2', 3, '1,2'],
            same: true,
            rebound: [3, '3', 3, '2,3'],
            m1Mutated: [3, '3', 3, '2,3'],
            second: [3, '2', 3, '3'],
            afterStale: [3, '2', 3, '3'],
            m2Mutated: [3, '1', 3, '1'],
            edited: [3, 3],
        })
    })

    test('a custom component', async ({ page }) => {
        const result = await page.evaluate(() => {
            const markup = '<test-picker id="pk" data-jarvis="pick"></test-picker>'
            const read = () => window.$('pk').value
            const mutate = (m, tag) => { m.pick = tag }
            const out = window.cycle(markup, () => ({ a: 1, pick: 'p1' }), () => ({ a: 2, pick: 'p2' }), undefined, read, mutate)
            window.$('pk').commit('picked')
            out.edited = [window.lastModels[0].pick, window.lastModels[1].pick]
            return out
        })
        expect(result).toEqual({
            bound: 'p1',
            released: 1,
            afterRelease: 'p1',
            same: true,
            rebound: 'released',
            m1Mutated: 'm1',
            second: 'p2',
            afterStale: 'p2',
            m2Mutated: 'm2',
            edited: ['stale', 'picked'],
        })
    })
    test('a select with data-jarvis-bd: makeSelectArray reaches it again after control', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host, $ } = window
            host.innerHTML = '<form data-jarvis="f" data-jarvis-bd><div id="sub"><select id="s" data-jarvis="s" data-jarvis-options="opts" data-jarvis-bd></select></div></form>'
            const opts = [{ value: 1, name: 'One' }, { value: 2, name: 'Two' }]
            const m = jarvis.control('f', { s: 2 }, { opts })
            jarvis.release($('sub'))
            jarvis.makeSelectArray(opts, [{ value: 2, name: 'Deux' }])
            const whileReleased = Array.from($('s').options).map(o => o.text)
            jarvis.control('f', m, { opts })
            jarvis.makeSelectArray(opts, [{ value: 2, name: 'Zwei' }, { value: 3, name: 'Drei' }])
            return { whileReleased, after: Array.from($('s').options).map(o => o.text), value: $('s').value }
        })
        expect(result).toEqual({ whileReleased: ['One', 'Two'], after: ['Zwei', 'Drei'], value: '2' })
    })

    test('table rows holding repeated radios and selects', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host, $ } = window
            host.innerHTML = `<form data-jarvis="f" data-jarvis-bd><div id="sub"><table><tbody id="tb"><tr data-jarvis="lines"><td data-jarvis="p"></td>
              <td><div data-jarvis="pickRepeat"><input type="radio" name="pick" data-jarvis="pick" data-jarvis-options="kinds" data-jarvis-repeat="pickRepeat"></div></td>
              <td><select data-jarvis="s" data-jarvis-options="kinds"></select></td></tr></tbody></table></div></form>`
            const kinds = [{ value: 'A', name: 'A' }, { value: 'B', name: 'B' }]
            const read = () => Array.from($('tb').children).map(tr => tr.querySelector('td').textContent + ':'
                + Array.from(tr.querySelectorAll('input[type=radio]')).map(r => r.checked ? 1 : 0).join('') + ':' + tr.querySelector('select').value)
            const m = jarvis.control('f', { lines: [{ p: 'x', pick: 'B', s: 'A' }] }, { kinds })
            jarvis.release($('sub'))
            jarvis.control('f', m, { kinds })
            const out = { rebound: read() }
            m.lines.push({ p: 'y', pick: 'A', s: 'B' })
            m.lines[0].pick = 'A'
            out.mutated = read()
            jarvis.control('f', { lines: [{ p: 'z', pick: 'B', s: 'B' }] }, { kinds })
            m.lines.push({ p: 'stale' })
            out.second = read()
            return out
        })
        expect(result).toEqual({ rebound: ['x:01:A'], mutated: ['x:10:A', 'y:10:B'], second: ['z:01:B'] })
    })
})
