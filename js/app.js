// Live Travel VI (v2.0) — Advanced GTA VI 3D Live Travel, Turn-by-Turn Navigation & Traffic Engine

const DEFAULT_CENTER = [67.065, 24.926]; // Karachi fallback until live GPS locks

const state = {
  map: null,
  playerMarker: null,
  waypointMarker: null,
  currentPos: [...DEFAULT_CENTER],
  lastPos: null,
  heading: 0,
  speedKmh: 0,
  maxSpeedKmh: 0,
  tripDistanceKm: 0,
  tripStartTime: Date.now(),
  selectedMode: 'auto',
  activeMode: 'walk',
  followCamera: true,
  is3D: true,
  showTrail: true,
  trailCoords: [],
  voiceEnabled: true,
  sfxEnabled: true,
  wakeLockEnabled: true,
  wakeLockSentinel: null,
  theme: 'vice', // vice | day
  ambientTrafficEnabled: true,
  buildings3DEnabled: true,
  tomtomKey: localStorage.getItem('lt_tomtom_key') || '',
  trafficVehicles: [],
  trafficAnimFrame: null,
  watchId: null,
  gpsLocked: false,

  // Active Navigation Route
  routeCoords: [],
  routeSteps: [],
  currentStepIndex: 0,
  lastSpokenStep: -1,

  // Real-Road Demo Ride
  demoRunning: false,
  demoTimer: null,
  demoRouteIndex: 0,
};

const THEMES = {
  vice: 'https://tiles.openfreemap.org/styles/dark',
  day: 'https://tiles.openfreemap.org/styles/liberty',
};

const el = {
  gpsDot: document.getElementById('gps-dot'),
  gpsStatus: document.getElementById('gps-status'),
  speedValue: document.getElementById('speed-value'),
  rpmFill: document.getElementById('rpm-fill'),
  activeModeLabel: document.getElementById('active-mode-label'),
  headingVal: document.getElementById('heading-val'),
  tripDistance: document.getElementById('trip-distance'),
  maxSpeed: document.getElementById('max-speed'),
  tripTimer: document.getElementById('trip-timer'),
  trafficCount: document.getElementById('traffic-count'),
  searchInput: document.getElementById('search-input'),
  searchBtn: document.getElementById('search-btn'),
  searchResults: document.getElementById('search-results'),
  navBanner: document.getElementById('nav-banner'),
  navTurnIcon: document.getElementById('nav-turn-icon'),
  navInstruction: document.getElementById('nav-instruction'),
  navStepDist: document.getElementById('nav-step-dist'),
  routeDistance: document.getElementById('route-distance'),
  routeEta: document.getElementById('route-eta'),
  btnClearRoute: document.getElementById('btn-clear-route'),
  btnDemo: document.getElementById('btn-demo'),
  demoLabel: document.getElementById('demo-label'),
  btnTrail: document.getElementById('btn-trail'),
  btnFollow: document.getElementById('btn-follow'),
  btn3D: document.getElementById('btn-3d'),
  btnVoice: document.getElementById('btn-voice'),
  btnShare: document.getElementById('btn-share'),
  btnTheme: document.getElementById('btn-theme'),
  btnSettings: document.getElementById('btn-settings'),
  settingsModal: document.getElementById('settings-modal'),
  btnCloseSettings: document.getElementById('btn-close-settings'),
  btnSaveSettings: document.getElementById('btn-save-settings'),
  btnResetTrip: document.getElementById('btn-reset-trip'),
  toggleAmbient: document.getElementById('toggle-ambient-traffic'),
  toggle3DBuildings: document.getElementById('toggle-3d-buildings'),
  toggleSfx: document.getElementById('toggle-sfx'),
  toggleWakeLock: document.getElementById('toggle-wakelock'),
  tomtomKeyInput: document.getElementById('tomtom-key'),
  toast: document.getElementById('toast'),
};

// Lightweight GTA-Style Web Audio Synth SFX
let audioCtx = null;
function playSfx(type = 'click') {
  if (!state.sfxEnabled) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);

    const now = audioCtx.currentTime;
    if (type === 'waypoint') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.14);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.start(now);
      osc.stop(now + 0.18);
    } else if (type === 'alert') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(660, now);
      osc.frequency.setValueAtTime(990, now + 0.08);
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.22);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(420, now);
      gain.gain.setValueAtTime(0.04, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      osc.start(now);
      osc.stop(now + 0.06);
    }
  } catch {}
}

