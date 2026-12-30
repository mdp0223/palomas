import * as THREE from 'three';
import { getSharedToonGradientMap, getSharedWoodTex, makeToonMat } from './stylized-art.js';
import { getBatModelClone, getGrenadeModelClone } from './models.js';

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _vD = new THREE.Vector3();
const _vE = new THREE.Vector3();
const _vF = new THREE.Vector3();
const _vG = new THREE.Vector3();
const _qA = new THREE.Quaternion();
const _qInv = new THREE.Quaternion();

export const TOMATO_RADIUS = 0.056;

let sharedGeoMat = null;
function getAssets() {
  if (sharedGeoMat) return sharedGeoMat;
  const gradientMap = getSharedToonGradientMap();
  const woodTex = getSharedWoodTex();

  const tomatoBodyGeo = new THREE.SphereGeometry(0.056, 14, 10);
  tomatoBodyGeo.scale(1.06, 0.84, 1.06);
  const tomatoBodyMat = makeToonMat({ gradientMap, color: 0xe62020, emissive: 0x260404, shared: true });
  const calyxGeo = new THREE.ConeGeometry(0.022, 0.012, 5);
  calyxGeo.rotateX(Math.PI);
  const calyxMat = makeToonMat({ gradientMap, color: 0x228b22, shared: true });

  const grenadeBodyGeo = new THREE.SphereGeometry(0.044, 14, 12);
  grenadeBodyGeo.scale(0.92, 1.15, 0.92);
  const grenadeBodyMat = makeToonMat({ gradientMap, color: 0x4d7c3f, shared: true });
  const grenadeCapGeo = new THREE.CylinderGeometry(0.016, 0.018, 0.024, 10);
  const grenadeCapMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.72 });
  grenadeCapMat.userData.shared = true;
  const grenadeRingGeo = new THREE.TorusGeometry(0.013, 0.0028, 6, 14);
  const grenadeRingMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
  grenadeRingMat.userData.shared = true;

  // Tapered ash-wood baseball bat along +Y (y = -0.05 knob -> +0.76 crown)
  const pts = [
    new THREE.Vector2(0.0, -0.05),
    new THREE.Vector2(0.022, -0.044),
    new THREE.Vector2(0.022, -0.028),
    new THREE.Vector2(0.014, -0.018),
    new THREE.Vector2(0.0135, 0.2),
    new THREE.Vector2(0.019, 0.36),
    new THREE.Vector2(0.031, 0.54),
    new THREE.Vector2(0.035, 0.68),
    new THREE.Vector2(0.031, 0.74),
    new THREE.Vector2(0.018, 0.76),
    new THREE.Vector2(0.0, 0.765)
  ];
  const batWoodGeo = new THREE.LatheGeometry(pts, 16);
  const batWoodMat = makeToonMat({ gradientMap, map: woodTex, color: 0xffe2be, shared: true });
  const batGripGeo = new THREE.CylinderGeometry(0.0155, 0.015, 0.22, 12);
  const batGripMat = makeToonMat({ gradientMap, color: 0x1e293b, shared: true });
  const batBandGeo = new THREE.CylinderGeometry(0.0355, 0.0335, 0.13, 14, 1, true);
  const batBandMat = makeToonMat({ gradientMap, color: 0xdc2626, shared: true });

  const arcDotGeo = new THREE.SphereGeometry(0.016, 8, 6);
  const splatDropGeo = new THREE.SphereGeometry(0.024, 6, 5);
  const splatDropMat = new THREE.MeshBasicMaterial({ color: 0xe62020 });
  splatDropMat.userData.shared = true;

  sharedGeoMat = {
    tomatoBodyGeo,
    tomatoBodyMat,
    calyxGeo,
    calyxMat,
    grenadeBodyGeo,
    grenadeBodyMat,
    grenadeCapGeo,
    grenadeCapMat,
    grenadeRingGeo,
    grenadeRingMat,
    batWoodGeo,
    batWoodMat,
    batGripGeo,
    batGripMat,
    batBandGeo,
    batBandMat,
    arcDotGeo,
    splatDropGeo,
    splatDropMat
  };
  for (const item of Object.values(sharedGeoMat)) {
    if (item?.userData) item.userData.shared = true;
  }
  return sharedGeoMat;
}

export function createTomatoMesh(scale = 1) {
  const a = getAssets();
  const g = new THREE.Group();
  g.add(new THREE.Mesh(a.tomatoBodyGeo, a.tomatoBodyMat));
  const calyx = new THREE.Mesh(a.calyxGeo, a.calyxMat);
  calyx.position.y = 0.045;
  g.add(calyx);
  g.scale.setScalar(scale);
  return g;
}

