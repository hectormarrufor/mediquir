import { precacheAndRoute } from 'workbox-precaching';
precacheAndRoute(self.__WB_MANIFEST || []);


console.log('[SW personalizado] cargado');

// =================================================================
// CORRECCIÓN AGREGADA: BLINDAJE PARA LA API Y VIDEOS (RANGE 206)
// =================================================================
self.addEventListener('fetch', (event) => {
  if (
    event.request.url.includes('/api/') ||
    event.request.method === 'POST' ||
    event.request.headers.has('range') ||
    /\.(mp4|webm)(\?|$)/i.test(event.request.url)
  ) {
    event.respondWith(fetch(event.request));
    return;
  }
});
// =================================================================

self.skipWaiting();
self.addEventListener('activate', () => self.clients.claim());

self.addEventListener('push', event => {
  const payload = event.data?.json?.() ?? { title: 'Notificación', body: event.data?.text() ?? 'Mensaje' };
  const title = payload.title || 'Notificación';
  
  // Modificado: Tomamos los iconos directamente del payload que viene de notificar.js
  const options = {
    body: payload.body || '',
    icon: payload.icon, 
    badge: payload.badge,
    data: {
      url: payload.url || '/', 
      ...payload.data          
    },
    requireInteraction: payload.requireInteraction || false,
    tag: payload.tag,
  };
  const avisarClientes = self.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then((windowClients) => {
      windowClients.forEach((client) => {
        client.postMessage({ type: 'NUEVA_NOTIFICACION', payload });
      });
    });

  event.waitUntil(Promise.all([self.registration.showNotification(title, options), avisarClientes]));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  let urlToOpen = event.notification.data?.url;
  if (!urlToOpen) urlToOpen = '/superuser/dashboard';

  const targetUrl = new URL(urlToOpen, self.location.origin).href;

  const promiseChain = clients.matchAll({
    type: 'window',
    includeUncontrolled: true
  }).then((windowClients) => {
    
    const matchingClient = windowClients.find((client) => {
      return client.url.startsWith(self.location.origin) && 'focus' in client;
    });

    if (matchingClient) {
      return matchingClient.navigate(targetUrl).then((client) => client.focus());
    }

    if (clients.openWindow) {
      const safeTarget = encodeURIComponent(targetUrl);
      const bootUrl = `/?redirect_to=${safeTarget}`;
      return clients.openWindow(bootUrl);
    }
  });

  event.waitUntil(promiseChain);
});