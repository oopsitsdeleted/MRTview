# MRTview — 3D Underground Singapore MRT Viewer (Sensor-Only, No GPS)

A mobile-first 3D street-level viewer for Singapore's MRT network that feels like looking straight through the tunnel ceiling while underground — tracking your train across **all 8 Singapore MRT lines (169 real curved OpenStreetMap track segments, excluding LRT)** using **only your phone's IMU sensors (accelerometer + gyroscope)** locked onto fixed rail geometry (**zero GPS during the ride**).

**Live App (HTTPS for phone sensors):** https://oopsitsdeleted.github.io/MRTview/

---

## Showcase

### Google Photorealistic 3D (`Real 3D` — Desktop & Mobile Front-Row View)

<table>
  <tr>
    <td width="72%" valign="top">
      <img src="docs/screenshots/real-3d-desktop.jpg" alt="MRTview Real 3D Desktop — 6-car NSL Alstom Movia R151 at NS18 Braddell with photo-textured Toa Payoh HDBs" />
      <br /><sub><b>Real 3D (Desktop):</b> 6-car NSL R151 departing <code>NS18 Braddell</code> toward <code>NS19 Toa Payoh</code> with photo-textured 3D HDB blocks &amp; X-ray MRT track.</sub>
    </td>
    <td width="28%" valign="top">
      <img src="docs/screenshots/real-3d-mobile.jpg" alt="MRTview Real 3D Mobile Portrait — 6-car NEL Alstom C851E along Serangoon Rd at 66 km/h" />
      <br /><sub><b>Real 3D (Mobile):</b> Decluttered front-row HUD tracking a 6-car NEL train down Serangoon Rd at 66 km/h.</sub>
    </td>
  </tr>
</table>

### Authentic 1:1 Scale 3D Rolling Stock Fleet (All 5 Singapore MRT Trainsets — v4)

<img src="docs/screenshots/train-fleet.png" alt="MRTview v4 Authentic 3D Fleet Lineup — R151, C951, C851E (CCL), C851E (NEL with pantograph), and 5-door T251" width="100%" />
<sub><b>3/4 Fleet Lineup:</b> From left to right — <b>Alstom Movia R151</b> (NSL/EWL/CGL), <b>Bombardier MOVIA C951</b> (DTL), <b>Alstom Metropolis C851E</b> (CCL/CCE), <b>Alstom Metropolis C851E</b> (NEL with overhead single-arm pantograph), and <b>Kawasaki-CRRC T251</b> (TEL, 5 double doors/side).</sub>

<br /><br />

<img src="docs/screenshots/train-fleet-fronts.png" alt="MRTview v4 Front-Face Comparison — Distinct SGTrains-accurate cab noses for R151, C951, C851E (CCL), C851E (NEL), and T251" width="100%" />
<sub><b>Front-Face Comparison:</b> Five distinct SGTrains-accurate cab noses, windscreens, run-number displays, headlight clusters, LTA livery wraps, and Scharfenberg couplers built to exact 1:1 loading-gauge dimensions.</sub>

### Free Zero-API-Key `Satellite AR` + `ROAD CAM` (Three.js Blender `.glb` Rolling Stock)

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/satellite-ar-r151.png" alt="MRTview Satellite AR — Enhanced 6-car Blender Alstom Movia R151 cruising along Toa Payoh" />
      <br /><sub><b>Satellite AR + ROAD CAM:</b> Enhanced 6-car Blender R151 <code>.glb</code> trainset (sculpted cab nose, glowing headlights, HVAC roof, rubber gangways) cruising <code>NS18 Braddell → NS19 Toa Payoh</code>.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/station-docked-dtl.png" alt="MRTview Satellite AR — 3-car DTL Bombardier C951 docked dead-center at DT16 Bayfront under Marina Bay Sands" />
      <br /><sub><b>Exact Platform Docking + X-Ray:</b> 3-car DTL C951 stopped dead-center at <code>DT16 Bayfront</code> beneath Marina Bay Sands with selective X-ray glass towers.</sub>
    </td>
  </tr>
