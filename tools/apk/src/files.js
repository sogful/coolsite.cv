import {zipSync} from "../../iwbtg/vendor/zip.js";

/*//////////////////////////////////////////////////////////////////////*/

const types = {
    png:"image/png", jpg:"image/jpeg", jpeg:"image/jpeg", gif:"image/gif", webp:"image/webp",
    svg:"image/svg+xml", bmp:"image/bmp", ico:"image/x-icon", avif:"image/avif",
    mp3:"audio/mpeg", wav:"audio/wav", ogg:"audio/ogg", oga:"audio/ogg", flac:"audio/flac",
    aac:"audio/aac", m4a:"audio/mp4", opus:"audio/ogg", mp4:"video/mp4", webm:"video/webm",
    ogv:"video/ogg", mov:"video/quicktime", pdf:"application/pdf"
};

export function folderzip(entries, folder) {
    const files = Object.create(null);
    for (const [path, data] of Object.entries(entries)) {
        if (path.startsWith(folder) && path !== folder) files[path.slice(folder.length)] = data;
    }
    return new Blob([zipSync(files, {level:0})], {type:"application/zip"});
}

export function previewfile(container, name, data) {
    const type = types[name.split(".").pop().toLowerCase()];
    if (type) {
        const url = URL.createObjectURL(new Blob([data], {type}));
        const tag = {"image":"img","audio":"audio","video":"video"}[type.split("/")[0]] || "iframe";
        const media = document.createElement(tag);
        media.src = url;
        if (tag === "iframe") media.title = name;
        else if (tag === "img") media.alt = name;
        else media.controls = true;
        container.append(media);
        return url;
    }
    const sample = new TextDecoder().decode(data.subarray(0, 262144));
    const binary = /[\x00-\x08\x0e-\x1f\ufffd]/.test(sample);
    const pre = document.createElement("pre");
    pre.textContent = binary ? "preview unavailable. export the file to open it." : sample;
    if (!binary && data.length > 262144) pre.textContent += "\n[preview truncated]";
    container.append(pre);
    return "";
}
