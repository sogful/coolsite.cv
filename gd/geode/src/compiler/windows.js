import {meter, readbytes} from "./progress.js";
import {cache} from "./packagecache.js";

const includes = [
  [15845037, 15935695, "n7EnAc3CJubkBBK2hZ/6uxskYSPfSWQBPHK2N12D3Mc=", [
    0, 1147, 2235, 9905, 89924
  ]],
  [16141568, 16150065, "drttGj02JI+mZPjNo4B9120CCqy4sAO4Y63yVSXvs28=", [
    0
  ]],
  [16307977, 16647683, "dFl84Kn8Cvb6bCo6o7QBXmZP6wPNV1s/2J3v3QtvQ+g=", [
    0, 85396, 149701, 297162, 337691
  ]],
  [17230382, 18216340, "/MHU9S2W+tfBG2/rxLZuddWoeElOEyhvVCKfwfEeGBc=", [
    0, 601, 1153, 1706, 2258, 20728, 22474, 26385, 36246, 42846, 56021, 58972,
    143915, 145985, 166611, 175278, 187314, 225587, 333022, 403490, 429763, 460320, 472123, 757212,
    758087, 769214, 788767, 801198, 831880, 832455, 834285, 836007, 845726, 848441, 849534, 855727,
    856504, 857437, 858552, 859899, 860413, 861849, 863432, 864006, 865467, 867620, 868216, 869692,
    870355, 875532, 877734, 880597, 882035, 887229, 889999, 891017, 891806, 893141, 894174, 896283,
    900065, 903218, 904895, 905158, 906574, 908264, 908616, 910646, 914649, 914910, 915265, 915990,
    918074, 928416, 939402, 939663, 939933, 940947, 941352, 942059, 948787, 956207, 956596, 959156,
    973148, 976098, 978822, 979521, 981535, 981978, 982440, 983735, 984529, 985037
  ]],
  [18548186, 18548682, "tzkhRa2U2XJmNBXHIHp1AdpRSBHhzIY23Bdrv9cLrCk=", [
    0
  ]],
  [19226656, 19227980, "eJP3vIOtraiuyJGtGqu9fnOOWhXF9jp63vp3EPD0dLw=", [
    0
  ]],
  [19414092, 19618202, "WA+dYmJFp/C1cSyTpdp6yQAy7MLEy0GKAxGHf0sveIM=", [
    0, 13376, 86285, 198475, 200370, 202427
  ]],
  [20624114, 21025116, "vsys8PeMtnhVFQDJXRqFjv9Cn/FQK7nMQDc+bc9h9sI=", [
    0, 145000, 283349, 285354, 400201
  ]],
  [21353626, 21589448, "F06M+1ZFXOZ7AbvKmozQ6TRWG0nfJQZByBD57b5P/qA=", [
    0, 56130, 120366, 229060
  ]],
  [21901647, 21910349, "z6os3PQYj3GV7Yt3/8ySIrzAIYSjMoIBzLmEPxaaZrk=", [
    0, 7334
  ]],
  [22177047, 22183546, "YidxwFbaIKXPVAUkUUIdjJokR+txKTE6ywC0Z69KRTw=", [
    0, 655, 5485
  ]],
  [22551085, 22553070, "QhU7poIJCcOy6Qn0qSDkYj6YMF54yhaOhQLSIVAb2kg=", [
    0, 715
  ]],
  [23630805, 24128762, "U2f0TZSOPLNvr+ZRu6SCTsuizNNIQ/o6P2EltSLbGdU=", [
    0, 7952, 119477, 124410, 189939, 190442, 191362, 256407, 365254, 446922, 456394, 492759
  ]],
  [24767035, 24916835, "gUEiUz9FSNZYpdXOd7o7xFbT11osb3NTAeJoLTCjor4=", [
    0, 123816, 134953, 139429, 145208, 148571
  ]],
  [27080236, 27104717, "2zKVeCCQH7QE0QFF+CwW4NiA/T1prRrN4e42M8RtEvQ=", [
    0
  ]],
  [27306761, 27337698, "m0oz8cuShP/5Z5iYFHynZ2R72JUqbdv4FrOtaebxDE0=", [
    0, 1163, 15326, 18966
  ]],
  [27638458, 27978918, "8F+4ruNOw8Kn4ADD33RtSLzhXr5/0bHBGGW1JHvqx9M=", [
    0, 32621, 38452, 90127, 188893, 210143, 326349
  ]],
  [28136816, 28138153, "cb1sDYrxQUkhz/sM01hpcFDvFoHdaZSmLWReRb0uIJ8=", [
    0
  ]],
  [28308633, 28704994, "BR72zkBea1/zUp+3xmLbQ9bkaxNYMiSSPVQ9Gr1DaTA=", [
    0, 4396, 9713, 10371, 20370, 29267, 165543, 174049, 286977, 287794, 393817, 395646
  ]],
  [29238789, 29519915, "9Rer7MlGXuEoYB1gCNGcv4y3++bz4Wxi1P1cI64XXcw=", [
    0, 592, 115194, 193230, 269786
  ]],
  [30085265, 30254880, "ZzBQ8vyug6AY9oPzRW6ve5P/XT/F6oKuS5fgChkJ5Co=", [
    0, 126721, 163398, 168905
  ]],
  [30445885, 30467434, "LKCSOdNO5uAAHpM0AWOXFXxlkmuRGt8ABZWgeWT/dUo=", [
    0, 1437, 11183, 15196, 19469
  ]],
  [30871884, 31036207, "VZANMgMrdfQWOC/ivUOeBFafj9+PgF1pm3mryWuaCiI=", [
    0, 3112, 35059, 163689
  ]],
  [31186559, 31188288, "t4HF8NK6FPjod5UZXZvzXKPAYGvZAo/lClydWWEfmFs=", [
    0
  ]],
  [31743082, 33033231, "rsp2j8jh/SZZAfLhxTd/wZ6sfIzLupnHjNtoZ1xyo+A=", [
    0, 142290, 142921, 153607, 417066, 517501, 534516, 580082, 624825, 667606, 809878, 814610,
    839508, 1022200, 1036513, 1055064, 1069339, 1078968, 1110513, 1128789, 1194983, 1288662
  ]],
  [33345720, 33398903, "fJCAWuy/k6O5nKHpoPmG852Si4irFbOY25kENBwJxUo=", [
    0, 47249
  ]],
  [33850761, 33865916, "umTgD3ZDEy6382wckdhgf1WXaU/fR+k5ZNy3+UBxZ1I=", [
    0, 11118
  ]]
];

