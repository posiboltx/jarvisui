// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Browser tests of: circular data (bound as deep as the markup asks); the same object bound in several places (every
// element updates); links of removed table rows and div repeats; the logout, confirm and accepted answers without an
// error handler; downloadFile failures and handlers; and handlers or callbacks that are not functions, copyObject over
// a cycle.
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
        window.qa = (s, root = document) => Array.from(root.querySelectorAll(`[data-jarvis="${s}"]`))
        window.change = (el, value) => {
            if (value !== undefined) {
                el.value = value
            }
            el.dispatchEvent(new Event('change', { bubbles: true }))
        }
        // A callback that records the data-jarvis of each element it is called with
        window.seen = []
        window.options = { cb: (el) => window.seen.push(el.getAttribute('data-jarvis')) }
    })
})

test.afterEach(() => {
    expect(errors).toEqual([])
})

test.describe('circular data', () => {
    test('a self-cycle and a mutual cycle the markup does not follow bind, one-way and two-way', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q } = window
            const out = {}
            for (const bd of ['', ' data-jarvis-bd']) {
                document.getElementById('fixture').innerHTML = `<form data-jarvis="c"${bd}>
                    <input type="text" data-jarvis="name"><input type="text" data-jarvis="b.name"></form>`
                const a = { name: 'A', b: { name: 'B' } }
                a.self = a
                a.b.a = a
                const model = jarvis.control('c', a)
                const shown = [q('name').value, q('b.name').value]
                model.name = 'A2'
                model.b.a.name = 'A3'
                model.self.b.name = 'B2'
                out[bd === '' ? 'oneWay' : 'twoWay'] = { shown, after: [q('name').value, q('b.name').value],
                    same: [model.self === model, model.b.a === model] }
            }
            return out
        })
        expect(result.oneWay).toEqual({ shown: ['A', 'B'], after: ['A', 'B'], same: [true, true] })
        expect(result.twoWay).toEqual({ shown: ['A', 'B'], after: ['A3', 'B2'], same: [true, true] })
    })

    test('a cycle inside array items (an item holding itself, its parent): rows, push and assignment', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q } = window
            const out = {}
            for (const bd of ['', ' data-jarvis-bd']) {
                document.getElementById('fixture').innerHTML = `<form data-jarvis="o"${bd}>
                    <input type="text" data-jarvis="no"><table><tbody>
                    <tr data-jarvis="lines"><td data-jarvis="name"></td><td data-jarvis="order.no"></td></tr></tbody></table></form>`
                const order = { no: 1, lines: [] }
                const line = (name) => { const item = { name, order }; item.self = item; return item }
                order.lines.push(line('x'), line('y'))
                const model = jarvis.control('o', order)
                const cells = () => Array.from(document.querySelectorAll('td')).map(td => td.textContent)
                const shown = cells()
                if (bd !== '') {
                    model.lines.push(line('z'))
                    model.lines[0].self.name = 'x2'
                    model.lines[1].order.no = 7
                }
                out[bd === '' ? 'oneWay' : 'twoWay'] = { shown, after: cells(), no: q('no').value }
            }
            return out
        })
        expect(result.oneWay).toEqual({ shown: ['x', '1', 'y', '1'], after: ['x', '1', 'y', '1'], no: '1' })
        // order.no in the rows is bound to the order object: an assignment through a row shows in the form
        expect(result.twoWay.shown).toEqual(['x', '1', 'y', '1'])
        expect(result.twoWay.after).toEqual(['x2', '7', 'y', '7', 'z', '7'])
        expect(result.twoWay.no).toBe('7')
    })

    test('a cycle on a bound path binds to the depth the markup asks, one-way and two-way', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q, change } = window
            const view = () => ['name', 'self.name', 'self.self.name'].map(p => q(p).value)
            const out = {}
            for (const bd of ['', ' data-jarvis-bd']) {
                document.getElementById('fixture').innerHTML = `<form data-jarvis="d"${bd}>
                    <input type="text" data-jarvis="name" data-jarvis-callback="cb">
                    <input type="text" data-jarvis="self.name" data-jarvis-callback="cb">
                    <input type="text" data-jarvis="self.self.name" data-jarvis-callback="cb"></form>`
                const d = { name: 'a' }
                d.self = d
                window.seen = []
                const model = jarvis.control('d', d, window.options)
                const step = { shown: view(), bindCallbacks: window.seen.slice() }
                if (bd === '') {
                    change(q('self.self.name'), 'typed')
                    step.edited = [d.name, view()]
                    out.oneWay = step
                    continue
                }
                window.seen = []
                model.name = 'b'
                step.assigned = [view(), window.seen.slice()]
                window.seen = []
                change(q('self.self.name'), 'c')
                step.edited = [model.name, view(), window.seen.slice()]
                // a new object in place of the cycle: the fields under self show it (self.self.name: it has no self)
                model.self = { name: 'n' }
                step.replaced = view()
                model.name = 'q'
                step.afterReplace = view()
                model.self = null
                step.cleared = view()
                model.self = model
                step.back = view()
                out.twoWay = step
            }
            return out
        })
        expect(result.oneWay).toEqual({ shown: ['a', 'a', 'a'], bindCallbacks: ['name', 'self.name', 'self.self.name'],
            edited: ['typed', ['a', 'a', 'typed']] })
        expect(result.twoWay).toEqual({
            shown: ['a', 'a', 'a'],
            bindCallbacks: ['name', 'self.name', 'self.self.name'],
            assigned: [['b', 'b', 'b'], ['name', 'self.name', 'self.self.name']],
            edited: ['c', ['c', 'c', 'c'], ['name', 'self.name', 'self.self.name']],
            replaced: ['c', 'n', ''],
            afterReplace: ['q', 'n', ''],
            cleared: ['q', '', ''],
            back: ['q', 'q', 'q'],
        })
    })
})

