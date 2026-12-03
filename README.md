# MRTview — 3D Underground Singapore MRT Viewer (No GPS)

A mobile-first 3D street-level underground viewer for Singapore's MRT tunnels powered by **phone IMU sensors (accelerometer + gyroscope)** constrained to Singapore's real fixed rail geometry — **zero GPS**.

**Live GitHub Pages App (HTTPS for phone sensors):** `https://oopsitsdeleted.github.io/MRTview/`

## Highlights
- **Low-Altitude Street 3D Camera:** Skims right above Singapore's streets and rooftops (`pitch: 79.5°`, `maxPitch: 85°`) following the underground MRT train heading smoothly around curves, with quick toggles for `Street 3D`, `Chase 3D`, `Diorama`, and `Free Cam`.
- **Satellite 3D + Textured Buildings:** High-resolution **Esri World Imagery** satellite ground tiles paired with procedurally textured 3D Singapore skyscrapers (glass curtain walls & illuminated night windows), plus instant live toggles for **OneMap HD** (SLA) and **3D Vector (OpenStreetMap / OpenFreeMap)** in both **Daylight** and **Night** lighting.
- **1D Rail-Constrained Sensor Fusion (No GPS):**
  - Magnetometer-free tilt compensation (immune to steel MRT carriages & power rails)
  - Automatic forward-axis calibration during departure (works sitting sideways or backwards)
  - Zero-Velocity Updates (ZUPT) & automatic station snapping (resets drift to `0 m` at every station)
  - Gyroscope tunnel-curvature matching ($\omega_z \approx v \cdot \kappa(s)$) for mid-tunnel drift correction
  - Hand-shake jitter gating & built-in 60 Hz virtual CBTC train simulator
- **2026 Singapore Underground Network:** Covers DTL, CCL (including the 2026 CCL6 waterfront loop), NEL (to Punggol Coast), TEL (to Bayshore), and NSL/EWL underground city cores.

## Development

```bash
npm install
npm run dev          # Local desktop dev server (http://localhost:5173)
npm run dev:https    # Local Wi-Fi HTTPS dev server for testing live phone IMU sensors
npm test             # Run track spline & 1D sensor-fusion Vitest suite
npm run build        # Type-check & build for GitHub Pages (/MRTview/)
```

## Attributions
- Satellite Imagery © Esri, Maxar, Earthstar Geographics
- 3D Buildings & Vector Data © OpenStreetMap contributors via OpenFreeMap
- Singapore Basemap & Optional Reverse Geocoding: OneMap © contributors | Singapore Land Authority
