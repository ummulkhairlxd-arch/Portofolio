/* Photorealistic Full-Hero 3D WebGL hanging ID lanyard:
   - Full-hero transparent WebGL canvas so the badge can swing freely across the entire hero with ZERO edge clipping
   - Real 3D extruded rounded-corner laminated PVC card with bevel rim & studio softbox sheen
   - Brushed stainless-steel 3D crimp (flush-clamped to ribbon frame), swivel D-ring, and alligator clip
   - Woven twill polyester 3D twisting ribbon driven by 120Hz fixed-timestep 3D Verlet rope physics */
(() => {
  "use strict";

  function mountLanyard() {
    const host = document.getElementById("hero-lanyard");
    const hero = document.querySelector(".e-hero");
    const S = window.SITE;
    if (!host || !hero || !S) return;
    const P = S.person, L = P.lanyard || {};
    const esc = window.KIT ? window.KIT.esc : (s) => String(s);
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

    // Placeholder spacer inside the hero right column + subtle hint pill
    host.innerHTML = `
      <div class="lan-stage lan-3d" role="group" aria-label="Interactive 3D ID badge lanyard">
        <button type="button" class="lan-sr-btn" aria-pressed="false" aria-label="Flip 3D ID card for ${esc(P.name)}"></button>
        <p class="lan-hint" aria-hidden="true"><span>Drag to swing</span><i>·</i><span>Click to flip</span></p>
      </div>
    `;

    // Full-hero WebGL overlay canvas -> badge can be dragged & swung across the ENTIRE hero without ever clipping!
    const canvas = document.createElement("canvas");
    canvas.className = "lan-gl-full";
    canvas.setAttribute("aria-hidden", "true");
    hero.appendChild(canvas);

    const srBtn = host.querySelector(".lan-sr-btn");
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: "high-performance" })
      || canvas.getContext("webgl", { alpha: true, antialias: true, premultipliedAlpha: true });
    if (!gl) return;

    const anisoExt = gl.getExtension("EXT_texture_filter_anisotropic")
      || gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic")
      || gl.getExtension("MOZ_EXT_texture_filter_anisotropic");
    const maxAniso = anisoExt ? Math.min(16, gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) : 1;

    /* ---- Minimal 3D Math (column-major mat4) ---- */
    const m4 = {
      ident: () => new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]),
      persp: (fovRad, aspect, near, far) => {
        const f = 1 / Math.tan(fovRad / 2), nf = 1 / (near - far);
        return new Float32Array([f/aspect,0,0,0, 0,f,0,0, 0,0,(far+near)*nf,-1, 0,0,(2*far*near)*nf,0]);
      },
      mul: (a, b) => {
        const o = new Float32Array(16);
        for (let c = 0; c < 4; c++) {
          const b0 = b[c*4], b1 = b[c*4+1], b2 = b[c*4+2], b3 = b[c*4+3];
          o[c*4]   = a[0]*b0 + a[4]*b1 + a[8]*b2  + a[12]*b3;
          o[c*4+1] = a[1]*b0 + a[5]*b1 + a[9]*b2  + a[13]*b3;
          o[c*4+2] = a[2]*b0 + a[6]*b1 + a[10]*b2 + a[14]*b3;
          o[c*4+3] = a[3]*b0 + a[7]*b1 + a[11]*b2 + a[15]*b3;
        }
        return o;
      },
      trans: (x, y, z) => new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1]),
      rotX: (a) => { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([1,0,0,0, 0,c,s,0, 0,-s,c,0, 0,0,0,1]); },
      rotY: (a) => { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c,0,-s,0, 0,1,0,0, s,0,c,0, 0,0,0,1]); },
      rotZ: (a) => { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c,s,0,0, -s,c,0,0, 0,0,1,0, 0,0,0,1]); },
      scale: (x, y, z) => new Float32Array([x,0,0,0, 0,y,0,0, 0,0,z,0, 0,0,0,1]),
      basis: (rx, ry, rz, ux, uy, uz, nx, ny, nz, px, py, pz) =>
        new Float32Array([rx,ry,rz,0, ux,uy,uz,0, nx,ny,nz,0, px,py,pz,1])
    };
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

    /* ---- Shaders: Studio Lighting for PVC Card, Bevel Rim, Brushed Steel, Woven Fabric ---- */
    const VS = `
      attribute vec3 aPos;
      attribute vec3 aNorm;
      attribute vec2 aUv;
      uniform mat4 uModel;
      uniform mat4 uViewProj;
      varying vec3 vWorld;
      varying vec3 vNorm;
      varying vec2 vUv;
      void main() {
        vec4 wp = uModel * vec4(aPos, 1.0);
        vWorld = wp.xyz;
        vNorm = normalize(mat3(uModel[0].xyz, uModel[1].xyz, uModel[2].xyz) * aNorm);
        vUv = aUv;
        gl_Position = uViewProj * wp;
      }
    `;

    const FS = `
      precision highp float;
      varying vec3 vWorld;
      varying vec3 vNorm;
      varying vec2 vUv;
      uniform sampler2D uTex;
      uniform int uMat;         // 0 = PVC card, 1 = card rim, 2 = brushed steel, 3 = woven fabric, 4 = card wall shadow, 5 = strap wall shadow
      uniform vec3 uColor;
      uniform vec3 uCamPos;
      uniform vec3 uEnvTint;
      uniform float uTopY;

      float sdRoundBox(vec2 p, vec2 b, float r) {
        vec2 q = abs(p) - b + r;
        return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
      }

      vec3 studioEnv(vec3 R) {
        // High-contrast studio environment: dark floor/mid-band + bright softbox panels for realistic chrome
        vec3 base = mix(vec3(0.03, 0.05, 0.04), vec3(0.20, 0.24, 0.22), smoothstep(-0.3, 0.8, R.y));
        float darkBand = smoothstep(0.25, -0.05, abs(R.y + 0.08));
        base *= (1.0 - darkBand * 0.55);
        float k1 = pow(max(0.0, dot(R, normalize(vec3(-0.55, 0.62, 0.56)))), 16.0);
        float k2 = pow(max(0.0, dot(R, normalize(vec3(0.78, 0.28, 0.55)))), 26.0);
        float k3 = smoothstep(0.58, 0.92, R.y) * 0.72;
        float bounce = smoothstep(0.2, -0.8, R.y) * 0.28;
        return base + vec3(1.0, 0.99, 0.95) * (k1 * 1.65 + k3 * 0.55) + vec3(0.95, 0.98, 1.0) * (k2 * 1.1) + uEnvTint * bounce;
      }

      void main() {
        if (uMat == 4) {
          // Real dual-penumbra soft rounded-rectangle cast shadow of the ID card on the backdrop wall
          vec2 p = (vUv - 0.5) * 2.0;
          float d = sdRoundBox(p, vec2(0.56, 0.66), 0.09);
          float umbra = smoothstep(0.18, -0.08, d) * 0.56;
          float penumbra = smoothstep(0.46, -0.14, d) * 0.34;
          float alpha = clamp(umbra + penumbra, 0.0, 0.78) * uColor.x;
          gl_FragColor = vec4(0.0, 0.02, 0.015, alpha);
          return;
        }

        if (uMat == 5) {
          // Soft projected wall shadow cast by the woven lanyard strap
          float edge = smoothstep(0.0, 0.36, vUv.x) * smoothstep(1.0, 0.64, vUv.x);
          float topFade = smoothstep(uTopY + 0.05, uTopY - 0.55, vWorld.y);
          float alpha = edge * 0.46 * mix(0.45, 1.0, topFade);
          gl_FragColor = vec4(0.0, 0.02, 0.015, alpha);
          return;
        }

        vec3 N = normalize(vNorm);
        if (!gl_FrontFacing) N = -N;
        vec3 V = normalize(uCamPos - vWorld);
        vec3 R = reflect(-V, N);
        float NoV = max(0.001, dot(N, V));
        float fresnel = pow(1.0 - NoV, 4.0);

        vec3 L1 = normalize(vec3(-0.56, 0.66, 0.78));
        vec3 L2 = normalize(vec3(0.74, 0.18, 0.64));
        vec3 H1 = normalize(L1 + V);
        vec3 H2 = normalize(L2 + V);
        float d1 = max(0.0, dot(N, L1));
        float d2 = max(0.0, dot(N, L2));

        if (uMat == 2) {
          // Brushed stainless steel with crisp photographic light/dark reflections
          vec3 env = studioEnv(R);
          float spec1 = pow(max(0.0, dot(N, H1)), 96.0);
          float spec2 = pow(max(0.0, dot(N, H2)), 48.0);
          float brush = sin(vUv.x * 180.0 + vWorld.y * 42.0) * 0.036;
          vec3 metalAlbedo = uColor + brush;
          vec3 col = metalAlbedo * (0.20 + 0.44 * d1 + 0.16 * d2) + env * metalAlbedo * 0.95 + vec3(1.0) * (spec1 * 1.15 + spec2 * 0.52);
          col = mix(col, vec3(0.96, 0.98, 0.97), fresnel * 0.44);
          gl_FragColor = vec4(col, 1.0);
          return;
        }

        if (uMat == 3) {
          // Woven polyester fabric with deeper studio light falloff & top shadow
          vec4 tex = texture2D(uTex, vUv);
          float wrap = max(0.0, (dot(N, L1) + 0.30) / 1.30);
          float fill = max(0.0, (dot(N, L2) + 0.20) / 1.20);
          float velvet = pow(1.0 - NoV, 2.8) * 0.15;
          float spec = pow(max(0.0, dot(N, H1)), 20.0) * 0.06;
          float topAO = smoothstep(uTopY, uTopY - 0.85, vWorld.y);
          vec3 col = tex.rgb * (0.38 + 0.62 * wrap + 0.14 * fill) + vec3(0.90, 0.96, 0.92) * (velvet + spec);
          col *= mix(0.52, 1.0, topAO);
          gl_FragColor = vec4(col, 1.0);
          return;
        }

        if (uMat == 1) {
          // Extruded 3D PVC card edge rim with realistic light/shadow wrap
          float wrap = max(0.0, (dot(N, L1) + 0.22) / 1.22);
          float spec = pow(max(0.0, dot(N, H1)), 52.0) * 0.40 + pow(max(0.0, dot(N, H2)), 36.0) * 0.28;
          vec3 col = uColor * (0.44 + 0.54 * wrap + 0.16 * d2) + vec3(1.0) * (spec + fresnel * 0.26);
          gl_FragColor = vec4(col, 1.0);
          return;
        }

        // uMat == 0: Laminated satin PVC card with directional modeling & subtle dynamic clip shadow
        vec4 tex = texture2D(uTex, vUv);
        float wrap = max(0.0, (dot(N, L1) + 0.36) / 1.36);
        float spec1 = pow(max(0.0, dot(N, H1)), 44.0) * 0.16;
        float spec2 = pow(max(0.0, dot(N, H2)), 28.0) * 0.09;
        vec3 env = studioEnv(R);
        // Subtle directional ambient occlusion gradient across card (top-left brighter, bottom-right gently shaded)
        float gradShade = mix(1.03, 0.91, clamp(vUv.x * 0.45 + vUv.y * 0.55, 0.0, 1.0));
        // Soft real-time cast shadow right underneath the steel alligator clip jaw
        vec2 clipOff = vec2(vUv.x - 0.522, (vUv.y - 0.068) * 1.45);
        float clipSh = smoothstep(0.095, 0.015, sdRoundBox(clipOff, vec2(0.048, 0.075), 0.02)) * 0.24;
        vec3 col = tex.rgb * (0.52 + 0.48 * wrap + 0.08 * d2) * gradShade * (1.0 - clipSh);
        col += env * (0.04 + fresnel * 0.16) + vec3(1.0, 0.99, 0.96) * (spec1 + spec2);
        gl_FragColor = vec4(col, 1.0);
      }
    `;

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const loc = {
      pos: gl.getAttribLocation(prog, "aPos"),
      norm: gl.getAttribLocation(prog, "aNorm"),
      uv: gl.getAttribLocation(prog, "aUv"),
      model: gl.getUniformLocation(prog, "uModel"),
      vp: gl.getUniformLocation(prog, "uViewProj"),
      tex: gl.getUniformLocation(prog, "uTex"),
      mat: gl.getUniformLocation(prog, "uMat"),
      color: gl.getUniformLocation(prog, "uColor"),
      camPos: gl.getUniformLocation(prog, "uCamPos"),
      envTint: gl.getUniformLocation(prog, "uEnvTint"),
      topY: gl.getUniformLocation(prog, "uTopY")
    };

    const makeMesh = (pos, norm, uv, idx, dynamic) => {
      const usage = dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW;
      const pb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, pb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pos), usage);
      const nb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, nb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(norm), usage);
      const ub = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, ub); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uv), usage);
      const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
      return { pb, nb, ub, ib, count: idx.length };
    };

    const drawMesh = (m, model, matType, color, tex) => {
      gl.uniformMatrix4fv(loc.model, false, model);
      gl.uniform1i(loc.mat, matType);
      gl.uniform3fv(loc.color, color);
      if (tex) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.uniform1i(loc.tex, 0);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, m.pb); gl.enableVertexAttribArray(loc.pos); gl.vertexAttribPointer(loc.pos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, m.nb); gl.enableVertexAttribArray(loc.norm); gl.vertexAttribPointer(loc.norm, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, m.ub); gl.enableVertexAttribArray(loc.uv); gl.vertexAttribPointer(loc.uv, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ib);
      gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0);
    };

    /* ---- Geometry Builders (world unit = 1.0, card height = 2.74) ---- */
    const CARD_W = 1.96, CARD_H = 2.74, CARD_T = 0.056, CARD_R = 0.135;
    const CARD_TOP_Y = -0.22;

    function buildRoundedCard() {
      const segs = 10;
      const hw = CARD_W / 2, r = CARD_R;
      const topY = CARD_TOP_Y, botY = CARD_TOP_Y - CARD_H;
      const corners = [
        [hw - r, topY - r, 0, Math.PI / 2],
        [-hw + r, topY - r, Math.PI / 2, Math.PI],
        [-hw + r, botY + r, Math.PI, Math.PI * 1.5],
        [hw - r, botY + r, Math.PI * 1.5, Math.PI * 2]
      ];
      const perim = [];
      for (const [cx, cy, a0, a1] of corners) {
        for (let i = 0; i <= segs; i++) {
          const a = a0 + (a1 - a0) * (i / segs);
          perim.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r, Math.cos(a), Math.sin(a)]);
        }
      }
      const n = perim.length;
      const halfT = CARD_T / 2;

      const fP = [0, topY - CARD_H / 2, halfT], fN = [0, 0, 1], fU = [0.5, 0.5], fI = [];
      for (let i = 0; i < n; i++) {
        const [x, y] = perim[i];
        fP.push(x, y, halfT); fN.push(0, 0, 1); fU.push((x + hw) / CARD_W, (topY - y) / CARD_H);
      }
      for (let i = 0; i < n; i++) fI.push(0, 1 + i, 1 + ((i + 1) % n));

      const bP = [0, topY - CARD_H / 2, -halfT], bN = [0, 0, -1], bU = [0.5, 0.5], bI = [];
      for (let i = 0; i < n; i++) {
        const [x, y] = perim[i];
        bP.push(x, y, -halfT); bN.push(0, 0, -1); bU.push(1 - (x + hw) / CARD_W, (topY - y) / CARD_H);
      }
      for (let i = 0; i < n; i++) bI.push(0, 1 + ((i + 1) % n), 1 + i);

      const rP = [], rN = [], rU = [], rI = [];
      for (let i = 0; i <= n; i++) {
        const [x, y, nx, ny] = perim[i % n];
        rP.push(x, y, halfT, x, y, -halfT);
        rN.push(nx, ny, 0.18, nx, ny, -0.18);
        rU.push(i / n, 0, i / n, 1);
        if (i < n) { const k = i * 2; rI.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); }
      }
      return { front: makeMesh(fP, fN, fU, fI, false), back: makeMesh(bP, bN, bU, bI, false), rim: makeMesh(rP, rN, rU, rI, false) };
    }

    function buildBox(w, h, d, cx, cy, cz) {
      const hw = w/2, hh = h/2, hd = d/2;
      const faces = [
        [[0,0,1],  [[-hw,-hh,hd],[hw,-hh,hd],[hw,hh,hd],[-hw,hh,hd]]],
        [[0,0,-1], [[hw,-hh,-hd],[-hw,-hh,-hd],[-hw,hh,-hd],[hw,hh,-hd]]],
        [[0,1,0],  [[-hw,hh,hd],[hw,hh,hd],[hw,hh,-hd],[-hw,hh,-hd]]],
        [[0,-1,0], [[-hw,-hh,-hd],[hw,-hh,-hd],[hw,-hh,hd],[-hw,-hh,hd]]],
        [[1,0,0],  [[hw,-hh,hd],[hw,-hh,-hd],[hw,hh,-hd],[hw,hh,hd]]],
        [[-1,0,0], [[-hw,-hh,-hd],[-hw,-hh,hd],[-hw,hh,hd],[-hw,hh,-hd]]]
      ];
      const P = [], N = [], U = [], I = [];
      faces.forEach(([n, vs], fi) => {
        const b = fi * 4;
        vs.forEach((v, vi) => { P.push(v[0]+cx, v[1]+cy, v[2]+cz); N.push(n[0], n[1], n[2]); U.push(vi===1||vi===2?1:0, vi>=2?1:0); });
        I.push(b, b+1, b+2, b, b+2, b+3);
      });
      return makeMesh(P, N, U, I, false);
    }

    function buildTorus(R, r, segU, segV, cy) {
      const P = [], N = [], U = [], I = [];
      for (let i = 0; i <= segU; i++) {
        const u = (i / segU) * Math.PI * 2, cu = Math.cos(u), su = Math.sin(u);
        for (let j = 0; j <= segV; j++) {
          const v = (j / segV) * Math.PI * 2, cv = Math.cos(v), sv = Math.sin(v);
          const rr = R + r * cv;
          P.push(rr * cu, cy + rr * su, r * sv); N.push(cv * cu, cv * su, sv); U.push(i / segU, j / segV);
        }
      }
      const stride = segV + 1;
      for (let i = 0; i < segU; i++) for (let j = 0; j < segV; j++) { const a = i*stride+j, b = (i+1)*stride+j; I.push(a,b,b+1, a,b+1,a+1); }
      return makeMesh(P, N, U, I, false);
    }

    function buildCylinder(rTop, rBot, h, segs, cy) {
      const P = [], N = [], U = [], I = [];
      const hh = h / 2;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
        P.push(rTop * ca, cy + hh, rTop * sa, rBot * ca, cy - hh, rBot * sa);
        N.push(ca, 0.12, sa, ca, -0.12, sa);
        U.push(i / segs, 0, i / segs, 1);
        if (i < segs) { const k = i * 2; I.push(k, k+1, k+2, k+2, k+1, k+3); }
      }
      return makeMesh(P, N, U, I, false);
    }

    const shadowMesh = makeMesh(
      [-1.65,-2.15,0, 1.65,-2.15,0, 1.65,2.15,0, -1.65,2.15,0],
      [0,0,1, 0,0,1, 0,0,1, 0,0,1], [0,0, 1,0, 1,1, 0,1], [0,1,2, 0,2,3], false
    );

    const cardMeshes   = buildRoundedCard();
    const clipRing     = buildTorus(0.105, 0.026, 22, 12, 0.0);
    const clipPost     = buildCylinder(0.052, 0.062, 0.12, 16, -0.10);
    const clipBridge   = buildBox(0.20, 0.075, CARD_T + 0.082, 0, -0.165, 0);
    const clipJawFront = buildBox(0.18, 0.26, 0.034, 0, -0.275, CARD_T / 2 + 0.02);
    const clipJawBack  = buildBox(0.18, 0.26, 0.034, 0, -0.275, -(CARD_T / 2 + 0.02));
    // Crimp clamp built around local origin (y = +0.06..+0.20 along exact ribbon end basis!)
    const crimpClamp   = buildBox(0.32, 0.15, 0.095, 0, 0.12, 0);

    const RIBBON_SEGS = 24;
    const ribVerts = new Float32Array((RIBBON_SEGS + 1) * 2 * 3);
    const ribNorms = new Float32Array((RIBBON_SEGS + 1) * 2 * 3);
    const ribUvs   = new Float32Array((RIBBON_SEGS + 1) * 2 * 2);
    const ribIdx   = [];
    for (let i = 0; i <= RIBBON_SEGS; i++) {
      const v = i / RIBBON_SEGS;
      ribUvs[i * 4] = 0; ribUvs[i * 4 + 1] = v * 3.0;
      ribUvs[i * 4 + 2] = 1; ribUvs[i * 4 + 3] = v * 3.0;
      if (i < RIBBON_SEGS) { const k = i * 2; ribIdx.push(k, k+1, k+2, k+2, k+1, k+3); }
    }
    const ribbonMesh = makeMesh(ribVerts, ribNorms, ribUvs, ribIdx, true);

    /* ---- High-DPI Textures ---- */
    const uploadTex = (tex, srcCanvas, repeat) => {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, srcCanvas);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      if (anisoExt) gl.texParameterf(gl.TEXTURE_2D, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, maxAniso);
      gl.generateMipmap(gl.TEXTURE_2D);
    };

    const frontTex = gl.createTexture(), backTex = gl.createTexture(), strapTex = gl.createTexture();
    const isMono = () => document.documentElement.dataset.palette === "mono";

    function paintStrapTexture() {
      const c = document.createElement("canvas");
      c.width = 256; c.height = 512;
      const ctx = c.getContext("2d");
      const mono = isMono();
      const baseA = mono ? "#141418" : "#043829";
      const baseB = mono ? "#24242a" : "#0b6147";
      const thread = mono ? "rgba(255,255,255,0.065)" : "rgba(244,247,236,0.075)";
      const selvedge = mono ? "rgba(198,255,61,0.62)" : "rgba(255,201,74,0.72)";

      const g = ctx.createLinearGradient(0, 0, 256, 0);
      g.addColorStop(0, baseA); g.addColorStop(0.18, baseB); g.addColorStop(0.82, baseB); g.addColorStop(1, baseA);
      ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 512);

      ctx.strokeStyle = thread; ctx.lineWidth = 3;
      for (let y = -256; y < 768; y += 10) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(128, y + 64); ctx.lineTo(256, y); ctx.stroke();
      }
      ctx.strokeStyle = "rgba(0,0,0,0.16)"; ctx.lineWidth = 1.5;
      for (let y = 0; y < 512; y += 6) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(256, y); ctx.stroke(); }
      ctx.fillStyle = "rgba(0,0,0,0.32)"; ctx.fillRect(0, 0, 12, 512); ctx.fillRect(244, 0, 12, 512);
      ctx.fillStyle = selvedge; ctx.fillRect(18, 0, 5, 512); ctx.fillRect(233, 0, 5, 512);
      uploadTex(strapTex, c, true);
    }

    function paintCardBase(ctx, W, H, mono) {
      const g = ctx.createLinearGradient(0, 0, W * 0.4, H);
      if (mono) { g.addColorStop(0, "#ffffff"); g.addColorStop(0.7, "#f7f7f8"); g.addColorStop(1, "#ececef"); }
      else      { g.addColorStop(0, "#fcfdf9"); g.addColorStop(0.65, "#f4f7ec"); g.addColorStop(1, "#e7eee0"); }
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

      ctx.fillStyle = "rgba(5,30,20,0.014)";
      for (let i = 0; i < 1600; i++) {
        const gx = (Math.sin(i * 12.9898) * 43758.5453) % 1;
        const gy = (Math.sin(i * 78.233) * 24634.6345) % 1;
        ctx.fillRect(Math.abs(gx) * W, Math.abs(gy) * H, 2, 2);
      }

      const sh = ctx.createRadialGradient(W / 2, 92, 16, W / 2, 102, 125);
      sh.addColorStop(0, "rgba(5, 25, 18, 0.24)");
      sh.addColorStop(0.55, "rgba(5, 25, 18, 0.08)");
      sh.addColorStop(1, "rgba(5, 25, 18, 0)");
      ctx.fillStyle = sh; ctx.fillRect(W / 2 - 140, 0, 280, 220);

      const sw = 186, shh = 34, sx = (W - sw) / 2, sy = 56, sr = 17;
      ctx.save();
      ctx.beginPath(); ctx.roundRect(sx, sy, sw, shh, sr);
      ctx.fillStyle = mono ? "#141417" : "#062b20"; ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = "rgba(255,255,255,0.8)"; ctx.stroke();
      ctx.restore();
    }

    const portraitImg = new Image();
    portraitImg.crossOrigin = "anonymous";
    let portraitReady = false;

    function paintCardTextures() {
      const W = 1024, H = 1430, mono = isMono();
      const head = mono ? "#0a0a0b" : "#053b2d";
      const dim  = mono ? "#6b6b73" : "#51776a";
      const acc  = mono ? "#4d7c0f" : "#9c6b00";
      const dot  = mono ? "#a3e635" : "#ffc94a";
      const line = mono ? "rgba(10,10,11,0.12)" : "rgba(5,59,45,0.14)";
      const serif = 'Fraunces, Georgia, "Times New Roman", serif';
      const sans  = 'Inter, system-ui, -apple-system, sans-serif';
      const monoF = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

      const fc = document.createElement("canvas"); fc.width = W; fc.height = H;
      const f = fc.getContext("2d");
      paintCardBase(f, W, H, mono);

      f.font = `600 28px ${monoF}`; f.fillStyle = dim; f.textAlign = "left"; f.textBaseline = "middle";
      f.fillText((L.idCode || "LXD · 2026").toUpperCase(), 74, 152);
      f.beginPath(); f.arc(W - 84, 152, 13, 0, Math.PI * 2); f.fillStyle = dot; f.fill();
      f.lineWidth = 4; f.strokeStyle = line; f.stroke();

      f.font = `600 68px ${serif}`; f.fillStyle = head; f.textAlign = "center";
      f.fillText(P.name, W / 2, 266);

      const footY = 1146, photoTop = 342, maxH = footY - photoTop, maxW = W - 120;
      if (portraitReady && portraitImg.naturalWidth > 0) {
        const ar = portraitImg.naturalWidth / portraitImg.naturalHeight;
        let dw = maxW, dh = dw / ar;
        if (dh > maxH) { dh = maxH; dw = dh * ar; }
        f.save();
        f.shadowColor = "rgba(5, 45, 32, 0.14)"; f.shadowBlur = 24; f.shadowOffsetY = 8;
        f.drawImage(portraitImg, (W - dw) / 2, footY - dh, dw, dh);
        f.restore();
      }

      f.strokeStyle = line; f.lineWidth = 2.5;
      f.beginPath(); f.moveTo(74, footY); f.lineTo(W - 74, footY); f.stroke();
      f.font = `700 40px ${sans}`; f.fillStyle = head; f.textAlign = "center";
      f.fillText(L.role || "Learning Experience Designer", W / 2, footY + 76);
      f.font = `500 32px ${sans}`; f.fillStyle = dim;
      f.fillText(L.org || "Alvigor · Singapore", W / 2, footY + 136);
      uploadTex(frontTex, fc, false);

      const bc = document.createElement("canvas"); bc.width = W; bc.height = H;
      const b = bc.getContext("2d");
      paintCardBase(b, W, H, mono);
      b.font = `600 28px ${monoF}`; b.fillStyle = dim; b.textAlign = "left"; b.textBaseline = "middle";
      b.fillText((L.backLabel || "Core focus").toUpperCase(), 74, 152);
      b.beginPath(); b.arc(W - 84, 152, 13, 0, Math.PI * 2); b.fillStyle = dot; b.fill();
      b.lineWidth = 4; b.strokeStyle = line; b.stroke();

      const lines = L.backLines || ["Needs Analysis,", "AI-Accelerated Design", "& Experiential Learning"];
      const wrapped = [];
      lines.forEach((raw, idx) => {
        const isEm = idx === 1;
        b.font = `${isEm ? "italic 400" : "400"} 74px ${serif}`;
        let cur = "";
        for (const w of raw.split(" ")) {
          const test = cur ? cur + " " + w : w;
          if (b.measureText(test).width > W - 160 && cur) { wrapped.push({ t: cur, em: isEm }); cur = w; }
          else cur = test;
        }
        if (cur) wrapped.push({ t: cur, em: isEm });
      });
      const lineH = 98, startY = H * 0.52 - ((wrapped.length - 1) * lineH) / 2;
      b.textAlign = "center";
      wrapped.forEach((item, i) => {
        b.font = `${item.em ? "italic 400" : "400"} 74px ${serif}`;
        b.fillStyle = item.em ? acc : head;
        b.fillText(item.t, W / 2, startY + i * lineH);
      });
      uploadTex(backTex, bc, false);
    }

    portraitImg.onload = () => { portraitReady = true; paintCardTextures(); };
    portraitImg.src = L.portrait || "assets/img/portrait-badge.png";
    paintStrapTexture();
    paintCardTextures();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(paintCardTextures);
    new MutationObserver(() => { paintStrapTexture(); paintCardTextures(); })
      .observe(document.documentElement, { attributes: true, attributeFilter: ["data-palette"] });

    /* ---- Full-Hero Camera & Dynamic Anchor Placement ---- */
    const N_STRAP = 8, N_TOTAL = N_STRAP + 1;
    const CARD_HALF_H = -CARD_TOP_Y + CARD_H * 0.5;
    const FOV = 35 * Math.PI / 180;
    const TAN_HALF = Math.tan(FOV / 2);

    // Camera distance scales automatically with hero height so the card ALWAYS renders at ~248×346 CSS px!
    let camZ = 9.0, worldHalfH = 2.8, worldHalfW = 4.5, aspect = 1.6;
    let anchorX = 2.0, anchorY = 2.8, strapLen = 1.55, segS = strapLen / (N_STRAP - 1);
    let viewProj = m4.ident();
    let initialized = false;

    const pts = Array.from({ length: N_TOTAL }, () => ({ x: 0, y: 0, z: 0, ox: 0, oy: 0, oz: 0 }));
    const invM = pts.map((_, i) => (i === 0 ? 0 : i < N_STRAP - 1 ? 1.0 : i === N_STRAP - 1 ? 0.65 : 0.18));

    let spinY = reduce ? 0 : -0.22, vSpinY = reduce ? 0 : 1.7, targetSpinY = 0;
    let pitchX = 0, vPitchX = 0;
    let flipped = false;

    let dragging = false, moved = false, activePointerId = null;
    let downX = 0, downY = 0;
    let dragTarget = { x: 0, y: 0, z: 0.28 };
    let grabOffset = { x: 0, y: 0 };
    let grabLeverage = 0;
    let hoverBias = 0, hoverGoal = 0;

    const FIXED_DT = 1 / 120, GRAV = 16.5, DAMP = 0.9925;
    let acc = 0, lastNow = 0, simT = 0, raf = 0, visible = true;

    const resetChain = (kickX) => {
      for (let i = 0; i < N_TOTAL; i++) {
        const y = i < N_STRAP ? anchorY - i * segS : anchorY - strapLen - CARD_HALF_H;
        const dx = kickX * (i / (N_TOTAL - 1));
        pts[i].x = anchorX + dx;
        pts[i].y = y;
        pts[i].z = 0;
        pts[i].ox = anchorX + dx * 0.992;
        pts[i].oy = y;
        pts[i].oz = 0;
      }
    };

    function resize() {
      const hr = hero.getBoundingClientRect();
      const sr = host.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(300, Math.round(hr.width));
      const h = Math.max(460, Math.round(hr.height));
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
      aspect = w / h;

      // Target visual card height ~334px on desktop, ~306px on narrow phones -> exact world units per pixel!
      const targetCardPx = w < 700 ? 302 : 334;
      const worldPerPx = CARD_H / targetCardPx;
      worldHalfH = (h * 0.5) * worldPerPx;
      worldHalfW = (w * 0.5) * worldPerPx;
      camZ = worldHalfH / TAN_HALF;

      const proj = m4.persp(FOV, aspect, 0.2, 60);
      const view = m4.trans(0, 0, -camZ);
      viewProj = m4.mul(proj, view);

      // Align anchor horizontally with the center of #hero-lanyard and vertically at the very top of .e-hero!
      const slotCenterX = (sr.left + sr.width * 0.5) - hr.left;
      const newAnchorX = (slotCenterX - w * 0.5) * worldPerPx;
      const newAnchorY = worldHalfH + 0.16; // just above the navbar seam

      // Place card comfortably centered inside the #hero-lanyard vertical box (above the hint pill)
      const slotHeightWorld = sr.height * worldPerPx;
      const desiredStrap = clamp(slotHeightWorld - CARD_H - 0.58, 0.85, 1.65);

      const dxShift = initialized ? newAnchorX - anchorX : 0;
      const dyShift = initialized ? newAnchorY - anchorY : 0;
      anchorX = newAnchorX;
      anchorY = newAnchorY;
      strapLen = desiredStrap;
      segS = strapLen / (N_STRAP - 1);

      if (!initialized) {
        resetChain(reduce ? 0 : 0.26);
        initialized = true;
      } else {
        for (const p of pts) { p.x += dxShift; p.ox += dxShift; p.y += dyShift; p.oy += dyShift; }
        pts[0].x = pts[0].ox = anchorX;
        pts[0].y = pts[0].oy = anchorY;
      }
    }

    const screenToWorld = (clientX, clientY, planeZ) => {
      const r = canvas.getBoundingClientRect();
      const nx = ((clientX - r.left) / r.width) * 2 - 1;
      const ny = 1 - ((clientY - r.top) / r.height) * 2;
      const dist = camZ - (planeZ || 0);
      return { x: nx * dist * TAN_HALF * aspect, y: ny * dist * TAN_HALF };
    };

    const isOverCard = (wx, wy) => {
      const c = pts[N_TOTAL - 1];
      return Math.abs(wx - c.x) < CARD_W * 0.58 && Math.abs(wy - c.y) < CARD_H * 0.56;
    };

    const flipCard = (dir) => {
      flipped = !flipped;
      targetSpinY += (dir || 1) * Math.PI;
      if (srBtn) srBtn.setAttribute("aria-pressed", String(flipped));
      if (reduce) { spinY = targetSpinY; renderScene(); }
      else pts[N_TOTAL - 1].ox -= (dir || 1) * 0.012;
    };

    hero.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      // Never hijack clicks on CTA buttons or links unless actually grabbing the card
      const w = screenToWorld(e.clientX, e.clientY, pts[N_TOTAL - 1].z);
      if (!isOverCard(w.x, w.y)) return;
      e.preventDefault();
      dragging = true;
      moved = false;
      activePointerId = e.pointerId;
      downX = e.clientX;
      downY = e.clientY;
      grabOffset.x = w.x - pts[N_TOTAL - 1].x;
      grabOffset.y = w.y - pts[N_TOTAL - 1].y;
      grabLeverage = clamp(grabOffset.x / (CARD_W * 0.5), -1, 1);
      dragTarget.x = pts[N_TOTAL - 1].x;
      dragTarget.y = pts[N_TOTAL - 1].y;
      dragTarget.z = 0.32;
      hero.style.cursor = "grabbing";
    });

    window.addEventListener("pointermove", (e) => {
      const w = screenToWorld(e.clientX, e.clientY, pts[N_TOTAL - 1].z);
      if (!dragging) {
        if (e.pointerType === "mouse") {
          const over = isOverCard(w.x, w.y);
          hero.style.cursor = over ? "grab" : "";
          hoverGoal = over ? clamp((w.x - anchorX) * 0.5, -0.9, 0.9) : 0;
        }
        return;
      }
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      if (!moved && Math.hypot(e.clientX - downX, e.clientY - downY) > 7) moved = true;
      const padX = CARD_W * 0.48, padY = CARD_H * 0.45;
      dragTarget.x = clamp(w.x - grabOffset.x, -worldHalfW + padX, worldHalfW - padX);
      dragTarget.y = clamp(w.y - grabOffset.y, -worldHalfH + padY, anchorY - 0.55);
      dragTarget.z = 0.36;
    });

    const endDrag = (e) => {
      if (!dragging) return;
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      dragging = false;
      activePointerId = null;
      hero.style.cursor = "";
      if (!moved) {
        flipCard(grabLeverage < -0.15 ? -1 : 1);
      } else {
        const rvx = (pts[N_TOTAL - 1].x - pts[N_TOTAL - 1].ox) / FIXED_DT;
        if (Math.abs(rvx) > 4.2) {
          vSpinY += clamp(rvx * (0.85 + Math.abs(grabLeverage) * 0.6), -11, 11);
        }
      }
    };
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
    hero.addEventListener("touchmove", (e) => { if (dragging) e.preventDefault(); }, { passive: false });
    hero.addEventListener("pointerleave", () => { if (!dragging) { hero.style.cursor = ""; hoverGoal = 0; } });
    if (srBtn) srBtn.addEventListener("click", () => flipCard(1));

    function stepPhysics() {
      simT += FIXED_DT;
      hoverBias += (hoverGoal - hoverBias) * 0.04;

      const breezeX = Math.sin(simT * 1.05) * 0.34 + Math.sin(simT * 0.52) * 0.14;
      const breezeZ = Math.cos(simT * 0.85) * 0.12;

      for (let i = 1; i < N_TOTAL; i++) {
        const p = pts[i];
        const vx = (p.x - p.ox) * DAMP;
        const vy = (p.y - p.oy) * DAMP;
        const vz = (p.z - p.oz) * DAMP;
        p.ox = p.x; p.oy = p.y; p.oz = p.z;
        const fScale = i === N_TOTAL - 1 ? 1.0 : 0.25;
        p.x += vx + (breezeX + hoverBias) * fScale * FIXED_DT * FIXED_DT;
        p.y += vy - GRAV * FIXED_DT * FIXED_DT;
        p.z += vz + (breezeZ * fScale - p.z * 2.2) * FIXED_DT * FIXED_DT;
      }

      if (dragging) {
        const c = pts[N_TOTAL - 1];
        c.x += (dragTarget.x - c.x) * 0.22;
        c.y += (dragTarget.y - c.y) * 0.22;
        c.z += (dragTarget.z - c.z) * 0.16;
      }

      for (let iter = 0; iter < 18; iter++) {
        pts[0].x = anchorX; pts[0].y = anchorY; pts[0].z = 0;
        for (let i = 0; i < N_TOTAL - 1; i++) {
          const a = pts[i], b = pts[i + 1];
          const rest = i < N_STRAP - 1 ? segS : CARD_HALF_H;
          const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
          const d = Math.hypot(dx, dy, dz) || 0.0001;
          const diff = (d - rest) / d;
          const wa = invM[i], wb = invM[i + 1], ws = wa + wb;
          if (ws > 0) {
            const ca = (wa / ws) * diff, cb = (wb / ws) * diff;
            a.x += dx * ca; a.y += dy * ca; a.z += dz * ca;
            b.x -= dx * cb; b.y -= dy * cb; b.z -= dz * cb;
          }
        }
        for (let i = 1; i < N_STRAP - 1; i++) {
          const prev = pts[i - 1], cur = pts[i], next = pts[i + 1];
          cur.x += ((prev.x + next.x) * 0.5 - cur.x) * 0.08;
          cur.z += ((prev.z + next.z) * 0.5 - cur.z) * 0.08;
        }
      }

      const c = pts[N_TOTAL - 1];
      const cvx = (c.x - c.ox) / FIXED_DT;
      const cvz = (c.z - c.oz) / FIXED_DT;
      const aeroSpin = clamp(cvx * 0.065 + (dragging ? grabLeverage * cvx * 0.09 : 0) + hoverBias * 0.14, -0.65, 0.65);
      const goalY = targetSpinY + aeroSpin;
      vSpinY += (28 * (goalY - spinY) - 5.2 * vSpinY) * FIXED_DT;
      spinY += vSpinY * FIXED_DT;

      const goalX = clamp(cvz * 0.08 + (dragging ? 0.08 : 0), -0.35, 0.35);
      vPitchX += (36 * (goalX - pitchX) - 6.8 * vPitchX) * FIXED_DT;
      pitchX += vPitchX * FIXED_DT;
    }

    // Build dynamic 3D twisting ribbon AND return the exact orthonormal basis at the crimp end so the metal crimp clamps flush with ZERO Z-fighting!
    function updateRibbonMesh() {
      const halfW = 0.142;
      const strapTwistEnd = Math.sin(spinY) * 0.62;
      // Stop ribbon cleanly inside the top of the crimp (92% of the way to D-ring pivot) so fabric never pokes through the D-ring
      const endFrac = 0.92;
      let endBasis = null;

      for (let i = 0; i <= RIBBON_SEGS; i++) {
        const u = (i / RIBBON_SEGS) * endFrac;
        const f = u * (N_STRAP - 1);
        const i0 = Math.min(N_STRAP - 1, Math.floor(f));
        const i1 = Math.min(N_STRAP - 1, i0 + 1);
        const frac = f - i0;
        const px = pts[i0].x + (pts[i1].x - pts[i0].x) * frac;
        const py = pts[i0].y + (pts[i1].y - pts[i0].y) * frac;
        const pz = pts[i0].z + (pts[i1].z - pts[i0].z) * frac;

        const pPrev = pts[Math.max(0, i0 - 1)];
        const pNext = pts[Math.min(N_STRAP - 1, i1 + 1)];
        // Downward tangent along strap
        let tx = pNext.x - pPrev.x, ty = pNext.y - pPrev.y, tz = pNext.z - pPrev.z;
        const tl = Math.hypot(tx, ty, tz) || 1;
        tx /= tl; ty /= tl; tz /= tl;

        const tw = strapTwistEnd * (u * u);
        // Nominal forward normal rotated by twist around vertical
        const fx = Math.sin(tw), fz = Math.cos(tw);
        // Right vector R = normalize(cross(forward, up)) where up = -T
        const ux = -tx, uy = -ty, uz = -tz;
        let rx = 0 * uz - fz * uy; // wait: compute exact cross(up, forward) -> right = cross(up, forward)
        rx = uy * fz - uz * 0;
        let ry = uz * fx - ux * fz;
        let rz = ux * 0 - uy * fx;
        // Correct orthogonal right vector = normalize(cross(forward, down)) = cross((fx,0,fz), (tx,ty,tz))
        rx = 0 * tz - fz * ty;
        ry = fz * tx - fx * tz;
        rz = fx * ty - 0 * tx;
        const rl = Math.hypot(rx, ry, rz) || 1;
        rx /= rl; ry /= rl; rz /= rl;

        // Exact front-facing normal N = normalize(cross(R, up))
        let nx = ry * uz - rz * uy;
        let ny = rz * ux - rx * uz;
        let nz = rx * uy - ry * ux;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;

        const vi = i * 6;
        ribVerts[vi]     = px - rx * halfW; ribVerts[vi + 1] = py - ry * halfW; ribVerts[vi + 2] = pz - rz * halfW;
        ribVerts[vi + 3] = px + rx * halfW; ribVerts[vi + 4] = py + ry * halfW; ribVerts[vi + 5] = pz + rz * halfW;
        ribNorms[vi]     = nx; ribNorms[vi + 1] = ny; ribNorms[vi + 2] = nz;
        ribNorms[vi + 3] = nx; ribNorms[vi + 4] = ny; ribNorms[vi + 5] = nz;

        if (i === RIBBON_SEGS) {
          endBasis = { rx, ry, rz, ux, uy, uz, nx, ny, nz };
        }
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, ribbonMesh.pb); gl.bufferSubData(gl.ARRAY_BUFFER, 0, ribVerts);
      gl.bindBuffer(gl.ARRAY_BUFFER, ribbonMesh.nb); gl.bufferSubData(gl.ARRAY_BUFFER, 0, ribNorms);
      return endBasis;
    }

    function renderScene() {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      gl.uniformMatrix4fv(loc.vp, false, viewProj);
      gl.uniform3fv(loc.camPos, [0, 0, camZ]);
      gl.uniform1f(loc.topY, anchorY);
      const mono = isMono();
      gl.uniform3fv(loc.envTint, mono ? [0.14, 0.16, 0.14] : [0.06, 0.34, 0.24]);

      const clip = pts[N_STRAP - 1];
      const com  = pts[N_TOTAL - 1];

      const swingZ = Math.atan2(com.x - clip.x, -(com.y - clip.y));
      const swingX = Math.atan2(com.z - clip.z, -(com.y - clip.y));

      const eb = updateRibbonMesh();

      // 1) Realistic studio cast shadows on the backdrop wall behind both strap and card
      gl.depthMask(false);
      // 1a) Projected woven ribbon shadow offset down-right by key light L1
      const strapShadM = m4.trans(0.24, -0.14, -0.68);
      drawMesh(ribbonMesh, strapShadM, 5, [1, 0, 0], null);
      // 1b) Rounded-rectangle ID card cast shadow (foreshortens as card spins in 3D & shifts with Z lift!)
      const liftZ = Math.max(0, com.z);
      const spinWidth = Math.max(0.24, Math.abs(Math.cos(spinY)));
      const shadStrength = clamp(1.0 - liftZ * 0.35, 0.65, 1.0);
      const shadM = m4.mul(
        m4.mul(m4.trans(com.x + 0.28 + liftZ * 0.32, com.y - 0.26 - liftZ * 0.22, -0.72), m4.rotZ(swingZ)),
        m4.scale(spinWidth * (1 + liftZ * 0.14), 1 + liftZ * 0.08, 1)
      );
      drawMesh(shadowMesh, shadM, 4, [shadStrength, 0, 0], null);
      gl.depthMask(true);

      // 2) Twisting 3D woven polyester lanyard strap
      drawMesh(ribbonMesh, m4.ident(), 3, [1, 1, 1], strapTex);

      // 3) Brushed steel crimp clamped FLUSH onto the exact ribbon end frame (zero poke-through!)
      if (eb) {
        const crimpM = m4.basis(eb.rx, eb.ry, eb.rz, eb.ux, eb.uy, eb.uz, eb.nx, eb.ny, eb.nz, clip.x, clip.y, clip.z);
        drawMesh(crimpClamp, crimpM, 2, [0.84, 0.87, 0.86], null);
      }

      // 4) Card + Swivel Hardware transform (exact pivot at D-ring center = clip)
      const cardT = m4.trans(clip.x, clip.y, clip.z);
      const cardR = m4.mul(m4.mul(m4.rotZ(swingZ), m4.rotX(swingX + pitchX)), m4.rotY(spinY));
      const cardM = m4.mul(cardT, cardR);

      const steel = [0.84, 0.87, 0.86];
      drawMesh(clipRing, cardM, 2, steel, null);
      drawMesh(clipPost, cardM, 2, steel, null);
      drawMesh(clipBridge, cardM, 2, steel, null);
      drawMesh(clipJawFront, cardM, 2, steel, null);
      drawMesh(clipJawBack, cardM, 2, steel, null);

      const rimCol = mono ? [0.91, 0.91, 0.93] : [0.92, 0.94, 0.88];
      drawMesh(cardMeshes.rim, cardM, 1, rimCol, null);
      drawMesh(cardMeshes.front, cardM, 0, [1, 1, 1], frontTex);
      drawMesh(cardMeshes.back, cardM, 0, [1, 1, 1], backTex);
    }

    function frame(now) {
      raf = 0;
      if (!visible || document.hidden) return;
      if (!lastNow) lastNow = now;
      const dt = Math.min(0.04, Math.max(0, (now - lastNow) / 1000));
      lastNow = now;
      acc += dt;
      while (acc >= FIXED_DT) { stepPhysics(); acc -= FIXED_DT; }
      renderScene();
      raf = requestAnimationFrame(frame);
    }

    const start = () => { if (!reduce && !raf) { lastNow = 0; raf = requestAnimationFrame(frame); } };

    if ("IntersectionObserver" in window) {
      new IntersectionObserver((es) => { visible = es[0].isIntersecting; if (visible) start(); }, { rootMargin: "80px" }).observe(hero);
    }
    document.addEventListener("visibilitychange", () => { lastNow = 0; start(); });
    let rt;
    new ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(() => { resize(); renderScene(); }, 60); }).observe(hero);

    resize();
    renderScene();
    if (!reduce) start();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => setTimeout(mountLanyard, 0));
  } else {
    setTimeout(mountLanyard, 0);
  }
})();
