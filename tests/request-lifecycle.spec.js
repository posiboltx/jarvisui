// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Browser tests of how a request of fetch, multipart and downloadFile ends and waits: the pending activity of a
// request whose body cannot be built, the queue of showLoadIcon requests (one at a time, in the order started), the
// 2xx answers of downloadFile, and exceptions thrown by application handlers (they reach the caller's promise).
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

// A stub that records when each request arrives and when its answer is sent (ms since the first arrival), by name
const timedStub = async (page, log) => {
    let first
    await page.route('**/timed/*', async (route) => {
        const now = Date.now()
        first ??= now
        const name = new URL(route.request().url()).pathname.split('/').pop()
        const entry = { name, at: now - first }
        log.push(entry)
        const delayMs = name.startsWith('slow') ? 400 : 0
        await new Promise(resolve => setTimeout(resolve, delayMs))
        entry.answered = Date.now() - first
        if (name.startsWith('fail')) {
            await route.abort('failed')
            return
        }
        if (name.startsWith('dl')) {
            await route.fulfill({ status: 200, body: 'x', headers: { 'Content-Disposition': 'attachment; filename="q.csv"' } })
            return
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope({ data: { name },
            message: name.endsWith('Message') ? 'Saved' : null })) })
    })
}

test.describe('a request whose body cannot be built ends its pending activity', () => {
    test('fetch, with and without showLoadIcon, and multipart: the caller gets the error; awaitPendingActivity does not time out', async ({ page }) => {
        await stub(page, 'ok', { json: envelope({ data: { ok: 1 } }) })
        const result = await page.evaluate(async () => {
            const { jarvis, harness } = window
            const cyclic = { a: 1 }
            cyclic.self = cyclic
            const out = []
            const sends = [
                ['fetch', () => jarvis.fetch({ url: '/stub/ok', inputJson: true }, cyclic)],
                ['fetch showLoadIcon', () => jarvis.fetch({ url: '/stub/ok', inputJson: true, showLoadIcon: true }, cyclic)],
                ['multipart', () => jarvis.multipart({ url: '/stub/ok', inputJson: true, jsonName: 'request' }, cyclic, [])],
                // multipart without file names is no longer refused (it sends no files); a form list that is not pairs is
                ['fetch form list that is not pairs', () => jarvis.fetch({ url: '/stub/ok' }, [1, 2, 3])],
            ]
            for (const [name, send] of sends) {
                let rejected = null
                await send().catch((e) => { rejected = e instanceof TypeError })
                const started = Date.now()
                const waited = await jarvis.awaitPendingActivity(1500)
                out.push([name, rejected, waited, Date.now() - started < 1000])
            }
            return { out, errors: harness.calls.error.splice(0) }
        })
        expect(result.out).toEqual([
            ['fetch', true, true, true], ['fetch showLoadIcon', true, true, true],
            ['multipart', true, true, true], ['fetch form list that is not pairs', true, true, true],
        ])
        expect(result.errors).toEqual([])
    })

    test('a body that cannot be built counts as failed for a wait that watches it', async ({ page }) => {
        await stub(page, 'slow', { delayMs: 300, json: envelope({ data: { ok: 1 } }) })
        const result = await page.evaluate(async () => {
            const { jarvis, harness } = window
            const cyclic = { a: 1 }
            cyclic.self = cyclic
            // The second waits for the first (both showLoadIcon), so it is still pending when the wait starts
            const first = jarvis.fetch({ url: '/stub/slow', inputJson: true, showLoadIcon: true }, { a: 1 })
            const second = jarvis.fetch({ url: '/stub/slow', inputJson: true, showLoadIcon: true }, cyclic).catch(e => e.name)
            const started = Date.now()
            const waited = await jarvis.awaitPendingActivity(5000)
            return { waited, quick: Date.now() - started < 3000, first: await first, second: await second,
                errors: harness.calls.error.splice(0) }
        })
        expect(result).toEqual({ waited: false, quick: true, first: { ok: 1 }, second: 'TypeError', errors: [] })
    })

    test('the confirmed resend: a confirmed body that cannot be built rejects and ends its activity', async ({ page }) => {
        await stub(page, 'ask', { json: envelope({ httpStatusCode: 201, message: 'Sure?', errorCode: 'c1' }) })
        const result = await page.evaluate(async () => {
            const { jarvis, harness } = window
            jarvis.setResponseAdapter({
                read: (body, context) => jarvis.apiResponseAdapter.read(body, context),
                confirmData: (data) => { const copy = { ...data, confirm: true }; copy.self = copy; return copy },
            })
            try {
                let rejected = null
                await jarvis.fetch({ url: '/stub/ask', inputJson: true }, { a: 1 }, true).catch((e) => { rejected = e instanceof TypeError })
                const started = Date.now()
                const waited = await jarvis.awaitPendingActivity(1500)
                return { rejected, waited, quick: Date.now() - started < 1000, confirms: harness.calls.confirm.splice(0),
                    errors: harness.calls.error.splice(0) }
            } finally {
                jarvis.setResponseAdapter(null)
            }
        })
        expect(result).toEqual({ rejected: true, waited: true, quick: true, confirms: [['Sure?', 'c1']], errors: [] })
    })
})

