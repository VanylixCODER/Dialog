#!/bin/sh
# Every part of ui.mjs side by side; prints each part's result, fails if any part did.
cd "$(dirname "$0")/.." || exit 1
t=$(mktemp -d); for p in messages links calls mic mixed screens desk files watch offline bots servers extras oldextras doing tongues leaving sounds emoji keys players editor stickers pip plugins plugdo plugdocs guard once; do (node test/ui.mjs $p $1 > "$t/$p" 2>&1; echo $? > "$t/$p.code") & done; wait
r=0; for p in messages links calls mic mixed screens desk files watch offline bots servers extras oldextras doing tongues leaving sounds emoji keys players editor stickers pip plugins plugdo plugdocs guard once; do cat "$t/$p"; [ "$(cat "$t/$p.code")" = 0 ] || r=1; done; rm -r "$t"; exit $r
