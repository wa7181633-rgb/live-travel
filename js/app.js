// Live Travel VI — 3D Live Travel & Traffic Map Engine
// Works 100% free with OpenFreeMap + MapLibre GL JS + OSRM Routing + Live GPS + Ambient Traffic

const DEFAULT_CENTER = [67.065, 24.926]; // Karachi default fallback until GPS locks

const state = {
  map: null,
  playerMarker: null,
  waypointMarker: null,
  currentPos: [...DEFAULT_CENTER],
  lastPos: null,
  heading: 0,
  speedKmh: 0,
  tripDistanceKm: 0,
  selectedMode: 'auto', // auto | walk | bike | car
  activeMode: 'walk',
  followCamera: true,
  is3D: true,
  theme: 'vice', // vice | day
  demoRunning: false,
  demoInterval: null,
  demoAngle: 0,
  ambientTrafficEnabled: true,
  buildings3DEnabled: true,
  tomtomKey: localStorage.getItem('lt_tomtom_key') || '',
  trafficVehicles: [],
  trafficAnimFrame: null,
  watchId: null,
  gpsLocked: false,
};

const THEMES = {
  vice: 'https://tiles.openfreemap.org/styles/dark',
  day: 'https://tiles.openfreemap.org/styles/liberty',
};

// DOM Elements
const el = {
  gpsDot: document.getElementById('gps-dot'),
  gpsStatus: document.getElementById('gps-status'),
  speedValue: document.getElementById('speed-value'),
  activeModeLabel: document.getElementById('active-mode-label'),
  headingVal: document.getElementById('heading-val'),
  tripDistance: document.getElementById('trip-distance'),
  trafficCount: document.getElementById('traffic-count'),
  searchInput: document.getElementById('search-input'),
  searchBtn: document.getElementById('search-btn'),
  searchResults: document.getElementById('search-results'),
  routeBanner: document.getElementById('route-banner'),
  routeDistance: document.getElementById('route-distance'),
  routeEta: document.getElementById('route-eta'),
  btnClearRoute: document.getElementById('btn-clear-route'),
  btnDemo: document.getElementById('btn-demo'),
  demoLabel: document.getElementById('demo-label'),
  btnFollow: document.getElementById('btn-follow'),
  btn3D: document.getElementById('btn-3d'),
  btnTheme: document.getElementById('btn-theme'),
  btnSettings: document.getElementById('btn-settings'),
  settingsModal: document.getElementById('settings-modal'),
  btnCloseSettings: document.getElementById('btn-close-settings'),
  btnSaveSettings: document.getElementById('btn-save-settings'),
  btnResetTrip: document.getElementById('btn-reset-trip'),
  toggleAmbient: document.getElementById('toggle-ambient-traffic'),
  toggle3DBuildings: document.getElementById('toggle-3d-buildings'),
  tomtomKeyInput: document.getElementById('tomtom-key'),
  toast: document.getElementById('toast'),
};

function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.toast.classList.add('hidden'), 3000);
}

// Initialize MapLibre 3D Map
function initMap() {
  state.map = new maplibregl.Map({
    container: 'map',
    style: THEMES[state.theme],
    center: state.currentPos,
    zoom: 16.5,
    pitch: 62,
    bearing: 0,
    antialias: true,
  });

  state.map.on('style.load', () => {
    setup3DBuildings();
    setupRouteLayer();
    setupTomTomTrafficLayer();
  });

  // Disable follow camera if user manually drags map
  state.map.on('dragstart', () => {
    if (state.followCamera) {
      state.followCamera = false;
      el.btnFollow.classList.remove('active');
    }
  });

  // Tap map to set GTA Waypoint & Route
  state.map.on('click', (e) => {
    setWaypoint([e.lngLat.lng, e.lngLat.lat]);
  });

  createPlayerMarker();
  initAmbientTraffic();
  startLiveGPS();
}

