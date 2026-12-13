/**
 * GlobeService - Lazy-loads Three.js and renders an animated grayscale globe
 * Centered on a target country (Japan, USA, France, India, China, Canada) inside a given container.
 * - Creates one renderer per container
 * - Reuses instance when updating location
 * - Cleans up on destroy(container)
 *
 * Public API:
 *   const svc = new GlobeService();
 *   await svc.createOrUpdate(containerEl, 'Japan'); // or 'USA', 'France', 'India', 'China', 'Canada', or a string that includes it
 *   svc.destroy(containerEl);
 */
class GlobeService {
  constructor() {
    this._threePromise = null;
    this.instances = new Map();
    this.textureUrl = '/earth_atmos_2048.webp';
    // Preloading state
    this.preloadContainer = null;
    this.isPreloaded = false;
    this.preloadLocation = null;
  }

  // Shared loader: one Three.js graph and one earth JPEG for explorer + modal.
  _loadThree() {
    if (window.threeLoader) {
      return window.threeLoader.loadThree();
    }
    if (window.THREE) return Promise.resolve(window.THREE);
    if (this._threePromise) return this._threePromise;
    this._threePromise = import('three').then(mod => {
      window.THREE = mod;
      return mod;
    });
    return this._threePromise;
  }

  // Parse a free-form location string and return a supported country key or null
  _parseCountry(location) {
    if (!location || typeof location !== 'string') return null;
    const s = location.toLowerCase();

    // Normalize common USA variants
    const usaPatterns = [
      /\bunited states\b/,
      /\busa\b/,
      /\bu\.s\.a\.?\b/,
      /\bu\.s\.\b/,
      /\bus\b/
    ];
    if (usaPatterns.some((re) => re.test(s))) return 'usa';

    if (s.includes('japan')) return 'japan';
    if (s.includes('france')) return 'france';
    if (s.includes('india')) return 'india';
    if (s.includes('china')) return 'china';
    if (s.includes('canada')) return 'canada';

    // If the string is exactly one of our names
    if (['usa', 'japan', 'france', 'india', 'china', 'canada'].includes(s.trim())) return s.trim();

    return null;
  }

  // Country center coordinates (approx)
  _countryLatLng(countryKey) {
    switch (countryKey) {
      case 'japan':
        return { lat: 36.2048, lon: 138.2529 };
      case 'usa':
        return { lat: 39.8283, lon: -98.5795 };
      case 'france':
        return { lat: 46.2276, lon: 2.2137 };
      case 'india':
        return { lat: 20.5937, lon: 78.9629 };
      case 'china':
        return { lat: 35.8617, lon: 104.1954};
      case 'canada':
        return { lat: 56.130366, lon: -106.346771 };
      default:
        return null;
    }
  }

  // Bring this lat/lon to the camera. The mesh is already yawed -90° so
  // the texture seam matches the data; pitch lifts that latitude to center.
  _rotationForLatLng(lat, lon, THREE) {
    return {
      x: THREE.MathUtils.degToRad(lat),
      y: -THREE.MathUtils.degToRad(lon)
    };
  }

  _shortestYaw(from, to) {
    return Math.atan2(Math.sin(to - from), Math.cos(to - from));
  }

  _resolveCoords(locationOrOptions) {
    if (locationOrOptions && typeof locationOrOptions === 'object' && !Array.isArray(locationOrOptions)) {
      const { latitude, longitude, country, location } = locationOrOptions;
      if (latitude != null && longitude != null && Number.isFinite(latitude) && Number.isFinite(longitude)) {
        return { lat: latitude, lon: longitude };
      }
      const countryKey = this._parseCountry(country || location || '');
      if (countryKey) return this._countryLatLng(countryKey);
      return null;
    }

    const countryKey = this._parseCountry(locationOrOptions);
    if (countryKey) return this._countryLatLng(countryKey);
    return null;
  }

