#!/bin/sh
set -eu

rm -rf dist
mkdir -p dist/server dist/client
cp server/lib.js server/seed.js server/takeout-seed.js server/server.js dist/server/
cp -R client/. dist/client/
cp run.sh package.json dist/
chmod 755 dist/run.sh

test -f dist/server/server.js
test -f dist/client/index.html
test -f dist/client/assets/js/app.js
test -f dist/client/assets/css/app.css
