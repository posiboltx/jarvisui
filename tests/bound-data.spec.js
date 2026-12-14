// Browser tests of boundData(element): the object an element is bound to, for every kind of bound element, and
// undefined for an element that is not bound or was released.
import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
    await page.goto('/tests/harness.html')
    await page.waitForFunction(() => window.harness !== undefined)
})

test.describe('boundData', () => {
    test('fields, display elements, nested objects and an option select of a two-way form', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            harness.mount('fx-form')
            const data = {
                name: 'Al Noor', qty: 3, active: true, note: 'n', kind: 'B', title: 'T', text: 'x', photo: 'AAAA',
                org: { name: 'Org 1' }, status: 'Sent',
            }
            const bound = jarvis.control('form1', data, { kinds: [{ value: 'B', name: 'Beta' }], cb: harness.callback })
            const of = (s) => jarvis.boundData(document.querySelector(s))
            return {
                fields: ['name', 'qty', 'active', 'note', 'title', 'text', 'photo', 'status']
                    .every(n => of(`[data-jarvis="${n}"]`) === bound),
                select: of('[data-jarvis="kind"]') === bound,
                nested: of('[data-jarvis="org.name"]') === bound.org,
                // The proxy: an assignment through it shows in the page
                assigns: (() => { of('[data-jarvis="name"]').name = 'Changed'; return document.querySelector('[data-jarvis="name"]').value })(),
                unbound: jarvis.boundData(document.querySelector('table')),
                none: [jarvis.boundData(null), jarvis.boundData(undefined), jarvis.boundData(document.body)],
                hidden: Object.keys(jarvis.data(document.querySelector('[data-jarvis="name"]'))).includes('__data'),
            }
        })
        expect(result).toEqual({
            fields: true, select: true, nested: true, assigns: 'Changed', unbound: undefined,
            none: [undefined, undefined, undefined], hidden: false,
        })
    })

    test('one-way form: the object given to control; an option select without data-jarvis-bd', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            harness.mount('fx-select')
            const data = { kind: 'A', status: { name: 'Open', value: 'O' }, other: { name: '', value: '' } }
            const statuses = [{ value: 'O', name: 'Open' }, { value: 'C', name: 'Closed' }]
            jarvis.control('selectForm', data, { kinds: [{ value: 'A', name: 'Alpha' }], statuses })
            const of = (s) => jarvis.boundData(document.querySelector(s))
            return {
                select: of('[data-jarvis="kind"]') === data,
                selectInput: of('[data-jarvis="status.name"]') === data.status,
                other: of('[data-jarvis="other.name"]') === data.other,
            }
        })
        expect(result).toEqual({ select: true, selectInput: true, other: true })
    })

    test('rows: a field of a row is bound to its item; the table of a two-way array to the array', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            harness.mount('fx-table')
            const rows = jarvis.control('rows', [{ name: 'A', status: 1 }, { name: 'B', status: 2 }],
                { cb: harness.callback, statusMap: (v) => `s${v}` })
            const cells = Array.from(document.querySelectorAll('tbody tr td[data-jarvis="name"]'))
            return {
                items: cells.map(td => jarvis.boundData(td) === rows[cells.indexOf(td)]),
                rowDataAgrees: cells.every(td => jarvis.boundData(td) === jarvis.rowData(td)),
                table: jarvis.boundData(document.querySelector('table')) === rows,
            }
        })
        expect(result).toEqual({ items: [true, true], rowDataAgrees: true, table: true })
    })

    test('radios of a bound group', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            harness.mount('fx-radio')
            const bound = jarvis.control('radioForm', { choice: 'b' },
                { choices: [{ value: 'a', name: 'A' }, { value: 'b', name: 'B' }], cb: harness.callback })
            const radios = Array.from(document.querySelectorAll('input[type="radio"]'))
            return { count: radios.length, all: radios.every(r => jarvis.boundData(r) === bound) }
        })
        expect(result).toEqual({ count: 2, all: true })
    })

    test('undefined after release, bound again by control', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, harness } = window
            harness.mount('fx-form')
            const data = { name: 'A', kind: 'B', org: { name: 'O' } }
            const options = { kinds: [{ value: 'B', name: 'Beta' }], cb: harness.callback }
            jarvis.control('form1', data, options)
            const q = (s) => document.querySelector(s)
            const els = ['name', 'kind', 'org.name'].map(n => q(`[data-jarvis="${n}"]`))
            const before = els.map(el => jarvis.boundData(el) !== undefined)
            jarvis.release(q('form'))
            const released = els.map(el => jarvis.boundData(el))
            const again = jarvis.control('form1', { ...data, org: { name: 'P' } }, options)
            return { before, released, rebound: els.map(el => jarvis.boundData(el) === (el === els[2] ? again.org : again)) }
        })
        expect(result).toEqual({
            before: [true, true, true], released: [undefined, undefined, undefined], rebound: [true, true, true],
        })
    })
})
