FROM node:22-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev && npm cache clean --force
COPY server.js gateway.js restart-scheduler.js storage-client.js auth-store.js server-access.js resource-limits.js ./
RUN node -e "require('./auth-store'); require('./server-access'); require('./resource-limits'); require('./storage-client')"
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data
RUN mkdir -p /data && chown -R node:node /app /data
USER node
EXPOSE 3000
CMD ["node", "server.js"]
