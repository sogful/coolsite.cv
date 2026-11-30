import {catalogs, archivefiles, audioext, https, request} from "./catalogs.js"

const songsearch = "https://songsearch.coolsite.cv"

const platforms = {
    "Openverse": "openverse",
    "Wikimedia Commons": "commons",
    "Internet Archive": "archive",
    "Audius": "audius",
    "MusicBrainz": "musicbrainz",
    "iTunes": "itunes",
    "Free Music Archive": "fma",
    "YouTube": "youtube"
}

const shapes = {
    add: "M11 19v-6H5v-2h6V5h2v6h6v2h-6v6z",
    music: "M12 3v10.55A4 4 0 1 0 14 17V7h4V3z"
}

function icon(name) {
    const namespace = "http://www.w3.org/2000/svg"
    const svg = document.createElementNS(namespace, "svg")
    const path = document.createElementNS(namespace, "path")
    svg.setAttribute("viewBox", "0 0 24 24")
    svg.setAttribute("aria-hidden", "true")
    path.setAttribute("d", shapes[name])
    svg.append(path)
    return svg
}

function action(control, kind, label) {
    const name = document.createElement("span")
    name.className = "visuallyhidden"
    name.textContent = label
    control.replaceChildren(icon(kind), name)
    control.className = "iconbutton " + kind
    control.title = label
    return control
}

function art(element, classname, url) {
    const image = element("img", "", classname)
    image.width = image.height = 32
    image.alt = ""
    image.loading = "lazy"
    image.referrerPolicy = "no-referrer"
    image.src = url
    return image
}

function normalize(value) {
    return String(value || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
}

function relevance(item, words) {
    const title = normalize(item.title)
    const artist = normalize(item.artist)
    const tokens = new Set((title + " " + artist).trim().split(" "))
    const matches = words.filter(word => tokens.has(word)).length
    const exact = words.length > 0 && matches === words.length && tokens.size === new Set(words).size
    return matches * 10 + Number(exact) * 6 + Number(Boolean(item.audio || item.archive)) * 2 + Number(Boolean(item.artwork || item.cover))
}

/*//////////////////////////////////////////////////////////////////////*/

async function available(item, source, signal) {
    if (item.archive) {
        const files = await archivefiles(item.archive, signal)
        return files.length ? {...item, files} : null
    }
    const audio = https(item.audio)
    if (!audio) return null
    if (source === "Openverse") {
        const response = await request(audio, {
            method: "HEAD",
            signal: AbortSignal.any([signal, AbortSignal.timeout(5000)])
        })
        if (!/^(audio\/|application\/(ogg|octet-stream))/i.test(response.headers.get("content-type") || "")) return null
    }
    return item
}

export function importsource(value) {
    const url = new URL(value)
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null
    const host = url.hostname.replace(/^www\./, "")
    if (["youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"].includes(host)) {
        const id = host === "youtu.be" ? /^\/([^/]+)\/?$/.exec(url.pathname)?.[1]
            : url.pathname === "/watch" ? url.searchParams.get("v")
            : /^\/(?:shorts|live|embed)\/([^/]+)\/?$/.exec(url.pathname)?.[1]
        return {source: "youtube", title: "YouTube video", id: /^[a-zA-Z0-9_-]{11}$/.test(id || "") ? id : ""}
    }
    if (["x.com", "mobile.x.com", "twitter.com", "mobile.twitter.com"].includes(host)) {
        const id = /^\/(?:[a-zA-Z0-9_]+|i\/web)\/status\/([0-9]{1,20})(?:\/(?:video|photo)\/[0-9]+)?\/?$/.exec(url.pathname)?.[1]
        return {source: "twitter", title: "twitter video", id: id || ""}
    }
    if (host === "open.spotify.com") return {source: "spotify", title: "Spotify track", id: ""}
    return null
}

function cobaltsource(value) {
    const url = new URL(value)
    const hosts = ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be",
        "soundcloud.com", "www.soundcloud.com", "on.soundcloud.com", "newgrounds.com", "www.newgrounds.com"]
    return hosts.includes(url.hostname) && !url.username && !url.password && !url.port
}