  async createOrUpdate(containerEl, locationOrOptions) {
    try {
      const THREE = await this._loadThree();
      if (!containerEl) return;

      const coords = this._resolveCoords(locationOrOptions);
      if (!coords) {
        this.destroy(containerEl);
        return;
      }

      if (!containerEl.style.height || containerEl.clientHeight === 0) {
        containerEl.style.height = '160px';
      }

      let instance = this.instances.get(containerEl);
      if (!instance) {
        instance = await this._initInstance(containerEl, THREE);
        this.instances.set(containerEl, instance);
      }

      const target = this._rotationForLatLng(coords.lat, coords.lon, THREE);
      instance.targetRotation = target;
      this._updateMarker(instance, coords, THREE);
      this.resume(containerEl);

      containerEl.classList.remove('hidden');
    } catch (err) {
      console.error('GlobeService createOrUpdate error:', err);
      this.destroy(containerEl);
    }
  }

  _pixelRatio() {
    return Math.min(window.devicePixelRatio || 1, 3);
  }

  _bindResize(state, containerEl, fallbackW, fallbackH) {
    if (state.onResize) {
      window.removeEventListener('resize', state.onResize);
    }
    state.onResize = () => {
      if (state.disposed) return;
      const w = containerEl.clientWidth || fallbackW;
      const h = containerEl.clientHeight || fallbackH;
      state.renderer.setPixelRatio(this._pixelRatio());
      state.renderer.setSize(w, h);
      state.camera.aspect = w / h;
      state.camera.updateProjectionMatrix();
    };
    window.addEventListener('resize', state.onResize);
  }

  async _initInstance(containerEl, THREE) {
    const width = containerEl.clientWidth || 160;
    const height = containerEl.clientHeight || 160;

    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    renderer.setPixelRatio(this._pixelRatio());
    renderer.setSize(width, height);
    containerEl.innerHTML = '';
    containerEl.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 1000);
    // Exact distance so a unit sphere fills the circular frame without CSS upscaling.
    camera.position.set(0, 0, 2.605);

    // Lights
    scene.add(new THREE.AmbientLight(0xffffff, 1.1));
    const dirLight = new THREE.DirectionalLight(0xffffff, 0.9);
    dirLight.position.set(3, 2, 4);
    scene.add(dirLight);
    
    // Add a light from the camera direction to brighten the front-facing surface
    const frontLight = new THREE.DirectionalLight(0xffffff, 0.7);
    frontLight.position.set(0, 0, 5); // From camera direction
    scene.add(frontLight);
    
    const hemiLight = new THREE.HemisphereLight(0xffffff, 0x444444, 0.4);
    scene.add(hemiLight);

    // Globe group (we rotate this)
    const group = new THREE.Group();
    scene.add(group);

    const segments = window.threeLoader?.sphereSegments() || 48;
    const geometry = new THREE.SphereGeometry(1, segments, segments);
    let pendingUpgrade = null;
    const applyUpgrade = (fullTexture) => {
      if (!state) {
        pendingUpgrade = fullTexture;
        return;
      }
      if (state.disposed) {
        fullTexture.dispose();
        return;
      }
      const prev = state.texture;
      state.texture = fullTexture;
      state.material.map = fullTexture;
      state.material.needsUpdate = true;
      prev?.dispose();
      if (state.paused) {
        state.renderer.render(state.scene, state.camera);
      }
    };
    let state = null;
    let texture;
    if (window.threeLoader?.loadProgressiveEarthTexture) {
      texture = await window.threeLoader.loadProgressiveEarthTexture(THREE, renderer, applyUpgrade);
    } else if (window.threeLoader) {
      texture = await window.threeLoader.createEarthTexture(THREE, renderer);
    } else {
      texture = await new THREE.TextureLoader().loadAsync(this.textureUrl);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    }
    const material = new THREE.MeshPhongMaterial({
      map: texture,
      shininess: 1,
      color: 0xcccccc,     // Brightens the diffuse color
    });
    const globe = new THREE.Mesh(geometry, material);
    // Pre-rotate globe to align texture seam so 0° longitude faces camera
    globe.rotation.y = -Math.PI / 2;
    group.add(globe);

