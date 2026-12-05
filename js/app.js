/*
 * Live Travel 3D (v3.0 Pro)
 * - Real 3D WebGL Vehicle Models (Three.js custom layer inside MapLibre depth buffer)
 * - Road-Snapped 3D Live Traffic extracted directly from live vector road tiles (zero off-road cars)
 * - Atmospheric 3D Sky & Horizon Fog + 3D Extruded Buildings + Satellite Hybrid mode
 * - Real-Time GPS + Smooth 60fps Interpolation + OSRM Turn-by-Turn Voice Navigation
 */

const DEFAULT_POS = [67.065, 24.926]; // Karachi fallback until live GPS locks

const MAP_STYLES = {
  night: 'https://tiles.openfreemap.org/styles/dark',
  day: 'https://tiles.openfreemap.org/styles/liberty',
  satellite: {
    version: 8,
    sources: {
      'esri-sat': {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        attribution: 'Esri World Imagery',
      },
      'openmaptiles-labels': {
        type: 'vector',
        url: 'https://tiles.openfreemap.org/planet',
      },
    },
    layers: [
      { id: 'satellite-base', type: 'raster', source: 'esri-sat' },
      {
        id: 'sat-roads',
        type: 'line',
        source: 'openmaptiles-labels',
        'source-layer': 'transportation',
        paint: {
          'line-color': 'rgba(255, 255, 255, 0.28)',
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1, 17, 4],
        },
      },
    ],
  },
};

const state = {
  map: null,
  styleKey: 'night',
  pos: [...DEFAULT_POS],
  renderPos: [...DEFAULT_POS],
  lastGpsPos: null,
  heading: 0,
  renderHeading: 0,
  speedKmh: 0,
  maxSpeedKmh: 0,
  tripKm: 0,
  selectedMode: 'auto', // auto | walk | bike | car
  activeMode: 'bike',
  followCamera: true,
  is3D: true,
  voiceEnabled: true,
  trafficEnabled: true,
  buildingsEnabled: true,
  trailEnabled: true,
  wakeLockEnabled: true,
  wakeLock: null,
  tomtomKey: localStorage.getItem('lt3_tomtom_key') || '',
  gpsLocked: false,

  // Trail & Navigation
  trailCoords: [],
  routeCoords: [],
  routeSteps: [],
  stepIdx: 0,
  lastSpokenStep: -1,
  waypointMarker: null,

  // Live Road-Snapped 3D Traffic
  roadPaths: [], // array of { coords: [[lng,lat],...], name: string }
  trafficAgents: [], // { path, segIdx, t, speedMps, type, color, lng, lat, heading, mesh }
  lastRoadScan: 0,

  // Real-Road Demo Simulation
  demoRunning: false,
  demoIdx: 0,
  demoT: 0,

  // Three.js 3D Scene
  three: {
    scene: null,
    camera: null,
    renderer: null,
    playerGroup: null,
    playerModels: {},
    trafficGroup: null,
    lastFrameTime: performance.now(),
  },
};

// DOM References
const el = {
  gpsIndicator: document.getElementById('gps-indicator'),
  gpsBadge: document.getElementById('gps-badge'),
  currentRoad: document.getElementById('current-road'),
  searchInput: document.getElementById('search-input'),
  btnSearch: document.getElementById('btn-search'),
  searchResults: document.getElementById('search-results'),
  btnVoice: document.getElementById('btn-voice'),
  btnLayers: document.getElementById('btn-layers'),
  layerPopover: document.getElementById('layer-popover'),
  btnShare: document.getElementById('btn-share'),
  btnSettings: document.getElementById('btn-settings'),
  navCard: document.getElementById('nav-card'),
  navIcon: document.getElementById('nav-icon'),
  navInstruction: document.getElementById('nav-instruction'),
  navStepDist: document.getElementById('nav-step-dist'),
  navTotalDist: document.getElementById('nav-total-dist'),
  navEta: document.getElementById('nav-eta'),
  btnClearRoute: document.getElementById('btn-clear-route'),
  btnCompass: document.getElementById('btn-compass'),
  compassNeedle: document.getElementById('compass-needle'),
  btnRecenter: document.getElementById('btn-recenter'),
  btnTilt: document.getElementById('btn-tilt'),
  tiltLabel: document.getElementById('tilt-label'),
  btnTraffic: document.getElementById('btn-traffic'),
  btnDemo: document.getElementById('btn-demo'),
  demoIcon: document.getElementById('demo-icon'),
  speedValue: document.getElementById('speed-value'),
  speedBar: document.getElementById('speed-bar'),
  activeModeVal: document.getElementById('active-mode-val'),
  tripDistVal: document.getElementById('trip-dist-val'),
  trafficVal: document.getElementById('traffic-val'),
  maxSpeedVal: document.getElementById('max-speed-val'),
  settingsModal: document.getElementById('settings-modal'),
  btnCloseSettings: document.getElementById('btn-close-settings'),
  btnSaveSettings: document.getElementById('btn-save-settings'),
  btnResetTrip: document.getElementById('btn-reset-trip'),
  optTraffic: document.getElementById('opt-traffic'),
  optBuildings: document.getElementById('opt-buildings'),
  optTrail: document.getElementById('opt-trail'),
  optWakeLock: document.getElementById('opt-wakelock'),
  optTomtom: document.getElementById('opt-tomtom'),
  toast: document.getElementById('toast'),
};

