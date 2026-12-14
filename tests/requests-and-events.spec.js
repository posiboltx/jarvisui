// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Browser tests of the request and event fixes from the third review: the confirmed resend of a context-addressed
// command, confirm questions asked one at a time, downloadFile credentials and its print frame, 401/403 answers that
// have no body to read, field errors of a 2xx error envelope, an error body with an empty message, the busy indicator
// of a chain of queued requests, the repeat-click guard and default actions, handleForm after clearAllEventHandlers and
// on an element that is not a form, a select-input emptied when its value is 0, the multipart part name of inputJson,
// and deepcopy of undefined and null.
import { test, expect } from '@playwright/test'
import { envelope } from './support.js'

let errors
test.beforeEach(async ({ page }) => {
    errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    // The browser's own log line for an HTTP error status of a stub answer is not an error of the page
    page.on('console', (m) => {
        if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text())
    })
    await page.goto('/tests/harness.html')
    await page.waitForFunction(() => window.harness !== undefined)
})

test.afterEach(async () => {
    expect(errors).toEqual([])
})

test.describe('confirm', () => {
    test('a context-addressed command is sent again to its own address marked as confirmed (fetch and multipart); a second confirm ends the loop', async ({ page }) => {
        const result = await page.evaluate(async (env) => {
            const { jarvis, harness } = window
            harness.register()
            const sent = []
            const answers = []
            jarvis.setTransport(async ({ url }) => { sent.push(url); return answers.shift() })
            const ask = { ...env, httpStatusCode: 201, message: 'Sure?', errorCode: 'c' }
            const command = { url: '/ignored', absolute: null, context: 'other/api/save', inputJson: true }
            const out = {}
            // fetch with a list body: yes, then ok
            answers.push(ask, { ...env, data: 'saved' })
            out.fetch = [await jarvis.fetch(command, [1, 2], true), sent.splice(0)]
            // fetch asked again on the resend: the second question is answered no, nothing more is sent
            answers.push(ask, ask)
            const replies = [true, false]
            jarvis.registerErrorHandler((m, c) => harness.calls.error.push([m, c]), async () => replies.shift(), undefined)
            out.fetchAgain = [await jarvis.fetch(command, [1], true), sent.splice(0), replies.length]
            harness.register()
            // multipart: yes, then ok; then yes, then a confirm on the resend (goes to the error handler, null)
            answers.push(ask, { ...env, data: 'uploaded' })
            out.multipart = [await jarvis.multipart(command, { a: 1 }, [], true), sent.splice(0)]
            answers.push(ask, ask)
            out.multipartAgain = [await jarvis.multipart(command, { a: 1 }, [], true), sent.splice(0),
                harness.calls.error.splice(0)]
            jarvis.setTransport(null)
            return out
        }, envelope({}))
        const base = (url) => url.replace(/^.*\/other\/api\/save/, '/other/api/save')
        expect(result.fetch[0]).toBe('saved')
        expect(result.fetch[1].map(base)).toEqual(['/other/api/save', '/other/api/save?confirm=true'])
        expect(result.fetchAgain[0]).toBe(null)
        expect(result.fetchAgain[2]).toBe(0)
        expect(result.fetchAgain[1].map(base)).toEqual(['/other/api/save', '/other/api/save?confirm=true'])
        expect(result.multipart[0]).toBe('uploaded')
        expect(result.multipart[1].map(base)).toEqual(['/other/api/save', '/other/api/save?confirm=true'])
        expect(result.multipartAgain[0]).toBe(null)
        expect(result.multipartAgain[1].map(base)).toEqual(['/other/api/save', '/other/api/save?confirm=true'])
        expect(result.multipartAgain[2]).toEqual([['Sure?', 'c']])
    })

    test('confirm questions are asked one at a time; each answer goes to its own command', async ({ page }) => {
        const result = await page.evaluate(async (env) => {
            const { jarvis } = window
            let open = 0
            let most = 0
            const asked = []
            const pending = []
            jarvis.registerErrorHandler(() => {}, (message) => {
                open += 1
                most = Math.max(most, open)
                asked.push(message)
                return new Promise((resolve) => pending.push((answer) => { open -= 1; resolve(answer) }))
            }, undefined)
            jarvis.setTransport(async ({ data }) => (data.confirm
                ? { ...env, data: 'done ' + data.n }
                : { ...env, httpStatusCode: 201, message: 'Sure ' + data.n + '?' }))
            const a = jarvis.fetch({ url: '/x', inputJson: true }, { n: 1 }, true)
            const b = jarvis.fetch({ url: '/x', inputJson: true }, { n: 2 }, true)
            const wait = async (n) => { while (pending.length < n) await new Promise(r => setTimeout(r, 5)) }
            await wait(1)
            await new Promise(r => setTimeout(r, 50))
            const beforeFirstAnswer = asked.slice()
            pending[0](false)
            await wait(2)
            pending[1](true)
            const answers = [await a, await b]
            jarvis.setTransport(null)
            return { beforeFirstAnswer, asked, most, answers }
        }, envelope({}))
        expect(result).toEqual({ beforeFirstAnswer: ['Sure 1?'], asked: ['Sure 1?', 'Sure 2?'], most: 1,
            answers: [null, 'done 2'] })
    })
})

