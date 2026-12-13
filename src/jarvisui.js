// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Posibolt
'use strict';

/*
 * JarvisUI: two-way data binding between plain JavaScript objects and HTML marked up with
 * data-jarvis attributes, delegated event handling, and a small client for JSON commands sent to a
 * server. Plain ES module, no runtime dependencies, no build step.
 *
 * - control(name, data, options) binds an object (or an array) to the element marked
 *   data-jarvis="name" and to the elements inside it; with data-jarvis-bd the binding is two-way.
 * - handle(name, event, handler) attaches a delegated listener to elements marked data-jarvis="name",
 *   including elements added later.
 * - fetch(command, data) / multipart(...) / downloadFile(...) send commands to the server and read the
 *   answer through a response adapter (setResponseAdapter; apiResponseAdapter is the default).
 *
 * Text bound to a div or td is HTML-escaped before line breaks become <br>, and every value placed
 * into a CSS selector goes through CSS.escape.
 */

const get = 'GET';
const post = 'POST';

let server = undefined;
let serverContext = undefined;
let errorHandlerFunction = undefined;
let confirmHandlerFunction = undefined;
let inProgressFunction = undefined;
let completedFunction = undefined;
let logoutHandlerFunction = undefined;
let fieldErrorHandlerFunction = undefined;
// Pluggable transport. When set, every fetch / multipart goes through it instead of the HTTP call,
// and every downloadFile offers itself to downloadFunction first. Lets a host without a server
// answer the same commands locally. The transport must resolve with the same body the server would
// return (an envelope the response adapter reads, or plain data), or reject with
// {status, responseJSON}.
let transportFunction = undefined;
let downloadFunction = undefined;
const setTransport = (fn) => { transportFunction = fn; };
const setDownloadHandler = (fn) => { downloadFunction = fn; };

/* ---------------------------------------------------------------------------------------------
 * User-facing messages. Every text the library shows or passes to a handler on its own account
 * comes from here; setMessages replaces any of them.
 * ------------------------------------------------------------------------------------------- */

const defaultMessages = Object.freeze({
    // HTTP 413 from the server
    fileTooLarge: 'The file is too large',
    // HTTP 504 from the server, for fetch, multipart and downloadFile
    requestTimedOut: 'Request timed out',
    // A failed request with no readable error body (network failure, non-JSON error page)
    internalServerError: 'Internal Server Error',
    // downloadFile: a failed download with no readable error body, given to the error handler
    downloadError: 'Download Error',
    // downloadFile: a failed download when no error handler is registered (shown with alert)
    downloadErrorAlert: 'Error in download',
    // awaitPendingActivity: the wait timed out
    pendingActivityTimeout: 'An earlier operation on this screen has not finished yet. ' +
        'Please complete it and try again.',
    // sanitizeCustomElements: the name given when a select-input value matches no option
    allOption: 'All',
    // Matrix tables: the tooltip of a cell that has no data
    matrixCellUnavailable: 'Not available',
});

const messages = { ...defaultMessages };

/**
 * Replaces some or all of the user-facing messages. Keys not given keep their current text;
 * setMessages(null) restores every default.
 */
const setMessages = (partial) => {
    if (partial === null || partial === undefined) {
        Object.assign(messages, defaultMessages);
        return;
    }
    for (const key of Object.keys(partial)) {
        if (typeof partial[key] === 'string') {
            messages[key] = partial[key];
        }
    }
};

/* ---------------------------------------------------------------------------------------------
 * Response adapter: how a server answer is read.
 *
 * read(body, context) returns null when the body is not an envelope (it is then plain data and is
 * returned to the caller as is), or
 *     { kind, message, code, data, fieldErrors, title, raw }
 * where kind is one of
 *     'ok'           success; data is returned, a non-null message is shown as information
 *     'confirm'      the server asks the user to confirm; on yes the command is sent again
 *     'accepted'     the whole envelope (raw) is returned to the caller
 *     'unauthorized' the logout handler is called
 *     'error'        the command's onError, or the registered handlers, get the failure
 * context is { ok: true } for a 2xx answer and { ok: false, status } for the body of a failed one.
 *
 * confirmUrl(url) gives the address to send to after the user confirms, for a list body or a
 * multipart command; confirmData(data) gives the body to send for an object body.
 * ------------------------------------------------------------------------------------------- */

const apiEnvelopeKind = (status) => {
    if (status === 200) return 'ok';
    if (status === 201) return 'confirm';
    if (status === 202) return 'accepted';
    if (status === 403) return 'unauthorized';
    return 'error';
};

const readApiEnvelope = (body, kind) => ({
    kind,
    message: body.message,
    code: body.errorCode,
    data: body.data,
    fieldErrors: body.otherParams,
    title: body.title,
    raw: body,
});

/**
 * The default adapter. It reads the envelope
 *     { httpHeaders, httpStatusCode, message, data, otherParams, errorCode, title? }
 * by its httpStatusCode: 200 ok, 201 confirm, 202 accepted, 403 unauthorized, anything else error.
 * A 2xx body is an envelope only when it has the first five fields. The body of a failed request is
 * read as an envelope whenever it is present: 403 is unauthorized, everything else an error.
 */
const apiResponseAdapter = Object.freeze({
    read(body, context) {
        if (body === null || body === undefined) {
            return null;
        }
        if (context !== undefined && context !== null && context.ok === false) {
            return readApiEnvelope(body, body.httpStatusCode === 403 ? 'unauthorized' : 'error');
        }
        if (typeof body !== 'object') {
            return null;
        }
        if (body.hasOwnProperty('httpHeaders') && body.hasOwnProperty('httpStatusCode') &&
            body.hasOwnProperty('message') && body.hasOwnProperty('data') &&
            body.hasOwnProperty('otherParams')) {
            return readApiEnvelope(body, apiEnvelopeKind(body.httpStatusCode));
        }
        return null;
    },
    confirmUrl(url) {
        const separator = String(url).includes('?') ? '&' : '?';
        return url + separator + 'confirm=true';
    },
    confirmData(data) {
        const copy = deepcopy(data);
        copy.confirm = true;
        return copy;
    },
});

let responseAdapter = apiResponseAdapter;

/**
 * Sets how server answers are read. adapter.read is required; confirmUrl and confirmData are
 * optional and fall back to those of apiResponseAdapter. setResponseAdapter(null) restores the default.
 */
const setResponseAdapter = (adapter) => {
    if (adapter === null || adapter === undefined) {
        responseAdapter = apiResponseAdapter;
        return;
    }
    if (typeof adapter.read !== 'function') {
        throw new TypeError('setResponseAdapter: adapter.read must be a function');
    }
    responseAdapter = {
        read: adapter.read.bind(adapter),
        confirmUrl: typeof adapter.confirmUrl === 'function'
            ? adapter.confirmUrl.bind(adapter) : apiResponseAdapter.confirmUrl,
        confirmData: typeof adapter.confirmData === 'function'
            ? adapter.confirmData.bind(adapter) : apiResponseAdapter.confirmData,
    };
};

const hasFieldErrors = (fieldErrors) =>
    fieldErrors !== null && fieldErrors !== undefined && typeof fieldErrors === 'object' &&
    Object.keys(fieldErrors).length > 0;

let frozen = false

const customComponents = new Map();
const customEvents = new Map();
const customBidiElements = new Map();

const proxies = new WeakMap();
const buddies = new WeakMap();

let doDebug = false;

const startDebug = () => {
    doDebug = true;
};

const stopDebug = () => {
    doDebug = false;
};

const debugLog = (message) => {
    if (doDebug) {
        console.log(message);
    }
};

/* ---------------------------------------------------------------------------------------------
 * DOM helpers
 * ------------------------------------------------------------------------------------------- */

// Element data store: WeakMap<Element, Map<string, unknown>>
const elementData = new WeakMap();

const camelKey = (key) => String(key).replace(/-([a-z])/g, (m, c) => c.toUpperCase());

const attributeName = (key) => 'data-' + key.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());

const convertDataAttribute = (value) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    if (value === 'null') return null;
    if (value === +value + '') return +value;
    if (/^(?:\{[\w\W]*\}|\[[\w\W]*\])$/.test(value)) {
        try {
            return JSON.parse(value);
        } catch (e) {
            return value;
        }
    }
    return value;
};

const storeOf = (el, create) => {
    let store = elementData.get(el);
    if (store === undefined && create) {
        store = new Map();
        elementData.set(el, store);
    }
    return store;
};

const setData = (el, key, value) => {
    if (!el) {
        return;
    }
    storeOf(el, true).set(camelKey(key), value);
};

const getData = (el, key) => {
    if (!el) {
        return undefined;
    }
    const k = camelKey(key);
    const store = storeOf(el, false);
    if (store !== undefined && store.has(k)) {
        return store.get(k);
    }
    if (typeof el.getAttribute === 'function') {
        const attr = attributeName(k);
        if (el.hasAttribute(attr)) {
            const converted = convertDataAttribute(el.getAttribute(attr));
            storeOf(el, true).set(k, converted);
            return converted;
        }
    }
    return undefined;
};

