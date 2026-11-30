import {request} from "./catalogs.js"

const origin = "http://127.0.0.1:8765"
const installed = location.origin === origin
let active = false

async function api(path, signal, options) {
    const response = await fetch(origin + "/mvsep/" + path, {signal, ...options})
    const data = await response.json().catch(() => ({}))
    if (!response.ok || !data.success) throw new Error(data.data?.message || "MVSEP request failed")
    return data
}

async function separate(track, key, signal, update, name, wave, mode) {
    const form = new FormData()
    form.append("api_token", key)
    form.append("sep_type", mode)
    const file = track.blob instanceof File && /\.(mp3|wav|flac|m4a|ogg)$/i.test(track.blob.name) ? track.blob : wave(track.buffer)
    form.append("audiofile", file, file.name || name + ".wav")
    const created = await api("create", AbortSignal.any([signal, AbortSignal.timeout(180000)]), {method: "POST", body: form})
    if (!created.data?.hash) throw new Error("MVSEP did not return a job id")
    const query = new URLSearchParams({hash: created.data.hash})
    const deadline = Date.now() + 3600000
    while (Date.now() < deadline) {
        update("waiting for MVSEP...")
        await new Promise(resolve => setTimeout(resolve, 6000))
        const result = await api("get?" + query, AbortSignal.any([signal, AbortSignal.timeout(20000)]))
        if (result.status === "done") return result.data.files
        if (result.status === "failed") throw new Error(result.data.message || "separation failed")
    }
    throw new Error("separation is still queued. check your job on MVSEP.")
}

/*//////////////////////////////////////////////////////////////////////*/

export function stemcontrols({track, name, element, link, button, decode, add, wave, download, muted}) {
    const panel = element("div", "", "stemoptions")
    const status = element("p", "", "stemstatus hint")
    status.setAttribute("role", "status")
    const choices = element("div", "", "stemform")
    const web = element("div", "", "stemform")
    web.hidden = true
    const keypane = element("div")
    keypane.hidden = true
    const usekey = button("use MVSEP API key", () => {
        keypane.hidden = false
        keypane.querySelector("input, a")?.focus()
    })
    const queue = link("continue with slow queue", "https://www.mvsep.com/")
    queue.className = "btn"
    queue.addEventListener("click", () => { web.hidden = false })
    choices.append(usekey, queue)
    panel.append(element("h3", name), choices, keypane, web)
    const input = element("input")
    input.type = "file"
    input.accept = "audio/*,.opus,.flac,.m4a,.ogg,.wav,.mp3"
    input.multiple = true
    const label = element("label", "add separated stems")
    label.append(input)
    web.append(button("download original as wav", () => {
        download(wave(track.buffer), name + ".wav")
    }), label)
    input.addEventListener("change", async () => {
        const files = [...input.files]
        input.value = ""
        if (!files.length) return
        input.disabled = true
        status.textContent = "loading stems..."
        const pending = new AbortController()
        track.cancel = () => pending.abort()
        try {
            const stems = []
            for (const file of files) stems.push([file.name, await decode(file), file])
            if (pending.signal.aborted) return
            for (const [title, buffer, blob] of stems) add(title, buffer, blob, name, track)
            muted()
            status.textContent = "added " + stems.length + " stems"
        } catch (error) {
            status.textContent = error.message
        } finally {
            input.disabled = false
            track.cancel = null
        }
    })
    if (installed) {
        const form = element("form", "", "stemform")
        const keylabel = element("label", "MVSEP API key")
        const key = element("input")
        key.type = "password"
        key.required = true
        key.autocomplete = "off"
        keylabel.append(key)
        const modellabel = element("label", "stems")
        const model = element("select")
        for (const [value, title] of [["35", "vocals and instrumental"], ["20", "vocals, drums, bass and other"]]) {
            const option = element("option", title)
            option.value = value
            model.append(option)
        }
        modellabel.append(model)
        const submit = element("button", "send audio to MVSEP", "btn")
        const cancel = button("stop waiting", () => track.cancel?.())
        cancel.hidden = true
        form.append(keylabel, modellabel, submit, cancel)
        form.addEventListener("submit", async event => {
            event.preventDefault()
            if (active || input.disabled) {
                status.textContent = "finish the current stem import or separation first"
                return
            }
            const controller = new AbortController()
            track.cancel = () => controller.abort()
            active = true
            submit.disabled = input.disabled = true
            cancel.hidden = false
            status.textContent = "sending audio to MVSEP..."
            try {
                const files = await separate(track, key.value.trim(), controller.signal, text => {
                    status.textContent = text
                }, name, wave, model.value)
                if (!Array.isArray(files) || !files.length) throw new Error("MVSEP returned no stems")
                status.textContent = "importing stems..."
                const stems = []
                for (const file of files) {
                    const url = file.url || file.link || file.download_url
                    const title = file.name || file.filename || file.stem || "stem " + (stems.length + 1)
                    const query = new URLSearchParams({url})
                    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90000)])
                    const blob = await (await request(origin + "/mvsep/file?" + query, {signal})).blob()
                    stems.push([title, await decode(blob), blob])
                }
                if (controller.signal.aborted) return
                for (const [title, buffer, blob] of stems) add(title, buffer, blob, name, track)
                muted()
                status.textContent = "added " + stems.length + " stems"
            } catch (error) {
                status.textContent = controller.signal.aborted ? "stopped waiting. check MVSEP for the job." : error.message
            } finally {
                active = false
                track.cancel = null
                submit.disabled = input.disabled = false
                cancel.hidden = true
            }
        })
        keypane.append(form)
    } else {
        const setup = element("p", "", "hint")
        const script = element("a", "download the MVSEP relay")
        script.href = "mvsep-relay.js"
        script.download = "mvsep-relay.js"
        setup.append("for API key jobs, ", script, ", run it with Node.js, then ", link("open the local editor", origin + "/tools/mashup/"), ".")
        keypane.append(setup)
    }
    panel.append(status)
    return panel
}
