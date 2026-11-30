import {catalogs, archivefiles, https, request} from "./catalogs.js"
import {schedule, wave, download} from "./audio.js"
import {stemcontrols} from "./stems.js"

const get = selector => document.querySelector(selector)
const tracks = []
let context
let sources = []
let playing = false
let position = 0
let started = 0
let rendering = false

function element(tag, text = "", classname = "") {
    const node = document.createElement(tag)
    node.textContent = text
    node.className = classname
    return node
}

function button(text, action) {
    const node = element("button", text, "btn")
    node.type = "button"
    node.addEventListener("click", action)
    return node
}

function link(text, url) {
    const node = element("a", text)
    node.href = url
    node.target = "_blank"
    node.rel = "noreferrer"
    return node
}

/*//////////////////////////////////////////////////////////////////////*/

const duration = () => Math.max(0, ...tracks.map(track => track.offset + (track.end - track.start) / track.rate))
const clock = time => Math.floor(time / 60) + ":" + String(Math.floor(time % 60)).padStart(2, "0")
const current = () => playing ? Math.max(position, context.currentTime - started) : position

function refresh() {
    const length = duration()
    const time = Math.min(length, current())
    get(".seek").max = length
    get(".seek").value = time
    get(".time").textContent = clock(time) + " / " + clock(length)
    get(".play").textContent = playing ? "pause" : "play"
    get(".empty").hidden = tracks.length > 0
    for (const selector of [".play", ".stop", ".seek", ".export"]) {
        get(selector).disabled = !length || (selector === ".export" && rendering)
    }
}

function halt(time = current()) {
    position = Math.min(time, duration())
    playing = false
    for (const source of sources) source.stop()
    sources = []
    refresh()
}

function start() {
    if (!duration()) return
    if (position >= duration()) position = 0
    const when = context.currentTime + 0.025
    sources = schedule(context, context.destination, tracks, position, when)
    started = when - position
    playing = true
    refresh()
}

function changed(action) {
    const resume = playing
    if (resume) halt()
    action()
    position = Math.min(position, duration())
    if (resume && position < duration()) start()
    refresh()
}

get(".play").addEventListener("click", async () => {
    if (playing) return halt()
    try {
        await context.resume()
        if (!playing) start()
    } catch (error) {
        get(".status").textContent = error.message
    }
})
get(".stop").addEventListener("click", () => halt(0))
get(".seek").addEventListener("input", event => {
    const target = event.target.valueAsNumber
    changed(() => { position = target })
})
function tick() {
    if (playing) {
        if (current() >= duration()) halt(duration())
        else refresh()
    }
    requestAnimationFrame(tick)
}
requestAnimationFrame(tick)

get(".export").addEventListener("click", async () => {
    rendering = true
    refresh()
    get(".status").textContent = "rendering mix..."
    try {
        const rate = 44100
        const offline = new OfflineAudioContext(2, Math.ceil(duration() * rate), rate)
        schedule(offline, offline.destination, tracks, 0, 0)
        download(wave(await offline.startRendering(), true), "mashup.wav")
        get(".status").textContent = "wav exported"
    } catch (error) {
        get(".status").textContent = "export failed: " + error.message
    } finally {
        rendering = false
        refresh()
    }
})

/*//////////////////////////////////////////////////////////////////////*/

async function decode(blob) {
    context ||= new AudioContext()
    try {
        return await context.decodeAudioData(await blob.arrayBuffer())
    } catch {
        throw new Error("this browser could not decode the audio file")
    }
}

function draw(canvas, track) {
    const painter = canvas.getContext("2d")
    const {width, height} = canvas
    const samples = track.buffer.getChannelData(0)
    painter.clearRect(0, 0, width, height)
    const left = track.start / track.buffer.duration * width
    const right = track.end / track.buffer.duration * width
    painter.fillStyle = "#e4daf5"
    painter.fillRect(left, 0, right - left, height)
    painter.strokeStyle = "#7254a1"
    painter.beginPath()
    for (let x = 0; x < width; x++) {
        const from = Math.floor(x * samples.length / width)
        const to = Math.floor((x + 1) * samples.length / width)
        let peak = 0
        for (let index = from; index < to; index += Math.max(1, Math.floor((to - from) / 50))) {
            peak = Math.max(peak, Math.abs(samples[index]))
        }
        painter.moveTo(x + 0.5, height * (0.5 - peak / 2))
        painter.lineTo(x + 0.5, height * (0.5 + peak / 2))
    }
    painter.stroke()
    painter.strokeStyle = "#493367"
    painter.lineWidth = 2
    painter.beginPath()
    track.curve.forEach((value, index) => {
        const x = left + (right - left) * index / 2
        const y = height - 3 - value * (height - 6) / 2
        if (index === 0) painter.moveTo(x, y)
        else painter.lineTo(x, y)
    })
    painter.stroke()
    painter.lineWidth = 1
}

