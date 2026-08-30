# 入金后台

这是一个面向销售团队的独立客户与入金管理后台，包含客户、订单、回款、销售账号、日报和审计等业务能力。

本仓库是可公开审阅的干净副本：不包含生产数据库、客户资料、上传文件、密钥、Cookie、服务器地址或原私有仓库历史。公开可见不代表放弃著作权，除非另行添加许可证，否则保留全部权利。

## 主要功能

- 管理员与销售分角色登录，支持 TOTP、可信设备和会话失效。
- 客户认领、转移、状态跟踪与销售归属管理。
- 常规入金、特殊票、提款和每日汇总。
- 销售日报、趋势图、筛选、分页与导出。
- 敏感字段应用层加密、操作审计和密码哈希。
- PWA 图标、离线提示和桌面/移动端自适应。

## 技术栈

- Next.js 15、React 19、TypeScript
- Prisma 6、PostgreSQL 16
- Vitest、ESLint

## 本地启动

1. 安装 Node.js 20+、npm 和 Docker Desktop（或本机 PostgreSQL）。
2. 复制环境变量示例：

   ```powershell
   Copy-Item .env.example .env
   ```

3. 修改 `.env` 中的数据库密码、`AUTH_SECRET`、`FIELD_ENCRYPTION_KEY` 和初始账号密码。生产环境必须使用随机强密钥，禁止沿用示例值。
4. 启动数据库并初始化：

   ```powershell
   docker compose up -d db
   npm ci
   npm run db:generate
   npm run db:deploy
   npm run db:seed
   ```

5. 启动应用：

   ```powershell
   npm run dev
   ```

默认入口为 `http://127.0.0.1:3000/admin`。种子账号名称在 `prisma/seed.ts` 中，初始密码只从你自己的 `.env` 读取；首次登录后应立即修改。

## 验证

```powershell
npm run lint
npm run typecheck
npm test
npm run build
```

## 部署提示

- 使用 `npm run db:deploy` 应用迁移，不要在生产环境运行开发迁移命令。
- `ops/nginx-example.conf` 只是无域名、无证书的反向代理模板，部署前需替换示例域名并配置 HTTPS。
- 数据库和上传目录必须独立备份；备份文件不得提交到 Git。
- 公网部署前应配置防火墙、TLS、日志轮转、备份恢复演练和最小权限数据库账号。
