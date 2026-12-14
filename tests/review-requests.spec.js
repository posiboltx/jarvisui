// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Browser tests of the request and event fixes from the second review: answer data returned as it is (no resend for a
// data of true), keys that would reach a prototype, request timeouts, the pending activities of awaitPendingActivity
// (unrelated failures, the confirmed resend, downloadFile), downloadFile file names, object URLs and handler
// exceptions, error bodies without a message, form-encoded null and undefined, the repeat-click guard of handle(),
// writable cancelBubble / returnValue, and delegated clicks on elements made read-only by permissions.
import { test, expect } from '@playwright/test'
import { envelope } from './support.js'

let errors
test.beforeEach(async ({ page }) => {
    errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    // The browser's own log line for an HTTP error status of a stub answer is not an error of the page
    page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text()) })
    await page.goto('/tests/harness.html')
    await page.waitForFunction(() => window.harness !== undefined)
})

test.afterEach(async () => {
    expect(errors).toEqual([])
})

test.describe('answer data is returned as it is', () => {
    test('fetch: every ok data (true, false, 0, \'\', numbers, strings, null, objects, arrays) once, no resend', async ({ page }) => {
        const result = await page.evaluate(async (envelope) => {
            const { jarvis } = window
            window.harness.register()
            const values = [true, false, 0, '', 123, 'INV-001', null, { a: 1 }, [1, 2]]
            const out = []
            for (const value of values) {
                let calls = 0
                jarvis.setTransport(async () => { calls += 1; return { ...envelope, data: value } })
                const answer = await jarvis.fetch({ url: '/x', inputJson: true }, { id: 1 }, true)
                out.push([answer, calls])
            }
            // A plain answer (not an envelope) is returned as it is too
            for (const value of [true, 'plain', 42]) {
                let calls = 0
                jarvis.setTransport(async () => { calls += 1; return value })
                out.push([await jarvis.fetch({ url: '/x', inputJson: true }, { id: 1 }, true), calls])
            }
            return { out, confirms: window.harness.calls.confirm.length }
        }, envelope({}))
        expect(result.out).toEqual([[true, 1], [false, 1], [0, 1], ['', 1], [123, 1], ['INV-001', 1], [null, 1],
            [{ a: 1 }, 1], [[1, 2], 1], [true, 1], ['plain', 1], [42, 1]])
        expect(result.confirms).toBe(0)
    })

    test('multipart: data true is returned, the upload is sent once', async ({ page }) => {
        const result = await page.evaluate(async (envelope) => {
            const { jarvis } = window
            window.harness.register()
            let calls = 0
            jarvis.setTransport(async () => { calls += 1; return { ...envelope, data: true } })
            const answer = await jarvis.multipart({ url: '/upload' }, { a: 1 }, [], true)
            return [answer, calls]
        }, envelope({}))
        expect(result).toEqual([true, 1])
    })

    test('dataType text: a text answer that is not JSON resolves with the text', async ({ page }) => {
        await page.route('**/stub/text*', (route) => route.fulfill({ status: 200, contentType: 'text/plain', body: 'hello, world' }))
        const answer = await page.evaluate(async () => {
            window.harness.register()
            return window.jarvis.fetch({ url: '/stub/text', inputJson: true, dataType: 'text' }, { a: 1 })
        })
        expect(answer).toBe('hello, world')
    })

    test('a confirm answer is still asked and resent; the confirmed answer\'s data (false) is returned', async ({ page }) => {
        const result = await page.evaluate(async (envelopes) => {
            const { jarvis } = window
            window.harness.register()
            const sent = []
            jarvis.setTransport(async ({ data }) => { sent.push(data); return envelopes[sent.length - 1] })
            const answer = await jarvis.fetch({ url: '/x', inputJson: true }, { id: 1 }, true)
            return { answer, sent, confirms: window.harness.calls.confirm.length }
        }, [envelope({ httpStatusCode: 201, message: 'Sure?' }), envelope({ data: false })])
        expect(result).toEqual({ answer: false, sent: [{ id: 1 }, { id: 1, confirm: true }], confirms: 1 })
    })

    test('a command with no body (null, undefined) or a plain value is resent with confirm=true on the URL', async ({ page }) => {
        const result = await page.evaluate(async (envelopes) => {
            const { jarvis } = window
            window.harness.register()
            const out = []
            for (const body of [null, undefined, 5]) {
                const sent = []
                jarvis.setTransport(async ({ url, data }) => { sent.push([url, data]); return envelopes[sent.length - 1] })
                const answer = await jarvis.fetch({ url: '/del/5', inputJson: true }, body, true)
                out.push({ answer, sent })
            }
            return out
        }, [envelope({ httpStatusCode: 201, message: 'Sure?' }), envelope({ data: 'done' })])
        expect(result).toEqual([
            { answer: 'done', sent: [['/del/5', null], ['/del/5?confirm=true', null]] },
            { answer: 'done', sent: [['/del/5', undefined], ['/del/5?confirm=true', undefined]] },
            { answer: 'done', sent: [['/del/5', 5], ['/del/5?confirm=true', 5]] },
        ])
    })
})

