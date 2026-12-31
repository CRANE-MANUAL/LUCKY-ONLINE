import React, { useEffect, useRef, useState } from 'react';
import { FIRST_WINNER_2027_START_MS } from '../lib/firstWinner2027';

export const FIREWORKS_TEST_EVENT = 'lucky-online:fireworks-test';

export function triggerFireworksTest(active: boolean): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(FIREWORKS_TEST_EVENT, { detail: { active } }));
}

interface Rocket {
  x: number;
  y: number;
  vx: number;
  vy: number;
  targetY: number;
  color: string;
  trail: { x: number; y: number }[];
  kind: 'peony' | 'willow' | 'ring';
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  alpha: number;
  decay: number;
  size: number;
  gravity: number;
  drag: number;
  twinkle: boolean;
}

const PALETTES: string[][] = [
  ['#fde047', '#f59e0b', '#fef08a', '#fb923c'], // gold / amber
  ['#f43f5e', '#fb7185', '#fde047', '#fda4af'], // crimson / rose / gold
  ['#60a5fa', '#38bdf8', '#e0f2fe', '#818cf8'], // sky / indigo
  ['#c084fc', '#e879f9', '#fef08a', '#a855f7'], // violet / magenta
  ['#34d399', '#6ee7b7', '#fde047', '#2dd4bf'], // emerald / mint / gold
  ['#ffffff', '#fef08a', '#fde047', '#fed7aa'], // pearl / gold
];

const MAX_PARTICLES = 560;

interface NewYearFireworksProps {
  enabled: boolean;
  /** Optional higher z-index for overlays; defaults behind main cards */
  zClass?: string;
}

