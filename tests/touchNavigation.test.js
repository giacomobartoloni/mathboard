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

import test from 'node:test';
import assert from 'node:assert/strict';
import { TouchNavigation } from '../src/board/interactions/TouchNavigation.js';

function eventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, listener, options) {
      if (!listeners.has(type)) listeners.set(type, new Map());
      listeners.get(type).set(listener, Boolean(options?.capture));
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    dispatchEvent(event) {
      // DOM dispatch resets the immediate-propagation flag after dispatch.
      let stopped = false;
      event.stopImmediatePropagation = () => { stopped = true; };
      const entries = Array.from(listeners.get(event.type) || []);
      for (const [listener] of entries.sort((a, b) => Number(b[1]) - Number(a[1]))) {
        if (stopped) break;
        listener(event);
      }
    },
    listenerCount(type) { return listeners.get(type)?.size || 0; },
  };
}

function fixture({ pan = false } = {}) {
  const element = eventTarget();
  const view = eventTarget();
  element.ownerDocument = { defaultView: view };
  element.getBoundingClientRect = () => ({ left: 10, top: 20, width: 200, height: 100 });

  const canvas = {
    upperCanvasEl: element,
    viewportTransform: [1, 0, 0, 1, 0, 0],
    getWidth: () => 400,
    getHeight: () => 200,
    getZoom() { return this.viewportTransform[0]; },
    setViewportTransform(transform) { this.viewportTransform = transform; },
    requestRenderAll() {},
  };
  const events = [];
  let starts = 0, finishes = 0, updates = 0;
  let ready = true;
  // Register Fabric's listener before ours, just as on the real canvas.
  for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
    element.addEventListener(type, (event) => events.push(event));
  }
  const navigation = new TouchNavigation({
    canvas, canStart: () => ready, panWithOneFinger: () => pan,
    onStart: () => starts++, onFinish: () => finishes++, onViewportChanged: () => updates++,
  });
  const point = (identifier, clientX, clientY) => ({ identifier, clientX, clientY });
  const send = (type, touches) => {
    const event = { type, targetTouches: touches, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; } };
    element.dispatchEvent(event);
    return event;
  };
  return {
    canvas, element, view, navigation, events, point, send,
    setReady: (value) => { ready = value; },
    counts: () => ({ starts, finishes, updates }),
  };
}

test('two sequential fingers reserve navigation before any tool receives a down', () => {
  const { canvas, navigation, events, point, send, counts } = fixture();
  const first = point(7, 40, 50);
  const second = point(9, 80, 50);
  assert.equal(send('touchstart', [first]).defaultPrevented, true);
  send('touchmove', [point(7, 42, 50)]); // jitter is still undecided
  assert.deepEqual(events, []);
  send('touchstart', [first, second]);
  assert.equal(navigation.isActive(), true);

  // The old midpoint (100, 60) maps to the new midpoint (120, 80)
  // at twice the zoom, including the CSS/logical canvas size conversion.
  send('touchmove', [point(9, 110, 60), point(7, 30, 60)]);
  assert.deepEqual(canvas.viewportTransform, [2, 0, 0, 2, -80, -40]);
  // One finger lifts; the remaining finger pans rather than drawing.
  send('touchend', [point(9, 110, 60)]);
  send('touchmove', [point(9, 120, 65)]);
  assert.deepEqual(canvas.viewportTransform, [2, 0, 0, 2, -60, -30]);
  send('touchend', []);
  assert.equal(navigation.isActive(), false);
  assert.deepEqual(events, []);
  assert.deepEqual(counts(), { starts: 1, finishes: 1, updates: 2 });
});

test('pinch clamps zoom, ignores extra contacts and rebases replacement fingers', () => {
  const { canvas, point, send } = fixture();
  send('touchstart', [point(1, 40, 50), point(2, 50, 50)]);
  send('touchmove', [point(1, 20, 50), point(2, 120, 50)]);
  assert.equal(canvas.getZoom(), 5);
  const clamped = [...canvas.viewportTransform];
  send('touchstart', [point(3, 80, 90), point(2, 120, 50), point(1, 20, 50)]);
  send('touchmove', [point(3, 90, 90), point(2, 120, 50), point(1, 20, 50)]);
  assert.deepEqual(canvas.viewportTransform, clamped);
  send('touchend', [point(3, 90, 90), point(2, 120, 50)]);
  assert.deepEqual(canvas.viewportTransform, clamped);
  send('touchmove', [point(3, 119.9, 50), point(2, 120, 50)]);
  assert.equal(canvas.getZoom(), 0.1);
  send('touchcancel', []);
});

test('a single-finger tap or deliberate drag reaches the native tool path once', () => {
  const { events, point, send, navigation } = fixture();
  const tap = send('touchstart', [point(1, 40, 50)]);
  assert.deepEqual(events, []);
  const up = send('touchend', []);
  assert.deepEqual(events, [tap, up]);

  const down = send('touchstart', [point(2, 40, 50)]);
  const move = send('touchmove', [point(2, 50, 50)]);
  assert.deepEqual(events.slice(2), [down, move]);
  send('touchstart', [point(2, 50, 50), point(3, 65, 50)]);
  assert.equal(navigation.isActive(), false);
  assert.equal(events.length, 4);
  const dragEnd = send('touchend', []);
  assert.equal(events.at(-1), dragEnd);
});

test('cancel, blur, readiness and disposal never replay an abandoned touch', () => {
  const { canvas, element, view, navigation, events, point, send, counts, setReady } = fixture();
  send('touchstart', [point(1, 40, 50)]);
  send('touchcancel', []);
  send('touchstart', [point(2, 50, 50), point(3, 70, 50)]);
  assert.equal(navigation.isActive(), true);
  setReady(false);
  send('touchmove', [point(2, 40, 50), point(3, 90, 50)]);
  assert.equal(canvas.getZoom(), 1);
  send('touchcancel', []);
  setReady(true);
  send('touchstart', [point(4, 40, 50), point(5, 80, 50)]);
  view.dispatchEvent({ type: 'blur' });
  assert.equal(navigation.isActive(), false);
  send('touchstart', [point(6, 40, 50)]);
  navigation.dispose();
  assert.equal(element.listenerCount('touchstart'), 1);
  assert.equal(element.listenerCount('touchmove'), 1);
  assert.equal(view.listenerCount('blur'), 0);
  assert.deepEqual(events, []);
  assert.deepEqual(counts(), { starts: 2, finishes: 2, updates: 0 });
});

test('the Pan tool transitions from an existing one-finger pan into pinch', () => {
  const { canvas, point, send, events } = fixture({ pan: true });
  send('touchstart', [point(1, 40, 50)]);
  send('touchmove', [point(1, 50, 60)]);
  assert.deepEqual(canvas.viewportTransform, [1, 0, 0, 1, 20, 20]);
  send('touchstart', [point(1, 50, 60), point(2, 70, 60)]);
  send('touchmove', [point(1, 40, 60), point(2, 80, 60)]);
  assert.equal(canvas.getZoom(), 2);
  send('touchend', []);
  assert.deepEqual(events, []);
});
