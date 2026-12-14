// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Browser tests of the fixes made after the third review: release() of a name bound to an array and of part of a
// bound form, templates whose path is missing from an outer control's data, control(name) and the fields of another
// form, arrays replaced after the application put the row template back, very large timeouts, symbol keys, empty
// success messages, delete on bound objects and arrays, addresses without a context, data() of data-* attributes,
// select multiple, and the performance paths (row indexes, selects in sorted rows, matrix push and pop).
import { test, expect } from '@playwright/test'

let errors
test.beforeEach(async ({ page }) => {
    errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
    await page.goto('/tests/harness.html')
    await page.waitForFunction(() => window.harness !== undefined)
    await page.evaluate(() => {
        window.host = document.getElementById('fixture')
        window.q = (s, root = document) => root.querySelector(`[data-jarvis="${s}"]`)
        window.change = (el, value) => {
            if (value !== undefined) {
                if (el.type === 'checkbox') el.checked = value
                else el.value = value
            }
            el.dispatchEvent(new Event('change', { bubbles: true }))
        }
        window.texts = (selector) => Array.from(document.querySelectorAll(selector)).map(e => e.textContent.trim())
    })
})

test.afterEach(() => {
    expect(errors).toEqual([])
})

test.describe('release() of a name bound to an array', () => {
    const tr = '<table id="t"><tbody><tr class="static"><td>top</td></tr><tr data-jarvis="lines" data-jarvis-bd><td data-jarvis="p"></td></tr></tbody></table>'
    const div = '<div id="d"><span class="static">x</span><div data-jarvis="lines" data-jarvis-bd class="r"><label data-jarvis="p"></label></div></div>'

    for (const [kind, markup] of [['tr', tr], ['div', div]]) {
        for (const by of ['name', 'element']) {
            test(`${kind}, by ${by}: the rows go, the template is back, the array no longer changes the page`, async ({ page }) => {
                const result = await page.evaluate(({ markup, kind, by }) => {
                    const { jarvis, host } = window
                    host.innerHTML = markup
                    const shape = () => host.innerHTML.replace(/\s+/g, ' ')
                    const before = shape()
                    const arr = jarvis.control('lines', [{ p: 'a' }, { p: 'b' }])
                    const rowSelector = kind === 'tr' ? '#t tbody > tr[data-jarvis="lines"]' : '#d > .r'
                    const target = by === 'name' ? 'lines' : document.querySelectorAll(rowSelector)[1]
                    const released = jarvis.release(target)
                    const out = { released, restored: shape() === before }
                    arr.push({ p: 'c' })
                    arr[0].p = 'changed'
                    arr.splice(0, 1)
                    out.afterMutations = shape() === before
                    // a later control() draws from the template, not from a row drawn earlier
                    const again = jarvis.control('lines', [{ p: 'x' }, { p: 'y' }])
                    out.again = window.texts(rowSelector)
                    again.push({ p: 'z' })
                    out.watched = window.texts(rowSelector)
                    out.templates = document.querySelectorAll('[data-jarvis="lines"]').length
                    return out
                }, { markup, kind, by })
                expect(result).toEqual({ released: 1, restored: true, afterMutations: true, again: ['x', 'y'],
                    watched: ['x', 'y', 'z'], templates: 3 })
            })
        }

        test(`${kind}: an array emptied first is released by its name`, async ({ page }) => {
            const result = await page.evaluate((markup) => {
                const { jarvis, host } = window
                host.innerHTML = markup
                const before = host.innerHTML.replace(/\s+/g, ' ')
                const arr = jarvis.control('lines', [{ p: 'a' }])
                arr.length = 0
                const released = jarvis.release('lines')
                const restored = host.innerHTML.replace(/\s+/g, ' ') === before
                arr.push({ p: 'c' })
                return [released, restored, host.innerHTML.replace(/\s+/g, ' ') === before]
            }, markup)
            expect(result).toEqual([1, true, true])
        })
    }
})

