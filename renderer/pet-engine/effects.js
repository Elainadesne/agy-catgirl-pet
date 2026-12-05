// 2D Overlay Effects Layer
// Gemini stars, holographic tool chips, quota-eating flying fish/coins, turbo speedlines,
// cache-hit shields, cache-miss shatter sparks, /compact breeze, full-belly steam, floating numbers, Zzz & nose bubble.

const GEMINI_COLORS = ['#68C8FF', '#9D7EFF', '#FF8AD8', '#FFE08A'];

function drawFourPointStar(ctx, x, y, r, rot, color, alpha) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  const ir = r * 0.28;
  for (let i = 0; i < 8; i++) {
    const ang = (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? r : ir;
    const px = Math.cos(ang) * rad;
    const py = Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// Anime bold-outlined cyber star-fish snack (fallback when user hasn't dropped prop_fish_token.webp)
function drawVectorFish(ctx, size, gold) {
  const s = size / 24;
  ctx.save();
  ctx.scale(s, s);

  // Soft outer aura
  ctx.shadowColor = gold ? 'rgba(255, 214, 96, 0.85)' : 'rgba(116, 206, 255, 0.82)';
  ctx.shadowBlur = 9;

  // Tail fin
  ctx.fillStyle = gold ? '#FFAF52' : '#8A7CFF';
  ctx.strokeStyle = '#18142C';
  ctx.lineWidth = 2.4;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-6, 0);
  ctx.lineTo(-14, -7);
  ctx.quadraticCurveTo(-11, 0, -14, 7);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Body
  const grad = ctx.createLinearGradient(-8, -7, 12, 7);
  if (gold) {
    grad.addColorStop(0, '#FFF5B8');
    grad.addColorStop(0.55, '#FFCC5C');
    grad.addColorStop(1, '#FF8F6B');
  } else {
    grad.addColorStop(0, '#B5F0FF');
    grad.addColorStop(0.55, '#73C2FF');
    grad.addColorStop(1, '#9A78FF');
  }
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.ellipse(2, 0, 11.5, 6.8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Cute dorsal fin
  ctx.fillStyle = gold ? '#FFE394' : '#A9E4FF';
  ctx.beginPath();
  ctx.moveTo(-2, -6.2);
  ctx.lineTo(2, -10.5);
  ctx.lineTo(5.5, -5.8);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Specular shine & happy eye
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.beginPath();
  ctx.ellipse(3.5, -2.5, 4.5, 1.4, -0.15, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#18142C';
  ctx.beginPath();
  ctx.arc(8.2, -0.6, 1.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(8.6, -1.1, 0.55, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

export class PetEffects {
  constructor() {
    this.particles = [];
    this.meals = []; // Parabolic quota snacks flying into her mouth
    this.floatTexts = [];
    this.props = {}; // Optional user-drawn Bitmap props (e.g. props.fish)
    this.zzzTimer = 0;
    this.sparkTimer = 0;
    this.steamTimer = 0;
    this.bubblePhase = 0;
    this.turboTimer = 0;
    this.turboMax = 2.4;
    this.fullSteamTimer = 0;
  }

  setPropImage(name, bmp) {
    if (name && bmp) this.props[name] = bmp;
  }

  burstStars(x, y, count = 10) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const spd = 34 + Math.random() * 58;
      this.particles.push({
        kind: 'star',
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 22,
        r: 4 + Math.random() * 5,
        rot: Math.random() * Math.PI,
        vrot: (Math.random() - 0.5) * 4,
        color: GEMINI_COLORS[i % GEMINI_COLORS.length],
        t: 0,
        life: 0.65 + Math.random() * 0.45,
      });
    }
  }

  spawnPurr(x, y) {
    this.particles.push({
      kind: Math.random() < 0.55 ? 'star' : 'note',
      x: x + (Math.random() - 0.5) * 44,
      y: y + (Math.random() - 0.5) * 14,
      vx: (Math.random() - 0.5) * 16,
      vy: -24 - Math.random() * 18,
      r: 4.5 + Math.random() * 2.5,
      rot: 0,
      vrot: 1.5,
      color: GEMINI_COLORS[Math.floor(Math.random() * GEMINI_COLORS.length)],
      t: 0,
      life: 0.9 + Math.random() * 0.4,
    });
  }

  spawnErrorPuff(x, y) {
    for (let i = 0; i < 6; i++) {
      const ang = -Math.PI * 0.15 - Math.random() * Math.PI * 0.7;
      const spd = 20 + Math.random() * 34;
      this.particles.push({
        kind: 'puff',
        x: x + (Math.random() - 0.5) * 20,
        y: y + (Math.random() - 0.5) * 10,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 12,
        r: 6 + Math.random() * 5,
        color: i % 2 === 0 ? 'rgba(182,150,248,0.75)' : 'rgba(255,148,178,0.65)',
        t: 0,
        life: 0.7 + Math.random() * 0.35,
      });
    }
  }

  spawnPopRing(x, y, color = '#B8E8FF') {
    this.particles.push({
      kind: 'ring',
      x,
      y,
      vx: 0,
      vy: 0,
      r: 4,
      vr: 38,
      color,
      t: 0,
      life: 0.38,
    });
  }

  spawnFloatText(x, y, text, color = '#9EE8FF') {
    if (!text) return;
    this.floatTexts.push({
      x: x + (Math.random() - 0.5) * 18,
      y,
      vy: -32,
      text,
      color,
      t: 0,
      life: 1.45,
    });
  }

  // Parabolic quota fish/coins flying from chat area into her mouth!
  spawnQuotaMeal({ fromX, fromY, count = 2, gold = false, label = '', onBite = null }) {
    const total = Math.max(1, Math.min(8, count));
    for (let i = 0; i < total; i++) {
      const isLast = i === total - 1;
      const delay = i * 0.13;
      this.meals.push({
        sx: fromX + (Math.random() - 0.5) * 32,
        sy: fromY + (Math.random() - 0.5) * 34,
        arcH: 34 + Math.random() * 38,
        size: gold ? 22 + Math.random() * 5 : 17 + Math.random() * 4,
        gold: gold || (total >= 5 && i % 2 === 0),
        delay,
        t: 0,
        dur: 0.54 + Math.random() * 0.14,
        spin: (Math.random() - 0.5) * 2.2,
        label: isLast ? label : '',
        isLast,
        onBite,
        trail: [],
      });
    }
  }

  triggerTurbo(duration = 2.6) {
    this.turboTimer = Math.max(this.turboTimer, duration);
    this.turboMax = Math.max(this.turboMax, duration);
  }

  triggerFullSteam(duration = 4.2) {
    this.fullSteamTimer = Math.max(this.fullSteamTimer, duration);
  }

  triggerCacheShield(x, y) {
    for (let i = 0; i < 2; i++) {
      this.particles.push({
        kind: 'ring',
        x,
        y,
        vx: 0,
        vy: 0,
        r: 8 + i * 10,
        vr: 66 + i * 22,
        color: i === 0 ? '#7CE4FF' : '#C294FF',
        t: 0,
        life: 0.55 + i * 0.15,
      });
    }
    this.burstStars(x, y, 7);
  }

  triggerCacheMiss(x, y) {
    for (let i = 0; i < 12; i++) {
      const ang = (Math.PI * 2 * i) / 12 + (Math.random() - 0.5) * 0.3;
      const spd = 46 + Math.random() * 68;
      this.particles.push({
        kind: 'shard',
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 14,
        r: 4 + Math.random() * 4.5,
        rot: Math.random() * Math.PI,
        vrot: (Math.random() - 0.5) * 10,
        color: i % 2 === 0 ? '#FF6B9A' : '#FFB86C',
        t: 0,
        life: 0.65 + Math.random() * 0.3,
      });
    }
    this.spawnPopRing(x, y, '#FF6B9A');
  }

  triggerCompactBreeze(x, y) {
    for (let i = 0; i < 14; i++) {
      const ang = (Math.PI * 2 * i) / 14;
      this.particles.push({
        kind: 'breeze',
        cx: x,
        cy: y,
        ang,
        rad: 14 + (i % 3) * 10,
        vrad: 42 + Math.random() * 26,
        vang: 4.8 + Math.random() * 1.6,
        r: 3.5 + Math.random() * 2.5,
        color: i % 2 === 0 ? '#7CF5E2' : '#8ED8FF',
        t: 0,
        life: 0.95 + Math.random() * 0.35,
      });
    }
    this.spawnPopRing(x, y, '#7CF5E2');
  }

  update(dt, st, anchors) {
    if (this.turboTimer > 0) this.turboTimer = Math.max(0, this.turboTimer - dt);
    if (this.fullSteamTimer > 0) {
      this.fullSteamTimer = Math.max(0, this.fullSteamTimer - dt);
      this.steamTimer -= dt;
      if (this.steamTimer <= 0) {
        this.steamTimer = 0.28;
        this.particles.push({
          kind: 'puff',
          x: anchors.headTop[0] + (Math.random() - 0.5) * 34,
          y: anchors.headTop[1] - 4,
          vx: (Math.random() - 0.5) * 14,
          vy: -26 - Math.random() * 16,
          r: 4.5 + Math.random() * 3,
          color: 'rgba(255, 186, 218, 0.72)',
          t: 0,
          life: 0.85,
        });
      }
    }

    // Update flying quota meals toward live mouth coordinates
    const [mx, my] = anchors.mouth || anchors.faceCenter;
    for (let i = this.meals.length - 1; i >= 0; i--) {
      const m = this.meals[i];
      if (m.delay > 0) {
        m.delay -= dt;
        continue;
      }
      m.t += dt;
      const u = Math.min(1, m.t / m.dur);
      const ease = u * u * (3 - 2 * u);
      const x = m.sx + (mx - m.sx) * ease;
      const y = m.sy + (my - m.sy) * ease - Math.sin(u * Math.PI) * m.arcH;
      m.x = x;
      m.y = y;
      m.trail.push([x, y]);
      if (m.trail.length > 6) m.trail.shift();

      if (u >= 1) {
        this.meals.splice(i, 1);
        this.burstStars(mx, my, m.gold ? 6 : 3);
        if (m.label) {
          this.spawnFloatText(mx, my - 22, m.label, m.gold ? '#FFE082' : '#96E8FF');
        }
        if (m.onBite) m.onBite(m.isLast, m.gold);
      }
    }

    // Update floating text
    for (let i = this.floatTexts.length - 1; i >= 0; i--) {
      const ft = this.floatTexts[i];
      ft.t += dt;
      ft.y += ft.vy * dt;
      ft.vy *= Math.pow(0.28, dt);
      if (ft.t >= ft.life) this.floatTexts.splice(i, 1);
    }

    // Update particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.t += dt;
      if (p.t >= p.life) {
        this.particles.splice(i, 1);
        continue;
      }
      if (p.kind === 'breeze') {
        p.ang += p.vang * dt;
        p.rad += p.vrad * dt;
        p.x = p.cx + Math.cos(p.ang) * p.rad;
        p.y = p.cy + Math.sin(p.ang) * p.rad * 0.65 - p.t * 28;
        continue;
      }
      p.x += (p.vx || 0) * dt;
      p.y += (p.vy || 0) * dt;
      if (p.kind === 'star' || p.kind === 'shard') p.vy += 45 * dt;
      if (p.kind === 'puff') {
        p.vx *= 0.95;
        p.r += 10 * dt;
      }
      if (p.kind === 'ring') p.r += (p.vr || 36) * dt;
      if (p.vrot) p.rot += p.vrot * dt;
    }

    // Continuous ambient effects by state
    if (st.asleep) {
      this.bubblePhase += dt;
      this.zzzTimer -= dt;
      if (this.zzzTimer <= 0) {
        this.zzzTimer = 1.25;
        this.particles.push({
          kind: 'zzz',
          x: anchors.headTop[0] + 18,
          y: anchors.headTop[1] - 4,
          vx: 11,
          vy: -22,
          r: 12,
          color: '#A5C8FF',
          t: 0,
          life: 2.1,
        });
      }
    } else {
      this.bubblePhase = 0;
    }

    if (st.pat > 0.35) {
      this.sparkTimer -= dt;
      if (this.sparkTimer <= 0) {
        this.sparkTimer = 0.24;
        this.spawnPurr(anchors.headTop[0], anchors.headTop[1] + 4);
      }
    }
  }

  draw(ctx, st, anchors, scale) {
    // 0. Turbo speedlines overlay (high tok/s boost!)
    if (this.turboTimer > 0 && !st.asleep) {
      const k = Math.min(1, this.turboTimer / 0.5);
      ctx.save();
      ctx.globalAlpha = 0.58 * k;
      const lines = 9;
      for (let i = 0; i < lines; i++) {
        const phase = (st.t * 4.2 + i * 0.37) % 1;
        const y = st.h * (0.12 + (i / lines) * 0.78);
        const len = 34 + (i % 3) * 18;
        const x = st.w - phase * (st.w + len * 1.5);
        const grad = ctx.createLinearGradient(x, y, x + len, y - 5);
        grad.addColorStop(0, 'rgba(124, 226, 255, 0)');
        grad.addColorStop(0.55, i % 2 === 0 ? 'rgba(124, 226, 255, 0.9)' : 'rgba(196, 148, 255, 0.9)');
        grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = i % 3 === 0 ? 2.4 : 1.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + len, y - 5);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 1. Thinking orbiting Gemini stars near hairpin
    if (st.workState === 'thinking' && !st.asleep) {
      const [hx, hy] = anchors.hairpin;
      for (let i = 0; i < 3; i++) {
        const ang = st.t * 2.4 + (i * Math.PI * 2) / 3;
        const rx = Math.cos(ang) * 18 * scale * 4;
        const ry = Math.sin(ang) * 9 * scale * 4 - 14;
        const pulse = 0.72 + 0.28 * Math.sin(st.t * 5 + i * 2);
        drawFourPointStar(ctx, hx + rx, hy + ry, 6.2 * pulse, st.t * 1.5 + i, GEMINI_COLORS[i], 0.92);
      }
    }

    // 2. Working holographic mini-chip floating beside her
    if (st.workState === 'working' && !st.asleep) {
      const bob = Math.sin(st.t * 3.8) * 3.5;
      const cx = anchors.headTop[0] - 48;
      const cy = anchors.headTop[1] + 30 + bob;
      ctx.save();
      ctx.translate(cx, cy);
      const w = 36;
      const h = 24;
      ctx.fillStyle = 'rgba(22, 26, 48, 0.84)';
      ctx.strokeStyle = 'rgba(130, 198, 255, 0.82)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(-w / 2, -h / 2, w, h, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#8FE0FF';
      ctx.font = 'bold 11px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const glyph =
        st.toolKind === 'tool_command'
          ? '>_'
          : st.toolKind === 'tool_edit'
            ? '{}'
            : st.toolKind === 'tool_read'
              ? '::'
              : st.toolKind === 'tool_browser'
                ? 'www'
                : '✦';
      ctx.fillText(glyph, 0, 1);

      if (Math.floor(st.t * 4) % 2 === 0) {
        ctx.fillStyle = '#C996FF';
        ctx.fillRect(w / 2 - 7, -4, 2.5, 8);
      }
      ctx.restore();
    }

    // 3. Error cartoon anger mark near temple
    if (st.workState === 'error' && !st.asleep) {
      const [hx, hy] = anchors.hairpin;
      const pulse = 1 + 0.14 * Math.sin(st.t * 14);
      ctx.save();
      ctx.translate(hx + 8, hy - 18);
      ctx.scale(pulse, pulse);
      ctx.strokeStyle = '#FF6B9A';
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      for (const [sx, sy] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        ctx.beginPath();
        ctx.moveTo(sx * 2.5, sy * 7.5);
        ctx.quadraticCurveTo(sx * 2.5, sy * 2.5, sx * 7.5, sy * 2.5);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 4. Sleep nose bubble (skip when face tucked behind sidebar in ears-only mode)
    if (st.asleep && (!st.sideMode || st.sidePeek > 0.55)) {
      const [fx, fy] = anchors.faceCenter;
      const br = (Math.sin(this.bubblePhase * ((Math.PI * 2) / 3.8)) + 1) * 0.5;
      const rad = 5 + br * 6.5;
      const bx = fx + 8;
      const by = fy + 9;
      ctx.save();
      ctx.fillStyle = 'rgba(185, 228, 255, 0.34)';
      ctx.strokeStyle = 'rgba(218, 242, 255, 0.85)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(bx, by, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.beginPath();
      ctx.arc(bx - rad * 0.3, by - rad * 0.32, Math.max(1.2, rad * 0.22), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 5. Flying quota fish / energy snacks with luminous trail
    const fishBmp = this.props.fish || null;
    for (const m of this.meals) {
      if (m.delay > 0 || m.x === undefined) continue;
      // Draw soft parabolic glow trail
      if (m.trail.length > 1) {
        ctx.save();
        for (let k = 1; k < m.trail.length; k++) {
          const a = (k / m.trail.length) * 0.55;
          ctx.strokeStyle = m.gold ? `rgba(255, 220, 116, ${a})` : `rgba(124, 220, 255, ${a})`;
          ctx.lineWidth = (k / m.trail.length) * (m.gold ? 5.5 : 3.6);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(m.trail[k - 1][0], m.trail[k - 1][1]);
          ctx.lineTo(m.trail[k][0], m.trail[k][1]);
          ctx.stroke();
        }
        ctx.restore();
      }
      ctx.save();
      ctx.translate(m.x, m.y);
      ctx.rotate(m.t * m.spin);
      const shrink = m.t / m.dur > 0.8 ? 1 - ((m.t / m.dur - 0.8) / 0.2) * 0.45 : 1;
      ctx.scale(shrink, shrink);
      if (fishBmp) {
        const aspect = fishBmp.width / Math.max(1, fishBmp.height);
        const w = m.size * 1.5;
        const h = w / aspect;
        if (m.gold) {
          ctx.filter = 'sepia(0.65) saturate(2.6) hue-rotate(-8deg) brightness(1.12)';
          ctx.shadowColor = 'rgba(255, 214, 96, 0.85)';
          ctx.shadowBlur = 10;
        }
        ctx.drawImage(fishBmp, -w / 2, -h / 2, w, h);
      } else {
        drawVectorFish(ctx, m.size, m.gold);
      }
      ctx.restore();
    }

    // 6. Render transient particles
    for (const p of this.particles) {
      const k = p.t / p.life;
      const alpha = k < 0.2 ? k / 0.2 : 1 - (k - 0.2) / 0.8;
      if (p.kind === 'star' || p.kind === 'breeze') {
        drawFourPointStar(ctx, p.x, p.y, p.r, p.rot || p.ang || 0, p.color, alpha);
      } else if (p.kind === 'shard') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.moveTo(0, -p.r);
        ctx.lineTo(p.r * 0.65, 0);
        ctx.lineTo(0, p.r);
        ctx.lineTo(-p.r * 0.65, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else if (p.kind === 'note') {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.font = 'bold 13px sans-serif';
        ctx.fillText('♪', p.x, p.y);
        ctx.restore();
      } else if (p.kind === 'zzz') {
        ctx.save();
        ctx.globalAlpha = alpha * 0.9;
        ctx.fillStyle = p.color;
        ctx.font = `700 ${Math.round(11 + k * 5)}px "Segoe UI", sans-serif`;
        ctx.fillText('z', p.x + Math.sin(p.t * 3.5) * 4, p.y);
        ctx.restore();
      } else if (p.kind === 'puff') {
        ctx.save();
        ctx.globalAlpha = alpha * 0.72;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (p.kind === 'ring') {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 7. Crisp floating telemetry / quota-bite callouts
    for (const ft of this.floatTexts) {
      const k = ft.t / ft.life;
      const alpha = k < 0.16 ? k / 0.16 : 1 - (k - 0.16) / 0.84;
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.font = '700 12.5px "Segoe UI", "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(14, 16, 34, 0.92)';
      ctx.strokeText(ft.text, ft.x, ft.y);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
      ctx.restore();
    }
  }
}