// Sets a key on the element and on every element inside it
const setDataDeep = (el, key, value) => {
    setData(el, key, value);
    for (const child of el.querySelectorAll('*')) {
        setData(child, key, value);
    }
};

const setDataOnDescendants = (el, key, value) => {
    for (const child of el.querySelectorAll('*')) {
        setData(child, key, value);
    }
};

/**
 * data(element, key) reads, data(element, key, value) writes, data(element) returns every stored
 * value plus the element's data-* attributes (converted: 'true', 'false', 'null', numbers and JSON
 * objects or arrays become values of their type). Keys starting with '__' are internal and are not
 * returned by data(element).
 */
const dataAccess = (element, key, value) => {
    if (!element) {
        return undefined;
    }
    if (key === undefined) {
        const all = {};
        if (element.dataset) {
            for (const name of Object.keys(element.dataset)) {
                all[name] = convertDataAttribute(element.dataset[name]);
            }
        }
        const store = storeOf(element, false);
        if (store !== undefined) {
            for (const [k, v] of store) {
                if (!k.startsWith('__')) {
                    all[k] = v;
                }
            }
        }
        return all;
    }
    if (value === undefined) {
        return getData(element, key);
    }
    setData(element, key, value);
    return element;
};

const rowData = (element) => getData(element, 'dataJarvis');

const rowIndex = (element) => getData(element, 'dataJarvisIndex');

const jarvisSelector = (name) => `[data-jarvis="${CSS.escape(String(name))}"]`;

const hideElement = (el) => {
    if (!el) {
        return;
    }
    if (el.style.display !== 'none') {
        setData(el, '__display', el.style.display);
    }
    el.style.display = 'none';
};

const showElement = (el) => {
    if (!el) {
        return;
    }
    const previous = getData(el, '__display');
    el.style.display = (previous !== undefined && previous !== 'none') ? previous : '';
};

const setValue = (el, value) => {
    el.value = value ?? '';
};

const siblingsOf = (el, tag) => {
    if (!el.parentElement) {
        return [];
    }
    return Array.from(el.parentElement.children)
        .filter(s => s !== el && (tag === undefined || s.tagName.toLowerCase() === tag));
};

const childRows = (tbody) => tbody ? Array.from(tbody.querySelectorAll(':scope > tr')) : [];

const firstTbody = (table) => table.querySelector(':scope > tbody');

// One change listener per element, kept in the data store: the old one goes before a new one is added
const setChange = (el, fn) => {
    const previous = getData(el, '__change');
    if (previous) {
        el.removeEventListener('change', previous);
    }
    setData(el, '__change', fn);
    el.addEventListener('change', fn);
};

const parseHtmlElement = (html) => {
    const template = document.createElement('template');
    // The row template's own outerHTML, read back from the page by bindTable; no data in it
    template.innerHTML = html;
    return template.content.firstElementChild;
};

const escapeHtml = (text) => String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// A node is appended as a node; any other value is HTML-escaped, then line breaks become <br>
const setEscapedContent = (el, value, lineBreaks) => {
    if (value instanceof Node) {
        el.replaceChildren(value);
        return;
    }
    if (value === null || value === undefined || value === false) {
        el.replaceChildren();
        return;
    }
    let html = escapeHtml(value);
    if (lineBreaks) {
        html = html.replace(/\n/g, '<br>');
    }
    el.innerHTML = html;  // html-escaped: escapeHtml
};

// First match in document order of a selector over one or several roots
const findFirst = (roots, selector) => {
    let found = null;
    for (const root of roots) {
        const candidate = root.querySelector(selector);
        if (candidate === null) {
            continue;
        }
        if (found === null || (found.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_PRECEDING)) {
            found = candidate;
        }
    }
    return found;
};

/* ---------------------------------------------------------------------------------------------
 * Delegated events
 * ------------------------------------------------------------------------------------------- */

// Map<container, Map<event + '\u0000' + selector, {type, listener, capture}>>
const listenerRegistry = new Map();

const nativeEventName = (name) => {
    if (name === 'focus') return 'focusin';
    if (name === 'blur') return 'focusout';
    return name;
};

const splitEvents = (events) => String(events).split(/\s+/).filter(e => e.length > 0);

const resolveContainers = (container) => {
    if (container === undefined || container === null) {
        return [document];
    }
    if (typeof container === 'string') {
        return Array.from(document.querySelectorAll(container));
    }
    if (container === document || container === window || container instanceof Element) {
        return [container];
    }
    if (container instanceof NodeList || container instanceof HTMLCollection || Array.isArray(container)) {
        return Array.from(container);
    }
    return [];
};

// The event a delegated handler receives: the browser event, with currentTarget set to the element
// that matched the selector, originalEvent to the browser event and delegateTarget to the container
const eventView = (event, matched, container) => new Proxy(event, {
    get: (target, key) => {
        if (key === 'currentTarget') return matched;
        if (key === 'originalEvent') return target;
        if (key === 'delegateTarget') return container;
        if (key === 'isDefaultPrevented') return () => target.defaultPrevented;
        const v = Reflect.get(target, key, target);
        return (typeof v === 'function') ? v.bind(target) : v;
    }
});

const delegateOff = (container, events, selector) => {
    for (const element of resolveContainers(container)) {
        const registered = listenerRegistry.get(element);
        if (registered === undefined) {
            continue;
        }
        for (const name of splitEvents(events)) {
            const type = nativeEventName(name);
            const key = type + '\u0000' + selector;
            const entry = registered.get(key);
            if (entry !== undefined) {
                element.removeEventListener(entry.type, entry.listener, entry.capture);
                registered.delete(key);
            }
        }
        if (registered.size === 0) {
            listenerRegistry.delete(element);
        }
    }
};

const delegateOn = (container, events, selector, handler) => {
    for (const element of resolveContainers(container)) {
        let registered = listenerRegistry.get(element);
        if (registered === undefined) {
            registered = new Map();
            listenerRegistry.set(element, registered);
        }
        for (const name of splitEvents(events)) {
            const type = nativeEventName(name);
            const hover = (type === 'mouseenter' || type === 'mouseleave');
            const listener = (e) => {
                let matched = null;
                if (hover) {
                    matched = (e.target instanceof Element && e.target.matches(selector)) ? e.target : null;
                } else {
                    const start = (e.target instanceof Element) ? e.target : (e.target && e.target.parentElement);
                    matched = start ? start.closest(selector) : null;
                }
                if (matched === null || matched === element) {
                    return;
                }
                if (element !== document && element !== window && !element.contains(matched)) {
                    return;
                }
                // Clicks on disabled elements and with a non-primary mouse button are not delegated
                if (e.type === 'click' && (matched.disabled === true || e.button >= 1)) {
                    return;
                }
                const result = handler(eventView(e, matched, element));
                if (result === false) {
                    e.preventDefault();
                    e.stopPropagation();
                }
            };
            const key = type + '\u0000' + selector;
            const previous = registered.get(key);
            if (previous !== undefined) {
                element.removeEventListener(previous.type, previous.listener, previous.capture);
            }
            registered.set(key, { type, listener, capture: hover });
            element.addEventListener(type, listener, hover);
        }
    }
};

/* ------------------------------------------------------------------------------------------- */

let inProgressCount = 0
let inProgressTimer = null

const deepcopy = function(obj) {
    if (obj === null)
        return obj;
    return JSON.parse(JSON.stringify(obj));
};

const copyObject = (source, target) => {
    Object.keys(source).forEach(key => {
        if (source[key] instanceof Object)
            copyObject(source[key], target[key])
        else
            target[key] = source[key]
    })
}

const showInProgress = function () {
    if (inProgressCount === 0) {
        if (inProgressFunction !== null && inProgressFunction !== undefined) {
            inProgressTimer = setTimeout(inProgressFunction, 250);
        }
    }
    inProgressCount += 1;
};

const removeInProgress = function (timer) {
    inProgressCount -= 1;
    if (inProgressCount === 0) {
        if (inProgressTimer !== 0) {
            clearTimeout(inProgressTimer);
        }
        if (completedFunction !== null && completedFunction !== undefined) {
            completedFunction();
        }
    }
};

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

const waitServerInProgress = async () => {
    let count = 1
    while (inProgressCount > 0) {
        console.log('waitServerInProgress: sleepCount = ' + count++);
        await new Promise(r => setTimeout(r, 100));
    }
};

/*
 * Pending request registry.
 *
 * Every server round trip gets an id here while it is in flight, and keeps it until
 * the response has been handled. awaitPendingActivity() lets an action such as a Save button
 * wait for the requests that were already on their way when it was triggered -
 * typically the update fired by the focusout of the field the user was editing,
 * which the browser dispatches before the click on the button.
 */
let activitySeq = 0;
const pendingActivities = new Set();
let lastFailedActivityId = 0;

const beginActivity = () => {
    const id = ++activitySeq;
    pendingActivities.add(id);
    return id;
};

const endActivity = (id) => {
    pendingActivities.delete(id);
};

