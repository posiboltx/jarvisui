// Smoke test of the runnable example in examples/basic/: list, validation, add, edit and delete with a confirmation.
import { test, expect } from '@playwright/test'
test('examples/basic: list, field errors, add, edit, delete with confirm', async ({ page }) => {
    const errors = []
    page.on('pageerror', e => errors.push(String(e)))
    page.on('dialog', d => d.accept())
    await page.goto('/examples/basic/')
    const rows = page.locator('table[data-jarvis="customerTable"] tbody tr')
    await expect(rows).toHaveCount(3)
    await expect(rows.nth(1).locator('td').nth(2)).toHaveText('On hold')
    // validation
    await page.click('[data-jarvis="save"]')
    await expect(page.locator('.field-error')).toHaveCount(2)
    // add
    await page.fill('#name', 'Delta Retail'); await page.dispatchEvent('#name', 'change')
    await page.fill('#city', 'Riyadh'); await page.dispatchEvent('#city', 'change')
    await page.click('[data-jarvis="save"]')
    await expect(rows).toHaveCount(4)
    await expect(rows.nth(3).locator('td').first()).toHaveText('Delta Retail')
    await expect(page.locator('#message')).toHaveText('Saved Delta Retail')
    // edit
    await rows.nth(0).locator('[data-jarvis="edit"]').click()
    await expect(page.locator('#name')).toHaveValue('Acme Trading')
    await page.fill('#city', 'Durban'); await page.dispatchEvent('#city', 'change')
    await page.selectOption('#status', 'H')
    await page.click('[data-jarvis="save"]')
    await expect(rows.nth(0).locator('td').nth(1)).toHaveText('Durban')
    await expect(rows.nth(0).locator('td').nth(2)).toHaveText('On hold')
    // delete with confirm
    await rows.nth(1).locator('[data-jarvis="remove"]').click()
    await expect(rows).toHaveCount(3)
    await expect(page.locator('#message')).toHaveText('Deleted Blue Harbour')
    expect(errors).toEqual([])
})

test('examples/: the gallery links every example', async ({ page }) => {
    await page.goto('/examples/')
    const links = page.locator('.gallery a')
    await expect(links).toHaveCount(4)
    for (const href of await links.evaluateAll(as => as.map(a => a.getAttribute('href')))) {
        const response = await page.request.get(new URL(href, page.url()).toString())
        expect(response.status(), href).toBe(200)
    }
})
