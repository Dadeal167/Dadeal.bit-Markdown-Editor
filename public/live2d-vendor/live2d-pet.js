/**
 * Standalone Cubism 4/5 Live2D Desktop Pet Controller + Web Audio LipSync.
 * Designed to be drop-in portable to Dadealbit Markdown Editor (React/Vite or Vanilla JS).
 *
 * Key capabilities:
 * - Pure-browser local folder loading (FileList / Drag-and-Drop / FileSystemDirectoryHandle / URL manifest) — zero server upload
 * - IndexedDB FileSystemDirectoryHandle persistence for one-click reload of local model folders
 * - In-memory 8K -> 2K texture downscaling via createImageBitmap + Canvas (saves ~500MB WebGL VRAM)
 * - Auto multi-buffer ClippingMask scaling for high-detail VTS models (>36 unique masks, e.g. 69 masks!)
 *   so eye-pupil clipping and inverted-mask accessories (e.g. heel bows) render 100% accurately
 * - Automatic VTube Studio folder scanning for unreferenced *.exp3.json and *.motion3.json + motion/idle switcher
 * - Layered accessory toggles (with clean default-value restore on toggle-off) independent of moods
 * - Post-expression Web Audio LipSync override + subtle natural speech head bob & vowel mouth form
 * - Brief typing key pulse (w/a/s/d key accessories or tiny attentive micro-nod) with clean default restore
 * - Responsive canvas resize() and leak-free destroy()
 */