    const marker = this._createMarker(THREE, renderer);
    if (marker) {
      marker.mesh.visible = false;
      group.add(marker.mesh);
    }

    // State for animation
    state = {
      renderer,
      scene,
      camera,
      group,
      globe,
      geometry,
      material,
      texture,
      marker,
      targetRotation: { x: 0, y: 0 },
      rafId: null,
      onResize: null,
      disposed: false,
      paused: false,
      tick: null
    };
    if (pendingUpgrade) {
      applyUpgrade(pendingUpgrade);
      pendingUpgrade = null;
    }

    this._bindResize(state, containerEl, width, height);

    // Animate
    const animate = () => {
      if (state.disposed || state.paused) {
        state.rafId = null;
        return;
      }

      // Shortest yaw avoids spinning the long way between photos. Pitch
      // still settles on the latitude so the place faces the camera.
      const now = performance.now();
      const dt = state.lastTick == null ? 16.67 : Math.min(48, now - state.lastTick);
      state.lastTick = now;
      const ease = 1 - Math.pow(0.88, dt / 16.67);
      const yaw = this._shortestYaw(state.group.rotation.y, state.targetRotation.y);
      state.group.rotation.y += Math.abs(yaw) < 0.004 ? yaw : yaw * ease;
      const pitch = state.targetRotation.x - state.group.rotation.x;
      state.group.rotation.x += Math.abs(pitch) < 0.004 ? pitch : pitch * ease;

      state.renderer.render(state.scene, state.camera);
      state.rafId = requestAnimationFrame(animate);
    };

    state.tick = animate;
    animate();

