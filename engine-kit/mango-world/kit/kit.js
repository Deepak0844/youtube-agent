// The browser kit of the cartoon world: the names and meanings of engine-kit/blender/kit/kit.py. page.js makes one Kit,
// gives it to film.js's build(kit) and update(t, kit), then calls kit.draw(t). Places are Blender's: metres, Z up,
// front is -Y, turns in degrees.
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { Models, holder } from "./models.js";
import { Thing } from "./thing.js";
import { Animal } from "./animal.js";
import { animalPlace } from "./animal-rules.js";
import { Person, readMoves } from "./person.js";
import { Water } from "./water.js";
import { Rain } from "./rain.js";
import { Pond } from "./places/pond.js";
import { Sea, afloat } from "./places/sea.js";
import { drive, edge } from "./places/city.js";
import { roomLights, turnFan } from "./places/home.js";
import { lamps, rackDoor } from "./places/datacentre.js";
import { PlaceHandle } from "./places/handle.js";
import { spaceLife, turnGlobe } from "./places/space.js";
import { underwater } from "./places/underwater.js";
import { shownPlace } from "./place-rules.js";
import { Mirror } from "./mirror.js";
import { sky } from "./sky.js";
import { blurPass } from "./blur.js";
import * as shapes from "./shapes.js";
import { buildGround } from "./ground.js";
import { Cracks } from "./cracks.js";
import { Borewell } from "./borewell.js";
import { WaterHome } from "./piece-water.js";
import { Computer } from "./piece-computer.js";
import { Engine } from "./piece-engine.js";
import { Dig, Pour, Smoke, Pipeline } from "./effects.js";
import { Overlay, loadFonts } from "./overlay.js";
import { FilmError, allPlaced, cardAt, checkBorewell, checkPlace, checkWaterHome, ease, faceBehind, groundLayers, hex, needGround, pick, roomAt, stroke, takeGround, travel } from "./maths.js";

// Some library models have surfaces that point inwards (Blender does not mind). A shadow is looked up a little along the
// surface's direction, so such a surface would stand in its own shadow: look towards the camera's side of it instead.
THREE.ShaderChunk.shadowmap_vertex = THREE.ShaderChunk.shadowmap_vertex.replace(
  "vec3 shadowWorldNormal = inverseTransformDirection( transformedNormal, viewMatrix );",
  "vec3 shadowWorldNormal = inverseTransformDirection( dot( transformedNormal, mvPosition.xyz ) > 0.0 ? -transformedNormal : transformedNormal, viewMatrix );",
);

export const W = 1080;
export const H = 1920;
export const FPS = 24;
const LENS = 50;
const SENSOR = 36;
const WORD_Y = 0.6; // where the app's own word captions sit
const WORD_Y_UP = 0.84; // where they go when a face is there

/** The folder that holds the kit's places, models and catalogue: world3d/ in a film. */
const BASE = new URL("../", import.meta.url);
const asset = (url) => new URL(url, BASE).href;

/** Blender's (x, y, z) as three's. */
const toThree = ([x, y, z]) => new THREE.Vector3(x, z, -y);
const json = async (url) => (await fetch(asset(url))).json();

/** Runs make() with chance that is the same every time. GTAOPass draws its noise from Math.random as it is built, and
 * the film is drawn by several pages: each would get its own grain. */
function seeded(make) {
  const real = Math.random;
  let seed = 1;
  Math.random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  try {
    return make();
  } finally {
    Math.random = real;
  }
}

/** A placed caption or label. */
class Card {
  constructor(text, size, x, y, point) {
    Object.assign(this, { text, size, x, y, point });
  }

  /** Moves what the pointer line shows; call it in update for something that moves. */
  pointAt(point) {
    this.point = point;
  }
}