function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.toast.classList.add('hidden'), 3000);
}

function speak(text) {
  if (!state.voiceEnabled || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1.04;
    u.lang = 'en-US';
    window.speechSynthesis.speak(u);
  } catch {}
}

// ============================================================
// 1. PROCEDURAL 3D VEHICLE BUILDERS (THREE.JS)
// Coordinate convention: Front faces -Y (North), Right is +X, Up is +Z
// ============================================================

function createCarMesh(bodyColor = 0x3b82f6, isPlayer = false) {
  const group = new THREE.Group();

  // Soft Ground Shadow
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(2.6, 5.2),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.42, depthWrite: false })
  );
  shadow.position.z = 0.04;
  group.add(shadow);

  // Chassis
  const bodyMat = new THREE.MeshStandardMaterial({
    color: bodyColor,
    metalness: 0.65,
    roughness: 0.25,
  });
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.0, 4.5, 0.72), bodyMat);
  chassis.position.z = 0.58;
  group.add(chassis);

  // Cabin / Glass Roof
  const cabinMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    metalness: 0.9,
    roughness: 0.1,
  });
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.72, 2.25, 0.62), cabinMat);
  cabin.position.set(0, 0.2, 1.18);
  group.add(cabin);

  // Headlights (Front = -Y)
  const headMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe });
  [-0.65, 0.65].forEach((x) => {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.14, 0.22), headMat);
    hl.position.set(x, -2.26, 0.62);
    group.add(hl);
  });

  // Tail Lights (Rear = +Y)
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xff2244 });
  const tailBar = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.12, 0.18), tailMat);
  tailBar.position.set(0, 2.26, 0.68);
  group.add(tailBar);

  // Player Headlight Cone on Road
  if (isPlayer) {
    const cone = new THREE.Mesh(
      new THREE.PlaneGeometry(5.4, 14),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
      })
    );
    cone.position.set(0, -9.2, 0.08);
    group.add(cone);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(2.8, 3.25, 32),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    ring.position.z = 0.06;
    group.add(ring);
  }

  return group;
}

function createBikeMesh(bodyColor = 0x06b6d4, isPlayer = false) {
  const group = new THREE.Group();

  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1.4, 3.0),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.4, depthWrite: false })
  );
  shadow.position.z = 0.04;
  group.add(shadow);

  // Wheels
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.8 });
  const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.28, 12);
  wheelGeo.rotateZ(Math.PI / 2);
  [-0.85, 0.85].forEach((y) => {
    const w = new THREE.Mesh(wheelGeo, wheelMat);
    w.position.set(0, y, 0.42);
    group.add(w);
  });

  // Sport Bike Fairing
  const fairing = new THREE.Mesh(
    new THREE.BoxGeometry(0.68, 2.1, 0.65),
    new THREE.MeshStandardMaterial({ color: bodyColor, metalness: 0.7, roughness: 0.25 })
  );
  fairing.position.set(0, -0.05, 0.82);
  group.add(fairing);

  // Rider Torso & Helmet
  const rider = new THREE.Mesh(
    new THREE.BoxGeometry(0.62, 0.65, 0.78),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 })
  );
  rider.position.set(0, 0.2, 1.45);
  group.add(rider);

  const helmet = new THREE.Mesh(
    new THREE.SphereGeometry(0.28, 12, 12),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, metalness: 0.5, roughness: 0.2 })
  );
  helmet.position.set(0, 0.1, 2.02);
  group.add(helmet);

  // Headlight & Tail
  const hl = new THREE.Mesh(
    new THREE.BoxGeometry(0.32, 0.14, 0.22),
    new THREE.MeshBasicMaterial({ color: 0xe0f2fe })
  );
  hl.position.set(0, -1.14, 0.92);
  group.add(hl);

  const tl = new THREE.Mesh(
    new THREE.BoxGeometry(0.34, 0.12, 0.16),
    new THREE.MeshBasicMaterial({ color: 0xff2244 })
  );
  tl.position.set(0, 1.04, 0.95);
  group.add(tl);

  if (isPlayer) {
    const cone = new THREE.Mesh(
      new THREE.PlaneGeometry(3.8, 11),
      new THREE.MeshBasicMaterial({
        color: 0x06b6d4,
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
      })
    );
    cone.position.set(0, -6.8, 0.08);
    group.add(cone);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(2.0, 2.4, 32),
      new THREE.MeshBasicMaterial({
        color: 0x06b6d4,
        transparent: true,
        opacity: 0.75,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    ring.position.z = 0.06;
    group.add(ring);
  }

  return group;
}

function createWalkerMesh() {
  const group = new THREE.Group();

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(1.4, 1.85, 32),
    new THREE.MeshBasicMaterial({
      color: 0x10b981,
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  ring.position.z = 0.06;
  group.add(ring);

  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.45, 0.55, 1.5, 14),
    new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.4 })
  );
  body.rotation.x = Math.PI / 2;
  body.position.z = 0.85;
  group.add(body);

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.38, 14, 14),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3 })
  );
  head.position.z = 1.9;
  group.add(head);

  // Direction Chevron
  const arrow = new THREE.Mesh(
    new THREE.ConeGeometry(0.55, 1.2, 3),
    new THREE.MeshBasicMaterial({ color: 0x10b981 })
  );
  arrow.rotation.x = Math.PI;
  arrow.position.set(0, -2.2, 0.25);
  group.add(arrow);

  return group;
}

