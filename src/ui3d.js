import * as THREE from 'three';

export const PALETTE = {
  fondo: '#1b1a17',
  tarjeta: '#2a2824',
  borde: '#3d3a34',
  texto: '#f2ede3',
  suave: '#b3ab9c',
  acento: '#f2b33d',
  bien: '#4cc46a',
  mal: '#ff4d3d',
  boton: '#3a372f'
};

export const PX_PER_M = 1600;
const FONT_FAMILY = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

export function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function drawText(ctx, text, x, y, sizePx, color = PALETTE.texto, { peso = 800, alinear = 'center', max } = {}) {
  ctx.font = `${peso} ${sizePx}px ${FONT_FAMILY}`;
  ctx.fillStyle = color;
  ctx.textAlign = alinear;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y, max);
}

export function drawCardBg(ctx, w, h, fill = PALETTE.tarjeta, stroke = PALETTE.borde) {
  roundRectPath(ctx, 4, 4, w - 8, h - 8, Math.min(w, h) * 0.12);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = stroke;
  ctx.stroke();
}

export function drawHeart(ctx, x, y, size, color) {
  ctx.beginPath();
  ctx.moveTo(x, y + size * 0.9);
  ctx.bezierCurveTo(x - size * 1.6, y - size * 0.2, x - size * 0.9, y - size * 1.4, x, y - size * 0.5);
  ctx.bezierCurveTo(x + size * 0.9, y - size * 1.4, x + size * 1.6, y - size * 0.2, x, y + size * 0.9);
  ctx.fillStyle = color;
  ctx.fill();
}

export function createPanel(w, h, paintFn) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * PX_PER_M);
  canvas.height = Math.ceil(h * PX_PER_M);
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
  );
  mesh.renderOrder = 20;
  mesh.userData.repintar = (fn = paintFn) => {
    paintFn = fn;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    fn(ctx, canvas.width, canvas.height);
    tex.needsUpdate = true;
  };
  mesh.userData.repintar();
  return mesh;
}

export function createButton(w, h, label, { fondo = PALETTE.boton, color = PALETTE.texto, px = 0.028, borde = PALETTE.borde } = {}) {
  const mesh = createPanel(w, h, (ctx, cw, ch) => {
    drawCardBg(ctx, cw, ch, fondo, borde);
    drawText(ctx, label, cw / 2, ch / 2 + 2, px * PX_PER_M, color, { max: cw - 24 });
  });
  mesh.userData.esBoton = true;
  mesh.renderOrder = 21;
  return mesh;
}

export function disposeTree(obj) {
  obj.traverse((child) => {
    if (child.geometry && !child.geometry.userData?.shared) {
      child.geometry.dispose();
    }
    if (child.material) {
      for (const m of [].concat(child.material)) {
        if (m.map && !m.map.userData?.shared) m.map.dispose();
        if (m.gradientMap && !m.gradientMap.userData?.shared) m.gradientMap.dispose();
        if (!m.userData?.shared) m.dispose();
      }
    }
  });
}

const _camPos = new THREE.Vector3();
const _camQuat = new THREE.Quaternion();
const _camScale = new THREE.Vector3();

function placeFlat(group, dist = 0.7, degDown = 12) {
  const rad = (degDown * Math.PI) / 180;
  group.position.set(0, -Math.sin(rad) * dist, -Math.cos(rad) * dist);
  group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), group.position.clone().negate().normalize());
}

export function snapPanel(session, group, dist = 0.7, degDown = 12) {
  if (!session.renderer.xr.isPresenting) {
    placeFlat(group, dist, degDown);
    return;
  }
  followPanel(session, group, dist, degDown, 1, true);
  group.userData.ajustar = true;
}

export function followPanel(session, group, dist, degDown, dt, immediate = false) {
  if (!group.visible || !session.renderer.xr.isPresenting) return;
  if (group.userData.ajustar) {
    immediate = true;
    group.userData.ajustar = false;
  }
  if (immediate) group.userData.siguiendo = true;

  session.renderer.xr.getCamera().matrixWorld.decompose(_camPos, _camQuat, _camScale);
  const look = new THREE.Vector3(0, 0, -1).applyQuaternion(_camQuat);
  const horiz = new THREE.Vector3(look.x, 0, look.z);
  if (horiz.lengthSq() < 0.01) {
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(_camQuat);
    horiz.set(up.x, 0, up.z).multiplyScalar(look.y < 0 ? 1 : -1);
    if (horiz.lengthSq() < 1e-6) return;
  }
  horiz.normalize();

  const rad = (degDown * Math.PI) / 180;
  const target = _camPos.clone().addScaledVector(horiz, Math.cos(rad) * dist);
  target.y -= Math.sin(rad) * dist;

  const cur = group.getWorldPosition(new THREE.Vector3());
  const curDir = cur.clone().sub(_camPos).setY(0);
  const angle = curDir.lengthSq() > 1e-6 ? curDir.normalize().angleTo(horiz) : Math.PI;
  if (angle > (25 * Math.PI) / 180 || Math.abs(cur.y - target.y) > 0.15 || Math.abs(cur.distanceTo(_camPos) - dist) > 0.2) {
    group.userData.siguiendo = true;
  }
  if (!group.userData.siguiendo) return;

  cur.lerp(target, immediate ? 1 : Math.min(1, dt * 5));
  if (cur.distanceTo(target) < 0.01) group.userData.siguiendo = false;

  const parent = group.parent;
  parent.updateMatrixWorld();
  group.position.copy(parent.worldToLocal(cur.clone()));
  const qWorld = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 0, 1),
    _camPos.clone().sub(cur).normalize()
  );
  group.quaternion.copy(parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(qWorld));
}