export function createGrenadeMesh(scale = 1) {
  const glbGrenade = getGrenadeModelClone(scale);
  if (glbGrenade) return glbGrenade;
  const a = getAssets();
  const g = new THREE.Group();
  g.add(new THREE.Mesh(a.grenadeBodyGeo, a.grenadeBodyMat));
  const cap = new THREE.Mesh(a.grenadeCapGeo, a.grenadeCapMat);
  cap.position.y = 0.055;
  g.add(cap);
  const ring = new THREE.Mesh(a.grenadeRingGeo, a.grenadeRingMat);
  ring.position.set(0.018, 0.056, 0);
  g.add(ring);
  g.scale.setScalar(scale);
  return g;
}

/**
 * 3D baseball bat aligned collinearly along -Z for WebXR gripSpace / Quest 3 Touch Plus handle.
 */
export function createBaseballBatMesh() {
  const a = getAssets();
  const root = new THREE.Group();
  const shaft = new THREE.Group();
  shaft.rotation.x = -Math.PI / 2;
  shaft.position.set(0, 0, 0.1);
  root.add(shaft);

  const glbBat = getBatModelClone();
  if (glbBat) {
    shaft.add(glbBat);
  } else {
    shaft.add(new THREE.Mesh(a.batWoodGeo, a.batWoodMat));
    const grip = new THREE.Mesh(a.batGripGeo, a.batGripMat);
    grip.position.y = 0.085;
    shaft.add(grip);

    const band = new THREE.Mesh(a.batBandGeo, a.batBandMat);
    band.position.y = 0.6;
    shaft.add(band);
  }

  const handleMarker = new THREE.Object3D();
  handleMarker.position.set(0, 0.18, 0);
  shaft.add(handleMarker);

  const tipMarker = new THREE.Object3D();
  tipMarker.position.set(0, 0.75, 0);
  shaft.add(tipMarker);

  root.userData = { shaft, handleMarker, tipMarker };
  return root;
}

export function createArcPreview(scene, color = 0xfacc15, count = 14) {
  const a = getAssets();
  const group = new THREE.Group();
  group.visible = false;
  const dots = [];
  for (let i = 0; i < count; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.75 * (1 - i / (count + 2)),
      depthWrite: false
    });
    const dot = new THREE.Mesh(a.arcDotGeo, mat);
    dot.scale.setScalar(1 - i * 0.035);
    group.add(dot);
    dots.push(dot);
  }
  scene.add(group);
  return {
    group,
    show(origin, velocity, floorY = 0) {
      group.visible = true;
      for (let i = 0; i < dots.length; i++) {
        const t = (i + 1) * 0.055;
        const x = origin.x + velocity.x * t;
        const y = origin.y + velocity.y * t - 0.5 * 9.81 * t * t;
        const z = origin.z + velocity.z * t;
        dots[i].position.set(x, Math.max(floorY + 0.02, y), z);
        dots[i].visible = y >= floorY - 0.05;
      }
    },
    hide() {
      group.visible = false;
    },
    dispose() {
      group.removeFromParent();
      for (const d of dots) d.material.dispose();
    }
  };
}

/**
 * 6DoF controller throw tracker ported from La Lleca:
 * computes peak-weighted release velocity + wrist-whip angular impulse for natural VR throwing.
 */
export class ControllerThrowTracker {
  constructor() {
    this.samples = [];
    this.maxWindowSec = 0.18;
    this.holding = false;
    this.holdKind = null; // 'grenade' | 'tomato'
    this.holdStartSec = 0;
    this.liveSpeed = 0;
    this.liveForce01 = 0;
    this.lastPos = new THREE.Vector3();
    this.hasLastPos = false;
  }

  reset() {
    this.samples.length = 0;
    this.holding = false;
    this.holdKind = null;
    this.liveSpeed = 0;
    this.liveForce01 = 0;
    this.hasLastPos = false;
  }

  beginHold(kind, nowSec) {
    this.holding = true;
    this.holdKind = kind;
    this.holdStartSec = nowSec;
  }

