// Service Worker nativo (sin workbox/next-pwa): mantiene push en tiempo real, apertura de rutas y bypass seguro para APIs/videos.

self.addEventListener('fetch', (event) => {
  if (
    event.request.url.includes('/api/') ||
    event.request.method === 'POST' ||
    event.request.headers.has('range') ||
    /\.(mp4|webm)(\?|$)/i.test(event.request.url)
  ) {
    return;
  }
});

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  const payload = event.data?.json?.() ?? { title: 'Notificación', body: event.data?.text() ?? 'Mensaje' };
  const title = payload.title || 'Notificación';

  const options = {
    body: payload.body || '',
    icon: payload.icon,
    badge: payload.badge,
    data: {
      url: payload.url || '/',
      ...payload.data,
    },
    requireInteraction: payload.requireInteraction || false,
    tag: payload.tag,
    renotify: payload.renotify ?? Boolean(payload.tag),
    silent: false,
    vibrate: payload.vibrate || [160, 70, 160, 70, 220],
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

  const promiseChain = clients
    .matchAll({
      type: 'window',
      includeUncontrolled: true,
    })
    .then((windowClients) => {
      const matchingClient = windowClients.find((client) => {
        return client.url.startsWith(self.location.origin) && 'focus' in client;
      });

      if (matchingClient) {
        if (event.notification.data?.tipo === 'chat' && event.notification.data?.salaId) {
          try {
            const clientPath = new URL(matchingClient.url).pathname;
            const targetPath = new URL(targetUrl).pathname;
            if (clientPath === targetPath) {
              matchingClient.postMessage({
                type: 'ABRIR_CHAT_DESDE_PUSH',
                salaId: event.notification.data.salaId,
              });
              return matchingClient.focus();
            }
          } catch {
            // Continuar con navigate normal
          }
        }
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