test.describe('showLoadIcon requests: one at a time, in the order started', () => {
    test('three started in the same tick are sent one after the other, each when the one before has its answer', async ({ page }) => {
        const log = []
        await timedStub(page, log)
        const result = await page.evaluate(async () => {
            const { jarvis, harness } = window
            const before = [harness.calls.inProgress, harness.calls.completed]
            // No polling: the only timers set while they wait are the in-progress timers (250 ms) and the request timeouts
            const originalSetTimeout = window.setTimeout
            const timers = []
            window.setTimeout = function (fn, ms, ...rest) {
                timers.push(ms)
                return originalSetTimeout.call(window, fn, ms, ...rest)
            }
            try {
                const answers = await Promise.all(['slowA', 'slowB', 'slowC'].map(name =>
                    jarvis.fetch({ url: `/timed/${name}`, inputJson: true, showLoadIcon: true }, {})))
                return { answers, inProgress: harness.calls.inProgress - before[0],
                    completed: harness.calls.completed - before[1], timers }
            } finally {
                window.setTimeout = originalSetTimeout
            }
        })
        expect(result.answers).toEqual([{ name: 'slowA' }, { name: 'slowB' }, { name: 'slowC' }])
        expect(log.map(e => e.name)).toEqual(['slowA', 'slowB', 'slowC'])
        expect(log[1].at).toBeGreaterThanOrEqual(log[0].answered)
        expect(log[2].at).toBeGreaterThanOrEqual(log[1].answered)
        // inProgress and completed once for the chain (three queued requests of 400 ms each): no flicker between them
        expect(result.inProgress).toBe(1)
        expect(result.completed).toBe(1)
        // ... and the request timeouts (one 120000 ms timer per request sent, cleared when its answer is in)
        expect(result.timers.filter(ms => ms !== 250 && ms !== 120000)).toEqual([])
        expect(result.timers.filter(ms => ms === 120000)).toHaveLength(3)
    })

    test('fetch, multipart and downloadFile share the queue; a request without showLoadIcon is sent at once', async ({ page }) => {
        const log = []
        await timedStub(page, log)
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            const originalClick = HTMLAnchorElement.prototype.click
            let clicked
            const saved = new Promise(resolve => { clicked = resolve })
            HTMLAnchorElement.prototype.click = function () { clicked(this.download) }
            try {
                const a = jarvis.multipart({ url: '/timed/slowMultipart' }, { a: 1 }, [])
                const b = jarvis.fetch({ url: '/timed/slowFetch', inputJson: true, showLoadIcon: true }, {})
                const c = jarvis.downloadFile({ url: '/timed/dl', inputJson: true, showLoadIcon: true }, {}, 'q.csv')
                const plain = jarvis.fetch({ url: '/timed/plain', inputJson: true }, {})
                return { answers: [await a, await b, await plain], downloaded: (await c, await saved) }
            } finally {
                HTMLAnchorElement.prototype.click = originalClick
            }
        })
        expect(result).toEqual({ answers: [{ name: 'slowMultipart' }, { name: 'slowFetch' }, { name: 'plain' }], downloaded: 'q.csv' })
        const byName = Object.fromEntries(log.map(e => [e.name, e]))
        // the plain fetch did not wait for the queue
        expect(byName.plain.at).toBeLessThan(byName.slowMultipart.answered)
        expect(log.filter(e => e.name !== 'plain').map(e => e.name)).toEqual(['slowMultipart', 'slowFetch', 'dl'])
        expect(byName.slowFetch.at).toBeGreaterThanOrEqual(byName.slowMultipart.answered)
        expect(byName.dl.at).toBeGreaterThanOrEqual(byName.slowFetch.answered)
    })

    test('a request that fails or throws lets the next one go', async ({ page }) => {
        const log = []
        await timedStub(page, log)
        const result = await page.evaluate(async () => {
            const { jarvis, harness } = window
            const cyclic = {}
            cyclic.self = cyclic
            const cmd = (name, extra = {}) => ({ url: `/timed/${name}`, inputJson: true, showLoadIcon: true, ...extra })
            const throwing = () => { throw new Error('handler') }
            const before = harness.calls.completed
            const outcome = (p) => p.then(v => v, e => 'rejected: ' + e.message)
            const all = await Promise.all([
                outcome(jarvis.fetch(cmd('failNetwork'), {})),
                outcome(jarvis.fetch(cmd('slowCycle'), cyclic)),
                outcome(jarvis.fetch(cmd('slowMessage', { onMessage: throwing }), {})),
                outcome(jarvis.fetch(cmd('last'), {})),
            ])
            return { all, completed: harness.calls.completed - before, errors: harness.calls.error.splice(0) }
        })
        expect(result.all).toEqual([null, expect.stringMatching(/^rejected: /), 'rejected: handler', { name: 'last' }])
        // the request whose body could not be built was never sent
        expect(log.map(e => e.name)).toEqual(['failNetwork', 'slowMessage', 'last'])
        // one completed for the chain of four queued requests
        expect(result.completed).toBe(1)
        expect(result.errors).toEqual([['Internal Server Error', 0]])
    })

    test('a completed handler that throws: the request rejects with it and the queue moves on', async ({ page }) => {
        const log = []
        await timedStub(page, log)
        const result = await page.evaluate(async () => {
            const { jarvis, harness } = window
            let throwOnce = true
            const completed = []
            jarvis.registerInProgressAndCompleted(() => {}, () => {
                completed.push(Date.now())
                if (throwOnce) { throwOnce = false; throw new Error('completed failed') }
            })
            try {
                const outcome = (p) => p.then(v => v, e => 'rejected: ' + e.message)
                const all = await Promise.all([
                    outcome(jarvis.fetch({ url: '/timed/slowFirst', inputJson: true, showLoadIcon: true }, {})),
                    outcome(jarvis.fetch({ url: '/timed/second', inputJson: true, showLoadIcon: true }, {})),
                ])
                const started = Date.now()
                const waited = await jarvis.awaitPendingActivity(1500)
                return { all, completed: completed.length, waited, quick: Date.now() - started < 1000,
                    errors: harness.calls.error.splice(0) }
            } finally {
                harness.register()
            }
        })
        // completed runs once, when the chain ends: the last request of the chain rejects with its exception
        expect(result).toEqual({ all: [{ name: 'slowFirst' }, 'rejected: completed failed'], completed: 1, waited: true,
            quick: true, errors: [] })
    })
})