// ============================================================
// 2. THREE.JS CUSTOM 3D LAYER INSIDE MAPLIBRE DEPTH BUFFER
// ============================================================

function createThreeDLayer() {
  return {
    id: 'three-3d-vehicles',
    type: 'custom',
    renderingMode: '3d',

    onAdd(map, gl) {
      const t = state.three;
      t.camera = new THREE.Camera();
      t.scene = new THREE.Scene();

      // Dual-angle realistic sunlight + ambient fill
      const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 1.35);
      t.scene.add(hemi);

      const dir1 = new THREE.DirectionalLight(0xffffff, 1.4);
      dir1.position.set(40, -60, 120);
      t.scene.add(dir1);

      const dir2 = new THREE.DirectionalLight(0x93c5fd, 0.7);
      dir2.position.set(-50, 70, 80);
      t.scene.add(dir2);

      // Player 3D Models
      t.playerGroup = new THREE.Group();
      t.playerModels = {
        walk: createWalkerMesh(),
        bike: createBikeMesh(0x06b6d4, true),
        car: createCarMesh(0x3b82f6, true),
      };
      Object.values(t.playerModels).forEach((m) => t.playerGroup.add(m));
      t.scene.add(t.playerGroup);

      // Traffic Group
      t.trafficGroup = new THREE.Group();
      t.scene.add(t.trafficGroup);

      // Re-attach existing traffic meshes if style switched
      state.trafficAgents.forEach((a) => {
        if (a.mesh) t.trafficGroup.add(a.mesh);
      });

      t.renderer = new THREE.WebGLRenderer({
        canvas: map.getCanvas(),
        context: gl,
        antialias: true,
      });
      t.renderer.autoClear = false;
    },

    render(gl, matrix) {
      const t = state.three;
      if (!t.renderer || !t.scene) return;

      const now = performance.now();
      const dt = Math.min(0.1, (now - t.lastFrameTime) / 1000);
      t.lastFrameTime = now;

      // Advance live simulation & road-snapped 3D traffic at 60fps
      stepDemoSimulation(dt);
      stepRoadTraffic(dt);
      smoothPlayerInterpolation(dt);

      // Local floating-point origin at current map center (zero jitter)
      const center = state.map.getCenter();
      const origin = maplibregl.MercatorCoordinate.fromLngLat([center.lng, center.lat], 0);
      const scale = origin.meterInMercatorCoordinateUnits();

      // Dynamic visual scale so 3D vehicles remain crisp at wider zooms
      const zoom = state.map.getZoom();
      const zoomBoost = zoom < 16.5 ? Math.pow(1.45, 16.5 - zoom) : 1.0;

      // Position Player 3D Model
      const pMc = maplibregl.MercatorCoordinate.fromLngLat(state.renderPos, 0);
      t.playerGroup.position.set(
        (pMc.x - origin.x) / scale,
        (pMc.y - origin.y) / scale,
        0
      );
      t.playerGroup.rotation.z = (state.renderHeading * Math.PI) / 180;
      t.playerGroup.scale.setScalar(1.35 * zoomBoost);

      t.playerModels.walk.visible = state.activeMode === 'walk';
      t.playerModels.bike.visible = state.activeMode === 'bike';
      t.playerModels.car.visible = state.activeMode === 'car';

      // Position Road-Snapped Traffic Vehicles
      t.trafficGroup.visible = state.trafficEnabled;
      if (state.trafficEnabled) {
        for (const a of state.trafficAgents) {
          const aMc = maplibregl.MercatorCoordinate.fromLngLat([a.lng, a.lat], 0);
          a.mesh.position.set(
            (aMc.x - origin.x) / scale,
            (aMc.y - origin.y) / scale,
            0
          );
          a.mesh.rotation.z = (a.heading * Math.PI) / 180;
          a.mesh.scale.setScalar(1.15 * zoomBoost);
        }
      }

      // Compose camera projection matrix from MapLibre matrix * localOriginMatrix
      const m = new THREE.Matrix4().fromArray(
        Array.isArray(matrix) ? matrix : matrix.defaultProjectionData.mainMatrix
      );
      const l = new THREE.Matrix4()
        .makeTranslation(origin.x, origin.y, origin.z)
        .scale(new THREE.Vector3(scale, scale, scale));

      t.camera.projectionMatrix = m.multiply(l);
      t.renderer.resetState();
      t.renderer.render(t.scene, t.camera);

      // Keep 60fps loop active
      state.map.triggerRepaint();
    },
  };
}

// ============================================================
// 3. REAL ROAD-SNAPPED LIVE TRAFFIC ENGINE (ZERO OFF-ROAD CARS)
// Extracts actual OSM road geometries directly from MapLibre tiles
// ============================================================

