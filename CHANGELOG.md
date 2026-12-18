# Changelog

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