test.describe('keys that would reach a prototype', () => {
    test('setMessages, form bodies and headers from JSON.parse never change Object.prototype', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            window.harness.register()
            jarvis.setMessages(JSON.parse('{"__proto__": {"pollutedA": 1}, "constructor": {"prototype": {"pollutedB": 1}}}'))
            let body
            jarvis.setTransport(async ({ data, headers }) => { body = [data, headers]; return null })
            await jarvis.fetch({ url: '/x' }, JSON.parse('{"__proto__": {"pollutedC": 1}, "a": 1}'),
                undefined, JSON.parse('{"__proto__": {"pollutedD": 1}}'))
            const probe = {}
            return [['pollutedA', 'pollutedB', 'pollutedC', 'pollutedD'].filter(k => k in probe), body[0].a]
        })
        expect(result).toEqual([[], 1])
    })
})

test.describe('request timeouts', () => {
    test('a request that never answers times out (requestTimedOut, -2) and the queue goes on', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            window.harness.register()
            jarvis.setRequestTimeout(80)
            const signals = []
            jarvis.setTransport(({ url, signal }) => {
                signals.push(signal)
                return url === '/hang' ? new Promise(() => {}) : Promise.resolve('done')
            })
            const hung = jarvis.fetch({ url: '/hang', inputJson: true, showLoadIcon: true }, {})
            const next = jarvis.fetch({ url: '/next', inputJson: true, showLoadIcon: true }, {})
            const answers = await Promise.all([hung, next])
            return { answers, errors: window.harness.calls.error.map(e => e[1]), aborted: signals[0].aborted,
                kinds: signals.map(s => s instanceof AbortSignal) }
        })
        expect(result).toEqual({ answers: [null, 'done'], errors: [-2], aborted: true, kinds: [true, true] })
    })

    test('command.timeout overrides the default; 0 means no timeout; the activity counts as failed', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            window.harness.register()
            jarvis.setTransport(({ url }) => url === '/slow'
                ? new Promise(resolve => setTimeout(() => resolve('late'), 150)) : new Promise(() => {}))
            const timedOut = jarvis.fetch({ url: '/hang', inputJson: true, timeout: 50 }, {})
            const waited = await jarvis.awaitPendingActivity(2000)
            const noTimeout = await jarvis.fetch({ url: '/slow', inputJson: true, timeout: 0 }, {})
            const invalid = (() => { try { jarvis.setRequestTimeout(-1); return 'accepted' } catch (e) { return e.name } })()
            return [await timedOut, waited, noTimeout, invalid, window.harness.calls.error.map(e => e[1])]
        })
        expect(result).toEqual([null, false, 'late', 'TypeError', [-2]])
    })

    test('multipart and downloadFile time out too', async ({ page }) => {
        await page.route('**/stub/dlhang*', () => { /* never answered */ })
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            window.harness.register()
            jarvis.setRequestTimeout(60)
            jarvis.setTransport(() => new Promise(() => {}))
            const upload = await jarvis.multipart({ url: '/upload' }, { a: 1 }, [])
            jarvis.setTransport(undefined)
            await jarvis.downloadFile({ url: '/stub/dlhang', inputJson: true }, { a: 1 }, 'x.csv')
            return [upload, window.harness.calls.error.map(e => e[1])]
        })
        expect(result).toEqual([null, [-2, -2]])
    })
})

