// The pinned synthetic kernel uses Fastify's server-generated base-36 request IDs.
// Keep the original byte-exact wire check for every other field.
export function expectedPilotErrorBody(code, message) {
  const prefix = JSON.stringify({ code, message }).slice(0, -1);
  return new RegExp('^' + RegExp.escape(prefix) + ',"requestId":"req-[0-9a-z]{1,6}"\\}$', 'u');
}
