// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// JarvisUI example: stock entry in a size × colour matrix, with a fake server given through setTransport.
import * as jarvis from '../../src/jarvisui.js'
import { envelope, failure, fakeServer, statusLine } from '../shared.js'

/* ------------------------------------------------------------------------------------------
 * A fake server with in-memory data
 * ---------------------------------------------------------------------------------------- */
const catalogue = {
    T1: {
        name: 'T-shirt',
        sizes: ['S', 'M', 'L', 'XL'],
        colours: ['Red', 'Blue', 'Black', 'White'],
        notMade: ['XL/Red', 'S/Black'],
    },
    H1: {
        name: 'Hoodie',
        sizes: ['M', 'L', 'XL'],
        colours: ['Grey', 'Navy'],
        notMade: ['XL/Grey'],
    },
}
// stock[product]['size/colour'] = quantity
const stock = {}
for (const [id, product] of Object.entries(catalogue)) {
    stock[id] = {}
    product.sizes.forEach((size, i) => product.colours.forEach((colour, j) => {
        if (!product.notMade.includes(`${size}/${colour}`)) {
            stock[id][`${size}/${colour}`] = (i * 3 + j * 2 + 1) % 7
        }
    }))
}

const server = {
    '/api/stock/products': () => envelope({
        data: Object.entries(catalogue).map(([value, p]) => ({ value, name: p.name })),
    }),
    // The matrix as control() expects it: rows (sizes), columns (colours, whole numbers) and one cell per combination made
    '/api/stock/get': ({ productId }) => {
        const product = catalogue[productId]
        return envelope({
            data: {
                type: 'jarvisMatrix',
                rowElements: product.sizes.map(s => ({ value: s, name: s })),
                colElements: product.colours.map(c => ({ value: c, name: c, type: 'integer' })),
                // The table takes its columns and rows in the order they first appear in data (and leaves out a
                // size or colour with no cell at all), so the cells go colour by colour, then size by size
                data: product.colours.flatMap(c => product.sizes
                    .filter(r => `${r}/${c}` in stock[productId])
                    .map(r => ({ r, c, v: stock[productId][`${r}/${c}`] }))),
            },
        })
    },
    '/api/stock/save': ({ productId, cells }) => {
        const product = catalogue[productId]
        for (const { r, c, v } of cells) {
            if (!(`${r}/${c}` in stock[productId])) {
                throw failure(400, `${product.name} is not made in size ${r}, ${c}`)
            }
            const quantity = v === '' || v === null ? 0 : Number(v)
            if (!Number.isInteger(quantity) || quantity < 0) {
                throw failure(400, `Size ${r}, ${c}: ${v} is not a whole number of 0 or more`)
            }
        }
        let units = 0
        for (const { r, c, v } of cells) {
            stock[productId][`${r}/${c}`] = Number(v || 0)
            units += Number(v || 0)
        }
        return envelope({ data: { units }, message: `Saved ${units} units of ${product.name} in ${cells.length} combinations` })
    },
}
fakeServer(server, 150)

/* ------------------------------------------------------------------------------------------
 * The page
 * ---------------------------------------------------------------------------------------- */
const api = {
    products: { url: '/api/stock/products', inputJson: true },
    get: { url: '/api/stock/get', inputJson: true },
    save: { url: '/api/stock/save', inputJson: true },
}

const say = statusLine(document.getElementById('message'))
jarvis.registerErrorHandler((message) => say(message, true), async () => false, async (message) => say(message, true))

const table = document.querySelector('[data-jarvis="stockMatrix"]')
const productSelect = document.querySelector('[data-jarvis="product"]')
const readOnlyBox = document.querySelector('[data-jarvis="readOnly"]')
const saveButton = document.querySelector('[data-jarvis="saveStock"]')
let matrix = null   // the jarvisMatrix object; an edited cell of these integer columns writes a Number (null when emptied) to cell.v

// data-jarvis-callback: called for each cell and then for each row. Gives the row's inputs a name a screen reader
// can read ("M, Blue") and a numeric keyboard on touch devices.
const labelCells = (element) => {
    if (element.tagName !== 'TR') {
        return
    }
    const headers = table.tHead.rows[0].cells
    for (const td of Array.from(element.cells).slice(1)) {
        const input = td.querySelector('input')
        if (input) {
            input.setAttribute('aria-label', `${element.cells[0].textContent}, ${headers[td.cellIndex].textContent}`)
            input.setAttribute('inputmode', 'numeric')
        }
    }
}

const showTotal = () => {
    if (matrix === null) {
        return
    }
    const units = matrix.data.reduce((sum, cell) => {
        const n = Number(cell.v || 0)
        return Number.isInteger(n) && n >= 0 ? sum + n : sum
    }, 0)
    document.getElementById('totalUnits').textContent = String(units)
}

// Binding again rebuilds the table from matrix.data, so edits are kept when the view changes
const render = () => {
    if (matrix === null) {
        return
    }
    table.toggleAttribute('data-jarvis-ro', readOnlyBox.checked)
    jarvis.control('stockMatrix', matrix, { labelCells })
    saveButton.disabled = readOnlyBox.checked
    showTotal()
}

const loadProduct = async () => {
    const answer = await jarvis.fetch(api.get, { productId: productSelect.value })
    if (answer) {
        matrix = answer
        render()
    }
}

// A cell changed: the library has already written the cell's text to its v
jarvis.handle('stockMatrix', 'change', showTotal)
jarvis.handle('readOnly', 'change', render)
jarvis.handle('product', 'change', () => {
    say('')
    loadProduct()
})

jarvis.handle('saveStock', 'click', async () => {
    if (matrix === null) {
        return
    }
    say('')
    const cells = matrix.data.map(({ r, c, v }) => ({ r, c, v }))
    await jarvis.fetch({ ...api.save, onMessage: (m) => say(m) }, { productId: productSelect.value, cells })
})

const start = async () => {
    const products = await jarvis.fetch(api.products, {})
    productSelect.replaceChildren(...products.map((p) => {
        const option = document.createElement('option')
        option.value = p.value
        option.textContent = p.name
        return option
    }))
    await loadProduct()
}

start()
