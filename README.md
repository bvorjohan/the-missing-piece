# The Missing Piece

A small Three.js toy. A lattice of cubes has one gap. Drag the orange cube into it.

**Live:** https://brad-the-missing-piece.netlify.app/

![The lattice with its gap and the orange piece](public/og.png)

## How it works

- **One draw call for the lattice.** All cubes are a single `InstancedMesh`. The stress test (open stats with `P`) goes to 6,850 cubes and the lattice is still one draw call.
- **Colour runs on the GPU.** Each instance gets a static `aGapDist` attribute (its distance to the gap). The pull glow and the wave after the fit are computed in the fragment shader, injected into `MeshStandardMaterial` with `onBeforeCompile`. Each frame the CPU only sets a few uniforms (`uPull`, `uSolved`, `uWave`) and never re-uploads per-instance data.
- **Drag on a camera-facing plane.** Pointer events are raycast onto a plane through the piece. The piece eases toward the pointer, and a light magnet pulls it in near the gap. A release counts if either the piece or the pointer is close enough.
- **A small state machine.** `idle -> dragging -> snapping -> solved`. The snap is a 280 ms eased move and rotation into the gap's world transform, then the piece is re-parented into the lattice.
- **Post-processing.** `UnrealBloomPass` with a high threshold, so only the orange glows.
- **Accessible.** Space or Enter fits the piece, focus moves to the link afterward, and `prefers-reduced-motion` turns off the sway, spin, flash and shake.

## Run it

```
npm install
npm run dev
npm run build
```

Edit the visible copy in `src/config.ts`.

## What I'd build next

- A layer editor after the fit: the front face becomes a 2D composition with layers, opacity, reordering and blend modes, kept non-destructive.
- Undo and redo as command objects, with drags merged into one history entry.
- Compositing on an `OffscreenCanvas` in a Web Worker.
- PSD export with layers intact.
