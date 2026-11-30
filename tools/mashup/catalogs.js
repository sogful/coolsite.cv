export const audioext = /\.(mp3|wav|flac|m4a|aac|ogg|oga|opus|webm|aiff?)(?:$|[?#])/i

export function https(value) {
    try {
        const url = new URL(value)
        return url.protocol === "https:" ? url.href : ""
    } catch {
        return ""
    }
}

function endpoint(base, params) {
    return base + "?" + new URLSearchParams(params)
}

export async function request(url, options = {}) {
    const response = await fetch(url, {signal: AbortSignal.timeout(20000), ...options})
    if (!response.ok) throw new Error("request failed (" + response.status + ")")
    return response
}

async function json(base, params, signal) {
    return (await request(endpoint(base, params), {signal: AbortSignal.any([signal, AbortSignal.timeout(12000)])})).json()
}

/*//////////////////////////////////////////////////////////////////////*/

export const catalogs = {
    "Openverse": async (q, signal) => {
        const data = await json("https://api.openverse.org/v1/audio/", {q, category: "music", page_size: 12}, signal)
        return data.results.map(item => ({
            title: item.title, artist: item.creator, page: item.foreign_landing_url,
            audio: item.url, license: [item.license, item.license_version].filter(Boolean).join(" ")
        }))
    },
    "Wikimedia Commons": async (q, signal) => {
        const data = await json("https://commons.wikimedia.org/w/api.php", {
            action: "query", generator: "search", gsrnamespace: 6, gsrsearch: q + " filetype:audio",
            gsrlimit: 12, prop: "imageinfo", iiprop: "url|mime|extmetadata",
            iiextmetadatafilter: "LicenseShortName", origin: "*", format: "json", formatversion: 2
        }, signal)
        if (data.error) throw new Error(data.error.info)
        return (data.query?.pages || []).sort((a, b) => a.index - b.index).map(item => {
            const file = item.imageinfo?.[0]
            return {title: item.title.replace(/^File:/, ""), audio: file?.url, page: file?.descriptionurl,
                license: file?.extmetadata?.LicenseShortName?.value}
        })
    },
    "Internet Archive": async (q, signal) => {
        const words = q.replace(/[^\p{L}\p{N} ]/gu, " ").trim()
        if (!words) return []
        const data = await json("https://archive.org/advancedsearch.php", {
            q: 'mediatype:audio AND ("' + words + '")',
            "fl[]": "identifier,title,creator,licenseurl", rows: 12, output: "json"
        }, signal)
        if (!data.response) throw new Error("archive search failed")
        return data.response.docs.map(item => ({
            title: item.title, artist: item.creator, archive: item.identifier, license: item.licenseurl,
            page: "https://archive.org/details/" + encodeURIComponent(item.identifier)
        }))
    },
    "Audius": async (q, signal) => {
        const data = await json("https://api.audius.co/v1/tracks/search", {query: q, app_name: "mashup-editor", limit: 12}, signal)
        return data.data.map(item => ({
            title: item.title, artist: item.user?.name,
            page: "https://audius.co" + item.permalink
        }))
    },
    "MusicBrainz": async (q, signal) => {
        const query = q.replace(/[+\-!(){}\[\]^"~*?:\\/|&]/g, " ").trim()
        if (!query) return []
        const data = await json("https://musicbrainz.org/ws/2/recording", {query, fmt: "json", limit: 12}, signal)
        return data.recordings.map(item => ({
            title: item.title, artist: item["artist-credit"]?.map(credit => credit.name + (credit.joinphrase || "")).join(""),
            page: "https://musicbrainz.org/recording/" + item.id
        }))
    },
    "iTunes": async (q, signal) => {
        const data = await json("https://itunes.apple.com/search", {term: q, entity: "song", limit: 12}, signal)
        return data.results.map(item => ({title: item.trackName, artist: item.artistName, page: item.trackViewUrl}))
    },
    "Freesound": async (q, signal, token) => {
        const data = await json("https://freesound.org/apiv2/search/", {
            query: q, token, fields: "name,username,url,license,previews", page_size: 12
        }, signal)
        return data.results.map(item => ({
            title: item.name, artist: item.username, page: item.url,
            audio: item.previews?.["preview-hq-ogg"], license: item.license
        }))
    },
    "Jamendo": async (q, signal, clientid) => {
        const data = await json("https://api.jamendo.com/v3.0/tracks/", {
            client_id: clientid, format: "json", search: q, include: "licenses", limit: 12
        }, signal)
        if (data.headers?.status !== "success") throw new Error(data.headers?.error_message || "Jamendo search failed")
        return data.results.map(item => ({
            title: item.name, artist: item.artist_name, page: item.shareurl,
            audio: item.audiodownload_allowed ? item.audiodownload : "", license: item.license_ccurl
        }))
    }
}

/*//////////////////////////////////////////////////////////////////////*/

export async function archivefiles(id) {
    const base = encodeURIComponent(id)
    const data = await (await request("https://archive.org/metadata/" + base)).json()
    return (data.files || []).filter(file => !file.private && audioext.test(file.name))
        .sort((a, b) => Number(b.source === "original") - Number(a.source === "original"))
        .filter((file, index, files) => !files.slice(0, index).some(previous =>
            previous.name === file.original || previous.original === file.name || (file.original && previous.original === file.original)))
        .map(file => ({
            name: file.title || file.name,
            url: "https://archive.org/download/" + base + "/" + file.name.split("/").map(encodeURIComponent).join("/")
        }))
}
