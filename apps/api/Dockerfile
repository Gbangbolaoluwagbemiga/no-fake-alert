# API + hosted demo Teller. Build from the repo root:
#   docker build -f apps/api/Dockerfile .
FROM node:22-trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates libstdc++6 jq gzip && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV HOME=/root PATH=/root/.nargo/bin:/root/.bb/bin:$PATH

# Pinned, checksum-verified Noir toolchain (nargo 1.0.0, bb 6.1.0; ZK UltraHonk, D-028).
COPY scripts/install-noir-toolchain.sh scripts/
RUN bash scripts/install-noir-toolchain.sh

# Compile the circuit from source inside the image (reproducible; no prebuilt artifacts).
COPY circuits circuits
RUN cd circuits && nargo compile --workspace

RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile --filter "@nofakealert/api..."

ENV NODE_ENV=production PORT=8787
EXPOSE 8787
# Run the server itself, not through pnpm: on SIGTERM pnpm exits at once and takes the server
# down before it can pause its desk's ads (server.ts), leaving them listed with no Teller.
WORKDIR /app/apps/api
CMD ["node", "--import", "tsx", "src/server.ts"]
