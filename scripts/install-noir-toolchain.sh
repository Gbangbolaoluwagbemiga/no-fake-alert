#!/usr/bin/env bash
# Installs the exact Noir toolchain the on-chain verifier accepts: nargo 1.0.0 and bb 6.1.0
# (D-028: the zero-knowledge UltraKeccakZK flavour). Archives are checked against pinned
# SHA-256 hashes before anything is extracted: rs-soroban-ultrahonk's `toolchain` file for the
# platforms it pins, and GitHub's own release digests for linux/arm64. A tool already on PATH is
# accepted only if its version matches exactly, because a proof from any other bb version is
# rejected on-chain.
set -euo pipefail

NOIR_VERSION=1.0.0
BB_VERSION=6.1.0

case "$(uname -s)_$(uname -m)" in
  Linux_x86_64)
    NOIR_ASSET=x86_64-unknown-linux-gnu; BB_ASSET=amd64-linux
    NOIR_SHA=a62f5b44a6db8ca8f0c20f841aa788ea56776e5aaf2ebd672c02dcf397901264
    BB_SHA=6146d8a9fbe15f6b200397bddd29dde4dc154ae9736be7a4040fb0783ada5ceb ;;
  Linux_aarch64|Linux_arm64)
    # Docker on Apple Silicon. bb 6.1.0 ships a linux/arm64 build (0.87.0 didn't).
    NOIR_ASSET=aarch64-unknown-linux-gnu; BB_ASSET=arm64-linux
    NOIR_SHA=b4ad6521a580c576548f1fc8240d7f2b245ab569a9e8dde33ec0dd6b8cd55056
    BB_SHA=92cfa2d2b4143caf722e21ea60ecda27f1e3453177743d835fdddb7898739f78 ;;
  Darwin_arm64)
    NOIR_ASSET=aarch64-apple-darwin; BB_ASSET=arm64-darwin
    NOIR_SHA=ac2166fc06fe289fd2524f9eb9da228550159c976e88c1013bfc6d0e0b4a2309
    BB_SHA=ae98e57a3a8ad0623276325808a72771ad23afbf119c1725efbdeba9b1fa9a3d ;;
  Darwin_x86_64)
    NOIR_ASSET=x86_64-apple-darwin; BB_ASSET=amd64-darwin
    NOIR_SHA=a68f08c656d7b2e0160feee4194feea790d49e582b40b873a72dc8473d73d64f
    BB_SHA=6c2eff9dc7b3e6bdbda3879aa821269fbb6cb1ba3356b0667fccb2f1a9af2b5b ;;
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
ensure bb "$BB_VERSION" '1{s/^v//;p;}' \
  "https://github.com/AztecProtocol/aztec-packages/releases/download/v${BB_VERSION}/barretenberg-${BB_ASSET}.tar.gz" "$BB_SHA" "$HOME/.bb/bin"
echo "add to PATH: \$HOME/.nargo/bin and \$HOME/.bb/bin"