// Add 3D Extruded Buildings (Vice City Neon / Realistic Day)
function setup3DBuildings() {
  if (!state.buildings3DEnabled) return;
  const layers = state.map.getStyle().layers || [];
  const labelLayerId = layers.find(
    (l) => l.type === 'symbol' && l.layout && l.layout['text-field']
  )?.id;

  const vectorSource = Object.keys(state.map.getStyle().sources || {}).find(
    (src) => state.map.getStyle().sources[src].type === 'vector'
  );
  if (!vectorSource) return;

  if (state.map.getLayer('3d-buildings')) {
    state.map.removeLayer('3d-buildings');
  }

  const buildingColor =
    state.theme === 'vice'
      ? [
          'interpolate',
          ['linear'],
          ['coalesce', ['get', 'render_height'], 12],
          0, '#181c36',
          25, '#2b1e54',
          60, '#5a189a',
          120, '#ff2e93',
        ]
      : [
          'interpolate',
          ['linear'],
          ['coalesce', ['get', 'render_height'], 12],
          0, '#d8dee9',
          40, '#b8c4d9',
          100, '#8fa3c4',
        ];

  try {
    state.map.addLayer(
      {
        id: '3d-buildings',
        source: vectorSource,
        'source-layer': 'building',
        type: 'fill-extrusion',
        minzoom: 14,
        paint: {
          'fill-extrusion-color': buildingColor,
          'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 14],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-opacity': state.theme === 'vice' ? 0.85 : 0.78,
        },
      },
      labelLayerId
    );
  } catch (err) {
    console.warn('3D buildings layer skipped:', err);
  }
}

// Optional Real-Time TomTom Traffic Flow Overlay
function setupTomTomTrafficLayer() {
  if (!state.tomtomKey) return;
  const tileUrl = `https://api.tomtom.com/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png?key=${encodeURIComponent(
    state.tomtomKey
  )}`;

  if (!state.map.getSource('tomtom-traffic')) {
    state.map.addSource('tomtom-traffic', {
      type: 'raster',
      tiles: [tileUrl],
      tileSize: 256,
    });
  }
  if (!state.map.getLayer('tomtom-traffic-layer')) {
    state.map.addLayer({
      id: 'tomtom-traffic-layer',
      type: 'raster',
      source: 'tomtom-traffic',
      paint: { 'raster-opacity': 0.78 },
    });
  }
}

// Route Line Layer (Glowing GTA Magenta Waypoint Path)
function setupRouteLayer() {
  if (!state.map.getSource('route')) {
    state.map.addSource('route', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
  }
  if (!state.map.getLayer('route-glow')) {
    state.map.addLayer({
      id: 'route-glow',
      type: 'line',
      source: 'route',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': '#ff2e93',
        'line-width': 12,
        'line-opacity': 0.35,
        'line-blur': 6,
      },
    });
  }
  if (!state.map.getLayer('route-line')) {
    state.map.addLayer({
      id: 'route-line',
      type: 'line',
      source: 'route',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': '#00f0ff',
        'line-width': 5,
      },
    });
  }
}

// Create Player 3D Avatar Marker
function createPlayerMarker() {
  const wrapper = document.createElement('div');
  wrapper.className = 'player-marker';
  wrapper.innerHTML = `
    <div class="player-pulse"></div>
    <div class="player-avatar" id="player-avatar-icon">🚶</div>
  `;

  state.playerMarker = new maplibregl.Marker({
    element: wrapper,
    rotationAlignment: 'map',
  })
    .setLngLat(state.currentPos)
    .addTo(state.map);
}

