/* The patch of beach whose palm shadows are baked in Blender (world metres).
 * The baked map covers x0..x0+w and z0..z0+d; u = (x - x0) / w, v = (z - z0) / d. */
export const BAKE_REGION = { x0: 10.0, z0: -78.0, w: 64.0, d: 102.0 };
