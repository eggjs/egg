export default () => {
  const config = {
    keys: 'test key',
    proxy: true,
    hostHeaders: 'x-forwarded-host',
    security: {
      csrf: {
        ignoreJSON: false,
      },
    },
  };
  return config;
};