test.describe('downloadFile', () => {
    test('sends the cookies of the page (withCredentials) and prints an inline PDF through a frame out of sight', async ({ page }) => {
        await page.route('**/stub/print*', (r) => r.fulfill({ status: 200, contentType: 'application/pdf',
            headers: { 'Content-Disposition': 'inline; filename="r.pdf"' }, body: '%PDF-1.4' }))
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            window.harness.register()
            const credentials = []
            const send = XMLHttpRequest.prototype.send
            XMLHttpRequest.prototype.send = function (body) { credentials.push(this.withCredentials); return send.call(this, body) }
            const frame = new Promise((resolve) => {
                const observer = new MutationObserver(() => {
                    const iframe = document.querySelector('iframe.pdf-container')
                    if (iframe !== null) {
                        observer.disconnect()
                        const style = getComputedStyle(iframe)
                        const box = iframe.getBoundingClientRect()
                        resolve({ visibility: style.visibility, display: style.display, width: box.width, height: box.height,
                            ariaHidden: iframe.getAttribute('aria-hidden'), tabIndex: iframe.tabIndex })
                        iframe.remove()      // before it loads: no print dialog in the test
                    }
                })
                observer.observe(document.body, { childList: true })
            })
            try {
                await jarvis.downloadFile({ url: '/stub/print', inputJson: true }, { id: 1 }, 'r.pdf')
                return { credentials, frame: await frame }
            } finally {
                XMLHttpRequest.prototype.send = send
            }
        })
        expect(result.credentials).toEqual([true])
        // rendered (a frame that is not rendered is not printed) but out of sight and taking no room
        expect(result.frame.display).not.toBe('none')
        expect({ ...result.frame, display: undefined }).toEqual({ visibility: 'hidden', display: undefined, width: 0, height: 0, ariaHidden: 'true', tabIndex: -1 })
    })

    test('an inline PDF the browser will not let the page print is downloaded instead (no page error)', async ({ page }) => {
        await page.route('**/stub/print*', (r) => r.fulfill({ status: 200, contentType: 'application/pdf',
            headers: { 'Content-Disposition': 'inline; filename="r.pdf"' }, body: '%PDF-1.4' }))
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            window.harness.register()
            // As Firefox does for a PDF shown in its own viewer: the frame's window refuses print()
            const descriptor = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow')
            Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', { configurable: true, get() {
                return { focus() {}, print() { throw new DOMException('Permission denied to access property print', 'SecurityError') } }
            } })
            const clickOriginal = HTMLAnchorElement.prototype.click
            const clicked = []
            const downloaded = new Promise((resolve) => {
                HTMLAnchorElement.prototype.click = function () { clicked.push(this.download); resolve() }
            })
            try {
                await jarvis.downloadFile({ url: '/stub/print', inputJson: true }, { id: 1 }, 'r.pdf')
                await Promise.race([downloaded, new Promise(r => setTimeout(r, 1000))])
                // Headless Chromium never loads a PDF in a frame: run the frame's load handler as the browser would
                const frame = document.querySelector('iframe.pdf-container')
                if (clicked.length === 0 && frame !== null) {
                    frame.onload()
                }
                await Promise.race([downloaded, new Promise(r => setTimeout(r, 2000))])
                await new Promise(r => setTimeout(r, 50))
                return { clicked, frames: document.querySelectorAll('iframe.pdf-container').length }
            } finally {
                Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', descriptor)
                HTMLAnchorElement.prototype.click = clickOriginal
            }
        })
        expect(result).toEqual({ clicked: ['r.pdf'], frames: 0 })
    })
})

