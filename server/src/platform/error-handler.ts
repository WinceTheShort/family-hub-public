import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';

/**
 * Without this, Fastify sends an unexpected error's own message to the client,
 * and an error about a file names its full path on disk.
 */
export function handleError(
  error: FastifyError,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  // A 4xx error is about the request, such as a body that doesn't match its
  // schema. Its message is meant for the client, so Fastify answers as usual.
  const { statusCode } = error;
  if (statusCode !== undefined && statusCode >= 400 && statusCode < 500) {
    return reply.send(error);
  }

  // The details go to the server's log only.
  request.log.error({ err: error }, 'Request failed');
  return reply
    .code(500)
    .send({ message: 'Something went wrong on the server' });
}
