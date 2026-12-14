// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Posibolt
//
// Browser tests of the optional components in components/: <jarvis-tag-input> and <jarvis-number-input>.
// They run on tests/harness.html; each test imports the components it needs, which share the harness's
// copy of src/jarvisui.js (the same module URL).
import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
    await page.goto('/tests/harness.html')
    await page.waitForFunction(() => window.harness !== undefined)
    await page.evaluate(async () => {
        const tags = await import('/components/tag-input.js')
        const numbers = await import('/components/number-input.js')
        tags.registerTagInput()
        numbers.registerNumberInput()
        tags.registerTagInput()          // a second call does nothing
        window.changes = 0
        document.addEventListener('change', (e) => {
            if (e.target.tagName.startsWith('JARVIS-')) window.changes += 1
        })
    })
})

const mount = (page, html) => page.evaluate((markup) => {
    document.getElementById('fixture').innerHTML = markup
}, html)

test.describe('jarvis-tag-input', () => {
    test('binds an array both ways: object to chips with data-jarvis-bd, chips to object on change', async ({ page }) => {
        await mount(page, `<form data-jarvis="tagForm" data-jarvis-bd>
            <jarvis-tag-input data-jarvis="tags" aria-label="Order tags"></jarvis-tag-input></form>`)
        const chips = page.locator('jarvis-tag-input li')
        await page.evaluate(() => {
            window.model = window.jarvis.control('tagForm', { tags: ['red', 'blue', 'red'] })
        })
        await expect(chips).toHaveText([/red/, /blue/])
        // object to element: assigning a new array to the bound object redraws the chips
        await page.evaluate(() => { window.model.tags = ['green'] })
        await expect(chips).toHaveText([/green/])
        // element to object: a tag typed by the user reaches the object as an array
        await page.locator('jarvis-tag-input input').fill('yellow')
        await page.locator('jarvis-tag-input input').press('Enter')
        await expect.poll(() => page.evaluate(() => window.model.tags)).toEqual(['green', 'yellow'])
        await page.getByRole('button', { name: 'Remove green' }).click()
        expect(await page.evaluate(() => window.model.tags)).toEqual(['yellow'])
        expect(await page.evaluate(() => window.changes)).toBe(2)
    })

    test('binds a comma-separated string both ways, keeping the string shape', async ({ page }) => {
        await mount(page, `<form data-jarvis="tagForm" data-jarvis-bd>
            <jarvis-tag-input data-jarvis="tags" aria-label="Order tags"></jarvis-tag-input></form>`)
        const chips = page.locator('jarvis-tag-input li')
        await page.evaluate(() => {
            window.model = window.jarvis.control('tagForm', { tags: 'red, blue,,red' })
        })
        await expect(chips).toHaveText([/red/, /blue/])
        // object to element: assigning to the bound object redraws the chips
        await page.evaluate(() => { window.model.tags = 'green' })
        await expect(chips).toHaveText([/green/])
        // element to object: a tag typed by the user reaches the object, in the shape it was given (a string)
        await page.locator('jarvis-tag-input input').fill('yellow')
        await page.locator('jarvis-tag-input input').press('Enter')
        await expect.poll(() => page.evaluate(() => window.model.tags)).toBe('green,yellow')
        await page.getByRole('button', { name: 'Remove green' }).click()
        expect(await page.evaluate(() => window.model.tags)).toBe('yellow')
        expect(await page.evaluate(() => window.changes)).toBe(2)
    })

    test('value is an array of strings when the element is given an array', async ({ page }) => {
        await mount(page, '<jarvis-tag-input aria-label="Labels"></jarvis-tag-input>')
        const result = await page.evaluate(() => {
            const el = document.querySelector('jarvis-tag-input')
            const empty = el.value
            el.render(['a', ' b ', 'A', '', null, 'c'])
            return { empty, value: el.value, changes: window.changes }
        })
        expect(result.empty).toEqual([])
        expect(result.value).toEqual(['a', 'b', 'c'])
        expect(result.changes).toBe(0)       // render never sends a change event
    })

    test('keyboard: Enter and comma add, no duplicates, Backspace removes the last, remove buttons', async ({ page }) => {
        await mount(page, '<jarvis-tag-input aria-label="Labels"></jarvis-tag-input>')
        await page.evaluate(() => document.querySelector('jarvis-tag-input').render([]))
        const input = page.getByRole('textbox', { name: 'Labels' })
        const chips = page.locator('jarvis-tag-input li')
        await input.focus()
        await page.keyboard.type('one')
        await page.keyboard.press('Enter')
        await page.keyboard.type('two,')
        await expect(chips).toHaveText([/one/, /two/])
        await expect(input).toHaveValue('')
        // A tag that is already there, in any case, is not added again
        await page.keyboard.type('ONE')
        await page.keyboard.press('Enter')
        await expect(chips).toHaveCount(2)
        await expect(page.locator('jarvis-tag-input .sr')).toHaveText('ONE is already added')
        await page.keyboard.type('three')
        await page.keyboard.press('Enter')
        // Backspace in the empty field removes the last tag; with text in the field it edits the text
        await page.keyboard.type('x')
        await page.keyboard.press('Backspace')
        await expect(chips).toHaveCount(3)
        await page.keyboard.press('Backspace')
        await expect(chips).toHaveText([/one/, /two/])
        // Each chip's remove button is reachable and named; focus moves to the next chip
        await expect(page.getByRole('button', { name: 'Remove one' })).toBeVisible()
        await page.getByRole('button', { name: 'Remove one' }).focus()
        await page.keyboard.press('Enter')
        await expect(chips).toHaveText([/two/])
        await expect(page.getByRole('button', { name: 'Remove two' })).toBeFocused()
        expect(await page.evaluate(() => document.querySelector('jarvis-tag-input').value)).toEqual(['two'])
        expect(await page.evaluate(() => window.changes)).toBe(5)
    })

    test('readonly from a field-permission configuration disables editing', async ({ page }) => {
        await mount(page, `<form data-jarvis="tagForm">
            <div data-jarvis-display="tags"><jarvis-tag-input data-jarvis="tags" aria-label="Tags"></jarvis-tag-input></div></form>`)
        await page.evaluate(() => window.jarvis.control('tagForm', { tags: ['a', 'b'], privConfig: { tags: 'readonly' } }))
        await expect(page.getByRole('textbox', { name: 'Tags' })).toBeDisabled()
        await expect(page.getByRole('button', { name: 'Remove a' })).toBeHidden()
        expect(await page.evaluate(() => document.querySelector('jarvis-tag-input').disabled)).toBe(true)
    })
})

