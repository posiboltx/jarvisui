// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// JarvisUI example: sales order entry, with a fake server given through setTransport.
import * as jarvis from '../../src/jarvisui.js'
import { registerTagInput } from '../../components/tag-input.js'
import { registerNumberInput } from '../../components/number-input.js'
import {
    askFirst, clearFieldErrors, dialogConfirm, envelope, failure, fakeServer, markFieldErrors, statusLine,
} from '../shared.js'

// Components are opt-in: register them before control() binds markup that uses them
registerTagInput()
registerNumberInput()

/* ------------------------------------------------------------------------------------------
 * A fake server with in-memory data
 * ---------------------------------------------------------------------------------------- */
const customers = [
    { value: 'C1', name: 'Acme Trading' },
    { value: 'C2', name: 'Blue Harbour' },
    { value: 'C3', name: 'Coral Foods' },
    { value: 'C4', name: 'Delta Supplies' },
]
const products = [
    { value: 'P1', name: 'Notebook A5', price: 3.5 },
    { value: 'P2', name: 'Ballpoint pen, box of 10', price: 4.2 },
    { value: 'P3', name: 'Desk lamp', price: 24.9 },
    { value: 'P4', name: 'Paper, 500 sheets', price: 6.75 },
]
const currencies = [
    { value: 'USD', name: 'USD' }, { value: 'EUR', name: 'EUR' }, { value: 'ZAR', name: 'ZAR' },
    { value: 'AED', name: 'AED' }, { value: 'INR', name: 'INR' },
]
const orders = []
let nextOrderNo = 1001

// Today's date in the user's time zone, as an input type="date" takes it (toISOString would give the UTC date)
const today = () => {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}
const money = (n) => Math.round(n * 100) / 100

const server = {
    '/api/orders/setup': () => envelope({
        data: { customers, products: products.map(({ value, name }) => ({ value, name })), currencies },
    }),
    '/api/orders/new': () => envelope({
        data: { orderNo: '(new)', customer: { name: '', value: '' }, orderDate: today(), currency: 'USD', tags: [], notes: '' },
    }),
    // Slower than the rest, so that Save can be clicked while it is still on its way
    '/api/prices/get': ({ productId }) => {
        const product = products.find(p => p.value === productId)
        return envelope({ data: { price: product ? product.price : null } })
    },
    '/api/orders/remove-line': (data) => askFirst(data, `Remove ${data.description} from the order?`, 'Remove line')
        ?? envelope({ data: { removed: true } }),
    '/api/orders/save': (order) => {
        const fieldErrors = {}
        if (!customers.some(c => c.value === order.customer?.value)) {
            fieldErrors['customer.name'] = 'Choose a customer from the list'
        }
        if (!order.orderDate) {
            fieldErrors.orderDate = 'Enter the order date'
        }
        if (Object.keys(fieldErrors).length > 0) {
            throw failure(400, 'Check the order header', fieldErrors, 'validation')
        }
        const lines = order.lines.filter(l => l.productId)
        if (lines.length === 0 || lines.some(l => !(l.quantity > 0) || l.price === null)) {
            throw failure(400, 'Every line needs a product, a quantity above zero and a price', null, 'lines')
        }
        const total = money(lines.reduce((sum, l) => sum + l.quantity * l.price, 0))
        const orderNo = `SO-${nextOrderNo++}`
        orders.push({ ...order, orderNo, lines, total })
        return envelope({
            data: { orderNo, total },
            message: `Order ${orderNo} saved: ${lines.length} line(s), total ${total.toFixed(2)} ${order.currency}`,
        })
    },
}
fakeServer(server, (url) => (url === '/api/prices/get' ? 600 : 150))

/* ------------------------------------------------------------------------------------------
 * The page
 * ---------------------------------------------------------------------------------------- */
const api = {
    setup: { url: '/api/orders/setup', inputJson: true },
    newOrder: { url: '/api/orders/new', inputJson: true },
    price: { url: '/api/prices/get', inputJson: true },
    removeLine: { url: '/api/orders/remove-line', inputJson: true },
    save: { url: '/api/orders/save', inputJson: true },
}

const say = statusLine(document.getElementById('message'))
const headerForm = document.querySelector('[data-jarvis="orderHeader"]')

jarvis.registerErrorHandler(
    (message) => say(message, true),
    dialogConfirm(document.getElementById('confirmDialog')),
    async (message) => say(message, true),
    (fieldErrors) => {
        markFieldErrors(headerForm, fieldErrors)
        say('Check the order header', true)
    },
)

let setup = null     // { customers, products, currencies }
let header = null    // the order header, bound two-way to the form
let grid = null      // { lines: [...] }, the lines bound two-way to the table rows
let totals = null    // { itemCount, total }, bound two-way
let lineKey = 0      // client-side key of a line, to find it again after rows move

