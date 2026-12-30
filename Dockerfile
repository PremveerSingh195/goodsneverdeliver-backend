# ---- Stage 1: Build TypeScript + Prisma Client ----
FROM node:22-alpine AS builder
WORKDIR /app

# Install dependencies using lockfile for reproducible builds
COPY package.json package-lock.json ./
RUN npm ci

# Copy Prisma schema/config and generate Prisma Client into src/generated/prisma
COPY prisma ./prisma
COPY prisma.config.ts tsconfig.json tsconfig.build.json ./
# Prisma config reads DATABASE_URL during generate; dummy value used strictly at build time
ARG BUILD_DATABASE_URL="postgresql://build:build@localhost:5432/build"
ENV DATABASE_URL=${BUILD_DATABASE_URL}
RUN npx prisma generate

# Compile TypeScript (src/ -> dist/, including dist/generated/prisma)
COPY src ./src
RUN npm run build

# ---- Stage 2: Minimal Production Runtime ----
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

# Install only production dependencies
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Copy compiled app + AWS RDS TLS CA bundle + OpenAPI spec
COPY --from=builder /app/dist ./dist
COPY certs ./certs
COPY docs ./docs

# Run as non-root user for container security
USER node

EXPOSE 5001
CMD ["node", "dist/server.js"]
