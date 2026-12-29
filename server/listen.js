/** Bind an HTTP server and report the address Node actually opened. */
export function listen(server, { port, host }) {
  return new Promise((resolve, reject) => {
    const onError = (error) => reject(error);
    server.once('error', onError);
    server.listen(port, host, () => {
      server.off('error', onError);
      const address = server.address();
      resolve({
        host: address && typeof address === 'object' ? address.address : host,
        port: address && typeof address === 'object' ? address.port : port,
      });
    });
  });
}