function extractVisibleRoads() {
  if (!state.map || !state.map.isStyleLoaded()) return [];
  const styleLayers = state.map.getStyle().layers || [];
  const roadLayerIds = styleLayers
    .filter(
      (l) =>
        l.type === 'line' &&
        (l['source-layer'] === 'transportation' || l.id.includes('road') || l.id.includes('highway'))
    )
    .map((l) => l.id);

  if (!roadLayerIds.length) return [];

  const features = state.map.queryRenderedFeatures({ layers: roadLayerIds });
  const paths = [];
  const seen = new Set();

  for (const f of features) {
    const cls = f.properties?.class || '';
    if (['rail', 'transit', 'ferry', 'path', 'footway', 'track'].includes(cls)) continue;

    const geom = f.geometry;
    if (!geom) continue;
    const lines =
      geom.type === 'LineString'
        ? [geom.coordinates]
        : geom.type === 'MultiLineString'
        ? geom.coordinates
        : [];

    for (const coords of lines) {
      if (!coords || coords.length < 2) continue;
      const key = `${coords[0][0].toFixed(4)},${coords[0][1].toFixed(4)}-${coords.length}`;
      if (seen.has(key)) continue;
      seen.add(key);

      // Ensure road segment has meaningful length (> 35m)
      const lenM = pathLengthMeters(coords);
      if (lenM > 35) {
        paths.push({
          coords,
          name: f.properties?.name || formatRoadClass(cls),
        });
      }
    }
    if (paths.length >= 60) break;
  }

  return paths;
}

function formatRoadClass(cls) {
  if (!cls) return 'City Street';
  return cls.charAt(0).toUpperCase() + cls.slice(1) + ' Road';
}

function syncRoadTraffic(force = false) {
  if (!state.trafficEnabled) {
    el.trafficVal.textContent = 'OFF';
    return;
  }
  const now = performance.now();
  if (!force && now - state.lastRoadScan < 4000) return;
  state.lastRoadScan = now;

  const roads = extractVisibleRoads();
  if (!roads.length) return;
  state.roadPaths = roads;

  // Update nearest street name from live vector roads
  updateNearestRoadName(roads);

  const TARGET_VEHICLES = 22;
  const COLORS = [0xe2e8f0, 0x94a3b8, 0xf59e0b, 0xef4444, 0x10b981, 0x6366f1, 0x38bdf8];

  while (state.trafficAgents.length < TARGET_VEHICLES && state.three.trafficGroup) {
    const path = roads[Math.floor(Math.random() * roads.length)];
    const isBike = Math.random() < 0.32;
    const color = COLORS[Math.floor(Math.random() * COLORS.length)];
    const mesh = isBike ? createBikeMesh(color, false) : createCarMesh(color, false);
    state.three.trafficGroup.add(mesh);

    const reverse = Math.random() < 0.5;
    const coords = reverse ? [...path.coords].reverse() : path.coords;

    state.trafficAgents.push({
      coords,
      segIdx: 0,
      t: Math.random(),
      speedMps: isBike ? 9 + Math.random() * 6 : 7 + Math.random() * 7, // 25-54 km/h
      lng: coords[0][0],
      lat: coords[0][1],
      heading: 0,
      mesh,
    });
  }

  el.trafficVal.textContent = `${state.trafficAgents.length} ON ROAD`;
}

function stepRoadTraffic(dt) {
  if (!state.trafficEnabled || !state.trafficAgents.length) return;

  for (const a of state.trafficAgents) {
    const p1 = a.coords[a.segIdx];
    const p2 = a.coords[a.segIdx + 1];
    if (!p1 || !p2) {
      respawnTrafficAgent(a);
      continue;
    }

    const segDistM = Math.max(1, haversineMeters(p1[1], p1[0], p2[1], p2[0]));
    a.t += (a.speedMps * dt) / segDistM;

    if (a.t >= 1) {
      a.segIdx++;
      a.t = 0;
      if (a.segIdx >= a.coords.length - 1) {
        respawnTrafficAgent(a);
        continue;
      }
    }

    const c1 = a.coords[a.segIdx];
    const c2 = a.coords[a.segIdx + 1];
    if (!c1 || !c2) continue;

    a.lng = c1[0] + (c2[0] - c1[0]) * a.t;
    a.lat = c1[1] + (c2[1] - c1[1]) * a.t;
    a.heading = computeBearing(c1[1], c1[0], c2[1], c2[0]);
  }
}

function respawnTrafficAgent(agent) {
  if (!state.roadPaths.length) return;
  const path = state.roadPaths[Math.floor(Math.random() * state.roadPaths.length)];
  const reverse = Math.random() < 0.5;
  agent.coords = reverse ? [...path.coords].reverse() : path.coords;
  agent.segIdx = 0;
  agent.t = 0;
  agent.lng = agent.coords[0][0];
  agent.lat = agent.coords[0][1];
}

function updateNearestRoadName(roads) {
  let bestName = null;
  let bestDist = Infinity;
  const [pLng, pLat] = state.pos;

  for (const r of roads) {
    if (!r.name || r.name === 'City Street') continue;
    const mid = r.coords[Math.floor(r.coords.length / 2)];
    const d = haversineMeters(pLat, pLng, mid[1], mid[0]);
    if (d < bestDist) {
      bestDist = d;
      bestName = r.name;
    }
  }
  if (bestName && bestDist < 220) {
    el.currentRoad.textContent = bestName;
  }
}

// ============================================================
// 4. MAP INITIALIZATION, SKY/FOG, 3D BUILDINGS & LAYERS
// ============================================================

