// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Browser tests of: fields whose property is missing keep the HTML as written at their first bind and are cleared when
// bound again; no JSON.stringify of bound data outside debugging; old row items and old control() roots detached;
// radio ids and names unique per group; 413 / 504 and other failures without handlers; file inputs given a value.
import { test, expect } from '@playwright/test'
import { envelope, stub } from './support.js'

// Every page error and console error of a test, checked at its end (the browser's own log of a stubbed failing
// status, 'Failed to load resource', is expected)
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

const kinds = [{ value: 'A', name: 'Alpha' }, { value: 'B', name: 'Beta' }, { value: 'C', name: 'Gamma' }]

// Fields with markup defaults, none of them in the data: an input value, a checked checkbox, a selected option, text in
// a div, a td and a label, a nested field and a field under a missing object
const defaultsForm = (bd) => `<form data-jarvis="md"${bd}>
    <input type="text" data-jarvis="qty" value="1"><input type="checkbox" data-jarvis="ok" checked>
    <select data-jarvis="pick"><option value="x">X</option><option value="y" selected>Y</option></select>
    <div data-jarvis="note">div text</div><label data-jarvis="caption">label text</label>
    <table><tbody><tr><td data-jarvis="cell">td text</td></tr></tbody></table>
    <input type="text" data-jarvis="org.name" value="org name"><input type="text" data-jarvis="org.addr.city" value="deep"></form>`

