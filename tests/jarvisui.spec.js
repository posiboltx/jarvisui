// Browser tests of src/jarvisui.js, run by `npm test` with Playwright in Chromium and Firefox against
// tests/harness.html (served by scripts/serve.js). A stub server is given by page.route on /stub/…;
// nothing reaches a real server.
import { test, expect } from '@playwright/test'
import { envelope, stub } from './support.js'

test.beforeEach(async ({ page }) => {
    await page.goto('/tests/harness.html')
    await page.waitForFunction(() => window.harness !== undefined)
})

test.describe('control on a form', () => {
    test('binds object to fields and back, nested paths, two-way, callback', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            harness.mount('fx-form')
            const data = {
                name: 'Al Noor', qty: 3, active: true, note: 'a\nb', kind: 'B', title: 'Title', text: 'Line',
                photo: 'AAAA', org: { name: 'Org 1' }, status: 'Sent',
            }
            const options = {
                kinds: [{ value: 'A', name: 'Alpha' }, { value: 'B', name: 'Beta' }],
                cb: harness.callback,
            }
            const bound = jarvis.control('form1', data, options)
            const q = (s) => document.querySelector(s)
            const initial = {
                name: q('[data-jarvis="name"]').value,
                qty: q('[data-jarvis="qty"]').value,
                active: q('[data-jarvis="active"]').checked,
                note: q('[data-jarvis="note"]').value,
                kind: q('[data-jarvis="kind"]').value,
                kindOptions: q('[data-jarvis="kind"]').options.length,
                title: q('[data-jarvis="title"]').textContent,
                text: q('[data-jarvis="text"]').innerHTML,
                photo: q('[data-jarvis="photo"]').getAttribute('src'),
                orgName: q('[data-jarvis="org.name"]').value,
                status: q('[data-jarvis="status"]').textContent,
            }
            // observable to field (two-way binding reaches the bound object's own properties)
            bound.name = 'Desert Rose'
            const afterSet = { name: q('[data-jarvis="name"]').value }
            // field to object through a change event
            const field = q('[data-jarvis="qty"]')
            field.value = '7'
            field.dispatchEvent(new Event('change', { bubbles: true }))
            const checkbox = q('[data-jarvis="active"]')
            checkbox.checked = false
            checkbox.dispatchEvent(new Event('change', { bubbles: true }))
            const select = q('[data-jarvis="kind"]')
            select.value = 'A'
            select.dispatchEvent(new Event('change', { bubbles: true }))
            return { initial, afterSet, qty: bound.qty, active: bound.active, kind: bound.kind, callbacks: harness.calls.callbacks }
        })
        expect(result.initial).toEqual({
            name: 'Al Noor', qty: '3', active: true, note: 'a\nb', kind: 'B', kindOptions: 2, title: 'Title',
            text: 'Line', photo: 'data:image/jpeg;base64, AAAA', orgName: 'Org 1', status: 'Sent',
        })
        expect(result.afterSet).toEqual({ name: 'Desert Rose' })
        expect(result.qty).toBe(7)
        expect(result.active).toBe(false)
        expect(result.kind).toBe('A')
        expect(result.callbacks.length).toBeGreaterThan(0)
        expect(result.callbacks[0]).toMatchObject({ isElement: true, tag: 'input', jarvis: 'name' })
    })
})

