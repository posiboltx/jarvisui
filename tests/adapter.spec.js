// Browser tests of the response adapter, the field error handler and the messages
// (setResponseAdapter, apiResponseAdapter, registerErrorHandler's 4th argument, setMessages).
import { test, expect } from '@playwright/test'
import { envelope, stub } from './support.js'

test.beforeEach(async ({ page }) => {
    await page.goto('/tests/harness.html')
    await page.waitForFunction(() => window.harness !== undefined)
})

const command = (path, extra = {}) => ({ url: `/stub/${path}`, inputJson: true, ...extra })

test.describe('apiResponseAdapter (default)', () => {
    test('reads the envelope by httpStatusCode; other bodies are plain data', async ({ page }) => {
        const result = await page.evaluate((env) => {
            const { apiResponseAdapter: a } = window.jarvis
            const e = (fields) => ({ ...env, ...fields })
            const kind = (body, context) => { const r = a.read(body, context); return r === null ? null : r.kind }
            return {
                frozen: Object.isFrozen(a),
                ok: a.read(e({ data: { id: 1 }, message: 'Saved', errorCode: 'c1' }), { ok: true }),
                titled: a.read(e({ httpStatusCode: 201, title: 'T' }), { ok: true }).title,
                kinds: [200, 201, 202, 403, 400, 500, 204].map(httpStatusCode => kind(e({ httpStatusCode }), { ok: true })),
                plain: [kind({ id: 1 }, { ok: true }), kind([1, 2], { ok: true }), kind('text', { ok: true }), kind(null, { ok: true })],
                // the body of a failed request is read whenever present: 403 unauthorized, all else error
                failed: [kind({ message: 'x' }, { ok: false, status: 500 }), kind(e({ httpStatusCode: 403 }), { ok: false, status: 403 }),
                    kind(e({ httpStatusCode: 201 }), { ok: false, status: 400 }), kind(null, { ok: false, status: 500 })],
                failedMessage: a.read({ message: 'Spring error' }, { ok: false, status: 500 }).message,
            }
        }, envelope({}))
        expect(result.frozen).toBe(true)
        expect(result.ok).toMatchObject({ kind: 'ok', message: 'Saved', code: 'c1', data: { id: 1 }, fieldErrors: null })
        expect(result.ok.raw.httpStatusCode).toBe(200)
        expect(result.titled).toBe('T')
        expect(result.kinds).toEqual(['ok', 'confirm', 'accepted', 'unauthorized', 'error', 'error', 'error'])
        expect(result.plain).toEqual([null, null, null, null])
        expect(result.failed).toEqual(['error', 'unauthorized', 'error', null])
        expect(result.failedMessage).toBe('Spring error')
    })

    test('confirmUrl appends ?confirm=true, or &confirm=true after an existing query; confirmData copies', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { apiResponseAdapter: a } = window.jarvis
            const data = { a: 1, nested: { b: 2 } }
            const copy = a.confirmData(data)
            return { plain: a.confirmUrl('/api/save'), query: a.confirmUrl('/api/save?mode=x'), copy, original: data }
        })
        expect(result.plain).toBe('/api/save?confirm=true')
        expect(result.query).toBe('/api/save?mode=x&confirm=true')
        expect(result.copy).toEqual({ a: 1, nested: { b: 2 }, confirm: true })
        expect(result.original).toEqual({ a: 1, nested: { b: 2 } })
    })

    test('confirm on a list body and on multipart keeps an existing query string', async ({ page }) => {
        const listBodies = await stub(page, 'list', [
            { status: 201, json: envelope({ httpStatusCode: 201, message: 'Sure?', errorCode: 'confirm_x' }) },
            { json: envelope({ data: { done: 'list' } }) },
        ])
        const uploadBodies = await stub(page, 'upload', [
            { status: 201, json: envelope({ httpStatusCode: 201, message: 'Replace?', errorCode: 'confirm_y' }) },
            { json: envelope({ data: { done: 'upload' } }) },
        ])
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            const list = await jarvis.fetch({ url: '/stub/list?batch=7', inputJson: true }, [1, 2], true)
            const upload = await jarvis.multipart({ url: '/stub/upload?batch=7', inputJson: true, jsonName: 'request' }, { a: 1 }, [], true)
            return { list, upload }
        })
        expect(result).toEqual({ list: { done: 'list' }, upload: { done: 'upload' } })
        expect(new URL(listBodies[1].url).search).toBe('?batch=7&confirm=true')
        expect(new URL(uploadBodies[1].url).search).toBe('?batch=7&confirm=true')
    })
})

