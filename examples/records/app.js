// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// JarvisUI example: list + side-panel editor with field permissions per role, with a fake server given
// through setTransport.
import * as jarvis from '../../src/jarvisui.js'
import { registerNumberInput } from '../../components/number-input.js'
import {
    askFirst, clearFieldErrors, dialogConfirm, envelope, failure, fakeServer, markFieldErrors, showPermissionTargets,
    statusLine,
} from '../shared.js'

registerNumberInput()

/* ------------------------------------------------------------------------------------------
 * A fake server with in-memory data. It decides the permissions and enforces them.
 * ---------------------------------------------------------------------------------------- */
const categories = [{ value: 'R', name: 'Retail' }, { value: 'W', name: 'Wholesale' }, { value: 'S', name: 'Services' }]
const branches = [{ value: 'N', name: 'North' }, { value: 'S', name: 'South' }]

const names = ['Acme Trading', 'Blue Harbour', 'Coral Foods', 'Delta Supplies', 'Evergreen Stores', 'Falcon Logistics',
    'Granite Works', 'Harbor Lights', 'Indigo Textiles', 'Juniper Market', 'Kestrel Repairs', 'Lumen Studio',
    'Maple Wholesale', 'Nimbus Cleaning']
const db = names.map((name, i) => ({
    id: i + 1,
    code: `R${String(i + 1).padStart(3, '0')}`,
    name,
    category: categories[i % 3].value,
    branch: i % 4 === 1 || i % 4 === 2 ? 'S' : 'N',
    creditLimit: 1000 * ((i % 5) + 1),
    internalNote: i % 3 === 0 ? 'Pays on time' : '',
    active: i % 6 !== 5,
}))
let nextId = db.length + 1

const fieldLabels = {
    code: 'Code', name: 'Name', category: 'Category', branch: 'Branch', creditLimit: 'Credit limit',
    internalNote: 'Internal note', active: 'Active',
}
const session = { role: 'viewer', branch: 'N' }

// The access scope: a Clerk works for one branch, the other roles for all of them
const withinScope = (record) => session.role !== 'clerk' || record.branch === session.branch

// The field permissions of the list, per role. 'row.delete' is applied per row with the row's access-scope flag.
const listPermissions = () => (session.role === 'viewer'
    ? { 'action.new': 'hidden', 'row.delete': 'hidden' }
    : { 'action.new': 'editable', 'row.delete': 'editable' })

// The field permissions of one record for the current role: { 'record.<field>': 'hidden' | 'readonly' | 'editable' }
const recordPermissions = (record, isNew) => {
    const config = { 'action.save': 'editable', 'action.delete': isNew ? 'hidden' : 'editable' }
    for (const field of Object.keys(fieldLabels)) {
        config[`record.${field}`] = 'editable'
    }
    if (!isNew) {
        config['record.code'] = 'readonly'
    }
    if (session.role === 'viewer' || !withinScope(record)) {
        for (const field of Object.keys(fieldLabels)) {
            config[`record.${field}`] = 'readonly'
        }
        config['action.save'] = 'hidden'
        config['action.delete'] = 'hidden'
    }
    if (session.role === 'viewer') {
        config['record.internalNote'] = 'hidden'
    }
    if (session.role === 'clerk') {
        config['record.branch'] = 'readonly'
        config['record.creditLimit'] = 'readonly'
    }
    return config
}

const blankRecord = () => ({
    id: null, code: '', name: '', category: 'R', branch: session.branch, creditLimit: 0, internalNote: '', active: true,
})

// What the page gets for one record: the record, its access-scope flag and its field permissions
const recordAnswer = (record, isNew) => ({
    ...record, withinAccessScope: withinScope(record), privConfig: recordPermissions(record, isNew),
})

