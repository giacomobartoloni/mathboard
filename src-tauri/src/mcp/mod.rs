// MathBoard
//
// Copyright (C) 2026 Giacomo Bartoloni
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program.  If not, see <http://www.gnu.org/licenses/>.

//! Local MCP: the board bridge, the loopback HTTP transport, the companion
//! launch flag, IPC and the native settings window.

pub mod board_bridge;
pub mod companion;
pub mod contract;
pub(crate) mod http;
pub mod ipc_client;
pub mod ipc_protocol;
#[cfg(unix)]
pub mod ipc_unix;
pub mod native;
pub mod server;
pub(crate) mod settings;

#[cfg(feature = "phase-c-verification")]
pub mod ipc_probe;
#[cfg(feature = "phase-c-verification")]
pub(crate) mod native_smoke;
