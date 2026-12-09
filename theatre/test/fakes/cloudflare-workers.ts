// Stand-in for the Workers runtime's "cloudflare:workers" module in unit tests (see vitest.config.ts).
export class DurableObject<E = unknown> {
  constructor(
    protected readonly ctx: unknown,
    protected readonly env: E,
  ) {}
}