const failActivity = (id) => {
    if (id > lastFailedActivityId) {
        lastFailedActivityId = id;
    }
};

/**
 * Waits for the requests that were already in flight when this was called.
 * Requests started afterwards (by the caller itself) are not waited for.
 *
 * @returns true when everything it waited for came back without an error,
 *          false when one of them failed or the wait timed out. A failing request
 *          has already reported its own error to the user, so on false the caller
 *          should simply abort.
 */
const awaitPendingActivity = async (timeoutMs = 30000) => {
    // Snapshot synchronously - the caller's own handler is not in the set yet
    const watched = Array.from(pendingActivities);
    if (watched.length === 0) {
        return true;
    }
    const oldest = Math.min(...watched);
    const deadline = Date.now() + timeoutMs;

    while (watched.some(id => pendingActivities.has(id))) {
        if (Date.now() > deadline) {
            console.warn('awaitPendingActivity: timed out waiting for activities ' +
                watched.filter(id => pendingActivities.has(id)).join(', '));
            if (Boolean(errorHandlerFunction)) {
                errorHandlerFunction(messages.pendingActivityTimeout, -3);
            }
            return false;
        }
        await sleep(50);
    }

    // Ids are monotonic, so any failure at or after the oldest watched id
    // belongs to the work we were waiting for
    return lastFailedActivityId < oldest;
};

const registerCustomComponent = (tag, componentClass, options) => {
    customComponents.set(tag, componentClass);
    customElements.define(tag, componentClass, options);
};

/**
 * Just a shortcut to stringify as it may be called multiple times for
 * debugging
 */
const str = (data) => {
    return JSON.stringify(data);
};

const makeObservable = (masterData, data) => {
    if (Array.isArray(data)) {
        data.jarvisPush = function (value) {
            tableInsertRow(this, value);
        };
        data.jarvisSplice = function (index, count, value) {
            if (value === undefined) {
                if (count === undefined)
                    count = 1;
                tableRemoveRow(this, index, count);
            } else {
                tableInsertRow(this, value, index);
            }
        };
    }

    for (const prop in masterData) {
        if (masterData[prop] === data) {
            masterData[prop] = observable(data);
            return masterData[prop];
        }
    }

    return data;
};

const getCallbackFunction = (element, masterData) => {
    // First check if there is an element
    if (!element) {
        console.log('element length is 0');
        return undefined;
    }
    // If the element has a callback, remember it. We will use it while laying out all the
    // child elements
    let callback = undefined;
    if (element.hasAttribute('data-jarvis-callback')) {
        if (masterData['optionalData'] !== undefined) {
            callback = masterData['optionalData'][element.getAttribute('data-jarvis-callback')];
        }
    }

    return callback;
};

const doCallback = (target, masterData) => {
    const callback = getCallbackFunction(target, masterData);
    if (callback !== undefined) {
        callback(target);
    }
};

/**
 * Bind an array to a DOM element. We handle it by repeating the element display, once for each element of the array
 */
const bindArray = (element, masterData, data) => {
    let eType = element.tagName.toLowerCase();

    if (eType === 'tr') {
        bindTable(element, masterData, data);
    } else if (eType === 'div') {
        bindDiv(element, masterData, data);
    }

    handlePrivConfig(data['privConfig']);
};

const dynamicTableInputValidator = (e) => {
    const targetElement = e.currentTarget;
    const inputVal = targetElement.value;
    const origVal = getData(targetElement, 'origVal');
    const inputType = getData(targetElement, 'dataType');
    if (inputType === 'integer') {
        if (isNaN(inputVal) || (inputVal.includes("."))) {
            setValue(targetElement, origVal);
        } else {
            setData(targetElement, 'origVal', inputVal);
        }
    } else if (inputType === 'number') {
        if (isNaN(inputVal)) {
            setValue(targetElement, origVal);
        } else {
            setData(targetElement, 'origVal', inputVal);
        }
    }

    const dataElement = getData(targetElement, 'dataJarvis');
    dataElement.v = inputVal;
};

const bindDynamicTable = (element, masterData, data) => {
    if (element.tagName.toLowerCase() !== 'table') {
        return;
    }

    // The data should have a type attribute of jarvisMatrix or jarvisDynamicArray
    const typeAttribute = data['type'];
    if (!Boolean(typeAttribute)) {
        return;
    }

    if (typeAttribute === 'jarvisMatrix') {
        bindMatrix(element, masterData, data);
    }
};

const getMatrixElement = (value, elementArray) => {
    for (const element of elementArray) {
        if (element['value'] === value) {
            return element;
        }
    }

    return null;
};

const getMatrixDataValue = (data, row, col) => {
    for (const dataElement of data) {
        if ((dataElement.r === row.value) && (dataElement.c === col.value)) {
            return dataElement;
        }
    }

    return null;
};

const bindMatrix = (element, masterData, data) => {
    const rowAttribute = 'r';
    const colAttribute = 'c';

    const dataArray = data['data'];
    if (!Boolean(dataArray)) {
        return;
    }

    // Record the column types, if they are specified
    const rowElements = data['rowElements'];
    const colElements = data['colElements'];

    if ((!Boolean(rowAttribute)) || (!Boolean(colAttribute)) || (!Boolean(dataArray))) {
        return;
    }

    // Now go ahead and process the array data
    const rowArray = [];
    const colArray = [];
    for (const val of dataArray) {
        const valElement = val['v'];
        if ((val[rowAttribute] === undefined) || (val[colAttribute] === undefined) || (valElement === undefined)) {
            continue;
        }

        const rowElement = getMatrixElement(val[rowAttribute], rowElements);
        const colElement = getMatrixElement(val[colAttribute], colElements);

        if (!rowArray.includes(rowElement)) {
            rowArray.push(rowElement);
        }

        if (!colArray.includes(colElement)) {
            colArray.push(colElement);
        }
    }

    // If the element has a callback, remember it. We will use it while laying out all the
    // child elements
    const callback = getCallbackFunction(element, masterData);

    // First add a header row for the table
    element.replaceChildren();
    const headerHtml = document.createElement('thead');
    const headerRow = document.createElement('tr');
    headerRow.append(document.createElement('th'));
    for (const colElement of colArray) {
        const th = document.createElement('th');
        th.textContent = colElement.name ?? '';
        headerRow.append(th);
    }
    headerHtml.append(headerRow);
    element.append(headerHtml);
    const tableBody = document.createElement('tbody');
    element.append(tableBody);

    // If the element has an attribute named data-jarvis-ro (read only) then we do not display
    // input boxes - just text
    let readOnly = false;
    if (element.hasAttribute('data-jarvis-ro')) {
        readOnly = true;
    }

    for (const rowElement of rowArray) {
        const tableRow = document.createElement('tr');
        const rowName = document.createElement('td');
        rowName.textContent = rowElement.name ?? '';
        tableRow.append(rowName);
        for (const colElement of colArray) {
            const tableCell = document.createElement('td');
            const dataJarvis = getMatrixDataValue(data.data, rowElement, colElement);
            if (dataJarvis !== null) {
                const val = dataJarvis.v;
                if (readOnly) {
                    tableCell.append(document.createTextNode(val ?? ''));
                    tableCell.setAttribute('align', 'center');
                } else {
                    // type and value set as properties, never written into markup
                    const inputWithVal = document.createElement('input');
                    if (colElement.type === 'date') {
                        inputWithVal.type = 'date';
                    } else if (colElement.type === 'number') {
                        inputWithVal.type = 'number';
                    }
                    inputWithVal.value = val ?? '';
                    tableCell.append(inputWithVal);
                    // Call back for table cell
                    if (callback !== undefined) {
                        callback(tableCell);
                    }
                    setData(inputWithVal, 'origVal', val);
                    setData(inputWithVal, 'dataType', colElement.type);
                    setData(inputWithVal, 'dataJarvis', dataJarvis);
                    inputWithVal.addEventListener('change', dynamicTableInputValidator);
                }
            } else {
                // missing element, just add a blank cell
                const divcell = document.createElement('div');
                divcell.classList.add('inactive-variant-cell');
                const tooltipAttributes = {
                    'title': messages.matrixCellUnavailable,
                    'data-bs-toggle': 'tooltip',
                    'data-bs-placement': 'top'
                };
                for (const [name, value] of Object.entries(tooltipAttributes)) {
                    divcell.setAttribute(name, value);
                }
                tableCell.append(divcell);
                tableCell.setAttribute('align', 'center');

                // init Bootstrap tooltip on this element
                if (typeof bootstrap !== 'undefined' && bootstrap.Tooltip) {
                    new bootstrap.Tooltip(divcell);
                }
            }
            tableRow.append(tableCell);
        }

        tableBody.append(tableRow);
        if (callback !== undefined) {
            callback(tableRow);
        }
    }
};

