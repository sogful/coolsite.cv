const fmaorigin = "https://freemusicarchive.org"
const fmafiles = "https://files.freemusicarchive.org"
const origins = new Set(["https://coolsite.cv", "https://www.coolsite.cv", "http://127.0.0.1:8765"])

function safeurl(value, origin, path) {
    try {
        const url = new URL(value, origin)
        if (url.origin === origin && url.pathname.startsWith(path)) return url
    } catch {}
    return null
}

function words(value) {
    return String(value || "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || []
}

function matches(track, terms) {
    const tokens = words(track.title + " " + track.artistName)
    return terms.every(term => tokens.some(token => token.startsWith(term)))
}

async function html(url, rewriter) {
    const response = await fetch(url, {signal: AbortSignal.timeout(4500)})
    if (!response.ok) throw new Error("catalog unavailable")
    const markup = rewriter.transform(response)
    const reader = markup.body.getReader()
    try {
        while (!(await reader.read()).done) {}
    } finally {
        reader.releaseLock()
    }
}

function trackinfo(value) {
    try {
        return JSON.parse(value)
    } catch {
        try {
            return JSON.parse(value.replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&amp;", "&"))
        } catch {
            return null
        }
    }
}

async function fmasearch(query) {
    const url = new URL("/search/", fmaorigin)
    url.searchParams.set("quicksearch", query)
    const tracks = []
    let current
    await html(url, new HTMLRewriter()
        .on(".play-item[data-track-info]", {element(node) {
            current = trackinfo(node.getAttribute("data-track-info"))
            node.onEndTag(() => { current = null })
        }})
        .on(".ptxt-track a[href]", {element(node) {
            const page = safeurl(node.getAttribute("href"), fmaorigin, "/music/")
            if (current?.id && current.title && page) tracks.push({...current, page: page.href})
        }}))
    return tracks
}

async function fmadetail(track) {
    const result = {title: track.title, artist: track.artistName, page: track.page}
    let file
    try {
        await html(track.page, new HTMLRewriter()
            .on("[data-track-info]", {element(node) {
                const detail = trackinfo(node.getAttribute("data-track-info"))
                if (detail?.fileUrl && String(detail.id) === String(track.id)) {
                    file = safeurl(detail.fileUrl, fmafiles, "/storage-freemusicarchive-org/music/")
                }
            }})
            .on('a[rel="license"][href]', {element(node) {
                const license = safeurl(node.getAttribute("href"), "https://creativecommons.org", "/")
                if (license && /^\/(licenses\/by(?:-nc)?(?:-sa)?\/|publicdomain\/(zero|mark)\/)/.test(license.pathname)) {
                    result.license = license.href
                }
            }})
            .on('img[src*="type=track"]', {element(node) {
                if (result.cover) return
                const image = safeurl(node.getAttribute("src").replaceAll("&amp;", "&"), fmaorigin, "/image/")
                if (!image || !image.searchParams.get("file")) return
                image.searchParams.set("width", "200")
                image.searchParams.set("height", "200")
                result.cover = image.href
            }}))
    } catch {}
    if (file && result.license) result.audio = file.href
    return result
}

async function fma(query) {
    const terms = words(query).filter(term => term !== "by")
    if (!terms.length) return []
    const primary = await fmasearch(query)
    let tracks = terms.length === 1 ? primary : primary.filter(track => matches(track, terms))
    if (!tracks.length && terms.length > 1) {
        const searches = await Promise.allSettled([...new Set(terms)].slice(0, 3).map(fmasearch))
        tracks = searches.flatMap(result => result.status === "fulfilled" ? result.value : [])
            .filter(track => matches(track, terms))
    }
    const distinct = [...new Map(tracks.map(track => [track.id, track])).values()]
    return Promise.all(distinct.slice(0, 8).map(fmadetail))
}

/*//////////////////////////////////////////////////////////////////////*/

const cobaltapi = "https://nuko-c.meowing.de"

async function resolveaudio(page, key) {
    try {
        const response = await fetch(cobaltapi, {
            method: "POST",
            headers: {
                Accept: "application/json",
                "Content-Type": "application/json",
                Authorization: "Api-Key " + key
            },
            body: JSON.stringify({url: page, downloadMode: "audio", audioFormat: "mp3", alwaysProxy: true}),
            redirect: "error",
            signal: AbortSignal.timeout(6500)
        })
        if (!response.ok) return null
        const data = await response.json()
        const media = data.status === "tunnel" && safeurl(data.url, cobaltapi, "/tunnel")
        return media?.pathname === "/tunnel" && !media.username && !media.password ? media.href : null
    } catch {
        return null
    }
}

async function youtube(query, key, cobalttoken) {
    if (!key || !cobalttoken) return []
    const url = new URL("https://www.googleapis.com/youtube/v3/search")
    url.search = new URLSearchParams({
        part: "snippet", type: "video", videoCategoryId: "10", maxResults: "4", q: query,
        fields: "items(id/videoId,snippet(title,channelTitle,thumbnails/default/url))"
    })
    const response = await fetch(url, {
        headers: {"x-goog-api-key": key}, signal: AbortSignal.timeout(5000)
    })
    if (!response.ok) throw new Error("catalog unavailable")
    const data = await response.json()
    const tracks = await Promise.all((data.items || []).map(async item => {
        const id = item.id?.videoId
        if (!/^[a-zA-Z0-9_-]{11}$/.test(id || "") || !item.snippet) return null
        const page = "https://www.youtube.com/watch?v=" + id
        const audio = await resolveaudio(page, cobalttoken)
        if (!audio) return null
        return {title: item.snippet.title, artist: item.snippet.channelTitle,
            page, cover: item.snippet.thumbnails?.default?.url, audio}
    }))
    return tracks.filter(Boolean)
}

export default {
    async fetch(request, env) {
        const origin = request.headers.get("Origin")
        const headers = {"Vary": "Origin"}
        if (origin && origins.has(origin)) headers["Access-Control-Allow-Origin"] = origin
        const reply = (data, status = 200) => Response.json(data, {status, headers})
        if (origin && !origins.has(origin)) return reply({error: "origin unavailable"}, 403)
        if (request.method !== "GET") return reply({error: "method unavailable"}, 405)
        const url = new URL(request.url)
        const query = url.searchParams.get("q")?.trim().replace(/\s+/g, " ")
        if (!["/search/fma", "/search/youtube"].includes(url.pathname)) return reply({error: "catalog unavailable"}, 404)
        if (!query || query.length > 120) return reply({error: "enter a shorter search query"}, 400)
        const limit = await env.SEARCH_LIMIT?.limit({key: request.headers.get("CF-Connecting-IP") || "local"})
        if (limit && !limit.success) return reply({error: "too many searches"}, 429)
        try {
            const results = url.pathname === "/search/fma" ? await fma(query) : await youtube(query, env.YOUTUBE_API_KEY, env.COBALT_API_KEY)
            headers["Cache-Control"] = url.pathname === "/search/youtube" ? "no-store" : "private, max-age=120"
            return reply({results})
        } catch {
            return reply({error: "catalog unavailable"}, 502)
        }
    }
}
