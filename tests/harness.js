// Test harness: loaded by tests/harness.html as a native ES module. It exposes the library as
// window.jarvis and gives the specs a few helpers on window.harness. Never shipped.
import * as jarvis from '../src/jarvisui.js'
import './fixtures/test-components.js'

window.jarvis = jarvis

const calls = {
    error: [],
    confirm: [],
    logout: [],
    fieldErrors: [],
    inProgress: 0,
    completed: 0,
    callbacks: [],
    fetchInits: [],
}

const harness = {
    calls,
    confirmAnswer: true,

    // Puts the fixture template <template id="…"> into #fixture and returns #fixture
    mount(id) {
        const template = document.getElementById(id)
        const host = document.getElementById('fixture')
        host.replaceChildren(template.content.cloneNode(true))
        return host
    },

    // Registers recording handlers; withFieldErrors also registers the field error handler
    register(withFieldErrors = false) {
        jarvis.registerErrorHandler(
            (message, errorCode) => { calls.error.push([message, errorCode]) },
            async (message, title) => { calls.confirm.push([message, title]); return harness.confirmAnswer },
            async (message) => { calls.logout.push(message) },
            withFieldErrors ? (fieldErrors, code) => { calls.fieldErrors.push([fieldErrors, code]) } : undefined,
        )
        jarvis.registerInProgressAndCompleted(
            () => { calls.inProgress += 1 },
            () => { calls.completed += 1 }
        )
    },

    // Records the init of every fetch the page makes (credentials, headers)
    spyFetch() {
        const original = globalThis.fetch
        globalThis.fetch = (url, init) => {
            calls.fetchInits.push({ url: String(url), credentials: init && init.credentials })
            return original(url, init)
        }
    },

    // A recording callback for data-jarvis-callback
    callback(element) {
        calls.callbacks.push({
            isElement: element instanceof Element,
            tag: element && element.tagName ? element.tagName.toLowerCase() : null,
            jarvis: element && element.getAttribute ? element.getAttribute('data-jarvis') : null,
        })
    },
}

window.harness = harness
harness.register()