test.describe('setResponseAdapter', () => {
    // A server that answers { status, payload, error: { text, code, fields }, prompt }
    const installAdapter = () => {
        window.jarvis.setResponseAdapter({
            read(body, context) {
                if (body === null || typeof body !== 'object' || !('status' in body)) {
                    return null
                }
                const kinds = { done: 'ok', ask: 'confirm', queued: 'accepted', denied: 'unauthorized' }
                const error = body.error || {}
                return {
                    kind: kinds[body.status] || 'error',
                    message: body.status === 'ask' ? body.prompt : (error.text ?? body.note ?? null),
                    code: error.code,
                    data: body.payload,
                    fieldErrors: error.fields,
                    title: body.status === 'ask' ? 'Please confirm' : undefined,
                    raw: body,
                }
            },
            confirmUrl: (url) => url + (url.includes('?') ? '&' : '?') + 'approved=yes',
            confirmData: (data) => ({ ...data, approved: true }),
        })
    }

    test('custom envelope: ok, message, error with fields, unauthorized, accepted, plain data', async ({ page }) => {
        await stub(page, 'ok', { json: { status: 'done', payload: { id: 1 } } })
        await stub(page, 'note', { json: { status: 'done', payload: { id: 2 }, note: 'Saved' } })
        await stub(page, 'invalid', { status: 422, json: { status: 'failed', error: { text: 'Check the fields', code: 'v1', fields: { name: 'Required' } } } })
        await stub(page, 'denied', { status: 401, json: { status: 'denied', error: { text: 'Sign in again' } } })
        await stub(page, 'queued', { status: 202, json: { status: 'queued', payload: { job: 9 } } })
        await stub(page, 'plain', { json: [1, 2, 3] })
        await stub(page, 'legacy', { json: envelope({ data: { id: 3 } }) })
        const result = await page.evaluate(async ([installSrc, cmds]) => {
            const { jarvis, harness } = window
            eval(installSrc)()
            const own = []
            const messages = []
            const ok = await jarvis.fetch(cmds.ok, {})
            const note = await jarvis.fetch({ ...cmds.note, onMessage: (m, c) => messages.push([m, c ?? null]) }, {})
            const invalidOwn = await jarvis.fetch({ ...cmds.invalid, onError: (m, c, f) => own.push([m, c, f]) }, {})
            const invalid = await jarvis.fetch(cmds.invalid, {})
            const denied = await jarvis.fetch(cmds.denied, {})
            const queued = await jarvis.fetch(cmds.queued, {})
            const plain = await jarvis.fetch(cmds.plain, {})
            const legacy = await jarvis.fetch(cmds.legacy, {})
            return { ok, note, messages, invalidOwn, own, invalid, errors: harness.calls.error, denied,
                logout: harness.calls.logout, queued, plain, legacy }
        }, [installAdapter.toString(), {
            ok: command('ok'), note: command('note'), invalid: command('invalid'), denied: command('denied'),
            queued: command('queued'), plain: command('plain'), legacy: command('legacy'),
        }])
        expect(result.ok).toEqual({ id: 1 })
        expect(result.note).toEqual({ id: 2 })
        expect(result.messages).toEqual([['Saved', null]])
        expect(result.invalidOwn).toBeNull()
        expect(result.own).toEqual([['Check the fields', 'v1', { name: 'Required' }]])
        expect(result.invalid).toBeNull()
        expect(result.errors).toEqual([['Check the fields', 'v1']])
        expect(result.denied).toBeNull()
        expect(result.logout).toEqual(['Sign in again'])
        expect(result.queued).toEqual({ status: 'queued', payload: { job: 9 } })
        expect(result.plain).toEqual([1, 2, 3])
        // the default envelope is plain data to this adapter
        expect(result.legacy.data).toEqual({ id: 3 })
    })

    test('custom confirm: confirmData for an object body, confirmUrl for a list body', async ({ page }) => {
        const objectBodies = await stub(page, 'confirm', [
            { json: { status: 'ask', prompt: 'Overwrite?' } },
            { json: { status: 'done', payload: { saved: true } } },
        ])
        const listBodies = await stub(page, 'list', [
            { json: { status: 'ask', prompt: 'All of them?' } },
            { json: { status: 'done', payload: { saved: 'list' } } },
        ])
        const result = await page.evaluate(async ([installSrc, c, l]) => {
            const { jarvis, harness } = window
            eval(installSrc)()
            const object = await jarvis.fetch(c, { a: 1 }, true)
            const list = await jarvis.fetch(l, [1], true)
            return { object, list, confirms: harness.calls.confirm }
        }, [installAdapter.toString(), command('confirm'), command('list', { url: '/stub/list?x=1' })])
        expect(result.object).toEqual({ saved: true })
        expect(JSON.parse(objectBodies[1].body)).toEqual({ a: 1, approved: true })
        expect(result.list).toEqual({ saved: 'list' })
        expect(new URL(listBodies[1].url).search).toBe('?x=1&approved=yes')
        expect(result.confirms).toEqual([['Overwrite?', 'Please confirm'], ['All of them?', 'Please confirm']])
    })

    test('null restores the default; an adapter without read is refused; downloadFile errors use the adapter', async ({ page }) => {
        await stub(page, 'ok', { json: envelope({ data: { id: 4 } }) })
        await page.route('**/stub/download*', async (route) => {
            await route.fulfill({ status: 500, contentType: 'application/json',
                body: JSON.stringify(envelope({ httpStatusCode: 500, message: 'Report failed', errorCode: 'r1' })) })
        })
        const result = await page.evaluate(async (ok) => {
            const { jarvis, harness } = window
            jarvis.setResponseAdapter({ read: () => null })
            const raw = await jarvis.fetch(ok, {})
            jarvis.setResponseAdapter(null)
            const restored = await jarvis.fetch(ok, {})
            let refused = null
            try { jarvis.setResponseAdapter({}) } catch (e) { refused = e.name }
            await jarvis.downloadFile({ url: '/stub/download', inputJson: true }, { a: 1 }, 'r.csv')
            for (let i = 0; i < 50 && harness.calls.error.length === 0; i++) await jarvis.sleep(20)
            return { raw: raw.httpStatusCode, restored, refused, errors: harness.calls.error }
        }, command('ok'))
        expect(result.raw).toBe(200)
        expect(result.restored).toEqual({ id: 4 })
        expect(result.refused).toBe('TypeError')
        expect(result.errors).toEqual([['Report failed', 'r1']])
    })
})

