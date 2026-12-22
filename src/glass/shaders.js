/**
 * The glass optics. Adapted from liquid-glass-studio by Charles Yin (MIT, see
 * LICENSE-liquid-glass-studio.txt): https://github.com/iyinchao/liquid-glass-studio
 * Kept from the project: the light bending at the edge (Snell's law), the colour split, the
 * edge light (fresnel), the two coloured glints (glare, worked out in LCH) and the soft blur.
 * Its colour functions come from https://github.com/Rachmanin0xFF/GLSL-Color-Functions
 *
 * Changed for this page: many panels of any size instead of one, the light comes from where the
 * sun is in the film, and the middle of the glass dims itself when the sea behind it is bright,
 * so the words on it can always be read (see "calm" below).
 */
export const VERT = `#version 300 es
in vec2 a_pos;
uniform vec4 u_slice; // part of the panel being drawn, in page pixels: x, y, width, height
out vec2 v_uv;
out vec2 v_px;        // place inside the panel, in page pixels, y down
void main() {
  v_uv = a_pos;
  v_px = u_slice.xy + vec2(a_pos.x, 1.0 - a_pos.y) * u_slice.zw;
  gl_Position = vec4(a_pos * 2.0 - 1.0, 0.0, 1.0);
}`;

// Four soft taps: a quarter-size copy without shimmer
export const SHRINK = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_tex;
uniform vec2 u_step;
out vec4 fragColor;
void main() {
  fragColor = 0.25 * (texture(u_tex, v_uv + u_step) + texture(u_tex, v_uv - u_step)
    + texture(u_tex, v_uv + vec2(u_step.x, -u_step.y)) + texture(u_tex, v_uv - vec2(u_step.x, -u_step.y)));
}`;

// Gaussian blur, one direction at a time
export const BLUR = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_tex;
uniform vec2 u_step;
uniform float u_sigma;
out vec4 fragColor;
void main() {
  vec4 color = texture(u_tex, v_uv);
  float sum = 1.0;
  int radius = int(ceil(u_sigma * 2.6));
  for (int i = 1; i <= 24; i++) {
    if (i > radius) break;
    float distance = float(i) / u_sigma;
    float w = exp(-0.5 * distance * distance);
    color += (texture(u_tex, v_uv + u_step * float(i)) + texture(u_tex, v_uv - u_step * float(i))) * w;
    sum += 2.0 * w;
  }
  fragColor = color / sum;
}`;

