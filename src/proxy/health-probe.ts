/**
 * Header Golem's own liveness probe (`probeProxy`) sets on `GET /`.
 *
 * The proxy answers a request carrying it locally instead of forwarding it to
 * the upstream. Gating on a header, not on the path, keeps a client's own
 * `GET /` flowing through untouched. Lowercase because Node lowercases incoming
 * header names.
 */
export const GOLEM_PROBE_HEADER = "x-golem-probe";
