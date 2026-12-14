// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Browser tests of the ways a request of fetch, multipart and downloadFile ends: the in-progress count after each
// (in-progress and completed handlers), where a failure with no readable body goes (onError, error handler, alert),
// the logout handler for a download, and the file inputs multipart reads (scoped to the form of the data or to a
// container).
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
})

test.afterEach(() => {
    expect(errors).toEqual([])
})

const command = (path, extra = {}) => ({ url: `/stub/${path}`, inputJson: true, ...extra })

// The answers every path below is given, by stub name
const answers = {
    ok: { json: envelope({ data: { ok: 1 } }) },
    message: { json: envelope({ message: 'Saved', data: { ok: 1 } }) },
    ask: [{ json: envelope({ httpStatusCode: 201, message: 'Sure?', errorCode: 'c1' }) }, { json: envelope({ data: { done: true } }) }],
    refuse: { json: envelope({ httpStatusCode: 201, message: 'Sure?', errorCode: 'c1' }) },
    later: { status: 202, json: envelope({ httpStatusCode: 202, data: { job: 1 } }) },
    outOk: { json: envelope({ httpStatusCode: 403, message: 'Logged out' }) },
    gone: { status: 403, json: envelope({ httpStatusCode: 403, message: 'Session ended' }) },
    boom: { status: 500, json: envelope({ httpStatusCode: 500, message: 'Failed', errorCode: 'e500' }) },
    big: { status: 413, raw: '' },
    slow: { status: 504, raw: '' },
    down: 'abort',
    page: { status: 500, raw: '<html>Server Error</html>' },
    empty: { status: 502, raw: '' },
    probe: { delayMs: 400, json: envelope({ data: { probe: 1 } }) },
}
const stubAll = async (page) => {
    for (const [name, answer] of Object.entries(answers)) {
        await stub(page, name, answer)
    }
}

// In the page: window.probe() sends a slow showLoadIcon fetch and returns [inProgress calls, completed calls] it
// caused; both are 1 only when the in-progress count was 0 before it (a negative count calls neither, a count left
// above 0 makes it wait for ever)
const addProbe = (page) => page.evaluate(() => {
    const { jarvis, harness } = window
    window.probe = async () => {
        const calls = harness.calls
        const before = [calls.inProgress, calls.completed]
        await jarvis.fetch({ url: '/stub/probe', inputJson: true, showLoadIcon: true }, {})
        return [calls.inProgress - before[0], calls.completed - before[1]]
    }
})

