export type UpscaleMode = 'off' | 'balanced' | 'anime';
export type UpscaleBackend = 'webgl2' | 'webgl1' | 'filter';

const VERT_WEBGL2 = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
out vec2 v_uv;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
  v_uv = a_uv;
}
`;

const FRAG_WEBGL2 = `#version 300 es
precision mediump float;
uniform sampler2D u_tex;
uniform vec2 u_texel;
uniform float u_sharpness;
uniform float u_edgeBoost;
in vec2 v_uv;
out vec4 fragColor;

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

void main() {
  vec3 a = texture(u_tex, v_uv + vec2(-u_texel.x, -u_texel.y)).rgb;
  vec3 b = texture(u_tex, v_uv + vec2(0.0,        -u_texel.y)).rgb;
  vec3 c = texture(u_tex, v_uv + vec2( u_texel.x, -u_texel.y)).rgb;
  vec3 d = texture(u_tex, v_uv + vec2(-u_texel.x,  0.0)).rgb;
  vec3 e = texture(u_tex, v_uv).rgb;
  vec3 f = texture(u_tex, v_uv + vec2( u_texel.x,  0.0)).rgb;
  vec3 g = texture(u_tex, v_uv + vec2(-u_texel.x,  u_texel.y)).rgb;
  vec3 h = texture(u_tex, v_uv + vec2(0.0,         u_texel.y)).rgb;
  vec3 i = texture(u_tex, v_uv + vec2( u_texel.x,  u_texel.y)).rgb;

  vec3 minRGB = min(min(min(d, e), min(f, b)), h) + min(min(a, c), min(g, i));
  vec3 maxRGB = max(max(max(d, e), max(f, b)), h) + max(max(a, c), max(g, i));
  vec3 amp = sqrt(clamp(min(minRGB, 2.0 - maxRGB) / max(maxRGB, vec3(1e-5)), 0.0, 1.0));
  vec3 w = amp * (-1.0 / mix(8.0, 5.0, clamp(u_sharpness, 0.0, 1.0)));
  vec3 casColor = clamp(((b + d + f + h) * w + e) / (1.0 + 4.0 * w), 0.0, 1.0);

  if (u_edgeBoost > 0.0) {
    float gx = -luma(a) - 2.0 * luma(d) - luma(g) + luma(c) + 2.0 * luma(f) + luma(i);
    float gy = -luma(a) - 2.0 * luma(b) - luma(c) + luma(g) + 2.0 * luma(h) + luma(i);
    float edge = clamp(sqrt(gx * gx + gy * gy), 0.0, 1.0);
    vec3 detail = casColor - (b + d + f + h) * 0.25;
    casColor = clamp(casColor + detail * edge * u_edgeBoost, 0.0, 1.0);
  }
  fragColor = vec4(casColor, 1.0);
}
`;

const VERT_WEBGL1 = `
attribute vec2 a_pos;
attribute vec2 a_uv;
varying vec2 v_uv;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
  v_uv = a_uv;
}
`;

const FRAG_WEBGL1 = `
precision mediump float;
uniform sampler2D u_tex;
uniform vec2 u_texel;
uniform float u_sharpness;
uniform float u_edgeBoost;
varying vec2 v_uv;

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