const bindTable = (element, masterData, data) => {
    // If the element has a callback, remember it. We will use it while laying out all the
    // child elements
    const callback = getCallbackFunction(element, masterData);
    let arrayData = data;

    const tableElement = element.closest('table');
    if (element.hasAttribute('data-jarvis-bd') || (masterData.biDirectional)) {
        arrayData = makeObservable(masterData.data, data);
        setData(tableElement, 'masterData', masterData);
        setData(tableElement, 'data', data);
        buddies.set(arrayData, tableElement);
        masterData.biDirectional = true;
    }

    // First store the original tr element for use in refresh etc.
    setData(tableElement, 'trElement', element.outerHTML);
    let index = 0;
    for (const dataRow of data) {
        // If our array target is a table, we expect to clone table rows
        const ec = element.cloneNode(true);
        for (const td of ec.querySelectorAll('td')) {
            setData(td, 'dataJarvis', dataRow);
            setData(td, 'optionalData', masterData.optionalData);
        }
        setData(ec, 'dataJarvis', dataRow);
        setData(ec, 'dataJarvisIndex', index);
        setDataOnDescendants(ec, 'dataJarvis', dataRow);
        setDataOnDescendants(ec, 'dataJarvisIndex', index);
        element.before(ec);
        bind(ec, masterData, dataRow, '', index);
        if (dataRow.privConfig !== null) {
            handlePrivConfig(data.privConfig, dataRow.withinAccessScope, ec);
        }
        index += 1;

        if (callback !== undefined) {
            callback(ec);
        }
    }

    element.remove();
};

const bindDiv = (element, masterData, data) => {
    // Whatever is the div element, just repeate it, binding it with each row of the table
    let index = 0;
    const callback = getCallbackFunction(element, masterData);
    let arrayData = data;

    if (element.hasAttribute('data-jarvis-bd') || (masterData.biDirectional)) {
        arrayData = makeObservable(masterData.data, data);
        setData(element, 'masterData', masterData);
        setData(element, 'data', data);
        buddies.set(arrayData, element);
        masterData.biDirectional = true;
    }

    for (const dataRow of data) {
        const ec = element.cloneNode(true);
        ec.removeAttribute('id');
        setData(ec, 'dataJarvis', dataRow);
        setDataOnDescendants(ec, 'dataJarvis', dataRow);
        element.before(ec);
        if (callback !== undefined) {
            callback(ec);
        }
        bind(ec, masterData, dataRow, '', index);
        index += 1;
    }

    hideElement(element);
};

const bindSelect = (element, masterData, data, prop) => {
    const eType = element.tagName.toLowerCase();
    if (eType !== 'select') {
        return;
    }

    const dataJarvisOptions = element.getAttribute('data-jarvis-options');
    const optionValue = element.getAttribute('data-jarvis-value');
    const optionName = element.getAttribute('data-jarvis-name');
    const selectedValueName = element.getAttribute('data-jarvis');

    // If there is no selectOptions in optionalData, then try the same property
    // name in the data record itself
    let selectOptions = undefined;
    if (Boolean(masterData.optionalData)) {
        selectOptions = masterData.optionalData[dataJarvisOptions];
    }

    if (selectOptions === undefined) {
        // As of now the only case where optional Data does not contain the select options
        // is a select element in a table row. The data row can be obtained from the td
        // parent of this select element
        const tdParent = element.closest('td');
        if (!Boolean(tdParent)) {
            return;
        }

        const tdData = getData(tdParent, 'dataJarvis');
        if (!Boolean(tdData)) {
            return;
        }
        selectOptions = tdData[dataJarvisOptions];
    }

    if (!Boolean(selectOptions)) {
        return;
    }

    if (!Array.isArray(selectOptions)) {
        return;
    }

    if (element.hasAttribute('data-jarvis-bd')) {
        setData(element, 'masterData', masterData);
        setData(element, 'data', data);
        setData(element, 'prop', prop);
        buddies.set(selectOptions, element);
        masterData.biDirectional = true;
    }

    // We are ready to start processing further. Start by removing any existing <option> elements
    // from previous renders
    for (const option of element.querySelectorAll('option')) {
        option.remove();
    }

    const callback = getCallbackFunction(element, masterData);
    for (const dataRow of selectOptions) {
        const ec = document.createElement('option');

        // We need to populate the select element now
        // We assume that the option value would be called 'id' and the text would be called 'name' in our
        // input data. But we can override it with data-jarvis-value and data-jarvis-name tags
        let value = null;
        if (dataRow.hasOwnProperty(optionValue)) {
            value = dataRow[optionValue];
        } else if (dataRow.hasOwnProperty('value')) {
            value = dataRow['value'];
        }

        let name = null;
        if (dataRow.hasOwnProperty(optionName)) {
            name = dataRow[optionName];
        } else if (dataRow.hasOwnProperty('name')) {
            name = dataRow['name'];
        }

        if (value !== undefined) {
            setValue(ec, value);
        }

        if (name !== undefined) {
            ec.textContent = name ?? '';
        }

        element.append(ec);

        if (callback !== undefined) {
            callback(ec);
        }
    }

    // Now initialize the select element
    let initialValue = undefined;
    if (typeof data === 'object') {
        const dataJarvisParts = selectedValueName.split('.');
        initialValue = data;
        for (const dataJarvisPart of dataJarvisParts) {
            if (initialValue.hasOwnProperty(dataJarvisPart)) {
                initialValue = initialValue[dataJarvisPart];
            }
        }
    } else {
        if (Boolean(data)) {
            initialValue = data;
        }
    }

    if (initialValue !== undefined) {
        setValue(element, initialValue);
    }

    // In case of select, we use data-jarvis to mark which field of the master data needs to be changed when
    // the selection changes
    setChange(element, (e) => {
        data[prop] = element.value;
    });
};

const bindRadio = (element, masterData, data, prop, nameIndex) => {
    const radioData = data;
    // The radio button needs to be repeated
    const dataJarvisOptions = element.getAttribute('data-jarvis-options');
    const radioOptions = masterData.optionalData[dataJarvisOptions];
    const dataJarvisRepeat = element.getAttribute('data-jarvis-repeat');
    const idGenerator = dataJarvisRepeat;

    if (!Boolean(dataJarvisRepeat)) {
        return;
    }

    if (!Array.isArray(radioOptions)) {
        return;
    }

    const masterElement = element.closest(jarvisSelector(dataJarvisRepeat));
    if (masterElement === null) {
        return;
    }
    let lastElement = masterElement
    const callback = getCallbackFunction(element, masterData);
    for (let index = 0; index < radioOptions.length; ++index) {
        const radioOption = radioOptions[index];
        const ec = masterElement.cloneNode(true);
        const ecRadio = ec.querySelector('[type=radio]');
        if (ecRadio !== null) {
            setValue(ecRadio, radioOption.value);
            setData(ecRadio, 'dataOption', radioOption);
            const ecRadioId = idGenerator + index + nameIndex;
            ecRadio.setAttribute('id', ecRadioId);
            const radioGroupName = ecRadio.getAttribute('name');
            ecRadio.setAttribute('name', radioGroupName + nameIndex);
            ecRadio.classList.add(`${idGenerator}`);
            setData(ecRadio, 'data', radioData);
            if (radioOption.value === radioData[prop]) {
                ecRadio.checked = true;
            }

            const ecRadioLabel = document.createElement('label');
            ecRadioLabel.setAttribute('for', ecRadioId);
            ecRadioLabel.textContent = radioOption.name ?? '';
            ecRadio.after(ecRadioLabel);
        }
        lastElement.after(ec);
        lastElement = ec;

        if (callback !== undefined) {
            callback(ecRadio);
        }
    }

    if (masterData.biDirectional) {
        let dataBuddies = buddies.get(data);
        if (dataBuddies === undefined) {
            dataBuddies = new Map();
        }

        const next = masterElement.nextElementSibling;
        const radioElement = next ? next.querySelector('[type=radio]') : null;
        if (radioElement !== null) {
            dataBuddies.set(prop, radioElement);
        }
        buddies.set(data, dataBuddies);
    }

    // One delegated handler per radio group. Several groups on a page may share the same repeat class
    // (for instance when a reusable radio-group component always uses the same one), so the selector must include the group name;
    // otherwise each bind removes the previous group's handler and only the last group bound writes
    // its value back, into its own property, for every radio on the page.
    const firstRadio = masterElement.querySelector('[type=radio]');
    const groupName = (firstRadio ? firstRadio.getAttribute('name') : undefined) + nameIndex;
    const groupSelector = `.${CSS.escape(idGenerator)}[name="${CSS.escape(groupName)}"]`;

    masterElement.remove();

    delegateOff(document, 'click', groupSelector);
    delegateOn(document, 'click', groupSelector, (event) => {
        const elem = event.currentTarget;
        const elemRadioData = getData(elem, 'data');
        elemRadioData[prop] = elem.value;
    });
};

/**
 * Bind a particular DOM entity to a data object. We use the data object and run through its properties
 * to bind to the DOM elements. `element` is one Element or, from control, every element that matched.
 */
