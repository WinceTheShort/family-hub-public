import { HealthResponse } from '@family-hub/shared';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';

export const healthRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.get(
    '/api/health',
    { config: { public: true }, schema: { response: { 200: HealthResponse } } },
    async () => ({ status: 'ok' as const }),
  );
};
