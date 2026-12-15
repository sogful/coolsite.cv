const cdxroutes = [
    {name:"proxy",url:value => "https://cors.coolsite.cv/?url=" + encodeURIComponent(value)},
    {name:"direct",url:value => value},
    {name:"codetabs",url:value => "https://api.codetabs.com/v1/proxy?quest=" + encodeURIComponent(value)}
];

/*//////////////////////////////////////////////////////////////////////*/

async function fetchcdxrowsstream(address,progress,control = {},checkpoint) {
    const query = new URL(address);
    const maximum = Number(query.searchParams.get("limit")) || Infinity;
    const dedupe = checkpoint?.dedupe ?? document.querySelector(".dedupechk").checked;
    const size = Math.min(500,maximum);
    query.searchParams.set("limit",size);
    query.searchParams.set("showResumeKey","true");
    const rows = checkpoint?.rows.slice() || [];
    const unique = new Map();
    let cursor = checkpoint?.cursor || "";
    function merge(data) {
        for (const row of data) {
            if (!dedupe) rows.push(row);
            else {
                const key = normalizededupe(row[1]);
                if (!unique.has(key) || unique.get(key)[0] < row[0]) unique.set(key,row);
            }
        }
    }
    if (dedupe) merge(rows.splice(0));
    function collected() {return (dedupe ? Array.from(unique.values()) : rows).slice(0,maximum);}
    try {
        do {
            if (cursor) query.searchParams.set("resumeKey",cursor);
            const page = await fetchcdxpage(query.href,progress,control);
            if (page.cursor && page.cursor === cursor) throw Error("the archive repeated its resume key");
            merge(page.rows);
            cursor = page.cursor;
        } while (cursor && (dedupe || rows.length < maximum));
        return collected();
    } catch (error) {
        const saved = dedupe ? Array.from(unique.values()) : rows.slice();
        error.checkpoint = {address,dedupe,cursor,rows:saved};
        merge(error.partial || []);
        error.partial = collected();
        throw error;
    }
}

async function fetchcdxpage(address,progress,control) {
    const cooldown = new Map();
    let partial = [];
    let failure = Error("the archive could not be reached");
    for (let pass = 0; pass < 2; pass++) {
        for (const route of cdxroutes) {
            if ((cooldown.get(route.name) || 0) > Date.now()) continue;
            const controller = new AbortController();
            const decoder = new TextDecoder();
            const rows = [];
            let cursor = "";
            let separator = false;
            let reader;
            let timer;
            let carry = "";
            let received = 0;
            let valid = 0;
            let updated = 0;
            function abort() {
                controller.abort();
                reader?.cancel().catch(() => {});
            }
            function watchdog(milliseconds) {
                clearTimeout(timer);
                timer = setTimeout(abort,milliseconds);
            }
            function line(value) {
                const text = value.trim();
                if (!text) {separator = true; return;}
                const match = text.match(/^(\d{14})\s+((?:https?|ftp):\/\/\S+)\s+(\S+)\s+(\d{3}|-)\s+(\d+|-)$/);
                if (!match) {
                    if (separator && !cursor && /^(?:[A-Za-z0-9_-]{16,}={0,2}|\S+(?:\+|%20)\d{14}(?:%21|!)(?:\d+)?)$/i.test(text)) {
                        cursor = new URLSearchParams("key=" + text).get("key");
                        return;
                    }
                    throw Error("the archive returned an unreadable response");
                }
                if (cursor) throw Error("the archive returned rows after its resume key");
                separator = false;
                valid++;
                rows.push(match.slice(1));
            }
            control.abort = abort;
            try {
                if (control.stopped) throw Error("stopped");
                setprogress(progress,"connecting via " + route.name + (pass ? " (retry)" : ""));
                watchdog(20000);
                const response = await fetch(route.url(address),{signal:controller.signal,cache:"no-store"});
                if (!response.ok) {
                    const retry = response.headers.get("retry-after");
                    const delay = /^\d+$/.test(retry || "") ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
                    if (response.status === 429 || response.status === 403) {
                        const error = Error("archive access limited (HTTP " + response.status + ")");
                        error.accesslimited = true;
                        throw error;
                    }
                    if (delay > 0) cooldown.set(route.name,Date.now() + delay);
                    throw Error(route.name + " returned HTTP " + response.status);
                }
                if (!response.body) {
                    watchdog(30000);
                    for (const value of (await response.text()).split("\n")) {
                        line(value);
                    }
                    if (control.stopped) throw Error("stopped");
                    return {rows,cursor};
                }
                reader = response.body.getReader();
                const total = response.headers.get("content-encoding") ? 0 : Number(response.headers.get("content-length"));
                while (true) {
                    if (control.stopped) throw Error("stopped");
                    watchdog(30000);
                    const {done,value} = await reader.read();
                    if (controller.signal.aborted) throw Error("the archive connection stalled");
                    if (done) break;
                    received += value.byteLength;
                    carry += decoder.decode(value,{stream:true});
                    let start = 0;
                    let end;
                    while ((end = carry.indexOf("\n",start)) !== -1) {
                        line(carry.slice(start,end));
                        start = end + 1;
                    }
                    carry = carry.slice(start);
                    if (carry.length > 1048576) throw Error("the archive returned an oversized row");
                    if (performance.now() - updated > 100) {
                        const amount = (received / 1048576).toFixed(1);
                        setprogress(progress,"receiving " + amount + (total > 0 ? "/" + (total / 1048576).toFixed(1) : "") + "mb (" + rows.length + " rows)");
                        updated = performance.now();
                    }
                }
                if (control.stopped) throw Error("stopped");
                line(carry + decoder.decode());
                if (received && !valid && carry.trim()) throw Error("the archive returned no valid rows");
                return {rows,cursor};
            } catch (error) {
                failure = error;
                if (rows.length > partial.length) partial = rows;
                if (control.stopped || error.accesslimited) {
                    error.stopped = Boolean(control.stopped);
                    error.partial = partial;
                    throw error;
                }
            } finally {
                clearTimeout(timer);
                abort();
                if (control.abort === abort) delete control.abort;
            }
        }
    }
    failure.partial = partial;
    throw failure;
}