const bind = (element, masterData, data, path, index) => {
    if (!(data instanceof Object)) {
        console.error('entered bind without an object data element ' + str(data));
        return;
    }

    const roots = Array.isArray(element) ? element : [element];
    const first = roots[0];

    for (let prop in data) {
        if (!data.hasOwnProperty(prop)) {
            continue;
        }

        let propPath = '';
        if (path.length === 0) {
            propPath = prop;
        } else {
            propPath = `${path}.${prop}`;
        }

        // Use the property name to locate an element with the same id, classname or a data-jarvisui value
        const value = data[prop];

        if ((value instanceof Object) && (!Array.isArray(value))) {
            bind(element, masterData, value, propPath, index);
            continue;
        }

        let target = first;
        if (first.tagName.toLowerCase() !== 'select') {
            target = findFirst(roots, jarvisSelector(propPath));
        }

        // If we still do not have a target, we skip this property
        if (!Boolean(target)) {
            continue;
        }

        // First the special case of 'select' field. For this, we do not need to iterate the properties
        // We can get the field and output mapping directly
        if (target.tagName.toLowerCase() === 'option') {
            continue;
        }

        if (target.tagName.toLowerCase() === 'select') {
            debugLog(`bindselect called with data ${JSON.stringify(data)}`);
            bindSelect(target, masterData, data, prop);
            continue;
        }

        if (target.tagName.toLowerCase() === 'input') {
            if (target.type === 'radio') {
                bindRadio(target, masterData, data, prop, index);
                continue;
            }
        }

        if (target.tagName.toLowerCase() === 'button') {
            if (target.hasAttribute('data-jarvis-options')) {
                const dataJarvisOptions = target.getAttribute('data-jarvis-options');
                const buttonOptions = masterData.optionalData[dataJarvisOptions];
                setData(target, 'options', buttonOptions);
            }
        }

        // If we have a target and the data element is an array, we try to clone the element for each
        // array element
        if (Array.isArray(value)) {
            bindArray(target, masterData, value);
            continue;
        }

        setData(target, 'data', data);
        setElementValue(target, value, masterData);
        setChangeHandler(target, masterData, data, prop);

        if (masterData.biDirectional) {
            let dataBuddies = buddies.get(data);
            if (dataBuddies === undefined) {
                dataBuddies = new Map();
            }

            dataBuddies.set(prop, target);
            buddies.set(data, dataBuddies);
        }

        setData(target, 'masterData', masterData);
        doCallback(target, masterData);
    }
};

/**
 * Sets the value of a DOM element to the data given
 */
const setElementValue = (target, value, masterData) => {
    let eType = target.tagName.toLowerCase();
    if ((eType === 'input') || (eType === 'textarea')) {
        if (target.hasAttribute('is') && target.getAttribute('is') === 'select-input') {
            let element = target;
            // Custom HTML element
            const dataJarvisOptions = element.getAttribute('data-jarvis-options');
            let selectOptions = undefined;
            if (Boolean(masterData.optionalData)) {
                selectOptions = masterData.optionalData[dataJarvisOptions];
            }

            if (selectOptions === undefined) {
                // As of now the only case where optional Data does not contain the select options
                // is a select element in a table row. The data row can be obtained from the td
                // parent of this select element
                const tdParent = element.closest('td');
                if (!Boolean(tdParent)) {
                    return;
                }

                const tdData = getData(tdParent, 'dataJarvis');
                selectOptions = tdData ? tdData[dataJarvisOptions] : undefined;
            }
            if (selectOptions !== undefined) {
                if (target.hasAttribute('data-jarvis-bd')) {
                    selectOptions = observable(selectOptions);
                }
                setData(element, 'options', selectOptions);
            }
        }
        if (target.type === 'checkbox') {
            if (value === true || value > 0) {
                target.checked = true;
            } else {
                target.checked = false;
            }
        } else {
            setValue(target, value);
        }
    } else if (eType === 'td') {
        setTdText(target, value);
    } else if (eType === 'label') {
        target.textContent = value ?? '';
    } else if (eType === 'div') {
        // HTML-escaped, then line breaks become <br>; undefined leaves the div as it is
        if (value !== undefined) {
            setEscapedContent(target, value, true);
        }
    } else if (eType === 'img') {
        if (value != null)
            target.setAttribute('src', 'data:image/jpeg;base64, ' + value);
        else
            target.setAttribute('src', './images/noImage.png');
    } else if (customComponents.has(eType)) {
        // Custom component
        target.render(value);
    }
};

const setTdText = (target, value) => {
    let valueSet = value;
    let lineBreaks = true;
    // Check if there is a mapper associated with this td
    const valueMapper = target.getAttribute('data-jarvis-mapper');
    if (Boolean(valueMapper)) {
        lineBreaks = false;
        // If we have a value mapper, we use its contents to set the text for the td. Otherwise, we directly
        // use the value parameter passed in to us. For that we check the data-jarvis for this td
        const tdDataJarvis = target.getAttribute('data-jarvis');
        if (Boolean(tdDataJarvis)) {
            const valueMapperContents = getData(target, 'optionalData')[valueMapper];
            // Value mapper contents ought to be an array
            if (Array.isArray(valueMapperContents)) {
                // iterate through and get the from and to fields
                for (const vmc of valueMapperContents) {
                    if (vmc['from'].toString() === value.toString()) {
                        valueSet = vmc['to'];
                        break;
                    }
                }
            }
        }
    }

    if (valueSet === false) {
        if (typeof valueSet === 'boolean') {
            valueSet = 'false';
        }
    }

    // HTML-escaped, then line breaks become <br> (not for mapped values)
    setEscapedContent(target, valueSet, lineBreaks);
};

/**
 * Set a relation between a data and a DOM element to make them buddies
 */
const setChangeHandler = (target, masterData, data, prop) => {
    // Now on the other side, make this element as a target for any change to the
    // DOM element value. But we do this only for selected element types
    // Currently wired input and select. let us see others in future
    let eType = target.tagName.toLowerCase();
    if (eType === 'input' || (eType === 'textarea')) {
        if (target.type === 'checkbox') {
            setChange(target, () => {
                data[prop] = !!target.checked;
                doCallback(target, masterData);
            });
        } else {
            setData(target, 'originalValue', data[prop]);
            setChange(target, () => {
                if (target.hasAttribute('is')) {
                    // Custom HTML element
                    const typed = target.value;
                    const options = getData(target, 'options') || [];
                    const match = options.find(o => o.name === typed);
                    if (match) {
                        data.name = match.name;
                        data.value = match.value;
                    } else if (typed === '') {
                        data.name = '';
                        data.value = (data.value === '0' || data.value === 0) ? '0' : '';
                    }
                } else if (target.type === 'number') {
                    data[prop] = Number(target.value);
                } else {
                    data[prop] = target.value;
                }
                doCallback(target, masterData);
            });
        }
    } else if (customComponents.has(eType)) {
        setChange(target, () => {
            data[prop] = target.value;
            doCallback(target, masterData);
        });
    }
};

/**
 * Define a controller to bind together a DOM object and a data object
 */
const control = (selector, data, options) => {
    const elements = Array.from(document.querySelectorAll(jarvisSelector(selector)));
    if (elements.length === 0) {
        console.error('invalid element passed into control function');
        return;
    }
    // Attribute checks read the first match; descendant searches run over every match
    const element = elements[0];

    // The data object we are binding should be defined.
    if (!Boolean(data)) {
        console.error('no data object parameter for control function');
        return;
    }

    if (typeof data !== 'object') {
        console.error('invalid data object parameter for control function');
        return;
    }

    const masterData = {data: data, optionalData: undefined, biDirectional: false};
    if (typeof options === 'object') {
        masterData.optionalData = options;
    }

    if (element.hasAttribute('data-jarvis-bd')) {
        data = observable(data);
        masterData.data = data;
        masterData.biDirectional = true;
    }

    // We check for dynamic tables first - this is detected with the presence of
    // an attribute data-jarvis-dynamic-array
    if (element.hasAttribute('data-jarvis-dynamic-array')) {
        bindDynamicTable(element, masterData, data);
    } else if (Array.isArray(data)) {
        // If we have an array, we handle it separately
        bindArray(element, masterData, data);
    } else {
        // bind the data object and DOM elements for two-way binding.
        bind(elements, masterData, data, '', 0);
    }

    // Now process any privilege config options
    handlePrivConfig(data['privConfig']);

    return data;
};

const handlePrivConfigRow = function(privConfig, index) {
    handlePrivConfig(privConfig, undefined, undefined, index);
}

/**
 * divid: an element id (with or without '#'), a selector starting with '#', or an Element
 */