test.describe('failed requests and error envelopes', () => {
    test('401 and 403 with an empty or HTML body: the logout handler; without one, the error handler with the status', async ({ page }) => {
        await page.route('**/stub/auth*', (r) => {
            const url = new URL(r.request().url())
            const status = Number(url.searchParams.get('s'))
            return url.searchParams.get('html')
                ? r.fulfill({ status, contentType: 'text/html', body: '<html><body>Login</body></html>' })
                : r.fulfill({ status, body: '' })
        })
        const result = await page.evaluate(async () => {
            const { jarvis, harness } = window
            harness.register()
            const out = []
            for (const q of ['s=401', 's=403', 's=401&html=1', 's=403&html=1']) {
                out.push(await jarvis.fetch({ url: '/stub/auth?' + q, inputJson: true }, { a: 1 }))
            }
            const logouts = harness.calls.logout.splice(0)
            const reported = []
            jarvis.registerErrorHandler((m, c) => reported.push([m, c]), undefined, undefined)
            await jarvis.fetch({ url: '/stub/auth?s=401', inputJson: true }, { a: 1 })
            await jarvis.fetch({ url: '/stub/auth?s=403&html=1', inputJson: true }, { a: 1 })
            const own = []
            await jarvis.fetch({ url: '/stub/auth?s=403', inputJson: true, onError: (m, c) => own.push([m, c]) }, { a: 1 })
            await jarvis.downloadFile({ url: '/stub/auth?s=401', inputJson: true }, { a: 1 }, 'x.csv')
            return { out, logouts, reported, own }
        })
        expect(result.out).toEqual([null, null, null, null])
        expect(result.logouts).toEqual(['Not authorized', 'Not authorized', 'Not authorized', 'Not authorized'])
        expect(result.reported).toEqual([['Not authorized', 401], ['Not authorized', 403], ['Not authorized', 401]])
        expect(result.own).toEqual([['Not authorized', 403]])
    })

    test('field errors of a 2xx error envelope go to the field error handler when the command has no onError', async ({ page }) => {
        const result = await page.evaluate(async (env) => {
            const { jarvis, harness } = window
            harness.register(true)
            const body = { ...env, httpStatusCode: 400, message: 'Check the fields', errorCode: 'validation', otherParams: { name: 'Required' } }
            jarvis.setTransport(async () => body)
            const answer = await jarvis.fetch({ url: '/x', inputJson: true }, { a: 1 })
            const own = []
            await jarvis.fetch({ url: '/x', inputJson: true, onError: (m, c, f) => own.push([m, c, f]) }, { a: 1 })
            jarvis.setTransport(null)
            return { answer, fieldErrors: harness.calls.fieldErrors.splice(0), error: harness.calls.error.splice(0), own }
        }, envelope({}))
        expect(result).toEqual({ answer: null, fieldErrors: [[{ name: 'Required' }, 'validation']], error: [],
            own: [['Check the fields', 'validation', { name: 'Required' }]] })
    })

    test('an error body whose message is empty reports the internalServerError message', async ({ page }) => {
        await page.route('**/stub/empty-message*', (r) => r.fulfill({ status: 500, contentType: 'application/json',
            body: JSON.stringify({ httpHeaders: null, httpStatusCode: 500, message: '', data: null, otherParams: null, errorCode: null }) }))
        const result = await page.evaluate(async () => {
            const { jarvis, harness } = window
            harness.register()
            await jarvis.fetch({ url: '/stub/empty-message', inputJson: true }, { a: 1 })
            return harness.calls.error.splice(0)
        })
        expect(result).toEqual([['Internal Server Error', 500]])
    })
})