  sample(worldPos, worldQuat, nowSec) {
    const prev = this.samples[this.samples.length - 1];
    if (prev && nowSec - prev.t < 0.004) return;
    this.samples.push({ t: nowSec, pos: worldPos.clone(), quat: worldQuat.clone() });
    const cutoff = nowSec - this.maxWindowSec;
    while (this.samples.length > 2 && this.samples[0].t < cutoff) this.samples.shift();
    this.lastPos.copy(worldPos);
    this.hasLastPos = true;

    if (this.samples.length >= 2) {
      const a = this.samples[this.samples.length - 2];
      const b = this.samples[this.samples.length - 1];
      const dt = Math.max(0.005, b.t - a.t);
      const spd = b.pos.distanceTo(a.pos) / dt;
      this.liveSpeed = THREE.MathUtils.lerp(this.liveSpeed, spd, 0.45);
      this.liveForce01 = THREE.MathUtils.clamp((this.liveSpeed - 0.6) / 4.8, 0, 1);
    }
  }

  computeRelease(
    nowSec,
    fallbackForwardDir,
    { speedBoost = 1.65, minThrowSpeed = 1.2, minLaunchSpeed = 2.4, maxSpeed = 17, allowDrop = false } = {}
  ) {
    const holdDuration = Math.max(0, nowSec - this.holdStartSec);
    const recent = this.samples.filter((s) => nowSec - s.t <= 0.135);
    const origin = this.hasLastPos ? this.lastPos.clone() : new THREE.Vector3();
    const fwd = (fallbackForwardDir || new THREE.Vector3(0, 0, -1)).clone().normalize();

    const makeQuickThrow = () => {
      const dir = fwd.clone();
      dir.y += 0.22;
      dir.normalize();
      return {
        origin,
        velocity: dir.multiplyScalar(7.6),
        angularVelocity: new THREE.Vector3(6, 2, -4),
        launchSpeed: 7.6,
        force01: 0.4,
        wasQuickTap: true
      };
    };

    const makeDrop = () => ({
      origin,
      velocity: new THREE.Vector3(),
      angularVelocity: new THREE.Vector3(1.5, 0.5, -1),
      launchSpeed: 0,
      force01: 0,
      wasQuickTap: false
    });

    if (recent.length < 2) return allowDrop && holdDuration >= 0.38 ? makeDrop() : makeQuickThrow();

    const segs = [];
    const wristOffsetLocal = new THREE.Vector3(0, 0.05, -0.04);
    for (let i = 1; i < recent.length; i++) {
      const s0 = recent[i - 1];
      const s1 = recent[i];
      const dt = s1.t - s0.t;
      if (dt < 0.004 || dt > 0.09) continue;

      const linVel = s1.pos.clone().sub(s0.pos).divideScalar(dt);
      _qInv.copy(s0.quat).invert();
      _qA.copy(s1.quat).multiply(_qInv);
      if (_qA.w < 0) _qA.set(-_qA.x, -_qA.y, -_qA.z, -_qA.w);
      const wClamped = THREE.MathUtils.clamp(_qA.w, -1, 1);
      const angle = 2 * Math.acos(wClamped);
      const omega = new THREE.Vector3();
      if (angle > 0.001) {
        const s = Math.sqrt(Math.max(1e-8, 1 - wClamped * wClamped));
        omega.set(_qA.x / s, _qA.y / s, _qA.z / s).multiplyScalar(Math.min(28, angle / dt));
      }
      const rWorld = wristOffsetLocal.clone().applyQuaternion(s1.quat);
      const whipVel = _vA.crossVectors(omega, rWorld).clone();
      if (whipVel.length() > 3.2) whipVel.setLength(3.2);

      const totalVel = linVel.clone().add(whipVel);
      segs.push({ age: Math.max(0, nowSec - s1.t), vel: totalVel, speed: totalVel.length(), omega });
    }
    if (!segs.length) return allowDrop && holdDuration >= 0.38 ? makeDrop() : makeQuickThrow();

    let peakSeg = segs[segs.length - 1];
    for (const seg of segs) {
      if (seg.age <= 0.115 && seg.speed > peakSeg.speed) peakSeg = seg;
    }

    const peakSpeed = peakSeg.speed;
    const peakDir = peakSpeed > 0.05 ? peakSeg.vel.clone().divideScalar(peakSpeed) : fwd;
    const blendedVel = new THREE.Vector3();
    const blendedOmega = new THREE.Vector3();
    let wSum = 0;

    for (const seg of segs) {
      const align = peakSpeed > 0.15 ? seg.vel.dot(peakDir) / Math.max(0.01, seg.speed) : 1;
      if (peakSpeed > 0.7 && align < 0.35) continue;
      const recencyW = Math.exp(-seg.age / 0.058);
      const speedW = peakSpeed > 0.2 ? Math.pow(seg.speed / peakSpeed, 1.8) : 1;
      const w = recencyW * (0.25 + 0.75 * speedW);
      blendedVel.addScaledVector(seg.vel, w);
      blendedOmega.addScaledVector(seg.omega, w);
      wSum += w;
    }

    if (wSum > 0) {
      blendedVel.divideScalar(wSum);
      blendedOmega.divideScalar(wSum);
    } else {
      blendedVel.copy(peakSeg.vel);
      blendedOmega.copy(peakSeg.omega);
    }

    const rawSpeed = blendedVel.length() * 0.55 + peakSpeed * 0.45;
    // Quick button tap without swinging -> clean aim-assisted lob (or upward toss in bat mode)
    if (rawSpeed < minThrowSpeed && holdDuration < 0.38) {
      return makeQuickThrow();
    }

    // Gentle release after holding still (e.g. dropping a tomato into the bat strike zone)
    if (allowDrop && rawSpeed < 0.55) {
      const dropVel = blendedVel.clone().multiplyScalar(1.05);
      const spd = dropVel.length();
      return {
        origin,
        velocity: dropVel,
        angularVelocity: blendedOmega.lengthSq() > 0.05 ? blendedOmega.clampLength(0, 12) : new THREE.Vector3(1.5, 0.5, -1),
        launchSpeed: spd,
        force01: 0,
        wasQuickTap: false
      };
    }

    const dir = blendedVel.lengthSq() > 0.01 ? blendedVel.clone().normalize() : fwd.clone();
    const launchSpeed = THREE.MathUtils.clamp(Math.max(minLaunchSpeed, rawSpeed * speedBoost), minLaunchSpeed, maxSpeed);
    const velocity = dir.multiplyScalar(launchSpeed);
    const force01 = THREE.MathUtils.clamp((launchSpeed - minLaunchSpeed) / Math.max(0.1, maxSpeed - minLaunchSpeed), 0, 1);

    return {
      origin,
      velocity,
      angularVelocity: blendedOmega.lengthSq() > 0.1 ? blendedOmega.clampLength(0, 18) : new THREE.Vector3(5, 2, -4),
      launchSpeed,
      force01,
      wasQuickTap: false
    };
  }
}

