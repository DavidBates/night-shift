import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RotateCcw, ShieldAlert, Crosshair, Swords, ArrowLeft } from 'lucide-react';
import {
  BUNNY_STAGE_MODELS,
  TARGET_MAX_HP,
  TargetBehavior,
  TargetStage,
  WEAPONS,
  WEAPON_LIST,
  WeaponId,
  getStageForHp,
} from './playroom/playroomConfig';
import { playroomAudio } from './playroom/playroomAudio';

interface PlayroomModeProps {
  onExit: () => void;
}

interface DamagePopup {
  id: number;
  amount: number;
  color: string;
  stageJump?: TargetStage;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface ActiveProjectile {
  mesh: THREE.Object3D;
  vel: THREE.Vector3;
  weapon: WeaponId;
  damage: number;
  spin: boolean;
  stuckTimer: number | null;
  age: number;
}

function createCheckerFloorTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const size = 64;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const even = (x + y) % 2 === 0;
      ctx.fillStyle = even ? '#131620' : '#222636';
      ctx.fillRect(x * size, y * size, size, size);
      ctx.strokeStyle = 'rgba(255,255,255,0.03)';
      ctx.strokeRect(x * size, y * size, size, size);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(9, 9);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function normalizeModel(
  root: THREE.Object3D,
  targetSize: number,
  alignBottomToZero: boolean
): THREE.Group {
  const wrapper = new THREE.Group();
  wrapper.add(root);

  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const scale = targetSize / maxDim;
  root.scale.multiplyScalar(scale);

  root.updateMatrixWorld(true);
  const scaledBox = new THREE.Box3().setFromObject(root);
  const scaledCenter = new THREE.Vector3();
  scaledBox.getCenter(scaledCenter);

  root.position.x -= scaledCenter.x;
  root.position.z -= scaledCenter.z;
  root.position.y -= alignBottomToZero ? scaledBox.min.y : scaledCenter.y;

  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach((m) => {
        if (m && 'emissive' in m) {
          const std = m as THREE.MeshStandardMaterial;
          std.userData.origEmissive = std.emissive.clone();
          std.userData.origEmissiveIntensity = std.emissiveIntensity;
        }
      });
    }
  });

  return wrapper;
}

function flashTargetMaterials(root: THREE.Object3D, colorHex: number, intensity = 0.85) {
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach((m) => {
        if (m && 'emissive' in m) {
          const std = m as THREE.MeshStandardMaterial;
          std.emissive.setHex(colorHex);
          std.emissiveIntensity = intensity;
        }
      });
    }
  });
}

function restoreTargetMaterials(root: THREE.Object3D) {
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach((m) => {
        if (m && 'emissive' in m) {
          const std = m as THREE.MeshStandardMaterial;
          if (std.userData.origEmissive) {
            std.emissive.copy(std.userData.origEmissive);
            std.emissiveIntensity = std.userData.origEmissiveIntensity ?? 1;
          } else {
            std.emissive.setHex(0x000000);
            std.emissiveIntensity = 0;
          }
        }
      });
    }
  });
}

