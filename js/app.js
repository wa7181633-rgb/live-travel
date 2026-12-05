/**
 * Live Travel - Main application logic
 * OpenStreetMap + Leaflet + Geolocation + Nominatim search
 */

(function () {
  'use strict';

  // ---------- State ----------
  let map;
  let userMarker = null;
  let accuracyCircle = null;
  let searchMarker = null;
  let watchId = null;
  let isDark = true;

  // Default center (Karachi) - will be overridden by geolocation
  const DEFAULT_CENTER = [24.8607, 67.0011];
  const DEFAULT_ZOOM = 13;

  // ---------- DOM ----------
  const searchInput = document.getElementById('searchInput');
  const searchBtn = document.getElementById('searchBtn');
  const locateBtn = document.getElementById('locateBtn');
  const themeBtn = document.getElementById('themeBtn');
  const infoPanel = document.getElementById('infoPanel');
  const infoContent = document.getElementById('infoContent');
  const closeInfo = document.getElementById('closeInfo');
  const statusEl = document.getElementById('status');

  // ---------- Helpers ----------
  function showStatus(msg, type = '', duration = 3000) {
    statusEl.textContent = msg;
    statusEl.className = 'status show' + (type ? ' ' + type : '');
    clearTimeout(showStatus._t);
    showStatus._t = setTimeout(() => {
      statusEl.classList.remove('show');
    }, duration);
  }

  function setTheme(dark) {
    isDark = dark;
    document.body.classList.toggle('light', !dark);
    themeBtn.textContent = dark ? '🌙' : '☀️';
    localStorage.setItem('live-travel-theme', dark ? 'dark' : 'light');
  }

  // ---------- Map Init ----------
  function initMap() {
    map = L.map('map', {
      zoomControl: false,
      attributionControl: true
    }).setView(DEFAULT_CENTER, DEFAULT_ZOOM);

    // OpenStreetMap tiles
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(map);

    // Zoom control bottom-right
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    // Try to restore theme
    const saved = localStorage.getItem('live-travel-theme');
    if (saved === 'light') setTheme(false);
    else setTheme(true);

    // Start location
    locateUser(true);
  }

  // ---------- Geolocation ----------
  function locateUser(continuous = false) {
    if (!navigator.geolocation) {
      showStatus('Geolocation not supported on this device', 'error');
      return;
    }

    locateBtn.classList.add('locating');
    showStatus('Finding your location...');

    const options = {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: continuous ? 5000 : 0
    };

    const onSuccess = (pos) => {
      locateBtn.classList.remove('locating');
      const { latitude, longitude, accuracy } = pos.coords;
      updateUserLocation(latitude, longitude, accuracy);

      if (!continuous) {
        map.setView([latitude, longitude], 16);
        showStatus('Location found', 'success');
      }
    };

    const onError = (err) => {
      locateBtn.classList.remove('locating');
      let msg = 'Could not get location';
      if (err.code === 1) msg = 'Location permission denied. Please allow location access.';
      else if (err.code === 2) msg = 'Location unavailable';
      else if (err.code === 3) msg = 'Location request timed out';
      showStatus(msg, 'error', 5000);
    };

    if (continuous) {
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      watchId = navigator.geolocation.watchPosition(onSuccess, onError, options);
    } else {
      navigator.geolocation.getCurrentPosition(onSuccess, onError, options);
    }
  }

  function updateUserLocation(lat, lng, accuracy) {
    const latLng = [lat, lng];

    if (!userMarker) {
      // Custom blue pulsing icon
      const icon = L.divIcon({
        className: 'user-location-icon',
        html: `<div style="
          width: 18px; height: 18px;
          background: #3b82f6;
          border: 3px solid white;
          border-radius: 50%;
          box-shadow: 0 0 0 6px rgba(59,130,246,0.35);
        "></div>`,
        iconSize: [18, 18],
        iconAnchor: [9, 9]
      });

      userMarker = L.marker(latLng, { icon, zIndexOffset: 1000 }).addTo(map);
      userMarker.bindPopup('You are here');
    } else {
      userMarker.setLatLng(latLng);
    }

    // Accuracy circle
    if (accuracyCircle) {
      accuracyCircle.setLatLng(latLng).setRadius(accuracy);
    } else {
      accuracyCircle = L.circle(latLng, {
        radius: accuracy,
        color: '#3b82f6',
        fillColor: '#3b82f6',
        fillOpacity: 0.12,
        weight: 1
      }).addTo(map);
    }
  }

  // ---------- Search (Nominatim) ----------
  async function searchPlace(query) {
    if (!query || query.trim().length < 2) {
      showStatus('Type a place name', 'error');
      return;
    }

    showStatus('Searching...');
    searchBtn.disabled = true;

    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=5&addressdetails=1`;
      const res = await fetch(url, {
        headers: { 'Accept-Language': 'en' }
      });
      const data = await res.json();

      if (!data || data.length === 0) {
        showStatus('No results found', 'error');
        return;
      }

      // Use first result
      const place = data[0];
      const lat = parseFloat(place.lat);
      const lon = parseFloat(place.lon);

      if (searchMarker) map.removeLayer(searchMarker);
      searchMarker = L.marker([lat, lon]).addTo(map);
      searchMarker.bindPopup(place.display_name).openPopup();

      map.setView([lat, lon], 15);

      // Show info panel
      infoContent.innerHTML = `
        <strong>${place.name || place.display_name.split(',')[0]}</strong>
        <div style="color:var(--muted);font-size:13px;margin-top:4px;">${place.display_name}</div>
      `;
      infoPanel.classList.remove('hidden');

      showStatus('Found: ' + (place.name || place.display_name.split(',')[0]), 'success');
    } catch (err) {
      console.error(err);
      showStatus('Search failed. Check internet.', 'error');
    } finally {
      searchBtn.disabled = false;
    }
  }

  // ---------- Event Listeners ----------
  searchBtn.addEventListener('click', () => searchPlace(searchInput.value));
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') searchPlace(searchInput.value);
  });

  locateBtn.addEventListener('click', () => locateUser(false));

  themeBtn.addEventListener('click', () => setTheme(!isDark));

  closeInfo.addEventListener('click', () => {
    infoPanel.classList.add('hidden');
  });

  // ---------- Start ----------
  // Wait for Leaflet
  if (typeof L === 'undefined') {
    showStatus('Map library failed to load', 'error');
  } else {
    initMap();
  }

  // Register service worker if available
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // silent fail - not critical
      });
    });
  }
})();