const handlePrivConfig = function (privConfig, orgAccess, divid, index = -1) {
    if (privConfig === undefined || privConfig === null) {
        return;
    }

    let scope = document;
    if (divid !== undefined && divid !== null) {
        if (divid instanceof Element) {
            scope = divid;
        } else {
            const selector = (divid[0] !== '#') ? '#' + CSS.escape(divid) : divid;
            scope = document.querySelector(selector);
        }
    }

    for (const attr in privConfig) {
        const displayType = privConfig[attr];
        const attrElements = scope ? scope.querySelectorAll(`[data-jarvis-display="${CSS.escape(attr)}"]`) : [];
        if (attrElements.length === 0) {
            continue;
        }

        // Multiple can be there in case the attr in question is in an array
        for (let i = 0; i < attrElements.length; i++) {
            let attrElement = attrElements[i];
            if (index === -1 || index === i) {
                if (displayType === 'HIDDEN') {
                    hideElement(attrElement);
                } else if (displayType === 'READONLY') {
                    disable(attrElement);
                } else {
                    // Role access is available, check if org access is available
                    if (orgAccess !== undefined && !orgAccess) {
                        hideElement(attrElement);
                    } else {
                        enable(attrElement);
                    }
                }
            }
        }
    }
};

const disable = (element) => {
    element.setAttribute('disabled', 'disabled');
    for (const child of element.children) {
        disable(child);      // Disable children
    }
};

const enable = (element) => {
    element.removeAttribute('disabled');
    for (const child of element.children) {
        enable(child);           // Enable children
    }
};

/**
 * Just in case we do not want to bind any data, but just want to handle events related to some DOM elements
 */
const handle = (selector, event, thirdParam, fourthParam) => {
    let handler = null;
    let parentDiv = null;
    if (typeof thirdParam === 'function') {
        handler = thirdParam;
        parentDiv = fourthParam;
    } else if (typeof fourthParam === 'function') {
        parentDiv = thirdParam;
        handler = fourthParam;
    }
    if (!Boolean(parentDiv)) {
        parentDiv = document;
    }

    const elementSelector = jarvisSelector(selector);
    delegateOff(parentDiv, event, elementSelector);
    delegateOn(parentDiv, event, elementSelector, (e) => {
            if (e.originalEvent !== undefined && e.originalEvent.detail > 1) {
                // Ignore all double clicks
                return false;
            }

            // Run the handler configured by the app
            handler(e);

            // This is done to handle unwanted side effects like buttons not configured properly or any other
            // handlers that may have been configured by mistake
            if (e.currentTarget.tagName.toLowerCase() === 'button') {
                e.preventDefault();
                e.stopPropagation();
            }
        }
    );
    if (recordEventHandlers) {
        eventHandlers.push({parentDiv: parentDiv, selector: selector, event: event})
    }
};

const handleMultiple = (selectors, event, handler, parentDiv) => {
    if (!Array.isArray(selectors)) {
        return;
    }

    for (const selector of selectors) {
        handle(selector, event, handler, parentDiv);
    }
};

/**
 * The HTTP call. Resolves with the parsed body of a 2xx answer (null for an empty body); rejects with
 * {status, responseJSON} otherwise, {status: 0} on a network failure.
 */
const httpPost = async (url, body, contentType, dataType, headers) => {
    const requestHeaders = Object.assign({}, headers || {});
    if (contentType) {
        requestHeaders['Content-Type'] = contentType;
    }

    let response;
    try {
        response = await globalThis.fetch(url, {
            method: 'POST',
            credentials: 'include',
            headers: requestHeaders,
            body: body
        });
    } catch (networkError) {
        throw {status: 0};
    }

    const text = await response.text();
    if (response.ok) {
        if (text.length === 0) {
            return null;
        }
        if (dataType === 'json') {
            try {
                return JSON.parse(text);
            } catch (parseError) {
                throw {status: response.status};
            }
        }
        return text;
    }

    let responseJSON = undefined;
    if (text.length > 0) {
        try {
            responseJSON = JSON.parse(text);
        } catch (parseError) {
            responseJSON = undefined;
        }
    }
    throw {status: response.status, responseJSON: responseJSON};
};

const postInternal = async (url, indata, inputJson, dataType, headers, confirmCallback, showLoadIcon, request) => {
    const activityId = beginActivity();
    let timer = 0
    if (showLoadIcon) {
        await waitServerInProgress();
        timer = showInProgress()
    }
    const rawData = indata;
    let contentType = 'application/x-www-form-urlencoded; charset=UTF-8';
    let body;
    if (inputJson) {
        contentType = 'application/json';
        body = JSON.stringify(indata);
    } else {
        // Form encoding handles flat objects only; send nested data with inputJson: true
        body = new URLSearchParams(indata ?? {}).toString();
    }

    let dt = 'json';
    if (dataType !== undefined)
        dt = dataType;

    try {
        const outdata = transportFunction
            ? await transportFunction({command: request, url, data: rawData, inputJson, dataType: dt, headers})
            : await httpPost(url, body, contentType, dt, headers);

        return await handleReturn(outdata, confirmCallback, timer, activityId, request);
    } catch (error) {
        await handleError(error, timer, activityId, request);
        return null;
    } finally {
        endActivity(activityId);
    }
};

const commandErrorHandler = (request) => {
    if (request !== undefined && request !== null && typeof request.onError === 'function') {
        return request.onError;
    }
    return undefined;
};

const commandMessageHandler = (request) => {
    if (request !== undefined && request !== null && typeof request.onMessage === 'function') {
        return request.onMessage;
    }
    return undefined;
};

const handleReturn = async(outdata, confirmCallback, timer, activityId = 0, request = undefined) => {
    if (timer !== 0) removeInProgress(timer);

    // A 2xx answer with an empty body is null data
    if (outdata === null || outdata === undefined) {
        return null;
    }

    // Plain data unless the response adapter recognises an envelope
    const answer = responseAdapter.read(outdata, { ok: true });
    if (answer === null || answer === undefined) {
        return outdata;
    }

    if (answer.kind !== 'ok') {
        // A command's own onError takes every failure except confirm, accepted and unauthorized
        const onError = commandErrorHandler(request);
        if (onError !== undefined && answer.kind !== 'confirm' && answer.kind !== 'accepted' &&
            answer.kind !== 'unauthorized') {
            onError(answer.message, answer.code, answer.fieldErrors);
            failActivity(activityId);
            return null;
        }
        if (Boolean(errorHandlerFunction)) {
            if (answer.kind === 'confirm') {
                if ((confirmCallback) && (Boolean(confirmHandlerFunction))) {
                    if (timer !== 0) removeInProgress(timer);
                    const title = (answer.title) ? answer.title : answer.code;
                    // fetch / multipart send the command again when this resolves with true
                    return await confirmHandlerFunction(answer.message, title);
                }
                else {
                    errorHandlerFunction(answer.message, answer.code);
                }
            }
            else if (answer.kind === 'accepted') {
                return answer.raw;
            }
            else if (answer.kind === 'unauthorized' && logoutHandlerFunction !== undefined) {
                if (timer !== 0) removeInProgress(timer);
                await logoutHandlerFunction(answer.message)
            }
            else {
                errorHandlerFunction(answer.message, answer.code);
            }
        } else {
            alert(answer.message);
        }
        failActivity(activityId);
        return null;
    }

    // An informational message with a success: the command's onMessage(message, code) takes it when
    // the command has one, otherwise the registered error handler, otherwise alert
    if (answer.message !== null && answer.message !== undefined) {
        const onMessage = commandMessageHandler(request);
        if (onMessage !== undefined) {
            onMessage(answer.message, answer.code);
        } else if (Boolean(errorHandlerFunction)) {
            errorHandlerFunction(answer.message, answer.code);
        } else {
            alert(answer.message);
        }
    }

    return answer.data;
}

const handleError = async(error, timer, activityId = 0, request = undefined) => {
    if (timer !== 0) removeInProgress(timer);
    failActivity(activityId);
    const onError = commandErrorHandler(request);
    if (error.status === 413 ) {
        if (onError !== undefined) {
            onError(messages.fileTooLarge, -1, undefined);
            return null;
        }
        errorHandlerFunction(messages.fileTooLarge, -1, undefined, undefined);
    }
    else if (error.status === 504 ) {
        if (onError !== undefined) {
            onError(messages.requestTimedOut, -2, undefined);
            return null;
        }
        errorHandlerFunction(messages.requestTimedOut, -2, undefined, undefined);
    }
    else {
        const answer = (error.responseJSON !== undefined && error.responseJSON !== null)
            ? responseAdapter.read(error.responseJSON, { ok: false, status: error.status })
            : null;
        if (answer !== null && answer !== undefined) {
            if (answer.kind === 'unauthorized' && logoutHandlerFunction !== undefined) {
                await logoutHandlerFunction(answer.message)
            } else if (onError !== undefined) {
                // A command with onError also receives the field errors
                onError(answer.message, answer.code, answer.fieldErrors);
            } else if (hasFieldErrors(answer.fieldErrors) && fieldErrorHandlerFunction !== undefined) {
                fieldErrorHandlerFunction(answer.fieldErrors, answer.code);
            } else if (Boolean(errorHandlerFunction)) {
                errorHandlerFunction(answer.message, answer.code);
            } else {
                alert(answer.message);
            }
        }
        else if (onError !== undefined) {
            onError(messages.internalServerError, undefined, undefined);
        }
        else {
            alert(messages.internalServerError)
        }
    }
}

