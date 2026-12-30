// Physics dice for the table.
//
// The server sends a roll manifest (dice, ids, indexes, seeds). Every client runs the same
// deterministic Rapier simulation from those seeds, so everybody sees the same dice land.
// Physics constants, colliders, the throw model and face detection are unchanged from the
// original roller. Changes here: dice are larger (rollScale), the canvas is transparent (the table image shows
// through), rolls are queued, a step cap guarantees every roll finishes, and a backlog of rolls
// can be resolved instantly without animation.
import * as THREE from 'three';
// The "deterministic" build of the same Rapier version: identical seeds give identical results on
// every machine, so all players see the same dice faces. (The standard build can drift.)
import RAPIER from 'https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-deterministic-compat@0.16.2/rapier.es.js';
import { mixSeed, percentile } from '/shared/dice.js';
import { dieModel, faceMaps } from './dicemodels.js';
import { SKIN_LOOKS, cleanDesign, drawnDie, freeDie, prepareDissolve, startFade } from './dicestyle.js';

const R = RAPIER;

const FIXED_DT = 1 / 120;
const MAX_STEPS = 1800;
const SETTLE_LINEAR = 0.035;
const SETTLE_ANGULAR = 0.06;
const SETTLE_FRAMES = 30;

const TABLE_HALF = 9.5;
const WALL_HEIGHT = 40;
const WALL_THICKNESS = 0.5;
const FLOOR_THICKNESS = 0.4;
const CAMERA_FOV = 45;

const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);

const DIE_SIZE_MULTIPLIERS = {
  d4: 1.00,
  d6: 0.75,
  d8: 1.03,
  d10: 1.06,
  d12: 1.09,
  d20: 1.5
};

// How much larger than the original dice a roll is thrown. Up to five d20s (or a good handful of
// d6s) get the full size; bigger rolls shrink step by step so they still have room to land flat.
// It depends only on the dice rolled, so every browser runs the same simulation.
const BIG_DICE = 1.65;
const ROLL_AREA = 150;
const FADE_MS = 1000;
function rollScale(dice) {
  const area = dice.reduce((sum, d) => sum + (2.2 * (DIE_SIZE_MULTIPLIERS[d.dieType] ?? 1)) ** 2, 0);
  return Math.min(BIG_DICE, Math.max(1, Math.sqrt(ROLL_AREA / Math.max(1, area))));
}

function finiteNumber(value, label) {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`Non-finite ${label}: ${String(value)}`);
  return n;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const randomSigned = (rng) => rng() * 2 - 1;

function randomVector(rng, scale) {
  return new THREE.Vector3(randomSigned(rng) * scale, randomSigned(rng) * scale, randomSigned(rng) * scale);
}

function randomUnitVector(rng) {
  const v = randomVector(rng, 1);
  if (v.lengthSq() < 1e-8) v.set(1, 0, 0);
  return v.normalize();
}

function randomQuaternion(rng) {
  return new THREE.Quaternion().setFromEuler(
    new THREE.Euler(rng() * Math.PI * 2, rng() * Math.PI * 2, rng() * Math.PI * 2)
  ).normalize();
}

function makeRollPose(seed, index, diceCount, scale) {
  const rng = mulberry32(seed);
  const placementRng = mulberry32(mixSeed(seed, index + 0x1000));

  const angle = (index / Math.max(1, diceCount)) * Math.PI * 2 + placementRng() * 0.7;
  const radius = diceCount <= 1
    ? 0
    : Math.min(4.2, 1.0 + Math.sqrt(diceCount) * 0.55) * (0.65 + placementRng() * 0.35) * scale;

  const position = new THREE.Vector3(Math.cos(angle) * radius, (2.3 + rng() * 1.2) * scale, Math.sin(angle) * radius);
  const orientation = randomQuaternion(rng);

  const horizontal = randomUnitVector(rng);
  horizontal.y = 0;
  if (horizontal.lengthSq() < 1e-8) horizontal.set(1, 0, 0);
  horizontal.normalize();

  const linearVelocity = horizontal.multiplyScalar(4 + rng() * 3.5);
  linearVelocity.y = 5.3 + rng() * 2.4;

  const angularVelocity = randomVector(rng, 10.5).multiplyScalar(0.65 + rng() * 0.7);
  return { position, orientation, linearVelocity, angularVelocity };
}

