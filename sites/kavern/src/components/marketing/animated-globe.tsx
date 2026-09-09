'use client';

import { useEffect, useRef, useState } from 'react';

import land from './globe-land.json';
import styles from './space.module.css';

// Orthographic projection and land dots adapted from the supplied landing page.
export function AnimatedGlobe() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [paused, setPaused] = useState(false);
  const [zoom, setZoom] = useState(1);
  const rotation = useRef({ longitude: 25, latitude: -12 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0,
      size = 0,
      previous = 0,
      visible = true;
    let drag: { x: number; y: number } | null = null;
    const rad = Math.PI / 180;
    const project = ([lon, lat]: number[]) => {
      const a = (lon + rotation.current.longitude) * rad;
      const b = lat * rad;
      const tilt = rotation.current.latitude * rad;
      const x = Math.cos(b) * Math.sin(a);
      const y =
        Math.sin(b) * Math.cos(tilt) -
        Math.cos(b) * Math.cos(a) * Math.sin(tilt);
      const z =
        Math.sin(b) * Math.sin(tilt) +
        Math.cos(b) * Math.cos(a) * Math.cos(tilt);
      const radius = size * 0.43 * zoom;
      return [size / 2 + radius * x, size / 2 - radius * y, z];
    };
    const line = (points: number[][]) => {
      let connected = false;
      context.beginPath();
      for (const point of points) {
        const [x, y, z] = project(point);
        if (z < 0) {
          connected = false;
          continue;
        }
        if (connected) context.lineTo(x, y);
        else context.moveTo(x, y);
        connected = true;
      }
      context.stroke();
    };
    const grid: number[][][] = [];
    for (let lat = -60; lat <= 60; lat += 30)
      grid.push(Array.from({ length: 181 }, (_, i) => [i * 2 - 180, lat]));
    for (let lon = -180; lon < 180; lon += 30)
      grid.push(Array.from({ length: 91 }, (_, i) => [lon, i * 2 - 90]));
    const draw = () => {
      context.clearRect(0, 0, size, size);
      context.lineWidth = 0.7;
      context.strokeStyle = 'rgba(150,220,238,0.12)';
      context.beginPath();
      context.arc(size / 2, size / 2, size * 0.43 * zoom, 0, Math.PI * 2);
      context.stroke();
      grid.forEach(line);
      context.strokeStyle = 'rgba(170,225,238,0.3)';
      land.outlines.forEach(line);
      for (const point of land.dots) {
        const [x, y, z] = project(point);
        if (z < 0) continue;
        context.fillStyle = `rgba(112,221,242,${0.35 + z * 0.65})`;
        context.beginPath();
        context.arc(x, y, Math.max(0.7, size / 370) * zoom, 0, Math.PI * 2);
        context.fill();
      }
    };
    const tick = (time: number) => {
      if (previous && !drag)
        rotation.current.longitude += Math.min(time - previous, 50) * 0.012;
      previous = time;
      draw();
      frame = requestAnimationFrame(tick);
    };
    const sync = () => {
      cancelAnimationFrame(frame);
      previous = 0;
      draw();
      if (!paused && !motion.matches && visible && !document.hidden)
        frame = requestAnimationFrame(tick);
    };
    const resize = new ResizeObserver(() => {
      size = canvas.clientWidth;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(size * dpr);
      canvas.height = Math.round(size * dpr);
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      sync();
    });
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    const down = (event: PointerEvent) => {
      if (event.button !== 0) return;
      drag = { x: event.clientX, y: event.clientY };
      canvas.setPointerCapture(event.pointerId);
    };
    const move = (event: PointerEvent) => {
      if (!drag) return;
      rotation.current.longitude += (event.clientX - drag.x) * 0.4;
      rotation.current.latitude = Math.max(
        -70,
        Math.min(
          70,
          rotation.current.latitude - (event.clientY - drag.y) * 0.4,
        ),
      );
      drag = { x: event.clientX, y: event.clientY };
      draw();
    };
    const up = () => {
      drag = null;
    };
    resize.observe(canvas);
    observer.observe(canvas);
    motion.addEventListener('change', sync);
    document.addEventListener('visibilitychange', sync);
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('lostpointercapture', up);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      observer.disconnect();
      motion.removeEventListener('change', sync);
      document.removeEventListener('visibilitychange', sync);
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('lostpointercapture', up);
    };
  }, [paused, zoom]);

  return (
    <div className={styles.globe} data-paused={paused}>
      <canvas
        ref={canvasRef}
        aria-label="Globo terrestre pontilhado em rotação"
        role="img"
      />
      <div className={styles.globeControls}>
        <button
          type="button"
          aria-label="Diminuir globo"
          onClick={() => setZoom((value) => Math.max(0.6, value - 0.1))}
        >
          −
        </button>
        <button
          type="button"
          aria-pressed={paused}
          onClick={() => setPaused(!paused)}
        >
          {paused ? 'Retomar movimento' : 'Pausar movimento'}
        </button>
        <button
          type="button"
          aria-label="Ampliar globo"
          onClick={() => setZoom((value) => Math.min(1.15, value + 0.1))}
        >
          +
        </button>
      </div>
    </div>
  );
}