export class Kit {
  constructor(texts = []) {
    Object.assign(this, { W, H, FPS });
    this.texts = texts;
    this.cards = new Map();
    this.clean = false; // true: no captions or labels at all (page.js sets it for the Reel cover's pictures)
    this.words = []; // the app's word captions: not the film's to place, and not counted among its TEXTS
    // the picture is drawn at the window's size; the film's places and the cards are laid out in 1080x1920
    this.width = innerWidth;
    this.height = innerHeight;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(this.width, this.height);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.localClippingEnabled = true;
    document.body.append(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.world = new THREE.Group(); // everything in it stands in Blender's coordinates
    this.world.rotation.x = -Math.PI / 2;
    this.scene.add(this.world);
    this.base = this.world; // with two places, this.world is the group of the place being built
    this.groups = null; // with two places: each place's group, and its sky and light
    this.skies = [];
    this.goTo = null;
    this.shown = 0;
    this.camera = new THREE.PerspectiveCamera((2 * Math.atan(SENSOR / 2 / LENS) * 180) / Math.PI, W / H, 0.1, 400);
    this.models = new Models();
    this.moving = [];
    this.soft = []; // left out of contact shading and of the depth the blur reads
    this.wells = [];
    this.pieces = []; // ready cut-open pieces
    this.places = []; // what kit.place returned, one a place
    this.groundBy = null; // who drew the ground: "ground", "borewell" or "water"
    this.people = [];
    this.animals = [];
    this.animalMoves = {};
    this.suns = [];

    this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(this.width, this.height, { samples: 4, type: THREE.HalfFloatType }));
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    const ao = seeded(() => new GTAOPass(this.scene, this.camera, this.width, this.height));
    const hide = ao.overrideVisibility.bind(ao);
    ao.overrideVisibility = () => {
      hide(); // remembers what was visible; restoreVisibility puts it back
      for (const o of this.soft) o.visible = false;
    };
    this.composer.addPass(ao);
    this.blur = blurPass(this.camera, ao.depthTexture, this.width, this.height);
    this.composer.addPass(this.blur);
    this.composer.addPass(new OutputPass());
    this.overlay = new Overlay();
  }

  /** Before build(): the fonts, and words3d.json beside film.js when the app has made it. */
  async ready() {
    await loadFonts();
    const made = await fetch(asset("../words3d.json"));
    for (const w of made.ok ? await made.json() : []) this.words.push({ ...w, size: this.overlay.card(w.id, w.text, "word") });
  }

  async catalog() {
    this.list ??= await json("catalog.json");
    return this.list;
  }

