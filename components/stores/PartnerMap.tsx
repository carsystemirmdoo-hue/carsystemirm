"use client";

import { getPrimaryLocationCategory } from "@/lib/partner-stores";
import type {
  GeoJSONSource,
  LngLatBoundsLike,
  Map as MapLibreMap,
  Marker,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePrefersReducedMotion } from "@/components/motion/usePrefersReducedMotion";
import {
  hasPartnerCoordinates,
  type PartnerStore,
} from "@/lib/partner-stores";
import {
  loadCarsystemMapStyle,
  observeSiteTheme,
  startMapWhenNear,
  swapCarsystemMapTheme,
  readSiteTheme,
} from "@/components/map/carsystem-map-style";
import { collapseAttributionOnSmallMap, MAP_ATTRIBUTION_LOCALE } from "@/components/map/map-attribution";

// maplibre-gl (~800 KB) se učitava tek kada se mapa inicijalizuje, ne sa stranicom.
let maplibreLib: typeof import("maplibre-gl") | null = null;

function maplibre() {
  if (!maplibreLib) throw new Error("maplibre-gl nije učitan");
  return maplibreLib;
}
import mapStyles from "@/components/map/CarsystemMap.module.css";
import {
  getPartnerBounds,
  getPartnerMarkerCoordinateMap,
  toPartnerFeatureCollection,
} from "./partner-map-style";
import styles from "./StoresPage.module.css";

const SOURCE_ID = "partner-locations";
const PROBE_LAYER_ID = "partner-locations-probe";
// Nevidljiv simbol na mestu svake oznake: zauzima prostor pri raspoređivanju natpisa
// naselja (vidi applyMarkerAwareLabels), jer HTML oznake MapLibre ne vidi.
const COLLISION_LAYER_ID = "partner-locations-collision";
const COLLISION_IMAGE_ID = "partner-locations-collision-box";

// Approved search/filter camera: same fitBounds animation is reused for both
// the valid-result refit and the zero-result reset to Serbia coverage.
const REFIT_CAMERA = { duration: 500, padding: 56, maxZoom: 10 } as const;

// Selected partner framing: street/neighbourhood context around the exact
// address, using the same approved easeTo camera move.
const SELECTED_ZOOM = 14;

