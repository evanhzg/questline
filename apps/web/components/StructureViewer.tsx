"use client";

// A library build in 3D (5.11): turn it by dragging, zoom with the wheel or a pinch, and build it layer
// by layer, bottom up, with the new blocks of each layer counted and the ones below dimmed. The pack's
// own textures come from /api/atmons/textures; a block without one is a plain colour.
//
// 5.16.2: click a block to light up every block like it (the rest dimmed, outlines seen through the
// build) with a card on the clicked one, its name and state, that follows it as you turn and zoom.
// Clicking empty space or outside the view, or Escape, puts it away. A drag is never a click.
import { useEffect, useMemo, useRef, useState } from "react";
import type { StructureView } from "@/lib/structures";
import { layerParts, structureFaces } from "@/lib/structure-mesh";
import { blockCells, blockInfo, pickBlock, sameBlocks } from "@/lib/structure-pick";

type Three = typeof import("three");
type Stage = {
  T: Three;
  renderer: import("three").WebGLRenderer;
  scene: import("three").Scene;
  camera: import("three").PerspectiveCamera;
  controls: import("three/examples/jsm/controls/OrbitControls.js").OrbitControls;
  meshes: import("three").Group;
  /** The highlight: outlines and fills of the blocks like the clicked one. */
  overlay: import("three").Group;
  textures: Map<string, import("three").Texture>;
  draw: () => void;
  home: () => void;
  dispose: () => void;
};

const MISSING = "#8a8f98";
/** How dark the other blocks go while some are lit. */
const DIM = 0.35;
/** A press that moves less than this (pixels) is a click; more is a turn or a pan. */
const CLICK_SLOP = 5;

/** The 12 edges of a block's box, slightly larger than the block, as line pairs. */
function boxEdges(out: number[], x: number, y: number, z: number, pad: number) {
  const a = [x - pad, y - pad, z - pad];
  const b = [x + 1 + pad, y + 1 + pad, z + 1 + pad];
  const c = (i: number) => [i & 1 ? b[0]! : a[0]!, i & 2 ? b[1]! : a[1]!, i & 4 ? b[2]! : a[2]!];
  for (const [i, j] of [
    [0, 1],
    [2, 3],
    [4, 5],
    [6, 7],
    [0, 2],
    [1, 3],
    [4, 6],
    [5, 7],
    [0, 4],
    [1, 5],
    [2, 6],
    [3, 7],
  ] as const)
    out.push(...c(i), ...c(j));
}