test.describe('the same object bound in several places', () => {
    test('one item in two rows: an assignment or an edit updates both rows; a removed row is detached', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, change } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="s" data-jarvis-bd><table><tbody>
                <tr data-jarvis="lines"><td><input type="text" data-jarvis="name" data-jarvis-callback="cb"></td></tr></tbody></table></form>`
            const it = { name: 'a' }
            const model = jarvis.control('s', { lines: [it, it] }, window.options)
            const inputs = () => Array.from(document.querySelectorAll('input')).map(i => i.value)
            const out = { same: model.lines[0] === model.lines[1] }
            window.seen = []
            model.lines[0].name = 'b'
            out.assigned = [inputs(), window.seen.length]
            window.seen = []
            change(document.querySelectorAll('input')[1], 'c')
            out.edited = [model.lines[0].name, inputs(), window.seen.length]
            const removed = document.querySelectorAll('input')[0]
            model.lines.splice(0, 1)
            window.seen = []
            model.lines[0].name = 'd'
            out.afterSplice = [inputs(), removed.value, window.seen.length]
            return out
        })
        expect(result).toEqual({ same: true, assigned: [['b', 'b'], 2], edited: ['c', ['c', 'c'], 2],
            afterSplice: [['d'], 'c', 1] })
    })

    test('one object at two paths of a form: both places update; a new object at one path leaves the other', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q, qa } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="p" data-jarvis-bd>
                <input type="text" data-jarvis="a.name"><input type="text" data-jarvis="b.name">
                <input type="text" data-jarvis="name"><input type="text" data-jarvis="name"></form>`
            const o = { name: 'x' }
            const model = jarvis.control('p', { a: o, b: o, name: 'top' })
            const view = () => [q('a.name').value, q('b.name').value, ...qa('name').map(i => i.value)]
            const out = { shown: view() }
            model.a.name = 'y'
            out.assigned = view()
            const old = model.b
            model.b = { name: 'z' }
            old.name = 'w'
            out.replaced = view()
            // two elements with the same data-jarvis: the first is bound, as at the first bind
            model.name = 'top2'
            out.duplicates = view()
            return out
        })
        expect(result).toEqual({ shown: ['x', 'x', 'top', ''], assigned: ['y', 'y', 'top', ''],
            replaced: ['w', 'z', 'top', ''], duplicates: ['w', 'z', 'top2', ''] })
    })
})

