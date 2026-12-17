<!--
MathBoard
Copyright (C) 2026 Giacomo Bartoloni
SPDX-License-Identifier: AGPL-3.0-or-later
-->

# MCP Registry submission

Status: metadata prepared and validated offline. Not yet published to the official MCP Registry (preview).

## Remote server

`remote-mcp-server.json` in the repository root is the submission record for the public remote server:

| Field | Value |
| --- | --- |
| `name` | `app.mathboard/mathboard` |
| `remotes[0]` | `streamable-http` at `https://mcp.mathboard.app/mcp` |
| `version` | Kept in sync with the release by `npm run version:set` (currently `1.16.0`) |

The file is registry metadata only. It is not served by the site or the Worker and is not copied into `dist-mcp/`; `mcp-publisher` uploads it and the Registry exposes it. The endpoint itself is already served by `wrangler.mcp.json` (see [Remote MCP deployment](remote-mcp-deployment.md)).

### Namespace ownership (DNS authentication)

The server name uses the `app.mathboard` namespace, so ownership is proven with a DNS TXT record on the apex `mathboard.app` (reverse-DNS of the domain). The Registry verifies the namespace only, not control of the remote URL.

One-time setup on macOS (system `openssl` is LibreSSL and lacks Ed25519, so use OpenSSL 3):

```sh
brew install mcp-publisher openssl@3
export OPENSSL=/opt/homebrew/opt/openssl@3/bin/openssl

$OPENSSL genpkey -algorithm Ed25519 -out key.pem
PUBLIC_KEY="$($OPENSSL pkey -in key.pem -pubout -outform DER | tail -c 32 | base64)"
echo "mathboard.app. IN TXT \"v=MCPv1; k=ed25519; p=${PUBLIC_KEY}\""
```

Publish that TXT record at the apex (not under a selector such as `_mcp-auth.mathboard.app`), wait for propagation, then keep `key.pem` outside version control and sign in:

```sh
PRIVATE_KEY="$($OPENSSL pkey -in key.pem -noout -text | grep -A3 'priv:' | tail -n +2 | tr -d ' :\n')"
mcp-publisher login dns --domain mathboard.app --private-key "$PRIVATE_KEY"
```

### Validate and publish

The npm wrapper validates the version against `package.json`, warns if the live endpoint reports a different version, then runs `validate` and `publish`:

```sh
npm run mcp:publish-to-registry
npm run mcp:publish-to-registry -- --skip-existing   # only for an identical active version
```

Flags after `--` are forwarded to `publish`; `--no-preflight` skips the live version probe. The underlying CLI accepts the file path as a positional argument (`server.json` is only the default), so the equivalent manual commands are:

```sh
mcp-publisher validate remote-mcp-server.json
mcp-publisher publish remote-mcp-server.json
```

Equivalent offline check without the CLI (unauthenticated endpoint used by `validate`):

```sh
curl -s -X POST https://registry.modelcontextprotocol.io/v0/validate \
  -H 'content-type: application/json' \
  --data-binary @remote-mcp-server.json
# {"valid":true,"issues":[]}
```

Verify the listing after publishing:

```sh
curl "https://registry.modelcontextprotocol.io/v0.1/servers?search=app.mathboard/mathboard"
```

`version` is updated together with `package.json`, `package-lock.json` and the Tauri Cargo files by `npm run version:set -- <major.minor.patch>`; do not edit it by hand. The script refuses to bump if the files disagree. Publish after deploying the matching server release and running `validate`/`publish` again. Published versions are immutable; rerun with `--skip-existing` only for an identical active version. Never commit `key.pem` or the private key.

## Local desktop server

The native Tauri desktop MCP is not submitted. The Registry distributes local servers only through installable packages (`npm`, `PyPI`, `NuGet`, `Cargo`, `OCI`, `MCPB`); MathBoard desktop ships as OS installers and its local MCP is a GUI-hosted loopback Streamable HTTP server with no stdio, a dynamic fallback port and an explicit On/Off switch. Revisit after an installable package or stdio companion exists; see [Local MCP](desktop/LOCAL-MCP.md) and [Stdio draft](desktop/STDIO-DRAFT.md).