test.describe('in-progress count: given back once on every path', () => {
    // [path, stub, requests sent]
    const paths = [
        ['ok', 'ok', 1], ['message', 'message', 1], ['confirm and resend', 'ask', 2], ['confirm refused', 'refuse', 1],
        ['accepted', 'later', 1], ['unauthorized in a 2xx answer', 'outOk', 1], ['unauthorized 403', 'gone', 1],
        ['error envelope', 'boom', 1], ['413', 'big', 1], ['504', 'slow', 1], ['network failure', 'down', 1],
        ['HTML error page', 'page', 1], ['empty error body', 'empty', 1], ['transport throws', 'throw', 1],
    ]

    for (const kind of ['fetch', 'multipart']) {
        test(`${kind}: after each answer the count is 0 and a later showLoadIcon fetch calls inProgress and completed once`, async ({ page }) => {
            await stubAll(page)
            await addProbe(page)
            const result = await page.evaluate(async ([kind, paths]) => {
                const { jarvis, harness } = window
                const out = []
                const originalAlert = window.alert
                window.alert = () => {}
                try {
                    for (const [name, path, sent] of paths) {
                        harness.confirmAnswer = path !== 'refuse'
                        if (path === 'throw') {
                            jarvis.setTransport(async () => { throw new Error('transport down') })
                        }
                        const before = harness.calls.completed
                        const cmd = { url: `/stub/${path}`, inputJson: true, showLoadIcon: true, jsonName: 'request' }
                        if (kind === 'fetch') {
                            await jarvis.fetch(cmd, { a: 1 }, true)
                        } else {
                            await jarvis.multipart(cmd, { a: 1 }, [], true)
                        }
                        jarvis.setTransport(undefined)
                        out.push([name, harness.calls.completed - before === sent, await window.probe()])
                    }
                    if (kind === 'fetch') {
                        // A body that cannot be built (a cycle, JSON) rejects, and gives its share back too
                        const cyclic = { a: 1 }
                        cyclic.self = cyclic
                        const before = harness.calls.completed
                        let rejected = false
                        await jarvis.fetch({ url: '/stub/ok', inputJson: true, showLoadIcon: true }, cyclic).catch(() => { rejected = true })
                        out.push(['body cannot be built', rejected && harness.calls.completed - before === 1, await window.probe()])
                    }
                    return out
                } finally {
                    window.alert = originalAlert
                    harness.confirmAnswer = true
                    jarvis.setTransport(undefined)
                }
            }, [kind, paths])
            const expected = paths.map(([name]) => [name, true, [1, 1]])
            if (kind === 'fetch') {
                expected.push(['body cannot be built', true, [1, 1]])
            }
            expect(result).toEqual(expected)
        })
    }

    test('downloadFile with showLoadIcon: in-progress pair once per download, the count back to 0 on every path', async ({ page }) => {
        const answers = {
            saved: { status: 200, body: 'a,b', headers: { 'Content-Disposition': 'attachment; filename="r.csv"' } },
            envelope: { status: 400, contentType: 'application/json', body: JSON.stringify(envelope({ httpStatusCode: 400, message: 'No report', errorCode: 'R1' })) },
            gone: { status: 403, contentType: 'application/json', body: JSON.stringify(envelope({ httpStatusCode: 403, message: 'Session ended' })) },
            page: { status: 500, contentType: 'text/html', body: '<html>Server Error</html>' },
            slow: { status: 504, body: '' },
            down: 'abort',
        }
        await page.route('**/stub/dl/*', async (route) => {
            const answer = answers[new URL(route.request().url()).pathname.split('/').pop()]
            if (answer === 'abort') {
                await route.abort('failed')
            } else {
                await route.fulfill(answer)
            }
        })
        await stub(page, 'probe', { delayMs: 400, json: envelope({ data: { probe: 1 } }) })
        await addProbe(page)
        const result = await page.evaluate(async (names) => {
            const { jarvis, harness } = window
            const originalClick = HTMLAnchorElement.prototype.click
            const originalAlert = window.alert
            const reports = []
            HTMLAnchorElement.prototype.click = function () { reports.push(['click', this.download]) }
            window.alert = (m) => reports.push(['alert', m])
            const out = []
            try {
                for (const name of names) {
                    const before = harness.calls.completed
                    const seen = reports.length + harness.calls.error.length + harness.calls.logout.length
                    // Slow answer: inProgress is called too
                    await jarvis.downloadFile({ url: `/stub/dl/${name}`, inputJson: true, showLoadIcon: true }, { id: 1 }, 'x.csv')
                    const deadline = Date.now() + 3000
                    while (harness.calls.completed === before && Date.now() < deadline) {
                        await new Promise(r => setTimeout(r, 20))
                    }
                    // the answer has been handled (a click, an alert or a handler call)
                    while (reports.length + harness.calls.error.length + harness.calls.logout.length === seen && Date.now() < deadline) {
                        await new Promise(r => setTimeout(r, 20))
                    }
                    out.push([name, harness.calls.completed - before, await window.probe()])
                }
                return { out, reports, errors: harness.calls.error, logout: harness.calls.logout }
            } finally {
                HTMLAnchorElement.prototype.click = originalClick
                window.alert = originalAlert
            }
        }, Object.keys(answers))
        expect(result.out).toEqual(Object.keys(answers).map(name => [name, 1, [1, 1]]))
        expect(result.reports).toEqual([['click', 'r.csv']])
        expect(result.errors).toEqual([['No report', 'R1'], ['Download Error', 500], ['Request timed out', -2], ['Download Error', 0]])
        expect(result.logout).toEqual(['Session ended'])
    })

    test('a showLoadIcon download waits for the other showLoadIcon requests, as fetch does', async ({ page }) => {
        await stub(page, 'probe', { delayMs: 400, json: envelope({ data: { probe: 1 } }) })
        const sentAt = []
        await page.route('**/stub/dl*', async (route) => {
            sentAt.push(Date.now())
            await route.fulfill({ status: 200, body: 'x', headers: { 'Content-Disposition': 'attachment; filename="w.csv"' } })
        })
        const result = await page.evaluate(async () => {
            const { jarvis, harness } = window
            const originalClick = HTMLAnchorElement.prototype.click
            const clicks = []
            HTMLAnchorElement.prototype.click = function () { clicks.push(Date.now()) }
            try {
                const start = Date.now()
                const slow = jarvis.fetch({ url: '/stub/probe', inputJson: true, showLoadIcon: true }, {})
                // the fetch has taken its share (it is sent)
                await new Promise(r => setTimeout(r, 50))
                await jarvis.downloadFile({ url: '/stub/dl', inputJson: true, showLoadIcon: true }, {}, 'w.csv')
                await slow
                const deadline = Date.now() + 3000
                while (clicks.length === 0 && Date.now() < deadline) {
                    await new Promise(r => setTimeout(r, 20))
                }
                return { waited: clicks[0] - start, inProgress: harness.calls.inProgress, completed: harness.calls.completed }
            } finally {
                HTMLAnchorElement.prototype.click = originalClick
            }
        })
        expect(sentAt.length).toBe(1)
        expect(result.waited).toBeGreaterThanOrEqual(380)
        // one in-progress period for the chain: the download was waiting for its turn when the fetch ended
        expect(result.completed).toBe(1)
    })
})

