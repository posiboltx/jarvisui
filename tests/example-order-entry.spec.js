// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Smoke test of examples/order-entry/: header field errors, customer and tags, line grid with prices and totals,
// line removal confirmed by the server, and a save that waits for a price lookup still on its way.
import { test, expect } from '@playwright/test'

test('examples/order-entry: field errors, lines, totals, confirmed removal, save after a pending lookup', async ({ page }) => {
    const errors = []
    page.on('pageerror', e => errors.push(String(e)))
    await page.goto('/examples/order-entry/')
    const rows = page.locator('table[data-jarvis="orderLines"] tbody tr')
    await expect(rows).toHaveCount(1)
    await expect(page.locator('#orderNo')).toHaveText('(new)')

    // Save without a customer: the server's field error is shown on the header field
    await page.click('[data-jarvis="saveOrder"]')
    await expect(page.locator('.field-error')).toHaveText(['Choose a customer from the list'])
    await expect(page.locator('#customer')).toHaveClass(/is-invalid/)

    // Header: customer through the select-input, a tag
    await page.fill('#customer', 'Blue Harbour')
    await page.dispatchEvent('#customer', 'change')
    const tagField = page.getByRole('textbox', { name: 'Order tags' })
    await tagField.fill('urgent')
    await tagField.press('Enter')
    await expect(page.locator('jarvis-tag-input li')).toHaveText([/urgent/])

    // Line 1: product (its price comes from the server), quantity; line and order totals follow
    await rows.nth(0).getByRole('combobox', { name: 'Product' }).selectOption('P3')
    await expect(rows.nth(0).getByRole('textbox', { name: 'Price' })).toHaveValue('$24.90')
    const quantity = rows.nth(0).getByRole('textbox', { name: 'Quantity' })
    await quantity.fill('2')
    await quantity.press('Tab')
    await expect(rows.nth(0).getByRole('textbox', { name: 'Line total' })).toHaveValue('$49.80')
    await expect(page.getByRole('textbox', { name: 'Order total' })).toHaveValue('$49.80')
    await expect(page.locator('[data-jarvis="itemCount"]')).toHaveText('2')

    // Add a line and remove it after the server's confirmation; "No" keeps it
    await page.click('[data-jarvis="addLine"]')
    await expect(rows).toHaveCount(2)
    await rows.nth(1).locator('[data-jarvis="removeLine"]').click()
    await expect(page.locator('#confirmDialog')).toBeVisible()
    await expect(page.locator('#confirmDialog [data-role="message"]')).toHaveText('Remove this empty line from the order?')
    await page.click('#confirmDialog [data-role="no"]')
    await expect(rows).toHaveCount(2)
    await rows.nth(1).locator('[data-jarvis="removeLine"]').click()
    await page.click('#confirmDialog [data-role="yes"]')
    await expect(rows).toHaveCount(1)
    await expect(page.locator('#message')).toHaveText('Removed this empty line')

    // A new line whose price lookup is still on its way when Save is clicked: Save waits for it
    await page.click('[data-jarvis="addLine"]')
    await rows.nth(1).getByRole('combobox', { name: 'Product' }).selectOption('P1')
    await page.click('[data-jarvis="saveOrder"]')
    await expect(page.locator('#message')).toHaveText('Order SO-1001 saved: 2 line(s), total 53.30 USD')
    await expect(page.locator('#orderNo')).toHaveText('SO-1001')
    await expect(page.locator('.field-error')).toHaveCount(0)

    // Currency is an attribute of the number component
    await page.selectOption('#currency', 'EUR')
    await expect(page.getByRole('textbox', { name: 'Order total' })).toHaveValue('€53.30')
    expect(errors).toEqual([])
})

test('examples/order-entry: Remove activated twice before the dialog opens removes that line only', async ({ page }) => {
    const errors = []
    page.on('pageerror', e => errors.push(String(e)))
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
    await page.goto('/examples/order-entry/')
    const rows = page.locator('table[data-jarvis="orderLines"] tbody tr')
    await expect(rows).toHaveCount(1)
    await page.click('[data-jarvis="addLine"]')
    await page.click('[data-jarvis="addLine"]')
    await rows.nth(0).getByRole('combobox', { name: 'Product' }).selectOption('P1')
    await rows.nth(1).getByRole('combobox', { name: 'Product' }).selectOption('P2')
    await rows.nth(2).getByRole('combobox', { name: 'Product' }).selectOption('P4')
    // Two activations of the first line's Remove (two separate clicks, as two Enter presses give) before any dialog
    await page.evaluate(() => {
        const button = document.querySelectorAll('[data-jarvis="removeLine"]')[0]
        button.click()
        button.click()
    })
    await expect(page.locator('#confirmDialog')).toBeVisible()
    await page.click('#confirmDialog [data-role="yes"]')
    await expect(rows).toHaveCount(2)
    // a second question, if any, is answered Yes too: still only that line goes
    await page.waitForTimeout(300)
    if (await page.locator('#confirmDialog').isVisible()) {
        await page.click('#confirmDialog [data-role="yes"]')
        await page.waitForTimeout(300)
    }
    const products = await rows.evaluateAll(trs => trs.map(tr => tr.querySelector('select').value))
    expect(products).toEqual(['P2', 'P4'])
    expect(errors).toEqual([])
})

test.describe('examples/order-entry in a time zone ahead of UTC', () => {
    test.use({ timezoneId: 'Pacific/Kiritimati' })
    test('the default order date is the local date, not the UTC date', async ({ page }) => {
        const errors = []
        page.on('pageerror', e => errors.push(String(e)))
        // 20:00 UTC on 1 March is 10:00 on 2 March in Kiritimati (UTC+14)
        await page.clock.install({ time: new Date('2026-03-01T20:00:00Z') })
        await page.goto('/examples/order-entry/')
        await expect(page.locator('#orderDate')).toHaveValue('2026-03-02')
        expect(errors).toEqual([])
    })
})