const fetchInternal = async (url, request, data, headers, confirmCallback, showLoadIcon) => {
    if (request.inputJson) {
        return await postInternal(url, data, true, request.dataType, headers, confirmCallback, showLoadIcon, request);
    } else {
        return await postInternal(url, data, false, request.dataType, headers, confirmCallback, showLoadIcon, request);
    }
};

const proxyHandler = {
    get: (target, key, receiver) => {
        const v = Reflect.get(target, key, receiver);

        if (v === null) {
            return v;
        }

        return v;
    },
    set: (target, key, value, receiver) => {
        Reflect.set(target, key, value, receiver);

        if (Array.isArray(receiver)) {
            // The rest should be done only if the key is 'length'
            // Also set the value for all the buddies
            const element = buddies.get(receiver);
            if (!element) {
                return true;
            }

            const masterData = getData(element, 'masterData');
            const data = getData(element, 'data');

            if (Array.isArray(data)) {
                for (let i = 0; i < data.length; ++i) {
                    if (typeof data[i] === 'object') {
                        if (!isObservable(data[i])) {
                            data[i] = observable(data[i]);
                        }
                    }
                }

                const eType = element.tagName.toLowerCase();
                if (eType === "table") {
                    refreshTable(key, value, element, masterData);
                } else if (eType === "div") {
                    buddies.delete(receiver);
                    refreshDiv(receiver, element);
                }
            }
        } else if (typeof receiver === 'object') {
            const dataBuddies = buddies.get(receiver);
            if (dataBuddies === undefined) {
                return true;
            }

            const proxyTarget = dataBuddies.get(key);
            if (proxyTarget === undefined) {
                return true;
            }

            // Radio is handled specifically
            if (proxyTarget.type === 'radio') {
                const radioGroupName = proxyTarget.name;
                const radioSelector = `input[type='radio'][name='${CSS.escape(String(radioGroupName))}'][value='${CSS.escape(String(value))}']`;
                for (const radio of document.querySelectorAll(radioSelector)) {
                    radio.checked = true;
                }
            } else {
                const masterData = getData(proxyTarget, 'masterData');
                setElementValue(proxyTarget, value, masterData);
                doCallback(proxyTarget, masterData);
            }
        }

        return true;
    }
};

const observable = (data) => {
    // Do not create a proxy again
    if ((typeof data !== 'object') && (!Array.isArray(data))) {
        return data;
    }

    let po = proxies.get(data);
    if (!Boolean(po)) {
        po = new Proxy(data, proxyHandler);
        proxies.set(po, data);

        if (Array.isArray(data)) {
            for (let i = 0; i < data.length; ++i) {
                if (typeof data[i] === 'object') {
                    if (!isObservable(data[i])) {
                        data[i] = observable(data[i]);
                    }
                }
            }
        } else {
            for (const prop in po) {
                if (typeof prop === 'object') {
                    po[prop] = observable(po[prop]);
                }
            }
        }

        return po;
    } else {
        return data;
    }
};

const isObservable = (data) => {
    const po = proxies.get(data);
    return (po !== undefined);
};

const handleForm = (selector, event, formSelector, handler) => {
    handle(selector, event, (ev) => {
        const form = document.querySelector(jarvisSelector(formSelector));
        if (Boolean(form)) {
            if (!form.checkValidity()) {
                ev.preventDefault();
                ev.stopPropagation();
                form.classList.add('was-validated');

                return;
            }

            form.classList.add('was-validated');
        }

        handler(ev);
    });

};

const setServerAndContext = (serverName, context) => {
    server = serverName;
    if (Boolean(context)) {
        serverContext = serverName + '/' + context;
    } else {
        serverContext = serverName;
    }
};

const getServerWithContext = () => {
    return serverContext;
};

const getServerOnly = () => {
    return server;
};

const registerInProgressAndCompleted = function (inProgress, completed) {
    inProgressFunction = inProgress;
    completedFunction = completed;
};

const fetch = async (requestDetails, data, confirmCallback, headers) => {
    let value = await fetchBoth(requestDetails, data, confirmCallback, headers);
    if (value == null || value instanceof Object) {
        return value;
    }
    if (value === false) {
        return null
    }
    if (value === true) {
        // The user confirmed: send the command again, marked as confirmed by the response adapter
        if (Array.isArray(data)) {
            // A list body has nowhere to carry the flag, so it goes on the URL, as multipart() sends it
            const reqCopy = { ...requestDetails, url: responseAdapter.confirmUrl(requestDetails.url) };
            return await fetchBoth(reqCopy, data, confirmCallback, headers);
        }
        const dataCopy = responseAdapter.confirmData(data);
        return await fetchBoth(requestDetails, dataCopy, confirmCallback, headers);
    }
};

// The one rule for a command's address, used by fetch, multipart and downloadFile:
// - absolute missing or not null: the command's url as written;
// - absolute: null and context: null: the server context of setServerAndContext followed by the url;
// - absolute: null and any other context (including a missing one): server + '/' + context; the url
//   is not used.
const commandUrl = (requestDetails) => {
    let url = serverContext + requestDetails.url;
    if (requestDetails.absolute !== null) {
        url = requestDetails.url;                                            // url as written in the command
    } else {
        if (requestDetails.context !== null) {                                // Url from another context
            url = server + '/' + requestDetails.context;
        }
    }
    return url;
};

const fetchBoth = async (requestDetails, data, confirmCallback, headers) => {
    const url = commandUrl(requestDetails);
    let showLoadIcon = requestDetails.showLoadIcon;
    let retval = await fetchInternal(url, requestDetails, data, headers, confirmCallback, showLoadIcon);
    return retval;
};

const multipart = async(requestDetails, data, fileSelectors, confirmCallback) => {
    let value = await multipartInternal(requestDetails, data, fileSelectors, confirmCallback);
    if (value == null || value instanceof Object) {
        return value;
    }
    if (value === false) {
        return null
    }
    if (value === true) {
        let reqCopy = deepcopy(requestDetails)
        if (typeof requestDetails.onError === 'function') {
            reqCopy.onError = requestDetails.onError;
        }
        reqCopy.url = responseAdapter.confirmUrl(reqCopy.url)
        return await multipartInternal(reqCopy, data, fileSelectors, null);
    }
}

const multipartInternal = async (requestDetails, data, fileSelectors, confirmCallback) => {
    const activityId = beginActivity();
    const url = commandUrl(requestDetails);

    let dt = 'json';

    const formData = new FormData();
    if (requestDetails.inputJson) {
        const strBytes = new TextEncoder().encode(JSON.stringify(data));
        formData.append(requestDetails.jsonName, new Blob([strBytes], {type: "application/json"}));
    } else {
        for (const prop in data) {
            formData.append(prop, data[prop]);
        }
    }

    for (const fileSelector of fileSelectors) {
        const fileElement = document.querySelector(jarvisSelector(fileSelector));
        const selectedFile = getData(fileElement, 'dataJarvis');
        if (Boolean(selectedFile) && (selectedFile.length > 0)) {
            for (let i = 0; i < selectedFile.length; i++)
                formData.append(fileSelector, selectedFile[i], selectedFile[i].name);
        }
    }

    await waitServerInProgress();
    let timer = showInProgress();

    try {
        // No Content-Type header: the browser sets the multipart boundary
        const outdata = transportFunction
            ? await transportFunction({command: requestDetails, url, data, inputJson: !!requestDetails.inputJson, dataType: dt, formData})
            : await httpPost(url, formData, undefined, dt, undefined);

        return await handleReturn(outdata, confirmCallback, timer, activityId, requestDetails);
    } catch (error) {
        await handleError(error, timer, activityId, requestDetails);
        return null;
    } finally {
        endActivity(activityId);
    }
};

let downloadFile = async function (requestDetails, params, filename) {
    if (downloadFunction && await downloadFunction({command: requestDetails, params, filename, inputJson: !!requestDetails.inputJson})) {
        return;
    }
    let content = new URLSearchParams(params).toString();
    let contentType = 'application/x-www-form-urlencoded; charset=UTF-8';
    if (requestDetails.inputJson) {
        contentType = 'application/json';
        content = JSON.stringify(params);
    }
    // Same address rule as fetch
    let url = commandUrl(requestDetails);
    var request = new XMLHttpRequest();
    request.open('POST', url, true);
    request.setRequestHeader('Content-Type', contentType);
    request.responseType = 'blob';

    request.onload = async ()=> {
        // Only handle status code 200
        if (request.status === 200) {
            // The actual download
            const contentDisposition = request.getResponseHeader('Content-Disposition');
            if (contentDisposition) {
                // Use a regular expression to extract the filename from the header value
                const filenameMatch = /filename="?([^"]+)"?/.exec(contentDisposition);
                if (filenameMatch && filenameMatch[1]) {
                    filename = filenameMatch[1];
                }
            }
            if (contentDisposition && contentDisposition.indexOf('inline') != -1) {
                const blob = new Blob([request.response], {type: 'application/pdf'});
                const iframe = document.createElement('iframe');
                iframe.classList.add('pdf-container')
                iframe.onload = () => {
                    iframe.contentWindow.focus();
                    iframe.contentWindow.print();

                    // Clean up memory after printing
                    setTimeout(() => {
                        iframe.remove();
                    }, 60000); // Leave enough time for the dialog
                };
                iframe.src = window.URL.createObjectURL(blob);
                document.body.appendChild(iframe);
            }
            else {
                const blob = new Blob([request.response], {type: 'application/octet-stream'});
                var link = document.createElement('a');
                link.href = window.URL.createObjectURL(blob);
                link.target = filename;
                link.download = filename;
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
            }
        } else {
            if (Boolean(errorHandlerFunction)) {
                if (request.status === 504) {
                    errorHandlerFunction(messages.requestTimedOut, undefined, undefined, undefined, '504');
                } else if (request.response !== undefined && request.response !== null) {
                    const body = JSON.parse(await request.response.text());
                    const answer = responseAdapter.read(body, { ok: false, status: request.status });
                    if (answer !== null && answer !== undefined) {
                        errorHandlerFunction(answer.message, answer.code);
                    } else {
                        errorHandlerFunction(messages.downloadError, undefined, undefined, undefined, request.status);
                    }
                } else {
                    errorHandlerFunction(messages.downloadError, undefined, undefined, undefined, request.status);
                }
            }
            else {
                alert(messages.downloadErrorAlert);
            }
        }
    };

    request.send(content);
};