// Update Player Position, Speed, Mode & Camera
function updatePlayerPosition(lng, lat, speedMs = 0, heading = null) {
  const newPos = [lng, lat];

  if (state.lastPos) {
    const stepKm = haversineKm(state.lastPos[1], state.lastPos[0], lat, lng);
    if (stepKm > 0.002 && stepKm < 2) {
      state.tripDistanceKm += stepKm;
    }
    if (heading === null || isNaN(heading)) {
      if (stepKm > 0.002) {
        state.heading = computeBearing(state.lastPos[1], state.lastPos[0], lat, lng);
      }
    } else {
      state.heading = heading;
    }
  }

  state.lastPos = [...state.currentPos];
  state.currentPos = newPos;
  state.speedKmh = Math.max(0, Math.round((speedMs || 0) * 3.6));

  // Auto-detect transport mode from live speed
  if (state.selectedMode === 'auto') {
    if (state.speedKmh < 7) state.activeMode = 'walk';
    else if (state.speedKmh <= 55) state.activeMode = 'bike';
    else state.activeMode = 'car';
  } else {
    state.activeMode = state.selectedMode;
  }

  // Update Marker & HUD
  state.playerMarker.setLngLat(newPos);
  const avatarEl = document.getElementById('player-avatar-icon');
  if (avatarEl) {
    avatarEl.textContent =
      state.activeMode === 'walk' ? '🚶' : state.activeMode === 'bike' ? '🏍️' : '🏎️';
  }

  el.speedValue.textContent = state.speedKmh;
  el.activeModeLabel.textContent =
    state.activeMode === 'walk'
      ? '🚶 WALK'
      : state.activeMode === 'bike'
      ? '🏍️ BIKE'
      : '🏎️ CAR';
  el.headingVal.textContent = `${compassDir(state.heading)} ${Math.round(state.heading)}°`;
  el.tripDistance.textContent = `${state.tripDistanceKm.toFixed(2)} km`;

  if (state.followCamera && state.map) {
    state.map.easeTo({
      center: newPos,
      bearing: state.heading,
      pitch: state.is3D ? 64 : 0,
      zoom: state.activeMode === 'car' ? 16 : 17.2,
      duration: 600,
      essential: true,
    });
  }
}

// Live Browser GPS Tracking
function startLiveGPS() {
  if (!('geolocation' in navigator)) {
    el.gpsStatus.textContent = 'GPS unavailable — Use Demo Ride';
    return;
  }

  el.gpsStatus.textContent = 'Searching GPS satellite...';

  state.watchId = navigator.geolocation.watchPosition(
    (pos) => {
      if (state.demoRunning) return;
      state.gpsLocked = true;
      el.gpsDot.className = 'status-dot live';
      el.gpsStatus.textContent = `GPS Live (±${Math.round(pos.coords.accuracy)}m)`;
      updatePlayerPosition(
        pos.coords.longitude,
        pos.coords.latitude,
        pos.coords.speed || 0,
        pos.coords.heading
      );
    },
    (err) => {
      el.gpsDot.className = 'status-dot';
      el.gpsStatus.textContent = 'GPS blocked — Tap Demo Ride';
      console.warn('Geolocation error:', err.message);
    },
    {
      enableHighAccuracy: true,
      maximumAge: 1000,
      timeout: 10000,
    }
  );
}

// Ambient 3D Live Traffic Simulation around User
function initAmbientTraffic() {
  clearAmbientTraffic();
  if (!state.ambientTrafficEnabled) return;

  const VEHICLE_COUNT = 14;
  for (let i = 0; i < VEHICLE_COUNT; i++) {
    const node = document.createElement('div');
    node.className = 'traffic-dot';

    const angle = Math.random() * Math.PI * 2;
    const dist = 0.001 + Math.random() * 0.0045;
    const lng = state.currentPos[0] + Math.cos(angle) * dist;
    const lat = state.currentPos[1] + Math.sin(angle) * dist;

    const marker = new maplibregl.Marker({
      element: node,
      rotationAlignment: 'map',
    })
      .setLngLat([lng, lat])
      .addTo(state.map);

    const bearing = Math.floor(Math.random() * 4) * 90 + (Math.random() * 20 - 10);
    marker.setRotation(bearing);

    state.trafficVehicles.push({
      marker,
      lng,
      lat,
      bearing,
      speed: 0.000018 + Math.random() * 0.000028,
    });
  }

  el.trafficCount.textContent = `${VEHICLE_COUNT} NEARBY`;
  animateTraffic();
}

