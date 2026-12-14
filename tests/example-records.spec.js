// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Smoke test of examples/records/: list, search, paging, side-panel edit, create, delete with a confirmation,
// and field permissions per role (hidden, read-only, per-row access scope).
import { test, expect } from '@playwright/test'

test('examples/records: roles and field permissions, search, paging, edit, create, delete', async ({ page }) => {
    const errors = []
    page.on('pageerror', e => errors.push(String(e)))
    await page.goto('/examples/records/')
    const rows = page.locator('table[data-jarvis="recordTable"] tbody tr')
    const rowDeletes = page.locator('[data-jarvis="rowDelete"]')
    const panel = page.locator('#recordPanel')
    await expect(rows).toHaveCount(5)
    await expect(page.locator('#pageInfo')).toHaveText('Page 1 of 3 (14 records)')
    await expect(rows.nth(1).locator('td').nth(3)).toHaveText('South')

    // Viewer: no New, no Delete; the panel is read-only and the internal note is hidden
    await expect(page.locator('[data-jarvis="newRecord"]')).toBeHidden()
    await expect(rowDeletes.filter({ visible: true })).toHaveCount(0)
    await rows.nth(0).click()
    await expect(panel).toBeVisible()
    await expect(page.locator('#name')).toHaveValue('Acme Trading')
    await expect(page.locator('#name')).toBeDisabled()
    await expect(page.locator('#internalNote')).toBeHidden()
    await expect(page.locator('[data-jarvis="saveRecord"]')).toBeHidden()

    // Clerk (North branch): Delete only on rows inside the access scope; credit limit and branch read-only
    await page.selectOption('#role', 'clerk')
    await expect(panel).toBeHidden()
    await expect(page.locator('[data-jarvis="newRecord"]')).toBeVisible()
    await expect(rowDeletes.filter({ visible: true })).toHaveCount(3)
    await expect(rows.nth(1).locator('[data-jarvis="rowDelete"]')).toBeHidden()
    await rows.nth(0).click()
    await expect(page.locator('#name')).toBeEnabled()
    await expect(page.locator('#code')).toBeDisabled()
    await expect(page.locator('#branch')).toBeDisabled()
    await expect(page.getByRole('textbox', { name: 'Credit limit' }).last()).toBeDisabled()
    await expect(page.locator('#internalNote')).toBeVisible()
    await page.fill('#name', 'Acme Trading Co')
    await page.dispatchEvent('#name', 'change')
    await page.click('[data-jarvis="saveRecord"]')
    await expect(page.locator('#message')).toHaveText('Saved R001 Acme Trading Co')
    await expect(rows.nth(0).locator('td').nth(1)).toHaveText('Acme Trading Co')

    // A record of the other branch opens read-only, with a note
    await rows.nth(1).press('Enter')
    await expect(page.locator('#scopeNote')).toBeVisible()
    await expect(page.locator('#name')).toBeDisabled()
    await expect(page.locator('[data-jarvis="saveRecord"]')).toBeHidden()

    // Manager: everything editable, Delete on every row
    await page.selectOption('#role', 'manager')
    await expect(rowDeletes.filter({ visible: true })).toHaveCount(5)
    await rows.nth(1).click()
    await expect(page.locator('#scopeNote')).toBeHidden()
    await expect(page.getByRole('textbox', { name: 'Credit limit' }).last()).toBeEnabled()

    // Search and paging
    await page.fill('#search', 'coral')
    await expect(rows).toHaveCount(1)
    await expect(page.locator('#pageInfo')).toHaveText('Page 1 of 1 (1 record)')
    await page.fill('#search', '')
    await expect(page.locator('#pageInfo')).toHaveText('Page 1 of 3 (14 records)')
    await page.click('[data-jarvis="nextPage"]')
    await expect(page.locator('#pageInfo')).toHaveText('Page 2 of 3 (14 records)')
    await expect(rows.nth(0).locator('td').first()).toHaveText('R006')

    // Create: a field error first, then saved
    await page.click('[data-jarvis="newRecord"]')
    await expect(page.locator('#panelTitle')).toHaveText('New record')
    await page.fill('#code', 'R100')
    await page.dispatchEvent('#code', 'change')
    await page.click('[data-jarvis="saveRecord"]')
    await expect(page.locator('.field-error')).toHaveText(['Name is required'])
    await page.fill('#name', 'Orchid Imports')
    await page.dispatchEvent('#name', 'change')
    await page.click('[data-jarvis="saveRecord"]')
    await expect(page.locator('#message')).toHaveText('Saved R100 Orchid Imports')
    await expect(page.locator('#pageInfo')).toHaveText('Page 2 of 3 (15 records)')

    // Delete from a row, after the server's confirmation
    await rows.nth(0).locator('[data-jarvis="rowDelete"]').click()
    await expect(page.locator('#confirmDialog [data-role="message"]')).toHaveText('Delete R006 Falcon Logistics?')
    await page.click('#confirmDialog [data-role="yes"]')
    await expect(page.locator('#message')).toHaveText('Deleted R006 Falcon Logistics')
    await expect(page.locator('#pageInfo')).toHaveText('Page 2 of 3 (14 records)')
    expect(errors).toEqual([])
})
