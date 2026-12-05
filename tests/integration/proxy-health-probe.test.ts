/**
 * Golem's own liveness probe (`probeProxy`) must not reach the upstream.
 *
 * It used to send a bare `GET /`, which the proxy forwarded to the paid API —
 * one wasted round trip and one logged 404 per `golem status` / VS Code poll.
 * The proxy now answers it locally, gated on `x-golem-probe`. A client's own
 * `GET /` carries no such header and must still pass through untouched.
 */

import { describe, expect, it } from "vitest";
import { probeProxy } from "../../src/cli/status-collect.js";
import { GOLEM_PROBE_HEADER } from "../../src/proxy/health-probe.js";
import { rawRequest, startProxy, startUpstream } from "./helpers/test-servers.js";

function countingUpstream() {
  const seen: string[] = [];
  return {
    seen,
    handler: (
      req: import("node:http").IncomingMessage,
      res: import("node:http").ServerResponse,
    ): void => {
      seen.push(`${req.method} ${req.url}`);
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not found" }));
    },
  };
}

describe("proxy liveness probe", () => {
  it("answers a probe-tagged GET / locally and never forwards it", async () => {
    const up = countingUpstream();
    const upstream = await startUpstream(up.handler);
    const proxy = await startProxy({ upstreamBaseUrl: upstream.origin });
    try {
      const res = await rawRequest(proxy.origin, "/", { headers: { [GOLEM_PROBE_HEADER]: "1" } });
      expect(res.status).toBe(200);
      expect(up.seen).toEqual([]);
    } finally {
      await proxy.close();
      await upstream.close();
    }
  });

  it("still forwards an untagged GET / (a client's own request is untouched)", async () => {
    const up = countingUpstream();
    const upstream = await startUpstream(up.handler);
    const proxy = await startProxy({ upstreamBaseUrl: upstream.origin });
    try {
      const res = await rawRequest(proxy.origin, "/");
      expect(res.status).toBe(404);
      expect(up.seen).toEqual(["GET /"]);
    } finally {
      await proxy.close();
      await upstream.close();
    }
  });

  it("does not answer a probe-tagged request to any other path locally", async () => {
    const up = countingUpstream();
    const upstream = await startUpstream(up.handler);
    const proxy = await startProxy({ upstreamBaseUrl: upstream.origin });
    try {
      await rawRequest(proxy.origin, "/v1/models", { headers: { [GOLEM_PROBE_HEADER]: "1" } });
      expect(up.seen).toEqual(["GET /v1/models"]);
    } finally {
      await proxy.close();
      await upstream.close();
    }
  });

  it("probeProxy reports a live proxy without touching the upstream", async () => {
    const up = countingUpstream();
    const upstream = await startUpstream(up.handler);
    const proxy = await startProxy({ upstreamBaseUrl: upstream.origin });
    try {
      const port = Number(new URL(proxy.origin).port);
      expect(await probeProxy(port)).toBe(true);
      expect(up.seen).toEqual([]);
    } finally {
      await proxy.close();
      await upstream.close();
    }
  });

  it("probeProxy reports false when nothing is listening", async () => {
    const upstream = await startUpstream((_req, res) => {
      res.end();
    });
    const { port } = upstream;
    await upstream.close();
    expect(await probeProxy(port, 500)).toBe(false);
  });
});