test.describe('setMessages', () => {
    test('defaults, overrides and reset', async ({ page }) => {
        await stub(page, 'big', { status: 413, raw: '' })
        await stub(page, 'slow', { status: 504, raw: '' })
        await stub(page, 'down', 'abort')
        const result = await page.evaluate(async (cmds) => {
            const { jarvis, harness } = window
            const own = []
            const onError = (m, c) => own.push([m, c ?? null])
            await jarvis.fetch({ ...cmds.big, onError }, {})
            await jarvis.fetch({ ...cmds.slow, onError }, {})
            jarvis.setMessages({ fileTooLarge: 'Too big', requestTimedOut: 'Too slow', internalServerError: 'Server down', ignored: 42 })
            await jarvis.fetch({ ...cmds.big, onError }, {})
            await jarvis.fetch({ ...cmds.slow, onError }, {})
            const alerts = []
            const originalAlert = window.alert
            window.alert = (m) => alerts.push(m)
            await jarvis.fetch(cmds.down, {})
            jarvis.setMessages(null)
            await jarvis.fetch(cmds.down, {})
            window.alert = originalAlert
            // the error handler gets the message too when the command has no onError
            await jarvis.fetch(cmds.big, {})
            return { own, alerts, errors: harness.calls.error }
        }, { big: command('big'), slow: command('slow'), down: command('down') })
        expect(result.own).toEqual([
            ['The file is too large', -1], ['Request timed out', -2], ['Too big', -1], ['Too slow', -2],
        ])
        // a network failure with an error handler registered goes to it (code 0), not to alert
        expect(result.alerts).toEqual([])
        expect(result.errors).toEqual([['Server down', 0], ['Internal Server Error', 0], ['The file is too large', -1]])
    })

    test('allOption in sanitizeCustomElements and matrixCellUnavailable on a matrix cell without data', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            jarvis.setMessages({ allOption: 'Any', matrixCellUnavailable: 'No data' })
            harness.mount('fx-select')
            const options = { kinds: [], statuses: [{ value: 'D', name: 'Delivered' }] }
            const data = { kind: '', status: { name: 'x', value: 'Z' }, other: { name: 'x', value: 'Z' } }
            jarvis.control('selectForm', data, options)
            jarvis.sanitizeCustomElements('#selectForm', data, options)
            harness.mount('fx-matrix')
            jarvis.control('matrix', {
                type: 'jarvisMatrix',
                rowElements: [{ value: 'r1', name: 'R1' }, { value: 'r2', name: 'R2' }],
                colElements: [{ value: 'c1', name: 'C1', type: 'number' }, { value: 'c2', name: 'C2', type: 'number' }],
                data: [{ r: 'r1', c: 'c1', v: 1 }, { r: 'r2', c: 'c2', v: 2 }],
            }, {})
            const cells = Array.from(document.querySelectorAll('.inactive-variant-cell'))
            return {
                statusName: data.status.name, otherName: data.other.name,
                cells: cells.length,
                titles: cells.map(c => c.getAttribute('data-bs-original-title') ?? c.getAttribute('title')),
                tooltip: typeof bootstrap !== 'undefined' && cells.every(c => bootstrap.Tooltip.getInstance(c) !== null),
            }
        })
        expect(result.statusName).toBe('Any')
        expect(result.otherName).toBe('')
        expect(result.cells).toBe(2)
        expect(result.titles).toEqual(['No data', 'No data'])
        expect(result.tooltip).toBe(true)
    })
})
