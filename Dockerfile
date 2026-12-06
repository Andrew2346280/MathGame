# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN npm install --global pnpm@11.25.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && pnpm prune --prod

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/server ./server
USER node
EXPOSE 3000
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "const http=require('node:http'); const host=process.env.HOST==='::'?'::1':process.env.HOST==='0.0.0.0'?'127.0.0.1':process.env.HOST||'127.0.0.1'; const req=http.get({hostname:host,port:process.env.PORT||3000,path:'/healthz'},res=>{res.resume();process.exitCode=res.statusCode===200?0:1;});req.setTimeout(2000,()=>req.destroy(new Error('timeout')));req.on('error',()=>{process.exitCode=1;});"]
CMD ["node", "server/index.js"]