  /**
   * A place from the library round a point, with its sky and light. size: your units for one metre of the place; cut: how
   * many metres of open ground show below the front edge.
   */
  async place(name, { light, around = [0, 0, 0], size = 1, cut = 0 } = {}) {
    const list = await this.catalog();
    pick("place", name, list.places);
    const names = list.placeLights[name];
    light ??= names[0];
    if (!names.includes(light)) throw new Error(`"${light}" is not a light of ${name}. Lights: ${names.join(", ")}.`);
    checkPlace(name, size, cut);
    if (this.places.length >= 2) throw new Error("A film has at most two places.");
    if (this.places.length === 1) {
      // the first place and all that came after it go into a group of their own; what came before stays in both
      const first = new THREE.Group();
      const second = new THREE.Group();
      first.add(...this.base.children.slice(this.mark));
      this.base.add(first, second);
      this.groups = [first, second];
      this.world = second;
    } else this.mark = this.base.children.length;
    this.mirror = null;
    this.scene.fog = null;
    const info = await json(`places/${name}.json`);
    const L = info.lights[light];
    this.models.surfaces = info.surfaces;
    this.camera.far = Math.max(this.camera.far, 400 * size);
    this.camera.updateProjectionMatrix();

    const root = new THREE.Group();
    root.position.set(...around);
    root.scale.setScalar(size);
    this.world.add(root);
    this.root = root;
    this.placeName = name;
    const base = this.models.finish((await this.models.load(asset(`places/${name}.glb`))).scene.clone(true), null, 0, L.materials);
    root.add(holder(base));
    const bare = new Set((info.noShadow ?? []).map((n) => THREE.PropertyBinding.sanitizeNodeName(n)));
    base.traverse((o) => {
      if (bare.has(o.name)) o.castShadow = false;
    });
    const things = []; // in the order of info.puts: what moves one names it by its number
    for (const p of info.puts) {
      const model = this.models.finish((await this.models.load(asset(`models/${list.objects[p.name].file}`))).scene.clone(true), p.paint, L.glow);
      const thing = holder(model);
      thing.position.set(...p.at);
      thing.rotation.z = (p.turn * Math.PI) / 180;
      thing.scale.set(p.flip ? -p.scale : p.scale, p.scale, p.scale);
      root.add(thing);
      things.push(thing);
    }
    const handle = new PlaceHandle(name, info, root, light);
    this.places.push(handle);
    // what the place moves, or makes for itself (world.World.moving)
    for (const m of info.moving ?? []) {
      if (m.kind === "pond") {
        const pond = new Pond(info.surfaces, m);
        root.add(pond.mesh);
        this.moving.push((t) => pond.at(t));
      } else if (m.kind === "fan") this.moving.push(turnFan(things[m.put]));
      else if (m.kind === "afloat") this.moving.push(afloat(things[m.put], m));
      else if (m.kind === "traffic") this.moving.push(drive(m.puts.map((i) => things[i]), m));
      else if (m.kind === "lamps") this.moving.push(lamps(m, root, handle));
      else if (m.kind === "rack-door") this.moving.push(rackDoor(m, base, handle));
      else if (m.kind === "globe") this.moving.push(turnGlobe(things[m.put], handle));
      else if (m.kind === "sea") {
        const sea = new Sea(cut > 0, info.ground.half);
        root.add(...sea.meshes);
        this.moving.push((t) => sea.at(t));
      }
    }
    if (name === "space") this.moving.push(spaceLife(root, handle));
    if (name === "underwater") {
      const sea = underwater(this.scene, L, light, root, handle);
      this.soft.push(...sea.soft);
      this.moving.push(sea.at);
    }
    this.last = { info, root, cut, around, size, face: [] };
    if (cut && name === "city") root.add(edge(info.surfaces));
    if (cut) {
      base.traverse((o) => {
        if (/^(front|apron)\d*$/.test(o.name)) o.visible = false;
      });
      this.face();
    }
    this.lights(info, L, light, root, size);
    roomLights(L.room ?? [], root, size);
    const clouds = sky(L, light === "night");
    this.clouds = clouds;
    this.scene.add(clouds);
    this.soft.push(clouds);
    this.moving.push((t) => {
      clouds.material.uniforms.time.value = t;
    });
    if (L.wet > 0) {
      const rain = new Rain(info, root, around[2] + size * (info.low + 0.02));
      this.soft.push(...rain.objects);
      this.moving.push((t) => rain.at(t));
      const road = [];
      base.traverse((o) => {
        if (o.isMesh && o.material.name.split(".")[0] === "road_asphalt") road.push(o);
      });
      if (road.length) this.mirror = new Mirror(road, this.width, this.height, rain.objects);
    }
    this.skies.push({ clouds, environment: this.scene.environment, intensity: this.scene.environmentIntensity, mirror: this.mirror, fog: this.scene.fog });
    return handle;
  }

  /** With two places: show this one (what kit.place returned) in this frame. Call it in update; without it the first shows. */
  go(place) {
    const i = this.places.indexOf(place);
    if (i < 0) throw new Error("kit.go takes a place that kit.place returned.");
    this.goTo = i;
  }

