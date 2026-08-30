$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$service = Get-Service -Name "postgresql-x64-17" -ErrorAction SilentlyContinue

if (-not $service) {
  Write-Host "未找到 PostgreSQL 17，请先按 README 安装数据库。" -ForegroundColor Red
  Read-Host "按回车退出"
  exit 1
}

if ($service.Status -ne "Running") {
  Start-Service -Name $service.Name
  $service.WaitForStatus("Running", [TimeSpan]::FromSeconds(20))
}

$listener = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue
if (-not $listener) {
  Start-Process -FilePath "npm.cmd" -ArgumentList @("run", "dev", "--", "-p", "3000") -WorkingDirectory $root
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    Start-Sleep -Seconds 1
    try {
      $response = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:3000/zhangsan" -TimeoutSec 2
      if ($response.StatusCode -eq 200) { break }
    } catch { }
  }
}

Start-Process "http://127.0.0.1:3000/zhangsan"
Write-Host "销售测试入口已打开：http://127.0.0.1:3000/zhangsan" -ForegroundColor Green
Write-Host "管理员入口：http://127.0.0.1:3000/admin"
Write-Host "销售账号：zhangsan"
Write-Host "销售初始密码：读取 .env 中的 SEED_ADMIN_PASSWORD（首次登录后按提示修改）"