function animateTraffic() {
  if (!state.ambientTrafficEnabled) return;

  for (const v of state.trafficVehicles) {
    const rad = (v.bearing * Math.PI) / 180;
    v.lng += Math.sin(rad) * v.speed;
    v.lat += Math.cos(rad) * v.speed;

    // Respawn vehicle near player if it drifts too far
    const dLng = v.lng - state.currentPos[0];
    const dLat = v.lat - state.currentPos[1];
    if (Math.hypot(dLng, dLat) > 0.007) {
      const a = Math.random() * Math.PI * 2;
      v.lng = state.currentPos[0] + Math.cos(a) * 0.0045;
      v.lat = state.currentPos[1] + Math.sin(a) * 0.0045;
      v.bearing = Math.floor(Math.random() * 4) * 90;
      v.marker.setRotation(v.bearing);
    }

    v.marker.setLngLat([v.lng, v.lat]);
  }

  state.trafficAnimFrame = requestAnimationFrame(animateTraffic);
}

function clearAmbientTraffic() {
  if (state.trafficAnimFrame) cancelAnimationFrame(state.trafficAnimFrame);
  state.trafficVehicles.forEach((v) => v.marker.remove());
  state.trafficVehicles = [];
}

// Demo Ride Mode (Test Live Bike/Car Experience Anywhere)
function toggleDemoRide() {
  state.demoRunning = !state.demoRunning;

  if (state.demoRunning) {
    el.btnDemo.classList.add('demo-on');
    el.demoLabel.textContent = 'Stop Demo';
    el.gpsDot.className = 'status-dot demo';
    el.gpsStatus.textContent = 'Demo Bike Ride Active';
    state.followCamera = true;
    el.btnFollow.classList.add('active');
    showToast('🏍️ Demo Ride started! Experience GTA VI live camera & traffic.');

    state.demoInterval = setInterval(() => {
      state.demoAngle += 0.045;
      const speedMs = state.selectedMode === 'walk' ? 1.5 : state.selectedMode === 'car' ? 22 : 12.5;
      const step = speedMs * 0.0000045;
      const nextLng = state.currentPos[0] + Math.cos(state.demoAngle) * step;
      const nextLat = state.currentPos[1] + Math.sin(state.demoAngle) * step;
      updatePlayerPosition(nextLng, nextLat, speedMs, null);
    }, 350);
  } else {
    clearInterval(state.demoInterval);
    el.btnDemo.classList.remove('demo-on');
    el.demoLabel.textContent = 'Demo Ride';
    el.gpsDot.className = state.gpsLocked ? 'status-dot live' : 'status-dot';
    el.gpsStatus.textContent = state.gpsLocked ? 'GPS Live' : 'Demo Stopped';
    state.speedKmh = 0;
    el.speedValue.textContent = '0';
    showToast('Demo Ride stopped.');
  }
}

// Waypoint & OSRM Live Navigation Route
async function setWaypoint(destLngLat) {
  if (state.waypointMarker) state.waypointMarker.remove();
  state.waypointMarker = new maplibregl.Marker({ color: '#ff2e93' })
    .setLngLat(destLngLat)
    .addTo(state.map);

  const [startLng, startLat] = state.currentPos;
  const [endLng, endLat] = destLngLat;
  const url = `https://router.project-osrm.org/route/v1/driving/${startLng},${startLat};${endLng},${endLat}?overview=full&geometries=geojson`;

  try {
    const res = await fetch(url);
    const data = await res.json();
    if (data.routes && data.routes.length > 0) {
      const route = data.routes[0];
      state.map.getSource('route')?.setData({
        type: 'Feature',
        geometry: route.geometry,
      });

      const distKm = (route.distance / 1000).toFixed(1);
      const etaMin = Math.max(1, Math.round(route.duration / 60));
      el.routeDistance.textContent = `${distKm} km`;
      el.routeEta.textContent = `${etaMin} min`;
      el.routeBanner.classList.remove('hidden');
      showToast(`📍 Waypoint set — ${distKm} km (${etaMin} min)`);
    }
  } catch (err) {
    showToast('Could not calculate route right now.');
  }
}

function clearRoute() {
  if (state.waypointMarker) {
    state.waypointMarker.remove();
    state.waypointMarker = null;
  }
  state.map.getSource('route')?.setData({ type: 'FeatureCollection', features: [] });
  el.routeBanner.classList.add('hidden');
}