const newLine = () => ({ key: ++lineKey, productId: '', quantity: 1, price: null, total: null })

// Money fields follow the order's currency (an attribute of the number component)
const applyCurrency = () => {
    for (const el of document.querySelectorAll('jarvis-number-input.money')) {
        el.setAttribute('data-currency', header.currency)
    }
}

const recalculate = () => {
    let itemCount = 0
    let total = 0
    for (const line of grid.lines) {
        if (line.productId && line.quantity > 0 && line.price !== null) {
            itemCount += line.quantity
            total += line.quantity * line.price
        }
    }
    totals.itemCount = itemCount
    totals.total = money(total)
}

// Updates line i in place: each field assigned to an item of the bound array updates its own cell
const updateLine = (index, changes) => {
    const line = grid.lines[index]
    Object.assign(line, changes)
    line.total = (line.quantity > 0 && line.price !== null) ? money(line.quantity * line.price) : null
    recalculate()
}

const start = async () => {
    setup = await jarvis.fetch(api.setup, {})
    document.getElementById('customerList').replaceChildren(...setup.customers.map((c) => {
        const option = document.createElement('option')
        option.value = c.name
        return option
    }))
    const products = [{ value: '', name: 'Choose a product' }, ...setup.products]
    header = jarvis.control('orderHeader', await jarvis.fetch(api.newOrder, {}),
        { customers: setup.customers, currencies: setup.currencies })
    grid = jarvis.control('orderLines', { lines: [newLine()] }, { products })
    totals = jarvis.control('orderTotals', { itemCount: 0, total: 0 })
    applyCurrency()
}

// Until start() has bound the order, the lines table shows no row (an empty list hides its row template) and the
// handlers below do nothing
jarvis.control('orderLines', { lines: [] })

jarvis.handle('currency', 'change', () => {
    if (header !== null) {
        applyCurrency()
    }
})

// A product was chosen: ask the server for its price. Save waits for this request (awaitPendingActivity).
jarvis.handle('productId', 'change', async (e) => {
    if (grid === null) {
        return
    }
    const key = grid.lines[jarvis.rowIndex(e.currentTarget)].key
    const productId = e.currentTarget.value
    updateLine(jarvis.rowIndex(e.currentTarget), { productId, price: null })
    if (!productId) {
        return
    }
    const answer = await jarvis.fetch(api.price, { productId, customerId: header.customer.value })
    const index = grid.lines.findIndex(l => l.key === key)   // the line may have moved or gone meanwhile
    if (answer && index >= 0 && grid.lines[index].productId === productId) {
        updateLine(index, { price: answer.price })
    }
})

// Quantity or price changed: the component already wrote its value to the line; recompute the totals
jarvis.handleMultiple(['quantity', 'price'], 'change', (e) => {
    if (grid !== null) {
        updateLine(jarvis.rowIndex(e.currentTarget), {})
    }
})

jarvis.handle('addLine', 'click', () => {
    if (grid === null) {
        return
    }
    grid.lines.push(newLine())     // a row is added; the other rows stay as they are
    applyCurrency()
    const selects = document.querySelectorAll('[data-jarvis="orderLines"] select')
    selects[selects.length - 1].focus()
})

// The keys of the lines whose removal is on its way: a second request for one of them (Remove activated twice before
// the dialog opens) is ignored
const removing = new Set()

jarvis.handle('removeLine', 'click', async (e) => {
    if (grid === null) {
        return
    }
    const line = grid.lines[jarvis.rowIndex(e.currentTarget)]
    if (line === undefined || removing.has(line.key)) {
        return
    }
    removing.add(line.key)
    try {
        const product = setup.products.find(p => p.value === line.productId)
        const description = product ? `${line.quantity} × ${product.name}` : 'this empty line'
        // The server answers 201 first; the confirm dialog opens and, on Yes, the command is sent again with confirm: true
        const done = await jarvis.fetch(api.removeLine, { key: line.key, description }, true)
        // The line may have gone meanwhile: never splice at -1 (that would remove the last line)
        const index = grid.lines.findIndex(l => l.key === line.key)
        if (!done || index < 0) {
            return
        }
        grid.lines.splice(index, 1)   // its row goes, the rest are renumbered
        recalculate()
        say(`Removed ${description}`)
    } finally {
        removing.delete(line.key)
    }
})

jarvis.handle('saveOrder', 'click', async () => {
    if (header === null) {
        return
    }
    clearFieldErrors(headerForm)
    say('')
    // A price lookup may still be on its way: wait for it, so the order is saved with its price
    if (!(await jarvis.awaitPendingActivity())) {
        return
    }
    const order = { ...jarvis.deepcopy(header), lines: grid.lines.map(({ key, ...line }) => line) }
    const saved = await jarvis.fetch({ ...api.save, onMessage: (m) => say(m) }, order)
    if (saved) {
        header.orderNo = saved.orderNo
    }
})

start()
