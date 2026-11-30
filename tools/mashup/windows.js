let top = 3

export function floating(node) {
    const bar = node.querySelector(".windowbar")
    const resize = node.querySelector(".windowresize")
    const toggle = node.querySelector(".windowtoggle")
    const closer = node.querySelector(".windowclose")
    let returnfocus
    let moved = false

    function raise() {
        node.style.zIndex = ++top
    }

    function bounds(x, y, width, height) {
        const margin = 8
        const maxwidth = innerWidth - margin * 2
        const maxheight = innerHeight - margin * 2
        width = Math.max(Math.min(250, maxwidth), Math.min(maxwidth, width))
        height = Math.max(Math.min(150, maxheight), Math.min(maxheight, height))
        const visibleheight = node.classList.contains("collapsed") ? bar.offsetHeight + 2 : height
        x = Math.max(margin, Math.min(innerWidth - width - margin, x))
        y = Math.max(margin, Math.min(innerHeight - visibleheight - margin, y))
        Object.assign(node.style, {left: x + "px", top: y + "px", width: width + "px", height: height + "px"})
    }

    function clamp() {
        if (node.hidden) return
        const rect = node.getBoundingClientRect()
        bounds(rect.x, rect.y, rect.width, parseFloat(node.style.height) || rect.height)
    }

    function collapse(value) {
        if (!toggle) return
        const {x, y, width, height} = node.getBoundingClientRect()
        const expandedheight = parseFloat(node.style.height) || height
        node.classList.toggle("collapsed", value)
        toggle.setAttribute("aria-expanded", String(!value))
        bounds(x, y, width, expandedheight)
    }

    function show(focus) {
        if (node.hidden) returnfocus = document.activeElement
        node.hidden = false
        collapse(false)
        raise()
        clamp()
        const control = focus || toggle || closer
        control.focus()
    }

    function close() {
        if (toggle) {
            collapse(true)
            toggle.focus()
        } else if (!node.hidden) {
            node.hidden = true
            if (node.contains(document.activeElement) && returnfocus?.isConnected) returnfocus.focus()
        }
    }

    function gesture(handle, sizing) {
        let drag
        handle.addEventListener("pointerdown", event => {
            if (!event.isPrimary || event.button !== 0 || event.target.closest(".windowclose")) return
            moved = false
            drag = {x: event.clientX, y: event.clientY, rect: node.getBoundingClientRect()}
            handle.setPointerCapture(event.pointerId)
        })
        handle.addEventListener("pointermove", event => {
            if (!drag) return
            const {x, y, width, height} = drag.rect
            const dx = event.clientX - drag.x
            const dy = event.clientY - drag.y
            if (!moved && Math.hypot(dx, dy) < 4) return
            moved = true
            if (sizing) bounds(x, y, Math.min(width + dx, innerWidth - x - 8), Math.min(height + dy, innerHeight - y - 8))
            else bounds(x + dx, y + dy, width, parseFloat(node.style.height) || height)
        })
        handle.addEventListener("lostpointercapture", () => { drag = null })
    }

    gesture(toggle || bar, false)
    gesture(resize, true)
    toggle?.addEventListener("click", event => {
        if (!moved || event.detail === 0) collapse(!node.classList.contains("collapsed"))
        moved = false
    })
    resize.addEventListener("keydown", event => {
        const direction = {ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16]}[event.key]
        if (!direction) return
        event.preventDefault()
        const {x, y, width, height} = node.getBoundingClientRect()
        bounds(x, y, width + direction[0], height + direction[1])
    })
    node.addEventListener("pointerdown", raise)
    node.addEventListener("focusin", raise)
    node.addEventListener("keydown", event => {
        if (event.key === "Escape" && !event.defaultPrevented) {
            event.preventDefault()
            close()
        }
    })
    closer?.addEventListener("click", close)
    window.addEventListener("resize", clamp)
    return {show, close}
}