test.describe('removed rows and repeats are detached', () => {
    test('a row removed by splice: assigning to its item changes nothing and runs no callback', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="t" data-jarvis-bd><table><tbody>
                <tr data-jarvis="lines"><td data-jarvis="name" data-jarvis-callback="cb"></td></tr></tbody></table></form>`
            const model = jarvis.control('t', { lines: [{ name: 'a' }, { name: 'b' }] }, window.options)
            const oldItem = model.lines[0]
            const oldCell = document.querySelector('td')
            model.lines.splice(0, 1)
            const replacedItem = model.lines[0]
            const replacedCell = document.querySelector('td')
            model.lines = [{ name: 'c' }]
            window.seen = []
            oldItem.name = 'a2'
            replacedItem.name = 'b2'
            return [oldCell.textContent, replacedCell.textContent, window.seen.length, document.querySelector('td').textContent]
        })
        expect(result).toEqual(['a', 'b', 0, 'c'])
    })

    test('div repeats removed or drawn again: the old items no longer change the removed repeats', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="r" data-jarvis-bd>
                <div data-jarvis="tags"><label data-jarvis="name" data-jarvis-callback="cb"></label></div></form>`
            const model = jarvis.control('r', { tags: [{ name: 'a' }, { name: 'b' }] }, window.options)
            // the labels of the repeats (the template is hidden)
            const spans = () => Array.from(document.querySelectorAll('label')).filter(s => s.parentElement.style.display !== 'none')
            const out = {}
            const first = model.tags[0]
            const firstSpan = spans()[0]
            model.tags.splice(0, 1)
            const kept = model.tags[0]
            const keptSpan = spans()[0]
            model.tags.push({ name: 'c' })
            window.seen = []
            first.name = 'a2'
            kept.name = 'b2'
            out.splice = [firstSpan.textContent, keptSpan.textContent, window.seen.slice(), spans().map(s => s.textContent)]
            const last = model.tags[1]
            const lastSpan = spans().find(s => s.textContent === 'c')
            model.tags = null
            window.seen = []
            last.name = 'c2'
            out.cleared = [lastSpan.textContent, window.seen.length]
            return out
        })
        // splice removes the first repeat only: kept keeps its repeat, which changes once
        expect(result.splice).toEqual(['a', 'b2', ['name'], ['b2', 'c']])
        expect(result.cleared).toEqual(['c', 0])
    })
})

test.describe('handlers registered without an error handler', () => {
    const command = (path, extra = {}) => ({ url: `/stub/${path}`, inputJson: true, ...extra })

    test('a 403 envelope in a 2xx answer goes to the logout handler; confirm and accepted work without one', async ({ page }) => {
        await stub(page, 'outOk', { json: envelope({ httpStatusCode: 403, message: 'Logged out', errorCode: 'e403' }) })
        await stub(page, 'gone', { status: 403, json: envelope({ httpStatusCode: 403, message: 'Session ended' }) })
        await stub(page, 'ask', [{ json: envelope({ httpStatusCode: 201, message: 'Sure?', errorCode: 'c1' }) },
            { json: envelope({ data: { done: true } }) }])
        await stub(page, 'later', { json: envelope({ httpStatusCode: 202, data: { job: 1 } }) })
        const result = await page.evaluate(async (cmds) => {
            const { jarvis } = window
            const logouts = []
            const confirms = []
            const alerts = []
            const originalAlert = window.alert
            window.alert = (m) => alerts.push(m)
            try {
                jarvis.registerErrorHandler(undefined, undefined, (m) => { logouts.push(m) })
                const out = [await jarvis.fetch(cmds.outOk, {}), await jarvis.fetch(cmds.gone, {})]
                jarvis.registerErrorHandler(null, async (m, t) => { confirms.push([m, t]); return true }, null)
                out.push(await jarvis.fetch(cmds.ask, { a: 1 }, true))
                out.push((await jarvis.fetch(cmds.later, {})).httpStatusCode)
                return { out, logouts, confirms, alerts }
            } finally {
                window.alert = originalAlert
                window.harness.register()
            }
        }, { outOk: command('outOk'), gone: command('gone'), ask: command('ask'), later: command('later') })
        expect(result).toEqual({ out: [null, null, { done: true }, 202], logouts: ['Logged out', 'Session ended'],
            confirms: [['Sure?', 'c1']], alerts: [] })
    })
})