/**
 * errorHandler(message, code): failures and informational messages;
 * confirmHandler(message, title) -> Promise<boolean>: asks the user to confirm a command;
 * logoutHandler(message): the server answered 'unauthorized';
 * fieldErrorHandler(fieldErrors, code), optional: a failure that carries field errors, when the
 * command has no onError; without it errorHandler(message, code) is called.
 */
const registerErrorHandler = (errorHandler, confirmHandler, logoutHandler, fieldErrorHandler) => {
    errorHandlerFunction = errorHandler;
    confirmHandlerFunction = confirmHandler;
    logoutHandlerFunction = logoutHandler;
    fieldErrorHandlerFunction = (typeof fieldErrorHandler === 'function') ? fieldErrorHandler : undefined;
};

const makeSelectArray = (arr, values) => {
    const element = buddies.get(arr);

    if (!Boolean(element)) {
        return;
    }

    // We want to ensure that this is a select element only
    if (element.tagName.toLowerCase() !== 'select') {
        return;
    }

    buddies.delete(arr);

    arr.splice(0, arr.length);
    arr.push(...values);
    refreshSelect(arr, element);
};

const restoreOriginalId = (element) => {
    const originalId = getData(element, 'originalId');
    if (originalId === null) {
        element.removeAttribute('id');
    } else if (originalId !== undefined) {
        element.setAttribute('id', originalId);
    }
};

const refreshSelect = (arr, element) => {
    const masterData = getData(element, 'masterData');
    const data = getData(element, 'data');
    const prop = getData(element, 'prop');
    for (const sibling of siblingsOf(element, 'select')) {
        sibling.remove();
    }
    restoreOriginalId(element);
    const options = element.querySelectorAll('option');
    for (let i = 1; i < options.length; i++) {
        options[i].remove();
    }
    showElement(element);
    bindSelect(element, masterData, data, prop);
    handlePrivConfig(data['privConfig']);
};

const refreshDiv = (arr, element) => {
    const masterData = getData(element, 'masterData');
    const data = getData(element, 'data');
    for (const sibling of siblingsOf(element, 'div')) {
        sibling.remove();
    }
    restoreOriginalId(element);
    showElement(element);
    bindArray(element, masterData, data);
};

const refreshTable = (key, value, element, masterData) => {
    if (key !== 'length') {
        const trElements = childRows(firstTbody(element));
        const numTrs = trElements.length;
        const currentIndex = parseInt(key);
        if (numTrs <= currentIndex) {
            return;
        }

        const ec = trElements[currentIndex];

        setData(ec, 'dataJarvis', value);
        setData(ec, 'dataJarvisIndex', currentIndex);
        setDataOnDescendants(ec, 'dataJarvis', value);
        setDataOnDescendants(ec, 'dataJarvisIndex', currentIndex);
        setDataOnDescendants(ec, 'optionalData', masterData.optionalData);

        bind(ec, masterData, value, '', currentIndex);

        const callback = getCallbackFunction(ec, masterData);
        if (callback !== undefined) {
            callback(ec);
        }
    }
};

const tableInsertRow = (data, value, index) => {
    if (index === undefined) {
        index = data.length;
    }

    const table = buddies.get(data);
    const tbody = firstTbody(table);
    const masterData = getData(table, 'masterData');
    const ec = parseHtmlElement(getData(table, 'trElement'));
    if (index === 0) {
        // The first row being added
        tbody.append(ec);
    } else {
        const previousRow = childRows(tbody)[index - 1];
        if (previousRow !== undefined) {
            previousRow.after(ec);
        }
    }
    data.splice(index, 0, value);

    setData(ec, 'dataJarvis', value);
    setData(ec, 'dataJarvisIndex', index);
    setDataOnDescendants(ec, 'dataJarvis', value);
    setDataOnDescendants(ec, 'dataJarvisIndex', index);
    setDataOnDescendants(ec, 'optionalData', masterData.optionalData);

    bind(ec, masterData, value, '', index);
};

const tableRemoveRow = (data, index, count) => {
    if (index === undefined) {
        index = data.length;
    }

    if (index >= data.length) {
        return;
    }

    const table = buddies.get(data);
    const tbody = firstTbody(table);

    let lastRowIndex = index + count - 1;
    if (childRows(tbody).length >= lastRowIndex) {
        for (let k = lastRowIndex; k >= index; k--) {
            const row = childRows(tbody)[k];
            if (row !== undefined) {
                row.remove();
            }
        }
    }

    // Now adjust the indices of all the subsequent trs (and of the elements inside them, so that
    // rowIndex on a cell agrees with its row)
    const rows = childRows(tbody);
    for (let i = index; i < rows.length; i++) {
        const trElement = rows[i];
        const currentIndex = parseInt(getData(trElement, 'dataJarvisIndex'));
        setDataDeep(trElement, 'dataJarvisIndex', currentIndex - 1);
    }

    data.splice(index, count);
};

const refreshOptions = function (observableOptions, newOptions) {
    observableOptions.splice(0, observableOptions.length);
    observableOptions.push(...newOptions);
};

let recordEventHandlers = false
let eventHandlers = []

const clearAllEventHandlers = () => {
    for (let i = 0; i < eventHandlers.length; i++) {
        delegateOff(eventHandlers[i].parentDiv, eventHandlers[i].event, jarvisSelector(eventHandlers[i].selector));
    }
}

const setRecordEventHandler = (value) => {
    recordEventHandlers = value
}

// Applies to <input is="select-input"> elements only: for each one under the ancestor, the {name, value} pair of the
// data object named by its data-jarvis gets the name of the option (from data-jarvis-options) whose value matches.
// When no option matches, the name becomes messages.allOption ('All'), or '' when the input has data-all="false".
// @param ancestorSelector
// @param data
// @param options
const sanitizeCustomElements = (ancestorSelector, data, options) => {
    const ancestor = document.querySelector(ancestorSelector);

    // Locate all custom-selects under the ancestor
    const customSelects = ancestor.querySelectorAll('[is="select-input"]');
    for (let i = 0; i < customSelects.length; i++) {
        const customSelect = customSelects[i];
        const jarvis = customSelect.getAttribute('data-jarvis').split('.')[0];
        const jarvisOptions = customSelect.getAttribute('data-jarvis-options');
        const jarvisDataValue = data[jarvis].value;
        if (jarvisDataValue !== undefined) {
            let found = false
            const optionsData = options[jarvisOptions];
            if (optionsData !== undefined) {
                for (const option of optionsData) {
                    if (option.value === jarvisDataValue) {
                        data[jarvis].name = option.name;
                        found = true;
                        break;
                    }
                }
                if (!found) {
                    if (customSelect.hasAttribute('data-all') && customSelect.getAttribute('data-all') === 'false')
                        data[jarvis].name = '';
                    else
                        data[jarvis].name = messages.allOption;
                }
            }
        }
    }
}

export {startDebug};
export {stopDebug};
export {control};
export {handle};
export {handleMultiple};
export {handleForm};
export {fetch};
export {multipart};
export {getServerOnly};
export {getServerWithContext};
export {setServerAndContext};
export {registerErrorHandler};
export {makeSelectArray};
export {registerInProgressAndCompleted};
export {downloadFile};
export {registerCustomComponent};
export {refreshOptions};
export {handlePrivConfig};
export {handlePrivConfigRow};
export {clearAllEventHandlers};
export {setRecordEventHandler};
export {deepcopy};
export {copyObject}
export {sanitizeCustomElements};
export {sleep}
export {awaitPendingActivity}
export {setTransport}
export {setDownloadHandler}
export {setResponseAdapter}
export {apiResponseAdapter}
export {setMessages}
export {dataAccess as data};
export {rowData};
export {rowIndex};