export function closestPointOnSegment(p, a, b, outPoint) {
  const abX = b.x - a.x;
  const abY = b.y - a.y;
  const abZ = b.z - a.z;
  const abLenSq = abX * abX + abY * abY + abZ * abZ;
  let s = 0;
  if (abLenSq > 1e-8) {
    s = THREE.MathUtils.clamp(((p.x - a.x) * abX + (p.y - a.y) * abY + (p.z - a.z) * abZ) / abLenSq, 0, 1);
  }
  outPoint.set(a.x + abX * s, a.y + abY * s, a.z + abZ * s);
  return { distSq: p.distanceToSquared(outPoint), s };
}

function batBarrelRadiusAt(s) {
  // Matches createBaseballBatMesh LatheGeometry from handleMarker (y=0.18, r=0.014) to tipMarker (y=0.75, r=0.035)
  return 0.014 + 0.022 * THREE.MathUtils.clamp(s, 0, 1);
}

function batSweetQualityAt(s) {
  // Sweet spot peaks right on the red band (y=0.60 -> s ≈ 0.74)
  const d = THREE.MathUtils.clamp(s, 0, 1) - 0.75;
  return Math.exp(-(d * d) / (2 * 0.24 * 0.24));
}

export class BaseballBatTracker {
  constructor() {
    this.samples = [];
    this.maxWindowSec = 0.085;
    this.prevHandle = new THREE.Vector3();
    this.prevTip = new THREE.Vector3();
    this.currHandle = new THREE.Vector3();
    this.currTip = new THREE.Vector3();
    this.hasPrev = false;
    this.liveTipSpeed = 0;
    this.lastWhooshMs = 0;
  }

  reset() {
    this.samples.length = 0;
    this.hasPrev = false;
    this.liveTipSpeed = 0;
  }