void main() {
  vec3 a = texture2D(u_tex, v_uv + vec2(-u_texel.x, -u_texel.y)).rgb;
  vec3 b = texture2D(u_tex, v_uv + vec2(0.0,        -u_texel.y)).rgb;
  vec3 c = texture2D(u_tex, v_uv + vec2( u_texel.x, -u_texel.y)).rgb;
  vec3 d = texture2D(u_tex, v_uv + vec2(-u_texel.x,  0.0)).rgb;
  vec3 e = texture2D(u_tex, v_uv).rgb;
  vec3 f = texture2D(u_tex, v_uv + vec2( u_texel.x,  0.0)).rgb;
  vec3 g = texture2D(u_tex, v_uv + vec2(-u_texel.x,  u_texel.y)).rgb;
  vec3 h = texture2D(u_tex, v_uv + vec2(0.0,         u_texel.y)).rgb;
  vec3 i = texture2D(u_tex, v_uv + vec2( u_texel.x,  u_texel.y)).rgb;

  vec3 minRGB = min(min(min(d, e), min(f, b)), h) + min(min(a, c), min(g, i));
  vec3 maxRGB = max(max(max(d, e), max(f, b)), h) + max(max(a, c), max(g, i));
  vec3 amp = sqrt(clamp(min(minRGB, 2.0 - maxRGB) / max(maxRGB, vec3(1e-5)), 0.0, 1.0));
  vec3 w = amp * (-1.0 / mix(8.0, 5.0, clamp(u_sharpness, 0.0, 1.0)));
  vec3 casColor = clamp(((b + d + f + h) * w + e) / (1.0 + 4.0 * w), 0.0, 1.0);

  if (u_edgeBoost > 0.0) {
    float gx = -luma(a) - 2.0 * luma(d) - luma(g) + luma(c) + 2.0 * luma(f) + luma(i);
    float gy = -luma(a) - 2.0 * luma(b) - luma(c) + luma(g) + 2.0 * luma(h) + luma(i);
    float edge = clamp(sqrt(gx * gx + gy * gy), 0.0, 1.0);
    vec3 detail = casColor - (b + d + f + h) * 0.25;
    casColor = clamp(casColor + detail * edge * u_edgeBoost, 0.0, 1.0);
  }
  gl_FragColor = vec4(casColor, 1.0);
}
`;

function compileShader(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  type: number,
  src: string,
  label: string
): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    console.warn(`[GPU Upscaler] ${label} shader compile failed:`, gl.getShaderInfoLog(sh));
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

export interface GpuUpscalerHandle {
  backend: UpscaleBackend;
  renderFrame: () => void;
  setMode: (mode: UpscaleMode) => void;
  setCoverFit: (cover: boolean) => void;
  destroy: () => void;
}

export function getCssFilterForMode(mode: UpscaleMode): string {
  if (mode === 'balanced') {
    return 'url(#lb-sharpen-balanced) contrast(1.06) saturate(1.05)';
  }
  if (mode === 'anime') {
    return 'url(#lb-sharpen-anime) contrast(1.1) saturate(1.1)';
  }
  return 'none';
}

export function createGpuUpscaler(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  initialMode: UpscaleMode,
  initialCoverFit: boolean
): GpuUpscalerHandle | null {
  let gl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  let backend: 'webgl2' | 'webgl1' = 'webgl2';

  try {
    gl = canvas.getContext('webgl2', { alpha: false, depth: false, stencil: false });
  } catch (err) {
    console.warn('[GPU Upscaler] WebGL2 context error:', err);
  }

  if (!gl) {
    backend = 'webgl1';
    try {
      gl =
        canvas.getContext('webgl', { alpha: false, depth: false, stencil: false }) ||
        (canvas.getContext('experimental-webgl') as WebGLRenderingContext | null);
    } catch (err) {
      console.warn('[GPU Upscaler] WebGL1 context error:', err);
    }
  }

  if (!gl) {
    console.warn('[GPU Upscaler] Neither WebGL2 nor WebGL1 available; falling back to CSS/SVG filter.');
    return null;
  }

  const buildProgram = (isGl2: boolean): WebGLProgram | null => {
    const vs = compileShader(
      gl!,
      gl!.VERTEX_SHADER,
      isGl2 ? VERT_WEBGL2 : VERT_WEBGL1,
      isGl2 ? 'webgl2-vert' : 'webgl1-vert'
    );
    const fs = compileShader(
      gl!,
      gl!.FRAGMENT_SHADER,
      isGl2 ? FRAG_WEBGL2 : FRAG_WEBGL1,
      isGl2 ? 'webgl2-frag' : 'webgl1-frag'
    );
    if (!vs || !fs) {
      if (vs) gl!.deleteShader(vs);
      if (fs) gl!.deleteShader(fs);
      return null;
    }
    const prog = gl!.createProgram();
    if (!prog) {
      gl!.deleteShader(vs);
      gl!.deleteShader(fs);
      return null;
    }
    gl!.attachShader(prog, vs);
    gl!.attachShader(prog, fs);
    gl!.linkProgram(prog);
    gl!.deleteShader(vs);
    gl!.deleteShader(fs);
    if (!gl!.getProgramParameter(prog, gl!.LINK_STATUS)) {
      console.warn(`[GPU Upscaler] ${isGl2 ? 'WebGL2' : 'WebGL1'} link failed:`, gl!.getProgramInfoLog(prog));
      gl!.deleteProgram(prog);
      return null;
    }
    return prog;
  };

  let program = buildProgram(backend === 'webgl2');
  if (!program && backend === 'webgl2') {
    backend = 'webgl1';
    program = buildProgram(false);
  }
  if (!program) return null;

  const vbo = gl.createBuffer();
  const tex = gl.createTexture();
  if (!vbo || !tex) {
    gl.deleteProgram(program);
    return null;
  }

  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([
      -1, -1, 0, 1,
       1, -1, 1, 1,
      -1,  1, 0, 0,
       1,  1, 1, 0,
    ]),
    gl.STATIC_DRAW
  );

  const aPos = gl.getAttribLocation(program, 'a_pos');
  const aUv = gl.getAttribLocation(program, 'a_uv');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
  gl.enableVertexAttribArray(aUv);
  gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 16, 8);

  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  const uTex = gl.getUniformLocation(program, 'u_tex');
  const uTexel = gl.getUniformLocation(program, 'u_texel');
  const uSharp = gl.getUniformLocation(program, 'u_sharpness');
  const uEdge = gl.getUniformLocation(program, 'u_edgeBoost');

  let mode: UpscaleMode = initialMode;
  let coverFit = initialCoverFit;
  let destroyed = false;

  const renderFrame = () => {
    if (destroyed || mode === 'off' || !gl || !program) return;
    if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.max(1, Math.round((canvas.clientWidth || window.innerWidth) * dpr));
    const targetH = Math.max(1, Math.round((canvas.clientHeight || window.innerHeight) * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const vidAspect = video.videoWidth / video.videoHeight;
    const dstAspect = targetW / targetH;
    let vpW = targetW;
    let vpH = targetH;
    if (coverFit) {
      if (vidAspect > dstAspect) vpW = Math.round(targetH * vidAspect);
      else vpH = Math.round(targetW / vidAspect);
    } else {
      if (vidAspect > dstAspect) vpH = Math.round(targetW / vidAspect);
      else vpW = Math.round(targetH * vidAspect);
    }
    const vpX = Math.round((targetW - vpW) / 2);
    const vpY = Math.round((targetH - vpH) / 2);

    gl.viewport(0, 0, targetW, targetH);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.viewport(vpX, vpY, vpW, vpH);

    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(aUv);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 16, 8);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
    } catch {
      return;
    }

    gl.uniform1i(uTex, 0);
    gl.uniform2f(uTexel, 1 / video.videoWidth, 1 / video.videoHeight);
    gl.uniform1f(uSharp, mode === 'anime' ? 0.92 : 0.65);
    gl.uniform1f(uEdge, mode === 'anime' ? 0.42 : 0.14);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };

  return {
    backend,
    renderFrame,
    setMode: (next: UpscaleMode) => {
      mode = next;
    },
    setCoverFit: (next: boolean) => {
      coverFit = next;
    },
    destroy: () => {
      destroyed = true;
      gl?.deleteTexture(tex);
      gl?.deleteBuffer(vbo);
      gl?.deleteProgram(program!);
    },
  };
}