test.describe('every path and handler: fetch and multipart', () => {
    // A transport plays the server (what httpPost returns or throws), keyed by the last part of the url
    const server = `
        const env = (fields) => ({ httpHeaders: null, httpStatusCode: 200, message: null, data: null, otherParams: null, errorCode: null, ...fields })
        window.fakeServer = async ({ url, data, formData }) => {
            const path = url.split('?')[0].split('/').pop()
            const confirmed = url.includes('confirm=true') || (data && data.confirm === true)
            switch (path) {
                case 'ok': return env({ data: { ok: 1 } })
                case 'message': return env({ message: 'Saved', errorCode: 'm1', data: { ok: 1 } })
                case 'ask': case 'askNoCallback': return confirmed ? env({ data: { done: true } }) : env({ httpStatusCode: 201, message: 'Sure?', errorCode: 'c1' })
                case 'later': return env({ httpStatusCode: 202, data: { job: 1 } })
                case 'outOk': return env({ httpStatusCode: 403, message: 'Logged out' })
                case 'gone': throw { status: 403, responseJSON: env({ httpStatusCode: 403, message: 'Session ended' }) }
                case 'boom': throw { status: 500, responseJSON: env({ httpStatusCode: 500, message: 'Failed', errorCode: 'e500' }) }
                case 'fields': throw { status: 400, responseJSON: env({ httpStatusCode: 400, message: 'Check', errorCode: 'v1', otherParams: { name: 'Required' } }) }
                case 'big': throw { status: 413 }
                case 'slow': throw { status: 504 }
                case 'down': throw { status: 0 }
                case 'page': throw { status: 500 }
                case 'throwNull': throw null
            }
        }`

    // path → setup → [result, error handler calls, onError calls, logouts, confirms, alerts]
    const nothing = [[], [], [], [], []]
    const toHandler = (message, code) => ({
        handlers: [null, [[message, code]], [], [], [], []],
        onError: [null, [], [[message, code, null]], [], [], []],
        none: [null, [], [], [], [], [message]],
    })
    const expected = {
        ok: { handlers: [{ ok: 1 }, ...nothing], onError: [{ ok: 1 }, ...nothing], none: [{ ok: 1 }, ...nothing] },
        message: {
            handlers: [{ ok: 1 }, [['Saved', 'm1']], [], [], [], []],
            onError: [{ ok: 1 }, [['Saved', 'm1']], [], [], [], []],
            none: [{ ok: 1 }, [], [], [], [], ['Saved']],
        },
        ask: {
            handlers: [{ done: true }, [], [], [], [['Sure?', 'c1']], []],
            onError: [{ done: true }, [], [], [], [['Sure?', 'c1']], []],
            none: [null, [], [], [], [], ['Sure?']],
        },
        askNoCallback: {
            handlers: [null, [['Sure?', 'c1']], [], [], [], []],
            onError: [null, [['Sure?', 'c1']], [], [], [], []],
            none: [null, [], [], [], [], ['Sure?']],
        },
        later: { handlers: ['accepted', ...nothing], onError: ['accepted', ...nothing], none: ['accepted', ...nothing] },
        outOk: {
            handlers: [null, [], [], ['Logged out'], [], []],
            onError: [null, [], [], ['Logged out'], [], []],
            none: [null, [], [], [], [], ['Logged out']],
        },
        gone: {
            handlers: [null, [], [], ['Session ended'], [], []],
            onError: [null, [], [], ['Session ended'], [], []],
            none: [null, [], [], [], [], ['Session ended']],
        },
        boom: toHandler('Failed', 'e500'),
        fields: {
            handlers: [null, [['Check', 'v1']], [], [], [], []],
            onError: [null, [], [['Check', 'v1', { name: 'Required' }]], [], [], []],
            none: [null, [], [], [], [], ['Check']],
        },
        big: toHandler('The file is too large', -1),
        slow: toHandler('Request timed out', -2),
        down: toHandler('Internal Server Error', 0),
        page: toHandler('Internal Server Error', 500),
        throwNull: toHandler('Internal Server Error', 0),
    }

    for (const kind of ['fetch', 'multipart']) {
        test(`${kind}: where each answer goes with the handlers, with onError, with neither; the in-progress count ends at 0`, async ({ page }) => {
            await stub(page, 'probe', { delayMs: 400, json: envelope({ data: { probe: 1 } }) })
            await page.addScriptTag({ content: server })
            await addProbe(page)
            const result = await page.evaluate(async ([kind, paths]) => {
                const { jarvis, harness } = window
                const alerts = []
                const own = []
                const originalAlert = window.alert
                window.alert = (m) => alerts.push(m)
                const out = {}
                try {
                    for (const setup of ['handlers', 'onError', 'none']) {
                        if (setup === 'none') {
                            jarvis.registerErrorHandler(undefined, undefined, undefined)
                        }
                        for (const path of paths) {
                            const cmd = { url: `/fake/${path}`, inputJson: true, jsonName: 'request', showLoadIcon: true }
                            if (setup === 'onError') {
                                cmd.onError = (m, c, f) => own.push([m, c, f ?? null])
                            }
                            const confirm = path !== 'askNoCallback'
                            jarvis.setTransport(window.fakeServer)
                            let value
                            try {
                                value = kind === 'fetch' ? await jarvis.fetch(cmd, { a: 1 }, confirm)
                                    : await jarvis.multipart(cmd, { a: 1 }, [], confirm)
                            } finally {
                                jarvis.setTransport(undefined)
                            }
                            if (value !== null && value !== undefined && value.httpStatusCode === 202) {
                                value = 'accepted'
                            }
                            const calls = harness.calls
                            ;(out[path] ??= {})[setup] = [value, calls.error.splice(0), own.splice(0), calls.logout.splice(0),
                                calls.confirm.splice(0), alerts.splice(0)]
                        }
                    }
                    jarvis.setTransport(undefined)
                    harness.register()
                    out.probe = await window.probe()
                    return out
                } finally {
                    window.alert = originalAlert
                    jarvis.setTransport(undefined)
                    harness.register()
                }
            }, [kind, Object.keys(expected)])
            expect(result).toEqual({ ...expected, probe: [1, 1] })
        })
    }
})