test.describe('release() of part of a bound form', () => {
    const markup = `<form data-jarvis="f" data-jarvis-bd><input id="a" data-jarvis="a">
        <div id="sub"><input id="b" data-jarvis="b"><label id="c" data-jarvis="c"></label>
          <select id="s" data-jarvis="s" data-jarvis-options="opts"></select>
          <span data-jarvis="kRepeat"><input type="radio" name="k" data-jarvis="k" data-jarvis-options="opts" data-jarvis-repeat="kRepeat"></span>
          <table><tbody><tr data-jarvis="lines"><td data-jarvis="p"></td></tr></tbody></table></div></form>`
    const opts = [{ value: 1, name: 'One' }, { value: 2, name: 'Two' }]

    test('the outer model no longer changes it, its fields write nothing, the rest of the form stays bound', async ({ page }) => {
        const result = await page.evaluate(({ markup, opts }) => {
            const { jarvis, host, q, change } = window
            host.innerHTML = markup
            const m = jarvis.control('f', { a: 'A', b: 'B', c: 'C', s: 1, k: 2, lines: [{ p: 'x' }] }, { opts })
            const sub = document.getElementById('sub')
            const released = jarvis.release(sub)
            const subHtml = () => sub.innerHTML.replace(/\s+/g, ' ')
            const shown = subHtml()
            const oldLines = m.lines
            m.b = 'b2'
            m.c = 'c2'
            m.s = 2
            m.k = 1
            oldLines.push({ p: 'y' })
            oldLines[0].p = 'z'
            m.lines = [{ p: 'new' }]
            m.lines.push({ p: 'new2' })
            const out = { released, unchanged: subHtml() === shown, rows: sub.querySelectorAll('tbody tr').length }
            change(q('b'), 'typed')
            change(q('s'))
            out.model = [m.b, m.c, m.s, m.k]
            // the rest of the form is still bound both ways
            m.a = 'A2'
            out.a = q('a').value
            change(q('a'), 'A3')
            out.ma = m.a
            // control() again binds the part again
            const m2 = jarvis.control('f', { a: 1, b: 'again', c: 'C3', s: 2, k: 1, lines: [{ p: 'r1' }, { p: 'r2' }] }, { opts })
            out.rebound = [q('b').value, q('c').textContent, q('s').value, window.texts('#sub tbody > tr')]
            m2.b = 'later'
            out.later = q('b').value
            return out
        }, { markup, opts })
        expect(result).toEqual({ released: 1, unchanged: true, rows: 1, model: ['b2', 'c2', 2, 1], a: 'A2', ma: 'A3',
            rebound: ['again', 'C3', '2', ['r1', 'r2']], later: 'later' })
    })

    test('the released part can be collected while the model lives', async ({ page }) => {
        await page.evaluate(({ markup, opts }) => {
            const { jarvis, host } = window
            host.innerHTML = markup
            window.m = jarvis.control('f', { a: 'A', b: 'B', c: 'C', s: 1, k: 2, lines: [{ p: 'x' }, { p: 'y' }] }, { opts })
            const sub = document.getElementById('sub')
            window.refs = [sub, ...sub.querySelectorAll('*')].map(el => new WeakRef(el))
            jarvis.release(sub)
            sub.remove()
        }, { markup, opts })
        let alive = Infinity
        for (let i = 0; i < 10 && alive > 0; i++) {
            await page.requestGC()
            alive = await page.evaluate(() => window.refs.filter(r => r.deref() !== undefined).length)
        }
        expect(alive).toBe(0)
        expect(await page.evaluate(() => [window.m.a, window.m.lines.length])).toEqual(['A', 2])
    })

    // control('f') matching two forms binds one object to both: releasing one leaves the other bound
    for (const [released, other] of [['f1', 'f2'], ['f2', 'f1']]) {
        test(`one form of a control that matched two: release(${released}) leaves ${other} bound both ways`, async ({ page }) => {
            const result = await page.evaluate(({ released }) => {
                const { jarvis, host, change } = window
                host.innerHTML = `
                    <form id="f1" data-jarvis="f" data-jarvis-bd><input id="a" data-jarvis="a"><input id="n" data-jarvis="org.name">
                      <table><tbody id="t1"><tr data-jarvis="lines"><td data-jarvis="p"></td></tr></tbody></table></form>
                    <form id="f2" data-jarvis="f" data-jarvis-bd><input id="b" data-jarvis="b"><input id="c" data-jarvis="org.city">
                      <table><tbody id="t2"><tr data-jarvis="items"><td data-jarvis="p"></td></tr></tbody></table></form>`
                const m = jarvis.control('f', { a: 1, b: 2, org: { name: 'N', city: 'C' }, lines: [{ p: 'l1' }], items: [{ p: 'i1' }] })
                const $ = (id) => document.getElementById(id)
                const rows = (id) => Array.from($(id).children).map(tr => tr.textContent)
                const out = { count: jarvis.release($(released)) }
                m.a = 'A'
                m.b = 'B'
                m.org.name = 'N2'
                m.org.city = 'C2'
                m.lines.push({ p: 'l2' })
                m.items.push({ p: 'i2' })
                out.shown = [$('a').value, $('b').value, $('n').value, $('c').value, rows('t1'), rows('t2')]
                m.org = { name: 'N3', city: 'C3' }
                m.lines = [{ p: 'L' }]
                m.items = [{ p: 'I' }]
                out.reassigned = [$('n').value, $('c').value, rows('t1'), rows('t2')]
                for (const id of ['a', 'b', 'n', 'c']) {
                    change($(id), 'x' + id)
                }
                out.model = [m.a, m.b, m.org.name, m.org.city]
                return out
            }, { released })
            expect(result).toEqual(released === 'f1'
                ? { count: 1, shown: ['1', 'B', 'N', 'C2', [''], ['i1', 'i2']], reassigned: ['N', 'C3', [''], ['I']], model: ['A', 'xb', 'N3', 'xc'] }
                : { count: 1, shown: ['A', '2', 'N2', 'C', ['l1', 'l2'], ['']], reassigned: ['N3', 'C', ['L'], ['']], model: ['xa', 'B', 'xn', 'C3'] })
        })
    }

    test('both forms of a control that matched two released, control() binds them again', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = `<form id="f1" data-jarvis="f" data-jarvis-bd><input id="a" data-jarvis="a"></form>
                <form id="f2" data-jarvis="f" data-jarvis-bd><input id="b" data-jarvis="b"></form>`
            const $ = (id) => document.getElementById(id)
            const old = jarvis.control('f', { a: 1, b: 2 })
            jarvis.release($('f1'))
            jarvis.release($('f2'))
            old.a = 'old'
            old.b = 'old'
            const out = [$('a').value, $('b').value]
            const m = jarvis.control('f', { a: 7, b: 8 })
            out.push($('a').value, $('b').value)
            old.a = 'old'
            old.b = 'old'
            m.a = 'A'
            m.b = 'B'
            out.push($('a').value, $('b').value)
            return out
        })
        expect(result).toEqual(['1', '2', '7', '8', 'A', 'B'])
    })
})

