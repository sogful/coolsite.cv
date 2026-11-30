export function schedule(context, destination, tracks, position, when) {
    const sources = []
    for (const track of tracks) {
        const duration = (track.end - track.start) / track.rate
        const elapsed = Math.max(0, position - track.offset)
        if (track.muted || elapsed >= duration) continue
        const start = when + Math.max(0, track.offset - position)
        const source = context.createBufferSource()
        const gain = context.createGain()
        const pan = context.createStereoPanner()
        source.buffer = track.buffer
        source.playbackRate.value = track.rate
        pan.pan.value = track.pan
        source.connect(gain).connect(pan).connect(destination)
        const points = [0, duration / 2, duration]
        const values = track.curve.map(value => value * track.volume)
        const segment = elapsed < points[1] ? 0 : 1
        const fraction = (elapsed - points[segment]) / (points[segment + 1] - points[segment])
        gain.gain.setValueAtTime(values[segment] + fraction * (values[segment + 1] - values[segment]), start)
        for (let index = segment + 1; index < points.length; index++) {
            gain.gain.linearRampToValueAtTime(values[index], start + points[index] - elapsed)
        }
        source.start(start, track.start + elapsed * track.rate, (duration - elapsed) * track.rate)
        sources.push(source)
    }
    return sources
}

export function wave(buffer, normalize = false) {
    const channels = Array.from({length: buffer.numberOfChannels}, (_, index) => buffer.getChannelData(index))
    let peak = 1
    if (normalize) {
        for (const channel of channels) {
            for (const value of channel) peak = Math.max(peak, Math.abs(value))
        }
    }
    const length = buffer.length * channels.length * 2
    const bytes = new ArrayBuffer(44 + length)
    const view = new DataView(bytes)
    const string = (offset, name) => [...name].forEach((letter, index) => view.setUint8(offset + index, letter.charCodeAt(0)))
    string(0, "RIFF")
    view.setUint32(4, 36 + length, true)
    string(8, "WAVEfmt ")
    view.setUint32(16, 16, true)
    view.setUint16(20, 1, true)
    view.setUint16(22, channels.length, true)
    view.setUint32(24, buffer.sampleRate, true)
    view.setUint32(28, buffer.sampleRate * channels.length * 2, true)
    view.setUint16(32, channels.length * 2, true)
    view.setUint16(34, 16, true)
    string(36, "data")
    view.setUint32(40, length, true)
    let offset = 44
    for (let index = 0; index < buffer.length; index++) {
        for (const channel of channels) {
            const sample = Math.max(-1, Math.min(1, channel[index] / peak))
            view.setInt16(offset, sample * (sample < 0 ? 32768 : 32767), true)
            offset += 2
        }
    }
    return new Blob([bytes], {type: "audio/wav"})
}

export function download(blob, name) {
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = name
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
}
