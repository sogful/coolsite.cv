const scales = [1, 2, 4, 8, 12, 20, 32, 48, 72, 120, 200]
export const maxoffset = 3600

function timecode(seconds) {
    return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0")
}

function waveform(canvas, track, width) {
    canvas.width = Math.min(2400, Math.max(1, Math.ceil(width)))
    canvas.height = 52
    const {width: columns, height} = canvas
    const painter = canvas.getContext("2d")
    const samples = track.buffer.getChannelData(0)
    const from = track.start * track.buffer.sampleRate
    const span = (track.end - track.start) * track.buffer.sampleRate
    painter.strokeStyle = "#303030"
    painter.beginPath()
    for (let x = 0; x < columns; x++) {
        const start = Math.floor(from + x * span / columns)
        const end = Math.min(samples.length, Math.ceil(from + (x + 1) * span / columns))
        let peak = 0
        for (let index = start; index < end; index += Math.max(1, Math.floor((end - start) / 50))) {
            peak = Math.max(peak, Math.abs(samples[index]))
        }
        const amplitude = Math.max(0.4, peak * (height / 2 - 3))
        painter.moveTo(x + 0.5, height / 2 - amplitude)
        painter.lineTo(x + 0.5, height / 2 + amplitude)
    }
    painter.stroke()
    if (track.curve.every(value => value === 1)) return
    painter.strokeStyle = "#111"
    painter.beginPath()
    track.curve.forEach((value, index) => {
        const x = columns * index / 2
        const y = height - 2 - value * (height - 4) / 2
        if (index) painter.lineTo(x, y)
        else painter.moveTo(x, y)
    })
    painter.stroke()
}

/*//////////////////////////////////////////////////////////////////////*/

export function timeline({get, element, seek, duration}) {
    const viewport = get(".timeline")
    const body = get(".timelinebody")
    const ruler = get(".ruler")
    const lanes = get(".lanes")
    const headers = get(".trackheaders")
    const playhead = get(".playhead")
    const zoom = get(".zoom")
    const clips = new Map()
    let scale = scales[Number(zoom.value)]
    let width = 0
    let lasttime = 0
    let fitted = false

    function position(time) {
        lasttime = time
        playhead.style.transform = "translateX(" + time * scale + "px)"
    }

    function rulerlayout() {
        const step = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find(value => value * scale >= 64) || 1200
        const left = Math.floor(viewport.scrollLeft / scale / step) * step
        const right = Math.min(width / scale, (viewport.scrollLeft + viewport.clientWidth) / scale + step)
        const ticks = []
        for (let time = left; time <= right; time += step) {
            const tick = element("span", timecode(time), "tick")
            tick.style.left = time * scale + "px"
            ticks.push(tick)
        }
        ruler.replaceChildren(...ticks)
        body.style.setProperty("--grid", step * scale + "px")
    }

    function layout() {
        width = Math.max(viewport.clientWidth, Math.ceil((duration() + 5) * scale))
        body.style.width = width + "px"
        rulerlayout()
        for (const [track, clip] of clips) {
            const length = Math.max(8, (track.end - track.start) / track.rate * scale)
            clip.node.style.left = track.offset * scale + "px"
            clip.node.style.width = length + "px"
            clip.node.classList.toggle("muted", track.muted)
            clip.heading.classList.toggle("muted", track.muted)
            if (clip.start !== track.start || clip.end !== track.end || clip.width !== length || clip.curve !== track.curve.join(",")) {
                waveform(clip.canvas, track, length)
                Object.assign(clip, {start: track.start, end: track.end, width: length, curve: track.curve.join(",")})
            }
        }
        position(lasttime)
    }

    function setscale(next, anchor) {
        const time = (viewport.scrollLeft + anchor) / scale
        scale = next
        layout()
        viewport.scrollLeft = time * scale - anchor
        rulerlayout()
    }

    function fit() {
        fitted = true
        const length = Math.max(5, duration() + 5)
        const next = Math.max(0.1, (viewport.clientWidth - 1) / length)
        zoom.value = scales.reduce((closest, value, index) => Math.abs(value - next) < Math.abs(scales[closest] - next) ? index : closest, 0)
        setscale(next, 0)
        viewport.scrollLeft = 0
    }

    zoom.addEventListener("input", () => {
        fitted = false
        setscale(scales[Number(zoom.value)], viewport.clientWidth / 2)
    })
    get(".fit").addEventListener("click", fit)
    viewport.addEventListener("scroll", rulerlayout, {passive: true})
    ruler.addEventListener("click", event => {
        seek((event.clientX - body.getBoundingClientRect().left) / scale)
    })
    new ResizeObserver(() => fitted ? fit() : layout()).observe(viewport)

    function add(track, name, {move, inspect}) {
        const heading = element("button", name, "trackheader")
        heading.type = "button"
        heading.title = name
        heading.addEventListener("click", inspect)
        const lane = element("div", "", "lane")
        const clip = element("button", "", "clip")
        clip.type = "button"
        clip.title = name + " · drag to move or use arrow keys"
        const canvas = element("canvas")
        canvas.setAttribute("aria-hidden", "true")
        clip.append(element("span", name, "clipname"), canvas)
        lane.append(clip)
        lanes.append(lane)
        headers.append(heading)
        clips.set(track, {node: clip, canvas, lane, heading})
        clip.addEventListener("click", inspect)
        let drag
        function show(offset) {
            clip.style.left = offset * scale + "px"
            body.style.width = Math.max(width, (offset + (track.end - track.start) / track.rate + 5) * scale) + "px"
        }
        clip.addEventListener("pointerdown", event => {
            if (!event.isPrimary || event.button !== 0) return
            const offset = event.clientX - body.getBoundingClientRect().left - track.offset * scale
            drag = {offset, next: track.offset, initial: event.clientX}
            clip.setPointerCapture(event.pointerId)
            clip.classList.add("dragging")
        })
        clip.addEventListener("pointermove", event => {
            if (!drag) return
            const rect = viewport.getBoundingClientRect()
            if (event.clientX > rect.right - 28) viewport.scrollLeft += 14
            if (event.clientX < rect.left + 28) viewport.scrollLeft -= 14
            drag.next = Math.max(0, Math.min(maxoffset, (event.clientX - body.getBoundingClientRect().left - drag.offset) / scale))
            show(drag.next)
        })
        clip.addEventListener("pointerup", event => {
            if (!drag) return
            const next = drag.next
            const moved = Math.abs(event.clientX - drag.initial) > 2 || Math.abs(next - track.offset) * scale > 2
            drag = null
            clip.classList.remove("dragging")
            if (moved) {
                inspect()
                move(Math.round(next * 100) / 100)
            }
            else layout()
        })
        clip.addEventListener("lostpointercapture", () => {
            if (!drag) return
            drag = null
            clip.classList.remove("dragging")
            layout()
        })
        clip.addEventListener("keydown", event => {
            const direction = {"ArrowLeft": -1, "ArrowRight": 1}[event.key]
            if (!direction) return
            event.preventDefault()
            const delta = direction * (event.shiftKey ? 1 : 0.1)
            move(Math.max(0, Math.min(maxoffset, Math.round((track.offset + delta) * 100) / 100)))
        })
    }

    function select(track) {
        for (const [entry, {node, heading}] of clips) {
            const active = track === entry
            heading.setAttribute("aria-pressed", String(active))
            node.classList.toggle("active", active)
        }
    }

    function remove(track) {
        clips.get(track)?.lane.remove()
        clips.get(track)?.heading.remove()
        clips.delete(track)
    }

    return {add, remove, select, layout, position, fit}
}
