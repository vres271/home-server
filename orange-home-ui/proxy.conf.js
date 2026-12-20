// Задаем значения по умолчанию или берем из переменных окружения

// Orange
// const HOST = process.env.PROXY_HOST || '192.168.0.150';
// const BASE_PORT = process.env.BASE_PORT ?? '';
// const QBIT_PORT = process.env.QBIT_PORT ?? '8080';

// Android + Termux
const HOST = process.env.PROXY_HOST || '192.168.0.121';
const BASE_PORT = process.env.BASE_PORT ?? '8888';
const QBIT_PORT = process.env.QBIT_PORT ?? '8888';

const BASE_HOST_WITH_PORT = BASE_PORT ? `${HOST}:${BASE_PORT}` : HOST;
const BASE_TARGET = `http://${BASE_HOST_WITH_PORT}`;

const QBIT_HOST_WITH_PORT = QBIT_PORT ? `${HOST}:${QBIT_PORT}` : HOST;
const QBIT_TARGET = `http://${QBIT_HOST_WITH_PORT}`;

// Если qBittorrent висит на том же порту, что и основной сервер (Nginx),
// префикс /api/qbittorrent оставляем, так как его обрежет сам Nginx.
// Если порт отдельный (как 8080 на Orange) — вырезаем префикс.
const isQbitBehindNginx = QBIT_PORT === BASE_PORT;

const PROXY_CONFIG = {
  '/api/jackett': {
    target: BASE_TARGET,
    secure: false,
    changeOrigin: true,
    pathRewrite: {
      '^/api/jackett': '/api/jackett'
    },
    logLevel: 'debug'
  },
  '/api/qbittorrent': {
    target: QBIT_TARGET,
    secure: false,
    changeOrigin: true,
    pathRewrite: isQbitBehindNginx
      ? { '^/api/qbittorrent': '/api/qbittorrent' }
      : { '^/api/qbittorrent': '' },
    headers: {
      Origin: QBIT_TARGET,
      Host: QBIT_HOST_WITH_PORT
    },
    logLevel: 'debug'
  },
  '/tmdb': {
    target: BASE_TARGET,
    secure: false,
    changeOrigin: true,
    pathRewrite: {
      '^/tmdb': '/tmdb'
    },
    logLevel: 'debug'
  },
  '/tmdb-images': {
    target: BASE_TARGET,
    secure: false,
    changeOrigin: true,
    pathRewrite: {
      '^/tmdb-images': '/tmdb-images'
    },
    logLevel: 'debug'
  },
  '/api': {
    target: BASE_TARGET,
    secure: false,
    changeOrigin: true,
    logLevel: 'debug'
  }
};

module.exports = PROXY_CONFIG;
