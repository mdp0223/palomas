import * as THREE from 'three';
import { createPanel, disposeTree, drawText, PX_PER_M } from './ui3d.js';
import { getWeaponModelClone, onPalomasModelsReady } from './models.js';
import {
  BaseballBatTracker,
  closestPointOnSegment,
  ControllerThrowTracker,
  createArcPreview,
  createBaseballBatMesh,
  createGrenadeMesh,
  createTomatoMesh,
  resolveBatBallCollision,
  TOMATO_RADIUS
} from './throw-physics.js';

const MIN_ZOOM = 1;
const MAX_ZOOM = 12;
const BASE_SCOPE_FOV = 42; // 1x = 42° -> 4x = 10.5° -> 8x = 5.25° -> 12x = 3.5°
const DEG = Math.PI / 180;
const PALM_TOMATO_OFFSET = new THREE.Vector3(0, 0.038, -0.055);
const PALM_GRENADE_OFFSET = new THREE.Vector3(0, 0.018, -0.05);

export const WEAPONS = {
  pistola: { nombre: '🎯 Pistola', switchLabel: '🎯 Pistola', color: 0xd9a131, desde: 0 },
  tomates: { nombre: '🍅 Tomates', switchLabel: '🍅 Tomates', color: 0xe62020, desde: 0 },
  bate: { nombre: '⚾ Bate', switchLabel: '⚾ Bate · 🍅 otra mano', color: 0xd97706, desde: 0 },
  escopeta: { nombre: '💥 Escopeta', switchLabel: '💥 Escopeta', color: 0xc9695a, desde: 10 },
  automatica: { nombre: '🔫 Automática', switchLabel: '🔫 Automática', color: 0x5f9fd1, desde: 35 }
};

export const GRENADE_UNLOCK_AT = 0; // Granadas físicas disponibles desde la 1ra ronda
export const GRENADES_PER_ROUND = 3;
const SHOTGUN_CONE = 7 * DEG;
const AUTO_INTERVAL = 0.15;

export const unlockedWeapons = (total) => Object.keys(WEAPONS).filter((k) => total >= WEAPONS[k].desde);

function buildWeaponMesh(kind = 'pistola', { offHand = false } = {}) {
  if (kind === 'bate' && !offHand) return createBaseballBatMesh();
  if (kind === 'tomates' || (kind === 'bate' && offHand)) {
    const g = new THREE.Group();
    const isBatOffHand = kind === 'bate' && offHand;
    const ready = createTomatoMesh(isBatOffHand ? 1.08 : 0.96);
    ready.position.copy(PALM_TOMATO_OFFSET);
    if (!isBatOffHand) ready.position.y = 0.026;
    g.add(ready);
    g.userData.readyTomato = ready;
    g.userData.baseY = ready.position.y;
    g.userData.baseScale = ready.scale.x;
    return g;
  }

  const g = new THREE.Group();
  const accent = (WEAPONS[kind] || WEAPONS.pistola).color;
  const mat = (c, opts = {}) =>
    new THREE.MeshStandardMaterial({
      color: c,
      roughness: opts.roughness ?? 0.34,
      metalness: opts.metalness ?? 0.65
    });

  const box = (w, h, d, c, x, y, z, rx = 0, opts = {}) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(c, opts));
    m.position.set(x, y, z);
    m.rotation.x = rx;
    g.add(m);
  };
  const cyl = (r, len, c, x, y, z, opts = {}) => {
    const m = new THREE.Mesh(
      new THREE.CylinderGeometry(r, r, len, 16).rotateX(Math.PI / 2),
      mat(c, { roughness: 0.28, metalness: 0.78, ...opts })
    );
    m.position.set(x, y, z);
    g.add(m);
  };

  // Cuerpo y cañón del arma: usar modelo 3D PBR (.glb) si ya está cargado
  const glbWeapon = getWeaponModelClone(kind);
  let flashZ = -0.245;
  let flashY = -0.012;
  if (glbWeapon) {
    g.add(glbWeapon.group);
    flashZ = glbWeapon.muzzleZ;
    flashY = glbWeapon.muzzleY;
    // Pequeño indicador de color de arma en el riel superior
    box(0.022, 0.004, 0.12, accent, 0, 0.019, -0.02, 0, { roughness: 0.34, metalness: 0.45 });
  } else {
    box(0.044, 0.052, 0.2, 0x262930, 0, -0.012, 0.01, 0, { roughness: 0.32, metalness: 0.68 });
    box(0.032, 0.095, 0.036, 0x3a3f48, 0, -0.072, 0.085, 0.34, { roughness: 0.82, metalness: 0.1 });
    box(0.046, 0.008, 0.16, accent, 0, 0.017, 0.01, 0, { roughness: 0.36, metalness: 0.25 });

    if (kind === 'escopeta') {
      cyl(0.0095, 0.18, 0x15171a, -0.012, -0.012, -0.14);
      cyl(0.0095, 0.18, 0x15171a, 0.012, -0.012, -0.14);
    } else {
      cyl(0.0115, 0.18, 0x15171a, 0, -0.012, -0.14);
    }
    if (kind === 'automatica') {
      box(0.024, 0.075, 0.032, accent, 0, -0.06, -0.03, -0.2, { roughness: 0.4, metalness: 0.3 });
    }

    if (kind !== 'escopeta') {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.013, 0.004, 8, 20),
        new THREE.MeshBasicMaterial({ color: accent })
      );
      ring.position.set(0, -0.012, -0.232);
      g.add(ring);
    }
  }

  const flash = new THREE.Mesh(
    new THREE.SphereGeometry(glbWeapon ? 0.036 : 0.026, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.9 })
  );
  flash.position.set(0, flashY, flashZ);
  flash.visible = false;
  g.add(flash);
  g.userData.flash = flash;
  g.userData.isGlb = Boolean(glbWeapon);

  // Montura + tubo de mira telescópica física sobre el arma (estilo Ventana Roja: se acerca al ojo)
  box(0.018, 0.022, 0.026, 0x1c1f26, 0, 0.028, -0.08);
  box(0.018, 0.022, 0.026, 0x1c1f26, 0, 0.028, 0.03);
  const scopeTube = new THREE.Mesh(
    new THREE.CylinderGeometry(0.036, 0.033, 0.25, 24, 1, true).rotateX(Math.PI / 2),
    mat(0x1f232a)
  );
  scopeTube.position.set(0, 0.068, -0.045);
  g.add(scopeTube);

  // Aro frontal con acento y ocular trasero negro mate para encuadrar cómodo cerca del ojo
  const frontRim = new THREE.Mesh(
    new THREE.TorusGeometry(0.0345, 0.0038, 8, 24),
    new THREE.MeshBasicMaterial({ color: accent })
  );
  frontRim.position.set(0, 0.068, -0.17);
  g.add(frontRim);

  const eyeCup = new THREE.Mesh(
    new THREE.RingGeometry(0.031, 0.043, 32),
    new THREE.MeshBasicMaterial({ color: 0x050505, side: THREE.DoubleSide })
  );
  eyeCup.position.set(0, 0.068, 0.0805);
  g.add(eyeCup);

  const scopeAnchor = new THREE.Group();
  scopeAnchor.position.set(0, 0.068, 0);
  g.add(scopeAnchor);
  g.userData.scopeAnchor = scopeAnchor;
  return g;
}

