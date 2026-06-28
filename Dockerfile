# Buildline server — runs on Google Cloud Run, Render, Railway, Fly, or any Docker host.
FROM node:22-slim
WORKDIR /app

# Install dependencies first (better layer caching)
COPY package*.json ./
RUN npm install --omit=dev

# App source
COPY . .

ENV NODE_ENV=production
# Cloud Run provides PORT (usually 8080); the server reads process.env.PORT.
ENV PORT=8080
EXPOSE 8080

CMD ["npm", "start"]