const libs = [
  [73095, 105718, "9T3UjweNqKb/4SlDPfjjYo1O+c6avRHYtVfgijCGVAM=", [
    0
  ]],
  [542318, 545086, "re7K9U+CXi9ZLya35LDqBJiEEWGCJSzNBPVXby0gJfI=", [
    0
  ]],
  [1160814, 1162095, "7KpZRDIVm9f87H3CVacnS9/+sDGAwhQd9qlHC8a+n9I=", [
    0
  ]],
  [1498734, 1500656, "1JKOh+Hef6MX6tumq6gufPncxdD2MrQ290IsWKWaHlo=", [
    0
  ]],
  [2345320, 2372059, "0Pix6y/k6p7oKpNB+4xOogGEEN23vTEMqEBbS5lkQHg=", [
    0
  ]],
  [2723933, 2783993, "bFG2TF+Sf5IgbMcLl/xpQ3K2BLVal3hc7ailVvXOOsU=", [
    0
  ]],
  [13409955, 13447675, "JgCI9ekJ/LcWitHRHvia/K8j3N7+HVLWW3gUdo7oNik=", [
    0, 22615
  ]],
  [15487334, 15500649, "p8t3jHh+42z99G/1SswoyADAzcLFYG2s/zLoSd9XCTE=", [
    0
  ]],
  [16292828, 16368061, "nwGuzBlHSRWsnLZouWU8XkMTpY+2wAGU7E1XbejvoL4=", [
    0, 61592
  ]],
  [18524548, 20501219, "90sHUlqG3UXOhDAbV9qnmepOjZQm7SjS0io9UgOJKq8=", [
    0, 33217, 39038
  ]],
  [20618781, 20619769, "3+fZx7aZl9le/Mufw8bcO3Rybb+1BsRXOWUIe0nbBXE=", [
    0
  ]],
  [22470137, 22490705, "CtXcZ4gR2FDS6OfcDqkrlAmlmnOkaQKKyZQsK+Oz2PA=", [
    0, 10886
  ]],
  [23019282, 23099382, "MLIRPr2vg0pGAM1bdUSStaXn5WVGf5zATOiyTbFF3W8=", [
    0
  ]],
  [51042161, 51082206, "3rP1zfEW/hbDfYKb98X1GOpWUyw9SkGoEjm7AXoFO68=", [
    0
  ]]
];

