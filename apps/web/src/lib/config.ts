import { TESTNET } from "@nofakealert/sdk";

/** Public config only. Everything here ships to the browser. */
export const NET = TESTNET;
export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787").replace(/\/$/, "");
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
export const REPO_URL = "https://github.com/Gbangbolaoluwagbemiga/no-fake-alert";
export const VIDEO_URL = "https://youtu.be/AHwyT0pPZfc";

/** Smart Account Kit testnet deployment (stellar-accounts v0.8.0) and our fee relayer (apps/api /relayer, T22). */
export const PASSKEY = {
  accountWasmHash: "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
  webauthnVerifier: "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F",
  nativeToken: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  relayerUrl: process.env.NEXT_PUBLIC_RELAYER_URL ?? `${(process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787").replace(/\/$/, "")}/relayer`,
};
