// Exercise the same storage protocol as the deployed bridge, with a local D1 database.
import { handleD1StorageRequest } from '../../cloudflare/d1-storage-handler';

export default {
  fetch(request, env) {
    return handleD1StorageRequest(request, env.DB, { prefix: 'data/' });
  },
} satisfies ExportedHandler<{ DB: D1Database }>;