</table>

---

## Key Features

### 1. Two 3D Viewing Engines — Photo-Textured `Real 3D` + Free `Satellite AR`
- **Google Photorealistic 3D (`Real 3D` — Optional Key):** Streams real aerial photo-textured Google Earth 3D Singapore (real HDB facades, malls, trees, Marina Bay Sands, viaducts) via Google Maps `maps3d` (`<gmp-map-3d>`), paired with **articulated 3D SMRT `.glb` train models** (`Model3DElement`), glowing X-ray track lines, and an X-ray train silhouette (`drawsOccludedSegments: true`) that stays visible even beneath skyscrapers.
- **Minimal-AR `Satellite AR` (100% Free, Zero API Key Default):** High-resolution Esri World Imagery satellite ground paired with sleek, understated translucent architectural glass & concrete volumes (respecting real OSM `colour` tags, subtle ambient-occlusion ground shadows, zero cartoonish painted stickers, zero Z-fighting, and upright viewport-aligned road labels).
- **OneMap HD & Vector AR:** One-tap toolbar cycling between `Satellite AR`, `Real 3D`, `OneMap HD` (official SLA Singapore basemap), and `Vector AR` (OpenFreeMap / OSM), plus **Daylight** and **Night** themes.

### 2. Super-Low Road-Hugging Street 3D Camera (`ROAD CAM`)
- Places MapLibre's WebGL camera eye super low (`pitch ~81.2°`, `zoom ~18.65`, ~30 m above tarmac) and smoothly snaps the camera eye onto the **nearest open surface road** from OpenFreeMap's `transportation` layer (skipping underground `brunnel=tunnel` road tunnels) while keeping the lens aimed directly at the MRT train ahead.
- When the train passes underneath a mall or skyscraper, only blocking sightline buildings smoothly shift to translucent X-ray glass (`0.18` opacity) alongside subtle Z-axis altitude breathing.
- Cycle anytime between `Street 3D`, `Chase 3D`, `Diorama`, and `Free Cam`.

### 3. Personalized Per-Line 3D Singapore MRT Rolling Stock (Blender `.glb` Across All Modes)
- Five distinct, SGTrains-accurate 1:1-scale 3D trainsets generated in Blender via [scripts/export-blender-trains.py](scripts/export-blender-trains.py) (orchestrating the 5 standalone builders in `scripts/models/build_*.py`) into `public/models/` (10 Z-up glTF 2.0 `.glb` cab + intermediate models featuring fleet-accurate compound-curved noses, arched barrel roofs, louvered chamfered HVAC pods, wipers, amber LED run-number headers, flush sliding doors, pleated accordion gangways, wheeled bogies, underbody inverters & Scharfenberg couplers) — rendered identically in **Google Real 3D** (`Model3DElement`) AND in **Satellite AR / OneMap HD / Vector AR** via a 64-bit precision Three.js MapLibre custom layer ([src/map/trainModel3DLayer.ts](src/map/trainModel3DLayer.ts)):
  - **NSL / EWL / CGL:** **Alstom Movia R151** (`mrt-r151-{cab,mid}-v4.glb` — exact 1:1 `3.20 m × 3.70 m`, 6-car `138.86 m`, dark graphite raked visor & roof, green & red pulse stripes)
  - **DTL:** **Bombardier MOVIA C951** (`mrt-c951-{cab,mid}-v4.glb` — exact 1:1 `3.20 m × 3.68 m`, 3-car `70.10 m`, flat-cheeked white MOVIA nose, trapezoid mask, blue & teal swoosh, 3 HVAC pods)
  - **CCL / CCE:** **Alstom Metropolis C851E Circle Line** (`mrt-c851e-ccl-{cab,mid}-v4.glb` — exact 1:1 `3.20 m × 3.70 m`, 3-car `70.10 m`, bulbous rounded arched black shield & marigold-orange lower bumper apron)
  - **NEL:** **Alstom Metropolis C851E North East Line** (`mrt-c851e-nel-{cab,mid}-v4.glb` — exact 1:1 `3.20 m × 3.70 m`, 6-car `138.50 m`, rounded pearl-white brow, full-width visor, royal purple lower band & single-arm roof pantograph)
  - **TEL:** **Kawasaki-CRRC T251 / CT251** (`mrt-t251-{cab,mid}-v4.glb` — exact 1:1 `3.20 m × 3.68 m`, 4-car `92.90 m`, white cheek wings, V-tapering hex shield, brown & gold cat-eye stripe sweep, 5 double doors/side)

