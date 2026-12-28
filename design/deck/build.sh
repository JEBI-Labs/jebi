#!/usr/bin/env bash
# Collects the deck and the shared design files it uses into design/deck/dist, ready for Cloudflare Pages.
set -euo pipefail
cd "$(dirname "$0")/.."
out=deck/dist
[ -d "$out" ] && rm -r "$out"
mkdir -p "$out/deck" "$out/logo"
cp -r fonts img tokens.css ui.css cards.js "$out/"
cp logo/*.svg logo/favicon.ico "$out/logo/"
cp -r deck/index.html deck/deck.css deck/deck.js deck/slides.js deck/shots "$out/deck/"
echo '/ /deck/ 302' > "$out/_redirects"
echo "design/$out: $(find "$out" -type f | wc -l | tr -d ' ') files"
