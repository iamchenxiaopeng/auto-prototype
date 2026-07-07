# Auto-Prototype 部署方案

## ⚠️ 安全警告

您当前的 `OPENAI_API_KEY`（`sk-hLd1U8dhwc3h06q8fLEcXL390aSR8ZfFYneZyqWOxZER2z73`）已在之前的文件读取中暴露。**请立即轮换您的 API Key**，并确保新的 Key 仅存储在服务器环境变量中，切勿提交到任何代码仓库。

---

## 项目架构概述

```
┌─────────────────────────────────────────────────────────────────┐
│                        Nginx (反向代理)                        │
│  ┌─────────────┐    ┌─────────────┐    ┌───────────────────┐   │
│  │ /api/*      │    │ /vendor/*   │    │ 其他静态文件       │   │
│  │ → localhost:4100│ │ → localhost:4100│ │ → /var/www/app/web│   │
│  └─────────────┘    └─────────────┘    └───────────────────┘   │
└─────────────────────────────────────────────────────────────────┘
                               │
          ┌────────────────────┴────────────────────┐
          ▼                                         ▼
┌───────────────────────┐              ┌─────────────────────────┐
│    Node.js API        │              │     静态文件目录         │
│    (PM2 管理)         │              │  /var/www/app/web/dist │
│    localhost:4100     │              │                         │
│    /var/www/app/api   │              │                         │
└───────────────────────┘              └─────────────────────────┘
          │
          ▼
┌───────────────────────┐
│     数据持久化         │
│   /var/www/app/data   │
└───────────────────────┘
```

## 一、服务器环境准备

### 1.1 系统要求

| 项目 | 推荐配置 |
|------|----------|
| 操作系统 | Ubuntu 20.04 / 22.04 LTS |
| CPU | 2核以上 |
| 内存 | 2GB以上 |
| 磁盘 | 20GB以上 |
| 端口 | 开放 80、443、22 |

### 1.2 安装依赖

```bash
# 更新系统
sudo apt update && sudo apt upgrade -y

# 安装 Node.js 20.x
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs

# 验证 Node.js 版本
node --version  # 应显示 v20.x.x

# 安装 PM2 进程管理器
sudo npm install -g pm2

# 安装 Nginx
sudo apt install -y nginx

# 安装 Git
sudo apt install -y git

# 安装 Certbot (HTTPS)
sudo apt install -y certbot python3-certbot-nginx

# 配置防火墙
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 22/tcp
sudo ufw enable
```

## 二、项目部署

### 2.1 创建项目目录

```bash
sudo mkdir -p /var/www/app
sudo chown -R $USER:$USER /var/www/app
cd /var/www/app

# 克隆项目
git clone <your-repo-url> .

# 安装项目依赖
npm install

# 构建 API
npm run build -w apps/api

# 构建 Web
npm run build -w apps/web
```

### 2.2 配置环境变量

创建 `.env` 文件：

```bash
mkdir -p apps/api && cp apps/api/.env.example apps/api/.env
nano apps/api/.env
```

配置内容：

```env
# 服务器端口
PORT=4100

# Web 前端域名（生产环境必须修改）
WEB_ORIGIN=https://your-domain.com

# 大模型配置
OPENAI_BASE_URL=https://apihub.agnes-ai.com/v1
OPENAI_API_KEY=your-new-api-key-here  # ⚠️ 使用新的 API Key
OPENAI_MODEL=agnes-2.0-flash
OPENAI_PLANNER_MAX_TOKENS=1200
OPENAI_FILE_MAX_TOKENS=12000
OPENAI_FILE_MAX_CHUNKS=4
OPENAI_REQUEST_TIMEOUT_MS=360000

# 公共访问地址（生产环境必须修改）
PUBLIC_BASE_URL=https://your-domain.com
```

> **安全警告**：`.env` 文件包含敏感信息（API Key），已在 `.gitignore` 中排除，切勿提交到版本控制。

### 2.3 配置 PM2

创建 PM2 配置文件 `ecosystem.config.cjs`（使用 CommonJS 格式）：

```bash
nano ecosystem.config.cjs
```

配置内容：

```javascript
module.exports = {
  apps: [{
    name: 'auto-prototype-api',
    script: './apps/api/dist/index.js',
    cwd: '/var/www/app',
    instances: 1,
    autorestart: true,
    watch: false,
    max_memory_restart: '1G',
    env: {
      NODE_ENV: 'production'
    },
    env_production: {
      NODE_ENV: 'production'
    },
    error_file: '/var/www/app/.logs/error.log',
    out_file: '/var/www/app/.logs/out.log',
    merge_logs: true,
    log_date_format: 'YYYY-MM-DD HH:mm:ss'
  }]
}
```

创建日志目录并启动服务：