  sample(handlePos, tipPos, nowSec) {
    if (!this.hasPrev) {
      this.prevHandle.copy(handlePos);
      this.prevTip.copy(tipPos);
      this.currHandle.copy(handlePos);
      this.currTip.copy(tipPos);
      this.samples.push({ t: nowSec, handle: handlePos.clone(), tip: tipPos.clone() });
      this.hasPrev = true;
      return;
    }

    const last = this.samples[this.samples.length - 1];
    if (last && nowSec - last.t < 0.004) return;

    this.prevHandle.copy(this.currHandle);
    this.prevTip.copy(this.currTip);
    this.currHandle.copy(handlePos);
    this.currTip.copy(tipPos);

    this.samples.push({ t: nowSec, handle: handlePos.clone(), tip: tipPos.clone() });
    const cutoff = nowSec - this.maxWindowSec;
    while (this.samples.length > 2 && this.samples[0].t < cutoff) this.samples.shift();

    const tipVel = this.getVelocityAt(1);
    this.liveTipSpeed = THREE.MathUtils.lerp(this.liveTipSpeed, tipVel.length(), 0.55);
  }

  /**
   * Computes recency-weighted instantaneous barrel velocity at normalized shaft position s in [0, 1].
   * Strong recency decay (~16ms) removes WebXR single-frame dt jitter without lagging swing direction.
   */
  getVelocityAt(s) {
    const out = new THREE.Vector3();
    const n = this.samples.length;
    if (n < 2) return out;

    const cs = THREE.MathUtils.clamp(s, 0, 1);
    const nowT = this.samples[n - 1].t;
    const startIdx = Math.max(1, n - 3);
    let wSum = 0;

    for (let i = startIdx; i < n; i++) {
      const a = this.samples[i - 1];
      const b = this.samples[i];
      const dt = b.t - a.t;
      if (dt < 0.004 || dt > 0.085) continue;

      _vA.copy(a.handle).lerp(a.tip, cs);
      _vB.copy(b.handle).lerp(b.tip, cs);
      _vC.copy(_vB).sub(_vA).divideScalar(dt);
      const spd = _vC.length();
      if (spd > 26) _vC.multiplyScalar(26 / spd);

      const age = Math.max(0, nowT - b.t);
      const w = Math.exp(-age / 0.016);
      out.addScaledVector(_vC, w);
      wSum += w;
    }

    if (wSum > 0) out.divideScalar(wSum);
    return out;
  }

  /**
   * Continuous swept capsule-vs-sphere contact test between previous and current frame poses.
   * Refines the earliest impact instant via bisection so contact point and normal stay physically exact.
   */
  testSweptCollision(prevBallPos, currBallPos, ballRadius = TOMATO_RADIUS, { extraPad = 0.024, subSteps = 10 } = {}) {
    if (!this.hasPrev) return null;

    const evalAt = (frac, outH, outT, outP, outBatPt) => {
      outH.copy(this.prevHandle).lerp(this.currHandle, frac);
      outT.copy(this.prevTip).lerp(this.currTip, frac);
      outP.copy(prevBallPos).lerp(currBallPos, frac);
      const { distSq, s } = closestPointOnSegment(outP, outH, outT, outBatPt);
      const barrelRadius = batBarrelRadiusAt(s);
      const hitRadius = barrelRadius + ballRadius + extraPad;
      return { distSq, s, barrelRadius, hitRadius, hit: distSq <= hitRadius * hitRadius };
    };

    let hitStep = -1;
    let res = null;
    for (let step = 0; step <= subSteps; step++) {
      const frac = step / subSteps;
      const cur = evalAt(frac, _vD, _vE, _vF, _vG);
      if (cur.hit) {
        hitStep = step;
        res = cur;
        break;
      }
    }
    if (hitStep < 0) return null;

    let hitFrac = hitStep / subSteps;
    if (hitStep > 0) {
      let lo = (hitStep - 1) / subSteps;
      let hi = hitFrac;
      for (let iter = 0; iter < 5; iter++) {
        const mid = (lo + hi) * 0.5;
        const mRes = evalAt(mid, _vD, _vE, _vF, _vG);
        if (mRes.hit) {
          hi = mid;
          res = mRes;
        } else {
          lo = mid;
        }
      }
      hitFrac = hi;
      res = evalAt(hitFrac, _vD, _vE, _vF, _vG);
    }

    const batStart = _vD.clone();
    const batEnd = _vE.clone();
    const ballPoint = _vF.clone();
    const batPoint = _vG.clone();
    const batVelocity = this.getVelocityAt(res.s);
    const batSpeed = batVelocity.length();
    const sweetQuality = batSweetQualityAt(res.s);

    return {
      hit: true,
      frac: hitFrac,
      s: res.s,
      sweetQuality,
      sweetSpot: sweetQuality >= 0.72,
      barrelRadius: res.barrelRadius,
      hitRadius: res.hitRadius,
      batStart,
      batEnd,
      ballPoint,
      batPoint,
      contactPoint: batPoint.clone(),
      batVelocity,
      batSpeed
    };
  }
}