test.describe('a template whose path is missing from the outer data', () => {
    test('an inner div root and a named tr root are left in place, outer bound first or inner first', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = `<div data-jarvis="page" data-jarvis-bd><input data-jarvis="title">
                  <div id="i1" data-jarvis="inner" data-jarvis-bd><input data-jarvis="x"></div>
                  <table><tbody><tr id="t1" data-jarvis="totals" data-jarvis-bd><td data-jarvis="sum"></td></tr></tbody></table></div>
                <div data-jarvis="page2" data-jarvis-bd><input data-jarvis="title">
                  <div id="i2" data-jarvis="inner2" data-jarvis-bd><input data-jarvis="x"></div>
                  <table><tbody><tr id="t2" data-jarvis="totals2" data-jarvis-bd><td data-jarvis="sum"></td></tr></tbody></table></div>`
            const out = {}
            // outer first
            const outer = jarvis.control('page', { title: 't' })
            out.outerFirst = [!!document.getElementById('i1'), !!document.getElementById('t1')]
            const inner = jarvis.control('inner', { x: 1 })
            const totals = jarvis.control('totals', { sum: 9 })
            inner.x = 2
            totals.sum = 10
            outer.title = 'T'
            out.outerFirstBound = [document.querySelector('#i1 input').value, document.querySelector('#t1 td').textContent,
                document.querySelector('[data-jarvis="page"] > input').value]
            // inner first
            const inner2 = jarvis.control('inner2', { x: 3 })
            const totals2 = jarvis.control('totals2', { sum: 4 })
            jarvis.control('page2', { title: 't2' })
            inner2.x = 5
            totals2.sum = 6
            out.innerFirst = [document.querySelector('#i2 input').value, document.querySelector('#t2 td').textContent]
            return out
        })
        expect(result).toEqual({ outerFirst: [true, true], outerFirstBound: ['2', '10', 'T'], innerFirst: ['5', '6'] })
    })

    for (const kind of ['div', 'tr']) {
        test(`${kind}: an array assigned at that path later makes it the template; null at the first bind takes it out`, async ({ page }) => {
            const result = await page.evaluate((kind) => {
                const { jarvis, host } = window
                const markup = kind === 'div'
                    ? `<div data-jarvis="o" data-jarvis-bd><div id="list"><div data-jarvis="items" data-jarvis-bd class="r"><label data-jarvis="n">template</label></div></div></div>`
                    : `<div data-jarvis="o" data-jarvis-bd><table><tbody id="list"><tr data-jarvis="items" class="r"><td data-jarvis="n">template</td></tr></tbody></table></div>`
                const out = {}
                host.innerHTML = markup
                const m = jarvis.control('o', { title: 1 })
                out.missing = window.texts('#list .r')
                m.items = [{ n: 'a' }, { n: 'b' }]
                out.assigned = window.texts('#list .r')
                m.items.push({ n: 'c' })
                out.pushed = window.texts('#list .r')
                host.innerHTML = markup
                jarvis.control('o', { title: 1, items: null })
                out.nullFirst = window.texts('#list .r')
                return out
            }, kind)
            expect(result).toEqual({ missing: ['template'], assigned: ['a', 'b'], pushed: ['a', 'b', 'c'], nullFirst: [] })
        })
    }

    // Inside a row or a div repeat, a list missing from the item is a null list: the nested template is kept out of
    // the page, and drawn when a list is assigned to that item
    for (const kind of ['tr', 'div']) {
        test(`${kind}: a nested template in a row whose item lacks the list is kept out; a list assigned to the item draws it; sort and rebinds keep it right`, async ({ page }) => {
            const result = await page.evaluate((kind) => {
                const { jarvis, host } = window
                host.innerHTML = kind === 'tr'
                    ? `<form data-jarvis="f" data-jarvis-bd><table><tbody id="outer"><tr data-jarvis="lines" class="line">
                         <td data-jarvis="n"></td><td><table><tbody><tr data-jarvis="taxes" class="tax"><td data-jarvis="rate">tpl</td></tr></tbody></table></td>
                       </tr></tbody></table></form>`
                    : `<form data-jarvis="f" data-jarvis-bd><div id="outer"><div data-jarvis="lines" data-jarvis-bd class="line">
                         <label data-jarvis="n"></label><div data-jarvis="taxes" data-jarvis-bd class="tax"><label data-jarvis="rate">tpl</label></div>
                       </div></div></form>`
                const shown = () => Array.from(document.querySelectorAll('#outer > .line'))
                    .map(line => [line.querySelector('[data-jarvis="n"]').textContent,
                        Array.from(line.querySelectorAll('.tax')).map(t => t.textContent.trim())])
                const m = jarvis.control('f', { lines: [{ n: 'a', taxes: [{ rate: 5 }] }, { n: 'b' }, { n: 'c', taxes: null }] })
                const out = [shown()]
                m.lines[1].taxes = [{ rate: 7 }]
                out.push(shown())
                m.lines.push({ n: 'd' })
                out.push(shown())
                m.lines.sort((x, y) => y.n.localeCompare(x.n))
                out.push(shown())
                m.lines[0].taxes = [{ rate: 9 }, { rate: 10 }]
                m.lines[0].taxes.push({ rate: 11 })
                out.push(shown())
                m.lines.reverse()
                out.push(shown())
                m.lines[1] = { n: 'e' }
                out.push(shown())
                return out
            }, kind)
            expect(result).toEqual([
                [['a', ['5']], ['b', []], ['c', []]],
                [['a', ['5']], ['b', ['7']], ['c', []]],
                [['a', ['5']], ['b', ['7']], ['c', []], ['d', []]],
                [['d', []], ['c', []], ['b', ['7']], ['a', ['5']]],
                [['d', ['9', '10', '11']], ['c', []], ['b', ['7']], ['a', ['5']]],
                [['a', ['5']], ['b', ['7']], ['c', []], ['d', ['9', '10', '11']]],
                [['a', ['5']], ['e', []], ['c', []], ['d', ['9', '10', '11']]],
            ])
        })
    }
})