export const PlayroomMode: React.FC<PlayroomModeProps> = ({ onExit }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const armoryDialogRef = useRef<HTMLDialogElement>(null);

  const [activeWeapon, setActiveWeapon] = useState<WeaponId>('bat');
  const [targetHp, setTargetHp] = useState<number>(TARGET_MAX_HP);
  const [targetStage, setTargetStage] = useState<TargetStage>(1);
  const [hitsTaken, setHitsTaken] = useState<number>(0);
  const [targetDestroyed, setTargetDestroyed] = useState<boolean>(false);
  const [behavior, setBehavior] = useState<TargetBehavior>('idle');
  const [isPointerLocked, setIsPointerLocked] = useState<boolean>(false);
  const [isArmoryOpen, setIsArmoryOpen] = useState<boolean>(false);
  const [hitMarker, setHitMarker] = useState<boolean>(false);
  const [stageBanner, setStageBanner] = useState<TargetStage | null>(null);
  const [popups, setPopups] = useState<DamagePopup[]>([]);
  const [loadingState, setLoadingState] = useState<{ ready: boolean; label: string; stagesLoaded: number }>({
    ready: false,
    label: 'Loading Playroom 3D Models...',
    stagesLoaded: 0,
  });
  const [joystickPos, setJoystickPos] = useState({ x: 0, y: 0 });

  // Mutable refs for 60fps loop
  const activeWeaponRef = useRef<WeaponId>('bat');
  const targetHpRef = useRef<number>(TARGET_MAX_HP);
  const targetStageRef = useRef<TargetStage>(1);
  const targetDestroyedRef = useRef<boolean>(false);
  const behaviorRef = useRef<TargetBehavior>('idle');
  const isArmoryOpenRef = useRef<boolean>(false);
  const keysRef = useRef<Record<string, boolean>>({});
  const joystickRef = useRef({ active: false, dx: 0, dy: 0 });
  const lastAttackTimeRef = useRef<number>(0);
  const popupIdRef = useRef<number>(1);

  // Scene controller refs exposed to UI handlers
  const triggerAttackRef = useRef<() => void>(() => {});
  const respawnTargetRef = useRef<() => void>(() => {});
  const swapViewmodelRef = useRef<(id: WeaponId) => void>(() => {});

  useEffect(() => {
    activeWeaponRef.current = activeWeapon;
    swapViewmodelRef.current(activeWeapon);
  }, [activeWeapon]);

  useEffect(() => {
    behaviorRef.current = behavior;
  }, [behavior]);

  useEffect(() => {
    isArmoryOpenRef.current = isArmoryOpen;
  }, [isArmoryOpen]);

  const openArmory = useCallback(() => {
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    setIsArmoryOpen(true);
    armoryDialogRef.current?.showModal();
  }, []);

  const closeArmory = useCallback(() => {
    armoryDialogRef.current?.close();
    setIsArmoryOpen(false);
  }, []);

  const selectWeapon = useCallback((id: WeaponId) => {
    if (activeWeaponRef.current !== id) {
      playroomAudio.playWeaponSwitch();
    }
    setActiveWeapon(id);
  }, []);

  // Polyfill / fallback for light-dismiss (`closedby="any"`) when unsupported
  useEffect(() => {
    const dialog = armoryDialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      setIsArmoryOpen(false);
    };
    dialog.addEventListener('close', handleClose);

    if ('closedBy' in HTMLDialogElement.prototype) {
      return () => dialog.removeEventListener('close', handleClose);
    }

    const outside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = outside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && outside(e)) {
        dialog.close();
      }
    };
    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);

    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, []);

  // Main Three.js setup & game loop
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070910);
    scene.fog = new THREE.FogExp2(0x070910, 0.032);

    const initWidth = container.clientWidth || window.innerWidth || 1280;
    const initHeight = container.clientHeight || window.innerHeight || 720;

    const camera = new THREE.PerspectiveCamera(
      70,
      initWidth / initHeight,
      0.05,
      100
    );
    camera.rotation.order = 'YXZ';

    const playerPos = new THREE.Vector3(0, 1.65, 5.2);
    let yaw = 0;
    let pitch = -0.06;
    camera.position.copy(playerPos);
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
    scene.add(camera);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(initWidth, initHeight);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    container.appendChild(renderer.domElement);

    // --- LIGHTING ---
    const hemiLight = new THREE.HemisphereLight(0xa5b4fc, 0x1e1b2e, 0.9);
    scene.add(hemiLight);

    const mainSpot = new THREE.SpotLight(0xfff1d6, 48, 28, Math.PI / 4, 0.45, 1.5);
    mainSpot.position.set(2.5, 6.8, 3.2);
    mainSpot.castShadow = true;
    mainSpot.shadow.mapSize.set(1024, 1024);
    scene.add(mainSpot);
    scene.add(mainSpot.target);

    const rimLight = new THREE.PointLight(0x6366f1, 14, 16);
    rimLight.position.set(-3.2, 3.4, -4.5);
    scene.add(rimLight);

    const fillLight = new THREE.PointLight(0x38bdf8, 8, 16);
    fillLight.position.set(4.0, 2.2, 1.5);
    scene.add(fillLight);

    const flashLight = new THREE.PointLight(0x22d3ee, 0, 8);
    camera.add(flashLight);
    flashLight.position.set(0.2, -0.1, -0.8);

    // --- PLAYROOM ARENA ---
    const arenaSize = 20;
    const halfArena = arenaSize / 2;

    const floorTex = createCheckerFloorTexture();
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.48,
      metalness: 0.15,
    });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(arenaSize, arenaSize), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    // Walls
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x151926,
      roughness: 0.85,
      metalness: 0.15,
    });
    const wallHeight = 5.5;
    const wallDefs: Array<{ pos: [number, number, number]; rotY: number }> = [
      { pos: [0, wallHeight / 2, -halfArena], rotY: 0 },
      { pos: [0, wallHeight / 2, halfArena], rotY: Math.PI },
      { pos: [-halfArena, wallHeight / 2, 0], rotY: Math.PI / 2 },
      { pos: [halfArena, wallHeight / 2, 0], rotY: -Math.PI / 2 },
    ];
    wallDefs.forEach(({ pos, rotY }) => {
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(arenaSize, wallHeight), wallMat);
      wall.position.set(...pos);
      wall.rotation.y = rotY;
      wall.receiveShadow = true;
      scene.add(wall);

      // Neon baseboard strip
      const trim = new THREE.Mesh(
        new THREE.BoxGeometry(arenaSize, 0.08, 0.08),
        new THREE.MeshBasicMaterial({ color: 0x3b82f6 })
      );
      trim.position.set(pos[0], 0.12, pos[2]);
      trim.rotation.y = rotY;
      scene.add(trim);
    });

    // Corner crates/pillars for depth cues
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6, metalness: 0.35 });
    const cornerOffsets = [
      [-6.8, -6.8],
      [6.8, -6.8],
      [-6.8, 6.8],
      [6.8, 6.8],
    ];
    cornerOffsets.forEach(([cx, cz]) => {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 3.2, 1.1), pillarMat);
      pillar.position.set(cx, 1.6, cz);
      pillar.castShadow = true;
      pillar.receiveShadow = true;
      scene.add(pillar);
    });

    // Illuminated Stage Pad
    const padGroup = new THREE.Group();
    padGroup.position.set(0, 0, -1.5);
    const padDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(1.35, 1.45, 0.06, 36),
      new THREE.MeshStandardMaterial({ color: 0x1e2030, roughness: 0.35, metalness: 0.6 })
    );
    padDisc.position.y = 0.03;
    padDisc.receiveShadow = true;
    padGroup.add(padDisc);

    const padRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.4, 0.035, 12, 48),
      new THREE.MeshBasicMaterial({ color: 0x10b981 })
    );
    padRing.rotation.x = Math.PI / 2;
    padRing.position.y = 0.065;
    padGroup.add(padRing);
    scene.add(padGroup);

    // --- TARGET ROOT (ANIMATRONIC BUNNY STAGES) ---
    const targetRoot = new THREE.Group();
    targetRoot.position.set(0, 0.06, -1.5);
    scene.add(targetRoot);
    mainSpot.target = targetRoot;

    const stageModels = new Map<TargetStage, THREE.Group>();
    const stagePromises = new Map<TargetStage, Promise<THREE.Group>>();
    const weaponTemplates = new Map<WeaponId, THREE.Group>();

    // Viewmodel anchor attached to camera
    const viewmodelAnchor = new THREE.Group();
    camera.add(viewmodelAnchor);

    let activeViewmodel: THREE.Object3D | null = null;
    const attachViewmodel = (id: WeaponId) => {
      if (activeViewmodel) {
        viewmodelAnchor.remove(activeViewmodel);
        activeViewmodel = null;
      }
      const template = weaponTemplates.get(id);
      if (!template) return;
      const spec = WEAPONS[id];
      const clone = template.clone();
      clone.position.set(...spec.viewmodelPos);
      clone.rotation.set(...spec.viewmodelRot);
      viewmodelAnchor.add(clone);
      activeViewmodel = clone;
    };
    swapViewmodelRef.current = attachViewmodel;

    let currentDisplayedStage: TargetStage | null = null;
    const showBunnyStage = async (stage: TargetStage) => {
      let model = stageModels.get(stage);
      if (!model) {
        const pending = stagePromises.get(stage);
        if (pending) {
          model = await pending;
        }
      }
      if (!model || disposed) return;
      if (currentDisplayedStage === stage && targetRoot.children.includes(model)) return;

      targetRoot.clear();
      targetRoot.add(model);
      restoreTargetMaterials(model);
      currentDisplayedStage = stage;

      const stageColors: Record<TargetStage, number> = {
        1: 0x10b981,
        2: 0xf59e0b,
        3: 0xf97316,
        4: 0xef4444,
      };
      (padRing.material as THREE.MeshBasicMaterial).color.setHex(stageColors[stage]);
    };

    // --- ASSET LOADING ---
    const loader = new GLTFLoader();
    let disposed = false;
    let stagesLoadedCount = 0;

    const loadStage = (cfg: (typeof BUNNY_STAGE_MODELS)[number]): Promise<THREE.Group> => {
      const p = loader.loadAsync(cfg.modelPath).then((gltf) => {
        const normalized = normalizeModel(gltf.scene, 2.25, true);
        stageModels.set(cfg.stage, normalized);
        stagesLoadedCount += 1;
        if (!disposed) {
          setLoadingState((prev) => ({
            ...prev,
            stagesLoaded: stagesLoadedCount,
          }));
        }
        return normalized;
      });
      stagePromises.set(cfg.stage, p);
      return p;
    };

    const loadAllAssets = async () => {
      try {
        // Load Stage 1 + all 4 weapon GLBs immediately so Playroom starts fast
        const weaponLoads = WEAPON_LIST.map((w) =>
          loader.loadAsync(w.modelPath).then((gltf) => {
            const normalized = normalizeModel(gltf.scene, w.viewmodelScaleSize, false);
            weaponTemplates.set(w.id, normalized);
          })
        );

        await Promise.all([loadStage(BUNNY_STAGE_MODELS[0]), ...weaponLoads]);
        if (disposed) return;

        await showBunnyStage(1);
        attachViewmodel(activeWeaponRef.current);
        setLoadingState({ ready: true, label: 'Ready', stagesLoaded: 1 });

        // Preload Stages 2, 3, 4 in background right away
        await Promise.all([
          loadStage(BUNNY_STAGE_MODELS[1]),
          loadStage(BUNNY_STAGE_MODELS[2]),
          loadStage(BUNNY_STAGE_MODELS[3]),
        ]);
      } catch (err) {
        console.error('Failed to load Playroom 3D models:', err);
        if (!disposed) {
          setLoadingState({ ready: true, label: 'Error loading some 3D models', stagesLoaded: stagesLoadedCount });
        }
      }
    };
    loadAllAssets();

    // --- SPARK PARTICLES & PROJECTILES ---
    const sparks: SparkParticle[] = [];
    const sparkGeo = new THREE.BoxGeometry(0.05, 0.05, 0.05);

    const spawnSparks = (point: THREE.Vector3, colorHex: number, count: number) => {
      for (let i = 0; i < count; i++) {
        const mat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 1 });
        const mesh = new THREE.Mesh(sparkGeo, mat);
        mesh.position.copy(point);
        const vel = new THREE.Vector3(
          (Math.random() - 0.5) * 6.5,
          Math.random() * 4.5 + 1.0,
          (Math.random() - 0.5) * 6.5
        );
        scene.add(mesh);
        sparks.push({ mesh, vel, life: 0, maxLife: 0.32 + Math.random() * 0.25 });
      }
    };

    const projectiles: ActiveProjectile[] = [];
    const boltGeo = new THREE.CylinderGeometry(0.03, 0.03, 0.42, 8);
    boltGeo.rotateX(Math.PI / 2);

    // Animation / recoil state
    let swingProgress = 0; // 0 = idle, >0 animating
    let recoilOffset = 0;
    let cameraShake = 0;
    let hitFlashTimer = 0;
    let recoilTilt = 0;
    let collapseProgress = 0; // 0 = upright, 1 = knocked down when hp === 0
    let patrolAngle = 0;

    const raycaster = new THREE.Raycaster();
    const targetBox = new THREE.Box3();

    const applyHitToTarget = (hitPoint: THREE.Vector3, weapon: WeaponId) => {
      const spec = WEAPONS[weapon];
      const prevHp = targetHpRef.current;
      const prevStage = targetStageRef.current;

      const nextHp = Math.max(0, prevHp - spec.damage);
      const nextStage = getStageForHp(nextHp);
      const stageChanged = nextStage !== prevStage;
      const justDestroyed = prevHp > 0 && nextHp <= 0;

      targetHpRef.current = nextHp;
      targetStageRef.current = nextStage;
      setTargetHp(nextHp);
      setTargetStage(nextStage);
      setHitsTaken((h) => h + 1);

      if (justDestroyed) {
        targetDestroyedRef.current = true;
        setTargetDestroyed(true);
      }

      // Visual + Audio feedback
      playroomAudio.playHit(weapon, stageChanged, justDestroyed);
      setHitMarker(true);
      setTimeout(() => setHitMarker(false), 120);

      const popupId = popupIdRef.current++;
      setPopups((prev) => [
        ...prev.slice(-4),
        {
          id: popupId,
          amount: spec.damage,
          color: spec.accentHex,
          stageJump: stageChanged ? nextStage : undefined,
        },
      ]);
      setTimeout(() => {
        setPopups((prev) => prev.filter((p) => p.id !== popupId));
      }, 850);

      if (stageChanged) {
        setStageBanner(nextStage);
        setTimeout(() => setStageBanner(null), 1300);
        showBunnyStage(nextStage);
      }

      // Sparks & recoil
      const sparkHex = new THREE.Color(spec.accentHex).getHex();
      spawnSparks(hitPoint, stageChanged || justDestroyed ? 0xfbbf24 : sparkHex, stageChanged ? 26 : 14);
      cameraShake = weapon === 'sledgehammer' ? 0.09 : weapon === 'ninja_star' ? 0.06 : 0.035;
      recoilTilt = weapon === 'sledgehammer' ? 0.34 : weapon === 'ninja_star' ? 0.28 : 0.18;

      const currentModel = stageModels.get(nextStage) || targetRoot;
      flashTargetMaterials(currentModel, justDestroyed ? 0xff2222 : 0xffffff, 0.9);
      hitFlashTimer = 0.11;
    };

    const triggerAttack = () => {
      if (isArmoryOpenRef.current) return;
      const now = performance.now();
      const weapon = activeWeaponRef.current;
      const spec = WEAPONS[weapon];
      if (now - lastAttackTimeRef.current < spec.cooldownMs) return;
      lastAttackTimeRef.current = now;

      playroomAudio.playAttack(weapon);

      // Compute aim ray from center of screen
      raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);

      if (spec.kind === 'melee') {
        swingProgress = 1.0;
        recoilOffset = 0.12;

        // Check direct mesh hit or generous proximity to target bounding box within reach
        const hits = raycaster.intersectObject(targetRoot, true);
        if (hits.length > 0 && hits[0].distance <= spec.range) {
          applyHitToTarget(hits[0].point, weapon);
        } else {
          targetBox.setFromObject(targetRoot).expandByScalar(0.38);
          const boxHit = new THREE.Vector3();
          if (raycaster.ray.intersectBox(targetBox, boxHit)) {
            if (boxHit.distanceTo(camera.position) <= spec.range) {
              applyHitToTarget(boxHit, weapon);
            }
          }
        }
        return;
      }

      // Projectile weapons (pistol, ninja_star)
      recoilOffset = weapon === 'pistol' ? 0.16 : 0.22;
      flashLight.color.set(spec.accentHex);
      flashLight.intensity = weapon === 'pistol' ? 6 : 2.5;

      // Determine target aim point along center ray
      let aimPoint = new THREE.Vector3();
      const targetHits = raycaster.intersectObject(targetRoot, true);
      if (targetHits.length > 0) {
        aimPoint.copy(targetHits[0].point);
      } else {
        raycaster.ray.at(30, aimPoint);
      }

      // Spawn projectile from right-hand world position
      const spawnPos = new THREE.Vector3(0.24, -0.14, -0.55).applyMatrix4(camera.matrixWorld);
      const dir = aimPoint.sub(spawnPos).normalize();

      let projMesh: THREE.Object3D;
      if (weapon === 'ninja_star') {
        const starTemplate = weaponTemplates.get('ninja_star');
        if (starTemplate) {
          projMesh = starTemplate.clone();
          projMesh.scale.multiplyScalar(1.35);
          projMesh.rotation.z = 0.18;
        } else {
          projMesh = new THREE.Mesh(
            new THREE.OctahedronGeometry(0.14, 0),
            new THREE.MeshStandardMaterial({ color: 0xe11d48, metalness: 0.9, roughness: 0.2 })
          );
        }
      } else {
        const boltMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
        projMesh = new THREE.Mesh(boltGeo, boltMat);
        projMesh.lookAt(spawnPos.clone().add(dir));
      }

      projMesh.position.copy(spawnPos);
      scene.add(projMesh);

      projectiles.push({
        mesh: projMesh,
        vel: dir.multiplyScalar(spec.projectileSpeed || 30),
        weapon,
        damage: spec.damage,
        spin: weapon === 'ninja_star',
        stuckTimer: null,
        age: 0,
      });
    };
    triggerAttackRef.current = triggerAttack;

    const respawnTarget = () => {
      targetHpRef.current = TARGET_MAX_HP;
      targetStageRef.current = 1;
      targetDestroyedRef.current = false;
      collapseProgress = 0;
      recoilTilt = 0;
      targetRoot.position.set(0, 0.06, -1.5);
      targetRoot.rotation.set(0, 0, 0);
      setTargetHp(TARGET_MAX_HP);
      setTargetStage(1);
      setHitsTaken(0);
      setTargetDestroyed(false);
      showBunnyStage(1);
      spawnSparks(new THREE.Vector3(0, 1.2, -1.5), 0x10b981, 18);
      playroomAudio.playWeaponSwitch();
    };
    respawnTargetRef.current = respawnTarget;

    // --- INPUT LISTENERS ---
    const canvas = renderer.domElement;
    let isDragging = false;
    let dragDistance = 0;
    let lastMouseX = 0;
    let lastMouseY = 0;

    const onPointerLockChange = () => {
      setIsPointerLocked(document.pointerLockElement === canvas);
    };

    const onMouseMove = (e: MouseEvent) => {
      if (isArmoryOpenRef.current) return;
      if (document.pointerLockElement === canvas) {
        yaw -= e.movementX * 0.0022;
        pitch = Math.max(-1.2, Math.min(1.2, pitch - e.movementY * 0.0022));
      } else if (isDragging) {
        const dx = e.clientX - lastMouseX;
        const dy = e.clientY - lastMouseY;
        dragDistance += Math.hypot(dx, dy);
        lastMouseX = e.clientX;
        lastMouseY = e.clientY;
        yaw -= dx * 0.004;
        pitch = Math.max(-1.2, Math.min(1.2, pitch - dy * 0.004));
      }
    };

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0 || isArmoryOpenRef.current) return;
      if (document.pointerLockElement === canvas) {
        triggerAttack();
      } else {
        isDragging = true;
        dragDistance = 0;
        lastMouseX = e.clientX;
        lastMouseY = e.clientY;
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (e.button !== 0) return;
      if (isDragging && dragDistance < 6 && document.pointerLockElement !== canvas && !isArmoryOpenRef.current) {
        triggerAttack();
        try {
          canvas.requestPointerLock?.();
        } catch {
          // Ignore if pointer lock is restricted
        }
      }
      isDragging = false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      keysRef.current[e.code] = true;
      if (isArmoryOpenRef.current) return;

      if (e.code === 'Space') {
        e.preventDefault();
        triggerAttack();
      } else if (e.code === 'Digit1') {
        selectWeapon('bat');
      } else if (e.code === 'Digit2') {
        selectWeapon('pistol');
      } else if (e.code === 'Digit3') {
        selectWeapon('sledgehammer');
      } else if (e.code === 'Digit4') {
        selectWeapon('ninja_star');
      } else if (e.code === 'KeyR') {
        respawnTarget();
      } else if (e.code === 'KeyB' || e.code === 'Tab') {
        e.preventDefault();
        openArmory();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current[e.code] = false;
    };

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };

    const resizeObserver = new ResizeObserver(() => {
      onResize();
    });
    resizeObserver.observe(container);

    document.addEventListener('pointerlockchange', onPointerLockChange);
    window.addEventListener('mousemove', onMouseMove);
    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('resize', onResize);

    // --- ANIMATION LOOP ---
    let animId = 0;
    let lastTime = performance.now();
    const forward = new THREE.Vector3();
    const right = new THREE.Vector3();
    const moveVec = new THREE.Vector3();
    const tempBox = new THREE.Box3();
    const segHit = new THREE.Vector3();

    const animate = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      // 1. Player Movement & Rotation
      if (!isArmoryOpenRef.current) {
        const k = keysRef.current;
        let moveZ = (k['KeyW'] || k['ArrowUp'] ? 1 : 0) - (k['KeyS'] || k['ArrowDown'] ? 1 : 0);
        let moveX = (k['KeyD'] ? 1 : 0) - (k['KeyA'] ? 1 : 0);
        const turnKey = (k['ArrowLeft'] ? 1 : 0) - (k['ArrowRight'] ? 1 : 0);
        if (turnKey !== 0) {
          yaw += turnKey * 2.1 * dt;
        }

        if (joystickRef.current.active) {
          if (Math.abs(joystickRef.current.dy) > 8) moveZ = -joystickRef.current.dy / 32;
          if (Math.abs(joystickRef.current.dx) > 8) yaw -= (joystickRef.current.dx / 32) * 1.8 * dt;
        }

        forward.set(-Math.sin(yaw), 0, -Math.cos(yaw)).normalize();
        right.set(Math.cos(yaw), 0, -Math.sin(yaw)).normalize();
        moveVec.set(0, 0, 0).addScaledVector(forward, moveZ).addScaledVector(right, moveX);

        if (moveVec.lengthSq() > 0.001) {
          moveVec.normalize().multiplyScalar(5.2 * dt);
          playerPos.add(moveVec);
          const bound = halfArena - 1.0;
          playerPos.x = Math.max(-bound, Math.min(bound, playerPos.x));
          playerPos.z = Math.max(-bound, Math.min(bound, playerPos.z));
        }
      }

      // Camera shake decay
      cameraShake = Math.max(0, cameraShake - dt * 0.45);
      const shakeX = (Math.random() - 0.5) * cameraShake;
      const shakeY = (Math.random() - 0.5) * cameraShake;
      camera.position.set(playerPos.x + shakeX, playerPos.y + shakeY, playerPos.z);
      camera.rotation.set(pitch, yaw, 0, 'YXZ');

      // 2. Viewmodel Sway & Swing Animation
      recoilOffset = Math.max(0, recoilOffset - dt * 1.1);
      flashLight.intensity = Math.max(0, flashLight.intensity - dt * 38);

      const walkBob = moveVec.lengthSq() > 0.0001 ? Math.sin(now * 0.011) * 0.018 : Math.sin(now * 0.0025) * 0.004;
      viewmodelAnchor.position.set(0, walkBob, recoilOffset);
      viewmodelAnchor.rotation.set(0, 0, 0);

      if (swingProgress > 0) {
        swingProgress = Math.max(0, swingProgress - dt * 3.6);
        const arc = Math.sin(swingProgress * Math.PI);
        viewmodelAnchor.rotation.x = -arc * 1.15;
        viewmodelAnchor.rotation.y = arc * 0.95;
        viewmodelAnchor.rotation.z = arc * 0.65;
        viewmodelAnchor.position.z -= arc * 0.25;
        viewmodelAnchor.position.x -= arc * 0.18;
      }

      // 3. Target Behavior, Hit Flash & Collapse
      if (hitFlashTimer > 0) {
        hitFlashTimer -= dt;
        if (hitFlashTimer <= 0) {
          const model = stageModels.get(targetStageRef.current);
          if (model) restoreTargetMaterials(model);
        }
      }

      recoilTilt = Math.max(0, recoilTilt - dt * 1.4);

      if (targetDestroyedRef.current) {
        collapseProgress = Math.min(1, collapseProgress + dt * 3.2);
        targetRoot.rotation.x = -collapseProgress * (Math.PI / 2 - 0.18);
        targetRoot.position.y = 0.06 + collapseProgress * 0.16;
        if (Math.random() < 0.07) {
          spawnSparks(
            new THREE.Vector3(
              targetRoot.position.x + (Math.random() - 0.5) * 0.8,
              0.35 + Math.random() * 0.4,
              targetRoot.position.z + (Math.random() - 0.5) * 0.8
            ),
            0xfbbf24,
            2
          );
        }
      } else {
        if (behaviorRef.current === 'patrol') {
          patrolAngle += dt * 0.85;
          targetRoot.position.x = Math.sin(patrolAngle) * 3.2;
          targetRoot.position.z = -1.5 + Math.cos(patrolAngle * 0.7) * 1.6;
        } else {
          targetRoot.position.x = THREE.MathUtils.lerp(targetRoot.position.x, 0, dt * 5);
          targetRoot.position.z = THREE.MathUtils.lerp(targetRoot.position.z, -1.5, dt * 5);
        }
        padGroup.position.x = targetRoot.position.x;
        padGroup.position.z = targetRoot.position.z;

        // Subtle tracking towards player + impact recoil
        const angleToPlayer = Math.atan2(
          playerPos.x - targetRoot.position.x,
          playerPos.z - targetRoot.position.z
        );
        targetRoot.rotation.y = angleToPlayer;
        targetRoot.rotation.x = -recoilTilt;
        targetRoot.position.y = 0.06 + Math.sin(now * 0.003) * 0.02;
      }

      // 4. Projectiles Update & Collision
      tempBox.setFromObject(targetRoot).expandByScalar(0.18);
      for (let i = projectiles.length - 1; i >= 0; i--) {
        const proj = projectiles[i];
        proj.age += dt;

        if (proj.stuckTimer !== null) {
          proj.stuckTimer -= dt;
          if (proj.stuckTimer <= 0) {
            scene.remove(proj.mesh);
            projectiles.splice(i, 1);
          }
          continue;
        }

        const prevPos = proj.mesh.position.clone();
        const step = proj.vel.clone().multiplyScalar(dt);
        const nextPos = prevPos.clone().add(step);

        if (proj.spin) {
          proj.mesh.rotation.y += 32 * dt;
        }

        // Segment vs Target Box check
        const segRay = new THREE.Ray(prevPos, step.clone().normalize());
        const stepLen = step.length();
        let hitTarget = false;
        if (segRay.intersectBox(tempBox, segHit)) {
          if (segHit.distanceTo(prevPos) <= stepLen + 0.15) {
            hitTarget = true;
          }
        }

        if (hitTarget) {
          applyHitToTarget(segHit.clone(), proj.weapon);
          scene.remove(proj.mesh);
          projectiles.splice(i, 1);
          continue;
        }

        // Arena wall/floor bounds check
        if (
          Math.abs(nextPos.x) >= halfArena - 0.1 ||
          Math.abs(nextPos.z) >= halfArena - 0.1 ||
          nextPos.y <= 0.05 ||
          nextPos.y >= wallHeight ||
          proj.age > 3
        ) {
          spawnSparks(nextPos, proj.weapon === 'ninja_star' ? 0xe11d48 : 0x22d3ee, 6);
          if (proj.weapon === 'ninja_star') {
            proj.mesh.position.copy(nextPos);
            proj.stuckTimer = 0.65;
          } else {
            scene.remove(proj.mesh);
            projectiles.splice(i, 1);
          }
          continue;
        }

        proj.mesh.position.copy(nextPos);
      }

      // 5. Sparks Update
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.life += dt;
        if (s.life >= s.maxLife) {
          scene.remove(s.mesh);
          (s.mesh.material as THREE.Material).dispose();
          sparks.splice(i, 1);
          continue;
        }
        s.vel.y -= 12 * dt;
        s.mesh.position.addScaledVector(s.vel, dt);
        if (s.mesh.position.y < 0.02) {
          s.mesh.position.y = 0.02;
          s.vel.y *= -0.4;
        }
        const t = 1 - s.life / s.maxLife;
        (s.mesh.material as THREE.MeshBasicMaterial).opacity = t;
        s.mesh.scale.setScalar(t);
      }

      renderer.render(scene, camera);
      animId = requestAnimationFrame(animate);
    };

    animId = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      cancelAnimationFrame(animId);
      if (document.pointerLockElement === canvas) {
        document.exitPointerLock?.();
      }
      resizeObserver.disconnect();
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      window.removeEventListener('mousemove', onMouseMove);
      canvas.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('resize', onResize);

      floorTex.dispose();
      sparkGeo.dispose();
      boltGeo.dispose();
      renderer.dispose();
      if (canvas.parentElement === container) {
        container.removeChild(canvas);
      }
    };
  }, [openArmory, selectWeapon]);

  // Mobile joystick handlers
  const updateJoystick = (e: React.TouchEvent | React.MouseEvent) => {
    const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const rawDx = clientX - (rect.left + rect.width / 2);
    const rawDy = clientY - (rect.top + rect.height / 2);
    const maxRadius = 32;
    const dist = Math.hypot(rawDx, rawDy);
    const dx = dist > maxRadius ? (rawDx / dist) * maxRadius : rawDx;
    const dy = dist > maxRadius ? (rawDy / dist) * maxRadius : rawDy;
    joystickRef.current.dx = dx;
    joystickRef.current.dy = dy;
    setJoystickPos({ x: dx, y: dy });
  };

  const currentWeaponSpec = WEAPONS[activeWeapon];
  const currentStageMeta = BUNNY_STAGE_MODELS[targetStage - 1];

  return (
    <div
      className="h-screen w-full bg-black relative overflow-hidden font-mono select-none touch-none text-slate-100"
      style={{ width: '100vw', height: '100vh' }}
    >
      {/* Three.js Canvas Container */}
      <div
        ref={containerRef}
        className="w-full h-full cursor-crosshair"
        style={{ width: '100%', height: '100%' }}
      />

      {/* Loading Overlay */}
      {!loadingState.ready && (
        <div className="absolute inset-0 z-50 bg-black/90 flex flex-col items-center justify-center gap-4">
          <div className="w-12 h-12 border-4 border-cyan-400 border-t-transparent rounded-full animate-spin" />
          <p className="text-xl font-bold tracking-widest text-cyan-300">{loadingState.label}</p>
          <p className="text-xs text-slate-400">Initializing Three.js Playroom & GLB Models</p>
        </div>
      )}

      {/* Top HUD */}
      <div className="absolute top-4 left-4 right-4 z-20 flex flex-wrap items-start justify-between gap-4 pointer-events-none">
        {/* Target Health & Damage Stage Panel */}
        <div className="bg-slate-950/80 border border-slate-700/80 backdrop-blur-md px-4 py-3 rounded-xl min-w-[260px] shadow-2xl">
          <div className="flex items-center justify-between gap-4 mb-2">
            <span className="text-xs font-bold tracking-widest text-slate-400">ANIMATRONIC BUNNY</span>
            <span className={`text-xs font-bold px-2 py-0.5 rounded border ${currentStageMeta.colorClass}`}>
              {currentStageMeta.label}
            </span>
          </div>

          {/* HP Bar */}
          <div className="w-full h-3.5 bg-slate-900 rounded-full overflow-hidden border border-slate-800 mb-2">
            <div
              className="h-full transition-all duration-200"
              style={{
                width: `${(targetHp / TARGET_MAX_HP) * 100}%`,
                backgroundColor:
                  targetStage === 1 ? '#10b981' : targetStage === 2 ? '#f59e0b' : targetStage === 3 ? '#f97316' : '#ef4444',
              }}
            />
          </div>

          <div className="flex items-center justify-between text-xs text-slate-300">
            <span>HP: <strong className="text-white">{targetHp}</strong> / {TARGET_MAX_HP}</span>
            <span>HITS: <strong className="text-cyan-300">{hitsTaken}</strong></span>
          </div>

          {/* 4-Stage Pips */}
          <div className="grid grid-cols-4 gap-1.5 mt-2">
            {([1, 2, 3, 4] as TargetStage[]).map((st) => (
              <div
                key={st}
                className={`h-1.5 rounded-full transition-colors ${
                  st <= targetStage
                    ? st === 4
                      ? 'bg-red-500'
                      : st === 3
                        ? 'bg-orange-500'
                        : st === 2
                          ? 'bg-amber-400'
                          : 'bg-emerald-400'
                    : 'bg-slate-800'
                }`}
              />
            ))}
          </div>
          {loadingState.ready && loadingState.stagesLoaded < 4 && (
            <p className="text-[10px] text-slate-400 mt-1.5 animate-pulse">
              Preloading damage stages ({loadingState.stagesLoaded}/4)...
            </p>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2 pointer-events-auto">
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              setBehavior((b) => (b === 'idle' ? 'patrol' : 'idle'));
            }}
            className={`px-3 py-2 rounded-lg border text-xs font-bold tracking-wider transition-colors ${
              behavior === 'patrol'
                ? 'bg-indigo-900/70 border-indigo-400 text-indigo-200'
                : 'bg-slate-950/80 border-slate-700 text-slate-300 hover:border-slate-500'
            }`}
          >
            TARGET: {behavior === 'patrol' ? 'PATROL' : 'IDLE'}
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              respawnTargetRef.current();
            }}
            className="px-3 py-2 rounded-lg border border-emerald-500/70 bg-emerald-950/60 hover:bg-emerald-900/70 text-emerald-200 text-xs font-bold tracking-wider flex items-center gap-1.5 transition-colors"
          >
            <RotateCcw size={14} /> RESPAWN (R)
          </button>

          <button
            type="button"
            onClick={openArmory}
            className="px-3.5 py-2 rounded-lg border border-cyan-400 bg-cyan-950/70 hover:bg-cyan-900/70 text-cyan-100 text-xs font-bold tracking-wider flex items-center gap-1.5 transition-colors"
          >
            <Swords size={14} /> WEAPONS (B)
          </button>

          <button
            type="button"
            onClick={onExit}
            className="px-3.5 py-2 rounded-lg border border-red-500/80 bg-red-950/70 hover:bg-red-900/80 text-red-100 text-xs font-bold tracking-wider flex items-center gap-1.5 transition-colors"
          >
            <ArrowLeft size={14} /> EXIT
          </button>
        </div>
      </div>

      {/* Center Reticle + Floating Damage Popups */}
      <div className="absolute inset-0 pointer-events-none flex items-center justify-center z-10">
        <div className="relative flex items-center justify-center">
          <Crosshair
            size={28}
            className={`transition-transform duration-100 ${
              hitMarker ? 'scale-125 text-rose-400' : 'text-white/75'
            }`}
          />
          {hitMarker && (
            <span className="absolute w-6 h-6 border-2 border-rose-400 rotate-45 animate-ping opacity-75" />
          )}

          {/* Floating Damage Numbers */}
          <div className="absolute -top-12 flex flex-col items-center gap-1">
            {popups.map((p) => (
              <div
                key={p.id}
                className="text-lg font-black tracking-wider drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)] animate-bounce"
                style={{ color: p.color }}
              >
                -{p.amount} HP {p.stageJump ? `// STAGE ${p.stageJump}!` : ''}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Stage Transition Banner */}
      {stageBanner && (
        <div className="absolute top-28 left-1/2 -translate-x-1/2 z-20 pointer-events-none">
          <div className="px-5 py-2 rounded-full bg-black/80 border border-amber-400/70 text-amber-300 font-black tracking-widest text-sm shadow-lg animate-pulse">
            DAMAGE PROGRESSION: STAGE {stageBanner}
          </div>
        </div>
      )}

      {/* Target Destroyed Banner */}
      {targetDestroyed && (
        <div className="absolute top-40 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-3 pointer-events-auto">
          <div className="px-6 py-3 rounded-xl bg-red-950/85 border-2 border-red-500 text-center shadow-[0_0_30px_rgba(239,68,68,0.4)]">
            <div className="text-xl font-black tracking-widest text-red-200 flex items-center justify-center gap-2">
              <ShieldAlert size={20} className="text-red-400" /> TARGET WRECKED (STAGE 4)
            </div>
            <p className="text-xs text-red-300/80 mt-1">
              Defeated in {hitsTaken} {hitsTaken === 1 ? 'hit' : 'hits'} with {currentWeaponSpec.name}
            </p>
          </div>
          <button
            type="button"
            onClick={() => respawnTargetRef.current()}
            className="px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-black tracking-widest text-sm rounded-lg shadow-lg transition-transform active:scale-95"
          >
            SPAWN FRESH TARGET (R)
          </button>
        </div>
      )}

      {/* Bottom Weapon Quick-Bar & Controls Hint */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-2 pointer-events-auto">
        <div className="flex items-center gap-2 bg-slate-950/85 border border-slate-800 backdrop-blur-md p-1.5 rounded-xl shadow-2xl">
          {WEAPON_LIST.map((w) => {
            const selected = w.id === activeWeapon;
            return (
              <button
                key={w.id}
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  selectWeapon(w.id);
                }}
                className={`px-3 py-2 rounded-lg text-left transition-all border ${
                  selected
                    ? `${w.badgeClass} bg-slate-800/90 shadow-md scale-[1.03]`
                    : 'border-transparent text-slate-400 hover:text-white hover:bg-slate-900'
                }`}
              >
                <div className="text-[10px] opacity-75">[{w.hotkey}] {w.hitsToKill} HITS</div>
                <div className="text-xs font-black tracking-wider">{w.shortName}</div>
              </button>
            );
          })}
        </div>
        <div className="text-[11px] text-slate-400 bg-black/60 px-3 py-1 rounded-full border border-slate-800/80 pointer-events-none hidden sm:block">
          {isPointerLocked
            ? 'ESC: Unlock Mouse • LMB / SPACE: Attack • WASD: Move • 1-4: Weapons • R: Respawn'
            : 'Click Arena to Lock Aim (or Drag to Look) • LMB / SPACE: Attack • WASD: Move • 1-4: Switch'}
        </div>
      </div>

      {/* Touch / Mobile Controls */}
      <div className="sm:hidden absolute inset-x-0 bottom-20 z-20 pointer-events-none flex justify-between items-end px-6">
        <div
          className="w-28 h-28 rounded-full border-2 border-white/25 bg-black/30 pointer-events-auto flex items-center justify-center relative touch-none"
          onTouchStart={(e) => {
            joystickRef.current.active = true;
            updateJoystick(e);
          }}
          onTouchMove={(e) => {
            if (joystickRef.current.active) updateJoystick(e);
          }}
          onTouchEnd={() => {
            joystickRef.current.active = false;
            joystickRef.current.dx = 0;
            joystickRef.current.dy = 0;
            setJoystickPos({ x: 0, y: 0 });
          }}
        >
          <div
            className="w-10 h-10 rounded-full bg-white/50 pointer-events-none"
            style={{ transform: `translate(${joystickPos.x}px, ${joystickPos.y}px)` }}
          />
        </div>
        <button
          type="button"
          onTouchStart={(e) => {
            e.preventDefault();
            triggerAttackRef.current();
          }}
          className="w-20 h-20 rounded-full bg-rose-600/70 border-4 border-rose-400 pointer-events-auto active:scale-95 text-white font-black text-sm tracking-widest shadow-lg"
        >
          STRIKE
        </button>
      </div>

      {/* Native Accessible Weapon Armory Dialog */}
      <dialog
        ref={armoryDialogRef}
        {...({ closedby: 'any' } as Record<string, string>)}
        aria-labelledby="playroom-armory-title"
        className="m-auto w-[min(92vw,46rem)] rounded-2xl bg-slate-950 border-2 border-cyan-500/70 text-slate-100 p-6 md:p-8 shadow-[0_0_50px_rgba(34,211,238,0.25)] font-mono"
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-4 mb-6">
          <div>
            <h1 id="playroom-armory-title" className="text-2xl md:text-3xl font-black tracking-widest text-cyan-300">
              PLAYROOM ARMORY
            </h1>
            <p className="text-xs md:text-sm text-slate-400 mt-1">
              Choose a 3D weapon. Each weapon deals different damage across the 4 animatronic stages.
            </p>
          </div>
          <form method="dialog">
            <button
              type="submit"
              autoFocus
              className="px-3 py-1.5 rounded-lg border border-slate-700 hover:border-slate-500 text-xs font-bold text-slate-300 hover:text-white transition-colors"
            >
              CLOSE (ESC)
            </button>
          </form>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-6">
          {WEAPON_LIST.map((w) => {
            const isSelected = w.id === activeWeapon;
            return (
              <button
                key={w.id}
                type="button"
                onClick={() => {
                  selectWeapon(w.id);
                  closeArmory();
                }}
                className={`text-left p-4 rounded-xl border-2 transition-all flex flex-col justify-between gap-3 ${
                  isSelected
                    ? 'border-white bg-slate-900 shadow-[0_0_20px_rgba(255,255,255,0.12)]'
                    : 'border-slate-800 bg-slate-900/50 hover:border-cyan-500/60 hover:bg-slate-900'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-lg font-black tracking-wider text-white">{w.name}</span>
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-slate-800 text-slate-300 uppercase">
                      {w.kind}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">{w.description}</p>
                </div>

                <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-800/80">
                  <span style={{ color: w.accentHex }} className="font-bold">
                    {w.damage} DMG / HIT
                  </span>
                  <span className="text-slate-300 font-bold">
                    {w.hitsToKill} {w.hitsToKill === 1 ? 'HIT' : 'HITS'} TO WRECK
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        <form method="dialog" className="flex justify-end">
          <button
            type="submit"
            className="w-full py-3 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black font-black tracking-widest text-sm transition-colors"
          >
            RETURN TO PLAYROOM
          </button>
        </form>
      </dialog>
    </div>
  );
};