function buildRapierArena(world) {
  const floorBody = world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(0, -FLOOR_THICKNESS / 2, 0));
  world.createCollider(
    R.ColliderDesc.cuboid(TABLE_HALF + WALL_THICKNESS, FLOOR_THICKNESS / 2, TABLE_HALF + WALL_THICKNESS)
      .setFriction(0.65).setRestitution(0.22),
    floorBody
  );

  const wallY = WALL_HEIGHT / 2;
  const offset = TABLE_HALF + WALL_THICKNESS / 2;
  const longHalf = TABLE_HALF + WALL_THICKNESS;
  const shortHalf = WALL_THICKNESS / 2;
  const walls = [
    [0, wallY, -offset, longHalf, wallY, shortHalf],
    [0, wallY, offset, longHalf, wallY, shortHalf],
    [-offset, wallY, 0, shortHalf, wallY, TABLE_HALF],
    [offset, wallY, 0, shortHalf, wallY, TABLE_HALF]
  ];
  for (const [x, y, z, hx, hy, hz] of walls) {
    const body = world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(x, y, z));
    world.createCollider(R.ColliderDesc.cuboid(hx, hy, hz).setFriction(0.55).setRestitution(0.28), body);
  }
}

function velocityMagnitudes(body) {
  const lv = body.linvel();
  const av = body.angvel();
  return { linear: Math.hypot(lv.x, lv.y, lv.z), angular: Math.hypot(av.x, av.y, av.z) };
}

export class DiceTable {
  constructor(stage) {
    this.stage = stage;
    this.faceMaps = null;
    this.metaCache = new Map();
    this.queue = [];
    this.active = null;
    this.ready = false;
    this.onResult = null; // (manifest, result) => void, called when any roll resolves
    this.onStart = null; // (manifest) => void, called when a roll begins animating
  }

  async init() {
    await R.init();
    this.faceMaps = faceMaps();
    this.createRenderer();
    this.ready = true;
    // Warm the default dice so the first roll is quick.
    this.getDieMeta('d20').catch(() => {});
    this.pump();
  }

  // ---- rendering ----