test.describe('missing properties: the first bind keeps the HTML as written', () => {
    test('input value, checkbox, selected option, div / td / label text are kept; the data is unchanged; edits write', async ({ page }) => {
        const result = await page.evaluate((forms) => {
            const { jarvis, q, change } = window
            const view = () => [q('qty').value, q('ok').checked, q('pick').selectedIndex, q('note').textContent,
                q('caption').textContent, q('cell').textContent, q('org.name').value,
                q('org.addr.city').value]
            const out = {}
            for (const bd of ['', ' data-jarvis-bd']) {
                document.getElementById('fixture').innerHTML = forms[bd === '' ? 0 : 1]
                const data = { org: {} }
                const model = jarvis.control('md', data)
                const shown = view()
                const before = JSON.stringify(data)
                change(q('qty'), '5')
                change(q('ok'), false)
                q('pick').value = 'x'
                change(q('pick'))
                change(q('org.name'), 'typed')
                // under the missing addr: the edit writes nothing
                change(q('org.addr.city'), 'lost')
                const written = JSON.parse(JSON.stringify(data))
                let assigned = null
                if (bd !== '') {
                    model.note = 'N'
                    model.caption = 'C'
                    model.cell = 'T'
                    model.qty = 9
                    assigned = [q('note').textContent, q('caption').textContent, q('cell').textContent, q('qty').value]
                }
                out[bd === '' ? 'oneWay' : 'twoWay'] = [shown, before, written, assigned]
            }
            return out
        }, [defaultsForm(''), defaultsForm(' data-jarvis-bd')])
        const shown = ['1', true, 1, 'div text', 'label text', 'td text', 'org name', 'deep']
        const written = { org: { name: 'typed' }, qty: '5', ok: false, pick: 'x' }
        expect(result.oneWay).toEqual([shown, '{"org":{}}', written, null])
        expect(result.twoWay).toEqual([shown, '{"org":{}}', written, ['N', 'C', 'T', '9']])
    })

    test('the rows of the first bind and rows added later keep the template\'s markup for a missing property', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, change } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="mr" data-jarvis-bd><table><tbody>
                <tr data-jarvis="lines"><td data-jarvis="name">row text</td><td><input type="text" data-jarvis="qty" value="1"></td>
                  <td><input type="checkbox" data-jarvis="ok" checked></td></tr></tbody></table></form>`
            const rows = () => Array.from(document.querySelectorAll('tbody > tr')).map(tr => [
                tr.querySelector('[data-jarvis="name"]').textContent, tr.querySelector('[data-jarvis="qty"]').value,
                tr.querySelector('[data-jarvis="ok"]').checked])
            const model = jarvis.control('mr', { lines: [{ name: 'a' }, {}] })
            const out = { first: rows() }
            model.lines.push({ qty: 3 })
            out.pushed = rows()
            change(document.querySelectorAll('[data-jarvis="qty"]')[1], '7')
            out.written = JSON.parse(JSON.stringify(model.lines))
            return out
        })
        expect(result.first).toEqual([['a', '1', true], ['row text', '1', true]])
        expect(result.pushed).toEqual([['a', '1', true], ['row text', '1', true], ['row text', '3', true]])
        expect(result.written).toEqual([{ name: 'a' }, { qty: '7' }, { qty: 3 }])
    })
})

test.describe('missing properties: bound again, the fields are cleared', () => {
    test('control() again, a new nested object, a row bound again: missing fields are emptied', async ({ page }) => {
        const result = await page.evaluate((markup) => {
            const { jarvis, q } = window
            document.getElementById('fixture').innerHTML = markup + `<form data-jarvis="mt" data-jarvis-bd><table><tbody>
                <tr data-jarvis="lines"><td data-jarvis="name">row text</td><td><input type="text" data-jarvis="qty" value="1"></td>
                  </tr></tbody></table></form>`
            const view = () => [q('qty').value, q('ok').checked, q('pick').selectedIndex, q('note').textContent,
                q('caption').textContent, q('cell').textContent, q('org.name').value,
                q('org.addr.city').value]
            const rows = () => Array.from(document.querySelectorAll('[data-jarvis="mt"] tbody > tr')).map(tr => [
                tr.querySelector('[data-jarvis="name"]').textContent, tr.querySelector('[data-jarvis="qty"]').value])
            const model = jarvis.control('md', { org: {} })
            const out = { first: view() }
            // a new nested object: its missing field and the one under it are emptied
            model.org = { addr: {} }
            out.newObject = view()
            // control() again on the same element: every missing field is emptied
            jarvis.control('md', { org: {} })
            out.again = view()
            const lines = jarvis.control('mt', { lines: [{ name: 'a', qty: 2 }, { name: 'b' }] }).lines
            out.rowsFirst = rows()
            lines[1] = { name: 'c' }
            lines[0] = {}
            out.rowsRebound = rows()
            lines.reverse()
            out.reversed = rows()
            return out
        }, defaultsForm(' data-jarvis-bd'))
        expect(result.first).toEqual(['1', true, 1, 'div text', 'label text', 'td text', 'org name', 'deep'])
        expect(result.newObject).toEqual(['1', true, 1, 'div text', 'label text', 'td text', '', ''])
        // form fields are emptied; div, label and td no bind wrote into keep their markup
        expect(result.again).toEqual(['', false, -1, 'div text', 'label text', 'td text', '', ''])
        expect(result.rowsFirst).toEqual([['a', '2'], ['b', '1']])
        expect(result.rowsRebound).toEqual([['', ''], ['c', '']])
        expect(result.reversed).toEqual([['c', ''], ['', '']])
    })
})

test.describe('debug logging', () => {
    test('a select bound to data JSON.stringify refuses: no throw, nothing logged unless debugging', async ({ page }) => {
        const logs = []
        page.on('console', (m) => { if (m.type() === 'log') logs.push(m.text()) })
        const result = await page.evaluate(() => {
            const { jarvis, q } = window
            const markup = `<form data-jarvis="dl"><select data-jarvis="status" data-jarvis-options="statuses"></select>
                <input type="text" data-jarvis="name"></form>`
            const statuses = [{ value: 1, name: 'One' }, { value: 2, name: 'Two' }]
            const make = () => {
                const data = { status: 2, name: 'n', refs: [], big: 10n }
                data.refs.push(data)
                return data
            }
            document.getElementById('fixture').innerHTML = markup
            jarvis.control('dl', make(), { statuses })
            const out = { off: [q('status').value, q('name').value] }
            jarvis.startDebug()
            try {
                document.getElementById('fixture').innerHTML = markup
                jarvis.control('dl', make(), { statuses })
                out.on = [q('status').value, q('name').value]
            } finally {
                jarvis.stopDebug()
            }
            return out
        })
        expect(result).toEqual({ off: ['2', 'n'], on: ['2', 'n'] })
        expect(logs.filter(l => l.startsWith('bindselect'))).toEqual(['bindselect called with data [object Object]'])
    })
})

test.describe('old objects detached', () => {
    test('a row bound again: the item it showed (and its nested objects) no longer change it; moved items keep their new row', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="dr" data-jarvis-bd><table><tbody>
                <tr data-jarvis="lines"><td data-jarvis="name"></td><td data-jarvis="product.code"></td></tr></tbody></table></form>`
            const texts = () => Array.from(document.querySelectorAll('tbody > tr')).map(tr => tr.textContent)
            const model = jarvis.control('dr', { lines: ['a', 'b', 'c', 'd'].map(n => ({ name: n, product: { code: n.toUpperCase() } })) })
            const lines = model.lines
            const out = {}
            // index assignment
            const old = lines[1]
            const oldProduct = old.product
            lines[1] = { name: 'x', product: { code: 'X' } }
            old.name = 'stale'
            oldProduct.code = 'stale'
            out.replaced = texts()
            // reverse: every item moves; each one changes its new row only
            const [a, x, c, d] = [lines[0], lines[1], lines[2], lines[3]]
            lines.reverse()
            a.name = 'a2'
            d.product.code = 'D2'
            x.name = 'x2'
            c.name = 'c2'
            out.reversed = texts()
            // sort, then fill: the items that left no longer change the page
            lines.sort((p, r) => p.name.localeCompare(r.name))
            out.sorted = texts()
            const before = lines.slice()
            lines.fill({ name: 'f', product: { code: 'F' } }, 0, 2)
            before[0].name = 'gone'
            before[1].product.code = 'gone'
            before[2].name = 'kept'
            out.filled = texts()
            return out
        })
        expect(result.replaced).toEqual(['aA', 'xX', 'cC', 'dD'])
        expect(result.reversed).toEqual(['dD2', 'c2C', 'x2X', 'a2A'])
        expect(result.sorted).toEqual(['a2A', 'c2C', 'dD2', 'x2X'])
        expect(result.filled).toEqual(['fF', 'fF', 'keptD2', 'x2X'])
    })

    test('control() again with another object: the old root, its nested objects, arrays and items no longer change the page', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q, change } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="dc" data-jarvis-bd>
                <input type="text" data-jarvis="name"><input type="text" data-jarvis="org.city">
                <table><tbody><tr data-jarvis="lines"><td data-jarvis="name"></td></tr></tbody></table></form>`
            const view = () => [q('name').value, q('org.city').value,
                Array.from(document.querySelectorAll('tbody > tr')).map(tr => tr.textContent)]
            const old = jarvis.control('dc', { name: 'a', org: { city: 'x' }, lines: [{ name: 'l' }] })
            const [oldOrg, oldLines, oldItem] = [old.org, old.lines, old.lines[0]]
            const model = jarvis.control('dc', { name: 'b', org: { city: 'y' }, lines: [{ name: 'm' }] })
            old.name = 'stale'
            oldOrg.city = 'stale'
            oldItem.name = 'stale'
            oldLines.push({ name: 'stale' })
            const out = { afterOld: view() }
            model.name = 'c'
            model.org.city = 'z'
            model.lines.push({ name: 'n' })
            out.newModel = view()
            // the same object again: still bound
            const same = jarvis.control('dc', model)
            same.name = 'd'
            out.same = [same === model, view()]
            // data without lines: as for lines: null, the rows go (the old items no longer change anything)
            const third = jarvis.control('dc', { name: 'e', org: { city: 'w' } })
            model.lines[0].name = 'stale'
            model.org.city = 'stale'
            change(q('name'), 'typed')
            out.third = [view(), third.name, model.name]
            return out
        })
        expect(result.afterOld).toEqual(['b', 'y', ['m']])
        expect(result.newModel).toEqual(['c', 'z', ['m', 'n']])
        expect(result.same).toEqual([true, ['d', 'z', ['m', 'n']]])
        expect(result.third).toEqual([['typed', 'w', []], 'typed', 'd'])
    })
})

test.describe('radio ids and names', () => {
    test('two forms with the same markup: unique ids, labels check their own radio, separate groups', async ({ page }) => {
        const result = await page.evaluate((kinds) => {
            const { jarvis } = window
            const form = (name) => `<form data-jarvis="${name}" data-jarvis-bd>
                <div data-jarvis="kindRepeat"><input type="radio" name="kind" data-jarvis="kind"
                     data-jarvis-options="kinds" data-jarvis-repeat="kindRepeat"></div></form>`
            document.getElementById('fixture').innerHTML = form('r1') + form('r2')
            const one = jarvis.control('r1', { kind: 'A' }, { kinds })
            const two = jarvis.control('r2', { kind: 'B' }, { kinds })
            const radios = Array.from(document.querySelectorAll('input[type=radio]'))
            const labels = Array.from(document.querySelectorAll('label'))
            const out = {
                names: radios.map(r => r.name),
                uniqueIds: new Set(radios.map(r => r.id)).size === radios.length,
                ownLabels: labels.every(l => document.getElementById(l.htmlFor) === l.previousElementSibling),
            }
            // a label of the second form checks the radio before it, in that form
            labels[5].click()
            out.clicked = [one.kind, two.kind, radios.map(r => r.checked)]
            // bound again: the names stay
            jarvis.control('r1', { kind: 'B' }, { kinds })
            jarvis.control('r2', { kind: 'A' }, { kinds })
            out.again = Array.from(document.querySelectorAll('input[type=radio]')).map(r => [r.name, r.checked])
            return out
        }, kinds)
        expect(result.names).toEqual(['kind0', 'kind0', 'kind0', 'kind0_2', 'kind0_2', 'kind0_2'])
        expect(result.uniqueIds).toBe(true)
        expect(result.ownLabels).toBe(true)
        expect(result.clicked).toEqual(['A', 'C', [true, false, false, false, false, true]])
        expect(result.again).toEqual([['kind0', false], ['kind0', true], ['kind0', false],
            ['kind0_2', true], ['kind0_2', false], ['kind0_2', false]])
    })

    test('two groups with the same name in one form stay separate native groups', async ({ page }) => {
        const result = await page.evaluate((kinds) => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="rs" data-jarvis-bd>
                <div data-jarvis="kindRepeat"><input type="radio" name="kind" data-jarvis="kind"
                     data-jarvis-options="kinds" data-jarvis-repeat="kindRepeat"></div>
                <div data-jarvis="org.kindRepeat"><input type="radio" name="kind" data-jarvis="org.kind"
                     data-jarvis-options="kinds" data-jarvis-repeat="org.kindRepeat"></div></form>`
            const model = jarvis.control('rs', { kind: 'A', org: { kind: 'B' } }, { kinds })
            const checked = () => Array.from(document.querySelectorAll('input[type=radio]')).map(r => r.checked)
            const out = { names: Array.from(document.querySelectorAll('input[type=radio]')).map(r => r.name), first: checked() }
            document.querySelectorAll('label')[5].click()
            out.clicked = [model.kind, model.org.kind, checked()]
            return out
        }, kinds)
        expect(result.names).toEqual(['kind0', 'kind0', 'kind0', 'kind0_2', 'kind0_2', 'kind0_2'])
        expect(result.first).toEqual([true, false, false, false, true, false])
        expect(result.clicked).toEqual(['A', 'C', [true, false, false, false, false, true]])
    })
})