test.describe('a failure with no readable body', () => {
    // [path, stub or transport, expected code]
    const failures = [
        ['network failure', 'down', 0], ['HTML error page', 'page', 500], ['empty error body', 'empty', 502],
        ['transport throws null', 'throwNull', 0], ['transport throws an Error', 'throwError', 0],
    ]

    for (const kind of ['fetch', 'multipart']) {
        test(`${kind}: the error handler takes it (code: the HTTP status, 0 for none); onError first; alert only without both`, async ({ page }) => {
            await stubAll(page)
            const result = await page.evaluate(async ([kind, failures]) => {
                const { jarvis, harness } = window
                const alerts = []
                const own = []
                const originalAlert = window.alert
                window.alert = (m) => alerts.push(m)
                const send = async (path, extra) => {
                    if (path === 'throwNull') {
                        jarvis.setTransport(async () => { throw null })
                    } else if (path === 'throwError') {
                        jarvis.setTransport(async () => { throw new TypeError('Failed to fetch') })
                    }
                    try {
                        const cmd = { url: `/stub/${path}`, inputJson: true, jsonName: 'request', ...extra }
                        return kind === 'fetch' ? await jarvis.fetch(cmd, { a: 1 }) : await jarvis.multipart(cmd, { a: 1 }, [])
                    } finally {
                        jarvis.setTransport(undefined)
                    }
                }
                const out = { handler: [], onError: [], none: [] }
                try {
                    for (const [, path] of failures) {
                        out.handler.push(await send(path, {}))
                    }
                    const handlerCalls = harness.calls.error.splice(0)
                    const handlerAlerts = alerts.splice(0)
                    for (const [, path] of failures) {
                        out.onError.push(await send(path, { onError: (m, c, f) => own.push([m, c, f ?? null]) }))
                    }
                    const onErrorCalls = harness.calls.error.splice(0)
                    const onErrorAlerts = alerts.splice(0)
                    jarvis.registerErrorHandler(undefined, undefined, undefined)
                    for (const [, path] of failures) {
                        out.none.push(await send(path, {}))
                    }
                    return { out, handlerCalls, handlerAlerts, own, onErrorCalls, onErrorAlerts, noneAlerts: alerts }
                } finally {
                    window.alert = originalAlert
                    harness.register()
                }
            }, [kind, failures])
            const nulls = failures.map(() => null)
            expect(result.out).toEqual({ handler: nulls, onError: nulls, none: nulls })
            expect(result.handlerCalls).toEqual(failures.map(([, , code]) => ['Internal Server Error', code]))
            expect(result.handlerAlerts).toEqual([])
            expect(result.own).toEqual(failures.map(([, , code]) => ['Internal Server Error', code, null]))
            expect(result.onErrorCalls).toEqual([])
            expect(result.onErrorAlerts).toEqual([])
            expect(result.noneAlerts).toEqual(failures.map(() => 'Internal Server Error'))
        })
    }
})