test.describe('jarvis-number-input', () => {
    test('binds both ways: object to field with data-jarvis-bd, field to object on change', async ({ page }) => {
        await mount(page, `<form data-jarvis="priceForm" data-jarvis-bd>
            <jarvis-number-input data-jarvis="price" data-locale="en-US" data-currency="USD" aria-label="Price"></jarvis-number-input>
            <input type="text" data-jarvis="note" aria-label="Note"></form>`)
        const field = page.getByRole('textbox', { name: 'Price' })
        await page.evaluate(() => { window.model = window.jarvis.control('priceForm', { price: 1234.5, note: '' }) })
        await expect(field).toHaveValue('$1,234.50')
        await page.evaluate(() => { window.model.price = 7 })
        await expect(field).toHaveValue('$7.00')
        await page.evaluate(() => { window.model.price = null })
        await expect(field).toHaveValue('')
        await field.fill('42.5')
        await page.getByRole('textbox', { name: 'Note' }).focus()
        await expect(field).toHaveValue('$42.50')
        expect(await page.evaluate(() => window.model.price)).toBe(42.5)
        expect(await page.evaluate(() => window.changes)).toBe(1)
    })

    test('en-US: formats, shows the raw number while editing, parses grouping and rounds to the decimals', async ({ page }) => {
        await mount(page, `<jarvis-number-input data-locale="en-US" data-currency="USD" aria-label="Amount"></jarvis-number-input>
            <jarvis-number-input data-locale="en-US" data-decimals="0" aria-label="Quantity"></jarvis-number-input>`)
        await page.evaluate(() => document.querySelector('jarvis-number-input').render('1234.5'))
        const amount = page.getByRole('textbox', { name: 'Amount' })
        await expect(amount).toHaveValue('$1,234.50')
        await amount.focus()
        await expect(amount).toHaveValue('1234.5')
        await amount.fill('$2,345.678')
        await amount.press('Enter')
        await expect(amount).toHaveValue('2345.68')
        await amount.blur()
        await expect(amount).toHaveValue('$2,345.68')
        const quantity = page.getByRole('textbox', { name: 'Quantity' })
        await quantity.fill('12.6')
        await quantity.blur()
        await expect(quantity).toHaveValue('13')
        const values = await page.evaluate(() => Array.from(document.querySelectorAll('jarvis-number-input')).map(e => e.value))
        expect(values).toEqual([2345.68, 13])
        // Not a number: refused, the previous value comes back, no change event
        await amount.fill('12abc')
        await amount.blur()
        await expect(amount).toHaveValue('$2,345.68')
        // Empty: null
        await amount.fill('')
        await amount.blur()
        await expect(amount).toHaveValue('')
        const end = await page.evaluate(() => ({ value: document.querySelector('jarvis-number-input').value, changes: window.changes }))
        expect(end).toEqual({ value: null, changes: 3 })
    })

    test('de-DE: formats with the locale symbols and reads them back', async ({ page }) => {
        await mount(page, '<jarvis-number-input data-locale="de-DE" data-currency="EUR" aria-label="Betrag"></jarvis-number-input>')
        await page.evaluate(() => document.querySelector('jarvis-number-input').render(1234.5))
        const amount = page.getByRole('textbox', { name: 'Betrag' })
        const normalised = async () => (await amount.inputValue()).replace(/[  ]/g, ' ')
        expect(await normalised()).toBe('1.234,50 €')
        await amount.focus()
        await expect(amount).toHaveValue('1234,5')
        await amount.fill('9.876,5 €')
        await amount.blur()
        expect(await normalised()).toBe('9.876,50 €')
        const result = await page.evaluate(() => {
            const el = document.querySelector('jarvis-number-input')
            return { value: el.value, parsed: el.parse('-1.000,25'), bad: el.parse('1,2,3') }
        })
        expect(result.value).toBe(9876.5)
        expect(result.parsed).toBe(-1000.25)
        expect(result.bad).toBeNaN()
    })

    test('readonly attribute keeps the formatted text while focused', async ({ page }) => {
        await mount(page, '<jarvis-number-input readonly data-locale="en-US" data-decimals="2" aria-label="Total"></jarvis-number-input>')
        await page.evaluate(() => document.querySelector('jarvis-number-input').render(1500))
        const total = page.getByRole('textbox', { name: 'Total' })
        await total.focus()
        await expect(total).toHaveValue('1,500.00')
        await expect(total).not.toBeEditable()
    })
})