test.describe('busy indicator', () => {
    // inProgress is called 250 ms after the chain starts (quicker chains only get completed)
    test('a chain of queued showLoadIcon requests: one inProgress, one completed when the queue is empty', async ({ page }) => {
        const result = await page.evaluate(async (env) => {
            const { jarvis, harness } = window
            const log = []
            jarvis.registerErrorHandler(() => {}, undefined, undefined)
            jarvis.registerInProgressAndCompleted(() => log.push('in'), () => log.push('done'))
            jarvis.setTransport(async ({ data }) => {
                log.push('send ' + data.n)
                await new Promise(r => setTimeout(r, data.n === 4 ? 600 : 150))
                return { ...env, data: data.n }
            })
            const command = { url: '/x', inputJson: true, showLoadIcon: true }
            const answers = await Promise.all([1, 2, 3].map(n => jarvis.fetch(command, { n })))
            const chain = log.splice(0)
            await jarvis.fetch(command, { n: 4 })
            jarvis.setTransport(null)
            harness.register()
            return { answers, chain, next: log }
        }, envelope({}))
        expect(result.answers).toEqual([1, 2, 3])
        const count = (log, what) => log.filter(e => e === what).length
        expect([count(result.chain, 'in'), count(result.chain, 'done'), result.chain.at(-1)]).toEqual([1, 1, 'done'])
        expect(result.chain.filter(e => e.startsWith('send'))).toEqual(['send 1', 'send 2', 'send 3'])
        // the chain has ended: the next request starts a new one
        expect(result.next).toEqual(['send 4', 'in', 'done'])
    })
})

test.describe('events', () => {
    test('a skipped repeat click is not default-prevented: a checkbox double-clicked toggles twice, the handler runs once', async ({ page }) => {
        await page.evaluate(() => {
            document.getElementById('fixture').innerHTML = '<label><input type="checkbox" data-jarvis="agree" id="agree"> Agree</label>'
            window.clicks = 0
            window.jarvis.handle('agree', 'click', () => { window.clicks += 1 })
        })
        await page.dblclick('#agree')
        const result = await page.evaluate(() => [document.getElementById('agree').checked, window.clicks])
        expect(result).toEqual([false, 1])
    })

    test('clearAllEventHandlers also forgets handleForm registrations', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="a"><button type="button" data-jarvis="save">A</button></form>
                <form data-jarvis="b"><button type="button" data-jarvis="save">B</button></form>`
            const ran = []
            const [inA, inB] = document.querySelectorAll('[data-jarvis="save"]')
            jarvis.setRecordEventHandler(true)
            jarvis.handleForm('save', 'click', 'a', () => ran.push('A'))
            inA.click()
            jarvis.clearAllEventHandlers()
            jarvis.setRecordEventHandler(false)
            inA.click()
            // registered again for form b only: a click in form a runs it too (no registration of its own is left)
            jarvis.handleForm('save', 'click', 'b', () => ran.push('B'))
            inA.click()
            inB.click()
            return ran
        })
        expect(result).toEqual(['A', 'B', 'B'])
    })

    test('handleForm on an element that is not a form validates the form around it; with no form around, the handler runs', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form><div data-jarvis="panel"><input required id="req">
                <button type="button" data-jarvis="save">Save</button></div></form>
                <div data-jarvis="loose"><button type="button" data-jarvis="go">Go</button></div>`
            const ran = []
            jarvis.handleForm('save', 'click', 'panel', () => ran.push('save'))
            jarvis.handleForm('go', 'click', 'loose', () => ran.push('go'))
            const save = document.querySelector('[data-jarvis="save"]')
            save.click()
            const blocked = ran.slice()
            document.getElementById('req').value = 'x'
            save.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
            document.querySelector('[data-jarvis="go"]').click()
            return { blocked, ran, validated: document.querySelector('form').classList.contains('was-validated') }
        })
        expect(result).toEqual({ blocked: [], ran: ['save', 'go'], validated: true })
    })
})

