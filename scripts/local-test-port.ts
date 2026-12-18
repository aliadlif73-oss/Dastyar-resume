import net, { type AddressInfo } from 'node:net';

/** Ask the OS for an ephemeral loopback port, rather than picking a service port blocked by Fetch. */
export function localTestPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = net.createServer();
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', () => {
      const port = (socket.address() as AddressInfo).port;
      socket.close((error) => error ? reject(error) : resolve(port));
    });
  });
}