```bash
mkdir -p .logs
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup
```

验证服务状态：

```bash
pm2 status
pm2 logs auto-prototype-api
```

### 2.4 配置 Nginx

创建 Nginx 配置文件：

```bash
sudo nano /etc/nginx/sites-available/auto-prototype
```

配置内容：

```nginx
server {
    listen 80;
    server_name your-domain.com www.your-domain.com;

    # 前端静态文件
    location / {
        root /var/www/app/apps/web/dist;
        try_files $uri $uri/ /index.html;
        expires 1y;
        add_header Cache-Control "public, immutable";
    }

    # API 代理
    location /api/ {
        proxy_pass http://localhost:4100/api/;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_cache off;
    }

    # 第三方库代理
    location /vendor/ {
        proxy_pass http://localhost:4100/vendor/;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_buffering on;
        expires 1y;
    }
}
```

启用配置并测试：

```bash
sudo ln -s /etc/nginx/sites-available/auto-prototype /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl restart nginx
```

## 三、配置 HTTPS

### 3.1 申请 SSL 证书

```bash
sudo certbot --nginx -d your-domain.com -d www.your-domain.com
```

按照提示操作，选择：
- 输入邮箱
- 同意服务条款
- 是否分享邮箱（选否）
- 选择重定向 HTTP 到 HTTPS

### 3.2 验证 HTTPS

```bash
sudo systemctl status nginx
curl -I https://your-domain.com
```

## 四、数据持久化

项目使用 `data/` 目录存储所有项目数据和草稿，需要确保：

1. **数据备份**：定期备份 `data/` 目录
2. **权限设置**：确保 Node.js 进程对该目录有读写权限

### 4.1 设置目录权限

```bash
sudo chown -R $USER:$USER /var/www/app/data
```

### 4.2 自动备份脚本

创建备份脚本 `/var/www/app/backup.sh`：

```bash
#!/bin/bash
BACKUP_DIR="/var/www/app/backups"
DATE=$(date +%Y%m%d_%H%M%S)
mkdir -p $BACKUP_DIR

# 压缩数据目录
tar -czf "$BACKUP_DIR/data_$DATE.tar.gz" /var/www/app/data

# 保留最近 7 天的备份
find $BACKUP_DIR -name "data_*.tar.gz" -mtime +7 -delete

echo "Backup completed: $BACKUP_DIR/data_$DATE.tar.gz"
```

设置定时任务（每天凌晨 2 点备份）：

```bash
chmod +x /var/www/app/backup.sh
crontab -e
```

添加：

```
0 2 * * * /var/www/app/backup.sh >> /var/www/app/.logs/backup.log 2>&1
```

## 五、部署脚本

创建一键部署脚本 `deploy.sh`：

```bash
#!/bin/bash
set -e

echo "=== 开始部署 ==="

# 1. 拉取最新代码
echo "1. 拉取代码..."
git pull origin main

# 2. 安装依赖
echo "2. 安装依赖..."
npm install

# 3. 构建项目
echo "3. 构建 API..."
npm run build -w apps/api

echo "4. 构建 Web..."
npm run build -w apps/web

# 5. 重启服务
echo "5. 重启 API 服务..."
pm2 reload ecosystem.config.cjs

echo "=== 部署完成 ==="
pm2 status
```

使用方式：

```bash
chmod +x deploy.sh
./deploy.sh
```

## 六、监控与日志

### 6.1 PM2 监控

```bash
# 查看进程状态
pm2 status

# 查看实时日志
pm2 logs auto-prototype-api --lines 100

# 查看内存使用
pm2 monit

# 重启服务
pm2 restart auto-prototype-api

# 停止服务
pm2 stop auto-prototype-api
```

### 6.2 Nginx 日志

```bash
# 访问日志
tail -f /var/log/nginx/access.log

# 错误日志
tail -f /var/log/nginx/error.log
```

## 七、常见问题

### Q1: 端口被占用

```bash
# 查找占用 4100 端口的进程
sudo lsof -i :4100

# 杀死进程
sudo kill -9 <PID>
```

### Q2: PM2 启动失败

```bash
# 查看详细错误日志
pm2 logs auto-prototype-api

# 手动测试启动（检查环境变量和依赖）
cd /var/www/app && node apps/api/dist/index.js
```

### Q3: HTTPS 证书过期

```bash
# 续期证书
sudo certbot renew --dry-run
sudo certbot renew
sudo systemctl restart nginx
```

### Q4: 前端无法访问 API

检查：
1. Nginx 配置是否正确代理 `/api/` 路径
2. API 服务是否正常运行（`pm2 status`）
3. `WEB_ORIGIN` 环境变量是否正确设置为域名

### Q5: import.meta.resolve 找不到模块