test.describe('control(name) and the fields of another bound form', () => {
    test('a field of another form with that name is skipped with a warning; both stay bound', async ({ page }) => {
        const warnings = []
        page.on('console', (m) => { if (m.type() === 'warning') warnings.push(m.text()) })
        const result = await page.evaluate(() => {
            const { jarvis, host, change } = window
            host.innerHTML = `<form data-jarvis="order" data-jarvis-bd><input id="oc" data-jarvis="customer"><input id="on" data-jarvis="no"></form>
                <div id="panel" data-jarvis="customer" data-jarvis-bd><input id="cn" data-jarvis="name"></div>`
            const order = jarvis.control('order', { customer: 'ACME', no: 1 })
            const customer = jarvis.control('customer', { name: 'Blue' })
            const out = { first: [document.getElementById('oc').value, document.getElementById('cn').value] }
            order.customer = 'CHANGED'
            customer.name = 'Green'
            out.assigned = [document.getElementById('oc').value, document.getElementById('cn').value]
            change(document.getElementById('oc'), 'typed')
            change(document.getElementById('cn'), 'Red')
            out.written = [order.customer, JSON.stringify(customer)]
            return out
        })
        expect(result).toEqual({ first: ['ACME', 'Blue'], assigned: ['CHANGED', 'Green'],
            written: ['typed', '{"name":"Red"}'] })
        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toContain(`control('customer') skips <input id="oc" data-jarvis="customer">`)
    })
})

