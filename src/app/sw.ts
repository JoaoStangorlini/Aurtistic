// Este programa é um software livre (Licença AGPLv3)
import { defaultCache } from "@serwist/next/worker";
import type { PrecacheEntry, SerwistGlobalConfig } from "serwist";
import { Serwist, NetworkOnly } from "serwist";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: any;

const rawManifest = self.__SW_MANIFEST;
const filteredManifest = Array.isArray(rawManifest)
  ? rawManifest.filter((entry: PrecacheEntry | string) => {
      const url = typeof entry === "string" ? entry : entry?.url;
      return url !== "/index.html" && url !== "index.html";
    })
  : [];

const serwist = new Serwist({
  precacheEntries: filteredManifest,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [
    {
      matcher: ({ url }) =>
        url.hostname === "storage.hublabdiv.com.br" ||
        url.pathname.startsWith("/api/"),
      handler: new NetworkOnly(),
    },
    {
      matcher: ({ request }) =>
        request.mode === "navigate" ||
        request.headers.get("RSC") === "1" ||
        request.headers.get("Next-Router-Prefetch") === "1" ||
        Boolean(request.headers.get("accept")?.includes("text/html")),
      handler: new NetworkOnly(),
    },
    ...defaultCache,
  ],
});

const STALE_RUNTIME_CACHES = new Set([
  "html-pages-cache",
  "pages-rsc-prefetch",
  "pages-rsc",
  "pages",
  "next-data",
  "others",
  "apis",
  "next-static-js-assets",
  "static-js-assets",
  "static-style-assets",
]);

self.addEventListener("activate", (event: any) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => STALE_RUNTIME_CACHES.has(key) || key.includes("precache") && !key.includes("precache-v2"))
          .map((key) => caches.delete(key))
      )
    )
  );
});

serwist.addEventListeners();