### 4. Complete 2026 Singapore MRT Network (169 / 169 Real Curved OSM Tracks)
- **All 8 MRT lines/branches (excluding LRT):**
  - **NSL** (NS1 Jurong East – NS28 Marina South Pier)
  - **EWL** (EW1 Pasir Ris – EW33 Tuas Link) + **CGL** (Changi Airport Branch)
  - **DTL** (DT1 Bukit Panjang – DT35 Expo)
  - **CCL** (Full 30-station closed 2026 **CCL6** orbital loop incl. Keppel, Cantonment & Prince Edward Rd) + **CCE** (Dhoby Ghaut Branch)
  - **NEL** (NE1 HarbourFront – NE18 Punggol Coast)
  - **TEL** (TE1 Woodlands North – TE29 Bayshore)
- **Zero point-to-point fallbacks, zero side-switching, & authentic left-hand running:** [scripts/fetch-mrt-tracks.mjs](scripts/fetch-mrt-tracks.mjs), [scripts/sync-osm-viaducts.mjs](scripts/sync-osm-viaducts.mjs), and [scripts/sanitize-mrt-tracks.mjs](scripts/sanitize-mrt-tracks.mjs) slice EWL, NSL, and CGL directly from continuous zero-gap official OpenStreetMap directional `route=subway` relations (including separate `reverseCoordinates` for authentic Singapore left-hand running on both viaduct rails — zero mid-viaduct side switches!).

### 5. Single-Page Launch Guide, 1-Shot Location Picker & Mid-Tunnel Lockout
- On first launch (or anytime via **? Start**), a single-page quick-start dialog shows 3-step instructions, a **Detect Nearby MRT (1-Shot Location)** button that collects inverse-variance weighted location samples for ~2.5 s and immediately stops watching geolocation (zero GPS during the ride), nearby station quick-picks, automatic **Interchange Line pills** (e.g., Bishan `NSL`/`CCL`; Marina Bay `NSL`/`CCL`/`TEL`), and direction selection.
- If you're currently **between MRT stations or already moving**, Live Ride locks out with a clear prompt to **Retry once stopped at an MRT station** so initial speed & MEMS bias calibrate accurately at `0 m/s`.

---

## Enabling Google Photorealistic 3D (`Real 3D`) — Maps Demo Key vs Cloud Key

`Satellite AR`, `OneMap HD`, and `Vector AR` all work **100% free with zero API keys**. To unlock real aerial photo-textured Google 3D buildings in **`Real 3D`** mode, you have two options:

