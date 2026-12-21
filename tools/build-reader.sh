#!/bin/bash
# Usage from the repository root: bash tools/build-reader.sh <output-directory>
set -eu
mkdir -p "$1"
cp connect/reader.js "$1/reader.js"
xcrun clang -Os -Wall -Wextra -mmacosx-version-min=11.0 -fobjc-arc -framework Cocoa -framework WebKit tools/RoleIndexWeb.m -o "$1/RoleIndexWeb"
codesign --force --sign - --timestamp=none --identifier com.roleindex.boardreader "$1/RoleIndexWeb"
codesign --verify --strict "$1/RoleIndexWeb"