function numberfield(name, min, max, value, change) {
    const label = element("label", name)
    const input = element("input")
    input.type = "number"
    input.min = min
    input.max = max
    input.step = "0.01"
    input.value = Number(value().toFixed(3))
    input.addEventListener("change", () => {
        if (Number.isFinite(input.valueAsNumber)) change(Math.max(min, Math.min(max, input.valueAsNumber)))
        input.value = Number(value().toFixed(3))
    })
    label.append(input)
    return label
}

function add(name, buffer, blob, caption = "", parent = null) {
    const track = {
        buffer, blob, start: parent?.start ?? 0, end: Math.min(parent?.end ?? buffer.duration, buffer.duration),
        offset: parent?.offset ?? 0, rate: parent?.rate ?? 1, pan: parent?.pan ?? 0,
        volume: parent?.volume ?? 1, muted: false, curve: [1, 1, 1]
    }
    if (track.start >= track.end) track.start = 0
    const card = element("article", "", "track")
    const header = element("div", "", "row")
    const mute = element("label", "mute")
    const checkbox = element("input")
    checkbox.type = "checkbox"
    checkbox.addEventListener("change", () => changed(() => { track.muted = checkbox.checked }))
    mute.prepend(checkbox)
    header.append(element("h3", name, "grow"), mute, button("remove", () => changed(() => {
        track.cancel?.()
        tracks.splice(tracks.indexOf(track), 1)
        card.remove()
    })))
    const canvas = element("canvas")
    canvas.width = 860
    canvas.height = 64
    canvas.setAttribute("aria-hidden", "true")
    const fields = element("div", "", "params")
    const geometry = [
        ["position (s)", "offset", 0, 3600], ["trim in (s)", "start", 0, buffer.duration],
        ["trim out (s)", "end", 0, buffer.duration], ["speed", "rate", 0.25, 4],
        ["volume", "volume", 0, 2], ["pan", "pan", -1, 1]
    ]
    for (const [label, key, min, max] of geometry) {
        fields.append(numberfield(label, min, max, () => track[key], value => changed(() => {
            if (key === "start") value = Math.min(value, track.end - Math.min(0.001, track.end))
            if (key === "end") value = Math.max(value, Math.min(buffer.duration, track.start + 0.001))
            track[key] = value
            draw(canvas, track)
        })))
    }
    const automation = element("details")
    const curve = element("div", "", "params")
    for (const [index, title] of ["start", "middle", "end"].entries()) {
        curve.append(numberfield(title, 0, 2, () => track.curve[index], value => changed(() => {
            track.curve[index] = value
            draw(canvas, track)
        })))
    }
    automation.append(element("summary", "volume curve"), curve)
    card.append(header, element("span", [clock(buffer.duration), caption].filter(Boolean).join(" · "), "caption hint"), canvas, fields, automation)
    if (!parent) {
        card.append(stemcontrols({track, name, element, link, button, decode, add, wave, download, muted: () => {
            changed(() => {
                track.muted = true
                checkbox.checked = true
            })
        }}))
    }
    draw(canvas, track)
    changed(() => {
        tracks.push(track)
        get(".tracks").append(card)
    })
}

async function local(files) {
    for (const file of files) {
        get(".status").textContent = "loading " + file.name + "..."
        try {
            add(file.name, await decode(file), file, "local file")
            get(".status").textContent = "added " + file.name
        } catch (error) {
            get(".status").textContent = file.name + ": " + error.message
        }
    }
}

