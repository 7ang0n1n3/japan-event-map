# Japan Events Map

Explore earthquakes, tsunami advisories, weather warnings and advisories, typhoons, volcanic activity and local events across Japan. Select a marker to see its source, location and time in Japan Standard Time (JST).

The map runs in a browser with no build step. It includes prefecture and world outlines, so it can draw the map without a network connection. Events depend on the available feeds and saved data. An empty map does not mean that there are no active warnings.

![Light theme with 72 hours of demo events across Japan, a list of events and an activity chart](docs/screenshots/overview.png)

Both screenshots use the app’s built-in demo data. All events marked `[Demo]` are fictional.

## Run locally

You can open the HTML file directly or run a local server with Python 3. Both options use the same map.

### Option 1. Open the HTML file

Double-click `index.html` in the project folder to open it in your browser. Keep the other files and folders alongside it. You don’t need Python or a web server.

### Option 2. Run with Python

For automatic snapshots, run this command from the project folder. The script uses only the Python 3 standard library.

```bash
python3 tools/ingest.py --loop 300 --serve 8000
```

Open [the local map](http://127.0.0.1:8000/). Press Ctrl+C in the terminal to stop the server.

The Python tool requests feeds every five minutes and writes `data/events.js`. It can reach feeds that the browser blocks because of cross-origin restrictions. Reload the page to read a new snapshot.

### Live data and offline use

With either option, the browser requests feeds directly every two minutes while the page is visible. Open **Data sources** to see which requests succeeded.

The included snapshot starts empty. To try the map offline, open **Data sources** at the bottom of the sidebar and select **Load demo data**. Select **72h** to reproduce the overview. Use **Remove demo data** to keep only your other records.

On localhost or HTTPS, the browser’s service worker saves the app files after the first successful installation. Use the same browser and address to reopen the map offline. Saved events can be out of date.

To prepare a copy for an offline computer, run `python3 tools/ingest.py` once while connected. Make sure that the terminal reports how many events it wrote. Copy the whole project folder and open `index.html` on the other computer. Browser-only records travel separately through **Export** and **Import**.

## Explore the map

Select an event in the list to zoom to its location. Search by title, place, source or description. Sort by newest first or by severity. The timeline applies to both the map and the list.

![Dark theme with a selected demo rail disruption near Tokyo and its time, severity, coordinates and source](docs/screenshots/details.png)

| Control | Action |
| --- | --- |
| `1` through `8` | Select 1h, 3h, 6h, 12h, 24h, 48h, 72h or All |
| Click a type / Shift-click | Toggle that type / show only that type |
| `/` | Focus search |
| `+` / `-` | Zoom in / out |
| `0` / `W` | Return to Japan / show the Pacific-centered world map |
| `R` / `T` | Refresh feeds / switch themes |
| `Esc` | Close the details or cancel map placement |

The dashed line marks an approximate monitoring area. Both the browser and the Python tool exclude events outside it, even in world view. To change the area, edit the `[longitude, latitude]` pairs in [data/region.js](data/region.js).

## Data sources

| Source | What it supplies |
| --- | --- |
| Japan Meteorological Agency (JMA) via P2PQuake | Earthquake magnitude, local shaking intensity (shindo), tsunami warnings and advisories |
| USGS | Earthquakes of magnitude 2.5 and above |
| JMA weather feed | Weather warnings and advisories in force, one marker per prefecture. Uses the warning levels JMA introduced on 28 May 2026 |
| Open-Meteo | Model estimates of severe conditions at 47 prefecture centers |
| GDACS | Typhoons, volcanic activity and floods |

Each weather marker sits at the center of its prefecture and lists every warning and advisory in force anywhere in it. For example, a high wave warning for the Izu Islands appears on the Tokyo marker. Under **Event types**, clear **Show weather advisories (注意報)** to keep only prefectures with a warning (level 3 or above). If the newest JMA bulletin is more than 48 hours old, **Data sources** reports the feed as stale instead of showing no warnings.

If a JMA and a USGS earthquake differ by less than 90 seconds and less than 1.5° on each axis, the app keeps the JMA record. This approximation can merge distinct earthquakes close together in time and space.

## Import events

Select **Add event** and click the map to place one event. For a batch, select **Import** or drop a file on the map. The app accepts CSV with a header, a JSON array, a JSON object with an `events` array, or a GeoJSON FeatureCollection of Points.

```csv
type,title,time,lat,lon,severity,description
event,Example gathering,2026-12-18T12:00:00+09:00,35.711,139.802,2,Sample entry in Tokyo
```

Replace the example time with a recent date before import. Use ISO 8601 with a time zone or milliseconds since the Unix epoch. The app requires a valid time and coordinates inside the region. Severity ranges from 1 to 5. Supported types are `earthquake`, `tsunami`, `weather`, `typhoon`, `volcano` and `event`. Unknown types become `event`.

**Export** saves all stored events as JSON, including records hidden by filters. The app removes records older than 35 days except those marked `Manual`. **Clear all** clears browser records. Reloading can restore events from the snapshot and feeds.

See the [changelog](CHANGELOG.md) for changes in version 1.0.2.

## Project files

```
index.html            app shell
css/style.css         themes and layout
js/map.js             SVG map engine (Mercator, pan/zoom/pinch, markers)
js/sources.js         live feed fetchers and normalisers
js/app.js             state, filtering, sidebar, timeline, import/export
data/japan-geo.js     simplified prefecture outlines (from github.com/dataofjapan/land)
data/world-geo.js     simplified country outlines, Pacific-centred (Natural Earth 1:50m, public domain)
data/region.js        the "Japan region" polygon used to filter events
data/tsunami-areas.js coastal points for JMA tsunami forecast areas
data/events.js        offline snapshot written by tools/ingest.py
tools/ingest.py       feed ingester and optional static server (stdlib only)
tools/build_geo.py    regenerates japan-geo.js from a full-resolution GeoJSON
tools/build_world.py  regenerates world-geo.js from ne_50m_admin_0_countries.geojson
sw.js                 service worker (app-shell cache)
```