function initMap() {
  state.map = new maplibregl.Map({
    container: 'map',
    style: MAP_STYLES[state.styleKey],
    center: state.pos,
    zoom: 17.2,
    pitch: 62,
    bearing: 0,
    antialias: true,
    maxPitch: 75,
  });

  state.map.on('style.load', () => {
    applyAtmosphericSky();
    setup3DBuildings();
    setupTrailLayers();
    setupRouteLayers();
    setupTomTomTrafficOverlay();

    if (!state.map.getLayer('three-3d-vehicles')) {
      state.map.addLayer(createThreeDLayer());
    }

    refreshTrailData();
    if (state.routeCoords.length > 1) {
      state.map.getSource('route')?.setData({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: state.routeCoords },
      });
    }
  });

  state.map.on('idle', () => syncRoadTraffic(false));
  state.map.on('moveend', () => syncRoadTraffic(false));

  state.map.on('rotate', () => {
    el.compassNeedle.style.transform = `rotate(${-state.map.getBearing()}deg)`;
  });

  state.map.on('dragstart', () => {
    if (state.followCamera) {
      state.followCamera = false;
      el.btnRecenter.classList.remove('active');
    }
  });

  state.map.on('click', (e) => {
    el.layerPopover.classList.add('hidden');
    el.searchResults.classList.add('hidden');
    setWaypoint([e.lngLat.lng, e.lngLat.lat]);
  });

  startLiveGPS();
  requestWakeLock();
}

function applyAtmosphericSky() {
  if (typeof state.map.setSky !== 'function') return;
  try {
    if (state.styleKey === 'night') {
      state.map.setSky({
        'sky-color': '#060913',
        'sky-horizon-blend': 0.45,
        'horizon-color': '#172554',
        'horizon-fog-blend': 0.85,
        'fog-color': '#0b1120',
        'fog-ground-blend': 0.9,
      });
    } else {
      state.map.setSky({
        'sky-color': '#38bdf8',
        'sky-horizon-blend': 0.5,
        'horizon-color': '#e0f2fe',
        'horizon-fog-blend': 0.8,
        'fog-color': '#cbd5e1',
        'fog-ground-blend': 0.88,
      });
    }
  } catch {}
}

function setup3DBuildings() {
  if (!state.buildingsEnabled) return;
  const style = state.map.getStyle();
  const vectorSource = Object.keys(style.sources || {}).find(
    (k) => style.sources[k].type === 'vector'
  );
  if (!vectorSource) return;

  const labelLayer = (style.layers || []).find(
    (l) => l.type === 'symbol' && l.layout && l.layout['text-field']
  )?.id;

  if (state.map.getLayer('3d-buildings')) state.map.removeLayer('3d-buildings');

  const colorExpr =
    state.styleKey === 'night'
      ? [
          'interpolate',
          ['linear'],
          ['coalesce', ['get', 'render_height'], 12],
          0, '#111827',
          25, '#1e293b',
          60, '#334155',
          120, '#3b82f6',
        ]
      : [
          'interpolate',
          ['linear'],
          ['coalesce', ['get', 'render_height'], 12],
          0, '#e2e8f0',
          40, '#cbd5e1',
          100, '#94a3b8',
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
          'fill-extrusion-color': colorExpr,
          'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 12],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-opacity': state.styleKey === 'satellite' ? 0.55 : 0.86,
        },
      },
      labelLayer
    );
  } catch {}
}

function setupTrailLayers() {
  if (!state.map.getSource('trail')) {
    state.map.addSource('trail', {
      type: 'geojson',
      data: { type: 'Feature', geometry: { type: 'LineString', coordinates: [] } },
    });
  }
  if (!state.map.getLayer('trail-line')) {
    state.map.addLayer({
      id: 'trail-line',
      type: 'line',
      source: 'trail',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': '#10b981',
        'line-width': 4,
        'line-opacity': 0.85,
      },
    });
  }
}

function refreshTrailData() {
  state.map?.getSource('trail')?.setData({
    type: 'Feature',
    geometry: {
      type: 'LineString',
      coordinates: state.trailEnabled ? state.trailCoords : [],
    },
  });
}

