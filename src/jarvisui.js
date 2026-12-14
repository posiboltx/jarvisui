// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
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

// How long (ms) fetch, multipart and downloadFile wait for an answer when the command has no timeout of its own
// (command.timeout); 0 waits for ever. A request that runs out of time ends as an HTTP 504 does (requestTimedOut, -2).
const defaultRequestTimeout = 120000;
let requestTimeout = defaultRequestTimeout;

// A timeout in ms: a number, 0 or more (Infinity included: like 0 and any value above maxTimeout, no timeout)
const isTimeout = (ms) => typeof ms === 'number' && ms >= 0;

// The longest delay setTimeout (and XMLHttpRequest.timeout) takes: a larger timeout would fire at once, so it counts
// as none
const maxTimeout = 2147483647;

// Whether a timeout limits a request: more than 0 and at most maxTimeout (0 and anything larger wait for ever)
const limits = (ms) => ms > 0 && ms <= maxTimeout;

/**
 * Sets the timeout of every request whose command has no `timeout` of its own: ms >= 0 (0 or Infinity: no timeout);
 * setRequestTimeout(null) restores the default (120000 ms). Any other value throws a TypeError.
 */
const setRequestTimeout = (ms) => {
    if (ms === null || ms === undefined) {
        requestTimeout = defaultRequestTimeout;
        return;
    }
    if (!isTimeout(ms)) {
        throw new TypeError('setRequestTimeout: ms must be a number >= 0');
    }
    requestTimeout = ms;
};

// The timeout of a command: its own `timeout` when that is a number >= 0, else the page's (setRequestTimeout)
const commandTimeout = (command) => (command !== null && typeof command === 'object' && isTimeout(command.timeout))
    ? command.timeout : requestTimeout;

// What a request that ran out of time fails with: handled as an HTTP 504 (requestTimedOut, code -2)
const timedOut = () => ({ status: 504, timedOut: true });

