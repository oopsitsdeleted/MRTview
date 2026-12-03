# Contributing to MRTview

Contributions are welcome — whether you're refining Singapore MRT tunnel geometries, tuning the 1D IMU fusion filter from real underground rides, adding new Singapore architectural textures, or improving mobile Safari/Chrome sensor UX.

## Local Setup

```bash
git clone https://github.com/oopsitsdeleted/MRTview.git
cd MRTview
npm install
npm run dev
```

Open `http://localhost:5173/` for the desktop 3D viewer and virtual train simulator.

## Testing Live Phone Sensors (HTTPS Required)

Mobile browsers (`iOS Safari`, `Android Chrome`) restrict `DeviceMotionEvent` and `DeviceOrientationEvent` to secure contexts (HTTPS). To test on your phone over local Wi-Fi:

```bash
npm run dev:https
```

Open the printed `https://<your-LAN-IP>:5173/` URL on your phone, accept the local dev certificate warning, switch to **Route → Live Phone Sensors**, and tap **Enable IMU**.

## Updating MRT Tunnel Geometry

Track curves live in `src/data/mrt-network.json` and are built reproducibly from OpenStreetMap subway ways plus curated splines:

```bash
npm run data:fetch                      # Re-fetch OSM subway ways and stitch segments
node scripts/fetch-mrt-tracks.mjs --clean-existing  # Re-smooth existing dataset without network
```

## Running Tests & Checks

Before opening a pull request, ensure all unit/physics tests and TypeScript/Vite builds pass:

```bash
npm test
npm run build
```

## Areas Great for PRs
- Real-ride IMU telemetry logs from Singapore MRT underground segments (DTL, CCL/CCL6, NEL, TEL, NSL, EWL) to further tune ZUPT & curvature matching thresholds
- Additional Singapore landmark POIs (`src/data/sg-landmarks.json`) and URA corridor zoning refinements (`src/data/sg-zoning.json`)
- Upcoming MRT extensions (TEL5 Bedok South / Sungei Bedok, Cross Island Line, Jurong Region Line)