function setupRouteLayers() {
  if (!state.map.getSource('route')) {
    state.map.addSource('route', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
  }
  if (!state.map.getLayer('route-casing')) {
    state.map.addLayer({
      id: 'route-casing',
      type: 'line',
      source: 'route',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#1d4ed8', 'line-width': 11, 'line-opacity': 0.5 },
    });
  }
  if (!state.map.getLayer('route-core')) {
    state.map.addLayer({
      id: 'route-core',
      type: 'line',
      source: 'route',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#38bdf8', 'line-width': 5.5 },
    });
  }
}

function setupTomTomTrafficOverlay() {
  if (!state.tomtomKey) return;
  const url = `https://api.tomtom.com/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png?key=${encodeURIComponent(
    state.tomtomKey
  )}`;
  if (!state.map.getSource('tomtom-flow')) {
    state.map.addSource('tomtom-flow', { type: 'raster', tiles: [url], tileSize: 256 });
  }
  if (!state.map.getLayer('tomtom-flow-layer')) {
    state.map.addLayer({
      id: 'tomtom-flow-layer',
      type: 'raster',
      source: 'tomtom-flow',
      paint: { 'raster-opacity': 0.78 },
    });
  }
}

// ============================================================
// 5. LIVE GPS, 60FPS INTERPOLATION & REAL-ROAD SIMULATION
// ============================================================

function smoothPlayerInterpolation(dt) {
  const alpha = Math.min(1, dt * 8);
  state.renderPos[0] += (state.pos[0] - state.renderPos[0]) * alpha;
  state.renderPos[1] += (state.pos[1] - state.renderPos[1]) * alpha;

  // Shortest angular interpolation for heading
  let diff = ((state.heading - state.renderHeading + 540) % 360) - 180;
  state.renderHeading = (state.renderHeading + diff * Math.min(1, dt * 10) + 360) % 360;

  if (state.followCamera && state.map && (state.demoRunning || state.gpsLocked)) {
    const targetZoom = state.speedKmh > 60 ? 16.2 : state.speedKmh > 20 ? 17.0 : 17.6;
    state.map.jumpTo({
      center: state.renderPos,
      bearing: state.renderHeading,
      pitch: state.is3D ? 64 : 0,
      zoom: state.map.getZoom() + (targetZoom - state.map.getZoom()) * Math.min(1, dt * 2.5),
    });
  }
}

function updateLiveState(lng, lat, speedMs = 0, heading = null) {
  const prev = state.pos;
  const stepM = haversineMeters(prev[1], prev[0], lat, lng);

  if (stepM > 1.5 && stepM < 1500) {
    state.tripKm += stepM / 1000;
    state.trailCoords.push([lng, lat]);
    if (state.trailCoords.length > 500) state.trailCoords.shift();
    refreshTrailData();
  }

  if (heading !== null && !isNaN(heading)) {
    state.heading = heading;
  } else if (stepM > 1.5) {
    state.heading = computeBearing(prev[1], prev[0], lat, lng);
  }

  state.pos = [lng, lat];
  state.speedKmh = Math.max(0, Math.round((speedMs || 0) * 3.6));
  if (state.speedKmh > state.maxSpeedKmh) state.maxSpeedKmh = state.speedKmh;

  if (state.selectedMode === 'auto') {
    if (state.speedKmh < 7) state.activeMode = 'walk';
    else if (state.speedKmh <= 55) state.activeMode = 'bike';
    else state.activeMode = 'car';
  } else {
    state.activeMode = state.selectedMode;
  }

  // Update Cockpit HUD
  el.speedValue.textContent = state.speedKmh;
  el.speedBar.style.width = `${Math.min(100, (state.speedKmh / 120) * 100)}%`;
  el.activeModeVal.textContent = `${state.activeMode.toUpperCase()} 3D`;
  el.tripDistVal.textContent = `${state.tripKm.toFixed(2)} km`;
  el.maxSpeedVal.textContent = `${state.maxSpeedKmh}`;

  updateNavigationStep(state.pos);
}

function startLiveGPS() {
  if (!('geolocation' in navigator)) {
    el.gpsBadge.textContent = 'DEMO ONLY';
    return;
  }
  el.gpsBadge.textContent = 'LOCKING GPS';

  navigator.geolocation.watchPosition(
    (p) => {
      if (state.demoRunning) return;
      state.gpsLocked = true;
      el.gpsIndicator.className = 'live-indicator live';
      el.gpsBadge.className = 'road-badge';
      el.gpsBadge.textContent = `GPS ±${Math.round(p.coords.accuracy)}m`;
      updateLiveState(
        p.coords.longitude,
        p.coords.latitude,
        p.coords.speed || 0,
        p.coords.heading
      );
      syncRoadTraffic(false);
    },
    () => {
      el.gpsIndicator.className = 'live-indicator';
      el.gpsBadge.textContent = 'TAP PLAY FOR DEMO';
      el.currentRoad.textContent = 'GPS disabled — tap Play to drive live';
    },
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 12000 }
  );
}

// ============================================================
// 6. OSRM TURN-BY-TURN NAVIGATION & REAL-ROAD DEMO
// ============================================================

async function setWaypoint(destLngLat, silent = false) {
  if (state.waypointMarker) state.waypointMarker.remove();
  state.waypointMarker = new maplibregl.Marker({ color: '#3b82f6' })
    .setLngLat(destLngLat)
    .addTo(state.map);

  const [sLng, sLat] = state.pos;
  const [eLng, eLat] = destLngLat;
  const url = `https://router.project-osrm.org/route/v1/driving/${sLng},${sLat};${eLng},${eLat}?overview=full&geometries=geojson&steps=true`;

  try {
    const res = await fetch(url);
    const data = await res.json();
    if (!data.routes?.length) throw new Error('No route');

    const route = data.routes[0];
    state.routeCoords = route.geometry.coordinates;
    state.routeSteps = route.legs[0]?.steps || [];
    state.stepIdx = 0;
    state.lastSpokenStep = -1;

    state.map.getSource('route')?.setData({
      type: 'Feature',
      geometry: route.geometry,
    });

    const km = (route.distance / 1000).toFixed(1);
    const min = Math.max(1, Math.round(route.duration / 60));
    el.navTotalDist.textContent = `${km} km`;
    el.navEta.textContent = `${min} min`;
    el.navCard.classList.remove('hidden');

    updateNavigationStep(state.pos);
    if (!silent) {
      showToast(`Route locked: ${km} km (${min} min)`);
      speak(`Route ready. ${km} kilometers, ${min} minutes.`);
    }
    return true;
  } catch {
    showToast('Could not fetch street route.');
    return false;
  }
}

function maneuverSvg(type, mod) {
  if (mod?.includes('left')) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M9 14 4 9l5-5"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>';
  }
  if (mod?.includes('right')) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m15 14 5-5-5-5"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/></svg>';
  }
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>';
}