test.describe('an array replaced after the application put the row template back', () => {
    const tbody = '<tr data-jarvis="lines" data-jarvis-bd><td data-jarvis="p"></td></tr>'

    test('control(name, a1), template put back, control(name, a2): a1 no longer changes the page', async ({ page }) => {
        const result = await page.evaluate((tbody) => {
            const { jarvis, host } = window
            host.innerHTML = `<table><tbody id="tb">${tbody}</tbody></table>`
            const a1 = jarvis.control('lines', [{ p: 1 }])
            document.getElementById('tb').innerHTML = tbody
            const a2 = jarvis.control('lines', [{ p: 2 }])
            a1.push({ p: 99 })
            a1[0].p = 'old'
            a1.splice(0, 1)
            const out = [window.texts('#tb tr')]
            a2.push({ p: 3 })
            out.push(window.texts('#tb tr'))
            return out
        }, tbody)
        expect(result).toEqual([['2'], ['2', '3']])
    })

    for (const how of ['model.lines = new', 'control(name, array) first, then control() of the form']) {
        test(`as a property, ${how}: the old array no longer changes the page`, async ({ page }) => {
            const result = await page.evaluate(({ how }) => {
                const { jarvis, host } = window
                const row = '<tr data-jarvis="lines" data-jarvis-bd><td data-jarvis="p"></td></tr>'
                host.innerHTML = `<form data-jarvis="f" data-jarvis-bd><table><tbody id="tb">${row}</tbody></table></form>`
                let old
                let current
                if (how === 'model.lines = new') {
                    const m = jarvis.control('f', { lines: [{ p: 1 }] })
                    old = m.lines
                    document.getElementById('tb').innerHTML = row
                    m.lines = [{ p: 2 }]
                    current = m.lines
                } else {
                    old = jarvis.control('lines', [{ p: 1 }])
                    document.getElementById('tb').innerHTML = row
                    current = jarvis.control('f', { lines: [{ p: 2 }] }).lines
                }
                old.push({ p: 99 })
                old[0].p = 'old'
                const out = [window.texts('#tb tr')]
                current.push({ p: 3 })
                out.push(window.texts('#tb tr'))
                // and once more: template put back, a second control() of the form
                document.getElementById('tb').innerHTML = row
                const m3 = jarvis.control('f', { lines: [{ p: 4 }] })
                current.push({ p: 88 })
                old.push({ p: 77 })
                m3.lines.push({ p: 5 })
                out.push(window.texts('#tb tr'))
                return out
            }, { how })
            expect(result).toEqual([['2'], ['2', '3'], ['4', '5']])
        })
    }
})

