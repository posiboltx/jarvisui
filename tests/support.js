// Helpers shared by the specs: the default envelope and a stub server on page.route.

export const envelope = (fields) => ({
    httpHeaders: null, httpStatusCode: 200, message: null, data: null, otherParams: null, errorCode: null, ...fields,
})

export const stub = async (page, path, responses) => {
    const bodies = []
    let call = 0
    await page.route(`**/stub/${path}*`, async (route) => {
        bodies.push({ url: route.request().url(), body: route.request().postData() })
        const answer = Array.isArray(responses) ? responses[Math.min(call, responses.length - 1)] : responses
        call += 1
        if (answer === 'abort') {
            await route.abort('failed')
            return
        }
        if (answer.delayMs) {
            await new Promise(resolve => setTimeout(resolve, answer.delayMs))
        }
        await route.fulfill({
            status: answer.status ?? 200,
            contentType: 'application/json',
            body: answer.raw !== undefined ? answer.raw : JSON.stringify(answer.json),
        })
    })
    return bodies
}