// Voice Guidance (Web Speech API)
function speak(text) {
  if (!state.voiceEnabled || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.05;
    utter.pitch = 1.0;
    utter.lang = 'en-US';
    window.speechSynthesis.speak(utter);
  } catch {}
}

// Screen Wake Lock (keeps phone screen ON during bike rides)
async function requestWakeLock() {
  if (!state.wakeLockEnabled || !('wakeLock' in navigator)) return;
  try {
    state.wakeLockSentinel = await navigator.wakeLock.request('screen');
  } catch {}
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.wakeLockEnabled) {
    requestWakeLock();
  }
});

function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.toast.classList.add('hidden'), 3200);
}

// Initialize MapLibre 3D Map
function initMap() {
  state.map = new maplibregl.Map({
    container: 'map',
    style: THEMES[state.theme],
    center: state.currentPos,
    zoom: 16.8,
    pitch: 64,
    bearing: 0,
    antialias: true,
  });

  state.map.on('style.load', () => {
    setup3DBuildings();
    setupTrailLayer();
    setupRouteLayer();
    setupTomTomTrafficLayer();
    refreshTrailOnMap();
  });

  state.map.on('dragstart', () => {
    if (state.followCamera) {
      state.followCamera = false;
      el.btnFollow.classList.remove('active');
    }
  });

  state.map.on('click', (e) => {
    setWaypoint([e.lngLat.lng, e.lngLat.lat]);
  });

  createPlayerMarker();
  initAmbientTraffic();
  startLiveGPS();
  requestWakeLock();

  // Trip clock updater
  setInterval(() => {
    const secs = Math.floor((Date.now() - state.tripStartTime) / 1000);
    const m = String(Math.floor(secs / 60)).padStart(2, '0');
    const s = String(secs % 60).padStart(2, '0');
    el.tripTimer.textContent = `${m}:${s}`;
  }, 1000);
}

// 3D Extruded Buildings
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

  if (state.map.getLayer('3d-buildings')) state.map.removeLayer('3d-buildings');

  const buildingColor =
    state.theme === 'vice'
      ? [
          'interpolate',
          ['linear'],
          ['coalesce', ['get', 'render_height'], 12],
          0, '#161b33',
          22, '#2d1e5f',
          55, '#6a1b9a',
          110, '#ff2e93',
        ]
      : [
          'interpolate',
          ['linear'],
          ['coalesce', ['get', 'render_height'], 12],
          0, '#dbe2ef',
          40, '#b5c3d9',
          100, '#8ba0c4',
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
          'fill-extrusion-opacity': state.theme === 'vice' ? 0.86 : 0.78,
        },
      },
      labelLayerId
    );
  } catch {}
}

// Live Neon Breadcrumb Trail Layer
function setupTrailLayer() {
  if (!state.map.getSource('trail')) {
    state.map.addSource('trail', {
      type: 'geojson',
      data: { type: 'Feature', geometry: { type: 'LineString', coordinates: [] } },
    });
  }
  if (!state.map.getLayer('trail-glow')) {
    state.map.addLayer({
      id: 'trail-glow',
      type: 'line',
      source: 'trail',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': '#00ff9d',
        'line-width': 9,
        'line-opacity': 0.35,
        'line-blur': 4,
      },
    });
  }
  if (!state.map.getLayer('trail-line')) {
    state.map.addLayer({
      id: 'trail-line',
      type: 'line',
      source: 'trail',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': '#00ff9d',
        'line-width': 3.5,
      },
    });
  }
}

function refreshTrailOnMap() {
  const src = state.map?.getSource('trail');
  if (!src) return;
  src.setData({
    type: 'Feature',
    geometry: {
      type: 'LineString',
      coordinates: state.showTrail ? state.trailCoords : [],
    },
  });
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
      paint: { 'raster-opacity': 0.8 },
    });
  }
}

