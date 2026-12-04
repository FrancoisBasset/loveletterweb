import { handleRooms } from './rooms.js';

export function createSite(assets) {
  return {
    async fetch(request, env) {
      const { pathname } = new URL(request.url);
      if (pathname === '/api/rooms' || pathname.startsWith('/api/rooms/')) {
        return handleRooms(request, env);
      }
      const resource = assets[pathname === '/' ? '/index.html' : pathname];
      if (!resource || !Object.hasOwn(resource, 'etag')) return new Response('Page introuvable.', { status: 404 });
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } });
      }
      const headers = {
        'content-type': resource.mime,
        'etag': resource.etag,
        'cache-control': resource.binary ? 'public, max-age=86400' : 'no-cache',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      };
      if (request.headers.get('if-none-match') === resource.etag) return new Response(null, { status: 304, headers });
      let body = null;
      if (request.method !== 'HEAD') {
        body = resource.binary ? Uint8Array.from(atob(resource.content), ch => ch.charCodeAt(0)) : resource.content;
      }
      return new Response(body, { headers });
    },
  };
}