test.describe('arrays', () => {
    test('one row per element, rowData and rowIndex, jarvisPush, jarvisSplice, index assignment', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            harness.mount('fx-table')
            const model = { rows: [{ name: 'r0', status: 'D' }, { name: 'r1', status: 'F' }, { name: 'r2', status: 'D' }] }
            const bound = jarvis.control('lines', model, {
                cb: harness.callback, statusMap: [{ from: 'D', to: 'Delivered' }, { from: 'F', to: 'Failed' }],
            })
            const rows = () => Array.from(document.querySelectorAll('table[data-jarvis="lines"] > tbody > tr'))
            const names = () => rows().map(tr => tr.querySelector('[data-jarvis="name"]').textContent)
            const first = { count: rows().length, names: names(),
                statuses: rows().map(tr => tr.querySelector('[data-jarvis="status"]').textContent) }
            const cell = rows()[1].querySelector('td')
            const inner = rows()[1].querySelector('.inner')
            const access = {
                cellData: jarvis.rowData(cell).name, cellIndex: jarvis.rowIndex(cell),
                innerData: jarvis.rowData(inner).name, innerIndex: jarvis.rowIndex(inner),
            }
            const lines = bound.rows
            lines.jarvisPush({ name: 'r3' })
            const afterPush = names()
            lines.jarvisSplice(0, 1)
            const afterSplice = names()
            const renumbered = rows().map(tr => jarvis.rowIndex(tr))
            const innerRenumbered = jarvis.rowIndex(rows()[0].querySelector('.inner'))
            lines[0] = { name: 'replaced' }
            const afterAssign = names()
            return { first, access, afterPush, afterSplice, renumbered, innerRenumbered, afterAssign,
                callbacksOnRows: harness.calls.callbacks.filter(c => c.tag === 'tr').length }
        })
        expect(result.first).toEqual({ count: 3, names: ['r0', 'r1', 'r2'], statuses: ['Delivered', 'Failed', 'Delivered'] })
        expect(result.access).toEqual({ cellData: 'r1', cellIndex: 1, innerData: 'r1', innerIndex: 1 })
        expect(result.afterPush).toEqual(['r0', 'r1', 'r2', 'r3'])
        expect(result.afterSplice).toEqual(['r1', 'r2', 'r3'])
        expect(result.renumbered).toEqual([0, 1, 2])
        expect(result.innerRenumbered).toBe(0)
        expect(result.afterAssign[0]).toBe('replaced')
        expect(result.callbacksOnRows).toBeGreaterThanOrEqual(3)
    })

    // jarvisSplice(0, n) clears the rows (as splice(0, n) and length = 0 do; see arrays.spec.js)
    test('clearing the rows with jarvisSplice', async ({ page }) => {
        const count = await page.evaluate(() => {
            const { jarvis, harness } = window
            harness.mount('fx-table')
            const bound = jarvis.control('lines', { rows: [{ name: 'a' }, { name: 'b' }] }, {})
            bound.rows.jarvisSplice(0, 2)
            return document.querySelectorAll('table[data-jarvis="lines"] > tbody > tr').length
        })
        expect(count).toBe(0)
    })

    test('array on a div repeat', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            harness.mount('fx-div')
            const bound = jarvis.control('cards', { items: [{ label: 'one' }, { label: 'two' }] }, {})
            const visible = () => Array.from(document.querySelectorAll('[data-jarvis="items"]'))
                .filter(el => el.style.display !== 'none').map(el => el.querySelector('[data-jarvis="label"]').textContent)
            const first = visible()
            bound.items[2] = { label: 'three' }
            return { first, after: visible() }
        })
        expect(result.first).toEqual(['one', 'two'])
        expect(result.after).toEqual(['one', 'two', 'three'])
    })
})

test.describe('dynamic table', () => {
    test('matrix headers, cells and validation restoring the old value', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            harness.mount('fx-matrix')
            const matrix = {
                type: 'jarvisMatrix',
                rowElements: [{ value: 'r1', name: 'Row <b>1</b>' }],
                colElements: [{ value: 'c1', name: 'Col 1', type: 'integer' }, { value: 'c2', name: 'Col 2', type: 'text' }],
                data: [{ r: 'r1', c: 'c1', v: '5' }, { r: 'r1', c: 'c2', v: "1' onfocus='x" }],
            }
            jarvis.control('matrix', matrix, {})
            const table = document.querySelector('[data-jarvis="matrix"]')
            const headers = Array.from(table.querySelectorAll('thead th')).map(th => th.textContent)
            const rowName = table.querySelector('tbody td').textContent
            const inputs = table.querySelectorAll('tbody input')
            inputs[0].value = '2.5'
            inputs[0].dispatchEvent(new Event('change'))
            const restored = inputs[0].value
            inputs[0].value = '9'
            inputs[0].dispatchEvent(new Event('change'))
            return { headers, rowName, restored, stored: matrix.data[0].v, secondValue: inputs[1].value,
                onfocus: inputs[1].hasAttribute('onfocus') }
        })
        expect(result.headers).toEqual(['', 'Col 1', 'Col 2'])
        expect(result.rowName).toBe('Row <b>1</b>')
        expect(result.restored).toBe('5')
        expect(result.stored).toBe(9)          // an integer column stores a Number (0.1.0)
        expect(result.secondValue).toBe("1' onfocus='x")
        expect(result.onfocus).toBe(false)
    })
})

