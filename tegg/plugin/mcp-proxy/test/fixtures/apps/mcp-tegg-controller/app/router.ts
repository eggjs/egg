import type { Application } from 'egg';

export default (app: Application) => {
  app.router.get('/cluster-options', (ctx) => {
    ctx.set('x-worker-pid', String(process.pid));
    const options = (app as any).mcpProxy._client.options;
    ctx.body = {
      proxyConnectTimeout: options.connectTimeout,
      usesAppClusterPort: options.port === app.options.clusterPort,
    };
  });
};
