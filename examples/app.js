// JarvisUI example: list + edit form, with a fake server given through setTransport.
import * as jarvis from '../src/jarvisui.js'

/* ------------------------------------------------------------------------------------------
 * A fake server. It answers with the default envelope that apiResponseAdapter reads:
 * { httpHeaders, httpStatusCode, message, data, otherParams, errorCode }.
 * ---------------------------------------------------------------------------------------- */
const db = [
    { id: 1, name: 'Acme Trading', city: 'Cape Town', status: 'A', active: true },
    { id: 2, name: 'Blue Harbour', city: 'Dubai', status: 'H', active: true },
    { id: 3, name: 'Coral Foods', city: 'Kochi', status: 'A', active: false },
]
let nextId = 4

const envelope = (fields) => ({
    httpHeaders: null, httpStatusCode: 200, message: null, data: null, otherParams: null, errorCode: null, ...fields,
})
const copy = (o) => JSON.parse(JSON.stringify(o))

jarvis.setTransport(async ({ command, data }) => {
    await jarvis.sleep(150)   // feel like a network
    switch (command.url) {
    case '/api/customers/list':
        return envelope({ data: copy(db) })
    case '/api/customers/save': {
        const fieldErrors = {}
        if (!data.name || !data.name.trim()) fieldErrors.name = 'Name is required'
        if (!data.city || !data.city.trim()) fieldErrors.city = 'City is required'
        if (Object.keys(fieldErrors).length > 0) {
            // A failed request: rejected like an HTTP error with a JSON body
            throw { status: 400, responseJSON: envelope({ httpStatusCode: 400, message: 'Check the fields',
                errorCode: 'validation', otherParams: fieldErrors }) }
        }
        const record = { id: data.id, name: data.name.trim(), city: data.city.trim(), status: data.status, active: !!data.active }
        if (record.id) {
            db[db.findIndex(c => c.id === record.id)] = record
        } else {
            record.id = nextId++
            db.push(record)
        }
        return envelope({ data: copy(record), message: `Saved ${record.name}` })
    }
    case '/api/customers/delete':
        // The first call asks for a confirmation (201); the confirmed call carries confirm: true
        if (!data.confirm) {
            return envelope({ httpStatusCode: 201, message: `Delete ${data.name}?`, title: 'Delete customer' })
        }
        db.splice(db.findIndex(c => c.id === data.id), 1)
        return envelope({ data: { id: data.id }, message: `Deleted ${data.name}` })
    default:
        throw { status: 404 }
    }
})

/* ------------------------------------------------------------------------------------------
 * The page
 * ---------------------------------------------------------------------------------------- */
const api = {
    list: { url: '/api/customers/list', inputJson: true },
    save: { url: '/api/customers/save', inputJson: true },
    remove: { url: '/api/customers/delete', inputJson: true },
}

const statuses = [{ value: 'A', name: 'Active' }, { value: 'H', name: 'On hold' }]
const statusNames = statuses.map(s => ({ from: s.value, to: s.name }))

const messageBox = document.getElementById('message')
const say = (text, isError = false) => {
    messageBox.textContent = text ?? ''
    messageBox.classList.toggle('error', isError)
}

const clearFieldErrors = () => {
    for (const el of document.querySelectorAll('.is-invalid')) el.classList.remove('is-invalid')
    for (const el of document.querySelectorAll('.field-error')) el.remove()
}

jarvis.registerErrorHandler(
    (message) => say(message, true),
    async (message) => window.confirm(message),
    async (message) => say(message, true),
    (fieldErrors) => {
        clearFieldErrors()
        for (const [field, text] of Object.entries(fieldErrors)) {
            const input = document.querySelector(`[data-jarvis="customerForm"] [data-jarvis="${CSS.escape(field)}"]`)
            if (!input) continue
            input.classList.add('is-invalid')
            const note = document.createElement('div')
            note.className = 'field-error'
            note.textContent = text
            input.after(note)
        }
        say('Check the fields', true)
    },
)

let model = null          // { customers: [...] }, bound to the table
let form = null           // the record bound to the form
let editIndex = -1

const editRecord = (record, index) => {
    clearFieldErrors()
    editIndex = index
    document.getElementById('formTitle').textContent = index >= 0 ? `Edit ${record.name}` : 'New customer'
    form = jarvis.control('customerForm', record, { statuses })
}

const blank = () => ({ id: null, name: '', city: '', status: 'A', active: true })

const start = async () => {
    const customers = await jarvis.fetch(api.list, {})
    model = jarvis.control('customerTable', { customers }, { statusNames })
    editRecord(blank(), -1)
}

jarvis.handle('edit', 'click', (e) => {
    const row = jarvis.rowData(e.currentTarget)
    editRecord(jarvis.deepcopy(row), jarvis.rowIndex(e.currentTarget))
})

jarvis.handle('remove', 'click', async (e) => {
    const row = jarvis.rowData(e.currentTarget)
    const index = jarvis.rowIndex(e.currentTarget)
    const done = await jarvis.fetch({ ...api.remove, onMessage: (m) => say(m) }, { id: row.id, name: row.name }, true)
    if (done) {
        model.customers.jarvisSplice(index, 1)
        if (editIndex === index) editRecord(blank(), -1)
    }
})

jarvis.handle('clear', 'click', () => {
    say('')
    editRecord(blank(), -1)
})

jarvis.handle('save', 'click', async () => {
    clearFieldErrors()
    const saved = await jarvis.fetch({ ...api.save, onMessage: (m) => say(m) }, form)
    if (!saved) return
    if (editIndex >= 0) {
        model.customers[editIndex] = saved          // the row re-renders
    } else {
        model.customers.jarvisPush(saved)           // a row is added
    }
    editRecord(blank(), -1)
})

start()