const server = {
    '/api/session/role': ({ role }) => {
        session.role = ['viewer', 'clerk', 'manager'].includes(role) ? role : 'viewer'
        return envelope({ data: { role: session.role } })
    },
    '/api/records/list': ({ search = '', category = '', page = 1, pageSize = 5 }) => {
        const text = search.trim().toLowerCase()
        const found = db.filter(r => (!category || r.category === category)
            && (!text || r.name.toLowerCase().includes(text) || r.code.toLowerCase().includes(text)))
        const pageCount = Math.max(1, Math.ceil(found.length / pageSize))
        const current = Math.min(Math.max(1, page), pageCount)
        const rows = found.slice((current - 1) * pageSize, current * pageSize)
            .map(r => ({ id: r.id, code: r.code, name: r.name, category: r.category, branch: r.branch,
                creditLimit: r.creditLimit, withinAccessScope: withinScope(r) }))
        return envelope({ data: { rows, total: found.length, page: current, pageCount, privConfig: listPermissions() } })
    },
    '/api/records/new': () => envelope({ data: recordAnswer(blankRecord(), true) }),
    '/api/records/get': ({ id }) => {
        const record = db.find(r => r.id === id)
        if (!record) {
            throw failure(404, 'The record no longer exists')
        }
        return envelope({ data: recordAnswer(record, false) })
    },
    '/api/records/save': (input) => {
        const isNew = !input.id
        const stored = isNew ? blankRecord() : db.find(r => r.id === input.id)
        if (!stored) {
            throw failure(404, 'The record no longer exists')
        }
        // Enforce the same permissions the page was given: a hidden or read-only field may not change
        const permissions = recordPermissions(stored, isNew)
        if (permissions['action.save'] !== 'editable') {
            throw failure(400, 'Your role may not change this record', null, 'forbidden')
        }
        const refused = Object.keys(fieldLabels).filter(f => permissions[`record.${f}`] !== 'editable'
            && JSON.stringify(input[f]) !== JSON.stringify(stored[f]))
        if (refused.length > 0) {
            throw failure(400, `Your role may not change: ${refused.map(f => fieldLabels[f]).join(', ')}`, null, 'forbidden')
        }
        const fieldErrors = {}
        if (!input.code?.trim()) {
            fieldErrors.code = 'Code is required'
        } else if (db.some(r => r.code.toLowerCase() === input.code.trim().toLowerCase() && r.id !== input.id)) {
            fieldErrors.code = 'This code is already used'
        }
        if (!input.name?.trim()) {
            fieldErrors.name = 'Name is required'
        }
        if (input.creditLimit === null || input.creditLimit < 0) {
            fieldErrors.creditLimit = 'Enter a credit limit of zero or more'
        }
        if (Object.keys(fieldErrors).length > 0) {
            throw failure(400, 'Check the fields', fieldErrors, 'validation')
        }
        const record = { ...stored }
        for (const field of Object.keys(fieldLabels)) {
            record[field] = typeof input[field] === 'string' ? input[field].trim() : input[field]
        }
        if (isNew) {
            record.id = nextId++
            db.push(record)
        } else {
            db[db.findIndex(r => r.id === record.id)] = record
        }
        return envelope({ data: recordAnswer(record, false), message: `Saved ${record.code} ${record.name}` })
    },
    '/api/records/delete': (data) => {
        const record = db.find(r => r.id === data.id)
        if (!record) {
            throw failure(404, 'The record no longer exists')
        }
        if (recordPermissions(record, false)['action.delete'] !== 'editable') {
            throw failure(400, 'Your role may not delete this record', null, 'forbidden')
        }
        return askFirst(data, `Delete ${record.code} ${record.name}?`, 'Delete record') ?? (() => {
            db.splice(db.indexOf(record), 1)
            return envelope({ data: { id: record.id }, message: `Deleted ${record.code} ${record.name}` })
        })()
    },
}
fakeServer(server, 200)

/* ------------------------------------------------------------------------------------------
 * The page
 * ---------------------------------------------------------------------------------------- */
const api = {
    role: { url: '/api/session/role', inputJson: true },
    list: { url: '/api/records/list', inputJson: true },
    newRecord: { url: '/api/records/new', inputJson: true },
    get: { url: '/api/records/get', inputJson: true },
    save: { url: '/api/records/save', inputJson: true },
    remove: { url: '/api/records/delete', inputJson: true },
}

const say = statusLine(document.getElementById('message'))
const panel = document.getElementById('recordPanel')
const form = document.querySelector('[data-jarvis="recordForm"]')
const toolbar = document.querySelector('.toolbar')
const tbody = document.querySelector('[data-jarvis="recordTable"] tbody')
// The row template, kept so that each page of results is bound to fresh rows (see loadList)
const rowTemplate = tbody.innerHTML

jarvis.registerErrorHandler(
    (message) => say(message, true),
    dialogConfirm(document.getElementById('confirmDialog')),
    async (message) => say(message, true),
    (fieldErrors) => {
        markFieldErrors(form, fieldErrors)
        say('Check the fields', true)
    },
)

const lookups = {
    categories,
    branches,
    categoryNames: categories.map(c => ({ from: c.value, to: c.name })),
    branchNames: branches.map(b => ({ from: b.value, to: b.name })),
}
const query = { search: '', category: '', page: 1, pageSize: 5 }
let listing = null     // the answer of the last list call
let record = null      // the record in the panel, bound two-way

const loadList = async () => {
    const answer = await jarvis.fetch(api.list, query)
    if (!answer) {
        return
    }
    listing = answer
    query.page = answer.page
    // Rebuild the rows from the template and bind the new page. control() applies the array's privConfig to each
    // row with the row's withinAccessScope flag, and data.privConfig to the whole page.
    showPermissionTargets(toolbar)
    tbody.innerHTML = rowTemplate
    const rows = answer.rows
    rows.privConfig = answer.privConfig
    jarvis.control('recordTable', { rows, privConfig: answer.privConfig }, lookups)
    for (const tr of tbody.querySelectorAll('tr')) {
        tr.classList.toggle('selected', record !== null && jarvis.rowData(tr).id === record.id)
    }
    document.getElementById('pageInfo').textContent =
        `Page ${answer.page} of ${answer.pageCount} (${answer.total} record${answer.total === 1 ? '' : 's'})`
    document.querySelector('[data-jarvis="prevPage"]').disabled = answer.page <= 1
    document.querySelector('[data-jarvis="nextPage"]').disabled = answer.page >= answer.pageCount
}

