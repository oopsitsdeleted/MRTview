const GMAPS_KEY_STORAGE = 'mrtview_google_maps_api_key_v1';

/** Return user-saved Google Maps API key (localStorage) or build-time env key */
export function getStoredGoogleMapsKey(): string {
  try {
    const saved = localStorage.getItem(GMAPS_KEY_STORAGE)?.trim();
    if (saved) return saved;
  } catch {
    // Ignore storage access errors
  }
  const envKey = (
    import.meta.env?.VITE_GOOGLE_MAPS_API_KEY as string | undefined
  )?.trim();
  return envKey || '';
}

export function setStoredGoogleMapsKey(key: string): void {
  try {
    const trimmed = key.trim();
    if (trimmed) {
      localStorage.setItem(GMAPS_KEY_STORAGE, trimmed);
    } else {
      localStorage.removeItem(GMAPS_KEY_STORAGE);
    }
  } catch {
    // Ignore storage access errors
  }
}

export interface GoogleMaps3DLibrary {
  Map3DElement: new (options?: Record<string, unknown>) => HTMLElement & {
    center: { lat: number; lng: number; altitude?: number };
    heading: number;
    tilt: number;
    range: number;
    mode?: string;
    defaultUIHidden?: boolean;
    append: (...nodes: Node[]) => void;
  };
  Polyline3DElement: new (options?: Record<string, unknown>) => HTMLElement & {
    path?: Array<{ lat: number; lng: number; altitude?: number }>;
    coordinates?: Array<{ lat: number; lng: number; altitude?: number }>;
    strokeColor?: string;
    strokeWidth?: number;
    altitudeMode?: string;
    extruded?: boolean;
    drawsOccludedSegments?: boolean;
  };
  Polygon3DElement: new (options?: Record<string, unknown>) => HTMLElement & {
    path?: Array<{ lat: number; lng: number; altitude?: number }>;
    outerCoordinates?: Array<{ lat: number; lng: number; altitude?: number }>;
    fillColor?: string;
    strokeColor?: string;
    strokeWidth?: number;
    altitudeMode?: string;
    extruded?: boolean;
    drawsOccludedSegments?: boolean;
  };
  Model3DElement?: new (options?: Record<string, unknown>) => HTMLElement & {
    src?: string;
    position?: { lat: number; lng: number; altitude?: number };
    orientation?: { heading: number; tilt: number; roll: number };
    scale?: number | { x: number; y: number; z: number };
    altitudeMode?: string;
  };
  Marker3DElement?: new (options?: Record<string, unknown>) => HTMLElement & {
    position?: { lat: number; lng: number; altitude?: number };
    label?: string;
    altitudeMode?: string;
    extruded?: boolean;
  };
}

let loadedKey: string | null = null;
let loadPromise: Promise<GoogleMaps3DLibrary> | null = null;

/**
 * Dynamically load Google Maps JS API (`maps3d` Photorealistic 3D Tiles) on demand.
 * Keeps bundle size zero for users without a Google Cloud API key.
 */
export function loadGoogleMaps3DLibrary(
  apiKey: string
): Promise<GoogleMaps3DLibrary> {
  const key = apiKey.trim();
  if (!key) {
    return Promise.reject(new Error('Missing Google Maps API key.'));
  }

  if (loadPromise && loadedKey === key) {
    return loadPromise;
  }

  loadedKey = key;
  loadPromise = new Promise<GoogleMaps3DLibrary>((resolve, reject) => {
    const win = window as unknown as {
      google?: {
        maps?: {
          importLibrary?: (name: string) => Promise<unknown>;
        };
      };
      gm_authFailure?: () => void;
    };

    const finishImport = async () => {
      try {
        if (!win.google?.maps?.importLibrary) {
          throw new Error(
            'Google Maps 3D library failed to initialize. Check that Maps JavaScript API & Map Tiles API are enabled for your key.'
          );
        }
        const lib = (await win.google.maps.importLibrary(
          'maps3d'
        )) as GoogleMaps3DLibrary;
        if (!lib?.Map3DElement) {
          throw new Error(
            'Map3DElement is unavailable. Ensure billing & Map Tiles API are enabled on your Google Cloud project.'
          );
        }
        resolve(lib);
      } catch (err) {
        loadPromise = null;
        reject(
          err instanceof Error
            ? err
            : new Error('Failed to import Google Maps 3D library.')
        );
      }
    };

    // If Google Maps JS is already loaded for this key, just import `maps3d`
    if (win.google?.maps?.importLibrary) {
      void finishImport();
      return;
    }

    // Remove any stale script from an earlier invalid key
    const existing = document.getElementById('mrtview-gmaps-script');
    if (existing) existing.remove();

    win.gm_authFailure = () => {
      loadPromise = null;
      reject(
        new Error(
          'Google Maps rejected this API key (check HTTP referrer restrictions, billing, and Map Tiles API).'
        )
      );
    };

    const script = document.createElement('script');
    script.id = 'mrtview-gmaps-script';
    script.async = true;
    script.defer = true;
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(
      key
    )}&v=beta&loading=async&libraries=maps3d`;

    script.onload = () => {
      void finishImport();
    };
    script.onerror = () => {
      loadPromise = null;
      reject(
        new Error(
          'Network error loading Google Maps 3D script. Are you offline?'
        )
      );
    };

    document.head.appendChild(script);
  });

  return loadPromise;
}