// Waypoint Route Line Layer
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
        'line-width': 14,
        'line-opacity': 0.4,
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

  if (state.routeCoords.length > 1) {
    state.map.getSource('route').setData({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: state.routeCoords },
    });
  }
}

// Player Marker with Neon Headlight Beam
function createPlayerMarker() {
  const wrapper = document.createElement('div');
  wrapper.className = 'player-marker';
  wrapper.innerHTML = `
    <div class="player-beam"></div>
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

// Update Player Position, Speed, Trail, Navigation Step & Dynamic GTA Camera
function updatePlayerPosition(lng, lat, speedMs = 0, heading = null) {
  const newPos = [lng, lat];

  if (state.lastPos) {
    const stepKm = haversineKm(state.lastPos[1], state.lastPos[0], lat, lng);
    if (stepKm > 0.0015 && stepKm < 2) {
      state.tripDistanceKm += stepKm;
      state.trailCoords.push(newPos);
      if (state.trailCoords.length > 600) state.trailCoords.shift();
      refreshTrailOnMap();
    }
    if (heading === null || isNaN(heading)) {
      if (stepKm > 0.0015) {
        state.heading = computeBearing(state.lastPos[1], state.lastPos[0], lat, lng);
      }
    } else {
      state.heading = heading;
    }
  } else {
    state.trailCoords = [newPos];
  }

  state.lastPos = [...state.currentPos];
  state.currentPos = newPos;
  state.speedKmh = Math.max(0, Math.round((speedMs || 0) * 3.6));
  if (state.speedKmh > state.maxSpeedKmh) state.maxSpeedKmh = state.speedKmh;

  if (state.selectedMode === 'auto') {
    if (state.speedKmh < 7) state.activeMode = 'walk';
    else if (state.speedKmh <= 55) state.activeMode = 'bike';
    else state.activeMode = 'car';
  } else {
    state.activeMode = state.selectedMode;
  }

  // Update Marker
  state.playerMarker.setLngLat(newPos);
  state.playerMarker.setRotation(state.heading);
  const avatarEl = document.getElementById('player-avatar-icon');
  if (avatarEl) {
    avatarEl.textContent =
      state.activeMode === 'walk' ? '🚶' : state.activeMode === 'bike' ? '🏍️' : '🏎️';
  }

  // Update HUD Telemetry
  el.speedValue.textContent = state.speedKmh;
  el.rpmFill.style.width = `${Math.min(100, (state.speedKmh / 120) * 100)}%`;
  el.activeModeLabel.textContent =
    state.activeMode === 'walk'
      ? '🚶 WALK'
      : state.activeMode === 'bike'
      ? '🏍️ BIKE'
      : '🏎️ CAR';
  el.headingVal.textContent = `${compassDir(state.heading)} ${Math.round(state.heading)}°`;
  el.tripDistance.textContent = `${state.tripDistanceKm.toFixed(2)} km`;
  el.maxSpeed.textContent = `${state.maxSpeedKmh} km/h`;

  // Update Turn-by-Turn Navigation Progress
  updateNavigationProgress(newPos);

  // Dynamic Speed-Adaptive GTA Camera
  if (state.followCamera && state.map) {
    const dynamicZoom =
      state.speedKmh > 60 ? 15.8 : state.speedKmh > 25 ? 16.5 : 17.3;
    const dynamicPitch = state.is3D ? (state.speedKmh > 30 ? 68 : 60) : 0;

    state.map.easeTo({
      center: newPos,
      bearing: state.heading,
      pitch: dynamicPitch,
      zoom: dynamicZoom,
      duration: 550,
      essential: true,
    });
  }
}

// Live Browser / Android WebView GPS Tracking
function startLiveGPS() {
  if (!('geolocation' in navigator)) {
    el.gpsStatus.textContent = 'GPS unavailable — Tap Road Demo';
    return;
  }

  el.gpsStatus.textContent = 'Acquiring GPS satellite...';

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
    () => {
      el.gpsDot.className = 'status-dot';
      el.gpsStatus.textContent = 'GPS off — Use Road Demo';
    },
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 12000 }
  );
}

// Ambient 3D Live Traffic (Cars, Bikes, Vans moving around user)
function initAmbientTraffic() {
  clearAmbientTraffic();
  if (!state.ambientTrafficEnabled) return;

  const TYPES = ['car', 'car', 'bike', 'bike', 'van'];
  const COUNT = 18;

  for (let i = 0; i < COUNT; i++) {
    const type = TYPES[i % TYPES.length];
    const node = document.createElement('div');
    node.className = `traffic-vehicle ${type}`;

    const angle = Math.random() * Math.PI * 2;
    const dist = 0.0008 + Math.random() * 0.0045;
    const lng = state.currentPos[0] + Math.cos(angle) * dist;
    const lat = state.currentPos[1] + Math.sin(angle) * dist;

    const marker = new maplibregl.Marker({
      element: node,
      rotationAlignment: 'map',
    })
      .setLngLat([lng, lat])
      .addTo(state.map);

    const bearing = Math.floor(Math.random() * 4) * 90 + (Math.random() * 14 - 7);
    marker.setRotation(bearing);

    state.trafficVehicles.push({
      marker,
      lng,
      lat,
      bearing,
      speed:
        type === 'bike'
          ? 0.000024 + Math.random() * 0.000022
          : 0.000015 + Math.random() * 0.000018,
    });
  }

  el.trafficCount.textContent = `${COUNT} LIVE`;
  animateTraffic();
}

function animateTraffic() {
  if (!state.ambientTrafficEnabled) return;

  for (const v of state.trafficVehicles) {
    const rad = (v.bearing * Math.PI) / 180;
    v.lng += Math.sin(rad) * v.speed;
    v.lat += Math.cos(rad) * v.speed;

    const dLng = v.lng - state.currentPos[0];
    const dLat = v.lat - state.currentPos[1];
    if (Math.hypot(dLng, dLat) > 0.0065) {
      const a = Math.random() * Math.PI * 2;
      v.lng = state.currentPos[0] + Math.cos(a) * 0.0042;
      v.lat = state.currentPos[1] + Math.sin(a) * 0.0042;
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

// Waypoint & Turn-by-Turn OSRM Routing
async function setWaypoint(destLngLat, silent = false) {
  if (state.waypointMarker) state.waypointMarker.remove();
  state.waypointMarker = new maplibregl.Marker({ color: '#ff2e93' })
    .setLngLat(destLngLat)
    .addTo(state.map);

  const [startLng, startLat] = state.currentPos;
  const [endLng, endLat] = destLngLat;
  const url = `https://router.project-osrm.org/route/v1/driving/${startLng},${startLat};${endLng},${endLat}?overview=full&geometries=geojson&steps=true`;

  try {
    const res = await fetch(url);
    const data = await res.json();
    if (!data.routes || !data.routes.length) throw new Error('No route');

    const route = data.routes[0];
    state.routeCoords = route.geometry.coordinates;
    state.routeSteps = route.legs[0]?.steps || [];
    state.currentStepIndex = 0;
    state.lastSpokenStep = -1;

    state.map.getSource('route')?.setData({
      type: 'Feature',
      geometry: route.geometry,
    });

    const distKm = (route.distance / 1000).toFixed(1);
    const etaMin = Math.max(1, Math.round(route.duration / 60));
    el.routeDistance.textContent = `${distKm} km`;
    el.routeEta.textContent = `${etaMin} min`;
    el.navBanner.classList.remove('hidden');

    updateNavigationProgress(state.currentPos);
    playSfx('waypoint');

    if (!silent) {
      showToast(`📍 Route ready: ${distKm} km (${etaMin} min)`);
      speak(`Waypoint set. ${distKm} kilometers, estimated time ${etaMin} minutes.`);
    }
    return true;
  } catch {
    showToast('Unable to calculate road route.');
    return false;
  }
}

