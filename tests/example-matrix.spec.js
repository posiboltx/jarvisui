// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Smoke test of examples/matrix/: size × colour cells, unavailable combinations, edit, read-only view, save.
import { test, expect } from '@playwright/test'

test('examples/matrix: cells, unavailable combinations, edit, read-only toggle, save, other product', async ({ page }) => {
    const errors = []
    page.on('pageerror', e => errors.push(String(e)))
    await page.goto('/examples/matrix/')
    const table = page.locator('table[data-jarvis="stockMatrix"]')
    await expect(table.locator('tbody tr')).toHaveCount(4)
    await expect(table.locator('thead th')).toHaveText(['', 'Red', 'Blue', 'Black', 'White'])
    await expect(table.locator('input')).toHaveCount(14)
    await expect(table.locator('.inactive-variant-cell')).toHaveCount(2)
    await expect(table.locator('.inactive-variant-cell').first()).toHaveAttribute('title', 'Not available')

    const total = async () => Number(await page.locator('#totalUnits').textContent())
    const before = await total()
    const cell = page.getByRole('textbox', { name: 'M, Blue' })
    const old = Number(await cell.inputValue())
    await cell.fill('9')
    await cell.press('Tab')
    await expect.poll(total).toBe(before - old + 9)

    await page.click('[data-jarvis="saveStock"]')
    await expect(page.locator('#message')).toHaveText(`Saved ${before - old + 9} units of T-shirt in 14 combinations`)

    // Read only: text instead of fields, Save off; the edit is kept
    await page.check('[data-jarvis="readOnly"]')
    await expect(table.locator('input')).toHaveCount(0)
    await expect(page.locator('[data-jarvis="saveStock"]')).toBeDisabled()
    await expect(table.locator('tbody tr').nth(1).locator('td').nth(2)).toHaveText('9')
    await page.uncheck('[data-jarvis="readOnly"]')
    await expect(page.getByRole('textbox', { name: 'M, Blue' })).toHaveValue('9')

    await page.selectOption('#product', 'H1')
    await expect(table.locator('tbody tr')).toHaveCount(3)
    await expect(table.locator('input')).toHaveCount(5)
    await expect(table.locator('.inactive-variant-cell')).toHaveCount(1)
    expect(errors).toEqual([])
})
