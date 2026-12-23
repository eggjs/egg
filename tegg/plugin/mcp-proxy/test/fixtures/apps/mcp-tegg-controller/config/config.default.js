export default function () {
  return {
    keys: 'test key',
    mcp: { proxyConnectTimeout: 30_000 },
    security: {
      csrf: {
        enable: false,
      },
    },
    bodyParser: {
      enable: false,
    },
  };
}
