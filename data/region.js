/* "Japan region": only events whose location falls inside this polygon are shown
 * (and kept by tools/ingest.py). It is an approximate monitoring area around Japan's
 * islands and surrounding seas, drawn to leave out the Korean Peninsula, mainland China,
 * Taiwan and mainland Russia/Sakhalin. It is NOT a legal or maritime boundary.
 * Ring runs clockwise from the Sea of Japan (north) → Soya Strait → east of the Kurils →
 * Minamitorishima → south of Okinotorishima → east of Taiwan → East China Sea → Korea Strait
 * (west of Tsushima) → Sea of Japan midline. Keep it strict JSON (tools/ingest.py parses it).
 * Edit the ring ([lon, lat] pairs) to widen or narrow what counts as "in Japan". */
window.JAPAN_REGION = {
  "name": "Japan region",
  "ring": [
    [139.0, 46.4],
    [141.6, 45.9],
    [145.6, 45.7],
    [149.2, 45.9],
    [152.5, 44.3],
    [154.5, 41.0],
    [156.0, 36.0],
    [156.5, 27.0],
    [155.0, 22.5],
    [146.0, 21.5],
    [137.5, 19.3],
    [133.0, 20.5],
    [126.0, 22.8],
    [122.6, 23.6],
    [122.6, 25.2],
    [124.0, 26.8],
    [125.8, 28.8],
    [127.4, 31.0],
    [128.0, 32.6],
    [128.9, 34.0],
    [129.6, 34.9],
    [130.6, 35.8],
    [131.5, 37.6],
    [133.4, 39.6],
    [135.4, 41.4],
    [137.2, 43.4],
    [138.3, 45.2]
  ]
};
