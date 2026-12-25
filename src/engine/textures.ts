import * as THREE from 'three';

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

export interface ProceduralTextures {
  highwayAlbedo: THREE.CanvasTexture;
  highwayRoughness: THREE.CanvasTexture;
  sustainChevron: THREE.CanvasTexture;
  glowSprite: THREE.CanvasTexture;
  horizonFlare: THREE.CanvasTexture;
  ringShockwave: THREE.CanvasTexture;
  hexGrid: THREE.CanvasTexture;
  nebulaSky: THREE.CanvasTexture;
  sparkle: THREE.CanvasTexture;
  dispose: () => void;
}

export function buildProceduralTextures(maxAnisotropy: number): ProceduralTextures {
  // 1. Reflective obsidian highway surface albedo (4 illuminated lanes with subtle tech lines)
  const [hwC, hwCtx] = createCanvas(512, 512);
  hwCtx.fillStyle = '#060712';
  hwCtx.fillRect(0, 0, 512, 512);

  // Subtle brushed longitudinal sheen per lane
  for (let lane = 0; lane < 4; lane++) {
    const x0 = lane * 128;
    const grad = hwCtx.createLinearGradient(x0, 0, x0 + 128, 0);
    const tint =
      lane === 0
        ? 'rgba(0, 229, 255, 0.10)'
        : lane === 1
          ? 'rgba(168, 85, 247, 0.10)'
          : lane === 2
            ? 'rgba(255, 42, 157, 0.10)'
            : 'rgba(59, 130, 246, 0.10)';
    grad.addColorStop(0, tint);
    grad.addColorStop(0.18, 'rgba(14, 16, 36, 0.05)');
    grad.addColorStop(0.5, 'rgba(28, 32, 68, 0.12)');
    grad.addColorStop(0.82, 'rgba(14, 16, 36, 0.05)');
    grad.addColorStop(1, tint);
    hwCtx.fillStyle = grad;
    hwCtx.fillRect(x0, 0, 128, 512);

    // Subtle center track guide dash
    hwCtx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    hwCtx.fillRect(x0 + 62, 0, 4, 512);
  }

  // Horizontal micro-grid scan lines
  for (let y = 0; y < 512; y += 32) {
    hwCtx.fillStyle = y % 128 === 0 ? 'rgba(180, 200, 255, 0.18)' : 'rgba(120, 140, 220, 0.07)';
    hwCtx.fillRect(0, y, 512, y % 128 === 0 ? 3 : 1);
  }

  // Subtle metallic micro streaks
  hwCtx.fillStyle = 'rgba(255,255,255,0.02)';
  for (let i = 0; i < 60; i++) {
    const x = (i * 89) % 512;
    hwCtx.fillRect(x, 0, 2, 512);
  }

  // Crisp divider lines between lanes
  const dividerXs = [0, 128, 256, 384, 510];
  for (const dx of dividerXs) {
    hwCtx.fillStyle = dx === 0 || dx >= 508 ? 'rgba(180, 230, 255, 0.55)' : 'rgba(180, 160, 255, 0.35)';
    hwCtx.fillRect(dx, 0, dx === 0 || dx >= 508 ? 4 : 3, 512);
  }

  const highwayAlbedo = new THREE.CanvasTexture(hwC);
  highwayAlbedo.colorSpace = THREE.SRGBColorSpace;
  highwayAlbedo.wrapS = THREE.ClampToEdgeWrapping;
  highwayAlbedo.wrapT = THREE.RepeatWrapping;
  highwayAlbedo.repeat.set(1, 7);
  highwayAlbedo.anisotropy = maxAnisotropy;

  // 2. Highway roughness map (glossy center tracks, satin dividers)
  const [hrC, hrCtx] = createCanvas(256, 256);
  hrCtx.fillStyle = '#2c2c2c'; // glossy reflective asphalt
  hrCtx.fillRect(0, 0, 256, 256);
  for (let lane = 0; lane < 4; lane++) {
    const x0 = lane * 64;
    const g = hrCtx.createLinearGradient(x0, 0, x0 + 64, 0);
    g.addColorStop(0, '#5a5a5a');
    g.addColorStop(0.5, '#1a1a1a');
    g.addColorStop(1, '#5a5a5a');
    hrCtx.fillStyle = g;
    hrCtx.fillRect(x0, 0, 64, 256);
  }
  const highwayRoughness = new THREE.CanvasTexture(hrC);
  highwayRoughness.wrapS = THREE.ClampToEdgeWrapping;
  highwayRoughness.wrapT = THREE.RepeatWrapping;
  highwayRoughness.repeat.set(1, 7);
  highwayRoughness.anisotropy = maxAnisotropy;

  // 3. Sustain ribbon chevron pattern (white so vertex/material color tints cleanly)
  const [scC, scCtx] = createCanvas(128, 256);
  scCtx.clearRect(0, 0, 128, 256);
  const sideGrad = scCtx.createLinearGradient(0, 0, 128, 0);
  sideGrad.addColorStop(0, 'rgba(255,255,255,0.95)');
  sideGrad.addColorStop(0.14, 'rgba(255,255,255,0.48)');
  sideGrad.addColorStop(0.5, 'rgba(255,255,255,0.34)');
  sideGrad.addColorStop(0.86, 'rgba(255,255,255,0.48)');
  sideGrad.addColorStop(1, 'rgba(255,255,255,0.95)');
  scCtx.fillStyle = sideGrad;
  scCtx.fillRect(0, 0, 128, 256);

  // Crisp glowing forward chevrons
  scCtx.strokeStyle = 'rgba(255,255,255,0.95)';
  scCtx.lineWidth = 10;
  scCtx.lineCap = 'round';
  scCtx.lineJoin = 'round';
  for (let y = 32; y < 256; y += 64) {
    scCtx.beginPath();
    scCtx.moveTo(26, y - 16);
    scCtx.lineTo(64, y + 16);
    scCtx.lineTo(102, y - 16);
    scCtx.stroke();
  }
  const sustainChevron = new THREE.CanvasTexture(scC);
  sustainChevron.colorSpace = THREE.SRGBColorSpace;
  sustainChevron.wrapS = THREE.ClampToEdgeWrapping;
  sustainChevron.wrapT = THREE.RepeatWrapping;
  sustainChevron.anisotropy = maxAnisotropy;

  // 4. Radial soft glow sprite
  const [glC, glCtx] = createCanvas(256, 256);
  const glGrad = glCtx.createRadialGradient(128, 128, 4, 128, 128, 124);
  glGrad.addColorStop(0, 'rgba(255,255,255,1.0)');
  glGrad.addColorStop(0.22, 'rgba(255,255,255,0.75)');
  glGrad.addColorStop(0.5, 'rgba(255,255,255,0.22)');
  glGrad.addColorStop(1, 'rgba(255,255,255,0.0)');
  glCtx.fillStyle = glGrad;
  glCtx.fillRect(0, 0, 256, 256);
  const glowSprite = new THREE.CanvasTexture(glC);
  glowSprite.colorSpace = THREE.SRGBColorSpace;

  // 5. Horizon core anamorphic flare
  const [hfC, hfCtx] = createCanvas(512, 256);
  const hfRad = hfCtx.createRadialGradient(256, 128, 6, 256, 128, 128);
  hfRad.addColorStop(0, 'rgba(255,255,255,1)');
  hfRad.addColorStop(0.18, 'rgba(205,240,255,0.82)');
  hfRad.addColorStop(0.45, 'rgba(175,80,255,0.35)');
  hfRad.addColorStop(0.75, 'rgba(255,40,165,0.12)');
  hfRad.addColorStop(1, 'rgba(0,0,0,0)');
  hfCtx.fillStyle = hfRad;
  hfCtx.fillRect(0, 0, 512, 256);

  // Horizontal anamorphic streak
  const streak = hfCtx.createLinearGradient(0, 128, 512, 128);
  streak.addColorStop(0, 'rgba(0,229,255,0)');
  streak.addColorStop(0.28, 'rgba(0,229,255,0.22)');
  streak.addColorStop(0.5, 'rgba(255,255,255,0.88)');
  streak.addColorStop(0.72, 'rgba(255,42,157,0.22)');
  streak.addColorStop(1, 'rgba(255,42,157,0)');
  hfCtx.fillStyle = streak;
  hfCtx.fillRect(0, 118, 512, 20);
  const horizonFlare = new THREE.CanvasTexture(hfC);
  horizonFlare.colorSpace = THREE.SRGBColorSpace;

  // 6. Shockwave hit ring
  const [rgC, rgCtx] = createCanvas(256, 256);
  const rgGrad = rgCtx.createRadialGradient(128, 128, 64, 128, 128, 122);
  rgGrad.addColorStop(0, 'rgba(255,255,255,0)');
  rgGrad.addColorStop(0.52, 'rgba(255,255,255,0.25)');
  rgGrad.addColorStop(0.74, 'rgba(255,255,255,1.0)');
  rgGrad.addColorStop(0.88, 'rgba(255,255,255,0.45)');
  rgGrad.addColorStop(1, 'rgba(255,255,255,0)');
  rgCtx.fillStyle = rgGrad;
  rgCtx.fillRect(0, 0, 256, 256);
  const ringShockwave = new THREE.CanvasTexture(rgC);
  ringShockwave.colorSpace = THREE.SRGBColorSpace;

  // 7. Outer cyber hexagonal floor grid (great for Cosmic Grid mode & horizon wings)
  const [hxC, hxCtx] = createCanvas(512, 512);
  hxCtx.fillStyle = '#040510';
  hxCtx.fillRect(0, 0, 512, 512);
  const r = 32;
  const dx = r * 1.5;
  const dy = r * Math.sqrt(3);
  hxCtx.lineWidth = 2.4;
  for (let col = -1; col < 14; col++) {
    for (let row = -1; row < 12; row++) {
      const cx = col * dx;
      const cy = row * dy + (col % 2 === 0 ? 0 : dy * 0.5);
      const isHighlight = (col + row) % 3 === 0;
      hxCtx.strokeStyle = isHighlight ? 'rgba(0, 229, 255, 0.38)' : 'rgba(168, 85, 247, 0.28)';
      hxCtx.beginPath();
      for (let s = 0; s < 6; s++) {
        const ang = (Math.PI / 3) * s;
        const px = cx + Math.cos(ang) * (r - 2);
        const py = cy + Math.sin(ang) * (r - 2);
        if (s === 0) hxCtx.moveTo(px, py);
        else hxCtx.lineTo(px, py);
      }
      hxCtx.closePath();
      hxCtx.stroke();
    }
  }
  const hexGrid = new THREE.CanvasTexture(hxC);
  hexGrid.colorSpace = THREE.SRGBColorSpace;
  hexGrid.wrapS = THREE.RepeatWrapping;
  hexGrid.wrapT = THREE.RepeatWrapping;
  hexGrid.repeat.set(6, 10);
  hexGrid.anisotropy = maxAnisotropy;

  // 8. Cosmic nebula backdrop sky texture (deep indigo/purple/magenta/blue)
  const [nbC, nbCtx] = createCanvas(512, 1024);
  const skyGrad = nbCtx.createLinearGradient(0, 0, 0, 1024);
  skyGrad.addColorStop(0, '#02030a');
  skyGrad.addColorStop(0.32, '#0b0824');
  skyGrad.addColorStop(0.55, '#190c3d');
  skyGrad.addColorStop(0.76, '#140b2c');
  skyGrad.addColorStop(1, '#04050e');
  nbCtx.fillStyle = skyGrad;
  nbCtx.fillRect(0, 0, 512, 1024);

  // Soft nebula clouds
  const clouds = [
    { x: 140, y: 360, rad: 240, col: 'rgba(110, 45, 255, 0.32)' },
    { x: 380, y: 420, rad: 260, col: 'rgba(255, 40, 155, 0.24)' },
    { x: 256, y: 500, rad: 290, col: 'rgba(0, 195, 255, 0.22)' },
    { x: 220, y: 240, rad: 200, col: 'rgba(59, 130, 246, 0.20)' },
  ];
  for (const cl of clouds) {
    const cg = nbCtx.createRadialGradient(cl.x, cl.y, 10, cl.x, cl.y, cl.rad);
    cg.addColorStop(0, cl.col);
    cg.addColorStop(1, 'rgba(0,0,0,0)');
    nbCtx.fillStyle = cg;
    nbCtx.fillRect(0, 0, 512, 1024);
  }

  // Crisp starfield dots
  let seed = 4219;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 420; i++) {
    const sx = rand() * 512;
    const sy = rand() * 780;
    const sr = 0.6 + rand() * 1.9;
    const alpha = 0.35 + rand() * 0.65;
    nbCtx.fillStyle =
      i % 5 === 0
        ? `rgba(120, 235, 255, ${alpha})`
        : i % 7 === 0
          ? `rgba(255, 165, 230, ${alpha})`
          : `rgba(255, 255, 255, ${alpha})`;
    nbCtx.beginPath();
    nbCtx.arc(sx, sy, sr, 0, Math.PI * 2);
    nbCtx.fill();
  }
  const nebulaSky = new THREE.CanvasTexture(nbC);
  nebulaSky.colorSpace = THREE.SRGBColorSpace;

  // 9. Diamond four-point sparkle sprite
  const [spC, spCtx] = createCanvas(128, 128);
  spCtx.clearRect(0, 0, 128, 128);
  const spG = spCtx.createRadialGradient(64, 64, 2, 64, 64, 48);
  spG.addColorStop(0, 'rgba(255,255,255,1)');
  spG.addColorStop(0.4, 'rgba(255,255,255,0.45)');
  spG.addColorStop(1, 'rgba(255,255,255,0)');
  spCtx.fillStyle = spG;
  spCtx.fillRect(0, 0, 128, 128);
  spCtx.fillStyle = '#ffffff';
  spCtx.beginPath();
  spCtx.moveTo(64, 6);
  spCtx.lineTo(74, 54);
  spCtx.lineTo(122, 64);
  spCtx.lineTo(74, 74);
  spCtx.lineTo(64, 122);
  spCtx.lineTo(54, 74);
  spCtx.lineTo(6, 64);
  spCtx.lineTo(54, 54);
  spCtx.closePath();
  spCtx.fill();
  const sparkle = new THREE.CanvasTexture(spC);
  sparkle.colorSpace = THREE.SRGBColorSpace;

  return {
    highwayAlbedo,
    highwayRoughness,
    sustainChevron,
    glowSprite,
    horizonFlare,
    ringShockwave,
    hexGrid,
    nebulaSky,
    sparkle,
    dispose: () => {
      highwayAlbedo.dispose();
      highwayRoughness.dispose();
      sustainChevron.dispose();
      glowSprite.dispose();
      horizonFlare.dispose();
      ringShockwave.dispose();
      hexGrid.dispose();
      nebulaSky.dispose();
      sparkle.dispose();
    },
  };
}