/**
 * Resolves a real 3D rigid-body bat-vs-sphere collision:
 * - True cylindrical impact normal from bat axis to ball center (undercuts pop up, tops chop down, bunts deflect by bat angle)
 * - Position-dependent restitution (sweet spot on barrel vs jammed handle / end cap)
 * - Incoming ball velocity + bat surface velocity at contact point s
 * - Coulomb tangential friction imparting real backspin / topspin / sidespin
 */
export function resolveBatBallCollision(ballVel, ballOmega, hit, ballRadius = TOMATO_RADIUS) {
  const batAxis = hit.batEnd.clone().sub(hit.batStart);
  const axisLen = batAxis.length();
  if (axisLen > 1e-6) batAxis.divideScalar(axisLen);
  else batAxis.set(0, 1, 0);

  const relVel = ballVel.clone().sub(hit.batVelocity);
  const offset = hit.ballPoint.clone().sub(hit.batPoint);
  const offsetLen = offset.length();

  // Approach direction perpendicular to bat shaft (used only as fallback on dead-center deep overlap)
  const negRel = relVel.clone().negate();
  const perpApproach = negRel.clone().addScaledVector(batAxis, -negRel.dot(batAxis));

  let normal;
  if (offsetLen > 1e-4) {
    normal = offset.clone().divideScalar(offsetLen);
  } else if (perpApproach.lengthSq() > 1e-4) {
    normal = perpApproach.clone().normalize();
  } else {
    return null;
  }

  let vn = relVel.dot(normal);
  // If frame-0 started deeply overlapped past centerline on a fast swing, flip to true approaching normal
  if (vn >= -0.05) {
    if (hit.frac === 0 && offsetLen < hit.hitRadius * 0.45 && perpApproach.length() > 1.2) {
      normal.copy(perpApproach).normalize();
      vn = relVel.dot(normal);
    } else {
      return null;
    }
  }

  const closingSpeed = -vn;
  // Restitution peaks on the sweet spot (0.80) and drops near the handle (0.27) or extreme end cap (~0.57)
  const restitution = 0.26 + 0.54 * hit.sweetQuality;

  // Normal velocity impulse (bat effective mass >> tomato mass)
  const jn = (1 + restitution) * closingSpeed;
  const dvNormal = normal.clone().multiplyScalar(jn);

  // Tangential surface slip velocity including incoming ball spin: v_surf = v_rel_t + omega x (-r*n)
  const rVec = normal.clone().multiplyScalar(-ballRadius);
  const spinSurfaceVel = ballOmega ? new THREE.Vector3().crossVectors(ballOmega, rVec) : new THREE.Vector3();
  const vRelTan = relVel.clone().addScaledVector(normal, -vn).add(spinSurfaceVel);
  const tanSpeed = vRelTan.length();

  // Solid sphere rolling/grip transfer (2/7) bounded by Coulomb wood-tomato friction
  const dvTan = new THREE.Vector3();
  if (tanSpeed > 1e-4) {
    const desiredJt = (2 / 7) * tanSpeed;
    const maxJt = 0.42 * jn;
    const jt = Math.min(desiredJt, maxJt);
    dvTan.copy(vRelTan).multiplyScalar(-jt / tanSpeed);
  }

  const exitVel = ballVel.clone().add(dvNormal).add(dvTan);
  const exitSpeed = exitVel.length();
  if (exitSpeed > 34) exitVel.multiplyScalar(34 / exitSpeed);

  // Real angular impulse: dOmega = (rVec x Jt) / (2/5 m r^2) = (5 / 2r) * (normal x (-dvTan))
  const negDvTan = dvTan.clone().negate();
  const dOmega = new THREE.Vector3().crossVectors(normal, negDvTan).multiplyScalar(2.5 / Math.max(0.02, ballRadius));
  const nextOmega = (ballOmega ? ballOmega.clone() : new THREE.Vector3()).add(dOmega);
  if (nextOmega.length() > 45) nextOmega.setLength(45);

  const sweetSpot = hit.sweetQuality >= 0.72 && closingSpeed >= 4.2 && exitVel.length() >= 8.0;
  const impact01 = THREE.MathUtils.clamp((closingSpeed - 0.6) / 10.5, 0.08, 1);

  return {
    normal,
    velocity: exitVel,
    angularVelocity: nextOmega,
    exitSpeed: exitVel.length(),
    closingSpeed,
    sweetSpot,
    impact01
  };
}
