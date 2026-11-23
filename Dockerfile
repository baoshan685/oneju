# ONEJU · 一句话越狱 — 魔搭创空间（Docker 类型）部署镜像
#
# 平台约定：容器内服务必须监听 0.0.0.0:7860。
# 运行时依赖 tsx 直接执行 TypeScript 源码（server/index.ts 用 './api.js' 指回 .ts，
# 只有 tsx 能解析这种写法），因此 tsx 必须放在 dependencies 而不是 devDependencies。
#
# 构建：docker build -t oneju .
# 本地自检：docker run --rm -p 7860:7860 --env-file .env oneju

# ---------- 构建阶段 ----------
FROM node:22-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json vite.config.ts index.html ./
COPY src ./src
COPY server ./server
COPY shared ./shared

RUN npm run build

# ---------- 运行阶段 ----------
FROM node:22-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY server ./server
COPY shared ./shared
COPY tsconfig.json ./

# 创空间要求：监听 0.0.0.0:7860
ENV PORT=7860
ENV HOST=0.0.0.0
EXPOSE 7860

# 注意：官方参赛指南明确要求 Dockerfile 里配置 ENTRYPOINT（不是 CMD），
# 且在代码中把服务起在 0.0.0.0:7860。这里用 ENTRYPOINT 并刻意不写 CMD，
# 避免平台传入的参数被追加到命令后面。
ENTRYPOINT ["npx", "tsx", "server/index.ts"]