生产环境中 `import.meta.resolve` 需要正确解析 npm 包路径。确保：
- 在项目根目录运行 `npm install`
- 不要删除 `node_modules` 目录
- PM2 的 `cwd` 设置为项目根目录 `/var/www/app`

## 八、安全建议

1. **禁止直接访问端口**：不要在防火墙开放 4100 端口，所有请求通过 Nginx 代理
2. **定期更新依赖**：使用 `npm audit` 检查安全漏洞
3. **API Key 轮换**：定期更换 `OPENAI_API_KEY`，切勿提交到版本控制
4. **禁用调试模式**：确保生产环境 `NODE_ENV=production`
5. **限制日志大小**：定期清理日志文件，避免磁盘空间耗尽
6. **启用防火墙**：使用 `ufw` 限制仅必要端口可访问

## 九、启动流程

```bash
# 首次部署完整流程
cd /var/www/app
pm2 start ecosystem.config.cjs
sudo systemctl start nginx

# 检查服务状态
pm2 status
sudo systemctl status nginx
```

## 十、停止流程

```bash
pm2 stop auto-prototype-api
sudo systemctl stop nginx
```

## 十一、目录结构

```
/var/www/app/
├── apps/
│   ├── api/
│   │   ├── dist/          # API 编译输出
│   │   ├── src/           # API 源代码
│   │   └── .env           # API 环境变量
│   └── web/
│       └── dist/          # Web 构建输出
├── data/                  # 数据持久化目录
├── ecosystem.config.cjs   # PM2 配置
├── deploy.sh              # 部署脚本
├── backup.sh              # 备份脚本
├── .logs/                 # 日志目录
└── backups/               # 备份目录
```

---

## 十二、Docker 一键部署（推荐）

### 12.1 前置条件

服务器需安装 Docker 和 Docker Compose：

```bash
# 安装 Docker
curl -fsSL https://get.docker.com | sh

# 安装 Docker Compose
sudo apt install -y docker-compose-plugin

# 验证安装
docker --version
docker compose version
```

### 12.2 一键部署步骤

```bash
# 1. 克隆项目
git clone <your-repo-url> .
cd auto-prototype

# 2. 复制环境变量模板
cp apps/api/.env.docker apps/api/.env

# 3. 编辑环境变量（必须修改 OPENAI_API_KEY）
nano apps/api/.env

# 4. 一键启动所有服务
docker compose up -d
```

### 12.3 验证部署

```bash
# 查看容器状态
docker compose ps

# 查看日志
docker compose logs -f

# 访问应用
curl http://localhost
```

### 12.4 Docker 架构

```
┌─────────────────────────────────────────────────────┐
│                  Docker 网络                        │
│                                                     │
│  ┌──────────────┐        ┌────────────────────────┐ │
│  │    Nginx     │        │       API              │ │
│  │  (Port 80)   │◄──────│     (Port 4100)        │ │
│  │              │        │                        │ │
│  │ 静态文件服务  │        │  Node.js + node_modules│ │
│  │ /api → API   │        │  data/ (Docker Volume) │ │
│  └──────────────┘        └────────────────────────┘ │
└─────────────────────────────────────────────────────┘
```

### 12.5 常用 Docker 命令

```bash
# 启动服务
docker compose up -d

# 停止服务
docker compose down

# 重启服务
docker compose restart

# 查看日志
docker compose logs -f
docker compose logs -f api

# 重新构建并启动
docker compose up -d --build

# 查看容器状态
docker compose ps

# 进入 API 容器
docker compose exec api bash

# 查看数据卷
docker volume ls
docker volume inspect auto-prototype_auto-prototype-data
```

### 12.6 Docker 配置文件说明

| 文件 | 用途 |
|------|------|
| `docker-compose.yml` | Docker Compose 编排文件，定义 API 和 Nginx 服务 |
| `apps/api/Dockerfile` | API 服务的 Docker 构建文件（多阶段构建） |
| `apps/api/nginx.conf` | Nginx 容器配置文件 |
| `apps/api/.env.docker` | Docker 环境变量模板 |
| `.dockerignore` | Docker 构建时忽略的文件 |

### 12.7 数据持久化

Docker 使用命名卷 `auto-prototype-data` 持久化数据，数据存储在：

```
/var/lib/docker/volumes/auto-prototype_auto-prototype-data/_data
```

### 12.8 更新部署

```bash
# 拉取最新代码
git pull origin main

# 重新构建并启动
docker compose up -d --build
```

### 12.9 配置 HTTPS

```bash
# 安装 Certbot
sudo apt install -y certbot

# 申请证书
sudo certbot certonly --standalone -d your-domain.com

# 将证书挂载到 Nginx 容器
# 修改 docker-compose.yml 添加证书挂载
```