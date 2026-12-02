import {BlobSource, BufferTarget, EncodedPacketSink, EncodedVideoPacketSource, Input, MATROSKA, Mp4OutputFormat, Output, WEBM} from "/assets/static/js/gifski/vendor/mediabunny.min.js";

self.onmessage = async ({data: file})=> {
    const input = new Input({source: new BlobSource(file), formats: [MATROSKA, WEBM]});
    try {
        const track = await input.getPrimaryVideoTrack();
        if (!track) throw new Error("the selected file has no video track");
        const format = new Mp4OutputFormat();
        const codec = await track.getCodec();
        const configuration = await track.getDecoderConfig();
        if (!configuration || !format.getSupportedVideoCodecs().includes(codec)) {
            throw new Error("this tool cannot open the selected video codec");
        }

        const target = new BufferTarget();
        const output = new Output({target, format});
        const source = new EncodedVideoPacketSource(codec);
        output.addVideoTrack(source);
        await output.start();

        const start = await track.getFirstTimestamp();
        const sink = new EncodedPacketSink(track);
        let metadata = {decoderConfig: configuration};
        for await (const packet of sink.packets()) {
            await source.add(packet.clone({timestamp: packet.timestamp - start}), metadata);
            metadata = undefined;
        }
        await output.finalize();
        self.postMessage({file: new File([target.buffer], file.name, {type: "video/mp4"})});
    } catch (error) {
        self.postMessage({error: error.message || String(error)});
    } finally {
        input.dispose();
    }
};