function updateNavigationStep(pos) {
  if (!state.routeSteps.length) return;
  const step = state.routeSteps[state.stepIdx];
  if (!step) return;

  const target = step.maneuver.location;
  const distM = Math.round(haversineMeters(pos[1], pos[0], target[1], target[0]));
  const mod = step.maneuver.modifier || '';
  const type = step.maneuver.type || '';
  const road = step.name ? ` onto ${step.name}` : '';

  const text =
    type === 'arrive'
      ? 'Arriving at destination'
      : mod.includes('left')
      ? `Turn left${road}`
      : mod.includes('right')
      ? `Turn right${road}`
      : `Continue straight${road}`;

  el.navIcon.innerHTML = maneuverSvg(type, mod);
  el.navInstruction.textContent = text;
  el.navStepDist.textContent = distM >= 1000 ? `${(distM / 1000).toFixed(1)} km` : `${distM} m`;
  if (step.name) el.currentRoad.textContent = step.name;

  if (distM < 40 && state.stepIdx < state.routeSteps.length - 1) {
    state.stepIdx++;
    if (state.lastSpokenStep !== state.stepIdx) {
      state.lastSpokenStep = state.stepIdx;
      const next = state.routeSteps[state.stepIdx];
      const nextRoad = next?.name ? ` onto ${next.name}` : '';
      const nextMod = next?.maneuver?.modifier || '';
      const spoken = nextMod.includes('left')
        ? `Turn left${nextRoad}`
        : nextMod.includes('right')
        ? `Turn right${nextRoad}`
        : `Continue straight${nextRoad}`;
      speak(spoken);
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
  el.navCard.classList.add('hidden');
}

async function toggleDemoRide() {
  if (state.demoRunning) {
    stopDemo();
    return;
  }

  if (state.routeCoords.length < 3) {
    showToast('Building live street route...');
    const dest = [state.pos[0] + 0.018, state.pos[1] + 0.014];
    const ok = await setWaypoint(dest, true);
    if (!ok) return;
  }

  state.demoRunning = true;
  state.demoIdx = 0;
  state.demoT = 0;
  state.followCamera = true;
  el.btnRecenter.classList.add('active');
  el.btnDemo.classList.add('running');
  el.demoIcon.innerHTML = '<rect x="6" y="6" width="12" height="12" rx="2"/>';
  el.gpsIndicator.className = 'live-indicator demo';
  el.gpsBadge.className = 'road-badge demo';
  el.gpsBadge.textContent = 'LIVE SIM';
  speak('Live street simulation started.');
  syncRoadTraffic(true);
}

function stopDemo() {
  state.demoRunning = false;
  el.btnDemo.classList.remove('running');
  el.demoIcon.innerHTML = '<polygon points="6 4 20 12 6 20 6 4"/>';
  el.gpsIndicator.className = state.gpsLocked ? 'live-indicator live' : 'live-indicator';
  el.gpsBadge.className = 'road-badge';
  el.gpsBadge.textContent = state.gpsLocked ? 'GPS LIVE' : 'GPS READY';
  state.speedKmh = 0;
  el.speedValue.textContent = '0';
  el.speedBar.style.width = '0%';
}

function stepDemoSimulation(dt) {
  if (!state.demoRunning || state.routeCoords.length < 2) return;

  const targetSpeedMps =
    state.selectedMode === 'walk' ? 2.2 : state.selectedMode === 'car' ? 18 : 13;

  const p1 = state.routeCoords[state.demoIdx];
  const p2 = state.routeCoords[state.demoIdx + 1];
  if (!p1 || !p2) {
    speak('Destination reached.');
    showToast('Destination reached');
    stopDemo();
    return;
  }

  const segM = Math.max(1, haversineMeters(p1[1], p1[0], p2[1], p2[0]));
  state.demoT += (targetSpeedMps * dt) / segM;

  if (state.demoT >= 1) {
    state.demoIdx++;
    state.demoT = 0;
    if (state.demoIdx >= state.routeCoords.length - 1) {
      speak('Destination reached.');
      stopDemo();
      return;
    }
  }

  const c1 = state.routeCoords[state.demoIdx];
  const c2 = state.routeCoords[state.demoIdx + 1];
  const lng = c1[0] + (c2[0] - c1[0]) * state.demoT;
  const lat = c1[1] + (c2[1] - c1[1]) * state.demoT;
  const bearing = computeBearing(c1[1], c1[0], c2[1], c2[0]);

  updateLiveState(lng, lat, targetSpeedMps, bearing);
}

// ============================================================
// 7. SEARCH, SHARE, WAKE LOCK & MATH UTILITIES
// ============================================================

async function runSearch() {
  const q = el.searchInput.value.trim();
  if (!q) return;
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`
    );
    const items = await res.json();
    el.searchResults.innerHTML = '';

    if (!items.length) {
      el.searchResults.innerHTML = '<div class="search-item">No locations found</div>';
    } else {
      items.forEach((p) => {
        const div = document.createElement('div');
        div.className = 'search-item';
        div.textContent = p.display_name;
        div.onclick = () => {
          const dest = [parseFloat(p.lon), parseFloat(p.lat)];
          el.searchResults.classList.add('hidden');
          el.searchInput.value = p.display_name.split(',')[0];
          setWaypoint(dest);
          state.followCamera = false;
          el.btnRecenter.classList.remove('active');
          state.map.flyTo({ center: dest, zoom: 16, pitch: 60 });
        };
        el.searchResults.appendChild(div);
      });
    }
    el.searchResults.classList.remove('hidden');
  } catch {
    showToast('Search unavailable offline');
  }
}

async function shareLocation() {
  const [lng, lat] = state.pos;
  const url = `https://maps.google.com/?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
  const text = `Live Travel 3D Location (${state.speedKmh} km/h): ${url}`;
  if (navigator.share) {
    try {
      await navigator.share({ title: 'Live Travel 3D', text, url });
      return;
    } catch {}
  }
  try {
    await navigator.clipboard.writeText(text);
    showToast('Live location copied');
  } catch {
    showToast(`${lat.toFixed(5)}, ${lng.toFixed(5)}`);
  }
}

async function requestWakeLock() {
  if (!state.wakeLockEnabled || !('wakeLock' in navigator)) return;
  try {
    state.wakeLock = await navigator.wakeLock.request('screen');
  } catch {}
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function pathLengthMeters(coords) {
  let total = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    total += haversineMeters(coords[i][1], coords[i][0], coords[i + 1][1], coords[i + 1][0]);
  }
  return total;
}

function computeBearing(lat1, lon1, lat2, lon2) {
  const f1 = (lat1 * Math.PI) / 180;
  const f2 = (lat2 * Math.PI) / 180;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const y = Math.sin(dl) * Math.cos(f2);
  const x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

// ============================================================
// 8. UI EVENT BINDINGS
// ============================================================

el.btnSearch.addEventListener('click', runSearch);
el.searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') runSearch();
});

el.btnVoice.addEventListener('click', () => {
  state.voiceEnabled = !state.voiceEnabled;
  el.btnVoice.classList.toggle('active', state.voiceEnabled);
  showToast(state.voiceEnabled ? 'Voice guidance enabled' : 'Voice guidance muted');
});

el.btnLayers.addEventListener('click', (e) => {
  e.stopPropagation();
  el.layerPopover.classList.toggle('hidden');
});

document.querySelectorAll('.layer-option').forEach((btn) => {
  btn.addEventListener('click', () => {
    const key = btn.dataset.style;
    if (key === state.styleKey) return;
    state.styleKey = key;
    document.querySelectorAll('.layer-option').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    el.layerPopover.classList.add('hidden');
    state.map.setStyle(MAP_STYLES[key]);
    showToast(`Switched to ${btn.textContent.trim()}`);
  });
});

el.btnShare.addEventListener('click', shareLocation);
el.btnClearRoute.addEventListener('click', clearRoute);

el.btnCompass.addEventListener('click', () => {
  state.map.easeTo({ bearing: 0, duration: 400 });
});

el.btnRecenter.addEventListener('click', () => {
  state.followCamera = !state.followCamera;
  el.btnRecenter.classList.toggle('active', state.followCamera);
  if (state.followCamera) {
    state.map.easeTo({
      center: state.pos,
      bearing: state.heading,
      pitch: state.is3D ? 64 : 0,
      zoom: 17.2,
      duration: 500,
    });
  }
});

el.btnTilt.addEventListener('click', () => {
  state.is3D = !state.is3D;
  el.btnTilt.classList.toggle('active', state.is3D);
  el.tiltLabel.textContent = state.is3D ? '3D' : '2D';
  state.map.easeTo({ pitch: state.is3D ? 64 : 0, duration: 450 });
});

el.btnTraffic.addEventListener('click', () => {
  state.trafficEnabled = !state.trafficEnabled;
  el.btnTraffic.classList.toggle('active', state.trafficEnabled);
  if (state.trafficEnabled) syncRoadTraffic(true);
  else el.trafficVal.textContent = 'OFF';
});

el.btnDemo.addEventListener('click', toggleDemoRide);

document.querySelectorAll('.veh-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.veh-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.selectedMode = btn.dataset.mode;
    if (state.selectedMode !== 'auto') state.activeMode = state.selectedMode;
    el.activeModeVal.textContent = `${state.activeMode.toUpperCase()} 3D`;
  });
});