// Runs send(signal) within ms (0: no limit). When the time runs out first, the promise rejects with timedOut() and the
// signal aborts the request; whatever send settles with later is ignored.
const withTimeout = async (ms, send) => {
    const controller = new AbortController();
    const sent = (async () => send(controller.signal))();
    if (!limits(ms)) {
        return await sent;
    }
    // A failure after the timeout has nobody to go to
    sent.catch(() => {});
    let timer;
    const expired = new Promise((resolve, reject) => {
        timer = setTimeout(() => {
            reject(timedOut());
            controller.abort();
        }, ms);
    });
    try {
        return await Promise.race([sent, expired]);
    } finally {
        clearTimeout(timer);
    }
};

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
    // HTTP 401 or 403 with no readable body (empty, an HTML page), when no logout handler is registered
    unauthorized: 'Not authorized',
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
        // The known keys only: a key from data (JSON.parse) never reaches another property or a prototype
        if (typeof partial[key] === 'string' && hasOwn(defaultMessages, key)) {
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
        if (hasOwn(body, 'httpHeaders') && hasOwn(body, 'httpStatusCode') &&
            hasOwn(body, 'message') && hasOwn(body, 'data') &&
            hasOwn(body, 'otherParams')) {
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

// proxies: proxy → raw object; observers: raw object → its proxy (one proxy per object)
const proxies = new WeakMap();
const observers = new WeakMap();
const buddies = new WeakMap();
// A bound array (the raw array) → the tables and repeated div templates it is drawn in, in the order bound: one array
// may be bound at several paths ({ a: lines, b: lines }) or by several controls, and every one follows it
const arrayElements = new WeakMap();
// Two-way binding: an observable object → where bind() last bound it ({ roots, masterData, path, index }), so that
// an object or an array assigned to one of its properties later is bound at the same place
const bindings = new WeakMap();
// A table row or div repeat made by the library → the table or the div template it repeats
const repeatOwner = new WeakMap();
// A table or div template → the raw arrays linked to it (arrayElements the other way round), so that binding another
// array there, or releasing it, unlinks every array drawn there before
const containerArrays = new WeakMap();
// The first root element of a two-way bind() → Map(property path → table or div template the array there is bound to)
const arrayContainers = new WeakMap();
// A radio repeat made by the library → the repeated element (its template, out of the page), so that binding the group
// again removes these repeats and clones the template again
const radioOwner = new WeakMap();
// The first root element of a bind() → Map(property path → template radio input of the group bound there), so that a
// group left with no radio (an empty options array) can be bound again
const radioTemplates = new WeakMap();
let radioTemplatesUsed = false;
// Two-way matrix tables: the matrix proxy, its data array proxy and each data item proxy → { table, matrix, cell }
// (cell: the input, or the td of a read-only matrix, that shows the item's v)
const matrixLinks = new WeakMap();
// The object and property a matrix table or a select filled from options was bound to as a field of a larger bind
// (read by control() to tell whether that object has the property: ownedByOtherControl)
const fieldOwners = new WeakMap();
// An options array (raw) → { refs: WeakRefs to the selects bound to it with data-jarvis-bd (one per table row included),
// sweepAt }, refreshed together by makeSelectArray (see addOptionSelect)
const optionSelects = new WeakMap();
// Elements release() has taken out of the binds of the controls around them, so that a bind those controls make later
// (an object or an array assigned to their model) binds nothing there; control() over them binds them again. The
// WeakRefs list them for control() (and say whether there is any).
const releasedParts = new WeakSet();
let releasedRefs = [];
let releasedSweepAt = 64;
// The first element of a two-way control() → the object (its proxy) bound there, so that control() called again there
// with another object detaches the old one
const controlRoots = new WeakMap();

// An object whose prototype is Object.prototype ({...}, JSON.parse) or null (Object.create(null)): the only objects
// bind() makes observable on its own. Dates, class instances, DOM nodes and the like are left as they are.
const isPlainObject = (value) => {
    if (value === null || typeof value !== 'object') {
        return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
};

// Any object, a null-prototype one included (which `instanceof Object` misses)
const isObjectLike = (value) => value !== null && (typeof value === 'object' || typeof value === 'function');

// Own property test that works on null-prototype objects and on primitives (false for null and undefined)
const hasOwn = (value, key) => value !== null && value !== undefined && Object.prototype.hasOwnProperty.call(value, key);

// obj[key] when it is an own property of obj (an object), else undefined: a key read from markup or from data never
// reaches an inherited property (a function of Object.prototype, a prototype)
const ownValue = (obj, key) => (obj !== null && obj !== undefined && typeof obj === 'object' && hasOwn(obj, key))
    ? obj[key] : undefined;

// A registered handler is called only when it is a function: null, undefined or any other value counts as not registered
const isFunction = (value) => typeof value === 'function';

let doDebug = false;

const startDebug = () => {
    doDebug = true;
};

const stopDebug = () => {
    doDebug = false;
};

// Logs only while debugging is on (startDebug). A value given with the message is turned into text only then, and a
// value JSON.stringify refuses (circular data, a BigInt) is shown with String() instead of throwing.
const debugLog = (message, ...value) => {
    if (doDebug) {
        console.log(value.length > 0 ? `${message} ${str(value[0])}` : message);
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
    // Read from the attribute each time (never kept): a value the application changes in the markup is seen
    if (typeof el.getAttribute === 'function') {
        const attr = attributeName(k);
        if (el.hasAttribute(attr)) {
            return convertDataAttribute(el.getAttribute(attr));
        }
    }
    return undefined;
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
                if (isSafeKey(name)) {
                    all[name] = convertDataAttribute(element.dataset[name]);
                }
            }
        }
        const store = storeOf(element, false);
        if (store !== undefined) {
            for (const [k, v] of store) {
                if (!k.startsWith('__') && isSafeKey(k)) {
                    all[k] = v;
                }
            }
        }
        return all;
    }
    if (value === undefined) {
        // The row item and index are kept on the row only: read through rowData / rowIndex, as every element in a
        // row carried them before
        const k = camelKey(key);
        if (k === 'dataJarvis' || k === 'dataJarvisIndex') {
            const store = storeOf(element, false);
            if (store === undefined || !store.has(k)) {
                const found = k === 'dataJarvis' ? repeatItem(element) : repeatIndex(element);
                if (found !== noRepeat) {
                    return found;
                }
            }
        }
        return getData(element, key);
    }
    setData(element, key, value);
    return element;
};

// What repeatItem / repeatIndex give for an element in no row, repeat or matrix cell
const noRepeat = Symbol('noRepeat');

// The row or div repeat the library made that el is, or is inside of; null when there is none
const repeatOf = (el) => {
    for (let a = el; a !== null && a !== undefined; a = a.parentElement) {
        if (repeatOwner.has(a)) {
            return a;
        }
    }
    return null;
};

// The item of the row, div repeat or matrix cell input el is in (kept on the row, the repeat or the input only)
const repeatItem = (el) => {
    const own = storeOf(el, false);
    if (own !== undefined && own.has('__item')) {
        return own.get('__item');
    }
    const repeat = repeatOf(el);
    return repeat === null ? noRepeat : storeOf(repeat, false)?.get('__item');
};

// The array index of the row or div repeat el is in: renumbered on demand after rows moved (settleIndexes)
const repeatIndex = (el) => {
    const repeat = repeatOf(el);
    if (repeat === null) {
        return noRepeat;
    }
    const container = repeatOwner.get(repeat);
    settleIndexes(container);
    return indexNow(repeat, container);
};

// The item of the repeated row (a tr or a div repeat) or matrix cell that holds element; an item stored by the
// application with data(element, 'dataJarvis', ...) comes first. Outside rows: data(element, 'dataJarvis').
const rowData = (element) => {
    if (!element) {
        return undefined;
    }
    const store = storeOf(element, false);
    if (store !== undefined && store.has('dataJarvis')) {
        return store.get('dataJarvis');
    }
    const item = repeatItem(element);
    return item === noRepeat ? getData(element, 'dataJarvis') : item;
};

/**
 * The object element is bound to: the object that holds the property the element shows or edits (a nested object
 * for data-jarvis="address.city"; the { name, value } pair of a select-input), as bound (the proxy when two-way).
 * For a table or a repeated div bound two-way, the array. undefined when element is not bound, or was released.
 * Read only: the binding is changed through the object, or by control.
 */
const boundData = (element) => {
    if (!element) {
        return undefined;
    }
    const store = storeOf(element, false);
    if (store !== undefined && store.has('__data')) {
        return store.get('__data');
    }
    // A select filled from options without data-jarvis-bd, a matrix table: recorded as the field of a larger bind
    return fieldOwners.get(element)?.data;
};

// The array index of the repeated row (a tr or a div repeat) that holds element. Outside rows:
// data(element, 'dataJarvisIndex').
const rowIndex = (element) => {
    if (!element) {
        return undefined;
    }
    const store = storeOf(element, false);
    if (store !== undefined && store.has('dataJarvisIndex')) {
        return store.get('dataJarvisIndex');
    }
    const index = repeatIndex(element);
    return index === noRepeat ? getData(element, 'dataJarvisIndex') : index;
};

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

const firstTbody = (table) => table.querySelector(':scope > tbody');

// The comment node a bound table keeps where its row template was: new rows go before it when no bound row
// follows them, so static rows before and after the template stay where they are. Undefined when it is gone.
const rowsAnchor = (table) => {
    const anchor = getData(table, '__rowsAnchor');
    return (anchor !== undefined && anchor.parentNode !== null && table.contains(anchor)) ? anchor : undefined;
};

// A div template's anchor: the comment that stands in its place once it has been taken out of the page (its repeats go
// before it). Undefined when the template has no anchor, or the anchor has left the page.
const divAnchor = (div) => {
    const anchor = getData(div, '__anchor');
    return (anchor !== undefined && anchor.parentNode !== null) ? anchor : undefined;
};

const isTable = (el) => el.tagName.toLowerCase() === 'table';

// The node that stands in the page for a container (a table, or a div template: its anchor once it is out of the page)
const containerPlace = (container) => isTable(container) ? container : (divAnchor(container) ?? container);

// Whether a container (table or div template) is in one of roots
const containerWithin = (roots, container) => {
    const place = containerPlace(container);
    return (Array.isArray(roots) ? roots : [roots]).some(root => root === place || root.contains(place));
};

// The node whose children are the repeats of a container: a table's tbody (where its anchor is, else the first tbody),
// a div template's parent (its anchor's)
const repeatsParent = (container) => {
    if (isTable(container)) {
        const anchor = rowsAnchor(container);
        return anchor !== undefined ? anchor.parentNode : firstTbody(container);
    }
    return containerPlace(container).parentNode;
};

// The repeats of a container found in the page, in page order
const scanRepeats = (container) => {
    const parent = repeatsParent(container);
    const rows = [];
    if (parent) {
        for (const row of parent.children) {
            if (repeatOwner.get(row) === container) {
                rows.push(row);
            }
        }
    }
    return rows;
};

// The rows (or div repeats) the binding made for a container, never its static rows, in page order. Kept as a list
// that every change the library makes updates; it is read from the page again when a repeat it is about to use (the
// first, the last, and those at `at`: positions) has left its place (rows the application removed), and the indexes
// are then numbered again. Static rows the application adds do not matter: they are not in the list.
const repeatsOf = (container, ...at) => {
    const cached = getData(container, '__rows');
    if (cached !== undefined) {
        const parent = cached.length === 0 ? undefined : cached[0].parentNode;
        let valid = cached.length === 0 || (parent !== null && cached[cached.length - 1].parentNode === parent);
        for (let k = 0; valid && k < at.length; k++) {
            const row = cached[at[k]];
            valid = row === undefined || row.parentNode === parent;
        }
        if (valid) {
            return cached;
        }
    }
    const rows = scanRepeats(container);
    noteRows(container, rows);
    if (cached !== undefined) {
        markDirty(container, 0);
    }
    return rows;
};

// Keeps the list of a container's repeats
const noteRows = (container, rows) => {
    setData(container, '__rows', rows);
};

const ownedRows = repeatsOf;

// Row indexes. A repeat keeps the index it had when it was drawn ('__index') and the number of shifts its container had
// had then ('__epoch'; every path that makes a repeat sets both). Each insert or removal that moves the repeats after
// it is one shift ([at, delta]: the indexes from `at` on move by delta), kept on the container ('__edits', after
// '__editBase' shifts already forgotten). Reading an index applies the shifts made since, and keeps the result, so that
// reading the same repeats again after each change costs one step. When the pending shifts outnumber
// max(64, repeats), every repeat in the list applies them at once (compactIndexes) and the list starts again, so the
// cost per shift stays constant. When the repeats are found out of their places (the application removed some), the
// container is marked dirty and every repeat is numbered again by its place, once, at the next read (settleIndexes); a
// splice numbers a dirty container before it changes anything. The list of a container's repeats is never out of date
// while a callback runs: a draw (bindTable, bindDiv) and a splice make and list every new repeat before binding any
// (drawRepeats), and a draw starts the container's indexes again before it makes its first repeat.

// The number of shifts a container has had
const editCount = (container) => (getData(container, '__editBase') ?? 0) + (getData(container, '__edits')?.length ?? 0);

// The repeats after a change no longer have their indexes: all of them are numbered again when an index is read (from
// is kept for compatibility of the call sites: the whole container is numbered again)
const markDirty = (container, from) => {
    setData(container, '__dirty', 0);
    const edits = getData(container, '__edits');
    if (edits !== undefined && edits.length !== 0) {
        setData(container, '__editBase', (getData(container, '__editBase') ?? 0) + edits.length);
        setData(container, '__edits', []);
    }
};

// The repeats of a container whose index is at or above `at` moved by delta
const noteShift = (container, at, delta) => {
    if (getData(container, '__dirty') !== undefined) {
        // Every repeat is numbered again at the next read anyway
        return;
    }
    let edits = getData(container, '__edits');
    if (edits === undefined) {
        edits = [];
        setData(container, '__edits', edits);
    }
    edits.push([at, delta]);
};

// When the pending shifts outnumber max(64, repeats): every repeat in the container's list is numbered by its place
// (O(repeats), once per that many shifts) and the list of shifts starts again. Called once the list holds the repeats
// of the last change.
const compactIndexes = (container) => {
    const store = storeOf(container, false);
    const edits = store?.get('__edits');
    if (edits === undefined || edits.length <= 64) {
        return;
    }
    const rows = store.get('__rows');
    if (edits.length <= (rows?.length ?? 0)) {
        return;
    }
    const now = editCount(container);
    setData(container, '__editBase', now);
    setData(container, '__edits', []);
    if (rows !== undefined) {
        for (let k = 0; k < rows.length; k++) {
            const store = storeOf(rows[k], true);
            store.set('__index', k);
            store.set('__epoch', now);
        }
    }
};

// A container whose repeats are about to be drawn again from the start: no shift is pending, nothing is dirty, and
// `rows` (the list the draw fills, in page order, each repeat added before it is bound) is its list of repeats
const startRows = (container, rows) => {
    resetIndexes(container);
    noteRows(container, rows);
};

// A container drawn again from the start: no shift is pending
const resetIndexes = (container) => {
    setData(container, '__dirty', undefined);
    if (getData(container, '__edits') !== undefined) {
        setData(container, '__editBase', editCount(container));
        setData(container, '__edits', undefined);
    }
};

// Numbers every repeat of a dirty container again
const settleIndexes = (container) => {
    const dirty = container === undefined ? undefined : getData(container, '__dirty');
    if (dirty === undefined) {
        return;
    }
    setData(container, '__dirty', undefined);
    const rows = repeatsOf(container);
    const now = editCount(container);
    for (let k = 0; k < rows.length; k++) {
        const store = storeOf(rows[k], true);
        store.set('__index', k);
        store.set('__epoch', now);
    }
};

// The index of a repeat of container (not dirty): its kept index with the shifts made since applied
const indexNow = (repeat, container) => {
    const store = storeOf(repeat, false);
    let index = store?.get('__index');
    const edits = getData(container, '__edits');
    if (index === undefined || edits === undefined || edits.length === 0) {
        return index;
    }
    const base = getData(container, '__editBase') ?? 0;
    const now = base + edits.length;
    const epoch = store.get('__epoch') ?? base;
    if (epoch >= now) {
        return index;
    }
    for (let e = Math.max(epoch - base, 0); e < edits.length; e++) {
        if (index >= edits[e][0]) {
            index += edits[e][1];
        }
    }
    store.set('__index', index);
    store.set('__epoch', now);
    return index;
};

// Puts the table's anchor where `element` (its row template) is, and takes the template out of the page
const anchorInPlaceOf = (table, element) => {
    let anchor = rowsAnchor(table);
    if (anchor === undefined) {
        anchor = document.createComment('jarvis rows');
        setData(table, '__rowsAnchor', anchor);
    }
    element.replaceWith(anchor);
};

// One change listener per element, kept in the data store: the old one goes before a new one is added
const setChange = (el, fn) => {
    const previous = getData(el, '__change');
    if (previous) {
        el.removeEventListener('change', previous);
    }
    setData(el, '__change', fn);
    el.addEventListener('change', fn);
};

// Removes the change listener setChange added, if any
const clearChange = (el) => {
    const previous = getData(el, '__change');
    if (previous) {
        el.removeEventListener('change', previous);
        setData(el, '__change', undefined);
    }
};

// The write a change handler is making: { receiver, key, ran }. The set trap marks ran when it runs the callback of
// that property, so that the handler does not run it a second time.
let pendingEdit = undefined;

// Runs write() (which writes the element's value to data), then the element's data-jarvis-callback unless the set
// trap of a two-way object has already run it: the callback runs once per user edit
// write() returns false for an edit it refuses (nothing written): no callback then.
const writeBack = (target, masterData, data, prop, write) => {
    const outer = pendingEdit;
    const edit = { receiver: data, key: prop, ran: false };
    pendingEdit = edit;
    let written;
    try {
        written = write();
    } finally {
        pendingEdit = outer;
    }
    if (!edit.ran && written !== false) {
        doCallback(target, masterData);
    }
};

// Called by the set trap before it runs the callback of receiver[key]
const markEditCallback = (receiver, key) => {
    if (pendingEdit !== undefined && pendingEdit.receiver === receiver && pendingEdit.key === key) {
        pendingEdit.ran = true;
    }
};

const parseHtmlElement = (html) => {
    const template = document.createElement('template');
    // The row template's own outerHTML, read back from the page by bindTable; no data in it
    template.innerHTML = html;
    return template.content.firstElementChild;
};

// String(value) for display, which never throws: an object String() cannot convert (an Object.create(null) object, one
// whose toString throws) gives Object.prototype.toString's '[object Object]'
const displayString = (value) => {
    if (typeof value === 'string') {
        return value;
    }
    try {
        return String(value);
    } catch (e) {
        return Object.prototype.toString.call(value);
    }
};

const pad2 = (n) => String(n).padStart(2, '0');

// The value an <input type="date" | "datetime-local" | "time"> accepts for a Date, from its local date and time
// ('' for an invalid Date); undefined for any other input type
const dateInputValue = (type, date) => {
    if (type !== 'date' && type !== 'datetime-local' && type !== 'time') {
        return undefined;
    }
    if (Number.isNaN(date.getTime())) {
        return '';
    }
    const day = `${String(date.getFullYear()).padStart(4, '0')}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
    let time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
    const seconds = date.getSeconds();
    const millis = date.getMilliseconds();
    if (seconds !== 0 || millis !== 0) {
        time += `:${pad2(seconds)}`;
    }
    if (millis !== 0) {
        time += `.${String(millis).padStart(3, '0')}`;
    }
    if (type === 'date') {
        return day;
    }
    return type === 'time' ? time : `${day}T${time}`;
};

const escapeHtml = (text) => displayString(text)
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

// WeakMap<container, Map<event + '\u0000' + selector, {type, listener, capture}>>: a container that leaves the page and
// is dropped by the application is not kept by the registry
const listenerRegistry = new WeakMap();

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
    },
    // e.cancelBubble = true, e.returnValue = false: written to the browser event (its setters need it as `this`)
    set: (target, key, value) => {
        Reflect.set(target, key, value, target);
        return true;
    },
});

// Whether a delegated click should not reach its handler: the element is disabled (a form control, or any element with
// the disabled attribute, as a readonly field permission leaves an `a` or a `span`) or is inside an element a readonly
// field permission disabled
const disabledForClicks = (el) => {
    if (el.disabled === true || el.hasAttribute('disabled')) {
        return true;
    }
    for (let a = el.parentElement; a !== null; a = a.parentElement) {
        if (storeOf(a, false)?.get('__privDisabled') === true && a.hasAttribute('disabled')) {
            return true;
        }
    }
    return false;
};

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
                // Clicks on disabled elements (see disabledForClicks) and with a non-primary mouse button are not
                // delegated
                if ((e.type === 'click' || e.type === 'dblclick') && (e.button >= 1 || disabledForClicks(matched))) {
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
// Whether the in-progress handler has been called (or its timer is running) for the chain of requests now running: the
// requests queued one after another (see takeInProgressTurn) make one chain, with one inProgress and one completed
let inProgressBusy = false

// A copy through JSON: undefined gives undefined and null gives null (functions and undefined properties are left out,
// as JSON leaves them out)
const deepcopy = function(obj) {
    if (obj === null || obj === undefined)
        return obj;
    return JSON.parse(JSON.stringify(obj));
};

// A nested object of source whose place in target is missing (or is not an object, or is inherited) is skipped: there
// is no structure to copy into. A source object met again on the way down (a cycle) is not copied again. The keys
// '__proto__', 'constructor' and 'prototype' are never copied or gone into, so data from JSON.parse cannot reach a
// prototype.
const copyObject = (source, target, seen = new Set()) => {
    if (!isObjectLike(source) || !isObjectLike(target) || seen.has(source)) {
        return;
    }
    seen.add(source);
    for (const key of safeKeys(source)) {
        if (source[key] instanceof Object) {
            if (hasOwn(target, key)) {
                copyObject(source[key], target[key], seen);
            }
        } else {
            target[key] = source[key];
        }
    }
    seen.delete(source);
}

// A request's share of the in-progress count (fetch and downloadFile with showLoadIcon, every multipart): returns the
// function that gives it back and ends the request's turn (see takeInProgressTurn). Only the first call of that
// function counts, so every way a request ends may call it; the turn ends even when the completed handler throws.
const showInProgress = function (endTurn) {
    if (inProgressCount === 0 && !inProgressBusy) {
        inProgressBusy = true;
        if (isFunction(inProgressFunction)) {
            inProgressTimer = setTimeout(() => {
                inProgressTimer = null;
                inProgressFunction();
            }, 250);
        }
    }
    inProgressCount += 1;
    let held = true;
    return () => {
        if (held) {
            held = false;
            try {
                removeInProgress();
            } finally {
                endTurn();
            }
        }
    };
};

// What a request without showLoadIcon holds: nothing to give back
const noInProgress = () => {};

const removeInProgress = function () {
    inProgressCount -= 1;
    // A request still waiting for its turn (inProgressQueued counts the one ending now too) continues the chain
    if (inProgressCount === 0 && inProgressQueued <= 1) {
        inProgressBusy = false;
        if (inProgressTimer !== null) {
            clearTimeout(inProgressTimer);
            inProgressTimer = null;
        }
        if (isFunction(completedFunction)) {
            completedFunction();
        }
    }
};

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/*
 * The requests that take part in the in-progress handlers (fetch and downloadFile with showLoadIcon, every multipart)
 * are sent one at a time, in the order they were started: a promise chain, no polling. Each takes its place in the
 * queue when it is called, and its turn ends when it gives its in-progress share back (its answer, or its failure,
 * is in; before any handler is called for it) or when it throws. Requests without showLoadIcon do not queue.
 */
let inProgressTail = Promise.resolve();
let inProgressQueued = 0;

// Waits for the request's turn, then takes its share of the in-progress count: resolves with the function that gives
// it back (showInProgress)
const takeInProgressTurn = async () => {
    const previous = inProgressTail;
    let endTurn;
    inProgressTail = new Promise(resolve => {
        endTurn = resolve;
    });
    if (inProgressQueued > 0) {
        debugLog('showLoadIcon request waits for the ' + inProgressQueued + ' started before it');
    }
    inProgressQueued += 1;
    await previous;
    return showInProgress(() => {
        inProgressQueued -= 1;
        endTurn();
    });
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
// id → { failed } of every activity in flight: a record leaves the map when its activity ends, and an awaiter keeps
// the records it watches, so no list of failed ids grows and an earlier failure of another activity is never seen
const pendingActivities = new Map();

const beginActivity = () => {
    const id = ++activitySeq;
    pendingActivities.set(id, { failed: false });
    return id;
};

const endActivity = (id) => {
    pendingActivities.delete(id);
};

const failActivity = (id) => {
    const record = pendingActivities.get(id);
    if (record !== undefined) {
        record.failed = true;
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
    // Snapshot synchronously - the caller's own handler is not in the set yet. Only these activities count: a failure
    // of an activity that had already ended, or that starts later, does not.
    const watched = Array.from(pendingActivities.entries());
    if (watched.length === 0) {
        return true;
    }
    const deadline = Date.now() + timeoutMs;

    while (watched.some(([id]) => pendingActivities.has(id))) {
        if (Date.now() > deadline) {
            console.warn('awaitPendingActivity: timed out waiting for activities ' +
                watched.filter(([id]) => pendingActivities.has(id)).map(([id]) => id).join(', '));
            if (isFunction(errorHandlerFunction)) {
                errorHandlerFunction(messages.pendingActivityTimeout, -3);
            }
            return false;
        }
        await sleep(50);
    }

    return !watched.some(([, record]) => record.failed);
};

const registerCustomComponent = (tag, componentClass, options) => {
    customComponents.set(tag, componentClass);
    customElements.define(tag, componentClass, options);
};

// Text of a value for a log line: JSON when JSON.stringify takes it, else String(value) (circular data, a BigInt), so
// that logging never throws
const str = (data) => {
    try {
        const text = JSON.stringify(data);
        return text === undefined ? String(data) : text;
    } catch (e) {
        try {
            return String(data);
        } catch (e2) {
            return Object.prototype.toString.call(data);
        }
    }
};

// jarvisPush(value): kept for compatibility, the same as push(value) but returns nothing
function jarvisPush(value) {
    mutateBoundArray(this, 'push', [value]);
}

// jarvisSplice(index, count = 1): kept for compatibility, removes count items (nothing when index is missing or past
// the end). jarvisSplice(index, count, value): inserts value at index (the end when index is missing), removes nothing.
function jarvisSplice(index, count, value) {
    const raw = proxies.get(this) ?? this;
    if (value === undefined) {
        if (count === undefined) {
            count = 1;
        }
        if (index === undefined || index >= raw.length) {
            return;
        }
        mutateBoundArray(this, 'splice', [index, count]);
    } else {
        mutateBoundArray(this, 'splice', [index === undefined ? raw.length : index, 0, value]);
    }
}

// The array's proxy, put in place of the array where it is kept: parent[key] when bind() found it there (at any
// depth), else the own property of the bound object (masterRoot) holding it. Written to the raw objects, so no set trap
// runs (a set trap would draw the array a second time). A frozen array or parent is left as it is: bound one-way.
const makeObservable = (masterRoot, data, parent, key) => {
    const raw = proxies.get(data) ?? data;
    if (Array.isArray(raw) && Object.isExtensible(raw)) {
        // Not enumerable: for...in and Object.keys over the array show its items only
        for (const [name, fn] of [['jarvisPush', jarvisPush], ['jarvisSplice', jarvisSplice]]) {
            Object.defineProperty(raw, name, { value: fn, writable: true, configurable: true, enumerable: false });
        }
    }

    if (parent !== undefined) {
        const proxy = observable(data);
        const rawParent = proxies.get(parent) ?? parent;
        // Written to the raw parent, so no set trap runs; a frozen parent keeps the array it has
        if (rawParent[key] === proxy || Reflect.set(rawParent, key, proxy)) {
            return proxy;
        }
        return data;
    }

    // Already a proxy: an array given to control() itself, or a repeated div drawn again
    if (proxies.has(data)) {
        return data;
    }
    const proxy = observable(data);
    const rawRoot = isObjectLike(masterRoot) ? (proxies.get(masterRoot) ?? masterRoot) : undefined;
    if (proxy !== data && rawRoot !== undefined && !Array.isArray(rawRoot)) {
        for (const prop of safeKeys(rawRoot)) {
            if (rawRoot[prop] === data) {
                Reflect.set(rawRoot, prop, proxy);
            }
        }
    }
    return proxy;
};

const getCallbackFunction = (element, masterData) => {
    // First check if there is an element
    if (!element) {
        debugLog('getCallbackFunction: no element');
        return undefined;
    }
    // If the element has a callback, remember it. We will use it while laying out all the
    // child elements
    // A key naming something that is not a function (null, a string, nothing) gives no callback
    let callback = undefined;
    if (element.hasAttribute('data-jarvis-callback')) {
        const optionalData = masterData?.optionalData;
        if (optionalData !== undefined && optionalData !== null) {
            callback = ownValue(optionalData, element.getAttribute('data-jarvis-callback'));
        }
    }

    return isFunction(callback) ? callback : undefined;
};

const doCallback = (target, masterData) => {
    const callback = getCallbackFunction(target, masterData);
    if (callback !== undefined) {
        callback(target);
    }
};

/**
 * Bind an array to a DOM element. We handle it by repeating the element display, once for each element of the array.
 * parent[key] is where bind() found the array (undefined for an array given to control itself).
 */
const bindArray = (element, masterData, data, parent, key) => {
    let eType = element.tagName.toLowerCase();
    // The array's field permissions apply where its rows or repeats are: the table, or the repeated div's parent (looked
    // up before the template leaves the page), never the rest of the page
    let scope = null;
    if (eType === 'tr') {
        scope = element.closest('table');
        bindTable(element, masterData, data, parent, key);
    } else if (eType === 'div') {
        scope = containerPlace(element).parentElement;
        bindDiv(element, masterData, data, parent, key);
    }

    if (scope !== null && isObjectLike(data)) {
        handlePrivConfig(data['privConfig'], undefined, scope);
    }
};

// The masterData a row or div template binds its rows with: the control's, or, for a template with data-jarvis-bd in a
// one-way control, a two-way copy of it. The control's own masterData never changes, so the objects the control binds
// after the template stay one-way whatever the key order.
const repeatMaster = (element, masterData) => {
    if (masterData.biDirectional || !element.hasAttribute('data-jarvis-bd')) {
        return masterData;
    }
    return { ...masterData, biDirectional: true };
};

// Matrix cells, after trim: an integer is an optional sign and digits; a number is an optional sign, digits and at
// most one decimal point (plain notation: no exponent, hex, Infinity or NaN). An empty cell is accepted as null.
const matrixIntegerPattern = /^[+-]?\d+$/;
const matrixNumberPattern = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

const dynamicTableInputValidator = (e) => {
    const targetElement = e.currentTarget;
    const inputVal = targetElement.value;
    const origVal = getData(targetElement, '__origVal');
    const inputType = getData(targetElement, '__dataType');
    const dataElement = getData(targetElement, '__item');
    if (inputType === 'integer' || inputType === 'number') {
        const trimmed = inputVal.trim();
        const pattern = (inputType === 'integer') ? matrixIntegerPattern : matrixNumberPattern;
        // A type="number" cell holding text the browser cannot read (1-2, 1e) has the value '': refused, not emptied
        const badInput = targetElement.validity !== undefined && targetElement.validity.badInput;
        const refused = badInput || (trimmed !== '' && !pattern.test(trimmed));
        if (refused) {
            // The previous value comes back on the page and stays in v
            setValue(targetElement, origVal);
            return;
        }
        setData(targetElement, '__origVal', inputVal);
    }
    // Stored as a Number for integer and number cells (an emptied cell stores null), else as the input's string.
    // On a two-way matrix the write is an assignment, and the set trap runs the callback.
    const outer = pendingEdit;
    const edit = { receiver: dataElement, key: 'v', ran: false };
    pendingEdit = edit;
    try {
        if (inputType === 'integer' || inputType === 'number') {
            const trimmed = inputVal.trim();
            dataElement.v = (trimmed === '') ? null : Number(trimmed);
        } else {
            dataElement.v = inputVal;
        }
    } finally {
        pendingEdit = outer;
    }
    // The table's data-jarvis-callback, once per accepted edit, with the cell as at bind time
    const callback = getData(targetElement, '__cellCallback');
    if (callback !== undefined && !edit.ran) {
        callback(targetElement.closest('td') ?? targetElement);
    }
};

const isMatrixTable = (element) => element.tagName.toLowerCase() === 'table' && element.hasAttribute('data-jarvis-dynamic-array');

// A matrix bound to parent[prop] (a matrix table inside a bound element). With data-jarvis-bd on the table or on the
// control, the matrix is made observable and its proxy takes its place in the parent, as a nested object's does.
const bindNestedMatrix = (element, masterData, parent, prop, value) => {
    if (value.type !== 'jarvisMatrix') {
        return;
    }
    let matrix = value;
    if ((masterData.biDirectional || element.hasAttribute('data-jarvis-bd')) && isPlainObject(value)) {
        const proxy = observable(value);
        const rawParent = proxies.get(parent) ?? parent;
        if (proxy !== value && (rawParent[prop] === proxy || Reflect.set(rawParent, prop, proxy))) {
            matrix = proxy;
        }
    }
    bindDynamicTable(element, masterData, matrix);
};

// Links of a two-way matrix still drawn as linked (a later draw of its table makes them stale)
const liveMatrixLink = (value) => {
    const link = matrixLinks.get(value);
    return (link !== undefined && getData(link.table, '__matrixDraw') === link.draw) ? link : undefined;
};

// Draws a two-way matrix table again from its matrix (callbacks as at the first bind); a matrix with no data array
// leaves the table empty
const redrawMatrix = (table) => {
    const matrix = getData(table, '__matrix');
    if (matrix === undefined || matrix === null) {
        return;
    }
    bindMatrix(table, getData(table, '__masterData'), matrix, true);
};

// A two-way matrix (or a matrix holding one, at any depth) set to null, or replaced by a value that is not a plain
// object: its table is emptied and the old matrix no longer changes the page
const clearMatrixOf = (value) => {
    const link = liveMatrixLink(value);
    if (link !== undefined && value === link.matrix) {
        link.table.replaceChildren();
        setData(link.table, '__matrix', undefined);
        setData(link.table, '__matrixDraw', link.draw + 1);
    }
};

// The set trap's part for a two-way matrix: receiver is the matrix, its data array or one of its items. Returns true
// when the assignment has been handled here.
const matrixAssigned = (link, receiver, key, value) => {
    const { table, matrix } = link;
    if (receiver === matrix) {
        if (key === 'data' || key === 'rowElements' || key === 'colElements') {
            redrawMatrix(table);
            return true;
        }
        return false;
    }
    if (Array.isArray(receiver)) {
        // An item replaced, added or removed through an index or length
        redrawMatrix(table);
        return true;
    }
    if (key !== 'v') {
        return false;
    }
    if (link.cell === undefined) {
        // An item that had no cell: drawing again shows it where it now belongs, unless its r or c names no row or
        // column element (it has no place in the table: nothing to draw)
        if (matrixItemPlaced(matrix, receiver)) {
            redrawMatrix(table);
        }
        return true;
    }
    if (value === undefined) {
        // An item with v undefined has no cell (as when the matrix is drawn): the matrix is drawn again without it
        redrawMatrix(table);
        return true;
    }
    // The cell shows the assigned value as given (no type check: an assignment is trusted); during a user edit the
    // cell already shows what was typed. The callback runs once, with the cell's td.
    const cell = link.cell;
    const editing = pendingEdit !== undefined && pendingEdit.receiver === receiver && pendingEdit.key === 'v';
    markEditCallback(receiver, 'v');
    if (!editing) {
        if (cell.tagName.toLowerCase() === 'input') {
            setValue(cell, value);
            setData(cell, '__origVal', value);
        } else {
            cell.textContent = value ?? '';
        }
    }
    const callback = getCallbackFunction(table, getData(table, '__masterData'));
    if (callback !== undefined) {
        callback(cell.closest('td') ?? cell);
    }
    return true;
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

// The row or column element whose value is `value`, or null; a missing or non-array list is taken as empty
const getMatrixElement = (value, elementArray) => {
    if (!Array.isArray(elementArray)) {
        return null;
    }
    for (const element of elementArray) {
        if (isObjectLike(element) && element['value'] === value) {
            return element;
        }
    }

    return null;
};

// The row or column elements of a matrix by value: the first element with each value (as getMatrixElement finds it)
const matrixElementIndex = (elementArray) => {
    const index = new Map();
    if (Array.isArray(elementArray)) {
        for (const element of elementArray) {
            if (isObjectLike(element) && !index.has(element['value'])) {
                index.set(element['value'], element);
            }
        }
    }
    return index;
};

// Whether a matrix item has a place in the table: its r and c name a row and a column element of the matrix
const matrixItemPlaced = (matrix, item) => isObjectLike(item)
    && getMatrixElement(item.r, matrix.rowElements) !== null && getMatrixElement(item.c, matrix.colElements) !== null;

const bindMatrix = (element, masterData, data, redraw) => {
    const rowAttribute = 'r';
    const colAttribute = 'c';

    // Two-way (data-jarvis-bd on the table or on the control, and the matrix observable): assignments to the matrix,
    // its data array and the items' v change the table
    const twoWay = proxies.has(data) && (masterData.biDirectional || element.hasAttribute('data-jarvis-bd'));
    let draw = undefined;
    if (twoWay) {
        draw = (getData(element, '__matrixDraw') ?? 0) + 1;
        setData(element, '__matrixDraw', draw);
        setData(element, '__matrix', data);
        setData(element, '__masterData', masterData);
        matrixLinks.set(data, { table: element, matrix: data, draw, cell: undefined });
        const rawMatrix = proxies.get(data);
        if (Array.isArray(rawMatrix.data)) {
            const items = observable(rawMatrix.data);
            if (rawMatrix.data !== items) {
                Reflect.set(rawMatrix, 'data', items);
            }
            matrixLinks.set(items, { table: element, matrix: data, draw, cell: undefined });
            const rawItems = proxies.get(items);
            for (let i = 0; i < rawItems.length; i++) {
                const item = observableItem(rawItems[i]);
                rawItems[i] = item;
                if (isObjectLike(item)) {
                    matrixLinks.set(item, { table: element, matrix: data, draw, cell: undefined });
                }
            }
        }
    }

    // A data array that is missing or is not an array draws nothing
    const dataArray = data['data'];
    if (!Array.isArray(dataArray)) {
        if (redraw) {
            element.replaceChildren();
        }
        return;
    }

    // Record the column types, if they are specified
    const rowElements = data['rowElements'];
    const colElements = data['colElements'];

    if ((!Boolean(rowAttribute)) || (!Boolean(colAttribute)) || (!Boolean(dataArray))) {
        return;
    }

    // Now process the array data. Row and column elements and the items are looked up by value through maps (the
    // first element with a value, the first item with an (r, c) pair), so a large matrix is drawn in linear time.
    const rowIndex = matrixElementIndex(rowElements);
    const colIndex = matrixElementIndex(colElements);
    const cells = new Map();
    const rowArray = [];
    const colArray = [];
    const rowSeen = new Set();
    const colSeen = new Set();
    for (const val of dataArray) {
        if (!isObjectLike(val)) {
            continue;
        }
        let byCol = cells.get(val[rowAttribute]);
        if (byCol === undefined) {
            byCol = new Map();
            cells.set(val[rowAttribute], byCol);
        }
        if (!byCol.has(val[colAttribute])) {
            byCol.set(val[colAttribute], val);
        }
        const valElement = val['v'];
        if ((val[rowAttribute] === undefined) || (val[colAttribute] === undefined) || (valElement === undefined)) {
            continue;
        }

        // An item whose r or c names no row or column element (or with no rowElements / colElements) is not shown;
        // it stays in data
        const rowElement = rowIndex.get(val[rowAttribute]) ?? null;
        const colElement = colIndex.get(val[colAttribute]) ?? null;
        if (rowElement === null || colElement === null) {
            continue;
        }

        if (!rowSeen.has(rowElement)) {
            rowSeen.add(rowElement);
            rowArray.push(rowElement);
        }

        if (!colSeen.has(colElement)) {
            colSeen.add(colElement);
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

    const cellOf = { element, data, draw, twoWay, readOnly, callback };
    const rowTr = new Map();
    for (const rowElement of rowArray) {
        const tableRow = document.createElement('tr');
        const rowName = document.createElement('td');
        rowName.textContent = rowElement.name ?? '';
        tableRow.append(rowName);
        for (const colElement of colArray) {
            // The first item at (r, c) shows in the cell; when its v is undefined the cell is blank, as when no item
            // is there (an assignment of v = undefined draws the matrix again the same way)
            const dataJarvis = cells.get(rowElement.value)?.get(colElement.value) ?? null;
            tableRow.append(matrixCell(cellOf, dataJarvis, colElement));
        }
        rowTr.set(rowElement, tableRow);

        tableBody.append(tableRow);
        if (callback !== undefined) {
            callback(tableRow);
        }
    }

    if (twoWay) {
        // What push and pop on the data array need to change one cell, not draw the matrix again: the row and column
        // elements by value, the drawn rows and columns, the first item at each (r, c), and how many shown items
        // brought in each row and column element
        const rowCount = new Map();
        const colCount = new Map();
        const counted = new WeakMap();
        for (const val of dataArray) {
            countMatrixItem({ rowIndex, colIndex, rowCount, colCount, counted }, val, 1);
        }
        const colPos = new Map(colArray.map((col, k) => [col, k]));
        const firstAt = new WeakMap();
        for (const [r, byCol] of cells) {
            for (const [c, item] of byCol) {
                firstAt.set(item, [r, c]);
            }
        }
        setData(element, '__matrixLayout', { ...cellOf, rowIndex, colIndex, rowTr, colPos, cells, rowCount, colCount,
            counted, firstAt });
    }
};

// A matrix item that shows in the layout (r, c and v defined, a row and a column element for r and c) counts for its
// row and column element (by step: 1 when it comes in, -1 when it goes); returns [rowElement, colElement] or undefined
const countMatrixItem = (layout, val, step) => {
    if (!isObjectLike(val)) {
        return undefined;
    }
    let placed = layout.counted.get(val);
    if (step > 0) {
        if (val.r === undefined || val.c === undefined || val.v === undefined) {
            return undefined;
        }
        const rowElement = layout.rowIndex.get(val.r);
        const colElement = layout.colIndex.get(val.c);
        if (rowElement === undefined || colElement === undefined) {
            return undefined;
        }
        placed = [rowElement, colElement];
        layout.counted.set(val, placed);
    } else if (placed === undefined) {
        return undefined;
    } else {
        layout.counted.delete(val);
    }
    for (const [map, key] of [[layout.rowCount, placed[0]], [layout.colCount, placed[1]]]) {
        map.set(key, (map.get(key) ?? 0) + step);
    }
    return placed;
};

// The td of a matrix cell: the input (or, read-only, the text) of the item shown there, or the blank cell
const matrixCell = (cellOf, dataJarvis, colElement) => {
    const { element, data, draw, twoWay, readOnly, callback } = cellOf;
    const tableCell = document.createElement('td');
    if (dataJarvis !== null && dataJarvis.v !== undefined) {
        const val = dataJarvis.v;
        if (readOnly) {
            tableCell.append(document.createTextNode(val ?? ''));
            tableCell.setAttribute('align', 'center');
            // Call back for the read-only cell, as for an editable one
            if (callback !== undefined) {
                callback(tableCell);
            }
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
            setData(inputWithVal, '__origVal', val);
            setData(inputWithVal, '__dataType', colElement.type);
            setData(inputWithVal, '__item', dataJarvis);
            setData(inputWithVal, '__cellCallback', callback);
            inputWithVal.addEventListener('change', dynamicTableInputValidator);
        }
        if (twoWay && isObjectLike(dataJarvis)) {
            matrixLinks.set(dataJarvis, {
                table: element, matrix: data, draw,
                cell: readOnly ? tableCell : tableCell.querySelector('input'),
            });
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
    return tableCell;
};

// The td of the drawn matrix at (rowElement, colElement), or undefined
const matrixTd = (layout, rowElement, colElement) => {
    const tr = layout.rowTr.get(rowElement);
    const k = layout.colPos.get(colElement);
    return tr === undefined || k === undefined ? undefined : tr.children[k + 1];
};

// push on the data array of a two-way matrix (items raw[from ...] just added): each new item is made observable and
// linked, and the cell it is the first item of shows it; the matrix is drawn again only when an item brings in a row
// or column element not drawn yet. Returns false when the matrix has to be drawn again.
const matrixPushed = (link, raw, from) => {
    const layout = getData(link.table, '__matrixLayout');
    if (layout === undefined || layout.draw !== link.draw) {
        return false;
    }
    // An item that brings in a row or a column draws the matrix again: known before any cell changes, so that no
    // cell is drawn (and called back) twice
    for (let i = from; i < raw.length; i++) {
        const item = raw[i];
        if (!isObjectLike(item) || item.r === undefined || item.c === undefined || item.v === undefined) {
            continue;
        }
        const rowElement = layout.rowIndex.get(item.r);
        const colElement = layout.colIndex.get(item.c);
        if (rowElement !== undefined && colElement !== undefined
            && (!layout.rowTr.has(rowElement) || !layout.colPos.has(colElement))) {
            return false;
        }
    }
    for (let i = from; i < raw.length; i++) {
        const item = observableItem(raw[i]);
        raw[i] = item;
        if (!isObjectLike(item)) {
            continue;
        }
        matrixLinks.set(item, { table: link.table, matrix: link.matrix, draw: link.draw, cell: undefined });
        const placed = countMatrixItem(layout, item, 1);
        if (placed !== undefined && (!layout.rowTr.has(placed[0]) || !layout.colPos.has(placed[1]))) {
            return false;
        }
        let byCol = layout.cells.get(item.r);
        if (byCol === undefined) {
            byCol = new Map();
            layout.cells.set(item.r, byCol);
        }
        if (byCol.has(item.c)) {
            // Not the first item at (r, c): the cell keeps showing that one
            continue;
        }
        byCol.set(item.c, item);
        layout.firstAt.set(item, [item.r, item.c]);
        if (placed !== undefined) {
            const td = matrixTd(layout, placed[0], placed[1]);
            td?.replaceWith(matrixCell(layout, item, placed[1]));
        }
    }
    return true;
};

// pop on the data array of a two-way matrix (item just removed, the last one): the cell it showed becomes blank; the
// matrix is drawn again only when its row or column element no longer has an item. Returns false when the matrix has
// to be drawn again.
const matrixPopped = (link, item) => {
    const layout = getData(link.table, '__matrixLayout');
    if (layout === undefined || layout.draw !== link.draw) {
        return false;
    }
    if (!isObjectLike(item)) {
        return true;
    }
    const placed = countMatrixItem(layout, item, -1);
    if (placed !== undefined && (layout.rowCount.get(placed[0]) === 0 || layout.colCount.get(placed[1]) === 0)) {
        return false;
    }
    const at = layout.firstAt.get(item);
    if (at !== undefined) {
        // The last item was the first at its (r, c): no other item is there now
        layout.firstAt.delete(item);
        layout.cells.get(at[0])?.delete(at[1]);
        if (placed !== undefined) {
            matrixTd(layout, placed[0], placed[1])?.replaceWith(matrixCell(layout, null, placed[1]));
        }
    }
    matrixLinks.delete(item);
    return true;
};

// A table or div template about to draw the array `keep` (raw; undefined one-way): every other array still linked to it
// (one drawn there before the application put the template markup back, at any path or by another control) is unlinked,
// so that it no longer changes the page; the rows or repeats left from it go and no longer show its items
const takeOverContainer = (container, keep) => {
    if (!unlinkOtherArrays(container, keep)) {
        return;
    }
    const stale = getData(container, '__rows');
    if (stale !== undefined) {
        for (const row of stale) {
            if (repeatOwner.get(row) === container) {
                row.remove();
                releaseRepeat(row);
            }
        }
        noteRows(container, []);
    }
};

// What a row or a repeat is bound to: the item when it is an object, else an empty object, so that a null,
// undefined or primitive item gets a row with empty fields and the rows stay one per item
const rowView = (item) => isObjectLike(item) ? item : {};

const bindTable = (element, masterData, data, parent, key) => {
    const tableElement = element.closest('table');
    // Two-way rows: data-jarvis-bd on the template, or a two-way control
    const twoWay = element.hasAttribute('data-jarvis-bd') || masterData.biDirectional;
    const rowMaster = repeatMaster(element, masterData);
    // If the element has a callback, remember it. We will use it while laying out all the
    // child elements
    const callback = getCallbackFunction(element, rowMaster);

    if (twoWay) {
        const arrayData = makeObservable(masterData.data, data, parent, key);
        setData(tableElement, '__masterData', rowMaster);
        setData(tableElement, '__data', arrayData);
        takeOverContainer(tableElement, proxies.get(arrayData) ?? arrayData);
        linkArrayElement(arrayData, tableElement);
    } else {
        takeOverContainer(tableElement, undefined);
    }

    // First store the original tr element for use in refresh etc.
    setData(tableElement, '__trElement', element.outerHTML);
    setData(tableElement, '__templateName', element.getAttribute('data-jarvis'));
    // The items as they are now: every row is made and listed (and the table is in its drawn state, the anchor in the
    // template's place) before any is bound, so that a callback changing the array goes through the splice path on a
    // list that matches the array (see drawRepeats)
    const items = Array.from(data);
    const rows = [];
    // The rows of an earlier draw are gone: the list is this draw's, and no shift of theirs applies to the new rows
    startRows(tableElement, rows);
    const epoch = editCount(tableElement);
    for (let index = 0; index < items.length; index++) {
        // If our array target is a table, we expect to clone table rows. The item and the index are kept on the
        // row (rowData / rowIndex read them from any element in it).
        const ec = element.cloneNode(true);
        setData(ec, '__item', items[index]);
        setData(ec, '__index', index);
        setData(ec, '__epoch', epoch);
        repeatOwner.set(ec, tableElement);
        unboundRepeats.add(ec);
        element.before(ec);
        rows.push(ec);
    }
    // Rows inserted later are bound with the following numbers, so their radio group names stay unique
    setData(tableElement, '__rowSeq', items.length);
    // A comment stays where the template was: rows added later go there, static rows keep their place
    anchorInPlaceOf(tableElement, element);
    // (A copy of the list: a callback's splice changes the list itself)
    drawRepeats(tableElement, element, rows.slice(), items.map((_, k) => k), rowMaster, data, () => callback);
};

// Repeats made and listed but not bound yet (see drawRepeats)
const unboundRepeats = new WeakSet();

// Binds the repeats a draw or a splice has just made and listed (`made`, in page order, each in unboundRepeats; seqs:
// the number each is bound with): fields, the array's per-row field permissions with the item's withinAccessScope,
// then the data-jarvis-callback (callbackOf(ec)). A callback may change the array: that change has gone through the
// splice path already, on the full list, so a repeat it took out (or bound again in place) is not bound here. A
// callback that throws leaves the others bound; the first error is thrown again at the end.
const drawRepeats = (container, template, made, seqs, masterData, arrayData, callbackOf) => {
    const outerScan = rowTemplateScan;
    rowTemplateScan = template.querySelector(anyTemplateCandidate) !== null;
    const outerFields = rowFields;
    rowFields = { owner: container, list: templateFields(template), template };
    let failed = undefined;
    try {
        for (let k = 0; k < made.length; k++) {
            const ec = made[k];
            if (!unboundRepeats.has(ec) || repeatOwner.get(ec) !== container) {
                continue;
            }
            unboundRepeats.delete(ec);
            try {
                const item = getData(ec, '__item');
                const view = rowView(item);
                if (view === item) {
                    bind(ec, masterData, item, '', seqs[k]);
                }
                if (view.privConfig !== null && isObjectLike(arrayData)) {
                    // The array's field permissions, per row; withinAccessScope is the row's access-scope flag
                    handlePrivConfig(arrayData.privConfig, view.withinAccessScope, ec);
                }
                const callback = callbackOf(ec);
                if (callback !== undefined) {
                    callback(ec);
                }
            } catch (error) {
                failed ??= { error };
            }
        }
    } finally {
        rowTemplateScan = outerScan;
        rowFields = outerFields;
    }
    if (failed !== undefined) {
        throw failed.error;
    }
};

// A new repeat of a div template (its own clone, without the template's id), carrying the item and its index, not yet
// bound
const newDivRepeat = (template, item, index) => {
    const ec = template.cloneNode(true);
    ec.removeAttribute('id');
    setData(ec, '__item', item);
    setData(ec, '__index', index);
    setData(ec, '__epoch', editCount(template));
    // Marked as this template's repeat: a redraw removes these and no other sibling
    repeatOwner.set(ec, template);
    return ec;
};

// Takes a div template out of the page: a comment (<!--jarvis repeats-->) keeps its place and its repeats go before
// it, so the template's fields (required ones included) are not in the form. Returns the anchor (undefined when the
// template is not in the page and has no anchor).
const detachDivTemplate = (element) => {
    let anchor = divAnchor(element);
    if (anchor === undefined && element.parentNode !== null) {
        anchor = document.createComment('jarvis repeats');
        setData(element, '__anchor', anchor);
        setData(anchor, '__template', element);
        element.replaceWith(anchor);
    }
    return anchor;
};

const bindDiv = (element, masterData, data, parent, key) => {
    // Whatever is the div element, just repeate it, binding it with each row of the table
    const twoWay = element.hasAttribute('data-jarvis-bd') || masterData.biDirectional;
    const rowMaster = repeatMaster(element, masterData);
    const callback = getCallbackFunction(element, rowMaster);

    if (twoWay) {
        const arrayData = makeObservable(masterData.data, data, parent, key);
        setData(element, '__masterData', rowMaster);
        setData(element, '__data', arrayData);
        takeOverContainer(element, proxies.get(arrayData) ?? arrayData);
        linkArrayElement(arrayData, element);
    } else {
        takeOverContainer(element, undefined);
    }

    if (storeOf(element, false)?.get('__repeatTemplate') !== true && element.parentNode !== null) {
        // A div that was a section (its list null or missing) becomes the template of this list
        sectionToTemplate(element);
    }
    // Not a place to look for templates of the bound object: its content belongs to the items
    setData(element, '__repeatTemplate', true);
    const anchor = detachDivTemplate(element);
    if (anchor === undefined) {
        return;
    }
    // As in bindTable: the items as they are now, every repeat made and listed before any is bound
    const items = Array.from(data);
    const rows = [];
    // As in bindTable: the list is this draw's, no earlier shift applies to the new repeats
    startRows(element, rows);
    for (let index = 0; index < items.length; index++) {
        const ec = newDivRepeat(element, items[index], index);
        unboundRepeats.add(ec);
        anchor.before(ec);
        rows.push(ec);
    }
    setData(element, '__rowSeq', items.length);
    // As for a table row: the callback sees the repeat bound
    drawRepeats(element, element, rows.slice(), items.map((_, k) => k), rowMaster, data, () => callback);
};

// A div bound as a section (see namedKind) about to become the template of a list assigned at its name: the fields bound
// inside it to the enclosing object are unbound (that object no longer changes them, they no longer write to it), and
// the div shows its markup as written at the first bind (kept when its list was null then), else its form fields
// their default values, so that the repeats start from the template, not from values of the enclosing object
const sectionToTemplate = (div) => {
    for (const el of div.querySelectorAll('*')) {
        const store = storeOf(el, false);
        if (store === undefined) {
            continue;
        }
        const linked = store.get('__buddyData');
        if (linked !== undefined) {
            unlinkBuddy(linked, store.get('__buddyProp'), el);
        }
        const data = store.get('__data');
        if (isObjectLike(data)) {
            unlinkBuddies(data, (bound) => bound === el);
        }
        const options = store.get('__selectOptions');
        if (options !== undefined) {
            dropOptionSelect(options, el);
        }
        clearChange(el);
        el.removeEventListener('click', radioClicked);
        for (const key of Array.from(store.keys())) {
            if (key.startsWith('__')) {
                store.delete(key);
            }
        }
    }
    const markup = getData(div, '__sectionMarkup');
    if (typeof markup === 'string') {
        // The page's own markup, read from the page before any bind wrote into it
        div.innerHTML = markup;
        setData(div, '__sectionMarkup', undefined);
        return;
    }
    for (const el of div.querySelectorAll('input, textarea, select')) {
        if (el.tagName.toLowerCase() === 'select') {
            for (const option of el.options) {
                option.selected = option.defaultSelected;
            }
        } else if (el.type === 'checkbox' || el.type === 'radio') {
            el.checked = el.defaultChecked;
        } else if (el.type !== 'file') {
            el.value = el.defaultValue;
        }
    }
};

// Fills a select from its options array and binds it; returns true when it did (a key that names no array binds
// nothing)
const bindSelect = (element, masterData, data, prop) => {
    const eType = element.tagName.toLowerCase();
    if (eType !== 'select') {
        return false;
    }

    const dataJarvisOptions = element.getAttribute('data-jarvis-options');
    const optionValue = element.getAttribute('data-jarvis-value');
    const optionName = element.getAttribute('data-jarvis-name');

    // If there is no selectOptions in optionalData, then try the same property
    // name in the data record itself
    let selectOptions = undefined;
    if (Boolean(masterData.optionalData)) {
        selectOptions = ownValue(masterData.optionalData, dataJarvisOptions);
    }

    if (selectOptions === undefined) {
        // As of now the only case where optional Data does not contain the select options
        // is a select element in a table row. The data row can be obtained from the td
        // parent of this select element
        const tdParent = element.closest('td');
        if (!Boolean(tdParent)) {
            return false;
        }

        const tdData = rowData(element);
        if (!isObjectLike(tdData)) {
            return false;
        }
        selectOptions = ownValue(tdData, dataJarvisOptions);
    }

    if (!Array.isArray(selectOptions)) {
        return false;
    }

    // Read by the set trap for the select's data-jarvis-callback
    setData(element, '__masterData', masterData);
    if (element.hasAttribute('data-jarvis-bd')) {
        // makeSelectArray refreshes every select bound to this options array (one per table row included)
        setData(element, '__data', data);
        setData(element, '__prop', prop);
        addOptionSelect(proxies.get(selectOptions) ?? selectOptions, element);
    }

    // A row bound again in place (sort, reverse, fill, copyWithin, array[i] = item) whose select already shows this
    // options array, as it is now (every option still the value and name of its entry), keeps its options: only the
    // selection changes
    const rawOptions = proxies.get(selectOptions) ?? selectOptions;
    const keepOptions = rebindingInPlace && getData(element, '__optionsFrom') === rawOptions
        && element.options.length === rawOptions.length
        && snapshotMatches(getData(element, '__optionsSnap'), rawOptions, optionValue, optionName);

    // We are ready to start processing further. Start by removing any existing <option> elements
    // from previous renders
    if (!keepOptions) {
        fillSelect(element, masterData, selectOptions, optionValue, optionName);
        setData(element, '__optionsFrom', rawOptions);
        setData(element, '__optionsSnap', optionsSnapshot(rawOptions, optionValue, optionName));
    }

    // Now initialize the select element: data[prop], the property it is bound to (data is the object that holds it, a
    // nested object for data-jarvis="address.country"). A property the data does not have selects no option.
    let initialValue = undefined;
    if (typeof data === 'object') {
        initialValue = hasOwn(data, prop) ? data[prop] : null;
    } else {
        if (Boolean(data)) {
            initialValue = data;
        }
    }

    if (initialValue !== undefined) {
        setSelectValue(element, initialValue);
    }

    // In case of select, we use data-jarvis to mark which field of the master data needs to be changed when
    // the selection changes. The select's data-jarvis-callback then runs with the select, once per change.
    setChange(element, () => {
        writeBack(element, masterData, data, prop, () => {
            data[prop] = selectedValueOf(element);
        });
    });
    return true;
};

// Set while refreshRepeat binds a row again in place
let rebindingInPlace = false;

// The value and the name an options entry gives its <option>: data-jarvis-value / data-jarvis-name, else value / name;
// null when the entry has neither (own properties only)
const optionValueOf = (dataRow, optionValue) => hasOwn(dataRow, optionValue) ? dataRow[optionValue]
    : (hasOwn(dataRow, 'value') ? dataRow['value'] : null);
const optionNameOf = (dataRow, optionName) => hasOwn(dataRow, optionName) ? dataRow[optionName]
    : (hasOwn(dataRow, 'name') ? dataRow['name'] : null);

// What a select's options were filled from: the value and name of each entry of the options array, as they were then
// (one list shared by the selects filled from the array while it did not change; see optionsSnapshot)
const optionsSnapshots = new WeakMap();

// Whether a snapshot still is the options array as it is now: one value and one name per entry, the same (Object.is)
const snapshotMatches = (snap, rawOptions, optionValue, optionName) => {
    if (snap === undefined || snap.valueKey !== optionValue || snap.nameKey !== optionName
        || snap.list.length !== 2 * rawOptions.length) {
        return false;
    }
    const list = snap.list;
    for (let k = 0; k < rawOptions.length; k++) {
        const entry = rawOptions[k];
        if (!Object.is(list[2 * k], optionValueOf(entry, optionValue))
            || !Object.is(list[2 * k + 1], optionNameOf(entry, optionName))) {
            return false;
        }
    }
    return true;
};

// The snapshot of the options array as it is now (the one kept for it when it still matches)
const optionsSnapshot = (rawOptions, optionValue, optionName) => {
    const kept = optionsSnapshots.get(rawOptions);
    if (snapshotMatches(kept, rawOptions, optionValue, optionName)) {
        return kept;
    }
    const list = new Array(2 * rawOptions.length);
    for (let k = 0; k < rawOptions.length; k++) {
        list[2 * k] = optionValueOf(rawOptions[k], optionValue);
        list[2 * k + 1] = optionNameOf(rawOptions[k], optionName);
    }
    const snap = { valueKey: optionValue, nameKey: optionName, list };
    optionsSnapshots.set(rawOptions, snap);
    return snap;
};

// Fills a select with one option per row of selectOptions (its earlier options go); the select's callback runs for each
const fillSelect = (element, masterData, selectOptions, optionValue, optionName) => {
    for (const option of element.querySelectorAll('option')) {
        option.remove();
    }

    const callback = getCallbackFunction(element, masterData);
    for (const dataRow of selectOptions) {
        const ec = document.createElement('option');

        // We need to populate the select element now
        // We assume that the option value would be called 'id' and the text would be called 'name' in our
        // input data. But we can override it with data-jarvis-value and data-jarvis-name tags
        const value = optionValueOf(dataRow, optionValue);
        if (hasOwn(dataRow, optionValue) || hasOwn(dataRow, 'value')) {
            setData(ec, '__optionValue', value);
        }

        const name = optionNameOf(dataRow, optionName);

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
};

// A select with the multiple attribute: its value is an array
const isMultipleSelect = (el) => el.multiple === true && el.tagName.toLowerCase() === 'select';

// Selects the option of value (compared as strings); in a select with `multiple`, every option whose value is one of
// the array's (a value that is not an array counts as an array of one; null and undefined select none)
const setSelectValue = (select, value) => {
    if (!select.multiple) {
        setValue(select, value);
        return;
    }
    const list = Array.isArray(value) ? value : [value];
    const wanted = new Set(list.filter(v => v !== null && v !== undefined).map(v => String(v)));
    for (const option of select.options) {
        option.selected = wanted.has(option.value);
    }
};

// What a select writes back: the selected option's value (selectedOptionValue); with `multiple`, the array of the
// selected options' values, in option order ([] for none)
const selectedValueOf = (select) => {
    if (!select.multiple) {
        return selectedOptionValue(select);
    }
    const values = [];
    for (const option of select.options) {
        if (option.selected) {
            const store = storeOf(option, false);
            values.push((store !== undefined && store.has('__optionValue')) ? store.get('__optionValue') : option.value);
        }
    }
    return values;
};

// Registers a select bound with data-jarvis-bd to an options array (raw), for makeSelectArray. Held weakly: a select
// removed from the page (a row taken out) is not kept alive by a long-lived options array; the references to selects
// that have gone are dropped when the list has doubled since the last sweep, and by makeSelectArray.
const addOptionSelect = (rawOptions, select) => {
    let entry = optionSelects.get(rawOptions);
    const previous = getData(select, '__selectOptions');
    const ref = getData(select, '__selectRef');
    if (previous === rawOptions && ref !== undefined && entry?.refs.has(ref)) {
        return;
    }
    if (previous !== undefined) {
        dropOptionSelect(previous, select);
    }
    if (entry === undefined) {
        entry = { refs: new Set(), sweepAt: 64 };
        optionSelects.set(rawOptions, entry);
    }
    const own = new WeakRef(select);
    entry.refs.add(own);
    setData(select, '__selectRef', own);
    setData(select, '__selectOptions', rawOptions);
    if (entry.refs.size > entry.sweepAt) {
        for (const other of Array.from(entry.refs)) {
            const el = other.deref();
            if (el === undefined || !el.isConnected || getData(el, '__selectOptions') !== rawOptions) {
                entry.refs.delete(other);
            }
        }
        entry.sweepAt = Math.max(64, 2 * entry.refs.size);
    }
};

// The select is no longer refreshed with the options array (raw) it was registered for
const dropOptionSelect = (rawOptions, select) => {
    const ref = getData(select, '__selectRef');
    if (ref !== undefined) {
        optionSelects.get(rawOptions)?.refs.delete(ref);
        setData(select, '__selectRef', undefined);
    }
};

// The value a select writes back: the selected option's value as given in the options array it was bound with (a
// number stays a number), else (no option selected, or an option the library did not make) the select's value string
const selectedOptionValue = (select) => {
    const option = select.selectedIndex >= 0 ? select.options[select.selectedIndex] : undefined;
    const store = option === undefined ? undefined : storeOf(option, false);
    return (store !== undefined && store.has('__optionValue')) ? store.get('__optionValue') : select.value;
};

// A radio whose option value is optionValue is checked for value: compared as strings, as a select compares them;
// null and undefined check no radio
const radioMatches = (optionValue, value) => value !== null && value !== undefined
    && optionValue !== null && optionValue !== undefined && String(optionValue) === String(value);

// The value a radio stands for: its option's value as given in the options array (a number stays a number), else the
// radio's value attribute
const radioValueOf = (radio) => {
    const option = getData(radio, '__dataOption');
    return (option !== undefined && option !== null) ? option.value : radio.value;
};

// A radio group written in the markup (radios with the same data-jarvis, no data-jarvis-repeat): the radio whose value
// attribute equals data[prop] (compared as strings) is checked, and a click writes its value (a string) back. A missing
// property leaves the markup's choice at the first bind and checks none after that.
const bindStaticRadios = (element, masterData, data, prop, propPath, roots, missing, nameIndex, first) => {
    const selector = `input[type=radio]${jarvisSelector(propPath)}`;
    const group = [];
    for (const root of roots) {
        for (const radio of root.querySelectorAll(selector)) {
            if (!radio.hasAttribute('data-jarvis-repeat') && isBindTarget(radio, root, propPath)) {
                group.push(radio);
            }
        }
    }
    if (group.length === 0 && element.type === 'radio') {
        group.push(element);
    }
    if (repeatOf(group[0]) !== null) {
        nameStaticRadios(group, nameIndex, first);
    }
    const fresh = !boundBefore(group[0]);
    const value = hasOwn(data, prop) ? data[prop] : undefined;
    const callback = getCallbackFunction(element, masterData);
    for (const radio of group) {
        if (!missing) {
            radio.checked = radioMatches(radio.value, value);
        } else if (!fresh) {
            radio.checked = false;
        }
        setData(radio, '__data', data);
        setData(radio, '__masterData', masterData);
        setData(radio, '__radioProp', prop);
        setData(radio, '__radioGroup', group);
        // The same listener is added once, however often the group is bound
        radio.addEventListener('click', radioClicked);
        if (callback !== undefined && !missing) {
            callback(radio);
        }
    }
    if (masterData.biDirectional) {
        addBuddy(data, prop, group[0]);
    }
};

// A radio group written in the markup of a row or div template: every repeat gets its own group name, made as for a
// repeated radio group (the markup's name followed by the bind's index, '_2', '_3', ... added while the name is in use),
// so that checking a radio in one row does not uncheck the radios of another row. The name is free again when the
// row is taken out of the page. A group without a name in the markup keeps none.
const nameStaticRadios = (group, nameIndex, first) => {
    const holder = group[0];
    let base = getData(holder, '__radioBaseName');
    if (base === undefined) {
        base = holder.getAttribute('name');
        setData(holder, '__radioBaseName', base);
    }
    if (base === null || base === '') {
        return;
    }
    const naming = radioGroupNaming(base, '', nameIndex ?? 0, 0, holder);
    for (const radio of group) {
        radio.setAttribute('name', naming.name);
    }
    if (first !== undefined) {
        let anchors = radioAnchorsOf.get(first);
        if (anchors === undefined) {
            anchors = new Set();
            radioAnchorsOf.set(first, anchors);
            radioAnchorsUsed = true;
        }
        anchors.add(holder);
    }
};

const bindRadio = (element, masterData, data, prop, nameIndex, propPath, first, roots, missing) => {
    const radioData = data;
    // The radio button needs to be repeated
    const dataJarvisOptions = element.getAttribute('data-jarvis-options');
    const radioOptions = ownValue(masterData.optionalData, dataJarvisOptions);
    const dataJarvisRepeat = element.getAttribute('data-jarvis-repeat');
    const idGenerator = dataJarvisRepeat;

    if (!Boolean(dataJarvisRepeat)) {
        if (roots !== undefined) {
            bindStaticRadios(element, masterData, data, prop, propPath, roots, missing === true, nameIndex, first);
        }
        return;
    }

    if (!Array.isArray(radioOptions)) {
        return;
    }

    const found = element.closest(jarvisSelector(dataJarvisRepeat));
    if (found === null) {
        return;
    }
    // The repeated element: the template itself at the first bind, else the template a repeat was made from. Binding
    // the group again removes the repeats made earlier and clones the template again, so there is one radio per option.
    const masterElement = radioOwner.get(found) ?? found;
    let anchor = getData(masterElement, '__radioAnchor');
    if (anchor === undefined) {
        // A comment takes the template's place; the repeats go after it
        anchor = document.createComment('jarvis radios');
        setData(masterElement, '__radioAnchor', anchor);
        setData(anchor, '__radioTemplate', masterElement);
        masterElement.replaceWith(anchor);
        const templateRadio = masterElement.querySelector('[type=radio]');
        if (templateRadio !== null && first !== undefined) {
            let paths = radioTemplates.get(first);
            if (paths === undefined) {
                paths = new Map();
                radioTemplates.set(first, paths);
            }
            paths.set(propPath, templateRadio);
            radioTemplatesUsed = true;
            // For release(): the bind that keeps the template
            setData(anchor, '__radioKept', [first, propPath, templateRadio]);
        }
    } else if (anchor.parentNode !== null) {
        for (const sibling of Array.from(anchor.parentNode.children)) {
            if (radioOwner.get(sibling) === masterElement) {
                sibling.remove();
            }
        }
    }

    let lastElement = anchor;
    let firstClone = null;
    // The radios of this group: an assignment and a clear look here, never at other radios of the page with the
    // same name
    const group = [];
    const callback = getCallbackFunction(element, masterData);
    const templateRadio = masterElement.querySelector('[type=radio]');
    const naming = templateRadio === null ? undefined
        : radioGroupNaming(templateRadio.getAttribute('name'), idGenerator, nameIndex, radioOptions.length, anchor);
    if (naming !== undefined && first !== undefined) {
        // Released when `first` (a row, a div repeat) is taken out of the page
        let anchors = radioAnchorsOf.get(first);
        if (anchors === undefined) {
            anchors = new Set();
            radioAnchorsOf.set(first, anchors);
            radioAnchorsUsed = true;
        }
        anchors.add(anchor);
        setData(anchor, '__radioFirst', first);
    }
    for (let index = 0; index < radioOptions.length; ++index) {
        // An option that is not an object (null, a number) gives a radio with no value
        const radioOption = isObjectLike(radioOptions[index]) ? radioOptions[index] : {};
        const ec = masterElement.cloneNode(true);
        radioOwner.set(ec, masterElement);
        const ecRadio = ec.querySelector('[type=radio]');
        if (ecRadio !== null) {
            setValue(ecRadio, radioOption.value);
            setData(ecRadio, '__dataOption', radioOption);
            const ecRadioId = naming.id(index);
            ecRadio.setAttribute('id', ecRadioId);
            ecRadio.setAttribute('name', naming.name);
            ecRadio.classList.add(`${idGenerator}`);
            setData(ecRadio, '__data', radioData);
            setData(ecRadio, '__masterData', masterData);
            setData(ecRadio, '__radioProp', prop);
            setData(ecRadio, '__radioGroup', group);
            group.push(ecRadio);
            // A click writes the option's value back (one listener per radio, on the radio itself)
            ecRadio.addEventListener('click', radioClicked);
            ecRadio.checked = radioMatches(radioOption.value, radioData[prop]);
            firstClone = firstClone ?? ecRadio;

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
        if (firstClone !== null) {
            addBuddy(data, prop, firstClone);
        } else {
            // No radio left: the links to the radios removed above go (a group bound elsewhere stays)
            unlinkBuddies(data, (el, key) => key === prop && !el.isConnected);
        }
    }
};

// Radio group name → a WeakRef to the anchor (the comment in place of the repeated element) of the group the library
// last gave that name, so that a name in use is found without searching the page. An entry whose anchor has gone or
// left the page, or whose group has since taken another name, is free, and is removed when it is looked up. The
// entries of the groups bound in a row or div repeat are removed when the library takes it out of the page
// (releaseRadioNames); a group renamed when bound again gives up its old entry; and when the registry has grown to
// twice its size after the last sweep, every free entry is removed (groups the application removed itself).
const radioNames = new Map();
let radioNamesSweepAt = 256;
// The first root of a bind (a row, a div repeat, the first element of a control) → the anchors of the radio groups
// bound from it
const radioAnchorsOf = new WeakMap();
let radioAnchorsUsed = false;

// The anchor of the group that holds `name` now, or undefined (its entry, if any, is then removed)
const radioNameHolder = (name) => {
    const ref = radioNames.get(name);
    if (ref === undefined) {
        return undefined;
    }
    const holder = ref.deref();
    if (holder !== undefined && holder.isConnected && getData(holder, '__radioName') === name) {
        return holder;
    }
    radioNames.delete(name);
    return undefined;
};

// Removes the entry of name when it is the one of anchor
const dropRadioName = (name, anchor) => {
    if (name !== undefined && radioNames.get(name)?.deref() === anchor) {
        radioNames.delete(name);
    }
};

// The groups bound from `root` (a row or div repeat taken out of the page) no longer hold their names
const releaseRadioNames = (root) => {
    const anchors = radioAnchorsOf.get(root);
    if (anchors === undefined) {
        return;
    }
    radioAnchorsOf.delete(root);
    for (const anchor of anchors) {
        dropRadioName(getData(anchor, '__radioName'), anchor);
    }
};

// The name and the ids of the radios of a group about to be repeated (its earlier radios already removed): the name
// attribute followed by the bind's index ('kind0', 'pick1' in row 1), and ids made of the repeat name, the option's
// index and the bind's index ('kindRepeat10'), as long as no other group the library repeated in the page has that
// name and no element of the page has one of those ids; otherwise '_2', '_3', ... is added to the name and to each
// id until none is in use. So the radios of each group form their own native group, and each label's `for` names
// its own radio, also with two forms (or two groups of one form) written with the same name and repeat name.
const radioGroupNaming = (baseName, idBase, nameIndex, count, anchor) => {
    const name0 = `${baseName}${nameIndex}`;
    const id0 = (index) => `${idBase}${index}${nameIndex}`;
    const inUse = (suffix) => {
        const holder = radioNameHolder(name0 + suffix);
        if (holder !== undefined && holder !== anchor) {
            return true;
        }
        for (let index = 0; index < count; index++) {
            if (document.getElementById(id0(index) + suffix) !== null) {
                return true;
            }
        }
        return false;
    };
    let suffix = '';
    for (let n = 2; inUse(suffix); n++) {
        suffix = `_${n}`;
    }
    const name = name0 + suffix;
    const previous = getData(anchor, '__radioName');
    if (previous !== name) {
        dropRadioName(previous, anchor);
    }
    radioNames.set(name, new WeakRef(anchor));
    setData(anchor, '__radioName', name);
    if (radioNames.size > radioNamesSweepAt) {
        for (const key of Array.from(radioNames.keys())) {
            radioNameHolder(key);
        }
        radioNamesSweepAt = Math.max(256, 2 * radioNames.size);
    }
    return { name, id: (index) => id0(index) + suffix };
};

// A click on a radio of a bound group: the option's own value is written, with its type (a number stays a number), to
// the object the radio was bound to; nothing once that object has been set to null (see clearElement). The clicked
// radio's data-jarvis-callback runs once per click (by the set trap when the object is two-way).
const radioClicked = (event) => {
    if (event.button >= 1) {
        return;
    }
    const elem = event.currentTarget;
    const elemRadioData = getData(elem, '__data');
    if (elemRadioData === undefined || elemRadioData === null) {
        return;
    }
    const prop = getData(elem, '__radioProp');
    writeBack(elem, getData(elem, '__masterData'), elemRadioData, prop, () => {
        elemRadioData[prop] = radioValueOf(elem);
    });
};

// The radios of the group `radio` was repeated in by bindRadio (radio itself when it was not)
const radioGroupOf = (radio) => getData(radio, '__radioGroup') ?? [radio];

/**
 * Bind a particular DOM entity to a data object. We use the data object and run through its properties
 * to bind to the DOM elements. `element` is one Element or, from control, every element that matched.
 * With onlyProp, only that property is bound (an object or an array assigned to it after the first bind).
 * nested is true for the call bind() makes for a nested object: the outer call handles the templates under it.
 * through (the markup paths an object is gone into along, see markupPaths) is handed from a bind to the nested binds it
 * makes; a bind that starts a descent leaves it undefined.
 */
const bind = (element, masterData, data, path, index, onlyProp, nested, through) => {
    if (!isObjectLike(data)) {
        console.error('entered bind without an object data element ' + str(data));
        return;
    }
    // The root object the names under this bind's roots are paths of, for the bind and the binds it makes
    const first = Array.isArray(element) ? element[0] : element;
    const outerFirst = bindRootFirst;
    const outerData = bindRootData;
    bindRootData = rootOfBind(first, data, path);
    bindRootFirst = first;
    try {
        bindObject(element, masterData, data, path, index, onlyProp, nested, through);
    } finally {
        bindRootFirst = outerFirst;
        bindRootData = outerData;
    }
};

const bindObject = (element, masterData, data, path, index, onlyProp, nested, through) => {
    const roots = Array.isArray(element) ? element : [element];
    const first = roots[0];

    // Remembered for the set trap: an object or array assigned to a property later is bound here
    if (onlyProp === undefined && masterData.biDirectional && proxies.has(data)) {
        addBinding(data, { roots: element, masterData, path, index });
    }

    // A value or display element given to control() itself (an input, a textarea, an img, a label without fields)
    // shows the one property its data-jarvis names, as a select given to control() does. The other roots (a form
    // with the same name) are bound as usual; a root field holds no field of its own.
    if (path.length === 0 && nested !== true && controlElements.has(first)) {
        let others = false;
        for (const root of roots) {
            if (!isRootField(root)) {
                others = true;
                continue;
            }
            const name = root.getAttribute('data-jarvis');
            if (name !== null && isSafeKey(name) && (onlyProp === undefined || onlyProp === name)) {
                bindRootField(root, masterData, data, name, index, roots);
            }
        }
        if (!others) {
            return;
        }
    }

    // A row of the template being drawn (bindTable, bindDiv, a batch of inserted rows): the template's lists are used
    const rowBind = nested !== true && rowFields !== undefined && !Array.isArray(element)
        && repeatOwner.get(element) === rowFields.owner;
    // The row and div templates (marked with data-jarvis-bd or data-jarvis-template) under a path the object may not
    // reach, looked for before the rows of this bind are drawn (so that they are not searched) and handled after the
    // loop. A row of a template that holds none is not searched.
    let templateScan = undefined;
    if (nested !== true) {
        if (onlyProp === undefined && (rowTemplateScan !== false || Array.isArray(element))) {
            templateScan = templateCandidates(roots, path.length === 0 ? '' : `${path}.`);
        } else if (isObjectLike(data[onlyProp]) && !Array.isArray(data[onlyProp])) {
            templateScan = templateCandidates(roots, `${path.length === 0 ? '' : `${path}.`}${onlyProp}.`);
        }
    }

    // The fields under the roots, looked for before the rows of this bind are drawn: those whose property the object
    // does not have are cleared and bound to it after the loop. A nested bind uses the list of the bind that called
    // it; a row uses the list made once from its template.
    let fields = undefined;
    if (onlyProp === undefined && first.tagName.toLowerCase() !== 'select') {
        if (nested === true && activeFields !== undefined && (activeFields.roots === element || activeFields === rowFields)) {
            fields = activeFields;
        } else if (rowBind) {
            // A row of the template being drawn: the template's list (a nested bind of this row uses it too)
            fields = rowFields;
        } else {
            fields = { roots: element, list: scanFields(roots, path.length === 0 ? '' : `${path}.`, bindRootData) };
        }
    }
    // A select given to control() itself is bound to one property: the one its data-jarvis names (none selected when the
    // data does not have it; a choice then creates it)
    if (onlyProp === undefined && first.tagName.toLowerCase() === 'select') {
        const name = first.getAttribute('data-jarvis');
        if (name !== null && isSafeKey(name)) {
            bindSelect(first, masterData, data, name);
        }
        return;
    }
    // Every bind sets it before its loop, so a nested bind never sees the list of another bind (no finally needed)
    const outerFields = activeFields;
    activeFields = fields;
    for (let prop in data) {
        // Own properties only; '__proto__', 'constructor' and 'prototype' are never bound (data from JSON.parse may
        // hold them as its own keys)
        if (!hasOwn(data, prop) || !isSafeKey(prop)) {
            continue;
        }
        if (onlyProp !== undefined && prop !== onlyProp) {
            continue;
        }

        let propPath = '';
        if (path.length === 0) {
            propPath = prop;
        } else {
            propPath = `${path}.${prop}`;
        }

        // Use the property name to locate an element with the same id, classname or a data-jarvisui value
        let value = data[prop];

        let target = first;
        if (first.tagName.toLowerCase() !== 'select') {
            target = findTarget(roots, propPath);
            if (target === null) {
                // A radio group bound here before and left with no radio (an empty options array)
                target = radioTemplateAt(roots, first, propPath);
            }
            if (target === null) {
                // A div template bound here before and taken out of the page
                target = detachedTemplateAt(roots, first, propPath);
            }
        }

        // A custom component takes the value as it is, an array or an object included, through render(value)
        const isComponent = Boolean(target) && customComponents.has(target.tagName.toLowerCase());
        // A component and a select with `multiple` take an array as their value: never drawn as rows
        const takesArray = isComponent || (Boolean(target) && isMultipleSelect(target));

        // A matrix table (data-jarvis-dynamic-array) bound to a property: an object there is its matrix; any other
        // value leaves the table as it is
        if (target !== null && (value === null || value === undefined || typeof value === 'object') && isMatrixTable(target)) {
            if (isObjectLike(value) && !Array.isArray(value)) {
                bindNestedMatrix(target, masterData, data, prop, value);
            }
            setData(target, '__bound', true);
            fieldOwners.set(target, { data, prop });
            continue;
        }

        // A row template (a tr) whose data is not an array (null and undefined are handled below): kept out of the page
        // as for a null array, so that an array assigned later is drawn there; never a place for this object's fields
        if (target !== null && !isComponent && value !== null && value !== undefined && !Array.isArray(value)
            && target.tagName.toLowerCase() === 'tr' && !repeatOwner.has(target)
            && namedKind(target, propPath, bindRootData) === 'template') {
            bindEmptyTemplate(target, masterData, propPath, first);
            if (!isObjectLike(value)) {
                continue;
            }
            target = null;
        }

        // An object that is not plain (a Date, a class instance) bound to an element that shows values is shown there as
        // a value, as when it is assigned; elsewhere its fields are bound by their dotted paths
        const objectValue = isObjectLike(value) && (!Array.isArray(value)) && !isComponent
            && (target === null || isPlainObject(value) || !showsValue(target));
        if (objectValue) {
            // Gone into only when a path in the markup continues through propPath (see markupPaths); the paths are
            // collected once per bind that starts a descent (once per template for its rows) and handed to the nested
            // binds. So data that holds a cycle (d.self = d) binds as deep as the markup asks, and no further.
            if (through === undefined) {
                through = rowBind ? (rowFields.through ??= markupPaths([rowFields.template], ''))
                    : markupPaths(roots, onlyProp === undefined ? (path.length === 0 ? '' : `${path}.`)
                        : `${joinPath(path, onlyProp)}.`);
            }
            const rawValue = proxies.get(value) ?? value;
            if (!through.has(propPath) && (onChain(data, rawValue) || !storedPathThrough(first, propPath))) {
                // Not gone into. Two-way, an object that is already observable (the bound object itself in a cycle,
                // an object bound elsewhere) is still put in place as its proxy, so that writing through this
                // property updates the places it is bound; nothing is walked
                const proxy = masterData.biDirectional ? observers.get(rawValue) : undefined;
                if (proxy !== undefined && proxy !== value) {
                    const rawParent = proxies.get(data) ?? data;
                    Reflect.set(rawParent, prop, proxy);
                }
                continue;
            }
            if (target !== null && getData(target, '__emptyTemplate') === true) {
                // A div template kept out of the page because this property was null at an earlier bind: it holds
                // fields, not repeats, and goes back in its place
                setData(target, '__emptyTemplate', false);
                setData(target, '__repeatTemplate', false);
                const anchor = divAnchor(target);
                if (anchor !== undefined) {
                    anchor.replaceWith(target);
                    setData(target, '__anchor', undefined);
                }
                showElement(target);
                arrayContainers.get(first)?.delete(propPath);
            }
            if (masterData.biDirectional && isPlainObject(value)) {
                // A nested object is two-way like the bound object: its proxy takes its place in the parent
                // (written to the raw parent, no set trap), so data.org.name = x reaches the org.name element
                const nested = observable(value);
                const rawParent = proxies.get(data) ?? data;
                if (nested !== value && (rawParent[prop] === nested || Reflect.set(rawParent, prop, nested))) {
                    value = nested;
                }
            }
            descentChain.push(proxies.get(data) ?? data);
            try {
                bind(element, masterData, value, propPath, index, undefined, true, through);
            } finally {
                descentChain.pop();
            }
            continue;
        }

        // An array already bound at this path from these roots (a table or repeated div whose template has been used
        // up; two-way, or one-way by an earlier control): the new array is drawn there in place of the old one
        // (Not when the page holds a fresh template there again, for example markup put back by the application.)
        if (Array.isArray(value) && !takesArray) {
            const container = usedArrayContainer(roots, first, propPath, target);
            if (container !== undefined) {
                redrawBoundArray(container, masterData, value, data, prop);
                continue;
            }
            // A row or repeat found where the template was: its table or div template is drawn again (rows an earlier
            // bind made from roots that are gone, such as the first of two forms the application removed), never
            // used as a template; one drawn by another control (an array given to control itself) is left to it
            const owner = drawnContainer(roots, target);
            if (owner !== undefined) {
                redrawBoundArray(owner, masterData, value, data, prop);
                setArrayContainer(first, propPath, owner);
                continue;
            }
            if (target !== null && repeatOwner.has(target)) {
                continue;
            }
        }

        // null or undefined where an array is bound, or is to be bound, to table rows or a repeated div: the rows /
        // repeats of an earlier array go, and the template is kept out of sight until an array is assigned
        if ((value === null || value === undefined) && !isComponent) {
            const container = usedArrayContainer(roots, first, propPath, target);
            if (container !== undefined) {
                clearBoundArray(container);
                continue;
            }
            // As for an array above
            const owner = drawnContainer(roots, target);
            if (owner !== undefined) {
                clearBoundArray(owner);
                setArrayContainer(first, propPath, owner);
                continue;
            }
            if (target !== null && repeatOwner.has(target)) {
                continue;
            }
            if (target !== null && !repeatOwner.has(target) && namedKind(target, propPath, bindRootData) === 'template') {
                bindEmptyTemplate(target, masterData, propPath, first);
                continue;
            }
        }

        // If we still do not have a target, we skip this property
        if (!Boolean(target)) {
            continue;
        }

        // A div that holds data-jarvis elements (a wrapper, or a template that is not marked as one) or a marked
        // template shows no value: it is left exactly as written
        if (!Array.isArray(value) && !isComponent && target.tagName.toLowerCase() === 'div' && !showsValue(target)) {
            continue;
        }

        // First the special case of 'select' field. For this, we do not need to iterate the properties
        // We can get the field and output mapping directly
        if (target.tagName.toLowerCase() === 'option') {
            continue;
        }

        // A select with its own <option>s (no data-jarvis-options) is bound below like any field; at the first bind
        // undefined leaves the browser's default selection, as for a select filled from an options array
        let keepDefault = false;
        if (target.tagName.toLowerCase() === 'select') {
            if (target !== first && !target.hasAttribute('data-jarvis-options')) {
                keepDefault = value === undefined;
            } else {
                if (doDebug) {
                    debugLog('bindselect called with data', data);
                }
                bindSelect(target, masterData, data, prop);
                if (target !== first) {
                    fieldOwners.set(target, { data, prop });
                }
                // Two-way: assigning to the property changes the selection (not for a select given to control itself)
                if (masterData.biDirectional && target !== first) {
                    addBuddy(data, prop, target);
                }
                continue;
            }
        }

        if (target.tagName.toLowerCase() === 'input') {
            if (target.type === 'radio') {
                bindRadio(target, masterData, data, prop, index, propPath, first, roots);
                continue;
            }
        }

        if (target.tagName.toLowerCase() === 'button') {
            if (target.hasAttribute('data-jarvis-options')) {
                const dataJarvisOptions = target.getAttribute('data-jarvis-options');
                const buttonOptions = ownValue(masterData.optionalData, dataJarvisOptions);
                setData(target, 'options', buttonOptions);
            }
        }

        // If we have a target and the data element is an array, we try to clone the element for each
        // array element
        if (Array.isArray(value) && !takesArray) {
            // The table or the div template the rows / repeats go to (looked for while the row template is in the
            // page), kept so that a later array at this path (assigned, or given to control again) is drawn there
            const container = arrayContainerOf(target);
            bindArray(target, masterData, value, data, prop);
            if (container !== undefined) {
                setArrayContainer(first, propPath, container);
            }
            continue;
        }

        setData(target, '__data', data);
        if (!keepDefault) {
            setElementValue(target, value, masterData);
        }
        setChangeHandler(target, masterData, data, prop);

        if (masterData.biDirectional) {
            addBuddy(data, prop, target);
        }

        setData(target, '__masterData', masterData);
        doCallback(target, masterData);
    }

    // The fields whose property the object does not have: cleared and bound to this object
    if (fields !== undefined) {
        bindMissingFields(roots, first, masterData, data, path, index, fields);
    }
    activeFields = outerFields;

    // Two-way: row and div templates under a path the object does not reach (an object on the way that is null,
    // undefined, not an object or missing, or a missing last property) are kept out of sight for a later assignment
    if (templateScan !== undefined) {
        captureUnreachableTemplates(roots, first, masterData, data, path, templateScan);
    }
};

// Whether el, a root of control() (controlElements), is a value or display element that shows one property itself: an
// input (not a radio, file input or button), a textarea, an img, or a label with no data-jarvis element inside
const isRootField = (el) => {
    if (!controlElements.has(el)) {
        return false;
    }
    const eType = el.tagName.toLowerCase();
    if (eType === 'input') {
        return el.type !== 'radio' && !valuelessInputTypes.has(el.type);
    }
    if (eType === 'textarea' || eType === 'img') {
        return true;
    }
    return eType === 'label' && el.querySelector('[data-jarvis]') === null;
};

// Binds a root field (isRootField) to data[name] as bind() binds a field to a property: the value shown, edits written
// back, two-way assignments shown, the data-jarvis-callback run. A property the data does not have, or holds an object
// or an array, is bound as a missing field (bindMissingField): an edit creates it.
const bindRootField = (target, masterData, data, name, index, roots) => {
    const raw = proxies.get(data) ?? data;
    const value = hasOwn(raw, name) ? data[name] : undefined;
    if (!hasOwn(raw, name) || Array.isArray(value) || isPlainObject(value)) {
        bindMissingField(target, masterData, data, name, name, index, target, roots);
        return;
    }
    setData(target, '__data', data);
    setElementValue(target, value, masterData);
    setChangeHandler(target, masterData, data, name);
    if (masterData.biDirectional) {
        addBuddy(data, name, target);
    }
    setData(target, '__masterData', masterData);
    doCallback(target, masterData);
};

// The template radio of a group bound at propPath from these roots whose template has been taken out of the page,
// or null
const radioTemplateAt = (roots, first, propPath) => {
    if (!radioTemplatesUsed) {
        return null;
    }
    const paths = radioTemplates.get(first);
    const radio = paths === undefined ? undefined : paths.get(propPath);
    if (radio === undefined) {
        return null;
    }
    const repeat = radio.getAttribute('data-jarvis-repeat');
    const template = repeat ? radio.closest(jarvisSelector(repeat)) : null;
    const anchor = template === null ? undefined : getData(template, '__radioAnchor');
    return (anchor !== undefined && roots.some(root => root.contains(anchor))) ? radio : null;
};

// The div template an array at propPath was drawn in (or kept for, see bindEmptyTemplate) by an earlier bind from these
// roots, now out of the page with its anchor in one of the roots; else null
const detachedTemplateAt = (roots, first, propPath) => {
    const container = arrayContainers.get(first)?.get(propPath);
    if (container === undefined || isTable(container) || divAnchor(container) === undefined) {
        return null;
    }
    // Drawn since by an array given to control() itself: left to it (see usedArrayContainer)
    if (arrayControlContainers.has(container) && arrayControlDraw !== container) {
        return null;
    }
    return containerWithin(roots, container) ? container : null;
};

// What valueAt gives for a path the object does not have
const noValue = Symbol('noValue');

// The value root (an object, read through its raw object) has at a dotted path; noValue when an object on the way is
// missing or is not an object, or the last one does not have the property
const valueAt = (root, path) => {
    let value = root;
    for (const part of path.split('.')) {
        if (!isObjectLike(value)) {
            return noValue;
        }
        const raw = proxies.get(value) ?? value;
        if (!hasOwn(raw, part)) {
            return noValue;
        }
        value = raw[part];
    }
    return value;
};

/*
 * Sections, templates and wrappers. A named element (one with data-jarvis) between a field and the root it is bound
 * from is one of three things, decided by namedKind, the one rule every path uses:
 * - a wrapper: it holds fields by their full path (data-jarvis="address" around "address.street"); never a template;
 * - a repeat template: a tr (whatever its data), a div marked data-jarvis-template or data-jarvis-bd, or a div whose
 *   data (the value the bound object has at its name) is an array; its content belongs to the items;
 * - a section: any other element (a div whose data is null, missing or not an array, a section, fieldset, label, ...):
 *   transparent, its fields are fields of the enclosing object. Never hidden or removed for its own name.
 * The data is read from the root object of the bind (the control's object, or a row's item), so the answer does not
 * depend on the order of the keys.
 */
const namedKind = (el, name, root) => {
    const eType = el.tagName.toLowerCase();
    if ((eType !== 'tr' && eType !== 'div') || el.hasAttribute('data-jarvis-unbound')) {
        // data-jarvis-unbound on a tr or div: a static row or block (named for handle()), never a template
        return 'section';
    }
    if (isWrapper(el, name)) {
        return 'wrapper';
    }
    if (eType === 'tr' || isMarkedTemplate(el) || storeOf(el, false)?.get('__repeatTemplate') === true) {
        return 'template';
    }
    if (root === undefined) {
        // No object to read (the fields of a row template, listed once for every row): a section until a row shows
        // otherwise
        return 'section';
    }
    const value = valueAt(root, name);
    if (Array.isArray(value)) {
        return 'template';
    }
    if ((value === null || value === undefined) && el.querySelector('[data-jarvis]') !== null
        && !storeOf(el, false)?.has('__sectionMarkup')) {
        // A list that is null for now may come later: the markup as written is kept, so that the div can become the
        // template of that list as it was written (see sectionToTemplate)
        setData(el, '__sectionMarkup', el.innerHTML);
    }
    return 'section';
};

// The object the data-jarvis names under the first root of the bind in progress are paths of (the control's object or
// a row's item, raw), set by bind() for its descent
let bindRootFirst = undefined;
let bindRootData = undefined;

// The root object of a bind from `first` of data at path: data itself at the root path; the one of the bind in progress
// for a nested bind; else the object control() bound two-way there, or the item of the row `first` is
const rootOfBind = (first, data, path) => {
    if (path.length === 0) {
        return proxies.get(data) ?? data;
    }
    if (bindRootFirst === first) {
        return bindRootData;
    }
    const bound = controlRoots.get(first) ?? storeOf(first, false)?.get('__item');
    return bound === undefined ? undefined : (proxies.get(bound) ?? bound);
};

// The root elements of the control() calls made on objects (a matrix included): the fields inside one of them belong to
// that control, never to a control on an element around it
const controlElements = new WeakSet();

// Where el (data-jarvis="path", under root) stands for the object bound from root (root object rootData): 0 when it is
// not one of its fields (marked data-jarvis-unbound; inside a row or div repeat, a radio repeat, a template the library
// keeps or a repeat template (see namedKind); another control's root or inside one), 1 when it is a field inside a
// section, 2 when it is a field outside any section. A repeated radio counts from outside its repeated element.
// kinds, optional: a Map element → kind, kept for one scan. asField: el's own mark as another control's root (or as a
// row) is not looked at (where would el stand if it were a plain field).
const fieldPlace = (el, root, path, rootData, kinds, asField) => {
    if (el.hasAttribute('data-jarvis-unbound') || (asField !== true && el !== root && controlElements.has(el))) {
        return 0;
    }
    const released = releasedRefs.length !== 0;
    if (released && (releasedParts.has(el) || releasedParts.has(root))) {
        // Released (see release()): the binds made before it no longer reach it
        return 0;
    }
    let a = el.parentElement;
    const repeat = el.getAttribute('data-jarvis-repeat');
    if (repeat !== null && el.type === 'radio') {
        const repeated = el.closest(jarvisSelector(repeat));
        if (repeated !== null && repeated !== root && root.contains(repeated)) {
            a = repeated.parentElement;
        }
    }
    let place = 2;
    for (; a !== null && a !== root; a = a.parentElement) {
        if (repeatOwner.has(a) || radioOwner.has(a) || controlElements.has(a)
            || storeOf(a, false)?.get('__repeatTemplate') === true || (released && releasedParts.has(a))) {
            return 0;
        }
        const owner = a.getAttribute('data-jarvis');
        if (owner !== null && !path.startsWith(headOf(owner) + '.')) {
            let kind = kinds?.get(a);
            if (kind === undefined) {
                kind = namedKind(a, owner, rootData);
                kinds?.set(a, kind);
            }
            if (kind === 'template') {
                return 0;
            }
            if (kind === 'section') {
                place = 1;
            }
        }
    }
    return a === root ? place : 0;
};

// Whether el (data-jarvis="propPath", under root) is where bind() binds that property: a field of the object bound
// from root (see fieldPlace)
const isBindTarget = (el, root, propPath) => fieldPlace(el, root, propPath, bindRootData) !== 0;

// Whether candidate comes before current in page order (any candidate comes before none)
const precedes = (candidate, current) => current === null
    || (current.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_PRECEDING) !== 0;

// The element bind() binds data[prop] to: among the data-jarvis="propPath" elements under roots that are fields of the
// bound object (see fieldPlace), the first in page order outside every section, else the first inside a section; null
// when there is none. So a property shown both in a section and outside one (a header total and a total inside a list
// that is null for now) is bound where it is shown outside.
const findTarget = (roots, propPath) => {
    const selector = jarvisSelector(propPath);
    let found = null;
    let foundPlace = 0;
    for (const root of roots) {
        let candidate = root.querySelector(selector);
        if (candidate === null) {
            continue;
        }
        let place = fieldPlace(candidate, root, propPath, bindRootData);
        if (place === 0 && controlNotes !== undefined) {
            noteOtherControl(candidate, root, propPath);
        }
        if (place !== 2) {
            let best = place === 1 ? candidate : null;
            for (const el of root.querySelectorAll(selector)) {
                if (el === candidate) {
                    continue;
                }
                const elPlace = fieldPlace(el, root, propPath, bindRootData);
                if (elPlace === 0 && controlNotes !== undefined) {
                    noteOtherControl(el, root, propPath);
                }
                if (elPlace === 2) {
                    best = el;
                    place = 2;
                    break;
                }
                if (elPlace === 1 && best === null) {
                    best = el;
                    place = 1;
                }
            }
            candidate = best;
        }
        if (candidate !== null && (place > foundPlace || (place === foundPlace && precedes(candidate, found)))) {
            found = candidate;
            foundPlace = place;
        }
    }
    return found;
};

// Makes target one of the elements that show data[prop]: the set trap writes an assigned value to each of them (the
// same object in two rows, or in two places of a form). One element is kept as it is, several in a Set (in the order
// they were bound). An element shows one property of one object: bound to another, it leaves the one it showed before.
// Elements that have left the page are dropped when the Set has doubled since its last sweep (a template drawn again,
// markup put back by the application), so that adding one costs the same however many there are.
const addBuddy = (data, prop, target) => {
    const store = storeOf(target, true);
    const before = store.get('__buddyData');
    if (before !== undefined && (before !== data || store.get('__buddyProp') !== prop)) {
        unlinkBuddy(before, store.get('__buddyProp'), target);
    }
    store.set('__buddyData', data);
    store.set('__buddyProp', prop);
    let dataBuddies = buddies.get(data);
    if (dataBuddies === undefined) {
        dataBuddies = new Map();
        buddies.set(data, dataBuddies);
    }
    const current = dataBuddies.get(prop);
    if (current === undefined || current === target) {
        dataBuddies.set(prop, target);
    } else if (current instanceof Set) {
        if (!current.has(target)) {
            current.add(target);
            if (current.size > (current.sweepAt ?? 8)) {
                for (const el of current) {
                    if (!el.isConnected) {
                        current.delete(el);
                    }
                }
                current.sweepAt = Math.max(8, 2 * current.size);
            }
        }
    } else if (!current.isConnected) {
        dataBuddies.set(prop, target);
    } else {
        dataBuddies.set(prop, new Set([current, target]));
    }
};

// el no longer shows data[prop]
const unlinkBuddy = (data, prop, el) => {
    const fields = buddies.get(data);
    const entry = fields?.get(prop);
    if (entry === el) {
        fields.delete(prop);
    } else if (entry instanceof Set && entry.delete(el)) {
        if (entry.size === 0) {
            fields.delete(prop);
        } else if (entry.size === 1) {
            fields.set(prop, entry.values().next().value);
        }
    }
};

// The elements bound to one property (an element, a Set of them, or undefined), as an array
const buddyList = (entry) => entry === undefined ? [] : (entry instanceof Set ? Array.from(entry) : [entry]);

// Removes from the fields of `data` the links to the elements for which test(el, prop) holds
const unlinkBuddies = (data, test) => {
    const fields = buddies.get(data);
    if (!(fields instanceof Map)) {
        return;
    }
    for (const [key, entry] of fields) {
        if (entry instanceof Set) {
            for (const el of entry) {
                if (test(el, key)) {
                    entry.delete(el);
                }
            }
            if (entry.size === 0) {
                fields.delete(key);
            } else if (entry.size === 1) {
                fields.set(key, entry.values().next().value);
            }
        } else if (test(entry, key)) {
            fields.delete(key);
        }
    }
};

// The dotted path of prop under path ('' for the bound object itself)
const joinPath = (path, prop) => path.length === 0 ? String(prop) : `${path}.${String(prop)}`;

// The first root of a bind's roots (one element, or the elements of a control)
const firstRoot = (roots) => Array.isArray(roots) ? roots[0] : roots;

// Whether el is one of roots or inside one of them
const insideRoots = (roots, el) => {
    if (Array.isArray(roots)) {
        for (const root of roots) {
            if (root === el || root.contains(el)) {
                return true;
            }
        }
        return false;
    }
    return roots === el || roots.contains(el);
};

// Two-way: records that `data` (a proxy) is bound at `path` from `roots`, so that an object or array assigned to one
// of its properties later is bound there too. An object bound in several places (two rows, two paths of a form, a
// cycle bound to the depth the markup asks for) has one record per place, kept by first root and path (BindRecords),
// so that adding, finding and removing one costs the same however many there are; binding again at a place (the same
// first root and path) replaces its record. Records whose first root has left the page are dropped when the set has
// doubled since its last sweep.
class BindRecords {
    constructor() {
        // first root → record (one path) or Map(path → record)
        this.byRoot = new Map();
        this.count = 0;
        this.sweepAt = 64;
    }

    add(record) {
        const first = firstRoot(record.roots);
        const at = this.byRoot.get(first);
        if (at === undefined) {
            this.byRoot.set(first, record);
            this.count += 1;
        } else if (at instanceof Map) {
            if (!at.has(record.path)) {
                this.count += 1;
            }
            at.set(record.path, record);
        } else if (at.path === record.path) {
            this.byRoot.set(first, record);
        } else {
            this.byRoot.set(first, new Map([[at.path, at], [record.path, record]]));
            this.count += 1;
        }
    }

    // The records of one first root, as an array
    at(first) {
        const at = this.byRoot.get(first);
        return at === undefined ? [] : (at instanceof Map ? Array.from(at.values()) : [at]);
    }

    all() {
        const list = [];
        for (const at of this.byRoot.values()) {
            if (at instanceof Map) {
                list.push(...at.values());
            } else {
                list.push(at);
            }
        }
        return list;
    }

    // Removes the records of first root `first` for which test(record) holds; returns whether one was removed
    removeAt(first, test) {
        const at = this.byRoot.get(first);
        if (at === undefined) {
            return false;
        }
        if (!(at instanceof Map)) {
            if (test(at)) {
                this.byRoot.delete(first);
                this.count -= 1;
                return true;
            }
            return false;
        }
        let removed = false;
        for (const [path, record] of at) {
            if (test(record)) {
                at.delete(path);
                this.count -= 1;
                removed = true;
            }
        }
        if (at.size === 0) {
            this.byRoot.delete(first);
        } else if (at.size === 1) {
            this.byRoot.set(first, at.values().next().value);
        }
        return removed;
    }

    sweep() {
        for (const first of Array.from(this.byRoot.keys())) {
            if (!first.isConnected) {
                this.removeAt(first, () => true);
            }
        }
        this.sweepAt = Math.max(64, 2 * this.count);
    }
}

// The bindings entry of data as it should be kept: undefined when empty, the record itself when there is one
const settleBindings = (data, set) => {
    if (set.count === 0) {
        bindings.delete(data);
    } else if (set.count === 1) {
        bindings.set(data, set.all()[0]);
    }
};

const addBinding = (data, record) => {
    const current = bindings.get(data);
    if (current === undefined) {
        bindings.set(data, record);
        return;
    }
    if (!(current instanceof BindRecords)) {
        const first = firstRoot(current.roots);
        if ((first === firstRoot(record.roots) && current.path === record.path) || !first.isConnected) {
            bindings.set(data, record);
            return;
        }
        const set = new BindRecords();
        set.add(current);
        set.add(record);
        bindings.set(data, set);
        return;
    }
    current.add(record);
    if (current.count > current.sweepAt) {
        current.sweep();
        settleBindings(data, current);
    }
};

// The bind records of `data`, as an array
const recordsOf = (data) => {
    const current = bindings.get(data);
    return current === undefined ? [] : (current instanceof BindRecords ? current.all() : [current]);
};

// The bind records of `data` from first root `first`, as an array
const recordsAt = (data, first) => {
    const current = bindings.get(data);
    if (current === undefined) {
        return [];
    }
    if (current instanceof BindRecords) {
        return current.at(first);
    }
    return firstRoot(current.roots) === first ? [current] : [];
};

// The record of `data` bound at path from roots (compared by first root), or undefined
const bindingAt = (data, roots, path) => recordsAt(data, firstRoot(roots)).find(record => record.path === path);

// Removes the records of `data` from first root `first` for which test(record) holds; returns whether one was removed
const removeBindingsAt = (data, first, test) => {
    const current = bindings.get(data);
    if (current === undefined) {
        return false;
    }
    if (current instanceof BindRecords) {
        const removed = current.removeAt(first, test);
        if (removed) {
            settleBindings(data, current);
        }
        return removed;
    }
    if (firstRoot(current.roots) === first && test(current)) {
        bindings.delete(data);
        return true;
    }
    return false;
};

// Removes the records of `data` whose first root is one of `firsts` (a Set); returns whether one was removed
const removeBindingsFrom = (data, firsts) => {
    const current = bindings.get(data);
    if (current === undefined) {
        return false;
    }
    if (!(current instanceof BindRecords)) {
        if (firsts.has(firstRoot(current.roots))) {
            bindings.delete(data);
            return true;
        }
        return false;
    }
    let removed = false;
    if (firsts.size < current.byRoot.size) {
        for (const first of firsts) {
            removed = current.removeAt(first, () => true) || removed;
        }
    } else {
        for (const first of Array.from(current.byRoot.keys())) {
            if (firsts.has(first)) {
                removed = current.removeAt(first, () => true) || removed;
            }
        }
    }
    if (removed) {
        settleBindings(data, current);
    }
    return removed;
};

// The table (for a row template) or the div template an array bound to `target` is drawn in; undefined for any other
// element
const arrayContainerOf = (target) => {
    const eType = target.tagName.toLowerCase();
    if (eType === 'tr') {
        return target.closest('table') ?? undefined;
    }
    return eType === 'div' ? target : undefined;
};

// The table or div template an array at propPath was drawn in by an earlier bind from these roots, when its template
// has been used up: what the page shows there (target) is a row or repeat it made, the div template itself, or
// nothing. Undefined when the page holds a fresh template at that path (markup put back), or no container is known.
const usedArrayContainer = (roots, first, propPath, target) => {
    const container = arrayContainers.get(first)?.get(propPath);
    if (container === undefined || !containerWithin(roots, container)) {
        return undefined;
    }
    // Drawn since by an array given to control() itself (that control took the rows over): left to it, until release()
    if (arrayControlContainers.has(container) && arrayControlDraw !== container) {
        if (target !== null && repeatOwner.get(target) === container) {
            controlNotes?.taken.add(target);
        }
        return undefined;
    }
    return (target === null || target === container || repeatOwner.has(target)) ? container : undefined;
};

// The table or div template whose row or repeat `target` is, when this bind (from roots) may draw there: in roots and
// not drawn by another control (an array given to control itself; noted for control's warning). Undefined otherwise.
const drawnContainer = (roots, target) => {
    const owner = target === null ? undefined : repeatOwner.get(target);
    if (owner === undefined) {
        return undefined;
    }
    if (arrayControlContainers.has(owner) || !containerWithin(roots, owner)) {
        controlNotes?.taken.add(target);
        return undefined;
    }
    return owner;
};

// Remembers, for the binds from `first`, the table or div template the array at propPath is drawn in
const setArrayContainer = (first, propPath, container) => {
    let paths = arrayContainers.get(first);
    if (paths === undefined) {
        paths = new Map();
        arrayContainers.set(first, paths);
    }
    paths.set(propPath, container);
    // Kept on the container too, so that release() can forget it
    let users = getData(container, '__containerOf');
    if (users === undefined) {
        users = [];
        setData(container, '__containerOf', users);
    }
    if (!users.some(([f, p]) => f === first && p === propPath)) {
        users.push([first, propPath]);
    }
};

// The binds that kept a container for a path (setArrayContainer) forget it
const forgetArrayContainer = (container) => {
    const users = storeOf(container, false)?.get('__containerOf');
    if (users === undefined) {
        return;
    }
    for (const [first, path] of users) {
        const paths = arrayContainers.get(first);
        if (paths !== undefined && paths.get(path) === container) {
            paths.delete(path);
        }
    }
    setData(container, '__containerOf', undefined);
};

// Input types that do not show a bound value: their value is a caption or a file selection (multipart reads a file
// input by its data-jarvis name)
const valuelessInputTypes = new Set(['file', 'button', 'submit', 'reset', 'image']);

// An element bind() shows a value in when it is bound to a property: input (not a file input or a button), textarea,
// select, td, label, img, a div that is not a template or a wrapper of fields, a custom component, a matrix table
const showsValue = (target) => {
    const eType = target.tagName.toLowerCase();
    if (eType === 'input') {
        return !valuelessInputTypes.has(target.type);
    }
    if (eType === 'textarea' || eType === 'select' || eType === 'td' || eType === 'label' || eType === 'img') {
        return true;
    }
    if (eType === 'div') {
        return !isMarkedTemplate(target) && storeOf(target, false)?.get('__repeatTemplate') !== true
            && target.querySelector('[data-jarvis]') === null;
    }
    if (eType === 'table') {
        return isMatrixTable(target);
    }
    return customComponents.has(eType);
};

const headOf = (path) => {
    const dot = path.indexOf('.');
    return dot < 0 ? path : path.slice(0, dot);
};

// A field found by scanFields: its path, the path's segments, and the element (null for a row template's field, found
// again in each row when needed)
const fieldEntry = (path, el) => ({ path, segments: path.split('.'), el });

// The fields under roots whose data-jarvis starts with prefix: one entry per path, the element bind() binds that path to
// (see findTarget: outside every section first, else inside one; in root order). rootData: the root object of the bind,
// undefined for the fields of a row template (every named div counts as a section then; each row checks its own).
const scanFields = (roots, prefix, rootData) => {
    const selector = prefix.length === 0 ? '[data-jarvis]' : `[data-jarvis^="${CSS.escape(prefix)}"]`;
    const places = new Map();
    const kinds = new Map();
    const found = [];
    for (const root of roots) {
        for (const el of root.querySelectorAll(selector)) {
            const path = el.getAttribute('data-jarvis');
            const known = places.get(path);
            if ((known !== undefined && known.place === 2) || !showsValue(el)) {
                continue;
            }
            const place = fieldPlace(el, root, path, rootData, kinds);
            if (place === 0) {
                continue;
            }
            if (known === undefined) {
                const entry = fieldEntry(path, el);
                places.set(path, { entry, place });
                found.push(entry);
            } else if (place > known.place) {
                known.entry.el = el;
                known.place = place;
            }
        }
    }
    return found;
};

// The paths bind() goes into an object along: every proper prefix of the data-jarvis paths under roots that start with
// prefix (with an empty prefix, every dotted path): 'a' and 'a.b' for 'a.b.c'. Elements of rows and templates count
// too: a few paths too many cost a walk the markup bounds, never a cycle.
const markupPaths = (roots, prefix) => {
    const selector = prefix.length === 0 ? '[data-jarvis*="."]' : `[data-jarvis^="${CSS.escape(prefix)}"]`;
    const paths = new Set();
    for (const root of roots) {
        for (const el of root.querySelectorAll(selector)) {
            const path = el.getAttribute('data-jarvis');
            for (let k = path.indexOf('.'); k !== -1; k = path.indexOf('.', k + 1)) {
                paths.add(path.slice(0, k));
            }
        }
    }
    return paths;
};

// The raw objects bind() is inside of while it binds a nested object (the visited set of a descent; rows bound on the
// way add theirs to it too)
const descentChain = [];

// The safety net of a descent: whether raw is data (raw or its proxy) or one of the objects on the way down to it
// (descentChain). Such an object (a cycle) is gone into again only for a path an element in the page names, never for
// a path only a template taken out of the page names (storedPathThrough).
const onChain = (data, raw) => raw === (proxies.get(data) ?? data) || descentChain.includes(raw);

// Whether a template bound under propPath from `first` has been taken out of the page (a table template used up by an
// empty or null array, a radio group left with no radio), so that bind() still goes into propPath for it
const storedPathThrough = (first, propPath) => {
    const prefix = `${propPath}.`;
    for (const paths of [arrayContainers.get(first), radioTemplatesUsed ? radioTemplates.get(first) : undefined]) {
        if (paths !== undefined) {
            for (const key of paths.keys()) {
                if (key.startsWith(prefix)) {
                    return true;
                }
            }
        }
    }
    return false;
};

// The fields of a row or div template (the template is the root), each found again in a row when needed
const templateFields = (template) => scanFields([template], '', undefined).map(entry => fieldEntry(entry.path, null));

// The field with data-jarvis="path" under roots that bind() binds (see scanFields), or null
const findField = (roots, path) => {
    let found = null;
    let foundPlace = 0;
    for (const root of roots) {
        for (const el of root.querySelectorAll(jarvisSelector(path))) {
            if (!showsValue(el)) {
                continue;
            }
            const place = fieldPlace(el, root, path, bindRootData);
            if (place === 2) {
                return el;
            }
            if (place === 1 && found === null) {
                found = el;
                foundPlace = place;
            }
        }
    }
    return foundPlace === 0 ? null : found;
};

// While bindTable / bindDiv bind the rows of one template: { owner: the table or div template, list: its fields (from
// the template, without elements) }, so that the rows are not searched one by one
let rowFields = undefined;
// While bind() runs its loop: { roots, list } of its fields, for the nested binds it calls with the same roots
let activeFields = undefined;

// A matrix table with nothing bound to it: emptied, and a two-way matrix drawn there no longer changes it
const emptyMatrixTable = (table) => {
    if (table.firstChild === null && getData(table, '__matrix') === undefined) {
        return;
    }
    table.replaceChildren();
    setData(table, '__matrix', undefined);
    setData(table, '__matrixDraw', (getData(table, '__matrixDraw') ?? 0) + 1);
};

// Whether a field has been bound before (to a value, as a missing field, or under a missing object): every bind of a
// field stores its masterData (bind(), bindSelect, bindMissingField, a two-way matrix); the other cases are marked
// with '__bound'. A field never bound before shows the HTML as written.
const boundBefore = (el) => {
    const store = storeOf(el, false);
    return store !== undefined && (store.has('__masterData') || store.has('__bound'));
};

// A field whose property the bound object does not have, bound to the object, so that an edit writes the property
// into it (and, two-way, an assignment shows it). The first time the field is bound it keeps what the HTML shows
// (value, checked, selected option, text): nothing is copied into the object. Bound before (control() again, a new
// object assigned, a row bound again), it is shown empty as clearElement leaves it, as the old value is stale. A
// select filled from an options array and a radio group have no markup selection to keep: they select none. No
// callback runs.
const bindMissingField = (target, masterData, data, prop, propPath, index, first, roots) => {
    const eType = target.tagName.toLowerCase();
    const fresh = !boundBefore(target);
    if (isDisplayElement(target)) {
        // A td, label, div or img: emptied only when a bind wrote a value into it before (what it shows is then stale);
        // never written, it keeps its markup on every bind. An assignment (two-way) shows the property.
        if (getData(target, '__written') === true) {
            clearElement(target);
        }
        setData(target, '__data', data);
        if (masterData.biDirectional) {
            addBuddy(data, prop, target);
        }
        setData(target, '__masterData', masterData);
        return;
    }
    if (eType === 'table') {
        if (fresh) {
            setData(target, '__bound', true);
        } else {
            emptyMatrixTable(target);
        }
        return;
    }
    if (eType === 'input' && target.type === 'radio') {
        // The group is repeated again with no radio checked; a click writes to data
        bindRadio(target, masterData, data, prop, index, propPath, first, roots, true);
        return;
    }
    if (eType === 'select' && (target === first || target.hasAttribute('data-jarvis-options'))) {
        if (bindSelect(target, masterData, data, prop)) {
            target.selectedIndex = -1;
        }
        if (masterData.biDirectional && target !== first) {
            addBuddy(data, prop, target);
        }
        return;
    }
    if (!fresh) {
        clearElement(target);
    }
    if (eType === 'input' && isSelectInput(target)) {
        storeSelectInputOptions(target, masterData);
    }
    setData(target, '__data', data);
    setChangeHandler(target, masterData, data, prop);
    if (masterData.biDirectional) {
        addBuddy(data, prop, target);
    }
    setData(target, '__masterData', masterData);
};

// After bind()'s loop over data (bound at path): each field (from `fields`) under path whose property data does not
// have is bound to data (see bindMissingField); a field further down, under a property that is missing or is not an
// object (order.addr.city with no addr, or addr null), writes nothing: it keeps what the HTML shows the first time it
// is bound, and is cleared after that, as under an object set to null.
// Templates and wrappers are not fields (see captureUnreachableTemplates for templates).
const bindMissingFields = (roots, first, masterData, data, path, index, fields) => {
    // depth: the number of segments of path; a field under path has at least one more
    let depth = 0;
    if (path.length !== 0) {
        depth = 1;
        for (let k = path.indexOf('.'); k >= 0; k = path.indexOf('.', k + 1)) {
            depth += 1;
        }
    }
    // Read on the raw object: no proxy trap per field
    const raw = proxies.get(data) ?? data;
    const entries = fields.list;
    for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const segments = entry.segments;
        if (segments.length <= depth || (depth !== 0 && !(entry.path.startsWith(path) && entry.path[path.length] === '.'))) {
            continue;
        }
        const head = segments[depth];
        const deep = segments.length > depth + 1;
        if (!isSafeKey(head) || (hasOwn(raw, head) && (!deep || isObjectLike(raw[head])))) {
            continue;
        }
        // The element found by the scan, still under the roots; for a row, its own element with that path
        let el = entry.el;
        if (el === null) {
            el = findField(roots, entry.path);
        } else if (!roots.some(root => root.contains(el))) {
            el = null;
        }
        if (el === null) {
            continue;
        }
        if (!deep) {
            bindMissingField(el, masterData, data, head, entry.path, index, first, roots);
            continue;
        }
        if (!boundBefore(el)) {
            setData(el, '__bound', true);
        } else if (isMatrixTable(el)) {
            emptyMatrixTable(el);
        } else {
            clearElement(el);
        }
    }
};

// A tr or div marked as a repeat template: data-jarvis-bd, or data-jarvis-template (which marks a template without
// making it two-way)
const isMarkedTemplate = (el) => el.hasAttribute('data-jarvis-bd') || el.hasAttribute('data-jarvis-template');

// A tr or div that holds fields of the bound object by their full path (data-jarvis="address" around
// "address.street"): a wrapper, never a template
const isWrapper = (el, path) => el.querySelector(`[data-jarvis^="${CSS.escape(headOf(path) + '.')}"]`) !== null;

// An element that shows a value but is not a form field: td, label, div, img (and the elements bind() writes nothing
// to, such as span or a). A missing property never empties one that no bind wrote a value into.
const isDisplayElement = (el) => {
    const eType = el.tagName.toLowerCase();
    if (eType === 'input' || eType === 'textarea' || eType === 'select' || eType === 'table') {
        return false;
    }
    return !customComponents.has(eType);
};

// A null or undefined array at its first bind: the row template is kept (a table keeps it as for an empty array and
// puts its anchor in its place; a div template is hidden), so that an array assigned later is drawn there
const bindEmptyTemplate = (target, masterData, propPath, first) => {
    let container = target;
    if (target.tagName.toLowerCase() === 'tr') {
        container = target.closest('table');
        const held = container === null ? undefined : getData(container, '__templateName');
        if (container === null || (held !== undefined && held !== target.getAttribute('data-jarvis')
            && rowsAnchor(container) !== undefined)) {
            // No table, or a table that already keeps the row template of another list (one per table): hidden
            hideElement(target);
            return;
        }
        setData(container, '__trElement', target.outerHTML);
        setData(container, '__templateName', target.getAttribute('data-jarvis'));
        anchorInPlaceOf(container, target);
        noteRows(container, []);
    } else {
        // Out of the page, as the template of a drawn array is
        setData(container, '__emptyTemplate', true);
        setData(container, '__repeatTemplate', true);
        detachDivTemplate(container);
        noteRows(container, []);
    }
    setData(container, '__masterData', masterData);
    setData(container, '__data', undefined);
    setArrayContainer(first, propPath, container);
};

// Whether relPath (a dotted path from data) reaches a property data has: every object on the way is there and is an
// object, and the last one has the property (null or undefined included). A path through an array counts as reached.
const reachesProperty = (data, relPath) => {
    const parts = relPath.split('.');
    let value = data;
    for (let i = 0; i < parts.length; i++) {
        if (!isObjectLike(value)) {
            return false;
        }
        if (Array.isArray(value)) {
            return true;
        }
        if (!hasOwn(value, parts[i])) {
            return false;
        }
        value = value[parts[i]];
    }
    return true;
};

// A template bind() keeps for a later array at a path the object does not reach: a tr, or a div marked as a template
// (data-jarvis-bd or data-jarvis-template); not a radio group's repeated element and never a wrapper that holds fields
// of the bound object by their full path. Any other element (a section) is left as written; an array assigned at its
// path later finds it and draws it as a template then.
const isUnreachableTemplate = (el, path) => {
    if (repeatOwner.has(el) || radioOwner.has(el) || getData(el, '__emptyTemplate') === true
        || el.hasAttribute('data-jarvis-unbound') || (el.tagName.toLowerCase() !== 'tr' && !isMarkedTemplate(el))) {
        return false;
    }
    if (el.querySelector(`[data-jarvis-repeat="${CSS.escape(path)}"]`) !== null) {
        return false;
    }
    return !isWrapper(el, path);
};

const anyTemplateCandidate = 'tr[data-jarvis], div[data-jarvis][data-jarvis-bd], div[data-jarvis][data-jarvis-template]';

// While bindTable / bindDiv bind the rows of one template: false when the template holds no element templateCandidates
// would find, so that its rows are not searched one by one (undefined outside such a loop)
let rowTemplateScan = undefined;

// The named tr elements, and the div elements marked as templates (data-jarvis-bd, data-jarvis-template), under roots
// whose data-jarvis starts with prefix (with an empty prefix, any name): { prefix, found: [[root, element], ...] }.
// An unmarked div is not one: it is a section until an array is at its path (namedKind).
const templateCandidates = (roots, prefix) => {
    const start = `[data-jarvis^="${CSS.escape(prefix)}"]`;
    const selector = prefix.length === 0 ? anyTemplateCandidate
        : `tr${start}, div${start}[data-jarvis-bd], div${start}[data-jarvis-template]`;
    const found = [];
    for (const root of roots) {
        for (const el of root.querySelectorAll(selector)) {
            found.push([root, el]);
        }
    }
    return { prefix, found };
};

// Two-way: the row and div templates (from templateCandidates) whose path data, bound at basePath, does not reach are
// handled as for a null array: rows or repeats drawn there earlier go, and a template not drawn yet is kept out of
// sight, so that an array assigned later is drawn there
const captureUnreachableTemplates = (roots, first, masterData, data, basePath, scan) => {
    const { prefix, found } = scan;
    const skip = basePath.length === 0 ? 0 : basePath.length + 1;
    const wanted = (path) => (prefix.length === 0 || path.startsWith(prefix)) && !reachesProperty(data, path.slice(skip));
    const containers = arrayContainers.get(first);
    if (containers !== undefined) {
        // Rows or repeats this bind drew before, for an object that no longer reaches their path (missing included)
        for (const [path, container] of containers) {
            const old = getData(container, '__data');
            if (old !== undefined && old !== null && wanted(path) && containerWithin(roots, container)
                && !arrayControlContainers.has(container)) {
                clearBoundArray(container);
            }
        }
    }
    for (const [root, el] of found) {
        const path = el.getAttribute('data-jarvis');
        // Still in the page (a row template drawn by the loop is not), under a path the object does not reach because
        // an object on the way is null or not an object. A path that is only missing from the data leaves a template
        // outside every row and repeat where it is, untouched: it may be the root of another control, or a template for
        // an array assigned later. Inside a row or a repeat, a missing list is a null one.
        if (wanted(path) && root.contains(el) && (!missingPath(data, path.slice(skip)) || withinRepeat(el, root))
            && isUnreachableTemplate(el, path) && fieldPlace(el, root, path, bindRootData) !== 0) {
            bindEmptyTemplate(el, masterData, path, first);
        } else if (root.contains(el) && !repeatOwner.has(el)) {
            // Left where it is: a null assigned at its path later takes it out (see templateInPlaceAt)
            let paths = templatesInPlace.get(first);
            if (paths === undefined) {
                paths = new Set();
                templatesInPlace.set(first, paths);
            }
            paths.add(path);
        }
    }
};

// The first root of a bind → the paths of the row and div templates its binds left in the page (a key missing at the
// bind); looked up before the page is searched, so that a null assigned where no template was left costs nothing
const templatesInPlace = new WeakMap();

// Whether el is inside a row or a div repeat the library made (root, the root of the bind, included)
const withinRepeat = (el, root) => {
    for (let a = el.parentElement; a !== null; a = a.parentElement) {
        if (repeatOwner.has(a)) {
            return true;
        }
        if (a === root) {
            return false;
        }
    }
    return false;
};

// Whether relPath (a dotted path from data) is missing from data: a property on the way, or the last one, is not there
// (as opposed to an object on the way that is null, undefined or not an object)
const missingPath = (data, relPath) => {
    let value = data;
    for (const part of relPath.split('.')) {
        if (!isObjectLike(value) || Array.isArray(value)) {
            return false;
        }
        if (!hasOwn(value, part)) {
            return true;
        }
        value = value[part];
    }
    return false;
};

/**
 * Sets the value of a DOM element to the data given
 */
// An <input is="select-input">: its options (data-jarvis-options, from the options of control or, in a table row, from
// the row's item) are stored as its 'options' data. Without options nothing is stored; the input still shows its value.
const storeSelectInputOptions = (element, masterData) => {
    const dataJarvisOptions = element.getAttribute('data-jarvis-options');
    let selectOptions = undefined;
    if (Boolean(masterData?.optionalData)) {
        selectOptions = ownValue(masterData.optionalData, dataJarvisOptions);
    }

    if (selectOptions === undefined) {
        // As of now the only case where optional Data does not contain the select options
        // is a select element in a table row. The data row can be obtained from the td
        // parent of this select element
        const tdParent = element.closest('td');
        if (!Boolean(tdParent)) {
            return;
        }

        const tdData = rowData(element);
        selectOptions = ownValue(tdData, dataJarvisOptions);
    }
    if (selectOptions !== undefined) {
        if (element.hasAttribute('data-jarvis-bd')) {
            selectOptions = observable(selectOptions);
        }
        setData(element, 'options', selectOptions);
    }
};

const isSelectInput = (target) => target.getAttribute('is') === 'select-input';

// What an img shows for null or undefined without data-jarvis-noimage: a light grey picture, inline (no file to ship)
const noImage = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">' +
    '<rect width="64" height="64" fill="#e9ecef"/><path d="M14 46l12-14 8 9 6-7 10 12z" fill="#adb5bd"/>' +
    '<circle cx="42" cy="22" r="5" fill="#adb5bd"/></svg>');

const setElementValue = (target, value, masterData) => {
    let eType = target.tagName.toLowerCase();
    if ((eType === 'input') || (eType === 'textarea')) {
        if (isSelectInput(target)) {
            // Custom HTML element; with no options it shows the bound name as text
            storeSelectInputOptions(target, masterData);
        }
        if (target.type === 'file') {
            // The browser lets a script only clear a file selection: null, undefined and '' clear it, any other value
            // is ignored (setting it would throw InvalidStateError)
            if (value === null || value === undefined || value === '') {
                target.value = '';
            }
        } else if (target.type === 'checkbox') {
            if (value === true || value > 0) {
                target.checked = true;
            } else {
                target.checked = false;
            }
        } else if (value instanceof Date) {
            // A date, datetime-local or time input gets the ISO form it accepts; other inputs String(value)
            setValue(target, dateInputValue(target.type, value) ?? displayString(value));
        } else {
            setValue(target, value);
        }
    } else if (eType === 'select') {
        // The option whose value is String(value) is selected; null, undefined or a value no option has selects
        // none (selectedIndex -1), unless an option has the value ''. With `multiple`: each option of the array.
        setSelectValue(target, value);
    } else if (eType === 'td') {
        setTdText(target, value, masterData);
        setData(target, '__written', true);
    } else if (eType === 'label') {
        target.textContent = (value === null || value === undefined) ? '' : displayString(value);
        setData(target, '__written', true);
    } else if (eType === 'div') {
        // HTML-escaped, then line breaks become <br>; undefined leaves the div as it is; false shows 'false', as in a td
        if (value !== undefined) {
            setEscapedContent(target, value === false ? 'false' : value, true);
            setData(target, '__written', true);
        }
    } else if (eType === 'img') {
        if (value != null)
            target.setAttribute('src', 'data:image/jpeg;base64, ' + value);
        else
            target.setAttribute('src', target.getAttribute('data-jarvis-noimage') ?? noImage);
        setData(target, '__written', true);
    } else if (customComponents.has(eType)) {
        // Custom component
        target.render(value);
    }
};

const setTdText = (target, value, masterData) => {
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
            // The options of the row (a td in a table row), else of the control; no options, no mapping
            const optionalData = masterData?.optionalData;
            const valueMapperContents = ownValue(optionalData, valueMapper);
            // Value mapper contents ought to be an array: the first entry whose from equals the value (compared as
            // strings) gives the text. null and undefined match only an entry whose from is null; an entry with a
            // null or undefined from matches no other value.
            if (Array.isArray(valueMapperContents)) {
                const empty = value === null || value === undefined;
                const text = empty ? undefined : displayString(value);
                for (const vmc of valueMapperContents) {
                    if (!isObjectLike(vmc)) {
                        continue;
                    }
                    const from = vmc['from'];
                    if (empty ? from === null : (from !== null && from !== undefined && displayString(from) === text)) {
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
            setChange(target, () => writeBack(target, masterData, data, prop, () => {
                data[prop] = !!target.checked;
            }));
        } else {
            setChange(target, () => writeBack(target, masterData, data, prop, () => {
                if (isSelectInput(target)) {
                    // <input is="select-input">: the option with the typed name sets the { name, value } pair; an
                    // emptied input clears it. Text no option has is refused: the input shows the bound name again,
                    // nothing is written and no callback runs.
                    const typed = target.value;
                    const stored = getData(target, 'options');
                    const options = Array.isArray(stored) ? stored : [];
                    const match = options.find(o => isObjectLike(o) && o.name === typed);
                    if (match) {
                        data.name = match.name;
                        data.value = match.value;
                    } else if (typed === '') {
                        data.name = '';
                        data.value = '';
                    } else {
                        setValue(target, hasOwn(data, prop) ? data[prop] : '');
                        return false;
                    }
                } else if (target.type === 'number') {
                    // Text the browser cannot read as a number (1-2, 1e) is refused: the input shows the bound value
                    // again, nothing is written and no callback runs. An emptied input writes null.
                    if (target.validity !== undefined && target.validity.badInput) {
                        setElementValue(target, hasOwn(data, prop) ? data[prop] : undefined, masterData);
                        return false;
                    }
                    data[prop] = target.value === '' ? null : Number(target.value);
                } else {
                    data[prop] = target.value;
                }
            }));
        }
    } else if (eType === 'select') {
        // A select with its own <option>s (no data-jarvis-options): the selected option's value string ('' for none)
        setChange(target, () => writeBack(target, masterData, data, prop, () => {
            data[prop] = selectedValueOf(target);
        }));
    } else if (customComponents.has(eType)) {
        setChange(target, () => writeBack(target, masterData, data, prop, () => {
            data[prop] = target.value;
        }));
    }
};

// The table whose row template (out of the page, all its rows gone) has data-jarvis="name", else the div template
// (out of the page, its anchor in it) with that name; undefined when there is none
const tableOfTemplate = (name) => {
    for (const table of document.querySelectorAll('table')) {
        if (getData(table, '__templateName') === String(name) && rowsAnchor(table) !== undefined) {
            return table;
        }
    }
    const walker = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_COMMENT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const template = node.data === 'jarvis repeats' ? getData(node, '__template') : undefined;
        if (template !== undefined && template.getAttribute('data-jarvis') === String(name)
            && divAnchor(template) === node) {
            return template;
        }
    }
    return undefined;
};

// Whether el is a field another control bound (an element that shows a value, bound to a property), not a control
// root, a row or repeat, or a template
const isBoundField = (el) => !controlElements.has(el) && !repeatOwner.has(el)
    && storeOf(el, false)?.get('__repeatTemplate') !== true && showsValue(el) && boundBefore(el);

// Whether el, a field another control bound, is linked to a property that control's object has (an
// <input data-jarvis="customer"> of an order form whose order has `customer`)
const ownedByOtherControl = (el) => {
    const owner = fieldOwners.get(el);
    const store = storeOf(el, false);
    const held = owner?.data ?? store?.get('__data') ?? store?.get('__buddyData');
    const raw = proxies.get(held) ?? held;
    if (!isObjectLike(raw) || Array.isArray(raw)) {
        return false;
    }
    const name = el.getAttribute('data-jarvis') ?? '';
    const prop = owner?.prop ?? store.get('__prop') ?? store.get('__buddyProp')
        ?? name.slice(name.lastIndexOf('.') + 1);
    return hasOwn(raw, prop);
};

// A field another control bound that becomes a root of this control (see controlNow): its change and click listeners
// go, and the objects of the other control no longer show anything in it or under it
const takeOverField = (el) => {
    fieldOwners.delete(el);
    unlinkElementsWithin(el);
    clearChange(el);
    el.removeEventListener('click', radioClicked);
    const store = storeOf(el, false);
    if (store !== undefined) {
        const options = store.get('__selectOptions');
        if (options !== undefined) {
            dropOptionSelect(options, el);
        }
        store.delete('__data');
        store.delete('__prop');
    }
};

// The elements control(name, data) binds, out of every element with that name (the set M). B: the fields other
// controls bound (value fields, isBoundField).
//   - data is an array: only a tr, a div (or a table) can draw it; any other element is skipped (noted in notTemplate)
//   - when M holds an element outside B, only the elements outside B are bound, and all of B is skipped
//   - when every element is in B, an element linked to a property its control's object has is skipped; the others are
//     taken over (takeOverField) and bound
const controlElementsOf = (all, data, notes) => {
    let candidates = all;
    if (Array.isArray(data)) {
        candidates = all.filter((el) => {
            const eType = el.tagName.toLowerCase();
            if (eType === 'tr' || eType === 'div' || eType === 'table') {
                return true;
            }
            notes.notTemplate.push(el);
            return false;
        });
    }
    const fields = new Set();
    for (const el of candidates) {
        if (isBoundField(el)) {
            fields.add(el);
        }
    }
    if (fields.size === 0) {
        return candidates;
    }
    if (fields.size < candidates.length) {
        notes.skipped.push(...fields);
        return candidates.filter(el => !fields.has(el));
    }
    const elements = [];
    for (const el of candidates) {
        if (ownedByOtherControl(el)) {
            notes.skipped.push(el);
        } else {
            takeOverField(el);
            elements.push(el);
        }
    }
    return elements;
};

// What one control() call leaves to other controls, warned about once when it returns (see control): the elements of
// its name it skipped (controlElementsOf), and the elements at its own paths, whose property its data has, that it
// does not bind because another control bound them first (a field-like root of another control, the rows another
// control drew)
let controlNotes = undefined;

// For findTarget: el (data-jarvis="propPath" under root, not a field of this bind) belongs to another control, as a
// field-like root of it or a row it drew, and would be a field of this bind otherwise
const noteOtherControl = (el, root, propPath) => {
    if (controlNotes === undefined || el === root || controlNotes.taken.has(el)) {
        return;
    }
    const owner = repeatOwner.get(el);
    const otherRoot = controlElements.has(el) && showsValue(el);
    if (!otherRoot && !(owner !== undefined && arrayControlContainers.has(owner))) {
        return;
    }
    if (fieldPlace(el, root, propPath, bindRootData, undefined, true) !== 0) {
        controlNotes.taken.add(el);
    }
};

// The tables and div templates an array given to control() itself is drawn in: their rows belong to that control, so
// a control bound later on an element around them neither unlinks nor draws them
const arrayControlContainers = new WeakSet();
// The container control() is drawing an array given to it in. The mark stays through the redraws of that array (sort,
// reverse, fill, assignment of an item); only release() takes it off. A bind of an object neither draws nor clears a
// marked container (usedArrayContainer, drawnContainer).
let arrayControlDraw = undefined;

// A short description of an element for a console message: <input id="x" data-jarvis="name">
const describeElement = (el) => {
    const id = el.getAttribute('id');
    return `<${el.tagName.toLowerCase()}${id ? ` id="${id}"` : ''} data-jarvis="${el.getAttribute('data-jarvis')}">`;
};

/**
 * Define a controller to bind together a DOM object and a data object
 */
const control = (selector, data, options) => {
    const outerNotes = controlNotes;
    const notes = { skipped: [], notTemplate: [], taken: new Set() };
    controlNotes = notes;
    try {
        return controlNow(selector, data, options, notes);
    } finally {
        controlNotes = outerNotes;
        // One warning per call for each kind, naming the first element (always, not only with startDebug())
        const more = (n) => n > 1 ? ` (and ${n - 1} more)` : '';
        if (notes.skipped.length !== 0) {
            console.warn(`jarvisui: control('${String(selector)}') skips ${describeElement(notes.skipped[0])}`
                + `${more(notes.skipped.length)}: it is a field of another bound element `
                + '(a control name must not be used as a field name inside another bound form)');
        }
        if (notes.notTemplate.length !== 0) {
            console.warn(`jarvisui: control('${String(selector)}') skips ${describeElement(notes.notTemplate[0])}`
                + `${more(notes.notTemplate.length)}: an array is drawn in a tr or div template, not in this element`);
        }
        if (notes.taken.size !== 0) {
            const first = notes.taken.values().next().value;
            console.warn(`jarvisui: control('${String(selector)}') does not bind ${describeElement(first)}`
                + `${more(notes.taken.size)}: another control bound it first and keeps it `
                + '(give one of them another name)');
        }
    }
};

const controlNow = (selector, data, options, notes) => {
    // The fields of other bound elements are left to them, unless nothing else has the name (controlElementsOf)
    const elements = controlElementsOf(Array.from(document.querySelectorAll(jarvisSelector(selector))), data, notes);
    // A release() of these elements, or of elements inside them, is over: they are bound again
    clearReleased(elements);
    // An array given to control again: the rows (or div repeats) of the earlier call carry the name, and the table (or
    // div template) they belong to draws the new array from its template. A table whose rows are all gone (an empty
    // array earlier) is found by its template's name.
    let repeated = undefined;
    if (Array.isArray(data)) {
        repeated = elements.length === 0 ? tableOfTemplate(selector) : (repeatOwner.get(elements[0])
            ?? (getData(elements[0], '__repeatTemplate') === true ? elements[0] : undefined));
    }
    if (elements.length === 0 && repeated === undefined) {
        // Every element of the name skipped: the warning names them (see control)
        if (notes.skipped.length === 0 && notes.notTemplate.length === 0) {
            console.error('invalid element passed into control function');
        }
        return;
    }
    // Attribute checks read the first match (a row drawn earlier has the attributes of its template); descendant
    // searches run over every match
    const element = elements[0] ?? (isTable(repeated) ? parseHtmlElement(getData(repeated, '__trElement')) : repeated);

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
        // A frozen object or array is bound one-way (observable leaves it as it is)
        data = observable(data);
        masterData.data = data;
        masterData.biDirectional = proxies.has(data);
    }

    // We check for dynamic tables first - this is detected with the presence of
    // an attribute data-jarvis-dynamic-array
    if (!Array.isArray(data) || element.hasAttribute('data-jarvis-dynamic-array')) {
        markControlRoots(elements);
    }
    if (element.hasAttribute('data-jarvis-dynamic-array')) {
        bindDynamicTable(element, masterData, data);
    } else if (Array.isArray(data)) {
        // If we have an array, we handle it separately. Its table or div template is marked as drawn by this control
        // (see arrayControlContainers).
        const container = repeated ?? arrayContainerOf(element);
        const outerDraw = arrayControlDraw;
        arrayControlDraw = container;
        try {
            if (repeated !== undefined) {
                redrawBoundArray(repeated, masterData, data, undefined, undefined);
            } else {
                bindArray(element, masterData, data);
            }
        } finally {
            arrayControlDraw = outerDraw;
        }
        if (container !== undefined) {
            arrayControlContainers.add(container);
        }
    } else {
        // control() again on the same element with another object: the object bound there before (and what it holds)
        // no longer changes these elements. The same object bound again keeps its links.
        const previous = controlRoots.get(elements[0]);
        if (previous !== undefined && previous !== data) {
            detachWithin(previous, elements);
        }
        if (masterData.biDirectional) {
            controlRoots.set(elements[0], data);
            // The other roots know the first, the key of the binds made from all of them (see releaseRoot)
            storeOf(elements[0], false)?.delete('__controlFirst');
            for (let k = 1; k < elements.length; k++) {
                setData(elements[k], '__controlFirst', elements[0]);
            }
        } else if (previous !== undefined) {
            controlRoots.delete(elements[0]);
        }
        // bind the data object and DOM elements for two-way binding.
        bind(elements, masterData, data, '', 0);
    }

    // Now process any privilege config options: an object's apply to the page; an array's were applied by bindArray
    // where its rows or repeats are
    if (!Array.isArray(data)) {
        handlePrivConfig(data['privConfig']);
    }

    return data;
};

// The elements of a control() on an object (or a matrix) are a boundary: a control on an element around them binds
// nothing inside them. Elements bound by such an outer control before no longer show its objects (two-way).
const markControlRoots = (elements) => {
    for (const el of elements) {
        if (controlElements.has(el)) {
            continue;
        }
        controlElements.add(el);
        unlinkElementsWithin(el);
    }
};

const handlePrivConfigRow = function(privConfig, index) {
    handlePrivConfig(privConfig, undefined, undefined, index);
}

// Field permissions: a configuration value is 'hidden', 'readonly' or 'editable', all upper or all lower case.
// Any other value counts as editable, as before.
const fieldPermission = (value) => {
    if (value === 'HIDDEN' || value === 'hidden') {
        return 'hidden';
    }
    if (value === 'READONLY' || value === 'readonly') {
        return 'readonly';
    }
    return 'editable';
};

/**
 * Applies a field-permission configuration: { displayKey: 'hidden' | 'readonly' | 'editable' } to the elements with
 * data-jarvis-display="displayKey". orgAccess is an optional access-scope flag: false means the record is outside the
 * user's scope (for example another branch, team or tenant), so its editable elements are hidden.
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

    if (typeof privConfig !== 'object') {
        return;
    }
    // Editable first, then readonly, then hidden, whatever the key order: an editable key on a section never undoes the
    // readonly or hidden key of an element inside it
    const keys = Object.keys(privConfig);
    const ordered = [];
    for (const kind of ['editable', 'readonly', 'hidden']) {
        for (const attr of keys) {
            if (fieldPermission(privConfig[attr]) === kind) {
                ordered.push(attr);
            }
        }
    }
    for (const attr of ordered) {
        const displayType = fieldPermission(privConfig[attr]);
        const attrElements = scope ? scope.querySelectorAll(`[data-jarvis-display="${CSS.escape(attr)}"]`) : [];
        if (attrElements.length === 0) {
            continue;
        }

        // Multiple can be there in case the attr in question is in an array
        for (let i = 0; i < attrElements.length; i++) {
            let attrElement = attrElements[i];
            if (index === -1 || index === i) {
                if (displayType === 'hidden') {
                    hideByPermission(attrElement);
                } else if (displayType === 'readonly') {
                    disable(attrElement);
                } else {
                    // Editable for the role; outside the access scope (orgAccess false) it is hidden instead
                    if (orgAccess !== undefined && !orgAccess) {
                        hideByPermission(attrElement);
                    } else {
                        enable(attrElement);
                    }
                }
            }
        }
    }
};

// Hides an element for a field permission, remembering that it did (resetPermissions shows it again)
const hideByPermission = (element) => {
    if (element.style.display !== 'none') {
        hideElement(element);
        setData(element, '__privHidden', true);
    }
};

// Disables an element and its descendants for a readonly permission. Each element given the disabled attribute here is
// marked: a delegated click on it, or inside it, is not passed on (see handle), and resetPermissions enables it again.
const disable = (element) => {
    if (!element.hasAttribute('disabled')) {
        element.setAttribute('disabled', 'disabled');
        setData(element, '__privDisabled', true);
    }
    for (const child of element.children) {
        disable(child);      // Disable children
    }
};

// An editable permission enables the element, also one disabled in the markup: a screen may start disabled and let the
// configuration enable what the user may edit
const enable = (element) => {
    element.removeAttribute('disabled');
    if (storeOf(element, false)?.has('__privDisabled')) {
        setData(element, '__privDisabled', undefined);
    }
    for (const child of element.children) {
        enable(child);           // Enable children
    }
};

// Undoes what field permissions did to a row (or a repeat) and the elements in it: hidden elements are shown and the
// elements they disabled are enabled, so that the configuration can be applied again for another item
const resetPermissions = (root) => {
    for (const el of [root, ...root.querySelectorAll('*')]) {
        const store = storeOf(el, false);
        if (store === undefined) {
            continue;
        }
        if (store.get('__privHidden') === true) {
            store.delete('__privHidden');
            showElement(el);
        }
        if (store.get('__privDisabled') === true) {
            store.delete('__privDisabled');
            el.removeAttribute('disabled');
        }
    }
};

/**
 * Just in case we do not want to bind any data, but just want to handle events related to some DOM elements
 */
// handle's optional last argument: a plain object (never a container, which is an element, document, window, a
// selector string, a NodeList or an array)
const handleOptionsOf = (value) => isPlainObject(value) ? value : undefined;

/**
 * handle(name, events, handler, container?, options?) / handle(name, events, container, handler, options?).
 * options.ignoreRepeatClicks (default true): the second and later clicks of a quick series (click events with
 * detail > 1) do not reach the handler. They keep their default action (a checkbox toggles), except on a button, whose
 * clicks the library always default-prevents. Only click events are guarded.
 */
const handle = (selector, event, thirdParam, fourthParam, fifthParam) => {
    let handler = null;
    let parentDiv = null;
    let options = undefined;
    if (typeof thirdParam === 'function') {
        handler = thirdParam;
        // handle(name, events, handler, options)
        options = handleOptionsOf(fourthParam);
        if (options !== undefined && fifthParam === undefined) {
            parentDiv = null;
        } else {
            parentDiv = fourthParam;
            options = handleOptionsOf(fifthParam);
        }
    } else if (typeof fourthParam === 'function') {
        parentDiv = thirdParam;
        handler = fourthParam;
        options = handleOptionsOf(fifthParam);
    }
    const ignoreRepeatClicks = options?.ignoreRepeatClicks !== false;
    if (!Boolean(parentDiv)) {
        parentDiv = document;
    }
    // No handler function given: nothing to register (it would throw at each event)
    if (!isFunction(handler)) {
        return;
    }

    const elementSelector = jarvisSelector(selector);
    formHandlers.delete(String(event) + '\u0000' + String(selector));
    delegateOff(parentDiv, event, elementSelector);
    delegateOn(parentDiv, event, elementSelector, (e) => {
            if (ignoreRepeatClicks && e.type === 'click' && e.detail > 1) {
                // The second and later clicks of a double or triple click: the handler is not called, and the click
                // does what it does without it (a checkbox still toggles). A button's click is default-prevented as
                // after a handler: a submit button clicked twice does not submit the form on its own.
                if (e.currentTarget.tagName.toLowerCase() === 'button') {
                    e.preventDefault();
                    e.stopPropagation();
                }
                return;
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

const handleMultiple = (selectors, event, handler, parentDiv, options) => {
    if (!Array.isArray(selectors)) {
        return;
    }

    for (const selector of selectors) {
        handle(selector, event, handler, parentDiv, options);
    }
};

// The own keys of an object that may be copied into another object: never '__proto__', 'constructor' or 'prototype',
// which could reach a prototype (data from JSON.parse can hold any of them as its own key)
const isSafeKey = (key) => key !== '__proto__' && key !== 'constructor' && key !== 'prototype';

const safeKeys = (obj) => Object.keys(obj).filter(isSafeKey);

// A form field value: undefined is left out (null is returned for it), null is sent as '' and anything else as it is
// (FormData turns it into a string, or sends a Blob as a file)
const formFieldValue = (value) => value === undefined ? null : (value === null ? '' : value);

// The body of a form-encoded request: the own properties of an object (undefined left out, null sent as ''); a string
// or an array of pairs as URLSearchParams reads them, as before
const formEncoded = (data) => {
    if (data === null || data === undefined) {
        return '';
    }
    if (Array.isArray(data)) {
        const params = new URLSearchParams();
        for (const entry of data) {
            if (Array.isArray(entry) && entry.length === 2) {
                params.append(String(entry[0]), formFieldValue(entry[1]) ?? '');
            } else if (isObjectLike(entry) && hasOwn(entry, 'name') && isSafeKey(String(entry.name))) {
                // { name, value } as a form's serializeArray() gives it
                const value = formFieldValue(entry.value);
                if (value !== null) {
                    params.append(String(entry.name), value);
                }
            } else {
                throw new TypeError('A form-encoded list body takes [name, value] pairs or { name, value } objects; ' +
                    'send other lists as JSON (inputJson: true)');
            }
        }
        return params.toString();
    }
    if (typeof data !== 'object') {
        return new URLSearchParams(data).toString();
    }
    const params = new URLSearchParams();
    for (const key of Object.keys(data)) {
        const value = formFieldValue(data[key]);
        if (value !== null) {
            params.append(key, value);
        }
    }
    return params.toString();
};

/**
 * The HTTP call. Resolves with the parsed body of a 2xx answer (null for an empty body); rejects with
 * {status, responseJSON} otherwise, {status: 0} on a network failure. signal aborts it (a timeout).
 */
const httpPost = async (url, body, contentType, dataType, headers, signal) => {
    const requestHeaders = {};
    if (isObjectLike(headers)) {
        for (const key of safeKeys(headers)) {
            requestHeaders[key] = headers[key];
        }
    }
    if (contentType) {
        requestHeaders['Content-Type'] = contentType;
    }

    let response;
    try {
        response = await globalThis.fetch(url, {
            method: 'POST',
            credentials: 'include',
            headers: requestHeaders,
            body: body,
            signal,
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

// Gives back the request's in-progress share (a no-op when already given back) and ends its activity, whichever throws
const endRequest = (release, activityId) => {
    try {
        release();
    } finally {
        endActivity(activityId);
    }
};

// One send of a fetch (the first, or a confirmed resend), as part of the fetch's activity (activityId), which the
// caller begins and ends
const postInternal = async (url, indata, inputJson, dataType, headers, confirmCallback, showLoadIcon, request,
                            activityId) => {
    let release = noInProgress;
    try {
        if (showLoadIcon) {
            release = await takeInProgressTurn();
        }
        return await postBody(url, indata, inputJson, dataType, headers, confirmCallback, release, request, activityId);
    } finally {
        // On every way out, before the caller's promise settles. handleReturn and handleError give the share back
        // before calling a handler.
        release();
    }
};

const postBody = async (url, indata, inputJson, dataType, headers, confirmCallback, release, request, activityId) => {
    const rawData = indata;
    let contentType = 'application/x-www-form-urlencoded; charset=UTF-8';
    let body;
    if (inputJson) {
        contentType = 'application/json';
        body = JSON.stringify(indata);
    } else {
        // Form encoding handles flat objects only; send nested data with inputJson: true
        body = formEncoded(indata);
    }

    let dt = 'json';
    if (dataType !== undefined)
        dt = dataType;

    let outdata;
    try {
        // Within the command's timeout: a request that runs out of time fails as an HTTP 504 does
        outdata = await withTimeout(commandTimeout(request), (signal) => isFunction(transportFunction)
            ? transportFunction({command: request, url, data: rawData, inputJson, dataType: dt, headers, signal})
            : httpPost(url, body, contentType, dt, headers, signal));
    } catch (error) {
        // The request failed (network, HTTP status, a body that cannot be read, a transport that throws)
        await handleError(error, release, activityId, request);
        return null;
    }
    // Outside the try: an exception of a handler handleReturn calls is not a failure of the request
    return await handleReturn(outdata, confirmCallback, release, activityId, request);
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

// What handleReturn gives back for a confirm answer: the user's decision (yes: the confirm handler resolved with true).
// Module-private, so that no answer data (true, false, a number, a string) is ever taken for a decision.
class ConfirmDecision {
    constructor(answer) {
        this.yes = answer === true;
    }
}

// The confirm questions are put to the user one at a time: a call of the confirm handler waits until the one before it
// has settled (resolved or rejected), so that two commands answered with confirm never open two dialogs at once
let confirmTail = Promise.resolve();
const askConfirm = (message, title) => {
    const handler = confirmHandlerFunction;
    const asked = confirmTail.then(() => handler(message, title));
    confirmTail = asked.then(() => undefined, () => undefined);
    return asked;
};

// release gives back the request's share of the in-progress count (once, whatever the answer)
const handleReturn = async(outdata, confirmCallback, release, activityId = 0, request = undefined) => {
    release();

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
        // Each handler is called whenever it is a function, whether or not the others are registered: an accepted
        // answer is returned, a confirm goes to the confirm handler (for a command that can be confirmed), an
        // unauthorized answer to the logout handler; what is left goes to the error handler, else alert
        if (answer.kind === 'accepted') {
            return answer.raw;
        }
        if (answer.kind === 'confirm' && confirmCallback && isFunction(confirmHandlerFunction)) {
            const title = (answer.title) ? answer.title : answer.code;
            // fetch / multipart send the command again when this resolves with true. The decision goes back on its
            // own channel, never mixed with answer data.
            return new ConfirmDecision(await askConfirm(answer.message, title));
        }
        if (answer.kind === 'unauthorized' && isFunction(logoutHandlerFunction)) {
            await logoutHandlerFunction(answer.message)
        } else if (answer.kind === 'error' && hasFieldErrors(answer.fieldErrors) && fieldErrorHandlerFunction !== undefined) {
            // As for a failed request: field errors go to the field error handler when the command has no onError
            fieldErrorHandlerFunction(answer.fieldErrors, answer.code);
        } else if (isFunction(errorHandlerFunction)) {
            errorHandlerFunction(answer.message, answer.code);
        } else {
            alert(answer.message);
        }
        failActivity(activityId);
        return null;
    }

    // An informational message with a success: the command's onMessage(message, code) takes it when
    // the command has one, otherwise the registered error handler, otherwise alert. An empty message is none.
    if (answer.message !== null && answer.message !== undefined && answer.message !== '') {
        const onMessage = commandMessageHandler(request);
        if (onMessage !== undefined) {
            onMessage(answer.message, answer.code);
        } else if (isFunction(errorHandlerFunction)) {
            errorHandlerFunction(answer.message, answer.code);
        } else {
            alert(answer.message);
        }
    }

    return answer.data;
}

// A failure found on the client side (413, 504): the registered error handler, else alert(message), as for every other
// failure without a handler
const reportClientError = (message, code) => {
    if (isFunction(errorHandlerFunction)) {
        errorHandlerFunction(message, code, undefined, undefined);
    } else {
        alert(message);
    }
};

const handleError = async(thrown, release, activityId = 0, request = undefined) => {
    release();
    failActivity(activityId);
    // A transport may throw anything, null included: that is a failure with no readable body
    const error = isObjectLike(thrown) ? thrown : {};
    const onError = commandErrorHandler(request);
    if (error.status === 413 ) {
        if (onError !== undefined) {
            onError(messages.fileTooLarge, -1, undefined);
            return null;
        }
        reportClientError(messages.fileTooLarge, -1);
    }
    else if (error.status === 504 ) {
        if (onError !== undefined) {
            onError(messages.requestTimedOut, -2, undefined);
            return null;
        }
        reportClientError(messages.requestTimedOut, -2);
    }
    else {
        const answer = (error.responseJSON !== undefined && error.responseJSON !== null)
            ? responseAdapter.read(error.responseJSON, { ok: false, status: error.status })
            : null;
        if (answer !== null && answer !== undefined) {
            // An error body without a message (a framework's own JSON error page, a JSON string): the
            // internalServerError message, with the HTTP status as code when the body has no code either
            const noMessage = answer.message === null || answer.message === undefined || answer.message === '';
            const message = noMessage ? messages.internalServerError : answer.message;
            const code = noMessage && (answer.code === null || answer.code === undefined)
                ? (typeof error.status === 'number' ? error.status : 0) : answer.code;
            if (answer.kind === 'unauthorized' && isFunction(logoutHandlerFunction)) {
                await logoutHandlerFunction(answer.message)
            } else if (onError !== undefined) {
                // A command with onError also receives the field errors
                onError(message, code, answer.fieldErrors);
            } else if (hasFieldErrors(answer.fieldErrors) && fieldErrorHandlerFunction !== undefined) {
                fieldErrorHandlerFunction(answer.fieldErrors, code);
            } else if (isFunction(errorHandlerFunction)) {
                errorHandlerFunction(message, code);
            } else {
                alert(message);
            }
        }
        else {
            // No readable body (a network failure, an HTML error page, an empty body, a body the adapter does not
            // read, a transport that threw something else): the command's onError, else the error handler, else
            // alert. The code is the HTTP status, 0 when there is none (a network failure).
            const code = typeof error.status === 'number' ? error.status : 0;
            if ((code === 401 || code === 403) && isFunction(logoutHandlerFunction)) {
                // Unauthorized without a body to read (an empty body, a login page): the logout handler
                await logoutHandlerFunction(messages.unauthorized);
            } else {
                const message = (code === 401 || code === 403) ? messages.unauthorized : messages.internalServerError;
                if (onError !== undefined) {
                    onError(message, code, undefined);
                } else {
                    reportClientError(message, code);
                }
            }
        }
    }
}

const fetchInternal = async (url, request, data, headers, confirmCallback, showLoadIcon, activityId) =>
    await postInternal(url, data, !!request.inputJson, request.dataType, headers, confirmCallback, showLoadIcon, request,
        activityId);

/* ---------------------------------------------------------------------------------------------
 * Bound arrays: an array bound to table rows or a repeated div (with data-jarvis-bd) is a proxy whose
 * mutating methods change the raw array and then update the page with the least DOM work.
 * ------------------------------------------------------------------------------------------- */

const arrayMutators = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin']);

// proxy → { methodName: function }, so that arr.push === arr.push
const arrayMethodCache = new WeakMap();

const isArrayIndex = (key) => typeof key === 'string' && /^(?:0|[1-9]\d*)$/.test(key) && Number(key) < 4294967295;

// An object item goes into a bound array as its proxy, so the row, rowData and the array share one observable
const observableItem = (value) => (value !== null && typeof value === 'object') ? observable(value) : value;

// The tables and repeated divs an array (its proxy or its raw array) is drawn in, in the order bound; undefined for any
// other array
const boundArrayElements = (arr) => {
    const list = arrayElements.get(proxies.get(arr) ?? arr);
    return list !== undefined && list.length !== 0 ? list : undefined;
};

// Whether the array (its raw array) is still drawn in element
const drawsArray = (raw, element) => arrayElements.get(raw)?.includes(element) === true;

// Links an array (its proxy or its raw array) to a table or div template it has been drawn in. A container it was drawn
// in that has left the document (markup the page replaced) is dropped when it is linked to one in the document.
const linkArrayElement = (arr, element) => {
    const raw = proxies.get(arr) ?? arr;
    const list = arrayElements.get(raw);
    if (list === undefined) {
        arrayElements.set(raw, [element]);
    } else if (!list.includes(element)) {
        const live = (el) => containerPlace(el).isConnected;
        const kept = live(element) ? list.filter(live) : list.slice();
        for (const dropped of list) {
            if (!kept.includes(dropped)) {
                containerArrays.get(dropped)?.delete(raw);
            }
        }
        kept.push(element);
        arrayElements.set(raw, kept);
    }
    let drawn = containerArrays.get(element);
    if (drawn === undefined) {
        drawn = new Set();
        containerArrays.set(element, drawn);
    }
    drawn.add(raw);
};

// The array (its raw array) is no longer drawn in element; its other tables and divs stay
const unlinkArrayElement = (raw, element) => {
    const list = arrayElements.get(raw);
    if (list !== undefined && list.includes(element)) {
        const kept = list.filter(el => el !== element);
        if (kept.length === 0) {
            arrayElements.delete(raw);
        } else {
            arrayElements.set(raw, kept);
        }
    }
    containerArrays.get(element)?.delete(raw);
};

// Every array still linked to a container (whatever path or control drew it there), except `keep` (a raw array), is no
// longer drawn there: a container draws one array. Returns whether one was unlinked.
const unlinkOtherArrays = (container, keep) => {
    const drawn = containerArrays.get(container);
    if (drawn === undefined || drawn.size === 0 || (drawn.size === 1 && drawn.has(keep))) {
        return false;
    }
    let unlinked = false;
    for (const raw of Array.from(drawn)) {
        if (raw !== keep) {
            unlinkArrayElement(raw, container);
            unlinked = true;
        }
    }
    return unlinked;
};

// The start index Array.prototype.splice uses for a start argument
const spliceStart = (start, length) => {
    const relative = Math.trunc(Number(start)) || 0;
    return relative < 0 ? Math.max(length + relative, 0) : Math.min(relative, length);
};

// Runs fn, which binds rows of a container one by one; when many, with the fields of its row or div template listed once
// (as bindTable and bindDiv do), so that each row is not searched for them
const withRowFields = (container, fn, many) => {
    let template = undefined;
    if (many) {
        if (isTable(container)) {
            const html = getData(container, '__trElement');
            template = html === undefined ? undefined : parseHtmlElement(html);
        } else {
            template = container;
        }
    }
    if (template === undefined) {
        fn();
        return;
    }
    const outerFields = rowFields;
    rowFields = { owner: container, list: templateFields(template), template };
    try {
        fn();
    } finally {
        rowFields = outerFields;
    }
};

// A new <tr> from the table's row template, carrying the item and its index, not yet bound
const newTableRow = (table, item, index) => {
    const ec = parseHtmlElement(getData(table, '__trElement'));
    setData(ec, '__item', item);
    setData(ec, '__index', index);
    setData(ec, '__epoch', editCount(table));
    repeatOwner.set(ec, table);
    return ec;
};

// A new repeat of a container: a table row, or a div repeat
const newRepeat = (container, item, index) => isTable(container)
    ? newTableRow(container, item, index) : newDivRepeat(container, item, index);

// Binds one inserted row or div repeat (made and listed by containerSpliceRows) as drawRepeats binds several: fields,
// the array's per-row field permissions with the row's withinAccessScope flag, then the data-jarvis-callback
const bindNewRepeat = (container, masterData, raw, ec, seq) => {
    const item = getData(ec, '__item');
    const view = rowView(item);
    if (view === item) {
        bind(ec, masterData, item, '', seq);
    }
    if (view.privConfig !== null && isObjectLike(raw)) {
        handlePrivConfig(raw.privConfig, view.withinAccessScope, ec);
    }
    const callback = getCallbackFunction(ec, masterData);
    if (callback !== undefined) {
        callback(ec);
    }
};

// Brings the rows of a table, or the repeats of a div template, in line with a splice already made on its raw array:
// the removedCount repeats at start go, insertedCount new ones (raw[start ...]) come in at start, and the indexes of
// the ones after them are numbered again when read. Only the repeats the binding made count (position k is array index
// k); static rows of the tbody and other siblings stay where they are, and every other repeat stays the same DOM node.
const containerSpliceRows = (container, raw, start, removedCount, insertedCount) => {
    if (removedCount === 0 && insertedCount === 0) {
        return;
    }
    const table = isTable(container);
    const rows = repeatsOf(container, start - 1, start, start + removedCount - 1, start + removedCount);
    // Found out of place (the application removed repeats): numbered now, while the list is the page's, not during the
    // change below
    settleIndexes(container);
    // A new repeat goes before the first bound repeat after the removed ones, else before the anchor (the template's
    // place); without either (the anchor taken out of the page), after the bound repeat before them, else at the end
    // of the first tbody
    const before = rows[start + removedCount] ?? (table ? rowsAnchor(container) : divAnchor(container));
    let after = before === undefined ? rows[start - 1] : undefined;
    const tbody = before === undefined && after === undefined && table ? firstTbody(container) : undefined;
    const removed = rows.splice(start, removedCount);
    for (const row of removed) {
        row.remove();
        releaseRepeat(row);
    }
    if (insertedCount > 0 && before === undefined && after === undefined && !tbody) {
        noteRows(container, rows);
        markDirty(container, start);
        return;
    }
    // Repeats are numbered by their place in the list (the application may have taken some out of the page: the list
    // is then shorter than the array, and a new repeat goes at its end)
    const at = Math.min(start, rows.length);
    // The repeats after the removed ones move; the new ones are numbered as they are made
    if (removedCount !== insertedCount) {
        noteShift(container, at + removedCount, insertedCount - removedCount);
    }
    if (insertedCount === 0) {
        noteRows(container, rows);
        compactIndexes(container);
        return;
    }

    // Every new repeat is made, put in the page and listed before any is bound (the items read first), so that a
    // callback that changes the array, reads an index or releases the container finds a list that matches the page
    const seq = getData(container, '__rowSeq') ?? 0;
    setData(container, '__rowSeq', seq + insertedCount);
    const masterData = getData(container, '__masterData');
    const place = (ec) => {
        if (before !== undefined) {
            before.before(ec);
        } else if (after !== undefined) {
            after.after(ec);
            after = ec;
        } else {
            tbody.append(ec);
        }
    };
    if (insertedCount === 1) {
        const ec = newRepeat(container, raw[start], at);
        place(ec);
        rows.splice(at, 0, ec);
        noteRows(container, rows);
        compactIndexes(container);
        bindNewRepeat(container, masterData, raw, ec, seq);
        return;
    }
    const items = raw.slice(start, start + insertedCount);
    const added = [];
    const seqs = [];
    for (let k = 0; k < insertedCount; k++) {
        const ec = newRepeat(container, items[k], at + k);
        unboundRepeats.add(ec);
        place(ec);
        added.push(ec);
        seqs.push(seq + k);
    }
    rows.splice(at, 0, ...added);
    noteRows(container, rows);
    compactIndexes(container);
    const template = isTable(container) ? parseHtmlElement(getData(container, '__trElement')) : container;
    drawRepeats(container, template, added, seqs, masterData, raw, (ec) => getCallbackFunction(ec, masterData));
};

// Runs Array.prototype[name] on the raw array of arr (a bound array's proxy, or a raw array bound by a nested
// path), then updates the page. Returns what the native method returns (arr itself where it returns this).
const mutateBoundArray = (arr, name, args) => {
    const raw = proxies.get(arr) ?? arr;
    const native = Array.prototype[name];
    const elements = boundArrayElements(arr);
    if (elements === undefined) {
        const before = raw.length;
        const plain = native.apply(raw, args);
        // The data array of a two-way matrix: push and pop change the cells of their items, anything else (or an item
        // that brings in or takes out a row or column) draws the matrix again
        const link = liveMatrixLink(arr);
        if (link !== undefined) {
            const done = (name === 'push' && matrixPushed(link, raw, before))
                || (name === 'pop' && (before === 0 || matrixPopped(link, plain)));
            if (!done) {
                redrawMatrix(link.table);
            }
        }
        return plain === raw ? arr : plain;
    }

    let callArgs = args;
    if (name === 'push' || name === 'unshift') {
        callArgs = args.map(observableItem);
    } else if (name === 'splice' && args.length > 2) {
        callArgs = [args[0], args[1], ...args.slice(2).map(observableItem)];
    } else if (name === 'fill' && args.length > 0) {
        callArgs = [observableItem(args[0]), ...args.slice(1)];
    }

    const before = raw.length;
    const previous = (name === 'sort' || name === 'reverse' || name === 'fill' || name === 'copyWithin')
        ? raw.slice() : undefined;
    const result = native.apply(raw, callArgs);

    // Every table and div the array is drawn in (the list as it was: the rows a callback binds are not drawn twice,
    // and a container a callback unlinked is left alone)
    for (const element of elements) {
        if (elements.length === 1 || drawsArray(raw, element)) {
            updateBoundArray(arr, raw, element, name, args, result, before, previous);
        }
    }

    return result === raw ? arr : result;
};

// Brings one table or div an array is drawn in in line with the native method `name` just run on its raw array: the
// rows or repeats a push, pop, shift, unshift or splice adds or removes; a sort, reverse, fill or copyWithin rebinds a
// table's rows in place and draws a div's repeats again
const updateBoundArray = (arr, raw, element, name, args, result, before, previous) => {
    if (name === 'push') {
        containerSpliceRows(element, raw, before, 0, args.length);
    } else if (name === 'unshift') {
        containerSpliceRows(element, raw, 0, 0, args.length);
    } else if (name === 'pop') {
        containerSpliceRows(element, raw, before - 1, before > 0 ? 1 : 0, 0);
    } else if (name === 'shift') {
        containerSpliceRows(element, raw, 0, before > 0 ? 1 : 0, 0);
    } else if (name === 'splice') {
        containerSpliceRows(element, raw, spliceStart(args[0], before), result.length, Math.max(args.length - 2, 0));
    } else if (!isTable(element)) {
        refreshDiv(arr, element);
    } else {
        // sort, reverse, fill, copyWithin: the same rows, rebound in place where the item changed
        refreshRepeats(element, raw, previous, getData(element, '__masterData'));
    }
};

const arrayMethod = (proxy, name) => {
    let methods = arrayMethodCache.get(proxy);
    if (methods === undefined) {
        methods = {};
        arrayMethodCache.set(proxy, methods);
    }
    if (methods[name] === undefined) {
        // An object literal method, so that the function's name is the native one
        methods[name] = { [name](...args) { return mutateBoundArray(proxy, name, args); } }[name];
    }
    return methods[name];
};

// Assignment to an index or to length of a bound array: the array changes once, then every table and div it is drawn
// in follows (as in mutateBoundArray)
const setBoundArray = (target, key, value, receiver, elements) => {
    if (key === 'length') {
        const oldLength = target.length;
        Reflect.set(target, key, value);
        for (const element of elements) {
            if (elements.length !== 1 && !drawsArray(target, element)) {
                continue;
            }
            if (target.length < oldLength) {
                containerSpliceRows(element, target, target.length, oldLength - target.length, 0);
            } else if (target.length > oldLength) {
                // Holes: one empty row or repeat per index, as when the array is drawn
                containerSpliceRows(element, target, oldLength, 0, target.length - oldLength);
            }
        }
        return true;
    }

    if (!isArrayIndex(key)) {
        Reflect.set(target, key, value);
        return true;
    }

    const index = Number(key);
    const oldLength = target.length;
    const item = observableItem(value);
    Reflect.set(target, key, item);
    for (const element of elements) {
        if (elements.length !== 1 && !drawsArray(target, element)) {
            continue;
        }
        if (index < oldLength) {
            refreshRepeat(index, item, element, getData(element, '__masterData'));
        } else {
            // An index past the end: the holes before it get an empty row or repeat each (one per index, as when the
            // array is drawn), so that rows and items stay in step
            containerSpliceRows(element, target, oldLength, 0, index + 1 - oldLength);
        }
    }
    return true;
};

// Removes the two-way links of an object that has been replaced at `path` from `roots` (and of the objects inside
// it that were bound there), so that writing to the old object no longer changes the page
const detachObject = (proxy, roots, path) => {
    const first = firstRoot(roots);
    for (const obj of boundUnder(proxy, roots, path)) {
        removeBindingsAt(obj, first, record => isUnder(record.path, path));
        // Only the fields bound under this place: the object may still be bound elsewhere (another row, another path)
        unlinkBuddies(obj, (el) => isUnder(el.getAttribute('data-jarvis'), path) && insideRoots(roots, el));
    }
};

// Whether a dotted path is `path` or below it
const isUnder = (candidate, path) => candidate !== null
    && (candidate === path || (candidate.startsWith(path) && candidate[path.length] === '.'));

// The objects (proxies) bound under `path` from `roots` that `proxy`, bound at path, leads to: proxy itself and the
// objects it holds, at any depth, that have a bind record at path or below it from these roots (an object met again,
// as in a cycle bound to the depth the markup asks for, is listed once). Arrays are not followed: their rows are
// handled by their table or div. Empty when proxy is not bound at path from roots.
const boundUnder = (proxy, roots, path) => {
    const found = [];
    if (bindingAt(proxy, roots, path) === undefined) {
        return found;
    }
    const first = firstRoot(roots);
    const seen = new Set();
    const walk = (obj) => {
        if (seen.has(obj)) {
            return;
        }
        seen.add(obj);
        if (!recordsAt(obj, first).some(record => isUnder(record.path, path))) {
            return;
        }
        found.push(obj);
        const raw = proxies.get(obj);
        for (const key of Object.keys(raw)) {
            const value = raw[key];
            if (proxies.has(value) && !Array.isArray(value)) {
                walk(value);
            }
        }
    };
    walk(proxy);
    return found;
};

// Removes the two-way links an object (a proxy) and what it holds (nested objects, arrays, their items, at any depth)
// have to the elements inside `within` (one element, or the roots of a control), so that writing to it no longer
// changes them: the bind records of the binds made from there (from `within` itself or from a row or div repeat inside
// it), the fields bound there, the table or repeated div an array is drawn in there. Links to elements elsewhere stay
// (an item moved to another row keeps its new row). Only the objects linked to something inside `within` are gone
// into, so releasing a row whose item holds its parent (item.order = order) does not walk the whole order.
const detachWithin = (proxy, within) => {
    if (!proxies.has(proxy)) {
        return;
    }
    detachState.within = within;
    try {
        detachVisit(proxy, true);
    } finally {
        detachState.within = undefined;
        detachState.firsts = undefined;
        detachState.linked = undefined;
        if (detachState.seen.size !== 0) {
            detachState.seen.clear();
        }
    }
};

// The state of the detachWithin call in progress (it calls nothing outside the library, so it is never re-entered):
// `within`, the objects gone through, and (read from the page only when an object bound in many places is met) the
// first roots of the binds made inside `within` and the elements there linked to an object (object → elements)
const detachState = { within: undefined, seen: new Set(), firsts: undefined, linked: undefined };

const detachScan = () => {
    const roots = Array.isArray(detachState.within) ? detachState.within : [detachState.within];
    const firsts = new Set(roots);
    const linked = new Map();
    for (const root of roots) {
        noteLinked(root, firsts, linked);
        for (const el of root.querySelectorAll('*')) {
            noteLinked(el, firsts, linked);
        }
    }
    detachState.firsts = firsts;
    detachState.linked = linked;
};

const detachVisit = (obj, always) => {
    const { within, seen } = detachState;
    const raw = proxies.get(obj);
    let inside = always;
    if (Array.isArray(raw)) {
        // Its tables and divs inside `within` only: it stays drawn elsewhere
        const elements = arrayElements.get(raw);
        if (elements !== undefined) {
            for (const element of elements.slice()) {
                if (insideRoots(within, element)) {
                    unlinkArrayElement(raw, element);
                    inside = true;
                }
            }
        }
    } else {
        const current = bindings.get(obj);
        if (current instanceof BindRecords) {
            // Bound in many places (an object shared by many rows): only the records and fields inside `within`
            if (detachState.firsts === undefined) {
                detachScan();
            }
            if (removeBindingsFrom(obj, detachState.firsts)) {
                inside = true;
            }
            const els = detachState.linked.get(obj);
            if (els !== undefined) {
                for (const el of els) {
                    unlinkBuddy(obj, storeOf(el, false).get('__buddyProp'), el);
                }
                inside = true;
            }
        } else if (current !== undefined && insideRoots(within, firstRoot(current.roots))) {
            // Bound in one place, inside `within`: every field it has was linked by that bind
            bindings.delete(obj);
            buddies.delete(obj);
            inside = true;
        } else if (buddies.has(obj)) {
            const fields = buddies.get(obj);
            const before = fields.size;
            unlinkBuddies(obj, el => insideRoots(within, el));
            inside = inside || fields.size !== before;
        }
    }
    if (!inside) {
        return;
    }
    let marked = false;
    for (const key in raw) {
        const value = raw[key];
        if (value !== null && typeof value === 'object' && hasOwn(raw, key) && proxies.has(value)
            && (seen.size === 0 || !seen.has(value))) {
            if (!marked) {
                seen.add(obj);
                marked = true;
            }
            seen.add(value);
            detachVisit(value, false);
        }
    }
};

// For detachWithin: el is a first root when the library made it as a row or div repeat; it is linked to the object it
// shows a property of (addBuddy)
const noteLinked = (el, firsts, linked) => {
    if (repeatOwner.has(el) || controlElements.has(el)) {
        firsts.add(el);
    }
    const store = storeOf(el, false);
    const data = store?.get('__buddyData');
    if (data !== undefined) {
        const els = linked.get(data);
        if (els === undefined) {
            linked.set(data, [el]);
        } else {
            els.push(el);
        }
    }
};

// The elements under root (root included) no longer show a property of an object bound two-way: used when root becomes
// the root of its own control() inside the root of another. The elements of a control already bound inside root (an
// inner form bound first) keep their links: they belong to that control.
const unlinkElementsWithin = (root) => {
    // Nor do the rows and repeats of an array given to control() itself (an inner list bound first)
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
        acceptNode: (el) => (el !== root && (controlElements.has(el)
            || (repeatOwner.has(el) && arrayControlContainers.has(repeatOwner.get(el)))))
            ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
    });
    for (let el = root; el !== null; el = walker.nextNode()) {
        const store = storeOf(el, false);
        const data = store?.get('__buddyData');
        if (data !== undefined) {
            unlinkBuddy(data, store.get('__buddyProp'), el);
            store.delete('__buddyData');
            store.delete('__buddyProp');
        }
    }
};

// A table row or div repeat the library made, just taken out of the page: the item it showed (and the objects, arrays
// and items in it) no longer changes it, as detachWithin leaves a row bound to another item, and the names of the radio
// groups bound in it are free again. Links the item has elsewhere (the same item in another row) stay.
const releaseRepeat = (el) => {
    unboundRepeats.delete(el);
    // The stored item (read from the store: getData would also look at the attributes)
    const item = storeOf(el, false)?.get('__item');
    if (item !== null && typeof item === 'object') {
        detachWithin(item, el);
    }
    if (radioAnchorsUsed) {
        releaseRadioNames(el);
    }
};

// Binds receiver[key] again at one place bind() bound receiver (record): a nested object's fields, or an array's
// table rows / repeats (drawn again as by the first bind)
const rebindProperty = (record, receiver, key, old) => {
    const { roots, masterData, path, index } = record;
    if (old !== receiver[key] && isPlainObject(old) && proxies.has(old)) {
        detachObject(old, roots, path.length === 0 ? String(key) : `${path}.${String(key)}`);
    }
    bind(roots, masterData, receiver, path, index, key);
};

// Whether a row template (tr) or a marked div template (data-jarvis-bd, data-jarvis-template) with the path of key is
// in the page under the roots of a bind record (not a row or repeat the library made, another control's root or a
// wrapper): one a bind left in place because the key was missing
const templateInPlaceAt = (record, key) => {
    const roots = Array.isArray(record.roots) ? record.roots : [record.roots];
    const path = joinPath(record.path, key);
    if (templatesInPlace.get(roots[0])?.has(path) !== true) {
        return false;
    }
    const selector = jarvisSelector(path);
    for (const root of roots) {
        for (const el of root.querySelectorAll(selector)) {
            const eType = el.tagName.toLowerCase();
            const marked = eType === 'div'
                && (el.hasAttribute('data-jarvis-bd') || el.hasAttribute('data-jarvis-template'));
            if ((eType === 'tr' || marked) && !repeatOwner.has(el) && !controlElements.has(el)
                && !isWrapper(el, path)) {
                return true;
            }
        }
    }
    return false;
};

// Draws `value` in a table or repeated div that an array was bound to two-way, in place of that array: the old array
// is no longer watched there, the rows / repeats made for it go, and value is bound as the first bind does
// (made observable and put in place at parent[key]). Other rows and siblings stay.
const redrawBoundArray = (container, masterData, value, parent, key) => {
    unlinkBoundArray(container, value);

    if (container.tagName.toLowerCase() === 'table') {
        const owned = ownedRows(container);
        const html = getData(container, '__trElement');
        if (html === undefined) {
            // No row template kept (the table was released while its rows were being drawn): rows left from that draw
            // go, nothing is drawn
            for (const row of owned) {
                row.remove();
                releaseRepeat(row);
            }
            startRows(container, []);
            return;
        }
        // The new rows go where the old ones were: at the anchor the template left (after the last old row when
        // the anchor has been taken out of the page, else at the end of the first tbody)
        const anchor = rowsAnchor(container);
        const parentNode = anchor?.parentNode ?? owned[0]?.parentNode ?? firstTbody(container) ?? container;
        const reference = anchor ?? (owned.length > 0 ? owned[owned.length - 1].nextSibling : null);
        const template = parseHtmlElement(html);
        parentNode.insertBefore(template, reference);
        for (const row of owned) {
            row.remove();
            releaseRepeat(row);
        }
        startRows(container, []);
        bindArray(template, masterData, value, parent, key);
    } else {
        setData(container, '__emptyTemplate', false);
        removeRepeats(container);
        bindArray(container, masterData, value, parent, key);
    }
};

// The array a table or repeated div was drawn for is no longer watched there (unless it is `keep`, the array about
// to be drawn there again)
const unlinkBoundArray = (container, keep) => {
    const old = getData(container, '__data');
    const oldRaw = proxies.get(old) ?? old;
    if (oldRaw !== undefined && oldRaw !== null && oldRaw !== (proxies.get(keep) ?? keep)) {
        // This container only: the old array stays drawn in its other tables and divs
        unlinkArrayElement(oldRaw, container);
    }
};

// null or undefined in place of a bound array: the old array is no longer watched, its rows / repeats go, and the
// container stays ready for an array assigned later (a table keeps its anchor, a div template stays hidden)
const clearBoundArray = (container) => {
    unlinkBoundArray(container, undefined);
    setData(container, '__data', undefined);
    if (container.tagName.toLowerCase() === 'table') {
        for (const row of ownedRows(container)) {
            row.remove();
            releaseRepeat(row);
        }
        startRows(container, []);
    } else {
        // The template stays out of the page, its anchor in its place
        removeRepeats(container);
    }
};

// Shows an element bound to a property of an object that has been set to null, as binding an empty object leaves
// it: inputs and textareas '', checkboxes and radios unchecked, selects with no option selected, td / div / label
// empty, img the no-image picture, a custom component render(undefined). Its link to the old object goes.
// keepLink: the element stays bound (its change listener stays): a property deleted from its object
const clearElement = (el, keepLink) => {
    const eType = el.tagName.toLowerCase();
    if (isDisplayElement(el) && getData(el, '__written') !== true) {
        // A display element no bind wrote a value into keeps its markup
        if (!keepLink) {
            clearChange(el);
        }
        return;
    }
    if (eType === 'input' && el.type === 'radio') {
        // The radios of its own group only (another group with the same name elsewhere in the page stays)
        for (const radio of radioGroupOf(el)) {
            radio.checked = false;
            if (!keepLink) {
                setData(radio, '__data', undefined);
            }
        }
        return;
    }
    if (!keepLink) {
        clearChange(el);
    }
    if ((eType === 'input' || eType === 'textarea') && el.type === 'checkbox') {
        el.checked = false;
    } else if (eType === 'input' || eType === 'textarea') {
        setValue(el, '');
    } else if (eType === 'select') {
        el.selectedIndex = -1;
    } else if (eType === 'td' || eType === 'div' || eType === 'label') {
        el.replaceChildren();
    } else if (eType === 'img') {
        setElementValue(el, null, undefined);
    } else if (customComponents.has(eType)) {
        el.render(undefined);
    }
};

// Clears what was bound under `path` from `roots` to an object (a proxy) that has been set to null: its fields, the
// objects inside it bound there (at any depth) and the arrays inside it bound to rows or repeats
const clearObject = (proxy, roots, path) => {
    const first = firstRoot(roots);
    for (const obj of boundUnder(proxy, roots, path)) {
        // The fields bound under this place only (the object may be shown elsewhere too)
        const fields = buddies.get(obj);
        if (fields instanceof Map) {
            for (const entry of Array.from(fields.values())) {
                for (const el of buddyList(entry)) {
                    if (isUnder(el.getAttribute('data-jarvis'), path) && insideRoots(roots, el)) {
                        clearElement(el);
                    }
                }
            }
        }
        const raw = proxies.get(obj);
        for (const key of Object.keys(raw)) {
            const value = raw[key];
            if (value === null || typeof value !== 'object') {
                continue;
            }
            if (Array.isArray(value)) {
                // The tables and divs it is drawn in from these roots, at a path under this place
                const drawn = boundArrayElements(value);
                const containers = arrayContainers.get(first);
                if (drawn !== undefined && containers !== undefined) {
                    for (const [containerPath, used] of containers) {
                        if (isUnder(containerPath, path) && drawn.includes(used)) {
                            clearBoundArray(used);
                        }
                    }
                }
            } else if (proxies.has(value)) {
                clearMatrixOf(value);
            }
        }
    }
};

// Clears the rows / repeats of `arr` when it is the array bound at `propPath` from `roots`
const clearArrayAt = (arr, roots, propPath) => {
    const first = Array.isArray(roots) ? roots[0] : roots;
    const container = arrayContainers.get(first)?.get(propPath);
    if (container !== undefined && drawsArray(proxies.get(arr) ?? arr, container)) {
        clearBoundArray(container);
    }
};

// receiver[key] held `old`, a bound object or array, and has been set to null, undefined, another non-object value
// or an object that is not plain
const clearProperty = (record, key, old) => {
    const { roots, path } = record;
    const propPath = path.length === 0 ? String(key) : `${path}.${String(key)}`;
    if (Array.isArray(old)) {
        clearArrayAt(old, roots, propPath);
    } else if (isPlainObject(old) && proxies.has(old)) {
        clearMatrixOf(old);
        clearObject(old, roots, propPath);
        detachObject(old, roots, propPath);
    }
};

// Whether two values are the same for an assignment: Object.is, an object and its proxy counting as one
const sameValue = (a, b) => Object.is(a, b)
    || (a !== null && b !== null && typeof a === 'object' && typeof b === 'object' && (proxies.get(a) ?? a) === (proxies.get(b) ?? b));

const proxyHandler = {
    deleteProperty: (target, key) => deleteBound(target, key, observers.get(target)),
    get: (target, key, receiver) => {
        if (Array.isArray(target) && arrayMutators.has(key)
            && (boundArrayElements(receiver) !== undefined || liveMatrixLink(receiver) !== undefined)) {
            return arrayMethod(receiver, key);
        }
        return Reflect.get(target, key, receiver);
    },
    set: (target, key, value, receiver) => {
        // A symbol key is not a property the page shows: it is set, nothing else
        if (typeof key !== 'string') {
            return Reflect.set(target, key, value, receiver);
        }
        // The value the property already holds (the same primitive by Object.is, the same object or array, its proxy
        // included): nothing is written, drawn or called back
        if (hasOwn(target, key) && sameValue(target[key], value)) {
            return true;
        }
        if (Array.isArray(target)) {
            const elements = boundArrayElements(receiver);
            if (elements !== undefined) {
                return setBoundArray(target, key, value, receiver, elements);
            }
        }

        const old = target[key];
        Reflect.set(target, key, value, receiver);

        // A two-way matrix, its data array or one of its items
        const link = liveMatrixLink(receiver);
        if (link !== undefined && matrixAssigned(link, receiver, key, value)) {
            return true;
        }

        // An array that is not bound to table rows or a repeated div has nothing to show
        if (!Array.isArray(receiver) && typeof receiver === 'object') {
            const dataBuddies = buddies.get(receiver);
            // Every element bound to the property (the same object in two rows, or in two places of a form)
            const targets = buddyList(dataBuddies === undefined ? undefined : dataBuddies.get(key));

            // A plain object or an array (not for a custom component, which takes it through render) is bound
            // again where the object holding it was bound (at each place): its fields, or its table rows / repeats
            const isComponent = targets.some(target => customComponents.has(target.tagName.toLowerCase())
                || isMultipleSelect(target));
            if (!isComponent && (Array.isArray(value) || isPlainObject(value))) {
                const records = recordsOf(receiver);
                if (records.length > 0) {
                    // A record removed by an earlier one (the old object held receiver, as in a cycle) is skipped
                    for (const record of records) {
                        if (recordsOf(receiver).includes(record)) {
                            rebindProperty(record, receiver, key, old);
                        }
                    }
                    return true;
                }
            }

            // A bound object or array set to null, undefined or another non-object value, or replaced by an object
            // that is not plain (a Date, a class instance) where no single element shows the property: what was
            // bound under it is cleared
            const notBindable = value === null || typeof value !== 'object'
                || (targets.length === 0 && !Array.isArray(value) && !isPlainObject(value));
            if (!isComponent && old !== null && typeof old === 'object' && notBindable) {
                const records = recordsOf(receiver);
                if (records.length > 0) {
                    for (const record of records) {
                        if (recordsOf(receiver).includes(record)) {
                            clearProperty(record, key, old);
                        }
                    }
                }
            }

            // null or undefined where a row template or a marked div template was left in place (its key was missing
            // at the bind): taken out of the page as a bind that finds the key null does, so the page is the same as
            // after [] then null
            if (targets.length === 0 && (value === null || value === undefined) && !isComponent
                && (old === null || typeof old !== 'object')) {
                for (const record of recordsOf(receiver)) {
                    if (recordsOf(receiver).includes(record) && templateInPlaceAt(record, key)) {
                        rebindProperty(record, receiver, key, old);
                    }
                }
            }

            if (targets.length === 0) {
                return true;
            }

            // The callback runs once per assignment and element; for a user edit, the change handler then does not
            // run it again
            markEditCallback(receiver, key);

            for (const proxyTarget of targets) {
                // Radio is handled specifically
                if (proxyTarget.type === 'radio') {
                    // The radio whose option value matches is checked and every other radio of the group unchecked: a
                    // value no option has, null and undefined leave none checked. Nothing is written back.
                    let checked = undefined;
                    for (const radio of radioGroupOf(proxyTarget)) {
                        const on = checked === undefined && radioMatches(radioValueOf(radio), value);
                        radio.checked = on;
                        if (on) {
                            checked = radio;
                        }
                    }
                    // With the radio now checked (the first radio of the group when no radio has the value)
                    const target = checked ?? proxyTarget;
                    doCallback(target, getData(target, '__masterData'));
                } else {
                    const masterData = getData(proxyTarget, '__masterData');
                    setElementValue(proxyTarget, value, masterData);
                    doCallback(proxyTarget, masterData);
                }
            }
        }

        return true;
    }
};

// delete on a two-way object or bound array (see the proxy's deleteProperty trap)
const deleteBound = (target, key, receiver) => {
    if (typeof key !== 'string' || !hasOwn(target, key)) {
        return Reflect.deleteProperty(target, key);
    }
    if (Array.isArray(target)) {
        // An index of a bound array: the row (or repeat) stays, empty, as for an undefined item, so rows and items stay
        // one to one; a matrix's data array draws its matrix again
        const elements = isArrayIndex(key) ? boundArrayElements(receiver) : undefined;
        const deleted = Reflect.deleteProperty(target, key);
        if (!deleted) {
            return false;
        }
        if (elements !== undefined) {
            for (const element of elements) {
                if (elements.length === 1 || drawsArray(target, element)) {
                    refreshRepeat(Number(key), undefined, element, getData(element, '__masterData'));
                }
            }
        } else {
            const link = liveMatrixLink(receiver);
            if (link !== undefined) {
                matrixAssigned(link, receiver, key, undefined);
            }
        }
        return true;
    }
    const old = target[key];
    if (!Reflect.deleteProperty(target, key)) {
        return false;
    }
    const link = liveMatrixLink(receiver);
    if (link !== undefined && matrixAssigned(link, receiver, key, undefined)) {
        return true;
    }
    // An object or array held there: what was bound under it is cleared, as for undefined assigned
    if (old !== null && typeof old === 'object') {
        for (const record of recordsOf(receiver)) {
            if (recordsOf(receiver).includes(record)) {
                clearProperty(record, key, old);
            }
        }
    }
    // The elements that showed the property are shown as for a missing property bound again: a form field empty, a
    // display element emptied when a bind wrote into it; they stay bound, so an edit creates the property again. No
    // callback runs.
    const dataBuddies = buddies.get(receiver);
    for (const el of buddyList(dataBuddies === undefined ? undefined : dataBuddies.get(key))) {
        if (el.type === 'radio') {
            for (const radio of radioGroupOf(el)) {
                radio.checked = false;
            }
        } else {
            clearElement(el, true);
        }
    }
    return true;
};

const observable = (data) => {
    // Only plain objects and arrays are made observable: a Date, a Map, a class instance (its #private fields and its
    // methods need the object itself) or a DOM node is left as it is, and is bound one-way, as a value
    if (data === null || typeof data !== 'object' || (!Array.isArray(data) && !isPlainObject(data))) {
        return data;
    }

    let po = proxies.get(data);
    if (!Boolean(po)) {
        // One proxy per object: an object made observable again gets the proxy it already has
        const existing = observers.get(data);
        if (existing !== undefined) {
            return existing;
        }
        if (Object.isFrozen(data)) {
            // A frozen object or array cannot change: it is shown as it is (one-way), never wrapped
            if (doDebug) {
                console.warn('jarvisui: a frozen object or array is bound one-way', data);
            }
            return data;
        }
        po = new Proxy(data, proxyHandler);
        proxies.set(po, data);
        observers.set(data, po);

        // Object items of an array are made observable now. The plain objects and arrays inside an object are
        // made observable by bind(), as it reaches them, as deep as the binding goes (and the set trap for
        // values assigned later), so that no object tree is walked twice.
        if (Array.isArray(data)) {
            for (let i = 0; i < data.length; ++i) {
                if (data[i] !== null && typeof data[i] === 'object') {
                    if (!isObservable(data[i])) {
                        data[i] = observable(data[i]);
                    }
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

// handleForm registrations: event + '\u0000' + element name → Map(form name → handler), in the order registered
const formHandlers = new Map();

/**
 * handleForm(name, events, formName, handler, options?): registrations are kept by form and element name, so the same
 * button name in two forms has one handler per form. A click on an element inside the element data-jarvis="formName" of
 * a registration runs that registration (its innermost such form); an element outside all of them runs the one
 * registered last.
 */
const handleForm = (selector, event, formSelector, handler, options) => {
    // No handler function given: nothing to register (it would throw at each event)
    if (!isFunction(handler)) {
        return;
    }
    const key = String(event) + '\u0000' + String(selector);
    const forms = formHandlers.get(key) ?? new Map();
    const formName = String(formSelector);
    forms.delete(formName);
    forms.set(formName, (ev) => {
        // The element named formSelector when it is a form, else the form around it; with no form, nothing is validated
        const named = document.querySelector(jarvisSelector(formSelector));
        const form = named === null ? null : (named.tagName.toLowerCase() === 'form' ? named : named.closest('form'));
        if (form !== null) {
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
    handle(selector, event, (ev) => {
        let run = undefined;
        for (let a = ev.currentTarget.parentElement; a !== null && run === undefined; a = a.parentElement) {
            const name = a.getAttribute('data-jarvis');
            if (name !== null) {
                run = forms.get(name);
            }
        }
        if (run === undefined) {
            run = Array.from(forms.values()).pop();
        }
        run(ev);
    }, options);
    // handle() forgets the form registrations of this name and event (another handler may replace them); these stay
    formHandlers.set(key, forms);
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

// One activity per fetch, from the call until the answer of its last send (a confirmed resend included) is handled,
// so that awaitPendingActivity waits for the resend too and sees its failure
const fetch = async (requestDetails, data, confirmCallback, headers) => {
    const activityId = beginActivity();
    try {
        let url = commandUrl(requestDetails);
        let body = data;
        for (;;) {
            const value = await fetchInternal(url, requestDetails, body, headers, confirmCallback,
                requestDetails.showLoadIcon, activityId);
            // Answer data (true, false, 0, '', a string, null, an object, an array) goes to the caller as it is
            if (!(value instanceof ConfirmDecision)) {
                return value;
            }
            if (!value.yes) {
                return null;
            }
            // The user confirmed: send the command again, marked as confirmed by the response adapter (the server may
            // ask again: each confirm answer is put to the user)
            if (Array.isArray(data) || data === null || typeof data !== 'object') {
                // A list body, no body or a plain value has nowhere to carry the flag, so it goes on the address the
                // command was sent to (whatever rule made it: url, server context, another context), as multipart()
                // sends it
                url = responseAdapter.confirmUrl(commandUrl(requestDetails));
            } else {
                body = responseAdapter.confirmData(data);
            }
        }
    } catch (thrown) {
        // Not a failure of the request (those are handled and resolve with null): a body that cannot be built, or an
        // exception of an application handler. The activity counts as failed and the caller's promise rejects with it.
        failActivity(activityId);
        throw thrown;
    } finally {
        endActivity(activityId);
    }
};

// The one rule for a command's address, used by fetch, multipart and downloadFile:
// - absolute missing or not null: the command's url as written;
// - absolute: null and context null or missing: the server context of setServerAndContext followed by the url (the url
//   as written when no server has been set);
// - absolute: null and any other context: server + '/' + context; the url is not used.
const commandUrl = (requestDetails) => {
    if (requestDetails.absolute !== null) {
        return requestDetails.url;                                            // url as written in the command
    }
    const context = requestDetails.context;
    if (context === null || context === undefined) {
        // The server context followed by the url; with no server set, the url as written
        return serverContext === undefined ? requestDetails.url : serverContext + requestDetails.url;
    }
    return server + '/' + context;                                            // Url from another context
};

// One activity per multipart, its confirmed resend included (as for fetch)
const multipart = async(requestDetails, data, fileSelectors, confirmCallback, container) => {
    const activityId = beginActivity();
    try {
        const value = await multipartInternal(requestDetails, data, fileSelectors, confirmCallback, container,
            activityId);
        // Answer data goes to the caller as it is
        if (!(value instanceof ConfirmDecision)) {
            return value;
        }
        if (!value.yes) {
            return null;
        }
        // Sent to the address the command was sent to, marked as confirmed, and without a confirm callback: a confirm
        // answer to the resend goes to the error handler
        const again = await multipartInternal(requestDetails, data, fileSelectors, null, container, activityId,
            responseAdapter.confirmUrl(commandUrl(requestDetails)));
        return again instanceof ConfirmDecision ? null : again;
    } catch (thrown) {
        // A form that cannot be built, or an exception of an application handler: failed, and the caller's promise
        // rejects with it
        failActivity(activityId);
        throw thrown;
    } finally {
        endActivity(activityId);
    }
}

// The first element data-jarvis="name" in one of roots (an element, or an array of them), a root itself included
const elementWithin = (roots, selector) => {
    for (const root of Array.isArray(roots) ? roots : [roots]) {
        if (root instanceof Element) {
            const found = root.matches(selector) ? root : root.querySelector(selector);
            if (found !== null) {
                return found;
            }
        }
    }
    return null;
};

// The file input multipart reads a file name from: within `container` when one is given (an element, or a CSS selector
// of one; nothing is sent for a name it does not hold); else within the elements the data is bound to two-way (each
// place it is bound, in the order bound); else, as for data bound nowhere, the first in the page
const fileInputFor = (name, data, container) => {
    const selector = jarvisSelector(name);
    if (container !== undefined && container !== null) {
        const root = typeof container === 'string' ? document.querySelector(container) : container;
        return root instanceof Element ? elementWithin(root, selector) : null;
    }
    const proxy = isObjectLike(data) ? (proxies.has(data) ? data : observers.get(data)) : undefined;
    if (proxy !== undefined) {
        for (const record of recordsOf(proxy)) {
            const found = elementWithin(record.roots, selector);
            if (found !== null) {
                return found;
            }
        }
    }
    return document.querySelector(selector);
};

const multipartInternal = async (requestDetails, data, fileSelectors, confirmCallback, container, activityId,
                                 confirmedUrl) => {
    let release = noInProgress;
    try {
        const url = confirmedUrl ?? commandUrl(requestDetails);

        let dt = 'json';

        const formData = new FormData();
        if (requestDetails.inputJson) {
            const strBytes = new TextEncoder().encode(JSON.stringify(data));
            // The part's name: command.jsonName, 'data' when the command has none
            const jsonName = (requestDetails.jsonName === undefined || requestDetails.jsonName === null)
                ? 'data' : String(requestDetails.jsonName);
            formData.append(jsonName, new Blob([strBytes], {type: "application/json"}));
        } else if (isObjectLike(data)) {
            // The own properties of data, as a form-encoded body sends them: undefined left out, null sent as ''
            for (const prop of Object.keys(data)) {
                const value = formFieldValue(data[prop]);
                if (value !== null) {
                    formData.append(prop, value);
                }
            }
        }

        for (const fileSelector of (Array.isArray(fileSelectors) ? fileSelectors : [])) {
            const fileElement = fileInputFor(fileSelector, data, container);
            // The files the application stored with data(input, 'dataJarvis', input.files): the store only (an attribute
            // of that name is not a file list)
            const selectedFile = fileElement ? storeOf(fileElement, false)?.get('dataJarvis') : undefined;
            if (Boolean(selectedFile) && (selectedFile.length > 0)) {
                for (let i = 0; i < selectedFile.length; i++)
                    formData.append(fileSelector, selectedFile[i], selectedFile[i].name);
            }
        }

        release = await takeInProgressTurn();

        let outdata;
        try {
            // No Content-Type header: the browser sets the multipart boundary. Within the command's timeout.
            outdata = await withTimeout(commandTimeout(requestDetails), (signal) => isFunction(transportFunction)
                ? transportFunction({command: requestDetails, url, data, inputJson: !!requestDetails.inputJson,
                    dataType: dt, formData, signal})
                : httpPost(url, formData, undefined, dt, undefined, signal));
        } catch (error) {
            await handleError(error, release, activityId, requestDetails);
            return null;
        }
        // As for fetch: an exception of a handler is not a failure of the request
        return await handleReturn(outdata, confirmCallback, release, activityId, requestDetails);
    } finally {
        release();
    }
};

// A failed download: the command's onError(message, code), else the error handler, else alert(downloadErrorAlert)
const reportDownloadError = (requestDetails, message, code) => {
    const onError = commandErrorHandler(requestDetails);
    if (onError !== undefined) {
        onError(message, code, undefined);
    } else if (isFunction(errorHandlerFunction)) {
        errorHandlerFunction(message, code);
    } else {
        alert(messages.downloadErrorAlert);
    }
};

// The body of a download read with the response adapter (context { ok, status }): its answer ({ kind, message, code,
// ... }), or undefined when the body is empty, is not JSON or is not an envelope the adapter reads (an adapter that
// throws included)
const readDownloadAnswer = async (response, ok, status) => {
    if (response === undefined || response === null) {
        return undefined;
    }
    try {
        const text = typeof response === 'string' ? response : await response.text();
        if (text.length === 0) {
            return undefined;
        }
        const answer = responseAdapter.read(JSON.parse(text), { ok, status });
        return (answer !== null && answer !== undefined) ? answer : undefined;
    } catch (e) {
        return undefined;
    }
};

// A download answer that is JSON by its Content-Type (application/json, text/json, any +json type)
const isJsonContentType = (header) => {
    const type = String(header ?? '').split(';')[0].trim().toLowerCase();
    return type === 'application/json' || type === 'text/json' || type.endsWith('+json');
};

// The error envelope of a failed download (or of a 2xx JSON answer the adapter does not read as ok): an unauthorized
// answer when one is registered, any other to the command's onError, the error handler or alert. An envelope without a
// message (null, missing or '') gives the downloadError message, with the HTTP status as code when it has no code either.
const reportDownloadAnswer = async (requestDetails, answer, status) => {
    if (answer.kind === 'unauthorized' && isFunction(logoutHandlerFunction)) {
        // As for fetch: an unauthorized answer goes to the logout handler
        await logoutHandlerFunction(answer.message);
    } else if (answer.message === null || answer.message === undefined || answer.message === '') {
        reportDownloadError(requestDetails, messages.downloadError,
            (answer.code === null || answer.code === undefined) ? status : answer.code);
    } else {
        reportDownloadError(requestDetails, answer.message, answer.code);
    }
};

// The file name of a Content-Disposition header: filename* (RFC 5987/6266: charset'language'percent-encoded, UTF-8 or
// ISO-8859-1) before filename; a quoted filename keeps its ';' and loses its escapes, an unquoted one ends at ';'.
// undefined when there is none (or it is empty, or cannot be decoded).
const dispositionFilename = (header) => {
    const text = String(header);
    const extended = /(?:^|;)\s*filename\*\s*=\s*([^;]*)/i.exec(text);
    if (extended !== null) {
        const parts = /^\s*([^']*)'[^']*'(.*?)\s*$/.exec(extended[1]);
        if (parts !== null) {
            const charset = parts[1].trim().toLowerCase();
            try {
                const name = charset === 'iso-8859-1'
                    ? parts[2].replace(/%([0-9a-f]{2})/gi, (m, hex) => String.fromCharCode(parseInt(hex, 16)))
                    : decodeURIComponent(parts[2]);
                if (name.length > 0) {
                    return name;
                }
            } catch (e) {
                // Not valid percent-encoding: filename is used
            }
        }
    }
    const plain = /(?:^|;)\s*filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]*))/i.exec(text);
    if (plain !== null) {
        const name = plain[1] !== undefined ? plain[1].replace(/\\(.)/g, '$1') : plain[2].trim();
        if (name.length > 0) {
            return name;
        }
    }
    return undefined;
};

// The disposition type of a Content-Disposition header ('inline', 'attachment', ...), lower case
const dispositionType = (header) => String(header).split(';')[0].trim().toLowerCase();

// How long an object URL of a downloaded file is kept after the link to it has been clicked
const downloadUrlLifetime = 1000;

// Sends the download request: resolves with { kind, request } when it ends, kind 'load', 'error' (no answer at all),
// 'timeout' or 'abort'; throws when it cannot be sent (an address open() refuses)
const sendDownload = (url, content, contentType, timeoutMs) => new Promise((resolve) => {
    const request = new XMLHttpRequest();
    request.onload = () => resolve({ kind: 'load', request });
    request.onerror = () => resolve({ kind: 'error', request });
    request.ontimeout = () => resolve({ kind: 'timeout', request });
    request.onabort = () => resolve({ kind: 'abort', request });
    request.open('POST', url, true);
    // The cookies of the page go with it, as fetch sends them (credentials: 'include')
    request.withCredentials = true;
    request.setRequestHeader('Content-Type', contentType);
    request.responseType = 'blob';
    if (limits(timeoutMs)) {
        request.timeout = timeoutMs;
    }
    request.send(content);
});

// Downloads a blob through a link; the object URL is revoked once it has been used
const downloadBlob = (blob, name) => {
    const link = document.createElement('a');
    const href = window.URL.createObjectURL(blob);
    link.href = href;
    link.target = name;
    link.download = name;
    document.body.appendChild(link);
    try {
        link.click();
    } finally {
        document.body.removeChild(link);
        setTimeout(() => window.URL.revokeObjectURL(href), downloadUrlLifetime);
    }
};

// Saves the body of a successful download: printed through a hidden iframe for an inline Content-Disposition, else
// downloaded through a link. A browser that does not let the page print the frame (Firefox shows a PDF in its own
// viewer, whose window the page may not reach) gets the file as a download instead. The object URL is revoked once
// it has been used.
const saveDownload = (request, filename) => {
    const contentDisposition = request.getResponseHeader('Content-Disposition');
    let name = filename;
    if (contentDisposition) {
        name = dispositionFilename(contentDisposition) ?? filename;
    }
    if (contentDisposition && dispositionType(contentDisposition) === 'inline') {
        const blob = new Blob([request.response], {type: 'application/pdf'});
        const iframe = document.createElement('iframe');
        const href = window.URL.createObjectURL(blob);
        iframe.classList.add('pdf-container')
        // Out of sight and taking no room, but not display: none (a browser does not print a frame that is not
        // rendered)
        iframe.setAttribute('aria-hidden', 'true');
        iframe.tabIndex = -1;
        iframe.style.cssText = 'position: fixed; right: 0; bottom: 0; width: 0; height: 0; border: 0; visibility: hidden;';
        const cleanUp = (delay) => setTimeout(() => {
            iframe.remove();
            window.URL.revokeObjectURL(href);
        }, delay);
        iframe.onload = () => {
            try {
                iframe.contentWindow.focus();
                iframe.contentWindow.print();
            } catch (refused) {
                cleanUp(0);
                downloadBlob(blob, name);
                return;
            }
            cleanUp(60000); // Leave enough time for the dialog
        };
        iframe.src = href;
        document.body.appendChild(iframe);
    }
    else {
        downloadBlob(new Blob([request.response], {type: 'application/octet-stream'}), name);
    }
};

// Handles the end of a download (see sendDownload): saves the file or reports the failure. Returns true when the
// download failed. A handler that throws (onError, the error or logout handler) makes it throw that error.
const finishDownload = async (requestDetails, outcome, filename) => {
    const { kind, request } = outcome;
    if (kind === 'error') {
        // A network failure (no answer at all): status 0
        reportDownloadError(requestDetails, messages.downloadError, 0);
        return true;
    }
    if (kind === 'timeout') {
        reportDownloadError(requestDetails, messages.requestTimedOut, -2);
        return true;
    }
    if (kind === 'abort') {
        return true;
    }
    const status = request.status;
    if (status >= 200 && status < 300) {
        // A JSON answer the response adapter reads as anything but ok is not a file: it goes where a failed
        // download's error envelope goes. An ok answer, or JSON the adapter does not read, is saved as it came.
        if (isJsonContentType(request.getResponseHeader('Content-Type'))) {
            const answer = await readDownloadAnswer(request.response, true, status);
            if (answer !== undefined && answer.kind !== 'ok') {
                await reportDownloadAnswer(requestDetails, answer, status);
                return true;
            }
        }
        // No body (204, 205, an empty answer): nothing to save, and not an error
        if (request.response === null || request.response === undefined || request.response.size === 0) {
            return false;
        }
        saveDownload(request, filename);
        return false;
    }
    if (status === 504) {
        reportDownloadError(requestDetails, messages.requestTimedOut, -2);
        return true;
    }
    // A JSON error envelope gives its message and code; an empty, non-JSON or unreadable body gives the downloadError
    // message with the HTTP status as code
    const answer = await readDownloadAnswer(request.response, false, status);
    if (answer !== undefined) {
        await reportDownloadAnswer(requestDetails, answer, status);
    } else if ((status === 401 || status === 403) && isFunction(logoutHandlerFunction)) {
        // As for fetch: unauthorized without a body to read goes to the logout handler
        await logoutHandlerFunction(messages.unauthorized);
    } else {
        reportDownloadError(requestDetails, (status === 401 || status === 403) ? messages.unauthorized
            : messages.downloadError, status);
    }
    return true;
};

// Like fetch: one activity from the call until the answer has been handled (awaitPendingActivity waits for it and
// sees its failure), within the command's timeout, and the promise settles then: it resolves when the file has been
// saved or the failure reported, and rejects when the request cannot be sent or a handler throws.
let downloadFile = async function (requestDetails, params, filename) {
    const activityId = beginActivity();
    let release = noInProgress;
    try {
        if (isFunction(downloadFunction)
            && await downloadFunction({command: requestDetails, params, filename, inputJson: !!requestDetails.inputJson})) {
            return;
        }
        let content = formEncoded(params);
        let contentType = 'application/x-www-form-urlencoded; charset=UTF-8';
        if (requestDetails.inputJson) {
            contentType = 'application/json';
            content = JSON.stringify(params);
        }
        // Same address rule as fetch
        const url = commandUrl(requestDetails);
        // With showLoadIcon, as for fetch: waits for the other such requests, and takes part in the in-progress
        // handlers until the answer (or the failure) is in, before it is handled
        if (requestDetails.showLoadIcon) {
            release = await takeInProgressTurn();
        }
        const outcome = await sendDownload(url, content, contentType, commandTimeout(requestDetails));
        release();
        if (await finishDownload(requestDetails, outcome, filename)) {
            failActivity(activityId);
        }
    } catch (thrown) {
        failActivity(activityId);
        throw thrown;
    } finally {
        endRequest(release, activityId);
    }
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

// Replaces the options of an options array bound to selects with data-jarvis-bd: every select bound to it (one per
// table row included) shows the new options, and keeps its selection when the bound value is still one of them
const makeSelectArray = (arr, values) => {
    const raw = proxies.get(arr) ?? arr;
    const entry = optionSelects.get(raw);
    if (entry === undefined || entry.refs.size === 0) {
        return;
    }

    arr.splice(0, arr.length);
    arr.push(...values);
    for (const ref of Array.from(entry.refs)) {
        const select = ref.deref();
        if (select === undefined || !select.isConnected || getData(select, '__selectOptions') !== raw) {
            entry.refs.delete(ref);
            continue;
        }
        refreshSelect(select);
    }
};

const restoreOriginalId = (element) => {
    const originalId = getData(element, 'originalId');
    if (originalId === null) {
        element.removeAttribute('id');
    } else if (originalId !== undefined) {
        element.setAttribute('id', originalId);
    }
};

// Fills a select bound to an options array again and selects the bound value. Nothing else changes: what a field
// permission (or the application) did to the select, hidden or disabled, stays.
const refreshSelect = (element) => {
    bindSelect(element, getData(element, '__masterData'), getData(element, '__data'), getData(element, '__prop'));
};

// Removes the repeats a div template made, and no other sibling
const removeRepeats = (element) => {
    for (const repeat of repeatsOf(element)) {
        repeat.remove();
        releaseRepeat(repeat);
    }
    startRows(element, []);
};

// Draws the repeats of a div template again (sort, reverse, fill, copyWithin), with the array's proxy
const refreshDiv = (arr, element) => {
    const masterData = getData(element, '__masterData');
    removeRepeats(element);
    bindArray(element, masterData, arr);
};

// Rebinds row (or div repeat) `index` of a container, in place, to `value`: the item the row showed no longer changes
// it, the row's permissions are reset and the array's are applied again with the new item's withinAccessScope
const refreshRepeat = (index, value, element, masterData) => {
    const currentIndex = Number(index);
    const trElements = repeatsOf(element, currentIndex);
    if (!(currentIndex < trElements.length)) {
        return;
    }
    const ec = prepareRepeat(trElements, currentIndex, value, element);
    bindPreparedRepeat(ec, element, masterData);
};

// Rows (or repeats) whose item a sort, reverse, fill or copyWithin changed: every one gets its new item first, then
// each is bound in turn, so that a callback that changes the array finds every row with its item already
const refreshRepeats = (element, raw, previous, masterData) => {
    const changed = [];
    for (let i = 0; i < raw.length; i++) {
        if (raw[i] !== previous[i]) {
            // The list checked at this place (the application may have taken rows out of the page)
            const rows = repeatsOf(element, i);
            if (i >= rows.length) {
                break;
            }
            changed.push(prepareRepeat(rows, i, raw[i], element));
        }
    }
    withRowFields(element, () => {
        for (const ec of changed) {
            bindPreparedRepeat(ec, element, masterData);
        }
    }, changed.length > 1);
};

// Gives row `index` of the list `rows` (the container's) the item `value`, not bound yet (see bindPreparedRepeat): the
// item the row showed until now no longer changes it (unless it is the item bound again; where it is still bound
// elsewhere, as when sort moved it to another row bound before this one, it stays linked there). For a null,
// undefined or primitive item a new row from the template takes the row's place. Returns the row.
const prepareRepeat = (rows, index, value, element) => {
    const ec = rows[index];
    const previous = getData(ec, '__item');
    if (previous !== value && previous !== null && typeof previous === 'object') {
        detachWithin(previous, ec);
    }
    if (rowView(value) !== value) {
        const fresh = newRepeat(element, value, index);
        ec.replaceWith(fresh);
        releaseRepeat(ec);
        rows[index] = fresh;
        noteRows(element, rows);
        unboundRepeats.add(fresh);
        return fresh;
    }
    setData(ec, '__item', value);
    setData(ec, '__index', index);
    setData(ec, '__epoch', editCount(element));
    unboundRepeats.add(ec);
    return ec;
};

// Binds a row prepareRepeat gave its item, in place, unless a callback since took it out or bound it: the row's
// permissions are reset and the array's applied again with the item's withinAccessScope, then the callback runs
const bindPreparedRepeat = (ec, element, masterData) => {
    if (!unboundRepeats.has(ec) || repeatOwner.get(ec) !== element) {
        return;
    }
    unboundRepeats.delete(ec);
    const arr = getData(element, '__data');
    const value = getData(ec, '__item');
    if (rowView(value) !== value) {
        // A null, undefined or primitive item: the new row keeps its empty fields
        if (isObjectLike(arr)) {
            handlePrivConfig(arr.privConfig, undefined, ec);
        }
    } else {
        if (isObjectLike(arr) && isObjectLike(arr.privConfig)) {
            // What the permissions of the previous item hid or disabled is shown and enabled again
            resetPermissions(ec);
        }
        const outerInPlace = rebindingInPlace;
        rebindingInPlace = true;
        try {
            bind(ec, masterData, value, '', getData(ec, '__index'));
        } finally {
            rebindingInPlace = outerInPlace;
        }
        if (isObjectLike(arr) && value.privConfig !== null) {
            handlePrivConfig(arr.privConfig, value.withinAccessScope, ec);
        }
    }
    const callback = getCallbackFunction(ec, masterData);
    if (callback !== undefined) {
        callback(ec);
    }
};

/**
 * release(nameOrElement): detaches everything the library bound under an element (or under every element
 * data-jarvis="name"): the objects and arrays bound there (the control's own and those of a control around it) no
 * longer change it (assignments, pushes, matrix edits, a new array or object assigned to the enclosing model), its
 * fields no longer write to them (change and click listeners go), no callback runs for it, and the delegated listeners
 * handle() put on it or inside it go. The rows, repeats and radio repeats the library made there are removed and
 * their templates put back in their places, so that control() draws it again from the markup as written; the other
 * elements are left as they show. A name bound to an array (control('lines', [...]) on a row or div template), or a
 * row or repeat given itself, releases the table or div template it belongs to, once: its rows or repeats go, the
 * template goes back in its place and the array no longer changes the page (also when it was emptied first). Data the
 * application stored with data() stays. Returns the number of elements released (a table or div template counted once).
 */
const release = (target) => {
    let matched;
    if (target instanceof Element) {
        matched = [target];
    } else if (typeof target === 'string') {
        matched = Array.from(document.querySelectorAll(jarvisSelector(target)));
    } else {
        return 0;
    }
    // Rows and repeats stand for their table or div template; a name whose rows are all gone (an empty array) is found
    // by its template, kept out of the page, as control() finds it
    const containers = new Set();
    const roots = [];
    for (const el of matched) {
        const owner = repeatOwner.get(el);
        if (owner !== undefined) {
            containers.add(owner);
        } else {
            roots.push(el);
        }
    }
    if (typeof target === 'string' && matched.length === 0) {
        const kept = tableOfTemplate(target);
        if (kept !== undefined) {
            containers.add(kept);
        }
    }
    for (const container of containers) {
        const { rows, mark } = releaseContainer(container);
        releaseElements(rows.flatMap(row => [row, ...row.querySelectorAll('*')]));
        markReleased(mark);
    }
    for (const root of roots) {
        releaseRoot(root);
    }
    return containers.size + roots.length;
};

const markReleased = (el) => {
    if (!releasedParts.has(el)) {
        releasedParts.add(el);
        releasedRefs.push(new WeakRef(el));
        if (releasedRefs.length > releasedSweepAt) {
            // Elements that have gone (views removed after their release) are forgotten
            releasedRefs = releasedRefs.filter(ref => ref.deref() !== undefined);
            releasedSweepAt = Math.max(64, 2 * releasedRefs.length);
        }
    }
};

// control() on `elements`: the marks release() left on them and inside them go
const clearReleased = (elements) => {
    if (releasedRefs.length === 0) {
        return;
    }
    releasedRefs = releasedRefs.filter((ref) => {
        const el = ref.deref();
        if (el === undefined || !releasedParts.has(el)) {
            return false;
        }
        if (elements.some(root => root === el || root.contains(el))) {
            releasedParts.delete(el);
            return false;
        }
        return true;
    });
};

// Releases a table or div template the library drew an array in (or keeps a template for): its rows or repeats are
// released and removed, its template is put back in its place as written, every array linked to it is unlinked, the
// binds that kept it for a path forget it, and its own data goes. Returns the rows or repeats removed, and the element
// release() marks (mark).
const releaseContainer = (container) => {
    arrayControlContainers.delete(container);
    if (getData(container, '__matrix') !== undefined) {
        releaseMatrix(container);
    }
    const rows = getData(container, '__rows') === undefined ? [] : repeatsOf(container).slice();
    for (const row of rows) {
        releaseRepeat(row);
    }
    const trElement = getData(container, '__trElement');
    // What release() marks as released: the row template put back (the rest of the table, a footer bound to the form
    // around it, stays bound), the div template, or a matrix table
    let mark = container;
    if (isTable(container) && trElement !== undefined) {
        const anchor = rowsAnchor(container);
        if (anchor !== undefined || (rows.length > 0 && rows[0].parentNode !== null)) {
            const template = parseHtmlElement(trElement);
            if (anchor !== undefined) {
                anchor.replaceWith(template);
            } else {
                rows[0].before(template);
            }
            mark = template;
        } else {
            // The template is in the page (never taken out)
            const name = getData(container, '__templateName');
            const inPlace = name === undefined ? null : container.querySelector(`tr${jarvisSelector(name)}`);
            if (inPlace !== null && !repeatOwner.has(inPlace)) {
                mark = inPlace;
            }
        }
    } else if (!isTable(container)) {
        const anchor = divAnchor(container);
        if (anchor !== undefined) {
            anchor.replaceWith(container);
            elementData.delete(anchor);
        }
    }
    for (const row of rows) {
        row.remove();
    }
    const drawn = containerArrays.get(container);
    if (drawn !== undefined) {
        for (const raw of Array.from(drawn)) {
            unlinkArrayElement(raw, container);
        }
    }
    forgetArrayContainer(container);
    if (isTable(container)) {
        const store = storeOf(container, false);
        if (store !== undefined) {
            for (const key of Array.from(store.keys())) {
                if (key.startsWith('__')) {
                    store.delete(key);
                }
            }
        }
    } else {
        for (const el of [container, ...container.querySelectorAll('*')]) {
            elementData.delete(el);
        }
    }
    return { rows, mark };
};

const releaseRoot = (root) => {
    const all = [root, ...root.querySelectorAll('*')];
    // The objects given to control() here (and what they hold): their links to elements under root go. The first root
    // of a control that matched other elements outside root stays the key of that control's binds (the others stay
    // bound); only the links to elements under root go, below.
    let keptFirst = undefined;
    for (const el of all) {
        const bound = controlRoots.get(el);
        if (bound === undefined) {
            continue;
        }
        if (recordsOf(bound).some(r => Array.isArray(r.roots) && r.roots[0] === el
            && r.roots.some(other => other !== root && !root.contains(other)))) {
            keptFirst ??= new Set();
            keptFirst.add(el);
            continue;
        }
        detachWithin(bound, root);
        controlRoots.delete(el);
    }
    // Tables and repeated divs under root: their arrays are no longer drawn there, the items no longer change the rows;
    // the rows and repeats the library made go and each template is put back in its place, as written, so that a later
    // control() draws them again from the start
    // Also the table or div template whose rows or repeats, or whose anchor, are under root (a released tbody)
    const containers = new Set(all.filter(el => isTable(el) && (getData(el, '__trElement') !== undefined
        || getData(el, '__matrix') !== undefined || containerArrays.get(el)?.size > 0)));
    for (const el of all) {
        const owner = repeatOwner.get(el);
        if (owner !== undefined && (!isTable(owner) || owner.contains(el))) {
            containers.add(owner);
        }
    }
    const radioAnchors = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const template = node.data === 'jarvis repeats' ? getData(node, '__template') : undefined;
        if (template !== undefined) {
            containers.add(template);
        } else if (node.data === 'jarvis rows') {
            const table = node.parentNode?.closest('table');
            if (table !== null && table !== undefined && rowsAnchor(table) === node) {
                containers.add(table);
            }
        } else if (node.data === 'jarvis radios' && getData(node, '__radioTemplate') !== undefined) {
            radioAnchors.push(node);
        }
    }
    for (const container of containers) {
        releaseContainer(container);
    }
    // Radio groups repeated from a template: the radios go and the template is put back; the bind that kept the
    // template (the control's, or a control's around root) forgets it
    for (const anchor of radioAnchors) {
        const template = getData(anchor, '__radioTemplate');
        if (anchor.parentNode !== null) {
            for (const sibling of Array.from(anchor.parentNode.children)) {
                if (radioOwner.get(sibling) === template) {
                    sibling.remove();
                }
            }
            anchor.replaceWith(template);
        }
        dropRadioName(getData(anchor, '__radioName'), anchor);
        const kept = getData(anchor, '__radioKept');
        if (kept !== undefined) {
            const paths = radioTemplates.get(kept[0]);
            if (paths !== undefined && paths.get(kept[1]) === kept[2]) {
                paths.delete(kept[1]);
            }
        }
        const first = getData(anchor, '__radioFirst');
        if (first !== undefined) {
            radioAnchorsOf.get(first)?.delete(anchor);
        }
        elementData.delete(anchor);
        storeOf(template, false)?.delete('__radioAnchor');
    }
    // The objects the elements under root show (the control's own, or those of a control around root): their links
    // to these elements go, and a bind made from several roots no longer holds the ones under root
    const linked = new Set();
    for (const el of all) {
        const store = storeOf(el, false);
        if (store === undefined) {
            continue;
        }
        const data = store.get('__buddyData');
        if (data !== undefined) {
            unlinkBuddy(data, store.get('__buddyProp'), el);
            linked.add(data);
        }
        const bound = store.get('__data');
        if (proxies.has(bound)) {
            linked.add(bound);
        }
    }
    // The first roots of controls whose other roots are all released now: kept only as the key of those binds
    const leftAlone = new Set();
    // A root of a control that matched several elements, not its first (see control): the bind records of that control
    // (they share one list of roots) no longer hold it, whatever it holds
    for (const el of all) {
        const first = storeOf(el, false)?.get('__controlFirst');
        const bound = first === undefined ? undefined : controlRoots.get(first);
        const roots = bound === undefined ? undefined : recordsOf(bound).find(r => Array.isArray(r.roots)
            && r.roots[0] === first)?.roots;
        if (roots !== undefined) {
            const k = roots.indexOf(el);
            if (k > 0) {
                roots.splice(k, 1);
            }
            if (roots.length === 1 && isReleased(first)) {
                leftAlone.add(first);
            }
        }
    }
    for (const data of linked) {
        if (!Array.isArray(proxies.get(data))) {
            unlinkBuddies(data, el => root === el || root.contains(el));
            for (const record of recordsOf(data)) {
                const roots = record.roots;
                if (Array.isArray(roots) && roots.length > 1) {
                    for (let k = roots.length - 1; k > 0; k--) {
                        if (root === roots[k] || root.contains(roots[k])) {
                            roots.splice(k, 1);
                        }
                    }
                    if (roots.length === 1 && controlRoots.has(roots[0]) && isReleased(roots[0])) {
                        leftAlone.add(roots[0]);
                    }
                }
            }
        }
    }
    releaseElements(all, keptFirst);
    // A bind of a control around root made later binds nothing here
    markReleased(root);
    // A first root released before (kept as the key of the binds of the others) whose others are now all released: its
    // control lets go of it too, so that it can be collected while the model lives
    for (const first of leftAlone) {
        const bound = controlRoots.get(first);
        if (bound !== undefined) {
            detachWithin(bound, first);
            controlRoots.delete(first);
        }
        releaseElements([first]);
    }
};

// Whether el, or an element around it, was released (and not bound again since)
const isReleased = (el) => {
    if (releasedRefs.length === 0) {
        return false;
    }
    for (let a = el; a !== null; a = a.parentElement) {
        if (releasedParts.has(a)) {
            return true;
        }
    }
    return false;
};

// The library's hold on elements being released: change listeners, radio clicks, matrix cell edits, delegated
// listeners, option selects and the library's own data (what the application stored stays)
const releaseElements = (all, keptFirst) => {
    for (const el of all) {
        if (keptFirst !== undefined && keptFirst.has(el)) {
            // The first root of a control whose other roots stay bound: the arrays, radio groups and binds of those
            // roots are kept under it. Its own listeners go.
            clearChange(el);
            const registered = listenerRegistry.get(el);
            if (registered !== undefined) {
                for (const entry of registered.values()) {
                    el.removeEventListener(entry.type, entry.listener, entry.capture);
                }
                listenerRegistry.delete(el);
            }
            continue;
        }
        clearChange(el);
        el.removeEventListener('click', radioClicked);
        el.removeEventListener('change', dynamicTableInputValidator);
        const registered = listenerRegistry.get(el);
        if (registered !== undefined) {
            for (const entry of registered.values()) {
                el.removeEventListener(entry.type, entry.listener, entry.capture);
            }
            listenerRegistry.delete(el);
        }
        const store = storeOf(el, false);
        if (store !== undefined) {
            const options = store.get('__selectOptions');
            if (options !== undefined) {
                dropOptionSelect(options, el);
            }
            // The library's own keys only: what the application stored stays
            for (const key of Array.from(store.keys())) {
                if (key.startsWith('__')) {
                    store.delete(key);
                }
            }
        }
        arrayContainers.delete(el);
        fieldOwners.delete(el);
        radioTemplates.delete(el);
        radioAnchorsOf.delete(el);
        controlElements.delete(el);
        repeatOwner.delete(el);
        radioOwner.delete(el);
        containerArrays.delete(el);
    }
};

// A two-way matrix table released: its matrix, data array and items no longer change it
const releaseMatrix = (table) => {
    const matrix = getData(table, '__matrix');
    const drop = (value) => {
        for (const key of [value, proxies.get(value), observers.get(value)]) {
            if (key !== undefined && matrixLinks.get(key)?.table === table) {
                matrixLinks.delete(key);
            }
        }
    };
    if (isObjectLike(matrix)) {
        drop(matrix);
        const items = matrix.data;
        if (Array.isArray(items)) {
            drop(items);
            for (const item of items) {
                if (isObjectLike(item)) {
                    drop(item);
                }
            }
        }
    }
    setData(table, '__matrixDraw', (getData(table, '__matrixDraw') ?? 0) + 1);
    setData(table, '__matrix', undefined);
};

const refreshOptions = function (observableOptions, newOptions) {
    observableOptions.splice(0, observableOptions.length);
    observableOptions.push(...newOptions);
};

let recordEventHandlers = false
let eventHandlers = []

// Removes the handlers recorded so far, and forgets them: a later call does not remove a handler registered again
// since, and the containers are not kept
const clearAllEventHandlers = () => {
    const recorded = eventHandlers;
    eventHandlers = [];
    for (let i = 0; i < recorded.length; i++) {
        delegateOff(recorded[i].parentDiv, recorded[i].event, jarvisSelector(recorded[i].selector));
        // A handleForm registration made through it goes too (its form handlers are not kept)
        formHandlers.delete(String(recorded[i].event) + '\u0000' + String(recorded[i].selector));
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
    // No ancestor, or no data object: nothing to sanitize
    const ancestor = document.querySelector(ancestorSelector);
    if (ancestor === null || !isObjectLike(data)) {
        return;
    }

    // Locate all custom-selects under the ancestor
    const customSelects = ancestor.querySelectorAll('[is="select-input"]');
    for (let i = 0; i < customSelects.length; i++) {
        const customSelect = customSelects[i];
        const jarvis = (customSelect.getAttribute('data-jarvis') ?? '').split('.')[0];
        const jarvisOptions = customSelect.getAttribute('data-jarvis-options');
        // A property the data does not have (or that is not an object): nothing to sanitize
        const pair = ownValue(data, jarvis);
        if (!isObjectLike(pair)) {
            continue;
        }
        const jarvisDataValue = pair.value;
        if (jarvisDataValue !== undefined) {
            let found = false
            const optionsData = ownValue(options, jarvisOptions);
            if (Array.isArray(optionsData)) {
                for (const option of optionsData) {
                    if (isObjectLike(option) && option.value === jarvisDataValue) {
                        pair.name = option.name;
                        found = true;
                        break;
                    }
                }
                if (!found) {
                    if (customSelect.hasAttribute('data-all') && customSelect.getAttribute('data-all') === 'false')
                        pair.name = '';
                    else
                        pair.name = messages.allOption;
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
export {boundData};
export {rowData};
export {rowIndex};
export {release};
export {setRequestTimeout};
