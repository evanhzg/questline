"use client";

// A library build in 3D (5.11): turn it by dragging, zoom with the wheel or a pinch, and build it layer
// by layer, bottom up, with the new blocks of each layer counted and the ones below dimmed. The pack's
// own textures come from /api/atmons/textures; a block without one is a plain colour.
import { useEffect, useMemo, useRef, useState } from "react";
import type { StructureView } from "@/lib/structures";
import { layerParts, structureFaces } from "@/lib/structure-mesh";

type Three = typeof import("three");
type Stage = {
  T: Three;
  renderer: import("three").WebGLRenderer;
  scene: import("three").Scene;
  camera: import("three").PerspectiveCamera;
  controls: import("three/examples/jsm/controls/OrbitControls.js").OrbitControls;
  meshes: import("three").Group;
  textures: Map<string, import("three").Texture>;
  draw: () => void;
  home: () => void;
  dispose: () => void;
};

const MISSING = "#8a8f98";

const textureUrl = (pack: string, t: string) =>
  `/api/atmons/textures?pack=${encodeURIComponent(pack)}&t=${encodeURIComponent(t)}`;

export function StructureViewer({
  view,
  packId,
  title,
}: {
  view: StructureView;
  packId: string;
  title: string;
}) {
  const s = view.structure;
  const layers = s.size[1];
  const mount = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  /** Textures the site could not give: drawn as a plain colour. */
  const missing = useRef(new Set<string>());
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [stepping, setStepping] = useState(false);
  const [layer, setLayer] = useState(0);
  const parts = useMemo(() => layerParts(s, view.names, layer), [s, view.names, layer]);

  // The scene, once.
  useEffect(() => {
    let gone = false;
    (async () => {
      const T = await import("three");
      const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
      const el = mount.current;
      if (gone || !el) return;
      let renderer: import("three").WebGLRenderer;
      try {
        renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
      } catch {
        setFailed("This browser cannot draw 3D (WebGL is off).");
        return;
      }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      el.appendChild(renderer.domElement);
      const scene = new T.Scene();
      const camera = new T.PerspectiveCamera(40, 1, 0.1, 1000);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = false;
      const meshes = new T.Group();
      scene.add(meshes);
      const [sx, sy, sz] = s.size;
      const reach = Math.max(sx, sy, sz);
      controls.minDistance = 1;
      controls.maxDistance = reach * 6;
      const draw = () => renderer.render(scene, camera);
      const home = () => {
        const d = reach * 1.6 + 2;
        camera.position.set(d * 0.8, sy / 2 + d * 0.7, d);
        controls.target.set(0, sy / 2, 0);
        controls.update();
        draw();
      };
      const fit = () => {
        const w = el.clientWidth;
        const h = el.clientHeight;
        renderer.setSize(w, h, false);
        camera.aspect = w / Math.max(h, 1);
        camera.updateProjectionMatrix();
        draw();
      };
      const resize = new ResizeObserver(fit);
      resize.observe(el);
      controls.addEventListener("change", draw);
      const textures = new Map<string, import("three").Texture>();
      stage.current = {
        T,
        renderer,
        scene,
        camera,
        controls,
        meshes,
        textures,
        draw,
        home,
        dispose: () => {
          resize.disconnect();
          controls.dispose();
          for (const m of meshes.children as import("three").Mesh[]) {
            m.geometry.dispose();
            (m.material as import("three").Material).dispose();
          }
          for (const t of textures.values()) t.dispose();
          renderer.dispose();
          renderer.domElement.remove();
        },
      };
      fit();
      home();
      setReady(true);
    })().catch(() => setFailed("The 3D view could not start."));
    return () => {
      gone = true;
      stage.current?.dispose();
      stage.current = null;
    };
  }, [s.size]);

  // The blocks, again whenever the step changes.
  useEffect(() => {
    const st = stage.current;
    if (!ready || !st) return;
    const { T, meshes, textures, draw } = st;
    for (const m of [...meshes.children] as import("three").Mesh[]) {
      m.geometry.dispose();
      (m.material as import("three").Material).dispose();
      meshes.remove(m);
    }
    const groups = structureFaces(s, view.looks, stepping ? { upTo: layer, current: layer } : {});
    const loader = new T.TextureLoader();
    for (const g of groups) {
      const geo = new T.BufferGeometry();
      geo.setAttribute("position", new T.Float32BufferAttribute(g.positions, 3));
      geo.setAttribute("uv", new T.Float32BufferAttribute(g.uvs, 2));
      // The shading and tints are screen colours; three.js mixes in linear light.
      geo.setAttribute(
        "color",
        new T.Float32BufferAttribute(
          g.colors.map((c) => c ** 2.2),
          3,
        ),
      );
      const mat = new T.MeshBasicMaterial({
        vertexColors: true,
        side: g.cross ? T.DoubleSide : T.FrontSide,
        alphaTest: g.liquid ? 0 : 0.5,
        transparent: Boolean(g.liquid),
        opacity: g.liquid ? 0.75 : 1,
        depthWrite: !g.liquid,
      });
      if (g.tex && missing.current.has(g.tex)) {
        mat.color.set(MISSING);
      } else if (g.tex) {
        const path = g.tex;
        let tex = textures.get(path);
        if (!tex) {
          tex = loader.load(
            textureUrl(packId, g.tex),
            (t) => {
              // An animated texture is a strip of frames: show the first.
              const img = t.image as { width: number; height: number };
              if (img.height > img.width) {
                t.repeat.set(1, img.width / img.height);
                t.offset.set(0, 1 - img.width / img.height);
              }
              stage.current?.draw();
            },
            undefined,
            () => {
              // No texture after all: a plain colour, now and on every later step.
              missing.current.add(path);
              const now = stage.current;
              if (!now) return;
              for (const m of now.meshes.children as import("three").Mesh[]) {
                const used = m.material as import("three").MeshBasicMaterial;
                if (used.map !== now.textures.get(path)) continue;
                used.map = null;
                used.color.set(MISSING);
                used.needsUpdate = true;
              }
              now.draw();
            },
          );
          tex.magFilter = T.NearestFilter;
          tex.minFilter = T.NearestFilter;
          tex.generateMipmaps = false;
          tex.colorSpace = T.SRGBColorSpace;
          textures.set(path, tex);
        }
        mat.map = tex;
      } else if (g.color) {
        mat.color.set(new T.Color().setStyle(g.color));
      }
      meshes.add(new T.Mesh(geo, mat));
    }
    draw();
  }, [ready, s, view.looks, packId, stepping, layer]);

  const step = (n: number) => setLayer((l) => Math.min(layers - 1, Math.max(0, l + n)));
  const label = `${title} in 3D: drag to turn, scroll or pinch to zoom, right-drag to move.`;

  return (
    <section className="structure" aria-label={`${title} in 3D`}>
      <div className="viewer" ref={mount} role="img" aria-label={label}>
        {failed && <p className="summary">{failed}</p>}
        {!ready && !failed && <p className="hint">Loading the 3D view…</p>}
      </div>
      <div className="viewer-bar">
        <div className="choices" role="group" aria-label="Show">
          <button type="button" aria-pressed={!stepping} onClick={() => setStepping(false)}>
            Whole build
          </button>
          <button
            type="button"
            aria-pressed={stepping}
            onClick={() => {
              setStepping(true);
              setLayer(0);
            }}
          >
            Layer by layer
          </button>
        </div>
        <button type="button" className="btn ghost small" onClick={() => stage.current?.home()}>
          Reset view
        </button>
        <small className="hint">
          {s.size[0]} × {s.size[2]} wide, {layers} high · {s.blocks.length.toLocaleString("en-US")}{" "}
          blocks
        </small>
      </div>
      {stepping && (
        <div className="layer-step">
          <div className="layer-nav">
            <button
              type="button"
              className="btn ghost small"
              onClick={() => step(-1)}
              disabled={layer === 0}
            >
              ← Layer below
            </button>
            <input
              type="range"
              min={0}
              max={layers - 1}
              value={layer}
              aria-label="Layer"
              onChange={(e) => setLayer(Number(e.target.value))}
            />
            <button
              type="button"
              className="btn ghost small"
              onClick={() => step(1)}
              disabled={layer === layers - 1}
            >
              Layer above →
            </button>
          </div>
          <p aria-live="polite">
            <b>
              Layer {layer + 1} of {layers}
            </b>
            {": "}
            {parts.length
              ? `place ${parts.reduce((n, p) => n + p.count, 0)} blocks`
              : "nothing to place on this layer"}
          </p>
          {parts.length > 0 && (
            <ul className="layer-parts">
              {parts.map((p) => (
                <li key={p.name}>
                  {p.count} × {p.name}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