export function searchmusic({get, element, button, link, decode, add}) {
    const results = get(".results")
    const status = get(".searchstatus")
    let search

    async function remote(title, url, caption, notice = get(".status")) {
        notice.hidden = false
        notice.textContent = "loading " + title + "..."
        try {
            const address = new URL(url)
            const relay = address.origin === songsearch && address.pathname === "/media/audio"
            const signal = AbortSignal.timeout(90000)
            const response = relay ? await fetch(url, {signal}) : await request(url, {signal})
            if (!response.ok) {
                const error = await response.json().catch(() => null)
                notice.textContent = error?.error || "could not import " + title
                return
            }
            const blob = await response.blob()
            add(title, await decode(blob), blob, caption)
            notice.textContent = "added " + title
        } catch {
            notice.textContent = "could not import " + title + ". open the source to download it."
        }
    }

    function result(item, source) {
        const card = element("article", "", "result")
        const row = element("div", "", "resultrow")
        const title = item.title || "untitled"
        const caption = [item.artist, item.license].filter(Boolean).join(" · ")
        const page = https(item.page)
        const media = https(item.audio)
        const cover = https(item.artwork || item.cover)
        const picture = element("span", "", "cover")
        picture.append(icon("music"))
        if (cover) {
            const thumb = art(element, "coverimage", cover)
            thumb.addEventListener("load", () => picture.replaceChildren(thumb), {once: true})
            thumb.addEventListener("error", () => thumb.remove(), {once: true})
            picture.append(thumb)
        }
        const platform = element("span", "", "platform")
        if (platforms[source]) {
            const badge = art(element, "platformicon", "icons/" + platforms[source] + ".png")
            badge.addEventListener("error", () => platform.replaceChildren(icon("music")), {once: true})
            platform.append(badge)
        } else {
            platform.append(icon("music"))
        }
        platform.title = source
        const text = element("span", "", "resulttext")
        const heading = element("span", "", "resultheading")
        const titlelink = page ? link(title, page) : element("strong", title)
        titlelink.className = "resulttitle"
        heading.append(platform, titlelink)
        text.append(heading)
        if (item.artist) text.append(element("span", item.artist, "artist"))
        row.append(picture, text)
        if (media || item.files?.length) {
            const addbutton = action(button("", async event => {
                const control = event.currentTarget
                const existing = card.querySelector(".archivefiles")
                if (existing) {
                    existing.hidden = !existing.hidden
                    control.setAttribute("aria-expanded", String(!existing.hidden))
                    return
                }
                control.disabled = true
                try {
                    if (media) {
                        await remote(title, media, caption)
                    } else {
                        const notice = get(".status")
                        notice.textContent = "finding audio files..."
                        const files = item.files
                        if (files.length === 1) {
                            await remote(files[0].name, files[0].url, caption)
                        } else if (files.length > 1) {
                            const list = element("div", "", "archivefiles")
                            for (const file of files) {
                                const entry = element("div", "", "resultrow")
                                const addfile = action(button("", async event => {
                                    const control = event.currentTarget
                                    control.disabled = true
                                    await remote(file.name, file.url, caption)
                                    control.disabled = false
                                }), "add", "add " + file.name)
                                const filelink = link(file.name, file.url)
                                filelink.className = "resulttitle grow"
                                entry.append(filelink, addfile)
                                list.append(entry)
                            }
                            card.append(list)
                            control.setAttribute("aria-expanded", "true")
                            notice.textContent = ""
                        } else {
                            notice.textContent = "no downloadable audio files found"
                        }
                    }
                } catch {
                    get(".status").textContent = "could not load audio files"
                } finally {
                    control.disabled = false
                }
            }), "add", (item.archive ? "add audio from " : "add ") + title)
            row.append(addbutton)
        }
        card.append(row)
        return card
    }

    const directurl = get(".directurl")
    const cobalt = get(".cobalthandoff")
    directurl.addEventListener("input", () => {
        const url = https(directurl.value.trim())
        cobalt.hidden = !url || !cobaltsource(url)
        if (!cobalt.hidden) cobalt.href = "https://cobalt.meowing.de/#" + encodeURIComponent(url)
        else cobalt.removeAttribute("href")
    })

    get(".direct").addEventListener("submit", async event => {
        event.preventDefault()
        const notice = get(".importstatus")
        const media = https(directurl.value.trim())
        if (!media) {
            notice.hidden = false
            notice.textContent = "enter an HTTPS audio or video link"
            return
        }
        const source = importsource(media)
        if (source && !source.id) {
            notice.hidden = false
            notice.textContent = source.source === "spotify" ? "Spotify links cannot be imported. add an audio file instead."
                : "enter a link to a single " + source.title
            return
        }
        if (!source && cobaltsource(media) && !audioext.test(new URL(media).pathname)) {
            notice.hidden = false
            notice.textContent = "open the link in cobalt, then add the downloaded audio file."
            return
        }
        const form = event.currentTarget
        const control = form.querySelector("button")
        const name = source?.title || new URL(media).pathname.split("/").pop() || "remote audio"
        control.disabled = true
        try {
            const audio = source ? songsearch + "/media/audio?" + new URLSearchParams({source: source.source, id: source.id}) : media
            await remote(name, audio, source ? media : "audio URL", notice)
        } finally {
            control.disabled = false
        }
    })

    get(".search").addEventListener("submit", async event => {
        event.preventDefault()
        search?.abort()
        const controller = new AbortController()
        search = controller
        const query = get(".query").value.trim()
        results.replaceChildren()
        results.hidden = true
        status.hidden = false
        if (!query) {
            status.textContent = "enter a track or artist"
            return
        }
        const words = normalize(query).split(" ").filter(word => word && word !== "by")
        const providers = Object.entries(catalogs)
        let pending = providers.length
        const entries = []
        status.textContent = "searching..."
        await Promise.all(providers.map(async ([source, lookup]) => {
            try {
                const items = await lookup(query, controller.signal)
                const candidates = await Promise.allSettled(items.map(item => available(item, source, controller.signal)))
                if (search !== controller) return
                for (const candidate of candidates) {
                    if (candidate.status !== "fulfilled" || !candidate.value) continue
                    const item = candidate.value
                    const score = relevance(item, words)
                    const node = result(item, source)
                    const index = entries.findIndex(entry => entry.score < score)
                    if (index < 0) {
                        entries.push({score, node})
                        results.append(node)
                    } else {
                        results.insertBefore(node, entries[index].node)
                        entries.splice(index, 0, {score, node})
                    }
                }
                results.hidden = !entries.length
            } catch {
            } finally {
                if (search === controller) {
                    pending--
                    status.hidden = entries.length > 0
                    status.textContent = pending ? "searching..." : "no results"
                }
            }
        }))
    })
}