const cssColor = (el: Element | null, name: string, fallback: string) =>
  (el && getComputedStyle(el).getPropertyValue(name).trim()) || fallback;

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
  const box = useRef<HTMLElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const pin = useRef<HTMLSpanElement>(null);
  const stage = useRef<Stage | null>(null);
  /** What the scene's handlers call: they are set up once, the component changes. */
  const onClick = useRef<(x: number, y: number) => void>(() => {});
  const follow = useRef<() => void>(() => {});
  /** Textures the site could not give: drawn as a plain colour. */
  const missing = useRef(new Set<string>());
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [stepping, setStepping] = useState(false);
  const [layer, setLayer] = useState(0);
  const parts = useMemo(() => layerParts(s, view.names, layer), [s, view.names, layer]);
  /** The clicked block, by its index in the structure's blocks. */
  const [picked, setPicked] = useState<number | null>(null);
  const upTo = stepping ? layer : undefined;
  const cells = useMemo(() => blockCells(s, upTo), [s, upTo]);
  const info = useMemo(
    () => (picked === null ? null : blockInfo(s, view.names, picked)),
    [s, view.names, picked],
  );
  const lit = useMemo(
    () =>
      picked === null
        ? []
        : sameBlocks(s, picked).filter((i) => upTo === undefined || s.blocks[i]![1] <= upTo),
    [s, picked, upTo],
  );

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
      const overlay = new T.Group();
      scene.add(overlay);
      const [sx, sy, sz] = s.size;
      const reach = Math.max(sx, sy, sz);
      controls.minDistance = 1;
      controls.maxDistance = reach * 6;
      const draw = () => {
        renderer.render(scene, camera);
        follow.current();
      };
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
      // A click is one pointer, the main button, pressed and let go without moving: a turn, a pan, a
      // pinch or a zoom never is.
      const dom = renderer.domElement;
      let press: { x: number; y: number } | null = null;
      let pointers = 0;
      const down = (e: PointerEvent) => {
        pointers++;
        press = pointers === 1 && e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
      };
      const up = (e: PointerEvent) => {
        pointers = Math.max(0, pointers - 1);
        const p = press;
        press = null;
        if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) <= CLICK_SLOP)
          onClick.current(e.clientX, e.clientY);
      };
      const cancel = () => {
        pointers = Math.max(0, pointers - 1);
        press = null;
      };
      dom.addEventListener("pointerdown", down);
      dom.addEventListener("pointerup", up);
      dom.addEventListener("pointercancel", cancel);
      const textures = new Map<string, import("three").Texture>();
      stage.current = {
        T,
        renderer,
        scene,
        camera,
        controls,
        meshes,
        overlay,
        textures,
        draw,
        home,
        dispose: () => {
          resize.disconnect();
          dom.removeEventListener("pointerdown", down);
          dom.removeEventListener("pointerup", up);
          dom.removeEventListener("pointercancel", cancel);
          controls.dispose();
          for (const m of overlay.children as import("three").Mesh[]) {
            m.geometry.dispose();
            (m.material as import("three").Material).dispose();
          }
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
                used.userData.base = used.color.clone();
                if (used.userData.dimmed) used.color.multiplyScalar(DIM);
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

  // A click: the first shown block under the pointer, or nothing (which puts the highlight away).
  onClick.current = (x, y) => {
    const st = stage.current;
    if (!st) return;
    const r = st.renderer.domElement.getBoundingClientRect();
    const ray = new st.T.Raycaster();
    ray.setFromCamera(
      new st.T.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1),
      st.camera,
    );
    const { origin: o, direction: d } = ray.ray;
    setPicked(pickBlock(s, cells, [o.x, o.y, o.z], [d.x, d.y, d.z], upTo));
  };

  // The card follows the clicked block: placed above it (below near the top), kept inside the view,
  // and hidden when the block is behind the camera.
  follow.current = () => {
    const st = stage.current;
    const card = tip.current;
    const dot = pin.current;
    const b = picked === null ? undefined : s.blocks[picked];
    if (!st || !card || !dot || !b) return;
    const v = new st.T.Vector3(b[0] - s.size[0] / 2 + 0.5, b[1] + 0.5, b[2] - s.size[2] / 2 + 0.5);
    v.project(st.camera);
    const w = st.renderer.domElement.clientWidth;
    const h = st.renderer.domElement.clientHeight;
    const off = v.z > 1 || Math.abs(v.x) > 1.2 || Math.abs(v.y) > 1.2;
    card.hidden = off;
    dot.hidden = off;
    if (off) return;
    const px = ((v.x + 1) / 2) * w;
    const py = ((1 - v.y) / 2) * h;
    const cw = card.offsetWidth;
    const ch = card.offsetHeight;
    const left = Math.min(Math.max(8, px - cw / 2), Math.max(8, w - cw - 8));
    const above = py - ch - 14;
    const top = above >= 8 ? above : Math.min(py + 14, Math.max(8, h - ch - 8));
    card.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    dot.style.transform = `translate(${Math.round(px)}px, ${Math.round(py)}px)`;
  };

  // The highlight: the other blocks dimmed, those like the clicked one outlined (seen through the
  // build) and tinted, the clicked one brighter. Again whenever the blocks are drawn again.
  useEffect(() => {
    const st = stage.current;
    if (!ready || !st) return;
    const { T, meshes, overlay, draw } = st;
    for (const m of [...overlay.children] as import("three").Mesh[]) {
      m.geometry.dispose();
      (m.material as import("three").Material).dispose();
      overlay.remove(m);
    }
    const on = picked !== null && lit.includes(picked);
    for (const m of meshes.children as import("three").Mesh[]) {
      const mat = m.material as import("three").MeshBasicMaterial;
      const base = (mat.userData.base ??= mat.color.clone()) as import("three").Color;
      mat.color.copy(base);
      if (on) mat.color.multiplyScalar(DIM);
      mat.userData.dimmed = on;
    }
    if (on) {
      const el = mount.current;
      const accent = new T.Color().setStyle(cssColor(el, "--amber", "#feb956"));
      const ink = new T.Color().setStyle(cssColor(el, "--ink", "#e0e4db"));
      const ox = s.size[0] / 2;
      const oz = s.size[2] / 2;
      const at = (i: number) => {
        const b = s.blocks[i]!;
        return [b[0] - ox, b[1], b[2] - oz] as const;
      };
      // Every block like it: a tinted box and its outline, the outline drawn over the rest.
      const lines: number[] = [];
      for (const i of lit) if (i !== picked) boxEdges(lines, ...at(i), 0.01);
      const fill = new T.InstancedMesh(
        new T.BoxGeometry(1.02, 1.02, 1.02),
        new T.MeshBasicMaterial({
          color: accent,
          transparent: true,
          opacity: 0.3,
          depthWrite: false,
        }),
        lit.length,
      );
      const place = new T.Matrix4();
      lit.forEach((i, n) => {
        const [x, y, z] = at(i);
        fill.setMatrixAt(n, place.makeTranslation(x + 0.5, y + 0.5, z + 0.5));
      });
      fill.renderOrder = 1;
      overlay.add(fill);
      if (lines.length) {
        const g = new T.BufferGeometry();
        g.setAttribute("position", new T.Float32BufferAttribute(lines, 3));
        const edges = new T.LineSegments(
          g,
          new T.LineBasicMaterial({
            color: accent,
            transparent: true,
            opacity: 0.75,
            depthTest: false,
          }),
        );
        edges.renderOrder = 2;
        overlay.add(edges);
      }
      // The clicked one: in the page's ink, a little larger.
      const own: number[] = [];
      boxEdges(own, ...at(picked), 0.04);
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(own, 3));
      const mine = new T.LineSegments(g, new T.LineBasicMaterial({ color: ink, depthTest: false }));
      mine.renderOrder = 3;
      overlay.add(mine);
    }
    draw();
  }, [ready, s, picked, lit, view.looks, packId, stepping, layer]);

  // A block hidden by the layer you step to is no longer clicked.
  useEffect(() => {
    if (picked !== null && upTo !== undefined && (s.blocks[picked]?.[1] ?? 0) > upTo)
      setPicked(null);
  }, [picked, upTo, s]);

  // Escape, or a click outside the view, puts the highlight away.
  useEffect(() => {
    if (picked === null) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPicked(null);
    };
    const away = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setPicked(null);
    };
    window.addEventListener("keydown", key);
    document.addEventListener("pointerdown", away);
    return () => {
      window.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", away);
    };
  }, [picked]);

  const step = (n: number) => setLayer((l) => Math.min(layers - 1, Math.max(0, l + n)));
  const label = `${title} in 3D: drag to turn, scroll or pinch to zoom, right-drag to move, click a block to see it and every block like it.`;

  return (
    <section className="structure" aria-label={`${title} in 3D`} ref={box}>
      <div className="viewer-wrap">
        <div className="viewer" ref={mount} role="img" aria-label={label}>
          {failed && <p className="summary">{failed}</p>}
          {!ready && !failed && <p className="hint">Loading the 3D view…</p>}
        </div>
        {info && (
          <>
            <span className="viewer-pin" ref={pin} aria-hidden="true" />
            <div className="viewer-tip" ref={tip} role="status">
              <b>{info.name}</b>
              <small className="mono">{info.block}</small>
              <dl>
                <div>
                  <dt>Mod</dt>
                  <dd>{info.mod}</dd>
                </div>
                <div>
                  <dt>In this build</dt>
                  <dd>
                    {info.same.toLocaleString("en-US")}
                    {lit.length !== info.same ? ` (${lit.length} up to this layer)` : ""}
                  </dd>
                </div>
                <div>
                  <dt>Layer</dt>
                  <dd>
                    {info.layer} of {info.layers}
                  </dd>
                </div>
                <div>
                  <dt>Position</dt>
                  <dd className="mono">
                    {info.at[0]}, {info.at[1]}, {info.at[2]}
                  </dd>
                </div>
                {info.props.map(([k, v]) => (
                  <div key={k}>
                    <dt>{k.replace(/_/g, " ")}</dt>
                    <dd className="mono">{v}</dd>
                  </div>
                ))}
                {info.item && info.item !== info.block && (
                  <div>
                    <dt>Item</dt>
                    <dd className="mono">{info.item}</dd>
                  </div>
                )}
              </dl>
            </div>
          </>
        )}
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
          blocks ·{" "}
          {info
            ? `${lit.length} × ${info.name} lit: Esc or click away to clear`
            : "click a block to find every one like it"}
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