get(".files").addEventListener("change", event => {
    local([...event.target.files])
    event.target.value = ""
})
const upload = get(".upload")
upload.addEventListener("dragover", event => {
    event.preventDefault()
    upload.classList.add("over")
})
upload.addEventListener("dragleave", () => upload.classList.remove("over"))
upload.addEventListener("drop", event => {
    event.preventDefault()
    upload.classList.remove("over")
    local([...event.dataTransfer.files])
})

/*//////////////////////////////////////////////////////////////////////*/

async function remote(name, url, caption, status) {
    status.textContent = "loading audio..."
    try {
        const blob = await (await request(url, {signal: AbortSignal.timeout(90000)})).blob()
        add(name, await decode(blob), blob, caption)
        status.textContent = "added to mix"
    } catch {
        status.textContent = "could not import this file. open the source, download the audio and add it locally."
    }
}

function result(item, source) {
    const card = element("article", "", "result")
    const row = element("div", "", "row")
    const title = item.title || "untitled"
    const caption = [source, item.artist, item.license].filter(Boolean).join(" · ")
    const status = element("span", "", "hint")
    status.setAttribute("role", "status")
    row.append(element("strong", title, "grow"))
    const page = https(item.page)
    const audio = https(item.audio)
    if (page) row.append(link("open source", page))
    if (audio) {
        row.append(button("add audio", async event => {
            const control = event.currentTarget
            control.disabled = true
            await remote(title, audio, caption, status)
            control.disabled = false
        }))
    }
    if (item.archive) {
        row.append(button("show files", async event => {
            const control = event.currentTarget
            control.disabled = true
            status.textContent = "finding audio files..."
            try {
                const files = await archivefiles(item.archive)
                status.textContent = files.length ? "" : "no downloadable audio files found"
                for (const file of files) {
                    const entry = element("div", "", "row")
                    const filestatus = element("span", "", "hint")
                    entry.append(link(file.name, file.url), button("add audio", async event => {
                        const addbutton = event.currentTarget
                        addbutton.disabled = true
                        await remote(file.name, file.url, caption, filestatus)
                        addbutton.disabled = false
                    }), filestatus)
                    card.append(entry)
                }
            } catch {
                status.textContent = "could not load archive files"
                control.disabled = false
            }
        }))
    }
    card.append(row, element("span", caption, "hint"), status)
    return card
}

const credentials = new Map([["Jamendo", get(".jamendo")], ["Freesound", get(".freesound")]])
const sourcesui = new Map()
for (const source of Object.keys(catalogs)) {
    const label = element("label", source)
    const input = element("input")
    input.type = "checkbox"
    input.checked = !credentials.has(source)
    label.prepend(input)
    get(".sources").append(label)
    sourcesui.set(source, input)
}

let search
get(".search").addEventListener("submit", async event => {
    event.preventDefault()
    search?.abort()
    const controller = new AbortController()
    search = controller
    const query = get(".query").value.trim()
    const results = get(".results")
    const status = get(".searchstatus")
    results.replaceChildren()
    results.hidden = true
    status.hidden = false
    if (!query) {
        status.textContent = "enter a track, artist, or sample"
        return
    }
    const selected = [...sourcesui].filter(([, input]) => input.checked).map(([source]) => source)
    const errors = []
    const enabled = selected.filter(source => {
        if (!credentials.has(source) || credentials.get(source).value.trim()) return true
        errors.push(source + " needs an API credential")
        return false
    })
    let count = 0
    let pending = enabled.length
    const update = () => {
        const notes = errors.length ? " · " + errors.join(", ") : ""
        status.textContent = pending ? "searching " + pending + " sources" + notes :
            (enabled.length ? count + " results" : "select a search source") + notes
    }
    update()
    const groups = enabled.map(source => {
        const group = element("div")
        results.append(group)
        return [source, group]
    })
    await Promise.all(groups.map(async ([source, group]) => {
        try {
            const items = await catalogs[source](query, controller.signal, credentials.get(source)?.value.trim())
            if (search !== controller) return
            for (const item of items) group.append(result(item, source))
            count += items.length
            results.hidden = !count
        } catch {
            if (search === controller) errors.push(source + " unavailable")
        } finally {
            if (search === controller) {
                pending--
                update()
            }
        }
    }))
})