function formatInstruction(step) {
  if (!step || !step.maneuver) return { icon: '⬆️', text: 'Continue straight' };
  const mod = step.maneuver.modifier || '';
  const type = step.maneuver.type || '';
  const road = step.name ? ` onto ${step.name}` : '';

  if (type === 'arrive') return { icon: '🏁', text: 'You have arrived at destination' };
  if (mod.includes('left')) return { icon: '↰', text: `Turn left${road}` };
  if (mod.includes('right')) return { icon: '↱', text: `Turn right${road}` };
  if (type === 'roundabout') return { icon: '🔄', text: `Enter roundabout${road}` };
  return { icon: '⬆️', text: `Continue straight${road}` };
}

function updateNavigationProgress(pos) {
  if (!state.routeSteps.length) return;
  const step = state.routeSteps[state.currentStepIndex];
  if (!step) return;

  const target = step.maneuver.location;
  const distMeters = Math.round(haversineKm(pos[1], pos[0], target[1], target[0]) * 1000);

  const info = formatInstruction(step);
  el.navTurnIcon.textContent = info.icon;
  el.navInstruction.textContent = info.text;
  el.navStepDist.textContent =
    distMeters >= 1000 ? `${(distMeters / 1000).toFixed(1)} km` : `${distMeters} m`;

  if (distMeters < 45 && state.currentStepIndex < state.routeSteps.length - 1) {
    state.currentStepIndex++;
    const nextInfo = formatInstruction(state.routeSteps[state.currentStepIndex]);
    if (state.lastSpokenStep !== state.currentStepIndex) {
      state.lastSpokenStep = state.currentStepIndex;
      playSfx('alert');
      speak(nextInfo.text);
    }
  }
}