test.describe('awaitPendingActivity', () => {
    test('a failure it was not waiting for does not count', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            window.harness.register()
            jarvis.setTransport(({ url }) => url === '/slow'
                ? new Promise(resolve => setTimeout(() => resolve('ok'), 100))
                : Promise.reject({ status: 500, responseJSON: { message: 'broken' } }))
            const slow = jarvis.fetch({ url: '/slow', inputJson: true }, {})
            const waiting = jarvis.awaitPendingActivity(2000)
            // started after the wait: not watched
            await jarvis.fetch({ url: '/fails', inputJson: true }, {})
            return [await waiting, await slow]
        })
        expect(result).toEqual([true, 'ok'])
    })

    test('the confirmed resend is waited for as part of its request, and its failure counts', async ({ page }) => {
        const result = await page.evaluate(async (confirm) => {
            const { jarvis } = window
            window.harness.register()
            let calls = 0
            jarvis.setTransport(async () => {
                calls += 1
                if (calls === 1) {
                    return confirm
                }
                await new Promise(r => setTimeout(r, 50))
                throw { status: 500, responseJSON: { message: 'resend failed' } }
            })
            const request = jarvis.fetch({ url: '/x', inputJson: true }, { id: 1 }, true)
            const waited = await jarvis.awaitPendingActivity(2000)
            return [waited, await request, calls]
        }, envelope({ httpStatusCode: 201, message: 'Sure?' }))
        expect(result).toEqual([false, null, 2])
    })

    test('downloadFile is waited for, and its failure counts', async ({ page }) => {
        await page.route('**/stub/dlfail*', async (route) => {
            await new Promise(r => setTimeout(r, 100))
            await route.fulfill({ status: 500, contentType: 'text/html', body: '<p>error</p>' })
        })
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            window.harness.register()
            const download = jarvis.downloadFile({ url: '/stub/dlfail', inputJson: true }, { a: 1 }, 'x.csv')
            const waited = await jarvis.awaitPendingActivity(2000)
            await download
            return [waited, window.harness.calls.error]
        })
        expect(result).toEqual([false, [['Download Error', 500]]])
    })
})

test.describe('downloadFile', () => {
    // Saves through a link: records the names clicked, and the object URLs created and revoked
    const download = (page, disposition) => page.evaluate(async (disposition) => {
        const { jarvis } = window
        window.harness.register()
        const clicked = []
        const created = []
        const revoked = []
        const originalClick = HTMLAnchorElement.prototype.click
        const originalCreate = URL.createObjectURL
        const originalRevoke = URL.revokeObjectURL
        HTMLAnchorElement.prototype.click = function () { clicked.push(this.download) }
        URL.createObjectURL = (blob) => { const url = originalCreate(blob); created.push(url); return url }
        URL.revokeObjectURL = (url) => { revoked.push(url); originalRevoke(url) }
        try {
            await jarvis.downloadFile({ url: `/stub/file?d=${encodeURIComponent(disposition)}`, inputJson: true }, {}, 'default.bin')
            await new Promise(r => setTimeout(r, 1300))
            return { clicked, frames: document.querySelectorAll('iframe').length, created: created.length,
                revoked: revoked.filter(url => created.includes(url)).length }
        } finally {
            HTMLAnchorElement.prototype.click = originalClick
            URL.createObjectURL = originalCreate
            URL.revokeObjectURL = originalRevoke
        }
    }, disposition)

    test.beforeEach(async ({ page }) => {
        await page.route('**/stub/file*', (route) => {
            const disposition = new URL(route.request().url()).searchParams.get('d')
            return route.fulfill({ status: 200, contentType: 'text/csv', body: 'a,b', headers: { 'Content-Disposition': disposition } })
        })
    })

    test('filename* (RFC 5987) comes first; parameters after the name are not part of it; the URL is revoked', async ({ page }) => {
        expect(await download(page, 'attachment; filename="fallback.bin"; filename*=UTF-8\'\'r%C3%A9sum%C3%A9.pdf'))
            .toEqual({ clicked: ['résumé.pdf'], frames: 0, created: 1, revoked: 1 })
        expect(await download(page, 'attachment; filename=report.csv; size=12'))
            .toEqual({ clicked: ['report.csv'], frames: 0, created: 1, revoked: 1 })
    })

    test('inline is read from the disposition type, not from the text', async ({ page }) => {
        expect(await download(page, 'attachment; filename="inline-report.pdf"'))
            .toEqual({ clicked: ['inline-report.pdf'], frames: 0, created: 1, revoked: 1 })
    })

    test('a handler that throws rejects the downloadFile promise (no unhandled error)', async ({ page }) => {
        await page.route('**/stub/dlerr*', (route) => route.fulfill({ status: 500, contentType: 'text/html', body: 'x' }))
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            jarvis.registerErrorHandler(() => { throw new Error('toast failed') }, undefined, undefined)
            try {
                await jarvis.downloadFile({ url: '/stub/dlerr', inputJson: true }, {}, 'x.csv')
                return 'resolved'
            } catch (e) {
                return e.message
            }
        })
        expect(result).toBe('toast failed')
    })
})