const describePermissions = (config) => {
    const of = (value) => Object.keys(fieldLabels).filter(f => config[`record.${f}`] === value).map(f => fieldLabels[f])
    const parts = []
    if (of('readonly').length > 0) {
        parts.push(`read-only: ${of('readonly').join(', ')}`)
    }
    if (of('hidden').length > 0) {
        parts.push(`hidden: ${of('hidden').join(', ')}`)
    }
    return parts.length > 0 ? `For your role, ${parts.join('; ')}.` : 'For your role, every field is editable.'
}

// Shows a record answer (record + withinAccessScope + privConfig) in the panel
const openPanel = (answer) => {
    clearFieldErrors(form)
    // A configuration only hides; show everything again before the next one is applied
    showPermissionTargets(panel)
    // control() binds the fields and then applies answer.privConfig
    record = jarvis.control('recordForm', answer, lookups)
    document.getElementById('panelTitle').textContent = answer.id ? `${answer.code} ${answer.name}` : 'New record'
    const scopeNote = document.getElementById('scopeNote')
    scopeNote.hidden = answer.withinAccessScope !== false
    scopeNote.textContent = `This record belongs to the ${lookups.branchNames.find(b => b.from === answer.branch)?.to} `
        + 'branch, outside your access scope: you can see it but not change it.'
    document.getElementById('permissionNote').textContent = describePermissions(answer.privConfig)
    panel.hidden = false
    document.getElementById('split').classList.remove('closed')
    for (const tr of tbody.querySelectorAll('tr')) {
        tr.classList.toggle('selected', jarvis.rowData(tr).id === answer.id)
    }
}

const closePanel = () => {
    record = null
    panel.hidden = true
    document.getElementById('split').classList.add('closed')
    for (const tr of tbody.querySelectorAll('tr.selected')) {
        tr.classList.remove('selected')
    }
}

const deleteRecord = async (id, name) => {
    const done = await jarvis.fetch({ ...api.remove, onMessage: (m) => say(m) }, { id, name }, true)
    if (done) {
        if (record && record.id === id) {
            closePanel()
        }
        await loadList()
    }
}

jarvis.handle('role', 'change', async (e) => {
    say('')
    await jarvis.fetch(api.role, { role: e.currentTarget.value })
    closePanel()
    await loadList()
})

let searchTimer = null
jarvis.handle('search', 'input', (e) => {
    clearTimeout(searchTimer)
    searchTimer = setTimeout(() => {
        query.search = e.currentTarget.value
        query.page = 1
        loadList()
    }, 250)
})

jarvis.handle('categoryFilter', 'change', (e) => {
    query.category = e.currentTarget.value
    query.page = 1
    loadList()
})

jarvis.handle('prevPage', 'click', () => { query.page -= 1; loadList() })
jarvis.handle('nextPage', 'click', () => { query.page += 1; loadList() })

// Click a row, or press Enter on it, to open it in the panel
jarvis.handle('rows', 'click keydown', async (e) => {
    if (e.type === 'keydown' && e.key !== 'Enter') {
        return
    }
    if (e.target.closest('button')) {
        return      // the row's own buttons have their own handlers
    }
    const row = jarvis.rowData(e.currentTarget)
    if (!row) {
        return
    }
    const answer = await jarvis.fetch(api.get, { id: row.id })
    if (answer) {
        say('')
        openPanel(answer)
    }
})

jarvis.handle('rowDelete', 'click', (e) => {
    const row = jarvis.rowData(e.currentTarget)
    if (row) {
        deleteRecord(row.id, row.name)
    }
})

jarvis.handle('newRecord', 'click', async () => {
    say('')
    const answer = await jarvis.fetch(api.newRecord, {})
    if (answer) {
        openPanel(answer)
        document.getElementById('code').focus()
    }
})

jarvis.handle('saveRecord', 'click', async () => {
    if (record === null) {
        return
    }
    clearFieldErrors(form)
    const { privConfig, withinAccessScope, ...changes } = jarvis.deepcopy(record)
    const saved = await jarvis.fetch({ ...api.save, onMessage: (m) => say(m) }, changes)
    if (saved) {
        openPanel(saved)
        await loadList()
    }
})

jarvis.handle('deleteRecord', 'click', () => {
    if (record !== null) {
        deleteRecord(record.id, record.name)
    }
})
jarvis.handle('closePanel', 'click', closePanel)

// The table is bound to an empty list at once: its row template is out of the page (nothing to click) until the first
// page of records arrives
jarvis.control('recordTable', { rows: [] }, lookups)

const start = async () => {
    await jarvis.fetch(api.role, { role: document.getElementById('role').value })
    await loadList()
}

start()
