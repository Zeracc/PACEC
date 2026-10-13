#Requires -Version 7
<#
.SYNOPSIS
  Gera o repositório do PACEC Jurídico a partir deste, mantendo o histórico.

.DESCRIPTION
  Clona o repositório atual, reescreve o histórico para conter apenas o que
  pertence ao Jurídico (scripts/juridico-repo/manifesto.json), ajusta os
  arquivos da raiz e prova o resultado rodando `bun run check` dentro do
  repositório gerado. Ver docs/entregas/022-juridico-repositorio-proprio.md.

  Não cria nada no GitHub e não altera este repositório: o destino é uma pasta
  nova, e o `origin` do clone é removido logo no início, para não existir
  caminho de volta por engano.

.PARAMETER Destino
  Pasta que receberá o repositório novo. Precisa não existir ou estar vazia.

.PARAMETER Origem
  Branch ou commit de partida. Padrão: a branch atual.

.PARAMETER PularVerificacao
  Não roda `bun install` nem `bun run check` no repositório gerado. Use só
  para inspecionar o resultado; sem isso, a geração é verificada.
#>
param(
  [Parameter(Mandatory)][string]$Destino,
  [string]$Origem = '',
  [switch]$PularVerificacao
)

$ErrorActionPreference = 'Stop'
$raiz = Resolve-Path (Join-Path $PSScriptRoot '..' '..')
$manifesto = Get-Content (Join-Path $PSScriptRoot 'manifesto.json') -Raw | ConvertFrom-Json

function Passo($texto) { Write-Host "`n==> $texto" -ForegroundColor Cyan }

if (Test-Path $Destino) {
  if ((Get-ChildItem $Destino -Force | Measure-Object).Count -gt 0) {
    throw "Destino existe e não está vazio: $Destino"
  }
} else {
  New-Item -ItemType Directory -Path $Destino | Out-Null
}
$Destino = (Resolve-Path $Destino).Path

Push-Location $raiz
try {
  if (git status --porcelain) {
    throw 'Há alterações não commitadas. O repositório novo sai do histórico, então commite antes.'
  }
  if (-not $Origem) { $Origem = (git rev-parse --abbrev-ref HEAD).Trim() }

  # O que fica: o manifesto do Jurídico. O que sai: todo o resto de apps/ e
  # packages/, mais os arquivos que são só do Contábil.
  $fica = @($manifesto.apps) + @($manifesto.pacotesDoJuridico) +
    @($manifesto.compartilhadosSemBanco) +
    @($manifesto.infraCompartilhada.PSObject.Properties.Name)
  $doWorkspace = Get-ChildItem apps, packages -Directory |
    ForEach-Object { "$($_.Parent.Name)/$($_.Name)" }
  $remover = @($doWorkspace | Where-Object { $_ -notin $fica })
  $remover += @(
    # Pilha, exemplos e imagens do Contábil.
    'docker-compose.yml', 'docker-compose.pilot.yml', '.dockerignore',
    '.env.example', '.env.backup.example',
    # Scripts do Contábil e do piloto.
    'scripts/backup-pilot-postgres.ps1', 'scripts/backup-postgres.sh',
    'scripts/backup-production-postgres.sh', 'scripts/backup-staging-postgres.sh',
    'scripts/check-uazapi-status.ts', 'scripts/deploy-staging.sh',
    'scripts/restore-postgres.sh', 'scripts/rotate-pilot-uazapi.ps1',
    'scripts/start-pilot-quick-tunnel.ps1', 'scripts/start-pilot.ps1',
    'scripts/stop-pilot.ps1', 'scripts/validate-production.ps1',
    'scripts/validate-production.sh'
  )

  # O compose de origem some do histórico na reescrita: lê antes.
  $composeOriginal = Get-Content (Join-Path $raiz 'docker-compose.yml')

  Passo "Clonando $Origem para $Destino"
  git clone --no-hardlinks --branch $Origem . $Destino | Out-Null
} finally {
  Pop-Location
}

