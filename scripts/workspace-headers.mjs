// Run in the frontend build stage so nginx and the browser pin the same host.
import { readFileSync } from "node:fs";
import { trustedOrigin } from "../src/workspace/registry.ts";

const origin = process.env.VITE_FABRICA_ORIGIN;
const config = readFileSync(new URL("../nginx-frontend.conf", import.meta.url), "utf8");
if (!origin) {
    process.stdout.write(config);
} else {
    if (!trustedOrigin(origin)) throw new Error("Expected one exact workspace origin");
    const headers = 'add_header X-Frame-Options "SAMEORIGIN" always;';
    if (!config.includes(headers)) throw new Error("Missing default frame policy");
    process.stdout.write(`map $request_uri $pulsar_frame_options {
    default SAMEORIGIN;
    ~^/pulsar/ "";
}
map $request_uri $pulsar_frame_policy {
    default "";
    ~^/pulsar/ "frame-ancestors ${origin}";
}
` + config.replace(headers, `add_header X-Frame-Options $pulsar_frame_options always;
    add_header Content-Security-Policy $pulsar_frame_policy always;`));
}