(function (global) {
  "use strict";

  // Patch PIXI v7 Texture.fromURL so extensionless blob: URLs load reliably via HTMLImageElement
  if (global.PIXI && global.PIXI.Texture && !global.PIXI.Texture._live2dBlobPatched) {
    const origFromURL = global.PIXI.Texture.fromURL.bind(global.PIXI.Texture);
    global.PIXI.Texture.fromURL = function (url, options) {
      if (typeof url === "string" && url.startsWith("blob:")) {
        return new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            try {
              const base = new global.PIXI.BaseTexture(img);
              resolve(new global.PIXI.Texture(base));
            } catch (e) {
              reject(e);
            }
          };
          img.onerror = () => reject(new Error("Blob texture load failed: " + url));
          img.src = url;
        });
      }
      return origFromURL(url, options);
    };
    global.PIXI.Texture._live2dBlobPatched = true;
  }

  const ACCESSORY_KEYWORDS = [
    "光环", "翅膀", "抱兔子", "兔子", "飞宠", "麦克风", "手柄", "水印",
    "w键", "a键", "s键", "d键", "帽子", "眼镜", "外套", "背景", "halo", "wing"
  ];

  const EMOTION_KEYWORDS = {
    happy: ["闭眼开心笑", "开心笑", "微笑", "笑", "happy", "smile"],
    shy: ["歪头微笑", "脸红", "俏皮笑", "害羞", "shy", "blush"],
    excited: ["心心眼", "眯眼笑", "俏皮笑", "开心", "excited", "star"],
    pout: ["鼓脸生气", "生气", "委屈", "嘟嘴", "pout", "angry"],
    gentle: ["微笑", "歪头微笑", "温柔", "gentle", "calm"],
  };

  function normPath(p) {
    return String(p || "")
      .replace(/\\/g, "/")
      .replace(/^\.\//, "")
      .replace(/^\/+/, "");
  }

  function isAccessoryName(name) {
    const low = name.toLowerCase();
    return ACCESSORY_KEYWORDS.some((kw) => low.includes(kw));
  }

  /**
   * Count unique clipping mask combinations in a Cubism Core model so we can
   * allocate enough mask render textures (default Cubism WebGL renderer only
   * allocates 1 buffer = 36 masks; high-detail VTS models often have 60-90+!).
   */
  function countUniqueMaskCombinations(coreModel) {
    try {
      const raw = coreModel.getModel ? coreModel.getModel() : coreModel._model;
      if (!raw || !raw.drawables) return 0;
      const d = raw.drawables;
      const combos = new Set();
      for (let i = 0; i < d.count; i++) {
        const mc = d.maskCounts[i];
        if (mc > 0) {
          const list = Array.from(d.masks[i]).sort((a, b) => a - b).join(",");
          combos.add(list);
        }
      }
      return combos.size;
    } catch (e) {
      console.warn("[Live2DPet] Failed to count masks:", e);
      return 0;
    }
  }

  async function downscaleImageBlob(blob, maxDim) {
    if (!maxDim || maxDim <= 0) {
      return { blob, resized: false, origW: 0, origH: 0, newW: 0, newH: 0 };
    }
    const bmp = await createImageBitmap(blob);
    const origW = bmp.width;
    const origH = bmp.height;
    if (origW <= maxDim && origH <= maxDim) {
      bmp.close();
      return { blob, resized: false, origW, origH, newW: origW, newH: origH };
    }
    const ratio = Math.min(maxDim / origW, maxDim / origH);
    const newW = Math.max(1, Math.round(origW * ratio));
    const newH = Math.max(1, Math.round(origH * ratio));

    const canvas = document.createElement("canvas");
    canvas.width = newW;
    canvas.height = newH;
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, newW, newH);
    bmp.close();

    const outBlob = await new Promise((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/webp", 0.94)
    );
    return {
      blob: outBlob || blob,
      resized: true,
      origW,
      origH,
      newW,
      newH,
    };
  }

  const IDB_DB_NAME = "dadealbit-live2d-store";
  const IDB_STORE_NAME = "handles";
  const IDB_HANDLE_KEY = "last-model-dir";

  function safeDecodeURIComponent(str) {
    try {
      return decodeURIComponent(str);
    } catch (_) {
      return str;
    }
  }

  function supportsDirectoryPicker() {
    return typeof global.showDirectoryPicker === "function";
  }

  function openHandleDb() {
    return new Promise((resolve, reject) => {
      if (!global.indexedDB) {
        reject(new Error("当前浏览器环境不支持 IndexedDB"));
        return;
      }
      const req = global.indexedDB.open(IDB_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
          db.createObjectStore(IDB_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("打开 IndexedDB 失败"));
    });
  }

  async function saveRememberedDirectory(handle) {
    const db = await openHandleDb();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE_NAME, "readwrite");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error("保存目录句柄失败"));
        tx.onabort = () => reject(tx.error || new Error("保存目录句柄中止"));
        tx.objectStore(IDB_STORE_NAME).put(
          { handle, name: handle.name || "LocalLive2D", savedAt: Date.now() },
          IDB_HANDLE_KEY
        );
      });
    } finally {
      try {
        db.close();
      } catch (_) {}
    }
  }

  async function pickAndRememberDirectory() {
    if (!supportsDirectoryPicker()) {
      throw new Error("当前浏览器不支持目录选择 API (showDirectoryPicker)");
    }
    const handle = await global.showDirectoryPicker({ mode: "read" });
    const name = handle.name || "LocalLive2D";
    try {
      await saveRememberedDirectory(handle);
    } catch (err) {
      console.warn("[Live2DPet] Failed to persist directory handle in IndexedDB:", err);
    }
    return { handle, name };
  }

  async function getRememberedDirectory() {
    if (!global.indexedDB) return null;
    let db = null;
    try {
      db = await openHandleDb();
      const raw = await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE_NAME, "readonly");
        const req = tx.objectStore(IDB_STORE_NAME).get(IDB_HANDLE_KEY);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => reject(req.error || new Error("读取目录句柄失败"));
      });
      if (!raw) return null;
      if (raw.kind === "directory") {
        return { handle: raw, name: raw.name || "LocalLive2D" };
      }
      if (raw.handle && raw.handle.kind === "directory") {
        return { handle: raw.handle, name: raw.name || raw.handle.name || "LocalLive2D" };
      }
      return null;
    } catch (err) {
      console.warn("[Live2DPet] Failed to read remembered directory:", err);
      return null;
    } finally {
      if (db) {
        try {
          db.close();
        } catch (_) {}
      }
    }
  }

  async function clearRememberedDirectory() {
    if (!global.indexedDB) return;
    let db = null;
    try {
      db = await openHandleDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE_NAME, "readwrite");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error("清除目录句柄失败"));
        tx.onabort = () => reject(tx.error || new Error("清除目录句柄中止"));
        tx.objectStore(IDB_STORE_NAME).delete(IDB_HANDLE_KEY);
      });
    } catch (err) {
      console.warn("[Live2DPet] Failed to clear remembered directory:", err);
    } finally {
      if (db) {
        try {
          db.close();
        } catch (_) {}
      }
    }
  }

  const Live2DPetStorage = {
    supportsDirectoryPicker,
    pickAndRememberDirectory,
    getRememberedDirectory,
    clearRememberedDirectory,
  };

  class Live2DPetController {
    constructor(canvasEl, callbacks = {}) {
      this.canvasEl = canvasEl;
      this.callbacks = callbacks;
      this._destroyed = false;
      this._loadToken = 0;

      this.app = new global.PIXI.Application({
        view: canvasEl,
        autoStart: true,
        backgroundAlpha: 0,
        antialias: true,
        resolution: Math.min(window.devicePixelRatio || 1, 2),
        autoDensity: true,
        resizeTo: canvasEl.parentElement || undefined,
      });

      this.model = null;
      this.blobUrls = [];
      this.expressionDefs = new Map();
      this.defaultParamValues = new Map(); // paramId -> default value from moc3
      this.managedMoodParamIds = new Set(); // params touched by mood expressions
      this.managedAccParamIds = new Set(); // params touched by accessory expressions
      this.moodNames = [];
      this.accessoryNames = [];
      this.motionNames = [];
      this.motionGroupMap = new Map(); // stem -> MotionManager group name
      this.activeIdleMotion = "";
      this.activeMood = null;
      this.moodBlend = 0;
      this.activeAccessories = new Set();

      // Default full-body framing so halo (+0.71) through shoe bows (-0.58) all fit cleanly
      this.userScale = 1.02;
      this.userOffsetX = 0;
      this.userOffsetY = 8;
      this.baseScale = 1;
      this._modelOrigW = 0;
      this._modelOrigH = 0;

      // Audio, LipSync & speech liveliness state
      this.audioCtx = null;
      this.analyser = null;
      this.timeData = null;
      this.currentSource = null;
      this.isSpeaking = false;
      this.lipSmooth = 0;
      this.lipGain = 3.2;
      this._speechPhase = 0;
      this._speechEnergy = 0;
      this._lastFrameTime = performance.now();

      // Typing key pulse state
      this._typingPulse = null;
      this._typingPulseCount = 0;

      // Pointer gaze + drag state
      this._dragging = false;
      this._dragStart = { x: 0, y: 0, ox: 0, oy: 0 };
      this._dragMoved = false;
      this._onPointerMove = null;
      this._onPointerDown = null;
      this._onPointerUp = null;
      this._onWheel = null;

      this._bindInteractions();
    }

    static supportsDirectoryPicker() {
      return Live2DPetStorage.supportsDirectoryPicker();
    }

    static pickAndRememberDirectory() {
      return Live2DPetStorage.pickAndRememberDirectory();
    }

    static getRememberedDirectory() {
      return Live2DPetStorage.getRememberedDirectory();
    }

    static clearRememberedDirectory() {
      return Live2DPetStorage.clearRememberedDirectory();
    }

    supportsDirectoryPicker() {
      return Live2DPetStorage.supportsDirectoryPicker();
    }

    pickAndRememberDirectory() {
      return Live2DPetStorage.pickAndRememberDirectory();
    }

    getRememberedDirectory() {
      return Live2DPetStorage.getRememberedDirectory();
    }

    clearRememberedDirectory() {
      return Live2DPetStorage.clearRememberedDirectory();
    }

    _bindInteractions() {
      this._onPointerMove = (e) => {
        if (this._destroyed) return;
        if (this._dragging && this.model) {
          const dx = e.clientX - this._dragStart.x;
          const dy = e.clientY - this._dragStart.y;
          if (Math.hypot(dx, dy) > 4) this._dragMoved = true;
          this.userOffsetX = this._dragStart.ox + dx;
          this.userOffsetY = this._dragStart.oy + dy;
          this.applyTransform();
          return;
        }
        if (!this.model || !this.canvasEl) return;
        const rect = this.canvasEl.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const cx = rect.left + rect.width * 0.5;
        const cy = rect.top + rect.height * 0.36;
        const nx = Math.max(-1, Math.min(1, (e.clientX - cx) / (window.innerWidth * 0.55)));
        const ny = Math.max(-1, Math.min(1, (e.clientY - cy) / (window.innerHeight * 0.55)));
        this.model.focus(
          rect.width * 0.5 + nx * rect.width * 0.8,
          rect.height * 0.36 + ny * rect.height * 0.8
        );
      };

      this._onPointerDown = (e) => {
        if (this._destroyed || !this.model) return;
        this._dragging = true;
        this._dragMoved = false;
        this._dragStart = {
          x: e.clientX,
          y: e.clientY,
          ox: this.userOffsetX,
          oy: this.userOffsetY,
        };
      };

      this._onPointerUp = () => {
        if (this._destroyed) return;
        if (this._dragging) {
          this._dragging = false;
          if (!this._dragMoved && this.callbacks.onTap) {
            this.callbacks.onTap();
          }
        }
      };

      this._onWheel = (e) => {
        if (this._destroyed || !this.model) return;
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.08 : -0.08;
        this.userScale = Math.max(0.5, Math.min(2.5, this.userScale + delta));
        this.applyTransform();
        if (this.callbacks.onTransformChange) {
          this.callbacks.onTransformChange(this.userScale, this.userOffsetY);
        }
      };

      window.addEventListener("pointermove", this._onPointerMove);
      this.canvasEl.addEventListener("pointerdown", this._onPointerDown);
      window.addEventListener("pointerup", this._onPointerUp);
      this.canvasEl.addEventListener("wheel", this._onWheel, { passive: false });
    }

    _reportProgress(msg) {
      if (!this._destroyed && this.callbacks.onProgress) this.callbacks.onProgress(msg);
    }

    _cleanupModel() {
      this.stopAudio();
      if (this.model) {
        if (this.app && this.app.stage) {
          this.app.stage.removeChild(this.model);
        }
        try {
          this.model.destroy({ children: true, texture: true, baseTexture: true });
        } catch (_) {}
        this.model = null;
      }
      for (const u of this.blobUrls) {
        try {
          URL.revokeObjectURL(u);
        } catch (_) {}
      }
      this.blobUrls = [];
      this.expressionDefs.clear();
      this.defaultParamValues.clear();
      this.managedMoodParamIds.clear();
      this.managedAccParamIds.clear();
      this.moodNames = [];
      this.accessoryNames = [];
      this.motionNames = [];
      this.motionGroupMap.clear();
      this.activeIdleMotion = "";
      this.activeMood = null;
      this.moodBlend = 0;
      this.activeAccessories.clear();
      this._modelOrigW = 0;
      this._modelOrigH = 0;
      this._typingPulse = null;
      this._speechEnergy = 0;
      this._speechPhase = 0;
    }

    async loadFromFileList(fileList, opts = {}) {
      const files = Array.from(fileList || []);
      if (!files.length) throw new Error("未选择任何文件");

      const relPaths = files.map((f) => normPath(f.webkitRelativePath || f.name));
      const firstSeg = relPaths[0].split("/")[0];
      const hasSharedRoot =
        relPaths.every((p) => p.includes("/") && p.split("/")[0] === firstSeg);

      const fileMap = new Map();
      for (let i = 0; i < files.length; i++) {
        const rel = hasSharedRoot ? relPaths[i].slice(firstSeg.length + 1) : relPaths[i];
        fileMap.set(rel, async () => files[i]);
      }
      return this.loadFromLoaderMap(fileMap, hasSharedRoot ? firstSeg : "LocalLive2D", opts);
    }

    async loadFromDirectoryHandle(dirHandle, opts = {}) {
      if (this._destroyed) throw new Error("Live2DPetController 已销毁");
      if (!dirHandle || dirHandle.kind !== "directory") {
        throw new Error("无效的本地模型目录句柄");
      }

      const permOpts = { mode: "read" };
      if (typeof dirHandle.queryPermission === "function") {
        let perm = await dirHandle.queryPermission(permOpts);
        if (perm !== "granted" && typeof dirHandle.requestPermission === "function") {
          perm = await dirHandle.requestPermission(permOpts);
        }
        if (perm !== "granted") {
          throw new Error("未获得本地目录读取权限，请重新授权");
        }
      }

      const dirName = dirHandle.name || "LocalLive2D";
      this._reportProgress(`正在扫描目录 ${dirName}…`);

      const fileMap = new Map();
      const walk = async (handle, prefix) => {
        if (typeof handle.values === "function") {
          for await (const entry of handle.values()) {
            if (entry.kind === "file") {
              const rel = normPath(prefix + entry.name);
              fileMap.set(rel, () => entry.getFile());
            } else if (entry.kind === "directory") {
              await walk(entry, prefix + entry.name + "/");
            }
          }
        } else if (typeof handle.entries === "function") {
          for await (const [entryName, entry] of handle.entries()) {
            if (entry.kind === "file") {
              const rel = normPath(prefix + entryName);
              fileMap.set(rel, () => entry.getFile());
            } else if (entry.kind === "directory") {
              await walk(entry, prefix + entryName + "/");
            }
          }
        } else {
          throw new Error("当前浏览器不支持目录句柄遍历");
        }
      };

      await walk(dirHandle, "");
      if (!fileMap.size) {
        throw new Error("所选文件夹为空，未找到 Live2D 模型文件");
      }
      return this.loadFromLoaderMap(fileMap, dirName, opts);
    }

    async loadFromManifest(manifest, baseOrigin, opts = {}) {
      const fileMap = new Map();
      const base = (baseOrigin || "").replace(/\/+$/, "") + manifest.base_url;
      for (const item of manifest.files || []) {
        const rel = normPath(item.path);
        const encoded = rel
          .split("/")
          .map((seg) => encodeURIComponent(seg))
          .join("/");
        fileMap.set(rel, async () => {
          const resp = await fetch(base + encoded, { redirect: 'error', credentials: 'omit' });
          if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${rel}`);
          return resp.blob();
        });
      }
      return this.loadFromLoaderMap(fileMap, manifest.name || "Live2D", opts);
    }

    async loadFromLoaderMap(fileMap, modelLabel, opts = {}) {
      if (this._destroyed || !this.app) {
        throw new Error("Live2DPetController 已销毁");
      }
      const loadToken = ++this._loadToken;
      const maxTextureSize = opts.maxTextureSize ?? 2048;
      this._cleanupModel();
      this._reportProgress(`正在解析 ${modelLabel} 模型结构…`);

      let modelJsonKey = null;
      for (const k of fileMap.keys()) {
        if (k.toLowerCase().endsWith(".model3.json")) {
          modelJsonKey = k;
          break;
        }
      }
      if (!modelJsonKey) {
        throw new Error("文件夹中未找到 .model3.json 文件");
      }

      const modelDirPrefix = modelJsonKey.includes("/")
        ? modelJsonKey.slice(0, modelJsonKey.lastIndexOf("/") + 1)
        : "";

      const getBlobByRel = async (rel) => {
        const cleaned = normPath(rel);
        const candidates = [modelDirPrefix + cleaned, cleaned];
        for (const c of candidates) {
          if (fileMap.has(c)) return fileMap.get(c)();
          for (const [k, getter] of fileMap.entries()) {
            if (k.toLowerCase() === c.toLowerCase()) return getter();
          }
        }
        return null;
      };

      const modelJsonBlob = await fileMap.get(modelJsonKey)();
      const modelJson = JSON.parse(await modelJsonBlob.text());
      const refs = modelJson.FileReferences || {};

      const mocRel = normPath(refs.Moc);
      const mocBlob = await getBlobByRel(mocRel);
      if (!mocBlob) throw new Error(`缺少 Moc 文件: ${mocRel}`);
      const mocHead = new Uint8Array(await mocBlob.slice(0, 8).arrayBuffer());
      const mocVer = mocHead[4];
      const coreMax =
        global.Live2DCubismCore &&
        global.Live2DCubismCore.Version &&
        global.Live2DCubismCore.Version.csmGetLatestMocVersion
          ? global.Live2DCubismCore.Version.csmGetLatestMocVersion()
          : 0;
      if (coreMax && mocVer > coreMax) {
        throw new Error(`模型为 MOC3 v${mocVer}，当前 Cubism Core 仅支持到 v${coreMax}`);
      }

      const urlMap = new Map();
      const registerBlob = (relPath, blob) => {
        const u = URL.createObjectURL(blob);
        this.blobUrls.push(u);
        const key = normPath(relPath);
        urlMap.set(key, u);
        urlMap.set(key.toLowerCase(), u);
        urlMap.set(safeDecodeURIComponent(key).toLowerCase(), u);
        return u;
      };

      registerBlob(mocRel, mocBlob);

      for (const field of ["Physics", "Pose", "DisplayInfo"]) {
        if (refs[field]) {
          const b = await getBlobByRel(refs[field]);
          if (b) registerBlob(refs[field], b);
        }
      }

      // Preserve metadata from motions already listed in model3.json (e.g. FadeInTime/FadeOutTime)
      const existingMotions = refs.Motions || {};
      const existingMotionMetaByRel = new Map();
      let originalIdleRelLower = null;
      for (const [groupName, group] of Object.entries(existingMotions)) {
        for (const item of group || []) {
          if (item && item.File) {
            const cleaned = normPath(item.File);
            const lower = cleaned.toLowerCase();
            if (!existingMotionMetaByRel.has(lower)) {
              existingMotionMetaByRel.set(lower, item);
            }
            if (groupName.toLowerCase() === "idle" && !originalIdleRelLower) {
              originalIdleRelLower = lower;
            }
            const b = await getBlobByRel(cleaned);
            if (b) registerBlob(cleaned, b);
          }
        }
      }

      // Auto-discover ALL *.motion3.json files in the folder (including unreferenced ones like optional motions)
      this._reportProgress("正在扫描全部动作 (.motion3.json)…");
      const discoveredMotions = [];
      const seenMotionStems = new Set();
      const seenMotionRels = new Set();
      for (const [k, getter] of fileMap.entries()) {
        if (!k.toLowerCase().endsWith(".motion3.json")) continue;
        const rel = modelDirPrefix && k.startsWith(modelDirPrefix)
          ? k.slice(modelDirPrefix.length)
          : k;
        const relNorm = normPath(rel);
        const relLower = relNorm.toLowerCase();
        if (seenMotionRels.has(relLower)) continue;
        seenMotionRels.add(relLower);

        const rawStem = relNorm.split("/").pop().replace(/\.motion3\.json$/i, "");
        let stem = rawStem;
        let dupIdx = 2;
        while (seenMotionStems.has(stem.toLowerCase())) {
          stem = `${rawStem}_${dupIdx++}`;
        }
        seenMotionStems.add(stem.toLowerCase());

        try {
          if (!urlMap.has(relLower)) {
            const blob = await getter();
            registerBlob(relNorm, blob);
          }
          const origMeta = existingMotionMetaByRel.get(relLower);
          discoveredMotions.push({
            name: stem,
            rel: relNorm,
            relLower,
            def: Object.assign({}, origMeta || {}, { File: relNorm }),
          });
        } catch (err) {
          console.warn("Skip invalid motion3:", relNorm, err);
        }
      }

      // Pick default Idle motion (prefer model3.json Idle entry, then "idle" stem, then first discovered)
      let defaultIdleEntry = null;
      if (originalIdleRelLower) {
        defaultIdleEntry =
          discoveredMotions.find((m) => m.relLower === originalIdleRelLower) || null;
      }
      if (!defaultIdleEntry) {
        defaultIdleEntry =
          discoveredMotions.find((m) => m.name.toLowerCase() === "idle") ||
          discoveredMotions.find((m) => m.name.toLowerCase().includes("idle")) ||
          discoveredMotions[0] ||
          null;
      }

      discoveredMotions.sort((a, b) => {
        if (defaultIdleEntry && a === defaultIdleEntry) return -1;
        if (defaultIdleEntry && b === defaultIdleEntry) return 1;
        return a.name.localeCompare(b.name, "zh-CN");
      });

      this._reportProgress("正在扫描全部表情 (.exp3.json)…");
      for (const [k, getter] of fileMap.entries()) {
        if (!k.toLowerCase().endsWith(".exp3.json")) continue;
        const rel = modelDirPrefix && k.startsWith(modelDirPrefix)
          ? k.slice(modelDirPrefix.length)
          : k;
        const stem = rel.split("/").pop().replace(/\.exp3\.json$/i, "");
        try {
          const blob = await getter();
          const expJson = JSON.parse(await blob.text());
          const params = Array.isArray(expJson.Parameters) ? expJson.Parameters : [];
          const isAcc = isAccessoryName(stem);
          this.expressionDefs.set(stem, {
            name: stem,
            parameters: params,
            isAccessory: isAcc,
            fadeIn: expJson.FadeInTime ?? 0.25,
          });
          if (isAcc) {
            this.accessoryNames.push(stem);
            for (const p of params) this.managedAccParamIds.add(p.Id);
          } else {
            this.moodNames.push(stem);
            for (const p of params) this.managedMoodParamIds.add(p.Id);
          }
          registerBlob(rel, blob);
        } catch (err) {
          console.warn("Skip invalid exp3:", rel, err);
        }
      }
      this.moodNames.sort((a, b) => a.localeCompare(b, "zh-CN"));
      this.accessoryNames.sort((a, b) => a.localeCompare(b, "zh-CN"));

      const texList = Array.isArray(refs.Textures) ? refs.Textures : [];
      let downscaledCount = 0;
      for (let i = 0; i < texList.length; i++) {
        if (this._destroyed || loadToken !== this._loadToken) {
          throw new Error("模型加载已取消");
        }
        const tRel = normPath(texList[i]);
        this._reportProgress(
          `加载贴图 (${i + 1}/${texList.length}): ${tRel.split("/").pop()}…`
        );
        const rawBlob = await getBlobByRel(tRel);
        if (!rawBlob) throw new Error(`缺少贴图: ${tRel}`);
        const res = await downscaleImageBlob(rawBlob, maxTextureSize);
        if (res.resized) {
          downscaledCount++;
          this._reportProgress(
            `贴图降采样 (${i + 1}/${texList.length}): ${tRel.split("/").pop()} ${res.origW}→${res.newW}`
          );
        }
        registerBlob(tRel, res.blob);
      }

      const patchedJson = JSON.parse(JSON.stringify(modelJson));
      patchedJson.url = "https://local-live2d.invalid/" + modelJsonKey;
      patchedJson.FileReferences = patchedJson.FileReferences || {};
      patchedJson.FileReferences.Expressions = [];

      // Register auto-discovered motions cleanly: keep "Idle" with default idle first,
      // and register every discovered motion stem in its own Custom_<stem> group
      const patchedMotions = {};
      for (const [groupName, list] of Object.entries(existingMotions)) {
        if (groupName === "Idle" || groupName.startsWith("Custom_")) continue;
        patchedMotions[groupName] = list;
      }
      if (defaultIdleEntry) {
        patchedMotions.Idle = [defaultIdleEntry.def];
        this.activeIdleMotion = defaultIdleEntry.name;
      } else if (existingMotions.Idle) {
        patchedMotions.Idle = existingMotions.Idle;
      }
      for (const m of discoveredMotions) {
        const customGroup = "Custom_" + m.name;
        patchedMotions[customGroup] = [m.def];
        this.motionNames.push(m.name);
        this.motionGroupMap.set(m.name, m === defaultIdleEntry ? "Idle" : customGroup);
      }
      patchedJson.FileReferences.Motions = patchedMotions;

      const settings = new global.PIXI.live2d.Cubism4ModelSettings(patchedJson);
      settings.resolveURL = (p) => {
        if (this.blobUrls.includes(p)) return p;
        const clean = normPath(p);
        const local = (
          urlMap.get(clean) ||
          urlMap.get(clean.toLowerCase()) ||
          urlMap.get(safeDecodeURIComponent(clean).toLowerCase())
        );
        if (!local) throw new Error("模型目录缺少本地资源：" + clean);
        return local;
      };

      this._reportProgress("正在初始化 Cubism 5 渲染器与多遮罩缓冲…");
      const model = await global.PIXI.live2d.Live2DModel.from(settings, {
        autoInteract: false,
      });

      if (this._destroyed || loadToken !== this._loadToken || !this.app) {
        try {
          model.destroy({ children: true, texture: true, baseTexture: true });
        } catch (_) {}
        if (this._destroyed) this._cleanupModel();
        throw new Error("模型加载已取消");
      }

      const coreModel = model.internalModel.coreModel;
      const renderer = model.internalModel.renderer;

      // Record moc3 default parameter values so toggling moods/accessories OFF cleanly restores defaults
      const rawMocModel = coreModel.getModel ? coreModel.getModel() : coreModel._model;
      if (rawMocModel && rawMocModel.parameters) {
        const ps = rawMocModel.parameters;
        for (let i = 0; i < ps.count; i++) {
          this.defaultParamValues.set(ps.ids[i], ps.defaultValues[i]);
        }
      }

      // CRITICAL FIX for high-detail VTS Cubism 4/5 models (e.g. Live2D has 69 unique masks > 36 limit!):
      // Re-initialize WebGL renderer with enough mask render-texture buffers (each extra buffer holds 32 masks)
      // BEFORE adding model to stage (before renderer.startUp(gl) runs).
      const maskCount = countUniqueMaskCombinations(coreModel);
      const neededBuffers = maskCount <= 36 ? 1 : Math.ceil(maskCount / 32);
      if (renderer && coreModel.isUsingMasking && coreModel.isUsingMasking()) {
        if (neededBuffers > 1) {
          if (renderer._clippingManager && renderer._clippingManager.release) {
            renderer._clippingManager.release();
          }
          renderer.initialize(coreModel, neededBuffers);
          renderer.setIsPremultipliedAlpha(true);
        }
        // Use 512px mask buffers for crisp pupil & inverted-mask bow edges
        if (renderer.setClippingMaskBufferSize) {
          renderer.setClippingMaskBufferSize(512);
        }
      }

      this.model = model;
      model.anchor.set(0.5, 0.5);
      this.app.stage.addChild(model);

      // Fit full model (halo top through shoes/heel bows) cleanly inside the dock canvas
      const boundsW = model.width || 1000;
      const boundsH = model.height || 1000;
      this._modelOrigW = boundsW;
      this._modelOrigH = boundsH;
      const viewW = this.app.renderer.width / this.app.renderer.resolution;
      const viewH = this.app.renderer.height / this.app.renderer.resolution;
      this.baseScale = Math.min(viewW / boundsW, viewH / boundsH) * 0.96;
      this.userScale = 1.02;
      this.userOffsetX = 0;
      this.userOffsetY = 8;
      this.applyTransform();

      // NOTE: Do NOT auto-activate accessory .exp3.json files (like 光环 / 翅膀)!
      // In VTube Studio models (including multi-mask models), halo & wings are VISIBLE by default (0)
      // and their .exp3.json hotkeys set the parameter to 1 to HIDE them!

      this._lastFrameTime = performance.now();
      model.internalModel.on("beforeModelUpdate", () => {
        this._applyCustomParameters(coreModel);
      });

      // Start Idle motion loop (drives dynamic rotating halo in multi-mask models!)
      try {
        if (model.internalModel.motionManager && patchedMotions.Idle && patchedMotions.Idle.length) {
          model.internalModel.motionManager.groups.idle = "Idle";
          model.internalModel.motionManager.startRandomMotion("Idle");
        }
      } catch (_) {}

      const info = {
        name: modelLabel,
        modelKey: JSON.stringify([modelLabel, modelJsonKey, mocBlob.size]),
        mocVersion: mocVer,
        textures: texList.length,
        downscaledCount,
        maxTextureSize,
        maskCount,
        maskBuffers: neededBuffers,
        moods: [...this.moodNames],
        accessories: [...this.accessoryNames],
        activeAccessories: Array.from(this.activeAccessories),
        motions: [...this.motionNames],
        activeIdleMotion: this.activeIdleMotion,
      };
      this._reportProgress("");
      if (this.callbacks.onModelLoaded) this.callbacks.onModelLoaded(info);
      return info;
    }

    _isAngryOrPoutMoodActive() {
      if (!this.activeMood) return false;
      const low = this.activeMood.toLowerCase();
      const poutKws = EMOTION_KEYWORDS.pout || [];
      return poutKws.some((kw) => low.includes(kw.toLowerCase()));
    }

    _applyCustomParameters(coreModel) {
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - this._lastFrameTime) / 1000));
      this._lastFrameTime = now;

      // 1. Reset inactive accessory params to their moc3 default values, then apply active toggles
      const activeAccMap = new Map();
      for (const accName of this.activeAccessories) {
        const def = this.expressionDefs.get(accName);
        if (!def) continue;
        for (const p of def.parameters) {
          activeAccMap.set(p.Id, p);
        }
      }
      for (const pid of this.managedAccParamIds) {
        try {
          if (activeAccMap.has(pid)) {
            const p = activeAccMap.get(pid);
            if (p.Blend === "Add") {
              const defVal = this.defaultParamValues.get(pid) ?? 0;
              coreModel.setParameterValueById(pid, defVal + p.Value);
            } else {
              coreModel.setParameterValueById(pid, p.Value);
            }
          } else if (this.defaultParamValues.has(pid)) {
            coreModel.setParameterValueById(pid, this.defaultParamValues.get(pid));
          }
        } catch (_) {}
      }

      // 2. Apply active facial mood expression smoothly (resetting previous mood-only params when cleared)
      const activeMoodParamIds = new Set();
      if (this.activeMood && this.expressionDefs.has(this.activeMood)) {
        this.moodBlend = Math.min(1, this.moodBlend + 0.14);
        const def = this.expressionDefs.get(this.activeMood);
        for (const p of def.parameters) {
          activeMoodParamIds.add(p.Id);
          // Skip ParamMouthOpenY while speaking so audio LipSync owns the mouth!
          if (this.isSpeaking && p.Id === "ParamMouthOpenY") continue;
          try {
            if (p.Blend === "Add") {
              const cur = coreModel.getParameterValueById(p.Id);
              coreModel.setParameterValueById(p.Id, cur + p.Value * this.moodBlend);
            } else if (p.Blend === "Multiply") {
              const cur = coreModel.getParameterValueById(p.Id);
              coreModel.setParameterValueById(
                p.Id,
                cur * (1 + (p.Value - 1) * this.moodBlend)
              );
            } else {
              const cur = coreModel.getParameterValueById(p.Id);
              coreModel.setParameterValueById(
                p.Id,
                cur + (p.Value - cur) * this.moodBlend
              );
            }
          } catch (_) {}
        }
      }

      // Gently restore mood-only params that aren't driven by eyeBlink/mouth/current mood/active accessory
      const liveDriven = new Set(["ParamEyeLOpen", "ParamEyeROpen", "ParamMouthOpenY"]);
      for (const pid of this.managedMoodParamIds) {
        if (activeMoodParamIds.has(pid) || activeAccMap.has(pid) || liveDriven.has(pid)) continue;
        if (this.defaultParamValues.has(pid)) {
          try {
            const defVal = this.defaultParamValues.get(pid);
            const cur = coreModel.getParameterValueById(pid);
            if (Math.abs(cur - defVal) > 0.002) {
              coreModel.setParameterValueById(pid, cur + (defVal - cur) * 0.18);
            }
          } catch (_) {}
        }
      }

      // 3. Real-time Web Audio LipSync (always wins ParamMouthOpenY while speaking!)
      //    + subtle natural speech head bob & vowel ParamMouthForm liveliness
      let targetLip = 0;
      if (this.isSpeaking && this.analyser && this.timeData) {
        this.analyser.getByteTimeDomainData(this.timeData);
        let sumSq = 0;
        for (let i = 0; i < this.timeData.length; i++) {
          const v = (this.timeData[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / this.timeData.length);
        targetLip = Math.min(1.0, Math.max(0.0, (rms - 0.015) * this.lipGain * 2.1));
        this.lipSmooth = this.lipSmooth * 0.45 + targetLip * 0.55;
        try {
          coreModel.setParameterValueById("ParamMouthOpenY", this.lipSmooth);
        } catch (_) {}

        const targetEnergy = 0.28 + 0.72 * Math.min(1, this.lipSmooth * 1.15);
        this._speechEnergy += (targetEnergy - this._speechEnergy) * Math.min(1, dt * 8);
        this._speechPhase += dt * (2.6 + this.lipSmooth * 1.6);
      } else {
        if (this.lipSmooth > 0.005) {
          this.lipSmooth *= 0.72;
          try {
            coreModel.setParameterValueById("ParamMouthOpenY", this.lipSmooth);
          } catch (_) {}
        } else {
          this.lipSmooth = 0;
        }
        if (this._speechEnergy > 0.004) {
          this._speechEnergy *= Math.pow(0.08, dt);
        } else {
          this._speechEnergy = 0;
        }
      }

      // Apply subtle speech head/body bob (<= ±3.5° so it blends smoothly with mouse gaze)
      if (this._speechEnergy > 0.004) {
        const bobZ = Math.sin(this._speechPhase) * 3.2 * this._speechEnergy;
        const bobY = Math.sin(this._speechPhase * 1.73 + 0.8) * 2.4 * this._speechEnergy;
        const bobBodyZ = bobZ * 0.32;
        try {
          const curZ = coreModel.getParameterValueById("ParamAngleZ");
          coreModel.setParameterValueById("ParamAngleZ", Math.max(-30, Math.min(30, curZ + bobZ)));
        } catch (_) {}
        try {
          const curY = coreModel.getParameterValueById("ParamAngleY");
          coreModel.setParameterValueById("ParamAngleY", Math.max(-30, Math.min(30, curY + bobY)));
        } catch (_) {}
        try {
          const curBZ = coreModel.getParameterValueById("ParamBodyAngleZ");
          coreModel.setParameterValueById("ParamBodyAngleZ", Math.max(-10, Math.min(10, curBZ + bobBodyZ)));
        } catch (_) {}

        // Subtle vowel ParamMouthForm liveliness when no angry/pout mood is active
        if (this.isSpeaking && !this._isAngryOrPoutMoodActive()) {
          try {
            const curForm = coreModel.getParameterValueById("ParamMouthForm");
            const vowelDelta =
              (Math.sin(this._speechPhase * 2.35) * 0.12 + this.lipSmooth * 0.14) *
              this._speechEnergy;
            coreModel.setParameterValueById(
              "ParamMouthForm",
              Math.max(-1, Math.min(1, curForm + vowelDelta))
            );
          } catch (_) {}
        }
      }

      // 4. Transient typing key pulse (~180ms smooth envelope, cleanly restores defaults after)
      if (this._typingPulse) {
        if (now >= this._typingPulse.endTime) {
          this._typingPulse = null;
        } else {
          const dur = Math.max(1, this._typingPulse.endTime - this._typingPulse.startTime);
          const progress = Math.max(0, Math.min(1, (now - this._typingPulse.startTime) / dur));
          const env = Math.sin(progress * Math.PI);
          const pulseExp = this._typingPulse.expName;
          if (
            pulseExp &&
            this.expressionDefs.has(pulseExp) &&
            !this.activeAccessories.has(pulseExp)
          ) {
            const def = this.expressionDefs.get(pulseExp);
            for (const p of def.parameters) {
              try {
                const defVal = this.defaultParamValues.get(p.Id) ?? 0;
                if (p.Blend === "Add") {
                  coreModel.setParameterValueById(p.Id, defVal + p.Value * env);
                } else if (p.Blend === "Multiply") {
                  coreModel.setParameterValueById(p.Id, defVal * (1 + (p.Value - 1) * env));
                } else {
                  coreModel.setParameterValueById(p.Id, defVal + (p.Value - defVal) * env);
                }
              } catch (_) {}
            }
          }

          // Subtle attentive micro-nod (so typing feels responsive even without gamepad accessory visible)
          const nodScale = this.isSpeaking ? 0.35 : 1.0;
          try {
            const curY = coreModel.getParameterValueById("ParamAngleY");
            coreModel.setParameterValueById(
              "ParamAngleY",
              Math.max(-30, Math.min(30, curY - 1.8 * env * nodScale))
            );
          } catch (_) {}
          try {
            const curZ = coreModel.getParameterValueById("ParamAngleZ");
            coreModel.setParameterValueById(
              "ParamAngleZ",
              Math.max(
                -30,
                Math.min(30, curZ + 1.1 * this._typingPulse.nodSign * env * nodScale)
              )
            );
          } catch (_) {}
        }
      }

      if (this.callbacks.onLipLevel) {
        this.callbacks.onLipLevel(this.lipSmooth);
      }
    }

    applyTransform() {
      if (this._destroyed || !this.model || !this.app || !this.app.renderer) return;
      const viewW = this.app.renderer.width / this.app.renderer.resolution;
      const viewH = this.app.renderer.height / this.app.renderer.resolution;
      this.model.scale.set(this.baseScale * this.userScale);
      this.model.position.set(viewW * 0.5 + this.userOffsetX, viewH * 0.5 + this.userOffsetY);
    }

    resize() {
      if (this._destroyed || !this.app || !this.app.renderer) return;
      if (typeof this.app.resize === "function") {
        this.app.resize();
      }
      if (this.model && this._modelOrigW && this._modelOrigH) {
        const viewW = this.app.renderer.width / this.app.renderer.resolution;
        const viewH = this.app.renderer.height / this.app.renderer.resolution;
        if (viewW > 0 && viewH > 0) {
          this.baseScale = Math.min(viewW / this._modelOrigW, viewH / this._modelOrigH) * 0.96;
        }
      }
      this.applyTransform();
    }

    setViewTransform(scale, offsetY) {
      if (scale !== undefined) this.userScale = scale;
      if (offsetY !== undefined) this.userOffsetY = offsetY;
      this.applyTransform();
    }

    resetView() {
      this.userScale = 1.02;
      this.userOffsetX = 0;
      this.userOffsetY = 8;
      this.applyTransform();
    }

    _resolveMotion(motionName) {
      if (!motionName || !this.motionNames.length) return null;
      if (this.motionGroupMap.has(motionName)) {
        return { name: motionName, group: this.motionGroupMap.get(motionName) };
      }
      const targetLower = String(motionName).toLowerCase();
      for (const name of this.motionNames) {
        if (name.toLowerCase() === targetLower) {
          return { name, group: this.motionGroupMap.get(name) };
        }
      }
      return null;
    }

    playMotion(motionName) {
      if (
        this._destroyed ||
        !this.model ||
        !this.model.internalModel ||
        !this.model.internalModel.motionManager
      ) {
        return false;
      }
      const resolved = this._resolveMotion(motionName);
      if (!resolved) return false;

      const mm = this.model.internalModel.motionManager;
      try {
        // MotionPriority.FORCE = 3 plays one-shot motion over current idle and returns to mm.groups.idle on completion
        if (
          mm.state &&
          (mm.state.currentGroup === resolved.group || mm.state.reservedGroup === resolved.group)
        ) {
          mm.stopAllMotions();
        }
        const p = mm.startMotion(resolved.group, 0, 3);
        if (p && typeof p.catch === "function") {
          p.catch((err) => console.warn("[Live2DPet] playMotion failed:", resolved.name, err));
        }
        if (this.callbacks.onMotionPlay) {
          this.callbacks.onMotionPlay(resolved.name);
        }
        return true;
      } catch (err) {
        console.warn("[Live2DPet] playMotion error:", err);
        return false;
      }
    }

    setIdleMotion(motionName) {
      if (
        this._destroyed ||
        !this.model ||
        !this.model.internalModel ||
        !this.model.internalModel.motionManager
      ) {
        return false;
      }
      const resolved = this._resolveMotion(motionName);
      if (!resolved) return false;

      const mm = this.model.internalModel.motionManager;
      try {
        this.activeIdleMotion = resolved.name;
        mm.groups.idle = resolved.group;
        // Immediately switch to the selected idle motion unless it is already playing
        if (!mm.state || mm.state.currentGroup !== resolved.group) {
          const p = mm.startMotion(resolved.group, 0, 3);
          if (p && typeof p.catch === "function") {
            p.catch((err) =>
              console.warn("[Live2DPet] setIdleMotion failed:", resolved.name, err)
            );
          }
        }
        if (this.callbacks.onIdleMotionChange) {
          this.callbacks.onIdleMotionChange(this.activeIdleMotion);
        }
        return true;
      } catch (err) {
        console.warn("[Live2DPet] setIdleMotion error:", err);
        return false;
      }
    }

    pulseTypingKey(key) {
      if (this._destroyed || !this.model) return;
      const findKeyExp = (target) => {
        if (this.expressionDefs.has(target)) return target;
        const low = target.toLowerCase();
        for (const k of this.expressionDefs.keys()) {
          if (k.toLowerCase() === low) return k;
        }
        return null;
      };

      const normalized = typeof key === "string" ? key.trim().toLowerCase() : "";
      let desired = null;
      if (normalized === "w" || normalized === "arrowup" || normalized === "w键") {
        desired = "w键";
      } else if (normalized === "a" || normalized === "arrowleft" || normalized === "a键") {
        desired = "a键";
      } else if (normalized === "s" || normalized === "arrowdown" || normalized === "s键") {
        desired = "s键";
      } else if (normalized === "d" || normalized === "arrowright" || normalized === "d键") {
        desired = "d键";
      }

      let expName = desired ? findKeyExp(desired) : null;
      if (!expName) {
        const available = ["w键", "a键", "s键", "d键"].map(findKeyExp).filter(Boolean);
        if (available.length) {
          const seed = normalized.length
            ? normalized.charCodeAt(0) + this._typingPulseCount
            : this._typingPulseCount;
          expName = available[Math.abs(seed) % available.length];
        }
      }

      const now = performance.now();
      this._typingPulseCount++;
      this._typingPulse = {
        expName,
        startTime: now,
        endTime: now + 180,
        nodSign: this._typingPulseCount % 2 === 0 ? 1 : -1,
      };
    }

    setMood(name) {
      if (!name || !this.expressionDefs.has(name)) {
        this.activeMood = null;
        this.moodBlend = 0;
      } else {
        this.activeMood = name;
        this.moodBlend = 0.05;
      }
      if (this.callbacks.onMoodChange) this.callbacks.onMoodChange(this.activeMood);
    }

    setEmotion(emotionTag) {
      const kws = EMOTION_KEYWORDS[emotionTag] || EMOTION_KEYWORDS.happy;
      for (const kw of kws) {
        const hit = this.moodNames.find((n) => n.toLowerCase().includes(kw.toLowerCase()));
        if (hit) {
          this.setMood(hit);
          return hit;
        }
      }
      return null;
    }

    toggleAccessory(name) {
      if (!this.expressionDefs.has(name)) return false;
      if (this.activeAccessories.has(name)) {
        this.activeAccessories.delete(name);
      } else {
        this.activeAccessories.add(name);
      }
      if (this.callbacks.onAccessoriesChange) {
        this.callbacks.onAccessoriesChange(Array.from(this.activeAccessories));
      }
      return this.activeAccessories.has(name);
    }

    async playAudioBlob(blob, emotionTag) {
      if (this._destroyed) return;
      this.stopAudio();
      const playback = this._playback;
      if (emotionTag) this.setEmotion(emotionTag);

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!this.audioCtx) {
        this.audioCtx = new AudioCtx();
      }
      if (this.audioCtx.state === "suspended") {
        await this.audioCtx.resume();
      }

      const arrayBuf = await blob.arrayBuffer();
      if (this._destroyed || !this.audioCtx || playback !== this._playback) return;
      const audioBuf = await this.audioCtx.decodeAudioData(arrayBuf.slice(0));
      if (this._destroyed || !this.audioCtx || playback !== this._playback) return;

      const source = this.audioCtx.createBufferSource();
      source.buffer = audioBuf;

      const analyser = this.audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.35;

      source.connect(analyser);
      analyser.connect(this.audioCtx.destination);

      this.analyser = analyser;
      this.timeData = new Uint8Array(analyser.fftSize);
      this.currentSource = source;
      this.isSpeaking = true;

      return new Promise((resolve) => {
        source.onended = () => {
          if (this.currentSource === source) {
            this.isSpeaking = false;
            this.currentSource = null;
            if (!this._destroyed && this.callbacks.onSpeechEnd) this.callbacks.onSpeechEnd();
          }
          resolve();
        };
        source.start(0);
      });
    }

    stopAudio() {
      this._playback = {};
      if (this.currentSource) {
        try {
          this.currentSource.stop();
        } catch (_) {}
        this.currentSource = null;
      }
      this.isSpeaking = false;
      this.lipSmooth = 0;
      this._speechEnergy = 0;
      if (!this._destroyed && this.callbacks.onLipLevel) this.callbacks.onLipLevel(0);
    }

    destroy() {
      if (this._destroyed) return;
      this._destroyed = true;
      this._loadToken++;

      // 1. Remove window & canvas event listeners
      if (this._onPointerMove) {
        window.removeEventListener("pointermove", this._onPointerMove);
        this._onPointerMove = null;
      }
      if (this._onPointerUp) {
        window.removeEventListener("pointerup", this._onPointerUp);
        this._onPointerUp = null;
      }
      if (this.canvasEl) {
        if (this._onPointerDown) {
          this.canvasEl.removeEventListener("pointerdown", this._onPointerDown);
          this._onPointerDown = null;
        }
        if (this._onWheel) {
          this.canvasEl.removeEventListener("wheel", this._onWheel);
          this._onWheel = null;
        }
      }

      // 2. Clean up Live2D model, audio playback & blob URLs
      this._cleanupModel();

      // 3. Close AudioContext
      if (this.audioCtx) {
        const ctx = this.audioCtx;
        this.audioCtx = null;
        this.analyser = null;
        this.timeData = null;
        try {
          if (ctx.state !== "closed" && typeof ctx.close === "function") {
            const p = ctx.close();
            if (p && typeof p.catch === "function") p.catch(() => {});
          }
        } catch (_) {}
      }

      // 4. Destroy PIXI Application cleanly (releases WebGL context & stops ticker without removing canvas DOM node)
      if (this.app) {
        const app = this.app;
        this.app = null;
        try {
          app.destroy(false, { children: true, texture: true, baseTexture: true });
        } catch (err) {
          console.warn("[Live2DPet] destroy app error:", err);
        }
      }

      this.callbacks = {};
    }
  }

  global.Live2DPetStorage = Live2DPetStorage;
  global.Live2DPetController = Live2DPetController;
})(window);
