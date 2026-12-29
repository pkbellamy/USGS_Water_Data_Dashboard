import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** Put the real page markup (without its scripts) into the jsdom document. */
export function loadPage() {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    document.body.innerHTML = html
        .match(/<body[^>]*>([\s\S]*)<\/body>/)[1]
        .replace(/<script[\s\S]*?<\/script>/g, '');
}

/** A promise that the test settles by hand. */
export function deferred() {
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

/** Let pending promise callbacks run. */
export const flush = () => new Promise(r => setTimeout(r, 0));

export function makeLocalStorage() {
    const store = new Map();
    return {
        getItem:    (k)    => store.has(k) ? store.get(k) : null,
        setItem:    (k, v) => store.set(k, String(v)),
        removeItem: (k)    => store.delete(k),
        clear:      ()     => store.clear(),
        get length()       { return store.size; },
    };
}
