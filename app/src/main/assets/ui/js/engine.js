/* ==========================================================================
   engine.js —— WebGL 图像引擎（V1 最终版）
   管线：原图 → 液化位移 → 皮肤引擎(频率分离) → 祛瑕 → 逐层调色(带蒙版) → 输出

   · 液化：位移场纹理做反向映射（推/拉/旋转/膨胀/收缩/还原）
   · 皮肤：13-tap 可分离高斯得到低频，高频按强度保留 → 磨皮；
           肤色统一（向目标肤色收敛）+ 提亮；仅作用于肤色权重区
   · 祛瑕：修复蒙版内用低频填充（近似点修）
   · 调色：白平衡 → 曝光 → 高光/阴影/白色/黑色 → 对比度 → HSL 八通道(+肤色保护)
           → 饱和度/自然饱和度 → 曲线 LUT
   · 预览用降采样 FBO，导出用全分辨率
   ========================================================================== */

const Engine = (() => {
  let gl = null;
  let canvas = null;
  let quad = null;
  let P = {};                       // 着色器程序表
  let imgTex = null;
  let imgW = 0, imgH = 0;
  let lutTex = null;
  let fieldTex = null;              // 液化位移场
  let fieldScale = 0.06;
  let healTex = null;
  let pool = [];
  const maskTexCache = new Map();
  // 仅用于「只走修复蒙版、不开皮肤引擎」时喂给皮肤着色器的中性参数
  const NEUTRAL_SKIN = {
    smooth: 0, unify: 0, brighten: 0, radius: 12, detailKeep: 1,
    targetHue: 22, targetSat: 0.34, heal: 100, maskTex: null
  };

  const VS = `
    attribute vec2 a_pos;
    varying vec2 v_uv;
    void main() {
      v_uv = a_pos * 0.5 + 0.5;
      v_uv.y = 1.0 - v_uv.y;
      gl_Position = vec4(a_pos, 0.0, 1.0);
    }`;

  const COMMON = `
    precision highp float;
    varying vec2 v_uv;
    const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
    vec3 rgb2hsl(vec3 c) {
      float mx = max(c.r, max(c.g, c.b));
      float mn = min(c.r, min(c.g, c.b));
      float l = (mx + mn) * 0.5;
      float s = 0.0, h = 0.0;
      float d = mx - mn;
      if (d > 1e-5) {
        s = l > 0.5 ? d / (2.0 - mx - mn) : d / (mx + mn);
        if (mx == c.r)      h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
        else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
        else                h = (c.r - c.g) / d + 4.0;
        h /= 6.0;
      }
      return vec3(h, s, l);
    }
    float hue2rgb(float p, float q, float t) {
      if (t < 0.0) t += 1.0;
      if (t > 1.0) t -= 1.0;
      if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
      if (t < 0.5) return q;
      if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
      return p;
    }
    vec3 hsl2rgb(vec3 c) {
      if (c.y == 0.0) return vec3(c.z);
      float q = c.z < 0.5 ? c.z * (1.0 + c.y) : c.z + c.y - c.z * c.y;
      float p = 2.0 * c.z - q;
      return vec3(
        hue2rgb(p, q, c.x + 1.0 / 3.0),
        hue2rgb(p, q, c.x),
        hue2rgb(p, q, c.x - 1.0 / 3.0));
    }`;

  /* ---------------- 液化：反向映射 ---------------- */
  const FS_WARP = COMMON + `
    uniform sampler2D u_img;
    uniform sampler2D u_field;
    uniform float u_scale;
    void main() {
      vec2 d = (texture2D(u_field, v_uv).rg - 0.5) * 2.0 * u_scale;
      gl_FragColor = texture2D(u_img, clamp(v_uv - d, 0.002, 0.998));
    }`;

  /* ---------------- 高斯模糊（13-tap 线性采样） ---------------- */
  const FS_BLUR = `
    precision highp float;
    varying vec2 v_uv;
    uniform sampler2D u_img;
    uniform vec2 u_dir;
    void main() {
      vec4 c = texture2D(u_img, v_uv) * 0.1964825501511404;
      c += texture2D(u_img, v_uv + u_dir * 1.411764705882353) * 0.2969069646728344;
      c += texture2D(u_img, v_uv - u_dir * 1.411764705882353) * 0.2969069646728344;
      c += texture2D(u_img, v_uv + u_dir * 3.2941176470588234) * 0.09447039785044732;
      c += texture2D(u_img, v_uv - u_dir * 3.2941176470588234) * 0.09447039785044732;
      c += texture2D(u_img, v_uv + u_dir * 5.176470588235294) * 0.010381362401148057;
      c += texture2D(u_img, v_uv - u_dir * 5.176470588235294) * 0.010381362401148057;
      gl_FragColor = c;
    }`;

  /* ---------------- 皮肤引擎 + 祛瑕 ---------------- */
  const FS_SKIN = COMMON + `
    uniform sampler2D u_img;      // 清晰图
    uniform sampler2D u_blur;     // 低频
    uniform sampler2D u_heal;     // 祛瑕蒙版
    uniform sampler2D u_skinMask; // 可选人像蒙版
    uniform float u_hasSkinMask;
    uniform float u_hasHeal;
    uniform float u_clothAmt;      // 衣物平整强度（G 通道）
    uniform vec4 u_skin;          // smooth, detailKeep, unify, brighten
    uniform vec4 u_target;        // 目标色相(0-1), 目标饱和, 祛瑕强度, 保留
    uniform float u_radius;

    float skinWeight(vec3 c) {
      vec3 h = rgb2hsl(c);
      float deg = h.x * 360.0;
      float w = smoothstep(4.0, 14.0, deg) * (1.0 - smoothstep(42.0, 60.0, deg));
      w *= smoothstep(0.08, 0.22, h.y) * (1.0 - smoothstep(0.68, 0.88, h.y));
      w *= smoothstep(0.10, 0.24, h.z) * (1.0 - smoothstep(0.93, 1.0, h.z));
      return w;
    }

    void main() {
      vec4 base = texture2D(u_img, v_uv);
      vec3 blur = texture2D(u_blur, v_uv).rgb;
      vec3 c = base.rgb;

      // 修复蒙版：R 通道 = 祛瑕，G 通道 = 衣物平整，均用低频填充
      if (u_hasHeal > 0.5) {
        vec4 hm = texture2D(u_heal, v_uv);
        c = mix(c, blur, clamp(hm.r * u_target.z, 0.0, 1.0));
        c = mix(c, blur, clamp(hm.g * u_clothAmt, 0.0, 1.0));
      }

      float sw = skinWeight(c);
      if (u_hasSkinMask > 0.5) sw *= texture2D(u_skinMask, v_uv).r;
      sw = clamp(sw, 0.0, 1.0);

      // 频率分离磨皮：低频 + 高频 * 保留系数
      vec3 detail = c - blur;
      vec3 smooth = blur + detail * mix(1.0, u_skin.y, u_skin.x * sw);
      c = mix(c, smooth, sw > 0.001 ? 1.0 : 0.0);

      // 肤色统一 + 提亮
      vec3 h = rgb2hsl(c);
      float k = u_skin.z * sw;
      h.x = mix(h.x, u_target.x, k * 0.85);
      h.y = mix(h.y, u_target.y, k * 0.7);
      h.z = clamp(h.z + u_skin.w * sw, 0.0, 1.0);
      c = hsl2rgb(h);

      gl_FragColor = vec4(clamp(c, 0.0, 1.0), base.a);
    }`;

  /* ---------------- 仿制图章：按蒙版从偏移位置取样 ---------------- */
  const FS_CLONE = `
    precision highp float;
    varying vec2 v_uv;
    uniform sampler2D u_img;
    uniform sampler2D u_mask;
    uniform vec2 u_off;
    void main() {
      vec4 c = texture2D(u_img, v_uv);
      float m = clamp(texture2D(u_mask, v_uv).r, 0.0, 1.0);
      vec4 s = texture2D(u_img, clamp(v_uv - u_off, 0.001, 0.999));
      gl_FragColor = mix(c, s, m);
    }`;

  /* ---------------- 调色 ---------------- */
  const FS_GRADE = COMMON + `
    uniform sampler2D u_img;
    uniform sampler2D u_lut;
    uniform sampler2D u_mask;
    uniform sampler2D u_blur;
    uniform float u_hasMask;
    uniform float u_hasBlur;
    uniform float u_maskAmt;
    uniform float u_maskInv;

    uniform vec3 u_wb;      // temp, tint, -
    uniform vec4 u_light;   // exposure, contrast, highlights, shadows
    uniform vec2 u_light2;  // whites, blacks
    uniform vec2 u_color;   // saturation, vibrance
    uniform vec4 u_fx;      // clarity, sharpen, vignette, grain
    uniform float u_fade;
    uniform vec2 u_res;
    uniform vec3 u_hsl[8];
    uniform float u_hslC[8];
    uniform float u_skin;
    uniform float u_bypass;

    vec3 grade(vec3 c) {
      c.r *= 1.0 + u_wb.x * 0.22;
      c.b *= 1.0 - u_wb.x * 0.22;
      c.g *= 1.0 - u_wb.y * 0.12;

      c *= pow(2.0, u_light.x);
      c = clamp(c, 0.0, 4.0);

      float l = dot(c, LUMA);
      float hi = smoothstep(0.50, 1.00, l);
      float sh = 1.0 - smoothstep(0.00, 0.50, l);
      c += u_light.z * hi * 0.30;
      c += u_light.w * sh * 0.30;

      l = dot(c, LUMA);
      c += u_light2.x * smoothstep(0.65, 1.00, l) * 0.22;
      c += u_light2.y * (1.0 - smoothstep(0.00, 0.30, l)) * 0.22;

      c = (c - 0.5) * (1.0 + u_light.y * 0.85) + 0.5;
      c = clamp(c, 0.0, 1.0);

      vec3 hsl = rgb2hsl(c);
      float hueDeg = hsl.x * 360.0;
      float dh = 0.0, ds = 0.0, dl = 0.0;
      for (int i = 0; i < 8; i++) {
        float d = abs(mod(hueDeg - u_hslC[i] + 180.0, 360.0) - 180.0);
        float w = 1.0 - smoothstep(0.0, 48.0, d);
        dh += w * u_hsl[i].x;
        ds += w * u_hsl[i].y;
        dl += w * u_hsl[i].z;
      }
      if (u_skin > 0.5) {
        float sw = smoothstep(0.0, 12.0, hueDeg) * (1.0 - smoothstep(32.0, 52.0, hueDeg))
                 * smoothstep(0.08, 0.28, hsl.y);
        float k = 1.0 - 0.78 * sw;
        dh *= k; ds *= k; dl *= k;
      }
      hsl.x = fract(hsl.x + dh * 0.13);
      hsl.y = clamp(hsl.y * (1.0 + ds * 0.9), 0.0, 1.0);
      hsl.z = clamp(hsl.z * (1.0 + dl * 0.75), 0.0, 1.0);
      c = hsl2rgb(hsl);

      float l2 = dot(c, LUMA);
      c = mix(vec3(l2), c, 1.0 + u_color.x);
      float mx = max(c.r, max(c.g, c.b));
      float mn = min(c.r, min(c.g, c.b));
      float satNow = (mx - mn) / (mx + 1e-4);
      c = mix(vec3(l2), c, 1.0 + u_color.y * (1.0 - satNow));
      c = clamp(c, 0.0, 1.0);

      c.r = texture2D(u_lut, vec2(c.r, 0.5)).r;
      c.g = texture2D(u_lut, vec2(c.g, 0.5)).g;
      c.b = texture2D(u_lut, vec2(c.b, 0.5)).b;

      // 清晰度（中间调局部对比）/ 锐化（高频增强），需要低频参考
      if (u_hasBlur > 0.5) {
        vec3 b = texture2D(u_blur, v_uv).rgb;
        vec3 d = c - b;
        float mid = 1.0 - abs(dot(c, LUMA) - 0.5) * 2.0;
        c += d * u_fx.x * 0.9 * clamp(mid, 0.0, 1.0);
        c += d * u_fx.y * 1.6;
      }

      // 褪色：整体压对比并抬黑场
      c = mix(c, vec3(0.5) + (c - 0.5) * 0.82, u_fade * 0.6);

      // 暗角
      vec2 q = v_uv - 0.5;
      float rad = length(q) * 1.4142;
      c *= 1.0 - u_fx.z * smoothstep(0.35, 1.0, rad) * 0.9;

      // 颗粒
      if (u_fx.w > 0.001) {
        float n = fract(sin(dot(v_uv * u_res, vec2(12.9898, 78.233))) * 43758.5453);
        c += (n - 0.5) * u_fx.w * 0.14;
      }

      return clamp(c, 0.0, 1.0);
    }

    void main() {
      vec4 src = texture2D(u_img, v_uv);
      vec3 outc = src.rgb;
      if (u_bypass < 0.5) {
        vec3 g = grade(src.rgb);
        float m = u_maskAmt;
        if (u_hasMask > 0.5) {
          float mv = texture2D(u_mask, v_uv).r;
          m *= mix(mv, 1.0 - mv, u_maskInv);
        }
        outc = mix(src.rgb, g, clamp(m, 0.0, 1.0));
      }
      gl_FragColor = vec4(outc, src.a);
    }`;

  /* ---------------- GL 基础 ---------------- */
  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error('着色器编译失败: ' + gl.getShaderInfoLog(s));
    }
    return s;
  }

  function makeProgram(fsSrc) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fsSrc));
    gl.bindAttribLocation(p, 0, 'a_pos');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error('着色器链接失败: ' + gl.getProgramInfoLog(p));
    }
    const cache = {};
    return { p, u: name => (name in cache ? cache[name] : (cache[name] = gl.getUniformLocation(p, name))) };
  }

  function init(cv) {
    canvas = cv;
    gl = canvas.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: true })
      || canvas.getContext('experimental-webgl', { preserveDrawingBuffer: true });
    if (!gl) throw new Error('当前环境不支持 WebGL');

    P.warp = makeProgram(FS_WARP);
    P.blur = makeProgram(FS_BLUR);
    P.skin = makeProgram(FS_SKIN);
    P.clone = makeProgram(FS_CLONE);
    P.grade = makeProgram(FS_GRADE);

    quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    lutTex = makeTexture();
    setCurveLUT(null);
    return gl;
  }

  function makeTexture() {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  /* ---------------- FBO 池 ---------------- */
  function makeFbo(w, h) {
    const tex = makeTexture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, tex, w, h, used: false };
  }
  function acquire(w, h) {
    for (const p of pool) if (!p.used && p.w === w && p.h === h) { p.used = true; return p; }
    const p = makeFbo(w, h); p.used = true; pool.push(p); return p;
  }
  function releasePool() { pool.forEach(p => { p.used = false; }); }
  function disposePool() {
    pool.forEach(p => { gl.deleteTexture(p.tex); gl.deleteFramebuffer(p.fbo); });
    pool = [];
  }

  /* ---------------- 图像 ---------------- */
  function setImage(src) {
    const w = src.naturalWidth || src.videoWidth || src.width;
    const h = src.naturalHeight || src.videoHeight || src.height;
    imgW = w; imgH = h;
    if (!imgTex) imgTex = makeTexture();
    gl.bindTexture(gl.TEXTURE_2D, imgTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    disposePool();
    return { width: w, height: h };
  }

  /* ---------------- 蒙版 / 位移场 / 祛瑕 ---------------- */
  function maskTexture(maskCanvas, key) {
    if (!maskCanvas) return null;
    const k = key || maskCanvas;
    let t = maskTexCache.get(k);
    if (!t) {
      t = makeTexture();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, maskCanvas);
      maskTexCache.set(k, t);
    }
    return t;
  }
  function dropMaskTexture(key) {
    const t = maskTexCache.get(key);
    if (t) { gl.deleteTexture(t); maskTexCache.delete(key); }
  }

  /** field: Float32Array(grid*grid*2)，值域约 [-1,1] */
  function setLiquifyField(field, grid, scale) {
    if (!field) { if (fieldTex) { gl.deleteTexture(fieldTex); fieldTex = null; } return; }
    fieldScale = scale == null ? fieldScale : scale;
    const data = new Uint8Array(grid * grid * 4);
    for (let i = 0; i < grid * grid; i++) {
      const dx = Math.max(-1, Math.min(1, field[i * 2]));
      const dy = Math.max(-1, Math.min(1, field[i * 2 + 1]));
      data[i * 4]     = Math.round((dx * 0.5 + 0.5) * 255);
      data[i * 4 + 1] = Math.round((dy * 0.5 + 0.5) * 255);
      data[i * 4 + 2] = 128;
      data[i * 4 + 3] = 255;
    }
    if (!fieldTex) fieldTex = makeTexture();
    gl.bindTexture(gl.TEXTURE_2D, fieldTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, grid, grid, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  }

  function setHealMask(cv) {
    if (!cv) { if (healTex) { gl.deleteTexture(healTex); healTex = null; } return; }
    if (!healTex) healTex = makeTexture();
    gl.bindTexture(gl.TEXTURE_2D, healTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
  }

  /* ---------------- 曲线 → LUT ---------------- */
  function curveToArray(points, n = 256) {
    const out = new Float32Array(n);
    if (!points || points.length < 2) {
      for (let i = 0; i < n; i++) out[i] = i / (n - 1);
      return out;
    }
    const pts = points.slice().sort((a, b) => a[0] - b[0]);
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const m = xs.length;
    const d = [];
    for (let i = 0; i < m - 1; i++) d.push((ys[i + 1] - ys[i]) / Math.max(1e-6, xs[i + 1] - xs[i]));
    const t = new Array(m);
    t[0] = d[0]; t[m - 1] = d[m - 2];
    for (let i = 1; i < m - 1; i++) t[i] = (d[i - 1] + d[i]) / 2;
    for (let i = 0; i < m - 1; i++) {
      if (Math.abs(d[i]) < 1e-6) { t[i] = 0; t[i + 1] = 0; }
    }
    for (let i = 0; i < n; i++) {
      const x = i / (n - 1);
      if (x <= xs[0]) { out[i] = ys[0]; continue; }
      if (x >= xs[m - 1]) { out[i] = ys[m - 1]; continue; }
      let k = 0;
      while (k < m - 2 && x > xs[k + 1]) k++;
      const h = xs[k + 1] - xs[k];
      const s = (x - xs[k]) / h;
      const h00 = 2 * s * s * s - 3 * s * s + 1;
      const h10 = s * s * s - 2 * s * s + s;
      const h01 = -2 * s * s * s + 3 * s * s;
      const h11 = s * s * s - s * s;
      out[i] = h00 * ys[k] + h10 * h * t[k] + h01 * ys[k + 1] + h11 * h * t[k + 1];
    }
    return out;
  }

  function setCurveLUT(curve) {
    const n = 256;
    const data = new Uint8Array(n * 4);
    const c = curve || { rgb: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] };
    const m = curveToArray(c.rgb, n), r = curveToArray(c.r, n), g = curveToArray(c.g, n), b = curveToArray(c.b, n);
    for (let i = 0; i < n; i++) {
      const mm = Math.min(1, Math.max(0, m[i]));
      data[i * 4]     = Math.round(Math.min(1, Math.max(0, mm * r[i])) * 255);
      data[i * 4 + 1] = Math.round(Math.min(1, Math.max(0, mm * g[i])) * 255);
      data[i * 4 + 2] = Math.round(Math.min(1, Math.max(0, mm * b[i])) * 255);
      data[i * 4 + 3] = 255;
    }
    gl.bindTexture(gl.TEXTURE_2D, lutTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, n, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  }

  /* ---------------- 绘制 ---------------- */
  function norm(v, def) { return (v == null ? def : v) / 100; }

  function bindQuad() {
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  }

  function target(dst, w, h) {
    if (dst) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
      gl.viewport(0, 0, dst.w, dst.h);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
    }
  }

  function tex(unit, t, prog, name) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.uniform1i(prog.u(name), unit);
  }

  function passWarp(srcTex, dst, w, h) {
    const pr = P.warp;
    gl.useProgram(pr.p);
    target(dst, w, h);
    tex(0, srcTex, pr, 'u_img');
    tex(1, fieldTex, pr, 'u_field');
    gl.uniform1f(pr.u('u_scale'), fieldScale);
    bindQuad();
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function passBlur(srcTex, dst, w, h, dx, dy) {
    const pr = P.blur;
    gl.useProgram(pr.p);
    target(dst, w, h);
    tex(0, srcTex, pr, 'u_img');
    gl.uniform2f(pr.u('u_dir'), dx, dy);
    bindQuad();
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function passClone(srcTex, dst, w, h, clone) {
    const pr = P.clone;
    gl.useProgram(pr.p);
    target(dst, w, h);
    tex(0, srcTex, pr, 'u_img');
    tex(1, maskTexture(clone.mask, clone.key) || srcTex, pr, 'u_mask');
    gl.uniform2f(pr.u('u_off'), clone.dx || 0, clone.dy || 0);
    bindQuad();
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function passSkin(srcTex, blurTex, dst, w, h, skin) {
    const pr = P.skin;
    gl.useProgram(pr.p);
    target(dst, w, h);
    tex(0, srcTex, pr, 'u_img');
    tex(1, blurTex, pr, 'u_blur');
    tex(2, healTex || srcTex, pr, 'u_heal');
    gl.uniform1f(pr.u('u_hasHeal'), healTex ? 1 : 0);
    gl.uniform1f(pr.u('u_clothAmt'), (skin.cloth == null ? 100 : skin.cloth) / 100);
    const sm = skin.maskTex || null;
    tex(3, sm || srcTex, pr, 'u_skinMask');
    gl.uniform1f(pr.u('u_hasSkinMask'), sm ? 1 : 0);
    gl.uniform4f(pr.u('u_skin'),
      (skin.smooth || 0) / 100,
      skin.detailKeep == null ? 0.45 : skin.detailKeep,
      (skin.unify || 0) / 100,
      (skin.brighten || 0) / 200);
    gl.uniform4f(pr.u('u_target'),
      (skin.targetHue == null ? 22 : skin.targetHue) / 360,
      skin.targetSat == null ? 0.34 : skin.targetSat,
      (skin.heal == null ? 100 : skin.heal) / 100,
      1.0);
    gl.uniform1f(pr.u('u_radius'), skin.radius || 12);
    bindQuad();
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function passGrade(srcTex, dst, w, h, adj, layer, opt, blurTex) {
    const pr = P.grade;
    gl.useProgram(pr.p);
    target(dst, w, h);
    setCurveLUT(adj.curve);

    gl.uniform3f(pr.u('u_wb'), norm(adj.temp, 0), norm(adj.tint, 0), 0);
    gl.uniform4f(pr.u('u_light'),
      adj.exposure == null ? 0 : adj.exposure,
      norm(adj.contrast, 0), norm(adj.highlights, 0), norm(adj.shadows, 0));
    gl.uniform2f(pr.u('u_light2'), norm(adj.whites, 0), norm(adj.blacks, 0));
    gl.uniform2f(pr.u('u_color'), norm(adj.saturation, 0), norm(adj.vibrance, 0));
    gl.uniform4f(pr.u('u_fx'),
      norm(adj.clarity, 0), norm(adj.sharpen, 0), norm(adj.vignette, 0), norm(adj.grain, 0));
    gl.uniform1f(pr.u('u_fade'), norm(adj.fade, 0));
    gl.uniform2f(pr.u('u_res'), w, h);

    const hsl = new Float32Array(24), centers = new Float32Array(8);
    HSL_CHANNELS.forEach((ch, i) => {
      const v = (adj.hsl && adj.hsl[ch.id]) || { hue: 0, sat: 0, lum: 0 };
      hsl[i * 3] = norm(v.hue, 0);
      hsl[i * 3 + 1] = norm(v.sat, 0);
      hsl[i * 3 + 2] = norm(v.lum, 0);
      centers[i] = ch.hue;
    });
    gl.uniform3fv(pr.u('u_hsl[0]'), hsl);
    gl.uniform1fv(pr.u('u_hslC[0]'), centers);
    gl.uniform1f(pr.u('u_skin'), adj.skinProtect ? 1 : 0);
    gl.uniform1f(pr.u('u_bypass'), opt.bypass ? 1 : 0);

    tex(0, srcTex, pr, 'u_img');
    tex(1, lutTex, pr, 'u_lut');
    const maskTex = layer && layer.mask ? maskTexture(layer.mask, layer.maskKey) : null;
    tex(2, maskTex || srcTex, pr, 'u_mask');
    gl.uniform1f(pr.u('u_hasMask'), maskTex ? 1 : 0);
    gl.uniform1f(pr.u('u_maskAmt'), layer && layer.strength != null ? layer.strength : 1);
    gl.uniform1f(pr.u('u_maskInv'), layer && layer.invert ? 1 : 0);
    tex(3, blurTex || srcTex, pr, 'u_blur');
    gl.uniform1f(pr.u('u_hasBlur'), blurTex ? 1 : 0);

    bindQuad();
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /**
   * 渲染到目标（null = 主画布）。
   * opt: { bypass, skin:{...}, liquify:boolean, clone:{mask,key,dx,dy}, w, h, toFbo, finalFbo }
   */
  function render(layers, opt = {}) {
    if (!imgTex) return;
    const w = opt.w || canvas.width;
    const h = opt.h || canvas.height;
    releasePool();

    const list = layers || [];
    let src = imgTex;
    let blurTex = null;

    if (!opt.bypass) {
      if (opt.liquify && fieldTex) {
        const d = acquire(w, h);
        passWarp(src, d, w, h);
        src = d.tex;
      }
      if (opt.clones && opt.clones.length) {
        for (const cl of opt.clones) {
          if (!cl || !cl.mask) continue;
          const d = acquire(w, h);
          passClone(src, d, w, h, cl);
          src = d.tex;
        }
      }

      const sk = opt.skin;
      const needSkin = !!(sk && sk.enabled &&
        ((sk.smooth || 0) > 0 || (sk.unify || 0) > 0 || (sk.brighten || 0) > 0));
      const needHeal = !!healTex;
      const needFx = list.some(L => L.adjust &&
        (((L.adjust.clarity || 0) !== 0) || ((L.adjust.sharpen || 0) !== 0)));

      if (needSkin || needHeal || needFx) {
        const rad = Math.max(0.4, ((sk && sk.radius) || 12) / 1000);
        const b1 = acquire(w, h), b2 = acquire(w, h);
        passBlur(src, b1, w, h, rad / w * 3.0, 0);
        passBlur(b1.tex, b2, w, h, 0, rad / h * 3.0);
        blurTex = b2.tex;
        if (needSkin || needHeal) {
          const d = acquire(w, h);
          passSkin(src, blurTex, d, w, h, sk || NEUTRAL_SKIN);
          src = d.tex;
        }
      }
    }

    for (let i = 0; i < list.length; i++) {
      const L = list[i];
      const last = i === list.length - 1;
      if (last && opt.finalFbo) passGrade(src, opt.finalFbo, w, h, L.adjust, L, opt, blurTex);
      else if (last && !opt.toFbo) passGrade(src, null, w, h, L.adjust, L, opt, blurTex);
      else {
        const dst = acquire(w, h);
        passGrade(src, dst, w, h, L.adjust, L, opt, blurTex);
        src = dst.tex;
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** 全分辨率导出 */
  async function exportBlob(layers, type = 'image/jpeg', quality = 0.95, opt = {}) {
    const max = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    let w = imgW, h = imgH;
    if (Math.max(w, h) > max) {
      const k = max / Math.max(w, h);
      w = Math.round(w * k); h = Math.round(h * k);
    }
    const final = makeFbo(w, h);
    render(layers, { ...opt, w, h, toFbo: true, finalFbo: final, bypass: false });

    const px = new Uint8Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, final.fbo);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(final.fbo); gl.deleteTexture(final.tex);

    const off = document.createElement('canvas');
    off.width = w; off.height = h;
    off.getContext('2d').putImageData(flipY(px, w, h), 0, 0);
    return new Promise(res => off.toBlob(b => res(b), type, quality));
  }

  function flipY(px, w, h) {
    const out = new Uint8ClampedArray(px.length);
    const row = w * 4;
    for (let y = 0; y < h; y++) {
      out.set(px.subarray((h - 1 - y) * row, (h - y) * row), y * row);
    }
    return new ImageData(out, w, h);
  }

  function fitCanvas(cssW, cssH, dpr) {
    const k = Math.min(cssW / imgW, cssH / imgH);
    const w = Math.max(2, Math.round(imgW * k));
    const h = Math.max(2, Math.round(imgH * k));
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
  }

  function size() { return { w: imgW, h: imgH }; }
  function maxTexture() { return gl ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : 0; }
  function clearCaches() {
    maskTexCache.forEach(t => gl.deleteTexture(t));
    maskTexCache.clear();
    disposePool();
  }

  return {
    init, setImage, render, exportBlob, fitCanvas, setCurveLUT,
    maskTexture, dropMaskTexture, size, maxTexture, curveToArray,
    setLiquifyField, setHealMask, clearCaches,
    get gl() { return gl; }, get canvas() { return canvas; }
  };
})();
