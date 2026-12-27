FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund

FROM node:24-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# Runs as a user without permissions on the machine.
FROM node:24-alpine AS run
WORKDIR /app
ENV NODE_ENV=production
# The first drawing of a page uses the same day as the person sees.
ENV TZ=Asia/Jerusalem NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
RUN addgroup -S app && adduser -S app -G app
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/db ./db
COPY --from=build /app/scripts ./scripts
RUN mkdir -p .next/cache && chown app:app .next/cache
USER app
EXPOSE 3000
# The owner address is used for the tables only and is removed before the app itself starts.
CMD ["sh", "-c", "node scripts/migrate.mjs && exec env -u DATABASE_OWNER_URL -u APP_DB_PASSWORD node server.js"]
