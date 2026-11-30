#!/usr/bin/env sh
# SPDX-License-Identifier: Apache-2.0
#
# FastFileLink JavaScript binding - Fast, no-fuss file sharing
# Copyright (C) 2025-2026 FastFileLink contributors
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.
set -eu

if [ "$#" -ne 1 ]; then
  echo "Usage: $0 /path/to/ffl.com" >&2
  exit 2
fi

root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
generatedRoot=$(mktemp -d "${TMPDIR:-/tmp}/ffl-js-generated.XXXXXX")
generatedSource="$generatedRoot/src"

cleanup() {
  rm -rf "$generatedRoot"
}

trap cleanup EXIT HUP INT TERM

"${APEBIND:-apebind}" generate "$root/binding/ffl.apebind.yaml" --ape "$1" --lang node --output "$generatedRoot"

cp "$generatedSource/client.js" "$root/src/ffl/_generated.js"
cp "$generatedSource/client.d.ts" "$root/src/ffl/_generated.d.ts"
for module in _operations _host_node _runtime; do
  cp "$generatedSource/$module.js" "$root/src/ffl/$module.js"
  cp "$generatedSource/$module.d.ts" "$root/src/ffl/$module.d.ts"
done
cp "$generatedSource/bin/ffl.com" "$root/src/ffl/bin/ffl.com"
