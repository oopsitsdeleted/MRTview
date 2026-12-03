import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef } from 'react';
import {
  buildTrainRenderGeoJSON,
  localXYToLngLat,
  lngLatToLocalXY,
  wrapAngleDeg,
} from '../track/spline';
import type { ActiveRoute, MrtNetworkData, TrackPose } from '../track/types';
import {
  buildSingapore3DStyle,
  type MapProvider,
  type VisualTheme,
} from './styles';
import {
  FACADE_TEXTURES,
  getFacadeImageData,
  registerFacadeTextures,
  type FacadeTextureId,
} from './textures';

export type CameraMode = 'street' | 'chase' | 'isometric' | 'free';

interface MRTMapViewProps {
  network: MrtNetworkData;
  route: ActiveRoute;
  pose: TrackPose;
  speedMps: number;
  theme: VisualTheme;
  mapProvider: MapProvider;
  cameraMode: CameraMode;
  onUserDragFree: () => void;
}

const EMPTY_FC: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

function buildNetworkLinesGeoJSON(
  network: MrtNetworkData,
  activeLineId: string
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (const line of network.lines) {
    for (const seg of line.segments) {
      features.push({
        type: 'Feature',
        properties: {
          lineId: line.id,
          color: line.color,
          accentColor: line.accentColor,
          active: line.id === activeLineId,
        },
        geometry: {
          type: 'LineString',
          coordinates: seg.coordinates,
        },
      });
    }
  }
  return { type: 'FeatureCollection', features };
}

function buildRouteStationsGeoJSON(
  route: ActiveRoute
): GeoJSON.FeatureCollection {
  const seen = new Set<string>();
  const features: GeoJSON.Feature[] = [];

  const pushStation = (
    st: ActiveRoute['segments'][number]['fromStation'],
    orderIndex: number
  ) => {
    if (seen.has(st.code)) return;
    seen.add(st.code);
    features.push({
      type: 'Feature',
      properties: {
        code: st.code,
        name: st.name,
        label: `${st.code} ${st.name}`,
        orderIndex,
        color: route.line.color,
        accentColor: route.line.accentColor,
      },
      geometry: {
        type: 'Point',
        coordinates: [st.lng, st.lat],
      },
    });
  };

  route.segments.forEach((seg, idx) => {
    pushStation(seg.fromStation, idx);
    pushStation(seg.toStation, idx + 1);
  });

  return { type: 'FeatureCollection', features };
}

/**
 * 60 FPS WebGL 2 MapLibre GL 3D Underground MRT Viewer with low street-level
 * rooftop-skimming camera, textured Satellite 3D buildings, and X-ray tunnel overlays.
 */