  lights(info, L, light, root, size) {
    const [power, tint, , , soft] = L.sun;
    // the even light everything gets, from every side, so that wet ground and water have something to mirror
    const fill = new THREE.Scene();
    fill.background = new THREE.Color(`#${L.fill[0]}`);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(fill).texture;
    this.scene.environmentIntensity = L.fill[1];
    pmrem.dispose();

    const sun = new THREE.DirectionalLight(`#${tint}`, power);
    this.suns.push({ sun, toSun: L.toSun, around: root.position.toArray(), size });
    this.aimSun(this.suns.at(-1), [root.position.x, root.position.y]);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    sun.shadow.bias = -0.0002;
    sun.shadow.normalBias = 0.03;
    sun.shadow.radius = 1 + soft / 3;
    const reach = 28 * size;
    Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 140 * size });
    root.add(sun, sun.target);
    if (L.glow < 0.7) return;
    for (const at of info.lamps) {
      // Blender: a spot of 190 * glow watts; candela is watts over the whole sphere
      const lamp = new THREE.SpotLight("#FFD59A", (190 * L.glow * size * size) / (4 * Math.PI), 0, (62.5 * Math.PI) / 180, 0.8, 2);
      lamp.position.set(...at);
      lamp.target.position.set(at[0], at[1], at[2] - 1);
      root.add(lamp, lamp.target);
    }
  }

  /** Puts the sun's shadow area round what the camera looks at: [x, y] in the film's units. */
  aimSun({ sun, toSun, around, size }, [x, y]) {
    // in the place's own metres, in whole steps so that shadow edges do not crawl as the camera moves
    const middle = [Math.round((x - around[0]) / size), Math.round((y - around[1]) / size) + 8, 0];
    sun.target.position.set(...middle);
    sun.position.set(...middle.map((v, i) => v + toSun[i] * 50));
  }

  /**
   * Other layers for the open ground of the last place, from the top: [["soil", 0.9], ["sand", 2.0], ...] in metres, and
   * holes in it: [[x0, x1, z0, z1], ...], for a borehole, a pipe or a tunnel.
   */
  ground(layers = null, holes = [], { walls = true } = {}) {
    needGround(this.last);
    this.groundBy = takeGround(this.groundBy, "ground");
    this.face(layers, holes, { walls });
  }

  /** Draws the open face of the last place's ground. */
  face(layers = null, holes = [], { walls = true } = {}) {
    const { info, root, cut, face } = this.last;
    for (const o of face) o.removeFromParent();
    this.last.face = buildGround(info.ground, info.surfaces, cut, layers, holes, { walls });
    root.add(...this.last.face);
  }

  /**
   * A borewell cut open at the front of the last place's ground (it draws the ground, so do not call kit.ground). Its
   * parts: .set(depth, {water}), .well(), .groundwater(), .casing(), .pump(), .bucket(), .chips().
   */
  async borewell({ x = -0.7, deep = 6, width = 0.6, layers, well } = {}) {
    const place = this.last;
    checkBorewell(place?.cut ? place : null, { deep, width, well, layers: layers ?? (place?.cut ? groundLayers(place.info.ground, place.cut) : []) });
    this.groundBy = takeGround(this.groundBy, "borewell");
    const used = groundLayers(place.info.ground, place.cut, layers);
    const pail = await this.add("bucket", { at: [x, width / 2, 0], scale: Math.min(1, (width - 0.08) / 0.34) });
    this.wells.push(new Borewell(this, place, pail, { x, deep, width, layers: used, well }));
    return this.wells.at(-1);
  }

  /**
   * Home water, cut open, standing at x on the front of a place with { cut: 2 } or more; it draws the ground itself.
   * Call .set(t, { sump, tank, pump, tap, ... }) before each draw; .point(part) for labels. Read ref/guides/pieces/water-home.md.
   */
  async waterHome({ x = 0 } = {}) {
    checkWaterHome(this.last);
    this.groundBy = takeGround(this.groundBy, "water");
    const entry = (await this.catalog()).pieces["water-home"];
    const piece = new WaterHome(this, entry, await this.models.load(asset(`models/${entry.file}`)), x);
    this.face(null, entry.rooms.map(([x0, x1, z0, z1]) => [x0 + x, x1 + x, z0, z1]));
    this.pieces.push(piece);
    return piece;
  }

  /**
   * A computer cut open: form "desktop" (side cover off) or "server" (slides out of its rack). Call
   * .set(t, { open, power, spun, data, heat, out, mark }) before each draw. Read ref/guides/pieces/computer.md.
   */
  async computer({ form = "desktop", at = [0, 0, 0], scale = 1 } = {}) {
    const list = await this.catalog();
    const entry = list.pieces[form === "server" ? "server" : "desktop"];
    const piece = new Computer(this, form, entry, await this.models.load(asset(`models/${entry.file}`)), at, scale);
    this.pieces.push(piece);
    return piece;
  }

  /**
   * A petrol engine cut open, 1 or 4 cylinders. Call .set(t, { angle, fuel, mark }) before each draw; .phase(angle,
   * cylinder) says the stroke. Read ref/guides/pieces/engine.md.
   */
  async engine({ cylinders = 1, at = [0, 0, 0], scale = 1 } = {}) {
    const entry = (await this.catalog()).pieces[cylinders === 4 ? "engine-4" : "engine-1"];
    const piece = new Engine(this, cylinders, entry, await this.models.load(asset(`models/${entry.file}`)), at, scale);
    this.pieces.push(piece);
    return piece;
  }

  /** Water in rock, on the cut face. Call .set(t, {amount}) before each draw; amount 0 is dry rock. */
  cracks(x0, x1, z0, z1, { gap = 0.4 } = {}) {
    return new Cracks(this, x0, x1, z0, z1, gap);
  }

  // ---------------- small maths ----------------
  clamp(x) {
    return Math.max(0, Math.min(1, x));
  }

  ease(x) {
    return ease(x);
  }

  /** "RRGGBB" as linear [r, g, b], for a shader. */
  lin(colour) {
    return new THREE.Color(hex(colour)).toArray();
  }

  // ---------------- materials and shapes (shapes.js) ----------------
  mat(name, colour, options) {
    return shapes.mat(name, colour, options);
  }

  flat(name, colour) {
    return shapes.flat(name, colour);
  }

  link(object, group) {
    this.world.add(object);
    group?.push(object);
    return object;
  }

  box(name, x0, x1, y0, y1, z0, z1, material, { group, bevel } = {}) {
    return this.link(shapes.box(name, x0, x1, y0, y1, z0, z1, material, bevel), group);
  }

  ball(name, loc, scale, material, { group, sub } = {}) {
    return this.link(shapes.ball(name, loc, scale, material, sub), group);
  }

  /** rot is [x, y, z] in radians, as in the Blender kit. */
  cyl(name, loc, r, h, material, { group, ...options } = {}) {
    return this.link(shapes.cyl(name, loc, r, h, material, options), group);
  }

  tube(name, points, radius, material, { group } = {}) {
    return this.link(shapes.tube(name, points, radius, material), group);
  }

  setPts(tube, points) {
    shapes.setPts(tube, points);
  }

  /** A shape of your own: points [[x, y, z], ...] and faces as lists of point numbers. */
  mesh(name, points, faces, material, { group, smooth } = {}) {
    return this.link(shapes.mesh(name, points, faces, material, smooth), group);
  }

  visible(objects, on) {
    for (const o of objects) o.visible = on;
  }

  // ---------------- people and objects ----------------
  async add(name, options) {
    const list = await this.catalog();
    pick("object", name, Object.keys(list.objects));
    const thing = new Thing(this.models, await this.models.load(asset(`models/${list.objects[name].file}`)), list.objects, name, options);
    this.world.add(thing.root);
    return thing;
  }

  async person(name, options) {
    const list = await this.catalog();
    pick("person", name, Object.keys(list.people));
    this.moves ??= readMoves((await this.models.load(asset(`models/${list.people.hero.file}`))).animations);
    const entry = list.people[name];
    const gltf = await this.models.load(asset(`models/${entry.files?.[options?.outfit] ?? entry.file}`)); // some outfits are a file of their own
    const person = new Person(this.models, gltf, list.people[name], this.moves, list, name, options);
    person.place = this.places.length ? this.places.length - 1 : null; // the place they belong to
    person.root.traverse((o) => {
      // see-through parts (an astronaut's helmet): no shadow, and left out of contact shading, as in Blender
      if (o.isMesh && o.material.transparent) {
        o.castShadow = false;
        this.soft.push(o);
      }
    });
    this.world.add(person.root);
    this.people.push(person);
    return person;
  }

  /** An animal from the library, in the last place. Move it with .set(t, {at, turn, path, moves, mood, look, show}). */
  async animal(name, options) {
    const list = await this.catalog();
    pick("animal", name, Object.keys(list.animals));
    if (!this.placeName) throw new FilmError("kit.animal needs a kit.place(...) before it.");
    try {
      animalPlace(name, this.placeName);
    } catch (e) {
      throw new FilmError(e.message);
    }
    const gltf = await this.models.load(asset(`models/${list.animals[name].file}`));
    this.animalMoves[name] ??= readMoves(gltf.animations);
    const animal = new Animal(this.models, gltf, list.animals[name], this.animalMoves[name], list, name, options);
    this.world.add(animal.root);
    this.animals.push(animal);
    return animal;
  }

  /** Open water with waves. Call .set(t, {amount, rise}) before each draw. */
  water(x0, x1, y0, y1, z, options) {
    const water = new Water(this.last?.info.surfaces ?? {}, x0, x1, y0, y1, z, options);
    // not soft: left out, contact shading of the walls behind it would be drawn over the water
    this.world.add(water.mesh);
    return water;
  }

  travel(path, t) {
    return travel(path, t);
  }

  // ---------------- what moves with them (effects.js) ----------------
  /** The pit, heap and thrown earth where a person plays "dig": give the person's own at, turn and scale. */
  digging({ at = [0, 0, 0], turn = 0, scale = 1, heap = null } = {}) {
    return new Dig(this, at, turn, scale, heap);
  }

  /** A run of water pipe through points [[x, y, z], ...], with elbows and collars. Call .set(amount, {show}). */
  pipeline(points, options) {
    return new Pipeline(this, points, options);
  }

  /** Water falling from at (a thing's .spout()) to the height floor, leaving it towards forward. */
  pour(at, { floor = 0, forward = [0, -1] } = {}) {
    return new Pour(this, at, floor, forward);
  }

  stroke(t, start = 0) {
    return stroke(t, start);
  }

  /** Puffs that rise from a point. */
  smoke(at, { colour = "FFFFFF", size = 1 } = {}) {
    return new Smoke(this, at, colour, size);
  }

  // ---------------- captions and labels (overlay.js) ----------------
  /** The big caption, centred; y is from -1 (bottom) to 1 (top). */
  caption(id, { y = 0.66 } = {}) {
    return this.pinCard(id, 0, y, null);
  }

  /** A small label at a fixed place on screen; with point ([x, y, z]), a line goes from it to that point. */
  label(id, x, y, { point = null } = {}) {
    return this.pinCard(id, x, y, point);
  }

  pinCard(id, x, y, point) {
    const text = this.texts.find((t) => t.id === id);
    const size = text && !this.cards.has(id) ? this.overlay.card(id, text.text, text.style, text.translated ? roomAt(x) : undefined) : { w: 0, h: 0 };
    cardAt(this.texts, this.cards, id, size, x, y);
    const card = new Card(text, size, x, y, point);
    this.cards.set(id, card);
    return card;
  }

  checkAllPlaced() {
    allPlaced(this.texts, this.cards);
  }

  /** A point [x, y, z] on the screen, -1 to 1 across and up; null behind the camera. far: its distance along the view. */
  seen(point) {
    const local = toThree(point).applyMatrix4(this.camera.matrixWorldInverse);
    if (local.z >= -1e-3) return null;
    const tall = SENSOR / 2 / LENS; // half the picture's height at distance 1
    return { x: local.x / -local.z / ((tall * W) / H), y: local.y / -local.z / tall, far: -local.z, tall };
  }

  /**
   * The texts of this moment, over the drawn picture, so that no blur or light touches them. t is the film's time (its
   * labels); tWords is the time of the voice (its spoken words). They differ only in a film made again in another language.
   */
  cardsAt(t, tWords = t) {
    if (this.clean) return this.overlay.show([]); // the Reel cover's pictures: the drawing only
    this.camera.updateMatrixWorld();
    const shown = [];
    for (const card of this.cards.values()) {
      if (!(card.text.t0 <= t && t < card.text.t1)) continue;
      const at = card.point && this.seen(card.point);
      const end = at && Math.abs(at.x) <= 1 && Math.abs(at.y) <= 1 ? [at.x, at.y] : null; // out of view: no line to nowhere
      shown.push({ card: card.size, x: card.x, y: card.y, end });
    }
    const now = this.words.filter((w) => w.t0 <= tWords && tWords < w.t1);
    const heads = now.length ? this.heads() : [];
    for (const w of now) {
      const y = faceBehind(heads, w.size.w / W, w.size.h / H, WORD_Y) ? WORD_Y_UP : WORD_Y;
      shown.push({ card: w.size, x: 0, y, end: null });
    }
    this.overlay.show(shown);
  }

  /** Where the heads of the people and animals in view are: {x, y, reach: half a head}, in the screen's -1 to 1. */
  heads() {
    const people = this.people.flatMap((p) => {
      if (!p.root.visible) return [];
      if (this.groups && p.place !== null && p.place !== this.shown) return []; // in the place not shown
      const size = p.root.scale.z; // the root carries the person's scale
      const { x, y, z } = p.root.position;
      const at = this.seen([x, y, z + 1.55 * size]);
      return at ? [{ x: at.x, y: at.y, reach: (0.22 * size) / at.far / at.tall }] : [];
    });
    this.world.updateMatrixWorld(true);
    // animals: the head bone, so it follows the head down when the animal eats or rests
    const animals = this.animals.flatMap((a) => {
      if (!a.root.visible) return [];
      const { at: point, size } = a.head(this.world);
      const at = this.seen(point);
      return at ? [{ x: at.x, y: at.y, reach: size / at.far / at.tall }] : [];
    });
    return [...people, ...animals];
  }

  /** blur, 0 to 1, softens what lies behind the target. */
  look(position, target, blur = 0) {
    const from = toThree(position);
    const to = toThree(target);
    this.camera.position.copy(from);
    this.camera.lookAt(to);
    for (const sun of this.suns) this.aimSun(sun, target);
    this.blur.aim(from.distanceTo(to), blur);
  }

  draw(t, tWords = t) {
    if (this.groups) {
      const shown = (this.shown = shownPlace(this.goTo, this.places.map((p) => p.name)));
      this.goTo = null; // a choice holds for one frame
      for (const [i, g] of this.groups.entries()) g.visible = i === shown;
      for (const [i, s] of this.skies.entries()) s.clouds.visible = i === shown;
      const s = this.skies[shown];
      this.scene.environment = s.environment;
      this.scene.environmentIntensity = s.intensity;
      this.clouds = s.clouds;
      this.mirror = s.mirror;
      this.scene.fog = s.fog;
    }
    for (const move of this.moving) move(t);
    for (const p of this.places) p.reset();
    for (const well of this.wells) well.finish();
    for (const p of this.pieces) p.finish();
    if (this.people.some((p) => p.held)) {
      this.scene.updateMatrixWorld(true);
      for (const p of this.people) p.handOver(this.world);
    }
    this.clouds?.position.copy(this.camera.position);
    this.mirror?.render(this.renderer, this.scene, this.camera);
    this.composer.render();
    this.cardsAt(t, tWords);
  }
}