test.describe('downloadFile: an unauthorized error envelope', () => {
    const run = (page, setup) => page.evaluate(async (setup) => {
        const { jarvis, harness } = window
        const reports = []
        const originalAlert = window.alert
        window.alert = (m) => reports.push(['alert', m])
        const cmd = { url: '/stub/dl', inputJson: true }
        try {
            if (setup === 'onError') {
                cmd.onError = (m, c) => reports.push(['onError', m, c])
            } else if (setup === 'noLogout') {
                jarvis.registerErrorHandler((m, c) => reports.push(['error', m, c]), undefined, null)
            } else if (setup === 'none') {
                jarvis.registerErrorHandler(undefined, undefined, undefined)
            }
            const seen = () => reports.length + harness.calls.error.length + harness.calls.logout.length
            await jarvis.downloadFile(cmd, { id: 1 }, 'x.csv')
            const deadline = Date.now() + 3000
            while (seen() === 0 && Date.now() < deadline) {
                await new Promise(r => setTimeout(r, 20))
            }
            await new Promise(r => setTimeout(r, 50))
            return { reports, errors: harness.calls.error.splice(0), logout: harness.calls.logout.splice(0) }
        } finally {
            window.alert = originalAlert
            harness.register()
        }
    }, setup)

    test('goes to the logout handler, before onError and the error handler; without one, to the error path', async ({ page }) => {
        await page.route('**/stub/dl*', (route) => route.fulfill({ status: 403, contentType: 'application/json',
            body: JSON.stringify(envelope({ httpStatusCode: 403, message: 'Session ended', errorCode: 'e403' })) }))
        expect(await run(page, 'handlers')).toEqual({ reports: [], errors: [], logout: ['Session ended'] })
        expect(await run(page, 'onError')).toEqual({ reports: [], errors: [], logout: ['Session ended'] })
        expect(await run(page, 'noLogout')).toEqual({ reports: [['error', 'Session ended', 'e403']], errors: [], logout: [] })
        expect(await run(page, 'none')).toEqual({ reports: [['alert', 'Error in download']], errors: [], logout: [] })
    })

    test('the response adapter decides: an adapter that reads the body as unauthorized sends it to the logout handler', async ({ page }) => {
        await page.route('**/stub/dl*', (route) => route.fulfill({ status: 401, contentType: 'application/json',
            body: JSON.stringify({ status: 'signedOut', text: 'Please sign in' }) }))
        await page.evaluate(() => window.jarvis.setResponseAdapter({
            read: (body) => (body && body.status === 'signedOut') ? { kind: 'unauthorized', message: body.text, code: 'S' } : null,
        }))
        expect(await run(page, 'handlers')).toEqual({ reports: [], errors: [], logout: ['Please sign in'] })
        await page.evaluate(() => window.jarvis.setResponseAdapter(null))
    })
})

