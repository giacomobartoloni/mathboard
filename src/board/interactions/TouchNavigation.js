/*
MathBoard

Copyright (C) 2026 Giacomo Bartoloni

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { MIN_BOARD_ZOOM, MAX_BOARD_ZOOM } from '../viewport/wheelZoom.js';

const TOUCH_SLOP = 6;
const CAPTURE_TOUCH = { capture: true, passive: false };

function consume(event) {
  event.preventDefault();
  event.stopImmediatePropagation();
}

/**
 * Arbitrate board touches before Fabric sees them. A tap or deliberate
 * single-finger drag belongs to the active tool; a pinch owns the viewport
 * until all its contacts are lifted, including any remaining single finger.
 */
export class TouchNavigation {
  constructor({ canvas, canStart, panWithOneFinger, onStart, onFinish, onViewportChanged }) {
    this.canvas = canvas;
    this.element = canvas.upperCanvasEl;
    this.view = this.element.ownerDocument.defaultView;
    this.canStart = canStart;
    this.panWithOneFinger = panWithOneFinger;
    this.onStart = onStart;
    this.onFinish = onFinish;
    this.onViewportChanged = onViewportChanged;
    this.mode = null;
    this.pendingStart = null;
    this.previous = null;

    this.listeners = {
      touchstart: (event) => this.start(event),
      touchmove: (event) => this.move(event),
      touchend: (event) => this.end(event),
      touchcancel: (event) => this.end(event),
    };
    for (const [type, listener] of Object.entries(this.listeners)) {
      this.element.addEventListener(type, listener, CAPTURE_TOUCH);
    }
    this.onBlur = () => this.reset();
    this.view.addEventListener('blur', this.onBlur);
  }

  isActive() {
    return this.mode === 'navigation';
  }

  start(event) {
    const touches = Array.from(event.targetTouches);
    if (this.mode === 'tool') {
      // The first touch has already committed to a tool. Do not send it a
      // second down or steal an in-progress stroke/transform.
      if (touches.length > 1) consume(event);
      return;
    }
    if (!this.mode && !this.canStart()) return;
    if (!this.mode && touches.length === 1 && touches[0].touchType === 'stylus') {
      this.mode = 'tool';
      return;
    }
    consume(event);
    if (this.isActive()) {
      this.previous = this.frame(touches);
    } else if ((touches.length >= 2 || this.panWithOneFinger()) && this.canStart()) {
      this.beginNavigation(touches);
    } else if (!this.mode && touches.length === 1) {
      this.mode = 'pending';
      this.pendingStart = event;
    }
  }

  beginNavigation(touches) {
    this.pendingStart = null;
    this.mode = 'navigation';
    this.previous = this.frame(touches);
    this.onStart();
  }

  forwardStart() {
    const event = this.pendingStart;
    this.pendingStart = null;
    this.mode = 'tool';
    // Redispatch the original touchstart only once intent is known. The
    // current move/end can then reach Fabric's normal document listeners.
    // No synthetic coordinates or Fabric-private cancellation APIs needed.
    this.element.dispatchEvent(event);
  }

  move(event) {
    if (!this.mode || this.mode === 'tool') return;
    const touches = Array.from(event.targetTouches);
    if (!this.canStart()) {
      consume(event);
      if (this.isActive()) this.previous = this.frame(touches);
      else this.pendingStart = null;
      return;
    }
    if (this.mode === 'pending') {
      if (touches.length >= 2) {
        this.beginNavigation(touches);
      } else if (this.pendingStart && touches.length === 1) {
        const first = this.pendingStart.targetTouches[0];
        const current = touches[0];
        if (Math.hypot(current.clientX - first.clientX, current.clientY - first.clientY) >= TOUCH_SLOP) {
          this.forwardStart();
          return;
        }
      }
      consume(event);
      return;
    }
    consume(event);
    this.updateViewport(touches);
  }

  end(event) {
    if (!this.mode) return;
    const touches = Array.from(event.targetTouches);
    if (this.mode === 'tool') {
      if (!touches.length) this.reset();
      return;
    }
    if (this.mode === 'pending' && this.pendingStart && event.type === 'touchend'
      && !touches.length && this.canStart()) {
      this.forwardStart();
      this.reset();
      return;
    }
    consume(event);
    if (!touches.length) this.reset();
    else if (this.isActive()) this.previous = this.frame(touches);
    else this.pendingStart = null;
  }

  frame(touches) {
    if (!touches.length) return null;
    const retained = (this.previous?.ids || [])
      .map((id) => touches.find((touch) => touch.identifier === id))
      .filter(Boolean);
    const points = [...retained, ...touches.filter((touch) => !retained.includes(touch))].slice(0, 2);
    const rect = this.element.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const positions = points.map((touch) => ({
      x: (touch.clientX - rect.left) * this.canvas.getWidth() / rect.width,
      y: (touch.clientY - rect.top) * this.canvas.getHeight() / rect.height,
    }));
    const first = positions[0];
    const second = positions[1] || first;
    return {
      ids: points.map((touch) => touch.identifier),
      x: (first.x + second.x) / 2,
      y: (first.y + second.y) / 2,
      distance: Math.hypot(second.x - first.x, second.y - first.y),
    };
  }

  updateViewport(touches) {
    const before = this.previous;
    const after = this.frame(touches);
    this.previous = after;
    if (!before || !after || before.ids.length !== after.ids.length
      || before.ids.some((id, i) => id !== after.ids[i])) return;

    const zoom = this.canvas.getZoom();
    const scale = before.distance && after.distance ? after.distance / before.distance : 1;
    const next = Math.max(MIN_BOARD_ZOOM, Math.min(MAX_BOARD_ZOOM, zoom * scale));
    const ratio = next / zoom;
    const [a, b, c, d, x, y] = this.canvas.viewportTransform;
    this.canvas.setViewportTransform([
      a * ratio, b * ratio, c * ratio, d * ratio,
      after.x - (before.x - x) * ratio,
      after.y - (before.y - y) * ratio,
    ]);
    this.canvas.requestRenderAll();
    this.onViewportChanged();
  }

  reset() {
    const wasActive = this.isActive();
    this.mode = null;
    this.previous = null;
    this.pendingStart = null;
    if (wasActive) this.onFinish();
  }

  dispose() {
    this.reset();
    for (const [type, listener] of Object.entries(this.listeners)) {
      this.element.removeEventListener(type, listener, CAPTURE_TOUCH);
    }
    this.view.removeEventListener('blur', this.onBlur);
  }
}
