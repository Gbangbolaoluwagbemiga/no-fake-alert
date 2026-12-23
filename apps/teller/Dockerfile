# Teller, for a merchant's own cloud account (Render, Railway, any Docker host). Build from the
# repo root:  docker build -f apps/teller/Dockerfile .
# It holds only the scoped teller key (can heartbeat and flag, never move funds: T32). Its
# alerts come from the merchant's own mailbox (IMAP or Gmail API) and are proven inside this
# container: they never reach NFA's servers. Variables: apps/teller/.env.example.
FROM node:22-trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates libstdc++6 jq gzip && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV HOME=/root PATH=/root/.nargo/bin:/root/.bb/bin:$PATH

# Pinned, checksum-verified Noir toolchain (nargo 1.0.0, bb 6.1.0), as in the API image.
COPY scripts/install-noir-toolchain.sh scripts/
RUN bash scripts/install-noir-toolchain.sh

# Compile the circuits from source inside the image (reproducible; no prebuilt artifacts).
COPY circuits circuits
RUN cd circuits && nargo compile --workspace

RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile --filter "@nofakealert/teller..."

# Cloud hosts set PORT; /healthz answers there. The inbox folder is unused in the cloud (IMAP or
# Gmail API instead) but stays watchable for a mounted volume.
ENV NODE_ENV=production PORT=8788 INBOX_DIR=/app/teller-inbox NFA_API_URL=https://api-production-01a06e64.up.railway.app
RUN mkdir -p /app/teller-inbox
EXPOSE 8788
HEALTHCHECK --interval=60s --timeout=5s --start-period=60s CMD curl -fsS "http://127.0.0.1:${PORT}/healthz" || exit 1
CMD ["pnpm", "--filter", "@nofakealert/teller", "start"]
