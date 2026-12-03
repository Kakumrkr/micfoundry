FROM node:24-bookworm-slim AS workspace
WORKDIR /app
RUN npm install --global pnpm@11.25.0
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/action-server/package.json packages/action-server/package.json
COPY packages/agent-core/package.json packages/agent-core/package.json
COPY packages/browser-sdk/package.json packages/browser-sdk/package.json
COPY packages/salon-desk/package.json packages/salon-desk/package.json

FROM workspace AS build
RUN pnpm install --frozen-lockfile
COPY tsconfig.json tsconfig.base.json ./
COPY packages/ packages/
COPY scripts/ scripts/
RUN pnpm build

FROM workspace AS runtime
ENV NODE_ENV=production
ENV BIND_ADDRESS=0.0.0.0
RUN pnpm install --frozen-lockfile --prod
# The native LiveKit client needs a PEM file to verify secure WebSocket peers.
ENV SSL_CERT_FILE=/app/ca-certificates.pem
RUN node --input-type=module -e 'import { writeFileSync } from "node:fs"; import { rootCertificates } from "node:tls"; writeFileSync(process.env.SSL_CERT_FILE, rootCertificates.join("\n") + "\n");'
COPY --from=build /app/packages/action-server/dist packages/action-server/dist
COPY --from=build /app/packages/agent-core/dist packages/agent-core/dist
COPY --from=build /app/packages/browser-sdk/dist packages/browser-sdk/dist
COPY --from=build /app/packages/salon-desk/dist packages/salon-desk/dist
COPY packages/agent-core/demo/ packages/agent-core/demo/
COPY packages/browser-sdk/demo/ packages/browser-sdk/demo/
COPY packages/salon-desk/demo/ packages/salon-desk/demo/
USER node
CMD ["node", "packages/salon-desk/demo/hosted.mjs"]
