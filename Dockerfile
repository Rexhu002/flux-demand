FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 DATA_DIR=/app/data
COPY dist/*.md dist/*.js dist/*.css dist/*.html ./dist/
COPY server ./server
COPY adapters ./adapters
COPY skills/flowdesk/SKILL.md ./skills/flowdesk/SKILL.md
COPY drizzle ./drizzle
COPY scripts ./scripts
COPY tests ./tests
COPY .dockerignore COMPANY_BUILD BASELINE README.md Dockerfile compose.yaml ./
ARG FLOWDESK_UPSTREAM_SHA
ARG FLOWDESK_COMPANY_BUILD
RUN node scripts/stamp-build.mjs && node scripts/package.mjs
RUN chmod -R a+rX /app && mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 8080
CMD ["node","server/local.mjs"]