// Free Place Search via Nominatim (OpenStreetMap)
async function searchPlace() {
  const q = el.searchInput.value.trim();
  if (!q) return;

  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`
    );
    const items = await res.json();
    el.searchResults.innerHTML = '';

    if (!items.length) {
      el.searchResults.innerHTML = `<div class="search-result-item">No places found</div>`;
    } else {
      items.forEach((place) => {
        const div = document.createElement('div');
        div.className = 'search-result-item';
        div.textContent = place.display_name;
        div.onclick = () => {
          const dest = [parseFloat(place.lon), parseFloat(place.lat)];
          el.searchResults.classList.add('hidden');
          el.searchInput.value = place.display_name.split(',')[0];
          setWaypoint(dest);
          state.followCamera = false;
          el.btnFollow.classList.remove('active');
          state.map.flyTo({ center: dest, zoom: 15.5, pitch: 60 });
        };
        el.searchResults.appendChild(div);
      });
    }
    el.searchResults.classList.remove('hidden');
  } catch {
    showToast('Search failed. Check internet connection.');
  }
}

// Utility Math Helpers
function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function computeBearing(lat1, lon1, lat2, lon2) {
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function compassDir(deg) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(deg / 45) % 8];
}

// Event Listeners
document.querySelectorAll('.mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.mode-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.selectedMode = btn.dataset.mode;
    updatePlayerPosition(state.currentPos[0], state.currentPos[1], state.speedKmh / 3.6, state.heading);
  });
});

el.btnDemo.addEventListener('click', toggleDemoRide);

el.btnFollow.addEventListener('click', () => {
  state.followCamera = !state.followCamera;
  el.btnFollow.classList.toggle('active', state.followCamera);
  if (state.followCamera) {
    state.map.easeTo({
      center: state.currentPos,
      bearing: state.heading,
      pitch: state.is3D ? 64 : 0,
      zoom: 17,
    });
  }
});

el.btn3D.addEventListener('click', () => {
  state.is3D = !state.is3D;
  el.btn3D.classList.toggle('active', state.is3D);
  state.map.easeTo({ pitch: state.is3D ? 64 : 0, duration: 500 });
});

el.btnTheme.addEventListener('click', () => {
  state.theme = state.theme === 'vice' ? 'day' : 'vice';
  el.btnTheme.textContent = state.theme === 'vice' ? '🌃' : '☀️';
  state.map.setStyle(THEMES[state.theme]);
  showToast(state.theme === 'vice' ? '🌃 Vice Night Mode' : '☀️ Daylight 3D Mode');
});

el.searchBtn.addEventListener('click', searchPlace);
el.searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') searchPlace();
});
document.addEventListener('click', (e) => {
  if (!el.searchResults.contains(e.target) && e.target !== el.searchInput) {
    el.searchResults.classList.add('hidden');
  }
});

el.btnClearRoute.addEventListener('click', clearRoute);

// Settings Modal
el.btnSettings.addEventListener('click', () => {
  el.toggleAmbient.checked = state.ambientTrafficEnabled;
  el.toggle3DBuildings.checked = state.buildings3DEnabled;
  el.tomtomKeyInput.value = state.tomtomKey;
  el.settingsModal.classList.remove('hidden');
});

el.btnCloseSettings.addEventListener('click', () => el.settingsModal.classList.add('hidden'));

el.btnSaveSettings.addEventListener('click', () => {
  state.ambientTrafficEnabled = el.toggleAmbient.checked;
  state.buildings3DEnabled = el.toggle3DBuildings.checked;
  state.tomtomKey = el.tomtomKeyInput.value.trim();
  localStorage.setItem('lt_tomtom_key', state.tomtomKey);

  if (state.ambientTrafficEnabled) initAmbientTraffic();
  else {
    clearAmbientTraffic();
    el.trafficCount.textContent = state.tomtomKey ? 'TOMTOM' : 'OFF';
  }

  state.map.setStyle(THEMES[state.theme]);
  el.settingsModal.classList.add('hidden');
  showToast('Settings saved!');
});

el.btnResetTrip.addEventListener('click', () => {
  state.tripDistanceKm = 0;
  el.tripDistance.textContent = '0.00 km';
  showToast('Trip distance reset.');
});

// Register PWA Service Worker
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// Boot App
initMap();