test.describe('selects', () => {
    test('select and select-input options, refreshOptions, data-all', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            harness.mount('fx-select')
            const options = {
                kinds: [{ value: 'A', name: 'Alpha' }],
                statuses: [{ value: 'D', name: 'Delivered' }, { value: 'F', name: 'Failed' }],
            }
            const data = { kind: 'A', status: { name: '', value: 'F' }, other: { name: 'x', value: 'Z' } }
            jarvis.control('selectForm', data, options)
            const select = document.querySelector('select[data-jarvis="kind"]')
            const selectInput = document.querySelector('[data-jarvis="status.name"]')
            jarvis.sanitizeCustomElements('#selectForm', data, options)
            const sanitized = { statusName: data.status.name, otherName: data.other.name }
            // refreshOptions replaces the options in place: the select-input reads the same array
            jarvis.refreshOptions(options.statuses, [{ value: 'P', name: 'Pending' }])
            return { before: select.options.length, selected: select.value, sanitized,
                stored: jarvis.data(selectInput, 'options').map(o => o.name) }
        })
        expect(result.before).toBe(1)
        expect(result.selected).toBe('A')
        expect(result.sanitized).toEqual({ statusName: 'Failed', otherName: '' })
        expect(result.stored).toEqual(['Pending'])
    })
})

test.describe('radio groups', () => {
    test('one checked, click updates the object, value with a quote binds', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            harness.mount('fx-radio')
            const data = { choice: 'A' }
            const bound = jarvis.control('radioForm', data, {
                choices: [{ value: 'A', name: 'A' }, { value: "it's", name: 'Quote' }], cb: harness.callback,
            })
            const radios = Array.from(document.querySelectorAll('input[type=radio]'))
            // a value holding a quote reaches the group through the observable without a selector error (CSS.escape)
            bound.choice = "it's"
            const checked = radios.filter(r => r.checked).map(r => r.value)
            radios[0].click()
            return { count: radios.length, checked, after: data.choice, callbackElements: harness.calls.callbacks.every(c => c.isElement) }
        })
        expect(result.count).toBe(2)
        expect(result.checked).toEqual(["it's"])
        expect(result.after).toBe('A')
        expect(result.callbackElements).toBe(true)
    })
})

test.describe('handle', () => {
    test('delegated click on a later element, currentTarget, originalEvent, replace, double click', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            harness.mount('fx-events')
            const seen = []
            jarvis.handle('late', 'click', (e) => { seen.push('first') })
            jarvis.handle('late', 'click', (e) => {
                seen.push({ current: e.currentTarget.getAttribute('data-jarvis'), detail: e.originalEvent.detail,
                    isEvent: e instanceof Event, target: e.target.tagName.toLowerCase() })
            })
            const later = document.createElement('div')
            later.setAttribute('data-jarvis', 'late')
            const child = document.createElement('span')
            later.append(child)
            document.getElementById('later').append(later)
            child.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
            child.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }))
            return seen
        })
        expect(result).toEqual([{ current: 'late', detail: 1, isEvent: true, target: 'span' }])
    })

    test('button default prevented, focus and blur, several events, selector container, handleMultiple', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            harness.mount('fx-events')
            const seen = []
            let buttonEvent = null
            jarvis.handle('btn1', 'click', (e) => { buttonEvent = e.originalEvent })
            document.querySelector('[data-jarvis="btn1"]').click()
            jarvis.handle('field1', 'focus blur', '#eventsRoot', (e) => { seen.push(e.type) })
            const field = document.querySelector('[data-jarvis="field1"]')
            field.focus()
            field.blur()
            jarvis.handle('link1', 'click keydown', '.events-root', (e) => { e.preventDefault(); seen.push('link:' + e.type) })
            const link = document.querySelector('[data-jarvis="link1"]')
            link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
            link.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }))
            jarvis.handleMultiple(['btn1', 'link1'], 'click', (e) => { seen.push('multi:' + e.currentTarget.getAttribute('data-jarvis')) })
            document.querySelector('[data-jarvis="btn1"]').click()
            link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
            return { prevented: buttonEvent.defaultPrevented, seen }
        })
        expect(result.prevented).toBe(true)
        // link1 keeps its handler on .events-root; handleMultiple adds one on the document (another container)
        expect(result.seen).toEqual(['focusin', 'focusout', 'link:click', 'link:keydown', 'multi:btn1', 'link:click', 'multi:link1'])
    })

    test('handleForm checks validity; clearAllEventHandlers with recording on', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            harness.mount('fx-events')
            let saved = 0
            jarvis.handleForm('submitBtn', 'click', 'validatedForm', () => { saved += 1 })
            const button = document.querySelector('[data-jarvis="submitBtn"]')
            button.click()
            const savedInvalid = saved
            document.querySelector('[data-jarvis="requiredField"]').value = 'x'
            button.click()
            const savedValid = saved
            jarvis.setRecordEventHandler(true)
            let clicks = 0
            jarvis.handle('btn1', 'click', () => { clicks += 1 })
            jarvis.clearAllEventHandlers()
            jarvis.setRecordEventHandler(false)
            document.querySelector('[data-jarvis="btn1"]').click()
            return { savedInvalid, savedValid, wasValidated: document.querySelector('[data-jarvis="validatedForm"]').classList.contains('was-validated'), clicks }
        })
        expect(result).toEqual({ savedInvalid: 0, savedValid: 1, wasValidated: true, clicks: 0 })
    })
})

