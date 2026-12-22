export default (): { mcp: { proxyPort: number; proxyConnectTimeout?: number } } => {
  const config = {
    mcp: {
      proxyPort: 17031,
      proxyConnectTimeout: undefined,
    },
  };

  return config;
};
