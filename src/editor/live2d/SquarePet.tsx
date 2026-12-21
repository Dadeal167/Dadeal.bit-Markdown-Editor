/*! Eye projection and spring adapted from https://github.com/cabralorenzo/bencho/tree/main/blocks/eye-tracker

 MIT License

 Copyright (c) 2026 Lorenzo Cabra

 Permission is hereby granted, free of charge, to any person obtaining a copy
 of this software and associated documentation files (the "Software"), to deal
 in the Software without restriction, including without limitation the rights
 to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 copies of the Software, and to permit persons to whom the Software is
 furnished to do so, subject to the following conditions:

 The above copyright notice and this permission notice shall be included in all
 copies or substantial portions of the Software.

 THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 SOFTWARE.
 */

import { useEffect, useRef } from 'react'

export function SquarePet() {
  const faceRef = useRef<SVGSVGElement>(null)
  useEffect(() => {
    const watcher = faceRef.current!
    const eyes = Array.from(watcher.querySelectorAll('ellipse'))
    const motion = matchMedia('(prefers-reduced-motion: no-preference) and (pointer: fine) and (min-width: 40.01rem)')
    const follow = 0.65
    const bounce = 1
    const face = { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0 }
    let frame = 0
    let previous = 0

    function draw() {
      const yaw = Math.asin(Math.max(-0.92, Math.min(0.92, face.x)))
      const pitch = -Math.asin(Math.max(-0.92, Math.min(0.92, face.y)))
      for (const [i, eye] of eyes.entries()) {
        const x = i === 0 ? -0.19 : 0.19
        const z = Math.sqrt(1 - x * x)
        const horizontal = x * Math.cos(yaw) + z * Math.sin(yaw)
        const turnedZ = z * Math.cos(yaw) - x * Math.sin(yaw)
        const depth = Math.max(0, turnedZ * Math.cos(pitch))
        const size = 5.5 * (0.45 + 0.55 * depth)
        eye.setAttribute('cx', (50 + horizontal * 50).toFixed(2))
        eye.setAttribute('cy', (50 - turnedZ * Math.sin(pitch) * 50).toFixed(2))
        eye.setAttribute('rx', (size * (0.7 + 0.3 * depth)).toFixed(2))
        eye.setAttribute('ry', size.toFixed(2))
      }
    }

    function tick(now: number) {
      const dt = previous ? Math.min(2.5, (now - previous) / 16.67) : 1
      previous = now
      const damping = 0.34 - bounce * 0.22
      face.vx += ((face.tx - face.x) * 0.06 - face.vx * damping) * dt
      face.vy += ((face.ty - face.y) * 0.06 - face.vy * damping) * dt
      face.x += face.vx * dt
      face.y += face.vy * dt
      const settled = Math.hypot(face.tx - face.x, face.ty - face.y, face.vx, face.vy) < 0.003
      if (settled) {
        Object.assign(face, { x: face.tx, y: face.ty, vx: 0, vy: 0 })
        frame = 0
        previous = 0
      } else {
        frame = requestAnimationFrame(tick)
      }
      draw()
    }

    function aim(x: number, y: number) {
      face.tx = x
      face.ty = y
      if (!frame && motion.matches && !document.hidden) frame = requestAnimationFrame(tick)
    }

    function track(event: PointerEvent) {
      if (event.pointerType === 'touch' || document.hidden || !motion.matches) return
      const bounds = watcher.getBoundingClientRect()
      const dx = event.clientX - (bounds.left + bounds.width / 2)
      const dy = event.clientY - (bounds.top + bounds.height / 2)
      const distance = Math.hypot(dx, dy) || 1
      const reach = Math.max(60, Math.min(innerWidth, innerHeight) * 0.28)
      const travel = Math.min(0.85, Math.tanh(distance / reach) * follow * 1.5)
      aim(dx * travel / distance, dy * travel / distance)
    }

    function reset() {
      cancelAnimationFrame(frame)
      frame = 0
      previous = 0
      Object.assign(face, { x: 0, y: 0, tx: 0, ty: 0, vx: 0, vy: 0 })
      draw()
    }
    const leave = () => aim(0, 0)
    const events = new AbortController()
    const { signal } = events
    window.addEventListener('pointermove', track, { passive: true, signal })
    document.documentElement.addEventListener('pointerleave', leave, { signal })
    window.addEventListener('blur', leave, { signal })
    motion.addEventListener('change', reset, { signal })
    document.addEventListener('visibilitychange', reset, { signal })
    return () => {
      events.abort()
      cancelAnimationFrame(frame)
    }
  }, [])

  return (
    <svg ref={faceRef} viewBox="0 0 100 100" aria-hidden="true" data-pet-square>
      <defs>
        <clipPath id="db-eye-clip"><rect x="6" y="6" width="88" height="88" rx="24" /></clipPath>
      </defs>
      <rect x="6" y="6" width="88" height="88" rx="24" fill="var(--pet-surface)" stroke="var(--pet-border)" strokeWidth="1.5" />
      <g clipPath="url(#db-eye-clip)" fill="currentColor">
        <ellipse cx="40.5" cy="50" rx="5.5" ry="5.5" />
        <ellipse cx="59.5" cy="50" rx="5.5" ry="5.5" />
      </g>
    </svg>
  )
}