test.describe('values', () => {
    test('a select-input emptied when its value is 0 clears the value too', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            document.getElementById('fixture').innerHTML = `<form data-jarvis="f" data-jarvis-bd>
                <input is="select-input" type="text" data-jarvis="pick.name" data-jarvis-options="options"></form>`
            const options = [{ value: 0, name: 'Zero' }, { value: 1, name: 'One' }]
            const m = jarvis.control('f', { pick: { name: 'Zero', value: 0 } }, { options })
            const input = document.querySelector('input')
            input.value = ''
            input.dispatchEvent(new Event('change', { bubbles: true }))
            return m.pick
        })
        expect(result).toEqual({ name: '', value: '' })
    })

    test('multipart with inputJson and no jsonName sends the JSON in a part named "data"', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            window.harness.register()
            const parts = []
            jarvis.setTransport(async ({ formData }) => { parts.push(Array.from(formData.keys())); return null })
            await jarvis.multipart({ url: '/u', inputJson: true }, { a: 1 }, [])
            await jarvis.multipart({ url: '/u', inputJson: true, jsonName: 'request' }, { a: 1 }, [])
            jarvis.setTransport(null)
            return parts
        })
        expect(result).toEqual([['data'], ['request']])
    })

    test('multipart without file names sends the data only', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            window.harness.register()
            const parts = []
            jarvis.setTransport(async ({ formData }) => { parts.push(Array.from(formData.keys())); return null })
            const answers = [await jarvis.multipart({ url: '/u' }, { a: 1 }), await jarvis.multipart({ url: '/u' }, { b: 2 }, undefined, false)]
            jarvis.setTransport(null)
            return { parts, answers }
        })
        expect(result).toEqual({ parts: [['a'], ['b']], answers: [null, null] })
    })

    test('a form-encoded list body takes [name, value] pairs and { name, value } objects; other lists are refused with a clear error', async ({ page }) => {
        const bodies = []
        await page.route('**/stub/form*', (r) => { bodies.push(r.request().postData()); return r.fulfill({ status: 200, contentType: 'application/json', body: 'null' }) })
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            window.harness.register()
            await jarvis.fetch({ url: '/stub/form' }, [['a', '1'], ['b', null]])
            await jarvis.fetch({ url: '/stub/form' }, [{ name: 'c', value: 'x y' }, { name: 'd' }, { name: 'e', value: null }])
            let refused
            try {
                await jarvis.fetch({ url: '/stub/form' }, [1, 2, 3])
            } catch (e) {
                refused = [e.name, e.message.startsWith('A form-encoded list body')]
            }
            return refused
        })
        expect(bodies).toEqual(['a=1&b=', 'c=x+y&e='])
        expect(result).toEqual(['TypeError', true])
    })

    test('deepcopy of undefined is undefined, of null is null', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis } = window
            return [jarvis.deepcopy(undefined) === undefined, jarvis.deepcopy(null) === null]
        })
        expect(result).toEqual([true, true])
    })
})
