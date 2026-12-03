import {selectframes} from "./palettebudget.js";
import {joingifs, inspectgif} from "./gifformat.js";

export function createconverter() {
    const decoder = new Worker(new URL("./decoderworker.js",import.meta.url));
    return {
        decoder,
        pool:Array.from({length:Math.min(2,Math.max(1,(navigator.hardwareConcurrency || 2) - 1))},() => ({worker:null,ready:false,busy:false})),
        workers:[decoder],busy:false,closed:false,stop:null,
        close() {
            if (this.closed) return;
            this.closed = true;
            this.stop?.();
            this.stop = null;
            for (const worker of this.workers) worker.terminate();
        }
    };
}

/*//////////////////////////////////////////////////////////////////////*/

export function convertvideo(file, settings, onprogress, signal, session = null) {
    return new Promise((resolve, reject)=>{
        const owner = session || createconverter();
        if (owner.closed || owner.busy) {reject(Error("the converter is unavailable")); return;}
        owner.busy = true;
        const {decoder,pool,workers} = owner;
        const listeners = [];
        const listen = (target,name,handler) => {
            target.addEventListener(name,handler);
            listeners.push([target,name,handler]);
        };
        const queue = [];
        const parts = new Map();
        const cached = [];
        const framecount = Math.max(2, Math.round(settings.duration * settings.fps));
        const target = settings.autolimit ? Math.floor(settings.limit) - 1024 : 0;
        const variants = new Map();
        const sharebudget = settings.adaptive && !settings.sticker && target > 0 && target <= 32 * 1024 * 1024;
        let decoded = false;
        let completed = 0;
        let dispatched = 0;
        let settledbytes = 0;
        let colors = 64;
        let ended = false;
        const finish = (error, output)=>{
            if (ended) return;
            ended = true;
            signal?.removeEventListener("abort", cancel);
            for (const [target,name,handler] of listeners) target.removeEventListener(name,handler);
            owner.busy = false;
            owner.stop = null;
            if (!session || error) owner.close();
            cached.length = 0;
            if (error) reject(error);
            else resolve(output);
        };
        const cancel = ()=>finish(new Error("stopped"));
        owner.stop = cancel;
        if (signal?.aborted) return cancel();
        signal?.addEventListener("abort", cancel, {once: true});
        const next = ()=>{
            if (ended) return;
            for (const item of pool) {
                if (!item.ready || item.busy || !queue.length) continue;
                const batch = queue.shift();
                item.busy = true;
                const reserved = pool.reduce((sum, entry)=>sum + (entry.budget || 0), 0);
                const budget = target ? Math.max(1, Math.floor((target - settledbytes - reserved) * batch.count / (framecount - dispatched))) : 0;
                item.budget = budget;
                dispatched += batch.count;
                item.worker.postMessage({...batch, width: settings.width, height: settings.height, fps: settings.fps, sticker: settings.sticker, adaptive: settings.adaptive, sharebudget: sharebudget ? target * batch.count / framecount : 0, colors, budget}, [batch.frames]);
            }
            if (!decoded || completed !== framecount || pool.some(item=>!item.ready || item.busy)) return;
            try {
                const sorted = [...parts.entries()].sort((first, second)=>first[0] - second[0]);
                let ordered = sorted.map(item=>item[1]);
                if (variants.size) {
                    const choices = sorted.map(([start, gif])=>variants.get(start)?.options || [{gif, size: gif.byteLength, error: 0}]);
                    const selection = selectframes(choices, target);
                    if (selection) {
                        const baseline = sorted.reduce((sum, [start])=>sum + (variants.get(start)?.baseline || 0), 0);
                        if (selection.reduce((sum, option)=>sum + option.error, 0) < baseline) ordered = selection.map(option=>option.gif);
                    }
                }
                const duration = settings.speed && settings.speed !== 1
                    ? Math.max(settings.duration, Math.ceil(framecount * 100 / settings.fps) / 100)
                    : settings.duration;
                const output = joingifs(ordered, {...settings, duration});
                if (settings.autolimit && output.size >= settings.limit) throw new Error("the gif exceeds the selected size limit");
                if (target && settings.limit - output.size > 100000 && cached.length) {
                    const batch = cached.shift();
                    const budget = batch.bytes + target - output.size;
                    const item = pool[0];
                    item.busy = true;
                    item.upgrade = batch;
                    onprogress(98, "improving gif quality", `${completed}/${framecount} frames - ${settings.width}x${settings.height} - ${settings.fps}fps`);
                    item.worker.postMessage({...batch, width: settings.width, height: settings.height, fps: settings.fps, sticker: settings.sticker, adaptive: settings.adaptive, budget, upgrade: true}, [batch.frames]);
                    return;
                }
                onprogress(99, "checking gif", `${completed}/${framecount} frames`);
                finish(null, output);
            } catch (error) {finish(error);}
        };
        listen(decoder,"message", event=>{
            if (ended) return;
            const reply = event.data;
            if (reply.error) return finish(new Error(reply.error));
            if (reply.type === "frames") {
                queue.push(reply);
                if (!completed) onprogress(0, "encoding gif", `0/${framecount} frames`);
            }
            if (reply.type === "decoded") decoded = true;
            next();
        });
        const watchworker = worker=>{
            listen(worker,"error", event=>finish(new Error(event.message || "video conversion failed")));
            listen(worker,"messageerror", ()=>finish(new Error("video frame transfer failed")));
        };
        const startworker = index=>{
            const item = pool[index];
            try {
                if (!item.worker) {
                    item.worker = new Worker(new URL("./gifskiworker.js", import.meta.url), {type: "module"});
                    workers.push(item.worker);
                }
            } catch (error) {finish(error); return;}
            watchworker(item.worker);
            listen(item.worker,"message", event=>{
                if (ended) return;
                const reply = event.data;
                if (reply.error) {
                    if (!item.upgrade) return finish(new Error(reply.error));
                    item.upgrade = null;
                    item.busy = false;
                    next();
                    return;
                }
                if (reply.type === "ready") {
                    item.ready = true;
                    if (index + 1 < pool.length && !pool[index + 1].worker) startworker(index + 1);
                    next();
                    return;
                }
                try {
                    inspectgif(reply.gif);
                    if (reply.variants?.length) {
                        const gif = new Uint8Array(reply.gif);
                        const options = [...reply.variants, {gif, size: gif.byteLength, error: reply.paletteerror}];
                        options.sort((first, second)=>first.size - second.size || first.error - second.error);
                        const useful = [];
                        for (const option of options) {
                            if (!useful.length || option.error < useful.at(-1).error) useful.push(option);
                        }
                        variants.set(reply.start, {options: useful, baseline: reply.paletteerror});
                    }
                    const prior = item.upgrade;
                    const better = prior && (reply.paletteerror !== undefined
                        ? prior.paletteerror === undefined || reply.paletteerror < prior.paletteerror
                        : prior.paletteerror === undefined && reply.averagecolors > prior.averagecolors
                            && reply.gif.byteLength > parts.get(reply.start).byteLength);
                    if (!reply.upgrade || better) {
                        parts.set(reply.start, new Uint8Array(reply.gif));
                    }
                    item.upgrade = null;
                    item.budget = 0;
                    if (!reply.upgrade) {
                        completed += reply.count;
                        settledbytes += reply.bytes;
                        if (reply.frames && (settings.adaptive || reply.averagecolors < 200)) {
                            cached.push({frames: reply.frames, start: reply.start, count: reply.count, colors: reply.colors, averagecolors: reply.averagecolors, paletteerror: reply.paletteerror, bytes: reply.bytes});
                            cached.sort((first, second)=> {
                                if (!settings.adaptive) return first.averagecolors - second.averagecolors;
                                return (second.paletteerror ?? Infinity) / second.count - (first.paletteerror ?? Infinity) / first.count;
                            });
                            if (cached.length > 3) cached.pop();
                        }
                    }
                    colors = reply.colors || colors;
                    item.busy = false;
                    onprogress(Math.min(98, Math.round(completed / framecount * 98)), "encoding gif", `${completed}/${framecount} frames - ${settings.width}x${settings.height} - ${settings.fps}fps`);
                    if (!reply.upgrade) decoder.postMessage({type: "acknowledge"});
                    next();
                } catch (error) {finish(error);}
            });
            if (item.ready && index + 1 < pool.length) startworker(index + 1);
        };
        watchworker(decoder);
        startworker(0);
        onprogress(0, "reading video", `${framecount} frames - ${settings.width}x${settings.height} - ${settings.fps}fps`);
        decoder.postMessage({file, settings});
    });
}
