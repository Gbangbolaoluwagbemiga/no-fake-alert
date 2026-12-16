#!/usr/bin/env bash
# Installs the exact Noir toolchain the on-chain verifier accepts: nargo 1.0.0-beta.9
# and bb 0.87.0. Archives are checked against pinned SHA-256 hashes (the same pins the
# verifier repo uses) before anything is extracted. A tool already on PATH is accepted
# only if its version matches exactly, because a proof from any other bb version is
# rejected on-chain.
set -euo pipefail

NOIR_VERSION=1.0.0-beta.9
BB_VERSION=0.87.0

case "$(uname -s)_$(uname -m)" in
  Linux_x86_64)
    NOIR_ASSET=x86_64-unknown-linux-gnu; BB_ASSET=amd64-linux
    NOIR_SHA=4cf8114deb1f99bfeca415974a7e504ce2d773c483bc16e92f69af01ba94707d
    BB_SHA=829b714287085ff4562ba2c64f9c8128463650d833bdd1db5d5a33471dcd67cb ;;
  Linux_aarch64|Linux_arm64)
    # Docker on Apple Silicon. Aztec publishes no bb 0.87.0 for linux/arm64, so only nargo is
    # installed; Teller then proves with bb.js, whose proofs are byte-identical (D-018, D-020).
    NOIR_ASSET=aarch64-unknown-linux-gnu; BB_ASSET=
    NOIR_SHA=5679516545ba4fd7f959fadaf591738e27198497f8106ef785bf79f8ee11b403
    BB_SHA= ;;
  Darwin_arm64)
    NOIR_ASSET=aarch64-apple-darwin; BB_ASSET=arm64-darwin
    NOIR_SHA=bb3bd4007075991067c73267346edf44ffe30eb6a1ce93bce8bf5f1667f60659
    BB_SHA=29007919d4badea047f660f55bcbc38acd6e88f07722cc63f84baec816be1751 ;;
  Darwin_x86_64)
    NOIR_ASSET=x86_64-apple-darwin; BB_ASSET=amd64-darwin
    NOIR_SHA=1097b1c64806d21469a512bf7730edb65a90d8e1426a9388f3f98f611ea39322
    BB_SHA=a996534031c898b65123197979284aa92bd377c1ebc13318a82476a82f9cc781 ;;
  *) echo "unsupported platform: $(uname -s) $(uname -m)" >&2; exit 1 ;;
esac

export PATH="${HOME}/.nargo/bin:${HOME}/.bb/bin:${PATH}"

ensure() { # ensure <tool> <version> <version-parse-sed> <url> <sha256> <dest>
  local tool=$1 version=$2 parse=$3 url=$4 sha=$5 dest=$6 tmp found got
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "installing $tool $version"
    tmp=$(mktemp)
    curl -fsSL "$url" -o "$tmp"
    if command -v sha256sum >/dev/null 2>&1; then got=$(sha256sum "$tmp" | cut -d' ' -f1); else got=$(shasum -a 256 "$tmp" | cut -d' ' -f1); fi
    [[ "$got" == "$sha" ]] || { rm -f "$tmp"; echo "sha256 mismatch for $url" >&2; exit 1; }
    mkdir -p "$dest" && tar -xzf "$tmp" -C "$dest" && rm -f "$tmp"
    [[ -n "${GITHUB_PATH:-}" ]] && echo "$dest" >> "$GITHUB_PATH"
  fi
  found=$("$tool" --version 2>/dev/null | sed -n "$parse" || true)
  [[ "$found" == "$version" ]] || { echo "$tool at $(command -v "$tool") is '$found', need '$version'" >&2; "$tool" --version >&2 || true; exit 1; }
  echo "$tool $found ok"
}

ensure nargo "$NOIR_VERSION" '1s/^nargo version = //p' \
  "https://github.com/noir-lang/noir/releases/download/v${NOIR_VERSION}/noir-${NOIR_ASSET}.tar.gz" "$NOIR_SHA" "$HOME/.nargo/bin"
if [[ -z "$BB_ASSET" ]]; then
  echo "bb: no official $BB_VERSION build for $(uname -s) $(uname -m); provers will use bb.js (same proofs)"
else
ensure bb "$BB_VERSION" '1{s/^v//;p;}' \
  "https://github.com/AztecProtocol/aztec-packages/releases/download/v${BB_VERSION}/barretenberg-${BB_ASSET}.tar.gz" "$BB_SHA" "$HOME/.bb/bin"
fi
echo "add to PATH: \$HOME/.nargo/bin and \$HOME/.bb/bin"