test.describe('downloadFile: 2xx answers', () => {
    // name → [answer, what is reported]
    const json = (fields) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(envelope(fields)) })
    const cases = {
        ok200: [{ status: 200, body: 'a,b', headers: { 'Content-Disposition': 'attachment; filename="a.csv"' } }, [['click', 'a.csv']]],
        created201: [{ status: 201, body: 'c', headers: { 'Content-Disposition': 'attachment; filename="c.csv"' } }, [['click', 'c.csv']]],
        partial206: [{ status: 206, body: 'p' }, [['click', 'x.csv']]],
        noContent204: [{ status: 204, body: '' }, []],
        empty200: [{ status: 200, body: '' }, []],
        errorEnvelope: [json({ httpStatusCode: 500, message: 'No report', errorCode: 'R1' }), [['error', 'No report', 'R1']]],
        loggedOut: [json({ httpStatusCode: 403, message: 'Session ended' }), [['logout', 'Session ended']]],
        okEnvelope: [{ ...json({ data: { a: 1 } }), headers: { 'Content-Disposition': 'attachment; filename="d.json"' } }, [['click', 'd.json']]],
        plainJson: [{ status: 200, contentType: 'application/json', body: '[1,2]' }, [['click', 'x.csv']]],
        problemJson: [{ status: 200, contentType: 'application/problem+json; charset=utf-8',
            body: JSON.stringify(envelope({ httpStatusCode: 400, message: 'Bad', errorCode: 'B1' })) }, [['error', 'Bad', 'B1']]],
    }

    test('any 2xx with a body is saved; no body saves nothing; a JSON answer the adapter reads as a failure goes to the handlers', async ({ page }) => {
        await page.route('**/stub/dl2/*', (route) => route.fulfill(cases[new URL(route.request().url()).pathname.split('/').pop()][0]))
        const result = await page.evaluate(async (names) => {
            const { jarvis, harness } = window
            const reports = []
            const originalClick = HTMLAnchorElement.prototype.click
            const originalAlert = window.alert
            HTMLAnchorElement.prototype.click = function () { reports.push(['click', this.download]) }
            window.alert = (m) => reports.push(['alert', m])
            const out = {}
            try {
                for (const name of names) {
                    const before = harness.calls.completed
                    await jarvis.downloadFile({ url: `/stub/dl2/${name}`, inputJson: true, showLoadIcon: true }, {}, 'x.csv')
                    const deadline = Date.now() + 3000
                    while (harness.calls.completed === before && Date.now() < deadline) {
                        await new Promise(r => setTimeout(r, 20))
                    }
                    // time for the answer to be read and handled
                    await new Promise(r => setTimeout(r, 100))
                    out[name] = [...reports.splice(0), ...harness.calls.error.splice(0).map(e => ['error', ...e]),
                        ...harness.calls.logout.splice(0).map(m => ['logout', m])]
                }
                return out
            } finally {
                HTMLAnchorElement.prototype.click = originalClick
                window.alert = originalAlert
            }
        }, Object.keys(cases))
        expect(result).toEqual(Object.fromEntries(Object.entries(cases).map(([name, [, reported]]) => [name, reported])))
    })

    test('a 2xx JSON error envelope goes to the command onError first', async ({ page }) => {
        await page.route('**/stub/dl2*', (route) => route.fulfill(cases.errorEnvelope[0]))
        const result = await page.evaluate(async () => {
            const { jarvis, harness } = window
            const own = []
            await jarvis.downloadFile({ url: '/stub/dl2', inputJson: true, onError: (m, c) => own.push([m, c]) }, {}, 'x.csv')
            const deadline = Date.now() + 3000
            while (own.length === 0 && Date.now() < deadline) {
                await new Promise(r => setTimeout(r, 20))
            }
            return { own, errors: harness.calls.error.splice(0) }
        })
        expect(result).toEqual({ own: [['No report', 'R1']], errors: [] })
    })
})

