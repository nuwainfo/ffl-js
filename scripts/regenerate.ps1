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

param(
  [Parameter(Mandatory)][string]$APE,
  [string]$APEBind = 'apebind'
)

$root = (Resolve-Path "$PSScriptRoot/..").Path
$apePath = (Resolve-Path $APE).Path
$generatedRoot = Join-Path ([IO.Path]::GetTempPath()) ("ffl-js-generated-" + [Guid]::NewGuid().ToString('N'))
$generatedSource = Join-Path $generatedRoot 'src'
$generatedFiles = [ordered]@{
  'client.js' = '_generated.js'
  'client.d.ts' = '_generated.d.ts'
  '_operations.js' = '_operations.js'
  '_operations.d.ts' = '_operations.d.ts'
  '_host_node.js' = '_host_node.js'
  '_host_node.d.ts' = '_host_node.d.ts'
  '_runtime.js' = '_runtime.js'
  '_runtime.d.ts' = '_runtime.d.ts'
  'bin/ffl.com' = 'bin/ffl.com'
}

try {
  & $APEBind generate "$root/binding/ffl.apebind.yaml" --ape $apePath --lang node --output $generatedRoot
  if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
  }

  foreach ($entry in $generatedFiles.GetEnumerator()) {
    Copy-Item -LiteralPath (Join-Path $generatedSource $entry.Key) -Destination (Join-Path $root "src/ffl/$($entry.Value)") -Force
  }
}
finally {
  if (Test-Path $generatedRoot) {
    Remove-Item -LiteralPath $generatedRoot -Recurse -Force
  }
}
