import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

const GEOMETRY = {
  plane: () => new THREE.PlaneGeometry(2.2, 2.2, 512, 512),
  cube: () => new THREE.BoxGeometry(1.4, 1.4, 1.4, 160, 160, 160),
  sphere: () => new THREE.SphereGeometry(1.05, 512, 256),
  cylinder: () => new THREE.CylinderGeometry(0.8, 0.8, 1.9, 384, 192, true),
};

/** Live PBR preview. Textures arrive as 8-bit RGBA (rows bottom-up). */
export class Preview {
  constructor(container) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x15171c);
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.05, 100);
    this.camera.position.set(0, 0.35, 4.2);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.autoRotateSpeed = 1.2;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.roomEnv = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.scene.environment = this.roomEnv;
    this.envIntensity = 1;

    // A key light makes small normal detail readable.
    this.light = new THREE.DirectionalLight(0xffffff, 1.6);
    this.light.position.set(2.5, 3, 2.5);
    this.scene.add(this.light);

    this.material = new THREE.MeshStandardMaterial({ color: 0x9a9a9a, roughness: 0.6, metalness: 0 });
    this.textures = {};
    this.mesh = new THREE.Mesh(GEOMETRY.sphere(), this.material);
    this.modelKind = 'sphere';
    this.scene.add(this.mesh);

    this.lightAngle = 0;
    this.spinLight = false;
    this._resize = this._resize.bind(this);
    new ResizeObserver(this._resize).observe(container);
    this._resize();
    this.renderer.setAnimationLoop(() => this._frame());
  }

  _resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  _frame() {
    if (this.spinLight) {
      this.lightAngle += 0.01;
      this.light.position.set(Math.cos(this.lightAngle) * 3.5, 2.5, Math.sin(this.lightAngle) * 3.5);
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  setModel(kind) {
    if (!GEOMETRY[kind] || kind === this.modelKind) return;
    this.mesh.geometry.dispose();
    this.mesh.geometry = GEOMETRY[kind]();
    this.material.side = kind === 'cylinder' ? THREE.DoubleSide : THREE.FrontSide;
    this.modelKind = kind;
  }

  _texture(key, rgba, w, h, srgb = false) {
    let tex = this.textures[key];
    if (!tex || tex.image.width !== w || tex.image.height !== h) {
      if (tex) tex.dispose();
      tex = new THREE.DataTexture(rgba, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.generateMipmaps = true;
      tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      this.textures[key] = tex;
    } else {
      tex.image.data = rgba;
    }
    tex.needsUpdate = true;
    return tex;
  }

  /** maps: {normal, ao, height, albedo?} as bottom-up RGBA8 arrays of size w*h*4 */
  setMaps(maps, w, h) {
    this.material.normalMap = this._texture('normal', maps.normal, w, h);
    this.material.aoMap = this._texture('ao', maps.ao, w, h);
    this.material.displacementMap = this._texture('height', maps.height, w, h);
    if (maps.albedo) {
      this.material.map = this._texture('albedo', maps.albedo, w, h, true);
    } else if (this.material.map) {
      this.material.map = null;
      if (this.textures.albedo) { this.textures.albedo.dispose(); delete this.textures.albedo; }
    }
    this.material.needsUpdate = true;
  }

  setMaterial({ roughness, metallic, color, displacement, normalFormat, aoStrength, tiling }) {
    const m = this.material;
    m.roughness = roughness;
    m.metalness = metallic;
    // With an albedo map the texture carries the colour.
    m.color.set(m.map ? '#ffffff' : color);
    m.displacementScale = displacement;
    m.displacementBias = -displacement * 0.5;
    // three.js reads OpenGL-style normals; flip green to preview DirectX maps correctly.
    m.normalScale.set(1, normalFormat === 'dx' ? -1 : 1);
    m.aoMapIntensity = aoStrength;
    const rep = tiling || 1;
    for (const t of Object.values(this.textures)) t.repeat.set(rep, rep);
  }

  /** Pause rendering while the 3D view is hidden (saves GPU time and power). */
  setActive(on) {
    this.renderer.setAnimationLoop(on ? () => this._frame() : null);
    if (on) this._resize();
  }

  setAutoRotate(on) { this.controls.autoRotate = on; }
  setSpinLight(on) { this.spinLight = on; }

  async loadHDRI(file) {
    const url = URL.createObjectURL(file);
    try {
      const tex = await new RGBELoader().loadAsync(url);
      tex.mapping = THREE.EquirectangularReflectionMapping;
      if (this.hdri) this.hdri.dispose();
      this.hdri = tex;
      this.scene.environment = tex;
      this.scene.background = tex;
      this.scene.backgroundBlurriness = 0.25;
      this.light.intensity = 0.6;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  resetEnvironment() {
    if (this.hdri) { this.hdri.dispose(); this.hdri = null; }
    this.scene.environment = this.roomEnv;
    this.scene.background = new THREE.Color(0x15171c);
    this.light.intensity = 1.6;
  }
}