function clearRoute() {
  if (state.waypointMarker) {
    state.waypointMarker.remove();
    state.waypointMarker = null;
  }
  state.routeCoords = [];
  state.routeSteps = [];
  state.map.getSource('route')?.setData({ type: 'FeatureCollection', features: [] });
  el.navBanner.classList.add('hidden');
  playSfx('click');
}

// Real-Road Demo Ride (rides along actual OSRM streets!)
async function toggleDemoRide() {
  if (state.demoRunning) {
    stopDemoRide();
    return;
  }

  if (state.routeCoords.length < 3) {
    showToast('🗺️ Generating live road route for Demo Ride...');
    const dest = [state.currentPos[0] + 0.016, state.currentPos[1] + 0.012];
    const ok = await setWaypoint(dest, true);
    if (!ok) return;
  }

  state.demoRunning = true;
  state.demoRouteIndex = 0;
  state.followCamera = true;
  el.btnFollow.classList.add('active');
  el.btnDemo.classList.add('demo-on');
  el.demoLabel.textContent = 'Stop Demo';
  el.gpsDot.className = 'status-dot demo';
  el.gpsStatus.textContent = 'Live Road Demo Active';
  playSfx('waypoint');
  speak('Starting live road demo.');
  showToast('🏍️ Riding live on real roads!');

  state.demoTimer = setInterval(() => {
    if (state.demoRouteIndex >= state.routeCoords.length) {
      speak('Destination reached.');
      showToast('🏁 Demo Ride finished!');
      stopDemoRide();
      return;
    }

    const pt = state.routeCoords[state.demoRouteIndex];
    const targetSpeedMs =
      state.selectedMode === 'walk' ? 1.8 : state.selectedMode === 'car' ? 21 : 13.5;

    updatePlayerPosition(pt[0], pt[1], targetSpeedMs, null);
    state.demoRouteIndex++;
  }, 420);
}

function stopDemoRide() {
  state.demoRunning = false;
  clearInterval(state.demoTimer);
  el.btnDemo.classList.remove('demo-on');
  el.demoLabel.textContent = 'Road Demo';
  el.gpsDot.className = state.gpsLocked ? 'status-dot live' : 'status-dot';
  el.gpsStatus.textContent = state.gpsLocked ? 'GPS Live' : 'Demo Stopped';
  state.speedKmh = 0;
  el.speedValue.textContent = '0';
  el.rpmFill.style.width = '0%';
}

// Search Places via Nominatim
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
    showToast('Search failed. Check internet.');
  }
}

// One-Tap Live Location Sharing
async function shareLiveLocation() {
  playSfx('click');
  const [lng, lat] = state.currentPos;
  const mapsUrl = `https://maps.google.com/?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
  const text = `📍 My Live Location (Live Travel VI) — Speed: ${state.speedKmh} km/h (${state.activeMode.toUpperCase()}): ${mapsUrl}`;

  if (navigator.share) {
    try {
      await navigator.share({ title: 'Live Travel VI Location', text, url: mapsUrl });
      return;
    } catch {}
  }
  try {
    await navigator.clipboard.writeText(text);
    showToast('📡 Live location link copied to clipboard!');
  } catch {
    showToast(`Location: ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
  }
}