test.describe('downloadFile', () => {
    // Routes /stub/dl to the given answer; returns the bodies sent
    const route = async (page, answer) => {
        const bodies = []
        await page.route('**/stub/dl*', async (r) => {
            bodies.push(r.request().postData())
            if (answer === 'abort') {
                await r.abort('failed')
                return
            }
            await r.fulfill(answer)
        })
        return bodies
    }
    // Runs downloadFile and waits until a handler, alert or link click reports it; resolves with what was reported
    const download = (page, setup) => page.evaluate(async (setupName) => {
        const { jarvis } = window
        const reports = []
        const originalAlert = window.alert
        const originalClick = HTMLAnchorElement.prototype.click
        window.alert = (m) => reports.push(['alert', m])
        HTMLAnchorElement.prototype.click = function () { reports.push(['click', this.download]) }
        const command = { url: '/stub/dl', inputJson: true }
        try {
            if (setupName === 'none') {
                jarvis.registerErrorHandler(undefined, undefined, undefined)
            } else if (setupName === 'onError') {
                command.onError = (m, c) => reports.push(['onError', m, c])
            } else {
                jarvis.registerErrorHandler((m, c) => reports.push(['error', m, c]), undefined, undefined)
            }
            if (setupName === 'handler') {
                jarvis.setDownloadHandler(async (args) => { reports.push(['handler', args.filename, args.params]); return true })
            } else if (setupName === 'notFunction') {
                jarvis.setDownloadHandler('not a function')
            }
            await jarvis.downloadFile(command, { id: 7 }, 'report.csv')
            const deadline = Date.now() + 5000
            while (reports.length === 0 && Date.now() < deadline) {
                await new Promise(r => setTimeout(r, 20))
            }
            await new Promise(r => setTimeout(r, 50))
            return reports
        } finally {
            window.alert = originalAlert
            HTMLAnchorElement.prototype.click = originalClick
            jarvis.setDownloadHandler(undefined)
            window.harness.register()
        }
    }, setup)

    test('success: the file is saved under the Content-Disposition name', async ({ page }) => {
        const bodies = await route(page, { status: 200, body: 'a,b', headers: { 'Content-Disposition': 'attachment; filename="out.csv"' } })
        expect(await download(page, 'error')).toEqual([['click', 'out.csv']])
        expect(bodies).toEqual(['{"id":7}'])
    })

    test('a JSON error envelope: its message and code go to the error handler, or to the command onError', async ({ page }) => {
        await route(page, { status: 400, contentType: 'application/json',
            body: JSON.stringify(envelope({ httpStatusCode: 400, message: 'No report', errorCode: 'R1' })) })
        expect(await download(page, 'error')).toEqual([['error', 'No report', 'R1']])
        expect(await download(page, 'onError')).toEqual([['onError', 'No report', 'R1']])
    })

    test('a non-JSON error body: downloadError with the HTTP status as code, no unhandled rejection', async ({ page }) => {
        await route(page, { status: 500, contentType: 'text/html', body: '<html>Server Error</html>' })
        expect(await download(page, 'error')).toEqual([['error', 'Download Error', 500]])
        expect(await download(page, 'onError')).toEqual([['onError', 'Download Error', 500]])
        expect(await download(page, 'none')).toEqual([['alert', 'Error in download']])
    })

    test('a 504 gives the timed-out message with code -2', async ({ page }) => {
        await route(page, { status: 504, body: '' })
        expect(await download(page, 'error')).toEqual([['error', 'Request timed out', -2]])
    })

    test('a network failure is reported with status 0; without a handler alert', async ({ page }) => {
        await route(page, 'abort')
        expect(await download(page, 'error')).toEqual([['error', 'Download Error', 0]])
        expect(await download(page, 'none')).toEqual([['alert', 'Error in download']])
    })

    test('a download handler set with setDownloadHandler takes it; one that is not a function is not called', async ({ page }) => {
        const bodies = await route(page, { status: 200, body: 'x', headers: { 'Content-Disposition': 'attachment; filename="x.bin"' } })
        expect(await download(page, 'handler')).toEqual([['handler', 'report.csv', { id: 7 }]])
        expect(bodies).toEqual([])
        expect(await download(page, 'notFunction')).toEqual([['click', 'x.bin']])
        expect(bodies).toEqual(['{"id":7}'])
    })
})

