// ============================================================
// viewer.js — interactive 3D viewer (three.js + OrbitControls).
//
// - Orbit / zoom / pan with mouse and touch (OrbitControls).
// - Renders the triangle soup produced by OpenSCAD WebAssembly.
// - exportGLB() serialises the current geometry with the
//   three.js GLTFExporter (OpenSCAD 2025 has no native GLB export).
// ============================================================

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

export class Viewer {
  constructor(container) {
    this.container = container;
    this.spinning = false;
    this._raf = 0;
    this._clock = new THREE.Clock();

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x101216, 1);
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x101216);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 4000);
    this.camera.position.set(70, 55, 70);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 2;

    const hemi = new THREE.HemisphereLight(0xffffff, 0x30343c, 1.15);
    this.scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xffffff, 1.6);
    dir.position.set(60, 90, 40);
    this.scene.add(dir);
    const dir2 = new THREE.DirectionalLight(0x88aaff, 0.5);
    dir2.position.set(-60, -30, -50);
    this.scene.add(dir2);

    this.grid = new THREE.GridHelper(240, 48, 0x2c313a, 0x20242b);
    this.grid.visible = true;
    this.scene.add(this.grid);

    this.mesh = null;
    this.geometry = null;

    this._resizeObserver = new ResizeObserver(() => this._resize());
    this._resizeObserver.observe(container);
    this._resize();

    this._loop = this._loop.bind(this);
    this._raf = requestAnimationFrame(this._loop);
  }

  _resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  _loop() {
    const dt = this._clock.getDelta();
    if (this.spinning && this.mesh) this.mesh.rotation.z += dt * 0.9;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this._raf = requestAnimationFrame(this._loop);
  }

  /** Replace the displayed model with a flat triangle soup (Float32Array). */
  setGeometry(positions, { fit = false } = {}) {
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.geometry.dispose();
      this.mesh = null;
      this.geometry = null;
    }
    if (!positions || positions.length === 0) return;
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
    this.geometry.computeVertexNormals();
    this.geometry.computeBoundingBox();

    const material = new THREE.MeshStandardMaterial({
      color: 0xe8a33d,
      metalness: 0.08,
      roughness: 0.55,
      flatShading: true,
      side: THREE.DoubleSide, // direct renders may contain open surfaces
    });
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.scene.add(this.mesh);

    if (fit) this.fit();
  }

  /** Move the camera so the whole model is comfortably in view. */
  fit() {
    if (!this.mesh) return;
    const box = new THREE.Box3().setFromObject(this.mesh);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const radius = Math.max(size.length() / 2, 1);
    const dir = new THREE.Vector3(0.72, 0.6, 0.72).normalize();
    this.camera.position.copy(center).add(dir.multiplyScalar(radius * 3.1));
    this.camera.near = radius / 100;
    this.camera.far = radius * 100;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(center);
    this.grid.position.set(center.x, box.min.y, center.z);
    this.controls.update();
  }

  setSpinning(on) { this.spinning = !!on; }

  setGridVisible(on) { this.grid.visible = !!on; }

  /** Export the current model as GLB (binary glTF). Resolves with an ArrayBuffer. */
  exportGLB() {
    return new Promise((resolve, reject) => {
      if (!this.mesh) { reject(new Error('Nothing to export yet — render a model first.')); return; }
      const exporter = new GLTFExporter();
      exporter.parse(this.mesh, (result) => {
        resolve(result instanceof ArrayBuffer ? result : new TextEncoder().encode(JSON.stringify(result)).buffer);
      }, (err) => reject(err), { binary: true });
    });
  }

  dispose() {
    cancelAnimationFrame(this._raf);
    this._resizeObserver.disconnect();
    this.controls.dispose();
    if (this.geometry) this.geometry.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
