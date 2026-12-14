#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// A minimal static file server for the tests and the examples. No dependencies.
//   node scripts/serve.js [port]        (default 4173, or the PORT environment variable)
// Serves the repository root on 127.0.0.1 only. Not meant for production use.

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const port = Number(process.argv[2] || process.env.PORT || 4173);
const host = '127.0.0.1';

const types = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.map': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.txt': 'text/plain; charset=utf-8',
};

const send = (res, status, body, type = 'text/plain; charset=utf-8') => {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(body);
};

const server = createServer(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        send(res, 405, 'Method not allowed');
        return;
    }
    let pathname;
    try {
        pathname = decodeURIComponent(new URL(req.url, `http://${host}`).pathname);
    } catch {
        send(res, 400, 'Bad request');
        return;
    }
    let file = normalize(join(root, pathname));
    if (file !== root && !file.startsWith(root + sep)) {
        send(res, 403, 'Forbidden');
        return;
    }
    try {
        let info = await stat(file);
        if (info.isDirectory()) {
            if (!pathname.endsWith('/')) {
                res.writeHead(301, { Location: pathname + '/' });
                res.end();
                return;
            }
            file = join(file, 'index.html');
            info = await stat(file);
        }
        const body = await readFile(file);
        send(res, 200, req.method === 'HEAD' ? undefined : body,
            types[extname(file).toLowerCase()] || 'application/octet-stream');
    } catch {
        send(res, 404, 'Not found');
    }
});

server.listen(port, host, () => {
    console.log(`Serving ${root} at http://${host}:${port}/`);
});
