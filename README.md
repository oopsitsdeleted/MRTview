# MRTview — 3D Underground Singapore MRT Viewer (Sensor-Only, No GPS)

A mobile-first 3D street-level underground viewer for Singapore's MRT network that tracks your train through tunnels using **only your phone's IMU sensors (accelerometer + gyroscope)** locked onto Singapore's real fixed rail geometry — **zero GPS**.

**Live App (HTTPS for phone sensors):** https://oopsitsdeleted.github.io/MRTview/

---

## How It Works (Zero-GPS Underground Tracking)

General dead-reckoning by double-integrating a smartphone accelerometer drifts hundreds of meters within a minute because even a $1^\circ$ tilt leaks $0.17\text{ m/s}^2$ of gravity. An underground MRT train, however, obeys strong physical constraints that **MRTview** fuses inside a real-time **1D Rail-Constrained Sensor Fusion Engine** (`src/sensors/`):

1. **1D Fixed-Track Spline Constraint ($s \in [0, L]$):** Instead of estimating free 3D coordinates, the filter tracks a single scalar arc-length $s$ along the real curved tunnel geometry between adjacent stations (typically 800 m – 2.5 km, ~90–180 s between resets).
2. **Magnetometer-Free Tilt Compensation (`orientation.ts`):** Steel train carriages and DC traction rails severely distort phone compasses ($30^\circ\text{–}90^\circ$). We ignore the magnetometer completely and use gyroscope-fused tilt (`beta`, `gamma`) to project linear acceleration cleanly onto the horizontal plane.
3. **Automatic Forward-Axis Lock (`axisLock.ts`):** Passengers sit forward, sideways, or backwards. During the first ~1 second of departure traction, the filter integrates horizontal acceleration to lock automatically onto the train's longitudinal forward vector $\hat{\mathbf{u}}_{\text{fwd}}$.
4. **Zero-Velocity Updates (ZUPT) & Station Snapping (`zupt.ts`, `railFilter.ts`):** During every station dwell, low acceleration variance and quiet rail-rumble energy trigger ZUPT — snapping speed to `0`, recalibrating resting MEMS accelerometer bias on the spot, and locking position cleanly to the exact station platform so drift never accumulates across stops.
5. **Gyroscope Tunnel-Curvature Matching (`railFilter.ts`):** Unlike compasses, gyroscopes are immune to steel/electromagnetic interference. On curved tunnels, measured horizontal yaw rate ($\omega_z \approx v \cdot \kappa(s)$) is matched against the precomputed spline curvature profile $\kappa(s)$ with forward-safe damped nudges to tighten mid-tunnel tracking.
6. **Hand-Jitter Outlier Gating:** High-frequency phone shakes and rapid tilting ($|\mathbf{a}| > 2.35\text{ m/s}^2$ or tilt rate $> 1.25\text{ rad/s}$) are gated out so the train speed and 3D camera coast smoothly.

### Architecture

```mermaid
flowchart TD
    LIVE["Phone Web IMU (60 Hz)\nDeviceMotion + DeviceOrientation"] --> ORIENT["Tilt Compensation\n(Magnetometer-Free)"]
    SIM["Virtual CBTC Train Simulator\n(Noisy Tilted IMU + Hand Shake Test)"] --> ORIENT
    ORIENT --> AXIS["Auto Forward-Axis Lock\n(Departure Alignment)"]
    AXIS --> ZUPT["ZUPT & Rail-Rumble Detector"]
    AXIS --> EKF["1D Rail Filter + Gyro Curve Matcher\n(Monotonic s, v, MEMS bias)"]
    ZUPT --> EKF
    DATA["Bundled SG MRT Network\n(DTL, CCL/CCL6, NEL, TEL, NSL, EWL)"] --> SPLINE["Arc-Length Spline & Curvature k(s)\n+ Line-Authentic 3D Rolling Stock"]
    SPLINE <--> EKF
    SPLINE --> MAP["MapLibre GL JS 3D Scene\nSatellite 3D / OneMap HD / OSM Vector"]
    ZONING["Baked SG District Zoning\n(42 Corridor Zones)"] --> MAP
    CAM["Smart Building-Avoiding\nCinematic Camera Director"] --> MAP
    EKF --> MAP
    EKF --> HUD["Game HUD, Jump-to-Station\n& Live IMU Telemetry Sparklines"]
```

---

## Visual & Gameplay Features

- **Low-Altitude Street 3D Camera + Building Avoidance (`cameraDirector.ts`):**
  - Default **Street 3D** camera skims near street and rooftop level (`pitch: 79.5°`, `maxPitch: 85°`) and scans nearby 3D building footprints at ~4.5 Hz.
  - When the train passes beneath a mall or skyscraper (e.g., ION Orchard, Suntec City, Marina Bay Sands), the camera smoothly orbits sideways (`-58°` to `+58°`) into the clearest street canyon instead of blindly clipping through walls.
  - Cycle anytime between `Street 3D`, `Chase 3D`, `Diorama`, and `Free Cam`.
