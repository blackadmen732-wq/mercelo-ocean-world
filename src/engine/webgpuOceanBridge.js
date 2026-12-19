/**
 * WebGPU Capability Probe & Renderer Selection Bridge.
 *
 * Probes `navigator.gpu` for a real hardware WebGPU adapter (distinguishing hardware
 * GPUs from software fallback adapters) so WebGPU-capable desktops can opt into
 * GPU-compute FFT cascades (`three/webgpu` + Poseidon), while automatically falling
 * back to our zero-NaN WebGL2 ocean pipeline on Safari, older mobile GPUs, and
 * software renderers without crashing.
 */

export async function probeGraphicsBackend() {
  if (typeof navigator === 'undefined' || !('gpu' in navigator)) {
    return { mode: 'webgl2', label: 'WebGL2 Fallback', hasWebGPU: false };
  }
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) {
      return { mode: 'webgl2', label: 'WebGL2 Fallback', hasWebGPU: false };
    }
    const info = adapter.info || {};
    const isSoftware = Boolean(adapter.isFallbackAdapter) || /swiftshader|llvmpipe/i.test(info.description || '');
    if (isSoftware) {
      return { mode: 'webgl2', label: 'WebGL2 Fallback', hasWebGPU: false };
    }
    return {
      mode: 'webgpu-ready',
      label: `WebGPU Hardware (${info.vendor || 'GPU'}) · Unified`,
      hasWebGPU: true,
      adapter,
    };
  } catch {
    return { mode: 'webgl2', label: 'WebGL2 Fallback', hasWebGPU: false };
  }
}
