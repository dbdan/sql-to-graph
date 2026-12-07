# Windows version of demo.sh. Run from the repo root: powershell -ExecutionPolicy Bypass -File demo.ps1
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$py = if ($env:PYTHON) { $env:PYTHON } else { "python" }
Remove-Item -ErrorAction SilentlyContinue stores/chinook.rl, stores/chinook-legacy.rl
& $py data/make_legacy.py data/chinook.sqlite data/chinook-legacy.sqlite
Write-Host "`n== Import Chinook with its declared keys"
& $py -m sql_to_graph data/chinook.sqlite --out stores/chinook.rl
Write-Host "`n== Import the legacy copy (no declared keys) and infer them"
& $py -m sql_to_graph data/chinook-legacy.sqlite --out stores/chinook-legacy.rl --infer --answer-key data/chinook-legacy.answer-key.json --report docs/chinook-legacy-report.md
Get-ChildItem queries/*.cypher | ForEach-Object {
  Write-Host "`n== $($_.Name) on stores/chinook-legacy.rl"
  & $py -m sql_to_graph.query stores/chinook-legacy.rl $_.FullName
}
