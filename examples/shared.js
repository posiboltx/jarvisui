// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Helpers shared by the examples: a fake server on setTransport, a status line, a confirm dialog and
// field-error marks. Nothing here is part of the library; copy what you need.
import * as jarvis from '../src/jarvisui.js'

/* ------------------------------------------------------------------------------------------
 * The fake server
 * ---------------------------------------------------------------------------------------- */

// The default envelope that apiResponseAdapter reads
export const envelope = (fields) => ({
    httpHeaders: null, httpStatusCode: 200, message: null, data: null, otherParams: null, errorCode: null, ...fields,
})

export const copy = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))

// A failed request, as a real one would reject: status and JSON body
export const failure = (status, message, fieldErrors = null, code = 'error') => ({
    status, responseJSON: envelope({ httpStatusCode: status, message, errorCode: code, otherParams: fieldErrors }),
})

// "Are you sure?": the first call is answered 201; the resent call carries confirm: true
export const askFirst = (data, message, title) =>
    data.confirm ? null : envelope({ httpStatusCode: 201, message, title })

/**
 * Answers every fetch with routes[command.url](data) after a short delay, like a network would.
 * A route returns an envelope or throws failure(...). The data is a copy, as a server would receive it.
 */
export const fakeServer = (routes, latencyMs = 150) => {
    jarvis.setTransport(async ({ command, data }) => {
        const route = routes[command.url]
        await jarvis.sleep(typeof latencyMs === 'function' ? latencyMs(command.url) : latencyMs)
        if (!route) {
            throw { status: 404 }
        }
        return copy(await route(copy(data) ?? {}))
    })
}

/* ------------------------------------------------------------------------------------------
 * The page side
 * ---------------------------------------------------------------------------------------- */

// The status line: role="status" so screen readers announce it
export const statusLine = (element) => (text, isError = false) => {
    element.textContent = text ?? ''
    element.classList.toggle('error', isError)
}

// A confirm handler for registerErrorHandler on a <dialog> with a title, a message and yes/no buttons. The questions are
// asked one at a time: a question asked while the dialog is open waits for the answer to the one before, and each
// answer goes to its own question. (The library itself also asks one at a time; this keeps the dialog safe for other
// callers too.)
export const dialogConfirm = (dialog) => {
    let queue = Promise.resolve()
    const ask = (message, title) => new Promise((resolve) => {
        dialog.querySelector('[data-role="title"]').textContent = title || 'Please confirm'
        dialog.querySelector('[data-role="message"]').textContent = message
        const yes = dialog.querySelector('[data-role="yes"]')
        const no = dialog.querySelector('[data-role="no"]')
        const close = (answer) => {
            yes.removeEventListener('click', onYes)
            no.removeEventListener('click', onNo)
            dialog.removeEventListener('cancel', onNo)
            dialog.close()
            resolve(answer)
        }
        const onYes = () => close(true)
        const onNo = (e) => { e.preventDefault(); close(false) }
        yes.addEventListener('click', onYes)
        no.addEventListener('click', onNo)
        dialog.addEventListener('cancel', onNo)
        dialog.showModal()
        no.focus()
    })
    return (message, title) => {
        const answer = queue.then(() => ask(message, title))
        queue = answer.then(() => undefined, () => undefined)
        return answer
    }
}

export const clearFieldErrors = (scope = document) => {
    for (const el of scope.querySelectorAll('.is-invalid')) {
        el.classList.remove('is-invalid')
        el.removeAttribute('aria-invalid')
        el.removeAttribute('aria-describedby')
    }
    for (const el of scope.querySelectorAll('.field-error')) {
        el.remove()
    }
}

// Marks the fields named by a field-error map ({ 'customer.name': 'Choose a customer' }) inside form
export const markFieldErrors = (form, fieldErrors) => {
    clearFieldErrors(form)
    let first = null
    for (const [field, text] of Object.entries(fieldErrors)) {
        const input = form.querySelector(`[data-jarvis="${CSS.escape(field)}"]`)
        if (!input) {
            continue
        }
        input.classList.add('is-invalid')
        input.setAttribute('aria-invalid', 'true')
        const note = document.createElement('div')
        note.className = 'field-error'
        note.id = `error-${field.replace(/\W/g, '-')}`
        note.textContent = text
        input.setAttribute('aria-describedby', note.id)
        input.after(note)
        first ??= input
    }
    first?.focus()
}

// Shows again every element that a field-permission configuration hid (see docs/api.md, Field permissions)
export const showPermissionTargets = (scope = document) => {
    for (const el of scope.querySelectorAll('[data-jarvis-display]')) {
        el.style.display = ''
    }
}
