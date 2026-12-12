# Run the local suite against just the currently installed Desktop runtime, without loading a user profile.
$ErrorActionPreference='Stop'
if (!$env:DSH_NODE_EXECUTABLE -or !$env:DSH_INSTALL_DIR) { throw 'Launch from the DSH desktop shell to use the installed integration modules.' }
$start = [System.Diagnostics.ProcessStartInfo]::new($env:DSH_NODE_EXECUTABLE)
foreach ($argument in @('--import','./test/setup.mjs','--test','--test-reporter=spec','test/*.test.mjs')) { $start.ArgumentList.Add($argument) }
$start.Environment['ELECTRON_RUN_AS_NODE']='1'
$start.Environment['TML_TEST_DSH_INSTALL']=$env:DSH_INSTALL_DIR
$start.WorkingDirectory=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$start.UseShellExecute=$false
$start.RedirectStandardOutput=$true
$start.RedirectStandardError=$true
$start.StandardOutputEncoding=[System.Text.Encoding]::UTF8
$start.StandardErrorEncoding=[System.Text.Encoding]::UTF8
$process=[System.Diagnostics.Process]::Start($start)
$stderr=$process.StandardError.ReadToEndAsync()
$stdout=$process.StandardOutput.ReadToEnd()
$process.WaitForExit()
$stdout -split '\r?\n' | Where-Object { $_ -notmatch '^\s*✔' -or $_ -match 'installed DSH|real DSH service' }
$stderr.Result
exit $process.ExitCode
