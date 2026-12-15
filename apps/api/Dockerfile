# API + hosted demo Teller. Build from the repo root:
#   docker build -f apps/api/Dockerfile .
FROM node:22-trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates libstdc++6 jq gzip && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV HOME=/root PATH=/root/.nargo/bin:/root/.bb/bin:$PATH

# Pinned, checksum-verified Noir toolchain (nargo 1.0.0-beta.9, bb 0.87.0): the on-chain verifier accepts only these.
COPY scripts/install-noir-toolchain.sh scripts/
RUN bash scripts/install-noir-toolchain.sh

# Compile the circuit from source inside the image (reproducible; no prebuilt artifacts).
COPY circuits circuits
RUN cd circuits && nargo compile --workspace
# Download bb's proving parameters (CRS) at build time so the first proof doesn't wait for them.
RUN cd /tmp && bb gates --scheme ultra_honk -b /app/circuits/target/testbank_credit.json >/dev/null && \
    echo '{}' >/dev/null

RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile --filter "@nofakealert/api..."

ENV NODE_ENV=production PORT=8787
EXPOSE 8787
CMD ["pnpm", "--filter", "@nofakealert/api", "start"]
