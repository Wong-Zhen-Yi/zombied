// Writes level and weapon data for the Unreal port: npm run export:unreal -- <outDir>
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createServer } from "vite";

const out = resolve(process.argv[2] ?? "unreal-export");
const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: "custom", optimizeDeps: { noDiscovery: true, include: [] } });
try {
  const map = await server.ssrLoadModule("/src/map.ts");
  const { WEAPONS } = await server.ssrLoadModule("/src/weapons.ts");
  const { world, ...level } = map.createOutskirtsLevel();
  const data = {
    ...level,
    navPoints: world.nodes,
    route: map.OUTSKIRTS_ROUTE,
    eyeHeight: 56,
  };
  await mkdir(out, { recursive: true });
  await writeFile(resolve(out, "level.json"), JSON.stringify(data, null, 1));
  await writeFile(resolve(out, "weapons.json"), JSON.stringify(WEAPONS, null, 1));
  console.log(`exported ${data.walls.length} walls, ${data.ramps.length} ramps, ${data.pickups.length} pickups to ${out}`);
} finally {
  await server.close();
}
