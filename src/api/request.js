import { FETCH_TIMEOUT_MS } from '../constants.js';

/**
 * A request that failed for a known reason. `message` is written for the user;
 * `note` is a few words for lists where the full message would not fit.
 */
export class RequestError extends Error {
    /** @param {'timeout'|'denied'|'not-found'|'bad-request'|'network'|'http'} kind */
    constructor(kind, message, note) {
        super(message);
        this.name = 'RequestError';
        this.kind = kind;
        this.note = note;
    }
}

function _httpError({ status, statusText }) {
    switch (status) {
        case 400:
            return new RequestError('bad-request',
                'USGS did not accept the request (400). Check the site number and the dates.', 'request not accepted');
        case 403:
        case 429:
            return new RequestError('denied',
                `USGS refused the request (${status}). There may have been too many requests, or the date range may be too large. ` +
                'Wait a few minutes or choose a shorter range, then try again.', 'refused by USGS');
        case 404:
            return new RequestError('not-found',
                'USGS found nothing for this request (404). Check the site number.', 'not found');
        default:
            return new RequestError('http',
                `USGS returned an error. HTTP error! status: ${status}${statusText ? ` - ${statusText}` : ''}`, 'request failed');
    }
}

/**
 * Fetch a URL and read its body, with a time limit covering both.
 * Rejects with a RequestError, or with an AbortError if the caller's own signal aborted.
 * @param {string} url
 * @param {(response: Response) => Promise<any>} read — e.g. r => r.json()
 * @param {{ signal?: AbortSignal, timeoutMs?: number }} [options]
 */
export async function request(url, read, { signal, timeoutMs = FETCH_TIMEOUT_MS } = {}) {
    const controller = new AbortController();
    const onAbort    = () => controller.abort();
    if (signal?.aborted) onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });

    let timedOut = false;
    const tid = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);

    try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw _httpError(response);
        return await read(response);
    } catch (error) {
        if (signal?.aborted) throw error;
        if (timedOut) {
            throw new RequestError('timeout',
                `USGS did not answer within ${timeoutMs / 1000} seconds. Try a shorter date range, or try again later.`, 'timed out');
        }
        // fetch reports every connection failure as a TypeError; its text differs by browser
        if (error instanceof TypeError) {
            throw new RequestError('network', 'Could not reach USGS. Check your internet connection.', 'could not reach USGS');
        }
        throw error;
    } finally {
        clearTimeout(tid);
        signal?.removeEventListener('abort', onAbort);
    }
}