  createRenderer() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 200);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.stage.appendChild(this.renderer.domElement);

    this.scene.add(new THREE.HemisphereLight(0xfff2ff, 0x2a1240, 2.4));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(5, 14, 4);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const s = TABLE_HALF + 2;
    Object.assign(key.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: 50 });
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xe7a6ff, 1.1);
    fill.position.set(-6, 5, -7);
    this.scene.add(fill);

    // Invisible floor that only receives shadows, so dice look grounded on the table image.
    const shadowFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(TABLE_HALF * 2, TABLE_HALF * 2),
      new THREE.ShadowMaterial({ opacity: 0.45 })
    );
    shadowFloor.rotation.x = -Math.PI / 2;
    shadowFloor.receiveShadow = true;
    this.scene.add(shadowFloor);

    this.clock = new THREE.Clock();
    new ResizeObserver(() => this.resize()).observe(this.stage);
    this.resize();
    const loop = () => {
      requestAnimationFrame(loop);
      this.frame();
    };
    requestAnimationFrame(loop);
  }

  resize() {
    if (!this.renderer) return;
    const width = Math.max(1, this.stage.clientWidth);
    const height = Math.max(1, this.stage.clientHeight);
    this.renderer.setSize(width, height);
    this.drawn = false;
    this.camera.aspect = width / height;
    // Fit the whole arena in view whatever the stage shape (camera only; physics is unchanged).
    const half = TABLE_HALF + 0.6;
    const tanV = Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2));
    const distV = half / tanV;
    const distH = half / (tanV * this.camera.aspect);
    this.camera.position.set(0, Math.max(distV, distH) + 1.2, 0.001);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateProjectionMatrix();
  }

  frame() {
    // Physics runs in real time even on slow machines: up to 0.25 s (30 fixed steps) per frame.
    // Results never depend on frame rate because the simulation always uses FIXED_DT steps.
    const dt = Math.min(this.clock.getDelta(), 0.25);
    const sim = this.active;
    if (sim && !sim.done) {
      sim.accumulator += dt;
      while (sim.accumulator >= FIXED_DT && !sim.done) {
        sim.accumulator -= FIXED_DT;
        this.stepSim(sim);
      }
      for (const die of sim.dice) this.syncVisual(die);
      if (sim.done) this.finish(sim);
    }
    if (this.fading && this.fading.update()) this.endFade();
    // An empty table is drawn once and then left alone until there are dice again.
    const busy = this.active || this.fading || this.scene.children.some((c) => c.userData.isDie);
    if (!busy && this.drawn) return;
    this.renderer.render(this.scene, this.camera);
    this.drawn = !busy;
  }

  // ---- shapes ----

  async getDieMeta(dieType) {
    const key = dieType;
    if (this.metaCache.has(key)) return this.metaCache.get(key);
    const promise = (async () => {
      const model = dieModel(dieType);
      model.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());

      const points = [];
      const temp = new THREE.Vector3();
      model.traverse((node) => {
        if (!node.isMesh || !node.geometry?.attributes?.position) return;
        const pos = node.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          temp.fromBufferAttribute(pos, i).applyMatrix4(node.matrixWorld);
          points.push(temp.x, temp.y, temp.z);
        }
      });
      const vertices = new Float32Array(points);
      const maxDim = Math.max(size.x, size.y, size.z);
      if (!Number.isFinite(maxDim) || maxDim <= 0) throw new Error(`${dieType} has invalid dimensions.`);
      const scale = (2.2 / maxDim) * (DIE_SIZE_MULTIPLIERS[dieType] ?? 1);

      let ext = { x: 0, y: 0, z: 0 };
      for (let i = 0; i < vertices.length; i += 3) {
        vertices[i] = (vertices[i] - center.x) * scale;
        vertices[i + 1] = (vertices[i + 1] - center.y) * scale;
        vertices[i + 2] = (vertices[i + 2] - center.z) * scale;
        ext = {
          x: Math.max(ext.x, Math.abs(vertices[i])),
          y: Math.max(ext.y, Math.abs(vertices[i + 1])),
          z: Math.max(ext.z, Math.abs(vertices[i + 2]))
        };
      }

      const visual = dieModel(dieType);
      const noiseScale = scale * 2.4;
      visual.scale.setScalar(scale);
      visual.position.set(-center.x * scale, -center.y * scale, -center.z * scale);
      const wrapper = new THREE.Group();
      wrapper.add(visual);

      return { dieType, vertices, ext, visual: wrapper, noiseScale, colliderMode: dieType === 'd6' ? 'cuboid' : 'convexHull' };
    })();
    this.metaCache.set(key, promise);
    try {
      return await promise;
    } catch (error) {
      this.metaCache.delete(key);
      throw error;
    }
  }

  colliderDesc(meta, scale) {
    if (meta.colliderMode === 'cuboid') return R.ColliderDesc.cuboid(meta.ext.x * scale, meta.ext.y * scale, meta.ext.z * scale);
    const desc = R.ColliderDesc.convexHull(meta.vertices.map((v) => v * scale));
    if (!desc) throw new Error(`Could not build collider for ${meta.dieType}.`);
    return desc;
  }

  // ---- simulation ----

  async buildSim(manifest, withVisuals) {
    const skin = manifest.skin === 'custom' || SKIN_LOOKS[manifest.skin] ? manifest.skin : 'red';
    const metas = [];
    for (const die of manifest.dice) metas.push(await this.getDieMeta(die.dieType));
    const design = skin === 'custom' ? cleanDesign(manifest.design || {}) : { ...SKIN_LOOKS[skin], image: null };
    const visuals = [];
    if (withVisuals) {
      for (let i = 0; i < manifest.dice.length; i++) {
        const die = manifest.dice[i];
        const meta = metas[i];
        let visual;
        try {
          visual = await drawnDie(meta.visual, die.dieType, design, die.role, this.renderer);
        } catch (error) {
          console.error(error);
        }
        if (!visual) visual = meta.visual.clone(true);
        visual.userData.dieColor = design.body;
        visual.userData.noiseScale = meta.noiseScale;
        visuals.push(visual);
      }
    }

    const world = new R.World({ x: 0, y: -9.81, z: 0 });
    buildRapierArena(world);
    const scale = rollScale(manifest.dice);
    const dice = manifest.dice.map((die, i) => {
      const meta = metas[i];
      const pose = makeRollPose(die.seed, die.index, manifest.dice.length, scale);
      const body = world.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation(finiteNumber(pose.position.x, 'x'), finiteNumber(pose.position.y, 'y'), finiteNumber(pose.position.z, 'z'))
          .setRotation({ x: pose.orientation.x, y: pose.orientation.y, z: pose.orientation.z, w: pose.orientation.w })
          .setCanSleep(true)
      );
      body.setLinvel({ x: pose.linearVelocity.x, y: pose.linearVelocity.y, z: pose.linearVelocity.z }, true);
      body.setAngvel({ x: pose.angularVelocity.x, y: pose.angularVelocity.y, z: pose.angularVelocity.z }, true);
      world.createCollider(this.colliderDesc(meta, scale).setFriction(0.62).setRestitution(0.25).setDensity(1.2), body);

      let visual = null;
      if (withVisuals) {
        visual = visuals[i];
        visual.userData.isDie = true;
        visual.scale.setScalar(scale);
        // Each die gets its own copy of its material, ready to dissolve when the dice fade.
        prepareDissolve(visual, visual.userData.noiseScale);
        visual.traverse((n) => {
          if (n.isMesh) {
            n.castShadow = true;
            n.receiveShadow = true;
          }
        });
        this.scene.add(visual);
      }
      return { ...die, body, visual, settledFrames: 0, settled: false, result: null };
    });
    const sim = { manifest, world, dice, steps: 0, accumulator: 0, done: false };
    if (withVisuals) for (const die of dice) this.syncVisual(die);
    return sim;
  }

  stepSim(sim) {
    sim.world.step();
    sim.steps++;
    let allSettled = true;
    const force = sim.steps >= MAX_STEPS;
    for (const die of sim.dice) {
      const v = velocityMagnitudes(die.body);
      if (v.linear < SETTLE_LINEAR && v.angular < SETTLE_ANGULAR) die.settledFrames++;
      else die.settledFrames = 0;
      if (!die.settled && (die.settledFrames >= SETTLE_FRAMES || force)) {
        const r = die.body.rotation();
        die.result = this.topFace(die.dieType, new THREE.Quaternion(r.x, r.y, r.z, r.w));
        die.settled = true;
      }
      if (!die.settled) allSettled = false;
    }
    if (sim.dice.length && allSettled) sim.done = true;
  }

  topFace(dieType, rotation) {
    const map = this.faceMaps[dieType];
    const direction = dieType === 'd4' ? DOWN : UP;
    let best = null;
    for (const [number, face] of Object.entries(map)) {
      const normal = new THREE.Vector3(face.normal[0], face.normal[1], face.normal[2]).applyQuaternion(rotation).normalize();
      const score = normal.dot(direction);
      if (!best || score > best.score) best = { number: Number(number), score };
    }
    return best.number;
  }

  syncVisual(die) {
    if (!die.visual) return;
    const p = die.body.translation();
    const r = die.body.rotation();
    die.visual.position.set(p.x, p.y, p.z);
    die.visual.quaternion.set(r.x, r.y, r.z, r.w);
  }

  computeResult(sim) {
    const { manifest, dice } = sim;
    let total = Number(manifest.constantTotal || 0);
    const groups = new Map();
    for (const die of dice) {
      if (!groups.has(die.termIndex)) groups.set(die.termIndex, []);
      groups.get(die.termIndex).push(die);
    }
    const lines = [];
    const out = [];
    for (const raw of groups.values()) {
      // A d100's two dice count as one value (tens + ones).
      let group = raw;
      if (raw[0].termSides === 100) {
        const pairs = new Map();
        for (const d of raw) {
          if (!pairs.has(d.pair)) pairs.set(d.pair, {});
          pairs.get(d.pair)[d.role] = d;
        }
        group = [...pairs.values()].map((p) => ({
          ...raw[0], dieType: 'd100', parts: [p.tens, p.ones].filter(Boolean),
          result: percentile(p.tens?.result ?? 10, p.ones?.result ?? 10),
        }));
      }
      const first = group[0];
      const keepMode = first.keepMode || 'all';
      const keepCount = Math.min(first.keepCount ?? group.length, group.length);
      const ranked = [...group].sort((a, b) => keepMode === 'lowest' ? a.result - b.result : b.result - a.result);
      ranked.forEach((d, i) => {
        d.kept = keepMode === 'all' || i < keepCount;
        for (const part of d.parts || []) part.kept = d.kept;
      });
      for (const d of group) out.push({ dieType: d.dieType, result: d.result, kept: d.kept !== false, sign: d.sign });
      const keptSum = group.filter((d) => d.kept).reduce((s, d) => s + d.result, 0);
      total += (first.sign ?? 1) * keptSum;
      const keepText = keepCount < group.length ? ` keep ${keepMode === 'lowest' ? 'lowest' : 'highest'} ${keepCount}` : '';
      const values = group.map((d) => (d.kept ? String(d.result) : `${d.result}×`));
      lines.push(`${first.sign < 0 ? '-' : ''}${group.length}${first.dieType}${keepText}: [${values.join(', ')}]`);
    }
    const constants = (manifest.terms || []).filter((t) => t.type === 'constant');
    if (constants.length) {
      lines.push(`Modifier: ${constants.map((t) => `${t.sign < 0 ? '-' : '+'}${t.value}`).join(' ')}`);
    }
    return {
      total,
      breakdown: lines.join('\n'),
      dice: out
    };
  }

  // ---- queue ----

  enqueue(manifest) {
    this.queue.push(manifest);
    this.pump();
  }

  async pump() {
    if (!this.ready || this.busy) return;
    this.busy = true;
    try {
      while (this.queue.length) {
        // If several rolls arrived at once, settle all but the latest instantly.
        while (this.queue.length > 1) {
          const manifest = this.queue.shift();
          await this.resolveInstantly(manifest);
        }
        const manifest = this.queue.shift();
        if (!manifest.dice?.length) {
          this.emitResult(manifest, { total: Number(manifest.constantTotal || 0), breakdown: `Modifier: ${manifest.constantTotal}`, dice: [] });
          continue;
        }
        await this.animate(manifest);
      }
    } finally {
      this.busy = false;
    }
  }

  async resolveInstantly(manifest) {
    if (!manifest.dice?.length) {
      this.emitResult(manifest, { total: Number(manifest.constantTotal || 0), breakdown: '', dice: [] });
      return;
    }
    try {
      const sim = await this.buildSim(manifest, false);
      while (!sim.done) this.stepSim(sim);
      const result = this.computeResult(sim);
      sim.world.free();
      this.emitResult(manifest, result);
    } catch (error) {
      console.error(error);
      this.emitResult(manifest, null, error);
    }
  }

  async animate(manifest) {
    this.clearDice();
    let sim;
    try {
      sim = await this.buildSim(manifest, true);
    } catch (error) {
      console.error(error);
      this.emitResult(manifest, null, error);
      return;
    }
    this.onStart?.(manifest);
    this.active = sim;
    await new Promise((resolve) => { sim.resolve = resolve; });
  }

  finish(sim) {
    const result = this.computeResult(sim);
    this.lastDice = sim.dice.map((d) => d.visual).filter(Boolean);
    this.lastFade = sim.manifest.fade || null;
    // Dim the dice that were dropped by keep-highest / keep-lowest.
    for (const die of sim.dice) {
      if (die.kept === false && die.visual) {
        die.visual.traverse((n) => {
          if (n.material) {
            n.material.transparent = true;
            n.material.opacity = 0.35;
          }
        });
      }
    }
    sim.world.free();
    this.active = null;
    this.emitResult(sim.manifest, result);
    sim.resolve?.();
  }

  emitResult(manifest, result, error) {
    try {
      this.onResult?.(manifest, result, error);
    } catch (e) {
      console.error(e);
    }
  }

  clearDice() {
    if (this.fading) this.endFade();
    const objects = this.scene.children.filter((c) => c.userData?.isDie);
    for (const obj of objects) this.disposeObject(obj);
  }

  // The dice go away in the roller's chosen style (turn to dust by default), in their own colour
  // or the roller's chosen fade colour, over one second. With "reduce motion" they simply fade.
  fadeOutDice() {
    if (this.active || this.fading) return;
    const objects = this.scene.children.filter((c) => c.userData?.isDie);
    if (!objects.length) return;
    this.fading = startFade(this.scene, objects, { ...(this.lastFade || {}), duration: FADE_MS });
  }

  endFade() {
    const f = this.fading;
    if (!f) return;
    f.stop();
    for (const obj of f.objects) this.disposeObject(obj);
    this.fading = null;
  }

  disposeObject(object) {
    this.scene.remove(object);
    freeDie(object);
  }
}
