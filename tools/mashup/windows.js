let top = 3

export function floating(node) {
    const bar = node.querySelector(".windowbar")
    const resize = node.querySelector(".windowresize")
    let returnfocus

    function raise() {
        node.style.zIndex = ++top
    }

    function bounds(x, y, width, height) {
        const margin = 8
        const maxwidth = window.innerWidth - margin * 2
        const maxheight = window.innerHeight - margin * 2
        width = Math.max(Math.min(260, maxwidth), Math.min(maxwidth, width))
        height = Math.max(Math.min(160, maxheight), Math.min(maxheight, height))
        x = Math.max(margin, Math.min(window.innerWidth - width - margin, x))
        y = Math.max(margin, Math.min(window.innerHeight - height - margin, y))
        Object.assign(node.style, {left: x + "px", top: y + "px", width: width + "px", height: height + "px"})
    }

    function clamp() {
        if (node.hidden) return
        const rect = node.getBoundingClientRect()
        bounds(rect.x, rect.y, rect.width, rect.height)
    }

    function show(focus) {
        if (node.hidden) returnfocus = document.activeElement
        node.hidden = false
        raise()
        clamp()
        const control = focus || node.querySelector(".windowclose")
        control.focus()
    }

    function close() {
        if (node.hidden) return
        node.hidden = true
        if (node.contains(document.activeElement) && returnfocus?.isConnected) returnfocus.focus()
    }

    function gesture(handle, sizing) {
        let drag
        handle.addEventListener("pointerdown", event => {
            if (!event.isPrimary || event.button !== 0 || (!sizing && event.target.closest("button"))) return
            drag = {x: event.clientX, y: event.clientY, rect: node.getBoundingClientRect()}
            handle.setPointerCapture(event.pointerId)
            event.preventDefault()
        })
        handle.addEventListener("pointermove", event => {
            if (!drag) return
            const {x, y, width, height} = drag.rect
            const dx = event.clientX - drag.x
            const dy = event.clientY - drag.y
            if (sizing) bounds(x, y, Math.min(width + dx, window.innerWidth - x - 8), Math.min(height + dy, window.innerHeight - y - 8))
            else bounds(x + dx, y + dy, width, height)
        })
        handle.addEventListener("lostpointercapture", () => { drag = null })
    }

    gesture(bar, false)
    gesture(resize, true)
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
    node.querySelector(".windowclose").addEventListener("click", close)
    window.addEventListener("resize", clamp)
    return {show, close}
}
