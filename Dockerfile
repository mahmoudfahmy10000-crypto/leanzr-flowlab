# One image: the API and the built site together.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --legacy-peer-deps
COPY . .
RUN npm run site

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --legacy-peer-deps && npm i --no-save tsx@4
COPY --from=build /app/dist-site ./dist-site
COPY server ./server
COPY shared ./shared
COPY tsconfig.json ./
ENV SITE_DIR=/app/dist-site
# The image ships the site and the API; it does not need to write anywhere inside itself.
# Running as the stock unprivileged user keeps a bug in the server from being root's bug.
USER node
EXPOSE 8787
# The installed binary, not npx: npx would look for a package to download at start-up.
CMD ["node_modules/.bin/tsx", "server/index.ts"]