- **Satellite 3D + Baked Singapore District Zoning (`textures.ts`, `sg-zoning.json`, `styles.ts`):**
  - High-resolution **Esri World Imagery** satellite ground tiles paired with procedurally generated 128×128 Singapore facade and dedicated **rooftop cap** textures (Daylight & Night):
    - **CBD Financial Core:** Blue-silver & bronze-emerald glass skyscrapers with biophilic green sky-terraces and HVAC/chiller rooftops.
    - **HDB Heartlands Towns** *(Toa Payoh, Bishan, Serangoon, Sengkang, Punggol, Tampines, Bedok, Woodlands, Marine Parade, etc.)*: Cream/terracotta & white/teal BTO HDB blocks with grey water tanks and blue **SolarNova** solar panel rooftops.
    - **Heritage Conservation Enclaves** *(Chinatown, Little India, Kampong Glam, Tiong Bahru, Katong)*: Pastel shophouses with terracotta clay tile roofs.
    - **Condo & Greenbelt Estates** *(Holland Village, Botanic Gardens, Upper Thomson, Bukit Timah)*: Cantilevered condo balconies with tropical planters and turquoise rooftop lap pools.
  - One-tap HUD toggle between **Satellite 3D**, **OneMap HD** (official SLA Singapore basemap), and **3D Vector** (OpenFreeMap / OSM), plus **Daylight** and **Night** lighting.
- **Authentic Singapore MRT Rolling Stock (`spline.ts`):**
  - **DTL:** 3-car Bombardier MOVIA C951 (white + royal blue & cyan)
  - **CCL:** 3-car Alstom Metropolis C830C (silver + SMRT amber-orange, incl. 2026 **CCL6** closed loop)
  - **TEL:** 4-car Kawasaki-CRRC CT251 (5-door rhythm + brown & gold)
  - **NEL:** 6-car Alstom Metropolis C751C (pearl white + SBS purple & crimson, up to Punggol Coast)
  - **NSL / EWL:** 6-car Alstom Movia R151 (white + crimson-red & emerald-green twin stripes)
- **Built-In Tester Tools:**
  - **Jump Stn** popover to teleport directly to any station on the active line (labeled with its Singapore district zone)
  - **1x / 2x / 4x** playback speed, **Shake** hand-jitter stress test, and **IMU Telemetry Drawer** with live Canvas sparklines and passenger phone yaw/tilt sliders.

---

## Project Structure

```text
MRTview/
├── .github/workflows/deploy.yml   # Automated GitHub Pages CI/CD (test -> build -> deploy)
├── public/
│   ├── manifest.json              # Installable PWA manifest
│   └── sw.js                      # Offline tile-caching Service Worker (Esri, OneMap, OpenFreeMap)
├── scripts/
│   └── fetch-mrt-tracks.mjs       # Reproducible OSM Overpass subway track stitcher & smoother
└── src/
    ├── data/
    │   ├── mrt-network.json       # Bundled 2026 SG underground MRT splines (123 segments across 6 lines)
    │   ├── sg-landmarks.json      # Offline Singapore overhead surface landmark index
    │   └── sg-zoning.json         # Baked lightweight Singapore district zoning (42 corridor zones)
    ├── track/
    │   ├── types.ts               # Network, station, route & TrackPose interfaces
    │   ├── spline.ts              # Arc-length spline, curvature k(s) & sculpted 3D rolling stock GeoJSON
    │   └── __tests__/spline.test.ts
    ├── sensors/
    │   ├── types.ts               # IMU sample, FusionSnapshot & simulator types
    │   ├── orientation.ts         # Magnetometer-free tilt compensation
    │   ├── axisLock.ts            # Automatic sideways/backwards forward-axis lock
    │   ├── zupt.ts                # Zero-Velocity Update & rail-rumble vibration detector
    │   ├── railFilter.ts          # 1D rail fusion engine + forward-safe gyro curve matching
    │   ├── deviceSensors.ts       # Web DeviceMotion/DeviceOrientation + iOS permission + Wake Lock
    │   ├── simulator.ts           # 60 Hz CBTC physics train & noisy tilted smartphone IMU generator
    │   └── __tests__/railFilter.test.ts
    ├── map/
    │   ├── textures.ts            # Procedural 128x128 Singapore facades, rooftops & MRT window textures
    │   ├── zoning.ts              # Fast offline corridor zone resolver
    │   ├── styles.ts              # MapLibre GL v5 styles (Satellite 3D, OneMap HD, OSM 3D Vector)
    │   ├── cameraDirector.ts      # Building-avoiding cinematic side-orbit camera director
    │   ├── MRTMapView.tsx         # 60 FPS WebGL 2 MapLibre 3D scene
    │   └── __tests__/cameraDirector.test.ts
    ├── services/
    │   └── onemap.ts              # Offline landmark resolver + optional OneMap REST reverse geocoder
    ├── components/
    │   ├── GameHud.tsx            # Speedometer, G-meter, zone/overhead banners & Jump-to-Station UI
    │   ├── RouteSelectorSheet.tsx # Line/station/direction picker & scenic presets
    │   └── SensorDebugDrawer.tsx  # Live Canvas IMU sparklines, orientation sliders & OneMap token input
    └── styles/theme.css           # Daylight & Night frosted-glass HUD styles
```

---

## Quick Start

```bash
npm install
npm run dev          # Local dev server at http://localhost:5173/
npm run dev:https    # HTTPS LAN dev server for live iPhone/Android IMU sensors
npm test             # Run Vitest suite (track splines, camera director, 1D IMU fusion)
npm run build        # TypeScript check + GitHub Pages production bundle (base: /MRTview/)
```

### Deploying to GitHub Pages
Push to `main` and ensure **Settings → Pages → Build and deployment → Source** is set to **GitHub Actions**. Every push automatically runs tests, builds `dist/`, and publishes to `https://<username>.github.io/MRTview/` over HTTPS.

---

## Attributions & License
- **Satellite Imagery:** © Esri, Maxar, Earthstar Geographics
- **3D Buildings & Vector Data:** © OpenStreetMap contributors via OpenFreeMap
- **Singapore Map Tiles & Optional Reverse Geocoding:** OneMap © contributors | Singapore Land Authority
- **License:** [MIT](LICENSE)