test.describe('requests', () => {
    test('a timeout above the largest setTimeout delay is no timeout (setRequestTimeout, command.timeout, download)', async ({ page }) => {
        await page.route('**/stub/dlslow*', async (route) => {
            await new Promise(resolve => setTimeout(resolve, 200))
            await route.fulfill({ status: 200, contentType: 'text/csv', body: 'a,b\n' })
        })
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            window.harness.register()
            jarvis.setTransport(() => new Promise(resolve => setTimeout(() => resolve('late'), 150)))
            jarvis.setRequestTimeout(2147483648)
            const byDefault = await jarvis.fetch({ url: '/slow', inputJson: true }, {})
            jarvis.setRequestTimeout(null)
            const byCommand = await jarvis.fetch({ url: '/slow', inputJson: true, timeout: 3e9 }, {})
            jarvis.setTransport(undefined)
            let saved = 0
            jarvis.setDownloadHandler(() => false)
            const click = HTMLAnchorElement.prototype.click
            HTMLAnchorElement.prototype.click = function () { saved += 1 }
            try {
                await jarvis.downloadFile({ url: '/stub/dlslow', inputJson: true, timeout: 3e9 }, { a: 1 }, 'x.csv')
            } finally {
                HTMLAnchorElement.prototype.click = click
                jarvis.setDownloadHandler(undefined)
            }
            return [byDefault, byCommand, saved, window.harness.calls.error]
        })
        expect(result).toEqual(['late', 'late', 1, []])
    })

    test('an ok answer with an empty message reports nothing', async ({ page }) => {
        const dialogs = []
        page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss() })
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            const ok = (message) => ({ httpHeaders: null, httpStatusCode: 200, message, data: { id: 1 }, otherParams: null, errorCode: null })
            jarvis.setTransport(() => Promise.resolve(ok('')))
            const messages = []
            window.harness.register()
            const withHandler = await jarvis.fetch({ url: '/a', inputJson: true }, {})
            const withOnMessage = await jarvis.fetch({ url: '/a', inputJson: true, onMessage: (m) => messages.push(m) }, {})
            jarvis.registerErrorHandler(undefined, undefined, undefined)
            const withAlert = await jarvis.fetch({ url: '/a', inputJson: true }, {})
            jarvis.setTransport(() => Promise.resolve(ok('Saved')))
            await jarvis.fetch({ url: '/a', inputJson: true, onMessage: (m) => messages.push(m) }, {})
            jarvis.setTransport(undefined)
            window.harness.register()
            return [withHandler, withOnMessage, withAlert, window.harness.calls.error, messages]
        })
        expect(result).toEqual([{ id: 1 }, { id: 1 }, { id: 1 }, [], ['Saved']])
        expect(dialogs).toEqual([])
    })

    test('absolute: null without a context: the server context and the url; no server set: the url as written', async ({ page }) => {
        const result = await page.evaluate(async () => {
            const { jarvis } = window
            const urls = []
            jarvis.setTransport(({ url }) => { urls.push(url); return Promise.resolve('ok') })
            await jarvis.fetch({ url: '/api/a', absolute: null, inputJson: true }, {})
            jarvis.setServerAndContext('https://host', 'app')
            await jarvis.fetch({ url: '/api/b', absolute: null, inputJson: true }, {})
            await jarvis.fetch({ url: '/api/c', absolute: null, context: undefined, inputJson: true }, {})
            await jarvis.fetch({ url: '/api/d', absolute: null, context: null, inputJson: true }, {})
            await jarvis.fetch({ url: '/ignored', absolute: null, context: 'other/save', inputJson: true }, {})
            jarvis.setTransport(undefined)
            return urls
        })
        expect(result).toEqual(['/api/a', 'https://host/app/api/b', 'https://host/app/api/c', 'https://host/app/api/d',
            'https://host/other/save'])
    })
})

test.describe('two-way objects', () => {
    test('a symbol key is set and ignored by the binding', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = '<form data-jarvis="f" data-jarvis-bd><input data-jarvis="a"></form>'
            const m = jarvis.control('f', { a: '1' })
            const tag = Symbol('tag')
            m[tag] = { x: 1 }
            const first = m[tag].x
            m[tag] = null
            m[tag] = [1]
            delete m[tag]
            return [first, m[tag], window.q('a').value, JSON.stringify(m)]
        })
        expect(result).toEqual([1, undefined, '1', '{"a":"1"}'])
    })

    test('delete clears what showed the property, keeps the field bound; an array index keeps its row, empty', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host, q, change, texts } = window
            host.innerHTML = `<form data-jarvis="f" data-jarvis-bd><input data-jarvis="a"><input type="checkbox" data-jarvis="ok">
                <select data-jarvis="s"><option value="x">X</option><option value="y">Y</option></select>
                <label data-jarvis="l">markup</label><div data-jarvis="d">markup</div><span data-jarvis="hint">hint</span>
                <input data-jarvis="org.name"><table><tbody><tr data-jarvis="lines"><td data-jarvis="p"></td></tr></tbody></table></form>`
            const m = jarvis.control('f', { a: '1', ok: true, s: 'y', l: 'L', d: 'D', org: { name: 'N' }, lines: [{ p: 'x' }, { p: 'y' }] })
            const lines = m.lines
            delete m.a
            delete m.ok
            delete m.s
            delete m.l
            delete m.d
            delete m.org
            delete m.lines[0]
            const out = { cleared: [q('a').value, q('ok').checked, q('s').selectedIndex, q('l').textContent, q('d').textContent,
                q('hint').textContent, q('org.name').value], rows: texts('tbody tr'), length: m.lines.length,
                keys: Object.keys(m) }
            lines[1].p = 'Y'
            out.rowStillBound = texts('tbody tr')
            // the field stays bound: an edit writes the property again, an assignment shows it
            change(q('a'), 'typed')
            m.l = 'back'
            out.again = [m.a, q('l').textContent]
            delete m.lines
            out.rowsAfter = texts('tbody tr')
            return out
        })
        expect(result).toEqual({ cleared: ['', false, -1, '', '', 'hint', ''], rows: ['', 'y'], length: 2,
            keys: ['lines'], rowStillBound: ['', 'Y'], again: ['typed', 'back'], rowsAfter: [] })
    })
})

