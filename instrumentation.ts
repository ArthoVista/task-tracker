/**
 * Next.js Server Startup Instrumentation Hook.
 * Runs server environment validation once per Node.js runtime instance.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { assertServerEnvironmentOnce } = await import('./lib/env');
    assertServerEnvironmentOnce();
  }
}
