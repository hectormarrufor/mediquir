// next.config.js
// Las fotos se piden a /blob/* (mismo dominio): el CDN de Vercel las guarda y el Blob casi no recibe peticiones.
// La URL real del Blob sigue en NEXT_PUBLIC_BLOB_BASE_URL (se usa en el servidor para borrar).
const BLOB_ORIGIN = (process.env.NEXT_PUBLIC_BLOB_BASE_URL || '').replace(/\/+$/, '');

/** @type {import('next').NextConfig} */
const nextConfig = {
  env: { NEXT_PUBLIC_IMG_BASE: BLOB_ORIGIN ? '/blob' : '' },
  async rewrites() {
    return BLOB_ORIGIN ? [{ source: '/blob/:path*', destination: `${BLOB_ORIGIN}/:path*` }] : [];
  },
  reactStrictMode: true,
  eslint: { ignoreDuringBuilds: true },
  typescript: { ignoreBuildErrors: true },
  // Permite levantar un segundo `next dev` (p. ej. para pruebas automáticas) con otra carpeta de build
  // y así no pisar la de tu servidor: NEXT_DIST_DIR=.next-test npx next dev -p 3010
  distDir: process.env.NEXT_DIST_DIR || '.next',
  turbopack: {
    resolveExtensions: ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.json'],
  },
  // Importa solo los iconos/componentes que se usan en vez de cargar cada librería completa (menos módulos por compilar)
  experimental: {
    optimizePackageImports: [
      '@mantine/core',
      '@mantine/hooks',
      '@mantine/dates',
      '@mantine/charts',
      '@mantine/notifications',
      '@mantine/form',
      '@mantine/carousel',
      '@tabler/icons-react',
      'react-icons',
      'date-fns',
      'dayjs',
      'recharts',
      '@tanstack/react-query',
    ],
  },
  serverExternalPackages: [
    'sequelize',
    'pg',
    'pg-hstore',
    'pg-connection-string',
    'cheerio',
    'bcryptjs',
    'web-push',
    'jsonwebtoken',
    '@google/generative-ai',
    'pusher',
  ],
  outputFileTracingExcludes: {
    '*': ['./scripts/**', './.git/**'],
  },

  // Configuración de dominios externos permitidos para next/image
  images: {
    dangerouslyAllowSVG: true, // Necesario para placehold.co
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'placehold.co',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '*.public.blob.vercel-storage.com', // Autoriza tus imágenes subidas al Vercel Blob
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
        pathname: '/**',
      },
    ],
  },

  // Lo privado (panel del personal, portal de clientes, API, login) no debe aparecer en Google
  async headers() {
    const privado = [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }];
    return [
      { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' }] },
      // Toda subida lleva nombre único (marca de tiempo), así que una URL nunca cambia de contenido: se guarda un año
      { source: '/blob/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, s-maxage=31536000, immutable' }] },
      { source: '/superuser/:path*', headers: privado },
      { source: '/b2b/:path*', headers: privado },
      { source: '/login', headers: privado },
      { source: '/api/:path*', headers: privado },
    ];
  },
};

module.exports = nextConfig;