    return state;
  }

  _createMarker(THREE, renderer) {
    const canvas = window.GlobeMarkerLayer?.singleMarkerCanvas?.(4);
    if (!canvas) return null;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const geometry = new THREE.PlaneGeometry(0.155, 0.155);
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      toneMapped: false
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = 2;
    return { mesh, geometry, material, texture };
  }

  _updateMarker(state, coords, THREE) {
    if (!state || !coords) return;
    if (!state.marker) {
      state.marker = this._createMarker(THREE, state.renderer);
      if (state.marker) {
        state.group.add(state.marker.mesh);
      }
    }
    if (!state.marker) return;
    const radius = 1.016;
    const pos = window.GlobeGl?.sphere
      ? window.GlobeGl.sphere(coords.lon, coords.lat, radius)
      : [
          Math.sin(THREE.MathUtils.degToRad(coords.lon)) * Math.cos(THREE.MathUtils.degToRad(coords.lat)) * radius,
          Math.sin(THREE.MathUtils.degToRad(coords.lat)) * radius,
          Math.cos(THREE.MathUtils.degToRad(coords.lon)) * Math.cos(THREE.MathUtils.degToRad(coords.lat)) * radius
        ];
    const normal = new THREE.Vector3(pos[0], pos[1], pos[2]).normalize();
    state.marker.mesh.position.set(pos[0], pos[1], pos[2]);
    state.marker.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    state.marker.mesh.visible = true;
  }

  /**
   * Stop the RAF loop without disposing the compiled WebGL context.
   * Hidden preloads keep shaders warm but should not paint at 60fps.
   * @param {HTMLElement} containerEl - Instance container
   */
  pause(containerEl) {
    const state = this.instances.get(containerEl);
    if (!state || state.disposed) {
      return;
    }

    state.paused = true;
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
  }

  /**
   * Resume a paused renderer after transfer or a visible update.
   * @param {HTMLElement} containerEl - Instance container
   */
  resume(containerEl) {
    const state = this.instances.get(containerEl);
    if (!state || state.disposed) {
      return;
    }

    state.paused = false;
    if (!state.rafId && typeof state.tick === 'function') {
      state.tick();
    }
  }

  /**
   * Preload globe in background with specified location
   * @param {HTMLElement} preloadContainer - Hidden container for preloading
   * @param {string} locationString - Location to initialize globe with
   */
  async preloadGlobe(preloadContainer, locationOrOptions) {
    try {
      this.preloadContainer = preloadContainer;
      this.preloadLocation = locationOrOptions;
      
      await this.createOrUpdate(preloadContainer, locationOrOptions);
      this.pause(preloadContainer);

      this.isPreloaded = true;
    } catch (error) {
      console.error('GlobeService: Failed to preload globe:', error);
      this.isPreloaded = false;
    }
  }

  /**
   * Check if globe is preloaded and ready
   * @returns {boolean} Whether globe is preloaded
   */
  isGlobePreloaded() {
    return this.isPreloaded && this.preloadContainer && this.instances.has(this.preloadContainer);
  }

  /**
   * Transfer preloaded globe to target container or create new one
   * @param {HTMLElement} targetContainer - Target container for the globe
   * @param {string} locationString - Location to display
   */
  async transferOrCreate(targetContainer, locationOrOptions) {
    try {
      if (this.instances.has(targetContainer)) {
        await this.createOrUpdate(targetContainer, locationOrOptions);
        return;
      }

      if (this.isGlobePreloaded()) {
        const preloadedInstance = this.instances.get(this.preloadContainer);
        if (preloadedInstance && !preloadedInstance.disposed) {
          targetContainer.innerHTML = '';
          targetContainer.appendChild(preloadedInstance.renderer.domElement);
          
          this.instances.delete(this.preloadContainer);
          this.instances.set(targetContainer, preloadedInstance);
          
          const coords = this._resolveCoords(locationOrOptions);
          if (coords) {
            const THREE = await this._loadThree();
            const target = this._rotationForLatLng(coords.lat, coords.lon, THREE);
            preloadedInstance.targetRotation = target;
            this._updateMarker(preloadedInstance, coords, THREE);
          }
          
          this._bindResize(preloadedInstance, targetContainer, 160, 160);
          
          this.resume(targetContainer);
          targetContainer.classList.remove('hidden');
          
          this.preloadContainer = null;
          this.isPreloaded = false;
          this.preloadLocation = null;
          
          return;
        }
      }

      await this.createOrUpdate(targetContainer, locationOrOptions);
    } catch (error) {
      console.error('GlobeService: Failed to transfer globe, falling back to new instance:', error);
      await this.createOrUpdate(targetContainer, locationOrOptions);
    }
  }

  destroy(containerEl) {
    const state = this.instances.get(containerEl);
    if (!state) {
      // Ensure container is cleared/hidden
      if (containerEl) {
        // don't remove in case consumer controls visibility via CSS .hidden
        // containerEl.innerHTML = '';
      }
      return;
    }

    state.disposed = true;
    if (state.rafId) cancelAnimationFrame(state.rafId);
    if (state.onResize) window.removeEventListener('resize', state.onResize);

    // Dispose geometry/material/texture
    try {
      if (state.geometry) state.geometry.dispose();
      if (state.material) state.material.dispose();
      if (state.texture) state.texture.dispose();
      if (state.marker) {
        state.marker.geometry?.dispose();
        state.marker.material?.dispose();
        state.marker.texture?.dispose();
      }
      if (state.renderer) {
        state.renderer.dispose();
        if (state.renderer.domElement && state.renderer.domElement.parentNode) {
          state.renderer.domElement.parentNode.removeChild(state.renderer.domElement);
        }
      }
    } catch (e) {
      console.warn('GlobeService dispose warning:', e);
    }

    // Clear container
    if (containerEl) {
      // Keep element, just clear content
      containerEl.innerHTML = '';
    }

    this.instances.delete(containerEl);
    
    // Clear preload state if this was the preload container
    if (containerEl === this.preloadContainer) {
      this.preloadContainer = null;
      this.isPreloaded = false;
      this.preloadLocation = null;
    }
  }
}

// Export for use in other modules
window.GlobeService = GlobeService;