test.describe('an exception of an application handler reaches the caller', () => {
    // A transport plays the server, keyed by the last part of the url
    const server = `
        const env = (fields) => ({ httpHeaders: null, httpStatusCode: 200, message: null, data: null, otherParams: null, errorCode: null, ...fields })
        window.fakeServer = async ({ url }) => {
            switch (url.split('?')[0].split('/').pop()) {
                case 'ok': return env({ data: { ok: 1 } })
                case 'message': return env({ message: 'Saved', errorCode: 'm1', data: { ok: 1 } })
                case 'ask': return env({ httpStatusCode: 201, message: 'Sure?', errorCode: 'c1' })
                case 'outOk': return env({ httpStatusCode: 403, message: 'Logged out' })
                case 'failOk': return env({ httpStatusCode: 500, message: 'Failed', errorCode: 'e500' })
            }
        }`

    // [name, path, which handler throws]
    const throwers = [
        ['onMessage', 'message', 'onMessage'], ['error handler with a message', 'message', 'error'],
        ['onError', 'failOk', 'onError'], ['error handler', 'failOk', 'error'],
        ['confirm handler', 'ask', 'confirm'], ['logout handler', 'outOk', 'logout'],
        ['completed handler', 'ok', 'completed'], ['response adapter', 'ok', 'adapter'],
    ]

    for (const kind of ['fetch', 'multipart']) {
        test(`${kind}: rejects with the handler's own error, after the in-progress share and the activity are given back`, async ({ page }) => {
            await page.addScriptTag({ content: server })
            const result = await page.evaluate(async ([kind, throwers]) => {
                const { jarvis, harness } = window
                const out = []
                const thrown = new Error('from the application')
                const throwIt = () => { throw thrown }
                const originalAlert = window.alert
                const alerts = []
                window.alert = (m) => alerts.push(m)
                try {
                    for (const [name, path, which] of throwers) {
                        harness.register()
                        const errorCalls = []
                        jarvis.registerErrorHandler(
                            which === 'error' ? throwIt : (m, c) => errorCalls.push([m, c]),
                            which === 'confirm' ? async () => { throw thrown } : async () => true,
                            which === 'logout' ? async () => { throw thrown } : async () => {})
                        const counts = { inProgress: 0, completed: 0 }
                        jarvis.registerInProgressAndCompleted(() => { counts.inProgress += 1 },
                            () => { counts.completed += 1; if (which === 'completed') throw thrown })
                        if (which === 'adapter') {
                            jarvis.setResponseAdapter({ read: throwIt })
                        }
                        const cmd = { url: `/fake/${path}`, inputJson: true, jsonName: 'request', showLoadIcon: true }
                        if (which === 'onMessage') cmd.onMessage = throwIt
                        if (which === 'onError') cmd.onError = throwIt
                        jarvis.setTransport(window.fakeServer)
                        let outcome
                        const sent = kind === 'fetch' ? jarvis.fetch(cmd, { a: 1 }, true) : jarvis.multipart(cmd, { a: 1 }, [], true)
                        // a wait that watches the request: the request counts as failed
                        const watching = jarvis.awaitPendingActivity(1500)
                        try {
                            outcome = ['resolved', await sent]
                        } catch (e) {
                            outcome = ['rejected', e === thrown]
                        } finally {
                            jarvis.setTransport(undefined)
                            jarvis.setResponseAdapter(null)
                        }
                        const watched = await watching
                        const started = Date.now()
                        const after = await jarvis.awaitPendingActivity(1500)
                        out.push([name, outcome, counts.completed, watched, after, Date.now() - started < 1000, errorCalls])
                    }
                    return { out, alerts }
                } finally {
                    window.alert = originalAlert
                    jarvis.setTransport(undefined)
                    jarvis.setResponseAdapter(null)
                    harness.register()
                }
            }, [kind, throwers])
            expect(result.out).toEqual(throwers.map(([name]) => [name, ['rejected', true], 1, false, true, true, []]))
            expect(result.alerts).toEqual([])
        })
    }
})