Push-Location $Destino
try {
  # Sem origin: o repositório novo nasce sem caminho de volta para este.
  git remote remove origin

  Passo "Reescrevendo o histórico ($($remover.Count) caminhos saem)"
  $alvos = ($remover | ForEach-Object { "'$_'" }) -join ' '
  $env:FILTER_BRANCH_SQUELCH_WARNING = '1'
  git filter-branch --force --prune-empty `
    --index-filter "git rm -r -q --cached --ignore-unmatch $alvos" `
    -- --all 2>&1 | Select-Object -Last 3
  if ($LASTEXITCODE -ne 0) { throw 'filter-branch falhou' }

  # Sobras do filter-branch: referências originais e objetos soltos.
  git for-each-ref --format='%(refname)' refs/original |
    ForEach-Object { git update-ref -d $_ }
  git reflog expire --expire=now --all | Out-Null
  git gc --prune=now --quiet

  Passo 'Ajustando os arquivos da raiz'
  # package.json: saem os scripts do Contábil e do piloto.
  $pacote = Get-Content package.json -Raw | ConvertFrom-Json -AsHashtable
  $scriptsContabeis = @(
    'dev', 'db:up', 'db:down', 'db:migrate', 'db:deploy', 'db:seed', 'db:reset',
    'db:test:reset', 'db:test:deploy', 'test:database', 'test:auth',
    'test:platform', 'test:whatsapp', 'test:whatsapp-safety', 'test:commercial',
    'test:processes', 'test:conversations', 'test:worker', 'test:config', 'pilot:configure',
    'pilot:rotate-uazapi', 'uazapi:status'
  )
  foreach ($nome in $scriptsContabeis) { $pacote.scripts.Remove($nome) | Out-Null }
  # O teste do exemplo .env pertence às apps retiradas do repositório jurídico.
  $pacote.scripts['check'] = $pacote.scripts['check'].Replace(' && bun run test:config', '')
  $pacote.scripts['db:generate'] = 'bun run --filter @pacec/juridico-database generate'
  $pacote.name = 'pacec-juridico'
  ($pacote | ConvertTo-Json -Depth 10) | Set-Content package.json -Encoding utf8NoBOM

  # O container de teste é o único que o Jurídico precisa subir.
  $servico = @()
  $dentro = $false
  foreach ($linha in $composeOriginal) {
    if ($linha -match '^  postgres-test:') { $dentro = $true }
    elseif ($dentro -and $linha -match '^  \S') { break }
    if ($dentro) { $servico += $linha }
  }
  if (-not $servico) { throw 'não achei o serviço postgres-test no compose de origem' }
  @(
    '# Banco de testes do Jurídico: descartável, em memória (tmpfs).',
    '# `bun run juridico:db:test:deploy` sobe este container e aplica o schema.',
    '#',
    '# O nome do projeto é o mesmo do repositório de origem de propósito: se a',
    '# máquina já tiver o container de testes, este Compose o adota em vez de',
    '# tentar criar outro com o mesmo nome e falhar.',
    'name: pacec',
    '',
    'services:'
  ) + $servico | Set-Content docker-compose.yml -Encoding utf8NoBOM

  # .prettierignore e .gitignore perdem as linhas do Contábil.
  foreach ($arquivo in '.prettierignore', '.gitignore') {
    if (-not (Test-Path $arquivo)) { continue }
    (Get-Content $arquivo) |
      Where-Object { $_ -notmatch '^apps/web/|^packages/database/generated' } |
      Set-Content $arquivo -Encoding utf8NoBOM
  }

  git add -A
  git -c user.name='PACEC' -c user.email='pacec@local' commit -q -m @'
chore(repo): separar o PACEC Jurídico em repositório próprio

Histórico preservado: ficam os commits que tocaram o Jurídico. Saem os apps,
pacotes, scripts e a pilha do Contábil. O package.json perde os scripts de lá
e o docker-compose.yml fica só com o banco de testes.

Gerado por scripts/juridico-repo/gerar-repositorio.ps1.
'@

  if ($PularVerificacao) {
    Passo 'Verificação pulada (-PularVerificacao)'
  } else {
    Passo 'bun install no repositório gerado'
    bun install
    if ($LASTEXITCODE -ne 0) { throw 'bun install falhou no repositório gerado' }
    # O build do painel exige a URL pública da API, que vem do .env.juridico
    # e não viaja junto (segredo nenhum viaja). Na verificação, um valor local.
    if (-not $env:NEXT_PUBLIC_JURIDICO_API_URL) {
      $env:NEXT_PUBLIC_JURIDICO_API_URL = 'http://localhost:3101'
    }
    Passo 'bun run check no repositório gerado'
    bun run check
    if ($LASTEXITCODE -ne 0) { throw 'check falhou no repositório gerado' }
  }

  Passo 'Pronto'
  $commits = (git rev-list --count HEAD).Trim()
  $tamanho = [math]::Round((Get-ChildItem .git -Recurse -File | Measure-Object Length -Sum).Sum / 1MB, 1)
  Write-Host "Repositório: $Destino"
  Write-Host "Commits preservados: $commits (origem tinha $(git -C $raiz rev-list --count $Origem))"
  Write-Host "Tamanho do .git: $tamanho MB"
  Write-Host 'Sem `origin`: aponte para o repositório novo quando ele existir.'
  Write-Host 'Os segredos não vêm junto: crie o .env.juridico no destino (examples/juridico/environment.example).'
} finally {
  Pop-Location
}