export const GLASS = `#version 300 es
precision highp float;
const float N_R = 1.0 - 0.02;
const float N_G = 1.0;
const float N_B = 1.0 + 0.02;

in vec2 v_px;
uniform sampler2D u_bg;        // the film
uniform sampler2D u_blurredBg; // the film, softened
uniform sampler2D u_mood;      // the film, very soft: how bright it is around here
uniform vec2 u_size;           // the panel
uniform float u_radius;
uniform vec2 u_origin;         // the panel's top left corner in the window
uniform vec4 u_film;           // where the film sits in the window: left, top, width, height
uniform vec2 u_sun;            // the sun in the window
uniform float u_dpr;
uniform float u_refThickness;
uniform float u_refDistance;
uniform float u_refFactor;
uniform float u_refDispersion;
uniform float u_refFresnelRange;
uniform float u_refFresnelFactor;
uniform float u_refFresnelHardness;
uniform float u_glareRange;
uniform float u_glareConvergence;
uniform float u_glareOppositeFactor;
uniform float u_glareFactor;
uniform float u_glareHardness;
uniform vec4 u_tint;
uniform float u_lens;          // how much the flat middle magnifies
uniform float u_frost;         // 0 clear, 1 soft
uniform float u_calm;          // the brightest the middle may get (0 to 1, linear light)
uniform float u_rich;          // colour kept strong where the glass dims
uniform float u_smooth;        // film copy used at the bent edge: a touch smoother, so it flows instead of streaking
uniform vec3 u_drop;           // last touch: x, y, seconds ago (negative: none)
out vec4 fragColor;

float safeAsin(float x) { return asin(clamp(x, -1.0, 1.0)); }

const vec3 D65_WHITE = vec3(0.95045592705, 1.0, 1.08905775076);
const mat3 RGB_TO_XYZ_M = mat3(0.4124, 0.3576, 0.1805, 0.2126, 0.7152, 0.0722, 0.0193, 0.1192, 0.9505);
const mat3 XYZ_TO_RGB_M = mat3(3.2406255, -1.537208, -0.4986286, -0.9689307, 1.8757561, 0.0415175, 0.0557101, -0.2040211, 1.0569959);
float UNCOMPAND_SRGB(float a) { return a > 0.04045 ? pow((a + 0.055) / 1.055, 2.4) : a / 12.92; }
float COMPAND_RGB(float a) { return a <= 0.0031308 ? 12.92 * a : 1.055 * pow(a, 0.41666666666) - 0.055; }
vec3 SRGB_TO_RGB(vec3 c) { return vec3(UNCOMPAND_SRGB(c.x), UNCOMPAND_SRGB(c.y), UNCOMPAND_SRGB(c.z)); }
vec3 RGB_TO_SRGB(vec3 c) { return vec3(COMPAND_RGB(c.x), COMPAND_RGB(c.y), COMPAND_RGB(c.z)); }
float XYZ_TO_LAB_F(float x) { return x > 0.00885645167 ? pow(x, 0.333333333) : 7.78703703704 * x + 0.13793103448; }
float LAB_TO_XYZ_F(float x) { return x > 0.206897 ? x * x * x : 0.12841854934 * (x - 0.137931034); }
vec3 SRGB_TO_LCH(vec3 srgb) {
  vec3 xyz = SRGB_TO_RGB(srgb) * RGB_TO_XYZ_M / D65_WHITE;
  xyz = vec3(XYZ_TO_LAB_F(xyz.x), XYZ_TO_LAB_F(xyz.y), XYZ_TO_LAB_F(xyz.z));
  vec3 lab = vec3(116.0 * xyz.y - 16.0, 500.0 * (xyz.x - xyz.y), 200.0 * (xyz.y - xyz.z));
  return vec3(lab.x, length(lab.yz), atan(lab.z, lab.y));
}
vec3 LCH_TO_SRGB(vec3 lch) {
  vec3 lab = vec3(lch.x, lch.y * cos(lch.z), lch.y * sin(lch.z));
  float w = (lab.x + 16.0) / 116.0;
  vec3 xyz = D65_WHITE * vec3(LAB_TO_XYZ_F(w + lab.y / 500.0), LAB_TO_XYZ_F(w), LAB_TO_XYZ_F(w - lab.z / 200.0));
  return clamp(RGB_TO_SRGB(max(xyz * XYZ_TO_RGB_M, 0.0)), 0.0, 1.0);
}
float light(vec3 linear) { return dot(linear, vec3(0.2126, 0.7152, 0.0722)); }

vec2 filmUv(vec2 win) { return clamp((win - u_film.xy) / u_film.zw, 0.001, 0.999); }

// Red, green and blue bend by slightly different amounts, as in real glass
vec3 getTextureDispersion(vec2 win, float mixRate, float inner, vec2 offset, float factor) {
  vec2 r = filmUv(win + offset * (1.0 - (N_R - 1.0) * factor));
  vec2 g = filmUv(win + offset * (1.0 - (N_G - 1.0) * factor));
  vec2 b = filmUv(win + offset * (1.0 - (N_B - 1.0) * factor));
  float level = u_smooth * (1.0 - inner);
  vec3 sharp = vec3(textureLod(u_bg, r, level).r, textureLod(u_bg, g, level).g, textureLod(u_bg, b, level).b);
  vec3 soft = vec3(texture(u_blurredBg, r).r, texture(u_blurredBg, g).g, texture(u_blurredBg, b).b);
  return mix(sharp, soft, mixRate);
}

float rim(float d, float range, float hardness) {
  return clamp(pow(max(1.0 + d / 1500.0 * pow(500.0 / range, 2.0) + hardness, 0.0), 5.0), 0.0, 1.0);
}

void main() {
  vec2 middle = u_size * 0.5;
  vec2 p = v_px - middle;
  float radius = min(u_radius, min(middle.x, middle.y));
  vec2 q = abs(p) - (middle - radius);
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
  float coverage = 1.0 - smoothstep(0.0, 1.1 / u_dpr, d);
  if (coverage <= 0.0) { fragColor = vec4(0.0); return; }
  float nmerged = max(-d, 0.0);
  vec2 normal = q.x > 0.0 && q.y > 0.0 ? normalize(q) : (q.x > q.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
  normal *= vec2(p.x < 0.0 ? -1.0 : 1.0, p.y < 0.0 ? -1.0 : 1.0);

  // how far the edge of the glass bends what is behind it
  float x_R_ratio = 1.0 - nmerged / u_refThickness;
  float thetaI = safeAsin(x_R_ratio * x_R_ratio);
  float thetaT = safeAsin(1.0 / u_refFactor * sin(thetaI));
  float edgeFactor = nmerged >= u_refThickness ? 0.0 : -tan(thetaT - thetaI);
  float inner = smoothstep(0.0, 1.0, nmerged / u_refThickness);

  vec2 look = middle + p * (1.0 - u_lens);
  if (u_drop.z >= 0.0) { // a touch sends one ring through the glass
    vec2 away = v_px - u_drop.xy;
    float ring = length(away) - u_drop.z * 460.0;
    look += normalize(away + 0.0001) * 10.0 * sin(ring * 0.13) * exp(-ring * ring / 1100.0) * exp(-u_drop.z * 2.4);
  }
  vec2 win = u_origin + look;
  vec3 color = getTextureDispersion(win, u_frost * inner, inner, -normal * edgeFactor * u_refDistance, u_refDispersion);

  // Calm: when it is bright behind the words, dim this part of the glass evenly (like sunglasses),
  // so the picture stays and pale words keep a strong contrast. The edge keeps more of its light.
  float room = mix(u_calm * 3.4, u_calm, smoothstep(0.0, 1.0, nmerged / (u_refThickness * 1.5)));
  vec3 linear = SRGB_TO_RGB(color);
  float around = light(SRGB_TO_RGB(texture(u_mood, filmUv(win)).rgb));
  float dim = min(1.0, room / max(around, 0.0001));
  // the sun itself, seen through dark glass, is a warm glow and not a grey spot
  linear *= mix(vec3(1.0), vec3(1.0, 0.56, 0.3), smoothstep(0.45, 0.95, light(linear)) * (1.0 - dim));
  linear *= dim;
  float here = light(linear);
  float over = max(here - room, 0.0);
  linear *= (min(here, room) + over / (1.0 + over / (room * 0.4))) / max(here, 0.0001);
  linear = max(mix(vec3(light(linear)), linear, u_rich), 0.0);
  vec3 refracted = RGB_TO_SRGB(linear);
  // the more it dims, the rosier it gets: dimmed yellow alone would look like mud
  color = mix(refracted, u_tint.rgb, u_tint.a + 0.3 * (1.0 - dim) * inner);

  // the edge catches the light
  float fresnelFactor = rim(d, u_refFresnelRange, u_refFresnelHardness);
  vec3 fresnelTintLCH = SRGB_TO_LCH(mix(vec3(1.0), u_tint.rgb, u_tint.a * 0.5));
  color = mix(color, LCH_TO_SRGB(fresnelTintLCH), fresnelFactor * u_refFresnelFactor * 0.7);

  // two glints: on the side that faces the sun, and where its light leaves the glass again
  float glareGeoFactor = rim(d, u_glareRange, u_glareHardness);
  float facing = dot(normal, normalize(u_sun - (u_origin + v_px) + 0.0001));
  float glareAngleFactor = facing * facing * 1.2 * (facing < 0.0 ? u_glareOppositeFactor : 1.0) * u_glareFactor;
  glareAngleFactor = clamp(pow(glareAngleFactor, 0.1 + u_glareConvergence * 2.0), 0.0, 1.0);
  float glare = glareAngleFactor * glareGeoFactor;
  vec3 glareTintLCH = SRGB_TO_LCH(mix(refracted, u_tint.rgb, u_tint.a * 0.5));
  glareTintLCH.x = clamp(glareTintLCH.x + 150.0 * glare, 0.0, 100.0);
  glareTintLCH.y += 30.0 * glare;
  color = mix(color, LCH_TO_SRGB(glareTintLCH), glare);

  // a hair of noise, so the dark parts never show bands
  color += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  fragColor = vec4(clamp(color, 0.0, 1.0) * coverage, coverage);
}`;
