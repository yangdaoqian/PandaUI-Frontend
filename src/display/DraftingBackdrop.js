import * as THREE from 'three'

// Keep the model-space grid and colored axes available for drafting. Thin the
// two grid line layers visually so dense subdivisions do not dominate the sheet.
export function setDraftingGridContrast (grid, drafting) {
  grid.children.forEach((line, index) => {
    if (!line.isLineSegments) return
    line.material.transparent = drafting
    line.material.opacity = drafting ? (index === 0 ? 0.14 : 0.32) : 1
  })
}

// Draw in clip space so camera motion and model units never move the paper
// or change its line weights. Only the dedicated background scene owns this quad.
export function createDraftingBackdrop () {
  const material = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, toneMapped: false,
    uniforms: { viewport: { value: new THREE.Vector2(1, 1) } },
    vertexShader: `
      varying vec2 sheetUv;
      void main() {
        sheetUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`,
    fragmentShader: `
      uniform vec2 viewport;
      varying vec2 sheetUv;
      float hairline(float distancePx) {
        return 1.0 - smoothstep(0.0, 0.85, abs(distancePx));
      }
      void main() {
        vec2 p = (sheetUv - vec2(0.54, 0.52)) * viewport;
        float unit = min(viewport.x, viewport.y);
        float radius = length(p);
        vec3 paper = mix(vec3(0.943, 0.927, 0.901), vec3(0.985, 0.977, 0.963),
                         smoothstep(0.0, 0.8, sheetUv.y));
        float angle = atan(p.y, p.x + 0.0001);
        float dash = smoothstep(-0.2, 0.2, cos(angle * 96.0));
        float inner = hairline(radius - unit * 0.34) * dash;
        float outer = hairline(radius - unit * 0.67);
        vec2 axes = abs(p);
        float marks = max(hairline(axes.x) * step(abs(axes.y - unit * 0.34), 4.0),
                          hairline(axes.y) * step(abs(axes.x - unit * 0.34), 4.0));
        vec3 ink = vec3(0.55, 0.52, 0.48);
        paper = mix(paper, ink, 0.20 * max(inner, outer));
        paper = mix(paper, vec3(0.83, 0.39, 0.23), 0.44 * marks);
        gl_FragColor = vec4(paper, 1.0);
      }`
  })
  const backdrop = new THREE.Mesh(new THREE.PlaneBufferGeometry(2, 2), material)
  backdrop.frustumCulled = false
  backdrop.renderOrder = -Infinity
  return backdrop
}