// Settings Modal
el.btnSettings.addEventListener('click', () => {
  el.optTraffic.checked = state.trafficEnabled;
  el.optBuildings.checked = state.buildingsEnabled;
  el.optTrail.checked = state.trailEnabled;
  el.optWakeLock.checked = state.wakeLockEnabled;
  el.optTomtom.value = state.tomtomKey;
  el.settingsModal.classList.remove('hidden');
});

el.btnCloseSettings.addEventListener('click', () => el.settingsModal.classList.add('hidden'));

el.btnSaveSettings.addEventListener('click', () => {
  state.trafficEnabled = el.optTraffic.checked;
  state.buildingsEnabled = el.optBuildings.checked;
  state.trailEnabled = el.optTrail.checked;
  state.wakeLockEnabled = el.optWakeLock.checked;
  state.tomtomKey = el.optTomtom.value.trim();
  localStorage.setItem('lt3_tomtom_key', state.tomtomKey);

  el.btnTraffic.classList.toggle('active', state.trafficEnabled);
  refreshTrailData();
  state.map.setStyle(MAP_STYLES[state.styleKey]);
  if (state.wakeLockEnabled) requestWakeLock();
  el.settingsModal.classList.add('hidden');
  showToast('Settings applied');
});

el.btnResetTrip.addEventListener('click', () => {
  state.tripKm = 0;
  state.maxSpeedKmh = 0;
  state.trailCoords = [state.pos];
  el.tripDistVal.textContent = '0.00 km';
  el.maxSpeedVal.textContent = '0';
  refreshTrailData();
  showToast('Trip data cleared');
});

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}

initMap();