// Math Helpers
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
    playSfx('click');
    document.querySelectorAll('.mode-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.selectedMode = btn.dataset.mode;
    updatePlayerPosition(state.currentPos[0], state.currentPos[1], state.speedKmh / 3.6, state.heading);
  });
});

el.btnDemo.addEventListener('click', toggleDemoRide);

el.btnTrail.addEventListener('click', () => {
  playSfx('click');
  state.showTrail = !state.showTrail;
  el.btnTrail.classList.toggle('active', state.showTrail);
  refreshTrailOnMap();
  showToast(state.showTrail ? '✨ Neon Trail ON' : 'Neon Trail OFF');
});

el.btnFollow.addEventListener('click', () => {
  playSfx('click');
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
  playSfx('click');
  state.is3D = !state.is3D;
  el.btn3D.classList.toggle('active', state.is3D);
  state.map.easeTo({ pitch: state.is3D ? 64 : 0, duration: 500 });
});

el.btnVoice.addEventListener('click', () => {
  playSfx('click');
  state.voiceEnabled = !state.voiceEnabled;
  el.btnVoice.classList.toggle('active', state.voiceEnabled);
  el.btnVoice.textContent = state.voiceEnabled ? '🔊' : '🔇';
  showToast(state.voiceEnabled ? '🔊 Voice Navigation ON' : '🔇 Voice Navigation Muted');
});

el.btnShare.addEventListener('click', shareLiveLocation);

el.btnTheme.addEventListener('click', () => {
  playSfx('click');
  state.theme = state.theme === 'vice' ? 'day' : 'vice';
  el.btnTheme.textContent = state.theme === 'vice' ? '🌃' : '☀️';
  state.map.setStyle(THEMES[state.theme]);
  showToast(state.theme === 'vice' ? '🌃 Vice Night Neon' : '☀️ Daylight 3D');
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
  playSfx('click');
  el.toggleAmbient.checked = state.ambientTrafficEnabled;
  el.toggle3DBuildings.checked = state.buildings3DEnabled;
  el.toggleSfx.checked = state.sfxEnabled;
  el.toggleWakeLock.checked = state.wakeLockEnabled;
  el.tomtomKeyInput.value = state.tomtomKey;
  el.settingsModal.classList.remove('hidden');
});

el.btnCloseSettings.addEventListener('click', () => el.settingsModal.classList.add('hidden'));

el.btnSaveSettings.addEventListener('click', () => {
  state.ambientTrafficEnabled = el.toggleAmbient.checked;
  state.buildings3DEnabled = el.toggle3DBuildings.checked;
  state.sfxEnabled = el.toggleSfx.checked;
  state.wakeLockEnabled = el.toggleWakeLock.checked;
  state.tomtomKey = el.tomtomKeyInput.value.trim();
  localStorage.setItem('lt_tomtom_key', state.tomtomKey);

  if (state.ambientTrafficEnabled) initAmbientTraffic();
  else {
    clearAmbientTraffic();
    el.trafficCount.textContent = state.tomtomKey ? 'TOMTOM' : 'OFF';
  }
  if (state.wakeLockEnabled) requestWakeLock();

  state.map.setStyle(THEMES[state.theme]);
  el.settingsModal.classList.add('hidden');
  playSfx('waypoint');
  showToast('Settings applied!');
});

el.btnResetTrip.addEventListener('click', () => {
  state.tripDistanceKm = 0;
  state.maxSpeedKmh = 0;
  state.tripStartTime = Date.now();
  state.trailCoords = [state.currentPos];
  el.tripDistance.textContent = '0.00 km';
  el.maxSpeed.textContent = '0 km/h';
  el.tripTimer.textContent = '00:00';
  refreshTrailOnMap();
  showToast('Trip stats & trail reset.');
});

// Register PWA Service Worker (Web)
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

// Boot App
initMap();