test.describe('element data', () => {
    test('data() without a key and the data-* fallback with the old conversions', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            harness.mount('fx-data')
            const el = document.getElementById('dataEl')
            const read = {
                flag: jarvis.data(el, 'flag'), off: jarvis.data(el, 'off'), none: jarvis.data(el, 'none'),
                count: jarvis.data(el, 'count'), obj: jarvis.data(el, 'obj'), list: jarvis.data(el, 'list'),
                text: jarvis.data(el, 'text'), originalId: jarvis.data(el, 'originalId'), missing: jarvis.data(el, 'missing'),
            }
            jarvis.data(el, 'stored', { a: 2 })
            const all = jarvis.data(el)
            return { read, allStored: all.stored, allCount: all.count }
        })
        expect(result.read).toEqual({ flag: true, off: false, none: null, count: 42, obj: { a: 1 }, list: [1, 2],
            text: 'plain', originalId: 'keep' })
        expect(result.allStored).toEqual({ a: 2 })
        expect(result.allCount).toBe(42)
    })
})

test.describe('escaping', () => {
    test('a value with markup shows as text in a div and a td; line breaks show <br>', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            harness.mount('fx-form')
            window.__xss = false
            const payload = '<img src=x onerror="window.__xss=true">'
            jarvis.control('form1', { text: payload + '\nnext', status: payload }, {})
            const div = document.querySelector('[data-jarvis="text"]')
            const td = document.querySelector('[data-jarvis="status"]')
            return { divText: div.textContent, divImgs: div.querySelectorAll('img').length, divBr: div.querySelectorAll('br').length,
                tdText: td.textContent, tdImgs: td.querySelectorAll('img').length }
        })
        await page.waitForTimeout(100)
        expect(result.divText).toBe('<img src=x onerror="window.__xss=true">next')
        expect(result.divImgs).toBe(0)
        expect(result.divBr).toBe(1)
        expect(result.tdText).toBe('<img src=x onerror="window.__xss=true">')
        expect(result.tdImgs).toBe(0)
        expect(await page.evaluate(() => window.__xss)).toBe(false)
    })
})