/*//////////////////////////////////////////////////////////////////////*/

export const windowssize = [...includes, ...libs].reduce((sum, [start, end]) => sum + end - start + 1, 0);
const decoder = new TextDecoder();

async function matches(bytes, hash) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return btoa(String.fromCharCode(...new Uint8Array(digest))) === hash;
}

async function download(arch, [start, end, hash], signal, update) {
  const saved = await cache(hash).catch(() => null);
  if (saved instanceof ArrayBuffer && await matches(saved, hash)) return saved;
  const name = "microsoft.windows.sdk.cpp" + arch;
  const url = `https://api.nuget.org/v3-flatcontainer/${name}/10.0.26100.1/${name}.10.0.26100.1.nupkg`;
  for (let attempt = 0; attempt < 2; attempt++) {
    signal.throwIfAborted();
    try {
      const response = await fetch(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
        headers: {Range: `bytes=${start}-${end}`},
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-store"
      });
      if (response.status !== 206) {
        await response.body?.cancel();
        throw new Error("could not download part of the Windows SDK (HTTP " + response.status + ").");
      }
      const bytes = await readbytes(response, hash, end - start + 1, update);
      if (!await matches(bytes, hash)) {
        throw new Error("the Windows SDK download failed verification.");
      }
      await cache(hash, bytes).catch(() => {});
      return bytes;
    } catch (error) {
      if (attempt || signal.aborted) throw error;
    }
  }
}

async function extract(buffer, offset, files) {
  const local = new DataView(buffer, offset);
  if (local.getUint32(0, true) !== 0x04034b50 || local.getUint16(8, true) !== 8) {
    throw new Error("invalid Windows SDK archive.");
  }
  const length = local.getUint16(26, true);
  const name = decoder.decode(new Uint8Array(buffer, offset + 30, length));
  const path = name.toLowerCase().replace(/^c\/include\/10\.0\.26100\.0\//, "")
    .replace(/^c\/(um|ucrt)\/x64\//, "lib/");
  const start = offset + 30 + length + local.getUint16(28, true);
  const data = new Uint8Array(buffer, start, local.getUint32(18, true));
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  if (bytes.length !== local.getUint32(22, true)) throw new Error("incomplete Windows SDK file.");
  files.set(path, bytes);
}

/*//////////////////////////////////////////////////////////////////////*/

async function load(signal, update) {
  const headers = new Map();
  const libraries = new Map();
  const jobs = [
    ...includes.map(range => [range, "", headers]),
    ...libs.map(range => [range, ".x64", libraries])
  ];
  const queue = jobs.values();
  const controller = new AbortController();
  const active = AbortSignal.any([signal, controller.signal]);
  async function run() {
    for (const [range, arch, files] of queue) {
      const bytes = await download(arch, range, active, update);
      update(range[2], bytes.byteLength);
      for (const offset of range[3]) {
        active.throwIfAborted();
        await extract(bytes, offset, files);
      }
    }
  }
  try {
    await Promise.all(Array.from({length: 5}, run));
    return {headers, libraries};
  } finally {
    controller.abort();
  }
}

let pending;

export async function windows(signal, progress, update = meter(progress, windowssize)) {
  signal.throwIfAborted();
  if (pending && !pending.signal.aborted) {
    const result = await pending.promise;
    for (const [start, end, hash] of [...includes, ...libs]) update(hash, end - start + 1);
    return result;
  }
  const promise = load(signal, update);
  pending = {signal, promise};
  try {
    return await promise;
  } catch (error) {
    if (pending?.promise === promise) pending = null;
    throw error;
  }
}