test.describe('failure answers', () => {
    test('an error body without a message: internalServerError with the HTTP status as code', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            window.harness.register()
            jarvis.setTransport(() => Promise.reject({ status: 500, responseJSON: { detail: 'no message here' } }))
            await jarvis.fetch({ url: '/x', inputJson: true }, {})
            const reported = []
            await jarvis.fetch({ url: '/x', inputJson: true, onError: (m, c) => reported.push([m, c]) }, {})
            return [window.harness.calls.error, reported]
        })
        expect(result).toEqual([[['Internal Server Error', 500]], [['Internal Server Error', 500]]])
    })

    test('form-encoded bodies leave undefined out and send null as an empty value', async ({ page }) => {
        const bodies = []
        await page.route('**/stub/form*', (route) => {
            bodies.push(route.request().postData())
            return route.fulfill({ status: 200, contentType: 'application/json', body: 'null' })
        })
        await page.evaluate(async () => {
            window.harness.register()
            await window.jarvis.fetch({ url: '/stub/form' }, { name: 'A', note: null, ref: undefined, qty: 0 })
        })
        expect(bodies).toEqual(['name=A&note=&qty=0'])
    })
})

test.describe('handle()', () => {
    const mount = async (page) => page.evaluate(() => {
        document.getElementById('fixture').innerHTML = `<div id="host"><button type="button" data-jarvis="plus">+</button>
            <span data-jarvis="rate">rate</span></div>`
    })

    test('dblclick and custom events with a detail reach their handler; repeat clicks are guarded (by default only)', async ({ page }) => {
        await mount(page)
        const result = await page.evaluate(() => {
            const { jarvis } = window
            const seen = []
            jarvis.handle('plus', 'dblclick', () => { seen.push('dblclick') })
            jarvis.handle('rate', 'rated', (e) => { seen.push('rated ' + e.detail) })
            const button = document.querySelector('[data-jarvis="plus"]')
            button.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }))
            document.querySelector('[data-jarvis="rate"]').dispatchEvent(new CustomEvent('rated', { bubbles: true, detail: 5 }))
            let guarded = 0
            jarvis.handle('plus', 'click', () => { guarded += 1 })
            for (const detail of [1, 2, 3]) {
                button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
            }
            let all = 0
            jarvis.handle('rate', 'click', () => { all += 1 }, undefined, { ignoreRepeatClicks: false })
            for (const detail of [1, 2, 3]) {
                document.querySelector('[data-jarvis="rate"]').dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
            }
            return { seen, guarded, all }
        })
        expect(result).toEqual({ seen: ['dblclick', 'rated 5'], guarded: 1, all: 3 })
    })

    test('a handler may set cancelBubble and returnValue', async ({ page }) => {
        await mount(page)
        const result = await page.evaluate(() => {
            const { jarvis } = window
            let outer = 0
            jarvis.handle('plus', 'click', (e) => { e.cancelBubble = true; e.returnValue = false })
            const count = () => { outer += 1 }
            window.addEventListener('click', count)
            const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })
            document.querySelector('[data-jarvis="plus"]').dispatchEvent(event)
            window.removeEventListener('click', count)
            return [event.defaultPrevented, outer]
        })
        expect(result).toEqual([true, 0])
    })

    test('a readonly permission stops delegated clicks on links and on elements inside a disabled section', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<div id="host">
                <a href="#" data-jarvis="del" data-jarvis-display="del">Delete</a>
                <div data-jarvis-display="tools"><span data-jarvis="tool">tool</span></div>
                <a href="#" data-jarvis="open">Open</a></div>`
            const ran = []
            for (const name of ['del', 'tool', 'open']) {
                jarvis.handle(name, 'click', (e) => { e.preventDefault(); ran.push(name) })
            }
            jarvis.handlePrivConfig({ del: 'readonly', tools: 'READONLY' })
            for (const name of ['del', 'tool', 'open']) {
                document.querySelector(`[data-jarvis="${name}"]`).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
            }
            jarvis.handlePrivConfig({ del: 'editable', tools: 'editable' })
            document.querySelector('[data-jarvis="del"]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
            return ran
        })
        expect(result).toEqual(['open', 'del'])
    })
})
