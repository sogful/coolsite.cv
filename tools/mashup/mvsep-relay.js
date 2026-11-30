const {setDefaultResultOrder} = require("node:dns")
const {createServer} = require("node:http")
const {readFile} = require("node:fs/promises")
const {join} = require("node:path")
const {Readable} = require("node:stream")
const {pipeline} = require("node:stream/promises")

setDefaultResultOrder("ipv4first")

const origin = "http://127.0.0.1:8765"
const site = "https://coolsite.cv"
const upstream = "https://mvsep.com/api/separation/"
const assets = {
    "/tools/mashup/": ["index.html", "text/html"],
    "/tools/mashup/index.css": ["index.css", "text/css"],
    "/tools/mashup/index.js": ["index.js", "text/javascript"],
    "/tools/mashup/audio.js": ["audio.js", "text/javascript"],
    "/tools/mashup/catalogs.js": ["catalogs.js", "text/javascript"],
    "/tools/mashup/stems.js": ["stems.js", "text/javascript"],
    "/tools/mashup/search.js": ["search.js", "text/javascript"],
    "/tools/mashup/windows.js": ["windows.js", "text/javascript"],
    "/tools/mashup/timeline.js": ["timeline.js", "text/javascript"],
    "/tools/base.css": ["../base.css", "text/css"],
    "/tools/branding.css": ["../branding.css", "text/css"],
    "/tools/favicon.svg": ["../favicon.svg", "image/svg+xml"]
}

function trusted(url) {
    return url.protocol === "https:" && (!url.port || url.port === "443") &&
        !url.username && !url.password &&
        (url.hostname === "mvsep.com" || url.hostname.endsWith(".mvsep.com"))
}

function reply(response, status, message) {
    response.writeHead(status, {"Content-Type": "application/json", "Cache-Control": "no-store"})
    response.end(JSON.stringify({success: false, data: {message}}))
}

async function forward(response, target, options = {}) {
    if (!trusted(target)) return reply(response, 400, "unexpected MVSEP download host")
    const result = await fetch(target, {redirect: "manual", signal: AbortSignal.timeout(150000), ...options})
    if ([301, 302, 303, 307, 308].includes(result.status)) {
        const location = result.headers.get("location")
        await result.body?.cancel()
        if (!options.method && location && !options.redirected) {
            return forward(response, new URL(location, target), {redirected: true})
        }
        return reply(response, 502, "unexpected MVSEP redirect")
    }
    response.writeHead(result.status, {
        "Content-Type": result.headers.get("content-type") || "application/octet-stream",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "sandbox",
        "X-Content-Type-Options": "nosniff"
    })
    if (result.body) await pipeline(Readable.fromWeb(result.body), response)
    else response.end()
}

/*//////////////////////////////////////////////////////////////////////*/

async function serve(request, response) {
    if (request.headers.host !== new URL(origin).host) return reply(response, 403, "invalid host")
    const url = new URL(request.url, origin)
    const path = url.pathname
    if (request.method === "POST" && path === "/mvsep/create") {
        if (request.headers.origin !== origin) return reply(response, 403, "invalid origin")
        const type = request.headers["content-type"] || ""
        const length = Number(request.headers["content-length"])
        if (!type.startsWith("multipart/form-data;") || !Number.isInteger(length) || length < 1 || length > 1000000000) {
            return reply(response, 400, "invalid multipart upload")
        }
        return forward(response, new URL("create", upstream), {
            method: "POST", body: request, duplex: "half",
            headers: {"Content-Type": type, "Content-Length": String(length)}
        })
    }
    if (request.method !== "GET") return reply(response, 405, "method unavailable")
    if (path === "/mvsep/get" || path === "/mvsep/file") {
        if (request.headers["sec-fetch-site"] !== "same-origin" || request.headers["sec-fetch-dest"] !== "empty") {
            return reply(response, 403, "invalid request origin")
        }
        if (path === "/mvsep/get") {
            const target = new URL("get", upstream)
            target.searchParams.set("hash", url.searchParams.get("hash") || "")
            return forward(response, target)
        }
        return forward(response, new URL(url.searchParams.get("url") || origin))
    }
    if (path === "/" || path === "/tools/") {
        response.writeHead(302, {Location: path === "/" ? "/tools/mashup/" : site + "/tools/"})
        return response.end()
    }
    const icon = /^\/tools\/mashup\/(icons\/(openverse|commons|archive|audius|musicbrainz|itunes|fma|youtube)\.png)$/.exec(path)
    const asset = icon ? [icon[1], "image/png"] : Object.hasOwn(assets, path) && assets[path]
    if (!asset) return reply(response, 404, "file unavailable")
    const [file, type] = asset
    let data
    try {
        data = await readFile(join(__dirname, file))
    } catch (error) {
        if (error.code !== "ENOENT") throw error
        const remote = await fetch(site + path, {redirect: "error", signal: AbortSignal.timeout(15000)})
        if (!remote.ok) return reply(response, 502, "could not load the mashup editor")
        data = Buffer.from(await remote.arrayBuffer())
    }
    response.writeHead(200, {"Content-Type": type.startsWith("image/") ? type : type + "; charset=utf-8"})
    response.end(data)
}

createServer((request, response) => {
    serve(request, response).catch(() => {
        if (response.headersSent) response.destroy()
        else reply(response, 502, "could not complete the relay request")
    })
}).listen(8765, "127.0.0.1", () => {
    console.log("open " + origin + "/tools/mashup/")
})
