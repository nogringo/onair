FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG VITE_RELAYS
RUN npm run build

FROM caddy:2
COPY --from=build /app/dist /srv/www
