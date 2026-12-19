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
along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/

/** Implemented product events (snake_case). */
export const ANALYTICS_EVENTS = Object.freeze({
  BOARD_ENGAGED: 'board_engaged',
  OBJECT_CREATED: 'object_created',

  TEXT_TOOL_SELECTED: 'text_tool_selected',
  TEXT_CREATION_STARTED: 'text_creation_started',
  TEXT_CREATION_CANCELLED: 'text_creation_cancelled',
  TEXT_EDIT_STARTED: 'text_edit_started',
  TEXT_EDITED: 'text_edited',

  FORMULA_TOOL_SELECTED: 'formula_tool_selected',
  FORMULA_MODAL_OPENED: 'formula_modal_opened',
  FORMULA_ASSIST_USED: 'formula_assist_used',
  FORMULA_SUBMITTED: 'formula_submitted',
  FORMULA_EDITED: 'formula_edited',
  FORMULA_MODAL_CANCELLED: 'formula_modal_cancelled',
  FORMULA_RENDER_FAILED: 'formula_render_failed',

  PLOT_TOOL_SELECTED: 'plot_tool_selected',
  PLOT_MODAL_OPENED: 'plot_modal_opened',
  PLOT_SUBMITTED: 'plot_submitted',
  PLOT_EDITED: 'plot_edited',
  PLOT_MODAL_CANCELLED: 'plot_modal_cancelled',
  PLOT_SAVE_FAILED: 'plot_save_failed',

  BOARD_SHARE_PANEL_OPENED: 'board_share_panel_opened',
  BOARD_SHARE_PANEL_CLOSED: 'board_share_panel_closed',
  BOARD_SHARE_REQUESTED: 'board_share_requested',
  BOARD_SHARE_CREATED: 'board_share_created',
  BOARD_SHARE_COPIED: 'board_share_copied',
  BOARD_SHARE_OPENED: 'board_share_opened',
  BOARD_SHARE_FAILED: 'board_share_failed',

  STAMP_SHARE_CREATED: 'stamp_share_created',
  STAMP_SHARE_COPIED: 'stamp_share_copied',
  STAMP_SHARE_OPENED: 'stamp_share_opened',
  STAMP_SHARE_FAILED: 'stamp_share_failed',

  OBJECT_DELETED: 'object_deleted',
  UNDO_USED: 'undo_used',
  REDO_USED: 'redo_used',
  THEME_CHANGED: 'theme_changed',
  FULLSCREEN_ENTERED: 'fullscreen_entered',
  FULLSCREEN_EXITED: 'fullscreen_exited',
  SUPPORT_OPENED: 'support_opened',
  USAGE_MILESTONE: 'usage_milestone',

  LIBRARY_OPENED: 'library_opened',
  LIBRARY_CLOSED: 'library_closed',
  LIBRARY_MODE_CHANGED: 'library_mode_changed',
  LIBRARY_BROWSED: 'library_browsed',
  LIBRARY_ACTION: 'library_action',

  MCP_LOCAL_USED: 'mcp_local_used',
  MCP_LOCAL_ACTION: 'mcp_local_action',
  MCP_VIEWER_OPENED: 'mcp_viewer_opened',
  MCP_VIEWER_RENDER_FAILED: 'mcp_viewer_render_failed',
  MCP_VIEWER_REFRESHED: 'mcp_viewer_refreshed',
  MCP_VIEWER_ACTION: 'mcp_viewer_action',
  MCP_OPEN_EDITOR_REQUESTED: 'mcp_open_editor_requested',
  MCP_OPEN_EDITOR_RESULT: 'mcp_open_editor_result',

  // P1 — constants only; not wired yet
  EXTERNAL_LINK_OPENED: 'external_link_opened',
  DOCUMENT_SAVED: 'document_saved',
  DOCUMENT_OPENED: 'document_opened',
  DOCUMENT_EXPORTED: 'document_exported',
})

export const ANALYTICS_OBJECT_TYPES = Object.freeze({
  PATH: 'path',
  SHAPE: 'shape',
  TEXT: 'text',
  FORMULA: 'formula',
  PLOT: 'plot',
  GROUP: 'group',
  UNKNOWN: 'unknown',
  MIXED: 'mixed',
})

export const ANALYTICS_SHAPES = Object.freeze({
  RECTANGLE: 'rectangle',
  CIRCLE: 'circle',
  ARROW: 'arrow',
})

export const ANALYTICS_FORMULA_MODES = Object.freeze({
  CREATE: 'create',
  EDIT: 'edit',
})

export const ANALYTICS_FORMULA_CLOSE_REASONS = Object.freeze({
  CANCEL_BUTTON: 'cancel_button',
  CLOSE_BUTTON: 'close_button',
  BACKDROP: 'backdrop',
  ESCAPE: 'escape',
})

export const ANALYTICS_FORMULA_ASSIST_SOURCES = Object.freeze({
  QUICK_INSERT: 'quick_insert',
  PALETTE: 'palette',
})

export const ANALYTICS_FORMULA_PALETTE_GROUPS = Object.freeze({
  SYMBOLS: 'symbols',
  GREEK: 'greek',
  RELATIONS: 'relations',
})

export const ANALYTICS_STAMP_SHARE_FAILURE_STAGES = Object.freeze({
  EXPORT_SELECTION: 'export_selection',
  BUILD_URL: 'build_url',
  COPY: 'copy',
  OPEN: 'open',
})

export const ANALYTICS_MILESTONES = Object.freeze([5, 20, 50])
