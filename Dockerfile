FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY scripts ./scripts
COPY src ./src
COPY public ./public
COPY fixtures ./fixtures
COPY server.mjs docker-entrypoint.sh ./
ENV DATA_DIR=/app/data DOTENV_CONFIG_PATH=/app/data/.env PORT=3000
EXPOSE 3000
ENTRYPOINT ["./docker-entrypoint.sh"]
