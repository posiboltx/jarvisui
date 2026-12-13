// Test-only custom component (never shipped). <test-picker> is registered through
// registerCustomComponent, so control() renders a bound value with render(value) and writes
// the element's value back to the object on a change event.
import { registerCustomComponent } from '../../src/jarvisui.js'

class TestPicker extends HTMLElement {
    constructor() {
        super()
        this.value = ''
    }

    // Called by control() with the bound value
    render(value) {
        this.value = value ?? ''
        this.textContent = this.value
    }

    // What a user pick would do: set the value and send a bubbling change event
    commit(value) {
        this.render(value)
        this.dispatchEvent(new Event('change', { bubbles: true }))
    }
}

registerCustomComponent('test-picker', TestPicker)
