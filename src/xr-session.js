import * as THREE from 'three';
import { disposeTree } from './ui3d.js';

export async function detectXRCapabilities() {
  try {
    if (!navigator.xr) return { ar: false, vr: false };
    const check = (mode) =>
      Promise.race([
        navigator.xr.isSessionSupported(mode),
        new Promise((resolve) => setTimeout(() => resolve(false), 3000))
      ]);
    const [ar, vr] = await Promise.all([check('immersive-ar'), check('immersive-vr')]);
    return { ar: Boolean(ar), vr: Boolean(vr) };
  } catch {
    return { ar: false, vr: false };
  }
}

export async function detectXRMode() {
  const caps = await detectXRCapabilities();
  if (caps.ar) return 'immersive-ar';
  if (caps.vr) return 'immersive-vr';
  return null;
}

export function createXRSession({ modo, tipo, extras = [], espacio = 'local', sinGrilla = false, alSalir }) {
  const optFeatures = [
    'hand-tracking',
    'layers',
    ...(espacio === 'local' ? [] : [espacio]),
    ...(tipo === 'immersive-ar' ? ['light-estimation', 'plane-detection', 'mesh-detection', 'depth-sensing'] : []),
    ...extras
  ];
  const sessionInit = {
    optionalFeatures: [...new Set(optFeatures)]
  };
  if (tipo === 'immersive-ar') {
    sessionInit.depthSensing = {
      usagePreference: ['cpu-optimized', 'gpu-optimized'],
      dataFormatPreference: ['luminance-alpha', 'float32']
    };
  }
  const sessionPromise =
    modo === 'xr'
      ? navigator.xr.requestSession(tipo, sessionInit)
      : null;

  const container = document.createElement('div');
  container.className = 'vr';
  document.body.append(container);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.xr.enabled = true;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.append(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.05, 360);
  camera.position.set(0, 1.75, 0.55);
  camera.lookAt(0, 1.2, -0.5);

  const hemiLight = new THREE.HemisphereLight(0xdff0ff, 0x6b6052, 1.35);
  scene.add(hemiLight);
  const dirLight = new THREE.DirectionalLight(0xfff4dd, 2.0);
  dirLight.position.set(10, 18, 12);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.set(1024, 1024);
  dirLight.shadow.camera.left = -10;
  dirLight.shadow.camera.right = 10;
  dirLight.shadow.camera.top = 10;
  dirLight.shadow.camera.bottom = -10;
  dirLight.shadow.camera.near = 1;
  dirLight.shadow.camera.far = 50;
  dirLight.shadow.bias = -0.0008;
  dirLight.shadow.normalBias = 0.025;
  scene.add(dirLight);

  let studioEnvTex = null;
  if (typeof THREE.PMREMGenerator === 'function') {
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envScene = new THREE.Scene();
      envScene.background = new THREE.Color(0xb8cee8);
      envScene.add(new THREE.HemisphereLight(0xffffff, 0x5c5346, 1.3));
      const k = new THREE.DirectionalLight(0xfff1d6, 1.7);
      k.position.set(5, 8, 5);
      envScene.add(k);
      studioEnvTex = pmrem.fromScene(envScene, 0.04).texture;
      pmrem.dispose();
      scene.environment = studioEnvTex;
      scene.environmentIntensity = tipo === 'immersive-ar' ? 0.78 : 0.88;
    } catch {}
  }

  const world = new THREE.Group();
  scene.add(world);

  let needsRecenter = true;
  const touchables = [];
  const byId = new Map();

  function tocable(obj, id, abajo, { arriba } = {}) {
    obj.userData.toque = { id, abajo, arriba };
    touchables.push(obj);
    byId.set(id, obj);
    return obj;
  }

  function quitar(root) {
    root.traverse((o) => {
      const idx = touchables.indexOf(o);
      if (idx >= 0) {
        touchables.splice(idx, 1);
        if (byId.get(o.userData.toque.id) === o) byId.delete(o.userData.toque.id);
      }
    });
  }

  function vaciar(group) {
    for (const child of [...group.children]) {
      quitar(child);
      disposeTree(child);
      group.remove(child);
    }
  }

  const raycaster = new THREE.Raycaster();
  const isVisibleChain = (obj) => {
    for (let o = obj; o; o = o.parent) {
      if (!o.visible) return false;
    }
    return true;
  };
  const pickHit = () => {
    const hits = raycaster.intersectObjects(touchables, false).filter((h) => isVisibleChain(h.object));
    if (!hits.length) return null;
    const btnHit = hits.find((h) => h.object.userData.esBoton);
    return btnHit || hits[0];
  };

  function handlePress(source, state) {
    const hit = pickHit();
    if (!hit) {
      api.alGatilloLibre?.(source, state);
      return;
    }
    const t = hit.object.userData.toque;
    t.abajo(source, hit);
    if (t.arriba) state.sosteniendo = t;
  }

  function handleRelease(state) {
    if (state.sosteniendo) {
      const t = state.sosteniendo;
      state.sosteniendo = null;
      t.arriba();
    }
  }

  const controllers = [];
  const rayGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]);

  for (let i = 0; i < 2; i++) {
    const ctrl = renderer.xr.getController(i);
    const line = new THREE.Line(
      rayGeo,
      new THREE.LineBasicMaterial({ color: 0xf2b33d, transparent: true, opacity: 0.8, depthTest: false, depthWrite: false })
    );
    line.scale.z = 1.5;
    line.renderOrder = 30;
    const dot = new THREE.Mesh(
      new THREE.SphereGeometry(0.006, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0xf2b33d, depthTest: false, depthWrite: false })
    );
    dot.visible = false;
    dot.renderOrder = 31;
    ctrl.add(line);
    scene.add(dot);

    const grip = renderer.xr.getControllerGrip(i);
    scene.add(grip);
    const hand = renderer.xr.getHand(i);
    scene.add(hand);

    ctrl.userData = { linea: line, punto: dot, agarre: grip, mano: hand, estado: {}, fuente: null };

    ctrl.addEventListener('connected', (e) => {
      ctrl.userData.fuente = e.data;
      api.alConectar?.(ctrl);
    });
    ctrl.addEventListener('disconnected', () => {
      ctrl.userData.fuente = null;
      handleRelease(ctrl.userData.estado);
    });
    ctrl.addEventListener('selectstart', () => {
      if (ctrl.userData.fuente?.hand || api.xrKit?.menu?.isOpen) return;
      raycaster.setFromXRController(ctrl);
      const hit = pickHit();
      if (api.alApretar && !(hit && hit.object.userData.esBoton) && api.alApretar(ctrl, hit) === true) {
        ctrl.userData.estado.delJuego = true;
        return;
      }
      handlePress(ctrl.userData.fuente, ctrl.userData.estado);
    });
    ctrl.addEventListener('selectend', () => {
      if (ctrl.userData.fuente?.hand) return;
      if (ctrl.userData.estado.delJuego) {
        ctrl.userData.estado.delJuego = false;
        api.alSoltar?.(ctrl);
        return;
      }
      handleRelease(ctrl.userData.estado);
    });
    ctrl.addEventListener('squeezestart', () => {
      if (ctrl.userData.fuente?.hand || api.xrKit?.menu?.isOpen) return;
      api.alAgarrar?.(ctrl);
    });
    ctrl.addEventListener('squeezeend', () => {
      if (ctrl.userData.fuente?.hand) return;
      api.alSoltarAgarre?.(ctrl);
    });

    scene.add(ctrl);
    controllers.push(ctrl);
  }

  function vibrar(source, strength, ms) {
    try {
      source?.gamepad?.hapticActuators?.[0]?.pulse(strength, ms);
    } catch {}
  }

  const pointer = { estado: {}, ndc: null };
  const dom = renderer.domElement;
  const toNdc = (e) => new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);

  if (modo === 'plano') {
    dom.addEventListener('pointerdown', (e) => {
      raycaster.setFromCamera(toNdc(e), camera);
      handlePress(null, pointer.estado);
    });
    dom.addEventListener('pointerup', () => handleRelease(pointer.estado));
    dom.addEventListener('pointermove', (e) => {
      pointer.ndc = toNdc(e);
    });
  }

  const onResize = () => {
    if (renderer.xr.isPresenting) return;
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  };
  window.addEventListener('resize', onResize);

  const ticks = [];
  const tmpQuat = new THREE.Quaternion();
  const tmpPos = new THREE.Vector3();
  const tmpDir = new THREE.Vector3();
  const handPokeLocal = new THREE.Vector3();
  const handPokeLatch = { left: null, right: null };
  let hovered = new Set();
  let lastT = 0;

  function frameLoop(_time, xrFrame) {
    const now = performance.now();
    const dt = lastT ? Math.max(0, Math.min(0.05, (now - lastT) / 1000)) : 0;
    lastT = now;

    if (needsRecenter) {
      let ok = false;
      if (xrFrame) {
        const pose = xrFrame.getViewerPose(renderer.xr.getReferenceSpace());
        if (pose) {
          const p = pose.transform.position;
          const o = pose.transform.orientation;
          tmpPos.set(p.x, p.y, p.z);
          tmpQuat.set(o.x, o.y, o.z, o.w);
          ok = true;
        }
      } else {
        tmpPos.set(0, 1.6, 0);
        tmpQuat.identity();
        ok = true;
      }
      if (ok) {
        tmpDir.set(0, 0, -1).applyQuaternion(tmpQuat);
        world.position.copy(tmpPos);
        world.rotation.set(0, Math.atan2(-tmpDir.x, -tmpDir.z), 0);
        world.updateMatrixWorld(true);
        needsRecenter = false;
      }
    }

    const refSpace = renderer.xr.isPresenting ? renderer.xr.getReferenceSpace() : null;
    const xrState = api.xrKit?.update?.(xrFrame, refSpace, dt, controllers);

    for (let i = ticks.length - 1; i >= 0; i--) {
      if (ticks[i](now, dt, xrFrame) === true) ticks.splice(i, 1);
    }

    const nextHover = new Set();
    if (renderer.xr.isPresenting) {
      const menuOpen = Boolean(xrState?.menuState?.open);
      for (const ctrl of controllers) {
        const { linea, punto, fuente } = ctrl.userData;
        const isCtrl = Boolean(fuente && !fuente.hand);
        linea.visible = isCtrl && !menuOpen;
        if (!isCtrl || menuOpen) {
          punto.visible = false;
          continue;
        }
        raycaster.setFromXRController(ctrl);
        const hit = pickHit();
        const laserDotVisible = Boolean(ctrl.userData.puntoLaser?.visible);
        punto.visible = Boolean(hit) && !laserDotVisible;
        if (hit) {
          punto.position.copy(hit.point);
          linea.scale.z = hit.distance;
          nextHover.add(hit.object);
        } else {
          linea.scale.z = 1.5;
        }
      }

      // Tracked Hand UI poke + pinch-ray on 3D buttons (when Universal Menu isn't open)
      const xrHands = api.xrKit?.hands;
      if (xrHands && !menuOpen) {
        const uiButtons = touchables.filter((o) => o.userData?.esBoton && isVisibleChain(o));
        for (const side of ['left', 'right']) {
          const h = xrHands[side];
          if (!h?.active) {
            handPokeLatch[side] = null;
            continue;
          }
          let pokedBtn = null;
          for (const btn of uiButtons) {
            handPokeLocal.copy(h.indexTipPos);
            btn.worldToLocal(handPokeLocal);
            const hw = (btn.geometry.parameters?.width || 0.2) * 0.54;
            const hh = (btn.geometry.parameters?.height || 0.06) * 0.6;
            if (Math.abs(handPokeLocal.x) <= hw && Math.abs(handPokeLocal.y) <= hh) {
              if (handPokeLocal.z > -0.04 && handPokeLocal.z < 0.14) {
                xrHands.setPokeProximity(side, 1 - Math.max(0, handPokeLocal.z) / 0.14);
              }
              if (handPokeLocal.z > -0.028 && handPokeLocal.z < 0.028) {
                pokedBtn = btn;
                nextHover.add(btn);
                if (handPokeLatch[side] !== btn) {
                  handPokeLatch[side] = btn;
                  api.xrKit?.audio?.playUi?.('poke', h.indexTipPos);
                  btn.userData.toque?.abajo?.({ hand: true, handedness: side }, { point: h.indexTipPos.clone(), object: btn });
                }
                break;
              }
            }
          }
          if (!pokedBtn) handPokeLatch[side] = null;

          if (!pokedBtn && !h.gripping && uiButtons.length) {
            raycaster.ray.copy(h.aimRay);
            const hit = pickHit();
            if (hit && hit.object.userData?.esBoton) {
              nextHover.add(hit.object);
              xrHands.setRayHit(side, hit.distance, hit.point);
              if (h.pinchJustStarted) {
                api.xrKit?.audio?.playUi?.('click', hit.point);
                hit.object.userData.toque?.abajo?.({ hand: true, handedness: side }, hit);
              }
            }
          }
        }
      }
    } else if (pointer.ndc) {
      raycaster.setFromCamera(pointer.ndc, camera);
      const hit = pickHit();
      if (hit) nextHover.add(hit.object);
      dom.style.cursor = hit ? 'pointer' : 'default';
    }

    for (const obj of hovered) {
      if (!nextHover.has(obj) && obj.userData.esBoton) obj.scale.setScalar(1);
    }
    for (const obj of nextHover) {
      if (obj.userData.esBoton) obj.scale.setScalar(1.06);
    }
    hovered = nextHover;

    renderer.render(scene, camera);
  }

  let xrSession = null;
  let xrLightProbe = null;
  let closed = false;

  function cleanup() {
    if (closed) return;
    closed = true;
    api.alCerrar?.();
    api.xrKit?.onSessionEnd?.();
    api.xrKit?.dispose?.();
    studioEnvTex?.dispose?.();
    renderer.setAnimationLoop(null);
    window.removeEventListener('resize', onResize);
    disposeTree(scene);
    renderer.dispose();
    container.remove();
    alSalir?.();
  }

  function salir() {
    if (xrSession) xrSession.end().catch(() => {});
    else cleanup();
  }

  const api = {
    modo,
    renderer,
    escena: scene,
    camara: camera,
    mundo: world,
    hemiLight,
    sun: dirLight,
    xrKit: null,
    xrKitReady: null,
    controles: controllers,
    espacio: modo === 'plano' ? 'local-floor' : 'local',
    tocable,
    quitar,
    vaciar,
    vibrar,
    salir,
    cada: (fn) => ticks.push(fn),
    recentrar: () => {
      needsRecenter = true;
    },
    sesion: () => xrSession,
    hayPassthrough: () => modo === 'xr' && tipo === 'immersive-ar',
    luzEstimada: (xrFrame) => {
      if (!xrLightProbe || !xrFrame?.getLightEstimate) return null;
      try {
        return xrFrame.getLightEstimate(xrLightProbe);
      } catch {
        return null;
      }
    },
    apuntar(ctrl) {
      raycaster.setFromXRController(ctrl);
      const hit = pickHit();
      return hit
        ? {
            punto: hit.point.clone(),
            id: hit.object.userData.toque.id,
            esBoton: Boolean(hit.object.userData.esBoton)
          }
        : null;
    },
    objetos: (filter = () => true) =>
      touchables
        .filter((o) => isVisibleChain(o) && filter(o.userData.toque.id))
        .map((o) => ({ id: o.userData.toque.id, obj: o })),
    tocar(id, source, point) {
      const obj = byId.get(id);
      if (obj && touchables.includes(obj)) {
        obj.userData.toque.abajo(source, { point: point || obj.getWorldPosition(new THREE.Vector3()), object: obj });
      }
    },
    alConectar: null,
    alGatilloLibre: null,
    alCerrar: null,
    alApretar: null,
    alSoltar: null,
    alAgarrar: null,
    alSoltarAgarre: null,
    alPausar: null
  };

  api.xrKitReady = (async () => {
    try {
      const kitMod = await import(/* @vite-ignore */ '/shared/xr-kit.js');
      if (closed) return null;
      api.xrKit = kitMod.createSharedXRExperience(THREE, {
        renderer,
        scene,
        camera,
        gameId: 'palomas',
        gameTitle: '¡Fuera palomas!',
        environment: 'plaza',
        handTheme: 'emerald',
        directionalLight: dirLight,
        hemisphereLight: hemiLight,
        floorY: 0,
        enableLocomotion: false,
        onboardingSteps: [
          {
            id: 'shoot',
            title: 'Espantá las palomas',
            body: 'Apuntá y dispará con gatillo o pellizco. ¡No dispares a los pajaritos de colores!',
            check: (c) => c.anyTriggerPressed || c.anyPinch
          },
          {
            id: 'scope',
            title: 'Mira óptica y zoom',
            body: 'Acercá el mando al ojo para apuntar mejor; stick derecho ↑↓ o botón A ajusta el zoom.',
            check: (c) => c.anyButtonAPressed
          },
          {
            id: 'weapons',
            title: 'Armas y Menú',
            body: 'Botón B cambia arma · Agarre lanza granada · Y / palma izq. abre Menú.'
          }
        ],
        onMenuOpen: () => { api.alPausar?.(); },
        onAutoPause: () => { api.alPausar?.(); },
        onExitToHub: () => {
          const s = xrSession;
          if (s) s.end().catch(() => {}).finally(() => { window.location.href = '/'; });
          else window.location.href = '/';
        }
      });
      if (xrSession) {
        await api.xrKit.onSessionStart(xrSession, tipo === 'immersive-ar');
      }
      return api.xrKit;
    } catch (err) {
      console.warn('[palomas] Sin XR Kit compartido:', err?.message || err);
      return null;
    }
  })();

  if (modo === 'plano') {
    if (!sinGrilla) scene.background = new THREE.Color(0x24221e);
    renderer.setAnimationLoop(frameLoop);
    api.listo = Promise.resolve(api);
  } else {
    api.listo = (async () => {
      try {
        xrSession = await sessionPromise;
      } catch (err) {
        cleanup();
        throw err;
      }
      if (tipo === 'immersive-ar' && typeof xrSession.requestLightProbe === 'function') {
        xrSession
          .requestLightProbe()
          .then((probe) => {
            if (!closed) xrLightProbe = probe;
          })
          .catch(() => {});
      }
      if (tipo !== 'immersive-ar' && !sinGrilla) {
        scene.background = new THREE.Color(0x24221e);
        const grid = new THREE.GridHelper(10, 20, 0x5a5448, 0x3d3a34);
        grid.position.y = -1.5;
        world.add(grid);
      }
      let refSpace = 'local';
      if (espacio !== 'local') {
        try {
          await xrSession.requestReferenceSpace(espacio);
          refSpace = espacio;
        } catch {}
      }
      api.espacio = refSpace;
      renderer.xr.setReferenceSpaceType(refSpace);
      await renderer.xr.setSession(xrSession);
      if (typeof renderer.xr.setFoveation === 'function') {
        renderer.xr.setFoveation(1);
      }
      await api.xrKit?.onSessionStart?.(xrSession, tipo === 'immersive-ar');
      xrSession.addEventListener('end', () => {
        xrSession = null;
        xrLightProbe = null;
        cleanup();
      });
      renderer.setAnimationLoop(frameLoop);
      return api;
    })();
  }

  return api;
}