export function PartnerMap({
  badgeLabel = "Partnerska mreža · Srbija",
  className = styles.locatorCanvas,
  cooperativeGestures = false,
  hoveredId,
  onError,
  onReady,
  onSelect,
  origin = null,
  originLabel = "Vaša lokacija",
  selectedId,
  selectedZoom = SELECTED_ZOOM,
  stores,
  visibleIds,
}: {
  badgeLabel?: string;
  className?: string;
  cooperativeGestures?: boolean;
  hoveredId: string;
  onError: () => void;
  onReady: () => void;
  onSelect: (storeId: string) => void;
  /** Korisnikova lokacija posle „Koristite svoju lokaciju“: marker „Vi“ i kadar sa najbližima. */
  origin?: { lat: number; lng: number } | null;
  /** Naziv polazne tačke (izabrano mesto ili „Vaša lokacija“). */
  originLabel?: string;
  selectedId: string;
  /** Zum pri izboru lokacije; na početnoj je pregledan, da ostale lokacije ostanu vidljive. */
  selectedZoom?: number;
  stores: PartnerStore[];
  visibleIds: Set<string>;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const clusterMarkersRef = useRef<globalThis.Map<string, Marker>>(new globalThis.Map());
  const dimmedMarkersRef = useRef<globalThis.Map<string, Marker>>(new globalThis.Map());
  const selectedIdRef = useRef(selectedId);
  const hoveredIdRef = useRef(hoveredId);
  const lastCameraTargetRef = useRef(selectedId);
  const lastVisibleCountRef = useRef<number | null>(null);
  const visibleIdsRef = useRef(visibleIds);
  const onSelectRef = useRef(onSelect);
  const prefersReducedMotion = usePrefersReducedMotion();
  const reducedMotionRef = useRef(prefersReducedMotion);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");

  const storesWithCoords = useMemo(
    () => stores.filter(hasPartnerCoordinates),
    [stores],
  );
  const markerCoordinates = useMemo(
    () => getPartnerMarkerCoordinateMap(storesWithCoords),
    [storesWithCoords],
  );
  const visibleStores = useMemo(
    () => storesWithCoords.filter((store) => visibleIds.has(store.id)),
    [storesWithCoords, visibleIds],
  );

  selectedIdRef.current = selectedId;
  hoveredIdRef.current = hoveredId;
  visibleIdsRef.current = visibleIds;
  onSelectRef.current = onSelect;
  reducedMotionRef.current = prefersReducedMotion;

  /* ---------- init ---------- */

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    let disposed = false;
    let map: MapLibreMap | null = null;
    let disconnectTheme: (() => void) | null = null;
    let stopAttribution: (() => void) | null = null;
    const storesById = new globalThis.Map(storesWithCoords.map((store) => [store.id, store]));

    function markerElement(store: PartnerStore) {
      const element = document.createElement("button");
      element.type = "button";
      element.className = mapStyles.mapMarker;
      // Oblik markera nosi grupu: Gde kupiti / Servisi i lakirnice / Ostali partneri.
      element.dataset.category = getPrimaryLocationCategory(store);
      element.setAttribute("aria-label", `Izaberite lokaciju ${store.name}, ${store.city}`);
      element.addEventListener("click", (event) => {
        event.stopPropagation();
        onSelectRef.current(store.id);
      });
      return element;
    }

    function syncMarkerState() {
      clusterMarkersRef.current.forEach((marker, key) => {
        if (!key.startsWith("store-")) return;
        const storeId = key.slice(6);
        const element = marker.getElement();
        const selected = storeId === selectedIdRef.current;
        element.classList.toggle(mapStyles.mapMarkerSelected, selected);
        // Izbor se čuje, ne samo vidi (2026-12-08); lista pored mape već ima aria-pressed.
        element.setAttribute("aria-pressed", String(selected));
        element.classList.toggle(mapStyles.mapMarkerHover, storeId === hoveredIdRef.current);
      });
    }

    function updateClusterMarkers(activeMap: MapLibreMap) {
      const source = activeMap.getSource(SOURCE_ID);
      if (!source) return;

      const features = activeMap.querySourceFeatures(SOURCE_ID);
      const seen = new Set<string>();
      const markers = clusterMarkersRef.current;

      features.forEach((feature) => {
        if (feature.geometry.type !== "Point") return;
        const coordinates = feature.geometry.coordinates as [number, number];
        const props = feature.properties as Record<string, unknown>;
        const isCluster = Boolean(props.cluster);
        const key = isCluster ? `cluster-${props.cluster_id}` : `store-${props.id}`;

        if (seen.has(key)) return;
        seen.add(key);

        let marker = markers.get(key);
        if (!marker) {
          if (isCluster) {
            const element = document.createElement("button");
            element.type = "button";
            element.className = styles.mapCluster;
            element.textContent = String(props.point_count);
            element.setAttribute(
              "aria-label",
              `Grupa od ${props.point_count} lokacija, kliknite za približavanje`,
            );
            const clusterId = props.cluster_id as number;
            element.addEventListener("click", async (event) => {
              event.stopPropagation();
              const geoSource = activeMap.getSource(SOURCE_ID) as GeoJSONSource;
              const zoom = await geoSource.getClusterExpansionZoom(clusterId);
              if (reducedMotionRef.current) {
                activeMap.jumpTo({ center: coordinates, zoom });
              } else {
                activeMap.easeTo({ center: coordinates, zoom, duration: 450 });
              }
            });
            marker = new (maplibre().Marker)({ element }).setLngLat(coordinates);
          } else {
            const store = storesById.get(String(props.id));
            if (!store) return;
            marker = new (maplibre().Marker)({ element: markerElement(store) }).setLngLat(
              coordinates,
            );
          }
          marker.addTo(activeMap);
          markers.set(key, marker);
        } else {
          marker.setLngLat(coordinates);
          if (isCluster) {
            marker.getElement().textContent = String(props.point_count);
          }
        }
      });

      markers.forEach((marker, key) => {
        if (seen.has(key)) return;
        marker.remove();
        markers.delete(key);
      });

      syncMarkerState();
    }

    function ensureSource(activeMap: MapLibreMap) {
      if (activeMap.getSource(SOURCE_ID)) return;

      activeMap.addSource(SOURCE_ID, {
        type: "geojson",
        data: toPartnerFeatureCollection(
          storesWithCoords.filter((store) => visibleIdsRef.current.has(store.id)),
          storesWithCoords,
        ),
        cluster: true,
        clusterMaxZoom: 11,
        clusterRadius: 42,
      });

      // Invisible probe layer keeps the GeoJSON source loaded so
      // querySourceFeatures returns clusters for the DOM markers.
      activeMap.addLayer({
        id: PROBE_LAYER_ID,
        type: "circle",
        source: SOURCE_ID,
        paint: { "circle-radius": 0, "circle-opacity": 0 },
      });

      if (!activeMap.hasImage(COLLISION_IMAGE_ID)) {
        // 32 × 32 providnih piksela; veličina grupe (30 px) i pojedinačne oznake (~18 px).
        activeMap.addImage(COLLISION_IMAGE_ID, { width: 32, height: 32, data: new Uint8Array(32 * 32 * 4) });
      }
      activeMap.addLayer({
        id: COLLISION_LAYER_ID,
        type: "symbol",
        source: SOURCE_ID,
        layout: {
          "icon-image": COLLISION_IMAGE_ID,
          "icon-size": ["case", ["has", "point_count"], 0.9, 0.55],
          "icon-allow-overlap": true,
          "icon-ignore-placement": false,
        },
        paint: { "icon-opacity": 0 },
      });
    }

    async function init() {
      try {
        const [{ default: maplibregl }, style] = await Promise.all([
          import("maplibre-gl"),
          loadCarsystemMapStyle(readSiteTheme()),
        ]);
        maplibreLib = maplibregl;
        if (disposed || !containerRef.current) return;

        const bounds = getPartnerBounds(storesWithCoords);

        map = new maplibregl.Map({
          container: containerRef.current,
          style,
          center: [20.6, 44.2],
          zoom: 6,
          attributionControl: { compact: true },
          cooperativeGestures,
          // Jedinstveno ime regiona platna (podrazumevano „Map”, isto kao mapa centrale).
          locale: { "Map.Title": "Mapa partnerske mreže", ...MAP_ATTRIBUTION_LOCALE },
        });
        mapRef.current = map;
        // Natpis izvora je vidljiv od kreiranja mape; pet sekundi se računa od tog trenutka.
        stopAttribution = collapseAttributionOnSmallMap(map);

        map.addControl(new (maplibre().NavigationControl)({ showCompass: false }), "top-right");

        if (bounds) {
          map.fitBounds(bounds as LngLatBoundsLike, { animate: false, padding: 56, maxZoom: 9 });
        }

        map.on("load", () => {
          if (disposed || !map) return;
          ensureSource(map);
          updateClusterMarkers(map);
          setStatus("ready");
          onReady();
        });

        // After a theme-driven setStyle the sources are dropped; re-add them
        // once the new style is in place so the swap preserves all state.
        // "idle" backstops the styledata race when frames are throttled.
        map.on("styledata", () => {
          if (disposed || !map || !map.isStyleLoaded()) return;
          ensureSource(map);
        });

        map.on("idle", () => {
          if (disposed || !map || !map.isStyleLoaded()) return;
          ensureSource(map);
        });

        map.on("render", () => {
          if (disposed || !map || !map.getSource(SOURCE_ID)) return;
          updateClusterMarkers(map);
        });

        map.on("error", (event) => {
          // Tile-level errors are non-fatal; only fail hard when the map never
          // finished loading its style.
          if (!map || map.loaded()) return;
          console.error("PartnerMap error", event.error);
          setStatus((current) => {
            if (current !== "loading") return current;
            onError();
            return "error";
          });
        });

        disconnectTheme = observeSiteTheme(async (theme) => {
          const activeMap = mapRef.current;
          if (!activeMap) return;
          try {
            await swapCarsystemMapTheme(activeMap, theme);
          } catch (error) {
            console.error("PartnerMap theme swap failed", error);
          }
        });
      } catch (error) {
        console.error("PartnerMap init failed", error);
        if (!disposed) {
          setStatus("error");
          onError();
        }
      }
    }

    // Kao CompanyLocationMap: mapa (maplibre-gl, stil, fontovi, pločice ≈ 0,5 MB) se pokreće tek
    // kada se približi ekranu. Na /prodavnice je odmah vidljiva; na početnoj je ispod prvog ekrana.
    const shell = containerRef.current;
    const stopWaiting = shell ? startMapWhenNear(shell, () => void init()) : null;
    if (!shell) void init();

    const clusterMarkers = clusterMarkersRef.current;
    const dimmedMarkers = dimmedMarkersRef.current;

    return () => {
      disposed = true;
      stopWaiting?.();
      disconnectTheme?.();
      stopAttribution?.();
      clusterMarkers.forEach((marker) => marker.remove());
      clusterMarkers.clear();
      dimmedMarkers.forEach((marker) => marker.remove());
      dimmedMarkers.clear();
      mapRef.current?.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- filtered set → source data + dimmed markers + camera ---------- */

  useEffect(() => {
    const map = mapRef.current;
    if (!map || status !== "ready") return;

    const source = map.getSource(SOURCE_ID) as GeoJSONSource | undefined;
    if (source) {
      source.setData(toPartnerFeatureCollection(visibleStores, storesWithCoords));
    }

    // Stores excluded by search/filter stay in place at reduced opacity
    // instead of disappearing.
    const dimmed = dimmedMarkersRef.current;
    const nextDimmedIds = new Set(
      storesWithCoords
        .filter((store) => !visibleIds.has(store.id))
        .map((store) => store.id),
    );

    dimmed.forEach((marker, id) => {
      if (nextDimmedIds.has(id)) return;
      marker.remove();
      dimmed.delete(id);
    });

    nextDimmedIds.forEach((id) => {
      if (dimmed.has(id)) return;
      const store = storesWithCoords.find((item) => item.id === id);
      if (!store) return;
      const element = document.createElement("span");
      element.className = `${mapStyles.mapMarker} ${mapStyles.mapMarkerDimmed}`;
      element.dataset.category = getPrimaryLocationCategory(store);
      element.setAttribute("aria-hidden", "true");
      const marker = new (maplibre().Marker)({ element })
        .setLngLat(markerCoordinates.get(store.id) ?? [store.longitude, store.latitude])
        .addTo(map);
      dimmed.set(id, marker);
    });

    const previousVisibleCount = lastVisibleCountRef.current;
    lastVisibleCountRef.current = visibleStores.length;

    const bounds = getPartnerBounds(visibleStores);
    if (bounds) {
      map.fitBounds(bounds as LngLatBoundsLike, {
        animate: !prefersReducedMotion,
        ...REFIT_CAMERA,
      });
    } else if (visibleStores.length === 0 && previousVisibleCount !== 0) {
      // Zero-result state: breathe back out to the initial Serbia coverage
      // with the exact same approved refit animation. Only on the transition
      // into zero results — continued typing at zero must not restart it.
      const fullBounds = getPartnerBounds(storesWithCoords);
      if (fullBounds) {
        map.fitBounds(fullBounds as LngLatBoundsLike, {
          animate: !prefersReducedMotion,
          ...REFIT_CAMERA,
        });
      }
    }
  }, [
    markerCoordinates,
    prefersReducedMotion,
    status,
    storesWithCoords,
    visibleIds,
    visibleStores,
  ]);

  /* ---------- hover sync (visual emphasis only, never the camera) ---------- */

  useEffect(() => {
    if (status !== "ready") return;

    clusterMarkersRef.current.forEach((marker, key) => {
      if (!key.startsWith("store-")) return;
      marker
        .getElement()
        .classList.toggle(mapStyles.mapMarkerHover, key.slice(6) === hoveredId);
    });
  }, [hoveredId, status]);

  /* ---------- selection → marker state + camera ---------- */

  useEffect(() => {
    const map = mapRef.current;
    if (!map || status !== "ready") return;

    clusterMarkersRef.current.forEach((marker, key) => {
      if (!key.startsWith("store-")) return;
      const element = marker.getElement();
      const selected = key.slice(6) === selectedId;
      element.classList.toggle(mapStyles.mapMarkerSelected, selected);
      if (element.tagName === "BUTTON") element.setAttribute("aria-pressed", String(selected));
    });

    // Camera moves only on an explicit selection change, never on re-renders.
    if (selectedId === lastCameraTargetRef.current) return;
    lastCameraTargetRef.current = selectedId;

    const store = storesWithCoords.find((item) => item.id === selectedId);
    if (!store) return;

    const center = markerCoordinates.get(store.id) ?? [store.longitude, store.latitude];
    const zoom = Math.max(map.getZoom(), selectedZoom);

    if (prefersReducedMotion) {
      map.jumpTo({ center, zoom });
    } else {
      map.easeTo({ center, zoom, duration: 500 });
    }
  }, [markerCoordinates, prefersReducedMotion, selectedId, selectedZoom, status, storesWithCoords]);

  /* ---------- korisnikova lokacija → marker „Vi“ + kadar sa najbližim lokacijama ---------- */

  useEffect(() => {
    const map = mapRef.current;
    if (!map || status !== "ready" || !origin) return;

    const element = document.createElement("span");
    element.className = mapStyles.mapMarkerOrigin;
    element.setAttribute("aria-hidden", "true");
    element.title = originLabel;
    const marker = new (maplibre().Marker)({ element }).setLngLat([origin.lng, origin.lat]).addTo(map);

    // Kadar: korisnik + pet najbližih lokacija, da se vidi okolina, ne samo jedna tačka.
    const nearest = storesWithCoords
      .map((store) => ({
        store,
        d: (store.latitude - origin.lat) ** 2 + ((store.longitude - origin.lng) * Math.cos((origin.lat * Math.PI) / 180)) ** 2,
      }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 5);
    const lngs = [origin.lng, ...nearest.map((item) => item.store.longitude)];
    const lats = [origin.lat, ...nearest.map((item) => item.store.latitude)];
    map.fitBounds(
      [
        [Math.min(...lngs), Math.min(...lats)],
        [Math.max(...lngs), Math.max(...lats)],
      ] as LngLatBoundsLike,
      { padding: 56, maxZoom: 11, duration: prefersReducedMotion ? 0 : 600 },
    );
    lastCameraTargetRef.current = selectedIdRef.current;

    return () => {
      marker.remove();
    };
  }, [origin, originLabel, prefersReducedMotion, status, storesWithCoords]);

  return (
    <div className={`${mapStyles.mapCanvasShell} ${className}`}>
      {/* Bez role="presentation": u mapi su markeri-dugmad koja primaju fokus. */}
      <div className={mapStyles.mapCanvas} ref={containerRef} />
      {status === "loading" ? (
        <div className={mapStyles.mapLoading} aria-hidden="true">
          <span />
        </div>
      ) : null}
      <span className={mapStyles.mapBadge} aria-hidden="true">
        {badgeLabel}
      </span>
    </div>
  );
}
