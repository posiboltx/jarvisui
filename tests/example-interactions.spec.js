// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Interaction tests of the examples beyond their smoke tests: nothing to click (and nothing that throws) before the
// first answer arrives, a save after deleting a row above the one being edited, and two confirmations asked quickly
// one after the other (one dialog at a time, each answer to its own question).
import { test, expect } from '@playwright/test'

let errors
test.beforeEach(async ({ page }) => {
    errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
})

test.afterEach(async () => {
    expect(errors).toEqual([])
})

// Holds every answer of the examples' fake server until window.releaseServer() is called
const holdServer = async (page) => {
    await page.addInitScript(() => {
        window.serverHeld = new Promise((resolve) => { window.releaseServer = resolve })
    })
    // The shared fake server, and the basic example's own one (it does not use shared.js)
    for (const pattern of ['**/examples/shared.js', '**/examples/basic/app.js']) {
        await page.route(pattern, async (route) => {
            const response = await route.fetch()
            const text = await response.text()
            const body = text.replace('await jarvis.sleep(', 'await window.serverHeld; await jarvis.sleep(')
            if (body === text) throw new Error(`holdServer: no fake-server delay found in ${route.request().url()}`)
            await route.fulfill({ response, body })
        })
    }
}

test.describe('before the first answer', () => {
    test('basic: no row to click until the customers arrive; buttons do nothing', async ({ page }) => {
        await holdServer(page)
        await page.goto('/examples/basic/')
        await page.waitForFunction(() => document.querySelector('#formTitle')?.textContent === 'New customer')
        const rows = page.locator('table[data-jarvis="customerTable"] tbody tr')
        await expect(rows).toHaveCount(0)
        await page.click('[data-jarvis="clear"]')
        await page.evaluate(() => window.releaseServer())
        await expect(rows).toHaveCount(3)
    })

    test('records: no row to click until the first page arrives', async ({ page }) => {
        await holdServer(page)
        await page.goto('/examples/records/')
        await page.waitForTimeout(100)
        const rows = page.locator('table[data-jarvis="recordTable"] tbody tr')
        await expect(rows).toHaveCount(0)
        await page.evaluate(() => window.releaseServer())
        await expect(rows).toHaveCount(5)
    })

    test('order-entry and matrix: clicks and changes before the data arrives throw nothing', async ({ page }) => {
        await holdServer(page)
        await page.goto('/examples/order-entry/')
        await page.waitForTimeout(100)
        await expect(page.locator('table[data-jarvis="orderLines"] tbody tr')).toHaveCount(0)
        await page.click('[data-jarvis="addLine"]')
        await page.click('[data-jarvis="saveOrder"]')
        await page.evaluate(() => window.releaseServer())
        await expect(page.locator('table[data-jarvis="orderLines"] tbody tr')).toHaveCount(1)

        await page.goto('/examples/matrix/')
        await page.waitForTimeout(100)
        await page.click('[data-jarvis="readOnly"]')
        await page.click('[data-jarvis="saveStock"]')
        await page.evaluate(() => window.releaseServer())
        await expect(page.locator('#totalUnits')).not.toHaveText('')
    })
})

test('basic: deleting a row above the one being edited, then saving, updates that customer (no duplicate)', async ({ page }) => {
    page.on('dialog', (d) => d.accept())
    await page.goto('/examples/basic/')
    const rows = page.locator('table[data-jarvis="customerTable"] tbody tr')
    await expect(rows).toHaveCount(3)
    await rows.nth(2).locator('[data-jarvis="edit"]').click()
    await expect(page.locator('#name')).toHaveValue('Coral Foods')
    await rows.nth(0).locator('[data-jarvis="remove"]').click()
    await expect(rows).toHaveCount(2)
    await page.fill('#city', 'Durban')
    await page.dispatchEvent('#city', 'change')
    await page.click('[data-jarvis="save"]')
    await expect(page.locator('#message')).toHaveText('Saved Coral Foods')
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0).locator('td').first()).toHaveText('Blue Harbour')
    await expect(rows.nth(1).locator('td').nth(1)).toHaveText('Durban')
})

test('order-entry: two removals confirmed quickly are asked one after the other; each answer goes to its own line', async ({ page }) => {
    await page.goto('/examples/order-entry/')
    const rows = page.locator('table[data-jarvis="orderLines"] tbody tr')
    await expect(rows).toHaveCount(1)
    await rows.nth(0).locator('select').selectOption('P1')
    await expect(page.locator('[data-jarvis="orderTotals"] [data-jarvis="itemCount"]')).toHaveText('1')
    await page.click('[data-jarvis="addLine"]')
    await page.click('[data-jarvis="addLine"]')
    await expect(rows).toHaveCount(3)
    const dialog = page.locator('#confirmDialog')
    const message = dialog.locator('[data-role="message"]')
    // Remove the first line, then the third, before the first question is answered
    await rows.nth(0).locator('[data-jarvis="removeLine"]').click()
    await rows.nth(2).locator('[data-jarvis="removeLine"]').click()
    await expect(dialog).toBeVisible()
    await expect(message).toHaveText('Remove 1 × Notebook A5 from the order?')
    await page.waitForTimeout(400)       // the second answer from the server is in; its question waits
    await dialog.locator('[data-role="no"]').click()
    await expect(dialog).toBeVisible()
    await expect(message).toHaveText('Remove this empty line from the order?')
    await dialog.locator('[data-role="yes"]').click()
    await expect(dialog).toBeHidden()
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0).locator('select')).toHaveValue('P1')
    await expect(rows.nth(1).locator('select')).toHaveValue('')
})
