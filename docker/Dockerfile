FROM node:24-bookworm-slim AS dependencies
WORKDIR /workspace
RUN npm install --global pnpm@12.21.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

FROM dependencies AS portal
RUN pnpm install --frozen-lockfile
COPY admin ./admin
COPY core/notifications/channels.js ./core/notifications/
RUN pnpm run build

FROM dependencies AS production
RUN pnpm install --prod --frozen-lockfile

FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /workspace
COPY --from=production /workspace/node_modules ./node_modules
COPY --from=portal /workspace/admin/dist ./admin/dist
COPY core ./core
COPY drizzle ./drizzle
RUN chmod -R a+rX ./drizzle
COPY scripts/db-migrate.js ./scripts/db-migrate.js
COPY index.js assets.js package.json ./
USER node
EXPOSE 3000
CMD ["node", "index.js"]