### Option A — Google Maps Demo Key (Fastest · No Credit Card Required)
Google Maps Platform provides a **Maps Demo Key** for personal prototyping and local testing without entering billing or credit card details:
1. Sign in with a personal **`@gmail.com`** account (Google Workspace / corporate accounts are usually ineligible) at [Google Maps Platform — Get Started](https://developers.google.com/maps/get-started) and generate a **Maps Demo Key**.
2. In **MRTview**, tap **Satellite AR → Real 3D** in the top toolbar (or open the **IMU** drawer) and paste the key into the **Google Photorealistic 3D Key** field.

**Important caveats for Maps Demo Keys:**
- **Dev / local prototyping only:** Demo keys have strict low-volume rate limits and are not intended for public production traffic on GitHub Pages.
- **Never commit a demo key to Git:** Pasting it inside the app saves it strictly in your own browser's `localStorage`.
- **Possible `maps3d` Enterprise SKU restriction:** While Maps Demo Keys cover the core Maps JavaScript API, Google may restrict Photorealistic 3D (`maps3d`) on some accounts to a standard billed Cloud project (Option B below). If rejected, MRTview displays the exact error and lets you switch back to free **Satellite AR** in one click.

### Option B — Standard Google Cloud Free Tier (1,000 Free 3D Loads / Month)
1. In [Google Cloud Console](https://console.cloud.google.com/google/maps-apis/api-list), create a project and enable **Maps JavaScript API** and **Map Tiles API**.
2. Restrict the API key by **HTTP Referrer** (e.g. `http://localhost:5173/*` and `https://<your-username>.github.io/MRTview/*`).
3. Set a **daily quota cap** (e.g., **30 root-tile loads/day** = ~900/month) under **Map Tiles API → Quotas** so usage stays safely inside Google's **1,000 free 3D loads/month** cap and never bills you.
4. Paste the key into the app's **Real 3D** setup card (stored locally in `localStorage`) — or for your own private build, place `VITE_GOOGLE_MAPS_API_KEY=your_key` in a local `.env.local` file (gitignored).

---

## How Zero-GPS Underground Sensor Fusion Works

General smartphone dead-reckoning drifts hundreds of meters in under a minute because a $1^\circ$ tilt leaks $0.17\text{ m/s}^2$ of gravity. Underground MRT trains obey strict physical constraints fused inside `src/sensors/`:

1. **1D Fixed-Track Spline ($s \in [0, L]$):** Tracks a single scalar arc-length $s$ along the real curved OSM track between adjacent stations (~0.9–2.4 km between ZUPT resets).
2. **Magnetometer-Free Tilt Compensation (`orientation.ts`):** Steel carriages and DC traction power heavily distort compasses ($30^\circ\text{–}90^\circ$). We ignore the magnetometer and use gyroscope-fused tilt (`beta`, `gamma`) to extract horizontal linear acceleration.
3. **Automatic Forward-Axis Lock (`axisLock.ts`):** Works whether you sit facing forward, sideways, or backwards — locks onto the train's launch vector $\hat{\mathbf{u}}_{\text{fwd}}$ during the first ~1 s of departure.
4. **ZUPT, MEMS Bias Tracking & Rail-Rumble Cruise-Keeper (`zupt.ts`, `railFilter.ts`):** Station stops snap speed to `0`, recalibrate resting MEMS accelerometer bias, and lock position to the exact platform (`0 m` drift). Mid-tunnel broadband rail vibration prevents tiny hand-tilt drift from decaying cruise speed prematurely.
5. **Gyroscope Tunnel-Curvature Matching (`railFilter.ts`):** Matches measured horizontal yaw rate ($\omega_z \approx v \cdot \kappa(s)$) against the precomputed OSM spline curvature $\kappa(s)$.
6. **Hand-Shake Outlier Gating:** High-jerk hand shakes ($|\mathbf{a}| > 2.35\text{ m/s}^2$ or rapid tilt $> 1.25\text{ rad/s}$) are gated so the train coasts smoothly.

### Tips for Testing IRL on the MRT
- **Use HTTPS:** iOS Safari and Android Chrome require HTTPS for `DeviceMotionEvent` — open the GitHub Pages URL or run `npm run dev:https` over local Wi-Fi.
- **Start stopped at a platform** (e.g., `NS18 Braddell` towards Marina South Pier for a 100% underground test, or towards Jurong East to ride underground-to-elevated).
- **Hold the phone reasonably steady** during the first 2 seconds of departure (any viewing angle works).
- **One-tap live rescues:** Use **Hold** during unscheduled mid-tunnel signal stops, **Snap Next** if drift builds on a long hop (e.g. Bishan → Ang Mo Kio), or **Recal Axis** if you turn your body/seat.

### IRL IMU Field Tester
A dedicated, lightweight, mobile-first raw sensor + ground-truth logger lives at **[`./tester.html`](https://oopsitsdeleted.github.io/MRTview/tester.html)** (locally `http://localhost:5173/tester.html`, or via the **IMU** drawer → *IRL Field Tester*). It loads with **zero MapLibre or Three.js overhead** so 60 Hz phone sensor timing and battery stay rock-solid underground.

- **What gets logged (`mrtview-imu-log-v1` compact JSON):**
  - **Raw phone sensors:** `DeviceMotionEvent.acceleration` (linear), `accelerationIncludingGravity`, raw `rotationRate` (°/s before rad conversion), `DeviceOrientationEvent` (`alpha`/`beta`/`gamma`, `absolute`), compass heading, `interval` ms, and `screen.orientation.angle`.
  - **Live app fusion state:** parallel `RailFusionEngine` segment index, arc-length `s`, speed, raw & filtered forward acceleration, MEMS bias, rail-rumble RMS, forward-axis lock angle, phase, and outlier/curve flags.
  - **One-thumb ground-truth markers:** `DOORS_CLOSED`, `DEPART`, `CRUISE`, `BRAKE_START`, `ARRIVE_STATION` (auto-advances station leg with instant Undo & `Fix Stn`), `SIGNAL_STOP` / `SIGNAL_RESUME`, `PHONE_MOVED`, and inline `NOTE` entries.
  - **Optional viaduct GPS reference:** logged separately in `gps[]` for above-ground calibration and **never** fed into IMU fusion.
  - **Crash-safe persistence & 1-tap export:** auto-checkpoints every 5 s (and on tab hide / `pagehide`) to IndexedDB; includes a **Desktop Sim Demo** mode and exports JSON, CSV, text summary, or native mobile Web Share (`navigator.share`).
- **Offline replay & diagnostics CLI:**
  ```bash
  node scripts/replay-imu-log.mjs <path-to-log.json>
  ```
  Prints sample-rate/dropout stats, gravity magnitude & tilt drift, per-leg distance vs `RailFusionEngine` error between `DEPART → BRAKE_START → ARRIVE_STATION` markers, phase-by-phase acceleration summaries, and automated root-cause flags.

---

## Project Structure

```text
MRTview/
├── .github/workflows/deploy.yml      # Automated GitHub Pages CI/CD (test -> build -> deploy)
├── tester.html                       # Dedicated lightweight mobile IRL IMU Field Tester entry
├── public/
│   ├── manifest.json                 # Installable PWA manifest
│   ├── sw.js                         # Offline tile-caching Service Worker (precaches tester.html)
│   └── models/mrt-*-{cab,mid}-v4.glb # 10 authentic 1:1 per-line Blender glTF 2.0 3D MRT models
├── scripts/
│   ├── export-blender-trains.py      # Sequential Blender CLI orchestrator for all 5 v4 fleets
│   ├── models/build_*.py             # 5 standalone SGTrains-accurate 1:1 Blender model builders
│   ├── fetch-mrt-tracks.mjs          # Ordered OSM Overpass `route=subway` track builder (169/169 segs)
│   ├── sanitize-mrt-tracks.mjs       # Junction & platform-snap kink sanitizer (< 12 deg max turn)
│   └── replay-imu-log.mjs            # Zero-dependency offline IMU log replay & diagnostics CLI
└── src/
    ├── data/
    │   ├── mrt-network.json          # Complete 2026 SG MRT splines (8 lines, 169 OSM curved segments)
    │   ├── sg-landmarks.json         # Offline Singapore overhead surface landmark index
    │   └── sg-zoning.json            # Baked Singapore corridor district zoning
    ├── track/
    │   ├── types.ts                  # Network, station, route & TrackPose interfaces
    │   ├── spline.ts                 # Arc-length spline, curvature k(s), 3D train GeoJSON & GLB car poses
    │   └── __tests__/spline.test.ts
    ├── sensors/
    │   ├── orientation.ts            # Magnetometer-free tilt compensation
    │   ├── axisLock.ts               # Automatic sideways/backwards forward-axis lock
    │   ├── zupt.ts                   # Zero-Velocity Update & rail-rumble detector
    │   ├── railFilter.ts             # 1D rail fusion engine + cruise-keeper + gyro curve matching
    │   ├── deviceSensors.ts          # Web DeviceMotion/DeviceOrientation + iOS permission + Wake Lock
    │   ├── simulator.ts              # 60 Hz CBTC physics train & noisy tilted smartphone IMU simulator
    │   └── __tests__/railFilter.test.ts
    ├── services/
    │   ├── stationLocator.ts         # 1-shot inverse-variance location averager & mid-tunnel lockout
    │   ├── onemap.ts                 # Offline landmark resolver + optional OneMap REST reverse geocoder
    │   └── __tests__/stationLocator.test.ts
    ├── map/
    │   ├── google3d.ts               # On-demand Google Maps `maps3d` loader & localStorage key helper
    │   ├── GoogleMap3DView.tsx       # Photorealistic 3D Singapore + GLB MRT trains + X-ray overlay
    │   ├── trainModels.ts            # Shared per-line Blender .glb model URL mapper
    │   ├── trainModel3DLayer.ts      # 64-bit precision Three.js MapLibre custom GLB train layer
    │   ├── styles.ts                 # Minimal-AR Satellite AR, OneMap HD & Vector AR MapLibre styles
    │   ├── cameraDirector.ts         # Super-low Road-Hugging Street 3D camera + selective X-ray glass
    │   ├── MRTMapView.tsx            # 60 FPS WebGL 2 MapLibre 3D viewer
    │   └── __tests__/cameraDirector.test.ts
    ├── tester/
    │   ├── types.ts                  # mrtview-imu-log-v1 compact 26-column schema & readout types
    │   ├── storage.ts                # IndexedDB crash-safe session store (with Node fallback)
    │   ├── recorder.ts               # 60 Hz raw IMU + parallel RailFusionEngine + Sim Demo logger
    │   ├── TesterApp.tsx             # Mobile-first one-thumb ground-truth pad, sparkline & exporter
    │   └── __tests__/recorder.test.ts
    └── components/
        ├── LaunchGuideModal.tsx      # Single-page first-launch guide, 1-shot GPS picker & lockout UI
        ├── GameHud.tsx               # Speedometer, ROAD CAM badge, G-meter & cross-line Jump Stn
        ├── RouteSelectorSheet.tsx    # Line/station/direction picker & scenic presets
        └── SensorDebugDrawer.tsx     # Live IMU sparklines, orientation sliders & API key settings
```

---

## Quick Start

```bash
npm install
npm run dev                     # Local dev server at http://localhost:5173/
npm run dev:https               # HTTPS LAN dev server for live iPhone/Android IMU sensors
npm test                        # Run Vitest suite (28 tests across 6 suites)
npm run build                   # TypeScript check + GitHub Pages production bundle (base: /MRTview/)

# Optional data/asset regeneration scripts:
node scripts/fetch-mrt-tracks.mjs      # Refresh all 169 MRT segments from OSM Overpass
node scripts/sanitize-mrt-tracks.mjs   # Audit & smooth all 169 MRT junctions/endpoints
blender --background --python scripts/export-blender-trains.py
```

### Deploying to GitHub Pages
Push to `main` and ensure **Settings → Pages → Build and deployment → Source** is set to **GitHub Actions**. Every push automatically runs tests, builds `dist/`, and publishes to `https://<username>.github.io/MRTview/` over HTTPS.

---

## Attributions & License
- **Photorealistic 3D Tiles (Optional `Real 3D` Mode):** Google Maps Platform (`maps3d`)
- **Satellite Imagery (`Satellite AR`):** © Esri, Maxar, Earthstar Geographics
- **3D Buildings, Roads & MRT Rail Geometry:** © OpenStreetMap contributors via OpenFreeMap & Overpass
- **Singapore Map Tiles & Optional Reverse Geocoding:** OneMap © contributors | Singapore Land Authority
- **License:** [MIT](LICENSE)