test.describe('one array bound in several places', () => {
    test('two paths with two row templates ({ a: arr, b: arr }): every method and assignment updates both tables', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="f" data-jarvis-bd>
                <table id="ta"><tbody><tr class="s"><td>head</td></tr><tr data-jarvis="a"><td data-jarvis="name"></td></tr></tbody></table>
                <table id="tb"><tbody><tr data-jarvis="b"><td data-jarvis="name"></td></tr><tr class="s"><td>foot</td></tr></tbody></table></form>`
            const names = (id) => Array.from(document.querySelectorAll(`#${id} tr:not(.s)`)).map(tr => tr.textContent.trim())
            const both = () => [names('ta'), names('tb')]
            const arr = [{ name: 'm' }, { name: 'k' }]
            const model = jarvis.control('f', { a: arr, b: arr })
            const steps = [['bind', both(), model.a === model.b]]
            const list = model.a
            const run = (label, fn) => { fn(); steps.push([label, both(), list.map(i => i === null ? null : i.name)]) }
            run('push', () => list.push({ name: 'p' }))
            run('unshift', () => list.unshift({ name: 'u' }))
            run('splice', () => list.splice(1, 1, { name: 'x' }, { name: 'y' }))
            run('pop', () => list.pop())
            run('shift', () => list.shift())
            run('sort', () => list.sort((l, r) => l.name.localeCompare(r.name)))
            run('reverse', () => list.reverse())
            run('copyWithin', () => list.copyWithin(0, 2))
            run('index', () => { list[1] = { name: 'i' } })
            run('append by index', () => { list[list.length] = { name: 'e' } })
            run('length', () => { list.length = 3 })
            run('item edit', () => { list[0].name = 'edited' })
            run('fill', () => list.fill({ name: 'f' }, 2))
            return steps
        })
        expect(result[0]).toEqual(['bind', [['m', 'k'], ['m', 'k']], true])
        for (const [label, [a, b], items] of result.slice(1)) {
            expect([label, a]).toEqual([label, items])
            expect([label, b]).toEqual([label, items])
        }
    })

    test('a new array at one path redraws that table only; the old array keeps updating the other; null at one path', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="f" data-jarvis-bd>
                <table id="ta"><tbody><tr data-jarvis="a"><td data-jarvis="name"></td></tr></tbody></table>
                <table id="tb"><tbody><tr data-jarvis="b"><td data-jarvis="name"></td></tr></tbody></table></form>`
            const names = (id) => Array.from(document.querySelectorAll(`#${id} tr`)).map(tr => tr.textContent.trim())
            const both = () => [names('ta'), names('tb')]
            const model = jarvis.control('f', { a: [{ name: 'o1' }, { name: 'o2' }], b: [] })
            model.b = model.a
            const steps = [['same array assigned to b', both()]]
            const old = model.a
            const first = old[0]
            model.b = [{ name: 'n1' }]
            steps.push(['new array at b', both()])
            old.push({ name: 'o3' })
            steps.push(['old array push', both()])
            model.b.push({ name: 'n2' })
            steps.push(['new array push', both()])
            first.name = 'o1*'
            steps.push(['old item edit', both()])
            model.a = null
            steps.push(['a = null', both()])
            old.push({ name: 'o4' })
            model.b.pop()
            steps.push(['after null', both()])
            return steps
        })
        expect(result).toEqual([
            ['same array assigned to b', [['o1', 'o2'], ['o1', 'o2']]],
            ['new array at b', [['o1', 'o2'], ['n1']]],
            ['old array push', [['o1', 'o2', 'o3'], ['n1']]],
            ['new array push', [['o1', 'o2', 'o3'], ['n1', 'n2']]],
            ['old item edit', [['o1*', 'o2', 'o3'], ['n1', 'n2']]],
            ['a = null', [[], ['n1', 'n2']]],
            ['after null', [[], ['n1']]],
        ])
    })

    test('a repeated div and a table bound to the same array both follow it', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="g" data-jarvis-bd>
                <div data-jarvis="a" class="rep"><label data-jarvis="name"></label></div>
                <table id="tc"><tbody><tr data-jarvis="b"><td data-jarvis="name"></td></tr></tbody></table></form>`
            const repeats = () => Array.from(document.querySelectorAll('.rep')).filter(d => d.style.display !== 'none').map(d => d.textContent.trim())
            const rows = () => Array.from(document.querySelectorAll('#tc tr')).map(tr => tr.textContent.trim())
            const arr = [{ name: 'x' }]
            const model = jarvis.control('g', { a: arr, b: arr })
            const list = model.a
            const steps = []
            const run = (label, fn) => { fn(); steps.push([label, repeats(), rows(), list.map(i => i.name)]) }
            run('bind', () => {})
            run('push', () => list.push({ name: 'y' }, { name: 'z' }))
            run('splice', () => list.splice(0, 1))
            run('index', () => { list[0] = { name: 'w' } })
            run('item edit', () => { list[1].name = 'z*' })
            run('length', () => { list.length = 1 })
            return steps
        })
        for (const [label, div, table, items] of result) {
            expect([label, div, table]).toEqual([label, items, items])
        }
    })

    test('two controls with the same array; a table that left the page is dropped when the array is bound again', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            const fixture = document.getElementById('fixture')
            const markup = (name) => `<form data-jarvis="${name}" data-jarvis-bd><table><tbody><tr data-jarvis="lines"><td data-jarvis="name"></td></tr></tbody></table></form>`
            fixture.innerHTML = markup('f1') + markup('f2')
            const rows = (name, root = document) => Array.from(root.querySelectorAll(`[data-jarvis="${name}"] tr`)).map(tr => tr.textContent.trim())
            const arr = [{ name: 'a' }]
            const one = jarvis.control('f1', { lines: arr })
            const two = jarvis.control('f2', { lines: arr })
            one.lines.push({ name: 'b' })
            const shared = [rows('f1'), rows('f2'), one.lines === two.lines]
            // The page replaces its markup and binds the same array again: the old forms are no longer drawn into
            const oldForm = fixture.querySelector('[data-jarvis="f1"]')
            fixture.innerHTML = markup('f3')
            const three = jarvis.control('f3', { lines: arr })
            three.lines.push({ name: 'c' })
            return { shared, three: rows('f3'), old: Array.from(oldForm.querySelectorAll('tr')).map(tr => tr.textContent.trim()) }
        })
        expect(result).toEqual({ shared: [['a', 'b'], ['a', 'b'], true], three: ['a', 'b', 'c'], old: ['a', 'b'] })
    })
})

test.describe('multipart: the file inputs it reads', () => {
    const twoForms = async (page) => {
        await page.evaluate(() => {
            document.getElementById('fixture').innerHTML = `
                <form id="fa" data-jarvis="fa" data-jarvis-bd><input type="text" data-jarvis="kind"><input type="file" data-jarvis="files"></form>
                <form id="fb" data-jarvis="fb" data-jarvis-bd><input type="text" data-jarvis="kind"><input type="file" data-jarvis="files"></form>
                <div id="empty"></div>`
        })
        await page.setInputFiles('#fa [data-jarvis="files"]', { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('A') })
        await page.setInputFiles('#fb [data-jarvis="files"]', { name: 'b.txt', mimeType: 'text/plain', buffer: Buffer.from('B') })
        await page.evaluate(() => {
            const { jarvis } = window
            for (const input of document.querySelectorAll('input[type="file"]')) {
                jarvis.data(input, 'dataJarvis', input.files)
            }
            window.rawB = { kind: 'B' }
            window.modelA = jarvis.control('fa', { kind: 'A' })
            window.modelB = jarvis.control('fb', window.rawB)
        })
    }
    const fileOf = (body) => (/filename="([^"]+)"/.exec(body) ?? [null, null])[1]

    test('the form the data is bound to; else the container given; else the first in the page', async ({ page }) => {
        const bodies = await stub(page, 'upload', { json: envelope({ data: { stored: 1 } }) })
        await twoForms(page)
        const results = await page.evaluate(async () => {
            const { jarvis, modelB, rawB } = window
            const cmd = { url: '/stub/upload' }
            return [
                await jarvis.multipart(cmd, modelB, ['files']),                         // bound two-way to form b
                await jarvis.multipart(cmd, rawB, ['files']),                           // its raw object
                await jarvis.multipart(cmd, { kind: 'x' }, ['files']),                  // bound nowhere: the page
                await jarvis.multipart(cmd, { kind: 'x' }, ['files'], undefined, document.getElementById('fb')),
                await jarvis.multipart(cmd, { kind: 'x' }, ['files'], undefined, '#fb'),
                await jarvis.multipart(cmd, window.modelA, ['files'], undefined, '#fb'),  // the container wins
                await jarvis.multipart(cmd, modelB, ['files'], undefined, '#empty'),    // not in the container: none
            ]
        })
        expect(results).toEqual(Array(7).fill({ stored: 1 }))
        expect(bodies.map(b => fileOf(b.body))).toEqual(['b.txt', 'b.txt', 'a.txt', 'b.txt', 'b.txt', 'b.txt', null])
    })

    test('the confirmed resend reads the same inputs', async ({ page }) => {
        const bodies = await stub(page, 'ask', [{ json: envelope({ httpStatusCode: 201, message: 'Sure?', errorCode: 'c1' }) },
            { json: envelope({ data: { done: true } }) }])
        await twoForms(page)
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            return await jarvis.multipart({ url: '/stub/ask' }, { kind: 'x' }, ['files'], true, '#fb')
        })
        expect(result).toEqual({ done: true })
        expect(bodies.map(b => fileOf(b.body))).toEqual(['b.txt', 'b.txt'])
        expect(bodies[1].url).toContain('?confirm=true')
    })
})