test.describe('privilege tags', () => {
    test('HIDDEN hides, READONLY disables with children, EDITABLE enables, scoped, per row, from control', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            harness.mount('fx-priv')
            jarvis.handlePrivConfig({ 'action.save': 'HIDDEN', amount: 'READONLY', 'action.retry': 'EDITABLE', secret: 'HIDDEN' }, undefined, 'privScope')
            const q = (s) => document.querySelector(s)
            const scoped = {
                saveHidden: q('#privScope [data-jarvis-display="action.save"]').style.display === 'none',
                amountDisabled: q('[data-jarvis-display="amount"]').hasAttribute('disabled'),
                amountChildDisabled: q('[data-jarvis-display="amount"] input').hasAttribute('disabled'),
                retryEnabled: !q('[data-jarvis-display="action.retry"]').hasAttribute('disabled'),
                otherScopeVisible: q('#otherScope [data-jarvis-display="secret"]').style.display !== 'none',
            }
            harness.mount('fx-priv')
            jarvis.handlePrivConfigRow({ secret: 'HIDDEN' }, 1)
            const perRow = Array.from(document.querySelectorAll('[data-jarvis-display="secret"]')).map(el => el.style.display === 'none')
            harness.mount('fx-priv')
            jarvis.control('privForm', { code: 'X', privConfig: { code: 'READONLY' } }, {})
            return { scoped, perRow, fromControl: q('[data-jarvis="code"]').hasAttribute('disabled') }
        })
        expect(result.scoped).toEqual({ saveHidden: true, amountDisabled: true, amountChildDisabled: true, retryEnabled: true, otherScopeVisible: true })
        expect(result.perRow).toEqual([false, true])
        expect(result.fromControl).toBe(true)
    })

    test('field permissions: lowercase hidden/readonly, editable in either case, access-scope flag, other values', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            const q = (s) => document.querySelector(s)
            const state = (key, scope = '#privScope') => {
                const el = q(`${scope} [data-jarvis-display="${key}"]`)
                return { hidden: el.style.display === 'none', disabled: el.hasAttribute('disabled') }
            }
            harness.mount('fx-priv')
            q('[data-jarvis-display="action.save"]').setAttribute('disabled', 'disabled')
            jarvis.handlePrivConfig({ secret: 'hidden', amount: 'readonly', 'action.retry': 'editable', 'action.save': 'EDITABLE' }, undefined, 'privScope')
            const lower = {
                secret: state('secret'), amount: state('amount'),
                amountChildDisabled: q('[data-jarvis-display="amount"] input').hasAttribute('disabled'),
                retry: state('action.retry'), save: state('action.save'),
            }
            // Outside the access scope, editable elements are hidden; hidden and readonly are applied as given
            harness.mount('fx-priv')
            jarvis.handlePrivConfig({ 'action.retry': 'editable', 'action.save': 'EDITABLE', amount: 'readonly', secret: 'hidden' }, false, 'privScope')
            const outOfScope = { retry: state('action.retry'), save: state('action.save'), amount: state('amount'), secret: state('secret') }
            // Values other than hidden/readonly (in upper or lower case) are editable, as before
            harness.mount('fx-priv')
            jarvis.handlePrivConfig({ 'action.retry': 'Hidden', amount: 'ReadOnly', secret: 'whatever' }, undefined, 'privScope')
            const other = { retry: state('action.retry'), amount: state('amount'), secret: state('secret') }
            harness.mount('fx-priv')
            jarvis.control('privForm', { code: 'X', privConfig: { code: 'readonly' } }, {})
            return { lower, outOfScope, other, fromControl: q('[data-jarvis="code"]').hasAttribute('disabled') }
        })
        const visible = { hidden: false, disabled: false }
        expect(result.lower).toEqual({
            secret: { hidden: true, disabled: false }, amount: { hidden: false, disabled: true }, amountChildDisabled: true,
            retry: visible, save: visible,
        })
        expect(result.outOfScope).toEqual({
            retry: { hidden: true, disabled: true }, save: { hidden: true, disabled: false },
            amount: { hidden: false, disabled: true }, secret: { hidden: true, disabled: false },
        })
        expect(result.other).toEqual({ retry: visible, amount: visible, secret: visible })
        expect(result.fromControl).toBe(true)
    })
})

