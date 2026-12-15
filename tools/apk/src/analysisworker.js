import {inspectApkFile} from "./apk.js";

/*//////////////////////////////////////////////////////////////////////*/

self.onmessage = async ({data:file}) => {
    try {
        const start = performance.now();
        const {bytes, ...session} = await inspectApkFile(file, message => self.postMessage({message}));
        const buffers = [...new Set(Object.values(session.entries).map(entry => entry.buffer))];
        self.postMessage({session, elapsed: performance.now() - start}, buffers);
    } catch (error) {
        self.postMessage({error: error.message});
    }
};
