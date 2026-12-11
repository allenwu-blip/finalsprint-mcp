#!/bin/sh
# Build dist/finalsprint-mcp-<version>.mcpb for Claude Desktop: a clean copy of the server with production dependencies only.
set -eu
cd "$(dirname "$0")/.."
V=$(node -p "require('./package.json').version")
MV=$(node -p "require('./manifest.json').version")
[ "$V" = "$MV" ] || { echo "package.json is $V but manifest.json is $MV" >&2; exit 1; }
OUT="$PWD/dist/finalsprint-mcp-$V.mcpb"
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
cp -R index.js lib package.json package-lock.json manifest.json README.md LICENSE "$STAGE/"
(cd "$STAGE" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund)
mkdir -p dist
npx -y @anthropic-ai/mcpb@2.1.2 pack "$STAGE" "$OUT"
openssl dgst -sha256 "$OUT"
