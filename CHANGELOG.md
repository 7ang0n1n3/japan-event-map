# Changelog

## 1.0.2 (2026-12-20)

### Fixed

- Show JMA weather warnings again. JMA froze the old warnings feed when it switched to its new warning system on 28 May 2026, so the map has shown no weather warnings since then. The app now reads the new feed and recognizes the new level 4 danger warnings (危険警報) and landslide alerts.
- Report the JMA weather source as stale when its newest bulletin is more than 48 hours old, instead of showing it as working with no warnings.

### Added

- Show weather advisories (注意報), such as heavy snow and strong wind advisories, as low-severity markers. Clear **Show weather advisories** under **Event types** to hide them.

## 1.0.1 (2026-12-19)

### Fixed

- Mark tsunami warnings and advisories as lifted when JMA cancels them. Before, they stayed active, and lifted areas from older bulletins could reappear as active.
- Show tsunami alerts for the Okhotsk Sea coast of Hokkaido. The app used to drop them.
- Place each tsunami forecast area on its own stretch of coast. Before, areas were placed at the center of their prefecture, so Hokkaido's five coastal areas stacked on one inland point.
- Read tsunami bulletins from P2PQuake's tsunami archive, which keeps the latest bulletin even when no tsunami has occurred recently.
- Leave lifted alerts out of each source's item count.

## 1.0.0 (2026-12-18)

### Added

- Explore Japan on a Pacific-centered world map with bundled outlines, light and dark themes, and touch or keyboard controls.
- Filter six event categories by time, search the event list and open individual reports. The activity chart uses Japan Standard Time.
- Combine reports from P2PQuake, USGS, JMA, Open-Meteo and GDACS. The map limits results to the Japan monitoring area.
- Add events on the map, import CSV, JSON or GeoJSON, and export stored events as JSON.
- Use local browser storage, offline app files and an optional Python server for periodic snapshots.
- Try labeled demo events offline. The [README](README.md) shows both themes and explains how to reproduce the overview.
- Read the version in the browser tab, the `VERSION` file or the output of `python3 tools/ingest.py --version`.

### Fixed

- Save changes immediately so a quick reload keeps imports and deletions.
- Skip null entries and timestamps outside the browser’s supported date range during import.
- Keep other applications’ caches intact when the service worker activates. Use the last cached snapshot if the server returns an error.
- Give Japanese labels and significant event counts their own line so the category names fit in the desktop sidebar.
