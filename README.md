# Live Travel 🗺️

**Real-time map & location Progressive Web App**

A simple, fast, mobile-friendly web app that shows your live location on an OpenStreetMap, lets you search places, and works as an installable PWA.

## Live Demo

After enabling GitHub Pages, the app will be available at:

**https://wa7181633-rgb.github.io/live-travel/**

## Features (v1)

- 📍 Real-time user location (browser Geolocation API)
- 🗺️ OpenStreetMap base map (Leaflet.js)
- 🔍 Place search (Nominatim – free, no API key)
- 🌙 Dark / Light mode
- 📱 Mobile-first + installable PWA
- 📴 Basic offline support via Service Worker

## How to Use

1. Open the live link on your phone or computer
2. Allow location permission when asked
3. Your blue dot will appear and update live
4. Type any place name in the search bar and press Enter / 🔍
5. Tap 📍 to re-center on your location
6. Tap 🌙 / ☀️ to switch theme

On mobile you can also **Add to Home Screen** for an app-like experience.

## Tech Stack

- Vanilla HTML / CSS / JavaScript
- [Leaflet](https://leafletjs.com/) for maps
- OpenStreetMap tiles
- Nominatim for geocoding
- Web App Manifest + Service Worker (PWA)

## Limitations (honest)

- Live traffic congestion layer is **not** included in this first version (requires paid or restricted APIs). Can be added later.
- Routing (turn-by-turn) is planned for a future update.
- Nominatim has usage policies – do not abuse the search.

## Local Development

Just open `index.html` in a browser, or use any static server:

```bash
npx serve .
```

## Future Ideas

- Bike / walking mode
- Live traffic overlay (when free source available)
- Share live location link
- Offline map areas
- Urdu language support

---

Made for personal use and sharing with friends.
