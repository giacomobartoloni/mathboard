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
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
// Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program. If not, see <https://www.gnu.org/licenses/>.

//! Companion-side native IPC adapter. Every call connects to the running app only.

use crate::mcp::board_bridge::McpReadLease;
use crate::mcp::contract::ToolCall;
use crate::mcp::ipc_protocol::IpcReply;
use crate::mcp::server::{McpReadBackend, McpReadError, McpReadOutput, McpReadReceipt};
use base64::Engine;
use serde_json::{Value, json};

fn roundtrip(request: Value) -> Result<IpcReply, McpReadError> {
    #[cfg(unix)]
    return crate::mcp::ipc_unix::exchange(request).map_err(|_| McpReadError::Unavailable);
    #[cfg(not(unix))]
    {
        let _ = request;
        Err(McpReadError::Unavailable)
    }
}

fn safe_error(code: &str) -> McpReadError {
    match code {
        "permission_denied" => McpReadError::PermissionDenied,
        "board_context_required" => McpReadError::BoardContextRequired,
        "board_context_changed" => McpReadError::BoardContextChanged,
        "board_busy" => McpReadError::BoardBusy,
        "invalid_tool_arguments" => McpReadError::InvalidToolArguments,
        "invalid_object_spec" => McpReadError::Domain("invalid_object_spec"),
        "invalid_object_patch" => McpReadError::Domain("invalid_object_patch"),
        "object_not_found" => McpReadError::Domain("object_not_found"),
        "nested_object_mutation_not_supported" => {
            McpReadError::Domain("nested_object_mutation_not_supported")
        }
        "formula_render_failed" => McpReadError::Domain("formula_render_failed"),
        "board_conflict" => McpReadError::Domain("board_conflict"),
        "plot_invalid_expression" => McpReadError::Domain("plot_invalid_expression"),
        "plot_unsupported_expression" => McpReadError::Domain("plot_unsupported_expression"),
        "plot_no_real_samples" => McpReadError::Domain("plot_no_real_samples"),
        "plot_computation_limit" => McpReadError::Domain("plot_computation_limit"),
        "plot_render_failed" => McpReadError::Domain("plot_render_failed"),
        "board_commit_failed" => McpReadError::Domain("board_commit_failed"),
        "board_not_found" => McpReadError::Domain("board_not_found"),
        "board_archived" => McpReadError::Domain("board_archived"),
        "board_not_archived" => McpReadError::Domain("board_not_archived"),
        "invalid_board_title" => McpReadError::Domain("invalid_board_title"),
        "edit_in_progress" => McpReadError::Domain("edit_in_progress"),
        "invalid_capture_request" => McpReadError::Domain("invalid_capture_request"),
        "execution_unknown" => McpReadError::ExecutionUnknown,
        "capture_too_large" => McpReadError::CaptureTooLarge,
        "mcp_unavailable" => McpReadError::Unavailable,
        "read_cancelled" => McpReadError::Domain("read_cancelled"),
        "capture_unavailable" => McpReadError::Domain("capture_unavailable"),
        _ => McpReadError::Internal,
    }
}

pub(crate) fn read_reply_result(
    reply: IpcReply,
) -> Result<McpReadReceipt<McpReadLease>, McpReadError> {
    match reply {
        IpcReply::ReadJson { value, lease } => Ok(McpReadReceipt {
            output: McpReadOutput::Json(value),
            lease,
        }),
        IpcReply::ReadPng { data, lease } => {
            if data.len() > 4 * (5usize * 1024 * 1024).div_ceil(3) {
                return Err(McpReadError::CaptureTooLarge);
            }
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(data)
                .map_err(|_| McpReadError::Internal)?;
            if bytes.len() > 5 * 1024 * 1024 {
                return Err(McpReadError::CaptureTooLarge);
            }
            Ok(McpReadReceipt {
                output: McpReadOutput::Png(bytes),
                lease,
            })
        }
        IpcReply::Error { code } => Err(safe_error(&code)),
        _ => Err(McpReadError::Internal),
    }
}

#[derive(Clone, Default)]
pub struct LocalAppBackend;

impl McpReadBackend for LocalAppBackend {
    type Lease = McpReadLease;

    async fn visible_methods(&self) -> Vec<&'static str> {
        let reply =
            tokio::task::spawn_blocking(|| roundtrip(json!({"version":1,"operation":"catalog"})))
                .await;
        match reply {
            Ok(Ok(IpcReply::Catalog { methods })) => {
                ["observe", "measure", "screenshot", "command"]
                    .into_iter()
                    .filter(|method| methods.iter().any(|value| value == method))
                    .collect()
            }
            _ => Vec::new(),
        }
    }

    async fn read(&self, call: ToolCall) -> Result<McpReadReceipt<Self::Lease>, McpReadError> {
        let mut arguments = call
            .params()
            .as_object()
            .cloned()
            .ok_or(McpReadError::Internal)?;
        if let Some(board_id) = call.board_id() {
            arguments.insert("boardId".into(), Value::String(board_id.to_owned()));
        }
        let request = json!({"version":1,"operation":"read","name":format!("mathboard_{}",call.method()),"arguments":arguments});
        let reply = tokio::task::spawn_blocking(move || roundtrip(request))
            .await
            .map_err(|_| McpReadError::Unavailable)??;
        let lease = match &reply {
            IpcReply::ReadJson { lease, .. } | IpcReply::ReadPng { lease, .. } => {
                Some(lease.clone())
            }
            _ => None,
        };
        let result = read_reply_result(reply);
        if result.is_err() {
            if let Some(lease) = lease {
                self.release_lease(lease).await;
            }
        }
        result
    }

    async fn lease_valid(&self, lease: &Self::Lease) -> bool {
        let request = json!({"version":1,"operation":"check","lease":lease});
        matches!(
            tokio::task::spawn_blocking(move || roundtrip(request)).await,
            Ok(Ok(IpcReply::Check { valid: true }))
        )
    }

    async fn release_lease(&self, lease: Self::Lease) {
        let request = json!({"version":1,"operation":"release","lease":lease});
        let _ = tokio::task::spawn_blocking(move || roundtrip(request)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ipc_board_context_errors_keep_distinct_retry_semantics() {
        for (wire_code, expected) in [
            ("board_context_required", McpReadError::BoardContextRequired),
            ("board_context_changed", McpReadError::BoardContextChanged),
        ] {
            let error = read_reply_result(IpcReply::Error {
                code: wire_code.to_owned(),
            })
            .err()
            .expect("IPC error must not become a successful read");
            assert_eq!(error, expected);
            assert_eq!(error.code(), wire_code);
            let response = error.into_result();
            assert_eq!(response.is_error, Some(true));
            assert_eq!(
                response.structured_content.as_ref().unwrap()["code"],
                wire_code
            );
        }
    }

    #[test]
    fn unknown_error_text_is_never_forwarded() {
        assert_eq!(safe_error("/home/alice/secret"), McpReadError::Internal);
        assert_eq!(
            safe_error("permission_denied"),
            McpReadError::PermissionDenied
        );
        assert_eq!(
            safe_error("invalid_tool_arguments"),
            McpReadError::InvalidToolArguments
        );
        assert_eq!(
            safe_error("read_cancelled"),
            McpReadError::Domain("read_cancelled")
        );
        assert_eq!(
            safe_error("capture_unavailable"),
            McpReadError::Domain("capture_unavailable")
        );
        assert_eq!(
            McpReadError::InvalidToolArguments.code(),
            "invalid_tool_arguments"
        );
    }
}