export function createWeaponSystem(session, { sfx, juego }) {
  const { escena, renderer, controles, vibrar } = session;
  const realCamCfg = juego.camaraReal || null;
  let zoom = realCamCfg ? 3.0 : 2.5;
  let lastZoom = 4.0;
  let lastZoomTick = Math.round(zoom);
  let btnALatch = false;
  let btnBLatch = false;
  let btnYLatch = false;

  let currentWeapon = 'pistola';
  let laserOn = juego.laser !== false;
  const knownWeapons = unlockedWeapons(juego.total());
  let grenadesUnlocked = juego.total() >= GRENADE_UNLOCK_AT;

  const flyingGrenades = [];
  const flyingTomatoes = [];
  const splatParticles = [];
  const arcPreview = createArcPreview(escena, 0xfacc15, 14);

  // Per-controller 6DoF throw & bat trackers
  const ctrlState = new WeakMap();
  const getCtrlState = (ctrl) => {
    let st = ctrlState.get(ctrl);
    if (!st) {
      st = {
        throwTracker: new ControllerThrowTracker(),
        batTracker: new BaseballBatTracker(),
        heldMesh: null,
        recoilT: 0,
        flashT: 0,
        respawnT: 0,
        lastWindupHapticMs: 0
      };
      ctrlState.set(ctrl, st);
    }
    return st;
  };

  // Mira óptica montada en el arma (estilo Ventana Roja): mezcla el render 3D virtual (marcadores/efectos)
  // con la imagen en vivo de la cámara real recortada y ampliada según el zoom del stick analógico!
  const scopeRig = new THREE.Group();
  const scopeRT = new THREE.WebGLRenderTarget(512, 512, { samples: 0 });
  scopeRT.texture.colorSpace = THREE.NoColorSpace;
  const scopeCam = new THREE.PerspectiveCamera(BASE_SCOPE_FOV / zoom, 1, 0.08, 1200);
  scopeCam.position.set(0, 0, -0.17);
  scopeRig.add(scopeCam);

  let vidTex = null;
  if (realCamCfg?.video) {
    vidTex = new THREE.VideoTexture(realCamCfg.video);
    vidTex.colorSpace = THREE.NoColorSpace;
    vidTex.minFilter = THREE.LinearFilter;
    vidTex.magFilter = THREE.LinearFilter;
  }

  const lensMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      tRT: { value: scopeRT.texture },
      tVid: { value: vidTex },
      useVid: { value: 0 },
      passthrough: { value: 0 },
      M: { value: new THREE.Matrix3() },
      tanS: { value: Math.tan(((BASE_SCOPE_FOV / zoom) * 0.5) * DEG) },
      tanCam: { value: new THREE.Vector2(1, 1) }
    },
    vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: [
      'uniform sampler2D tRT; uniform sampler2D tVid; uniform float useVid; uniform float passthrough; uniform mat3 M; uniform float tanS; uniform vec2 tanCam;',
      'varying vec2 vUv;',
      'void main(){',
      '  vec4 v = texture2D(tRT, vUv);',
      '  if (useVid > 0.5) {',
      '    vec3 d = M * normalize(vec3((vUv.x * 2.0 - 1.0) * tanS, (vUv.y * 2.0 - 1.0) * tanS, -1.0));',
      '    vec3 bg = vec3(0.02, 0.03, 0.05);',
      '    if (d.z < -0.01) {',
      '      vec2 p = d.xy / (-d.z);',
      '      vec2 uv = vec2(0.5 + p.x / tanCam.x * 0.5, 0.5 + p.y / tanCam.y * 0.5);',
      '      if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) bg = texture2D(tVid, uv).rgb;',
      '    }',
      '    gl_FragColor = vec4(mix(bg, v.rgb, v.a), 1.0);',
      '  } else if (passthrough > 0.5) {',
      '    gl_FragColor = vec4(v.rgb, v.a);',
      '  } else {',
      '    gl_FragColor = vec4(v.rgb, 1.0);',
      '  }',
      '}'
    ].join('\n')
  });

  const lensMesh = new THREE.Mesh(new THREE.CircleGeometry(0.0315, 40), lensMat);
  lensMesh.position.set(0, 0, 0.0815);
  scopeRig.add(lensMesh);

  const reticleCanvas = document.createElement('canvas');
  reticleCanvas.width = 256;
  reticleCanvas.height = 256;
  const reticleTex = new THREE.CanvasTexture(reticleCanvas);
  const reticleMesh = new THREE.Mesh(
    new THREE.CircleGeometry(0.0318, 40),
    new THREE.MeshBasicMaterial({ map: reticleTex, transparent: true, depthWrite: false, fog: false })
  );
  reticleMesh.position.set(0, 0, 0.0824);
  scopeRig.add(reticleMesh);

  let lastReticleZoomTxt = '';
  function paintReticle(force = false) {
    const zTxt = zoom >= 10 ? `×${zoom.toFixed(0)}` : `×${zoom.toFixed(1)}`;
    if (!force && zTxt === lastReticleZoomTxt) return;
    lastReticleZoomTxt = zTxt;
    const g = reticleCanvas.getContext('2d');
    g.clearRect(0, 0, 256, 256);

    // Finas líneas centrales de francotirador + postes gruesos en los bordes (estilo Ventana Roja)
    g.strokeStyle = 'rgba(0, 0, 0, 0.88)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, 128);
    g.lineTo(256, 128);
    g.moveTo(128, 0);
    g.lineTo(128, 256);
    g.stroke();

    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(0, 128);
    g.lineTo(66, 128);
    g.moveTo(190, 128);
    g.lineTo(256, 128);
    g.moveTo(128, 192);
    g.lineTo(128, 256);
    g.stroke();

    // Punto rojo central luminoso
    g.fillStyle = '#ff3b2a';
    g.beginPath();
    g.arc(128, 128, 3.8, 0, Math.PI * 2);
    g.fill();

    // Borde circular oscuro tipo ocular óptico
    const vig = g.createRadialGradient(128, 128, 102, 128, 128, 128);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(0.86, 'rgba(0,0,0,0.22)');
    vig.addColorStop(1, 'rgba(0,0,0,1)');
    g.fillStyle = vig;
    g.fillRect(0, 0, 256, 256);

    // Indicador nítido del nivel de zoom actual en la parte inferior del lente
    g.font = '800 22px ui-monospace, Menlo, Consolas, monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineWidth = 5;
    g.strokeStyle = 'rgba(0,0,0,0.9)';
    g.strokeText(zTxt, 128, 214);
    g.fillStyle = '#fde047';
    g.fillText(zTxt, 128, 214);

    reticleTex.needsUpdate = true;
  }
  paintReticle(true);

  function setZoom(next, silent = false) {
    const clamped = THREE.MathUtils.clamp(Number(next) || 1, MIN_ZOOM, MAX_ZOOM);
    if (Math.abs(clamped - zoom) < 0.005) return;
    zoom = clamped;
    if (zoom > 1.2) lastZoom = zoom;
    const fov = BASE_SCOPE_FOV / zoom;
    scopeCam.fov = fov;
    scopeCam.updateProjectionMatrix();
    lensMat.uniforms.tanS.value = Math.tan((fov * 0.5) * DEG);
    paintReticle(false);
    if (!silent) sfx.toque();
  }

  const headPos = new THREE.Vector3();
  const headQuat = new THREE.Quaternion();
  const headScale = new THREE.Vector3();
  const scopeWorldQuat = new THREE.Quaternion();
  const calibQuat = new THREE.Quaternion();
  const calibEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const relQuat = new THREE.Quaternion();
  const relMat4 = new THREE.Matrix4();
  const centerRayCam = new THREE.Vector3();
  const lastScopeRealState = { zoom, centerU: 0.5, centerV: 0.5, enCamara: false };
  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpHandle = new THREE.Vector3();
  const tmpTip = new THREE.Vector3();
  const tmpTargetPos = new THREE.Vector3();
  const tmpClosest = new THREE.Vector3();
  const tmpAxis = new THREE.Vector3();
  const tmpSpinQuat = new THREE.Quaternion();
  const tmpMagnus = new THREE.Vector3();
  const segRay = new THREE.Raycaster();
  const segDir = new THREE.Vector3();
  const segHitMatrix = new THREE.Matrix3();
  const segHitNormal = new THREE.Vector3();

  // Dedicated Hand-Tracking weapon/bat/held-item rig
  const handRigGroup = new THREE.Group();
  escena.add(handRigGroup);
  const handBatMesh = buildWeaponMesh('bate', { offHand: false });
  handBatMesh.visible = false;
  handRigGroup.add(handBatMesh);

  // Refresh held weapon meshes automatically once GLB models finish preloading
  let glbRefreshToken = 0;
  onPalomasModelsReady(() => {
    glbRefreshToken++;
    for (const c of controles) {
      if (c.userData?.arma && !c.userData.arma.userData?.isGlb) {
        c.userData.tipoArma = `__refresh_${glbRefreshToken}`;
      }
    }
    if (handGunMesh && !handGunMesh.userData?.isGlb) {
      handGunType = `__refresh_${glbRefreshToken}`;
    }
  });
  const handBatTracker = new BaseballBatTracker();
  const handGunHolder = new THREE.Group();
  escena.add(handGunHolder);
  let handGunMesh = null;
  let handGunType = '';
  const handHeldMesh = {
    left: { kind: null, mesh: null },
    right: { kind: null, mesh: null }
  };
  const handAutoTimer = { left: 0, right: 0 };
  const handRaycaster = new THREE.Raycaster();

  function handSource(side) {
    return { hand: true, handedness: side };
  }

  function clearHandHeld(side) {
    const entry = handHeldMesh[side];
    if (entry.mesh) {
      entry.mesh.removeFromParent();
      entry.mesh = null;
    }
    entry.kind = null;
  }

  function fireHandShot(side, origin, dir) {
    const src = handSource(side);
    const xrAudio = session.xrKit?.audio;

    if (currentWeapon === 'escopeta') {
      const hits = session
        .objetos(juego.objetivo)
        .map((item) => {
          const p = item.obj.getWorldPosition(new THREE.Vector3());
          return { id: item.id, p, a: dir.angleTo(p.clone().sub(origin)) };
        })
        .filter((x) => x.a < SHOTGUN_CONE)
        .sort((a, b) => a.a - b.a)
        .slice(0, 3);

      for (let i = 0; i < 5; i++) {
        const spread = dir
          .clone()
          .add(new THREE.Vector3((Math.random() - 0.5) * 0.12, (Math.random() - 0.5) * 0.12, (Math.random() - 0.5) * 0.12))
          .normalize();
        juego.tiro(origin, origin.clone().addScaledVector(spread, 5));
      }
      (sfx.escopeta || sfx.disparo)();
      xrAudio?.playGunshot?.('shotgun', origin);
      for (const h of hits) session.tocar(h.id, src, h.p);
      return;
    }

    handRaycaster.ray.origin.copy(origin);
    handRaycaster.ray.direction.copy(dir);
    const items = session.objetos(juego.objetivo);
    const hitMeshes = items.map((x) => x.obj);
    const hits = handRaycaster.intersectObjects(hitMeshes, false);
    (sfx.disparo)();
    xrAudio?.playGunshot?.(currentWeapon === 'automatica' ? 'rifle' : 'pistol', origin);
    if (hits.length > 0) {
      const targetId = hits[0].object.userData?.toque?.id;
      if (targetId) session.tocar(targetId, src, hits[0].point);
    } else {
      const endPt = origin.clone().addScaledVector(dir, 5);
      juego.tiro(origin, endPt);
    }
  }

  const getMainCtrl = () =>
    controles.find((c) => c.userData.fuente && !c.userData.fuente.hand && c.userData.fuente.handedness === 'right') ||
    controles.find((c) => c.userData.fuente && !c.userData.fuente.hand);

  const getOffCtrl = (mainCtrl) =>
    controles.find((c) => c !== mainCtrl && c.userData.fuente && !c.userData.fuente.hand) || null;

  // Compact, transient hand pill: only shows briefly on weapon switch / events, then fades away cleanly
  const labelPanel = createPanel(0.22, 0.036, () => {});
  labelPanel.material.depthWrite = false;
  labelPanel.material.depthTest = true;
  labelPanel.renderOrder = 6;
  labelPanel.position.set(0, 0.118, 0.012);
  labelPanel.visible = false;

  let labelText = '';
  let labelRenderedKey = '';
  let labelAccent = null;
  let labelShowUntil = 0;
  const LABEL_FADE_MS = 450;

  function showHandLabel(msg, { duration = 1800, accent = null, withSfx = false } = {}) {
    labelText = msg;
    labelAccent = accent;
    labelShowUntil = performance.now() + duration;
    if (withSfx) sfx.meta?.();
  }

  function syncLabel(ctrl, now, lookingInScope = false) {
    if (!ctrl || !renderer.xr.isPresenting || lookingInScope || !labelText || now >= labelShowUntil + LABEL_FADE_MS) {
      labelPanel.visible = false;
      return;
    }
    const alpha = now <= labelShowUntil ? 1 : Math.max(0, 1 - (now - labelShowUntil) / LABEL_FADE_MS);
    const smoothAlpha = alpha * alpha;
    if (smoothAlpha <= 0.01) {
      labelPanel.visible = false;
      return;
    }
    const renderKey = `${labelText}|${labelAccent || ''}`;
    if (renderKey !== labelRenderedKey) {
      labelRenderedKey = renderKey;
      const isUnlock = labelAccent === '#4cc46a';
      labelPanel.userData.repintar((ctx, w, h) => {
        ctx.fillStyle = isUnlock ? 'rgba(20, 44, 24, 0.86)' : 'rgba(22, 21, 18, 0.8)';
        ctx.beginPath();
        ctx.roundRect(2, 2, w - 4, h - 4, h * 0.44);
        ctx.fill();
        ctx.strokeStyle = labelAccent || 'rgba(242, 179, 61, 0.55)';
        ctx.lineWidth = 2.5;
        ctx.stroke();
        drawText(ctx, labelText, w / 2, h / 2 + 1, 0.0145 * PX_PER_M, isUnlock ? '#e8ffe8' : '#f2ede3', { peso: 800, max: w - 18 });
      });
    }
    labelPanel.material.opacity = smoothAlpha;
    labelPanel.visible = true;
    if (labelPanel.parent !== ctrl) ctrl.add(labelPanel);
  }

  const laserGeo = new THREE.CylinderGeometry(0.0016, 0.0016, 1, 6).rotateX(Math.PI / 2).translate(0, 0, -0.5);
  const laserMat = new THREE.MeshBasicMaterial({ color: 0xe0483c, transparent: true, opacity: 0.55, depthTest: false, depthWrite: false });
  const dotGeo = new THREE.SphereGeometry(0.01, 10, 8);
  const dotMat = new THREE.MeshBasicMaterial({ color: 0xff6b5c, depthTest: false, depthWrite: false });
  const splatDropGeo = new THREE.SphereGeometry(0.022, 6, 5);
  const splatDropMat = new THREE.MeshBasicMaterial({ color: 0xe62020 });

  const forwardOf = (ctrl) => new THREE.Vector3(0, 0, -1).applyQuaternion(ctrl.getWorldQuaternion(new THREE.Quaternion()));
  const poseNodeOf = (ctrl) => (ctrl.userData.agarre && ctrl.userData.agarre.position.lengthSq() > 0.0001 ? ctrl.userData.agarre : ctrl);

  function clearHeldMesh(ctrl) {
    const st = getCtrlState(ctrl);
    if (st.heldMesh) {
      st.heldMesh.removeFromParent();
      st.heldMesh = null;
    }
    st.throwTracker.holding = false;
    st.throwTracker.holdKind = null;
  }

  function spawnTomatoSplash(worldPos, count = 10) {
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(splatDropGeo, splatDropMat);
      m.position.copy(worldPos);
      escena.add(m);
      splatParticles.push({
        m,
        v: new THREE.Vector3((Math.random() - 0.5) * 3.8, 0.8 + Math.random() * 2.6, (Math.random() - 0.5) * 3.8),
        life: 0.45 + Math.random() * 0.25
      });
    }
  }

  function getPalmWorldPos(ctrl, offset, out) {
    const node = poseNodeOf(ctrl);
    node.updateWorldMatrix(true, false);
    return out.copy(offset).applyMatrix4(node.matrixWorld);
  }

  function spawnAirborneTomato(origin, velocity, angularVelocity, source, { batCooldown = 0.06 } = {}) {
    const mesh = createTomatoMesh(1.04);
    mesh.position.copy(origin);
    escena.add(mesh);
    flyingTomatoes.push({
      m: mesh,
      prevPos: origin.clone(),
      v: velocity,
      omega: angularVelocity,
      t: 0,
      batted: false,
      batCooldown,
      fuente: source
    });
  }

  function spawnSelfTossTomato(ctrl, fromPos = null) {
    renderer.xr.getCamera().matrixWorld.decompose(headPos, headQuat, headScale);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(headQuat);
    fwd.y = 0;
    if (fwd.lengthSq() < 0.01) fwd.set(0, 0, -1);
    fwd.normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const strikeTarget = headPos.clone().addScaledVector(fwd, 0.62).addScaledVector(right, 0.06).add(new THREE.Vector3(0, -0.26, 0));

    let origin = null;
    const mainCtrl = getMainCtrl();
    const offCtrl = getOffCtrl(mainCtrl);

    if (fromPos) {
      origin = fromPos.clone();
    } else if (offCtrl) {
      const offPos = getPalmWorldPos(offCtrl, PALM_TOMATO_OFFSET, new THREE.Vector3());
      const relHead = offPos.clone().sub(headPos);
      // Launch right out of the off-hand tomato if the hand is raised in front of the player
      if (relHead.dot(fwd) > 0.14 && offPos.y > headPos.y - 0.72 && relHead.length() < 0.95) {
        origin = offPos;
      }
      getCtrlState(offCtrl).respawnT = 0.34;
    }

    if (!origin) origin = strikeTarget.clone();

    // Gentle upward toss with a slight horizontal nudge toward the comfortable strike zone
    const horiz = new THREE.Vector3(strikeTarget.x - origin.x, 0, strikeTarget.z - origin.z);
    if (horiz.length() > 0.38) horiz.setLength(0.38);
    const vel = new THREE.Vector3(horiz.x * 1.15 + fwd.x * 0.12, 3.55, horiz.z * 1.15 + fwd.z * 0.12);
    spawnAirborneTomato(origin, vel, new THREE.Vector3(1.8, 2.2, -1.2), ctrl.userData.fuente, { batCooldown: 0.07 });
    sfx.agarrar?.();
  }

  function beginHoldItem(ctrl, kind) {
    const st = getCtrlState(ctrl);
    if (st.throwTracker.holding) return false;
    if (kind === 'grenade' && juego.granadas() <= 0) {
      sfx.toque();
      showHandLabel('Sin granadas', { duration: 1300, accent: '#ff4d3d' });
      return false;
    }
    const node = poseNodeOf(ctrl);
    const mesh = kind === 'grenade' ? createGrenadeMesh(1.05) : createTomatoMesh(1.06);
    mesh.position.copy(kind === 'grenade' ? PALM_GRENADE_OFFSET : PALM_TOMATO_OFFSET);
    node.add(mesh);
    st.heldMesh = mesh;
    st.throwTracker.beginHold(kind, performance.now() * 0.001);
    sfx.agarrar?.();
    vibrar?.(ctrl.userData.fuente, 0.25, 28);
    return true;
  }

  function releaseHoldItem(ctrl, expectedKind = null) {
    const st = getCtrlState(ctrl);
    if (!st.throwTracker.holding) return false;
    if (expectedKind && st.throwTracker.holdKind !== expectedKind) return false;

    const kind = st.throwTracker.holdKind;
    const isBatOffHandToss = kind === 'tomato' && currentWeapon === 'bate';
    const node = poseNodeOf(ctrl);
    node.updateWorldMatrix(true, false);
    const rel = st.throwTracker.computeRelease(
      performance.now() * 0.001,
      forwardOf(ctrl),
      isBatOffHandToss
        ? { speedBoost: 1.32, minThrowSpeed: 0.72, minLaunchSpeed: 1.4, maxSpeed: 15, allowDrop: true }
        : { speedBoost: kind === 'grenade' ? 1.55 : 1.75, maxSpeed: kind === 'grenade' ? 14 : 18 }
    );
    clearHeldMesh(ctrl);
    arcPreview.hide();

    if (!juego.puedeTirar()) return false;

    if (kind === 'grenade') {
      if (!juego.usarGranada()) {
        sfx.toque();
        return false;
      }
      const mesh = createGrenadeMesh(1.0);
      mesh.position.copy(rel.origin);
      escena.add(mesh);
      flyingGrenades.push({
        m: mesh,
        prevPos: rel.origin.clone(),
        v: rel.velocity,
        omega: rel.angularVelocity,
        t: 0,
        bounces: 0,
        fuente: ctrl.userData.fuente
      });
      sfx.toque();
      vibrar?.(ctrl.userData.fuente, 0.35 + rel.force01 * 0.5, Math.round(40 + rel.force01 * 55));
      showHandLabel(`💣 ${juego.granadas()}`, { duration: 1100 });
      return true;
    }

    if (kind === 'tomato') {
      st.respawnT = 0.34;
      if (isBatOffHandToss && rel.wasQuickTap) {
        // Quick tap on off-hand trigger pops the tomato straight up from the hand for easy batting
        spawnSelfTossTomato(ctrl, rel.origin);
        vibrar?.(ctrl.userData.fuente, 0.22, 25);
        return true;
      }
      spawnAirborneTomato(rel.origin, rel.velocity, rel.angularVelocity, ctrl.userData.fuente, {
        batCooldown: isBatOffHandToss ? 0.06 : 0.08
      });
      sfx.toque();
      vibrar?.(ctrl.userData.fuente, 0.25 + rel.force01 * 0.5, Math.round(30 + rel.force01 * 55));
      return true;
    }
    return false;
  }

  function hitTargetsAlongSegment(p0, p1, radius, source, tag = '', onHitSfx = null) {
    const r2 = radius * radius;
    const birds = juego.aves?.();
    if (birds && juego.golpearAve) {
      for (const b of [...birds]) {
        if (b.fase === 'mareado') continue;
        b.caja.getWorldPosition(tmpTargetPos);
        const { distSq } = closestPointOnSegment(tmpTargetPos, p0, p1, tmpClosest);
        if (distSq <= r2) {
          onHitSfx?.();
          juego.golpearAve(b, source, tmpTargetPos.clone(), tag);
          return true;
        }
      }
      return false;
    }
    // Fallback for Camera XR targets
    const rCam2 = (radius + 0.15) * (radius + 0.15);
    const objs = session.objetos(juego.objetivo);
    for (const item of objs) {
      item.obj.getWorldPosition(tmpTargetPos);
      const { distSq } = closestPointOnSegment(tmpTargetPos, p0, p1, tmpClosest);
      if (distSq <= rCam2) {
        onHitSfx?.();
        session.tocar(item.id, source, tmpTargetPos.clone());
        return true;
      }
    }
    return false;
  }

  session.alApretar = (ctrl) => {
    if (!juego.puedeTirar() || !ctrl.userData.fuente || ctrl.userData.fuente.hand) return false;
    const isMain = ctrl === getMainCtrl();

    // Tomates: hold trigger to grab tomato, release to throw with real 6DoF physics!
    if (currentWeapon === 'tomates') {
      beginHoldItem(ctrl, 'tomato');
      return true;
    }

    // Bate: off-hand holds & tosses its visible tomato with 6DoF physics (or tap to pop up);
    // dominant bat-hand trigger gives a quick one-handed self-toss into the strike zone!
    if (currentWeapon === 'bate') {
      if (!isMain) {
        beginHoldItem(ctrl, 'tomato');
        return true;
      }
      spawnSelfTossTomato(ctrl);
      return true;
    }

    if (!isMain) return false;

    const st = getCtrlState(ctrl);
    st.recoilT = 0.1;
    st.flashT = 0.055;

    if (currentWeapon === 'escopeta') {
      const origin = ctrl.getWorldPosition(new THREE.Vector3());
      const dir = forwardOf(ctrl);
      const hits = session
        .objetos(juego.objetivo)
        .map((item) => {
          const p = item.obj.getWorldPosition(new THREE.Vector3());
          return { id: item.id, p, a: dir.angleTo(p.clone().sub(origin)) };
        })
        .filter((x) => x.a < SHOTGUN_CONE)
        .sort((a, b) => a.a - b.a)
        .slice(0, 3);

      for (let i = 0; i < 5; i++) {
        const spread = dir
          .clone()
          .add(new THREE.Vector3((Math.random() - 0.5) * 0.12, (Math.random() - 0.5) * 0.12, (Math.random() - 0.5) * 0.12))
          .normalize();
        juego.tiro(origin, origin.clone().addScaledVector(spread, 5));
      }
      (sfx.escopeta || sfx.disparo)();
      if (!hits.length) {
        session.alGatilloLibre?.(ctrl.userData.fuente);
        return true;
      }
      for (const h of hits) session.tocar(h.id, ctrl.userData.fuente, h.p);
      return true;
    }
    if (currentWeapon === 'automatica') {
      ctrl.userData.rafaga = true;
      ctrl.userData.proximo = 0;
      return true;
    }
    // Pistola (starter): let default precise raycast handle hit while showing recoil + flash!
    return false;
  };

  session.alSoltar = (ctrl) => {
    ctrl.userData.rafaga = false;
    releaseHoldItem(ctrl, 'tomato');
  };

  // Real 6DoF physical throw for Grenades (hold Grip -> swing -> release Grip!)
  session.alAgarrar = (ctrl) => {
    if (!juego.puedeTirar() || !ctrl.userData.fuente || ctrl.userData.fuente.hand) return;
    const isTomatoHand = currentWeapon === 'tomates' || (currentWeapon === 'bate' && ctrl !== getMainCtrl());
    if (isTomatoHand && juego.granadas() <= 0) {
      beginHoldItem(ctrl, 'tomato');
      return;
    }
    if (!grenadesUnlocked) return;
    beginHoldItem(ctrl, 'grenade');
  };

  session.alSoltarAgarre = (ctrl) => {
    const st = getCtrlState(ctrl);
    if (st.throwTracker.holding) {
      releaseHoldItem(ctrl, st.throwTracker.holdKind);
    }
  };

  function cycleWeapon() {
    const list = unlockedWeapons(juego.total());
    currentWeapon = list[(list.indexOf(currentWeapon) + 1) % list.length];
    for (const c of controles) {
      c.userData.rafaga = false;
      clearHeldMesh(c);
      getCtrlState(c).respawnT = 0;
    }
    arcPreview.hide();
    const wInfo = WEAPONS[currentWeapon] || WEAPONS.pistola;
    showHandLabel(wInfo.switchLabel || wInfo.nombre, {
      duration: 1900,
      accent: `#${wInfo.color.toString(16).padStart(6, '0')}`
    });
    sfx.toque();
  }

  function cada(dt = 0.016) {
    const now = performance.now();
    const nowSec = now * 0.001;
    const total = juego.total();
    for (const w of unlockedWeapons(total)) {
      if (!knownWeapons.includes(w)) {
        knownWeapons.push(w);
        showHandLabel(`¡Nueva: ${WEAPONS[w].nombre}! (B)`, { duration: 2600, accent: '#4cc46a', withSfx: true });
      }
    }
    if (!grenadesUnlocked && total >= GRENADE_UNLOCK_AT) {
      grenadesUnlocked = true;
      showHandLabel('¡💣 Granadas listas!', { duration: 2200, accent: '#4cc46a', withSfx: true });
    }

    const mainCtrl = getMainCtrl();
    const mainSrc = mainCtrl?.userData.fuente;
    const floorY = juego.piso();
    const worldColliders = juego.colisionadores?.() || [];
    let anyArcShown = false;
    let mainLookingInScope = false;

    for (const ctrl of controles) {
      const src = ctrl.userData.fuente;
      const isCtrl = Boolean(src && !src.hand);
      const isMain = ctrl === mainCtrl;
      const st = getCtrlState(ctrl);

      // Attach weapon mesh to gripSpace for Bat/Tomatoes (including visible tomato in off-hand for Bat!),
      // or targetRaySpace for guns
      const desiredHost = currentWeapon === 'bate' || currentWeapon === 'tomates' ? poseNodeOf(ctrl) : ctrl;
      const wantMesh = isCtrl && (isMain || currentWeapon === 'tomates' || currentWeapon === 'bate');
      const meshKey = `${currentWeapon}:${isMain ? 'm' : 's'}`;

      if (wantMesh && (!ctrl.userData.arma || ctrl.userData.tipoArma !== meshKey)) {
        if (ctrl.userData.arma) {
          if (scopeRig.parent && (scopeRig.parent === ctrl.userData.arma || scopeRig.parent.parent === ctrl.userData.arma)) {
            scopeRig.removeFromParent();
          }
          ctrl.userData.arma.removeFromParent();
          disposeTree(ctrl.userData.arma);
        }
        ctrl.userData.arma = buildWeaponMesh(currentWeapon, { offHand: !isMain });
        ctrl.userData.tipoArma = meshKey;
        desiredHost.add(ctrl.userData.arma);
      } else if (wantMesh && ctrl.userData.arma && ctrl.userData.arma.parent !== desiredHost) {
        // Reparent once WebXR gripSpace receives its initial pose
        desiredHost.add(ctrl.userData.arma);
      }

      if (st.respawnT > 0) st.respawnT = Math.max(0, st.respawnT - dt);

      if (ctrl.userData.arma) {
        const readyTomato = ctrl.userData.arma.userData.readyTomato;
        const hiddenForRespawn = Boolean(readyTomato && st.respawnT > 0.16);
        ctrl.userData.arma.visible = wantMesh && !st.throwTracker.holding && !hiddenForRespawn;

        if (readyTomato && ctrl.userData.arma.visible) {
          const baseScale = ctrl.userData.arma.userData.baseScale || 1;
          const pop = st.respawnT > 0 ? 1 - st.respawnT / 0.16 : 1;
          const smoothPop = 0.25 + 0.75 * (1 - (1 - pop) * (1 - pop));
          readyTomato.scale.setScalar(baseScale * smoothPop);
          readyTomato.position.y = (ctrl.userData.arma.userData.baseY ?? PALM_TOMATO_OFFSET.y) + Math.sin(nowSec * 3.6) * 0.004;
          readyTomato.rotation.y += dt * 0.9;
        }

        if (st.recoilT > 0) {
          st.recoilT = Math.max(0, st.recoilT - dt);
          ctrl.userData.arma.position.z = (st.recoilT / 0.1) * 0.032;
        } else {
          ctrl.userData.arma.position.z = 0;
        }
        if (ctrl.userData.arma.userData.flash) {
          st.flashT = Math.max(0, st.flashT - dt);
          ctrl.userData.arma.userData.flash.visible = st.flashT > 0;
        }
      }

      // Sample 6DoF motion at the palm item position for accurate physical throwing/tossing
      if (isCtrl) {
        const node = poseNodeOf(ctrl);
        node.updateWorldMatrix(true, false);
        const sampleOffset = st.throwTracker.holdKind === 'grenade' ? PALM_GRENADE_OFFSET : PALM_TOMATO_OFFSET;
        tmpPos.copy(sampleOffset).applyMatrix4(node.matrixWorld);
        node.getWorldQuaternion(tmpQuat);
        st.throwTracker.sample(tmpPos, tmpQuat, nowSec);

        if (st.throwTracker.holding && st.heldMesh) {
          st.heldMesh.scale.setScalar(1 + st.throwTracker.liveForce01 * 0.14);
          if (st.throwTracker.liveForce01 > 0.35 && now - st.lastWindupHapticMs > 55) {
            st.lastWindupHapticMs = now;
            vibrar?.(src, 0.1 + st.throwTracker.liveForce01 * 0.2, 22);
          }
          // Show subtle parabolic arc preview for throwing weapons/grenades (skip during bat off-hand toss to stay clean)
          if (!(currentWeapon === 'bate' && st.throwTracker.holdKind === 'tomato')) {
            const previewDir = forwardOf(ctrl);
            previewDir.y += 0.22;
            previewDir.normalize();
            const previewVel = previewDir.multiplyScalar(Math.max(6.2, st.throwTracker.liveSpeed * 1.5));
            arcPreview.show(tmpPos, previewVel, floorY ?? 0);
            anyArcShown = true;
          }
        }
      } else {
        clearHeldMesh(ctrl);
      }

      // Sample baseball bat handle & tip markers in world space
      if (isCtrl && isMain && currentWeapon === 'bate' && ctrl.userData.arma?.userData?.handleMarker && juego.puedeTirar()) {
        ctrl.userData.arma.updateWorldMatrix(true, true);
        ctrl.userData.arma.userData.handleMarker.getWorldPosition(tmpHandle);
        ctrl.userData.arma.userData.tipMarker.getWorldPosition(tmpTip);
        st.batTracker.sample(tmpHandle, tmpTip, nowSec);

        if (st.batTracker.liveTipSpeed > 5.4 && now - st.batTracker.lastWhooshMs > 300) {
          st.batTracker.lastWhooshMs = now;
          sfx.bateAire?.();
        }
      } else {
        st.batTracker.reset();
      }

      if (!ctrl.userData.laser) {
        ctrl.userData.laser = new THREE.Mesh(laserGeo, laserMat);
        ctrl.userData.laser.renderOrder = 30;
        ctrl.add(ctrl.userData.laser);
        ctrl.userData.puntoLaser = new THREE.Mesh(dotGeo, dotMat);
        ctrl.userData.puntoLaser.renderOrder = 31;
        escena.add(ctrl.userData.puntoLaser);
      }

      const aim = session.apuntar(ctrl);
      const hoveringBtn = Boolean(aim && aim.esBoton);
      const inMenuOrPause = !juego.puedeTirar();
      const isMeleeOrThrow = currentWeapon === 'tomates' || currentWeapon === 'bate';
      // Al acercar la mira al ojo (< 30cm), ocultamos el láser para no ensuciar el lente óptico
      let lookingInScope = false;
      if (isCtrl && isMain && !inMenuOrPause && !isMeleeOrThrow && renderer.xr.isPresenting) {
        renderer.xr.getCamera().matrixWorld.decompose(headPos, headQuat, headScale);
        ctrl.getWorldPosition(tmpPos);
        lookingInScope = tmpPos.distanceTo(headPos) < 0.42;
        mainLookingInScope = lookingInScope;
      }
      const showLaser =
        isCtrl &&
        renderer.xr.isPresenting &&
        (inMenuOrPause || hoveringBtn || (laserOn && !isMeleeOrThrow && !lookingInScope));
      ctrl.userData.laser.visible = showLaser;
      ctrl.userData.linea.material.opacity = showLaser ? 0 : (isMeleeOrThrow || lookingInScope) && !hoveringBtn ? 0 : 0.8;

      if (showLaser) {
        const orig = ctrl.getWorldPosition(new THREE.Vector3());
        const dist = aim ? aim.punto.distanceTo(orig) : inMenuOrPause ? 1.8 : 12;
        ctrl.userData.laser.scale.set(1, 1, dist);
        ctrl.userData.puntoLaser.visible = Boolean(aim);
        if (aim) ctrl.userData.puntoLaser.position.copy(aim.punto);
      } else {
        ctrl.userData.puntoLaser.visible = false;
      }

      if (ctrl.userData.rafaga && juego.puedeTirar() && now >= ctrl.userData.proximo) {
        ctrl.userData.proximo = now + AUTO_INTERVAL * 1000;
        st.recoilT = 0.08;
        st.flashT = 0.04;
        sfx.disparo();
        if (aim && juego.objetivo(aim.id)) session.tocar(aim.id, src, aim.punto);
        else session.alGatilloLibre?.(src);
      }
    }

    if (!anyArcShown) arcPreview.hide();

    // Hand-Tracking Gameplay Integration (shooting, throwing tomatoes/grenades, bat swings, weapon cycling)
    const xrHands = session.xrKit?.hands;
    const menuOpen = Boolean(session.xrKit?.menu?.isOpen);
    let handBatActive = false;
    let handMainGunActive = false;

    if (xrHands && xrHands.isUsingHands() && juego.puedeTirar() && !menuOpen) {
      const domSide = xrHands.right.active ? 'right' : xrHands.left.active ? 'left' : null;
      const offSide = domSide === 'right' && xrHands.left.active ? 'left' : domSide === 'left' && xrHands.right.active ? 'right' : null;

      if (xrHands.left.active && xrHands.left.middlePinchJustStarted) {
        cycleWeapon();
      }

      if (currentWeapon === 'bate' && domSide) {
        const dh = xrHands[domSide];
        handBatActive = true;
        handBatMesh.visible = true;
        handRigGroup.position.copy(dh.palmPos);
        handRigGroup.quaternion.copy(dh.wristQuat);
        handRigGroup.updateMatrixWorld(true);
        handBatMesh.userData.handleMarker.getWorldPosition(tmpHandle);
        handBatMesh.userData.tipMarker.getWorldPosition(tmpTip);
        handBatTracker.sample(tmpHandle, tmpTip, nowSec);

        // Self-toss tomato into strike zone with off-hand pinch OR dominant middle-pinch
        const oh = offSide ? xrHands[offSide] : null;
        if ((oh && oh.pinchJustStarted) || (!oh && dh.middlePinchJustStarted)) {
          renderer.xr.getCamera().matrixWorld.decompose(headPos, headQuat, headScale);
          const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(headQuat);
          fwd.y = 0;
          if (fwd.lengthSq() < 0.01) fwd.set(0, 0, -1);
          fwd.normalize();
          const origin = oh ? oh.palmPos.clone() : dh.palmPos.clone().addScaledVector(fwd, 0.35);
          const vel = new THREE.Vector3(fwd.x * 0.4, 3.6, fwd.z * 0.4);
          spawnAirborneTomato(origin, vel, new THREE.Vector3(3, 1, -2), handSource(offSide || domSide), { batCooldown: 0.08 });
          session.xrKit?.audio?.playUi?.('click', origin);
        }
      } else {
        handBatMesh.visible = false;
        handBatTracker.reset();
      }

      // Tomato or Grenade throwing with bare hands (grip fist or pinch grab, release to throw!)
      for (const side of ['left', 'right']) {
        const h = xrHands[side];
        if (!h?.active) {
          clearHandHeld(side);
          continue;
        }
        const isTomatoMode = currentWeapon === 'tomates' || (currentWeapon === 'bate' && side === offSide);
        const wantGrenade = !isTomatoMode && grenadesUnlocked && juego.granadas() > 0 && h.gripping;
        const wantTomato = isTomatoMode && (h.gripping || h.pinching);

        if ((wantTomato || wantGrenade) && !handHeldMesh[side].kind) {
          const kind = wantGrenade ? 'grenade' : 'tomato';
          handHeldMesh[side].kind = kind;
          handHeldMesh[side].mesh = kind === 'grenade' ? createGrenadeMesh(1.0) : createTomatoMesh(1.0);
          escena.add(handHeldMesh[side].mesh);
          session.xrKit?.audio?.playUi?.('click', h.palmPos);
        } else if (handHeldMesh[side].kind) {
          const activeKind = handHeldMesh[side].kind;
          const stillHolding = activeKind === 'grenade' ? h.gripping : (h.gripping || h.pinching);
          if (stillHolding) {
            handHeldMesh[side].mesh.position.copy(h.palmPos);
            handHeldMesh[side].mesh.quaternion.copy(h.palmQuat);
          } else {
            const vel = h.getThrowVelocity();
            if (vel.length() < 1.3) {
              vel.copy(h.aimDir).multiplyScalar(7.5);
              vel.y += 1.6;
            }
            if (activeKind === 'grenade' && juego.usarGranada()) {
              const gm = createGrenadeMesh(1.0);
              gm.position.copy(h.palmPos);
              escena.add(gm);
              flyingGrenades.push({ m: gm, prevPos: h.palmPos.clone(), v: vel, omega: h.angularVelocity.clone(), t: 0, bounces: 0, fuente: handSource(side) });
            } else if (activeKind === 'tomato') {
              spawnAirborneTomato(h.palmPos.clone(), vel, h.angularVelocity.clone(), handSource(side));
            }
            session.xrKit?.audio?.playWhoosh?.(h.palmPos, 1.2);
            clearHandHeld(side);
          }
        }
      }

      // Guns with bare hands (dominant hand pose + pinch/finger-gun to fire)
      const isHandGun = currentWeapon !== 'tomates' && currentWeapon !== 'bate' && domSide;
      if (isHandGun) {
        const dh = xrHands[domSide];
        handMainGunActive = true;
        if (!handGunMesh || handGunType !== currentWeapon) {
          if (handGunMesh) {
            if (scopeRig.parent && (scopeRig.parent === handGunMesh || scopeRig.parent.parent === handGunMesh)) {
              scopeRig.removeFromParent();
            }
            handGunMesh.removeFromParent();
            disposeTree(handGunMesh);
          }
          handGunMesh = buildWeaponMesh(currentWeapon, { offHand: false });
          handGunType = currentWeapon;
          handGunHolder.add(handGunMesh);
        }
        handGunHolder.visible = true;
        handGunHolder.position.copy(dh.wristPos);
        handGunHolder.quaternion.copy(dh.wristQuat);
        renderer.xr.getCamera().matrixWorld.decompose(headPos, headQuat, headScale);
        if (dh.wristPos.distanceTo(headPos) < 0.42) mainLookingInScope = true;

        if (currentWeapon === 'automatica') {
          if (dh.pinching || dh.fingerGunFire) {
            handAutoTimer[domSide] -= dt;
            if (handAutoTimer[domSide] <= 0) {
              handAutoTimer[domSide] = AUTO_INTERVAL;
              fireHandShot(domSide, dh.aimOrigin, dh.aimDir);
            }
          } else {
            handAutoTimer[domSide] = 0;
          }
        } else if (dh.pinchJustStarted || dh.fingerGunFire) {
          fireHandShot(domSide, dh.aimOrigin, dh.aimDir);
        }
      } else if (handGunHolder) {
        handGunHolder.visible = false;
      }
    } else {
      handBatMesh.visible = false;
      handBatTracker.reset();
      handGunHolder.visible = false;
      clearHandHeld('left');
      clearHandHeld('right');
    }

    // Update flying physics grenades (gravity + floor/3D collider bounce + detonation)
    for (let i = flyingGrenades.length - 1; i >= 0; i--) {
      const gr = flyingGrenades[i];
      gr.t += dt;
      gr.prevPos.copy(gr.m.position);
      gr.v.y -= 9.81 * dt;
      gr.m.position.addScaledVector(gr.v, dt);
      gr.m.rotation.x += (gr.omega?.x || 7) * dt;
      gr.m.rotation.y += (gr.omega?.y || 3) * dt;

      let colliderHit = null;
      if (worldColliders.length) {
        segDir.subVectors(gr.m.position, gr.prevPos);
        const segLen = segDir.length();
        if (segLen > 0.002) {
          segRay.set(gr.prevPos, segDir.divideScalar(segLen));
          segRay.far = segLen + 0.045;
          const cHits = segRay.intersectObjects(worldColliders, false);
          if (cHits.length) colliderHit = cHits[0];
        }
      }

      const hitFloor = (floorY !== null && gr.m.position.y < floorY + 0.045) || Boolean(colliderHit);
      const hitBirdDirect = hitTargetsAlongSegment(gr.prevPos, gr.m.position, 0.28, gr.fuente);
      if (hitFloor && gr.bounces === 0) {
        if (colliderHit?.face) {
          segHitMatrix.getNormalMatrix(colliderHit.object.matrixWorld);
          segHitNormal.copy(colliderHit.face.normal).applyMatrix3(segHitMatrix).normalize();
          gr.m.position.copy(colliderHit.point).addScaledVector(segHitNormal, 0.05);
          const vn = gr.v.dot(segHitNormal);
          if (vn < 0) gr.v.addScaledVector(segHitNormal, -1.35 * vn);
          gr.v.multiplyScalar(0.65);
        } else {
          gr.m.position.y = floorY + 0.045;
          gr.v.y = Math.abs(gr.v.y) * 0.34;
          gr.v.x *= 0.6;
          gr.v.z *= 0.6;
        }
        gr.bounces = 1;
        sfx.toque();
        session.xrKit?.audio?.playImpact?.('metal', gr.m.position, 0.6);
        continue;
      }
      if (hitBirdDirect || gr.t > 1.35 || (hitFloor && gr.bounces >= 1)) {
        juego.explotar(gr.m.position.clone(), gr.fuente);
        gr.m.removeFromParent();
        flyingGrenades.splice(i, 1);
      }
    }

    // Update flying physics tomatoes: gravity + subtle air drag + real Magnus spin lift + true 3D bat collision!
    const mainSt = mainCtrl ? getCtrlState(mainCtrl) : null;
    const ctrlBatActive = Boolean(
      mainCtrl &&
        mainSrc &&
        !mainSrc.hand &&
        currentWeapon === 'bate' &&
        mainSt?.batTracker?.hasPrev &&
        juego.puedeTirar()
    );
    const activeBatTracker = handBatActive && handBatTracker.hasPrev ? handBatTracker : ctrlBatActive ? mainSt.batTracker : null;
    const activeBatSource = handBatActive ? handSource('right') : mainSrc;
    const batActive = Boolean(activeBatTracker);

    for (let i = flyingTomatoes.length - 1; i >= 0; i--) {
      const tm = flyingTomatoes[i];
      tm.t += dt;
      if (tm.batCooldown > 0) tm.batCooldown = Math.max(0, tm.batCooldown - dt);
      tm.prevPos.copy(tm.m.position);

      const speed = tm.v.length();
      // Subtle aerodynamic drag + Magnus lift/curve from real spin (backspin carries, topspin dips, sidespin curves)
      if (speed > 0.05) {
        const dragFactor = Math.min(0.45, 0.018 * speed * dt);
        tm.v.multiplyScalar(1 - dragFactor);
        if (tm.omega && tm.omega.lengthSq() > 0.25) {
          tmpMagnus.crossVectors(tm.omega, tm.v).multiplyScalar(0.0022 * dt);
          tm.v.add(tmpMagnus);
          tm.omega.multiplyScalar(Math.max(0, 1 - 0.18 * dt));
        }
      }
      tm.v.y -= 9.81 * dt;
      tm.m.position.addScaledVector(tm.v, dt);

      // Integrate visual spin around true world-space angular velocity vector
      const omegaLen = tm.omega ? tm.omega.length() : 0;
      if (omegaLen > 0.01) {
        tmpAxis.copy(tm.omega).divideScalar(omegaLen);
        tmpSpinQuat.setFromAxisAngle(tmpAxis, omegaLen * dt);
        tm.m.quaternion.premultiply(tmpSpinQuat);
      }

      // Swept rigid-body bat-tomato collision (works from gentle bunts/juggles up to crushing swings!)
      if (batActive && tm.batCooldown <= 0) {
        const hit = activeBatTracker.testSweptCollision(tm.prevPos, tm.m.position, TOMATO_RADIUS, {
          extraPad: 0.024,
          subSteps: 10
        });
        if (hit) {
          const res = resolveBatBallCollision(tm.v, tm.omega, hit, TOMATO_RADIUS);
          if (res) {
            const minSep = hit.barrelRadius + TOMATO_RADIUS + 0.004;
            const sep = Math.max(minSep, hit.ballPoint.distanceTo(hit.batPoint));
            const impactPos = hit.batPoint.clone().addScaledVector(res.normal, sep);
            const remDt = Math.max(0, (1 - hit.frac) * dt);

            tm.prevPos.copy(impactPos);
            tm.m.position.copy(impactPos).addScaledVector(res.velocity, remDt);
            tm.v.copy(res.velocity);
            tm.omega.copy(res.angularVelocity);
            tm.batted = true;
            tm.batCooldown = 0.14;
            tm.t = 0;
            tm.fuente = activeBatSource;

            sfx.bateGolpe?.(res.sweetSpot, res.impact01);
            session.xrKit?.audio?.playImpact?.('wood', impactPos, Math.max(0.4, res.impact01));
            vibrar?.(activeBatSource, 0.14 + res.impact01 * 0.82, Math.round(22 + res.impact01 * 88));
          }
        }
      }

      const hit = hitTargetsAlongSegment(
        tm.prevPos,
        tm.m.position,
        tm.batted ? 0.34 : 0.28,
        tm.fuente,
        tm.batted ? '⚾🍅 ¡BATEADO!' : '🍅 ¡SPLAT!',
        () => {
          sfx.tomateSplat?.();
          session.xrKit?.audio?.playImpact?.('splat', tm.m.position, 0.85);
          spawnTomatoSplash(tm.m.position, 12);
        }
      );

      let tomatoColliderHit = null;
      if (!hit && worldColliders.length) {
        segDir.subVectors(tm.m.position, tm.prevPos);
        const segLen = segDir.length();
        if (segLen > 0.002) {
          segRay.set(tm.prevPos, segDir.divideScalar(segLen));
          segRay.far = segLen + TOMATO_RADIUS;
          const cHits = segRay.intersectObjects(worldColliders, false);
          if (cHits.length) tomatoColliderHit = cHits[0];
        }
      }

      const hitFloor = (floorY !== null && tm.m.position.y < floorY + TOMATO_RADIUS) || Boolean(tomatoColliderHit);
      if (hit || hitFloor || tm.t > 5.0) {
        if (hitFloor && !hit) {
          const splatPos = tomatoColliderHit ? tomatoColliderHit.point : tm.m.position;
          sfx.tomateSplat?.();
          session.xrKit?.audio?.playImpact?.('splat', splatPos, 0.55);
          spawnTomatoSplash(splatPos, 7);
        }
        tm.m.removeFromParent();
        flyingTomatoes.splice(i, 1);
      }
    }

    // Direct swept bat hits against pigeons in reach
    if (batActive) {
      const birds = juego.aves?.() || [];
      for (const b of [...birds]) {
        if (b.fase === 'mareado') continue;
        b.caja.getWorldPosition(tmpTargetPos);
        const hit = activeBatTracker.testSweptCollision(tmpTargetPos, tmpTargetPos, 0.22, { extraPad: 0.06, subSteps: 6 });
        if (hit && hit.batSpeed >= 1.5) {
          const sweet = hit.sweetSpot && hit.batSpeed >= 4.2;
          const impact01 = THREE.MathUtils.clamp((hit.batSpeed - 1.3) / 9, 0.25, 1);
          sfx.bateGolpe?.(sweet, impact01);
          session.xrKit?.audio?.playImpact?.('wood', tmpTargetPos, impact01);
          vibrar?.(activeBatSource, 0.32 + impact01 * 0.62, Math.round(40 + impact01 * 65));
          juego.golpearAve?.(b, activeBatSource, tmpTargetPos.clone(), sweet ? '⚾ ¡JONRÓN!' : '⚾ ¡Bate!');
        }
      }
    }

    // Update tomato splat droplets
    for (let i = splatParticles.length - 1; i >= 0; i--) {
      const p = splatParticles[i];
      p.life -= dt;
      p.v.y -= 9.81 * dt;
      p.m.position.addScaledVector(p.v, dt);
      if (p.life <= 0) {
        p.m.removeFromParent();
        splatParticles.splice(i, 1);
      }
    }

    syncLabel(mainCtrl, now, mainLookingInScope);

    for (const ctrl of controles) {
      const src = ctrl.userData.fuente;
      if (!src || !src.gamepad || src.hand) continue;
      const btn5 = Boolean(src.gamepad.buttons[5]?.pressed);
      if (src.handedness === 'left') {
        if (btn5 && !btnYLatch) {
          laserOn = !laserOn;
          juego.guardarLaser?.(laserOn);
          sfx.toque();
          showHandLabel(laserOn ? 'Láser: sí' : 'Láser: no', { duration: 1100 });
        }
        btnYLatch = btn5;
      } else {
        if (btn5 && !btnBLatch) cycleWeapon();
        btnBLatch = btn5;
      }
    }

    const isGun = currentWeapon !== 'tomates' && currentWeapon !== 'bate';
    // Stick analógico derecho ↑↓: zoom continuo y suave de ×1 a ×12 (con click háptico al pasar enteros)
    if (mainSrc?.gamepad && isGun) {
      const ay = mainSrc.gamepad.axes.length >= 4 ? mainSrc.gamepad.axes[3] : 0;
      if (Math.abs(ay) > 0.14) {
        const nextZ = THREE.MathUtils.clamp(zoom * Math.exp(-ay * 1.45 * dt), MIN_ZOOM, MAX_ZOOM);
        setZoom(nextZ, true);
        const intMilestone = Math.round(zoom);
        if (intMilestone !== lastZoomTick) {
          lastZoomTick = intMilestone;
          vibrar?.(mainSrc, 0.18, 16);
        }
      }
      const btn4 = Boolean(mainSrc.gamepad.buttons[4]?.pressed);
      if (btn4 && !btnALatch) {
        setZoom(zoom > 1.25 ? 1.0 : Math.max(3.0, lastZoom), false);
        lastZoomTick = Math.round(zoom);
      }
      btnALatch = btn4;
    }

    // Montar y renderizar la mira óptica directamente sobre el arma principal (estilo Ventana Roja)
    const activeGunMesh = handMainGunActive ? handGunMesh : mainCtrl?.userData?.arma;
    const scopeHost = activeGunMesh?.userData?.scopeAnchor;
    const scopeActive = Boolean(juego.puedeTirar() && isGun && scopeHost && activeGunMesh?.visible && renderer.xr.isPresenting);
    scopeRig.visible = scopeActive;
    if (scopeActive && scopeRig.parent !== scopeHost) {
      scopeHost.add(scopeRig);
    } else if (!scopeActive && scopeRig.parent) {
      scopeRig.removeFromParent();
    }

    if (!scopeActive) {
      lastScopeRealState.enCamara = false;
      lastScopeRealState.zoom = 1;
      return;
    }

    // Gate heavy offscreen scopeRT render strictly to when the player actually aims down sights!
    if (!mainLookingInScope) {
      lensMesh.visible = false;
      reticleMesh.visible = true;
      lastScopeRealState.enCamara = false;
      lastScopeRealState.zoom = 1;
      return;
    }

    // Actualizar proyección de la cámara real en el lente óptico (para palomas de verdad lejanas!)
    if (realCamCfg?.video && (!vidTex || vidTex.image !== realCamCfg.video)) {
      vidTex?.dispose();
      vidTex = new THREE.VideoTexture(realCamCfg.video);
      vidTex.colorSpace = THREE.NoColorSpace;
      vidTex.minFilter = THREE.LinearFilter;
      vidTex.magFilter = THREE.LinearFilter;
      lensMat.uniforms.tVid.value = vidTex;
    }
    const useRealVideo = Boolean(realCamCfg && vidTex && realCamCfg.activa?.());
    const isPassthrough = Boolean(session.hayPassthrough?.());
    lensMat.uniforms.useVid.value = useRealVideo ? 1 : 0;
    lensMat.uniforms.passthrough.value = isPassthrough && !useRealVideo ? 1 : 0;
    if (useRealVideo) {
      renderer.xr.getCamera().matrixWorld.decompose(headPos, headQuat, headScale);
      scopeCam.updateWorldMatrix(true, false);
      scopeCam.getWorldQuaternion(scopeWorldQuat);

      const cal = realCamCfg.cal || { fov: 72, yaw: 0, pitch: 0 };
      const vid = realCamCfg.video;
      const asp = vid && vid.videoHeight ? vid.videoWidth / vid.videoHeight : 4 / 3;
      const tanX = Math.tan(((cal.fov || 72) * 0.5) * DEG);
      const tanY = tanX / asp;
      lensMat.uniforms.tanCam.value.set(tanX, tanY);

      calibEuler.set((cal.pitch || 0) * DEG, (cal.yaw || 0) * DEG, 0, 'YXZ');
      calibQuat.setFromEuler(calibEuler);
      // Transforma rayos locales del scope al espacio de la cámara real calibrada
      relQuat.copy(headQuat).multiply(calibQuat).invert().multiply(scopeWorldQuat);
      relMat4.makeRotationFromQuaternion(relQuat);
      lensMat.uniforms.M.value.setFromMatrix4(relMat4);

      // Calcular centro UV en la cámara real hacia donde apunta la mira (para recorte IA con zoom)
      centerRayCam.set(0, 0, -1).applyQuaternion(relQuat);
      if (centerRayCam.z < -0.05) {
        const px = centerRayCam.x / -centerRayCam.z;
        const py = centerRayCam.y / -centerRayCam.z;
        const cu = 0.5 + (px / tanX) * 0.5;
        const cv = 0.5 - (py / tanY) * 0.5;
        const inside = cu > 0.04 && cu < 0.96 && cv > 0.04 && cv < 0.96;
        lastScopeRealState.zoom = zoom;
        lastScopeRealState.centerU = THREE.MathUtils.clamp(cu, 0.05, 0.95);
        lastScopeRealState.centerV = THREE.MathUtils.clamp(cv, 0.05, 0.95);
        lastScopeRealState.enCamara = inside;
      } else {
        lastScopeRealState.enCamara = false;
      }
    } else {
      lastScopeRealState.enCamara = false;
      lastScopeRealState.zoom = zoom;
    }

    // Renderizar la capa 3D virtual (aros IA, palomas virtuales, explosiones) a scopeRT
    // Ocultamos manos/avatares y armas locales para que jamás tapen la realidad en MR o el zoom óptico
    scopeCam.updateMatrixWorld(true);
    lensMesh.visible = false;
    reticleMesh.visible = false;
    const prevLabelVis = labelPanel.visible;
    labelPanel.visible = false;
    const handsGrp = session.xrKit?.hands?.handsGroup || null;
    const prevHandsGrpVis = handsGrp ? handsGrp.visible : false;
    if (handsGrp) handsGrp.visible = false;
    const prevHandGunVis = handGunHolder.visible;
    handGunHolder.visible = false;
    const prevHandBatVis = handBatMesh.visible;
    handBatMesh.visible = false;
    const prevHandHeldL = handHeldMesh.left.mesh ? handHeldMesh.left.mesh.visible : false;
    const prevHandHeldR = handHeldMesh.right.mesh ? handHeldMesh.right.mesh.visible : false;
    if (handHeldMesh.left.mesh) handHeldMesh.left.mesh.visible = false;
    if (handHeldMesh.right.mesh) handHeldMesh.right.mesh.visible = false;
    const savedCtrlVis = controles.map((c) => {
      const held = ctrlState.get(c)?.heldMesh || null;
      const s = {
        c,
        arma: c.userData.arma?.visible ?? false,
        held,
        heldVis: held ? held.visible : false,
        laser: c.userData.laser?.visible ?? false,
        puntoLaser: c.userData.puntoLaser?.visible ?? false,
        linea: c.userData.linea?.visible ?? false,
        punto: c.userData.punto?.visible ?? false
      };
      if (c.userData.arma) c.userData.arma.visible = false;
      if (held) held.visible = false;
      if (c.userData.laser) c.userData.laser.visible = false;
      if (c.userData.puntoLaser) c.userData.puntoLaser.visible = false;
      if (c.userData.linea) c.userData.linea.visible = false;
      if (c.userData.punto) c.userData.punto.visible = false;
      return s;
    });
    const prevXR = renderer.xr.enabled;
    const prevRT = renderer.getRenderTarget();
    const prevCol = renderer.getClearColor(new THREE.Color());
    const prevAlpha = renderer.getClearAlpha();
    try {
      renderer.xr.enabled = false;
      renderer.setRenderTarget(scopeRT);
      renderer.setClearColor(useRealVideo || isPassthrough ? 0x000000 : 0x12151c, useRealVideo || isPassthrough ? 0 : 1);
      renderer.clear();
      renderer.render(escena, scopeCam);
    } finally {
      renderer.xr.enabled = prevXR;
      renderer.setRenderTarget(prevRT);
      renderer.setClearColor(prevCol, prevAlpha);
      for (const s of savedCtrlVis) {
        if (s.c.userData.arma) s.c.userData.arma.visible = s.arma;
        if (s.held) s.held.visible = s.heldVis;
        if (s.c.userData.laser) s.c.userData.laser.visible = s.laser;
        if (s.c.userData.puntoLaser) s.c.userData.puntoLaser.visible = s.puntoLaser;
        if (s.c.userData.linea) s.c.userData.linea.visible = s.linea;
        if (s.c.userData.punto) s.c.userData.punto.visible = s.punto;
      }
      if (handsGrp) handsGrp.visible = prevHandsGrpVis;
      handGunHolder.visible = prevHandGunVis;
      handBatMesh.visible = prevHandBatVis;
      if (handHeldMesh.left.mesh) handHeldMesh.left.mesh.visible = prevHandHeldL;
      if (handHeldMesh.right.mesh) handHeldMesh.right.mesh.visible = prevHandHeldR;
      labelPanel.visible = prevLabelVis;
      lensMesh.visible = true;
      reticleMesh.visible = true;
    }
  }

  return {
    cada,
    zoom: setZoom,
    cambiarArma: cycleWeapon,
    miraReal: () => lastScopeRealState,
    estado: () => ({ zoom, tipo: currentWeapon, laser: laserOn, conGranadas: grenadesUnlocked, desbloqueadas: unlockedWeapons(juego.total()) }),
    cerrar() {
      scopeRig.removeFromParent();
      scopeRT.dispose();
      reticleTex.dispose();
      vidTex?.dispose();
      arcPreview.dispose();
      for (const c of controles) {
        clearHeldMesh(c);
        if (c.userData.puntoLaser) escena.remove(c.userData.puntoLaser);
        if (c.userData.arma) c.userData.arma.removeFromParent();
        if (c.userData.laser) c.remove(c.userData.laser);
        c.userData.arma = c.userData.laser = c.userData.puntoLaser = null;
        c.userData.linea.material.opacity = 0.8;
      }
      labelPanel.removeFromParent();
      if (handGunMesh) handGunMesh.removeFromParent();
      handGunHolder.removeFromParent();
      handRigGroup.removeFromParent();
      clearHandHeld('left');
      clearHandHeld('right');
      for (const gr of flyingGrenades) gr.m.removeFromParent();
      for (const tm of flyingTomatoes) tm.m.removeFromParent();
      for (const p of splatParticles) p.m.removeFromParent();
      session.alApretar = session.alSoltar = session.alAgarrar = session.alSoltarAgarre = null;
    }
  };
}
