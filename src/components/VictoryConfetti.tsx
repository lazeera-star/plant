import React, { useEffect, useRef } from 'react';
import { useReducedMotion } from 'motion/react';
import type { SupportedLanguage } from '../types';

interface VictoryConfettiProps {
  active: boolean;
  language?: SupportedLanguage;
  onComplete?: () => void;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rotation: number;
  vRot: number;
  color: string;
  shape: 'leaf' | 'rect';
}

const BOTANICAL_COLORS = ['#123524', '#498664', '#E4EAD9', '#F9E8B2', '#D4A843', '#C26A4A'];

export const VictoryConfetti: React.FC<VictoryConfettiProps> = ({
  active,
  language = 'en',
  onComplete,
}) => {
  const reduceMotion = useReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!active) return;

    if (reduceMotion) {
      const timer = window.setTimeout(() => {
        onComplete?.();
      }, 2200);
      return () => window.clearTimeout(timer);
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = window.innerWidth;
    const height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const count = width < 640 ? 48 : 76;
    const particles: Particle[] = Array.from({ length: count }).map((_, idx) => ({
      x: width * (0.15 + Math.random() * 0.7),
      y: -12 - Math.random() * 110,
      vx: (Math.random() - 0.5) * 4.2,
      vy: 2.2 + Math.random() * 3.4,
      size: 6 + Math.random() * 6,
      rotation: Math.random() * Math.PI * 2,
      vRot: (Math.random() - 0.5) * 0.16,
      color: BOTANICAL_COLORS[idx % BOTANICAL_COLORS.length],
      shape: idx % 3 === 0 ? 'leaf' : 'rect',
    }));

    const startMs = performance.now();
    const durationMs = 2400;
    let rafId = 0;

    const tick = (nowMs: number) => {
      const elapsed = nowMs - startMs;
      const progress = Math.min(1, elapsed / durationMs);
      ctx.clearRect(0, 0, width, height);

      const alpha = progress > 0.72 ? Math.max(0, 1 - (progress - 0.72) / 0.28) : 1;
      ctx.globalAlpha = alpha;

      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.055;
        p.vx *= 0.992;
        p.rotation += p.vRot;

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.fillStyle = p.color;
        if (p.shape === 'leaf') {
          ctx.beginPath();
          ctx.ellipse(0, 0, p.size * 0.72, p.size * 0.36, 0, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.6);
        }
        ctx.restore();
      }

      if (elapsed < durationMs) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, width, height);
        onComplete?.();
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      ctx.clearRect(0, 0, width, height);
    };
  }, [active, onComplete, reduceMotion]);

  if (!active) return null;

  if (reduceMotion) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed inset-x-4 top-20 z-50 flex justify-center transition-opacity duration-300"
      >
        <div className="rounded-2xl border border-[#CBD5BC] dark:border-[#2C3E34] bg-[#123524] text-[#F7F3E8] px-4 py-2.5 text-xs font-semibold shadow-md">
          {language === 'hi'
            ? 'आज के सभी काम पूरे — आपका बगीचा मुस्कुरा रहा है!'
            : 'All of today’s tasks are complete — your garden is thriving!'}
        </div>
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-50"
    />
  );
};

export default VictoryConfetti;
