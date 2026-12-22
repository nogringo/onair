FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY allowlist.js app.js authorize.js server.js thumbnails.js ./
USER node
EXPOSE 8080
CMD ["node", "server.js"]