export function NewYearFireworks({ enabled, zClass = 'z-[2]' }: NewYearFireworksProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [testing, setTesting] = useState(false);
  const [reached2027, setReached2027] = useState<boolean>(
    () => Date.now() >= FIRST_WINNER_2027_START_MS
  );
  const testTimerRef = useRef<number | null>(null);

  // Listen for admin fireworks test toggle
  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<{ active?: boolean }>).detail;
      const shouldRun = Boolean(detail?.active);
      setTesting(shouldRun);
      if (testTimerRef.current !== null) {
        window.clearTimeout(testTimerRef.current);
        testTimerRef.current = null;
      }
      if (shouldRun) {
        // Auto-stop local test after 25s so it never stays stuck on admin screen
        testTimerRef.current = window.setTimeout(() => {
          setTesting(false);
          testTimerRef.current = null;
        }, 25_000);
      }
    };
    window.addEventListener(FIREWORKS_TEST_EVENT, handler);
    return () => {
      window.removeEventListener(FIREWORKS_TEST_EVENT, handler);
      if (testTimerRef.current !== null) {
        window.clearTimeout(testTimerRef.current);
      }
    };
  }, []);

  // Automatically flip on the exact moment 2027-01-01 00:00:00 JST arrives
  useEffect(() => {
    if (reached2027) return;
    const check = () => {
      if (Date.now() >= FIRST_WINNER_2027_START_MS) {
        setReached2027(true);
      }
    };
    const remaining = FIRST_WINNER_2027_START_MS - Date.now();
    const timeoutId =
      remaining <= 2_147_000_000
        ? window.setTimeout(check, Math.max(0, remaining + 20))
        : null;
    const intervalId = window.setInterval(check, 1000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [reached2027]);

  const active = testing || (enabled && reached2027);

  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced && !testing) return;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const rockets: Rocket[] = [];
    const particles: Particle[] = [];

    const spawnRocket = (customX?: number) => {
      const palette = PALETTES[Math.floor(Math.random() * PALETTES.length)];
      const kindRoll = Math.random();
      const kind: Rocket['kind'] = kindRoll < 0.55 ? 'peony' : kindRoll < 0.82 ? 'willow' : 'ring';
      const x = customX ?? width * (0.1 + Math.random() * 0.8);
      const targetY = height * (0.12 + Math.random() * 0.36);
      const travel = Math.max(120, height - targetY);
      const speed = Math.sqrt(travel) * 0.44 + 2.6 + Math.random() * 1.4;
      rockets.push({
        x,
        y: height + 8,
        vx: (Math.random() - 0.5) * 1.6,
        vy: -speed,
        targetY,
        color: palette[0],
        trail: [],
        kind,
      });
    };

    const explode = (r: Rocket) => {
      const palette = PALETTES[Math.floor(Math.random() * PALETTES.length)];
      const room = MAX_PARTICLES - particles.length;
      if (room <= 8) return;

      if (r.kind === 'ring') {
        const count = Math.min(room, 34);
        const baseSpeed = 2.6 + Math.random() * 1.4;
        for (let i = 0; i < count; i++) {
          const angle = (Math.PI * 2 * i) / count;
          const color = i % 2 === 0 ? palette[0] : palette[2];
          particles.push({
            x: r.x,
            y: r.y,
            vx: Math.cos(angle) * baseSpeed,
            vy: Math.sin(angle) * baseSpeed,
            color,
            alpha: 1,
            decay: 0.013 + Math.random() * 0.008,
            size: 2.2 + Math.random() * 1.3,
            gravity: 0.045,
            drag: 0.968,
            twinkle: true,
          });
        }
        return;
      }

      const isWillow = r.kind === 'willow';
      const count = Math.min(room, isWillow ? 48 : 54);
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = isWillow
          ? 1.2 + Math.random() * 3.4
          : 1.6 + Math.random() * 4.2;
        const color = isWillow
          ? i % 3 === 0
            ? '#fef08a'
            : '#f59e0b'
          : palette[Math.floor(Math.random() * palette.length)];
        particles.push({
          x: r.x,
          y: r.y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          color,
          alpha: 1,
          decay: isWillow ? 0.0085 + Math.random() * 0.006 : 0.012 + Math.random() * 0.01,
          size: isWillow ? 1.9 + Math.random() * 1.4 : 2.1 + Math.random() * 1.8,
          gravity: isWillow ? 0.075 : 0.052,
          drag: isWillow ? 0.956 : 0.964,
          twinkle: Math.random() < 0.45,
        });
      }
    };

    // Celebratory opening volley!
    spawnRocket(width * 0.25);
    window.setTimeout(() => spawnRocket(width * 0.72), 180);
    window.setTimeout(() => spawnRocket(width * 0.5), 360);

    let rafId = 0;
    let lastTime = performance.now();
    let launchCooldown = 0.65;

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      // Clear with subtle fade trail for smooth glowing streaks
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
      ctx.fillRect(0, 0, width, height);
      ctx.globalCompositeOperation = 'lighter';

      launchCooldown -= dt;
      if (launchCooldown <= 0 && rockets.length < 5) {
        spawnRocket();
        if (Math.random() < 0.28) {
          spawnRocket(width * (0.15 + Math.random() * 0.7));
        }
        launchCooldown = 0.48 + Math.random() * 0.78;
      }

      // Update rockets
      for (let i = rockets.length - 1; i >= 0; i--) {
        const r = rockets[i];
        r.trail.push({ x: r.x, y: r.y });
        if (r.trail.length > 7) r.trail.shift();

        r.x += r.vx;
        r.y += r.vy;
        r.vy += 0.085;

        // Draw rocket trail
        for (let t = 0; t < r.trail.length; t++) {
          const p = r.trail[t];
          const frac = (t + 1) / r.trail.length;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 1.8 * frac, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(253, 224, 71, ${(frac * 0.7).toFixed(2)})`;
          ctx.fill();
        }

        ctx.beginPath();
        ctx.arc(r.x, r.y, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = r.color;
        ctx.fill();

        if (r.y <= r.targetY || r.vy >= -0.6) {
          explode(r);
          rockets.splice(i, 1);
        }
      }

      // Update particles
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.vx *= p.drag;
        p.vy = p.vy * p.drag + p.gravity;
        p.x += p.vx;
        p.y += p.vy;
        p.alpha -= p.decay;

        if (p.alpha <= 0.01) {
          particles.splice(i, 1);
          continue;
        }

        const drawAlpha = p.twinkle
          ? p.alpha * (0.55 + Math.random() * 0.45)
          : p.alpha;
        ctx.globalAlpha = Math.max(0, Math.min(1, drawAlpha));
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      ctx.clearRect(0, 0, width, height);
    };
  }, [active, testing]);

  if (!active) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`fixed inset-0 w-full h-full pointer-events-none ${testing ? 'z-[25]' : zClass}`}
    />
  );
}
