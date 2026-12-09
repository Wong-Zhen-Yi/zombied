# Zombied 3D FPS Conversion Plan

> **For agentic workers:** Implement task-by-task. Steps use checkbox syntax.

**Goal:** Convert Zombied from top-down canvas to a Three.js 3D first-person shooter while preserving L4D mechanics.

**Architecture:** Three.js scene + Pointer Lock FPS controller; existing Director/combat/AI logic ported to XZ world with Y-up; DOM HUD kept; placeholder meshes only.

**Tech Stack:** TypeScript, Vite, Three.js

## Global Constraints

- Viewpoint **must** be 3D FPS (spec hard requirement)
- Placeholder graphics only
- Browser Vite app; no native engine

---

### Task 1: Spec + deps

- [x] Design spec lists 3D FPS hard requirement
- [x] Add `three` dependency
- [x] Update README controls for pointer lock / FPS

### Task 2: 3D world + FPS controller

- [x] Replace canvas 2D renderer with Three.js renderer/scene/camera
- [x] Pointer Lock mouse look + WASD + eye-height camera
- [x] Port map walls to 3D boxes + AABB collision on XZ

### Task 3: Entities + combat in 3D

- [x] Survivor/infected as capsules; sync meshes to sim state
- [x] Hitscan from camera forward; shove, reload, items
- [x] Port director, specials, bots to 3D positions

### Task 4: HUD + polish

- [x] Crosshair; fix title/start to request pointer lock
- [x] Win/lose unchanged; rebuild and smoke-test in preview
