export async function register() {
  const { assertSafeStartup } = await import("@/lib/env");
  assertSafeStartup();
}