test.describe('values that are not functions, and cycles, elsewhere', () => {
    test('a callback key naming null or a string, handle and handleForm without a function: nothing throws', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q, change } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="f" data-jarvis-bd>
                <input type="text" data-jarvis="name" data-jarvis-callback="nothing">
                <input type="text" data-jarvis="code" data-jarvis-callback="text">
                <button type="button" data-jarvis="go">Go</button></form>`
            const model = jarvis.control('f', { name: 'a', code: 'c' }, { nothing: null, text: 'not a function' })
            model.name = 'b'
            change(q('code'), 'd')
            jarvis.handle('go', 'click', document.getElementById('fixture'))
            jarvis.handleForm('go', 'click', 'f', null)
            q('go').click()
            return [q('name').value, model.code]
        })
        expect(result).toEqual(['b', 'd'])
    })

    test('copyObject over a cycle copies each object once', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            const source = { a: 1, inner: { b: 2 } }
            source.self = source
            source.inner.up = source
            const target = { a: 0, inner: { b: 0 } }
            target.self = target
            target.inner.up = target
            jarvis.copyObject(source, target)
            return [target.a, target.inner.b, target.self === target]
        })
        expect(result).toEqual([1, 2, true])
    })

    test('a transport that is not a function is not used: the request goes over HTTP', async ({ page }) => {
        await stub(page, 'plain', { json: envelope({ data: { ok: 1 } }) })
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            jarvis.setTransport('not a function')
            try {
                return await jarvis.fetch({ url: '/stub/plain', inputJson: true }, {})
            } finally {
                jarvis.setTransport(undefined)
            }
        })
        expect(result).toEqual({ ok: 1 })
    })

    test('a transport that throws null is a failure with no readable body', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { jarvis, harness } = window
            harness.calls.error.length = 0
            const alerts = []
            const originalAlert = window.alert
            window.alert = (m) => alerts.push(m)
            jarvis.setTransport(async () => { throw null })
            try {
                // as for a network failure: the error handler, code 0 (alert only without one)
                return [await jarvis.fetch({ url: '/stub/none', inputJson: true }, {}), harness.calls.error.slice(), alerts]
            } finally {
                jarvis.setTransport(undefined)
                window.alert = originalAlert
            }
        })
        expect(result).toEqual([null, [['Internal Server Error', 0]], []])
    })

    test('makeSelectArray given a bound object, not an array, does nothing', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="m" data-jarvis-bd>
                <input type="text" data-jarvis="name"></form>`
            const model = jarvis.control('m', { name: 'a' })
            jarvis.makeSelectArray(model, [{ value: 1, name: 'one' }])
            model.name = 'b'
            return q('name').value
        })
        expect(result).toBe('b')
    })

    test('clearAllEventHandlers forgets what it removed: a handler registered later is not removed by the next call', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, q } = window
            document.getElementById('fixture').innerHTML = '<button type="button" data-jarvis="b">B</button>'
            const clicks = []
            jarvis.setRecordEventHandler(true)
            jarvis.handle('b', 'click', () => clicks.push('recorded'))
            jarvis.clearAllEventHandlers()
            jarvis.setRecordEventHandler(false)
            jarvis.handle('b', 'click', () => clicks.push('later'))
            jarvis.clearAllEventHandlers()
            q('b').click()
            return clicks
        })
        expect(result).toEqual(['later'])
    })
})
