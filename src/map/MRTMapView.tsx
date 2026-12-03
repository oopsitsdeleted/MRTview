import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef } from 'react';
import { buildTrainRenderGeoJSON } from '../track/spline';
import type { ActiveRoute, MrtNetworkData, TrackPose } from '../track/types';
import {
  BuildingAvoidingCameraDirector,
  extractObstaclesFromFeatures,
} from './cameraDirector';
import {
  buildSingapore3DStyle,
  buildZoneBuildingPatterns,
  type MapProvider,
  type VisualTheme,
} from './styles';
import type { SgZoneType } from './zoning';
import {
  getSgTextureImageData,
  registerSgTextures,
  SG_TEXTURE_IDS,
  type SgTextureId,
} from './textures';

export type CameraMode = 'street' | 'chase' | 'isometric' | 'free';

export interface CameraDirectorStatus {
  sideOffsetDeg: number;
  trainUnderBuilding: boolean;
  avoidingBuilding: boolean;
}

interface MRTMapViewProps {
  network: MrtNetworkData;
  route: ActiveRoute;
  pose: TrackPose;
  speedMps: number;
  theme: VisualTheme;
  mapProvider: MapProvider;
  zoneType: SgZoneType;
  cameraMode: CameraMode;
  jumpNonce: number;
  onUserDragFree: () => void;
  onCameraStatusChange?: (status: CameraDirectorStatus) => void;
}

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
 * 60 FPS WebGL 2 MapLibre GL 3D Underground MRT Viewer with:
 * - Smart building-avoiding cinematic camera director
 * - Textured Singapore skyline (CBD, HDB, condos, shophouses) + rooftop caps
 * - Sculpted, line-authentic Singapore MRT rolling stock with textured windows
 */