test.describe('data() of data-* attributes', () => {
    test('read live from the attribute until the application stores a value', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = '<div id="el" data-count="1" data-obj=\'{"a":1}\'></div>'
            const el = document.getElementById('el')
            const out = [jarvis.data(el, 'count')]
            el.setAttribute('data-count', '2')
            out.push(jarvis.data(el, 'count'), jarvis.data(el).count)
            jarvis.data(el, 'count', 5)
            el.setAttribute('data-count', '3')
            out.push(jarvis.data(el, 'count'), jarvis.data(el, 'obj').a)
            el.removeAttribute('data-obj')
            out.push(jarvis.data(el, 'obj'))
            return out
        })
        expect(result).toEqual([1, 2, 2, 5, 1, undefined])
    })
})

test.describe('select multiple', () => {
    const options = [{ value: 1, name: 'One' }, { value: 2, name: 'Two' }, { value: 3, name: 'Three' }]
    for (const bd of [' data-jarvis-bd', '']) {
        test(`an array selects every option, a change writes the array${bd ? ' (two-way)' : ' (one-way)'}`, async ({ page }) => {
            const result = await page.evaluate(({ bd, options }) => {
                const { jarvis, host, q, change } = window
                host.innerHTML = `<form data-jarvis="f"${bd}><select multiple data-jarvis="picks" data-jarvis-options="opts" data-jarvis-callback="cb"></select>
                    <select multiple data-jarvis="own"><option value="a">A</option><option value="b">B</option><option value="c">C</option></select></form>`
                const calls = []
                const selected = (s) => Array.from(s.selectedOptions).map(o => o.value)
                const m = jarvis.control('f', { picks: [1, '3'], own: ['b', 'c'] }, { opts: options, cb: (el) => calls.push(el.tagName) })
                const out = { first: [selected(q('picks')), selected(q('own'))] }
                calls.length = 0
                q('picks').options[1].selected = true
                change(q('picks'))
                q('own').options[2].selected = false
                change(q('own'))
                out.written = [m.picks, m.own, calls.slice()]
                if (bd) {
                    calls.length = 0
                    m.picks = [2]
                    m.own = 'a'
                    out.assigned = [selected(q('picks')), selected(q('own')), calls.slice()]
                    m.picks = null
                    out.none = selected(q('picks'))
                }
                return out
            }, { bd, options })
            expect(result.first).toEqual([['1', '3'], ['b', 'c']])
            expect(result.written).toEqual([[1, 2, 3], ['b'], ['SELECT']])
            if (bd) {
                expect(result.assigned).toEqual([['2'], ['a'], ['SELECT']])
                expect(result.none).toEqual([])
            }
        })
    }
})

