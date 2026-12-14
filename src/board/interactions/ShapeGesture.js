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

import { Rect, Circle, Ellipse, Line } from "fabric";
import { snapPointToAngle } from "../geometry/angleConstraints.js";
import { ArrowObject } from "../objects/ArrowObject.js";

const LEFT_TOP_ORIGIN = { originX: "left", originY: "top" };

/** Retains the live temporary Fabric object, origin and event listeners. */
export class ShapeGesture {
  constructor({ canvas, getShape, getInk, getInkMode, onCommitted, onComplete }) {
    this.canvas = canvas;
    this.getShape = getShape;
    this.getInk = getInk;
    this.getInkMode = getInkMode;
    this.onCommitted = onCommitted;
    this.onComplete = onComplete;
    this.active = false;
    this.pending = null;
    this.origin = null;
    this.shapeType = null;
    this.constrainAspectRatio = false;
    this._down = (opt) => this.start(opt);
    this._move = (opt) => this.move(opt);
    this._up = () => this.finish(true);
  }

  createShape(x, y, type = this.getShape()) {
    const props = {
      fill: "transparent", stroke: this.getInk(), strokeWidth: 2, selectable: false,
    };
    let shape;
    if (type === "rectangle") {
      shape = new Rect({ left: x, top: y, width: 0, height: 0, ...LEFT_TOP_ORIGIN, ...props });
    } else if (type === "ellipse") {
      shape = new Ellipse({ left: x, top: y, rx: 0, ry: 0, ...LEFT_TOP_ORIGIN, ...props });
    } else if (type === "vector-arrow") {
      shape = new ArrowObject([], {
        ...props, fill: props.stroke, x1: x, y1: y, x2: x, y2: y,
      });
    } else if (type === "arrow") {
      shape = new Line([x, y, x, y], { ...LEFT_TOP_ORIGIN, ...props, strokeWidth: 3 });
    } else {
      return null;
    }
    shape.mathboardInkMode = this.getInkMode();
    return shape;
  }

  _point(opt) {
    return opt.scenePoint || this.canvas.getScenePoint(opt.e);
  }

  activate() {
    if (this.active) return;
    this.active = true;
    this.canvas.on("mouse:down", this._down);
    this.canvas.on("mouse:move", this._move);
    this.canvas.on("mouse:up", this._up);
  }

  start(opt) {
    if (!this.active || this.pending) return;
    const point = this._point(opt);
    const type = this.getShape();
    const shape = this.createShape(point.x, point.y, type);
    if (!shape) return;
    this.origin = { x: point.x, y: point.y };
    this.shapeType = type;
    this.constrainAspectRatio = Boolean(opt.e?.shiftKey);
    this.pending = shape;
    this.canvas.add(shape);
    this.canvas.renderAll();
  }

  move(opt) {
    if (!this.pending || !this.origin) return;
    const point = this._point(opt);
    const width = point.x - this.origin.x;
    const height = point.y - this.origin.y;
    if (this.shapeType === "rectangle" || this.shapeType === "ellipse") {
      this.constrainAspectRatio = Boolean(opt.e?.shiftKey);
      const side = Math.max(Math.abs(width), Math.abs(height));
      const w = this.constrainAspectRatio ? side : Math.abs(width);
      const h = this.constrainAspectRatio ? side : Math.abs(height);
      const geometry = this.shapeType === "rectangle" ? { width: w, height: h } : { rx: w / 2, ry: h / 2 };
      this.pending.set({
        ...geometry,
        left: this.origin.x - (width < 0 ? w : 0),
        top: this.origin.y - (height < 0 ? h : 0),
      });
    } else if (this.shapeType === "arrow" || this.shapeType === "vector-arrow") {
      const end = opt.e?.shiftKey ? snapPointToAngle(this.origin, point) : point;
      if (this.shapeType === "vector-arrow") {
        this.pending.setEndpoints({ x1: this.origin.x, y1: this.origin.y, x2: end.x, y2: end.y });
        this.pending.setPositionByOrigin(this.pending.pathOffset, "center", "center");
      } else {
        this.pending.set({ x2: end.x, y2: end.y });
      }
    }
    this.canvas.renderAll();
  }

  finish(complete = true) {
    let shape = this.pending;
    let type = this.shapeType;
    const makeCircle = type === "ellipse" && this.constrainAspectRatio;
    this.pending = null;
    this.origin = null;
    this.shapeType = null;
    if (!shape) return false;
    if (type === "vector-arrow" && Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1) < 0.01) {
      this.canvas.remove(shape);
      if (complete) this.onComplete();
      return false;
    }
    if (makeCircle) {
      const { left, top, rx: radius, stroke, strokeWidth, fill, mathboardInkMode } = shape;
      this.canvas.remove(shape);
      shape = new Circle({
        left, top, radius, stroke, strokeWidth, fill, mathboardInkMode,
        selectable: false, ...LEFT_TOP_ORIGIN,
      });
      this.canvas.add(shape);
      type = "circle";
    }
    shape.setCoords();
    this.onCommitted(shape, type);
    // A tool switch calls deactivate() and must win over a late one-shot event.
    if (complete) this.onComplete();
    return true;
  }

  deactivate() {
    if (!this.active) return;
    this.finish(false);
    this.active = false;
    this.canvas.off("mouse:down", this._down);
    this.canvas.off("mouse:move", this._move);
    this.canvas.off("mouse:up", this._up);
  }

  cancel() {
    const shape = this.pending;
    if (!shape) return false;
    this.pending = null;
    this.origin = null;
    this.shapeType = null;
    this.canvas.remove(shape);
    this.canvas.requestRenderAll();
    return true;
  }

  isActive() {
    return Boolean(this.pending);
  }

  dispose() {
    this.cancel();
    this.deactivate();
  }
}