export function MRTMapView({
  network,
  route,
  pose,
  speedMps,
  theme,
  mapProvider,
  zoneType,
  cameraMode,
  jumpNonce,
  onUserDragFree,
  onCameraStatusChange,
}: MRTMapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleReadyRef = useRef(false);
  const directorRef = useRef<BuildingAvoidingCameraDirector>(
    new BuildingAvoidingCameraDirector()
  );

  const latestRef = useRef({
    network,
    route,
    pose,
    speedMps,
    theme,
    mapProvider,
    cameraMode,
    onUserDragFree,
    onCameraStatusChange,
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
    onCameraStatusChange,
  };

  /** Attach all custom MRT underground tunnel, station, and sculpted 3D rolling-stock layers */
  const attachOverlayLayers = (map: maplibregl.Map) => {
    registerSgTextures(map);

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
    addOrUpdateSource('mrt-train-windows', trainGeo.carriageWindows);
    addOrUpdateSource('mrt-train-beacon', trainGeo.beacon);

    // Insert underground tunnel lines UNDER 3D buildings so skyscrapers rise above the rails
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
            'fill-color': isNight ? '#38bdf8' : '#fef08a',
            'fill-opacity': isNight ? 0.36 : 0.32,
          },
        },
        buildingsLayerId
      );
    }

    // 1. Textured MRT cabin window & sliding-door side band (rendered just below roof cap!)
    if (!map.getLayer('mrt-train-windows-3d')) {
      map.addLayer({
        id: 'mrt-train-windows-3d',
        type: 'fill-extrusion',
        source: 'mrt-train-windows',
        paint: {
          'fill-extrusion-pattern': ['get', 'textureId'],
          'fill-extrusion-base': ['get', 'base'],
          'fill-extrusion-height': ['get', 'height'],
          'fill-extrusion-opacity': 0.98,
        },
      });
    }

    // 2. Sculpted MRT train body (chassis, authentic livery stripes, metallic roof, twin HVAC pods,
    //    inter-car gangways, black cab windshields, LED headlights & red taillights)
    if (!map.getLayer('mrt-train-3d')) {
      map.addLayer({
        id: 'mrt-train-3d',
        type: 'fill-extrusion',
        source: 'mrt-train-carriages',
        paint: {
          'fill-extrusion-color': ['get', 'color'],
          'fill-extrusion-base': ['get', 'base'],
          'fill-extrusion-height': ['get', 'height'],
          'fill-extrusion-opacity': 0.98,
        },
      });
    }

    // Slender translucent X-ray surface locator spire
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
          'fill-extrusion-opacity': isNight ? 0.32 : 0.24,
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
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 10, 17, 24],
          'circle-color': activeRoute.line.accentColor,
          'circle-opacity': isNight ? 0.24 : 0.18,
          'circle-stroke-width': 2.2,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-opacity': 0.88,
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
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 6, 17, 14],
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
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 3.5, 17, 6.5],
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
          'text-halo-color':
            isNight || isSat ? 'rgba(6, 10, 20, 0.92)' : '#ffffff',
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
      style: buildSingapore3DStyle(theme, mapProvider, zoneType),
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

    // Lazily supply procedural Singapore textures whenever MapLibre requests them
    map.on('styleimagemissing', (e) => {
      if ((SG_TEXTURE_IDS as readonly string[]).includes(e.id)) {
        map.addImage(e.id, getSgTextureImageData(e.id as SgTextureId), {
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
    map.setStyle(buildSingapore3DStyle(theme, mapProvider, zoneType), {
      diff: false,
    });
  }, [theme, mapProvider, zoneType]);

  // Live zero-flicker district-zone building texture swap when crossing Singapore zones!
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current || mapProvider !== 'satellite-3d') return;
    const { facadePattern, rooftopPattern } = buildZoneBuildingPatterns(
      theme,
      zoneType
    );
    if (map.getLayer('sg-3d-buildings')) {
      map.setPaintProperty(
        'sg-3d-buildings',
        'fill-extrusion-pattern',
        facadePattern
      );
    }
    if (map.getLayer('sg-3d-rooftops')) {
      map.setPaintProperty(
        'sg-3d-rooftops',
        'fill-extrusion-pattern',
        rooftopPattern
      );
    }
  }, [zoneType, theme, mapProvider]);

  // Snap camera immediately when user clicks Jump to Station / Next Stn
  useEffect(() => {
    if (jumpNonce > 0) {
      directorRef.current.reset();
    }
  }, [jumpNonce]);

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

    directorRef.current.reset();
  }, [network, route]);

  // Smooth 60 FPS sculpted train update + smart building-avoiding cinematic camera director
  useEffect(() => {
    let rafId = 0;
    let lastFrameMs = performance.now();
    let lastObstacleScanMs = 0;
    let lastStatusEmitMs = 0;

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
          onCameraStatusChange: emitStatus,
        } = latestRef.current;

        const trainGeo = buildTrainRenderGeoJSON(
          activeRoute,
          currentPose.segmentIndex,
          currentPose.s,
          v
        );

        (
          map.getSource('mrt-train-carriages') as
            | maplibregl.GeoJSONSource
            | undefined
        )?.setData(trainGeo.carriages);
        (
          map.getSource('mrt-train-windows') as
            | maplibregl.GeoJSONSource
            | undefined
        )?.setData(trainGeo.carriageWindows);
        (
          map.getSource('mrt-headlight') as maplibregl.GeoJSONSource | undefined
        )?.setData(trainGeo.headlight);
        (
          map.getSource('mrt-train-beacon') as
            | maplibregl.GeoJSONSource
            | undefined
        )?.setData(trainGeo.beacon);
        (
          map.getSource('mrt-active-segment') as
            | maplibregl.GeoJSONSource
            | undefined
        )?.setData(trainGeo.activeSegment);

        if (mode !== 'free') {
          const director = directorRef.current;

          // Scan loaded 3D building footprints around the train at ~4.5 Hz
          if (
            (mode === 'street' || mode === 'chase') &&
            nowMs - lastObstacleScanMs >= 220
          ) {
            lastObstacleScanMs = nowMs;
            try {
              const rawFeatures = map.querySourceFeatures('openfreemap', {
                sourceLayer: 'building',
              });
              const obstacles = extractObstaclesFromFeatures(
                rawFeatures,
                currentPose.lng,
                currentPose.lat,
                280
              );
              director.evaluateObstacles(
                currentPose.lng,
                currentPose.lat,
                currentPose.bearingDeg,
                v,
                obstacles,
                mode
              );
            } catch {
              // Vector tiles may still be streaming on initial load
            }
          }

          const cam = director.step(
            currentPose.lng,
            currentPose.lat,
            currentPose.bearingDeg,
            v,
            mode,
            dt
          );

          map.jumpTo({
            center: [cam.targetLng, cam.targetLat],
            bearing: cam.bearingDeg,
            pitch: cam.pitchDeg,
            zoom: cam.zoom,
          });

          if (emitStatus && nowMs - lastStatusEmitMs >= 200) {
            lastStatusEmitMs = nowMs;
            emitStatus({
              sideOffsetDeg: cam.sideOffsetDeg,
              trainUnderBuilding: cam.trainUnderBuilding,
              avoidingBuilding: cam.avoidingBuilding,
            });
          }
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
      directorRef.current.syncFromMap(
        center.lng,
        center.lat,
        mapRef.current.getBearing(),
        mapRef.current.getPitch(),
        mapRef.current.getZoom()
      );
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