test.describe('failures without handlers', () => {
    const command = (path, extra = {}) => ({ url: `/stub/${path}`, inputJson: true, ...extra })

    test('413 and 504 with no error handler and no onError: alert(message), fetch resolves null', async ({ page }) => {
        await stub(page, 'big', { status: 413, raw: '' })
        await stub(page, 'slow', { status: 504, raw: '' })
        const result = await page.evaluate(async (cmds) => {
            const { jarvis } = window
            jarvis.registerErrorHandler(undefined, undefined, undefined)
            const alerts = []
            const originalAlert = window.alert
            window.alert = (m) => alerts.push(m)
            try {
                return [await jarvis.fetch(cmds.big, {}), await jarvis.fetch(cmds.slow, {}),
                    await jarvis.multipart(cmds.big, {}, []), alerts]
            } finally {
                window.alert = originalAlert
            }
        }, { big: command('big'), slow: command('slow') })
        expect(result).toEqual([null, null, null, ['The file is too large', 'Request timed out', 'The file is too large']])
    })

    test('handlers registered as null or as values that are not functions count as not registered', async ({ page }) => {
        await stub(page, 'out', { status: 403, json: envelope({ httpStatusCode: 403, message: 'Session ended', errorCode: 'e403' }) })
        await stub(page, 'outOk', { json: envelope({ httpStatusCode: 403, message: 'Logged out', errorCode: 'e403' }) })
        await stub(page, 'ok', { json: envelope({ data: { id: 1 } }) })
        const result = await page.evaluate(async (cmds) => {
            const { jarvis } = window
            const errorsSeen = []
            jarvis.registerErrorHandler((m, c) => errorsSeen.push([m, c]), null, null)
            jarvis.registerInProgressAndCompleted('not a function', 42)
            const out = [await jarvis.fetch(cmds.out, {}), await jarvis.fetch(cmds.outOk, {}),
                await jarvis.fetch({ ...cmds.ok, showLoadIcon: true }, {})]
            await new Promise(r => setTimeout(r, 300))
            jarvis.registerErrorHandler('not a function', null, null)
            const alerts = []
            const originalAlert = window.alert
            window.alert = (m) => alerts.push(m)
            try {
                out.push(await jarvis.fetch(cmds.out, {}))
            } finally {
                window.alert = originalAlert
            }
            return [out, errorsSeen, alerts]
        }, { out: command('out'), outOk: command('outOk'), ok: command('ok') })
        expect(result).toEqual([[null, null, { id: 1 }, null], [['Session ended', 'e403'], ['Logged out', 'e403']], ['Session ended']])
    })
})

test.describe('file inputs given a value', () => {
    test('a non-empty value is ignored at bind and on assignment; null clears the selection; an edit does not throw', async ({ page }) => {
        await page.evaluate(() => {
            document.getElementById('fixture').innerHTML = `<form data-jarvis="fv" data-jarvis-bd>
                <input type="file" data-jarvis="files"><input type="text" data-jarvis="name"></form>`
        })
        await page.setInputFiles('[data-jarvis="files"]', { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('x') })
        const result = await page.evaluate(() => {
            const { jarvis, q, change } = window
            const model = jarvis.control('fv', { files: 'C:\\fakepath\\a.txt', name: 'n' })
            const out = { bound: [q('files').files.length, q('name').value] }
            model.files = 'other.txt'
            out.assigned = q('files').files.length
            change(q('files'))
            out.edited = [typeof model.files, q('files').files.length]
            model.files = null
            out.cleared = q('files').files.length
            return out
        })
        expect(result).toEqual({ bound: [1, 'n'], assigned: 1, edited: ['string', 1], cleared: 0 })
    })
})