export function MRTMapView({
  network,
  route,
  pose,
  speedMps,
  theme,
  mapProvider,
  cameraMode,
  onUserDragFree,
}: MRTMapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleReadyRef = useRef(false);

  // Smooth spring-damped camera state (defaults to low-altitude Street Skim!)
  const camStateRef = useRef({
    lng: pose.lng,
    lat: pose.lat,
    bearing: pose.bearingDeg,
    pitch: 79,
    zoom: 17.7,
    initialized: false,
  });

  const latestRef = useRef({
    network,
    route,
    pose,
    speedMps,
    theme,
    mapProvider,
    cameraMode,
    onUserDragFree,
  });
  latestRef.current = {
    network,
    route,
    pose,
    speedMps,
    theme,
    mapProvider,
    cameraMode,
    onUserDragFree,
  };

  /** Attach all custom MRT underground tunnel, station, and 3D train layers */
  const attachOverlayLayers = (map: maplibregl.Map) => {
    registerFacadeTextures(map);

    const {
      network: net,
      route: activeRoute,
      pose: currentPose,
      speedMps: currentSpeed,
      theme: currentTheme,
      mapProvider: currentProvider,
    } = latestRef.current;

    const isNight = currentTheme === 'cyber-night';
    const isSat = currentProvider === 'satellite-3d';
    const trainGeo = buildTrainRenderGeoJSON(
      activeRoute,
      currentPose.segmentIndex,
      currentPose.s,
      currentSpeed
    );

    const addOrUpdateSource = (
      id: string,
      data: GeoJSON.FeatureCollection
    ) => {
      const existing = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
      if (existing) {
        existing.setData(data);
      } else {
        map.addSource(id, { type: 'geojson', data });
      }
    };

    addOrUpdateSource(
      'mrt-network',
      buildNetworkLinesGeoJSON(net, activeRoute.line.id)
    );
    addOrUpdateSource('mrt-active-segment', trainGeo.activeSegment);
    addOrUpdateSource('mrt-stations', buildRouteStationsGeoJSON(activeRoute));
    addOrUpdateSource('mrt-headlight', trainGeo.headlight);
    addOrUpdateSource('mrt-train-carriages', trainGeo.carriages);
    addOrUpdateSource('mrt-train-beacon', trainGeo.beacon);

    // Insert tunnel tracks UNDER 3D buildings so skyscrapers rise realistically ABOVE the tunnel!
    const buildingsLayerId = map.getLayer('sg-3d-buildings')
      ? 'sg-3d-buildings'
      : undefined;

    if (!map.getLayer('mrt-context-lines')) {
      map.addLayer(
        {
          id: 'mrt-context-lines',
          type: 'line',
          source: 'mrt-network',
          filter: ['!=', ['get', 'active'], true],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': ['interpolate', ['linear'], ['zoom'], 12, 2.5, 17, 5.5],
            'line-opacity': isNight || isSat ? 0.45 : 0.35,
            'line-dasharray': [2, 2],
          },
        },
        buildingsLayerId
      );
    }

    if (!map.getLayer('mrt-active-line-glow')) {
      map.addLayer(
        {
          id: 'mrt-active-line-glow',
          type: 'line',
          source: 'mrt-network',
          filter: ['==', ['get', 'active'], true],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': activeRoute.line.accentColor,
            'line-width': ['interpolate', ['linear'], ['zoom'], 12, 12, 17, 32],
            'line-blur': 12,
            'line-opacity': isNight ? 0.55 : 0.48,
          },
        },
        buildingsLayerId
      );
    }

    if (!map.getLayer('mrt-active-line-core')) {
      map.addLayer(
        {
          id: 'mrt-active-line-core',
          type: 'line',
          source: 'mrt-network',
          filter: ['==', ['get', 'active'], true],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': activeRoute.line.color,
            'line-width': ['interpolate', ['linear'], ['zoom'], 12, 4, 17, 10],
            'line-opacity': 0.92,
          },
        },
        buildingsLayerId
      );
    }

    if (!map.getLayer('mrt-segment-upcoming')) {
      map.addLayer(
        {
          id: 'mrt-segment-upcoming',
          type: 'line',
          source: 'mrt-active-segment',
          filter: ['==', ['get', 'part'], 'upcoming'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#ffffff',
            'line-width': ['interpolate', ['linear'], ['zoom'], 13, 3.5, 17, 7],
            'line-dasharray': [1.4, 1.4],
            'line-opacity': 0.95,
          },
        },
        buildingsLayerId
      );
    }

    if (!map.getLayer('mrt-segment-traversed')) {
      map.addLayer(
        {
          id: 'mrt-segment-traversed',
          type: 'line',
          source: 'mrt-active-segment',
          filter: ['==', ['get', 'part'], 'traversed'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': activeRoute.line.accentColor,
            'line-width': ['interpolate', ['linear'], ['zoom'], 13, 5, 17, 11],
            'line-opacity': 0.98,
          },
        },
        buildingsLayerId
      );
    }

    if (!map.getLayer('mrt-headlight-cone')) {
      map.addLayer(
        {
          id: 'mrt-headlight-cone',
          type: 'fill',
          source: 'mrt-headlight',
          paint: {
            'fill-color': isNight ? '#38bdf8' : '#f59e0b',
            'fill-opacity': isNight ? 0.36 : 0.32,
          },
        },
        buildingsLayerId
      );
    }

    // Articulated 3D MRT train carriages
    if (!map.getLayer('mrt-train-3d')) {
      map.addLayer({
        id: 'mrt-train-3d',
        type: 'fill-extrusion',
        source: 'mrt-train-carriages',
        paint: {
          'fill-extrusion-color': [
            'match',
            ['get', 'role'],
            'lead',
            '#f8fafc',
            'roof',
            activeRoute.line.accentColor,
            activeRoute.line.color,
          ],
          'fill-extrusion-height': ['get', 'height'],
          'fill-extrusion-base': ['get', 'base'],
          'fill-extrusion-opacity': 0.96,
        },
      });
    }

    // Vertical X-ray surface locator spire (cuts cleanly above surrounding towers!)
    if (!map.getLayer('mrt-train-spire')) {
      map.addLayer({
        id: 'mrt-train-spire',
        type: 'fill-extrusion',
        source: 'mrt-train-beacon',
        filter: ['==', ['get', 'role'], 'spire'],
        paint: {
          'fill-extrusion-color': activeRoute.line.accentColor,
          'fill-extrusion-base': ['get', 'base'],
          'fill-extrusion-height': ['get', 'height'],
          'fill-extrusion-opacity': isNight ? 0.42 : 0.34,
        },
      });
    }

    if (!map.getLayer('mrt-train-halo')) {
      map.addLayer({
        id: 'mrt-train-halo',
        type: 'circle',
        source: 'mrt-train-beacon',
        filter: ['==', ['get', 'role'], 'halo'],
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 10, 17, 26],
          'circle-color': activeRoute.line.accentColor,
          'circle-opacity': isNight ? 0.28 : 0.24,
          'circle-stroke-width': 2.5,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-opacity': 0.92,
          'circle-pitch-alignment': 'map',
        },
      });
    }

    // Underground MRT Station Beacons & Labels
    if (!map.getLayer('mrt-station-halos')) {
      map.addLayer({
        id: 'mrt-station-halos',
        type: 'circle',
        source: 'mrt-stations',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 6, 17, 15],
          'circle-color': activeRoute.line.color,
          'circle-opacity': 0.32,
          'circle-stroke-width': 2.2,
          'circle-stroke-color': activeRoute.line.accentColor,
          'circle-pitch-alignment': 'map',
        },
      });
    }

    if (!map.getLayer('mrt-station-cores')) {
      map.addLayer({
        id: 'mrt-station-cores',
        type: 'circle',
        source: 'mrt-stations',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 3.5, 17, 7],
          'circle-color': '#ffffff',
          'circle-stroke-width': 2.5,
          'circle-stroke-color': activeRoute.line.color,
          'circle-pitch-alignment': 'map',
        },
      });
    }

    if (!map.getLayer('mrt-station-labels')) {
      map.addLayer({
        id: 'mrt-station-labels',
        type: 'symbol',
        source: 'mrt-stations',
        minzoom: 12.2,
        layout: {
          'text-field': ['get', 'label'],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 12.5, 11, 17, 14.5],
          'text-offset': [0, -1.4],
          'text-anchor': 'bottom',
          'text-allow-overlap': false,
        },
        paint: {
          'text-color': isNight || isSat ? '#ffffff' : '#0f172a',
          'text-halo-color': isNight || isSat ? 'rgba(6, 10, 20, 0.92)' : '#ffffff',
          'text-halo-width': 2.4,
        },
      });
    }
  };

  // Initialize MapLibre instance once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: buildSingapore3DStyle(theme, mapProvider),
      center: [pose.lng, pose.lat],
      zoom: 17.7,
      pitch: 79,
      bearing: pose.bearingDeg,
      maxPitch: 85,
      minZoom: 11,
      maxZoom: 19.2,
      canvasContextAttributes: { antialias: true },
      attributionControl: false,
    });

    map.addControl(
      new maplibregl.AttributionControl({
        compact: true,
        customAttribution:
          'Imagery © Esri · © OpenStreetMap · OpenFreeMap · OneMap © SLA',
      }),
      'bottom-left'
    );

    // Lazily supply procedural architectural facade textures whenever MapLibre requests them
    map.on('styleimagemissing', (e) => {
      if ((FACADE_TEXTURES as readonly string[]).includes(e.id)) {
        map.addImage(e.id, getFacadeImageData(e.id as FacadeTextureId), {
          pixelRatio: 1,
        });
      }
    });

    map.on('style.load', () => {
      styleReadyRef.current = true;
      attachOverlayLayers(map);
    });

    // Switch seamlessly to Free Camera if the user manually pans or rotates the 3D scene
    const handleManualInteract = (e: { originalEvent?: Event }) => {
      if (e.originalEvent && latestRef.current.cameraMode !== 'free') {
        latestRef.current.onUserDragFree();
      }
    };
    map.on('dragstart', handleManualInteract);
    map.on('rotatestart', handleManualInteract);

    mapRef.current = map;

    return () => {
      styleReadyRef.current = false;
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Hot-swap Visual Theme or Map Provider live without resetting ride progress
  const prevStyleKeyRef = useRef(`${theme}:${mapProvider}`);
  useEffect(() => {
    const key = `${theme}:${mapProvider}`;
    if (key === prevStyleKeyRef.current) return;
    prevStyleKeyRef.current = key;

    const map = mapRef.current;
    if (!map) return;
    styleReadyRef.current = false;
    map.setStyle(buildSingapore3DStyle(theme, mapProvider), { diff: false });
  }, [theme, mapProvider]);

  // Refresh network & station overlay colors/markers when active route changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    const netSrc = map.getSource('mrt-network') as
      | maplibregl.GeoJSONSource
      | undefined;
    if (netSrc) {
      netSrc.setData(buildNetworkLinesGeoJSON(network, route.line.id));
    }

    const stSrc = map.getSource('mrt-stations') as
      | maplibregl.GeoJSONSource
      | undefined;
    if (stSrc) {
      stSrc.setData(buildRouteStationsGeoJSON(route));
    }

    if (map.getLayer('mrt-active-line-glow')) {
      map.setPaintProperty('mrt-active-line-glow', 'line-color', route.line.accentColor);
    }
    if (map.getLayer('mrt-active-line-core')) {
      map.setPaintProperty('mrt-active-line-core', 'line-color', route.line.color);
    }
    if (map.getLayer('mrt-segment-traversed')) {
      map.setPaintProperty('mrt-segment-traversed', 'line-color', route.line.accentColor);
    }
    if (map.getLayer('mrt-train-spire')) {
      map.setPaintProperty('mrt-train-spire', 'fill-extrusion-color', route.line.accentColor);
    }
    if (map.getLayer('mrt-train-halo')) {
      map.setPaintProperty('mrt-train-halo', 'circle-color', route.line.accentColor);
    }
    if (map.getLayer('mrt-station-halos')) {
      map.setPaintProperty('mrt-station-halos', 'circle-color', route.line.color);
      map.setPaintProperty('mrt-station-halos', 'circle-stroke-color', route.line.accentColor);
    }
    if (map.getLayer('mrt-station-cores')) {
      map.setPaintProperty('mrt-station-cores', 'circle-stroke-color', route.line.color);
    }
    if (map.getLayer('mrt-train-3d')) {
      map.setPaintProperty('mrt-train-3d', 'fill-extrusion-color', [
        'match',
        ['get', 'role'],
        'lead',
        '#f8fafc',
        'roof',
        route.line.accentColor,
        route.line.color,
      ]);
    }

    camStateRef.current.initialized = false;
  }, [network, route]);

  // Smooth 60 FPS train geometry & low-altitude Street-Skim / Chase camera
  useEffect(() => {
    let rafId = 0;
    let lastFrameMs = performance.now();

    const tick = (nowMs: number) => {
      const dt = Math.min(0.05, Math.max(0.004, (nowMs - lastFrameMs) / 1000));
      lastFrameMs = nowMs;

      const map = mapRef.current;
      if (map && styleReadyRef.current) {
        const {
          route: activeRoute,
          pose: currentPose,
          speedMps: v,
          cameraMode: mode,
        } = latestRef.current;

        const trainGeo = buildTrainRenderGeoJSON(
          activeRoute,
          currentPose.segmentIndex,
          currentPose.s,
          v
        );

        const carSrc = map.getSource('mrt-train-carriages') as
          | maplibregl.GeoJSONSource
          | undefined;
        const headSrc = map.getSource('mrt-headlight') as
          | maplibregl.GeoJSONSource
          | undefined;
        const beaconSrc = map.getSource('mrt-train-beacon') as
          | maplibregl.GeoJSONSource
          | undefined;
        const segSrc = map.getSource('mrt-active-segment') as
          | maplibregl.GeoJSONSource
          | undefined;

        carSrc?.setData(trainGeo.carriages);
        headSrc?.setData(trainGeo.headlight);
        beaconSrc?.setData(trainGeo.beacon);
        segSrc?.setData(trainGeo.activeSegment);

        if (mode !== 'free') {
          const cam = camStateRef.current;

          // Street mode: dramatic low-altitude rooftop/street-level chase (pitch 79 deg, zoom ~17.7)!
          const leadMeters =
            mode === 'street'
              ? 68 + Math.min(60, v * 2.4)
              : mode === 'chase'
              ? 52 + Math.min(55, v * 2.5)
              : 0;

          const [tx, ty] = lngLatToLocalXY(currentPose.lng, currentPose.lat);
          const rad = (currentPose.bearingDeg * Math.PI) / 180;
          const [targetLng, targetLat] = localXYToLngLat(
            tx + Math.sin(rad) * leadMeters,
            ty + Math.cos(rad) * leadMeters
          );

          const targetBearing =
            mode === 'isometric' ? -24 : currentPose.bearingDeg;
          const targetPitch =
            mode === 'street' ? 79.5 : mode === 'chase' ? 63 : 54;
          const targetZoom =
            mode === 'street'
              ? 17.85 - Math.min(0.42, (v / 22) * 0.42)
              : mode === 'chase'
              ? 16.45 - Math.min(0.6, (v / 22) * 0.6)
              : 15.75;

          if (!cam.initialized) {
            cam.lng = targetLng;
            cam.lat = targetLat;
            cam.bearing = targetBearing;
            cam.pitch = targetPitch;
            cam.zoom = targetZoom;
            cam.initialized = true;
          } else {
            const posAlpha = 1 - Math.exp(-5.8 * dt);
            const rotAlpha = 1 - Math.exp(-3.0 * dt);
            cam.lng += (targetLng - cam.lng) * posAlpha;
            cam.lat += (targetLat - cam.lat) * posAlpha;
            cam.bearing =
              (cam.bearing + wrapAngleDeg(targetBearing - cam.bearing) * rotAlpha + 360) %
              360;
            cam.pitch += (targetPitch - cam.pitch) * rotAlpha;
            cam.zoom += (targetZoom - cam.zoom) * rotAlpha;
          }

          map.jumpTo({
            center: [cam.lng, cam.lat],
            bearing: cam.bearing,
            pitch: cam.pitch,
            zoom: cam.zoom,
          });
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // Re-sync camera smoothly when switching back from Free mode
  useEffect(() => {
    if (cameraMode !== 'free' && mapRef.current) {
      const center = mapRef.current.getCenter();
      camStateRef.current.lng = center.lng;
      camStateRef.current.lat = center.lat;
      camStateRef.current.bearing = mapRef.current.getBearing();
      camStateRef.current.pitch = mapRef.current.getPitch();
      camStateRef.current.zoom = mapRef.current.getZoom();
      camStateRef.current.initialized = true;
    }
  }, [cameraMode]);

  return (
    <div
      ref={containerRef}
      className="mrt-map-canvas"
      aria-label="3D Singapore Underground MRT Map"
    />
  );
}

export { EMPTY_FC };