test.describe('performance paths keep their results', () => {
    test('row indexes after many inserts and removals at the front and in the middle', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = `<form data-jarvis="f" data-jarvis-bd><table><tbody><tr class="s"><td>head</td></tr>
                <tr data-jarvis="lines"><td data-jarvis="n"></td></tr><tr class="s"><td>foot</td></tr></tbody></table></form>`
            const m = jarvis.control('f', { lines: Array.from({ length: 300 }, (_, i) => ({ n: i })) })
            const rows = () => Array.from(host.querySelectorAll('tr[data-jarvis="lines"]'))
            const check = () => rows().every((tr, k) => jarvis.rowIndex(tr.firstElementChild) === k && jarvis.rowData(tr) === m.lines[k])
            let ok = true
            for (let i = 0; i < 200; i++) {
                m.lines.unshift({ n: 'u' + i })
                ok = ok && jarvis.rowIndex(rows().at(-1)) === m.lines.length - 1
                if (i % 7 === 0) m.lines.splice(i % 50, 2, { n: 's' + i })
                if (i % 11 === 0) m.lines.shift()
                if (i % 13 === 0) ok = ok && check()
            }
            m.lines.push({ n: 'last' })
            m.lines.sort((a, b) => String(a.n).localeCompare(String(b.n)))
            return [ok, check(), rows().length === m.lines.length]
        })
        expect(result).toEqual([true, true, true])
    })

    test('a sorted row keeps its select options (same nodes) and selects its item\'s value; makeSelectArray still refills', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            host.innerHTML = `<form data-jarvis="f" data-jarvis-bd><table><tbody><tr data-jarvis="lines"><td data-jarvis="n"></td>
                <td><select data-jarvis="s" data-jarvis-options="opts" data-jarvis-bd></select></td></tr></tbody></table></form>`
            const opts = Array.from({ length: 20 }, (_, i) => ({ value: i, name: 'O' + i }))
            const m = jarvis.control('f', { lines: Array.from({ length: 10 }, (_, i) => ({ n: 10 - i, s: i })) }, { opts })
            const firstOptions = Array.from(host.querySelectorAll('select')).map(s => s.options[0])
            m.lines.sort((a, b) => a.n - b.n)
            const selects = Array.from(host.querySelectorAll('select'))
            const out = {
                sameNodes: selects.every((s, k) => s.options[0] === firstOptions[k]),
                values: selects.map(s => s.value),
                expected: m.lines.map(l => String(l.s)),
            }
            selects[0].value = '7'
            selects[0].dispatchEvent(new Event('change', { bubbles: true }))
            out.written = m.lines[0].s
            jarvis.makeSelectArray(opts, [{ value: 7, name: 'Seven' }])
            out.refilled = Array.from(host.querySelectorAll('select')).map(s => s.options.length)
            return out
        })
        expect(result.sameNodes).toBe(true)
        expect(result.values).toEqual(result.expected)
        expect(result.written).toBe(7)
        expect(result.refilled).toEqual(Array(10).fill(1))
    })

    test('push and pop on a two-way matrix\'s data show what drawing it again shows', async ({ page }) => {
        const result = await page.evaluate(() => {
            const { jarvis, host } = window
            const R = [{ value: 'r1', name: 'R1' }, { value: 'r2', name: 'R2' }, { value: 'r3', name: 'R3' }]
            const C = [{ value: 'c1', name: 'C1', type: 'integer' }, { value: 'c2', name: 'C2', type: 'integer' }, { value: 'c3', name: 'C3', type: 'integer' }]
            const start = () => [{ r: 'r1', c: 'c1', v: 1 }, { r: 'r2', c: 'c2', v: 2 }, { r: 'r1', c: 'c2', v: undefined }]
            host.innerHTML = '<table id="live" data-jarvis="mx" data-jarvis-dynamic-array data-jarvis-bd data-jarvis-callback="cb"></table><table id="fresh" data-jarvis="mx2" data-jarvis-dynamic-array></table>'
            let cells = 0
            const mx = jarvis.control('mx', { type: 'jarvisMatrix', rowElements: R, colElements: C, data: start() }, { cb: (el) => { if (el.tagName === 'TD') cells += 1 } })
            const view = (id) => Array.from(document.querySelectorAll(`#${id} tr`)).map(tr => Array.from(tr.children)
                .map(td => td.querySelector('input') ? 'i:' + td.querySelector('input').value : td.textContent).join('|'))
            const same = () => {
                jarvis.control('mx2', { type: 'jarvisMatrix', rowElements: R, colElements: C, data: jarvis.deepcopy(mx.data).map((d, k) => ({ ...d, v: mx.data[k].v })) })
                return JSON.stringify(view('live')) === JSON.stringify(view('fresh'))
            }
            const steps = []
            const step = (name, fn) => { cells = 0; fn(); steps.push([name, same(), cells]) }
            step('push into an empty drawn cell', () => mx.data.push({ r: 'r2', c: 'c1', v: 5 }))
            step('push a second item at a cell', () => mx.data.push({ r: 'r2', c: 'c1', v: 6 }))
            step('push a new row', () => mx.data.push({ r: 'r3', c: 'c1', v: 7 }))
            step('push a new column', () => mx.data.push({ r: 'r1', c: 'c3', v: 8 }))
            step('push an item with no place', () => mx.data.push({ r: 'zz', c: 'c1', v: 9 }))
            step('push v undefined', () => mx.data.push({ r: 'r3', c: 'c2', v: undefined }))
            step('pop it', () => mx.data.pop())
            step('pop the one with no place', () => mx.data.pop())
            step('pop the new column', () => mx.data.pop())
            step('pop the new row', () => mx.data.pop())
            step('pop the second item at a cell', () => mx.data.pop())
            step('pop a shown cell', () => mx.data.pop())
            const pushed = mx.data[mx.data.push({ r: 'r2', c: 'c1', v: 10 }) - 1]
            pushed.v = 11
            steps.push(['assign v of a pushed item', same(), document.querySelector('#live tbody tr:nth-child(2) td:nth-child(2) input').value])
            return steps
        })
        expect(result).toEqual([
            ['push into an empty drawn cell', true, 1],
            ['push a second item at a cell', true, 0],
            ['push a new row', true, 4],
            ['push a new column', true, 5],
            ['push an item with no place', true, 0],
            ['push v undefined', true, 0],
            ['pop it', true, 0],
            ['pop the one with no place', true, 0],
            ['pop the new column', true, 4],
            ['pop the new row', true, 3],
            ['pop the second item at a cell', true, 0],
            ['pop a shown cell', true, 0],
            ['assign v of a pushed item', true, '11'],
        ])
    })
})
