# Copyright 2026 The Xerxes-Agents Author @erfanzar (Erfan Zare Chavoshi).
# Licensed under the Apache License, Version 2.0.
#requires -Version 5.1

[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$forkUrls = @(
    'https://github.com/moamkh/Xerxes-Agents.git',
    'git@github.com:moamkh/Xerxes-Agents.git'
)
$upstreamUrl = 'https://github.com/erfanzar/Xerxes-Agents.git'

function Invoke-Git {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string[]]$Arguments,

        [int[]]$AllowedExitCodes = @(0)
    )

    $output = @(& git @Arguments)
    $exitCode = $LASTEXITCODE
    if ($AllowedExitCodes -notcontains $exitCode) {
        throw "git $($Arguments[0]) failed with exit code $exitCode. No merge or reset was performed."
    }

    [pscustomobject]@{
        ExitCode = $exitCode
        Output   = $output
    }
}

function Assert-SingleValue {
    param(
        [Parameter(Mandatory = $true)]
        [string[]]$Values,

        [Parameter(Mandatory = $true)]
        [string[]]$AllowedValues,

        [Parameter(Mandatory = $true)]
        [string]$Description
    )

    if ($Values.Count -ne 1) {
        throw "$Description must have exactly one value."
    }

    $matched = $false
    foreach ($allowedValue in $AllowedValues) {
        if ($Values[0] -ceq $allowedValue) {
            $matched = $true
            break
        }
    }

    if (-not $matched) {
        throw "$Description does not match the required value. Refusing to continue."
    }
}

$gitCommand = Get-Command git -CommandType Application -ErrorAction SilentlyContinue
if ($null -eq $gitCommand) {
    throw 'Git for Windows was not found on PATH.'
}

$expectedRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).ProviderPath
Push-Location -LiteralPath $expectedRoot
try {
    $topLevel = Invoke-Git -Arguments @('rev-parse', '--show-toplevel')
    if ($topLevel.Output.Count -ne 1) {
        throw 'Could not determine a unique repository root.'
    }

    $actualRoot = (Resolve-Path -LiteralPath $topLevel.Output[0]).ProviderPath
    $normalizedExpectedRoot = [IO.Path]::GetFullPath($expectedRoot).TrimEnd('\', '/')
    $normalizedActualRoot = [IO.Path]::GetFullPath($actualRoot).TrimEnd('\', '/')
    if (-not [string]::Equals($normalizedExpectedRoot, $normalizedActualRoot, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'The script must be located in the scripts directory of the repository root.'
    }

    $originFetch = Invoke-Git -Arguments @('remote', 'get-url', '--all', 'origin')
    Assert-SingleValue -Values $originFetch.Output -AllowedValues $forkUrls -Description 'The origin fetch URL'

    $originPush = Invoke-Git -Arguments @('remote', 'get-url', '--all', '--push', 'origin')
    Assert-SingleValue -Values $originPush.Output -AllowedValues $forkUrls -Description 'The origin push URL'

    $remotes = (Invoke-Git -Arguments @('remote')).Output
    $upstreamExists = @($remotes | Where-Object { $_ -ceq 'upstream' }).Count -eq 1
    if (-not $upstreamExists) {
        $null = Invoke-Git -Arguments @('remote', 'add', 'upstream', $upstreamUrl)
    }
    else {
        $upstreamFetch = Invoke-Git -Arguments @('remote', 'get-url', '--all', 'upstream')
        Assert-SingleValue -Values $upstreamFetch.Output -AllowedValues @($upstreamUrl) -Description 'The upstream fetch URL'
    }

    $null = Invoke-Git -Arguments @('remote', 'set-url', '--push', 'upstream', 'DISABLED')
    $null = Invoke-Git -Arguments @('config', '--local', 'remote.pushDefault', 'origin')
    $null = Invoke-Git -Arguments @('config', '--local', 'push.default', 'simple')

    $upstreamPush = Invoke-Git -Arguments @('remote', 'get-url', '--all', '--push', 'upstream')
    Assert-SingleValue -Values $upstreamPush.Output -AllowedValues @('DISABLED') -Description 'The upstream push URL'

    $pushDefault = Invoke-Git -Arguments @('config', '--local', '--get', 'remote.pushDefault')
    Assert-SingleValue -Values $pushDefault.Output -AllowedValues @('origin') -Description 'remote.pushDefault'

    $pushBehavior = Invoke-Git -Arguments @('config', '--local', '--get', 'push.default')
    Assert-SingleValue -Values $pushBehavior.Output -AllowedValues @('simple') -Description 'push.default'

    # Fetch into FETCH_HEAD only. Git permits non-fast-forward changes to
    # refs/remotes/* even when the refspec has no '+' prefix.
    $trackingRef = 'refs/remotes/upstream/main'
    $previous = Invoke-Git -Arguments @('rev-parse', '--verify', '--quiet', "$trackingRef^{commit}") -AllowedExitCodes @(0, 1)
    $windows = (Invoke-Git -Arguments @('rev-parse', '--verify', 'refs/heads/windows^{commit}')).Output[0]
    Write-Host 'Remote configuration verified. Fetching upstream/main without tags.'
    try {
        $null = Invoke-Git -Arguments @('fetch', '--no-tags', '--no-recurse-submodules', '--refmap=', 'upstream', 'refs/heads/main')
    }
    catch {
        throw "Upstream fetch failed. Stop for manual review. If upstream history was rewritten, do not force-fetch it. $($_.Exception.Message)"
    }

    $incoming = (Invoke-Git -Arguments @('rev-parse', '--verify', 'FETCH_HEAD^{commit}')).Output[0]
    $expected = '0' * $incoming.Length
    if ($previous.ExitCode -eq 0) {
        $expected = $previous.Output[0]
        $forward = Invoke-Git -Arguments @('merge-base', '--is-ancestor', $expected, $incoming) -AllowedExitCodes @(0, 1)
        if ($forward.ExitCode -ne 0) {
            throw 'The upstream history has changed. Refusing to move upstream/main backwards or sideways.'
        }
    }

    $mergeBase = Invoke-Git -Arguments @('merge-base', $windows, $incoming) -AllowedExitCodes @(0, 1)
    if ($mergeBase.ExitCode -eq 1) {
        throw 'windows and upstream/main have unrelated histories. Refusing to report incoming changes.'
    }
    if ($mergeBase.Output.Count -ne 1) {
        throw 'Could not determine a unique merge base for windows and upstream/main.'
    }

    $null = Invoke-Git -Arguments @('update-ref', '--no-deref', $trackingRef, $incoming, $expected)
    $range = "$windows..$incoming"
    $countResult = Invoke-Git -Arguments @('rev-list', '--count', $range)
    $incomingCount = 0
    if ($countResult.Output.Count -ne 1 -or -not [int]::TryParse($countResult.Output[0], [ref]$incomingCount)) {
        throw 'Could not determine the incoming commit count.'
    }

    Write-Host "Incoming commits (windows..upstream/main): $incomingCount"
    Write-Host 'Recent incoming commits (up to 10):'
    $recent = Invoke-Git -Arguments @('log', '--no-color', '--oneline', '-n', '10', $range)
    if ($recent.Output.Count -eq 0) {
        Write-Host '  (none)'
    }
    else {
        foreach ($line in $recent.Output) {
            Write-Host $line
        }
    }

    Write-Host 'Check complete. No merge or reset was performed.'
}
finally {
    Pop-Location
}
