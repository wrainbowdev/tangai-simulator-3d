type Context = { request: Request; env: { GAME_ROOMS: { fetch(req: Request): Promise<Response> } } }

export function onRequest({request, env}: Context) {
  const origin = request.headers.get('Origin')
  if (origin && origin !== new URL(request.url).origin) return new Response('Origin not allowed.', { status: 403 })
  return env.GAME_ROOMS.fetch(request)
}