test.describe('fetch against a stub server', () => {
    const command = (path, extra = {}) => ({ url: `/stub/${path}`, inputJson: true, ...extra })

    test('200 data, 200 with message, credentials include', async ({ page }) => {
        await stub(page, 'ok', { json: envelope({ data: { id: 7 } }) })
        await stub(page, 'msg', { json: envelope({ data: { id: 8 }, message: 'Saved', errorCode: 'success_saved' }) })
        const result = await page.evaluate(async ([ok, msg]) => {
            const { jarvis, harness } = window
            harness.spyFetch()
            const a = await jarvis.fetch(ok, { q: 1 })
            const b = await jarvis.fetch(msg, {})
            return { a, b, error: harness.calls.error, credentials: harness.calls.fetchInits.map(i => i.credentials) }
        }, [command('ok'), command('msg')])
        expect(result.a).toEqual({ id: 7 })
        expect(result.b).toEqual({ id: 8 })
        expect(result.error).toEqual([['Saved', 'success_saved']])
        expect(result.credentials).toEqual(['include', 'include'])
    })

    test('201 confirm accepted and refused; list body carries ?confirm=true', async ({ page }) => {
        const objectBodies = await stub(page, 'confirm', [
            { status: 201, json: envelope({ httpStatusCode: 201, message: 'Sure?', errorCode: 'confirm_x' }) },
            { json: envelope({ data: { done: true } }) },
            { status: 201, json: envelope({ httpStatusCode: 201, message: 'Sure?', errorCode: 'confirm_x' }) },
        ])
        const listBodies = await stub(page, 'list', [
            { status: 201, json: envelope({ httpStatusCode: 201, message: 'Sure?', errorCode: 'confirm_x' }) },
            { json: envelope({ data: { done: 'list' } }) },
        ])
        const result = await page.evaluate(async ([c, l]) => {
            const { jarvis, harness } = window
            harness.confirmAnswer = true
            const accepted = await jarvis.fetch(c, { a: 1 }, true)
            const listAccepted = await jarvis.fetch(l, [1, 2], true)
            harness.confirmAnswer = false
            const refused = await jarvis.fetch(c, { a: 1 }, true)
            return { accepted, listAccepted, refused, confirms: harness.calls.confirm.length }
        }, [command('confirm'), command('list')])
        expect(result.accepted).toEqual({ done: true })
        expect(JSON.parse(objectBodies[1].body)).toEqual({ a: 1, confirm: true })
        expect(result.listAccepted).toEqual({ done: 'list' })
        expect(listBodies[1].url).toContain('?confirm=true')
        expect(result.refused).toBeNull()
        expect(result.confirms).toBe(3)
    })

    test('202 returned, 403 to the logout handler once, 500, network failure to the error handler, empty 2xx body', async ({ page }) => {
        await stub(page, 'accepted', { status: 202, json: envelope({ httpStatusCode: 202, data: { job: 1 } }) })
        await stub(page, 'forbidden', { status: 403, json: envelope({ httpStatusCode: 403, message: 'Your session has timed out.', errorCode: 'error_session_expired' }) })
        await stub(page, 'boom', { status: 500, json: envelope({ httpStatusCode: 500, message: 'Failed', errorCode: 'error_internal' }) })
        await stub(page, 'down', 'abort')
        await stub(page, 'empty', { status: 200, raw: '' })
        const result = await page.evaluate(async (cmds) => {
            const { jarvis, harness } = window
            const accepted = await jarvis.fetch(cmds.accepted, {})
            const forbidden = await jarvis.fetch(cmds.forbidden, {})
            const boom = await jarvis.fetch(cmds.boom, {})
            const originalAlert = window.alert
            const alerts = []
            window.alert = (m) => alerts.push(m)
            const down = await jarvis.fetch(cmds.down, {})
            window.alert = originalAlert
            const empty = await jarvis.fetch(cmds.empty, {})
            return { accepted: accepted.httpStatusCode, forbidden, logout: harness.calls.logout, boom,
                errors: harness.calls.error, down, alerts, empty }
        }, { accepted: command('accepted'), forbidden: command('forbidden'), boom: command('boom'), down: command('down'), empty: command('empty') })
        expect(result.accepted).toBe(202)
        expect(result.forbidden).toBeNull()
        expect(result.logout).toEqual(['Your session has timed out.'])
        expect(result.boom).toBeNull()
        // a network failure goes to the registered error handler with code 0, not to alert
        expect(result.errors).toEqual([['Failed', 'error_internal'], ['Internal Server Error', 0]])
        expect(result.down).toBeNull()
        expect(result.alerts).toEqual([])
        expect(result.empty).toBeNull()
    })

    test('400 with otherParams: fieldErrorHandler when registered, else the error handler; onError takes the failure instead', async ({ page }) => {
        await stub(page, 'invalid', { status: 400, json: envelope({ httpStatusCode: 400, message: 'Check the fields', errorCode: 'error_validation', otherParams: { name: 'Name is required' } }) })
        await stub(page, 'failing', { status: 500, json: envelope({ httpStatusCode: 500, message: 'Unable', errorCode: 'error_x' }) })
        const result = await page.evaluate(async ([invalid, failing]) => {
            const { jarvis, harness } = window
            // without a field error handler the message goes to the error handler
            await jarvis.fetch(invalid, {})
            const withoutField = harness.calls.error.splice(0)
            // with one, the field errors go to it and the error handler is not called
            harness.register(true)
            await jarvis.fetch(invalid, {})
            const own = []
            const withOwn = { ...failing, onError: (message, errorCode, otherParams) => own.push([message, errorCode, otherParams ?? null]) }
            await jarvis.fetch(withOwn, {})
            const invalidOwn = { ...invalid, onError: (message, errorCode, otherParams) => own.push([message, errorCode, otherParams ?? null]) }
            await jarvis.fetch(invalidOwn, {})
            return { withoutField, fieldErrors: harness.calls.fieldErrors, errors: harness.calls.error, own }
        }, [command('invalid'), command('failing')])
        expect(result.withoutField).toEqual([['Check the fields', 'error_validation']])
        expect(result.fieldErrors).toEqual([[{ name: 'Name is required' }, 'error_validation']])
        expect(result.errors).toEqual([])
        expect(result.own).toEqual([
            ['Unable', 'error_x', null],
            ['Check the fields', 'error_validation', { name: 'Name is required' }],
        ])
    })

    test('showLoadIcon calls the in-progress pair', async ({ page }) => {
        await stub(page, 'slow', { delayMs: 500, json: envelope({ data: { ok: 1 } }) })
        const result = await page.evaluate(async (slow) => {
            const { jarvis, harness } = window
            await jarvis.fetch(slow, {})
            return { inProgress: harness.calls.inProgress, completed: harness.calls.completed }
        }, command('slow', { showLoadIcon: true }))
        expect(result).toEqual({ inProgress: 1, completed: 1 })
    })

    test('multipart with a file from a data-jarvis file input', async ({ page }) => {
        const bodies = await stub(page, 'upload', { json: envelope({ data: { stored: 1 } }) })
        await page.evaluate(() => window.harness.mount('fx-file'))
        await page.setInputFiles('[data-jarvis="files"]', { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') })
        const result = await page.evaluate(async (upload) => {
            const { jarvis } = window
            const input = document.querySelector('[data-jarvis="files"]')
            jarvis.data(input, 'dataJarvis', input.files)
            return await jarvis.multipart(upload, { kind: 'evidence' }, ['files'])
        }, { url: '/stub/upload', inputJson: true, jsonName: 'request' })
        expect(result).toEqual({ stored: 1 })
        expect(bodies[0].body).toContain('filename="a.txt"')
        expect(bodies[0].body).toContain('"kind":"evidence"')
    })

    test('downloadFile builds the same URL as fetch', async ({ page }) => {
        const urls = []
        await page.route('**/stub/download*', async (route) => {
            urls.push(new URL(route.request().url()).pathname)
            await route.fulfill({ status: 200, headers: { 'Content-Disposition': 'attachment; filename="r.csv"' }, body: 'a,b' })
        })
        await page.evaluate(async () => {
            const { jarvis } = window
            jarvis.setServerAndContext(window.location.origin, '')
            await jarvis.downloadFile({ url: '/stub/download', inputJson: true }, { a: 1 }, 'r.csv')
        })
        await expect.poll(() => urls.length).toBe(1)
        expect(urls[0]).toBe('/stub/download')
    })
})

test.describe('components', () => {
    // A registered custom component and an <input is="select-input"> write back to the bound object on a change event
    test('custom component and select-input update the bound object', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { jarvis, harness } = window
            harness.mount('fx-components')
            const data = { kind: { name: '', value: '' }, range: '2027-01-01' }
            jarvis.control('componentForm', data, { kinds: [{ value: 'A', name: 'Alpha' }, { value: 'B', name: 'Beta' }] })
            const picker = document.querySelector('test-picker')
            const rendered = picker.textContent
            // select-input: the typed name is looked up in the options; the pair {name, value} is written
            const input = document.querySelector('[data-jarvis="kind.name"]')
            input.value = 'Beta'
            input.dispatchEvent(new Event('change', { bubbles: true }))
            const picked = { name: data.kind.name, value: data.kind.value }
            input.value = ''
            input.dispatchEvent(new Event('change', { bubbles: true }))
            const cleared = { name: data.kind.name, value: data.kind.value }
            picker.commit('2027-01-05')
            return { rendered, picked, cleared, range: data.range }
        })
        expect(result.rendered).toBe('2027-01-01')
        expect(result.picked).toEqual({ name: 'Beta', value: 'B' })
        expect(result.cleared).toEqual({ name: '', value: '' })
        expect(result.range).toBe('2027-01-05')
    })
})
