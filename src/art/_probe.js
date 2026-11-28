import * as THREE from "three";
import { mat, color, bake } from "./materials.js";
import { P } from "./palette.js";
export const galleryItems = {
  wall: () => { const g = new THREE.Group(); const w = new THREE.Mesh(new THREE.BoxGeometry(4, 3, 0.4), mat("brick:brickRed")); w.position.y = 1.5; g.add(w);
    const s = new THREE.Mesh(new THREE.SphereGeometry(0.6, 48, 32), color(P.coatTeal, 0.5)); s.position.set(0, 0.6, 1.2); g.add(s); return bake(g); },
  clap: () => { const g = new THREE.Group(); const w = new THREE.Mesh(new THREE.BoxGeometry(4, 3, 0.4), mat("clapboard:clapboardBlue")); w.position.y = 1.5; g.add(w); return bake(g); },
  side: () => { const g = new THREE.Group(); const w = new THREE.Mesh(new THREE.BoxGeometry(4, 0.2, 4), mat("sidewalk")); w.position.y = 0.1; g.add(w); return bake(g); },
};
