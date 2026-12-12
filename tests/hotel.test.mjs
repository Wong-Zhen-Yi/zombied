import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "vite";

let vite;
let ai;
let combat;
let director;
let entities;
let map;

before(async () => {
  vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } });
  const load = (name) => vite.ssrLoadModule(`/src/${name}.ts`);
  [ai, combat, director, entities, map] = await Promise.all(
    ["ai", "combat", "director", "entities", "map"].map(load),
  );
});

after(async () => vite?.close());

test("a peak swarm takes time to replace casualties at the hotel", () => {
  const level = map.createOutskirtsLevel();
  const team = entities.createSurvivors([{ x: 3950, y: 1250 }]);
  const state = director.createDirector();
  state.phase = "peak";
  state.peakTimer = 20;
  state.intensity = 0.8;
  const first = director.updateDirector(state, 1 / 60, level, team, []);
  assert(first.some((form) => form.kind === "combat"));
  // The squad clears the wave. The next update must still give them time to move.
  for (let frame = 0; frame < 30; frame++) {
    assert.equal(director.updateDirector(state, 1 / 60, level, team, []).length, 0);
  }
  const next = director.updateDirector(state, 1.25, level, team, []);
  assert(next.some((form) => form.kind === "combat"));
});

test("a whip releases the survivor when the hotel mezzanine cuts the tether", () => {
  const level = map.createOutskirtsLevel();
  const [victim] = entities.createSurvivors([{ x: 3920, y: 720 }]);
  const whip = entities.createInfected("whip", { x: 3920, y: 770 }, 120);
  whip.state = "tongue";
  whip.targetId = victim.id;
  whip.specialTimer = 8;
  victim.smokedBy = whip.id;

  ai.updateInfectedAi([whip], [victim], level, level.world, 1 / 60, combat.createFx());
  assert.equal(victim.smokedBy, null);
  assert.equal(victim.infection, 0);
});

test("bots complete an upper-floor revive without replacing the reviver", () => {
  const level = map.createOutskirtsLevel();
  const team = entities.createSurvivors([
    { x: 3925, y: 740 }, { x: 3887, y: 740 }, { x: 3925, y: 778 }, { x: 3885, y: 780 },
  ]);
  for (const s of team) s.elev = s.ground = 120;
  const [victim, first] = team;
  victim.state = "incap";
  victim.hp = 0;
  const fx = combat.createFx();
  const threat = entities.createInfected("combat", { x: 4005, y: 735 }, 120);
  ai.updateSurvivorBots(team, [threat], level.world, level, 1 / 60, fx, false, []);
  assert.equal(victim.beingRevivedBy, first.id);

  for (let frame = 0; frame < 305 && victim.state === "incap"; frame++) {
    ai.updateSurvivorBots(team, [], level.world, level, 1 / 60, fx, false, []);
    combat.updateRevive(first, victim, 1 / 60, fx, level.world);
  }
  assert.equal(victim.state, "alive");
});

test("a carrier burst gives nearby survivors time to react to the new pods", () => {
  const level = map.createOutskirtsLevel();
  const [player] = entities.createSurvivors([{ x: 2580, y: 855 }]);
  const carrier = entities.createInfected("carrier", player.pos);
  const fx = combat.createFx();
  const pods = combat.explodeBoomer(carrier, [player], fx);
  assert.equal(player.infection, 28);

  for (let frame = 0; frame < 15; frame++) {
    ai.updateInfectedAi(pods, [player], level, level.world, 1 / 60, fx);
  }
  assert.equal(player.infection, 28);
});
